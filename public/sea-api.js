"use strict";

const state = { catalog: null, view: "controllers", query: "", selected: null };
const $ = (id) => document.getElementById(id);
const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const slug = (value) => String(value).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

function includesQuery(item) {
  if (!state.query) return true;
  const text = item.searchText || [item.name, item.path, item.className, item.description].join(" ").toLowerCase();
  return text.includes(state.query);
}

function setSelection(id, updateHash = true) {
  state.selected = id;
  if (updateHash) history.replaceState(null, "", "#" + encodeURIComponent(id));
  renderNavigation();
  renderContent();
  window.scrollTo({ top: 0, behavior: "instant" });
}

function renderNavigation() {
  const source = state.view === "controllers" ? state.catalog.controllers : state.catalog.remotes;
  const matches = source.filter(includesQuery);
  const nav = $("navigation");
  if (!matches.length) {
    nav.innerHTML = '<div class="nav-empty">Aucun résultat.</div>';
    return;
  }
  nav.innerHTML = matches.map((item) => `<button class="nav-item ${item.id === state.selected ? "active" : ""}" data-id="${esc(item.id)}"><span>${esc(item.name)}</span><small>${esc(item.path)}</small></button>`).join("");
  nav.querySelectorAll("[data-id]").forEach((button) => button.onclick = () => setSelection(button.dataset.id));
  if (!matches.some((item) => item.id === state.selected)) {
    state.selected = matches[0].id;
    history.replaceState(null, "", "#" + encodeURIComponent(state.selected));
  }
}

function memberSection(title, kind, members) {
  if (!members?.length) return "";
  const sectionId = slug(title);
  return `<section class="section" id="${sectionId}"><h2>${esc(title)} <span class="pill">${members.length}</span></h2>${members.map((member, index) => {
    const id = sectionId + "-" + index;
    return `<article class="member" id="${id}"><div class="member-head"><h3>${esc(member.signature || member.name)}</h3><span class="kind ${kind}">${esc(member.kindLabel || kind)}</span></div><div class="member-body"><p>${esc(member.description)}</p><div class="member-meta">${member.line ? `Ligne ${member.line} · ` : ""}${esc(member.visibility || "détecté statiquement")}</div>${member.example ? `<h4>Exemple</h4><pre class="code"><code>${esc(member.example)}</code></pre>` : ""}</div></article>`;
  }).join("")}</section>`;
}

function renderController(item) {
  const sections = [
    ["Méthodes", "method", item.methods],
    ["Propriétés", "property", item.properties],
    ["Événements", "event", item.events],
    ["Remotes utilisés", "remote", item.remoteUsages],
  ];
  $("content").innerHTML = `<section class="hero"><p class="eyebrow">Contrôleur · ${esc(item.className)}</p><h1>${esc(item.name)}</h1><p>${esc(item.description)}</p><div class="meta"><span class="pill accent">${esc(item.sourceDate)}</span><span class="pill">${esc(item.path)}</span><span class="pill">${Number(item.sourceLength || 0).toLocaleString("fr-FR")} caractères</span></div></section><div class="notice section"><strong>Version sélectionnée :</strong> ${esc(item.sourceStudio)}. Les signatures sont extraites statiquement de la source Studio ; les exemples sont indicatifs et doivent être exécutés dans le contexte client approprié.</div>${sections.map((entry) => memberSection(...entry)).join("") || '<section class="section"><p class="notice">Aucun membre public identifiable dans la source décompilée.</p></section>'}`;
  $("toc").innerHTML = `<strong>Sur cette page</strong>${sections.filter((entry) => entry[2]?.length).map((entry) => `<a href="#${slug(entry[0])}">${esc(entry[0])} (${entry[2].length})</a>`).join("")}`;
}

function renderRemote(item) {
  const users = item.usedBy || [];
  $("content").innerHTML = `<section class="hero"><p class="eyebrow">Remote · ${esc(item.className)}</p><h1>${esc(item.name)}</h1><p>${esc(item.description)}</p><div class="meta"><span class="pill accent">${esc(item.sourceDate)}</span><span class="pill">${esc(item.path)}</span></div></section><section class="section" id="utilisation"><h2>Utilisation</h2><article class="member"><div class="member-head"><h3>${esc(item.signature || item.name)}</h3><span class="kind remote">${esc(item.className)}</span></div><div class="member-body"><p>${esc(item.direction || "Canal réseau détecté dans le DataModel.")}</p>${item.example ? `<h4>Exemple</h4><pre class="code"><code>${esc(item.example)}</code></pre>` : ""}</div></article></section><section class="section" id="references"><h2>Référencé par <span class="pill">${users.length}</span></h2>${users.length ? `<table class="remote-list"><thead><tr><th>Contrôleur</th><th>Action</th><th>Ligne</th></tr></thead><tbody>${users.map((use) => `<tr><td class="remote-path">${esc(use.controller)}</td><td>${esc(use.action)}</td><td>${esc(use.line || "—")}</td></tr>`).join("")}</tbody></table>` : '<p class="notice">Aucune référence textuelle directe détectée dans les contrôleurs.</p>'}</section>`;
  $("toc").innerHTML = '<strong>Sur cette page</strong><a href="#utilisation">Utilisation</a><a href="#references">Références</a>';
}

function renderContent() {
  const source = state.view === "controllers" ? state.catalog.controllers : state.catalog.remotes;
  const item = source.find((entry) => entry.id === state.selected) || source.find(includesQuery) || source[0];
  if (!item) {
    $("content").innerHTML = '<section class="hero"><h1>Aucune donnée</h1><p>Le catalogue ne contient aucun élément pour cette vue.</p></section>';
    $("toc").innerHTML = "";
    return;
  }
  state.selected = item.id;
  if (state.view === "controllers") renderController(item); else renderRemote(item);
}

async function load() {
  try {
    const response = await fetch("/api/sea/catalog.json", { cache: "no-cache" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    state.catalog = await response.json();
    $("controller-count").textContent = state.catalog.controllers.length.toLocaleString("fr-FR");
    $("remote-count").textContent = state.catalog.remotes.length.toLocaleString("fr-FR");
    $("version-label").textContent = state.catalog.latestSourceDate || "Version récente";
    const requested = decodeURIComponent(location.hash.slice(1));
    const all = [...state.catalog.controllers, ...state.catalog.remotes];
    const match = all.find((entry) => entry.id === requested);
    if (match) state.view = state.catalog.remotes.includes(match) ? "remotes" : "controllers";
    state.selected = match?.id || state.catalog.controllers[0]?.id;
    document.querySelectorAll(".tab").forEach((tab) => tab.classList.toggle("active", tab.dataset.view === state.view));
    renderNavigation(); renderContent();
  } catch (error) {
    $("content").innerHTML = `<section class="hero"><p class="eyebrow error">Erreur</p><h1>Catalogue indisponible</h1><p>${esc(error.message)}</p></section>`;
  }
}

document.querySelectorAll(".tab").forEach((tab) => tab.onclick = () => {
  state.view = tab.dataset.view;
  state.selected = null;
  document.querySelectorAll(".tab").forEach((button) => button.classList.toggle("active", button === tab));
  renderNavigation(); renderContent();
});
$("search").addEventListener("input", (event) => { state.query = event.target.value.trim().toLowerCase(); renderNavigation(); renderContent(); });
document.addEventListener("keydown", (event) => { if (event.key === "/" && document.activeElement !== $("search")) { event.preventDefault(); $("search").focus(); } });
load();
