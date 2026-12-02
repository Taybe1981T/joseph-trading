import React, { useState, useEffect, useCallback, useRef } from 'react';
import { ArrowLeft, Save } from 'lucide-react';
import { MobileBottomNav, MobileTab } from './MobileBottomNav';
import { MobileHeader } from './MobileHeader';
import { MobileHome } from './MobileHome';
import { MobileQuotes, MobileQuote } from './MobileQuotes';
import { useLiveQuotes } from './useLiveQuotes';
import { MobilePositions, MobilePosition } from './MobilePositions';
import { MobileNewTrade } from './MobileNewTrade';
import { MobileSettings, MobileSystem } from './MobileSettings';
import { MobileProfile } from './MobileProfile';
import { MobileTradeDialog } from './MobileTradeDialog';
import { MobileSignalDetail } from './MobileSignalDetail';
import AnalysisDetailPage from '../AnalysisDetailPage';
import { Language } from '../../lib/i18n';
import { dedupeSignals, topPerCategory, attachCategories } from '../../lib/signalFeed';
import { isDeveloperEmail, DEVELOPER_EMAILS, clientDocId } from '../../lib/clientIds';
import { isGoogleOrMicrosoftEmail } from '../../lib/authPolicy';
import { installUiClickSound } from '../../lib/uiClickSound';
import {
  detectMobileMode,
  isMobilePlanClient,
  mobilePaidMode,
  setMobilePaidMode,
  mobileFreeModeChosen,
  setMobileFreeModeChosen,
  readMobileSubscription,
  mobileSubscriptionActive,
} from '../../lib/mobileMode';
import { fetchUserGrants, activateClientPlan, revokeClientPlanGrants, toMillis as grantTimeMillis } from '../../services/paymentRequests';
import { MobileAnalysis } from './MobileAnalysis';
import { readMobileAuto, isMobileRadarOn, startMobileRadar, stopMobileRadar, getMobileRadarProgress, subscribeMobileRadar, subscribeMobileLiveRadar, isMobileRadarPersisted, readMobileRadarResume, mobileSignalsStorageKey, publishMobileShared } from '../../services/mobileAnalysisEngine';
import { MobileManualSheet } from './MobileManualSheet';
import { MobileClientMonitor } from './MobileClientMonitor';
import TransactionsPage from '../TransactionsPage';
import { useMobileSignalAlert } from './useMobileSignalAlert';
import { AnalysisResult, SignalType } from '../../types';
import {
  isMobileAutoTradeOn,
  setMobileAutoTrade,
  listMobileTrades,
  readMobileAccount,
  syncMobileAutoEngine,
  closeMobileTrade,
  detectMobileTradeCategory,
  startMobilePositionManager,
  stopMobilePositionManager,
  openMobileManualTrade,
  stampMobileLegacyTradeModes,
  mobileTradeUser,
  publishMobileDevBook,
} from '../../services/mobileTradeBridge';
import { auth, db } from '../../lib/firebase';
import { signInWithRedirect, getRedirectResult, GoogleAuthProvider, signOut, onAuthStateChanged } from 'firebase/auth';
import { collection, getDocs, doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore';
import StorePage from '../StorePage';
import PaymentModal from '../PaymentModal';
import type { StoreBot } from '../../services/storeService';
import { fetchStoreBots } from '../../services/storeService';
import type { PaymentSession } from '../../services/paymentSession';
import { getLivePrices, calcPnl, isMarketOpen, getTradeStore } from '../../services/paperTradingService';
import { pollMirrorEvents, listenMirrorEvents, broadcastMirrorEvent, clearEventFor } from '../../services/tradeMirror';
import { publishSharedSignals, applySignalTombstones, readSharedSignalFeed } from '../../services/sharedSignals';
import { startDevSettingsSync, startClientEntrySettingsMirror, DEV_SETTINGS_EVENT } from '../../services/devSettingsSync';
import { rememberBuyerEmail, setCurrentUserEmail } from '../../lib/clientScope';
import { stackedPlanExpiry } from '../../lib/planPeriod';
import { deploymentFeatureAllowed, deploymentBlockedMessage } from '../../services/deploymentMode';
import { useDeploymentMode } from '../../hooks/useDeploymentMode';
import DeploymentGate from '../DeploymentGate';

interface MobileSignal {
  symbol: string;
  type: 'buy' | 'sell';
  price: number;
  change: number;
  changePercent: number;
}

const TITLES: Record<MobileTab, string> = {
  home: 'Joseph.Trading', quotes: 'Market Watch', positions: 'Open Positions', trade: 'Trading Platform',
  settings: 'Settings', profile: 'Profile', analysis: 'Auto Analysis', manual: 'Manual Analysis', store: 'Store', clients: 'Clients', transactions: 'My Transactions',
};

export function MobileLayout({ children }: { children?: React.ReactNode }) {
  const quotes = useLiveQuotes();
  const [tab, setTab] = useState<MobileTab>('home');
  // ONE back icon lives in MobileHeader. These two nested-panel states tell it
  // whether "back" means "leave this settings sub-page/panel" first.
  const [settingsSystem, setSettingsSystem] = useState<MobileSystem | null>(null);
  const [radarSettingsOpen, setRadarSettingsOpen] = useState(false);
  // Bumped by the floating Save button; editable screens flush drafts on change.
  const [saveTick, setSaveTick] = useState(0);
  // The phone shell owns the only back arrow. The store reports its internal
  // depth so that arrow can step back a level before leaving the tab.
  const [storeBackDepth, setStoreBackDepth] = useState(0);
  const [storeBackSignal, setStoreBackSignal] = useState(0);
  // Back-navigation history: every section jump pushes the previous tab, Back pops it (desktop parity: always a way back)
  const histRef = useRef<MobileTab[]>([]);
  const goTab = useCallback((t: MobileTab) => {
    if (t !== 'settings') setSettingsSystem(null);
    if (t !== 'analysis') setRadarSettingsOpen(false);
    setTab((cur) => {
      if (cur !== t && histRef.current[histRef.current.length - 1] !== cur) histRef.current.push(cur);
      return t;
    });
  }, []);
  const goBack = useCallback(() => {
    setSettingsSystem(null);
    setRadarSettingsOpen(false);
    const prev = histRef.current.pop();
    setTab(prev || 'home');
  }, []);
  const goHome = useCallback(() => {
    histRef.current = [];
    setSettingsSystem(null);
    setRadarSettingsOpen(false);
    setTab('home');
  }, []);
  const [dialog, setDialog] = useState<MobileQuote | null>(null);
  useEffect(() => {
    const cleanup = installUiClickSound();
    return cleanup;
  }, []);
  const [alert, setAlert] = useState<string | null>(null);
  const [auto, setAuto] = useState(() => isMobileAutoTradeOn());
  // ── Auto-analysis (radar): ONE source of truth = the mobile engine ────────
  // The header button, the progress bar and the analysis tab all subscribe to
  // the same engine state, so they can never disagree or flicker ON/START.
  // Run state is persisted in sessionStorage: a refresh resumes an interrupted
  // scan, closing the app clears it (fresh open → START and stopped).
  const [autoAnalysisOn, setAutoAnalysisOn] = useState(() => isMobileRadarOn() || isMobileRadarPersisted());
  // Seed from the engine — or from the persisted resume point after a refresh —
  // so the bar is visible immediately on remount instead of after a poll.
  const [radarProgress, setRadarProgress] = useState<{ current: string; total: number; index: number; category?: string; catIndex?: number; catTotal?: number } | null>(() => {
    const p = getMobileRadarProgress();
    if (p) return { current: p.current, total: p.total, index: p.index, category: p.category, catIndex: p.catIndex, catTotal: p.catTotal };
    if (isMobileRadarPersisted()) {
      const r = readMobileRadarResume();
      if (r) return { current: r.symbol, total: r.total, index: r.index, category: r.category };
    }
    return null;
  });
  useEffect(() => subscribeMobileRadar(({ running, progress }) => {
    setAutoAnalysisOn((prev) => (prev === running ? prev : running));
    setRadarProgress((prev) => {
      if (!progress) return prev === null ? prev : null;
      if (prev && prev.current === progress.current && prev.total === progress.total && prev.index === progress.index && prev.category === progress.category) return prev;
      return { current: progress.current, total: progress.total, index: progress.index, category: progress.category, catIndex: progress.catIndex, catTotal: progress.catTotal };
    });
  }), []);
  const toggleAutoAnalysis = useCallback(() => {
    // Instant, deterministic response: the button flips on the same tap and the
    // engine (not a storage poll) is the single source of truth afterwards.
    if (isMobileRadarOn()) { stopMobileRadar(); return; }
    const info = detectMobileMode();
    // Show the bar on the same tap, before any network round-trip; the engine
    // replaces it with the first real symbol a few milliseconds later.
    setRadarProgress({ current: '…', total: 0, index: 0 });
    setAutoAnalysisOn(true);
    // Manual start always begins at symbol #1; resume only happens on refresh.
    void startMobileRadar(info.uid, info.email, undefined, undefined, { immediate: true });
  }, []);
  const [sound, setSound] = useState(true);
  const [lang, setLang] = useState<Language>(() => {
    try {
      const s = localStorage.getItem('language');
      return (s === 'ar' || s === 'en') ? (s as Language) : 'en';
    } catch { return 'en'; }
  });
  const [isDark, setIsDark] = useState(() => {
    try { return localStorage.getItem('theme') !== 'light'; } catch { return true; }
  });
  const [signals, setSignals] = useState<MobileSignal[]>([]);
  const [fullSignals, setFullSignals] = useState<AnalysisResult[]>([]);
  // Live signals emitted by THIS device's radar pass. The shared-feed poll only
  // sees signals after a category/scan publishes them, so without this the phone
  // showed every category at once at the end (unlike the desktop live display).
  const [liveRadarSignals, setLiveRadarSignals] = useState<AnalysisResult[]>([]);
  const [detail, setDetail] = useState<AnalysisResult | null>(null);
  const [positions, setPositions] = useState<MobilePosition[]>([]);
  const [closedTrades, setClosedTrades] = useState<any[]>([]);
  const [balance, setBalance] = useState(10000);
  const [equity, setEquity] = useState(10000);
  const [selSym, setSelSym] = useState<string | null>(null);
  const [showStore, setShowStore] = useState(false);
  // ── Store + payment (desktop parity) ───────────────────────────────────
  // The mobile tab renders the SAME <StorePage> the desktop site uses, and a
  // purchase is handed to the SAME <PaymentModal>, so every product, plan,
  // price and payment method is identical on both. A client (not only a
  // developer) can buy, exactly like on the site.
  const [storePlan, setStorePlan] = useState<{ amount: number; label: string; durationDays: number; planUnit?: string; planUnits?: number } | null>(null);
  const [storeBot, setStoreBot] = useState<StoreBot | null>(null);
  const [resumeSessionId, setResumeSessionId] = useState<string | null>(null);
  const [mobileSub, setMobileSub] = useState<{ label: string; amount: number; expiryDate: string } | null>(() => {
    // Strict owner read: the stored record must belong to the account signed in
    // on THIS device. A guest or another account never sees it.
    const sub = readMobileSubscription();
    return sub ? { label: sub.label, amount: sub.amount, expiryDate: sub.expiryDate } : null;
  });
  // Paid mode / explicit free-mode choice — SAME per-account keys as the desktop
  // site, so a client can move between paid and free on either device and the
  // other side follows.
  const [planPaid, setPlanPaid] = useState<boolean>(() => mobilePaidMode());
  const [freeChosen, setFreeChosen] = useState<boolean>(() => mobileFreeModeChosen());
  // Seed from the cached identity so the header radar button is usable on the
  // very first tap (before Firebase's auth round-trip resolves). The auth effect
  // below corrects this if the real account differs.
  const [isDev, setIsDev] = useState(() => detectMobileMode().mode === 'developer');
  // ── Developer settings: ONE account across phone + desktop ───────────────
  // A manual change on either device is published to `shared_settings/dev_sync`
  // and applied here within ~1 s. Clients never start this sync.
  useEffect(() => {
    if (!isDev) return;
    return startDevSettingsSync({ isDeveloper: true });
  }, [isDev]);
  useEffect(() => {
    const onRemote = (ev: Event) => {
      const keys = ((ev as CustomEvent)?.detail?.keys || []) as string[];
      if (keys.length === 0) return;
      const has = (k: string) => keys.includes(k);
      if (has('paper_trading_auto_trade')) setAuto(isMobileAutoTradeOn());
      if (has('language')) {
        try {
          const v = localStorage.getItem('language');
          if (v === 'ar' || v === 'en') setLang(v as Language);
        } catch {}
      }
      if (has('theme')) {
        try { setIsDark(localStorage.getItem('theme') !== 'light'); } catch {}
      }
    };
    window.addEventListener(DEV_SETTINGS_EVENT, onRemote as EventListener);
    return () => window.removeEventListener(DEV_SETTINGS_EVENT, onRemote as EventListener);
  }, []);
  // Initialise from storage (not '') so the plan-restore effect sees the real
  // identity on the very first render instead of treating a returning client as
  // a guest and wiping their stored plan.
  const [email, setEmail] = useState<string>(() => {
    try {
      const raw = localStorage.getItem('finalyze_user');
      return raw ? String(JSON.parse(raw)?.email || '').toLowerCase().trim() : '';
    } catch { return ''; }
  });
  const [clientCount, setClientCount] = useState(0);
  // Keep the developer's clients badge in sync with the cached client list even
  // before the Client Monitor page is opened (the monitor also reports its own
  // merged Firestore+local count via onCountChange).
  useEffect(() => {
    if (!isDev) { setClientCount(0); return; }
    const read = () => {
      try {
        const arr = JSON.parse(localStorage.getItem('finalyze_clients') || '[]');
        setClientCount(Array.isArray(arr) ? arr.length : 0);
      } catch { setClientCount(0); }
    };
    read();
    window.addEventListener('storage', read);
    // Live count from Firestore as well, so the badge is right on a fresh phone
    // where the local client cache has never been filled.
    let alive = true;
    void (async () => {
      try {
        const snap = await getDocs(collection(db, 'clients'));
        if (alive && snap.size > 0) setClientCount(snap.size);
      } catch { /* keep the cached count */ }
    })();
    return () => { alive = false; window.removeEventListener('storage', read); };
  }, [isDev]);
  const [savedAccounts, setSavedAccounts] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem('finalyze_saved_accounts') || '[]'); } catch { return []; }
  });
  const [customAvatar, setCustomAvatar] = useState(() => {
    try {
      const u = localStorage.getItem('finalyze_user') || localStorage.getItem('finalyze_auth_user');
      const parsed = u ? JSON.parse(u) : null;
      const email = parsed?.email || '';
      return email ? (localStorage.getItem('finalyze_custom_avatar_' + email) || null) : null;
    } catch { return null; }
  });
  const [customLogo, setCustomLogo] = useState(() => {
    try {
      const u = localStorage.getItem('finalyze_user') || localStorage.getItem('finalyze_auth_user');
      const parsed = u ? JSON.parse(u) : null;
      const email = parsed?.email || '';
      return email ? (localStorage.getItem('finalyze_custom_logo_' + email) || null) : null;
    } catch { return null; }
  });
  const [following, setFollowing] = useState(() => localStorage.getItem('finalyze_following') === 'true');

  const toggleFollowing = () => {
    const next = !following;
    setFollowing(next);
    try { localStorage.setItem('finalyze_following', String(next)); } catch {}
  };

  // Firebase auth state
  const [user, setUser] = useState<any>(null);
  const [loadingAuth, setLoadingAuth] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  // Turn a Firebase auth error into something the user can actually act on.
  // Before this, every failure was only written to the console, so a blocked
  // popup looked exactly like "the app stayed on the guest screen".
  const loginErrorText = (e: any, isAr: boolean) => {
    const code = String(e?.code || e?.message || '');
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      return isAr ? 'أُغلقت نافذة الدخول قبل إكماله. أعد المحاولة.' : 'The sign-in window closed before finishing. Try again.';
    }
    if (code === 'auth/popup-blocked') {
      return isAr ? 'المتصفح منع النافذة المنبثقة. جرّب مرة أخرى.' : 'The browser blocked the sign-in popup. Try again.';
    }
    if (code === 'auth/unauthorized-domain') {
      return isAr
        ? `النطاق (${window.location.hostname}) غير مصرّح به في Firebase.`
        : `This domain (${window.location.hostname}) is not authorised in Firebase.`;
    }
    if (code === 'auth/operation-not-supported-in-this-environment' || code === 'auth/web-storage-unsupported') {
      return isAr
        ? 'المتصفح يمنع تسجيل الدخول (وضع التصفح الخفي أو متصفح داخل تطبيق). افتح الموقع في Chrome أو Safari.'
        : 'This browser blocks sign-in (private mode or an in-app browser). Open the site in Chrome or Safari.';
    }
    if (code === 'no_email') {
      return isAr ? 'لم يتم الحصول على بريد الحساب. أعد المحاولة.' : 'No account email was returned. Try again.';
    }
    return code || (isAr ? 'تعذر تسجيل الدخول. أعد المحاولة.' : 'Sign-in failed. Try again.');
  };

  // Full-page redirect sign-in: this completes the sign-in when Google sends
  // the browser back to the site.
  useEffect(() => {
    let cancelled = false;
    getRedirectResult(auth)
      .then((result) => {
        if (cancelled || !result?.user?.email) return;
        const em = result.user.email.toLowerCase().trim();
        setUser(result.user);
        setEmail(em);
        setIsDev(isDeveloperEmail(em));
        try {
          localStorage.setItem('finalyze_user', JSON.stringify({ email: em, uid: result.user.uid }));
          localStorage.setItem('finalyze_auth_user', JSON.stringify({ email: em, uid: result.user.uid }));
          localStorage.setItem('finalyze_auth_timestamp', Date.now().toString());
          const raw = localStorage.getItem('finalyze_saved_accounts');
          const arr: unknown = raw ? JSON.parse(raw) : [];
          const list = Array.isArray(arr) ? arr.map((x) => String(x).toLowerCase().trim()) : [];
          const next = [em, ...list.filter((x) => x && x !== em)].slice(0, 8);
          localStorage.setItem('finalyze_saved_accounts', JSON.stringify(next));
          setSavedAccounts(next);
        } catch {}
      })
      .catch((e) => {
        if (!cancelled) setLoginError(loginErrorText(e, lang === 'ar'));
      });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    const check = () => {
      try {
        const raw = localStorage.getItem('finalyze_user');
        const em = raw ? String(JSON.parse(raw)?.email || '').toLowerCase().trim() : '';
        setEmail(em);
        setIsDev(isDeveloperEmail(em));
      } catch { setIsDev(false); }
      try {
        const raw = localStorage.getItem('finalyze_clients');
        const arr = raw ? JSON.parse(raw) : [];
        setClientCount(Array.isArray(arr) ? arr.length : 0);
      } catch { setClientCount(0); }
    };
    check();
    window.addEventListener('storage', check);
    const iv = setInterval(check, 5000);
    return () => { window.removeEventListener('storage', check); clearInterval(iv); };
  }, []);

  // Firebase auth effect
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      if (u?.email) {
        const em = u.email.toLowerCase().trim();
        // Reflect the live identity immediately. Waiting for the 5-second
        // localStorage poll made a successful login look like it did nothing.
        setEmail(em);
        setIsDev(isDeveloperEmail(em));
        try {
          localStorage.setItem('finalyze_user', JSON.stringify({ email: em, uid: u.uid }));
          localStorage.setItem('finalyze_auth_user', JSON.stringify({ email: em, uid: u.uid }));
          localStorage.setItem('finalyze_auth_timestamp', Date.now().toString());
        } catch {}
      }
      setLoadingAuth(false);
    });
    const t = setTimeout(() => setLoadingAuth(false), 3000);
    return () => { unsub(); clearTimeout(t); };
  }, []);

  // Keep the mobile avatar/logo in sync with the account that is signed in.
  // They are stored per-email, so switching accounts must not keep the previous
  // account's photo on screen.
  useEffect(() => {
    const em = (user?.email || email || '').toLowerCase().trim();
    if (!em) { setCustomAvatar(null); setCustomLogo(null); return; }
    try {
      setCustomAvatar(localStorage.getItem('finalyze_custom_avatar_' + em) || null);
      setCustomLogo(localStorage.getItem('finalyze_custom_logo_' + em) || null);
    } catch {}
  }, [user?.email, email]);

  // ── Paid plan on the phone (desktop parity) ─────────────────────────────
  // A plan belongs to ONE account: it is restored only when the signed-in email
  // matches the email stored with it, it is dropped on logout, and it disappears
  // the moment its expiry passes. This is the exact logic App.tsx uses.
  const signedInEmail = (user?.email || email || '').toLowerCase().trim();
  useEffect(() => {
    setPlanPaid(mobilePaidMode(signedInEmail));
    setFreeChosen(mobileFreeModeChosen(signedInEmail));
    if (!signedInEmail) {
      // Not signed in: HIDE the plan, but do not delete it. The record carries
      // its owner's email, so nobody else can ever see it, and the real owner
      // gets it back on the next sign-in (desktop parity).
      setMobileSub(null);
      return;
    }
    // Strict ownership: only the account named in the record may use it. A
    // legacy record with NO email belongs to nobody and is never adopted.
    const sub = readMobileSubscription(signedInEmail);
    if (!sub) { setMobileSub(null); return; }
    if (sub.expiryDate && new Date(sub.expiryDate).getTime() <= Date.now()) {
      localStorage.removeItem('active_subscription');
      setMobileSub(null);
      return;
    }
    setMobileSub({ label: sub.label, amount: sub.amount, expiryDate: sub.expiryDate });
  }, [signedInEmail]);

  // Plan reached its expiry while the app is open → back to free, like the site.
  useEffect(() => {
    if (!signedInEmail) return;
    const iv = setInterval(() => {
      const sub = readMobileSubscription(signedInEmail);
      if (!sub?.expiryDate) return;
      const ms = new Date(sub.expiryDate).getTime();
      if (!isFinite(ms) || ms > Date.now()) return;
      try { localStorage.removeItem('active_subscription'); } catch {}
      setMobileSub(null);
      setPlanPaid(false);
      setFreeChosen(true);
      setMobilePaidMode(signedInEmail, false);
      setMobileFreeModeChosen(signedInEmail, true);
    }, 30000);
    return () => clearInterval(iv);
  }, [signedInEmail]);

  // Pick up a plan the developer approved on ANOTHER device (bought on the
  // desktop site, opened later on the phone). The grants endpoint is the source
  // of truth, so the same paid plan appears on both without re-buying it.
  useEffect(() => {
    if (!signedInEmail || isDeveloperEmail(signedInEmail)) return;
    let stopped = false;
    const checkGrant = async () => {
      try {
        const grants = await fetchUserGrants(signedInEmail);
        if (stopped) return;
        const planGrants = grants.filter((g) => g.kind === 'plan' && g.status === 'active');
        if (!planGrants.length) return;
        const started = planGrants
          .filter((g) => g.expiryDate && !isNaN(new Date(g.expiryDate).getTime()) && new Date(g.expiryDate).getTime() > Date.now())
          .sort((a, b) => new Date(b.expiryDate!).getTime() - new Date(a.expiryDate!).getTime());
        const pendingKey = planGrants.filter((g) => !g.expiryDate || isNaN(new Date(g.expiryDate).getTime()));
        const best = started[0] || pendingKey[0];
        if (!best) return;
        // Renewals stack: first release = earliest start, visible end = latest.
        const starts = planGrants
          .map((g) => grantTimeMillis(g.activatedAt || g.releasedAt))
          .filter((n) => isFinite(n) && n > 0);
        const firstReleaseIso = starts.length
          ? new Date(Math.min(...starts)).toISOString()
          : (best.createdAt ? new Date(grantTimeMillis(best.createdAt) || Date.now()).toISOString() : new Date().toISOString());
        const next = {
          label: best.planLabel || 'Plan',
          amount: Number(best.amountUsd || 0),
          activatedAt: firstReleaseIso,
          firstReleasedAt: firstReleaseIso,
          expiryDate: best.expiryDate || '',
          requestNo: best.requestNo,
          durationDays: best.durationDays,
          planUnit: best.planUnit,
          planUnits: best.planUnits,
          email: signedInEmail,
        };
        let prev: any = null;
        try { prev = JSON.parse(localStorage.getItem('active_subscription') || 'null'); } catch {}
        // Only merge with a record this account owns; never let another
        // account's leftover plan lengthen (or rename) this one.
        const prevOwner = String(prev?.email || '').toLowerCase().trim();
        if (prevOwner !== signedInEmail) prev = null;
        const prevEnd = prev?.expiryDate ? new Date(prev.expiryDate).getTime() : 0;
        const thisEnd = next.expiryDate ? new Date(next.expiryDate).getTime() : 0;
        // Never keep a date the server no longer reports (an expired plan must go),
        // but never shorten a renewal that is still valid.
        if (!thisEnd) return;
        const merged = prevEnd > thisEnd && prev
          ? { ...next, expiryDate: prev.expiryDate, label: prev.label || next.label }
          : next;
        try { localStorage.setItem('active_subscription', JSON.stringify(merged)); } catch {}
        setMobileSub({ label: merged.label, amount: merged.amount, expiryDate: merged.expiryDate });
        if (!mobileFreeModeChosen(signedInEmail)) {
          setPlanPaid(true);
          setMobilePaidMode(signedInEmail, true);
        }
      } catch {}
    };
    checkGrant();
    const iv = setInterval(checkGrant, 60000);
    // Coming back to the app (unlock / tab switch) is the moment a client
    // expects their plan to be there — do not make them wait for the 60s tick.
    const wake = () => { if (document.visibilityState === 'visible') void checkGrant(); };
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('focus', wake);
    return () => {
      stopped = true;
      clearInterval(iv);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('focus', wake);
    };
  }, [signedInEmail]);

  // Plan entitlements (desktop parity): a client in paid mode with a running
  // plan gets the SAME analysis tools as a developer — Auto Analysis + Manual —
  // and the one-tap auto-analysis switch in the header.
  const planActive = !!mobileSub && mobileSubscriptionActive(mobileSub);
  const isPlanClient = !isDev && planActive && planPaid;
  // Deployment control (public Firestore doc): re-renders the phone the moment
  // the developer changes Vercel / Local / Render / off. The developer bypasses.
  const deployment = useDeploymentMode();
  const deploymentSiteOpen = deploymentFeatureAllowed('browse');
  const deploymentCanAnalyze = deploymentFeatureAllowed('analysis');
  const deploymentCanTrade = deploymentFeatureAllowed('trading');
  const canUseAnalysis = (isDev || isPlanClient) && deploymentCanAnalyze;
  // While a client is actually USING their plan, inherit the developer's entry
  // settings live. Read-only: the client never writes the shared developer doc.
  useEffect(() => {
    if (!isPlanClient) return;
    return startClientEntrySettingsMirror();
  }, [isPlanClient]);
  // Developer signals are visible to EVERYONE on mobile: a free/guest client
  // sees the developer's published signals (read-only), a paid client sees their
  // own analysis. The developer always sees them.
  const canViewSignals = true;
  // Trades are display-scoped by the mode they were opened in. Developer sees all.
  const activeTradeMode: 'free' | 'paid' = isDev || isPlanClient ? 'paid' : 'free';
  // ONE-TIME CLEANUP of the old developer-signal leak: older builds stored the
  // polled developer feed in the shared `top_signals_persistent__<account>` key,
  // so a paid client could see developer signals again after a page refresh.
  // Purge it once per non-developer account; afterwards that key only ever holds
  // the client's OWN analysis (mobile radar / desktop paid analysis).
  useEffect(() => {
    if (!signedInEmail || isDeveloperEmail(signedInEmail)) return;
    const safe = signedInEmail.replace(/[^a-z0-9@._-]/g, '_');
    const marker = `finalyze_signals_leak_purged_v1__${safe}`;
    try {
      if (localStorage.getItem(marker) === '1') return;
      localStorage.removeItem(`top_signals_persistent__${safe}`);
      localStorage.setItem(marker, '1');
    } catch {}
  }, [signedInEmail]);
  // Losing the plan (expired / returned to free / signed out) must not leave the
  // client stranded on a paid screen that no longer renders.
  useEffect(() => {
    if (!canUseAnalysis && (tab === 'analysis' || tab === 'manual')) {
      histRef.current = [];
      setTab('home');
    }
  }, [canUseAnalysis, tab]);

  // Resume a scan ONLY when a page REFRESH interrupted one. The engine keeps a
  // session marker (sessionStorage) while it runs; closing the app clears that
  // marker, so a fresh open never starts automatically — the user must press
  // START, which begins at the first symbol. This effect never starts a radar
  // that was stopped or never started.
  useEffect(() => {
    if (!isDev && !isPlanClient) return;
    if (!deploymentCanAnalyze) return;
    if (isMobileRadarOn()) return;
    if (!isMobileRadarPersisted()) return;
    const info = detectMobileMode();
    const uid = user?.uid || info.uid || 'anonymous';
    const emailVal = user?.email || email || info.email || '';
    void startMobileRadar(uid, emailVal, undefined, undefined, { resume: true });
  }, [user, email, isDev, isPlanClient, deploymentCanAnalyze]);

  // A running phone radar must stop the instant Local mode / site-off begins.
  useEffect(() => {
    if (deploymentCanAnalyze) return;
    if (isMobileRadarOn()) stopMobileRadar();
  }, [deploymentCanAnalyze]);

  // Login / logout helpers
  const doLogin = async (emailHint?: string) => {
    setLoadingAuth(true);
    setLoginError(null);
    try {
      const provider = new GoogleAuthProvider();
      const params: Record<string, string> = { prompt: 'select_account' };
      if (emailHint) params.login_hint = emailHint;
      provider.setCustomParameters(params);
      // Full-page redirect is the default on phones: popups are routinely
      // blocked in mobile browsers and in-app webviews, and a blocked popup used
      // to leave the visitor stuck as a guest. getRedirectResult below finishes
      // the sign-in when Google sends the browser back.
      await signInWithRedirect(auth, provider);
      return;
    } catch (e: any) {
      console.error(e);
      setLoginError(loginErrorText(e, lang === 'ar'));
    } finally {
      setLoadingAuth(false);
    }
  };

  const doLogout = async () => {
    try { stopMobileRadar(); } catch {}
    try {
      await signOut(auth);
    } catch {}
    try {
      localStorage.removeItem('finalyze_user');
      localStorage.removeItem('finalyze_auth_user');
      localStorage.removeItem('finalyze_dev_email');
      // Legacy device-global plan flag: never let it survive a logout.
      localStorage.removeItem('client_plan_active');
      // Per-account assets (finalyze_custom_avatar_<email>) are intentionally
      // NOT deleted: signing out must not erase the owner's picture. They are
      // scoped by email, so another account can never read them.
    } catch {}
    setUser(null);
    setEmail('');
    setIsDev(false);
    // Guest mode from this instant: no plan is visible anywhere.
    setMobileSub(null);
    setPlanPaid(false);
    try { window.location.reload(); } catch {}
  };

  const onProfileImageChange = (url: string) => {
    setCustomAvatar(url);
    try {
      const u = localStorage.getItem('finalyze_user') || localStorage.getItem('finalyze_auth_user');
      const parsed = u ? JSON.parse(u) : null;
      const email = parsed?.email || '';
      if (email) localStorage.setItem('finalyze_custom_avatar_' + email, url);
    } catch {}
  };

  const onLogoChange = (url: string) => {
    setCustomLogo(url);
    try {
      const u = localStorage.getItem('finalyze_user') || localStorage.getItem('finalyze_auth_user');
      const parsed = u ? JSON.parse(u) : null;
      const email = parsed?.email || '';
      if (email) localStorage.setItem('finalyze_custom_logo_' + email, url);
    } catch {}
  };

  // Modal for login
  const [showLoginModal, setShowLoginModal] = useState(false);

  // (click sounds disabled to debug freeze)
  const setAutoBoth = useCallback((v: boolean) => {
    if (!isDev && !isPlanClient) return;
    setAuto(v);
    setMobileAutoTrade(v);
    // Force the shared engine to resync immediately (same-tab toggles don't re-run effects).
    try { window.dispatchEvent(new CustomEvent('mobile-autotrade-resync')); } catch {}
  }, []);

  // Sync the shared mobile auto engine with the SAME home-page signals (desktop parity: App.tsx).
  // Only a PAID client feeds the mobile engine (their own analysis). The
  // developer's phone must NOT auto-trade: the desktop developer engine is the
  // single source that broadcasts to clients, so running a second engine here
  // would open duplicate positions. Free/guest accounts never auto-trade.
  useEffect(() => {
    // Deployment control: Local mode / closed site must stop client auto-trading.
    syncMobileAutoEngine(isPlanClient && deploymentCanTrade ? fullSignals : []);
  }, [fullSignals, isPlanClient, deploymentCanTrade]);

  // The latest signals are read through a ref instead. Declared BEFORE loadAll
  // so the trade-mode migration can compare legacy auto trades against the
  // client's CURRENT paid analysis instead of the mount-time value.
  const fullSignalsRef = useRef<AnalysisResult[]>([]);
  useEffect(() => { fullSignalsRef.current = fullSignals; }, [fullSignals]);

  // Live radar results from THIS device. The shared feed only receives them at
  // the end of a category/scan; feeding them straight into the view is what makes
  // the phone fill a category signal-by-signal like the desktop does.
  useEffect(() => subscribeMobileLiveRadar((e) => {
    if (e.type === 'settle') { setLiveRadarSignals(e.signals); return; }
    setLiveRadarSignals((prev) => {
      const next = [...prev];
      for (const r of e.signals) {
        const k = `${String(r.symbol || '').toUpperCase()}_${String(r.timeframe || '1d').toLowerCase()}`;
        const at = next.findIndex((x) => `${String(x.symbol || '').toUpperCase()}_${String(x.timeframe || '1d').toLowerCase()}` === k);
        if (at >= 0) next[at] = r; else next.push(r);
      }
      return next.slice(-100);
    });
  }), []);

  // Live view = this device's in-flight radar results + the authoritative feed.
  // Local results win for the same symbol+timeframe. MobileHome re-ranks with
  // topPerCategory(...,3) on every render — the desktop's live "best 3" rule.
  const displayedSignals = React.useMemo(() => {
    const seen = new Set<string>();
    const out: AnalysisResult[] = [];
    for (const s of [...liveRadarSignals, ...fullSignals]) {
      if (!s || !s.symbol) continue;
      const k = `${String(s.symbol).toUpperCase()}_${String(s.timeframe || '1d').toLowerCase()}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(s);
    }
    return out;
  }, [liveRadarSignals, fullSignals]);

  const loadAll = useCallback(async () => {
    try {
      const merged: any[] = [];
      if (canViewSignals) {
        if (isPlanClient) {
          // Paid-plan client: own analysis signals.
          try {
            const raw = localStorage.getItem(mobileSignalsStorageKey());
            const auto = raw ? JSON.parse(raw) : [];
            if (Array.isArray(auto)) {
              merged.push(...auto.filter((s: any) => s && s.signal !== 'neutral' && s.signal !== 'no_entry' && !s.isSideways).map((s: any) => ({ ...s, source: s.source || 'auto' })));
            }
          } catch {}
          try {
            const mraw = localStorage.getItem('manual_results');
            const man = mraw ? JSON.parse(mraw) : [];
            if (Array.isArray(man)) {
              merged.push(...man.filter((s: any) => s && s.signal && s.signal !== 'neutral').map((s: any) => ({ ...s, source: 'manual' })));
            }
          } catch {}
        }
      }
      // de-dup by symbol+timeframe (first occurrence wins)
      const seen = new Set<string>();
      const full: any[] = [];
      for (const s of merged) {
        const k = `${s.symbol}_${s.timeframe || ''}`;
        if (seen.has(k)) continue;
        seen.add(k);
        full.push(s);
      }
      full.sort((a: any, b: any) => Number(b.timestamp || 0) - Number(a.timestamp || 0));
      // For free/guest/developer accounts, the developer feed is supplied by
      // shared_results polling (cross-device). Do not overwrite it with local
      // storage here — that is what made the developer's phone flash the signal
      // for a second and then clear it.
      if (isPlanClient) {
        const nextFull = full.slice(0, 40);
        setFullSignals((prev) => {
          // Replace even when the new list is empty: entering paid mode (or the
          // client deleting their signals) must remove the previously displayed
          // free-mode developer feed, not keep it alive.
          try { if (JSON.stringify(prev) === JSON.stringify(nextFull)) return prev; } catch {}
          return nextFull as AnalysisResult[];
        });
        setSignals(nextFull.map((s: any) => ({
          symbol: String(s.symbol || ''),
          type: (String(s.signal || '').includes('sell') ? 'sell' : 'buy') as 'buy' | 'sell',
          price: Number(s.entryPrice ?? s.price ?? 0),
          change: Number(s.change ?? 0),
          changePercent: Number(s.changePercent ?? 0),
        })).filter((s) => s.symbol));
      }
    } catch {}
    // Account: same store as desktop (balance + leverage aware).
    try {
      const acc = await readMobileAccount();
      if (typeof acc.balance === 'number') setBalance(acc.balance);
    } catch {}
    // Positions tab: read open trades from the SAME store (auto + manual) - no mock fills.
    try {
      // One-time: stamp legacy trades with the mode they belong to. Legacy AUTO
      // trades not present in the client's own paid analysis are free-view copy
      // trades, so paid mode hides them without deleting anything.
      try {
        await stampMobileLegacyTradeModes(
          activeTradeMode,
          fullSignalsRef.current.map((s: any) => String(s?.symbol || '')),
          signedInEmail,
        );
      } catch {}
      const all = await listMobileTrades();
      // Display scope: only trades belonging to the current mode (developer: all).
      const visible = isDev
        ? all
        : all.filter((t: any) => !t.mode || t.mode === activeTradeMode);
      const open = visible
        .filter((t: any) => t.status === 'open')
        // Desktop parity: newest position first — identical ordering for the
        // developer and for every clone, so free views show the same list order.
        .slice()
        .sort((a: any, b: any) => Number(b.openedAt || 0) - Number(a.openedAt || 0));
      // History tab: closed trades from the SAME store (desktop parity: History tab).
      const closed = visible
        .filter((t: any) => t.status === 'closed')
        .slice()
        .sort((a: any, b: any) => (b.closedAt || 0) - (a.closedAt || 0))
        .slice(0, 60)
        .map((t: any) => ({
          id: String(t.id), symbol: String(t.symbol),
          type: (t.side === 'sell' ? 'sell' : 'buy') as 'buy' | 'sell',
          volume: Number(t.qty ?? 0.01),
          openPrice: Number(t.entryPrice ?? 0),
          exitPrice: Number(t.exitPrice ?? t.entryPrice ?? 0),
          profit: Number(t.pnl ?? 0),
          openedAt: t.openedAt != null ? Number(t.openedAt) : undefined,
          closedAt: t.closedAt != null ? Number(t.closedAt) : undefined,
          closeReason: t.closeReason ? String(t.closeReason) : null,
          source: t.source === 'manual' ? 'manual' : 'auto',
        }));
      setClosedTrades(closed);
      const mapped: MobilePosition[] = open.map((t: any) => {
        const cur = Number(t.currentPrice ?? t.entryPrice ?? 0);
        const op = Number(t.entryPrice ?? 0);
        return {
          id: String(t.id), symbol: String(t.symbol),
          type: (t.side === 'sell' ? 'sell' : 'buy') as 'buy' | 'sell',
          volume: Number(t.qty ?? t.volume ?? 0.01), openPrice: op, currentPrice: cur,
          profit: 0, // live P&L is computed in MobilePositions via the same quote path
          // Full original-account details (desktop parity: TradeNowPage table)
          category: t.category ? String(t.category) : undefined,
          sl: t.sl != null ? Number(t.sl) : null,
          tp: t.tp != null ? Number(t.tp) : null,
          openedAt: t.openedAt != null ? Number(t.openedAt) : undefined,
          source: t.source === 'manual' ? 'manual' : 'auto',
        };
      });
      // Hydrate live prices once for an instant accurate display.
      // ONE batched request for all open symbols instead of one per position.
      try {
        const syms = [...new Set(mapped.map((m) => m.symbol))];
        const prices = await getLivePrices(syms);
        for (const m of mapped) {
          const p = prices.get(m.symbol);
          if (p != null && p > 0) {
            m.currentPrice = p;
            const t = open.find((x: any) => String(x.id) === m.id);
            if (t) {
              m.profit = calcPnl(t as any, p);
            }
          }
        }
      } catch {}
      setPositions(mapped);
    } catch {}
  }, [isDev, isPlanClient]);

  // Entering PAID mode must clear the free-mode developer feed IMMEDIATELY (not
  // on the next 3s tick), then load only the client's own analysis. Returning to
  // FREE mode is handled by the shared_results poll, which refetches at once.
  const prevPlanClientRef = useRef(isPlanClient);
  useEffect(() => {
    const was = prevPlanClientRef.current;
    prevPlanClientRef.current = isPlanClient;
    if (!isPlanClient || was) return;
    setFullSignals([]);
    setSignals([]);
    setDetail(null);
    setFreshCount(0);
    try { syncMobileAutoEngine([]); } catch {}
    void loadAll();
  }, [isPlanClient, loadAll]);

  // Live store sync: trades opened/closed (auto engine or this device) refresh instantly.
  // IMPORTANT: this effect must NOT depend on fullSignals. loadAll() calls
  // setFullSignals(new array) every run, so depending on it created an endless
  // render loop (loadAll -> setFullSignals -> effect re-run -> loadAll ...) that
  // froze the mobile UI. The latest signals are read through a ref instead
  // (declared above loadAll).

  useEffect(() => {
    loadAll();
    // Desktop parity: background TP/SL/trailing manager for ALL open trades.
    try { startMobilePositionManager(); } catch {}
    const iv = setInterval(loadAll, 3000);
    const h = () => { loadAll(); };
    const rs = () => { syncMobileAutoEngine(deploymentCanTrade && isPlanClient ? fullSignalsRef.current : []); };
    window.addEventListener('mobile-trades-changed', h);
    window.addEventListener('mobile-autotrade-resync', rs);
    return () => {
      clearInterval(iv);
      // The layout can flip back to desktop without a full reload. If the
      // mobile TP/SL/trailing manager keeps running alongside the global
      // AutoTradeEngine, both trail and close the SAME auto trades from
      // separate snapshots (double-close / balance corruption). Stop it here.
      try { stopMobilePositionManager(); } catch {}
      window.removeEventListener('mobile-trades-changed', h);
      window.removeEventListener('mobile-autotrade-resync', rs);
    };
  }, [loadAll, deploymentCanTrade, isPlanClient]);
  // CLIENT: Poll radar status from developer (same as desktop) - only in FREE
  // mode. A paid-plan client runs their own radar, so mirroring the developer's
  // status here would immediately undo the client's own on/off switch.
  useEffect(() => {
    const userEmail = (user?.email || email || '').toLowerCase().trim();
    const isDev = isDeveloperEmail(userEmail);
    if (isDev || isPlanClient) return;

    const checkRadarStatus = async () => {
      try {
        const snap = await getDocs(collection(db, 'shared_status'));
        if (snap.empty) return;
        let latestData: any = null;
        let latestTs = 0;
        snap.forEach(d => {
          const dta = d.data();
          let ts = 0;
          if (dta.timestamp) {
            if (typeof dta.timestamp === 'string') ts = new Date(dta.timestamp).getTime();
            else if (typeof dta.timestamp === 'number') ts = dta.timestamp;
          }
          if (ts >= latestTs) { latestTs = ts; latestData = dta; }
        });
        if (latestData) {
          const running = latestData.isRunning === true;
          setAutoAnalysisOn(running);
        }
      } catch (e) {
        console.warn('[CLIENT] Failed to check radar status:', e);
      }
    };
    checkRadarStatus();
    const iv = setInterval(checkRadarStatus, 10000);
    return () => clearInterval(iv);
  }, [user, email, isPlanClient]);



  // The developer's published analysis (shared_results) is mirrored on mobile
  // for the DEVELOPER, GUESTS and REGISTERED CLIENTS WITHOUT AN ACTIVE PAID PLAN
  // — never for an active paid-plan client (they run their own analysis). This
  // is the cross-device source of "main-site" signals, so the developer's phone
  // shows exactly the same signals as the desktop instead of flashing them once.
  const canViewSignalsRef = useRef(canViewSignals);
  useEffect(() => { canViewSignalsRef.current = canViewSignals; }, [canViewSignals]);

  useEffect(() => {
    // A paid-plan client sees their own analysis only.
    if (isPlanClient) return;

    const pollFirestore = async () => {
      try {
        // Same canonical document as desktop. Scanning the collection allowed a
        // stray document with a newer timestamp to win and hide every category.
        const feed = await readSharedSignalFeed();
        // The developer feed is authoritative for these accounts: replace (not
        // merge) so removed developer signals also disappear here. De-dupe by
        // symbol+timeframe: several desktop publishers write shared_results, and
        // a duplicate entry used to render as two identical cards on the phone.
        // Tombstones/`clearedAt` also apply, so a stale re-publish from another
        // developer device cannot resurrect a deleted signal.
        const alive = applySignalTombstones(feed.results, feed);
        const firestoreSignals = topPerCategory(
          attachCategories(dedupeSignals(alive
            .filter((s: any) => s && s.signal !== 'neutral' && s.signal !== 'no_entry' && !s.isSideways)
            .map((s: any) => ({ ...s, source: s.source || 'auto' })))),
          3,
        );
        setFullSignals((prev) => {
          // The client may have entered a paid plan mid-poll: never keep a feed
          // that is no longer entitled for that account.
          if (!canViewSignalsRef.current) return prev.length ? [] : prev;
          try { if (JSON.stringify(prev) === JSON.stringify(firestoreSignals)) return prev; } catch {}
          return firestoreSignals as AnalysisResult[];
        });
      } catch (e) {
        console.warn('[CLIENT] Failed to poll Firestore:', e);
      }
    };
    pollFirestore();
    const iv = setInterval(pollFirestore, 10000);
    return () => clearInterval(iv);
  }, [user, email, isPlanClient, canViewSignals]);

  // FREE / GUEST ACCOUNTS MIRROR THE DEVELOPER'S BOOK AUTOMATICALLY.
  // They have no control over their account: developer opens, closes and
  // history clears are copied here without an opt-in toggle. Paid-plan clients
  // own their account and are never touched by this effect.
  useEffect(() => {
    if (isDev || isPlanClient) return;
    let alive = true;
    let busy = false;
    // Developer kill-switch (shared config) — gates NEW open copies only.
    let allowOpen = true;
    const loadCfg = async () => {
      try {
        const snap = await getDoc(doc(db, 'config', 'mirror'));
        const d: any = snap.exists() ? snap.data() : null;
        if (d && typeof d.freeAllowed === 'boolean') allowOpen = d.freeAllowed;
      } catch {}
    };
    void loadCfg();
    const cfgIv = setInterval(loadCfg, 60000);
    const opts = () => ({
      // Same session source the mobile store uses, so a mirrored trade lands in
      // exactly the account this screen reads (never a stale guest store).
      user: mobileTradeUser(),
      force: true,
      allowOpen,
      mode: 'free' as const,
      displayedSignals: (fullSignalsRef?.current || []).map((s: any) => ({
        symbol: s?.symbol, signal: s?.signal, entryPrice: s?.entryPrice ?? null,
        stopLoss: s?.stopLoss ?? null, takeProfit: s?.takeProfit ?? null,
      })),
      playChampagne: () => {},
      notify: () => {},
    });
    const tick = async () => {
      if (!alive || busy) return;
      busy = true;
      try {
        const done = await pollMirrorEvents(opts());
        if (done.length) {
          try { window.dispatchEvent(new CustomEvent('mobile-trades-changed')); } catch {}
          loadAll();
        }
      } catch {} finally { busy = false; }
    };
    void tick();
    const iv = setInterval(tick, 5000);
    let dispose: VoidFunction | null = null;
    try { dispose = listenMirrorEvents(opts()); } catch {}
    return () => {
      alive = false;
      clearInterval(iv);
      clearInterval(cfgIv);
      try { dispose?.(); } catch {}
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, isDev, isPlanClient, loadAll]);

  // (Progress on the developer phone now comes from the phone's OWN engine via
  // subscribeMobileRadar — no shared_status poll, so the bar paints instantly
  // and cannot flicker or go stale.)
  useEffect(() => {
    if (!isDev) return;
    let alive = true;
    const publish = async () => { if (alive) await publishMobileDevBook(); };
    void publish();
    const iv = setInterval(publish, 10000);
    return () => { alive = false; clearInterval(iv); };
  }, [isDev]);

  const ping = (freq: number) => {
    if (!sound) return;
    try {
      const Ctx = window.AudioContext || (window as any).webkitAudioContext;
      const ctx = new Ctx();
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.connect(g); g.connect(ctx.destination); o.frequency.value = freq;
      g.gain.setValueAtTime(0.15, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.3);
      o.start(); o.stop(ctx.currentTime + 0.3);
    } catch {}
  };

  // Desktop parity (TradeNowPage): one closed-market message for opening and
  // one for closing. Crypto is 24/7 and never blocked by isMarketOpen.
  const marketClosedAlert = (mode: 'open' | 'close') => {
    const msg = lang === 'ar'
      ? (mode === 'open'
        ? 'السوق مغلق لهذا الأصل، لا يمكن فتح صفقة. التداول متاح حالياً للكريبتو فقط (24/7).'
        : 'السوق مغلق لهذا الأصل، لا يمكن إغلاق الصفقة حالياً. الكريبتو يعمل 24/7.')
      : (mode === 'open'
        ? 'Market is closed for this asset — cannot open a trade. Trading is currently available for crypto only (24/7).'
        : 'Market is closed for this asset — cannot close the trade now. Crypto trades 24/7.');
    setAlert(msg);
    setTimeout(() => setAlert(null), 4000);
  };

  const openTrade = (sym: string, type: 'buy' | 'sell', vol: number) => {
    if (!user || (!isDev && !isPlanClient)) return;
    if (!deploymentCanTrade) {
      setAlert(deploymentBlockedMessage('trading', lang));
      setTimeout(() => setAlert(null), 4500);
      return;
    }
    const cat = String(detectMobileTradeCategory(sym));
    if (!isMarketOpen(cat, sym)) {
      marketClosedAlert('open');
      return;
    }
    ping(type === 'buy' ? 880 : 440);
    setAlert((lang === 'ar' ? 'تم إرسال الأمر: ' : 'Order sent: ') + type.toUpperCase() + ' ' + vol.toFixed(2) + ' ' + sym);
    setTimeout(() => setAlert(null), 4000);
    // Refresh account + open trades from the SAME store (auto/manual included).
    loadAll();
    if (tab === 'trade') goTab('positions');
  };

  // Quick-order dialog (quote list → Buy/Sell) must actually open the trade,
  // not just show an alert. Same bridge as the full mobile ticket, so the
  // developer fixed trading values are enforced here too.
  const executeDialogTrade = async (sym: string, type: 'buy' | 'sell', vol: number) => {
    if (!user || (!isDev && !isPlanClient)) return;
    if (!deploymentCanTrade) {
      setAlert(deploymentBlockedMessage('trading', lang));
      setTimeout(() => setAlert(null), 4500);
      return;
    }
    const cat = String(detectMobileTradeCategory(sym));
    if (!isMarketOpen(cat, sym)) {
      marketClosedAlert('open');
      return;
    }
    try {
      await openMobileManualTrade(sym, type, vol, signalFor(sym) || null);
      openTrade(sym, type, vol);
    } catch (e: any) {
      if (String(e?.message || '').startsWith('MARKET_CLOSED:')) {
        marketClosedAlert('open');
        return;
      }
      setAlert((lang === 'ar' ? 'فشل فتح الصفقة: ' : 'Failed to open trade: ') + (e?.message || String(e)));
      setTimeout(() => setAlert(null), 4000);
    }
  };

  const closeTradeById = useCallback(async (id: string) => {
    if (!isDev && !isPlanClient) return;
    try {
      await closeMobileTrade(id);
    } catch (e: any) {
      // The bridge enforces desktop market hours on closing too.
      if (String(e?.message || '').startsWith('MARKET_CLOSED:')) {
        marketClosedAlert('close');
        return;
      }
    }
    try { window.dispatchEvent(new CustomEvent('mobile-close-trade', { detail: { id } })); } catch {}
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadAll, lang]);

  const deleteHistoryTradeMobile = useCallback(async (id: string) => {
    if (!isDev && !isPlanClient) return;
    try {
      const store = getTradeStore(mobileTradeUser() as any);
      await store.deleteTrades([id]);
    } catch {}
    // Developer phone: republish the live book so free/guest views drop the
    // same history entry in the background (their reconcile pass removes any
    // closed copy that is no longer in the developer's history).
    if (isDev) { try { await publishMobileDevBook(); } catch {} }
    loadAll();
  }, [isDev, isPlanClient, loadAll]);

  const clearHistoryMobile = useCallback(async () => {
    if (!isDev && !isPlanClient) return;
    try {
      const store = getTradeStore(mobileTradeUser() as any);
      await store.clearHistory();
    } catch {}
    // Developer device: mirror history clear to every free/guest view.
    if (isDev) {
      try { await broadcastMirrorEvent(clearEventFor(user?.email || email || '')); } catch {}
      try { await publishMobileDevBook(); } catch {}
    }
    loadAll();
  }, [isDev, isPlanClient, loadAll, user, email]);

  // A plan/product was chosen in the store: open the same PaymentModal the
  // desktop site opens for the very same choice.
  const startStorePayment = (
    plan: { amount: number; label: string; durationDays: number; planUnit?: string; planUnits?: number } | null,
    bot: StoreBot | null,
  ) => {
    setResumeSessionId(null);
    setStorePlan(plan);
    setStoreBot(bot);
  };

  // Transactions → Resume: reopen the very same payment in the store with its
  // saved method/address/timer — identical to the desktop behaviour.
  const resumeStorePayment = async (session: PaymentSession) => {
    let bot: StoreBot | null = null;
    if (session.kind === 'bot' && session.botId) {
      try {
        const bots = await fetchStoreBots();
        bot = bots.find((b) => b.id === session.botId) || null;
      } catch {}
    }
    setStoreBot(bot);
    setStorePlan({
      amount: session.amountUsd,
      label: session.planLabel || '',
      durationDays: session.durationDays || 0,
      planUnit: session.planUnit,
      planUnits: session.planUnits,
    });
    setResumeSessionId(session.id);
    goTab('store');
  };

  // Same post-payment work as the desktop handler (App.tsx): the buyer is
  // registered as a client under the payment email and the plan is stored
  // locally with its real expiry, so My Plan / the plan gate agree everywhere.
  const completeStorePayment = async (grantInfo?: { expiryDate?: string; requestNo?: number }) => {
    const plan = storePlan;
    const buyerEmail = (user?.email || email || '').toLowerCase().trim();
    const serverExpiry = grantInfo?.expiryDate ? new Date(grantInfo.expiryDate) : null;
    const expiry = serverExpiry ?? stackedPlanExpiry(mobileSub?.expiryDate, {
      label: plan?.label || '',
      durationDays: plan?.durationDays,
      planUnit: plan?.planUnit,
      planUnits: plan?.planUnits,
    });
    if (buyerEmail) {
      try { rememberBuyerEmail(buyerEmail, buyerEmail); } catch {}
      try { setCurrentUserEmail(buyerEmail); } catch {}
      try {
        await setDoc(doc(db, 'clients', clientDocId(buyerEmail)), {
          email: buyerEmail,
          status: 'verified',
          plan: 'paid',
          planExpiry: expiry.toISOString(),
          autoRegistered: true,
          updatedAt: serverTimestamp(),
          registeredAt: serverTimestamp(),
          rank: 0,
        }, { merge: true });
      } catch (e) { console.warn('Auto client registration on payment failed:', e); }
    }
    const sub = {
      label: plan?.label || '',
      amount: plan?.amount || 0,
      activatedAt: new Date().toISOString(),
      firstReleasedAt: new Date().toISOString(),
      expiryDate: expiry.toISOString(),
      requestNo: grantInfo?.requestNo,
      durationDays: plan?.durationDays,
      planUnit: plan?.planUnit,
      planUnits: plan?.planUnits,
    };
    // A plan may only be activated for a SIGNED-IN buyer whose email owns it.
    // Without an identity nothing is stored, so a guest can never end up with
    // somebody else's plan on this device.
    if (!buyerEmail) {
      setAlert(lang === 'ar' ? 'سجّل الدخول أولاً لتفعيل الخطة' : 'Sign in first to activate the plan');
      setTimeout(() => setAlert(null), 5000);
      return;
    }
    try { localStorage.setItem('active_subscription', JSON.stringify({ ...sub, email: buyerEmail })); } catch {}
    setMobileSub({ label: sub.label, amount: sub.amount, expiryDate: sub.expiryDate });
    // A new payment reopens paid mode immediately (desktop parity).
    setPlanPaid(true);
    setFreeChosen(false);
    setMobilePaidMode(buyerEmail, true);
    setMobileFreeModeChosen(buyerEmail, false);
    setStorePlan(null);
    setStoreBot(null);
    setResumeSessionId(null);
    setAlert(lang === 'ar' ? 'تم تفعيل الخطة بنجاح ✓' : 'Plan activated successfully ✓');
    setTimeout(() => setAlert(null), 5000);
    goTab('store');
  };

  // ── Plan controls used by the store card (identical to the desktop site) ──
  // Return to free: keeps the paid plan OWNED until it expires, but stops using
  // its features and unlocks the free experience right away.
  const returnToFreePlan = () => {
    setFreeChosen(true);
    setPlanPaid(false);
    setMobileFreeModeChosen(signedInEmail, true);
    setMobilePaidMode(signedInEmail, false);
    // Signals are a paid entitlement: wipe them from the screen at once and stop
    // the client's own radar, so nothing from the developer's feed stays visible.
    setFullSignals([]);
    setSignals([]);
    setDetail(null);
    setFreshCount(0);
    try { syncMobileAutoEngine([]); } catch {}
    try {
      stopMobileRadar();
      setAutoAnalysisOn(false);
      setRadarProgress(null);
      const s = readMobileAuto();
      try { localStorage.setItem('auto_settings', JSON.stringify({ ...s, isEnabled: false })); } catch {}
      try { window.dispatchEvent(new CustomEvent('mobile-radar-settings')); } catch {}
    } catch {}
    setAlert(lang === 'ar' ? 'تم الرجوع للخطة المجانية' : 'Returned to the free plan');
    setTimeout(() => setAlert(null), 4000);
  };

  // Re-activate a plan the client still owns.
  const activatePaidPlan = () => {
    if (!mobileSub) return;
    setFreeChosen(false);
    setPlanPaid(true);
    setMobileFreeModeChosen(signedInEmail, false);
    setMobilePaidMode(signedInEmail, true);
    // Drop the free-mode developer feed at once; the main page must start clean
    // and only show signals produced by THIS client's own analysis.
    setFullSignals([]);
    setSignals([]);
    setDetail(null);
    setFreshCount(0);
    try { syncMobileAutoEngine([]); } catch {}
    void loadAll();
    if (signedInEmail) {
      let requestNo: number | null = null;
      try {
        const o = JSON.parse(localStorage.getItem('active_subscription') || 'null');
        if (String(o?.email || '').toLowerCase().trim() === signedInEmail && o?.requestNo != null) {
          requestNo = Number(o.requestNo);
        }
      } catch {}
      activateClientPlan(signedInEmail, requestNo).catch(() => {});
    }
    setAlert(lang === 'ar' ? 'تم تفعيل الخطة المدفوعة ✓' : 'Paid plan activated ✓');
    setTimeout(() => setAlert(null), 4000);
  };

  // Delete/cancel the plan permanently (revokes the server grant too).
  const deleteClientPlan = async () => {
    if (signedInEmail) await revokeClientPlanGrants(signedInEmail).catch(() => {});
    // Only remove the local record when this account owns it — never wipe a
    // plan that belongs to a different account on this device.
    try {
      const o = JSON.parse(localStorage.getItem('active_subscription') || 'null');
      const owner = String(o?.email || '').toLowerCase().trim();
      if (owner && (owner === signedInEmail || isDev)) localStorage.removeItem('active_subscription');
    } catch {}
    try { localStorage.removeItem('client_plan_active'); } catch {}
    setMobileSub(null);
    setPlanPaid(false);
    setFreeChosen(false);
    setMobilePaidMode(signedInEmail, false);
    setMobileFreeModeChosen(signedInEmail, false);
    setAlert(lang === 'ar' ? 'تم حذف الخطة' : 'Plan deleted');
    setTimeout(() => setAlert(null), 4000);
  };

  const pickSymbol = (s: string) => {
    const q = quotes.find((x) => x.symbol === s);
    if (q) setDialog(q); else { setSelSym(s); goTab('trade'); }
  };

  const removeSignal = (sym: string) => {
    // Free/guest accounts see the developer feed read-only: they cannot delete
    // any displayed developer signal (desktop parity).
    if (!isDev && !isPlanClient) return;
    try {
      const raw = localStorage.getItem(mobileSignalsStorageKey());
      const arr = raw ? JSON.parse(raw) : [];
      const next = (Array.isArray(arr) ? arr : []).filter((s: any) => String(s.symbol) !== sym);
      localStorage.setItem(mobileSignalsStorageKey(), JSON.stringify(next));
    } catch {}
    try {
      const raw = localStorage.getItem('manual_results');
      const arr = raw ? JSON.parse(raw) : [];
      const next = (Array.isArray(arr) ? arr : []).filter((s: any) => String(s.symbol) !== sym);
      localStorage.setItem('manual_results', JSON.stringify(next));
    } catch {}
    // Developer phone: the published feed is the single source for every free /
    // guest view, so a deletion here must reach the website and all devices.
    if (isDev) {
      const next = fullSignalsRef.current.filter((s: any) => String(s?.symbol) !== sym);
      void publishDevSignals(next, sym);
    }
    loadAll();
  };

  /** Publish the developer's displayed signals (shared_results) from mobile. */
  const publishDevSignals = async (list: any[], deletedSymbol?: string) => {
    if (!isDev) return;
    try {
      await publishSharedSignals(attachCategories(Array.isArray(list) ? list : []), {
        developerEmail: user?.email || email || '',
        deletedSymbol,
      });
    } catch (e) {
      console.warn('[DEV] mobile signal publish failed:', e);
    }
  };

  /** Clear every displayed signal — developer's clear propagates to all views. */
  const clearAllSignalsMobile = async () => {
    // Free/guest accounts are view-only (desktop parity): no clearing.
    if (!isDev && !isPlanClient) return;
    setFullSignals([]);
    try { localStorage.setItem(mobileSignalsStorageKey(), '[]'); } catch {}
    try { localStorage.setItem('manual_results', '[]'); } catch {}
    if (isDev) {
      try {
        // `clearAll` stamps `clearedAt`, so every free/guest view AND the
        // developer's desktop drop the whole feed in the background.
        await publishSharedSignals([], {
          developerEmail: user?.email || email || '',
          clearAll: true,
        });
      } catch (e) {
        console.warn('[DEV] mobile clear publish failed:', e);
      }
    }
  };

  const signalFor = useCallback((sym: string) => displayedSignals.find((r) => r.symbol === sym), [displayedSignals]);

  const [freshCount, setFreshCount] = useState(0);
  // Alerts follow the same visibility as the feed: guests/free clients get the
  // developer feed alert (read-only), paid clients get their own-analysis alerts.
  useMobileSignalAlert(displayedSignals, useCallback((n: number) => {
    loadAll();
    setFreshCount(n);
    ping(880);
    setAlert((lang === 'ar' ? 'إشارة جديدة: ' : 'New signal: ') + n);
    setTimeout(() => { setAlert(null); setFreshCount(0); }, 8000);
  }, [loadAll, lang]), canViewSignals);

  // The feed is visible to everyone, so this legacy purge effect is kept only as
  // a safety net: if visibility is ever restricted again, the displayed feed is
  // dropped immediately instead of waiting for the next load tick.
  useEffect(() => {
    if (canViewSignals) return;
    setFullSignals((prev) => (prev.length ? [] : prev));
    setSignals((prev) => (prev.length ? [] : prev));
    setDetail(null);
    setFreshCount(0);
    try { syncMobileAutoEngine([]); } catch {}
  }, [canViewSignals]);

  const runManual = (results: any[]) => {
    // Desktop parity: a developer's manual run updates the SAME shared feed the
    // desktop and every other device read. A paid client's run stays private.
    if (isDev && signedInEmail && Array.isArray(results) && results.length > 0) {
      const visible = topPerCategory(attachCategories(dedupeSignals(results)), 3);
      if (visible.length > 0) void publishMobileShared(visible as any, signedInEmail);
    }
    loadAll();
    const first = results && results[0];
    const sym = first ? String(first.symbol || '') : '';
    ping(660);
    setAlert((lang === 'ar' ? 'تحليل يدوي مكتمل: ' : 'Manual analysis done: ') + (sym || (results ? results.length : 0) + ' signals'));
    setTimeout(() => setAlert(null), 5000);
    goHome();
  };

  // ONE back arrow for the whole phone app, pinned bottom-right above every
  // layer. It always closes the top-most thing first: login, trade sheet,
  // signal detail, payment, a settings sub-page, a store level, then the tab.
  const handleMobileBack = () => {
    if (showLoginModal) { setLoginError(null); setShowLoginModal(false); return; }
    if (dialog) { setDialog(null); return; }
    if (detail) { setDetail(null); return; }
    if (storePlan) {
      setResumeSessionId(null);
      setStorePlan(null);
      setStoreBot(null);
      goTab('store');
      return;
    }
    if (settingsSystem !== null) { setSettingsSystem(null); return; }
    if (radarSettingsOpen) { setRadarSettingsOpen(false); return; }
    if (tab === 'store' && !storePlan && storeBackDepth > 0) {
      setStoreBackSignal((n) => n + 1);
      return;
    }
    goBack();
  };

  // The save control is visible only on editable settings screens (and the
  // login sheet). It is solid yellow and pinned at the bottom of the screen.
  const showFloatingSave = tab === 'settings'
    || (tab === 'analysis' && radarSettingsOpen)
    || tab === 'profile'
    || showLoginModal;

  // ONE save action for editable screens: tell the open settings panel to
  // flush anything still focused, then confirm visibly. Values themselves are
  // already persisted on change; this makes the explicit icon meaningful.
  const showSaved = (text?: string) => {
    setAlert(text || (lang === 'ar' ? 'تم حفظ الإعدادات' : 'Settings saved'));
    setTimeout(() => setAlert(null), 2500);
  };
  const handleMobileSave = () => {
    setSaveTick((t) => t + 1);
    showSaved();
  };
  const handleFloatingSave = () => {
    if (showLoginModal) saveLoginState();
    else handleMobileSave();
  };
  const saveLoginState = () => {
    const em = String(user?.email || email || '').toLowerCase().trim();
    if (!em) {
      setAlert(lang === 'ar' ? 'سجّل الدخول أولاً قبل الحفظ' : 'Sign in first to save');
      setTimeout(() => setAlert(null), 3000);
      return;
    }
    try {
      const raw = localStorage.getItem('finalyze_saved_accounts');
      const arr: unknown = raw ? JSON.parse(raw) : [];
      const list = Array.isArray(arr) ? arr.map((x) => String(x).toLowerCase().trim()).filter(Boolean) : [];
      const next = [em, ...list.filter((x) => x !== em)].slice(0, 8);
      localStorage.setItem('finalyze_saved_accounts', JSON.stringify(next));
      setSavedAccounts(next);
    } catch {}
    showSaved(lang === 'ar' ? 'تم حفظ بيانات الدخول' : 'Login settings saved');
  };

  return (
    <div className="mobile-only" style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', paddingBottom: 72 }}>
      <MobileHeader title={TITLES[tab]} lang={lang}
        onLangChange={(l) => { setLang(l); try { localStorage.setItem('language', l); } catch {} }}
        isDark={isDark}
        toggleTheme={() => {
          const v = !isDark; setIsDark(v);
          try { localStorage.setItem('theme', v ? 'dark' : 'light'); } catch {}
          try { if (v) document.body.classList.remove('light'); else document.body.classList.add('light'); } catch {}
        }}
        clientCount={isDev ? clientCount : 0}
        onClientsClick={() => goTab('clients')}
        onNotificationsClick={goHome}
        userEmail={user?.email || email || null}
        avatarUrl={customAvatar || user?.photoURL || null}
        onProfileClick={() => goTab('profile')}
        autoAnalysisRunning={autoAnalysisOn}
        radarCategory={radarProgress?.category ?? null}
        onAutoAnalysisToggle={canUseAnalysis ? toggleAutoAnalysis : undefined} />
      {/* Back and Save are the only floating controls; no header/overlay copies. */}
      {/* Paid plan strip: the client's plan is visible on every section of the
          app, with the same paid/free switch the desktop site has. SOLID YELLOW
          (brand accent) so it is impossible to miss as the free/paid link. */}
      {tab !== 'store' && mobileSub && (
        <div style={{ margin: '8px 14px 0', padding: '10px 12px', borderRadius: 12, background: '#FACC15', border: '1px solid #EAB308', boxShadow: '0 2px 10px rgba(234,179,8,0.35)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 }}>
            <span style={{ fontSize: 12.5, fontWeight: 900, color: '#111827', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {planPaid ? (lang === 'ar' ? 'خطتك المدفوعة' : 'Your paid plan') : (lang === 'ar' ? 'الخطة المدفوعة متوقفة' : 'Paid plan paused')}
              {': '}{mobileSub.label}
            </span>
            <span style={{ fontSize: 11, fontWeight: 700, color: '#78350F' }}>
              {(() => {
                const ms = new Date(mobileSub.expiryDate).getTime();
                if (!isFinite(ms)) return lang === 'ar' ? 'بانتظار المفتاح' : 'Waiting for key';
                const d = Math.max(0, Math.ceil((ms - Date.now()) / 86400000));
                return lang === 'ar' ? `${d} يوم متبقٍ` : `${d} days left`;
              })()}
              {!planPaid && (
                <span style={{ display: 'block', color: '#78350F' }}>
                  {lang === 'ar' ? 'الإشارات مخفية في الوضع المجاني' : 'Signals hidden in free mode'}
                </span>
              )}
            </span>
          </div>
          {isDev && (
            <button
              type="button"
              onClick={() => { if (planPaid) returnToFreePlan(); else activatePaidPlan(); }}
              style={{ flexShrink: 0, padding: '8px 12px', borderRadius: 10, border: 'none', cursor: 'pointer', fontSize: 11, fontWeight: 900, color: '#fff', background: planPaid ? '#111827' : '#065E46' }}
            >
              {planPaid ? (lang === 'ar' ? 'رجوع للمجانية' : 'Back to Free') : (lang === 'ar' ? 'تفعيل المدفوعة' : 'Activate Paid')}
            </button>
          )}
        </div>
      )}
      {/* Extra scroll space at the bottom of every screen that shows Save, so
          the floating control always lands in empty space and never collides
          with the last icon/button on that page. */}
      <div style={{ flex: 1, overflowY: 'auto', overflowAnchor: 'none', paddingBottom: showFloatingSave ? 68 : 0 }}>
        {tab === 'home' && <MobileHome fullSignals={displayedSignals} lang={lang} onDetail={setDetail} onTrade={(s) => { setSelSym(s); goTab('trade'); }} onRemove={removeSignal} onRemoveAll={clearAllSignalsMobile} autoTradeEnabled={auto} onAutoTradeToggle={setAutoBoth} radarOn={freshCount > 0} radarLabel={freshCount > 0 ? (lang === 'ar' ? `${freshCount} إشارة جديدة` : `${freshCount} new signals`) : null} radarProgress={radarProgress} signalsAllowed={canViewSignals} />}
        {tab === 'quotes' && isDev && <MobileQuotes quotes={quotes} onSelect={pickSymbol} />}
        {tab === 'positions' && <MobilePositions positions={positions} closed={closedTrades} onClose={closeTradeById} onSelect={(sym) => { setSelSym(sym); goTab('trade'); }} canTrade={(isDev || isPlanClient) && deploymentCanTrade} onDeleteHistory={deleteHistoryTradeMobile} onClearHistory={clearHistoryMobile} />}
        {tab === 'trade' && <MobileNewTrade quotes={quotes} defaultSymbol={selSym} lang={lang} balance={balance} signalFor={signalFor} onOpen={openTrade} canTrade={(isDev || isPlanClient) && deploymentCanTrade} canOpenManual={(isDev || isPlanClient) && deploymentCanTrade} isDeveloper={isDev} devEmail={user?.email || email || ''} />}
        {/* Desktop parity: a paid-plan client in paid mode gets Auto + Manual too. */}
        {tab === 'analysis' && canUseAnalysis && <MobileAnalysis lang={lang} settingsOpen={radarSettingsOpen} onSettingsOpenChange={setRadarSettingsOpen} saveTick={saveTick} />}
        {tab === 'manual' && canUseAnalysis && <MobileManualSheet lang={lang} onClose={goHome} onDone={runManual} />}
        {tab === 'transactions' && <TransactionsPage lang={lang} onBack={goBack} hideBack autoEmail={email} isDeveloper={isDev} onGoToStore={() => goTab('store')} onResumeSession={resumeStorePayment} />}
        {tab === 'store' && !storePlan && (
          <StorePage
            lang={lang}
            onBack={goBack}
            isDark={isDark}
            userName={user?.displayName || ''}
            userEmail={user?.email || email || ''}
            onBuyBot={(bot) => startStorePayment({ amount: bot.price / 100, label: '', durationDays: 0 }, bot)}
            onBuyPlan={(plan) => startStorePayment(
              {
                amount: plan.priceUsd,
                label: (lang === 'ar' ? plan.labelAr : plan.labelEn) || plan.key,
                durationDays: plan.durationDays,
                planUnit: plan.planUnit,
                planUnits: plan.planUnits,
              },
              null,
            )}
            customerPlan={mobileSub}
            planKeyEntered={isDev || planActive}
            paidMode={planPaid}
            onCustomerEnterKey={() => activatePaidPlan()}
            onCustomerUseFree={() => returnToFreePlan()}
            onCustomerUsePaid={() => activatePaidPlan()}
            onCustomerDeletePlan={() => { void deleteClientPlan(); }}
            onRequireAuth={() => setShowLoginModal(true)}
            hideInternalBack
            backSignal={storeBackSignal}
            onBackDepthChange={setStoreBackDepth}
          />
        )}
        {tab === 'store' && storePlan && (
          <PaymentModal
            key={(user?.uid || 'no-session') + (resumeSessionId ? `_${resumeSessionId}` : '')}
            isOpen={true}
            onClose={() => { setResumeSessionId(null); setStorePlan(null); setStoreBot(null); goTab('store'); }}
            planLabel={storePlan.label}
            amount={storePlan.amount}
            asPage
            lang={lang}
            botPurchase={storeBot}
            sectionTab={storeBot ? 'bot' : 'plan'}
            buyerEmail={isGoogleOrMicrosoftEmail(user?.email || email) ? (user?.email || email || '') : ''}
            buyerName={user?.displayName || ''}
            planDurationDays={storePlan.durationDays}
            planUnit={storePlan.planUnit}
            planUnits={storePlan.planUnits}
            currentPlanExpiry={mobileSub?.expiryDate ?? null}
            currentPlanLabel={mobileSub?.label ?? null}
            resumeSessionId={resumeSessionId}
            onBotPaid={() => { setResumeSessionId(null); setStorePlan(null); setStoreBot(null); goTab('store'); }}
            onGoToStore={() => { setResumeSessionId(null); setStorePlan(null); setStoreBot(null); goTab('store'); }}
            onGoToPlans={() => { setResumeSessionId(null); setStorePlan(null); setStoreBot(null); goTab('store'); }}
            onConfirm={completeStorePayment}
          />
        )}
        {tab === 'settings' && <MobileSettings autoTradeEnabled={auto} soundEnabled={sound} language={lang} onAutoTradeToggle={setAutoBoth} onSoundToggle={setSound} onLanguageChange={setLang} onClearCache={() => { setAlert('Cache cleared'); setTimeout(() => setAlert(null), 3000); }} version="3.1.0" savedAccounts={savedAccounts} onLoginClick={() => setShowLoginModal(true)} onLogoutClick={() => doLogout()} userEmail={user?.email || email || null} avatarUrl={customAvatar || user?.photoURL || null} activeSystem={settingsSystem} onActiveSystemChange={setSettingsSystem} saveTick={saveTick} />}
        {tab === 'profile' && <MobileProfile language={lang} userEmail={user?.email || email || null} avatarUrl={customAvatar || user?.photoURL || null} isLoggedIn={!!(user?.email || email)} onLoginClick={() => setShowLoginModal(true)} onLogoutClick={() => doLogout()} onProfileImageChange={onProfileImageChange} onLogoChange={onLogoChange} isFollowing={following} onFollowToggle={toggleFollowing} saveTick={saveTick} />}
        {tab === 'clients' && isDev && <MobileClientMonitor lang={lang} onClose={goHome} onCountChange={setClientCount} />}
        {children}
      </div>
      <MobileBottomNav
        activeTab={tab}
        onTabChange={(t) => {
          // The reasons screen is a full-page overlay on a phone. Choosing any
          // other tab must close it, otherwise the overlay stays on top and the
          // client cannot move between sections.
          setDetail(null);
          goTab(t);
        }}
        isDeveloper={isDev}
        hasPlan={canUseAnalysis}
        lang={lang}
        showPlanToggle={!isDev && planActive}
        planPaid={planPaid}
        onPlanToggle={() => { if (planPaid) returnToFreePlan(); else activatePaidPlan(); }}
      />
      {dialog && <MobileTradeDialog symbol={dialog.symbol} bid={dialog.bid} ask={dialog.ask} onOpen={(t, v) => { void executeDialogTrade(dialog.symbol, t, v); }} onClose={() => setDialog(null)} />}
      {detail && (isDev
        ? <MobileSignalDetail res={detail} lang={lang} onClose={() => setDetail(null)} />
        : <AnalysisDetailPage result={detail} onBack={() => setDetail(null)} lang={lang} isClient compact singleBack hideBack />)}
      {showLoginModal && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <div style={{ background: '#1a1a1a', borderRadius: 16, padding: 24, width: '90%', maxWidth: 400, color: '#fff', maxHeight: 'calc(100vh - 280px)', overflowY: 'auto' }}>
            {/* Back and Save use the same two floating controls as the rest of
                the phone app, so this overlay never duplicates either icon. */}
            <h3 style={{ margin: 0, fontSize: 18, fontWeight: 700, marginBottom: 16 }}>{lang === 'ar' ? 'تسجيل الدخول' : 'Login'}</h3>
            {loginError && (
              <div style={{ marginBottom: 12, padding: '8px 10px', borderRadius: 8, background: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.4)', color: '#fca5a5', fontSize: 12, lineHeight: 1.5 }}>
                {loginError}
              </div>
            )}
            {savedAccounts.length > 0 && (
              <div style={{ marginBottom: 16 }}>
                <div style={{ fontSize: 12, color: '#888', marginBottom: 8 }}>{lang === 'ar' ? 'الحسابات المحفوظة:' : 'Saved accounts:'}</div>
                {savedAccounts.map((em) => (
                  <button key={em} onClick={() => { doLogin(em); setShowLoginModal(false); }} style={{ display: 'block', width: '100%', padding: '10px 12px', background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.1)', borderRadius: 8, color: '#fff', fontSize: 13, marginBottom: 8, cursor: 'pointer', textAlign: 'left' }}>
                    {em}
                  </button>
                ))}
              </div>
            )}
            <button onClick={() => { setLoginError(null); doLogin(); setShowLoginModal(false); }} disabled={loadingAuth} style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', padding: '12px 16px', background: '#4285F4', border: 'none', borderRadius: 8, color: '#fff', fontSize: 14, fontWeight: 600, cursor: 'pointer', justifyContent: 'center', opacity: loadingAuth ? 0.6 : 1 }}>
              <img src="https://upload.wikimedia.org/wikipedia/commons/c/c1/Google_%22G%22_logo.svg" width="18" height="18" alt="Google" />
              {loadingAuth ? (lang === 'ar' ? 'جارٍ تسجيل الدخول…' : 'Signing in…') : (lang === 'ar' ? 'تسجيل الدخول بحساب Google' : 'Sign in with Google')}
            </button>
            <button onClick={() => setShowLoginModal(false)} style={{ marginTop: 12, width: '100%', padding: '8px', background: 'transparent', border: 'none', color: '#888', fontSize: 12, cursor: 'pointer' }}>
              {lang === 'ar' ? 'إلغاء' : 'Cancel'}
            </button>
          </div>
        </div>
      )}

      {/* ── THE two phone controls ─────────────────────────────────────────
          One floating back arrow, always bottom-right and above every layer
          (overlays included). One solid-yellow rectangular Save button pinned
          at the bottom of every editable section, shaped like the sign-in/out
          buttons. Neither control is ever rendered anywhere else. */}
      <button
        type="button"
        onClick={handleMobileBack}
        aria-label={lang === 'ar' ? 'رجوع' : 'Back'}
        title={lang === 'ar' ? 'رجوع' : 'Back'}
        style={{
          position: 'fixed', bottom: 84, right: 14, width: 46, height: 46,
          borderRadius: '50%', border: '2px solid #FACC15', background: '#111827',
          color: '#FACC15', display: 'flex', alignItems: 'center', justifyContent: 'center',
          cursor: 'pointer', padding: 0, zIndex: 2147483647,
          boxShadow: '0 4px 18px rgba(0,0,0,0.55)',
        }}
      >
        <ArrowLeft size={22} />
      </button>
      {showFloatingSave && (
        <button
          type="button"
          onClick={handleFloatingSave}
          className="mt5-btn mt5-btn-primary mt5-btn-block"
          aria-label={lang === 'ar' ? 'حفظ المتغيرات' : 'Save settings'}
          title={lang === 'ar' ? 'حفظ المتغيرات' : 'Save settings'}
          style={{
            position: 'fixed', bottom: 84, left: 14, right: 72, width: 'auto',
            height: 46, padding: '0 16px', borderRadius: 10,
            border: '2px solid #111827', background: '#FACC15', color: '#111827',
            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7,
            fontSize: 13, fontWeight: 900, cursor: 'pointer', zIndex: 2147483646,
            boxShadow: '0 4px 18px rgba(0,0,0,0.55)', boxSizing: 'border-box',
          }}
        >
          <Save size={18} /> {lang === 'ar' ? 'حفظ المتغيرات' : 'Save'}
        </button>
      )}
      {/* Deployment control: closed site blocks clients; the developer bypasses
          and the gate disappears as soon as their account is detected. */}
      <DeploymentGate
        open={!deploymentSiteOpen && !showLoginModal}
        lang={lang as Language}
        zIndex={2147483645}
        onDeveloperLogin={() => setShowLoginModal(true)}
      />
      {alert && <div className="mt5-signal-alert">{alert}</div>}
    </div>
  );
}
