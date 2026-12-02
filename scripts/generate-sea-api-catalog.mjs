import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import zlib from "node:zlib";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outputPath = path.join(root, "src", "assets", "sea-api-catalog.json");
const studios = new Map();
const controllers = new Map();
const remotes = new Map();

const idFor = (prefix, value) => `${prefix}-${crypto.createHash("sha1").update(value).digest("hex").slice(0, 12)}`;
const clean = (value) => String(value ?? "").trim().replace(/\s+/g, " ");
const publicName = (value) => clean(value).split(/[.:]/).at(-1) || clean(value);
const words = (value) => publicName(value).replace(/^_+/, "").replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim();
const frenchSubject = (value) => words(value).toLowerCase() || "cet élément";

function controllerDescription(item) {
  const label = words(item.name);
  const domain = item.path.split(".").slice(2, -1).join(" › ");
  return `Contrôleur client ${label || item.name}${domain ? ` du domaine ${domain}` : ""}. Cette fiche décrit les membres et interactions détectés dans la version Studio la plus récente disponible.`;
}

function methodDescription(member) {
  if (member.doc) return member.doc;
  const verb = frenchSubject(member.name);
  if (member.kind === "local") return `Fonction interne « ${verb} » utilisée par l’implémentation du contrôleur.`;
  if (/^(get|find|read|fetch|load|is|has|can)/i.test(publicName(member.name))) return `Lit ou détermine ${verb} à partir de l’état courant du contrôleur.`;
  if (/^(set|update|refresh|apply|show|hide|open|close|start|stop|create|destroy|enable|disable)/i.test(publicName(member.name))) return `Exécute l’opération ${verb} sur le contrôleur.`;
  return `Méthode ${verb} détectée dans le contrôleur.`;
}

function propertyDescription(member) {
  if (member.doc) return member.doc;
  return `Valeur ${frenchSubject(member.name)} déclarée ou exposée par le contrôleur${member.value ? ` (initialisation détectée : ${member.value})` : ""}.`;
}

function eventDescription(member) {
  if (member.doc) return member.doc;
  const action = member.kind === "connection" ? "Écoute" : "Événement";
  return `${action} ${frenchSubject(member.name)} détecté dans le flux du contrôleur.`;
}

function requireExpression(controllerPath) {
  const parts = controllerPath.split(".");
  const service = parts.shift();
  let expression = `game:GetService(${JSON.stringify(service)})`;
  for (const part of parts) expression += /^[A-Za-z_][A-Za-z0-9_]*$/.test(part) ? `.${part}` : `:WaitForChild(${JSON.stringify(part)})`;
  return expression;
}

function methodExample(item, member) {
  const name = publicName(member.name);
  if (member.kind === "local") return `-- Fonction interne observée ligne ${member.line}.\n-- Elle n’est pas directement accessible hors du module.`;
  const args = clean(member.args).split(",").map((arg) => arg.trim()).filter(Boolean).map((arg) => `nil -- ${arg}`).join(", ");
  return `local Controller = require(${requireExpression(item.path)})\nController.${name}(${args})`;
}

function propertyExample(item, member) {
  if (member.kind === "local") return `-- Constante interne observée ligne ${member.line}.`;
  return `local Controller = require(${requireExpression(item.path)})\nlocal value = Controller.${publicName(member.name)}\nprint(value)`;
}

function eventExample(item, member) {
  const name = publicName(member.name);
  if (member.kind === "connection") return `-- Connexion observée dans ${item.name}\n${clean(member.expression)}`;
  return `local Controller = require(${requireExpression(item.path)})\nController.${name}:Connect(function(...)\n    print(...)\nend)`;
}

function addStudio(studio) {
  const current = studios.get(studio.id);
  if (!current || studio.rank > current.rank) studios.set(studio.id, studio);
}

function addController(raw, studio) {
  const prior = controllers.get(raw.path);
  if (prior && prior.studio.rank >= studio.rank) return;
  controllers.set(raw.path, { ...raw, studio });
}

function addRemote(raw, studio) {
  const prior = remotes.get(raw.path);
  if (prior && prior.studio.rank >= studio.rank) return;
  remotes.set(raw.path, { ...raw, studio });
}

function ingest(record) {
  const studio = record.studio;
  addStudio(studio);
  for (const item of record.controllers || []) addController(item, studio);
  for (const item of record.remotes || []) addRemote(item, studio);
}

function normalizeMemberList(list, mapper) {
  const seen = new Set();
  const result = [];
  const members = Array.isArray(list) ? list : Object.values(list || {});
  for (const member of members) {
    const key = `${member.name}|${member.line}|${member.kind}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(mapper(member));
  }
  return result;
}

function normalizeController(raw) {
  const item = {
    id: idFor("controller", raw.path),
    name: raw.path.split(".").at(-1),
    path: raw.path,
    className: raw.className,
    sourceLength: raw.sourceLength,
    sourceStudio: raw.studio.name,
    sourceDate: raw.studio.date,
  };
  item.description = controllerDescription(item);
  item.methods = normalizeMemberList(raw.methods, (member) => ({
    name: publicName(member.name),
    signature: `${publicName(member.name)}(${clean(member.args)})`,
    kindLabel: member.kind === "local" ? "interne" : "méthode",
    visibility: member.kind === "local" ? "fonction interne" : "membre du module",
    line: member.line,
    description: methodDescription(member),
    example: methodExample(item, member),
  }));
  item.properties = normalizeMemberList(raw.properties, (member) => ({
    name: publicName(member.name),
    signature: publicName(member.name),
    kindLabel: member.kind === "local" ? "constante" : "propriété",
    visibility: member.kind === "local" ? "valeur interne" : "champ du module",
    line: member.line,
    description: propertyDescription(member),
    example: propertyExample(item, member),
  }));
  item.events = normalizeMemberList(raw.events, (member) => ({
    name: publicName(member.name),
    signature: member.signature || publicName(member.name),
    kindLabel: member.kind === "connection" ? "écoute" : "événement",
    visibility: member.kind === "connection" ? "connexion observée" : "signal du module",
    line: member.line,
    description: eventDescription(member),
    example: eventExample(item, member),
  }));
  item.remoteUsages = normalizeMemberList(raw.remoteUsages, (member) => ({
    name: member.name || member.target || "Remote",
    signature: `${member.name || member.target || "Remote"}:${member.action}(…)`,
    kindLabel: member.action,
    visibility: "appel réseau observé",
    line: member.line,
    description: `Appel ${member.action} vers le canal réseau ${member.name || member.target || "décompilé"}.`,
    example: `-- Expression observée ligne ${member.line}\n${clean(member.expression)}`,
  }));
  item.searchText = [item.name, item.path, item.className, ...item.methods.map((x) => x.name), ...item.properties.map((x) => x.name), ...item.events.map((x) => x.name), ...item.remoteUsages.map((x) => x.name)].join(" ").toLowerCase();
  return item;
}

function remoteDirection(className) {
  if (className === "RemoteFunction") return "Canal bidirectionnel avec réponse : InvokeServer côté client, OnServerInvoke côté serveur.";
  if (className === "UnreliableRemoteEvent") return "Événement réseau non fiable, adapté aux mises à jour fréquentes dont la perte ponctuelle est acceptable.";
  return "Événement réseau asynchrone : FireServer côté client et OnServerEvent côté serveur.";
}

function remoteExample(item) {
  const expression = requireExpression(item.path);
  if (item.className === "RemoteFunction") return `local Remote = ${expression}\nlocal result = Remote:InvokeServer(...)`;
  return `local Remote = ${expression}\nRemote:FireServer(...)`;
}

function normalizeRemote(raw, normalizedControllers) {
  const item = {
    id: idFor("remote", raw.path),
    name: raw.path.split(".").at(-1),
    path: raw.path,
    className: raw.className,
    sourceStudio: raw.studio.name,
    sourceDate: raw.studio.date,
  };
  item.description = `${item.className} « ${item.name} » présent dans le DataModel de la version Studio la plus récente.`;
  item.direction = remoteDirection(item.className);
  item.signature = `${item.name} : ${item.className}`;
  item.example = remoteExample(item);
  const lowerName = item.name.toLowerCase();
  item.usedBy = [];
  for (const controller of normalizedControllers) {
    for (const use of controller.remoteUsages) {
      if (` ${use.name.toLowerCase()} `.includes(lowerName) || ` ${use.example.toLowerCase()} `.includes(lowerName)) {
        item.usedBy.push({ controller: controller.path, action: use.kindLabel, line: use.line });
      }
    }
  }
  item.searchText = `${item.name} ${item.path} ${item.className}`.toLowerCase();
  return item;
}

function finish() {
  const normalizedControllers = [...controllers.values()].map(normalizeController).sort((a, b) => a.path.localeCompare(b.path));
  const normalizedRemotes = [...remotes.values()].map((item) => normalizeRemote(item, normalizedControllers)).sort((a, b) => a.path.localeCompare(b.path));
  const sourceStudios = [...studios.values()].sort((a, b) => b.rank - a.rank);
  const summary = {
    controllers: normalizedControllers.length,
    remotes: normalizedRemotes.length,
    methods: normalizedControllers.reduce((sum, item) => sum + item.methods.length, 0),
    properties: normalizedControllers.reduce((sum, item) => sum + item.properties.length, 0),
    events: normalizedControllers.reduce((sum, item) => sum + item.events.length, 0),
    remoteUsages: normalizedControllers.reduce((sum, item) => sum + item.remoteUsages.length, 0),
  };
  const catalog = {
    generatedAt: new Date().toISOString(),
    latestSourceDate: sourceStudios[0]?.date || null,
    sourceStudios: sourceStudios.map(({ id, name, date }) => ({ id, name, date })),
    summary,
    controllers: normalizedControllers,
    remotes: normalizedRemotes,
  };
  fs.writeFileSync(outputPath, JSON.stringify(catalog));
  fs.writeFileSync(outputPath + ".gz", zlib.gzipSync(JSON.stringify(catalog), { level: 9 }));
  process.stdout.write(JSON.stringify({ outputPath, ...summary }) + "\n");
}

if (process.argv.length > 2) {
  for (const filePath of process.argv.slice(2)) ingest(JSON.parse(fs.readFileSync(filePath, "utf8")));
  finish();
} else {
  const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of input) {
    if (!line.trim()) continue;
    const record = JSON.parse(line);
    if (record.type === "end") { finish(); process.exit(0); }
    ingest(record);
  }
  finish();
}
