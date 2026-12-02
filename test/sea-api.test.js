"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const zlib = require("node:zlib");
const { createServer } = require("../server");

function request(server, path, headers = {}) {
  return new Promise((resolve, reject) => {
    const address = server.address();
    const req = http.get({ host: "127.0.0.1", port: address.port, path, headers }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on("error", reject);
  });
}

test("SEA API serves its page and exhaustive generated catalog", async (context) => {
  const server = createServer({ dashboardAuth: false });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  context.after(() => new Promise((resolve) => server.close(resolve)));

  const page = await request(server, "/api/sea");
  assert.equal(page.status, 200);
  assert.match(page.headers["content-type"], /text\/html/);
  assert.match(page.body.toString(), /SEA API/);

  const response = await request(server, "/api/sea/catalog.json", { "Accept-Encoding": "gzip" });
  assert.equal(response.status, 200);
  assert.equal(response.headers["content-encoding"], "gzip");
  const catalog = JSON.parse(zlib.gunzipSync(response.body));
  assert.equal(catalog.sourceStudios.length, 6);
  assert.ok(catalog.controllers.length >= 600);
  assert.ok(catalog.remotes.length >= 500);
  assert.ok(catalog.summary.methods >= 6000);
  assert.ok(catalog.controllers.some((item) => item.sourceDate === "28/11/2026 17:24:00"));
});

test("SEA API rejects mutations and leaves unknown paths untouched", async (context) => {
  const server = createServer({ dashboardAuth: false });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  context.after(() => new Promise((resolve) => server.close(resolve)));

  const mutation = await new Promise((resolve, reject) => {
    const address = server.address();
    const req = http.request({ host: "127.0.0.1", port: address.port, path: "/api/sea", method: "POST" }, (res) => {
      res.resume(); res.on("end", () => resolve(res));
    });
    req.on("error", reject); req.end();
  });
  assert.equal(mutation.statusCode, 405);
  const missing = await request(server, "/api/sea/unknown");
  assert.equal(missing.status, 404);
});
