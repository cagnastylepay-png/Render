# LJRPC Render Relay

Relais WebSocket multi-joueurs pour LJRPC avec un tableau de bord privé sur `/admin`.

## Architecture

- `GET /health` : sonde publique minimale pour Render.
- `GET /admin` : tableau de bord protégé par `SECRET_MDP`.
- `WS /admin/ws` : état temps réel, accessible uniquement avec une session `/admin` valide et une origine identique.
- `WS /relay/ws` : point d’entrée des scripts Lua (`player`) et du programme C# (`controller`).

Le tableau de bord possède deux vues :

- **Players** : une carte par script Lua connecté ;
- **Admin C#** : état, version, machine, dernière activité et nombre de requêtes en attente.

## Variables Render

| Variable | Utilisation |
|---|---|
| `SECRET_MDP` | Mot de passe de `/admin`. |
| `RELAY_PLAYER_TOKEN` | Secret partagé par les loaders Lua, 32 caractères minimum. |
| `RELAY_CONTROLLER_TOKEN` | Secret réservé au programme C#, différent du token Lua. |
| `PORT` | Fourni automatiquement par Render. |

Générer les secrets avec un gestionnaire de mots de passe ou `openssl rand -base64 48`. Ne jamais les ajouter à Git.

## Authentification WebSocket

Le premier message envoyé sur `/relay/ws` doit être un objet d’authentification.

### Script Lua

```json
{
  "type": "authenticate",
  "role": "player",
  "token": "RELAY_PLAYER_TOKEN",
  "clientId": "identifiant-stable-du-loader",
  "player": {
    "username": "PlayerName",
    "displayName": "Player",
    "userId": "123456",
    "placeId": "987654",
    "jobId": "server-job-id",
    "executor": "Solara",
    "scriptVersion": "2.0.0"
  }
}
```

Le serveur répond avec un `id` de connexion. Cet identifiant sert de cible au programme C#.

### Programme C#

```json
{
  "type": "authenticate",
  "role": "controller",
  "token": "RELAY_CONTROLLER_TOKEN",
  "client": {
    "name": "CLJRPC",
    "version": "2.0.0",
    "machine": "DESKTOP"
  }
}
```

Une seule connexion C# est autorisée. Plusieurs scripts Lua peuvent rester connectés simultanément.

## Routage JSON-RPC

Avec un seul Player, `target` est facultatif. Avec plusieurs Players, le programme C# doit ajouter l’identifiant de connexion reçu dans l’état du relais :

```json
{
  "jsonrpc": "2.0",
  "id": 12,
  "method": "Players.GetPlayers",
  "params": [],
  "target": "player-connection-id"
}
```

Le relais retire `target` avant l’envoi au Lua. La réponse retournée au C# conserve son identifiant original et ajoute `source` pour identifier le Player.

## Développement

```bash
npm ci
npm run check
npm test
npm start
```
