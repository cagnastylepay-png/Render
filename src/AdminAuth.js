"use strict";

const { createHash, createHmac, randomBytes, timingSafeEqual } = require("node:crypto");

const COOKIE_NAME = "ljrpc_admin";
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_ATTEMPTS = 10;

function digest(value) {
  return createHash("sha256").update(String(value)).digest();
}

function constantTimeEqual(left, right) {
  const a = Buffer.isBuffer(left) ? left : Buffer.from(String(left));
  const b = Buffer.isBuffer(right) ? right : Buffer.from(String(right));
  return a.length === b.length && timingSafeEqual(a, b);
}

function securityHeaders(extra = {}) {
  return {
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "same-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    ...extra
  };
}

function createAdminAuth({ password = process.env.SECRET_MDP || "", now = Date.now } = {}) {
  const expectedPassword = digest(password);
  const signingKey = createHash("sha256").update("ljrpc-admin-v2\0").update(expectedPassword).digest();
  const attempts = new Map();

  function sign(value) {
    return createHmac("sha256", signingKey).update(value).digest("base64url");
  }

  function sameOrigin(req) {
    const header = req.headers.origin;
    if (!header) return false;
    try {
      const origin = new URL(header);
      const forwarded = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim();
      const protocol = forwarded || (req.socket.encrypted ? "https" : "http");
      return origin.protocol === protocol + ":" && origin.host === req.headers.host;
    } catch {
      return false;
    }
  }

  function authenticated(req) {
    if (!password) return false;
    const cookie = String(req.headers.cookie || "")
      .split(";")
      .map(value => value.trim())
      .find(value => value.startsWith(COOKIE_NAME + "="));
    const token = cookie?.slice(COOKIE_NAME.length + 1) || "";
    const match = /^(\d{13})\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/.exec(token);
    if (!match) return false;
    const expiresAt = Number(match[1]);
    const current = now();
    if (!Number.isSafeInteger(expiresAt) || expiresAt <= current || expiresAt > current + SESSION_TTL_MS) return false;
    return constantTimeEqual(match[3], sign(match[1] + "." + match[2]));
  }

  function clientAddress(req) {
    return String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "unknown")
      .split(",")
      .at(-1)
      .trim();
  }

  function pruneAttempts(current) {
    for (const [key, value] of attempts) {
      if (value.resetAt <= current) attempts.delete(key);
    }
  }

  function renderLogin(res, status, message = "") {
    const nonce = randomBytes(16).toString("base64");
    res.writeHead(status, securityHeaders({
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": `default-src 'none'; style-src 'nonce-${nonce}'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`
    }));
    const safeMessage = String(message).replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[char]);
    res.end(`<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>LJRPC - Connexion</title><style nonce="${nonce}">:root{color-scheme:dark}*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#070a12;color:#f5f7ff;font:16px system-ui}.card{width:min(92vw,390px);padding:32px;border:1px solid #27304a;border-radius:20px;background:#101522;box-shadow:0 24px 80px #0008}h1{margin:0 0 8px}p{color:#9eabc7}label{display:block;margin-top:24px}input,button{width:100%;margin-top:8px;padding:13px;border-radius:10px;border:1px solid #394563;font:inherit}input{background:#090d17;color:white}button{background:#7c5cff;color:white;font-weight:700;cursor:pointer}.message{min-height:1.5em;color:#ffadad}</style></head><body><main class="card"><h1>LJRPC</h1><p>Administration priv�e du relais.</p><form method="post" action="/admin/login"><label for="password">Mot de passe</label><input id="password" name="password" type="password" maxlength="1024" autocomplete="current-password" required><button type="submit">Se connecter</button></form><p class="message" role="status">${safeMessage}</p></main></body></html>`);
  }

  function handleLogin(req, res) {
    if (!sameOrigin(req) || !/^application\/x-www-form-urlencoded(?:;|$)/i.test(req.headers["content-type"] || "")) {
      renderLogin(res, 403, "Requ�te refus�e.");
      req.resume();
      return;
    }
    const current = now();
    pruneAttempts(current);
    const key = clientAddress(req);
    const record = attempts.get(key) || { count: 0, resetAt: current + 60_000 };
    if (record.count >= MAX_ATTEMPTS || (!attempts.has(key) && attempts.size >= 10_000)) {
      res.setHeader("Retry-After", "60");
      renderLogin(res, 429, "Trop de tentatives. R�essaie dans une minute.");
      req.resume();
      return;
    }
    record.count += 1;
    attempts.set(key, record);

    let body = "";
    let size = 0;
    let rejected = false;
    req.on("data", chunk => {
      size += chunk.length;
      if (size > 4096) {
        rejected = true;
        return;
      }
      body += chunk.toString("utf8");
    });
    req.on("end", () => {
      if (rejected) {
        renderLogin(res, 413, "Requ�te trop longue.");
        return;
      }
      const supplied = new URLSearchParams(body).get("password") || "";
      if (!constantTimeEqual(digest(supplied), expectedPassword)) {
        renderLogin(res, 401, "Mot de passe incorrect.");
        return;
      }
      attempts.delete(key);
      const unsigned = String(now() + SESSION_TTL_MS) + "." + randomBytes(16).toString("base64url");
      const secure = req.socket.encrypted || String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim() === "https";
      res.writeHead(303, securityHeaders({
        Location: "/admin",
        "Set-Cookie": `${COOKIE_NAME}=${unsigned}.${sign(unsigned)}; Path=/admin; HttpOnly; SameSite=Strict; Max-Age=${SESSION_TTL_MS / 1000}${secure ? "; Secure" : ""}`
      }));
      res.end();
    });
  }

  function handle(req, res) {
    const route = new URL(req.url || "/", "http://local").pathname;
    if (!route.startsWith("/admin")) return false;
    if (!password) {
      renderLogin(res, 503, "SECRET_MDP doit �tre configur� sur Render.");
      return true;
    }
    if (route === "/admin/login" && req.method === "POST") {
      handleLogin(req, res);
      return true;
    }
    if (route === "/admin/logout" && req.method === "POST") {
      if (!authenticated(req) || !sameOrigin(req)) {
        renderLogin(res, 403, "Requ�te refus�e.");
        return true;
      }
      res.writeHead(303, securityHeaders({
        Location: "/admin",
        "Set-Cookie": `${COOKIE_NAME}=; Path=/admin; HttpOnly; SameSite=Strict; Max-Age=0`
      }));
      res.end();
      return true;
    }
    if (!authenticated(req)) {
      renderLogin(res, req.method === "GET" || req.method === "HEAD" ? 200 : 401);
      return true;
    }
    return false;
  }

  return { authenticated, configured: Boolean(password), handle, sameOrigin };
}

module.exports = { createAdminAuth, securityHeaders };

