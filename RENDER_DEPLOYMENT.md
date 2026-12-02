# Render deployment (Free plan)

The developer panel (**Settings → Deployment Mode (Dev)**) controls the live
deployment. Data source of truth:

```
shared_settings/deployment_mode
{ mode: 'vercel' | 'local' | 'render' | 'off', renderUrl, updatedAt, updatedBy }
```

The document is public-read / developer-write (same rules as `dev_sync`), so
clients receive mode changes instantly on desktop and phone.

## Modes

| Mode     | Browsing (clients) | Analysis (clients) | Trading (clients) |
|----------|--------------------|--------------------|-------------------|
| `vercel` | yes                | yes                | yes               |
| `render` | yes                | yes                | yes               |
| `local`  | yes                | **paused**         | **paused**        |
| `off`    | **blocked**        | **blocked**        | **blocked**       |

The developer account (verified developer email) bypasses every mode.

## 1. First Render deploy

1. Render Dashboard → **New → Blueprint** (or **New → Web Service**) and point
   it at this repository. `render.yaml` supplies the build/start commands.
2. Wait for the first deploy and copy the public URL
   (`https://<service>.onrender.com`).
3. Firebase Console → **Authentication → Settings → Authorized domains** → add
   the same `*.onrender.com` host. Google sign-in fails without it.
4. Render → **Environment**:
   - `RENDER_APP_URL=https://<service>.onrender.com`
   - `RENDER_DEPLOY_HOOK_URL=<hook from Settings → Deploy Hook>`
   - `VERCEL_DEPLOY_HOOK_URL=<existing Vercel hook>`
   - the same AI keys / `GITHUB_PAT` used on Vercel
   - every other env var currently set on Vercel (`FINNHUB_API_KEY`,
     `TWELVE_DATA_API_KEY`, `EMAIL_USER`, `EMAIL_APP_PASSWORD`, `AI_POOL_SECRET`,
     …). Most AI keys live in the Firestore key pool, so analysis still works
     without them, but market-data keys do not.
5. Open the app on Render as the developer → **Settings → Deployment Mode (Dev)**:
   save the Render URL and tap **Render** to make it the active deployment.

## 2. Continuous wake (Render Free sleeps after 15 min)

Two independent pulses:

- **In-app** — while the developer has the app open, `startInAppRenderWake()`
  pings `/api/health` every 10 minutes.
- **GitHub Actions** — `.github/workflows/render-keepalive.yml` pings every
  10 minutes. Add the repository secret `RENDER_APP_URL` to enable it.

The dev panel also has **Wake Render now** for an immediate pulse.

## 3. Firebase auth proxy

`src/lib/firebase.ts` uses the current host as `authDomain` on production
domains. Vercel proxies `/__/auth/*` and `/__/firebase/*` via `vercel.json`;
Render has no rewrites, so `server.ts` proxies the same paths to the Firebase
Hosting origin. If Firebase auth fails only on Render, check that the proxy
routes answer (Network tab → `__/auth/iframe`).

## 4. Caveats

- Render Free has an ephemeral disk: no local files survive a restart. All real
  data lives in Firestore / localStorage on the client.
- Render Free blocks outbound SMTP (25/465/587). `/api/send-verification`
  (developer-only, unused by the UI) will not send from Render. IMAP
  (`imap.gmail.com:993`) is allowed, so Binance mail checks work.
- A new origin means a new localStorage bucket: favorites/custom symbols/local
  settings start empty on the `*.onrender.com` host. Firebase accounts, trades
  and saved plans are unaffected.
