import { doc, onSnapshot, setDoc } from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { isDeveloperEmail } from '../lib/clientIds';

/**
 * Developer deployment control.
 *
 * One public-read / developer-write document is the source of truth for the
 * whole app:
 *   shared_settings/deployment_mode
 *
 * Modes are mutually exclusive because the document stores exactly one value:
 *   vercel  → production on Vercel
 *   local   → live hosts stay browsable, but clients cannot analyse or trade
 *   render  → production on Render
 *   off     → the site is closed to clients (the developer still gets in)
 *
 * Clients only READ this document. The developer's settings panel writes it.
 * localStorage is a fast offline cache so the guards can answer synchronously.
 */

export type DeploymentMode = 'vercel' | 'local' | 'render' | 'off';
export type DeploymentFeature = 'browse' | 'analysis' | 'trading';

export const DEPLOYMENT_MODE_DOC = 'deployment_mode';
export const DEPLOYMENT_MODE_EVENT = 'finalyze:deployment-mode';
const CACHE_KEY = 'finalyze_deployment_state';
const RENDER_PING_INTERVAL_MS = 10 * 60 * 1000;

export interface DeploymentState {
  mode: DeploymentMode;
  renderUrl: string;
  updatedAt: number;
  updatedBy: string;
}

const DEFAULT_STATE: DeploymentState = {
  mode: 'vercel',
  renderUrl: '',
  updatedAt: 0,
  updatedBy: '',
};

export class DeploymentBlockedError extends Error {
  readonly code = 'DEPLOYMENT_BLOCKED';
  readonly feature: DeploymentFeature;
  constructor(feature: DeploymentFeature, message: string) {
    super(message);
    this.name = 'DeploymentBlockedError';
    this.feature = feature;
  }
}

function normalizeMode(value: unknown): DeploymentMode {
  const mode = String(value || '').toLowerCase().trim();
  return mode === 'local' || mode === 'render' || mode === 'off' || mode === 'vercel'
    ? mode
    : 'vercel';
}

function normalizeUrl(value: unknown): string {
  return String(value || '').trim().replace(/\/+$/, '');
}

/** Best-effort current account email, including the cached developer session. */
export function deploymentSessionEmail(): string {
  try {
    const live = String(auth.currentUser?.email || '').toLowerCase().trim();
    if (live) return live;
  } catch {}
  for (const key of ['finalyze_user', 'finalyze_auth_user']) {
    try {
      const raw = localStorage.getItem(key);
      const email = String(raw ? JSON.parse(raw)?.email || '' : '').toLowerCase().trim();
      if (email) return email;
    } catch {}
  }
  return '';
}

/** Developer bypass used by every client-side deployment guard. */
export function isDeploymentDeveloper(): boolean {
  if (isDeveloperEmail(deploymentSessionEmail())) return true;
  try { return localStorage.getItem('finalyze_developer_session') === 'true'; } catch { return false; }
}

export function readDeploymentState(): DeploymentState {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (raw) {
      const parsed: any = JSON.parse(raw);
      return {
        mode: normalizeMode(parsed?.mode),
        renderUrl: normalizeUrl(parsed?.renderUrl),
        updatedAt: Number(parsed?.updatedAt || 0) || 0,
        updatedBy: String(parsed?.updatedBy || ''),
      };
    }
  } catch {}
  return { ...DEFAULT_STATE };
}

function saveCachedState(next: DeploymentState): DeploymentState {
  const state: DeploymentState = {
    mode: normalizeMode(next.mode),
    renderUrl: normalizeUrl(next.renderUrl),
    updatedAt: Number(next.updatedAt || 0) || 0,
    updatedBy: String(next.updatedBy || ''),
  };
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(state)); } catch {}
  try {
    window.dispatchEvent(new CustomEvent(DEPLOYMENT_MODE_EVENT, { detail: { ...state } }));
  } catch {}
  return state;
}

/**
 * Live subscription for every device (client or developer). Firestore rules
 * allow `get` on shared_settings, so this works before/without a developer
 * session. A missing document means "normal Vercel production".
 */
export function startDeploymentModeSync(): () => void {
  let stopped = false;
  let unsubscribe: (() => void) | null = null;
  try {
    unsubscribe = onSnapshot(
      doc(db, 'shared_settings', DEPLOYMENT_MODE_DOC),
      (snap) => {
        if (stopped) return;
        // A deleted document means "normal Vercel production". Without this,
        // a device that cached `local`/`off` would stay blocked forever.
        if (!snap.exists()) { saveCachedState(DEFAULT_STATE); return; }
        const data: any = snap.data() || {};
        saveCachedState({
          mode: normalizeMode(data.mode),
          renderUrl: normalizeUrl(data.renderUrl),
          updatedAt: Number(data.updatedAt || 0) || 0,
          updatedBy: String(data.updatedBy || ''),
        });
      },
      (err) => console.warn('[deployment] listener unavailable:', err),
    );
  } catch (e) {
    console.warn('[deployment] could not start listener:', e);
  }
  return () => {
    stopped = true;
    try { unsubscribe?.(); } catch {}
  };
}

function requireDeveloperWrite(): string {
  const email = deploymentSessionEmail();
  if (!isDeveloperEmail(email)) throw new Error('developer_only');
  if (!auth.currentUser) throw new Error('sign_in_required');
  return email;
}

async function writeDeploymentDoc(patch: Record<string, unknown>): Promise<void> {
  const email = requireDeveloperWrite();
  await setDoc(
    doc(db, 'shared_settings', DEPLOYMENT_MODE_DOC),
    { ...patch, updatedAt: Date.now(), updatedBy: email },
    { merge: true },
  );
  const current = readDeploymentState();
  saveCachedState({
    ...current,
    ...('mode' in patch ? { mode: normalizeMode(patch.mode) } : {}),
    ...('renderUrl' in patch ? { renderUrl: normalizeUrl(patch.renderUrl) } : {}),
    updatedAt: Date.now(),
    updatedBy: email,
  });
}

/** Activates one mode exclusively (the document holds a single `mode`). */
export async function setDeploymentMode(mode: DeploymentMode): Promise<void> {
  await writeDeploymentDoc({ mode: normalizeMode(mode) });
}

export async function saveDeploymentRenderUrl(renderUrl: string): Promise<void> {
  await writeDeploymentDoc({ renderUrl: normalizeUrl(renderUrl) });
}

/** Synchronous guard used by analysis, trading and the global engines. */
export function deploymentFeatureAllowed(feature: DeploymentFeature): boolean {
  if (isDeploymentDeveloper()) return true;
  const mode = readDeploymentState().mode;
  if (feature === 'browse') return mode !== 'off';
  return mode !== 'off' && mode !== 'local';
}

export function deploymentBlockedMessage(feature: DeploymentFeature, lang?: string): string {
  const isAr = (lang || '').toLowerCase().startsWith('ar')
    || (() => { try { return localStorage.getItem('language') === 'ar'; } catch { return false; } })();
  const mode = readDeploymentState().mode;
  if (mode === 'off') {
    return isAr
      ? 'الموقع متوقف مؤقتاً. يرجى المحاولة لاحقاً.'
      : 'The site is temporarily unavailable. Please try again later.';
  }
  if (feature === 'analysis') {
    return isAr
      ? 'الوضع المحلي مفعّل: التحليل متوقف مؤقتاً للعملاء. التصفح متاح.'
      : 'Local mode is active: analysis is temporarily paused for clients. Browsing stays available.';
  }
  if (feature === 'trading') {
    return isAr
      ? 'الوضع المحلي مفعّل: التداول متوقف مؤقتاً للعملاء. التصفح متاح.'
      : 'Local mode is active: trading is temporarily paused for clients. Browsing stays available.';
  }
  return isAr
    ? 'هذا القسم غير متاح مؤقتاً للعملاء.'
    : 'This section is temporarily unavailable for clients.';
}

export function assertDeploymentAllowed(feature: DeploymentFeature, lang?: string): void {
  if (deploymentFeatureAllowed(feature)) return;
  throw new DeploymentBlockedError(feature, deploymentBlockedMessage(feature, lang));
}

export function isDeploymentBlockedError(error: unknown): error is DeploymentBlockedError {
  return !!error && (error as any)?.code === 'DEPLOYMENT_BLOCKED';
}

// ── Developer deployment endpoints ──────────────────────────────────────────

export interface DeploymentStatus {
  vercelHook: boolean;
  renderHook: boolean;
  renderUrl: string;
}

async function authHeaders(): Promise<Record<string, string>> {
  const token = await auth.currentUser?.getIdToken().catch(() => '');
  if (!token) throw new Error('sign_in_required');
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
}

export async function fetchDeploymentStatus(): Promise<DeploymentStatus> {
  const resp = await fetch('/api/deployment/status', { headers: await authHeaders() });
  if (!resp.ok) throw new Error(`status_${resp.status}`);
  const data: any = await resp.json().catch(() => ({}));
  return {
    vercelHook: !!data?.vercelHook,
    renderHook: !!data?.renderHook,
    renderUrl: normalizeUrl(data?.renderUrl),
  };
}

export async function triggerDeployment(provider: 'vercel' | 'render'): Promise<{ ok: boolean; status: number }> {
  const resp = await fetch('/api/deployment/deploy', {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify({ provider }),
  });
  const data: any = await resp.json().catch(() => ({}));
  return { ok: resp.ok && data?.ok !== false, status: resp.status };
}

export async function wakeRender(renderUrl?: string): Promise<{ ok: boolean; status: number }> {
  const resp = await fetch('/api/deployment/render-wake', {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify({ url: normalizeUrl(renderUrl) }),
  });
  const data: any = await resp.json().catch(() => ({}));
  return { ok: resp.ok && data?.ok !== false, status: resp.status };
}

/** The Render public origin, from the saved doc or the current page. */
export function currentRenderOrigin(): string {
  const saved = readDeploymentState().renderUrl;
  if (saved) return saved;
  try {
    if (/\.onrender\.com$/i.test(window.location.hostname)) return window.location.origin;
  } catch {}
  return '';
}

/**
 * In-app continuous wake. Runs only for a signed-in developer while Render is
 * the active mode, once at startup/visibility and then every 10 minutes.
 * The GitHub Actions workflow provides the same pulse when the app is closed.
 */
export function startInAppRenderWake(): () => void {
  let stopped = false;
  let lastPing = 0;

  const ping = async (force = false) => {
    if (stopped || !isDeploymentDeveloper()) return;
    const state = readDeploymentState();
    if (state.mode !== 'render') return;
    const origin = currentRenderOrigin();
    if (!origin) return;
    const now = Date.now();
    if (!force && now - lastPing < RENDER_PING_INTERVAL_MS - 30_000) return;
    lastPing = now;
    try {
      await fetch(`${origin}/api/health?keepalive=${now}`, {
        method: 'GET',
        mode: 'no-cors',
        cache: 'no-store',
        keepalive: true,
      });
    } catch {}
  };

  const timer = setInterval(() => { void ping(false); }, RENDER_PING_INTERVAL_MS);
  const onVisible = () => {
    if (document.visibilityState === 'visible') void ping(false);
  };
  try { document.addEventListener('visibilitychange', onVisible); } catch {}
  void ping(true);

  return () => {
    stopped = true;
    clearInterval(timer);
    try { document.removeEventListener('visibilitychange', onVisible); } catch {}
  };
}
