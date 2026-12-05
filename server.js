"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { createAdminAuth, securityHeaders } = require("./src/AdminAuth");
const { createRelay } = require("./src/Relay");

const PUBLIC_DIR = path.join(__dirname, "public");
const ASSETS = new Map([
  ["/admin", ["admin.html", "text/html; charset=utf-8"]],
  ["/admin/", ["admin.html", "text/html; charset=utf-8"]],
  ["/admin/admin.css", ["admin.css", "text/css; charset=utf-8"]],
  ["/admin/admin.js", ["admin.js", "application/javascript; charset=utf-8"]]
]);

function createServer(options = {}) {
  const auth = createAdminAuth(options.auth);
  const relay = createRelay({ ...options.relay, adminAuth: auth });
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url || "/", "http://local").pathname;
    if (pathname === "/health" && (req.method === "GET" || req.method === "HEAD")) {
      const body = JSON.stringify({ status: "ok", adminAuthentication: auth.configured });
      res.writeHead(200, securityHeaders({ "Content-Type": "application/json; charset=utf-8" }));
      res.end(req.method === "HEAD" ? undefined : body);
      return;
    }
    if (pathname === "/") {
      res.writeHead(302, securityHeaders({ Location: "/admin" }));
      res.end();
      return;
    }
    if (auth.handle(req, res)) return;
    const asset = ASSETS.get(pathname);
    if (!asset || !["GET", "HEAD"].includes(req.method)) {
      res.writeHead(asset ? 405 : 404, securityHeaders(asset ? { Allow: "GET, HEAD" } : {}));
      res.end();
      return;
    }
    const [file, contentType] = asset;
    res.writeHead(200, securityHeaders({
      "Content-Type": contentType,
      "Content-Security-Policy": "default-src 'self'; connect-src 'self' ws: wss:; img-src 'self' data:; style-src 'self'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
    }));
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    fs.createReadStream(path.join(PUBLIC_DIR, file)).on("error", () => {
      if (!res.headersSent) res.writeHead(500, securityHeaders());
      res.end();
    }).pipe(res);
  });

  server.on("upgrade", (req, socket, head) => {
    if (!relay.handleUpgrade(req, socket, head)) {
      socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
      socket.destroy();
    }
  });
  server.on("close", () => relay.close());
  server.relay = relay;
  return server;
}

if (require.main === module) {
  let server;
  try {
    server = createServer();
  } catch (error) {
    console.error("[startup]", error.message);
    process.exitCode = 1;
    return;
  }
  const port = Number(process.env.PORT) || 3000;
  server.listen(port, "0.0.0.0", () => console.log(`[startup] listening on 0.0.0.0:${port}`));
  const shutdown = signal => {
    console.log(`[shutdown] ${signal}`);
    const force = setTimeout(() => process.exit(1), 10_000);
    force.unref();
    server.close(() => process.exit(0));
  };
  process.once("SIGTERM", () => shutdown("SIGTERM"));
  process.once("SIGINT", () => shutdown("SIGINT"));
}

module.exports = { createServer };

