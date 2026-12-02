import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  ExternalLink,
  Link2,
  Loader2,
  Monitor,
  Power,
  Radio,
  RefreshCw,
  Rocket,
  Server,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import { Language } from '../lib/i18n';
import { useDeploymentMode } from '../hooks/useDeploymentMode';
import {
  currentRenderOrigin,
  fetchDeploymentStatus,
  saveDeploymentRenderUrl,
  setDeploymentMode,
  triggerDeployment,
  wakeRender,
  type DeploymentMode,
  type DeploymentStatus,
} from '../services/deploymentMode';

interface Props {
  lang: Language;
}

type Notice = { kind: 'ok' | 'err' | 'info'; text: string } | null;

const MODES: Array<{
  id: Exclude<DeploymentMode, 'off'>;
  ar: string;
  en: string;
  icon: React.ComponentType<{ size?: number }>;
  color: string;
  descAr: string;
  descEn: string;
}> = [
  {
    id: 'vercel',
    ar: 'Vercel',
    en: 'Vercel',
    icon: Cloud,
    color: '#3b82f6',
    descAr: 'الموقع الرسمي يعمل على Vercel.',
    descEn: 'The production site runs on Vercel.',
  },
  {
    id: 'local',
    ar: 'محلي',
    en: 'Local',
    icon: Monitor,
    color: '#f59e0b',
    descAr: 'التصفح متاح للعملاء، لكن التحليل والتداول متوقفان مؤقتاً.',
    descEn: 'Clients may browse, but analysis and trading are paused.',
  },
  {
    id: 'render',
    ar: 'Render',
    en: 'Render',
    icon: Server,
    color: '#10b981',
    descAr: 'الموقع الرسمي يعمل على Render مع إيقاظ مستمر.',
    descEn: 'The production site runs on Render with continuous wake.',
  },
];

function errorText(e: unknown, isAr: boolean): string {
  const code = String((e as any)?.message || e || '');
  if (code === 'sign_in_required') {
    return isAr ? 'سجّل الدخول بحساب المطور أولاً.' : 'Sign in with the developer account first.';
  }
  if (code === 'developer_only') {
    return isAr ? 'هذا الإجراء لحساب المطور فقط.' : 'This action is for the developer account only.';
  }
  return isAr ? `تعذر تنفيذ الطلب (${code || 'unknown'}).` : `Request failed (${code || 'unknown'}).`;
}

export default function DeploymentPanel({ lang }: Props) {
  const isAr = lang === 'ar';
  const state = useDeploymentMode();
  const [status, setStatus] = useState<DeploymentStatus | null>(null);
  const [statusError, setStatusError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [urlDraft, setUrlDraft] = useState(state.renderUrl || currentRenderOrigin());

  useEffect(() => {
    setUrlDraft((prev) => prev || state.renderUrl || currentRenderOrigin());
  }, [state.renderUrl]);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const next = await fetchDeploymentStatus();
        if (alive) { setStatus(next); setStatusError(''); }
      } catch (e) {
        if (alive) setStatusError(errorText(e, isAr));
      }
    })();
    return () => { alive = false; };
  }, [isAr]);

  const activeMode = state.mode === 'off' ? null : state.mode;

  const flash = (kind: 'ok' | 'err' | 'info', text: string) => {
    setNotice({ kind, text });
    window.setTimeout(() => setNotice(null), 5000);
  };

  const chooseMode = async (mode: DeploymentMode) => {
    setBusy(`mode:${mode}`);
    try {
      await setDeploymentMode(mode);
      flash('ok', isAr ? 'تم تحديث وضع النشر على جميع الأجهزة.' : 'Deployment mode updated on every device.');
    } catch (e) {
      flash('err', errorText(e, isAr));
    } finally {
      setBusy(null);
    }
  };

  const toggleMode = (mode: Exclude<DeploymentMode, 'off'>) => {
    void chooseMode(activeMode === mode ? 'off' : mode);
  };

  const deploy = async (provider: 'vercel' | 'render') => {
    setBusy(`deploy:${provider}`);
    try {
      const result = await triggerDeployment(provider);
      if (result.ok) {
        flash('ok', isAr ? `تم إرسال أمر النشر إلى ${provider}.` : `Deployment triggered on ${provider}.`);
      } else {
        flash('err', isAr ? `فشل طلب النشر (${result.status}).` : `Deployment request failed (${result.status}).`);
      }
    } catch (e) {
      flash('err', errorText(e, isAr));
    } finally {
      setBusy(null);
    }
  };

  const saveUrl = async () => {
    const url = urlDraft.trim().replace(/\/+$/, '');
    if (url) {
      try {
        const parsed = new URL(url);
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new Error('invalid_url');
      } catch {
        flash('err', isAr ? 'أدخل رابطاً صحيحاً يبدأ بـ https://' : 'Enter a valid URL starting with https://');
        return;
      }
    }
    setBusy('url');
    try {
      await saveDeploymentRenderUrl(url);
      flash('ok', isAr ? 'تم حفظ رابط Render.' : 'Render URL saved.');
    } catch (e) {
      flash('err', errorText(e, isAr));
    } finally {
      setBusy(null);
    }
  };

  const wakeNow = async () => {
    const origin = urlDraft.trim().replace(/\/+$/, '') || currentRenderOrigin();
    if (!origin) {
      flash('err', isAr ? 'احفظ رابط Render أولاً.' : 'Save the Render URL first.');
      return;
    }
    setBusy('wake');
    try {
      const result = await wakeRender(origin);
      if (result.ok) {
        flash('ok', isAr ? 'تم إرسال نبضة إيقاظ إلى Render.' : 'Render wake-up ping sent.');
      } else {
        flash('err', isAr ? `فشل إيقاظ Render (${result.status}).` : `Render wake-up failed (${result.status}).`);
      }
    } catch (e) {
      flash('err', errorText(e, isAr));
    } finally {
      setBusy(null);
    }
  };

  const badge = (configured: boolean, label: string) => (
    <span
      className="inline-flex items-center gap-1.5 text-[11px] font-black px-2.5 py-1 rounded-full"
      style={{
        color: configured ? '#34d399' : '#fbbf24',
        background: configured ? 'rgba(16,185,129,0.12)' : 'rgba(245,158,11,0.12)',
        border: `1px solid ${configured ? 'rgba(16,185,129,0.35)' : 'rgba(245,158,11,0.35)'}`,
      }}
    >
      {configured ? <CheckCircle2 size={12} /> : <AlertTriangle size={12} />}
      {label}
    </span>
  );

  return (
    <div className="space-y-5" dir={isAr ? 'rtl' : 'ltr'}>
      <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 md:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-lg md:text-[22px] font-black text-brand-text flex items-center gap-2">
              <Rocket size={20} className="text-[#F59E0B]" />
              {isAr ? 'وضع النشر' : 'Deployment mode'}
            </h3>
            <p className="text-xs md:text-sm text-brand-text/55 font-semibold mt-1">
              {isAr
                ? 'اختيار واحد فقط يعمل في كل مرة. التغيير يصل إلى سطح المكتب والهاتف فوراً.'
                : 'Only one mode is active at a time. A change reaches desktop and phone instantly.'}
            </p>
          </div>
          {state.mode === 'off' ? (
            <span className="text-[11px] font-black px-3 py-1.5 rounded-full text-red-300 bg-red-500/10 border border-red-500/35">
              {isAr ? 'الموقع مغلق للعملاء' : 'Site closed to clients'}
            </span>
          ) : (
            <span className="text-[11px] font-black px-3 py-1.5 rounded-full text-emerald-300 bg-emerald-500/10 border border-emerald-500/35">
              {isAr ? 'الوضع الحالي: ' : 'Current: '}{state.mode.toUpperCase()}
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mt-4">
          {MODES.map((m) => {
            const active = activeMode === m.id;
            const Icon = m.icon;
            const loading = busy === `mode:${m.id}` || (active && busy === 'mode:off');
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => toggleMode(m.id)}
                disabled={!!busy}
                className="text-start rounded-2xl border p-4 transition-all disabled:opacity-60"
                style={{
                  background: active ? `${m.color}1f` : 'rgba(255,255,255,0.025)',
                  borderColor: active ? `${m.color}aa` : 'rgba(255,255,255,0.10)',
                  boxShadow: active ? `0 0 0 1px ${m.color}55 inset` : 'none',
                }}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2" style={{ color: active ? m.color : undefined }}>
                    <Icon size={20} />
                    <span className="font-black text-base md:text-lg">{isAr ? m.ar : m.en}</span>
                  </div>
                  {active ? (
                    <span className="text-[10px] font-black px-2 py-1 rounded-full" style={{ color: m.color, background: `${m.color}22` }}>
                      {isAr ? 'مفعّل' : 'ACTIVE'}
                    </span>
                  ) : (
                    <Power size={16} className="opacity-35" />
                  )}
                </div>
                <p className="text-[11px] md:text-xs leading-relaxed text-brand-text/55 font-semibold mt-2">
                  {isAr ? m.descAr : m.descEn}
                </p>
                <div className="mt-3 text-[11px] font-black" style={{ color: active ? '#f87171' : m.color }}>
                  {loading
                    ? (isAr ? 'جارٍ الحفظ…' : 'Saving…')
                    : active
                      ? (isAr ? 'اضغط للإيقاف' : 'Tap to disable')
                      : (isAr ? 'اضغط للتفعيل' : 'Tap to activate')}
                </div>
              </button>
            );
          })}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void chooseMode(state.mode === 'off' ? 'vercel' : 'off')}
            disabled={!!busy}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl border text-xs font-black transition-colors disabled:opacity-60"
            style={{
              color: state.mode === 'off' ? '#34d399' : '#fca5a5',
              borderColor: state.mode === 'off' ? 'rgba(16,185,129,0.4)' : 'rgba(239,68,68,0.4)',
              background: state.mode === 'off' ? 'rgba(16,185,129,0.08)' : 'rgba(239,68,68,0.08)',
            }}
          >
            {state.mode === 'off' ? <RefreshCw size={15} /> : <Power size={15} />}
            {state.mode === 'off'
              ? (isAr ? 'إعادة تشغيل الموقع (Vercel)' : 'Re-enable site (Vercel)')
              : (isAr ? 'إيقاف الموقع عن العملاء' : 'Close site to clients')}
          </button>
          <span className="text-[11px] text-brand-text/45 font-semibold">
            {isAr
              ? 'المطور يستطيع الدخول والعمل في كل الأوضاع.'
              : 'The developer can sign in and work in every mode.'}
          </span>
        </div>
      </div>

      <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 md:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-base md:text-lg font-black text-brand-text flex items-center gap-2">
            <Zap size={18} className="text-[#F59E0B]" />
            {isAr ? 'نشر فوري' : 'Deploy now'}
          </h4>
          <div className="flex flex-wrap gap-2">
            {badge(!!status?.vercelHook, status?.vercelHook
              ? (isAr ? 'Vercel جاهز' : 'Vercel ready')
              : (isAr ? 'VERCEL_DEPLOY_HOOK_URL غير مضبوط' : 'VERCEL_DEPLOY_HOOK_URL missing'))}
            {badge(!!status?.renderHook, status?.renderHook
              ? (isAr ? 'Render جاهز' : 'Render ready')
              : (isAr ? 'RENDER_DEPLOY_HOOK_URL غير مضبوط' : 'RENDER_DEPLOY_HOOK_URL missing'))}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => void deploy('vercel')}
            disabled={!status?.vercelHook || !!busy}
            className="flex items-center justify-center gap-2 px-4 py-3 rounded-xl font-black text-sm text-white transition-all disabled:opacity-45 disabled:cursor-not-allowed"
            style={{ background: '#2563eb' }}
          >
            {busy === 'deploy:vercel' ? <Loader2 size={17} className="animate-spin" /> : <Cloud size={17} />}
            {isAr ? 'نشر الآن على Vercel' : 'Deploy now on Vercel'}
          </button>
          <button
            type="button"
            onClick={() => void deploy('render')}
            disabled={!status?.renderHook || !!busy}
            className="flex items-center justify-center gap-2 px-4 py-3 rounded-xl font-black text-sm text-white transition-all disabled:opacity-45 disabled:cursor-not-allowed"
            style={{ background: '#059669' }}
          >
            {busy === 'deploy:render' ? <Loader2 size={17} className="animate-spin" /> : <Server size={17} />}
            {isAr ? 'نشر الآن على Render' : 'Deploy now on Render'}
          </button>
        </div>
        {statusError && (
          <p className="text-[11px] text-amber-300 font-semibold flex items-center gap-1.5">
            <AlertTriangle size={13} /> {statusError}
          </p>
        )}
        <p className="text-[11px] text-brand-text/45 font-semibold">
          {isAr
            ? 'الأزرار تتعطّل تلقائياً إذا كان خطاف النشر غير موجود في متغيرات بيئة الخادم.'
            : 'Buttons stay disabled automatically when the deploy-hook environment variable is absent.'}
        </p>
      </div>

      <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 md:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-base md:text-lg font-black text-brand-text flex items-center gap-2">
            <Radio size={18} className="text-emerald-400" />
            {isAr ? 'إيقاظ Render المستمر' : 'Render continuous wake'}
          </h4>
          <span className="text-[11px] font-black text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 px-2.5 py-1 rounded-full">
            {isAr ? 'كل 10 دقائق' : 'Every 10 minutes'}
          </span>
        </div>

        <div className="space-y-2">
          <label className="text-xs font-black text-brand-text/65 flex items-center gap-1.5">
            <Link2 size={14} /> {isAr ? 'رابط Render العام' : 'Render public URL'}
          </label>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="url"
              value={urlDraft}
              onChange={(e) => setUrlDraft(e.target.value)}
              placeholder="https://your-service.onrender.com"
              dir="ltr"
              className="flex-1 min-w-0 px-3 py-2.5 rounded-xl bg-black/30 border border-white/10 text-sm font-mono text-brand-text outline-none focus:border-emerald-500/60"
            />
            <button
              type="button"
              onClick={() => setUrlDraft(currentRenderOrigin())}
              className="px-3 py-2.5 rounded-xl border border-white/10 bg-white/5 text-xs font-black text-brand-text/70 hover:bg-white/10"
            >
              <ExternalLink size={14} className="inline-block me-1" />
              {isAr ? 'الرابط الحالي' : 'Current URL'}
            </button>
            <button
              type="button"
              onClick={() => void saveUrl()}
              disabled={!!busy}
              className="px-4 py-2.5 rounded-xl bg-[#F59E0B] text-black text-xs font-black disabled:opacity-60"
            >
              {busy === 'url' ? <Loader2 size={14} className="animate-spin inline-block" /> : (isAr ? 'حفظ الرابط' : 'Save URL')}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void wakeNow()}
            disabled={!!busy}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 text-emerald-300 text-xs font-black disabled:opacity-60"
          >
            {busy === 'wake' ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />}
            {isAr ? 'إيقاظ Render الآن' : 'Wake Render now'}
          </button>
          {state.updatedAt > 0 && (
            <span className="text-[10px] text-brand-text/35 font-semibold">
              {isAr ? 'آخر تحديث: ' : 'Last update: '}
              {new Date(state.updatedAt).toLocaleString(isAr ? 'ar' : 'en')}
              {state.updatedBy ? ` — ${state.updatedBy}` : ''}
            </span>
          )}
        </div>

        <p className="text-[11px] leading-relaxed text-brand-text/50 font-semibold">
          {isAr
            ? 'النبضة تعمل داخل التطبيق أثناء فتحه، وGitHub Actions يرسل نبضة كل 10 دقائق حتى عند إغلاقه. أضف السر RENDER_APP_URL في المستودع لتشغيل الإيقاظ الخارجي.'
            : 'The in-app pulse runs while the app is open, and GitHub Actions sends a pulse every 10 minutes even when it is closed. Add the RENDER_APP_URL repository secret for the external wake.'}
        </p>
        <div className="flex items-start gap-2 rounded-xl border border-blue-500/20 bg-blue-500/[0.06] p-3">
          <ShieldCheck size={15} className="text-blue-300 shrink-0 mt-0.5" />
          <p className="text-[11px] leading-relaxed text-blue-100/70 font-semibold">
            {isAr
              ? 'بعد أول نشر على Render: أضف نطاق الخدمة الجديد في Firebase Authentication ← Authorized domains، ثم أضف متغيرات RENDER_DEPLOY_HOOK_URL و RENDER_APP_URL في Render.'
              : 'After the first Render deploy: add the new service domain under Firebase Authentication → Authorized domains, then set RENDER_DEPLOY_HOOK_URL and RENDER_APP_URL in Render.'}
          </p>
        </div>
      </div>

      {notice && (
        <div
          className="rounded-xl border px-4 py-3 text-xs font-bold flex items-start gap-2"
          style={{
            color: notice.kind === 'ok' ? '#6ee7b7' : notice.kind === 'err' ? '#fca5a5' : '#93c5fd',
            background: notice.kind === 'ok' ? 'rgba(16,185,129,0.10)' : notice.kind === 'err' ? 'rgba(239,68,68,0.10)' : 'rgba(59,130,246,0.10)',
            borderColor: notice.kind === 'ok' ? 'rgba(16,185,129,0.35)' : notice.kind === 'err' ? 'rgba(239,68,68,0.35)' : 'rgba(59,130,246,0.35)',
          }}
        >
          {notice.kind === 'ok' ? <CheckCircle2 size={15} className="shrink-0" /> : <AlertTriangle size={15} className="shrink-0" />}
          {notice.text}
        </div>
      )}
    </div>
  );
}
