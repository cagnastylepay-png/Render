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
    auth: { password: "dashboard-password" },
    relay: { playerToken: PLAYER_TOKEN, controllerToken: CONTROLLER_TOKEN }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = server.address().port;
  const sockets = [];
  t.after(async () => {
    for (const ws of sockets) ws.terminate();
    await new Promise(resolve => server.close(resolve));
  });

  async function connect(auth) {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/relay/ws`);
    sockets.push(ws);
    await once(ws, "open");
    ws.send(JSON.stringify({ type: "authenticate", ...auth }));
    const [data] = await once(ws, "message");
    const message = JSON.parse(data.toString());
    assert.equal(message.type, "authenticated");
    return { ws, id: message.id, next: () => once(ws, "message").then(([value]) => JSON.parse(value.toString())) };
  }
  return { connect, port, server };
}

test("multiple Lua players are listed and controller RPC is routed to its target", async t => {
  const { connect, server } = await fixture(t);
  const playerA = await connect({
    role: "player", token: PLAYER_TOKEN, clientId: "lua-a",
    player: { username: "Alpha", userId: "1", gameId: "10", placeId: "100", jobId: "server-a", scriptVersion: "2.0" }
  });
  const playerB = await connect({
    role: "player", token: PLAYER_TOKEN, clientId: "lua-b",
    player: { username: "Beta", userId: "2", gameId: "10", placeId: "100", jobId: "server-b", scriptVersion: "2.0" }
  });
  const controller = await connect({
    role: "controller", token: CONTROLLER_TOKEN,
    client: { name: "CLJRPC", version: "2.0", machine: "DEV-PC" }
  });

  const state = server.relay.state();
  assert.deepEqual(state.players.map(player => player.username), ["Alpha", "Beta"]);
  assert.equal(state.controller.name, "CLJRPC");

  controller.ws.send(JSON.stringify({ jsonrpc: "2.0", id: 7, method: "Players.Get", params: [], target: playerB.id }));
  const forwarded = await playerB.next();
  assert.equal(forwarded.method, "Players.Get");
  assert.notEqual(forwarded.id, 7);

  playerB.ws.send(JSON.stringify({ jsonrpc: "2.0", id: forwarded.id, result: { count: 4 } }));
  const response = await controller.next();
  assert.deepEqual(response, { jsonrpc: "2.0", id: 7, result: { count: 4 }, source: playerB.id });
  assert.equal(server.relay.state().pendingRequests, 0);

  playerA.ws.close();
  playerB.ws.close();
  controller.ws.close();
});

test("a controller request without target is refused when several players are online", async t => {
  const { connect } = await fixture(t);
  const a = await connect({ role: "player", token: PLAYER_TOKEN, clientId: "a", player: { username: "A" } });
  const b = await connect({ role: "player", token: PLAYER_TOKEN, clientId: "b", player: { username: "B" } });
  const controller = await connect({ role: "controller", token: CONTROLLER_TOKEN, client: { name: "C#" } });
  controller.ws.send(JSON.stringify({ jsonrpc: "2.0", id: "missing-target", method: "Game.Get" }));
  const response = await controller.next();
  assert.equal(response.error.code, -32001);
  assert.match(response.error.message, /target is required/);
  a.ws.close(); b.ws.close(); controller.ws.close();
});

test("invalid relay credentials are rejected", async t => {
  const { port } = await fixture(t);
  const ws = new WebSocket(`ws://127.0.0.1:${port}/relay/ws`);
  await once(ws, "open");
  ws.send(JSON.stringify({ type: "authenticate", role: "player", token: "wrong" }));
  const [code] = await once(ws, "close");
  assert.equal(code, 4403);
});
