"use strict";

const { randomUUID, timingSafeEqual } = require("node:crypto");
const { WebSocket, WebSocketServer } = require("ws");

const RELAY_PATH = "/relay/ws";
const ADMIN_WS_PATH = "/admin/ws";
const MAX_PAYLOAD = 256 * 1024;
const AUTH_TIMEOUT_MS = 7_500;
const REQUEST_TIMEOUT_MS = 35_000;
const HEARTBEAT_MS = 25_000;

function safeEqual(left, right) {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  return a.length === b.length && timingSafeEqual(a, b);
}

function text(value, maxLength, fallback = "") {
  if (value == null) return fallback;
  if (typeof value !== "string") throw new Error("Invalid text field");
  const clean = value.trim();
  if (clean.length > maxLength) throw new Error("Text field too long");
  return clean;
}

function parsePlayerMetadata(message, previous = {}) {
  const player = message.player && typeof message.player === "object" && !Array.isArray(message.player) ? message.player : {};
  return {
    clientId: text(message.clientId, 100, previous.clientId) || randomUUID(),
    username: text(player.username, 80, previous.username || "Joueur inconnu"),
    displayName: text(player.displayName, 80, previous.displayName),
    userId: text(player.userId, 32, previous.userId),
    placeId: text(player.placeId, 32, previous.placeId),
    jobId: text(player.jobId, 100, previous.jobId),
    executor: text(player.executor, 60, previous.executor),
    scriptVersion: text(player.scriptVersion, 40, previous.scriptVersion)
  };
}

function parseControllerMetadata(message) {
  const client = message.client && typeof message.client === "object" && !Array.isArray(message.client) ? message.client : {};
  return {
    name: text(client.name, 80, "Client C#"),
    version: text(client.version, 40),
    machine: text(client.machine, 100)
  };
}

function isRpcEnvelope(message) {
  return message && typeof message === "object" && !Array.isArray(message) && message.jsonrpc === "2.0";
}

function isRpcId(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 160 || Number.isSafeInteger(value) || value === null;
}

function validMethod(value) {
  return typeof value === "string" && /^[A-Za-z_][A-Za-z0-9_.:-]{0,127}$/.test(value);
}

function createRelay({
  playerToken = process.env.RELAY_PLAYER_TOKEN || "",
  controllerToken = process.env.RELAY_CONTROLLER_TOKEN || "",
  adminAuth,
  now = Date.now
} = {}) {
  if (playerToken.length < 32 || controllerToken.length < 32 || safeEqual(playerToken, controllerToken)) {
    throw new Error("RELAY_PLAYER_TOKEN and RELAY_CONTROLLER_TOKEN must be distinct and at least 32 characters long");
  }

  const relayWss = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD, perMessageDeflate: false });
  const adminWss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024, perMessageDeflate: false });
  const players = new Map();
  const viewers = new Set();
  const pending = new Map();
  let controller = null;

  function send(ws, message) {
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
  }

  function publicPlayer(entry) {
    return {
      id: entry.id,
      ...entry.metadata,
      connectedAt: entry.connectedAt,
      lastSeenAt: entry.lastSeenAt,
      requests: entry.requests
    };
  }

  function state() {
    return {
      type: "relay.state",
      version: 1,
      generatedAt: now(),
      players: [...players.values()].map(publicPlayer).sort((a, b) => a.connectedAt - b.connectedAt),
      controller: controller ? {
        connected: true,
        ...controller.metadata,
        connectedAt: controller.connectedAt,
        lastSeenAt: controller.lastSeenAt
      } : { connected: false },
      pendingRequests: pending.size
    };
  }

  function broadcastState() {
    const message = JSON.stringify(state());
    for (const ws of viewers) {
      if (ws.readyState === WebSocket.OPEN) ws.send(message);
    }
  }

  function notifyControllerPlayers() {
    send(controller?.ws, { type: "players.changed", players: [...players.values()].map(publicPlayer) });
  }

  function failPendingForPlayer(playerId, reason = "Player disconnected") {
    for (const [relayId, item] of pending) {
      if (item.playerId !== playerId) continue;
      clearTimeout(item.timer);
      pending.delete(relayId);
      send(controller?.ws, { jsonrpc: "2.0", id: item.originalId, error: { code: -32004, message: reason }, source: playerId });
    }
  }

  function closeController(reason = "Controller disconnected") {
    for (const item of pending.values()) clearTimeout(item.timer);
    pending.clear();
    if (controller) controller = null;
    broadcastState();
    void reason;
  }

  function rateLimited(ws) {
    const current = now();
    if (!ws.rate || current - ws.rate.startedAt >= 10_000) ws.rate = { startedAt: current, count: 0 };
    ws.rate.count += 1;
    return ws.rate.count > 240;
  }

  function rpcError(id, code, message) {
    return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
  }

  function selectPlayer(target) {
    if (typeof target === "string" && target) return players.get(target) || null;
    if (players.size === 1) return players.values().next().value;
    return null;
  }

  function controllerMessage(entry, message) {
    entry.lastSeenAt = now();
    if (message.type === "controller.update") {
      entry.metadata = { ...entry.metadata, ...parseControllerMetadata(message) };
      broadcastState();
      return;
    }
    if (!isRpcEnvelope(message) || !validMethod(message.method) || (message.id !== undefined && !isRpcId(message.id))) {
      send(entry.ws, rpcError(message?.id, -32600, "Invalid JSON-RPC request"));
      return;
    }
    const target = selectPlayer(message.target);
    if (!target) {
      if (message.id !== undefined) send(entry.ws, rpcError(message.id, -32001, players.size ? "target is required when multiple players are connected" : "No player connected"));
      else send(entry.ws, { type: "relay.error", code: "PLAYER_UNAVAILABLE", message: players.size ? "target is required" : "No player connected" });
      return;
    }
    const forwarded = { ...message };
    delete forwarded.target;
    if (message.id === undefined) {
      send(target.ws, forwarded);
      target.lastSeenAt = now();
      return;
    }
    const relayId = randomUUID();
    forwarded.id = relayId;
    const timer = setTimeout(() => {
      pending.delete(relayId);
      send(entry.ws, { ...rpcError(message.id, -32003, "Player response timeout"), source: target.id });
      broadcastState();
    }, REQUEST_TIMEOUT_MS);
    timer.unref();
    pending.set(relayId, { originalId: message.id, playerId: target.id, timer });
    target.requests += 1;
    send(target.ws, forwarded);
    broadcastState();
  }

  function playerMessage(entry, message) {
    entry.lastSeenAt = now();
    if (message.type === "player.update") {
      entry.metadata = parsePlayerMetadata({ ...message, clientId: entry.metadata.clientId }, entry.metadata);
      notifyControllerPlayers();
      broadcastState();
      return;
    }
    if (!isRpcEnvelope(message)) throw new Error("Invalid player message");
    if (message.method !== undefined) {
      if (!validMethod(message.method) || message.id !== undefined && !isRpcId(message.id)) throw new Error("Invalid JSON-RPC notification");
      send(controller?.ws, { ...message, source: entry.id });
      return;
    }
    if (!isRpcId(message.id) || !("result" in message || "error" in message)) throw new Error("Invalid JSON-RPC response");
    const item = pending.get(String(message.id));
    if (!item || item.playerId !== entry.id) return;
    clearTimeout(item.timer);
    pending.delete(String(message.id));
    const response = { ...message, id: item.originalId, source: entry.id };
    send(controller?.ws, response);
    broadcastState();
  }

  function authenticate(ws, message) {
    if (!message || message.type !== "authenticate" || typeof message.role !== "string" || typeof message.token !== "string") {
      ws.close(4401, "Authentication required");
      return null;
    }
    if (message.role === "player" && safeEqual(message.token, playerToken)) {
      const metadata = parsePlayerMetadata(message);
      const id = randomUUID();
      const entry = { id, ws, metadata, connectedAt: now(), lastSeenAt: now(), requests: 0 };
      players.set(id, entry);
      ws.entry = entry;
      ws.role = "player";
      send(ws, { type: "authenticated", role: "player", id, heartbeatMs: HEARTBEAT_MS });
      notifyControllerPlayers();
      broadcastState();
      return entry;
    }
    if (message.role === "controller" && safeEqual(message.token, controllerToken)) {
      if (controller) {
        ws.close(4409, "Controller already connected");
        return null;
      }
      const entry = { ws, metadata: parseControllerMetadata(message), connectedAt: now(), lastSeenAt: now() };
      controller = entry;
      ws.entry = entry;
      ws.role = "controller";
      send(ws, { type: "authenticated", role: "controller", players: [...players.values()].map(publicPlayer), heartbeatMs: HEARTBEAT_MS });
      broadcastState();
      return entry;
    }
    ws.close(4403, "Invalid credentials");
    return null;
  }

  relayWss.on("connection", ws => {
    ws.isAlive = true;
    const authTimer = setTimeout(() => ws.close(4401, "Authentication timeout"), AUTH_TIMEOUT_MS);
    authTimer.unref();
    ws.on("pong", () => { ws.isAlive = true; if (ws.entry) ws.entry.lastSeenAt = now(); });
    ws.on("message", data => {
      try {
        if (rateLimited(ws)) {
          ws.close(4429, "Rate limit exceeded");
          return;
        }
        const message = JSON.parse(data.toString("utf8"));
        if (!ws.role) {
          const entry = authenticate(ws, message);
          if (entry) clearTimeout(authTimer);
          return;
        }
        if (ws.role === "controller") controllerMessage(ws.entry, message);
        else playerMessage(ws.entry, message);
      } catch {
        ws.close(4400, "Invalid message");
      }
    });
    ws.on("close", () => {
      clearTimeout(authTimer);
      if (ws.role === "player" && ws.entry) {
        players.delete(ws.entry.id);
        failPendingForPlayer(ws.entry.id);
        notifyControllerPlayers();
        broadcastState();
      } else if (ws.role === "controller" && controller?.ws === ws) {
        closeController();
      }
    });
    ws.on("error", () => {});
  });

  adminWss.on("connection", ws => {
    viewers.add(ws);
    send(ws, state());
    ws.on("message", () => ws.close(4400, "Read-only dashboard"));
    ws.on("close", () => viewers.delete(ws));
    ws.on("error", () => {});
  });

  function handleUpgrade(req, socket, head) {
    const pathname = new URL(req.url || "/", "http://local").pathname;
    if (pathname === RELAY_PATH) {
      relayWss.handleUpgrade(req, socket, head, ws => relayWss.emit("connection", ws, req));
      return true;
    }
    if (pathname === ADMIN_WS_PATH) {
      if (!adminAuth?.authenticated(req) || !adminAuth.sameOrigin(req)) {
        socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return true;
      }
      adminWss.handleUpgrade(req, socket, head, ws => adminWss.emit("connection", ws, req));
      return true;
    }
    return false;
  }

  const heartbeat = setInterval(() => {
    for (const ws of relayWss.clients) {
      if (!ws.isAlive) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
    broadcastState();
  }, HEARTBEAT_MS);
  heartbeat.unref();

  function close() {
    clearInterval(heartbeat);
    for (const item of pending.values()) clearTimeout(item.timer);
    pending.clear();
    for (const ws of [...relayWss.clients, ...adminWss.clients]) ws.close(1001, "Server shutdown");
    relayWss.close();
    adminWss.close();
  }

  return { close, handleUpgrade, state };
}

module.exports = { ADMIN_WS_PATH, RELAY_PATH, createRelay };

