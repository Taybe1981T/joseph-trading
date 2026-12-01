import React, { useEffect, useMemo, useState } from 'react';
import { Zap, Layers, Sparkles, Clock, Music, Star } from 'lucide-react';
import { Language } from '../../lib/i18n';
import { mobileT, useMobileMode, isMobilePlanClient, detectMobileMode } from '../../lib/mobileMode';
import { getMobileSymbolGroups, isMobileRadarOn, startMobileRadar, stopMobileRadar, subscribeMobileRadar } from '../../services/mobileAnalysisEngine';
import { DEV_SETTINGS_EVENT } from '../../services/devSettingsSync';
import { toggleRadarCategory } from '../../lib/mobileRadarCategories';
import { FAVORITE_CATEGORY_ID, FAVORITE_EVENT, readFavoriteSymbols } from '../../lib/favoriteSymbols';

interface AutoSettings {
  isEnabled: boolean; interval: number; timeframe: string; category: string;
  tradingStyle: string; volume: number; showAllSignals?: boolean;
  successSound?: string; failSound?: string; completionSound?: string;
}
function readAuto(): AutoSettings {
  try {
    const raw = localStorage.getItem('auto_settings');
    // Desktop parity: showAllSignals is always ON (neutral/sideways results always included)
    if (raw) return { volume: 0.8, timeframe: '1d', category: 'all', tradingStyle: 'day_trading', interval: 15, isEnabled: false, successSound: '1', failSound: '3', completionSound: '2', ...JSON.parse(raw), showAllSignals: true };
  } catch {}
  return { isEnabled: false, interval: 15, timeframe: '1d', category: 'all', tradingStyle: 'day_trading', volume: 0.8, successSound: '1', failSound: '3', completionSound: '2', showAllSignals: true };
}
function writeAuto(s: AutoSettings) { try { localStorage.setItem('auto_settings', JSON.stringify(s)); } catch {} }

const INTERVALS = [1, 5, 15, 60, 120, 240, 1440];
const INTERVAL_LABEL: Record<number, string> = { 1: '1 Min', 5: '5 Min', 15: '15 Min', 60: '1 Hr', 120: '2 Hr', 240: '4 Hr', 1440: '1 Day' };
const TIMEFRAMES = ['15m', '1h', '4h', '1d', '1w', '1M', '1Y'];
const STYLES = [
  { id: 'scalping', en: 'Scalping', ar: 'سكالبينج' },
  { id: 'day_trading', en: 'Day Trading', ar: 'تداول يومي' },
  { id: 'swing_trading', en: 'Swing', ar: 'سوينج' },
];

export function MobileRadarSettings({ lang, saveTick = 0 }: { lang: Language; saveTick?: number }) {
  const isAr = lang === 'ar';
  // Sound / alert options are developer-only (desktop parity: RadarSettingsPage
  // hides the whole audio section for clients).
  const { isDev } = useMobileMode();
  const isPaidClient = !isDev && isMobilePlanClient();
  const intervalOptions = isPaidClient ? [240] : INTERVALS;
  // A client (free OR paid) gets ONE daily frame on the phone: it is the same
  // frame used by the manual analysis, so no other button is shown. Developers
  // keep the full list for testing.
  const timeframeOptions = isDev ? TIMEFRAMES : ['1d'];
  // Clients (free OR paid) may use Day Trading only — desktop parity.
  const styleOptions = isDev ? STYLES : STYLES.filter((st) => st.id === 'day_trading');
  const [s, setS] = useState<AutoSettings>(readAuto);
  // ON/OFF follows the ENGINE (same source as the header button), never the
  // stored preference, so both controls always agree.
  const [radarOn, setRadarOn] = useState(() => isMobileRadarOn());
  useEffect(() => subscribeMobileRadar(({ running }) => {
    setRadarOn((prev) => (prev === running ? prev : running));
  }), []);
  const [groups, setGroups] = useState(getMobileSymbolGroups);
  const [favorites, setFavorites] = useState<string[]>(() => readFavoriteSymbols());
  // Favorites are the replacement for the removed "Custom" category on the
  // phone. They are a selectable radar list on BOTH platforms.
  useEffect(() => {
    const sync = () => setFavorites(readFavoriteSymbols());
    window.addEventListener(FAVORITE_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(FAVORITE_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);
  const radarGroups = useMemo(() => [
    ...groups,
    { id: FAVORITE_CATEGORY_ID, label: isAr ? 'المفضلة' : 'Favorites', symbols: favorites },
  ], [groups, favorites, isAr]);
  // Developer settings are ONE shared account: a change made on the desktop
  // (or another phone) re-reads here instantly instead of waiting for a reload.
  useEffect(() => {
    const sync = () => setS(readAuto());
    window.addEventListener(DEV_SETTINGS_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(DEV_SETTINGS_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);
  const commit = (patch: Partial<AutoSettings>) => {
    const next = { ...s, ...patch }; setS(next); writeAuto(next);
    try { window.dispatchEvent(new CustomEvent('mobile-radar-settings')); } catch {}
  };
  // Every change already writes auto_settings. The floating save button repeats
  // that write explicitly, so the user gets a clear "saved" confirmation and
  // the manual sheet re-reads the same frame even if it was open in a tab.
  useEffect(() => {
    if (saveTick <= 0) return;
    writeAuto(s);
    try { window.dispatchEvent(new CustomEvent('mobile-radar-settings')); } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saveTick]);
  // ON/OFF starts/stops the engine directly (no separate arming flag), so the
  // settings card, the header button and the progress bar stay in lockstep.
  const toggleRadar = () => {
    if (isMobileRadarOn()) { stopMobileRadar(); return; }
    const info = detectMobileMode();
    void startMobileRadar(info.uid, info.email, undefined, undefined, { immediate: true });
  };
  // A stored scalping/swing value is normalized back to Day Trading for clients.
  useEffect(() => {
    if (!isDev && s.tradingStyle !== 'day_trading') commit({ tradingStyle: 'day_trading' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDev, s.tradingStyle]);
  // A client's old stored timeframe (e.g. 4h) is forced back to 1d, so the
  // radar and the manual sheet always agree on the single allowed frame.
  useEffect(() => {
    if (!isDev && s.timeframe !== '1d') commit({ timeframe: '1d' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPaidClient, s.timeframe]);
  const groupIds = useMemo(() => radarGroups.map((g) => g.id), [radarGroups]);
  const selectedList = useMemo(
    () => s.category === 'all' ? groupIds : String(s.category || '').split(',').filter((x) => groupIds.includes(x)),
    [s.category, groupIds],
  );
  const toggleCat = (id: string) => commit({ category: toggleRadarCategory(s.category, groupIds, id) });
  const Row = ({ icon, label, children }: { icon: React.ReactNode; label: string; children: React.ReactNode }) => (
    <div className="mt5-card">
      <div className="mt5-card-header">
        <div className="mt5-card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>{icon} {label}</div>
      </div>
      {children}
    </div>
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, overflowAnchor: 'none' }}>
      <div className="mt5-card" style={radarOn ? { borderColor: 'rgba(0,255,136,0.4)' } : undefined}>
        <div className="mt5-card-header">
          <div className="mt5-card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Zap size={18} style={{ color: radarOn ? '#00ff88' : '#888' }} fill={radarOn ? 'currentColor' : 'none'} />
            {mobileT(lang, 'Radar System', 'نظام الرادار')}
          </div>
          <button type="button" onMouseDown={(e) => e.preventDefault()} className={`mt5-btn ${radarOn ? 'mt5-btn-primary' : 'mt5-btn-secondary'}`} style={{ padding: '8px 18px', fontSize: 13, minWidth: 72 }} onClick={toggleRadar}>{radarOn ? 'ON' : 'OFF'}</button>
        </div>
        <div className="mt5-card-subtitle">{radarOn ? mobileT(lang, 'Radar Active', 'الرادار نشط') : mobileT(lang, 'Radar Off', 'الرادار متوقف')}</div>
      </div>


      {isDev && (
      <Row icon={<Music size={16} style={{ color: '#F59E0B' }} />} label={mobileT(lang, 'Sound', 'الصوت')}>
        <select value={s.volume} onChange={(e) => commit({ volume: parseFloat(e.target.value) })} style={{ width: '100%', background: '#0a0a0a', border: '1px solid #333', color: '#fff', borderRadius: 10, padding: '10px 12px', fontSize: 14, fontWeight: 700 }}>
          <option value={0.1}>{mobileT(lang, 'Muted (0.1)', 'كتم (0.1)')}</option>
          <option value={0.3}>{mobileT(lang, 'Quiet (0.3)', 'هادئ (0.3)')}</option>
          <option value={0.5}>{mobileT(lang, 'Normal (0.5)', 'عادي (0.5)')}</option>
          <option value={0.7}>{mobileT(lang, 'Loud (0.7)', 'عالي (0.7)')}</option>
          <option value={1.0}>{mobileT(lang, 'Full (1.0)', 'اقصى (1.0)')}</option>
        </select>
      </Row>
      )}

<Row icon={<Layers size={16} style={{ color: '#F59E0B' }} />} label={mobileT(lang, 'Market', 'السوق')}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          {radarGroups.map((c) => {
            const on = selectedList.includes(c.id);
            const isFav = c.id === FAVORITE_CATEGORY_ID;
            return (
              <button key={c.id} type="button" onMouseDown={(e) => e.preventDefault()} onClick={(e) => { e.stopPropagation(); toggleCat(c.id); }}
                style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 14px', borderRadius: 12, border: '1px solid ' + (on ? '#10B981' : '#2a2a2a'), background: on ? 'rgba(16,185,129,0.12)' : '#0a0a0a', color: on ? '#00ff88' : '#888', fontSize: 13, fontWeight: 800, cursor: 'pointer', minHeight: 52 }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                  {isFav && <Star size={14} fill={on ? '#F59E0B' : 'none'} style={{ color: '#F59E0B' }} />}
                  <span>{c.label}</span>
                </span>
                <span style={{ width: 16, height: 16, borderRadius: 4, border: '1px solid ' + (on ? '#10B981' : '#444'), background: on ? '#10B981' : 'transparent', color: '#fff', fontSize: 10, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{on ? '✓' : ''}</span>
              </button>
            );
          })}
        </div>
      </Row>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        <Row icon={<Zap size={15} style={{ color: '#F59E0B' }} />} label={mobileT(lang, 'Scan Every', 'امسح كل')}>
          <select value={isPaidClient ? 240 : s.interval} onChange={(e) => { e.stopPropagation(); commit({ interval: parseInt(e.target.value) }); }} style={{ width: '100%', background: '#0a0a0a', border: '1px solid #333', color: '#fff', borderRadius: 10, padding: '10px 12px', fontSize: 14, fontWeight: 700 }}>
            {intervalOptions.map((v) => <option key={v} value={v}>{INTERVAL_LABEL[v]}</option>)}
          </select>
        </Row>
        <Row icon={<Sparkles size={15} style={{ color: '#F59E0B' }} />} label={mobileT(lang, 'Strategy', 'الأسلوب')}>
          <select value={isDev ? s.tradingStyle : 'day_trading'} onChange={(e) => { e.stopPropagation(); commit({ tradingStyle: e.target.value }); }} style={{ width: '100%', background: '#0a0a0a', border: '1px solid #333', color: '#fff', borderRadius: 10, padding: '10px 12px', fontSize: 14, fontWeight: 700 }}>
            {styleOptions.map((st) => <option key={st.id} value={st.id}>{isAr ? st.ar : st.en}</option>)}
          </select>
          {!isDev && (
            <div style={{ marginTop: 6, fontSize: 11, color: '#F59E0B', fontWeight: 700 }}>
              {mobileT(lang, 'Day Trading strategy only', 'استراتيجية التداول اليومي متاحة فقط')}
            </div>
          )}
        </Row>
      </div>

      <Row icon={<Clock size={16} />} label={mobileT(lang, 'Timeframe', 'الإطار الزمني')}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 8 }}>
          {timeframeOptions.map((tf) => {
            const on = s.timeframe === tf;
            return (
              <button key={tf} type="button" onMouseDown={(e) => e.preventDefault()} onClick={(e) => { e.stopPropagation(); commit({ timeframe: tf }); }}
                style={{ padding: '11px 0', borderRadius: 10, border: '1px solid ' + (on ? '#10B981' : '#2a2a2a'), background: on ? 'rgba(16,185,129,0.14)' : '#0a0a0a', color: on ? '#00ff88' : '#888', fontSize: 13, fontWeight: 800, cursor: 'pointer' }}>
                {tf}
              </button>
            );
          })}
        </div>
      </Row>

    </div>
  );
}
