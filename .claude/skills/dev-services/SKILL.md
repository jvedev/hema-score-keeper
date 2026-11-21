---
name: dev-services
description: >
  Stop, start, restart and health-check this repo's dev services (backend :3001 and the Vite apps,
  as listed in `.claude/launch.json`) in one command, using a single Node script instead of ad-hoc
  netstat/taskkill commands. Use whenever the dev stack must be (re)started — e.g. after a backend
  change or a `npm run backend:db:reset` (which needs the backend stopped first) — before a browser
  check, or to see what is running.
---

## Commands

Run from the repo root (Bash, cmd or Node — not PowerShell):

```bash
node .claude/skills/dev-services/scripts/manage.mjs status            # read-only: klaar / bezet maar ongezond / niet actief
node .claude/skills/dev-services/scripts/manage.mjs list              # services, ports and how each is started
node .claude/skills/dev-services/scripts/manage.mjs start             # start everything that isn't healthy yet, wait until ready
node .claude/skills/dev-services/scripts/manage.mjs stop              # force-stop everything
node .claude/skills/dev-services/scripts/manage.mjs restart           # stop then start everything
node .claude/skills/dev-services/scripts/manage.mjs restart backend   # only the named service(s)
node .claude/skills/dev-services/scripts/manage.mjs test              # start, then the root `npm test`
```

Every command takes optional service names (`start backend competition-admin-live`); an unknown name
is an error that lists the known ones. Services keep running after the script exits. Logs:
`<os tmpdir>/hema-score-keeper-dev-services/<name>.log`.

Typical schema change: `stop backend` → `npm run backend:db:reset` → `start backend`.

## Where the services come from

`.claude/launch.json` is the single list: name, `runtimeExecutable` + `runtimeArgs`, `port` and `env`
of each configuration. That is the same file the desktop app's preview tools (`preview_start`) use,
so both agree. Add a dev server there and this script manages it with no change. (Without a
launch.json the script falls back to scanning workspaces for a dev script with a literal port.)

Current services: `backend` (:3001), `competition-app` (:5173), `score-keeper-live` (:5180),
`competition-admin-live` (:5181), `event-admin-live` (:5182), `ui-storybook` (:6006).

## What it does

- **stop**: finds every process listening on the service's port (`netstat -ano` / `lsof`) and kills
  its whole tree (`taskkill /F /T`), then waits until the port is free. No identity check: these are
  this project's dev ports. Note this also stops a server another session or the preview pane started
  on that port.
- **start**: skips a service that already answers HTTP on its port; restarts one whose port is taken
  but doesn't answer; otherwise starts it detached and hidden and waits (up to 90 s) until it answers
  HTTP (`GET /health`, any status below 500). A service that crashes or isn't ready is retried up to
  three times. Services start in parallel.
- **No console windows on Windows**: `npm run …` would open visible `cmd.exe` windows from a hidden
  process. So the script resolves the launch command itself: `npm run <script> [--workspace <pkg>]
  [-- extra args]` becomes that package's script, `a && b` becomes separate steps, `node …` runs on
  the current `node.exe`, and other commands (vite, tsc, storybook) run their package's JS bin through
  `node.exe` (bins with another name than their package, like `tsc`, via npm's `node_modules/.bin`
  shim). All steps except the last (e.g. the backend's build) run to completion first; the last is the
  server. Only what can't be resolved falls back to npm or the shell (`list` shows which).
