---
title: Installing and running the server
part: admin
manuals: system-admin
summary: Run everything from one server: the Windows package, a hosted Node server, the addresses of the apps, and the hall network.
---
All apps are served by one backend on one port (3001 by default). With the server running, open:

| App | Address |
|---|---|
| Event-admin | `/event-admin/` |
| Score-keeper | `/score-keeper/` |
| Display screens | `/display/<screen token>` (from a screen link) |
| Competition admin | `/competition-admin/` |
| Participant app | `/hema-score-keeper/competition/` |
| This manual | `/manual/` |

## Windows package (venue laptop)

1. Build it with `npm run package:windows` (Node 22 or newer and the .NET 10 SDK). The result is in `artifacts/windows/`.
2. Start the launcher. Data lives in a data folder (set `HEMASCORE_DATA_DIR` to choose another one).
3. Create the first admin with `CreateAdmin.cmd --username <name> --name "<Full name>"` and sign in.

For tables and screens on the hall network, allow TCP port 3001 on the private network in the firewall and use the laptop's address, e.g. `http://192.168.1.10:3001/event-admin/`. Plain HTTP on the hall network works for everything except installing the participant app and push notifications.

## Hosted Node server

1. Node 22 or newer. Run `npm ci && npm run build:deployment && npm prune --omit=dev`.
2. Set `APP_DATA_DIR`, `DATABASE_URL=file:./dev.db` and a long random `AUTH_SECRET`.
3. Start with `npm run start --workspace @hema/backend` (`PORT` and `HOST` are optional).
4. Create the first admin: `npm run create-admin --workspace @hema/backend -- --username <name> --name "<Full name>"`.

> **Warning:** Without `AUTH_SECRET` the server uses a built-in development secret and warns about it. Always set it before using the server at a venue.
