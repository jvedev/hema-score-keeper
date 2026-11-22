# Deploying to Alwaysdata — step by step

Goal: the five apps (participant app, competition admin, score keeper, event admin, display
screens), the API and the user manual (`/manual/`) running from **one Node.js site** on
[Alwaysdata](https://www.alwaysdata.com/), over HTTPS (needed for the installable app and Web Push).

> **Honest status.** This guide is written from the repo and from Alwaysdata's documentation.
> **It has never been run on a real account.** Everything marked **⚠ not verified** is something
> the documentation did not state clearly or that cannot be checked from the repo. If a step
> does not behave as written, go to [Troubleshooting](#troubleshooting) and note what you saw.
> Technical background that is not Alwaysdata-specific: [competition-deploy.md](competition-deploy.md).

Replace `ACCOUNT` everywhere with your Alwaysdata account name (it is also your SSH user name).

## 0. What the repo gives you (checked in code)

| Fact | Source |
| --- | --- |
| Node ≥ 22, npm ≥ 10 | `package.json` `engines` |
| One server serves all apps + API + manual | `apps/backend/src/server.ts`, `static-apps.ts` |
| Apps are mounted at `/hema-score-keeper/competition/`, `/competition-admin/`, `/score-keeper/`, `/event-admin/`, `/display/`; API at `/api/v1/` | `deployment/apps.json` |
| Server listens on `IP` (or `HOST`) and `PORT`; falls back to `0.0.0.0:3001` | `server.ts` (`start()`) |
| `/manual/` is served from the **committed** folder `docs/manual/site` — no extra build step; if the folder is missing the manual is simply absent | `static-apps.ts` `manualMount()`; `build:deployment` does **not** build it |
| Data lives in `APP_DATA_DIR` (default `apps/backend/data`); `DATABASE_URL=file:./dev.db` resolves inside it | `app-root.ts`, `native-database.ts` |
| Without `AUTH_SECRET` the server only warns and uses an insecure built-in secret | `server.ts` |
| Web Push needs `WEB_PUSH_PUBLIC_KEY`, `WEB_PUSH_PRIVATE_KEY`, `WEB_PUSH_SUBJECT`; the push worker runs **inside the server process** | `live/push-notifications.ts` |
| `build:deployment` builds every workspace with the mock API off and then verifies all five apps (root, deep link, asset) | `scripts/build-deployment.mjs`, `verify-deployment-build.mjs` |
| The database is created from the baseline schema on first start; a database from an older schema is **refused** (no migrations yet) | `schema.ts`, `competition-deploy.md` |

## 1. Choose a plan (read this before you start)

Figures from Alwaysdata's plan pages (checked 2026-11-22; prices and limits change, re-check):

| Plan | Disk | RAM | Notes |
| --- | --- | --- | --- |
| Free (0 €) | 1 GB | 256 MB | Node.js sites allowed. No "Services". Backups kept 3 days. |
| Plus – Small and up (from ~5 €/month excl. VAT) | up to 50 GB | from 1 GB | Services allowed. Backups 7+ days. |

Why it matters for this app:

- **Build memory (⚠ not verified).** `npm ci` + the TypeScript/Vite builds of ~10 workspaces may
  need more than 256 MB RAM and a good part of 1 GB disk (`node_modules` of a monorepo is large).
  If the build is killed (`Killed`, exit 137) or the disk is full, upgrade the plan for a month, or
  see [Troubleshooting](#troubleshooting).
- **Idle stop.** Alwaysdata stops a site that gets no requests for **30 minutes by default** (the
  limit is configurable; see the *Limits* page). The first request afterwards starts it again
  (a few seconds). That is fine for scoring, but the **Web Push worker only runs while the process
  runs** — queued on-deck alerts are not sent while the site sleeps. ⚠ whether this idle stop
  applies to Node sites on the Free plan is not stated in the docs. For an event day, use a paid
  plan and raise/disable the idle time, or open the site a few minutes before the event and keep a
  screen (e.g. the display) open.
- Only **one instance** of a site runs at a time — which is what SQLite needs. Do not try to run
  several instances.

## 2. Create the account and the SSH user

1. Sign up at <https://www.alwaysdata.com/en/> and confirm your e-mail. Choose a plan (above).
   Note your **account name** (`ACCOUNT`).
2. In the admin panel (<https://admin.alwaysdata.com/>) open **Remote access → SSH/SFTP**.
   A user named `ACCOUNT` exists by default. Edit it and set a **password** (required for the first
   connection). Shell: `/bin/bash`.
3. From your PC (Git Bash, cmd or Windows Terminal — not PowerShell scripts):

   ```text
   ssh ACCOUNT@ssh-ACCOUNT.alwaysdata.net
   ```

   Accept the fingerprint (compare with the one shown in **Remote access → SSH/SFTP**), enter the
   password. **Check:** you get a prompt in `/home/ACCOUNT`. Run `node -v` (will be the default
   version for now).
   *If it fails:* wrong password, or the user is disabled in the panel; the host is
   `ssh-ACCOUNT.alwaysdata.net`, port 22.
4. Recommended: set up key login later (`ssh-keygen` on your PC, then `ssh-copy-id` or paste the
   public key into the user's page — see Alwaysdata's "Using SSH keys" page).

## 3. Node version

1. In the admin panel, **Environment → Node.js**: choose **22** (or 24) as default version.
   (Per site there is also a version choice under **Web → Sites → your site**; use the same one.)
2. **Check:** reconnect over SSH (or `exec bash -l`) and run `node -v` → `v22.x` or higher, and
   `npm -v` → 10 or higher.
   If still older: the default did not apply to your login shell; use `NODEJS_VERSION=22 node -v`
   for one-off commands, and make sure the **site** itself has version 22 (section 8).
   Always call `node`, never `nodejs`.

## 4. Get the code

Folder used below: `/home/ACCOUNT/hema-score-keeper` (the release; replaceable).
Data goes elsewhere (section 6).

> **Before this works:** the branch with the deployment work (`jetbrains-ai` at time of writing)
> must be pushed to GitHub — the repo is `https://github.com/jvedev/hema-score-keeper`. It is
> **not pushed yet**; push (or merge to `master`) first. Use that branch name in `-b` below.

### Public repo (HTTPS, simplest)

```text
cd ~
git clone -b jetbrains-ai https://github.com/jvedev/hema-score-keeper.git
```

### Private repo (deploy key over SSH)

1. On the server: `ssh-keygen -t ed25519 -C "alwaysdata-deploy" -f ~/.ssh/hema_deploy -N ""`
2. `cat ~/.ssh/hema_deploy.pub` and copy the line.
3. GitHub → the repo → **Settings → Deploy keys → Add deploy key**. Title `alwaysdata`, paste the key,
   leave **Allow write access** off.
4. Tell SSH to use it: `nano ~/.ssh/config` and add

   ```text
   Host github.com
     IdentityFile ~/.ssh/hema_deploy
     IdentitiesOnly yes
   ```

   then `chmod 600 ~/.ssh/config`.
5. `git clone -b jetbrains-ai git@github.com:jvedev/hema-score-keeper.git ~/hema-score-keeper`
   (answer `yes` to the GitHub fingerprint question).

**Check:** `ls ~/hema-score-keeper/docs/manual/site/index.html` exists (the manual) and
`git -C ~/hema-score-keeper log -1 --oneline` shows the expected commit.
*Fails:* `Permission denied (publickey)` → key not added as deploy key, or `~/.ssh/config`
wrong; test with `ssh -T git@github.com`.

(Alwaysdata has no built-in Git deploy button in its docs that I could find; plain `git` over SSH is used.)

## 5. Install and build

```text
cd ~/hema-score-keeper
npm ci
npm run build:deployment
npm prune --omit=dev
```

- `npm ci` also compiles/downloads the native `better-sqlite3`. It normally downloads a prebuilt
  Linux binary; if that is not available it compiles from source (needs `python3`, `make`, `g++` —
  ⚠ not verified on Alwaysdata).
- `build:deployment` ends with lines `Verified competition: …` for all **five** apps, `Verified
  removed Tournament-admin path returns 404.` and `Verified API route remains reachable.`
  **That is your success check.**
- `npm prune --omit=dev` frees disk; **the next update must run `npm ci` again** (section 11),
  because the build tools are dev dependencies.
- Takes several minutes. Run `du -sh ~` afterwards to see the disk used.

**Check native module:**

```text
node -e "const D=require('better-sqlite3');const d=new D(':memory:');console.log(d.prepare('select sqlite_version() v').get())"
```

Prints `{ v: '3.…' }`.

*If `npm ci` fails on better-sqlite3 (`gyp ERR`, `make: not found`, `python not found`):*
1. `node -v` must be ≥ 22 (prebuilt binaries target current LTS).
2. Retry once: `npm rebuild better-sqlite3 --build-from-source`.
3. If compilers are missing and you cannot install them (no root, no sudo): contact Alwaysdata
   support and ask for build tools / which node version has prebuilt binaries. Copy the first error
   lines for them.

*If `Killed` / out of memory:* upgrade the plan temporarily, or retry with
`NODE_OPTIONS=--max-old-space-size=200 npm run build:deployment`.
*If `ENOSPC` / quota:* free space (`rm -rf ~/.npm/_cacache`), or a bigger plan.

## 6. Persistent data folder and environment file

Keep data outside the release folder, so replacing the release never touches it:

```text
mkdir -p ~/data/hema-score-keeper
mkdir -p ~/backups/hema-score-keeper
```

### Generate secrets (on the server, in `~/hema-score-keeper`)

```text
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

Run it twice if you want a separate `AUTH_EMAIL_PEPPER`. For Web Push keys:

```text
cd ~/hema-score-keeper && npx web-push generate-vapid-keys
```

(`web-push` is a runtime dependency, so it is still installed after `prune`.) You get a public and
a private key. **Store all of these somewhere safe off the server** (password manager): losing
`AUTH_SECRET` signs everyone out; rotating the VAPID pair needs every fighter to re-enable alerts.

### The environment file

The repo's `start:env` script reads `apps/backend/.env` (git-ignored, so `git pull` never touches
it). Create it:

```text
nano ~/hema-score-keeper/apps/backend/.env
chmod 600 ~/hema-score-keeper/apps/backend/.env
```

Content (replace the placeholders; no spaces around `=`):

```text
APP_DATA_DIR=/home/ACCOUNT/data/hema-score-keeper
DATABASE_URL=file:./dev.db
AUTH_SECRET=<first generated value>
AUTH_EMAIL_PEPPER=<second generated value>
WEB_PUSH_PUBLIC_KEY=<public key>
WEB_PUSH_PRIVATE_KEY=<private key>
WEB_PUSH_SUBJECT=mailto:you@example.org
COMPETITION_PWA_BASE_PATH=/hema-score-keeper/competition/
```

- `WEB_PUSH_SUBJECT` must be a `mailto:` address you own (or an https URL).
- Leave out the three `WEB_PUSH_*` lines if you do not want push; the server then logs
  `Web Push is disabled` and everything else works.
- Do **not** set `IP`/`PORT` here; Alwaysdata supplies them.
- Alwaysdata's site settings may also offer an environment-variables field (⚠ exact label not
  verified); using `.env` avoids depending on it. Do not put both.

## 7. Create the first administrator

```text
cd ~/hema-score-keeper
npm run create-admin:env --workspace @hema/backend -- --username <username> --name "<Full name>"
```

It asks for a password (hidden). **Check:** it prints the database file it wrote to, which must be
`/home/ACCOUNT/data/hema-score-keeper/dev.db`. If it prints another path, `.env` is not being read
(check the file path and name). The command refuses a username that already exists.

## 8. Create the site in the admin panel

1. **Web → Sites → Add a site.**
2. Fill in:
   - **Name:** `HEMA`
   - **Addresses:** your address. The default `ACCOUNT.alwaysdata.net` should be offered (⚠ exact
     form not verified in docs); or your own domain — see section 10.
   - **Type:** `Node.js`
   - **Command:** `/usr/bin/env bash /home/ACCOUNT/hema-score-keeper/start.sh`
     — see the helper script below. (Alwaysdata's docs only show commands like
     `node /home/ACCOUNT/myapp/index.js`; whether a command with `cd`/`&&` works is ⚠ not verified,
     so a script is used.)
   - **Node.js version:** the same as in section 3 (22/24).
   - **Working directory** (if the form has the field): `/home/ACCOUNT/hema-score-keeper`.
3. Create the start script on the server **outside git** so updates never overwrite it:

   ```text
   cat > ~/start-hema.sh <<'EOF'
   #!/usr/bin/env bash
   cd /home/ACCOUNT/hema-score-keeper || exit 1
   exec npm run start:env --workspace @hema/backend
   EOF
   chmod +x ~/start-hema.sh
   ```

   (Edit `ACCOUNT` in it.) Then use this **Command**: `bash /home/ACCOUNT/start-hema.sh`
   (use this instead of the `start.sh` path above).
   `start:env` runs `node --env-file=.env dist/server.js` inside `apps/backend`; the server reads
   `IP`/`PORT` from the environment Alwaysdata provides, as the docs require.
4. Save, then press **Restart** for the site in **Web → Sites** (required after changing the site or
   its address).

**Check:** open `https://ACCOUNT.alwaysdata.net/` — it should show the start page linking the
apps. Server output: `~/admin/logs/sites/` and `~/admin/logs/http/` (files for your site). A good
start logs `HEMA backend listening on http://…`.

## 9. HTTPS

Alwaysdata creates and renews a **Let's Encrypt** certificate automatically for every address that
points to its servers and is listed under **Web → Sites**; `*.alwaysdata.net` is covered by a
default wildcard certificate.

1. **Web → Sites →** your site **→ ⚙ (modify) → SSL** → tick **Force HTTPS** (HTTP is then
   redirected at Alwaysdata's proxy). Save and restart the site.
2. **Check:** `curl -I http://ACCOUNT.alwaysdata.net/` answers a redirect (301/302) to `https://…`,
   and the browser shows the padlock.

## 10. Your own domain (optional)

1. At your DNS provider, point the name to Alwaysdata (CNAME/A records as shown in the admin panel
   under **Domains**/your site; ⚠ follow the panel's values, they are not repeated here).
2. Add **every** name (e.g. `hema.example.org`) under **Web → Sites → your site → Addresses** —
   adding a domain under *Domains* alone is not enough. Wait until the certificate is issued
   (retries every 30 min for 24 h; it needs DNS to already point at Alwaysdata). Certificates:
   **Advanced → SSL certificates**.

## 11. Acceptance checks

Replace `BASE` with `https://ACCOUNT.alwaysdata.net`.

| Check | URL / action | Expect |
| --- | --- | --- |
| Participant app | `BASE/hema-score-keeper/competition/` | app loads, can be "installed" |
| Competition admin | `BASE/competition-admin/` | sign-in |
| Score keeper | `BASE/score-keeper/` | loads |
| Event admin | `BASE/event-admin/` | sign-in |
| Display screens | `BASE/display/` | loads |
| Manual | `BASE/manual/` | manual home page |
| API | `BASE/api/v1/` … e.g. sign in through the admin app | no network errors in the browser |
| Login | sign in with the admin from section 7 | works; stays signed in after a restart of the site |
| Deep link | open `BASE/score-keeper/ring/test` directly | the app, not a 404 page |

Then an end-to-end run (use throwaway data, you can recreate the database later):

1. In the admin app create a competition/tournament, add a ring; copy the **ring link**; open it on
   a phone, sign in, claim the ring and score a few exchanges.
2. Open the **display** link of that ring on another screen: the score changes live.
3. **Push (phone, HTTPS only):** open the participant app on the phone, sign in as a fighter,
   enable alerts and accept the browser permission, close the app, then trigger an on-deck situation.
   You should get a notification. iPhone: the app must be added to the home screen first. If nothing
   arrives, check `~/admin/logs/` for `Web Push is disabled` (missing keys) and that the site was
   awake (section 1).

## 12. Updating

Take a backup first (section 13), then:

```text
cd ~/hema-score-keeper
git pull
npm ci
npm run build:deployment
npm prune --omit=dev
```

and press **Restart** on the site (**Web → Sites**). The data folder and `apps/backend/.env` are
untouched. The site is down for the few minutes the build takes; do not update during an event.

If the new version changed the database schema (see the release notes / `schema.ts`), the server
**refuses to start** with a message about recreating the database. There are no migrations before the
first production release: move the old `~/data/hema-score-keeper/dev.db` aside (keep it as backup)
and restart — this loses its data.

Local changes on the server (e.g. a hand edit) block `git pull`; there should be none — the only
server-only files (`.env`, `~/start-hema.sh`) are outside tracked files.

## 13. Backups of the SQLite database

The database is the single file `~/data/hema-score-keeper/dev.db` (plus `-wal`/`-shm` files
while the server runs). Do **not** just copy the live file; use SQLite's online backup:

```text
cd ~/hema-score-keeper
node -e "const D=require('better-sqlite3');const f='/home/ACCOUNT/backups/hema-score-keeper/dev-'+new Date().toISOString().replace(/[:.]/g,'-')+'.db';new D('/home/ACCOUNT/data/hema-score-keeper/dev.db',{readonly:true}).backup(f).then(()=>console.log('saved',f))"
```

**Check:** it prints `saved …` and the file exists (`ls -lh ~/backups/hema-score-keeper`).

- Do it **before every update** and before/after each event.
- Copy it to your own PC: from the PC, `scp ACCOUNT@ssh-ACCOUNT.alwaysdata.net:backups/hema-score-keeper/<file> .`
- Alwaysdata also keeps nightly backups of your files (read-only at `/home/ACCOUNT/admin/backup`;
  restore under **Advanced → Restore backups**; retention depends on plan: Free 3 days, Small 7).
  Those are copied with rsync while the database may be open, so treat them as a second line
  of defence, not the only one.
- Restore: stop the site (**Web → Sites → Stop**), copy a backup file over
  `~/data/hema-score-keeper/dev.db`, delete leftover `dev.db-wal` and `dev.db-shm`, start the site.
- Optional: automate the backup command with a scheduled task (**Advanced → Scheduled tasks**; ⚠
  exact label not verified; minimum interval is 1 minute).

## Troubleshooting

| Symptom | Likely cause / what to do |
| --- | --- |
| Site shows an Alwaysdata error page / 502 | The process did not start or listens on the wrong address. Read `~/admin/logs/sites/` and run the start script by hand: `bash ~/start-hema.sh` (it will listen on `0.0.0.0:3001`, press Ctrl+C). Errors there are the real cause. |
| Log: `Production entry point for … is missing` | The build did not finish (section 5) — rerun `npm run build:deployment`. |
| Log: `Cannot find module 'better-sqlite3'` / `invalid ELF header` / `NODE_MODULE_VERSION` mismatch | Native module was built for another Node version. Set Node 22 everywhere (section 3 and site), then `npm rebuild better-sqlite3`, restart. Never copy `node_modules` from Windows. |
| Log: database refused / "recreate" message | Old schema (section 12). |
| Log: `SQLITE_CANTOPEN` / permission denied | `APP_DATA_DIR` path wrong or not writable: `ls -ld ~/data/hema-score-keeper`. |
| Log: warning `AUTH_SECRET is not set` | `.env` not read: check `apps/backend/.env` exists, no typos, command uses `start:env`. |
| Everybody is signed out after an update | `AUTH_SECRET` changed or `.env` lost. |
| Site restarts / vanishes after a while | Idle stop (30 min) — see section 1; or the process crashed: read the logs. A service that crashes repeatedly may be disabled automatically (Services page). |
| `curl http://…` does not redirect | **Force HTTPS** not ticked or site not restarted. |
| Certificate error on own domain | DNS not yet pointing to Alwaysdata, or the name is missing under the site's Addresses; wait for the retries, check **Advanced → SSL certificates**. |
| Push: no notification | Not HTTPS, permission refused, keys missing in `.env`, site asleep, iPhone app not on the home screen. |
| `/manual/` is 404 | `docs/manual/site/index.html` missing in the clone (check the branch). |
| `git pull` says local changes | `git status`; discard unintended edits with `git checkout -- <file>` (never touch `.env`, it is ignored). |

## Not verified (summary)

- Never run on a real Alwaysdata account.
- Free-plan RAM/disk sufficiency for `npm ci` + build; whether the idle stop applies to Free Node sites.
- Availability of compilers (`python3`, `make`, `g++`) if `better-sqlite3` has to compile.
- Exact labels of: the site's environment/working-directory fields, scheduled tasks, the default
  `ACCOUNT.alwaysdata.net` address, and whether a site command may contain `cd`/`&&` (a script is used to avoid it).
- That the home folder is persistent (implied by Alwaysdata's nightly file backups, not stated).

## Alwaysdata pages used (docs moved to `/en/docs/…`)

- Node.js: <https://help.alwaysdata.com/en/docs/web-hosting/languages/nodejs/> and `…/nodejs/configuration/`, `…/web-hosting/languages/`
- Add a site: <https://help.alwaysdata.com/en/docs/web-hosting/sites/add-a-site/>; restart: `…/sites/restart-a-site/`
- SSH: <https://help.alwaysdata.com/en/docs/web-hosting/remote-access/ssh/> and `…/ssh/create-a-ssh-user/`
- HTTPS: `…/sites/ssl-tls/lets-encrypt/`, `…/sites/ssl-tls/redirect-http-to-https/`
- Services: <https://help.alwaysdata.com/en/docs/web-hosting/services/>
- Limits: <https://help.alwaysdata.com/en/docs/technical-specifications/limits/>, `…/execution-environment/`
- Plans: <https://help.alwaysdata.com/en/docs/admin-billing/billing/choose-its-paas/>, <https://www.alwaysdata.com/en/pricing/>
- Backups: <https://help.alwaysdata.com/en/docs/web-hosting/backups/>
