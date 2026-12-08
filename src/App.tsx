import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { onAuthStateChanged, User, signInWithPopup, signInWithRedirect, getRedirectResult, GoogleAuthProvider, OAuthProvider, signOut, signInAnonymously } from 'firebase/auth';
import { auth, db } from './lib/firebase';
import { doc, getDoc, collection, addDoc, getDocs, updateDoc, deleteDoc, serverTimestamp, where, setDoc, query, orderBy, onSnapshot } from 'firebase/firestore';
import { motion, AnimatePresence } from 'motion/react';
import { playSuccess, playFail, playCompletion, playStart, playDrop, playCategoryChange, playMessengerPing, initAudio, getAudioContext } from './lib/audioEngine';
import { installUiClickSound } from './lib/uiClickSound';
import { trackPageView, trackClick } from './lib/tracking';
import { TrendingUp, Activity, ArrowLeft, Users, Shield } from 'lucide-react';
import Header from './components/Header';
import AnalysisForm from './components/AnalysisForm';
import AnalysisResultView from './components/AnalysisResultView';
import ConnectionStatus from './components/ConnectionStatus';
import LoginOverlay from './components/LoginOverlay';
import DevicePreview from './components/DevicePreview';
import SettingsModal from './components/SettingsModal';
import SidebarPanel from './components/SidebarPanel';
import TopSignals from './components/TopSignals';
import PortfolioPanel from './components/PortfolioPanel';
import ClientDashboard from './components/ClientDashboard';
import AnalysisDetailPage from './components/AnalysisDetailPage';

import { AnalysisResult, StrategySettings, AutoAnalysisSettings, MarketType, TradingStyle, SignalType } from './types';
import { DEFAULT_STRATEGY_SETTINGS, DEFAULT_AUTO_SETTINGS, SYMBOL_CATEGORIES, ALL_SYMBOLS_DB, SYMBOL_GROUPS, FREE_SYMBOLS, STOCKS_BY_EXCHANGE, CRYPTO_SCAN_LIMIT, mergeStrategySettings, needsGoldenWindowMigration } from './constants';
import { getOpenStockExchanges, exchangeLabel, StockExchangeKey } from './lib/marketHours';
import { FAVORITE_CATEGORY_ID, favoriteCategory, readFavoriteSymbols } from './lib/favoriteSymbols';
import { applyRetraceAllCategoriesMigration } from './lib/retraceMigration';
import { Language, translations } from './lib/i18n';
import { analyzeMarket } from './services/geminiService';
import { waitIfRateLimited } from './services/rateLimitTracker';
import { consumeSymbolAnalyses } from './services/manualQuota';
import { stopManualAnalysis } from './services/manualAnalysisControl';
import { readCustomSymbols, readHiddenSymbols } from './lib/customSymbols';
import ApiKeyModal from './components/ApiKeyModal';
import SubscriptionModal from './components/SubscriptionModal';
import PaymentModal from './components/PaymentModal';
import { stackedPlanExpiry } from './lib/planPeriod';
import { isFreshRadarSession, takeRadarStartNow, flagManualRadarStart, isRadarArmed, disarmRadar } from './services/radarSession';
import { radarSettingsKey, readRadarScanProgress, saveRadarScanProgress, clearRadarScanProgress, hasRadarScanProgress } from './services/radarScanState';
import AuthModal from './components/AuthModal';
import { getUnreadDevNotificationCount, getUnreadSiteRequestCount, fetchUserGrants, fetchUserGrantsForEmails, activateClientPlan, revokeClientPlanGrants, toMillis as grantTimeMillis } from './services/paymentRequests';
import ProfilePage from './components/ProfilePage';
import TransactionsPage from './components/TransactionsPage';
import AboutPage from './components/AboutPage';
import SuggestionsPage from './components/SuggestionsPage';
import TradeNowPage from './components/TradeNowPage';
import { AutoTradeEngine, AUTO_OPEN_SOUND_EVENT } from './services/autoTradeEngine';
import { deploymentFeatureAllowed } from './services/deploymentMode';
import { useDeploymentMode } from './hooks/useDeploymentMode';
import DeploymentGate from './components/DeploymentGate';
import { playChampagnePop } from './lib/tradeSounds';
import { pollMirrorEvents, listenMirrorEvents, isMirrorEnabled, setMirrorEnabled, publishDevBook } from './services/tradeMirror';
import { publishSharedSignals, readSharedSignalFeed, applySignalTombstones } from './services/sharedSignals';
import { startDevSettingsSync, DEV_SETTINGS_EVENT } from './services/devSettingsSync';
import { getTradeStore } from './services/paperTradingService';
import StorePage from './components/StorePage';
import SeoPricesPage from './pages/SeoPricesPage';
import StoreSettingsPage from './components/StoreSettingsPage';
import KeyPoolPanel from './components/KeyPoolPanel';
import { StoreBot, fetchStoreBots } from './services/storeService';
import { PaymentSession, getLastEmail } from './services/paymentSession';
import { ensureClientIdentity, silentClientLogin, readClientCredentials } from './services/clientIdentity';

/**
 * True when THIS client has a key of their own saved under their email(s).
 * Deliberately ignores the shared developer slots (finalyze_key1_value,
 * finalyze_user_groq_api_key) — a client must never inherit someone else's key.
 */
function hasAnyStoredKey(): boolean {
  try {
    return !!readClientOwnKeyForEmails(clientEmailsFor(currentUserEmail()));
  } catch { return false; }
}
import ClientMonitor from './components/ClientMonitor';
import SiteStatsPage from './components/SiteStatsPage';
import AdsManager from './components/AdsManager';
import { AdSlot } from './components/AdsManager';
import RadarSettingsPage from './components/RadarSettingsPage';
import MyPlanModal from './components/MyPlanModal';
import { StorePlan, fetchPlans, planLabel, planFeatures } from './services/storePlans';
import { clientDocId, isDeveloperEmail, DEVELOPER_EMAILS } from './lib/clientIds';
import { useMobile } from './lib/mobileDetect';
import './styles/mobile_pt1.css';
import './styles/mobile_pt2.css';
import { clientScopeKey, writeClientOwnKey, readClientOwnKey, clearClientOwnKey, rememberBuyerEmail, clientEmailsFor, readClientOwnKeyForEmails, applyRuntimeAnalysisKey, replaceClientOwnKey, forgetClientOwnKey, purgeOwnKeyForEmail, detectKeyProvider, setCurrentUserEmail, currentUserEmail } from './lib/clientScope';
import { isGoogleOrMicrosoftEmail, AuthProviderId } from './lib/authPolicy';
import { readProfileAsset } from './lib/profileAssets';
import { rememberSavedEmail } from './lib/savedAccounts';
import { dedupeSignals, topPerCategory, getSymbolCategory, attachCategories } from './lib/signalFeed';
import { AnalysisSymbolNotFoundError } from './lib/analysisSymbolAliases';


export type PageType = 'main' | 'settings' | 'apiKey' | 'plans' | 'radar' | 'paymentSettings' | 'clientMonitor' | 'profile' | 'about' | 'suggestions' | 'ads' | 'siteStats' | 'trade' | 'manualAnalysis' | 'manualResults' | 'store' | 'storeSettings' | 'transactions' | 'prices' | 'myPlan';

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [redirecting, setRedirecting] = useState(false);
  const [redirectingProvider, setRedirectingProvider] = useState<AuthProviderId | null>(null);
  const [manualAuthUrl, setManualAuthUrl] = useState<string | null>(null);
  const [paymentPlan, setPaymentPlan] = useState<{ amount: number; label: string; durationDays: number; planUnit?: string; planUnits?: number } | null>(null);
  const [botPurchase, setBotPurchase] = useState<StoreBot | null>(null);
  const [resumeSessionId, setResumeSessionId] = useState<string | null>(null);
  const [hasApiKey, setHasApiKey] = useState<boolean>(() => {
    return hasAnyStoredKey();
  });
  const [analysisResults, setAnalysisResults] = useState<AnalysisResult[] | null>(null);
  const [detailResult, setDetailResult] = useState<AnalysisResult | null>(null);
  const [clientDetailResult, setClientDetailResult] = useState<AnalysisResult | null>(null);
  const [clientSignals, setClientSignals] = useState<AnalysisResult[]>([]);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [lang, setLang] = useState<Language>(() => {
    const stored = localStorage.getItem('language');
    return (stored === 'ar' || stored === 'en') ? (stored as Language) : 'en';
  });
  useEffect(() => {
    localStorage.setItem('language', lang);
  }, [lang]);
  // Cleanup old API key artifacts on mount
  useEffect(() => {
    try {
      const k1 = localStorage.getItem('finalyze_key1_value');
      const old = localStorage.getItem('finalyze_user_groq_api_key');
      if (old && old === k1) localStorage.removeItem('finalyze_user_groq_api_key');
      if (old && !old.startsWith('gsk_') && !old.startsWith('AIzaSy') && !old.startsWith('AQ.')) localStorage.removeItem('finalyze_user_groq_api_key');
      localStorage.removeItem('finalyze_key1_provider');
      localStorage.removeItem('finalyze_key2_value');
    } catch {}
  }, []);
  const [isDark, setIsDark] = useState<boolean>(() => localStorage.getItem('theme') !== 'light');
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isPWA, setIsPWA] = useState(false);
  const [newSuggestionsCount, setNewSuggestionsCount] = useState(0);
  const [paymentRequestsCount, setPaymentRequestsCount] = useState(0);
  const [siteRequestsCount, setSiteRequestsCount] = useState(0);
  const isMobileDevice = useMobile();
  // Live deployment mode (public Firestore doc). Re-renders every device the
  // moment the developer switches Vercel / Local / Render / off.
  const deployment = useDeploymentMode();
  const deploymentSiteOpen = deploymentFeatureAllowed('browse');
  const deploymentCanAnalyze = deploymentFeatureAllowed('analysis');
  const deploymentCanTrade = deploymentFeatureAllowed('trading');

  useEffect(() => {
    const standalone = window.matchMedia('(display-mode: standalone)').matches || (window.navigator as any).standalone === true;
    setIsPWA(standalone);
  }, []);
  const [freemiumDisabled, setFreemiumDisabled] = useState(() => localStorage.getItem('finalyze_freemium_disabled') === 'true');
  const [clientLoginRequired, setClientLoginRequired] = useState(() => localStorage.getItem('finalyze_client_login_required') === 'true');
  // Guest sign-in surface: opened from the header, the sidebar, or the store's
  // purchase gate. One modal lists saved emails + Google sign-in.
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalNotice, setAuthModalNotice] = useState<string | null>(null);
  const openAuthModal = (notice?: string | null) => {
    setLoginError(null);
    setAuthModalNotice(notice || null);
    setAuthModalOpen(true);
  };
  const closeAuthModal = () => setAuthModalOpen(false);
  const [needsApiKey, setNeedsApiKeyState] = useState<string | null>(() => {
    try { return localStorage.getItem('finalyze_needs_api_key'); } catch { return null; }
  });
  const [pendingVerifyLink, setPendingVerifyLink] = useState<string | null>(localStorage.getItem('finalyze_verify_link') || null);
  const persistNeedsApiKey = (email: string | null) => {
    if (email) {
      // Safety net: never block registered clients (those already in finalyze_clients)
      const allClients: any[] = JSON.parse(localStorage.getItem('finalyze_clients') || '[]');
      if (email && allClients.some((c: any) => c.email === email)) {
        localStorage.removeItem('finalyze_needs_api_key');
        localStorage.removeItem('finalyze_needs_api_key_timestamp');
        setNeedsApiKeyState(null);
        return;
      }
      localStorage.setItem('finalyze_needs_api_key', email);
      localStorage.setItem('finalyze_needs_api_key_timestamp', Date.now().toString());
    } else {
      localStorage.removeItem('finalyze_needs_api_key');
      localStorage.removeItem('finalyze_needs_api_key_timestamp');
    }
    setNeedsApiKeyState(email);
  };

  const getPageFromHash = (): PageType => {
    const hash = window.location.hash.slice(1);
    if (['settings', 'apiKey', 'plans', 'radar', 'paymentSettings', 'clientMonitor', 'profile', 'about', 'suggestions', 'ads', 'siteStats', 'trade', 'manualAnalysis', 'manualResults', 'store', 'storeSettings', 'transactions', 'prices', 'myPlan'].includes(hash)) return hash as any;
    return 'main';
  };
  const [activePage, setActivePage] = useState<PageType>(getPageFromHash);
  const navStackRef = useRef<string[]>([]);

  const navigateTo = (page: PageType) => {
    if (page !== activePage) {
      navStackRef.current.push(activePage);
      setActivePage(page);
      if (!isDeveloperSession()) trackPageView(page).catch(() => {});
    }
  };

  const goBack = () => {
    if (navStackRef.current.length > 0) {
      const prev = navStackRef.current.pop()!;
      setActivePage(prev as PageType);
    } else {
      setActivePage('main');
    }
  };

  useEffect(() => {
    const handlePopState = (e: PopStateEvent) => {
      if (e.state && e.state.page) {
        setActivePage(e.state.page);
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);
  const [showForm, setShowForm] = useState(true);
  const radarScanningRef = useRef<boolean>(false);
  const radarSettledSignalsRef = useRef<any[]>([]);
  const [isScanningFinished, setIsScanningFinished] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('auto_settings');
      if (saved) {
        const parsed = JSON.parse(saved);
        // If radar is enabled, start as "waiting" (yellow), not scanning (green)
        return parsed.isEnabled === true;
      }
    } catch {}
    return false;
  });
  const [foundAnyStrong, setFoundAnyStrong] = useState(false);
  const [newSignalAlert, setNewSignalAlert] = useState<string | null>(null);
  // CLIENT: Radar status from developer
  const [clientRadarRunning, setClientRadarRunning] = useState(false);
  const [showRadarComplete, setShowRadarComplete] = useState(false);
  const [previewDevice, setPreviewDevice] = useState<'phone' | 'tablet' | null>(null);
  const prevRadarRunningRef = useRef(false);
  const [activeSubscription, setActiveSubscription] = useState<{ label: string; amount: number; expiryDate: string; requestNo?: number; durationDays?: number; firstReleasedAt?: string; planUnit?: string; planUnits?: number; email?: string } | null>(null);
  // A paid plan belongs to ONE account. It is only restored when the signed-in
  // user's email matches the email stored with it; a guest or a different
  // account never inherits someone else's plan from localStorage.
  useEffect(() => {
    if (!user?.email) {
      // Signed out (or auth not resolved yet): HIDE the plan but keep the record.
      // It stores its owner's email, so no other account can inherit it, and
      // deleting it here destroyed a legitimate plan whenever this effect ran
      // before Firebase finished restoring the session.
      setActiveSubscription(null);
      return;
    }
    try {
      const myEmail = (user.email || '').toLowerCase().trim();
      const saved = localStorage.getItem('active_subscription');
      if (!saved) { setActiveSubscription(null); return; }
      const sub = JSON.parse(saved);
      const subEmail = String(sub?.email || '').toLowerCase().trim();
      // Strict ownership: the plan must name this exact account. A record with
      // no owner (legacy) or another account's record unlocks NOTHING here.
      if (!subEmail || subEmail !== myEmail) {
        setActiveSubscription(null);
        return;
      }
      if (sub?.expiryDate && new Date(sub.expiryDate) < new Date()) {
        localStorage.removeItem('active_subscription');
        setActiveSubscription(null);
        return;
      }
      setActiveSubscription({ ...sub, email: myEmail });
    } catch {
      setActiveSubscription(null);
    }
  }, [user?.email]);

  // When an active subscribed plan reaches its expiry, close the paid features
  // automatically and return to the free plan
  useEffect(() => {
    if (!activeSubscription?.expiryDate) return;
    const checkExpiry = () => {
      try {
        const myEmail = (user?.email || '').toLowerCase().trim();
        const saved = localStorage.getItem('active_subscription');
        if (!saved) return;
        const sub = JSON.parse(saved);
        // Never touch a record that belongs to a different account.
        if (String(sub?.email || '').toLowerCase().trim() !== myEmail) return;
        if (sub?.expiryDate && new Date(sub.expiryDate).getTime() <= Date.now()) {
          console.log('[EXPIRY] Plan reached expiry time at', sub.expiryDate, '- removing active subscription');
          localStorage.removeItem('active_subscription');
          setActiveSubscription(null);
          // Persist the expiry for THIS account only, so a refresh cannot put an
          // expired plan back into paid mode.
          try {
            if (myEmail) {
              localStorage.setItem(clientScopeKey(myEmail, 'paid_mode'), 'false');
              localStorage.setItem(clientScopeKey(myEmail, 'free_mode'), 'true');
            }
          } catch {}
          setPaidMode(false);
          setFreeModeChosen(true);
        }
      } catch {}
    };
    checkExpiry();
    const t = setInterval(checkExpiry, 1000);
    return () => clearInterval(t);
  }, [activeSubscription?.expiryDate, user?.email]);

  const DEV_EMAILS = DEVELOPER_EMAILS;

const isDeveloperSession = () => {
    if (!user) return false;
    const email = (user.email || '').toLowerCase().trim();
    return DEV_EMAILS.includes(email);
  };
  const DEV_ONLY_PAGES: PageType[] = ['clientMonitor', 'ads', 'siteStats', 'manualAnalysis'];
  const isAr = lang === 'ar';
  const cxn = clientScopeKey(user?.email || '', '');
  const cxnSigKey = `${cxn}__signals`;
  const cxnCustomKey = `${cxn}__custom_symbols`;
  const cxnHiddenKey = `${cxn}__hidden_symbols`;
  const cxnAutoKey = `${cxn}__auto_settings`;
  // freeModeChosen: the client explicitly chose "Return to Free Plan". It is a
  // PERSISTED opt-out, so the grants poll below stops re-activating paid mode
  // (that is exactly why the button used to do nothing). Cleared when the plan
  // is activated again or a new payment arrives.
  const [freeModeChosen, setFreeModeChosen] = useState(false);
  // paidMode: whether the client currently USES the paid plan features. Owned plan
  // stays stored (activeSubscription) even in free mode until its period ends.
  const [paidMode, setPaidMode] = useState(true);

  // ── Paid / free mode ownership ────────────────────────────────────────────
  // The mode is stored PER ACCOUNT and written ONLY when the client changes it.
  // The old code initialised from — and persisted to — whatever scope existed
  // before Firebase restored `user` (the guest `cxn_anon__…` keys). On the next
  // load that guest value was read back, so a paying client dropped to free
  // after a refresh. The default is PAID: a client who owns a running plan is
  // always in plan mode after opening/refreshing, unless they explicitly chose
  // "Return to Free Plan" (free_mode === 'true').
  const accountEmail = () => (user?.email || currentUserEmail() || '').toLowerCase().trim();
  const persistAccountFlag = (base: 'paid_mode' | 'free_mode', value: boolean) => {
    try {
      const em = accountEmail();
      if (!em) return;
      localStorage.setItem(clientScopeKey(em, base), value ? 'true' : 'false');
    } catch {}
  };
  const choosePaidMode = (v: boolean) => { setPaidMode(v); persistAccountFlag('paid_mode', v); };
  const chooseFreeMode = (v: boolean) => { setFreeModeChosen(v); persistAccountFlag('free_mode', v); };
  const freeModeOverride = () => {
    try {
      const em = accountEmail();
      if (em) return localStorage.getItem(clientScopeKey(em, 'free_mode')) === 'true';
      return freeModeChosen;
    } catch { return freeModeChosen; }
  };
  // Hydrate for the signed-in account. Guests keep the safe paid default; the
  // explicit per-account opt-out is the ONLY thing that opens in free mode.
  useEffect(() => {
    const em = (user?.email || '').toLowerCase().trim();
    if (!em) return;
    let free = false;
    try { free = localStorage.getItem(clientScopeKey(em, 'free_mode')) === 'true'; } catch {}
    setFreeModeChosen(free);
    setPaidMode(!free);
  }, [user?.email]);
  // Keep the signed-in identity in sync. When the account actually changes, the
  // previous email's leftover key is deleted so a stale browser key can never be
  // reused on the new account. Auto-analysis also starts DISARMED for the new
  // identity: only an explicit ON by this account may start scanning.
  const lastSignedInEmail = useRef<string | null>(null);
  useEffect(() => {
    const cur = (user?.email || '').toLowerCase().trim();
    const prev = lastSignedInEmail.current;
    if (prev && prev !== cur) {
      forgetClientOwnKey(prev);
      disarmRadar();
    }
    lastSignedInEmail.current = cur || null;
    setCurrentUserEmail(cur);
  }, [user?.email]);
  // ownsPaidPlan: the account OWNS a paid plan, whether or not it is currently in
  // use. Storage scoping keys off this so returning to free never orphans data.
  const ownsPaidPlan = !isDeveloperSession() && !!activeSubscription;
  // isPlanClient: paid features are CURRENTLY in use. It must include paidMode —
  // otherwise "Return to Free Plan" flips a flag nothing reads and the button
  // looks completely dead.
  const isPlanClient = ownsPaidPlan && paidMode;
  // A plan with an expiryDate that has already passed is EXPIRED: no paid
  // features at all, even if the client still has a saved key. A fresh payment
  // (with a new grant confirmed by the developer) is required to reopen them.
  const subscriptionActive = !!activeSubscription && (!activeSubscription.expiryDate || new Date(activeSubscription.expiryDate) > new Date());
  // Analysis runs on the developer's key pool, so a client needs NO key of their
  // own: an approved plan is released the moment you confirm it, and this flag
  // simply means "this account may run analysis right now".
  const planKeyed = isDeveloperSession() || subscriptionActive;
  const planClientActive = subscriptionActive && paidMode;
  // The dashboard plan row (and the My Plan page) exist ONLY while the plan is
  // actually running: not expired, and not in free mode. When free, the plan is
  // still owned and can be re-activated from the store's Plans section.
  const showPlanControls = subscriptionActive && paidMode;
  const openMyPlan = () => { if (showPlanControls) navigateTo('myPlan'); };
  const [showMyPlan, setShowMyPlan] = useState(false);
  const [autoAnalyzeToken, setAutoAnalyzeToken] = useState(0);
  const [myPlans, setMyPlans] = useState<StorePlan[]>([]);
  useEffect(() => { fetchPlans().then(setMyPlans).catch(() => {}); }, []);
  const myPlanFeatures = useMemo(() => {
    if (!activeSubscription) return [] as string[];
    const byLabel = myPlans.find((p) => planLabel(p, isAr) === activeSubscription.label);
    const byPrice = myPlans.find((p) => Number(p.priceUsd) === activeSubscription.amount);
    const p = byLabel || byPrice;
    return p ? planFeatures(p, isAr) : [];
  }, [myPlans, activeSubscription, isAr]);
  const returnToFreePlan = () => {
    // Plan-exit must NOT wipe the account's signals (per user requirement):
    // only clearing is allowed during plan execution or at the end of the
    // analysis day. We simply opt out here and keep the existing signals.
    chooseFreeMode(true);
    choosePaidMode(false);
    setShowMyPlan(false);
    navigateTo('main');
  };
  const activatePaidPlan = () => {
    // Guard on OWNERSHIP, not on current mode: while in free mode isPlanClient is
    // false by design, and guarding on it made re-activation a silent no-op.
    if (!ownsPaidPlan) return;
    chooseFreeMode(false);
    choosePaidMode(true);
    setShowMyPlan(false);
    try {
      const saved = JSON.parse(localStorage.getItem(cxnSigKey) || '[]');
      setClientSignals(Array.isArray(saved) ? saved.filter((s: any) => !s.isSideways) : []);
    } catch {
      setClientSignals([]);
    }
    if (user?.email) {
      activateClientPlan(user.email, activeSubscription?.requestNo ?? null).catch(() => {});
    }
    navigateTo('main');
  };
  // Client deletes/cancels their plan (active OR pending-key). Revokes the plan
  // grants server-side (so the grants poll can't reactivate it), clears the
  // local subscription, and returns to free mode.
  const deleteClientPlan = async () => {
    if (user?.email) {
      await revokeClientPlanGrants(user.email).catch(() => {});
    }
    // Only this account's own record is removed; another account's plan on the
    // same browser is left untouched.
    try {
      const o = JSON.parse(localStorage.getItem('active_subscription') || 'null');
      const owner = String(o?.email || '').toLowerCase().trim();
      const myEmail = (user?.email || '').toLowerCase().trim();
      if (owner && (owner === myEmail || isDeveloperSession())) localStorage.removeItem('active_subscription');
    } catch {}
    setActiveSubscription(null);
    chooseFreeMode(false);
    choosePaidMode(false);
    setShowMyPlan(false);
    navigateTo('main');
  };
  const effectivePage: PageType = (DEV_ONLY_PAGES.includes(activePage) && !isDeveloperSession() && !((activePage === 'manualAnalysis' || activePage === 'manualResults') && isPlanClient)) ? 'main' : activePage;

  const [storeVisited, setStoreVisited] = useState(false);
  useEffect(() => {
    if (effectivePage === 'store') setStoreVisited(true);
  }, [effectivePage]);

  // When a paid plan is ACTIVE, the client must NOT see the developer's
  // published signals — they see only their own analysis. When NOT in an active
  // paid plan (guest, registered without plan, or paid switched to free mode),
  // the developer's signals ARE shown (read-only) via shared_results polling.
  useEffect(() => {
    if (isDeveloperSession()) return;
    if (isPlanClient) {
      // Paid active: hide developer feed; keep only the client's own signals.
      setTopSignals((prev) => (prev.length ? [] : prev));
      // Close any developer-signal detail panel that was open in free mode.
      setClientDetailResult(null);
    }
  }, [user, isPlanClient]);

  // CLIENT PLAN: load per-client scoped signals & auto settings when the plan
  // view is active. When NOT in an active paid plan, the developer's published
  // signals are shown via shared_results polling instead.
  useEffect(() => {
    if (isDeveloperSession()) return;
    if (isPlanClient) {
      try {
        const saved = JSON.parse(localStorage.getItem(cxnSigKey) || '[]');
        setClientSignals(Array.isArray(saved) ? saved.filter((s: any) => !s.isSideways) : []);
      } catch {
        setClientSignals([]);
      }
      try {
        const savedAuto = localStorage.getItem(cxnAutoKey);
        if (savedAuto) {
          const parsed = JSON.parse(savedAuto);
          if (parsed && typeof parsed === 'object') setAutoSettings((prev) => ({ ...prev, ...parsed }));
        }
      } catch {}
    } else {
      // Free mode / guest / no active plan: clear client's own plan feed.
      setClientSignals((prev) => (prev.length ? [] : prev));
    }
  }, [isPlanClient, cxnSigKey, cxnAutoKey]);

  // GUEST / REGISTERED WITHOUT ACTIVE PAID PLAN: poll the developer's published
  // signals (shared_results). These users see developer signals (read-only).
  // An active paid-plan client does NOT see them and runs their own analysis.
  useEffect(() => {
    if (isDeveloperSession() || isPlanClient) return;
    let cancelled = false;
    const loadFromFirestore = async () => {
      try {
        // ONE canonical feed document for desktop, phone and guests. Scanning
        // the whole collection let an old/stray document win and blank the UI.
        const feed = await readSharedSignalFeed();
        if (cancelled) return;
        const alive = applySignalTombstones(feed.results, feed);
        const filtered = alive.filter((r: any) => r && r.signal !== 'neutral' && r.signal !== 'no_entry' && !r.isSideways);
        setTopSignals(topPerCategory(attachCategories(filtered), 3));
      } catch {
        // ignore poll errors
      }
    };
    loadFromFirestore();
    const interval = setInterval(loadFromFirestore, 10000);
    return () => { cancelled = true; clearInterval(interval); };
  }, [isPlanClient, user]);

  // CLIENT: Sync freemium state from Firestore
  useEffect(() => {
    if (isDeveloperSession()) return;
    if (!user && clientLoginRequired) return;
    const syncFreemium = async () => {
      try {
        const snap = await getDoc(doc(db, 'shared_settings', 'freemium'));
        if (snap.exists()) {
          const data = snap.data();
          const disabled = data.disabled === true;
          setFreemiumDisabled(disabled);
          localStorage.setItem('finalyze_freemium_disabled', disabled ? 'true' : 'false');
          console.log('[CLIENT] Freemium state synced from Firestore:', disabled);
        }
      } catch (e) {
        console.warn('[CLIENT] Failed to sync freemium state:', e);
      }
    };
    syncFreemium();
    const interval = setInterval(syncFreemium, 10000);
    return () => clearInterval(interval);
  }, [user]);

  // CLIENT: Sync clientLoginRequired state from Firestore
  useEffect(() => {
    const syncClientLogin = async () => {
      try {
        const snap = await getDoc(doc(db, 'shared_settings', 'clientLogin'));
        if (snap.exists()) {
          const data = snap.data();
          const required = data.required === true;
          setClientLoginRequired(required);
          localStorage.setItem('finalyze_client_login_required', required ? 'true' : 'false');
          console.log('[SYNC] Client login state synced from Firestore:', required);
        }
      } catch (e) {
        console.warn('[SYNC] Failed to sync client login state:', e);
      }
    };
    syncClientLogin();
    const interval = setInterval(syncClientLogin, 10000);
    return () => clearInterval(interval);
  }, []);

  // CLIENT: Poll radar status from developer — only when in Free Mode!
  useEffect(() => {
    if (isDeveloperSession() || isPlanClient) return;
    if (!user && clientLoginRequired) return;
    let prevRunning = false;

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
        if (!latestData) return;
        const running = latestData.isRunning === true;
        setClientRadarRunning(running);

        // Radar just finished: play sound + show green banner
        if (prevRunning && !running) {
          try { initAudio(); } catch {}
          playAudio('completion');
          setShowRadarComplete(true);
          setTimeout(() => setShowRadarComplete(false), 30000);
        }
        prevRunning = running;
      } catch (e) {
        console.warn('[CLIENT] Failed to check radar status:', e);
      }
    };

    checkRadarStatus();
    const interval = setInterval(checkRadarStatus, 10000);
    return () => clearInterval(interval);
  }, [user]);

  const hasActivePlan = useMemo((): boolean => {
    if (isDeveloperSession()) return true;
    // A paid-plan client has an active plan when they're in paid mode AND own an
    // active (started) subscription. Whether their key is entered OR pending, the
    // analysis UI must not stay locked once a real paid plan is live — so if the
    // plan is started (real future expiryDate) treat it as active whether or not
    // the key was entered yet. If the plan is pending-key (no expiry), only the
    // gate / key flows unlock it.
    if (planClientActive) return true;
    // The client entered THEIR OWN key: the analysis UI is unlocked (they own an
    // active or granted plan attached to an email that holds a key).
    if (planKeyed) return true;
    if (activeSubscription && paidMode && activeSubscription.expiryDate && new Date(activeSubscription.expiryDate) > new Date()) return true;
    if (freemiumDisabled) return true;
    if (localStorage.getItem('finalyze_freemium_disabled') === 'true') return true;
    return false;
  }, [user, activeSubscription, freemiumDisabled, planClientActive, paidMode, planKeyed]);
  
  
  interface ClientRecord {
    id: string;
    email: string;
    uid: string;
    status: 'verified' | 'pending' | 'banned';
    plan: 'free' | 'paid';
    planExpiry: string | null;
    registeredAt: any;
    rank: number;
  }
  const [clients, setClients] = useState<ClientRecord[]>([]);

  const isNewClient = useMemo(() => {
    try {
      const localClients = JSON.parse(localStorage.getItem('finalyze_clients') || '[]');
      if (!user || !user.email) return false;
      const email = user.email.toLowerCase();
      const inClients = clients.some((c: any) => c.email?.toLowerCase() === email);
      const inLocal = localClients.some((c: any) => c.email?.toLowerCase() === email);
      return !inClients && !inLocal;
    } catch (e) {
      return false;
    }
  }, [clients, user]);

  const fetchClients = async () => {
    // Merge Firestore clients with localStorage fallback
    const localClients: ClientRecord[] = JSON.parse(localStorage.getItem('finalyze_clients') || '[]');
    try {
      const q = query(collection(db, 'clients'), orderBy('rank', 'asc'));
      const snap = await getDocs(q);
      const fsClients = snap.docs.map(d => ({ id: d.id, ...d.data() } as ClientRecord));
      const fsEmails = new Set(fsClients.map(c => c.email));
      const merged = [...fsClients, ...localClients.filter(c => !fsEmails.has(c.email))];
      // Sync localStorage with merged data so all clients persist locally
      localStorage.setItem('finalyze_clients', JSON.stringify(merged));
      setClients(merged);
    } catch (e) {
      console.warn('Failed to fetch clients from Firestore, using local cache:', e);
      setClients(localClients);
    }
  };

  // One-time repair for duplicate rows of the same customer. It covers BOTH
  // stores the Monitor shows: Firestore (stray random ids from before the
  // email-keyed ids) and the localStorage cache the table is fed from. It runs
  // ONLY from your signed-in session, is idempotent, and deletes a row only
  // after its data is on the surviving copy.
  const mergeDuplicateClients = async (): Promise<{ merged: number; removed: number }> => {
    let merged = 0;
    let removed = 0;
    const score = (r: any) =>
      (r.status === 'verified' ? 4 : 0) + (r.plan === 'paid' ? 2 : 0) + (r.uid ? 1 : 0);
    const key = (e: any) => String(e || '').toLowerCase().trim();
    const group = (rows: any[]) => {
      const byEmail = new Map<string, any[]>();
      for (const r of rows) {
        const e = key(r.email);
        if (!e || !e.includes('@')) continue;
        if (!byEmail.has(e)) byEmail.set(e, []);
        byEmail.get(e)!.push(r);
      }
      return byEmail;
    };

    // 1) Firestore: collapse every stray id onto the email-keyed document.
    try {
      const snap = await getDocs(query(collection(db, 'clients'), orderBy('rank', 'asc')));
      const rows = snap.docs.map((d) => ({ id: d.id, ...(d.data() as any) }));
      for (const [, list] of group(rows)) {
        const canonicalId = clientDocId(list[0].email);
        const canonical = list.find((r) => r.id === canonicalId);
        const others = list.filter((r) => r.id !== canonicalId);
        if (!others.length) continue;
        const best = [...list].sort((a, b) => score(b) - score(a))[0];
        if (canonical) {
          const patch: any = {};
          for (const k of Object.keys(best)) {
            if (k !== 'id' && canonical[k] === undefined) patch[k] = best[k];
          }
          if (Object.keys(patch).length) {
            await setDoc(doc(db, 'clients', canonicalId), patch, { merge: true });
          }
        } else {
          const { id: _drop, ...rest } = best;
          await setDoc(doc(db, 'clients', canonicalId), rest);
        }
        merged++;
        for (const r of others) {
          await deleteDoc(doc(db, 'clients', r.id));
          removed++;
        }
      }
    } catch (e) {
      console.warn('merge firestore clients failed:', e);
    }

    // 2) localStorage cache — where the table's rows live today.
    try {
      const local: ClientRecord[] = JSON.parse(localStorage.getItem('finalyze_clients') || '[]');
      const deduped: ClientRecord[] = [];
      for (const [, list] of group(local)) {
        if (list.length > 1) {
          merged++;
          removed += list.length - 1;
        }
        deduped.push([...list].sort((a, b) => score(b) - score(a))[0]);
      }
      if (deduped.length !== local.length) {
        localStorage.setItem('finalyze_clients', JSON.stringify(deduped));
      }
    } catch (e) {
      console.warn('merge local clients failed:', e);
    }

    await fetchClients();
    return { merged, removed };
  };

  const saveClientRecord = async (uid: string, email: string) => {
    try {
      const id = clientDocId(email);
      // Read ONLY this client's own document. A client is not allowed to list
      // the collection, so the row's rank/status/plan are never recomputed here —
      // an existing record is left exactly as the developer set it.
      const snap = await getDoc(doc(db, 'clients', id));
      if (!snap.exists()) {
        await setDoc(doc(db, 'clients', id), {
          email, uid, status: 'inactive', plan: 'free', planExpiry: null,
          registeredAt: serverTimestamp(), rank: 0,
        });
      } else if (!snap.data()?.uid) {
        await setDoc(doc(db, 'clients', id), { uid }, { merge: true });
      }
    } catch (e) {
      console.warn('Failed to save client record:', e);
    }
  };

  const updateClientStatus = async (uid: string, status: 'active' | 'inactive' | 'banned') => {
    try {
      const snap = await getDocs(query(collection(db, 'clients'), where('uid', '==', uid)));
      if (!snap.empty) {
        await updateDoc(doc(db, 'clients', snap.docs[0].id), { status });
        fetchClients();
      }
    } catch (e) { console.warn('Failed to update client status:', e); }
  };

  const isBannedEmail = (email: string): boolean => {
    const banned: string[] = JSON.parse(localStorage.getItem('finalyze_banned_emails') || '[]');
    return banned.includes(email.toLowerCase().trim());
  };

  const banClient = async (clientId: string) => {
    const target = clients.find(c => c.id === clientId);
    if (!target) return;
    const email = target.email.toLowerCase().trim();
    // Add to banned emails list
    const banned: string[] = JSON.parse(localStorage.getItem('finalyze_banned_emails') || '[]');
    if (!banned.includes(email)) {
      banned.push(email);
      localStorage.setItem('finalyze_banned_emails', JSON.stringify(banned));
    }
    // Update Firestore
    try { await updateDoc(doc(db, 'clients', clientId), { status: 'banned' }); } catch (e) { console.warn('Firestore ban failed:', e); }
    // Update localStorage clients
    const localClients: ClientRecord[] = JSON.parse(localStorage.getItem('finalyze_clients') || '[]');
    localStorage.setItem('finalyze_clients', JSON.stringify(localClients.map(c => c.id === clientId ? { ...c, status: 'banned' as const } : c)));
    fetchClients();
  };

  const deleteClientRecord = async (clientId: string) => {
    const target = clients.find(c => c.id === clientId);
    // Remove from Firestore
    try { await deleteDoc(doc(db, 'clients', clientId)); } catch (e) { console.warn('Firestore delete failed:', e); }
    // Remove from localStorage clients
    const localClients: ClientRecord[] = JSON.parse(localStorage.getItem('finalyze_clients') || '[]');
    localStorage.setItem('finalyze_clients', JSON.stringify(localClients.filter(c => c.id !== clientId)));
    // Remove from banned list (delete = unban + make email available again)
    if (target) {
      const banned: string[] = JSON.parse(localStorage.getItem('finalyze_banned_emails') || '[]');
      localStorage.setItem('finalyze_banned_emails', JSON.stringify(banned.filter(e => e !== target.email.toLowerCase().trim())));
    }
    fetchClients();
  };

  const deleteClientByEmail = async (email: string) => {
    const lowerEmail = email.toLowerCase().trim();
    // Remove from Firestore
    try {
      const snap = await getDocs(query(collection(db, 'clients'), where('email', '==', lowerEmail)));
      snap.docs.forEach(async (d) => { await deleteDoc(doc(db, 'clients', d.id)); });
    } catch (e) { console.warn('Firestore delete by email failed:', e); }
    // Remove from localStorage clients
    const localClients: ClientRecord[] = JSON.parse(localStorage.getItem('finalyze_clients') || '[]');
    localStorage.setItem('finalyze_clients', JSON.stringify(localClients.filter(c => c.email.toLowerCase() !== lowerEmail)));
    // Remove from client emails list
    const clientEmails: any[] = JSON.parse(localStorage.getItem('finalyze_client_emails') || '[]');
    localStorage.setItem('finalyze_client_emails', JSON.stringify(clientEmails.filter((c: any) => c.email.toLowerCase() !== lowerEmail)));
    // Remove from banned list
    const banned: string[] = JSON.parse(localStorage.getItem('finalyze_banned_emails') || '[]');
    localStorage.setItem('finalyze_banned_emails', JSON.stringify(banned.filter(e => e !== lowerEmail)));
    // Delete the client's OWN api key, so a deleted client comes back as a brand
    // new customer: no analysis until they buy a plan and save a fresh key.
    purgeOwnKeyForEmail(lowerEmail);
    fetchClients();
  };

  const [settings, setSettings] = useState<StrategySettings>(() => {
    const saved = localStorage.getItem('strategy_settings');
    if (saved) {
      try {
        const raw: any = JSON.parse(saved);
        // Seed the new per-category golden windows from the values this install was
        // already using, so a legacy global 70/90 still applies to non-FX markets.
        let needsPersist = needsGoldenWindowMigration(raw);
        const merged: any = mergeStrategySettings(raw);
        // Migrate legacy default thresholds (10/20/30 pips) to the new
        // ATR-normalized defaults (15/20/30 %). We only override when the
        // stored value exactly equals the old default, so a user who
        // intentionally set a specific pip value keeps their choice.
        if (merged.candleMatchDailyThreshold === 10) merged.candleMatchDailyThreshold = 15;
        if (merged.candleMatchWeeklyThreshold === 20) merged.candleMatchWeeklyThreshold = 20;
        if (merged.candleMatchMonthlyThreshold === 30) merged.candleMatchMonthlyThreshold = 30;
        // ── One-time migration: Reversal Guard (1W+1M) is a baseline safety guard and must be ON by default.
        // Legacy installs have {useCandleMatch:false, candleDirectionFilter:false/undefined} because the default used to be OFF.
        // We auto-correct once and set a flag, so afterwards the user's manual OFF is respected.
        const MIGRATION_KEY = 'reversalGuardMigrated_v2';
        if (!localStorage.getItem(MIGRATION_KEY)) {
          if (merged.useCandleMatch !== true) { merged.useCandleMatch = true; needsPersist = true; }
          if (merged.candleDirectionFilter !== true) { merged.candleDirectionFilter = true; needsPersist = true; }
          // Ensure daily/weekly/monthly enables are ON as well (they default to true)
          if (merged.candleMatchDailyEnabled === false && raw.candleMatchDailyEnabled === undefined) { merged.candleMatchDailyEnabled = true; needsPersist = true; }
          if (merged.candleMatchWeeklyEnabled === false && raw.candleMatchWeeklyEnabled === undefined) { merged.candleMatchWeeklyEnabled = true; needsPersist = true; }
          if (merged.candleMatchMonthlyEnabled === false && raw.candleMatchMonthlyEnabled === undefined) { merged.candleMatchMonthlyEnabled = true; needsPersist = true; }
          try { localStorage.setItem(MIGRATION_KEY, '1'); } catch {}
        } else {
          // After migration, keep parent in sync: if direction filter is ON, guard must be ON
          if (merged.candleDirectionFilter === true && merged.useCandleMatch !== true) merged.useCandleMatch = true;
        }
        // One-time: the 3-candle retrace confirmation is ON by default for forex.
        // Existing installs keep this off only if the developer explicitly turns
        // it off again after this migration (the flag prevents re-applying it).
        const RETRACE_FX_KEY = 'retraceForexDefault_v1';
        if (!localStorage.getItem(RETRACE_FX_KEY)) {
          if (merged.retraceFilterEnabledForex !== true) {
            merged.retraceFilterEnabledForex = true;
            needsPersist = true;
          }
          try { localStorage.setItem(RETRACE_FX_KEY, '1'); } catch {}
        }
        // One-time: crypto / stocks / metals now use the same lenient Retrace
        // rule as forex. After this flag the developer's manual OFF is kept.
        if (applyRetraceAllCategoriesMigration(merged)) needsPersist = true;
        if (needsPersist) { try { localStorage.setItem('strategy_settings', JSON.stringify(merged)); } catch {} }
        return merged;
      } catch (e) { return DEFAULT_STRATEGY_SETTINGS; }
    }
    return DEFAULT_STRATEGY_SETTINGS;
  });

  const [autoSettings, setAutoSettings] = useState<AutoAnalysisSettings>(() => {
    const saved = localStorage.getItem('auto_settings');
    let base = DEFAULT_AUTO_SETTINGS;
    if (saved) {
      try { base = { ...base, ...JSON.parse(saved) }; } catch (e) { base = DEFAULT_AUTO_SETTINGS; }
    }
    // Migrate old split stock categories into the single merged "stocks" category
    if (base.category && base.category !== 'all') {
      const parts = base.category.split(',').map((x: string) => x.trim());
      const normalized = parts.map((x: string) =>
        (x === 'stocks_us' || x === 'stocks_eu' || x === 'stocks_jp') ? 'stocks' : x
      );
      base = { ...base, category: [...new Set(normalized)].join(',') };
    }
    // Clients (free OR paid) may use Day Trading only. Scalping/Swing are
    // developer-only, so an old stored value is normalized on load.
    if (!isDeveloperSession() && base.tradingStyle && base.tradingStyle !== TradingStyle.DAY_TRADING) {
      base = { ...base, tradingStyle: TradingStyle.DAY_TRADING };
    }
    return base;
  });

  // ── Auto-analysis start policy (desktop + mobile share this gate) ─────────
  // A scan may start ONLY from a manual ON or when the re-analysis interval is
  // due. Opening/refreshing the page keeps auto-analysis OFF until the client
  // turns it ON; after that the interval loop re-analyses on its own.
  // The flag is raised by the USER ACTION, never by a settings restore — the
  // state updaters below must stay pure (React may call them twice).
  const autoEnabledRef = useRef(autoSettings.isEnabled);
  useEffect(() => { autoEnabledRef.current = autoSettings.isEnabled; }, [autoSettings.isEnabled]);

  const handleAutoSettingsChange = useCallback((next: AutoAnalysisSettings) => {
    if (next.isEnabled && !autoEnabledRef.current) flagManualRadarStart();
    setAutoSettings(next);
  }, []);

  const toggleAutoAnalysisManually = useCallback(() => {
    try { initAudio(); } catch {}
    const turningOn = !autoEnabledRef.current;
    if (turningOn) flagManualRadarStart();
    setAutoSettings((prev) => ({ ...prev, isEnabled: !prev.isEnabled }));
  }, []);

  const [cardColor, setCardColor] = useState<string>(() => {
    return localStorage.getItem('card_color') || '#F59E0B';
  });

  useEffect(() => {
    localStorage.setItem('card_color', cardColor);
    const r = parseInt(cardColor.slice(1, 3), 16);
    const g = parseInt(cardColor.slice(3, 5), 16);
    const b = parseInt(cardColor.slice(5, 7), 16);
    document.documentElement.style.setProperty('--card-bg', `${r},${g},${b}`);
    document.documentElement.style.setProperty('--card-bg-active', `${r},${g},${b}`);
  }, [cardColor]);

  useEffect(() => {
    localStorage.setItem('auto_settings', JSON.stringify(autoSettings));
    // Keep the paid client's per-account copy in step with the live value, so a
    // later plan/mode transition restores exactly what the client last chose.
    if (ownsPaidPlan) {
      try { localStorage.setItem(cxnAutoKey, JSON.stringify(autoSettings)); } catch {}
    }
  }, [autoSettings, ownsPaidPlan, cxnAutoKey]);
  const autoSettingsRef = useRef(autoSettings);
  useEffect(() => {
    autoSettingsRef.current = autoSettings;
  }, [autoSettings]);

  // A click tick on every button, icon, page link and section that gets pressed.
  useEffect(() => installUiClickSound(), []);

  // Web Audio API — keep unlocking on EVERY user gesture until the context is
  // truly running. The old one-shot unlock could miss entirely on
  // mobile/desktop: a locked context silently swallows ALL later programmatic
  // playback (including the developer notification pings).
  useEffect(() => {
    let done = false;
    const unlock = () => {
      if (done) return;
      try { initAudio(); } catch {}
      const ac = getAudioContext();
      if (ac && ac.state === 'running') {
        done = true;
        window.removeEventListener('click', unlock, true);
        window.removeEventListener('touchstart', unlock, true);
        window.removeEventListener('mousedown', unlock, true);
        window.removeEventListener('keydown', unlock, true);
      }
    };
    window.addEventListener('click', unlock, { capture: true, passive: true });
    window.addEventListener('touchstart', unlock, { capture: true, passive: true });
    window.addEventListener('mousedown', unlock, { capture: true, passive: true });
    window.addEventListener('keydown', unlock, { capture: true, passive: true } as any);
    return () => {
      window.removeEventListener('click', unlock, true);
      window.removeEventListener('touchstart', unlock, true);
      window.removeEventListener('mousedown', unlock, true);
      window.removeEventListener('keydown', unlock, true);
    };
  }, []);

  // Sync URL hash with activePage so refreshes keep the same page
  useEffect(() => {
    const hash = window.location.hash.slice(1);
    if ((hash || 'main') !== activePage) {
      window.location.hash = activePage === 'main' ? '' : activePage;
    }
  }, [activePage]);

  useEffect(() => {
    const VALID_PAGES = ['settings', 'apiKey', 'plans', 'radar', 'paymentSettings', 'clientMonitor', 'profile', 'about', 'suggestions', 'ads', 'siteStats', 'trade', 'manualAnalysis', 'manualResults', 'store', 'storeSettings', 'transactions', 'prices', 'myPlan'];
    const DEV_ONLY_PAGES = ['clientMonitor', 'ads', 'siteStats', 'manualAnalysis', 'manualResults', 'storeSettings'];
    const onHashChange = () => {
      const hash = window.location.hash.slice(1);
      if (!VALID_PAGES.includes(hash)) { setActivePage('main'); return; }
      if (DEV_ONLY_PAGES.includes(hash) && !isDeveloperSession() && !((hash === 'manualAnalysis' || hash === 'manualResults') && isPlanClient)) { setActivePage('main'); return; }
      setActivePage(hash as any);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [user, isPlanClient]);

  const [progress, setProgress] = useState<{ current: string, total: number, index: number, failed?: number, exchange?: string } | null>(null);
  // Radar (auto-analysis) progress is tracked SEPARATELY from manual-analysis
  // progress. Both used to share `progress`, so running a manual analysis lit
  // the "auto analysis" icon in the Header by mistake. The radar writes here;
  // the Header reads from here. Manual analysis keeps using `progress` only.
  const [radarProgress, setRadarProgress] = useState<{ current: string, total: number, index: number, failed?: number, category?: string, exchange?: string } | null>(null);
  // Signal storage is SCOPED per user account so one account never sees
  // another account's signals (signals stay "clean" per account).
  const signalsStorageKey = () => {
    try {
      const e = (currentUserEmail() || 'guest').toLowerCase().replace(/[^a-z0-9@._-]/g, '_');
      return `top_signals_persistent__${e}`;
    } catch { return 'top_signals_persistent__guest'; }
  };
  const [topSignals, setTopSignals] = useState<AnalysisResult[]>([]);
  // ONE-TIME CLEANUP of the old developer-signal leak. Earlier builds saved the
  // polled developer feed into each client's own `top_signals_persistent__…`
  // key, so a paid client could see developer signals again after a refresh.
  // Purge that key once per non-developer account; from now on only the
  // developer writes it and only paid-client analysis is ever stored there.
  useEffect(() => {
    const em = (user?.email || '').toLowerCase().trim();
    if (!em || isDeveloperEmail(em)) return;
    const safe = em.replace(/[^a-z0-9@._-]/g, '_');
    const marker = `finalyze_signals_leak_purged_v1__${safe}`;
    try {
      if (localStorage.getItem(marker) === '1') return;
      localStorage.removeItem(`top_signals_persistent__${safe}`);
      localStorage.setItem(marker, '1');
    } catch {}
  }, [user?.email]);
  // Load the developer's own signals (the only account that OWNS topSignals).
  // A client — paid or free — must never restore developer signals from local
  // storage: paid clients use their own analysis (clientSignals) and free/guest
  // accounts get the polled developer feed in memory (never persisted).
  useEffect(() => {
    if (!isDeveloperSession()) {
      setTopSignals([]);
      return;
    }
    try {
      const stored = JSON.parse(localStorage.getItem(signalsStorageKey()) || '[]');
      setTopSignals(Array.isArray(stored) ? topPerCategory(dedupeSignals(stored.filter((s: AnalysisResult) => s.signal !== 'neutral' && s.signal !== 'no_entry')), 3) : []);
    } catch { setTopSignals([]); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.uid, user?.email, isPlanClient]);

  // RESTORE developer signals from the shared feed. A new build / a transient
  // guest state could leave the local developer list empty; before this fix that
  // empty state was immediately published back, wiping every category on both
  // desktop and phone. The feed is authoritative whenever local state is empty.
  useEffect(() => {
    if (!isDeveloperSession() || !user) return;
    let cancelled = false;
    const restore = async () => {
      try {
        const feed = await readSharedSignalFeed();
        if (cancelled || !feed.results.length) return;
        const alive = applySignalTombstones(feed.results, feed);
        const visible = topPerCategory(
          attachCategories(dedupeSignals(alive.filter((r: any) =>
            r && r.signal !== 'neutral' && r.signal !== 'no_entry' && !r.isSideways))),
          3,
        );
        if (!visible.length) return;
        setTopSignals((prev) => {
          if (prev.length) return prev;
          try { localStorage.setItem(signalsStorageKey(), JSON.stringify(visible)); } catch {}
          return visible as AnalysisResult[];
        });
      } catch { /* retry on the next tick */ }
    };
    void restore();
    const iv = setInterval(restore, 10000);
    return () => { cancelled = true; clearInterval(iv); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.uid, user?.email]);
  const [lastSyncStatus, setLastSyncStatus] = useState<{ ok: boolean; count?: number; error?: string; time: number } | null>(null);

  // Web Audio API ΓÇö no unlock needed

  const playAudio = (type?: 'success' | 'fail' | 'completion' | 'start' | 'drop') => {
    const vol = Math.max(0, Math.min(1, autoSettings.volume || 0.5));
    if (type === 'success') playSuccess(vol);
    else if (type === 'completion') playCompletion(vol);
    else if (type === 'start') playStart(vol);
    else if (type === 'drop') playDrop(vol);
    else playFail(vol);
  };

  // Strip undefined values recursively (Firestore rejects undefined)
  const cleanForFirestore = (obj: any): any => {
    if (obj === undefined || obj === null) return obj;
    if (Array.isArray(obj)) return obj.map(cleanForFirestore);
    if (typeof obj === 'object') {
      const clean: any = {};
      for (const [k, v] of Object.entries(obj)) {
        if (v !== undefined) clean[k] = cleanForFirestore(v);
      }
      return clean;
    }
    return obj;
  };

  // Track the most up-to-date signals instantly to avoid stale closures
  const signalsRef = useRef(topSignals);
  const syncTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ── Global auto-trade engine ──────────────────────────────────────────
  // Runs while the app is open, on ANY page (not just the trade page), so a
  // strong signal is opened the moment it appears and re-opened after an
  // auto-close while its signal is still shown. Started once; fed the latest
  // signals/leverage on every change. Only acts when the user has auto-trade
  // ON (localStorage AUTO_TRADE_KEY) — otherwise it stays idle.
  const autoEngineRef = useRef<AutoTradeEngine | null>(null);
  // Same-tab auto-trade switch generation. The engine-feeding useEffect below
  // depends on [topSignals, user] only, so flipping the toggle on the trade
  // page (same tab — no `storage` event fires) would otherwise leave a
  // running engine alive. Bumping this state forces a re-run that starts or
  // stops the engine immediately.
  const [autoTradeGen, setAutoTradeGen] = useState(0);
  useEffect(() => {
    const onAutoTrade = (e: Event) => {
      const on = (e as CustomEvent)?.detail?.on;
      if (typeof on === 'boolean' && !on) {
        // Switch OFF: stop instantly, don't wait for any re-render.
        autoEngineRef.current?.stop();
        autoEngineRef.current = null;
      }
      setAutoTradeGen((n) => n + 1);
    };
    const onStorage = (ev: StorageEvent) => {
      if (!ev.key || ev.key === 'paper_trading_auto_trade') {
        try {
          if (localStorage.getItem('paper_trading_auto_trade') === '0') {
            autoEngineRef.current?.stop();
            autoEngineRef.current = null;
          }
        } catch { /* ignore */ }
        setAutoTradeGen((n) => n + 1);
      }
    };
    try { window.addEventListener('finalyze-auto-trade-changed', onAutoTrade as EventListener); } catch {}
    try { window.addEventListener('storage', onStorage); } catch {}
    return () => {
      try { window.removeEventListener('finalyze-auto-trade-changed', onAutoTrade as EventListener); } catch {}
      try { window.removeEventListener('storage', onStorage); } catch {}
    };
  }, []);
  useEffect(() => {
    // Auto-trade mirrors the trade page's own toggle: it defaults to ON and only
    // runs when the user has NOT explicitly turned it OFF (which writes '0').
    // This must match TradeNowPage's AUTO_TRADE_KEY semantics (`!== '0'`), else
    // the engine would never start for a user who left the toggle at its default.
    const isAutoOn = (() => { try { return localStorage.getItem('paper_trading_auto_trade') !== '0'; } catch { return true; } })();
    if (!isAutoOn) {
      autoEngineRef.current?.stop();
      autoEngineRef.current = null;
      return;
    }
    // Read the account's real leverage so margin checks are accurate (not a
    // hardcoded 100).
    let currentLeverage = 100;
    try {
      const raw = JSON.parse(localStorage.getItem('paper_trading_data') || 'null');
      if (raw && typeof raw.leverage === 'number' && raw.leverage > 0) currentLeverage = raw.leverage;
    } catch { /* keep default */ }
    // PAID-ONLY auto trading: the developer trades the developer feed, a paid
    // client trades ONLY their own analysed signals, a free/guest account never
    // feeds the engine (developer signals are read-only for them).
    // Deployment control: Local mode / closed site stops client trading at once;
    // the developer keeps working in every mode.
    if (!deploymentFeatureAllowed('trading')) {
      autoEngineRef.current?.stop();
      autoEngineRef.current = null;
      return;
    }
    const entitledFeed = isDeveloperSession() ? topSignals : isPlanClient ? clientSignals : [];
    // Feed the engine the EXACT set the UI displays: Top 3 per category
    // (strong first, then confidence). No more opening extra trades outside the
    // displayed signals — and no displayed signal left without its trade.
    const feedSignals = topPerCategory(entitledFeed, 3).map((s: any) => ({
      symbol: s.symbol,
      signal: s.signal,
      entryPrice: s.entryPrice ?? null,
      stopLoss: s.stopLoss ?? null,
      takeProfit: s.takeProfit ?? null,
    }));
    const tradeMode: 'free' | 'paid' = isDeveloperSession() || isPlanClient ? 'paid' : 'free';
    // During radar scan, never feed ALL displayed signals to the engine — only the
    // settled top-3-per-category set (so no trade opens until its category is
    // fully analyzed and filtered). The scan loop feeds them manually with gaps.
    if (radarScanningRef.current) {
      if (autoEngineRef.current) {
        try { autoEngineRef.current.updateConfig({ signals: [...radarSettledSignalsRef.current] }); } catch {}
      }
      return;
    }
    if (!autoEngineRef.current) {
      autoEngineRef.current = new AutoTradeEngine({
        user,
        leverage: currentLeverage,
        signals: feedSignals,
        isDeveloper: isDeveloperSession(),
        origin: user?.uid || user?.email || '',
        tradeMode,
      });
      autoEngineRef.current.start();
    } else {
      autoEngineRef.current.updateConfig({
        user,
        leverage: currentLeverage,
        signals: feedSignals,
        isDeveloper: isDeveloperSession(),
        origin: user?.uid || user?.email || '',
        tradeMode,
      });
    }
  }, [topSignals, clientSignals, user, autoTradeGen, isPlanClient, isScanningFinished, deployment.mode]);

  useEffect(() => () => { autoEngineRef.current?.stop(); autoEngineRef.current = null; }, []);

  // ── Champagne pop on every AUTO open ─────────────────────────────────────
  // The global AutoTradeEngine dispatches AUTO_OPEN_SOUND_EVENT (it is headless
  // and owns no audio). We play the champagne-cork pop here in the UI layer —
  // on the developer device AND on any client device whose engine mirrors it.
  useEffect(() => {
    const onPop = (e: Event) => {
      const d = (e as CustomEvent)?.detail as any;
      try {
        const vol = Math.max(0, Math.min(1, autoSettingsRef.current?.volume ?? 0.7));
        playChampagnePop(vol);
      } catch {}
      try {
        const sym = d?.symbol || '';
        const side = d?.side === 'sell' ? (lang === 'ar' ? 'بيع' : 'SELL') : (lang === 'ar' ? 'شراء' : 'BUY');
        setNewSignalAlert(lang === 'ar' ? `🍾 صفقة تلقائية — ${side} ${sym}` : `🍾 Auto trade — ${side} ${sym}`);
        setTimeout(() => setNewSignalAlert(null), 8000);
      } catch {}
    };
    try { window.addEventListener(AUTO_OPEN_SOUND_EVENT, onPop as EventListener); } catch {}
    return () => { try { window.removeEventListener(AUTO_OPEN_SOUND_EVENT, onPop as EventListener); } catch {} };
  }, [lang]);

  // ── CLIENT trade mirror ──────────────────────────────────────────────────
  // FREE + PAID clients (mirror switch ON, default ON) execute the developer's
  // broadcast opens/closes locally, in sync. Developer sessions skip.
  // The developer can gate FREE accounts off via config/mirror in Firestore
  // (default allowed). OPENs are honoured only for symbols with a currently
  // DISPLAYED signal (analysis radar or manual) — hand-opened dev tickets
  // are never mirrored.
  const [mirrorFreeAllowed, setMirrorFreeAllowed] = useState<boolean>(() => {
    try {
      const v = localStorage.getItem('finalyze_mirror_free_allowed');
      return v == null ? true : v !== '0';
    } catch { return true; }
  });
  useEffect(() => {
    let alive = true;
    // Remote kill-switch (developer device writes config/mirror): one flip
    // applies everywhere. Missing doc = allowed.
    const loadRemote = async () => {
      try {
        const snap = await getDoc(doc(db, 'config', 'mirror'));
        if (!alive) return;
        if (snap.exists()) {
          const d: any = snap.data();
          if (typeof d?.freeAllowed === 'boolean') setMirrorFreeAllowed(d.freeAllowed);
        }
      } catch {}
    };
    void loadRemote();
    const iv = setInterval(loadRemote, 60000);
    const onLocal = (e: Event) => {
      try { setMirrorFreeAllowed((e as CustomEvent)?.detail?.on ?? true); } catch {}
    };
    try { window.addEventListener('finalyze-mirror-free-changed', onLocal as EventListener); } catch {}
    return () => { alive = false; clearInterval(iv); try { window.removeEventListener('finalyze-mirror-free-changed', onLocal as EventListener); } catch {} };
  }, []);
  // Client-side mirror toggle (user flips ON/OFF in MyPlanModal).
  const [mirrorEnabledState, setMirrorEnabledState] = useState<boolean>(() => isMirrorEnabled());
  useEffect(() => {
    const onToggle = () => { try { setMirrorEnabledState(isMirrorEnabled()); } catch {} };
    try { window.addEventListener('finalyze-mirror-changed', onToggle as EventListener); } catch {}
    return () => { try { window.removeEventListener('finalyze-mirror-changed', onToggle as EventListener); } catch {} };
  }, []);
  useEffect(() => {
    if (isDeveloperSession()) return;
    // PAID clients keep control of their own account: copy-trading is opt-in.
    // FREE / GUEST accounts are a pure mirror of the developer's book, so they
    // follow automatically (only the developer kill-switch can stop them).
    // PAID clients keep control of their own account: copy-trading is opt-in.
    // FREE / GUEST accounts ALWAYS run the mirror: only closes, clears, resets
    // and book reconciliation matter for them (the developer kill-switch below
    // gates NEW opens only), so their book can never drift from the developer's.
    if (isPlanClient && !mirrorEnabledState) return;
    let alive = true;
    let busy = false;
    const displayed = () => {
      // FREE MODE (guest, no plan, or subscriber paused to free): an empty list
      // means "no analysis fence" — the mirror follows the developer's book
      // automatically, which is the whole point of free mode (view-only copy).
      // PAID: only symbols from the client's own displayed analysis are copied.
      if (!isDeveloperSession() && !isPlanClient) return [];
      return [
        ...(Array.isArray(topSignals) ? topSignals.map((s: any) => s?.symbol).filter(Boolean) : []),
        ...(Array.isArray(clientSignals) ? clientSignals.map((s: any) => s?.symbol).filter(Boolean) : []),
      ];
    };
    const mirrorOpts = () => ({
      user,
      displayedSymbols: displayed(),
      displayedSignals: [
        ...(Array.isArray(topSignals) ? topSignals : []),
        ...(Array.isArray(clientSignals) ? clientSignals : []),
      ].map((s: any) => ({ symbol: s?.symbol, signal: s?.signal, entryPrice: s?.entryPrice ?? null, stopLoss: s?.stopLoss ?? null, takeProfit: s?.takeProfit ?? null })),
      mode: (isDeveloperSession() || isPlanClient ? 'paid' : 'free') as 'free' | 'paid',
      // Free/guest mirror is automatic — no per-client toggle.
      force: !isPlanClient,
      // Kill-switch (developer → Client Monitor) gates new open copies only.
      allowOpen: isDeveloperSession() || isPlanClient ? true : mirrorFreeAllowed,
      playChampagne: () => {
        try { playChampagnePop(Math.max(0, Math.min(1, autoSettingsRef.current?.volume ?? 0.7))); } catch {}
      },
      notify: (msg: string) => {
        try {
          setNewSignalAlert(msg);
          setTimeout(() => setNewSignalAlert(null), 8000);
        } catch {}
      },
    });
    const tick = async () => {
      if (!alive || busy) return;
      busy = true;
      try {
        await pollMirrorEvents(mirrorOpts());
      } catch {} finally { busy = false; }
    };
    void tick();
    const iv = setInterval(tick, 5000);
    const onMirror = () => { void tick(); };
    try { window.addEventListener('finalyze-mirror-changed', onMirror as EventListener); } catch {}
    // REAL-TIME: execute a developer open within milliseconds of the broadcast
    // (the 10s poll above remains as a fallback for missed snapshots).
    let disposeRealtime: VoidFunction | null = null;
    try { disposeRealtime = listenMirrorEvents(mirrorOpts()); } catch {}
    return () => {
      alive = false;
      clearInterval(iv);
      try { disposeRealtime?.(); } catch {}
      try { window.removeEventListener('finalyze-mirror-changed', onMirror as EventListener); } catch {}
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, isPlanClient, mirrorFreeAllowed, topSignals, clientSignals, mirrorEnabledState]);

  // DEVELOPER: publish the LIVE BOOK (symbols currently held open) so free/guest
  // mirrors converge on it. This is the safety net behind close/clear events: a
  // developer reset — from the desktop OR the phone — empties this book, and
  // every free/guest device drops stale open copies on its next poll, even if
  // it was offline when the event was broadcast.
  const devBookSigRef = useRef('');
  const devBookAtRef = useRef(0);
  useEffect(() => {
    if (!isDeveloperSession() || !user) return;
    let alive = true;
    const publish = async () => {
      try {
        const store = getTradeStore(user);
        const list = await store.listTrades();
        if (!alive) return;
        const sig = list
          .filter((t: any) => t.status === 'open')
          .map((t: any) => String(t.symbol || '').toUpperCase())
          .sort()
          .join(',');
        // Write only when the open book changed, plus a 10-minute heartbeat so
        // clients never treat the book as abandoned while the dev is idle.
        if (sig !== devBookSigRef.current || Date.now() - devBookAtRef.current > 10 * 60 * 1000) {
          const wrote = await publishDevBook(list as any, user.email || '');
          if (wrote) {
            devBookSigRef.current = sig;
            devBookAtRef.current = Date.now();
          } else {
            // A shrink was withheld by the two-strike safety guard: retry on the
            // next 10s tick instead of waiting for the 10-minute heartbeat.
            devBookSigRef.current = '';
          }
        }
      } catch { /* keep the previous book on transient errors */ }
    };
    void publish();
    const iv = setInterval(publish, 10000);
    return () => { alive = false; clearInterval(iv); };
  }, [user]);

  useEffect(() => {
    signalsRef.current = topSignals;
    // Only the developer's own feed (and a paid client's own analysis, which is
    // stored separately as clientSignals) may be persisted to this account key.
    // A guest / free client sees a POLLED copy of the developer feed, so writing
    // it into their scoped key would leak developer signals into a future paid
    // session. Paid clients get their key cleared instead.
    if (isDeveloperSession()) {
      // Keep the last good local snapshot during a transient empty state.
      if (topSignals.length > 0) {
        try { localStorage.setItem(signalsStorageKey(), JSON.stringify(topSignals)); } catch {}
      }
    } else if (isPlanClient) {
      try { localStorage.removeItem(signalsStorageKey()); } catch {}
    }

    // Debounced synchronization to Firestore — only the latest state wins.
    // publishSharedSignals merges, so deletion tombstones / clearedAt written by
    // a delete are preserved instead of being wiped by a radar re-publish.
    // Never publish an empty local state: a transient empty list used to erase
    // the shared feed and leave every category blank on desktop and phone.
    if (isDeveloperSession() && topSignals.length > 0) {
      if (syncTimeoutRef.current) clearTimeout(syncTimeoutRef.current);
      syncTimeoutRef.current = setTimeout(() => {
        publishSharedSignals(attachCategories(dedupeSignals(topSignals)), {
          developerEmail: user?.email || '',
        }).then(() => {
          console.log('Top signals synced to Firestore successfully, count:', topSignals.length);
          setLastSyncStatus({ ok: true, count: topSignals.length, time: Date.now() });
        }).catch(e => {
          console.warn('Failed to sync top signals to Firestore:', e);
          setLastSyncStatus({ ok: false, error: String(e), time: Date.now() });
        });
      }, 300);
    }
  }, [topSignals, user]);

  // DEVELOPER: apply deletions broadcast by the developer's OTHER device.
  // The desktop is the feed publisher, so it never consumed it like a client;
  // without this a signal deleted on the phone stayed visible on the desktop.
  // Tombstones make this idempotent: only signals older than their deletion
  // marker (or older than the last clear) are removed, while a fresh analysis of
  // the same symbol re-appears normally.
  useEffect(() => {
    if (!isDeveloperSession()) return;
    let cancelled = false;
    const syncDeletions = async () => {
      try {
        const feed = await readSharedSignalFeed();
        if (cancelled) return;
        if (!feed.clearedAt && Object.keys(feed.deletedSymbols).length === 0) return;
        setTopSignals((prev) => {
          const next = applySignalTombstones(prev, feed);
          if (next.length === prev.length) return prev;
          console.log(`[DEV] applied shared signal deletions: ${prev.length - next.length} removed`);
          try { window.dispatchEvent(new CustomEvent('finalyze-signals-changed')); } catch {}
          return next;
        });
      } catch { /* retry on the next tick */ }
    };
    void syncDeletions();
    const iv = setInterval(syncDeletions, 10000);
    return () => { cancelled = true; clearInterval(iv); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  // DEVELOPER: Force sync on startup — ensures signals are always in Firestore
  useEffect(() => {
    if (!isDeveloperSession() || !user) return;
    const current = signalsRef.current;
    if (current.length === 0) return;
    console.log('[DEV] Startup sync — pushing', current.length, 'signals to Firestore');
    publishSharedSignals(attachCategories(dedupeSignals(current)), {
      developerEmail: user?.email || '',
    }).then(() => {
      console.log('[DEV] Startup sync successful');
      setLastSyncStatus({ ok: true, count: current.length, time: Date.now() });
    }).catch(e => {
      console.warn('[DEV] Startup sync failed:', e);
      setLastSyncStatus({ ok: false, error: String(e), time: Date.now() });
    });
  }, [user]);

  // DEVELOPER: Sync radar status to Firestore so clients see banners
  useEffect(() => {
    if (!isDeveloperSession() || !user) return;
    const isRunning = !isScanningFinished && autoSettings.isEnabled;
    setDoc(doc(db, 'shared_status', 'latest'), {
      isRunning,
      progress: isRunning ? (radarProgress ? { current: radarProgress.current, total: radarProgress.total, index: radarProgress.index, category: radarProgress.category ?? null } : null) : null,
      timestamp: new Date().toISOString(),
      developerEmail: user?.email || '',
    }).catch(e => console.warn('[DEV] Failed to sync radar status:', e));
  }, [isScanningFinished, autoSettings.isEnabled, user, radarProgress]);

  useEffect(() => {
    localStorage.setItem('language', lang);
    document.body.dir = lang === 'ar' ? 'rtl' : 'ltr';
  }, [lang]);

  useEffect(() => {
    localStorage.setItem('theme', isDark ? 'dark' : 'light');
    if (isDark) document.body.classList.remove('light');
    else document.body.classList.add('light');
  }, [isDark]);

  useEffect(() => {
    localStorage.setItem('strategy_settings', JSON.stringify(settings));
  }, [settings]);

  // ── Developer settings: ONE account across desktop + phone ───────────────
  // Manual changes made on either device are published to
  // `shared_settings/dev_sync` and applied here in ~1 s (desktop ↔ mobile).
  useEffect(() => {
    if (!isDeveloperSession()) return;
    return startDevSettingsSync({ isDeveloper: true });
  }, [user?.uid, user?.email]);

  // React state re-reads the freshly applied localStorage values so every open
  // screen updates immediately, not only after a reload.
  useEffect(() => {
    const onRemote = (ev: Event) => {
      const keys = ((ev as CustomEvent)?.detail?.keys || []) as string[];
      if (keys.length === 0) return;
      const has = (k: string) => keys.includes(k);
      const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };

      if (has('strategy_settings')) {
        try {
          const raw = read('strategy_settings');
          if (raw) setSettings(mergeStrategySettings(JSON.parse(raw)));
        } catch {}
      }
      if (has('auto_settings')) {
        try {
          const raw = read('auto_settings');
          if (raw) setAutoSettings((prev) => ({ ...prev, ...JSON.parse(raw) }));
        } catch {}
      }
      if (has('language')) {
        const v = read('language');
        if (v === 'ar' || v === 'en') setLang(v);
      }
      if (has('theme')) setIsDark(read('theme') !== 'light');
      if (has('card_color')) {
        const c = read('card_color');
        if (c && /^#[0-9a-f]{6}$/i.test(c)) setCardColor(c);
      }
      if (has('finalyze_freemium_disabled')) setFreemiumDisabled(read('finalyze_freemium_disabled') === 'true');
      if (has('finalyze_client_login_required')) setClientLoginRequired(read('finalyze_client_login_required') === 'true');
      if (has('finalyze_mirror_free_allowed')) {
        const raw = read('finalyze_mirror_free_allowed');
        setMirrorFreeAllowed(raw == null ? true : raw !== '0');
      }
    };
    window.addEventListener(DEV_SETTINGS_EVENT, onRemote as EventListener);
    return () => window.removeEventListener(DEV_SETTINGS_EVENT, onRemote as EventListener);
  }, []);

  const saveStrategySettings = () => {
    localStorage.setItem('strategy_settings', JSON.stringify(settings));
  };
  const saveAutoSettings = async () => {
    localStorage.setItem('auto_settings', JSON.stringify(autoSettings));
    if (ownsPaidPlan) localStorage.setItem(cxnAutoKey, JSON.stringify(autoSettings));
    // Developer: save to Firestore so clients get the alert settings
    if (isDeveloperSession()) {
      try {
        await setDoc(doc(db, 'shared_alerts', 'latest'), {
          autoSettings,
          strategySettings: settings,
          timestamp: new Date().toISOString(),
        });
      } catch (e) { console.warn('Failed to save alerts to Firestore:', e); }
    }
  };

  // `kickEngine` controls auto-trade OPENING (not display). Display always
  // happens (setTopSignals) so a finished category shows its filtered signals
  // immediately — the radar calls this per-category with kickEngine=false, and
  // ONCE after ALL categories with kickEngine=true so only one position opens
  // after the final best-per-category filter. Manual analysis passes true.
  const updateTopSignals = (results: AnalysisResult[], kickEngine = true) => {
    try {
    let changed = false;
    let hasBrandNewSymbol = false;
    const now = Date.now();

    // ΓöÇΓöÇ TIMEFRAME-BASED HOLD PERIODS ΓöÇΓöÇ
    const getHoldPeriods = (tf: string) => {
      switch (tf) {
        case '1d': return { minHold: 24 * 3600 * 1000, maxAge: 72 * 3600 * 1000 };
        case '4h': return { minHold: 4 * 3600 * 1000, maxAge: 12 * 3600 * 1000 };
        case '1h': return { minHold: 1 * 3600 * 1000, maxAge: 3 * 3600 * 1000 };
        case '15m': return { minHold: 30 * 60 * 1000, maxAge: 60 * 60 * 1000 };
        case '5m': return { minHold: 15 * 60 * 1000, maxAge: 30 * 60 * 1000 };
        default: return { minHold: 4 * 3600 * 1000, maxAge: 12 * 3600 * 1000 };
      }
    };

    // ΓöÇΓöÇ SIGNAL RANK ΓöÇΓöÇ
    const signalRank: Record<string, number> = {
      'strong_buy': 5, 'strong_sell': 5, 'buy': 4, 'sell': 4, 'neutral': 2, 'no_entry': 1
    };

    // ΓöÇΓöÇ CHECK IF MARKET DATA ACTUALLY CHANGED ΓöÇΓöÇ
    const hasRealMarketChange = (oldRes: AnalysisResult, newRes: AnalysisResult): boolean => {
      // RSI crossed boundaries
      const oldRsi = oldRes.technicalScore;
      const newRsi = newRes.technicalScore;
      if ((oldRsi <= 70 && newRsi > 70) || (oldRsi >= 30 && newRsi < 30)) return true;
      // Direction flipped
      if (oldRes.direction && newRes.direction && oldRes.direction !== newRes.direction) return true;
      // Confidence dropped drastically (more than 30 points)
      if (oldRes.confidence - newRes.confidence > 30) return true;
      // Signal rank changed
      if ((signalRank[oldRes.signal] || 0) > (signalRank[newRes.signal] || 0)) return true;
      return false;
    };

    // Purge signals that exceeded max age
    let updated = dedupeSignals(signalsRef.current.filter(s => {
      const { maxAge } = getHoldPeriods(s.timeframe);
      const age = now - new Date(s.timestamp).getTime();
      if (age >= maxAge) {
        changed = true;
        return false;
      }
      return true;
    }));

    results.forEach(res => {
      if (res.signal === 'neutral' || res.signal === 'no_entry' || res.isSideways) {
        // A symbol re-analysed into neutral/no_entry/sideways must be REMOVED
        // from the box, not just skipped. The old BUY/SELL card otherwise stays
        // visible (updated was seeded from the current signals) and keeps
        // feeding auto-trading even though the engine now blocks the entry.
        if (updated.some(s => s.symbol === res.symbol)) {
          updated = updated.filter(s => s.symbol !== res.symbol);
          changed = true;
        }
        return;
      }

      // ── PULLBACK ENTRY NOTE (no longer a hard hide) ──
      // The signal is ALWAYS surfaced to the box (we never leave it empty). The
      // pullback strategy's real protection is applied upstream in the engine:
      //   • entryPrice is anchored at the retrace zone (better entry, not a chase)
      //   • stopLoss is widened to 3× ATR so the normal 3-5 candle pullback that
      //     used to stop you out no longer touches it.
      // We keep the computed pullbackReadyForEntry flag on the result so the
      // chart / UI can *annotate* how ready it is, but it never removes the card.
      if (res.entryMode === 'pullback' && res.pullbackReadyForEntry === false) {
        // Soft note only — the signal still shows; nothing is hidden here.
      }

      const existing = updated.find(s => s.symbol === res.symbol);
      const { minHold } = getHoldPeriods(res.timeframe);
      const existingAge = existing ? now - new Date(existing.timestamp).getTime() : Infinity;
      const withinMinHold = existingAge < minHold;

      if (existing) {
        // ΓöÇΓöÇ RULE: Within min hold ΓåÆ NEVER remove or downgrade unless 2+ primary conditions collapsed ΓöÇΓöÇ
        if (withinMinHold) {
          const oldPrimary = existing.primaryMetCount ?? 4;
          const newPrimary = res.primaryMetCount ?? 4;
          const primaryDrop = oldPrimary - newPrimary;

          // Allow UPGRADE always (strong_buy > buy) and also replace with a
          // clearly stronger signal (higher confidence at same rank), so a fresh
          // manual/auto re-analysis can surface the better opportunity.
          const newRank = signalRank[res.signal] || 0;
          const oldRank = signalRank[existing.signal] || 0;
          const newConf = Number(res.confidence) || 0;
          const oldConf = Number(existing.confidence) || 0;
          if (newRank > oldRank || (newRank === oldRank && newConf > oldConf)) {
            updated = updated.map(s => s.symbol === res.symbol ? res : s);
            changed = true;
          }
          // Allow downgrade ONLY if 2+ primary conditions collapsed AND market data actually changed
          else if (primaryDrop >= 2 && hasRealMarketChange(existing, res)) {
            updated = updated.map(s => s.symbol === res.symbol ? res : s);
            changed = true;
          }
          // Otherwise: keep existing signal untouched
          return;
        }

        // ── Past min hold: allow normal signal evolution ──
        // Still require market data change for downgrade
        const oldPrimary = existing.primaryMetCount ?? 4;
        const newPrimary = res.primaryMetCount ?? 4;
        const primaryDrop = oldPrimary - newPrimary;
        const newRank = signalRank[res.signal] || 0;
        const oldRank = signalRank[existing.signal] || 0;
        const newConf = Number(res.confidence) || 0;
        const oldConf = Number(existing.confidence) || 0;

        if (newRank > oldRank || (newRank === oldRank && newConf >= oldConf)) {
          // Upgrade or same rank with equal/stronger confidence: apply.
          updated = updated.map(s => s.symbol === res.symbol ? res : s);
          changed = true;
        } else if (primaryDrop >= 2 && hasRealMarketChange(existing, res)) {
          // Downgrade: only if 2+ primary collapsed AND data changed
          updated = updated.map(s => s.symbol === res.symbol ? res : s);
          changed = true;
        }
        // else: no meaningful change → keep existing
      } else {
        // ΓöÇΓöÇ Brand new symbol: add to top signals ΓöÇΓöÇ
        updated.unshift(res);
        changed = true;
        hasBrandNewSymbol = true;
      }
    });

    if (changed) {
      // Canonical display rule: the SAME "Top 3 per category" set that
      // auto-trading uses (strong first, then confidence). De-dupe by
      // symbol+timeframe so the shared feed can never carry a signal twice
      // (the phone renders whatever is published). Capping here also keeps the
      // number of auto-opened trades equal to the number of displayed signals.
      //
      // IMPORTANT: no correlation/cluster filter may run before this ranking.
      // During a radar pass cards must keep swapping live (a stronger symbol
      // replaces a weaker one) and settle on the final best 3 for the category
      // when its scan finishes. Deleting correlated signals here used to make
      // good signals vanish instead of competing for the three slots.
      const published = topPerCategory(updated, 3);
      setTopSignals(published);
      // Keep the ref in sync IMMEDIATELY (not just via the [topSignals] effect,
      // which only runs after the next render). The radar calls this
      // per-category in a tight loop; without this the next category's call
      // would read a stale `signalsRef.current` and drop the earlier
      // categories' signals from the box.
      signalsRef.current = published;
      try { localStorage.setItem(signalsStorageKey(), JSON.stringify(published)); } catch {}

      if (hasBrandNewSymbol) {
        setNewSignalAlert(lang === 'ar' ? '✅ لقد تم رصد فرصة تداول قوية جديدة!' : '✅ New strong trading opportunity detected!');
        setTimeout(() => setNewSignalAlert(null), 8000);
        setTimeout(() => {
          try { initAudio(); } catch {}
          playAudio('success');
        }, 400);
      }
    }

    // ── AUTO-OPEN (gated by kickEngine ONLY — deliberately OUTSIDE if (changed)) ──
    // ROOT-CAUSE FIX: by the time the category-level call runs with
    // kickEngine=true, the per-symbol live display above already added these
    // symbols to signalsRef.current, so `changed` comes back FALSE (no rank
    // change) and a kick nested inside `if (changed)` was silently SKIPPED —
    // the trade then never opened until a manual page refresh (start() runs an
    // immediate scan with the persisted signals). Display belongs inside
    // if (changed); OPENING must not be gated on it.
    if (kickEngine) {
      const engineSignals = () => (signalsRef.current || []).map((s: any) => ({ symbol: s.symbol, signal: s.signal, entryPrice: (s as any).entryPrice ?? null, stopLoss: (s as any).stopLoss ?? null, takeProfit: (s as any).takeProfit ?? null }));
      const fire = () => {
        try {
          const eng = (autoEngineRef as any)?.current;
          if (eng && typeof eng.scanNow === 'function') {
            const sigs = engineSignals();
            eng.updateConfig?.({ signals: sigs });
            eng.scanNow();
            console.log(`[auto-open] kick → ${sigs.length} signal(s) fed to engine`);
          } else {
            // Engine not created (auto-trade just toggled ON / effect not run
            // yet): bump the generation so the engine effect re-runs, creates
            // the engine with the CURRENT topSignals and start() scans at once.
            setAutoTradeGen((n) => n + 1);
            console.log('[auto-open] engine missing → restarting via effect');
          }
        } catch (e) { console.warn('[auto-open] kick failed:', e); }
      };
      // Hidden background verification: kick NOW, then re-kick a few times over
      // the next 15s. If the first scan is skipped by a transient condition
      // (quote feed not warmed, reopen cooldown, store latency) a later retry
      // opens it — NO page refresh needed, no radar interruption. The engine's
      // persistent guard makes retries idempotent (already-open ⇒ skipped).
      fire();
      [3000, 8000, 15000].forEach((ms) => setTimeout(fire, ms));
    }
    } catch (e) { console.warn('[updateTopSignals] Error:', e); }
  };

  // Delete a signal from EVERY scoped account signal store (developer / client
  // / guest) so a developer deletion also reaches the free-account view.
  const purgeSignalAcrossScopedKeys = (sym?: string, all?: boolean) => {
    try {
      const keys: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith('top_signals_persistent__')) keys.push(k);
      }
      for (const k of keys) {
        const raw = localStorage.getItem(k);
        if (!raw) continue;
        let arr: any[] = [];
        try { arr = JSON.parse(raw); } catch { continue; }
        let next: any[] = Array.isArray(arr) ? arr : [];
        const before = JSON.stringify(next);
        if (all) next = []; else next = next.filter((s: any) => String(s.symbol) !== sym);
        if (JSON.stringify(next) !== before) { try { localStorage.setItem(k, JSON.stringify(next)); } catch {} }
      }
    } catch {}
  };

  const removeSignal = async (symbol: string) => {
    const updated = signalsRef.current.filter(s => s.symbol !== symbol);
    setTopSignals(updated);
    if (isDeveloperSession()) {
      try {
        // Tombstone the symbol: every other device (including another developer
        // device) removes it on its next background poll and no stale re-publish
        // can bring it back.
        await publishSharedSignals(attachCategories(updated), {
          developerEmail: user?.email || '',
          deletedSymbol: symbol,
        });
      } catch (e) { console.warn('[removeSignal] Firestore sync failed:', e); }
      purgeSignalAcrossScopedKeys(symbol);
    }
  };

  const handleClearAll = async () => {
    // Free / guest accounts are view-only: they can never clear the developer's
    // displayed signals. Only a developer or an activated plan may clear.
    if (!isDeveloperSession() && !isPlanClient) return;
    setTopSignals([]);
    if (isDeveloperSession()) {
      try {
        // `clearAll` replaces the shared document with a `clearedAt` marker, so
        // every free/guest view and the developer's other devices drop their
        // whole feed in the background (no reload).
        await publishSharedSignals([], {
          developerEmail: user?.email || '',
          clearAll: true,
        });
        console.log('Clear synced to Firestore');
      } catch (e) {
        console.warn('Failed to clear Firestore shared_results:', e);
      }
      purgeSignalAcrossScopedKeys(undefined, true);
    }
  };

  const removeClientSignal = (symbol: string) => {
    // Free/guest accounts see the developer feed read-only: no deletion.
    if (!isDeveloperSession() && !isPlanClient) return;
    setClientSignals(prev => {
      const updated = prev.filter(s => s.symbol !== symbol);
      if (isPlanClient) {
        localStorage.setItem(cxnSigKey, JSON.stringify(updated));
      } else {
        localStorage.setItem('finalyze_client_signals', JSON.stringify(updated));
      }
      return updated;
    });
  };

  const handleClearClientSignals = () => {
    // View-only free/guest accounts may not clear displayed signals.
    if (!isDeveloperSession() && !isPlanClient) return;
    setClientSignals([]);
    if (isPlanClient) {
      localStorage.removeItem(cxnSigKey);
    } else {
      localStorage.removeItem('finalyze_client_signals');
    }
  };

  const removeAnalysisResult = (symbol: string) => {
    if (!analysisResults) return;
    const updated = analysisResults.filter(r => r.symbol !== symbol);
    setAnalysisResults(updated.length > 0 ? updated : null);
    if (isPlanClient) {
      removeClientSignal(symbol);
    }
  };

  const handleClearAnalysisResults = () => {
    setAnalysisResults(null);
    if (isPlanClient) {
      handleClearClientSignals();
    }
  };

  const handleSelectSignal = (result: AnalysisResult) => {
    setAnalysisResults([result]);
    setShowForm(false);
  };

  const isMarketOpen = (category: string) => {
    if (category === 'crypto') return true;
    const day = new Date().getUTCDay();
    // Strictly closed on Saturday (6) and Sunday (0)
    if (day === 0 || day === 6) return false;
    return true;
  };

  // AUTO-CLEAR STALE SIGNALS AT START OF NEW TRADING DAY
  const lastPurgeDateRef = useRef<string>('');
  useEffect(() => {
    const checkAndPurgeNewDay = async () => {
      const today = new Date().toISOString().slice(0, 10);
      if (lastPurgeDateRef.current === today) return;
      const lastPurgeStored = localStorage.getItem('finalyze_last_purge_date');
      if (lastPurgeStored === today) {
        lastPurgeDateRef.current = today;
        return;
      }

      const day = new Date().getUTCDay();
      const isWeekend = day === 0 || day === 6;
      const allCryptos = ALL_SYMBOLS_DB.crypto || [];

      if (!isDeveloperSession()) {
        const today2 = new Date().toISOString().slice(0, 10);
        const clientLastDate = localStorage.getItem('finalyze_client_results_date');
        if (clientLastDate !== today2) {
          setClientSignals([]);
          localStorage.removeItem('finalyze_client_signals');
          localStorage.setItem('finalyze_client_results_date', today2);
        }
        lastPurgeDateRef.current = today;
        localStorage.setItem('finalyze_last_purge_date', today);
        return;
      }

      const current = signalsRef.current;
      let filtered: AnalysisResult[];
      if (isWeekend) {
        filtered = current.filter(s => {
          const sym = s.symbol.toUpperCase();
          return allCryptos.includes(sym) || sym.includes('-USD') || sym.endsWith('USD');
        });
      } else {
        filtered = [];
      }

      lastPurgeDateRef.current = today;
      localStorage.setItem('finalyze_last_purge_date', today);
      localStorage.setItem(signalsStorageKey(), JSON.stringify(filtered));
      setTopSignals(filtered);

      try {
        const resetToken = Date.now().toString(36) + Math.random().toString(36).substring(2, 8);
        await setDoc(doc(db, 'shared_results', 'latest'), cleanForFirestore({
          results: attachCategories(dedupeSignals(filtered)),
          resetToken,
          timestamp: new Date().toISOString(),
          developerEmail: user?.email || '',
        }));
        console.log('Automated new trading day purge executed. Remaining:', filtered.length);
      } catch (e) {
        console.warn('[purgeNewDay] Firestore purge failed:', e);
      }
    };

    checkAndPurgeNewDay();
    const interval = setInterval(checkAndPurgeNewDay, 5 * 60 * 1000); // Check every 5 minutes
    return () => clearInterval(interval);
  }, [user]);

  // RADAR - Developer only, never auto-starts on page load
  const radarTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const runRadarScan = useCallback(async () => {
    const s = autoSettingsRef.current;
    if (!s.isEnabled) return;
    // A free account never runs analysis: the server refuses its requests, so we
    // stop it here instead of burning the shared keys on guaranteed failures.
    if (!isDeveloperSession() && !isPlanClient) {
      setAutoSettings((prev) => ({ ...prev, isEnabled: false }));
      return;
    }

    // Ensure audio is unlocked (may be called before first user click if radar auto-starts)
    try { initAudio(); } catch {}

    // Play start alert sound
    try { playAudio('start'); } catch {}

    const rawCatsRaw = (s.category === 'all'
      ? Object.keys(SYMBOL_CATEGORIES)
      : (s.category || 'all').split(',')) as string[];
    // The Favorites list is a selectable radar category on BOTH platforms.
    // It is expanded into the real markets of its symbols so market-hours and
    // exchange-session gates keep applying exactly as in a normal scan.
    const favSelected = rawCatsRaw.includes(FAVORITE_CATEGORY_ID);
    const favSyms = readFavoriteSymbols(user?.email || null);
    const favByCat: Record<string, string[]> = {};
    for (const fs of favSyms) {
      const c = favoriteCategory(fs);
      (favByCat[c] || (favByCat[c] = [])).push(fs);
    }
    const explicitCats = rawCatsRaw.filter((c) => c && c !== FAVORITE_CATEGORY_ID && c !== 'all');
    const catsRaw = favSelected ? [...explicitCats, ...Object.keys(favByCat)] : explicitCats;
    const favOnlyCats = new Set(favSelected ? Object.keys(favByCat).filter((c) => !explicitCats.includes(c)) : []);

    // Enforce a FIXED category order regardless of how they were saved/selected:
    // forex → crypto → stocks → metals. Without this, a multi-category scan
    // could jump crypto→metals→crypto… because it followed the stored string
    // order. Sorting by the canonical SYMBOL_CATEGORIES key order keeps the
    // radar strictly sequential as the user expects.
    const catOrder = Object.keys(SYMBOL_CATEGORIES) as string[];
    const cats = [...new Set(catsRaw.map(c => String(c).trim()).filter(Boolean))]
      .sort((a, b) => {
        const ia = catOrder.indexOf(a);
        const ib = catOrder.indexOf(b);
        return (ia < 0 ? catOrder.length : ia) - (ib < 0 ? catOrder.length : ib);
      }) as (keyof typeof SYMBOL_CATEGORIES)[];

    // Expand "stocks" into only the exchanges that are OPEN right now.
    // Each job carries the region so the UI can show which exchange is being scanned.
    const openStockExchanges = getOpenStockExchanges();
    // A favorite stock is routed to its own open exchange; an unknown/custom
    // symbol joins the first open exchange so it is never silently dropped.
    const favStockByRegion: Record<string, string[]> = {};
    for (const fs of favByCat.stocks || []) {
      const ex = openStockExchanges.find((e) => (STOCKS_BY_EXCHANGE[e.key] || []).includes(fs)) || openStockExchanges[0];
      if (ex) (favStockByRegion[ex.key] || (favStockByRegion[ex.key] = [])).push(fs);
    }
    const favsForJob = (cat: string, region?: StockExchangeKey): string[] =>
      favSelected ? (cat === 'stocks' && region ? (favStockByRegion[region] || []) : (favByCat[cat] || [])) : [];

    const openJobs: { cat: string; region?: StockExchangeKey }[] = [];
    for (const cat of cats) {
      if (cat === 'stocks') {
        for (const ex of openStockExchanges) {
          openJobs.push({ cat, region: ex.key });
        }
      } else if (isMarketOpen(cat)) {
        openJobs.push({ cat, region: undefined });
      }
    }

    // ── RESUME AFTER A PAGE REFRESH ──
    // A running scan persists its position after every symbol. On reload we
    // restore the job list + position instead of starting over, so the radar
    // continues from the symbol it was analyzing when the page was refreshed.
    const radarOwner = String(user?.email || user?.uid || '').toLowerCase().trim();
    const settingsKey = radarSettingsKey(s, hasActivePlan);
    // Resume-from-last-symbol applies to a PAGE REFRESH only. A fresh session
    // (site closed and reopened) always starts analysis from the very first
    // symbol — the user starts auto-analysis manually.
    const freshSession = isFreshRadarSession();
    const saved = freshSession ? null : readRadarScanProgress(radarOwner, settingsKey);
    const jobs: { cat: string; region?: StockExchangeKey }[] = saved && saved.jobs.length
      ? saved.jobs.map((j) => ({ cat: j.cat, region: j.region as StockExchangeKey | undefined }))
      : openJobs;
    if (jobs.length === 0) { clearRadarScanProgress(); return; }
    const startJobIdx = saved ? Math.max(0, Math.min(saved.jobIdx, jobs.length)) : 0;
    const savedResumeSymbol = saved?.resumeSymbol || null;
    let scanFailed = saved?.failed || 0;
    let analyzedCount = saved?.analyzed || 0;
    if (saved) {
      console.log(`[radar] resuming scan at job ${startJobIdx}/${jobs.length}${savedResumeSymbol ? ` (${savedResumeSymbol})` : ''} — ${analyzedCount} symbol(s) already analyzed`);
    }
    // Last job index per category: the auto-open runs once, after ALL of a
    // category's symbols are analyzed (stocks are split per exchange).
    const lastJobByCat = new Map<string, number>();
    jobs.forEach((j, i) => lastJobByCat.set(j.cat, i));
    const saveProgress = (jobIdx: number, resumeSymbol: string | null) => {
      saveRadarScanProgress({
        owner: radarOwner,
        settingsKey,
        running: true,
        startedAt: saved?.startedAt || Date.now(),
        jobs: jobs.map((j) => ({ cat: j.cat, region: j.region })),
        jobIdx,
        resumeSymbol,
        failed: scanFailed,
        analyzed: analyzedCount,
      });
    };
    saveProgress(startJobIdx, savedResumeSymbol);

    setIsScanningFinished(false);
    radarScanningRef.current = true;
    radarSettledSignalsRef.current = [];
    // Ensure the engine exists and clear its signals so the interval timer won't
    // open trades during analysis.
    try {
      if (!autoEngineRef.current) {
        autoEngineRef.current = new AutoTradeEngine({
          user,
          leverage: 100,
          signals: [],
          isDeveloper: isDeveloperSession(),
          origin: user?.uid || user?.email || '',
          tradeMode: isDeveloperSession() || isPlanClient ? 'paid' : 'free',
        });
        autoEngineRef.current.start();
      } else {
        autoEngineRef.current.updateConfig({ signals: [] });
      }
    } catch {}
    let hidden: string[] = [];
    let custom: string[] = [];
    try {
      hidden = readHiddenSymbols();
      custom = readCustomSymbols();
    } catch {}

    const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
    const toEngineSig = (r: any) => ({ symbol: r.symbol, signal: r.signal, entryPrice: (r as any).entryPrice ?? null, stopLoss: (r as any).stopLoss ?? null, takeProfit: (r as any).takeProfit ?? null });
    for (let jobIdx = startJobIdx; jobIdx < jobs.length; jobIdx++) {
      if (!autoSettingsRef.current.isEnabled) break;
      const { cat, region } = jobs[jobIdx];
      const exchangeLbl = region ? exchangeLabel(region, lang) : undefined;
      // Results for THIS category only. Collected here so that the moment the
      // category's symbols are all analyzed we can DISPLAY its filtered signals
      // and settle the best 3 — without waiting for the remaining categories.
      const jobResults: AnalysisResult[] = [];
      // Alert 3: Category complete and beginning of next category analysis
      if (jobIdx > startJobIdx) {
        try { initAudio(); } catch {}
        try { playCategoryChange(autoSettingsRef.current.volume || 0.6); } catch {}
      }

      const mt = cat === 'crypto' ? MarketType.CRYPTO :
                 cat.startsWith('stocks') ? MarketType.STOCKS :
                 cat === 'metals' ? MarketType.METALS : MarketType.FOREX;

      const regional = new Set<string>(region ? (STOCKS_BY_EXCHANGE[region] || []) : []);

      const favs = favsForJob(cat, region);
      const favOnly = favOnlyCats.has(String(cat));
      const syms = favOnly
        ? (cat === 'crypto' ? [...new Set(favs)].slice(0, CRYPTO_SCAN_LIMIT) : [...new Set(favs)])
        : hasActivePlan
        ? (() => {
            const g = SYMBOL_GROUPS[cat]?.flatMap(x => x.symbols) || [];
            const gFiltered = region ? g.filter(x => regional.has(x)) : g;
            const c = custom.filter(x =>
              (ALL_SYMBOLS_DB[cat] || []).includes(x) && !g.includes(x) &&
              (!region || regional.has(x))
            );
            const list = [...new Set([...gFiltered, ...c, ...favs])].filter(x => !hidden.includes(x) || favs.includes(x));
            // The crypto category is a fixed 100-symbol universe — never larger.
            return cat === 'crypto' ? list.slice(0, CRYPTO_SCAN_LIMIT) : list;
          })()
        : (() => {
            const free = FREE_SYMBOLS[cat] || [];
            const base = region ? free.filter(x => regional.has(x)) : free;
            return [...new Set([...base, ...favs])];
          })();

      // Resume exactly at the symbol that was being analyzed when the page was
      // refreshed. If it no longer exists (settings/hidden changed), restart the
      // category from its first symbol instead of skipping anything.
      let startSymIdx = 0;
      if (saved && jobIdx === startJobIdx && savedResumeSymbol) {
        const ri = syms.indexOf(savedResumeSymbol);
        if (ri >= 0) startSymIdx = ri;
        else console.warn(`[radar] resume symbol ${savedResumeSymbol} not in this job — restarting the category`);
      }
      // Per-category counter: `analyzedCount` is global across the whole scan, so
      // using it against `syms.length` made the UI show e.g. "129/100" while the
      // crypto category (100 symbols) was active. Offset by the count before
      // this job so the counter never exceeds the category size.
      const jobStartAnalyzed = analyzedCount - startSymIdx;

      for (let si = startSymIdx; si < syms.length; si++) {
        const sym = syms[si];
        if (!autoSettingsRef.current.isEnabled) break;

        // Paid-client analysis quota: 5 analyses per symbol per UTC day, shared
        // with manual analysis. Blocked symbols are skipped, not re-analyzed.
        if (hasActivePlan && !isDeveloperSession()) {
          const quota = consumeSymbolAnalyses(user?.email || null, [sym], lang);
          if (quota.allowed.length === 0) {
            analyzedCount++;
            saveProgress(jobIdx, syms[si + 1] || null);
            continue;
          }
        }

        // Persist BEFORE analyzing: a refresh during this symbol resumes here.
        saveProgress(jobIdx, sym);
        setRadarProgress({ current: sym, total: syms.length, index: analyzedCount - jobStartAnalyzed, failed: scanFailed, category: cat, exchange: exchangeLbl });

        let lastError: any = null;
        for (let attempt = 0; attempt < 2; attempt++) {
          if (!autoSettingsRef.current.isEnabled) break;
          await waitIfRateLimited();
          try {
            const r = await Promise.race([
              analyzeMarket({
                symbol: sym, type: mt,
                timeframe: s.timeframe,
                tradingStyle: s.tradingStyle,
                settings, lang
              }),
              new Promise<any>((_, rej) => setTimeout(() => rej(new Error('timeout')), 60000))
            ]);
            if (r && !(r as any).error) {
              const sig = r.signal || '';
              // Do NOT publish signals to topSignals incrementally here. The
              // auto-trade engine consumes topSignals, and publishing mid-scan
              // would open trades on a single symbol BEFORE the whole category
              // is analyzed and the best-per-category filter runs. topSignals
              // is written once, authoritatively, at the end of the scan.
              if (sig && sig !== 'no_entry' && sig !== 'neutral' && !r.isSideways) {
                jobResults.push(r);
                setClientSignals(prev => {
                  const u = [...prev.filter(x => x.symbol !== r.symbol), r];
                  localStorage.setItem(ownsPaidPlan ? cxnSigKey : 'finalyze_client_signals', JSON.stringify(u.slice(-100)));
                  return u.slice(-100);
                });
                // LIVE per-symbol display: publish this symbol the moment it is
                // analyzed, so the user sees a category's signals fill in as its
                // symbols complete (not only after the whole category finishes).
                // kickEngine=false here → display only; the trade for the whole
                // category opens once, below, after all its symbols are done and
                // filtered. TopSignals keeps the "strong + top-3-by-confidence"
                // rule per category on every render, so the strongest survive.
                updateTopSignals([r], false);
              }
              lastError = null;
              break;
            }
          } catch (e: any) {
            lastError = e;
            const isMissing = e instanceof AnalysisSymbolNotFoundError;
            const isTimeout = e?.message === 'timeout';
            const isRateLimit = e?.message?.includes('429') || e?.message?.includes('rate');
            if (isMissing) break; // confirmed bad ticker: no retry, no long wait
            if (isRateLimit) {
              await new Promise(r => setTimeout(r, 15000));
              continue;
            }
            if (isTimeout && attempt === 0) {
              await new Promise(r => setTimeout(r, 5000));
              continue;
            }
            break;
          }
        }
        if (lastError) {
          console.error(`Radar Error [${sym}]:`, lastError.message);
          scanFailed++;
          analyzedCount++;
          setRadarProgress({ current: sym, total: syms.length, index: analyzedCount - jobStartAnalyzed, failed: scanFailed, category: cat, exchange: exchangeLbl });
          saveProgress(jobIdx, syms[si + 1] || null);
          if (!(lastError instanceof AnalysisSymbolNotFoundError)) await new Promise(r => setTimeout(r, 3000));
        } else {
          analyzedCount++;
          saveProgress(jobIdx, syms[si + 1] || null);
          // Paced between symbols so a scan never hammers the shared key pool.
          await new Promise(r => setTimeout(r, 2500));
        }
      }

      // ── PER-CATEGORY: DISPLAY + DEFERRED OPEN (after category complete) ──
      // All of THIS category's symbols are analyzed. Display its signals now,
      // but DO NOT open trades during analysis: take the SAME TOP 3 that are
      // displayed for the category (strong first, then confidence) and open them
      // in "first presented" order (earliest timestamp) with a 2-second gap.
      // Using the displayed set guarantees the number of auto-opened trades
      // matches the number of displayed signals.
      updateTopSignals(jobResults, false);
      saveProgress(jobIdx + 1, null);
      // Stocks are split into exchange jobs: wait until the LAST exchange of the
      // category so the open matches the category's single Top-3 display.
      if (lastJobByCat.get(cat) !== jobIdx) continue;
      try {
        const wantCat = cat.startsWith('stocks') ? 'stocks' : cat;
        const displayedForCat = (signalsRef.current || []).filter((r: any) => {
          if (!r || !r.symbol || r.isSideways) return false;
          if (r.signal === 'neutral' || r.signal === 'no_entry') return false;
          return getSymbolCategory(String(r.symbol)) === wantCat;
        });
        const openOrder = topPerCategory(displayedForCat, 3)
          .slice()
          // Open order: first presented/offered (earliest timestamp) first.
          .sort((a: any, b: any) => new Date(a.timestamp || 0).getTime() - new Date(b.timestamp || 0).getTime());
        // Accumulate into the settled set (so the engine-feeding effect never
        // re-opens all displayed signals during the scan).
        const settledSyms = new Set(radarSettledSignalsRef.current.map((x: any) => x.symbol));
        for (const sig of openOrder) {
          if (!settledSyms.has(sig.symbol)) {
            settledSyms.add(sig.symbol);
            radarSettledSignalsRef.current.push(toEngineSig(sig));
          }
        }
        const eng = (autoEngineRef as any)?.current;
        for (let oi = 0; oi < openOrder.length; oi++) {
          if (!autoSettingsRef.current.isEnabled) break;
          if (eng && typeof eng.scanNow === 'function') {
            try {
              eng.updateConfig?.({ signals: [...radarSettledSignalsRef.current] });
              eng.scanNow();
            } catch {}
          } else {
            try { setAutoTradeGen((n) => n + 1); } catch {}
          }
          if (oi < openOrder.length - 1) await delay(2000);
        }
      } catch (e) { console.warn('[radar] deferred open failed:', e); }
    }
    // Scan finished: allow the engine-feeding effect to run normally again.
    radarScanningRef.current = false;
    // The scan reached its end — nothing left to resume after a refresh.
    clearRadarScanProgress();
    // Restore engine to the displayed (Top-3-per-category) signal set after the
    // scan. This is the SAME set the UI shows, so auto-trading can never open a
    // different number of trades than the signals currently displayed.
    try {
      const eng = (autoEngineRef as any)?.current;
      if (eng && typeof eng.updateConfig === 'function') {
        const all = topPerCategory(signalsRef.current || [], 3).map((s: any) => toEngineSig(s));
        eng.updateConfig({ signals: all });
      }
    } catch {}

    // NOTE: no second topSignals write / engine kick here anymore. Every category
    // already displayed + opened its own signals above (sequential order), so a
    // final pass would be redundant and risk opening late — exactly the bug we
    // are fixing.

    // Save results to Firestore for clients — only the DEVELOPER publishes the
    // shared feed. Paid/free clients run their own analysis locally and must
    // never overwrite the developer's published signals (that was making the
    // feed look "inverted": free/guest published, paid did not).
    if (isDeveloperSession()) {
    try {
      const merged = signalsRef.current || [];
      if (merged.length > 0) {
        const unique = dedupeSignals(merged);
        await Promise.race([
          publishSharedSignals(attachCategories(unique.slice(-100)), {
            developerEmail: user?.email || '',
          }),
          new Promise<null>((_, rej) => setTimeout(() => rej(new Error('shared_results timeout')), 15000))
        ]);
        setLastSyncStatus({ ok: true, count: unique.length, time: Date.now() });
        console.log('Radar scan synced to Firestore, count:', unique.length);
      }
    } catch (e) {
      console.warn('Firestore sync failed:', e);
      setLastSyncStatus({ ok: false, error: String(e), time: Date.now() });
    }
    }

    // Save alerts to Firestore for clients — developer only.
    if (isDeveloperSession()) {
    try {
      await Promise.race([
        setDoc(doc(db, 'shared_alerts', 'latest'), {
          autoSettings: s,
          strategySettings: settings,
          timestamp: new Date().toISOString(),
        }),
        new Promise<null>((_, rej) => setTimeout(() => rej(new Error('shared_alerts timeout')), 15000))
      ]);
    } catch (e) {
      console.warn('Firestore save failed:', e);
    }
    }

    // Clear radar progress (manual analysis keeps its own `progress` state)
    setRadarProgress(null);
  }, [settings, lang, hasActivePlan, user, isPlanClient]);

  // Radar lifecycle: start on toggle-ON, stop on toggle-OFF, reschedule when the
  // interval changes, and ALWAYS run the current scan callback. The timer used
  // to capture the first `runRadarScan`, so changing settings/language or the
  // signed-in account kept scanning with stale values until a manual OFF→ON.
  // A run token guarantees that only the newest schedule can continue.
  const runRadarScanRef = useRef(runRadarScan);
  useEffect(() => { runRadarScanRef.current = runRadarScan; }, [runRadarScan]);
  const prevRadarEnabledRef = useRef(false);
  const radarTokenRef = useRef(0);
  const radarBusyRef = useRef(false);
  // Establish the session marker on mount. Computed once per page session, so
  // the desktop App and the mobile layout always agree on "refresh" vs "fresh".
  useEffect(() => { isFreshRadarSession(); }, []);

  useEffect(() => {
    // Deployment control: a closed site or Local mode stops the client radar.
    // The developer is never blocked (deploymentFeatureAllowed bypasses by email).
    const allowed = (isDeveloperSession() || planClientActive) && deploymentFeatureAllowed('analysis');
    const isOn = autoSettings.isEnabled;
    const token = ++radarTokenRef.current;

    // Every restart of this effect supersedes the previous schedule.
    if (radarTimerRef.current) {
      clearTimeout(radarTimerRef.current);
      radarTimerRef.current = null;
    }

    if (!user) return; // wait for auth to resolve — never disable auto on a null user (refresh race)
    if (!allowed) {
      // A free account must never stay "ON": a plan that just expired resolves
      // to OFF on both platforms instead of silently doing nothing.
      if (isOn) setAutoSettings((prev) => (prev.isEnabled ? { ...prev, isEnabled: false } : prev));
      prevRadarEnabledRef.current = false;
      return;
    }
    if (!isOn) {
      prevRadarEnabledRef.current = false;
      return;
    }

    // A scan that was running when the page was refreshed left its position in
    // localStorage. Resume it IMMEDIATELY instead of waiting for the interval
    // (and regardless of the manual-arm rule — it was already running).
    // On a FRESH session (site closed and reopened) we never resume — analysis
    // starts from zero only when the user presses ON manually.
    const freshSession = isFreshRadarSession();
    const canResume = !freshSession && hasRadarScanProgress(
      String(user?.email || user?.uid || ''),
      radarSettingsKey(autoSettingsRef.current, ownsPaidPlan),
    );

    // FRESH SITE OPEN (browser/app was closed): never leave a stale ON state —
    // the user must press START again. A PAGE REFRESH is different: the loop is
    // still live, so keep isEnabled true and let scheduleNext(false) simply
    // resume the remaining interval (never start a scan just because of the
    // reload). An interrupted scan also resumes from its saved symbol.
    if (freshSession && !isRadarArmed() && !canResume) {
      setAutoSettings((prev) => {
        if (!prev.isEnabled) return prev;
        const next = { ...prev, isEnabled: false };
        try {
          localStorage.setItem('auto_settings', JSON.stringify(next));
          if (ownsPaidPlan) localStorage.setItem(cxnAutoKey, JSON.stringify(next));
        } catch {}
        return next;
      });
      prevRadarEnabledRef.current = false;
      return;
    }

    const wasOn = prevRadarEnabledRef.current;
    prevRadarEnabledRef.current = true;

    // Schedule the next run from the CURRENT settings (ref, never a stale
    // closure). If a scan is still busy (e.g. the plan changed mid-run), poll
    // briefly instead of starting a second scan.
    const scheduleNext = (immediate: boolean) => {
      if (token !== radarTokenRef.current) return;
      // Fresh session (site reopened): never auto-start analysis. The user
      // starts it manually; the interval loop takes over after that.
      if (freshSession && !isRadarArmed() && !canResume) {
        setIsScanningFinished(true);
        return;
      }
      if (radarBusyRef.current) {
        radarTimerRef.current = setTimeout(() => {
          radarTimerRef.current = null;
          scheduleNext(false);
        }, 10000);
        return;
      }
      const ms = (autoSettingsRef.current.interval || 15) * 60000;
      const lastTs = autoSettingsRef.current.lastFinishedAt || 0;
      const elapsed = lastTs ? Date.now() - lastTs : Infinity;
      if (immediate || elapsed >= ms) {
        setIsScanningFinished(false);
        void loop();
      } else {
        setIsScanningFinished(true);
        radarTimerRef.current = setTimeout(() => {
          radarTimerRef.current = null;
          scheduleNext(false);
        }, ms - elapsed);
      }
    };

    // Shared scan loop. Toggling OFF is still honoured between symbols because
    // the scan itself consults autoSettingsRef.
    const loop = async () => {
      if (token !== radarTokenRef.current) return;
      radarBusyRef.current = true;
      try {
        await runRadarScanRef.current();
      } catch (e) {
        console.error('Radar error:', e);
      } finally {
        radarBusyRef.current = false;
        // A newer schedule replaced this run: it owns the timer and the UI.
        if (token !== radarTokenRef.current) return;
        // STOP pressed mid-scan: honour it, never resurrect the loop.
        if (!autoSettingsRef.current.isEnabled) return;

        // CONTINUOUS AUTO-ANALYSIS: keep the radar ON, record the GMT finish
        // timestamp, then restart after the configured interval. This repeats
        // until the user presses STOP (isEnabled -> false), which supersedes
        // this run token. Desktop and phone keep separate on/off flags.
        const nowTs = Date.now();
        const merged = { ...autoSettingsRef.current, isEnabled: true, lastFinishedAt: nowTs };
        // Update the ref BEFORE scheduling so scheduleNext() measures the
        // interval from THIS finish instead of the previous pass.
        autoSettingsRef.current = merged;
        try {
          localStorage.setItem('auto_settings', JSON.stringify(merged));
          if (ownsPaidPlan) localStorage.setItem(cxnAutoKey, JSON.stringify(merged));
        } catch {}
        setAutoSettings(merged);

        setIsScanningFinished(true);
        setFoundAnyStrong(signalsRef.current.length > 0);
        try { initAudio(); } catch {}
        playAudio('completion');
        setShowRadarComplete(true);
        setTimeout(() => setShowRadarComplete(false), 30000);

        // Re-analysis is due `interval` minutes after this pass finished.
        scheduleNext(false);
      }
    };

    // Only a MANUAL ON may start a FRESH scan. Opening/refreshing the page only
    // starts one immediately when an interrupted scan can be resumed. Otherwise
    // `scheduleNext(false)` waits until the re-analysis interval is actually due.
    const startNow = wasOn ? false : (takeRadarStartNow() || canResume);
    if (startNow) setIsScanningFinished(false);
    scheduleNext(startNow);

    // Catch up on missed scans when the tab becomes visible again (mobile
    // browsers throttle/suspend timers in the background).
    const onVisibilityChange = () => {
      if (document.hidden || !autoSettingsRef.current.isEnabled) return;
      if (radarTimerRef.current || radarBusyRef.current) return;
      scheduleNext(false);
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [autoSettings.isEnabled, autoSettings.interval, user, planClientActive, deployment.mode]);

  // Build version check: force cache bust on new deploy
  useEffect(() => {
    try {
      const currentVersion = __BUILD_VERSION__;
      const storedVersion = localStorage.getItem('finalyze_build_version');
      if (storedVersion && storedVersion !== currentVersion) {
        console.log('New version detected. Old:', storedVersion, 'New:', currentVersion, '— clearing caches and reloading.');
        // Clear browser caches
        if ('caches' in window) {
          caches.keys().then(names => names.forEach(name => caches.delete(name)));
        }
        // Clear stale client data
        localStorage.removeItem('finalyze_client_signals');
        localStorage.removeItem('finalyze_client_results_date');
        localStorage.removeItem('finalyze_client_reset_token');
        localStorage.removeItem(signalsStorageKey());
        localStorage.removeItem('finalyze_client_alerts');
        localStorage.removeItem('finalyze_custom_logo');
        // Save new version then hard reload
        localStorage.setItem('finalyze_build_version', currentVersion);
        window.location.reload();
        return;
      }
      localStorage.setItem('finalyze_build_version', currentVersion);
    } catch {}
  }, []);

  useEffect(() => {
    localStorage.removeItem('finalyze_verify_link');
    setLoginError(null);
    setRedirecting(false);
  }, []);

  useEffect(() => {
    // 1. Check if we have a persistent custom session
    const savedUserJson = localStorage.getItem('finalyze_auth_user');
    const savedTimestampStr = localStorage.getItem('finalyze_auth_timestamp');

    if (savedUserJson && savedTimestampStr) {
      try {
        const savedUser = JSON.parse(savedUserJson) as User;
        const savedTimestamp = parseInt(savedTimestampStr, 10);
        const email = savedUser.email || '';

        // Check if the user is a developer:
        const isDeveloper = isDeveloperEmail(email);

        if (isDeveloper) {
          // Keep the developer session active forever — but do NOT return here:
          // the Firebase listener below must still be registered so a live
          // account can refresh the state after a login or a reload.
          setUser(savedUser);
          setHasApiKey(true);
          persistNeedsApiKey(null);
          setLoading(false);
        } else {
          // Regular client session expires after 3 days (3 * 24 * 60 * 60 * 1000 ms)
          const elapsed = Date.now() - savedTimestamp;
          const threeDaysInMs = 3 * 24 * 60 * 60 * 1000;
          if (elapsed < threeDaysInMs) {
            setUser(savedUser);
            const localKey = (() => {
              const k1 = localStorage.getItem('finalyze_key1_value');
              if (k1 && localStorage.getItem('finalyze_key1_enabled') !== 'false') return k1;
              return localStorage.getItem('finalyze_user_groq_api_key') || '';
            })();
            if (localKey) {
              setHasApiKey(true);
            } else {
              setHasApiKey(false);
            }
            persistNeedsApiKey(null);
            setLoading(false);
          } else {
            // Session expired! Clear custom keys
            localStorage.removeItem('finalyze_auth_user');
            localStorage.removeItem('finalyze_auth_timestamp');
          }
        }
      } catch (e) {
        console.error("Failed to restore persistent custom session:", e);
      }
    }

    // 2. Standard Firebase Auth listener
    const unsubscribe = onAuthStateChanged(auth, async (u) => {
      // A cached session must never mask the LIVE Firebase identity: after a
      // purchase registers this browser under the payment address, the cached
      // copy can go stale — the real signed-in account wins (localStorage is
      // trivially forgeable, an idToken is not). The developer's own cached
      // session is still respected so the tools keep working.
      const cachedRaw = localStorage.getItem('finalyze_auth_user');
      let cachedEmail = '';
      if (cachedRaw) {
        try { cachedEmail = String(JSON.parse(cachedRaw)?.email || '').toLowerCase().trim(); } catch {}
      }
      const liveEmail = (u?.email || '').toLowerCase().trim();

      // No usable live identity: either signed out, or an anonymous session
      // was started by the verification flow. Either way this is a guest — a
      // leftover localStorage copy must never keep a signed-out visitor looking
      // signed in, which is what made sign-in impossible after a logout.
      if (!liveEmail) {
        // A developer's cached session is deliberately long-lived: Firebase may
        // be on an anonymous verification user here, and clearing `user` used to
        // flip the desktop into guest mode and blank every signal category.
        if (isDeveloperEmail(cachedEmail)) {
          if (cachedRaw) {
            try { setUser((prev) => prev || JSON.parse(cachedRaw) as User); } catch {}
          }
          setHasApiKey(true);
          setLoading(false);
          return;
        }
        if (cachedEmail) {
          localStorage.removeItem('finalyze_auth_user');
          localStorage.removeItem('finalyze_auth_timestamp');
        }
        setUser(null);
        setHasApiKey(false);
        setLoading(false);
        return;
      }

      // A live Firebase identity ALWAYS wins over the localStorage copy. The
      // global listener in main.tsx writes the cache before this one runs, so
      // returning early on a cache match (the old behaviour) left `user` null
      // and the app stuck on the guest screen after a successful login.
      if (cachedEmail && cachedEmail !== liveEmail) {
        localStorage.removeItem('finalyze_auth_user');
        localStorage.removeItem('finalyze_auth_timestamp');
      }

      if (u) {
        setUser(u);
        const email = u.email || '';
        const isDeveloper = isDeveloperEmail(email);

        // Fetch clients list for developer session
        if (isDeveloper) {
          fetchClients();
        }
        
        // Cache Firebase session in custom storage for 3-day / permanent benefits
        const mockCompactUser = {
          uid: u.uid,
          email: u.email,
          displayName: u.displayName || 'User',
          photoURL: u.photoURL || 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?auto=format&fit=crop&w=150',
          emailVerified: u.emailVerified,
        };
        localStorage.setItem('finalyze_auth_user', JSON.stringify(mockCompactUser));
        localStorage.setItem('finalyze_auth_timestamp', Date.now().toString());
        const localKey = readClientOwnKeyForEmails(clientEmailsFor(u.email));
        if (localKey) {
          applyRuntimeAnalysisKey(localKey);
          setHasApiKey(true);
        } else {
          try {
            const userDoc = await getDoc(doc(db, 'users', u.uid));
            if (userDoc.exists()) {
              const data = userDoc.data();
              if (data?.groqApiKey || data?.geminiApiKey) {
                const ak = data.groqApiKey || data.geminiApiKey;
                // Store under THIS account's email only — never in the shared
                // slots, which belong to the developer.
                writeClientOwnKey(ak, u.email || null);
                setHasApiKey(true);
              } else {
                setHasApiKey(false);
              }
            } else {
              setHasApiKey(false);
            }
          } catch (err) {
            console.error("Failed to load user API key from Firestore:", err);
            setHasApiKey(false);
          }
        }
      } else {
        setUser(null);
        setHasApiKey(false);
      }
      setLoading(false);
    });
    return () => unsubscribe();
  }, []);

  // Complete a sign-in that came back from a full-page redirect (the fallback
  // used when the browser blocks the popup). Without this, the redirect returns
  // to the site and the visitor stays a guest forever.
  useEffect(() => {
    let cancelled = false;
    getRedirectResult(auth)
      .then(async (result) => {
        if (cancelled) return;
        const email = result?.user?.email || '';
        if (!email) return;
        rememberSavedEmail(email);
        await processGoogleUser(email, result.user.displayName || undefined, result.user.photoURL || undefined);
        setAuthModalOpen(false);
        setAuthModalNotice(null);
      })
      .catch((e: any) => {
        console.error('[AUTH] redirect result failed:', e);
        if (cancelled) return;
        if (e?.code === 'auth/unauthorized-domain') {
          setLoginError(`حصر المنطقة (${window.location.hostname}) غير مصغّر على Firebase.`);
        } else if (e?.code && e.code !== 'auth/no-auth-event') {
          setLoginError(`تعذّر تسجيل الدخول: ${e.code}`);
        }
      });
    return () => { cancelled = true; };
  }, []);

  // ── Automatic customer sign-in ───────────────────────────────────────────
  // The free plan itself needs NO login — a visitor walks straight in. What
  // restores itself is the BUYER: their purchase saved a random password in
  // this browser only, and it signs them back in silently on every visit, so
  // the plan, the key and the notifications always resolve to their own email.
  // A restored session with no real Firebase identity behind it would be given
  // no private data by the rules, so it is repaired here — or dropped, which
  // puts the visitor back to a normal free session instead of a broken one.
  useEffect(() => {
    if (loading) return;
    let cancelled = false;
    (async () => {
      // Firebase restores its own session asynchronously. Waiting for it first
      // prevents creating a second (email/password) identity for a visitor who
      // is already signed in with Google, which used to fail with
      // "email-already-in-use" and then log them out.
      try { await auth.authStateReady(); } catch {}
      if (cancelled) return;

      let savedEmail = '';
      try {
        const saved = JSON.parse(localStorage.getItem('finalyze_auth_user') || 'null');
        savedEmail = String(saved?.email || '').toLowerCase().trim();
      } catch {}

      const authEmail = (auth.currentUser?.email || '').toLowerCase().trim();

      if (savedEmail) {
        if (DEVELOPER_EMAILS.includes(savedEmail)) return;
        if (authEmail === savedEmail) return;
        // A live account is already signed in — never replace it silently.
        if (authEmail) return;
        // Only repair an identity this browser can actually open (a purchase
        // stored a password). A Google-only cache is restored by the Firebase
        // listener, not by creating an email/password account.
        const creds = readClientCredentials();
        if (!creds || creds.email !== savedEmail) return;
        const ok = await ensureClientIdentity(savedEmail);
        if (!ok && !cancelled) {
          // Do NOT clear the session on a transient failure: the listener above
          // will pick up a real Firebase session when it restores. Clearing it
          // here was what left the visitor stuck as a guest.
          setLoading(false);
        }
        return;
      }

      if (user) return;
      const ok = await silentClientLogin();
      if (ok || cancelled) return;
      const paid = getLastEmail();
      if (paid) await ensureClientIdentity(paid).catch(() => {});
    })().catch(() => {});
    return () => { cancelled = true; };
  }, [loading, user]);

  // Load clients from localStorage on mount (always, regardless of auth state)
  useEffect(() => {
    const localClients = JSON.parse(localStorage.getItem('finalyze_clients') || '[]');
    if (localClients.length > 0) {
      setClients(localClients);
    }
    // Also try Firestore in background
    fetchClients();
  }, []);

  // Redirect non-dev users away from dev-only pages
  useEffect(() => {
    const canOpenManual = (activePage === 'manualAnalysis' || activePage === 'manualResults') && isPlanClient;
    if (!loading && !isDeveloperSession() && DEV_ONLY_PAGES.includes(activePage) && !canOpenManual) {
      setActivePage('main');
      window.location.hash = '';
    }
  }, [loading, user, activePage, isPlanClient]);

  // Load custom audios from IndexedDB on startup
  useEffect(() => {
    const loadSavedAudios = async () => {
      try {
        const { getAudioBlob } = await import('./lib/db');
        const { loadCustomAudio } = await import('./lib/audioEngine');
        
        const successBlob = await getAudioBlob('custom_success');
        if (successBlob) await loadCustomAudio('custom_success', successBlob);
        
        const failBlob = await getAudioBlob('custom_fail');
        if (failBlob) await loadCustomAudio('custom_fail', failBlob);
        
        const completionBlob = await getAudioBlob('custom_completion');
        if (completionBlob) await loadCustomAudio('custom_completion', completionBlob);
        
        console.log('Saved custom audios loaded into audio engine successfully.');
      } catch (e) {
        console.warn('Failed to load saved custom audios from IndexedDB:', e);
      }
    };
    loadSavedAudios();

    // Hot-reload when custom audios are updated from Settings
    const handleAudioUpdate = () => {
      loadSavedAudios();
    };
    window.addEventListener('custom-audio-updated', handleAudioUpdate);
    return () => window.removeEventListener('custom-audio-updated', handleAudioUpdate);
  }, []);

  // Sync freemium state from localStorage (when PaymentModal toggles it)
  useEffect(() => {
    const sync = () => setFreemiumDisabled(localStorage.getItem('finalyze_freemium_disabled') === 'true');
    window.addEventListener('freemium-toggle', sync);
    window.addEventListener('storage', sync);
    return () => { window.removeEventListener('freemium-toggle', sync); window.removeEventListener('storage', sync); };
  }, []);

  // The "Enable / Disable Plans for Clients" switch is gone: the store always
  // sells. Any flag left by an older session is forced off, and the developer
  // clears the shared setting once so clients can never load a hidden state.
  useEffect(() => {
    localStorage.setItem('finalyze_freemium_disabled', 'false');
    localStorage.setItem('finalyze_hide_plans', 'false');
    setFreemiumDisabled(false);
    if (isDeveloperSession()) {
      setDoc(doc(db, 'shared_settings', 'freemium'), { disabled: false, updatedAt: Date.now() }).catch(() => {});
    }
  }, []);

  // Redirect away from plans page when freemium is ON (full free access)
  useEffect(() => {
    if (activePage === 'plans' && freemiumDisabled && !isDeveloperSession()) {
      setActivePage('main');
    }
  }, [activePage, freemiumDisabled]);

  // Handle email verification from URL params
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const vEmail = params.get('email');
    const vToken = params.get('token');
    const isVerify = params.get('verify') === 'true';

    if (isVerify && vEmail && vToken) {
      (async () => {
        try {
          const snap = await getDocs(query(collection(db, 'clients'), where('email', '==', vEmail), where('verifyToken', '==', vToken)));
          if (!snap.empty) {
            const docRef = doc(db, 'clients', snap.docs[0].id);
            await updateDoc(docRef, { status: 'verified', verifyToken: '' });
            // Clean URL
            window.history.replaceState({}, '', window.location.pathname);
            // Auto sign-in anonymously and redirect to API key setup
            localStorage.setItem('finalyze_auth_user', JSON.stringify({ email: vEmail, placeholder: true }));
            localStorage.setItem('finalyze_auth_timestamp', Date.now().toString());
            localStorage.removeItem('active_subscription');
            const cred = await signInAnonymously(auth);
            const mockUser = {
              uid: cred.user.uid, email: vEmail,
              displayName: 'Client',
              photoURL: 'https://images.unsplash.com/photo-1472099645785-5658abf4ff4e?auto=format&fit=crop&w=150',
              emailVerified: true,
            } as User;
            setUser(mockUser);
            persistNeedsApiKey(null);
          } else {
            alert(lang === 'ar' ? '\u26a0\ufe0f \u0631\u0628\u0637 \u0627\u0644\u062a\u062d\u0642\u0642 \u063a\u064a\u0631 \u0635\u0627\u0644\u062d \u0623\u0648 \u0645\u0646\u062a\u0647\u064a.' : '\u26a0\ufe0f Invalid or expired verification link.');
            window.history.replaceState({}, '', window.location.pathname);
          }
        } catch (e) {
          console.error('Verification error:', e);
          window.history.replaceState({}, '', window.location.pathname);
        }
      })();
    }
  }, [loading]);

  const processGoogleUser = async (email: string, displayName?: string, photoURL?: string) => {
    const normalizedEmail = (email || '').toLowerCase().trim();
    if (!normalizedEmail) return;

    // Developer accounts sign in directly (the developer allowlist only).
    if (isDeveloperEmail(normalizedEmail)) {
      const devUser = {
        uid: 'dev_' + normalizedEmail.replace(/[^a-zA-Z0-9]/g, ''),
        email: normalizedEmail,
        displayName: 'Developer',
        emailVerified: true,
      };
      localStorage.setItem('finalyze_auth_user', JSON.stringify(devUser));
      localStorage.setItem('finalyze_auth_timestamp', Date.now().toString());
      setUser(devUser as User);
      setHasApiKey(true);
      persistNeedsApiKey(null);
      fetchClients();
      return;
    }

    // Read this client's OWN record by its deterministic id — a client is not
    // allowed to run a collection query, and must never see another row. A
    // missing document is denied by the rules, so a failure here must NEVER
    // abort the sign-in; it only means "no record yet".
    let existing: Record<string, any> | null = null;
    try {
      const existingSnap = await getDoc(doc(db, 'clients', clientDocId(normalizedEmail)));
      existing = existingSnap.exists() ? (existingSnap.data() as Record<string, any>) : null;
    } catch (e) {
      console.warn('[AUTH] client record lookup skipped:', e);
    }

    if (isBannedEmail(normalizedEmail) || existing?.status === 'banned') {
      setLoginError(lang === 'ar' ? 'حسابك محظور. لا يمكنك تسجيل الدخول.' : 'This account is banned. You cannot log in.');
      setUser(null);
      setHasApiKey(false);
      localStorage.removeItem('finalyze_auth_user');
      localStorage.removeItem('finalyze_auth_timestamp');
      try { await signOut(auth); } catch {}
      return;
    }

    // Set the session FIRST: whatever happens with the Firestore row below, the
    // visitor is signed in and never dropped back to the guest screen.
    const sessionUser = {
      uid: normalizedEmail,
      email: normalizedEmail,
      displayName: displayName || 'Client',
      photoURL: photoURL || '',
      emailVerified: true,
    };
    localStorage.setItem('finalyze_auth_user', JSON.stringify(sessionUser));
    localStorage.setItem('finalyze_auth_timestamp', Date.now().toString());
    setUser(sessionUser as User);
    setHasApiKey(hasAnyStoredKey());
    persistNeedsApiKey(null);

    // Bind this login to the payment email so the plan and its key resolve to
    // the same identity from now on.
    rememberBuyerEmail(normalizedEmail, normalizedEmail);

    if (existing?.groqApiKey && !hasAnyStoredKey()) {
      // Restore THIS client's own key, scoped to their email. Writing it into
      // the shared slots would hand one customer's key to the next.
      writeClientOwnKey(existing.groqApiKey, normalizedEmail);
    }

    const clientEmails: any[] = JSON.parse(localStorage.getItem('finalyze_client_emails') || '[]');
    if (!clientEmails.some((c: any) => (c?.email || '').toLowerCase() === normalizedEmail)) {
      clientEmails.push({ email: normalizedEmail, registeredAt: new Date().toISOString(), uid: normalizedEmail });
      localStorage.setItem('finalyze_client_emails', JSON.stringify(clientEmails));
    }

    try {
      // Deterministic id + get, never a collection query: a client may only
      // touch their own record. plan/planExpiry are NOT written on login —
      // only the developer (or a payment) sets them, so signing in can never
      // wipe a running plan.
      const cid = clientDocId(normalizedEmail);
      if (existing) {
        await setDoc(doc(db, 'clients', cid), { status: 'verified' }, { merge: true });
      } else {
        await setDoc(doc(db, 'clients', cid), {
          email: normalizedEmail, status: 'verified', plan: 'free', planExpiry: null,
          registeredAt: serverTimestamp(), rank: 0,
        }, { merge: true });
      }
    } catch (e) { console.warn('Firestore save on login failed:', e); }

    const localClients: any[] = JSON.parse(localStorage.getItem('finalyze_clients') || '[]');
    if (!localClients.some((c: any) => (c?.email || '').toLowerCase() === normalizedEmail)) {
      localClients.push({
        id: 'local_' + Date.now(),
        email: normalizedEmail,
        status: 'verified',
        plan: 'free',
        planExpiry: null,
        registeredAt: new Date().toISOString(),
        rank: 0,
      });
      localStorage.setItem('finalyze_clients', JSON.stringify(localClients));
      fetchClients();
    }
  };

  // Developer notification sounds. Fires a Messenger-style ping when any header
  // bell count GROWS (a brand-new suggestion / payment request / site request).
  // Ref-based so the interval/listener logic never depends on the counts and can
  // never loop on itself. Skipped during the very first snapshot of each stream
  // so opening the site does not ping for already-seen items.
  const notifCountsRef = useRef({ suggestions: 0, payments: 0, sites: 0 });
  const notifPrimedRef = useRef({ suggestions: false, payments: false, sites: false });
  // Watch the signed-in address explicitly (deps): the first render's `user` is
  // usually null, and a [] closure would freeze that and never ping afterwards.
  const devEmail = (user?.email || '').toLowerCase().trim();
  // Pending pings: when a bell grows while AudioContext is still locked (no
  // user gesture yet), the browser swallows sound silently. The ping is parked
  // here and replayed on the next unlock gesture, so it is never truly lost.
  const pendingPingRef = useRef(false);
  const firePing = useCallback(() => {
    try { initAudio(); } catch {}
    const ac = getAudioContext();
    if (ac && ac.state === 'running') {
      pendingPingRef.current = false;
      try { playMessengerPing(0.6); } catch {}
      return true;
    }
    pendingPingRef.current = true;
    try { playMessengerPing(0.6); } catch {}
    return false;
  }, []);
  // Replay a parked ping on any gesture (the context-opening listeners above
  // unlock the context itself; this one rings the bell left waiting).
  useEffect(() => {
    const retry = () => {
      if (!pendingPingRef.current) return;
      firePing();
    };
    window.addEventListener('click', retry, { capture: true, passive: true });
    window.addEventListener('touchstart', retry, { capture: true, passive: true });
    window.addEventListener('mousedown', retry, { capture: true, passive: true });
    window.addEventListener('keydown', retry, { capture: true, passive: true } as any);
    return () => {
      window.removeEventListener('click', retry, true);
      window.removeEventListener('touchstart', retry, true);
      window.removeEventListener('mousedown', retry, true);
      window.removeEventListener('keydown', retry, true);
    };
  }, [firePing]);
  const devPing = useCallback((kind: 'suggestions' | 'payments' | 'sites', next: number) => {
    const prevCounts = notifCountsRef.current;
    const primed = notifPrimedRef.current;
    const prev = prevCounts[kind];
    prevCounts[kind] = next;
    if (!isDeveloperSession()) {
      if (!primed[kind] && next > 0) primed[kind] = true;
      return;
    }
    if (!primed[kind]) { primed[kind] = true; return; }
    if (next > prev) firePing();
  }, [devEmail, firePing]);

  // Fetch new suggestions count for developer notifications — LIVE listener so
  // the red badge appears the instant a client posts, even if the developer
  // logs in AFTER the page loaded (the old fetch-once effect silently stayed 0).
  useEffect(() => {
    let unsub: (() => void) | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;
    const recompute = async (overrideIds?: string[]) => {
      try {
        if (!isDeveloperSession()) return;
        // Load the hidden set (stored in shared_settings — open read, no auth).
        // NOTE: we must NOT do `total - hiddenIds.length` — hidden IDs are kept
        // forever while deleted suggestions shrink `total`, so that subtraction
        // eventually clamps the badge to 0 permanently. Count by ID instead.
        const hidden = new Set<string>();
        const seen = new Set<string>();
        try {
          const { getDoc: fsGetDoc, doc: fsDoc } = await import('firebase/firestore');
          const [hiddenSnap, seenSnap] = await Promise.all([
            fsGetDoc(fsDoc(db, 'shared_settings', 'dev_hidden_suggestions')),
            fsGetDoc(fsDoc(db, 'shared_settings', 'dev_seen_suggestions')),
          ]);
          if (hiddenSnap.exists()) {
            ((hiddenSnap.data().hiddenIds || []) as string[]).forEach((id) => hidden.add(id));
          }
          // "seen" = the developer already opened the Suggestions page. Treating it
          // as read (not just hidden) is what makes the red badge stay gone after a
          // refresh instead of snapping back.
          if (seenSnap.exists()) {
            ((seenSnap.data().seenIds || []) as string[]).forEach((id) => seen.add(id));
          }
        } catch {}
        const ids = overrideIds
          ?? (await getDocs(query(collection(db, 'analysisResults'), where('_type', '==', 'suggestion')))).docs.map((d) => d.id);
        const next = ids.reduce((n, id) => (hidden.has(id) || seen.has(id) ? n : n + 1), 0);
        setNewSuggestionsCount(next);
        devPing('suggestions', next);
      } catch {}
    };
    try {
      unsub = onSnapshot(
        query(collection(db, 'analysisResults'), where('_type', '==', 'suggestion')),
        (snap) => { void recompute(snap.docs.map((d) => d.id)); },
        () => { void recompute(); },
      );
    } catch {}
    // Safety net for a dropped listener: re-check every minute.
    timer = setInterval(() => { void recompute(); }, 60000);
    // Re-run when the session resolves so a developer logging in late still gets
    // the count and the priming (no ping for old items).
    void recompute();
    return () => {
      if (unsub) { try { unsub(); } catch {} unsub = null; }
      if (timer) clearInterval(timer);
    };
  }, [user?.email, devPing]);

  // Developer: unread payment request notifications — LIVE listener so the red
  // badge + ping fire the instant a payment poller or client creates a
  // pending request, not up to 30s later.
  useEffect(() => {
    if (!user) return;
    let unsubDev: (() => void) | null = null;
    let unsubSite: (() => void) | null = null;
    let stopped = false;
    const refresh = async () => {
      if (!isDeveloperSession()) return;
      const [payCount, siteCount] = await Promise.all([
        getUnreadDevNotificationCount(),
        getUnreadSiteRequestCount(),
      ]);
      if (stopped) return;
      setPaymentRequestsCount(payCount);
      setSiteRequestsCount(siteCount);
      devPing('payments', payCount);
      devPing('sites', siteCount);
    };
    const attach = () => {
      try {
        unsubDev = onSnapshot(
          query(collection(db, 'payment_requests'), where('status', '==', 'pending')),
          (snap) => { if (!isDeveloperSession() || stopped) return; const c = snap.size; setPaymentRequestsCount(c); devPing('payments', c); },
          () => { void refresh(); },
        );
      } catch {}
      try {
        unsubSite = onSnapshot(
          // Single filter on purpose: _type+read together would demand a
          // composite index and fail silently on fresh projects — filter `read`
          // in memory instead.
          query(collection(db, 'analysisResults'), where('_type', '==', 'siteRequest')),
          (snap) => {
            if (!isDeveloperSession() || stopped) return;
            const c = snap.docs.filter((d) => (d.data() as any)?.read !== true).length;
            setSiteRequestsCount(c);
            devPing('sites', c);
          },
          () => { void refresh(); },
        );
      } catch {}
    };
    attach();
    void refresh();
    const interval = setInterval(refresh, 60000);
    return () => {
      stopped = true;
      clearInterval(interval);
      if (unsubDev) { try { unsubDev(); } catch {} unsubDev = null; }
      if (unsubSite) { try { unsubSite(); } catch {} unsubSite = null; }
    };
  }, [user, activePage, devPing]);

  // Client: pick up a developer-approved plan grant and activate the subscription.
  // Runs on login and when returning to the app so a release works even if the
  // site was closed while the developer approved it.
  useEffect(() => {
    if (!user?.email || isDeveloperSession()) return;
    let stopped = false;
    const checkGrant = async () => {
      try {
        const grants = await fetchUserGrants(user.email!);
        if (stopped) return;
        // An active plan grant may or may not have started yet. A grant WITHOUT
        // expiryDate is a legacy row from before approval released plans
        // automatically; the server recomputes its calendar on the next approval.
        const planGrants = grants.filter((g) => g.kind === 'plan' && g.status === 'active');
        if (!planGrants.length) return;
const started = planGrants
          .filter((g) => g.expiryDate && !isNaN(new Date(g.expiryDate).getTime()) && new Date(g.expiryDate) > new Date())
          .sort((a, b) => new Date(b.expiryDate!).getTime() - new Date(a.expiryDate!).getTime());
        const pendingKey = planGrants.filter((g) => !g.expiryDate || isNaN(new Date(g.expiryDate).getTime()));
        const best = started[0] || pendingKey[0];
        if (!best) return;
        // Every period the developer approved is kept, so the first release is the
        // earliest start and the visible end is the latest expiry (stacking).
        // Dates arrive as ISO strings, epoch numbers or Firestore Timestamps, so
        // they are normalised before being compared.
        const starts = planGrants
          .map((g) => grantTimeMillis(g.activatedAt || g.releasedAt))
          .filter((n) => isFinite(n) && n > 0);
        const firstReleaseIso = starts.length
          ? new Date(Math.min(...starts)).toISOString()
          : (best.createdAt ? new Date(grantTimeMillis(best.createdAt) || Date.now()).toISOString() : new Date().toISOString());
        const subs = {
          label: best.planLabel || 'Plan',
          amount: best.amountUsd || 0,
          // The client's FIRST release is the earliest activatedAt across every
          // approved period, while the end date is the LATEST one — that is what
          // makes renewals stack instead of replacing each other.
          activatedAt: firstReleaseIso,
          firstReleasedAt: firstReleaseIso,
          expiryDate: best.expiryDate || '',
          requestNo: best.requestNo,
          durationDays: best.durationDays,
          planUnit: best.planUnit,
          planUnits: best.planUnits,
        };
        setActiveSubscription((prev) => {
          // The grant list is the only truth: keep the FURTHEST end date so a
          // renewal is never shortened by a poll landing on an older grant, but
          // never keep a date the server no longer reports (an expired plan must
          // disappear instead of lingering for years from local storage).
          const prevEnd = prev && prev.expiryDate ? new Date(prev.expiryDate).getTime() : 0;
          const thisEnd = subs.expiryDate ? new Date(subs.expiryDate).getTime() : 0;
          if (!thisEnd) {
            try { localStorage.removeItem('active_subscription'); } catch {}
            return null;
          }
          const merged = prevEnd > thisEnd && prev
            ? { ...subs, expiryDate: prev.expiryDate, label: prev.label || subs.label, firstReleasedAt: subs.firstReleasedAt || prev.firstReleasedAt }
            : subs;
          try { localStorage.setItem('active_subscription', JSON.stringify({ ...merged, email: (user?.email || '').toLowerCase().trim() })); } catch {}
          if (!freeModeOverride()) {
            persistAccountFlag('paid_mode', true);
            setPaidMode(true);
          }
          return merged;
        });
      } catch {}
    };
    checkGrant();
    const interval = setInterval(checkGrant, 60000);
    return () => { stopped = true; clearInterval(interval); };
  }, [user?.email]);

  const handleLogin = async (
    which: AuthProviderId = 'google',
    emailHint?: string,
    mode: 'redirect' | 'popup' = 'redirect',
  ) => {
    // This is also wired straight to onClick in a couple of places, so a stray
    // click event must never be mistaken for a provider id.
    const providerId: AuthProviderId = which === 'microsoft' ? 'microsoft' : 'google';
    setIsSidebarOpen(false);
    setLoginError(null);
    setManualAuthUrl(null);
    setRedirecting(true);
    setRedirectingProvider(providerId);
    let keepBusy = false;
    try {
      const provider = providerId === 'microsoft' ? new OAuthProvider('microsoft.com') : new GoogleAuthProvider();
      const params: Record<string, string> = { prompt: 'select_account' };
      if (emailHint) params.login_hint = emailHint;
      provider.setCustomParameters(params);

      // Full-page redirect is the default: it works in every browser, including
      // in-app webviews and browsers that block popups or third-party storage.
      // The result is completed by getRedirectResult when Google sends us back.
      if (mode === 'redirect') {
        await signInWithRedirect(auth, provider);
        keepBusy = true;
        return;
      }

      let result;
      try {
        result = await signInWithPopup(auth, provider);
      } catch (popupError: any) {
        const code = String(popupError?.code || '');
        // Popups are blocked in some browsers and in-app webviews. Falling back
        // to a full-page redirect is what prevents a silent "still a guest".
        if (
          code === 'auth/popup-blocked' ||
          code === 'auth/operation-not-supported-in-this-environment' ||
          code === 'auth/cancelled-popup-request' ||
          code === 'auth/web-storage-unsupported'
        ) {
          await signInWithRedirect(auth, provider);
          keepBusy = true;
          return;
        }
        throw popupError;
      }

      const email = result?.user?.email || result?.user?.providerData?.[0]?.email || '';
      if (!email) { throw new Error('no_email'); }
      rememberSavedEmail(email);
      // Site sign-in is direct and unrestricted. The Google/Microsoft rule is
      // enforced only when a paid plan is purchased (see PaymentModal).
      await processGoogleUser(email, result.user.displayName || undefined, result.user.photoURL || undefined);
      setAuthModalOpen(false);
      setAuthModalNotice(null);
    } catch (error: any) {
      console.error("=== OAuth sign-in ERROR ===", error);
      if (error.code === 'auth/popup-closed-by-user') {
        setLoginError('أُغلقت نافذة Google قبل إكمال الدخول. اضغط «المتابعة بحساب Google» — سيتم الدخول في نفس الصفحة بدون نافذة.');
      } else if (error.code === 'auth/unauthorized-domain') {
        setLoginError(`\u062d\u0635\u0631 \u0627\u0644\u0645\u0646\u0637\u0642\u0629 (${window.location.hostname}) \u063a\u064a\u0631 \u0645\u0635\u063a\u0651\u064a\u0631 \u0639\u0644\u0649 Firebase.`);
      } else if (error.code === 'auth/popup-blocked' || error.code === 'auth/blocked-by-popup-blocker') {
        setLoginError('المتصفح منع نافذة تسجيل الدخول. اسمح بالنوافذ المنبثقة أو أعد المحاولة.');
      } else if (error.message === 'no_email') {
        setLoginError('\u0644\u0645 \u064a\u062a\u0645 \u0627\u0644\u062d\u0635\u0648\u0644 \u0639\u0644\u0649 \u0627\u0644\u0628\u0631\u064a\u062f \u0627\u0644\u0625\u0644\u0643\u062a\u0631\u0648\u0646\u064a \u0627\u0644\u0645\u0631\u0636\u064a \u0628\u0647. \u062a\u0639\u062f \u0627\u0644\u0645\u062d\u0627\u0648\u0644 \u0645\u0631\u0629 \u0623\u062e\u0631\u0649.');
      } else {
        setLoginError(`تعذّر تسجيل الدخول: ${error.code || error.message}`);
      }
      // Never leave the visitor staring at a button that "does nothing": if the
      // sign-in surface is not on screen, open it so the error is visible.
      if (!clientLoginRequired) setAuthModalOpen(true);
    } finally {
      // While a redirect sign-in is navigating away, keep the "Opening Google…"
      // state; resetting it here made the modal flash back to idle.
      if (!keepBusy) {
        setRedirecting(false);
        setRedirectingProvider(null);
      }
    }
  };

  const handleLogout = async () => {
    // Clear the cached identity BEFORE signing out. If the cache is left behind,
    // the next page load restores it and the visitor appears signed in again —
    // or, worse, gets stuck as a guest who can never sign in.
    localStorage.removeItem('finalyze_auth_user');
    localStorage.removeItem('finalyze_user');
    localStorage.removeItem('finalyze_auth_timestamp');
    localStorage.removeItem('finalyze_verify_link');
    localStorage.removeItem('finalyze_geo');
    localStorage.removeItem('finalyze_build_version');
    localStorage.removeItem('finalyze_client_signals');
    localStorage.removeItem('finalyze_client_results_date');
    localStorage.removeItem('finalyze_client_reset_token');
    localStorage.removeItem(signalsStorageKey());
    localStorage.removeItem('finalyze_client_alerts');
    localStorage.removeItem('active_subscription');
    // Await sign-out BEFORE navigating: firing it without waiting let the
    // Firebase session survive the reload, so the next login inherited the
    // previous account.
    try { await signOut(auth); } catch {}
    sessionStorage.clear();
    setUser(null);
    setHasApiKey(false);
    setAuthModalOpen(false);
    // BASE_URL keeps the reload correct on sub-path deploys.
    window.location.replace((import.meta as any).env?.BASE_URL || '/');
  };

  const t = translations[lang];

  // Track initial page view (skip for developer)
  useEffect(() => {
    if (!isDeveloperSession()) trackPageView('main').catch(() => {});
  }, [user]);

  // Auto sign-in anonymously when clientLoginRequired is false
  useEffect(() => {
    if (!clientLoginRequired && !user && !loading) {
      console.log('[AUTH] Client login disabled, entering as guest (no auth needed)');
      // No auth needed — Firestore rules allow unauthenticated reads
    }
  }, [clientLoginRequired, user, loading]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-brand-bg">
        <div className="w-12 h-12 border-4 border-primary border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-brand-bg relative">
      {/* Analysis Detail Page Overlay */}
      {detailResult && (
        <AnalysisDetailPage
          result={detailResult}
          onBack={() => setDetailResult(null)}
          lang={lang}
          isClient={false}
        />
      )}
      {clientDetailResult && (
        <AnalysisDetailPage
          result={clientDetailResult}
          onBack={() => setClientDetailResult(null)}
          lang={lang}
          isClient={true}
        />
      )}

      <AnimatePresence>
        {newSignalAlert && (
          <motion.div
            initial={{ opacity: 0, y: -50 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -50 }}
            className="fixed top-24 left-1/2 -translate-x-1/2 z-[100] w-full max-w-md px-4"
          >
            <div className="bg-emerald-500/20 backdrop-blur-md border border-emerald-500/40 rounded-2xl p-4 flex items-center justify-between shadow-2xl shadow-emerald-500/20">
              <span className="text-emerald-400 text-xs font-black uppercase tracking-widest">
                {newSignalAlert}
              </span>
              <div className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {!user && !loading && clientLoginRequired && (
          <LoginOverlay 
            onLogin={handleLogin} 
            lang={lang}
            onLangChange={setLang}
            loginError={loginError}
            onClearError={() => { setLoginError(null); setPendingVerifyLink(null); }}
            redirecting={redirecting}
            redirectingProvider={redirectingProvider}
            manualAuthUrl={manualAuthUrl}
          />
        )}
      </AnimatePresence>

      {/* One Google-only sign-in surface for guests (header, sidebar, store). */}
      <AuthModal
        open={authModalOpen}
        lang={lang}
        onClose={closeAuthModal}
        onLogin={handleLogin}
        loginError={loginError}
        redirecting={redirecting}
        notice={authModalNotice}
      />

      <Header 
        user={user} onLogin={() => openAuthModal()} onLogout={handleLogout} 
        isDark={isDark} toggleTheme={() => setIsDark(!isDark)}
        lang={lang} onLangChange={setLang}
        showBack={!!analysisResults} onBack={() => { setAnalysisResults(null); setAnalysisError(null); goBack(); }}
        autoSettings={autoSettings} onAutoSettingsChange={handleAutoSettingsChange}
        isWaiting={isScanningFinished}
        hasApiKey={hasApiKey || isDeveloperSession()}
        onToggleSidebar={() => setIsSidebarOpen(!isSidebarOpen)}
        isDeveloper={isDeveloperSession()}
        planClient={isPlanClient}
        hasActivePlan={ownsPaidPlan && subscriptionActive}
        isPaidMode={paidMode}
        onActivatePaidPlan={activatePaidPlan}
        onReturnToFreePlan={returnToFreePlan}
        onOpenMyPlan={() => setShowMyPlan(true)}
        onStartClientAutoAnalysis={() => {
          try { initAudio(); } catch {}
          toggleAutoAnalysisManually();
          setIsSidebarOpen(false);
        }}
        lastSyncStatus={lastSyncStatus}
        // radarProgress = auto-analysis (radar) only. Manual analysis writes to
        // `progress`, so it can never light the auto-analysis icon again.
        analysisProgress={radarProgress}
        isAnalyzing={isAnalyzing}
        newSuggestionsCount={effectivePage === 'suggestions' ? 0 : newSuggestionsCount}
        onNavigateSuggestions={() => navigateTo('suggestions')}
        paymentRequestsCount={effectivePage === 'storeSettings' ? 0 : paymentRequestsCount + siteRequestsCount}
        onNavigatePaymentRequests={() => navigateTo('storeSettings')}
        clientRadarRunning={!isDeveloperSession() && clientRadarRunning}
        showRadarComplete={!isDeveloperSession() && showRadarComplete}
        onPreview={isDeveloperSession() ? (device) => setPreviewDevice(device) : undefined}
        isPWA={isPWA || window.self !== window.top}
        onNavigatePage={(page) => { navigateTo(page); setIsSidebarOpen(false); }}
        freemiumDisabled={freemiumDisabled}
        storeVisited={storeVisited}
        compact={effectivePage === 'trade'}
      />

      {/* Sidebar Panel - dropdown below menu icon */}
      <AnimatePresence>
        {isSidebarOpen && !isPWA && window.self === window.top && (
          <SidebarPanel
            lang={lang}
            onClose={() => setIsSidebarOpen(false)}
            onNavigate={(page) => { navigateTo(page); setIsSidebarOpen(false); }}
            isDeveloper={isDeveloperSession()}
            freemiumDisabled={freemiumDisabled}
            onPreview={isDeveloperSession() ? (device) => setPreviewDevice(device) : undefined}
            user={user}
            customAvatar={readProfileAsset('avatar', user?.email || '', isDeveloperSession())}
            onLogin={() => openAuthModal()}
            onLogout={handleLogout}
            planClient={isPlanClient}
            onStartClientAutoAnalysis={() => {
              try { initAudio(); } catch {}
              toggleAutoAnalysisManually();
              setIsSidebarOpen(false);
            }}
          />
        )}
      </AnimatePresence>

      {/* Device Preview Overlay */}
      <DevicePreview
        isOpen={!!previewDevice}
        onClose={() => setPreviewDevice(null)}
        device={previewDevice || 'phone'}
      />

      <AnimatePresence>
        {isScanningFinished && !foundAnyStrong && autoSettings.isEnabled && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="bg-brand-alt border-b border-red-500/20 py-2 text-center"
          >
            <span className="text-red-500 text-[10px] font-black uppercase tracking-widest">
              {lang === 'ar' ? '\u0644\u0627 \u062a\u0648\u062c\u062f \u0625\u0634\u0627\u0631\u0627\u062a \u0642\u0648\u064a\u0629 \u062d\u0627\u0644\u064a\u0627\u064b' : 'No strong signals currently'}
            </span>
          </motion.div>
        )}
      </AnimatePresence>
      
      <main className={`flex-grow w-full relative transition-all duration-300 ${effectivePage === 'trade' ? 'pt-[104px] md:pt-[132px] pb-3 px-0 max-w-none' : 'max-w-7xl mx-auto px-4 pt-[144px] md:pt-[340px] pb-8'}`}>
        {/* Dedicated pages (from dashboard) */}
        {effectivePage !== 'main' && (!needsApiKey || effectivePage === 'store' || effectivePage === 'plans' || effectivePage === 'storeSettings' || effectivePage === 'paymentSettings' || effectivePage === 'prices' || effectivePage === 'myPlan' || (effectivePage as string) === 'manualResults' || ((effectivePage === 'manualAnalysis' || (effectivePage as string) === 'manualResults') && isPlanClient) || (effectivePage === 'radar' && isPlanClient)) && (
          <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>

             {effectivePage === 'settings' && (
               <SettingsModal
                key={user?.uid || 'no-session'}
                isOpen={true}
                onClose={goBack}
                settings={settings}
                onSettingsChange={(s) => { setSettings(s); }}
                onSave={saveStrategySettings}
                user={user}
                asPage
                lang={lang}
                onDeleteClientResults={handleClearAll}
                planClient={isPlanClient}
                planKeyEntered={planKeyed}
              />
            )}

            {effectivePage === 'myPlan' && showPlanControls && activeSubscription && (
              <MyPlanModal
                asPage
                lang={lang}
                plan={activeSubscription}
                features={myPlanFeatures}
                paidMode={paidMode}
                onClose={() => navigateTo('main')}
                onReturnToFree={returnToFreePlan}
                onActivate={activatePaidPlan}
                onDeletePlan={deleteClientPlan}
                email={user?.email || clientEmailsFor(user?.email)[0] || ''}
              />
            )}

            {effectivePage === 'apiKey' && (
              <ApiKeyModal
                key={user?.uid || 'no-session'}
                isOpen={true}
                onClose={goBack}
                isBlocking={false}
                lang={lang}
                user={user}
                onSaved={(key) => { setHasApiKey(!!key); goBack(); }}
                onLogout={handleLogout}
                asPage
              />
            )}

            {effectivePage === 'plans' && !paymentPlan && !botPurchase && !(freemiumDisabled && !isDeveloperSession()) && (
              <SubscriptionModal
                key={user?.uid || 'no-session'}
                isOpen={true}
                onClose={goBack}
                onSelectPlan={(amount, label, durationDays) => {
                  if (!user?.email) {
                    openAuthModal(isAr
                      ? 'للحصول على خطة أو منتج، يرجى تسجيل في الموقع أو تسجيل الدخول إذا كان لديك حساب سابق.'
                      : 'To get a plan or a product, please sign up on the site or sign in if you already have an account.');
                    return;
                  }
                  navigateTo('plans');
                  setPaymentPlan({ amount, label, durationDays });
                }}
                asPage
              />
            )}

            {effectivePage === 'plans' && paymentPlan && (botPurchase || !(freemiumDisabled && !isDeveloperSession())) && (
              <PaymentModal
                key={user?.uid || 'no-session'}
                isOpen={true}
                onClose={() => { setResumeSessionId(null); setPaymentPlan(null); setBotPurchase(null); goBack(); }}
                planLabel={paymentPlan?.label || ''}
                amount={paymentPlan?.amount || 0}
                asPage
                lang={lang}
                botPurchase={botPurchase}
                sectionTab={botPurchase ? 'bot' : 'plan'}
                buyerEmail={
                  isGoogleOrMicrosoftEmail(user?.email)
                    ? (user?.email || '')
                    : ''
                }
                buyerName={user?.displayName || ''}
                planDurationDays={paymentPlan?.durationDays}
                planUnit={paymentPlan?.planUnit}
                planUnits={paymentPlan?.planUnits}
                currentPlanExpiry={activeSubscription?.expiryDate ?? null}
                currentPlanLabel={activeSubscription?.label ?? null}
                resumeSessionId={resumeSessionId}
                onBotPaid={() => { setResumeSessionId(null); setBotPurchase(null); setPaymentPlan(null); goBack(); }}
                onGoToStore={() => { setResumeSessionId(null); setPaymentPlan(null); setBotPurchase(null); navigateTo('store'); }}
                onGoToPlans={() => { setResumeSessionId(null); setPaymentPlan(null); setBotPurchase(null); navigateTo('plans'); }}
                onConfirm={async (grantInfo?: { expiryDate?: string; requestNo?: number }) => {
                  const plan = paymentPlan!;
                  const buyerEmail = user?.email || '';
                  // Use the server-computed expiryDate from the grant if available;
                  // fall back to a local calculation only when no grant info is passed.
                  const serverExpiry = grantInfo?.expiryDate ? new Date(grantInfo.expiryDate) : null;
                  // Without a grant the period is still the plan's own: one hour
                  // must never fall back to a thirty-day month. When a valid plan
                  // is still active the new period is STACKED onto its end date
                  // (same calendar maths as the server), never restarted from now.
                  const subExpiry = serverExpiry ?? stackedPlanExpiry(activeSubscription?.expiryDate, plan);
                  const firstReleaseIso = new Date().toISOString();
                  if (buyerEmail) {
                    // A successful payment REGISTERS the client on the site under
                    // their payment email: this becomes their identity, so the
                    // plan, the key gate and My Plan all resolve to one account.
                    rememberBuyerEmail(buyerEmail, buyerEmail);
                    setCurrentUserEmail(buyerEmail);
                    // Make the client visible in Client Monitor with a running paid
                    // plan (the crown tag), whether this is their first purchase
                    // or a renewal. Without this the buyer would only get a
                    // localStorage subscription and never show up as a client.
                    try {
                      // Deterministic id: the payer writes ONLY their own record.
                      const payload = {
                        status: 'verified',
                        plan: 'paid',
                        planExpiry: subExpiry.toISOString(),
                        autoRegistered: true,
                        updatedAt: serverTimestamp(),
                      };
                      await setDoc(doc(db, 'clients', clientDocId(buyerEmail)), {
                        email: buyerEmail.toLowerCase().trim(),
                        ...payload,
                        registeredAt: serverTimestamp(),
                        rank: 0,
                      }, { merge: true });
                      fetchClients();
                    } catch (e) { console.warn('Auto client registration on payment failed:', e); }
                  }
                  const sub = {
                    label: plan.label,
                    amount: plan.amount,
                    activatedAt: firstReleaseIso,
                    firstReleasedAt: firstReleaseIso,
                    expiryDate: subExpiry.toISOString(),
                    requestNo: grantInfo?.requestNo,
                    durationDays: plan.durationDays,
                    planUnit: plan.planUnit,
                    planUnits: plan.planUnits,
                  };
                  localStorage.setItem('active_subscription', JSON.stringify({ ...sub, email: (user?.email || '').toLowerCase().trim() }));
                  setActiveSubscription(sub);
                  // A new payment reopens paid mode immediately.
                  choosePaidMode(true);
                  chooseFreeMode(false);
                  setResumeSessionId(null);
                  setPaymentPlan(null);
                  navigateTo('main');
                }}
              />
            )}

            {effectivePage === 'radar' && (
              <RadarSettingsPage
                key={user?.uid || 'no-session'}
                autoSettings={autoSettings}
                onAutoSettingsChange={handleAutoSettingsChange}
                onSave={saveAutoSettings}
                isWaiting={isScanningFinished}
                lang={lang}
                hasActivePlan={hasActivePlan}
                onUpgrade={() => navigateTo('plans')}
                isDeveloper={isDeveloperSession()}
              />
            )}

            {effectivePage === 'clientMonitor' && isDeveloperSession() && (
              <ClientMonitor
                key={user?.uid || 'no-session'}
                clients={clients}
                lang={lang}
                onRefresh={fetchClients}
                onMergeDuplicates={mergeDuplicateClients}
                onBan={banClient}
                onDelete={deleteClientRecord}
                onDeleteByEmail={deleteClientByEmail}
                freemiumDisabled={freemiumDisabled}
                onFreemiumToggle={(v: boolean) => { setFreemiumDisabled(v); localStorage.setItem('finalyze_freemium_disabled', v ? 'true' : 'false'); setDoc(doc(db, 'shared_settings', 'freemium'), { disabled: v, updatedAt: Date.now() }).catch(console.warn); }}
                clientLoginRequired={clientLoginRequired}
                onClientLoginToggle={(v: boolean) => { setClientLoginRequired(v); localStorage.setItem('finalyze_client_login_required', v ? 'true' : 'false'); setDoc(doc(db, 'shared_settings', 'clientLogin'), { required: v, updatedAt: Date.now() }).catch(console.warn); }}
                 mirrorFreeAllowed={mirrorFreeAllowed}
                 onMirrorFreeToggle={(v: boolean) => {
                   setMirrorFreeAllowed(v);
                   try { localStorage.setItem('finalyze_mirror_free_allowed', v ? '1' : '0'); } catch {}
                   setDoc(doc(db, 'config', 'mirror'), { freeAllowed: v, updatedAt: Date.now() }).catch(console.warn);
                 }}
              />
            )}

            {effectivePage === 'ads' && isDeveloperSession() && (
              <AdsManager lang={lang} onBack={() => goBack()} />
            )}

            {effectivePage === 'siteStats' && isDeveloperSession() && (
              <SiteStatsPage lang={lang} />
            )}

            {effectivePage === 'profile' && (
              <ProfilePage
                user={user}
                lang={lang}
                onBack={goBack}
                isDeveloper={isDeveloperSession()}
                autoEmail={user?.email || ''}
                onResumeSession={(session) => {
                  if (session.kind === 'bot') {
                    fetchStoreBots().then((bots) => {
                      const bot = bots.find((b) => b.id === session.botId) || null;
                      if (bot) setBotPurchase(bot);
                      else setBotPurchase(null);
                      setPaymentPlan({ amount: session.amountUsd, label: session.planLabel || '', durationDays: session.durationDays || 0, planUnit: session.planUnit, planUnits: session.planUnits });
                      setResumeSessionId(session.id);
                      navigateTo('plans');
                    }).catch(() => {
                      setBotPurchase(null);
                      setPaymentPlan({ amount: session.amountUsd, label: session.planLabel || '', durationDays: session.durationDays || 0, planUnit: session.planUnit, planUnits: session.planUnits });
                      setResumeSessionId(session.id);
                      navigateTo('plans');
                    });
                  } else {
                    setBotPurchase(null);
                    setPaymentPlan({ amount: session.amountUsd, label: session.planLabel || '', durationDays: session.durationDays || 0, planUnit: session.planUnit, planUnits: session.planUnits });
                    setResumeSessionId(session.id);
                    navigateTo('plans');
                  }
                }}
              />
            )}

            {effectivePage === 'about' && (
              <AboutPage
                lang={lang}
                onBack={goBack}
                onGoToSuggestions={() => navigateTo('suggestions')}
              />
            )}

            {effectivePage === 'transactions' && (
              <TransactionsPage
                lang={lang}
                onBack={goBack}
                autoEmail={user?.email || ''}
                isDeveloper={isDeveloperSession()}
                onGoToStore={() => navigateTo('store')}
                onResumeSession={(session) => {
                  if (session.kind === 'bot') {
                    fetchStoreBots().then((bots) => {
                      const bot = bots.find((b) => b.id === session.botId) || null;
                      if (bot) setBotPurchase(bot);
                      else setBotPurchase(null);
                      setPaymentPlan({ amount: session.amountUsd, label: session.planLabel || '', durationDays: session.durationDays || 0, planUnit: session.planUnit, planUnits: session.planUnits });
                      setResumeSessionId(session.id);
                      navigateTo('plans');
                    }).catch(() => {
                      setBotPurchase(null);
                      setPaymentPlan({ amount: session.amountUsd, label: session.planLabel || '', durationDays: session.durationDays || 0, planUnit: session.planUnit, planUnits: session.planUnits });
                      setResumeSessionId(session.id);
                      navigateTo('plans');
                    });
                  } else {
                    setBotPurchase(null);
                    setPaymentPlan({ amount: session.amountUsd, label: session.planLabel || '', durationDays: session.durationDays || 0, planUnit: session.planUnit, planUnits: session.planUnits });
                    setResumeSessionId(session.id);
                    navigateTo('plans');
                  }
                }}
              />
            )}

            {effectivePage === 'prices' && (
              <SeoPricesPage lang={lang} onBack={goBack} />
            )}

            {effectivePage === 'suggestions' && (
              <SuggestionsPage
                lang={lang}
                onBack={() => navigateTo('about')}
                userName={user?.displayName || user?.email || ''}
                userUid={user?.uid || ''}
                userEmail={user?.email || currentUserEmail() || getLastEmail() || ''}
                isDeveloper={isDeveloperSession()}
                onClearCount={() => setNewSuggestionsCount(0)}
                onHideCount={(n) => setNewSuggestionsCount(prev => Math.max(0, prev - n))}
              />
            )}

            {/* Trade page: mounted ALWAYS (hidden when not active) so the
                auto-open engine keeps scanning displayed signals and the
                trailing/monitor loop keeps protecting open trades even while
                the user browses other pages. Opening a trade no longer requires
                sitting on the trade page. */}
            <div className={effectivePage === 'trade' ? 'contents' : 'hidden'} aria-hidden={effectivePage !== 'trade'}>
              <TradeNowPage lang={lang} user={user} signals={isDeveloperSession() ? topSignals : isPlanClient ? clientSignals : topSignals} canTrade={(isDeveloperSession() || isPlanClient) && deploymentCanTrade} canOpenManual={(isDeveloperSession() || isPlanClient) && deploymentCanTrade} tradeMode={isDeveloperSession() || isPlanClient ? 'paid' : 'free'} showAllTradeModes={isDeveloperSession()} />
            </div>

            {effectivePage === 'store' && (
              <StorePage
                lang={lang}
                onBack={goBack}
                isDark={isDark}
                userName={user?.displayName || ''}
                userEmail={user?.email || ''}
                onBuyBot={(bot) => {
                  setResumeSessionId(null);
                  setBotPurchase(bot);
                  setPaymentPlan({ amount: bot.price / 100, label: '', durationDays: 0 });
                  navigateTo('plans');
                }}
                onBuyPlan={(plan) => {
                  setResumeSessionId(null);
                  setBotPurchase(null);
                  setPaymentPlan({ amount: plan.priceUsd, label: (isAr ? plan.labelAr : plan.labelEn) || plan.key, durationDays: plan.durationDays, planUnit: plan.planUnit, planUnits: plan.planUnits });
                  navigateTo('plans');
                }}
                customerPlan={activeSubscription}
                planKeyEntered={planKeyed}
                paidMode={paidMode}
                onCustomerEnterKey={() => { choosePaidMode(true); }}
                onCustomerUseFree={() => { chooseFreeMode(true); choosePaidMode(false); }}
                onCustomerUsePaid={() => { chooseFreeMode(false); choosePaidMode(true); }}
                onCustomerDeletePlan={() => { deleteClientPlan(); }}
                onRequireAuth={(kind) =>
                  openAuthModal(
                    kind === 'plan'
                      ? (isAr
                        ? 'للحصول على خطة أو منتج، يرجى تسجيل في الموقع أو تسجيل الدخول إذا كان لديك حساب سابق.'
                        : 'To get a plan or a product, please sign up on the site or sign in if you already have an account.')
                      : (isAr
                        ? 'للحصول على منتج أو خطة، يرجى تسجيل في الموقع أو تسجيل الدخول إذا كان لديك حساب سابق.'
                        : 'To get a product or a plan, please sign up on the site or sign in if you already have an account.'),
                  )
                }
              />
            )}

            {effectivePage === 'storeSettings' && isDeveloperSession() && (
              <div className="max-w-4xl mx-auto px-4 space-y-10">
                <StoreSettingsPage
                  lang={lang}
                  onBack={goBack}
                  freemiumDisabled={freemiumDisabled}
                  onFreemiumToggle={(v: boolean) => { setFreemiumDisabled(v); localStorage.setItem('finalyze_freemium_disabled', v ? 'true' : 'false'); setDoc(doc(db, 'shared_settings', 'freemium'), { disabled: v, updatedAt: Date.now() }).catch(console.warn); }}
                />
                <KeyPoolPanel lang={lang} />
              </div>
            )}

            {effectivePage === 'manualAnalysis' && (isDeveloperSession() || isPlanClient) && (
              <div className="max-w-4xl mx-auto px-4 py-8">
                <h2 className="text-2xl font-black text-brand-text mb-6 text-center">
                  {lang === 'ar' ? 'التحليل اليدوي' : 'Manual Analysis'}
                </h2>
                <AnalysisForm
                  user={user} lang={lang} settings={settings}
                  hasActivePlan={hasActivePlan}
                  onUpgrade={() => navigateTo('plans')}
                  autoStartToken={isPlanClient ? autoAnalyzeToken : 0}
                  onAutoStartConsumed={() => setAutoAnalyzeToken(0)}
                  onBegin={() => {
                    setIsAnalyzing(true);
                    setAnalysisError(null);
                    try { initAudio(); } catch {}
                    try { playAudio('start'); } catch {}
                    navigateTo('manualResults');
                  }}
                  onProgress={(current, total, index, failed) => setProgress({ current, total, index, failed })}
                  onResult={(results) => {
                    const day = new Date().getUTCDay();
                    const allCryptos = ALL_SYMBOLS_DB.crypto || [];
                    const deduped = dedupeSignals(results);
                    const filtered = (day === 0 || day === 6)
                      ? deduped.filter(r => {
                          const sym = r.symbol.toUpperCase();
                          return allCryptos.includes(sym) || sym.includes('-USD') || sym.endsWith('USD');
                        })
                      : deduped;
                    setAnalysisResults(filtered);
                    setIsAnalyzing(false);
                    setAnalysisError(null);
                    setProgress(null);
                    updateTopSignals(filtered);
                    if (isPlanClient) {
                      setClientSignals(prev => {
                        const nonSideways = filtered.filter(r => !r.isSideways && r.signal !== 'no_entry' && r.signal !== 'neutral');
                        const map = new Map<string, AnalysisResult>();
                        prev.forEach(s => map.set(s.symbol, s));
                        nonSideways.forEach(s => map.set(s.symbol, s));
                        const combined = Array.from(map.values()).slice(-100);
                        localStorage.setItem(cxnSigKey, JSON.stringify(combined));
                        return combined;
                      });
                    }
                    // Same end-of-scan notification as the developer account:
                    // completion tone, then a "new opportunity" alert + success tone
                    // only when a strong signal (strong_buy/strong_sell) was found.
                    const strong = filtered.filter(r => r.signal === 'strong_buy' || r.signal === 'strong_sell');
                    const regular = filtered.filter(r => r.signal === 'buy' || r.signal === 'sell');
                    if (strong.length > 0) {
                      const alerted = strong.map(r => r.symbol).join(' · ');
                      setNewSignalAlert(lang === 'ar' ? `✅ تنبيه فرصة قوية جديدة — ${alerted}` : `✅ New strong trading opportunity detected! — ${alerted}`);
                      setTimeout(() => setNewSignalAlert(null), 8000);
                      try { playAudio('success'); } catch {}
                      setTimeout(() => {
                        try { playAudio('completion'); } catch {}
                      }, 1200);
                    } else if (regular.length > 0) {
                      const alerted = regular.slice(0, 3).map(r => r.symbol).join(' · ');
                      setNewSignalAlert(lang === 'ar' ? `✅ تنبيه فرصة تداول جديدة — ${alerted}` : `✅ New trading opportunity detected! — ${alerted}`);
                      setTimeout(() => setNewSignalAlert(null), 8000);
                      try { playAudio('success'); } catch {}
                      setTimeout(() => {
                        try { playAudio('completion'); } catch {}
                      }, 1200);
                    } else {
                      try { playAudio('completion'); } catch {}
                    }
                  }}
                  onError={(errMsg, allFailed) => {
                    // Partial failure must NOT wipe results that already arrived
                    // via onResult — otherwise the manual-results page renders
                    // blank (analysisResults === null) even though most symbols
                    // were analysed successfully. Only a total failure clears.
                    if (allFailed) setAnalysisResults(null);
                    setAnalysisError(errMsg || null);
                    setIsAnalyzing(false);
                    setProgress(null);
                    try { playAudio(allFailed ? 'fail' : 'completion'); } catch {}
                  }}
                  onCancel={() => {
                    setIsAnalyzing(false);
                    setProgress(null);
                  }}
                />
                <ConnectionStatus lang={lang} />
              </div>
            )}

            {effectivePage === 'manualResults' && (
              <div className="max-w-4xl mx-auto px-4 py-8">
                {isAnalyzing ? (
                  <div className="flex flex-col items-center justify-center p-8 space-y-8 min-h-[50vh]">
                    <div className="relative w-24 h-24">
                      <div className="absolute inset-0 border-b-2 border-primary rounded-full animate-spin" />
                      <div className="absolute inset-0 flex items-center justify-center text-primary">
                        <TrendingUp size={32} />
                      </div>
                    </div>
                    <div className="text-center space-y-2">
                      <h2 className="text-2xl font-bold text-brand-text">{t.analyzing}</h2>
                      {progress && (
                        <div className="text-primary font-black animate-pulse">
                          {progress.current} ({progress.index + 1}/{progress.total})
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => { stopManualAnalysis(); setIsAnalyzing(false); setProgress(null); }}
                      className="px-8 py-3 rounded-2xl border-2 border-red-500/60 bg-red-500/15 text-red-400 font-black text-lg hover:bg-red-500/25 transition-all"
                    >
                      {lang === 'ar' ? 'إيقاف التحليل' : 'Stop Analysis'}
                    </button>
                  </div>
                ) : analysisResults ? (
                  (() => {
                    // Manual-analysis display ONLY. Neutral / no-entry results are
                    // hidden from the user; they remain in state untouched for the
                    // radar, top signals, auto-trading and client dashboard.
                    // Only real entry signals (regular or strong) are shown — exactly
                    // as before, just without the non-tradeable rows.
                    const entrySignals = analysisResults.filter((r) =>
                      !r.isSideways && (
                        r.signal === SignalType.BUY ||
                        r.signal === SignalType.SELL ||
                        r.signal === SignalType.STRONG_BUY ||
                        r.signal === SignalType.STRONG_SELL
                      )
                    );

                    if (entrySignals.length === 0) {
                      return (
                        <>
                          <h2 className="text-2xl font-black text-brand-text mb-2 text-center">
                            {lang === 'ar' ? 'نتائج التحليل اليدوي' : 'Manual Analysis Results'}
                          </h2>
                          {analysisError && (
                            <div className="mb-6 p-4 bg-amber-500/10 border border-amber-500/30 rounded-lg">
                              <p className="text-amber-400 text-sm font-medium">{analysisError}</p>
                            </div>
                          )}
                          <div className="max-w-2xl mx-auto flex flex-col items-center justify-center p-12 text-center space-y-4 bg-brand-alt rounded-2xl border border-brand-text/5">
                            <Shield size={48} className="text-amber-500/50" />
                            <h3 className="text-lg font-black text-brand-text">
                              {lang === 'ar' ? 'لا توجد إشارات جديدة للتداول حالياً' : 'No new trading signals right now'}
                            </h3>
                            <p className="text-brand-muted text-sm leading-7 max-w-lg">
                              {lang === 'ar'
                                ? 'لم يعثر التحليل على أي فرصة دخول صالحة (شراء أو بيع) في هذه الفئة. الرموز المحايدة أو غير الصالحة للدخول لا تُعرض. يمكنك إعادة التحليل لاحقاً.'
                                : 'The analysis found no valid entry opportunity (buy or sell) in this category. Neutral and no-entry symbols are not shown. You can run the analysis again later.'}
                            </p>
                          </div>
                        </>
                      );
                    }

                    return (
                      <>
                        <h2 className="text-2xl font-black text-brand-text mb-2 text-center">
                          {lang === 'ar' ? 'نتائج التحليل اليدوي' : 'Manual Analysis Results'}
                        </h2>
                        {!entrySignals.some(r => r.signal === 'strong_buy' || r.signal === 'strong_sell') && (
                          <div className="bg-brand-alt border border-red-500/20 py-2 px-4 mb-6 text-center rounded-xl">
                            <span className="text-red-500 text-[10px] font-black uppercase tracking-widest">
                              {lang === 'ar' ? 'لا توجد إشارات قوية حالياً' : 'No strong signals currently'}
                            </span>
                          </div>
                        )}
                        {analysisError && (
                          <div className="mb-6 p-4 bg-amber-500/10 border border-amber-500/30 rounded-lg">
                            <p className="text-amber-400 text-sm font-medium">{analysisError}</p>
                          </div>
                        )}
                        <AnalysisResultView
                          results={entrySignals}
                          lang={lang}
                          settings={settings}
                          onDetail={(r) => { setAnalysisResults(null); setDetailResult(r); }}
                          onTrade={(sym) => { try { sessionStorage.setItem('joseph_session_ui', JSON.stringify({ symbol: sym })); } catch {} navigateTo('trade'); }}
                          onRemove={removeAnalysisResult}
                          onClearAll={handleClearAnalysisResults}
                        />
                      </>
                    );
                  })()
                ) : null}
              </div>
            )}
          </motion.div>
        )}

        {/* Subscription Banner - developer main page */}
        {!analysisResults && !isAnalyzing && effectivePage === 'main' && !!needsApiKey && isDeveloperSession() && activeSubscription && (() => {
          const daysLeft = Math.ceil((new Date(activeSubscription.expiryDate).getTime() - Date.now()) / (1000 * 60 * 60 * 24));
          return (
            <div className="max-w-4xl mx-auto px-4 mt-4">
              <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-2xl p-4 flex items-center justify-between">
                <div>
                  <span className="text-sm font-bold text-emerald-400">{activeSubscription.label} Plan Active</span>
                  <span className="text-xs text-slate-500 mr-3">{daysLeft} days remaining</span>
                </div>
                <button
                  onClick={() => { localStorage.removeItem('active_subscription'); setActiveSubscription(null); }}
                  className="text-[10px] text-red-400 hover:text-red-300 underline"
                >
                  Cancel
                </button>
              </div>
            </div>
          );
        })()}

        {/* Top Signals - developer main page - always visible */}
        {effectivePage === 'main' && isDeveloperSession() && !isAnalyzing && (
          <div className="max-w-7xl mx-auto px-4">
            <TopSignals 
              signals={topSignals} onRemove={removeSignal} 
              onSelect={handleSelectSignal} onDetail={setDetailResult} onClearAll={handleClearAll}
              lang={lang} 
              onTrade={(sym) => { try { sessionStorage.setItem('joseph_session_ui', JSON.stringify({ symbol: sym })); } catch {} navigateTo('trade'); }}
            />
            <div className="w-full bg-[#D1FAE5]/40 backdrop-blur-xl rounded-full h-3 border border-[#D1FAE5]/60 shadow-[0_0_25px_rgba(209,250,229,0.3)]" />
          </div>
        )}

        {/* Ads for all users */}
        <AdSlot position="inline" lang={lang} />
        <AdSlot position="between" lang={lang} />
        <AdSlot position="popup" lang={lang} />

        {/* CLIENT DASHBOARD - shows for non-developers on main page */}
        {!isDeveloperSession() && !analysisResults && !isAnalyzing && effectivePage === 'main' && (
          <div className="max-w-7xl mx-auto px-4">
            <AdSlot position="header" lang={lang} />
            <ClientDashboard
              results={isPlanClient ? clientSignals : topSignals}
              lang={lang}
              hasActivePlan={hasActivePlan}
              onDetail={setClientDetailResult}
              showPlanActions={showPlanControls}
              freeModeChosen={freeModeChosen}
              onActivatePaidPlan={activatePaidPlan}
              autoAnalysisOn={autoSettings.isEnabled}
              onOpenMyPlan={openMyPlan}
              onNavigateManual={() => navigateTo('manualAnalysis')}
              onNavigateRadar={() => navigateTo('radar')}
              onToggleAutoAnalysis={() => { initAudio(); toggleAutoAnalysisManually(); }}
              onTrade={(sym) => { try { sessionStorage.setItem('joseph_session_ui', JSON.stringify({ symbol: sym })); } catch {} navigateTo('trade'); }}
              onRemove={removeClientSignal}
              onClearAll={handleClearClientSignals}
            />
          </div>
        )}

        {/* Loading view - separate, no overlap with form. On the dedicated
            manualResults page the same progress UI is rendered inline instead. */}
        {isAnalyzing && effectivePage !== 'manualResults' && (
          <div className="flex flex-col items-center justify-center p-8 space-y-8 min-h-[60vh]">
            <div className="relative w-24 h-24">
              <div className="absolute inset-0 border-b-2 border-primary rounded-full animate-spin" />
              <div className="absolute inset-0 flex items-center justify-center text-primary">
                <TrendingUp size={32} />
              </div>
            </div>
            <div className="text-center space-y-2">
              <h2 className="text-2xl font-bold text-brand-text">{t.analyzing}</h2>
              {progress && (
                <div className="text-primary font-black animate-pulse">
                  {progress.current} ({progress.index + 1}/{progress.total})
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => { stopManualAnalysis(); setIsAnalyzing(false); setProgress(null); }}
              className="px-8 py-3 rounded-2xl border-2 border-red-500/60 bg-red-500/15 text-red-400 font-black text-lg hover:bg-red-500/25 transition-all"
            >
              {lang === 'ar' ? 'إيقاف التحليل' : 'Stop Analysis'}
            </button>
          </div>
        )}

        {/* Results - main page (developer / auto-analysis results). Manual analysis
            results render on their own dedicated `manualResults` page instead. */}
        {analysisResults && !isAnalyzing && effectivePage === 'main' && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
            {analysisError && (
              <div className="max-w-4xl mx-auto mb-6 p-4 bg-amber-500/10 border border-amber-500/30 rounded-lg">
                <p className="text-amber-400 text-sm font-medium">{analysisError}</p>
                <button onClick={() => { setAnalysisResults(null); setAnalysisError(null); }} className="mt-2 text-xs text-amber-400 hover:text-amber-300 underline">
                  {lang === 'ar' ? '\u062a\u0639\u064a\u062f \u0644\u0644\u0645\u062d\u0627\u0648\u0644 \u0645\u0631\u0629 \u0623\u062e\u0631\u0649' : 'Try again'}
                </button>
              </div>
            )}
            <AnalysisResultView results={analysisResults} lang={lang} settings={settings} onDetail={setDetailResult} onTrade={(sym) => { try { sessionStorage.setItem('joseph_session_ui', JSON.stringify({ symbol: sym })); } catch {} navigateTo('trade'); }} />
          </motion.div>
        )}

        {/* Floating back button - always visible on all pages */}
        {(effectivePage !== 'main' || detailResult || analysisResults) && (
          <button
            onClick={() => { if (detailResult) { setDetailResult(null); } else if (analysisResults) { setAnalysisResults(null); setAnalysisError(null); } goBack(); }}
            className="fixed bottom-6 right-6 z-[90] flex items-center gap-3 bg-[#F59E0B] hover:bg-[#d97706] transition-all rounded-2xl px-5 py-4 shadow-2xl shadow-[#F59E0B]/30 active:scale-95 group"
          >
            <ArrowLeft size={22} className="text-black group-hover:-translate-x-1 transition-transform" />
            <span className="text-sm font-black text-black">{lang === 'ar' ? '\u0639\u0648\u062f\u0629 \u0644\u0644\u062e\u0644\u0641' : 'Go back'}</span>
          </button>
        )}
      </main>

      {/* Footer ads with green bar - from Ads Manager */}
      <AdSlot position="footer" lang={lang} />

      <footer className="py-8 border-t border-white/5 bg-brand-alt/30">
        <div className="max-w-7xl mx-auto px-4 flex flex-col md:flex-row justify-between items-center gap-4 text-slate-500 text-[10px] font-black uppercase tracking-widest">
          <p>┬⌐ {new Date().getFullYear()} Joseph.Trading. {t.allRightsReserved}.</p>
          <div className="flex gap-6">
            <a href="#" className="hover:text-primary transition-colors">{t.privacyPolicy}</a>
            <a href="#" className="hover:text-primary transition-colors">{t.termsOfUse}</a>
          </div>
        </div>
      </footer>
      {/* Deployment control: `off` closes the site to clients. The developer
          bypasses it (isDeploymentDeveloper) and the gate hides automatically. */}
      <DeploymentGate
        open={!deploymentSiteOpen && !authModalOpen}
        lang={lang}
        onDeveloperLogin={() => openAuthModal(lang === 'ar'
          ? 'سجّل الدخول بحساب المطور للوصول إلى الموقع أثناء إيقافه.'
          : 'Sign in with the developer account to reach the site while it is closed.')}
      />

    </div>
  );
}




