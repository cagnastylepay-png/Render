# LJRPC Render Relay

Relais WebSocket multi-joueurs pour LJRPC avec un tableau de bord priv� sur `/admin`.

## Architecture

- `GET /health` : sonde publique minimale pour Render.
- `GET /admin` : tableau de bord prot�g� par `SECRET_MDP`.
- `WS /admin/ws` : �tat temps r�el, accessible uniquement avec une session `/admin` valide et une origine identique.
- `WS /relay/ws` : point d'entr�e des scripts Lua (`player`) et du programme C# (`controller`).

Le tableau de bord poss�de deux vues :

- **Players** : une carte par script Lua connect� ;
- **Admin C#** : �tat, version, machine, derni�re activit� et nombre de requ�tes en attente.

## Variables Render

| Variable | Utilisation |
|---|---|
| `SECRET_MDP` | Mot de passe de `/admin`. |
| `RELAY_PLAYER_TOKEN` | Secret partag� par les loaders Lua, 32 caract�res minimum. |
| `RELAY_CONTROLLER_TOKEN` | Secret r�serv� au programme C#, diff�rent du token Lua. |
| `PORT` | Fourni automatiquement par Render. |

G�n�rer les secrets avec un gestionnaire de mots de passe ou `openssl rand -base64 48`. Ne jamais les ajouter � Git.

## Authentification WebSocket

Le premier message envoy� sur `/relay/ws` doit �tre un objet d'authentification.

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

Le serveur r�pond avec un `id` de connexion. Cet identifiant sert de cible au programme C#.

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

Une seule connexion C# est autoris�e. Plusieurs scripts Lua peuvent rester connect�s simultan�ment.

## Routage JSON-RPC

Avec un seul Player, `target` est facultatif. Avec plusieurs Players, le programme C# doit ajouter l'identifiant de connexion re�u dans l'�tat du relais :

```json
{
  "jsonrpc": "2.0",
  "id": 12,
  "method": "Players.GetPlayers",
  "params": [],
  "target": "player-connection-id"
}
```

Le relais retire `target` avant l'envoi au Lua. La r�ponse retourn�e au C# conserve son identifiant original et ajoute `source` pour identifier le Player.

## D�veloppement

```bash
npm ci
npm run check
npm test
npm start
```

