---
title: Accounts and the database
part: admin
manuals: system-admin
summary: The SQLite database, creating admin accounts, and resetting the development database.
---
Everything is stored in one **SQLite** database on the server; it is the only source of truth. Logo files are stored in the data folder next to it. Back up the data folder to back up everything.

- **Create an admin** on the server with the `create-admin` command (see [Installing and running the server](topic:install-and-run)). Fighters create their own accounts in the participant app.
- Accounts get rights per tournament (Access tab), per Event and per competition (co-admins); see [Accounts and signing in](topic:accounts-and-sign-in).

## Development database

For development and testing, the repository's dev database has demo data: the Event "HEMA Championship 2026" with the tournament "Open Steel Longsword", three demo competitions and the accounts `admin` and `jeroen` (password `zwaard`).

1. Stop the backend: `node .claude/skills/dev-services/scripts/manage.mjs stop backend`.
2. Reset: `npm run backend:db:reset` (a backup `dev.db.bak-<timestamp>` is kept).
3. Start everything: `node .claude/skills/dev-services/scripts/manage.mjs start`.
