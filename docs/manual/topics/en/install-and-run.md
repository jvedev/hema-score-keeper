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
| Start page with all apps and the manual | `/` |
| This manual | `/manual/` |

## The Windows program (one .exe)

`HemaScoreKeeper-<version>-win-x64.exe` (about 90 MB) is the whole system in one file: server, database, all apps, the start page and this manual. Nothing else needs to be installed: no Node, no .NET.

1. Copy the .exe to the PC (any folder, e.g. the Desktop) and double-click it.
2. Windows may warn "Windows protected your PC" because the program is not signed. Click **More info** → **Run anyway**.
3. The first start of a version unpacks the program into the folder `app` inside `%LOCALAPPDATA%\HemaScoreKeeper` (a few seconds).
4. A console window opens. On the very first start it asks for the administrator: type a **Username** and **Full name**, then a password (hidden while typing). Press Enter without a username to skip; it asks again next time.
5. The browser opens the start page with all apps, the manual and the addresses for phones. Sign in to Event-admin with the administrator.
6. If Windows Firewall asks, allow the program on **private** networks so phones and tablets on the same Wi-Fi can connect.

Keep the console window open while the event runs; close it (or press Ctrl+C) to stop the server. The data (database, logos, settings and `server.log`) lives in `%LOCALAPPDATA%\HemaScoreKeeper` and is kept when you start a newer .exe. Back up that folder to back up everything.

Build it with `npm run package:windows` (Node 22 or newer and the .NET 10 SDK on the build PC); the file appears in `artifacts/windows/`.

## Hosted Node server

1. Node 22 or newer. Run `npm ci && npm run build:deployment && npm prune --omit=dev`.
2. Set `APP_DATA_DIR`, `DATABASE_URL=file:./dev.db` and a long random `AUTH_SECRET`.
3. Start with `npm run start --workspace @hema/backend` (`PORT` and `HOST` are optional).
4. Create the first admin: `npm run create-admin --workspace @hema/backend -- --username <name> --name "<Full name>"`.

> **Warning:** Without `AUTH_SECRET` the server uses a built-in development secret and warns about it. Always set it before using the server at a venue.
