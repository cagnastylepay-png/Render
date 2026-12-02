"use strict";

const fs = require("node:fs");
const path = require("node:path");

const ROUTES = new Map([
  ["/api/sea", ["sea-api.html", "text/html; charset=utf-8", "no-cache"]],
  ["/api/sea/", ["sea-api.html", "text/html; charset=utf-8", "no-cache"]],
  ["/api/sea/app.js", ["sea-api.js", "application/javascript; charset=utf-8", "public, max-age=300"]],
  ["/api/sea/styles.css", ["sea-api.css", "text/css; charset=utf-8", "public, max-age=300"]],
  ["/api/sea/catalog.json", ["sea-api-catalog.json", "application/json; charset=utf-8", "public, max-age=300"]],
]);

function createSeaApiDocs(options = {}) {
  const publicDir = options.publicDir || path.join(__dirname, "..", "..", "public");
  const catalogPath = options.catalogPath || path.join(__dirname, "..", "assets", "sea-api-catalog.json");

  function handle(req, res) {
    const route = (req.url || "/").split("?")[0];
    const entry = ROUTES.get(route);
    if (!entry) return false;
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { Allow: "GET, HEAD" });
      res.end();
      return true;
    }
    const [fileName, contentType, cacheControl] = entry;
    const acceptsGzip = route.endsWith("catalog.json") && /(?:^|,)\s*gzip\s*(?:,|$)/i.test(req.headers["accept-encoding"] || "");
    const filePath = route.endsWith("catalog.json") ? catalogPath + (acceptsGzip ? ".gz" : "") : path.join(publicDir, fileName);
    fs.readFile(filePath, (error, content) => {
      if (error) {
        res.writeHead(error.code === "ENOENT" ? 404 : 500, { "Content-Type": "text/plain; charset=utf-8" });
        res.end(req.method === "HEAD" ? undefined : "Documentation SEA indisponible");
        return;
      }
      res.writeHead(200, {
        "Content-Type": contentType,
        "Cache-Control": cacheControl,
        ...(acceptsGzip ? { "Content-Encoding": "gzip", Vary: "Accept-Encoding" } : {}),
      });
      res.end(req.method === "HEAD" ? undefined : content);
    });
    return true;
  }

  return { handle };
}

module.exports = { createSeaApiDocs };
