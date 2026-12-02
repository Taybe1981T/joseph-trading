import express from "express";
import { createServer as createViteServer } from "vite";
import path from "path";
import dotenv from "dotenv";
import fs from "fs";
import apiApp from "./api/server.ts";

dotenv.config();

// Firebase serves its OAuth helper from `<project>.firebaseapp.com`. That host
// is unreachable on some networks, so Vercel rewrites `/__/auth/*` and
// `/__/firebase/*` to it (see vercel.json). Render has no rewrites, so this
// server proxies the same paths to the same Firebase Hosting origin.
const FIREBASE_AUTH_HOST =
  process.env.FIREBASE_AUTH_PROXY_TARGET || "https://trading-made-easy-e8450.firebaseapp.com";
const FIREBASE_PROXY_PATHS = ["/__/auth", "/__/firebase"];
const HOP_BY_HOP = new Set([
  "connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
  "te", "trailer", "transfer-encoding", "upgrade", "content-encoding",
  "content-length",
]);

async function startServer() {
  const app = express();
  // Render (and every PaaS) injects PORT. Local development keeps 3000.
  const PORT = Number(process.env.PORT) || 3000;

  // Global request logger
  app.use((req, res, next) => {
    console.log(`[Request] ${req.method} ${req.url}`);
    next();
  });

  // ── Firebase auth/helper proxy (must run BEFORE body parsing) ─────────────
  // express.raw keeps the original bytes so POST bodies reach Firebase intact.
  app.use(FIREBASE_PROXY_PATHS, express.raw({ type: () => true, limit: "2mb" }));
  app.use(FIREBASE_PROXY_PATHS, async (req, res) => {
    const target = `${FIREBASE_AUTH_HOST}${req.originalUrl}`;
    const headers: Record<string, string> = {};
    for (const key of ["accept", "accept-language", "content-type", "cookie", "user-agent", "origin", "referer", "x-client-version", "x-firebase-locale"]) {
      const value = req.headers[key];
      if (typeof value === "string" && value) {
        // Keep the upstream Host header pointing at Firebase.
        headers[key] = key === "origin" || key === "referer"
          ? String(value).replace(`https://${req.headers.host}`, `https://${new URL(FIREBASE_AUTH_HOST).host}`)
          : value;
      }
    }
    headers.host = new URL(FIREBASE_AUTH_HOST).host;
    const body = req.method === "GET" || req.method === "HEAD"
      ? undefined
      : (Buffer.isBuffer(req.body) && req.body.length ? req.body : undefined);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25_000);
    try {
      const upstream = await fetch(target, {
        method: req.method,
        headers,
        body,
        redirect: "manual",
        signal: controller.signal,
      });
      res.status(upstream.status);
      upstream.headers.forEach((value, key) => {
        if (HOP_BY_HOP.has(key.toLowerCase())) return;
        if (key.toLowerCase() === "location") {
          // Redirects from Firebase must stay on OUR origin, otherwise the
          // browser leaves for the blocked host and sign-in dies again.
          const local = `https://${req.headers.host}`;
          res.setHeader("location", value
            .replace(FIREBASE_AUTH_HOST, local)
            .replace(`https://${new URL(FIREBASE_AUTH_HOST).host}`, local));
          return;
        }
        res.setHeader(key, value);
      });
      const buf = Buffer.from(await upstream.arrayBuffer());
      res.send(buf);
    } catch (e: any) {
      res.status(502).send(`Firebase proxy unavailable: ${e?.message || "error"}`);
    } finally {
      clearTimeout(timer);
    }
  });

  app.use(express.json());
  console.log("[Server] Initializing Finalyze Engine...");

  // Mount API endpoints from api/server.ts (the same file Vercel serves via the
  // /api/(.*) rewrite). api/index.ts was an older, partial copy without
  // /api/quote or /api/quotes — the live-price routes the UI depends on.
  app.use(apiApp);

  // API Route: Health check (also used by the keep-alive pings)
  app.get("/api/health", (req, res) => {
    res.setHeader("Cache-Control", "no-store, max-age=0");
    res.json({ status: "ok", version: "4.0-Institutional", ts: Date.now() });
  });

  const distPath = path.resolve(process.cwd(), "dist");
  const isProd = process.env.NODE_ENV === "production";

  if (isProd && fs.existsSync(distPath)) {
    console.log("[Server] Production mode: Serving static files from /dist");
    app.use(express.static(distPath, { etag: false })); // Disable Etag to force refresh
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  } else {
    console.log("[Server] Development mode: Starting Vite middleware");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`🚀 Finalyze AI is LIVE at: http://localhost:${PORT}`);
  });
}

startServer().catch(err => {
  console.error("Critical Server Crash:", err);
  process.exit(1);
});
