import React, { useState, useMemo, useEffect } from 'react';
import { Play, Search, Loader2, CheckCircle2, XCircle, Plus, Trash2, Zap, Clock, Star } from 'lucide-react';
import { AnalysisResult, MarketType, TradingStyle } from '../../types';
import { MobileProgress, runMobileManual, readMobileAuto, getMobileSymbolGroups, getMobileAllSymbols, addMobileCustomSymbol, unhideMobileSymbol, detectMobileType } from '../../services/mobileAnalysisEngine';
import { initAudio, playCompletion, playFail, playSuccess } from '../../lib/audioEngine';
import { FAVORITE_CATEGORY_ID, FAVORITE_EVENT, readFavoriteSymbols, toggleFavoriteSymbol } from '../../lib/favoriteSymbols';
import { TIMEFRAMES, TRADING_STYLES, FREE_SYMBOLS, CRYPTO_SCAN_LIMIT } from '../../constants';
import { Language } from '../../lib/i18n';
import { mobileT, isMobilePlanClient, useMobileMode } from '../../lib/mobileMode';
import { consumeSymbolAnalyses } from '../../services/manualQuota';
import { beginManualAnalysis, endManualAnalysis, stopManualAnalysis } from '../../services/manualAnalysisControl';
import {
  normalizeSymbolInput, registerCustomSymbol, removeCustomTvEntry,
  readCustomSymbols, writeCustomSymbols, readHiddenSymbols, writeHiddenSymbols,
  clearHiddenSymbols, customSymbolsForCategory,
} from '../../lib/customSymbols';

interface Props { lang: Language; onClose: () => void; onDone: (r: AnalysisResult[]) => void; }

const STYLE_LBL: Record<string, { en: string; ar: string }> = {
  scalping: { en: 'Scalping', ar: 'سكالبينج' },
  day_trading: { en: 'Day Trading', ar: 'تداول يومي' },
  swing_trading: { en: 'Swing', ar: 'سوينج' },
};

function hasPlan(): boolean {
  // Same detection the app uses everywhere: developer account OR a running paid
  // plan that is currently in paid mode (returning to free locks it again).
  try { return isMobilePlanClient(); } catch { return false; }
}

export function MobileManualSheet({ lang, onClose, onDone }: Props) {
  const isAr = lang === 'ar';
  const paid = hasPlan();
  const { isDev } = useMobileMode();
  // Subscribed client (not developer): the radar's single 1-day frame is also
  // the manual-analysis frame — there is no second, conflicting timeframe here.
  const isPaidClient = paid && !isDev;
  const [groups, setGroups] = useState(getMobileSymbolGroups);
  const [selectedType, setSelectedType] = useState<string>(groups[0]?.id || 'forex');
  const [selectedSymbols, setSelectedSymbols] = useState<string[]>([]);
  const [q, setQ] = useState('');
  const [tf, setTf] = useState(() => (isPaidClient ? '1d' : (readMobileAuto().timeframe || '1d')));
  const [style, setStyle] = useState<TradingStyle>(TradingStyle.DAY_TRADING);
  const [busy, setBusy] = useState(false);
  const [prog, setProg] = useState<MobileProgress | null>(null);
  const [results, setResults] = useState<AnalysisResult[]>([]);
  const [failed, setFailed] = useState<string[]>([]);
  const [cancelled, setCancelled] = useState(false);
  const [quotaMsg, setQuotaMsg] = useState<string | null>(null);
  const [customInput, setCustomInput] = useState('');
  const [hiddenTick, setHiddenTick] = useState(0);
  const [favorites, setFavorites] = useState<string[]>(() => readFavoriteSymbols());
  const [favTick, setFavTick] = useState(0);
  const favSet = useMemo(() => new Set(favorites.map((s) => String(s).toUpperCase())), [favorites]);
  useEffect(() => {
    const sync = () => { setFavorites(readFavoriteSymbols()); setFavTick((t) => t + 1); };
    window.addEventListener(FAVORITE_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(FAVORITE_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  // Keep the manual frame locked to the radar frame for a client, even if the
  // radar settings were changed while this sheet was open.
  useEffect(() => {
    if (isDev) return;
    const sync = () => setTf('1d');
    sync();
    window.addEventListener('mobile-radar-settings', sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('mobile-radar-settings', sync);
      window.removeEventListener('storage', sync);
    };
  }, [isDev]);

  const timeframeChoices = isDev ? TIMEFRAMES : TIMEFRAMES.filter((t) => t.id === '1d');

  const allCategorySymbols = useMemo(() => {
    if (selectedType === FAVORITE_CATEGORY_ID) return [...new Set(readFavoriteSymbols())];
    const g = groups.find((x) => x.id === selectedType);
    const groupSyms = g ? g.symbols : [];
    // Desktop parity: the same full selectable list (curated groups + THIS
    // account's custom symbols mapped to this category), never another account's.
    const extra = customSymbolsForCategory(selectedType).filter(s => !groupSyms.includes(s));
    const all = [...new Set([...groupSyms, ...extra])];
    return selectedType === 'crypto' ? all.slice(0, CRYPTO_SCAN_LIMIT) : all;
  }, [groups, selectedType, favTick]);

  const hidden: string[] = useMemo(() => readHiddenSymbols(), [hiddenTick]);

  const restoreHidden = () => {
    clearHiddenSymbols();
    setHiddenTick(t => t + 1);
    setGroups(getMobileSymbolGroups());
  };

  const FREE_ALL: string[] = useMemo(() => {
    try {
      const fs = FREE_SYMBOLS as Record<string, string[]>;
      return Object.values(fs).flat();
    } catch { return []; }
  }, []);

  const visibleSymbols = useMemo(() => {
    const isFavorites = selectedType === FAVORITE_CATEGORY_ID;
    return allCategorySymbols.filter(s => (isFavorites || !hidden.includes(s)) && s.toLowerCase().includes(q.toLowerCase()));
  }, [allCategorySymbols, hidden, q, selectedType]);

  // Expanded suggestions: ALL symbols across the 4 category markets + custom + hidden (desktop parity)
  const suggestions = useMemo(() => {
    const rawTerm = customInput.trim();
    const term = rawTerm.toUpperCase();
    if (!term) return [] as { sym: string; hidden: boolean; known: boolean }[];
    const hiddenSet = new Set(hidden);
    const visibleSet = new Set(allCategorySymbols);
    const out = getMobileAllSymbols()
      .filter((s) => s.includes(term) && !visibleSet.has(s))
      .slice(0, 24)
      .map((s) => ({ sym: s, hidden: hiddenSet.has(s), known: true }));
    // Brand-new symbol: normalize Binance/TradingView forms (BTCUSDT,
    // BINANCE:ETHBTC, NASDAQ:TSLA, ...) so the added symbol is the clean app
    // symbol with its exact chart mapping registered.
    const cat = (['forex', 'crypto', 'stocks', 'metals'].includes(selectedType)
      ? selectedType
      : detectMobileType(rawTerm)) as MarketType;
    const norm = normalizeSymbolInput(rawTerm, cat);
    const addSym = norm?.symbol || term.replace(/[^A-Z0-9.\-=]/g, '');
    if (addSym && !out.some((o) => o.sym === addSym) && !getMobileAllSymbols().includes(addSym)) {
      out.unshift({ sym: addSym, hidden: false, known: false });
    }
    return out;
  }, [customInput, hidden, allCategorySymbols, selectedType]);

  // Add a symbol: restore it if hidden, persist as custom, select it for analysis
  const addSymbol = (raw: string) => {
    const cat = (['forex', 'crypto', 'stocks', 'metals'].includes(selectedType)
      ? selectedType
      : detectMobileType(raw)) as MarketType;
    const norm = registerCustomSymbol(raw, cat);
    const s = norm?.symbol || (raw || '').trim().toUpperCase().replace(/[^A-Z0-9.\-=]/g, '');
    if (!s) return;
    try { unhideMobileSymbol(s); } catch {}
    try { addMobileCustomSymbol(s, cat); } catch {}
    setGroups(getMobileSymbolGroups());
    setSelectedSymbols((prev) => (prev.includes(s) ? prev : [...prev, s]));
    setCustomInput('');
    setHiddenTick((t) => t + 1);
  };

  const toggleSymbol = (sym: string) => {
    setSelectedSymbols(prev => prev.includes(sym) ? prev.filter(s => s !== sym) : [...prev, sym]);
  };

  // The star on the LEFT of a symbol adds/removes it from this account's
  // favorites list. Favorites are selectable here (manual) and in the radar.
  const toggleFavorite = (sym: string) => {
    setFavorites(toggleFavoriteSymbol(sym));
    setFavTick((t) => t + 1);
  };

  const selectAllInCategory = () => {
    if (!paid) return;
    const isFavorites = selectedType === FAVORITE_CATEGORY_ID;
    const all = allCategorySymbols.filter(s => isFavorites || !hidden.includes(s));
    const areAllSelected = all.length > 0 && all.every(s => selectedSymbols.includes(s));
    if (areAllSelected) {
      setSelectedSymbols(prev => prev.filter(s => !all.includes(s)));
    } else {
      setSelectedSymbols(prev => [...new Set([...prev, ...all])]);
    }
  };

  const removeSymbol = (sym: string) => {
    setSelectedSymbols(prev => prev.filter(s => s !== sym));
    if (selectedType === FAVORITE_CATEGORY_ID) { toggleFavorite(sym); return; }
    try { removeCustomTvEntry(sym); } catch {}
    const custom = readCustomSymbols();
    if (custom.includes(sym)) {
      writeCustomSymbols(custom.filter(s => s !== sym));
    } else {
      const hid = readHiddenSymbols();
      if (!hid.includes(sym)) writeHiddenSymbols([...hid, sym]);
    }
    setGroups(getMobileSymbolGroups());
    setHiddenTick((t) => t + 1);
  };

  const clearAll = () => { if (paid) setSelectedSymbols([]); };

  const uid = () => {
    try { return String(JSON.parse(localStorage.getItem('finalyze_user') || '{}')?.uid || 'anonymous'); }
    catch { return 'anonymous'; }
  };

  const analyze = async () => {
    const allSyms = [...new Set(selectedSymbols)].filter((s) => !hidden.includes(s));
    if (busy || allSyms.length === 0) return;
    setQuotaMsg(null);
    setCancelled(false);
    let targets = allSyms;
    // Paid-client analysis quota (desktop parity): 5 analyses per symbol per
    // UTC day, shared with automatic analysis.
    if (!isDev) {
      const email = (() => { try { return String(JSON.parse(localStorage.getItem('finalyze_user') || '{}')?.email || ''); } catch { return ''; } })();
      const q = consumeSymbolAnalyses(email, allSyms, isAr ? 'ar' : 'en');
      if (q.blocked.length > 0) setQuotaMsg(q.message || '');
      if (q.allowed.length === 0) return;
      targets = q.allowed;
    }
    setBusy(true); setProg(null); setResults([]); setFailed([]);
    // The same controller is used by the desktop results page, so one Stop
    // implementation serves both platforms.
    const signal = beginManualAnalysis();
    try {
      const r = await runMobileManual(targets, uid(), (p) => setProg(p), {
        timeframe: tf, tradingStyle: style, signal,
      });
      setResults(r.results); setFailed(r.failed);
      if (r.aborted || signal.aborted) setCancelled(true);
      if (r.results.length > 0) onDone(r.results);
      const vol = Math.max(0, Math.min(1, Number(readMobileAuto()?.volume ?? 0.5)));
      try { initAudio(); } catch {}
      if (r.failed.length > 0 && r.results.length === 0) {
        try { playFail(vol); } catch {}
      } else {
        const strong = r.results.some((s) => s.signal === 'strong_buy' || s.signal === 'strong_sell');
        const regular = r.results.some((s) => s.signal === 'buy' || s.signal === 'sell');
        if (strong || regular) {
          try { playSuccess(vol); } catch {}
          setTimeout(() => { try { playCompletion(vol); } catch {} }, 1200);
        } else {
          try { playCompletion(vol); } catch {}
        }
      }
    } finally {
      endManualAnalysis();
      setBusy(false); setProg(null);
    }
  };

  const pct = prog && prog.total > 0 ? Math.round((prog.index / prog.total) * 100) : 0;

  return (
    <div className="mt5-trade-overlay" onClick={onClose}>
      <div className="mt5-trade-panel" onClick={(e) => e.stopPropagation()} style={{ maxHeight: '92vh' }}>
        {/* One floating back arrow (MobileLayout) replaces this local button. */}
        <div className="mt5-trade-title" style={{ margin: 0, textAlign: 'left', marginBottom: 12 }}>{mobileT(lang, 'Manual Analysis', 'التحليل اليدوي')}</div>
        {quotaMsg && <div style={{ background: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.4)', color: '#fca5a5', padding: 10, borderRadius: 10, fontSize: 12, fontWeight: 700, marginBottom: 10 }}>{quotaMsg}</div>}

        <div style={{ fontSize: 12, fontWeight: 800, color: '#F59E0B', marginBottom: 6 }}>{mobileT(lang, 'Category', 'الفئة')}</div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
          {groups.map((g) => {
            const on = selectedType === g.id;
            return (
              <button key={g.id} onClick={() => { setSelectedType(g.id); setQ(''); }}
                style={{ padding: '8px 14px', borderRadius: 999, border: '1px solid ' + (on ? '#F59E0B' : '#2a2a2a'), background: on ? 'rgba(245,158,11,0.15)' : '#0a0a0a', color: on ? '#F59E0B' : '#888', fontSize: 13, fontWeight: 800, cursor: 'pointer' }}>
                {g.label}
              </button>
            );
          })}
          <button key={FAVORITE_CATEGORY_ID} onClick={() => { setSelectedType(FAVORITE_CATEGORY_ID); setQ(''); }}
            style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '8px 14px', borderRadius: 999, border: '1px solid ' + (selectedType === FAVORITE_CATEGORY_ID ? '#F59E0B' : '#2a2a2a'), background: selectedType === FAVORITE_CATEGORY_ID ? 'rgba(245,158,11,0.15)' : '#0a0a0a', color: selectedType === FAVORITE_CATEGORY_ID ? '#F59E0B' : '#888', fontSize: 13, fontWeight: 800, cursor: 'pointer' }}>
            <Star size={13} fill={selectedType === FAVORITE_CATEGORY_ID ? '#F59E0B' : 'none'} /> {mobileT(lang, 'Favorites', 'المفضلة')}
          </button>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 12 }}>
          <div>
            <div style={{ fontSize: 12, fontWeight: 800, color: '#F59E0B', marginBottom: 6, display: 'flex', alignItems: 'center', gap: 4 }}><Clock size={13} /> {mobileT(lang, 'Timeframe', 'الإطار')}</div>
            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
              {timeframeChoices.map((t) => {
                const locked = !paid && t.id !== '1d';
                const on = tf === t.id;
                return (
                  <button key={t.id} disabled={locked} onClick={() => setTf(t.id)}
                    style={{ padding: '7px 10px', borderRadius: 8, border: '1px solid ' + (on ? '#F59E0B' : '#2a2a2a'), background: on ? 'rgba(245,158,11,0.15)' : '#0a0a0a', color: locked ? '#444' : on ? '#F59E0B' : '#bbb', fontSize: 12, fontWeight: 800, cursor: locked ? 'not-allowed' : 'pointer', opacity: locked ? 0.4 : 1 }}>
                    {t.label}
                  </button>
                );
              })}
            </div>
          </div>
          <div>
            <div style={{ fontSize: 12, fontWeight: 800, color: '#F59E0B', marginBottom: 6, display: 'flex', alignItems: 'center', gap: 4 }}><Zap size={13} /> {mobileT(lang, 'Style', 'الأسلوب')}</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              { (isDev ? TRADING_STYLES : TRADING_STYLES.filter(s => s.id === 'day_trading')).map((st) => {
                const locked = false;
                const on = style === st.id;
                const lbl = STYLE_LBL[st.id] || { en: st.label, ar: st.label };
                return (
                  <button key={st.id} disabled={locked} onClick={() => setStyle(st.id as TradingStyle)}
                    style={{ padding: '7px 10px', borderRadius: 8, border: '1px solid ' + (on ? '#F59E0B' : '#2a2a2a'), background: on ? 'rgba(245,158,11,0.15)' : '#0a0a0a', color: locked ? '#444' : on ? '#F59E0B' : '#bbb', fontSize: 12, fontWeight: 800, cursor: locked ? 'not-allowed' : 'pointer', opacity: locked ? 0.4 : 1, textAlign: 'left' }}>
                    {isAr ? lbl.ar : lbl.en}{locked ? ' 🔒' : ''}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
          <div style={{ position: 'relative', flex: 1 }}>
            <Search size={15} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: '#666' }} />
            <input value={q} onChange={(e) => setQ(e.target.value.toUpperCase())} placeholder={mobileT(lang, 'Search symbol...', 'ابحث عن رمز...')}
              style={{ width: '100%', background: '#0a0a0a', border: '1px solid #2a2a2a', borderRadius: 10, padding: '10px 10px 10px 32px', color: '#fff', fontSize: 14, outline: 'none' }} />
          </div>
          <button onClick={selectAllInCategory} disabled={!paid}
            style={{ background: '#0a0a0a', border: '1px solid #2a2a2a', borderRadius: 10, padding: '10px 12px', color: '#F59E0B', fontSize: 12, fontWeight: 800, cursor: paid ? 'pointer' : 'not-allowed', whiteSpace: 'nowrap', opacity: paid ? 1 : 0.5 }}>{mobileT(lang, 'Select All', 'تحديد الكل')}</button>
          {selectedSymbols.length > 0 && (
            <button onClick={clearAll} disabled={!paid}
              style={{ background: 'none', border: 'none', color: '#888', fontSize: 12, cursor: paid ? 'pointer' : 'not-allowed', whiteSpace: 'nowrap', opacity: paid ? 1 : 0.5 }}>{mobileT(lang, 'Clear', 'مسح')}</button>
          )}
        </div>
        <div style={{ marginBottom: 10 }}>
          <div style={{ display: 'flex', gap: 6 }}>
            <div style={{ position: 'relative', flex: 1 }}>
              <Plus size={14} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: '#F59E0B' }} />
              <input value={customInput} onChange={(e) => setCustomInput(e.target.value.toUpperCase())}
                placeholder={mobileT(lang, 'Add any symbol from all markets (search suggestions)...', 'أضف أي رمز من كل الأسواق (ابحث واختر)...')}
                onKeyDown={(e) => { if (e.key === 'Enter') addSymbol(customInput); }}
                style={{ width: '100%', background: '#0a0a0a', border: '1px dashed rgba(245,158,11,0.4)', borderRadius: 10, padding: '9px 12px 9px 30px', color: '#fff', fontSize: 13, outline: 'none' }} />
            </div>
            <button onClick={() => addSymbol(customInput)}
              style={{ background: 'rgba(245,158,11,0.12)', border: '1px solid rgba(245,158,11,0.4)', borderRadius: 10, padding: '9px 14px', color: '#F59E0B', fontSize: 13, fontWeight: 800, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 4 }}>
              <Plus size={14} /> {isAr ? 'أضف' : 'Add'}
            </button>
          </div>
          {suggestions.length > 0 && (
            <div style={{ marginTop: 6, display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 6, maxHeight: 170, overflowY: 'auto', padding: 6, background: '#0a0a0a', border: '1px solid #2a2a2a', borderRadius: 10 }}>
              {suggestions.map((sg) => (
                <div key={sg.sym} onClick={() => addSymbol(sg.sym)}
                  style={{ padding: '8px 6px', borderRadius: 8, border: '1px solid #2a2a2a', background: '#111', color: sg.hidden ? '#60A5FA' : '#ddd', fontSize: 12, fontWeight: 800, cursor: 'pointer', textAlign: 'center' }}>
                  {sg.sym}
                  <div style={{ fontSize: 9, color: '#666', fontWeight: 600 }}>
                    {sg.hidden ? (isAr ? '↩ مسترد' : 'restore') : (!sg.known ? (isAr ? '✚ جديد' : 'new') : (isAr ? 'من الأسواق' : 'from markets'))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
        <div style={{ fontSize: 12, color: '#888', marginBottom: 6, display: 'flex', alignItems: 'center', gap: 8 }}>
          <span>{visibleSymbols.length} {mobileT(lang, 'symbols', 'رموز')} · {mobileT(lang, 'selected', 'المحدد')} <b style={{ color: '#F59E0B' }}>{selectedSymbols.length}</b></span>
          {hidden.length > 0 && (
            <button onClick={restoreHidden}
              style={{ marginLeft: 'auto', background: 'rgba(59,130,246,0.12)', border: '1px solid rgba(59,130,246,0.4)', color: '#60A5FA', borderRadius: 8, padding: '4px 8px', fontSize: 11, fontWeight: 800, cursor: 'pointer' }}>
              {isAr ? `إظهار المخفي (${hidden.length})` : `Show hidden (${hidden.length})`}
            </button>
          )}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 6, maxHeight: 200, overflowY: 'auto', marginBottom: 12 }}>
          {visibleSymbols.map((s) => {
            const on = selectedSymbols.includes(s);
            const locked = !paid && !FREE_ALL.includes(s);
            const isFav = favSet.has(s);
            return (
              <div key={s} onClick={() => { if (!locked) toggleSymbol(s); }}
                style={{ position: 'relative', padding: '10px 16px', borderRadius: 10, border: '1px solid ' + (on ? '#F59E0B' : '#2a2a2a'), background: locked ? '#151515' : on ? 'rgba(245,158,11,0.15)' : '#0a0a0a', color: locked ? '#555' : on ? '#F59E0B' : '#ddd', fontSize: 12, fontWeight: 800, cursor: locked ? 'not-allowed' : 'pointer', textAlign: 'center', opacity: locked ? 0.55 : 1 }}>
                {/* Yellow star on the LEFT makes any symbol part of the shared favorites list. */}
                <span onClick={(e) => { e.stopPropagation(); toggleFavorite(s); }}
                  title={isFav ? (isAr ? 'إزالة من المفضلة' : 'Remove from favorites') : (isAr ? 'إضافة إلى المفضلة' : 'Add to favorites')}
                  style={{ position: 'absolute', left: 4, top: '50%', transform: 'translateY(-50%)', color: isFav ? '#F59E0B' : '#555', cursor: 'pointer', display: 'flex' }}>
                  <Star size={12} fill={isFav ? '#F59E0B' : 'none'} />
                </span>
                {on && <span style={{ position: 'absolute', top: 3, right: 5, fontSize: 10, color: '#F59E0B' }}>✓</span>}
                {locked && <span style={{ position: 'absolute', top: 3, right: 5, fontSize: 10 }}>🔒</span>}
                {s}
                {!locked && (
                  <span onClick={(e) => { e.stopPropagation(); removeSymbol(s); }} style={{ position: 'absolute', bottom: 2, right: 5, color: '#666' }}><Trash2 size={10} /></span>
                )}
              </div>
            );
          })}
        </div>
        <button onClick={analyze} disabled={busy || selectedSymbols.length === 0}
          style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: '14px', borderRadius: 12, border: 'none', background: (selectedSymbols.length === 0) ? '#2a2a2a' : '#F59E0B', color: (selectedSymbols.length === 0) ? '#666' : '#000', fontSize: 15, fontWeight: 900, cursor: busy ? 'not-allowed' : 'pointer', opacity: busy ? 0.6 : 1 }}>
          {busy ? <Loader2 size={16} style={{ animation: 'spin 1s linear infinite' }} /> : <Play size={16} />}
          {busy ? mobileT(lang, 'Analyzing...', 'جارٍ التحليل...') : mobileT(lang, 'Analyze', 'حلّل')}
        </button>
        {busy && (
          <button
            onClick={() => stopManualAnalysis()}
            style={{ width: '100%', marginTop: 8, padding: '12px', borderRadius: 12, border: '2px solid rgba(255,80,80,0.6)', background: 'rgba(255,80,80,0.15)', color: '#ff8888', fontSize: 14, fontWeight: 900, cursor: 'pointer' }}
          >
            {mobileT(lang, 'Stop Analysis', 'إيقاف التحليل')}
          </button>
        )}
        {cancelled && !busy && (
          <div style={{ marginTop: 8, textAlign: 'center', fontSize: 12, fontWeight: 800, color: '#F59E0B' }}>
            {mobileT(lang, 'Analysis stopped. Completed signals were kept.', 'تم إيقاف التحليل. تم الاحتفاظ بالإشارات المكتملة.')}
          </div>
        )}
        {prog && (
          <div style={{ marginTop: 12, background: '#0a0a0a', border: '1px solid #2a2a2a', borderRadius: 10, padding: '10px 12px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 700 }}>
              <Loader2 size={14} style={{ animation: 'spin 1s linear infinite', color: '#F59E0B' }} />
              <span style={{ flex: 1 }}>{prog.current}</span>
              <span style={{ color: '#F59E0B' }}>{pct}%</span>
            </div>
            <div style={{ height: 6, borderRadius: 3, background: '#2a2a2a', marginTop: 8, overflow: 'hidden' }}>
              <div style={{ height: '100%', width: pct + '%', background: '#F59E0B', transition: 'width 0.3s' }} />
            </div>
          </div>
        )}
        {results.length > 0 && results.map((r) => (
          <div key={r.symbol} style={{ marginTop: 12, background: '#0a0a0a', border: '1px solid rgba(0,255,136,0.3)', borderRadius: 10, padding: '12px 14px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 15, fontWeight: 800 }}>
              <CheckCircle2 size={16} style={{ color: '#00ff88' }} />
              {r.symbol}
              <span style={{ marginLeft: 'auto', fontSize: 12, padding: '4px 10px', borderRadius: 999, background: String(r.signal).includes('buy') ? 'rgba(0,255,136,0.15)' : 'rgba(255,51,51,0.15)', color: String(r.signal).includes('buy') ? '#00ff88' : '#ff5555' }}>
                {String(r.signal).toUpperCase()} {r.confidence}%
              </span>
            </div>
            <div style={{ fontSize: 12, color: '#aaa', marginTop: 6 }}>{(r.summary || '').slice(0, 200)}</div>
          </div>
        ))}
        {failed.length > 0 && failed.map((f, i) => (
          <div key={i} style={{ marginTop: 8, display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: '#fca5a5' }}>
            <XCircle size={14} /> {f}
          </div>
        ))}
      </div>
    </div>
  );
}