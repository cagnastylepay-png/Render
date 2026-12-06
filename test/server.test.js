"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { WebSocket } = require("ws");
const { createServer } = require("../server");

const PLAYER_TOKEN = "player-token-abcdefghijklmnopqrstuvwxyz-123456";
const CONTROLLER_TOKEN = "controller-token-abcdefghijklmnopqrstuvwxyz-123456";

async function fixture(t) {
  const server = createServer({
    auth: { password: "correct horse battery staple" },
    relay: { playerToken: PLAYER_TOKEN, controllerToken: CONTROLLER_TOKEN }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = `http://127.0.0.1:${server.address().port}`;
  const sockets = [];
  t.after(async () => {
    for (const ws of sockets) ws.terminate();
    await new Promise(resolve => server.close(resolve));
  });
  return { origin, sockets };
}

test("health is public while /admin requires a signed session", async t => {
  const { origin } = await fixture(t);
  const health = await fetch(origin + "/health");
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { status: "ok", adminAuthentication: true });

  const anonymous = await fetch(origin + "/admin");
  assert.equal(anonymous.status, 200);
  assert.match(await anonymous.text(), /Administration privée du relais/);

  const login = await fetch(origin + "/admin/login", {
    method: "POST",
    redirect: "manual",
    headers: { Origin: origin, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ password: "correct horse battery staple" })
  });
  assert.equal(login.status, 303);
  assert.equal(login.headers.get("location"), "/admin");
  const cookie = login.headers.get("set-cookie").split(";")[0];

  const dashboard = await fetch(origin + "/admin", { headers: { Cookie: cookie } });
  assert.equal(dashboard.status, 200);
  assert.match(await dashboard.text(), /Scripts Lua connectés/);
});

test("admin WebSocket rejects anonymous clients and streams state to an authenticated browser", async t => {
  const { origin, sockets } = await fixture(t);
  const anonymous = new WebSocket(origin.replace("http", "ws") + "/admin/ws", { headers: { Origin: origin } });
  anonymous.on("error", () => {});
  const [, deniedResponse] = await once(anonymous, "unexpected-response");
  deniedResponse.resume();
  const deniedClosed = once(anonymous, "close");
  anonymous.terminate();
  await deniedClosed;

  const login = await fetch(origin + "/admin/login", {
    method: "POST", redirect: "manual",
    headers: { Origin: origin, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ password: "correct horse battery staple" })
  });
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const admin = new WebSocket(origin.replace("http", "ws") + "/admin/ws", { headers: { Origin: origin, Cookie: cookie } });
  sockets.push(admin);
  const firstMessage = once(admin, "message");
  await once(admin, "open");
  const [data] = await firstMessage;
  const state = JSON.parse(data.toString());
  assert.equal(state.type, "relay.state");
  assert.deepEqual(state.players, []);
});

test("startup fails closed when relay tokens are unsafe", () => {
  assert.throws(() => createServer({
    auth: { password: "password" },
    relay: { playerToken: "short", controllerToken: "also-short" }
  }), /at least 32 characters/);
});
