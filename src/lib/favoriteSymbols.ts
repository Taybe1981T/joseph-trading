import { clientScopeKey, currentUserEmail } from './clientScope';
import { isDeveloperEmail } from './clientIds';
import { detectSymbolCategory } from './customSymbols';

/**
 * One favorites list for manual AND automatic analysis, shared by the computer
 * and the phone.
 *
 * Storage follows the same rule as custom symbols: the developer keeps a single
 * global key so the two developer devices stay in sync, while every client gets
 * an email-scoped key so no account can see another account's favorites.
 */
export const FAVORITE_CATEGORY_ID = 'favorites';
export const FAVORITES_KEY = 'finalyze_favorite_symbols';
export const FAVORITE_EVENT = 'favorite-symbols-changed';
const LEGACY_MOBILE_FAVORITES_KEY = 'mobile_favorites';

/** Same account rule as custom symbols: direct email, session email, then the stored phone user. */
function scopeEmail(email?: string | null): string {
  const direct = String(email || currentUserEmail() || '').toLowerCase().trim();
  if (direct) return direct;
  try {
    const raw = JSON.parse(localStorage.getItem('finalyze_user') || '{}');
    return String(raw?.email || '').toLowerCase().trim();
  } catch { return ''; }
}

function isDevScope(email?: string | null): boolean {
  const e = scopeEmail(email);
  try { if (localStorage.getItem('finalyze_developer_session') === 'true') return true; } catch {}
  return isDeveloperEmail(e);
}

export function favoriteStorageKey(email?: string | null): string {
  const e = scopeEmail(email);
  return isDevScope(email) ? FAVORITES_KEY : clientScopeKey(e, 'favorite_symbols');
}

function normalize(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  return [...new Set(list.map((s) => String(s || '').toUpperCase().trim()).filter(Boolean))];
}

export function readFavoriteSymbols(email?: string | null): string[] {
  try {
    const key = favoriteStorageKey(email);
    const raw = localStorage.getItem(key);
    if (raw !== null) return normalize(JSON.parse(raw));
    // One-time migration of the phone's old global favorites. Only the
    // developer may inherit it — a client must never receive another
    // account's list through a shared browser key.
    if (isDevScope(email)) {
      const legacy = localStorage.getItem(LEGACY_MOBILE_FAVORITES_KEY);
      if (legacy !== null) {
        const migrated = normalize(JSON.parse(legacy));
        localStorage.setItem(key, JSON.stringify(migrated));
        return migrated;
      }
    }
  } catch {}
  return [];
}

export function writeFavoriteSymbols(list: string[], email?: string | null): string[] {
  const next = normalize(list);
  try { localStorage.setItem(favoriteStorageKey(email), JSON.stringify(next)); } catch {}
  if (typeof window !== 'undefined') {
    try { window.dispatchEvent(new CustomEvent(FAVORITE_EVENT)); } catch {}
  }
  return next;
}

export function toggleFavoriteSymbol(sym: string, email?: string | null): string[] {
  const s = String(sym || '').toUpperCase().trim();
  if (!s) return readFavoriteSymbols(email);
  const cur = readFavoriteSymbols(email);
  return writeFavoriteSymbols(cur.includes(s) ? cur.filter((x) => x !== s) : [...cur, s], email);
}

export function isFavoriteSymbol(sym: string, email?: string | null): boolean {
  return readFavoriteSymbols(email).includes(String(sym || '').toUpperCase().trim());
}

/** Which real market a favorite belongs to, so radar jobs keep market hours. */
export function favoriteCategory(sym: string): string {
  const cat = String(detectSymbolCategory(sym) || '').toLowerCase();
  return ['forex', 'crypto', 'stocks', 'metals'].includes(cat) ? cat : 'stocks';
}
