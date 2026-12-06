"use strict";

const $ = selector => document.querySelector(selector);
const playersGrid = $("#players-grid");
const playersEmpty = $("#players-empty");
const liveStatus = $("#live-status");
let reconnectDelay = 1000;

function value(input, fallback = "-") {
  return input == null || input === "" ? fallback : String(input);
}

function dateTime(input) {
  if (!input) return "-";
  return new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeStyle: "medium" }).format(new Date(input));
}

function duration(input) {
  if (!input) return "-";
  const seconds = Math.max(0, Math.floor((Date.now() - input) / 1000));
  if (seconds < 60) return `${seconds} s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min`;
  return `${Math.floor(seconds / 3600)} h ${Math.floor(seconds % 3600 / 60)} min`;
}

function node(tag, className, content) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (content != null) element.textContent = content;
  return element;
}

function meta(label, content, title = "") {
  const item = node("div");
  item.append(node("span", "", label));
  const strong = node("strong", "", value(content));
  if (title) strong.title = title;
  item.append(strong);
  return item;
}

function playerCard(player) {
  const card = node("article", "player-card");
  const head = node("div", "player-head");
  const initial = value(player.displayName || player.username, "?").slice(0, 1).toUpperCase();
  head.append(node("div", "avatar", initial));
  const names = node("div", "player-name");
  names.append(node("h3", "", value(player.displayName || player.username, "Joueur inconnu")));
  names.append(node("p", "", player.username ? `@${player.username}` : player.clientId));
  head.append(names, node("span", "badge", "Connect�"));
  const details = node("div", "meta");
  details.append(
    meta("User ID", player.userId),
    meta("Game ID", player.gameId),
    meta("Place ID", player.placeId),
    meta("Server", player.jobId),
    meta("Version du script", player.scriptVersion),
    meta("Session", player.clientId, player.clientId),
    meta("Requ�tes", player.requests ?? 0),
    meta("Connect� depuis", duration(player.connectedAt)),
    meta("Derni�re activit�", dateTime(player.lastSeenAt))
  );
  card.append(head, details);
  return card;
}

function render(state) {
  $("#player-count").textContent = String(state.players.length);
  $("#updated-at").textContent = `Mis � jour ${new Intl.DateTimeFormat("fr-FR", { timeStyle: "medium" }).format(new Date(state.generatedAt))}`;
  playersGrid.replaceChildren(...state.players.map(playerCard));
  playersEmpty.hidden = state.players.length > 0;
  playersGrid.hidden = state.players.length === 0;

  const controller = state.controller;
  const connected = controller.connected === true;
  $("#controller-dot").classList.toggle("offline", !connected);
  $("#controller-card").classList.toggle("offline-card", !connected);
  $("#controller-status").classList.toggle("offline", !connected);
  $("#controller-status").textContent = connected ? "Connect�" : "Hors ligne";
  $("#controller-name").textContent = connected ? value(controller.name, "Client C#") : "D�connect�";
  $("#controller-version").textContent = connected ? value(controller.version) : "-";
  $("#controller-machine").textContent = connected ? value(controller.machine) : "-";
  $("#controller-since").textContent = connected ? duration(controller.connectedAt) : "-";
  $("#controller-seen").textContent = connected ? dateTime(controller.lastSeenAt) : "-";
  $("#pending-count").textContent = String(state.pendingRequests || 0);
}

function connect() {
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  const ws = new WebSocket(`${protocol}//${location.host}/admin/ws`);
  ws.addEventListener("open", () => {
    reconnectDelay = 1000;
    liveStatus.classList.remove("offline");
    liveStatus.lastChild.textContent = " Temps r�el";
  });
  ws.addEventListener("message", event => {
    try {
      const state = JSON.parse(event.data);
      if (state.type === "relay.state") render(state);
    } catch {}
  });
  ws.addEventListener("close", event => {
    liveStatus.classList.add("offline");
    liveStatus.lastChild.textContent = event.code === 1008 || event.code === 4403 ? " Session expir�e" : " Reconnexion.";
    if (event.code === 1008 || event.code === 4403) {
      location.reload();
      return;
    }
    setTimeout(connect, reconnectDelay);
    reconnectDelay = Math.min(15_000, reconnectDelay * 2);
  });
}

for (const tab of document.querySelectorAll(".tab")) {
  tab.addEventListener("click", () => {
    for (const candidate of document.querySelectorAll(".tab")) {
      const active = candidate === tab;
      candidate.classList.toggle("active", active);
      candidate.setAttribute("aria-selected", String(active));
    }
    const players = tab.dataset.tab === "players";
    $("#players-panel").hidden = !players;
    $("#controller-panel").hidden = players;
  });
}

connect();
