# Windows .exe with a landing page and the manual — plan

User request (2026-11-22): after the current bug fixes, package the whole system as a Windows .exe that can be
sent to someone to try out and run on any Windows PC, with a landing page for all apps and the help (manual)
available. Not started; do the bug fixes first.

## What exists today

- `npm run package:windows` (`scripts/package-windows.mjs`, needs Node ≥ 22 and the .NET 10 SDK on the build machine)
  builds `artifacts/windows/<package>/`: the built apps and backend, a bundled `runtime/node.exe`, the native
  `better-sqlite3`, `CreateAdmin.cmd`, and `HemaScoreKeeper.Launcher.exe` (C# project in
  `deployment/windows-launcher/`). The launcher starts the server, creates an `AUTH_SECRET` and prints LAN addresses.
- The backend's `GET /` (`apps/backend/src/server.ts`) is a bare HTML list of the five apps.
- The manual is served at `/manual/` when `docs/manual/site` exists next to the backend (`manualMount()` in
  `apps/backend/src/static-apps.ts`, resolves `APP_ROOT/../../docs/manual/site`). The package does not copy it yet.

## Steps (proposal)

1. **Landing page** at `/`: a real page (title, one card per app with what it is for and who uses it, the manual
   with links to the role manuals, the server's LAN address / QR code for phones, version). Keep it a static,
   dependency-free page served by the backend; same look as the manual.
2. **Manual in the package**: copy `docs/manual/site` to `<server>/docs/manual/site` in `package-windows.mjs`
   (then `manualMount()` finds it unchanged); also in `build:deployment` for hosted servers; check `/manual/` in
   the deployment route verification.
3. **One file to send**: decide between a zip of the package folder and a single self-extracting/installer .exe
   (e.g. the launcher as a self-contained single-file .NET app that unpacks the server on first start). Must run on
   a clean Windows 10/11 PC without Node or .NET installed — verify the launcher is published self-contained.
4. **First start for a tester**: no command line. The launcher should create the first admin itself (ask for a
   name/password, or create a demo database with the seed + `docs/manual/demo-data.mjs` data on request) and open
   the landing page in the browser.
5. **Check on a clean PC / VM**: start, landing page, every app, the manual (search works; "Ask the manual" works on
   `http://localhost`), phones over the LAN (firewall prompt for TCP 3001), stop and restart with data kept.

## Status / next

- 2026-11-22: plan written; waiting for the bug fixes.
- 2026-11-22: **built** (user go-ahead relayed after the bug fixes, up to cd447c1):
  - Landing page at `/` (`apps/backend/src/landing-page.ts`, test in `apps/backend/test/static-apps.test.ts`): a
    card per app, the manual and role manuals, LAN addresses for phones.
  - `npm run package:windows` now also copies `docs/manual/site` into the server, writes the server + Node runtime
    as `payload.tar.gz` (own Node tar writer; Windows' tar.exe crashed on npm's junctions) and publishes the .NET
    launcher self-contained single-file with that payload embedded: **one file**
    `artifacts/windows/HemaScoreKeeper-0.1.0-win-x64.exe`, **87 MB**. The folder package is only kept with
    `HEMASCORE_KEEP_FOLDER=1`.
  - Launcher (`deployment/windows-launcher/Program.cs`): unpacks the payload once per version to
    the `app` folder inside `%LOCALAPPDATA%\HemaScoreKeeper` (one subfolder per version; old ones removed), data stays in
    `%LOCALAPPDATA%\HemaScoreKeeper`; on the first start it asks for the administrator in its console
    (`create-admin.mjs`, password hidden) and remembers that in `admin-created.txt`; then opens the browser.
  - Verified by the build: folder launcher smoke (data and secret survive restart) and the single exe started alone
    from an empty folder (unpacks, landing page with apps + manual, `/manual/complete.html`).
  - Not verified: the interactive admin prompt (the build test runs with redirected input, which skips it); a run
    on a clean PC without .NET/Node (the exe is self-contained, so it should work); SmartScreen behaviour.
  - The exe is **not code-signed**: SmartScreen shows "Windows protected your PC" → More info → Run anyway.
    Signing needs a code-signing certificate (not available).
- Next: try the exe on another PC (first-admin prompt, firewall prompt, phones over Wi-Fi); optionally sign it.
