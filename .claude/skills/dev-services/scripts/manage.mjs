#!/usr/bin/env node

import { spawn, execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import http from "node:http";
import net from "node:net";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const gitRoot = path.resolve(__dirname, "..", "..", "..", "..");
// The workspace root is usually the git root, but look for the package.json with "workspaces" instead of assuming.
const repoRoot = findWorkspaceRoot(gitRoot);

function findWorkspaceRoot(root) {
  const candidates = [
    root,
    ...fs
      .readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith(".") && entry.name !== "node_modules")
      .map((entry) => path.join(root, entry.name)),
  ];
  for (const dir of candidates) {
    const pkgPath = path.join(dir, "package.json");
    if (!fs.existsSync(pkgPath)) continue;
    try {
      if (JSON.parse(fs.readFileSync(pkgPath, "utf8")).workspaces) return dir;
    } catch {
      // unreadable package.json: try the next candidate
    }
  }
  return root;
}

const LOG_DIR = path.join(os.tmpdir(), "hema-score-keeper-dev-services");
fs.mkdirSync(LOG_DIR, { recursive: true });

function isWindows() {
  return process.platform === "win32";
}

function logPath(name) {
  return path.join(LOG_DIR, `${name}.log`);
}

// On Windows, npm itself is npm.cmd - a batch file that needs its own cmd.exe, which gets a new visible
// console when the parent is hidden. Running npm's JS CLI through node.exe removes that layer.
function resolveNpmCliScript() {
  const candidate = path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js");
  return fs.existsSync(candidate) ? candidate : null;
}

const npmCliScript = isWindows() ? resolveNpmCliScript() : null;

function spawnNpm(args, options) {
  if (npmCliScript) {
    return spawn(process.execPath, [npmCliScript, ...args], options);
  }
  return spawn("npm", args, { ...options, shell: isWindows() });
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

// --- service discovery ---
// Primary source: `.claude/launch.json` (the same list the desktop app's preview tools use), so this
// script and the Browser pane agree on names, commands, ports and env. Scanning the workspaces for a
// dev script with a literal port is only the fallback for a repo without that file.

function discoverFromLaunchJson() {
  const launchPath = path.join(gitRoot, ".claude", "launch.json");
  if (!fs.existsSync(launchPath)) return null;
  const launch = readJson(launchPath);
  return (launch.configurations || [])
    .filter((config) => config.runtimeExecutable && Number.isInteger(config.port))
    .map((config) => ({
      name: config.name,
      launch: { executable: config.runtimeExecutable, args: config.runtimeArgs || [] },
      env: config.env || {},
      dir: gitRoot,
      port: config.port,
      healthPath: "/health",
      // Build steps (e.g. the backend's) finish before this clock starts; Storybook's first start is slow.
      timeoutMs: 90000,
    }));
}

function listWorkspaceDirs(globs) {
  const dirs = [];
  for (const glob of globs) {
    if (glob.endsWith("/*")) {
      const baseDir = path.join(repoRoot, glob.slice(0, -2));
      if (!fs.existsSync(baseDir)) continue;
      for (const entry of fs.readdirSync(baseDir, { withFileTypes: true })) {
        if (entry.isDirectory()) dirs.push(path.join(baseDir, entry.name));
      }
    } else {
      const dir = path.join(repoRoot, glob);
      if (fs.existsSync(dir)) dirs.push(dir);
    }
  }
  return dirs;
}

// Best-effort: a literal `.listen(PORT)` or `port: PORT` in a package's Vite config or top-level src files.
function guessPortFromSource(dir) {
  const filesToScan = [];
  for (const name of ["vite.config.ts", "vite.config.js", "vite.config.mjs"]) {
    const candidate = path.join(dir, name);
    if (fs.existsSync(candidate)) filesToScan.push(candidate);
  }
  const srcDir = path.join(dir, "src");
  if (fs.existsSync(srcDir)) {
    for (const file of fs.readdirSync(srcDir, { withFileTypes: true })) {
      if (file.isFile() && /\.(ts|js|mjs)$/.test(file.name)) filesToScan.push(path.join(srcDir, file.name));
    }
  }
  for (const file of filesToScan) {
    const text = fs.readFileSync(file, "utf8");
    const listenMatch = text.match(/\.listen\(\s*(\d{2,5})\b/);
    if (listenMatch) return Number(listenMatch[1]);
    const portFieldMatch = text.match(/\bport\s*:\s*(\d{2,5})\b/i);
    if (portFieldMatch) return Number(portFieldMatch[1]);
  }
  return undefined;
}

function discoverWorkspaceServices() {
  const rootPkg = readJson(path.join(repoRoot, "package.json"));
  const services = [];
  for (const dir of listWorkspaceDirs(rootPkg.workspaces || [])) {
    const pkgPath = path.join(dir, "package.json");
    if (!fs.existsSync(pkgPath)) continue;
    const pkg = readJson(pkgPath);
    const scripts = pkg.scripts || {};
    const scriptName = ["dev", "start"].find((candidate) => scripts[candidate]);
    if (!scriptName) continue;
    const port = guessPortFromSource(dir);
    if (!port) continue;
    services.push({
      name: pkg.name || path.basename(dir),
      launch: { executable: "npm", args: ["run", scriptName, "--workspace", pkg.name] },
      env: {},
      dir: repoRoot,
      port,
      healthPath: "/health",
      timeoutMs: 30000,
    });
  }
  return services;
}

/** All services, or only the named ones (`start backend competition-app`); an unknown name is an error. */
function discoverServices(names = []) {
  const services = discoverFromLaunchJson() ?? discoverWorkspaceServices();
  if (names.length === 0) return services;
  const unknown = names.filter((name) => !services.some((service) => service.name === name));
  if (unknown.length > 0) {
    throw new Error(`Onbekende service(s): ${unknown.join(", ")}. Bekend: ${services.map((service) => service.name).join(", ")}`);
  }
  return services.filter((service) => names.includes(service.name));
}

// --- turning a launch command into node.exe steps ---
// "npm run <script>" shells out to cmd.exe on Windows, which opens a visible console when the parent is
// hidden. So npm scripts are resolved here: `npm run x [--workspace w] [-- extra]` becomes that package's
// script, `a && b` becomes separate steps, `node ...` runs on this node.exe, and any other command runs its
// package's real JS bin through node.exe. All steps but the last (builds) run to completion first; the last
// one is the long-running server. Anything that can't be resolved falls back to npm or the shell.

/** Splits a command line into words, honouring "double" and 'single' quotes. */
function tokenize(command) {
  const tokens = [];
  let current = "";
  let quote = null;
  let inToken = false;
  for (const char of command) {
    if (quote) {
      if (char === quote) quote = null;
      else current += char;
    } else if (char === '"' || char === "'") {
      quote = char;
      inToken = true;
    } else if (/\s/.test(char)) {
      if (inToken) tokens.push(current);
      current = "";
      inToken = false;
    } else {
      current += char;
      inToken = true;
    }
  }
  if (inToken) tokens.push(current);
  return tokens;
}

function splitSteps(tokens) {
  const steps = [[]];
  for (const token of tokens) {
    if (token === "&&") steps.push([]);
    else steps[steps.length - 1].push(token);
  }
  return steps.filter((step) => step.length > 0);
}

let workspaceDirsByName = null;
function workspaceDir(name) {
  if (!workspaceDirsByName) {
    workspaceDirsByName = new Map();
    for (const dir of listWorkspaceDirs(readJson(path.join(repoRoot, "package.json")).workspaces || [])) {
      const pkgPath = path.join(dir, "package.json");
      if (fs.existsSync(pkgPath)) workspaceDirsByName.set(readJson(pkgPath).name, dir);
    }
  }
  return workspaceDirsByName.get(name) ?? null;
}

// The real executable JS file of an installed package, from its "bin" field (walking up node_modules).
function resolveBinEntry(fromDir, commandName) {
  let dir = fromDir;
  while (true) {
    const pkgDir = path.join(dir, "node_modules", commandName);
    const pkgJsonPath = path.join(pkgDir, "package.json");
    if (fs.existsSync(pkgJsonPath)) {
      let bin = readJson(pkgJsonPath).bin;
      if (bin && typeof bin === "object") bin = bin[commandName] ?? Object.values(bin)[0];
      if (typeof bin === "string") return path.join(pkgDir, bin);
    }
    // A bin whose name differs from its package (tsc -> typescript): npm's POSIX shim names the target.
    const shim = path.join(dir, "node_modules", ".bin", commandName);
    if (fs.existsSync(shim)) {
      const target = fs.readFileSync(shim, "utf8").match(/\$basedir\/([^"\s]+\.(?:c?js|mjs)|[^"\s]+\/bin\/[^"\s]+)"/);
      if (target) {
        const entry = path.join(dir, "node_modules", ".bin", target[1]);
        if (fs.existsSync(entry)) return entry;
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** One command (as tokens) run in `cwd`, as node.exe steps; null when some part can't be resolved. */
function resolveCommand(tokens, cwd, depth = 0) {
  if (depth > 8) return null;
  const steps = [];
  for (const step of splitSteps(tokens)) {
    const [commandName, ...args] = step;
    if (commandName === "npm" && args[0] === "run" && args[1]) {
      const dashDash = args.indexOf("--");
      const own = dashDash === -1 ? args.slice(2) : args.slice(2, dashDash);
      const extra = dashDash === -1 ? [] : args.slice(dashDash + 1);
      let pkgDir = cwd;
      for (let index = 0; index < own.length; index += 1) {
        const flag = own[index];
        if (flag === "--workspace" || flag === "-w") {
          pkgDir = workspaceDir(own[index + 1]);
          index += 1;
        } else if (flag.startsWith("--workspace=")) {
          pkgDir = workspaceDir(flag.slice("--workspace=".length));
        } else {
          return null; // other npm flags: leave it to npm
        }
      }
      if (!pkgDir) return null;
      const script = (readJson(path.join(pkgDir, "package.json")).scripts || {})[args[1]];
      if (!script) return null;
      const inner = resolveCommand(tokenize(script), pkgDir, depth + 1);
      if (!inner || inner.length === 0) return null;
      inner[inner.length - 1].args.push(...extra);
      steps.push(...inner);
    } else if (commandName === "node") {
      steps.push({ command: process.execPath, args, cwd });
    } else {
      const binEntry = resolveBinEntry(cwd, commandName);
      if (!binEntry) return null;
      steps.push({ command: process.execPath, args: [binEntry, ...args], cwd });
    }
  }
  return steps;
}

function buildSpawnPlan(service) {
  const { executable, args } = service.launch;
  const steps = resolveCommand([executable, ...args], service.dir);
  if (steps && steps.length > 0) return { steps };
  if (executable === "npm") return { npmArgs: args };
  return { shellCommand: [executable, ...args].join(" ") };
}

/** Runs a preparation step (a build) to completion; its output goes to the service log. */
function runStep(step, logFile, env) {
  return new Promise((resolve, reject) => {
    const fd = fs.openSync(logFile, "a");
    const child = spawn(step.command, step.args, { cwd: step.cwd, env, windowsHide: true, stdio: ["ignore", fd, fd] });
    fs.closeSync(fd);
    child.on("error", reject);
    child.on("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(`voorbereidende stap faalde (exit code ${code}); zie ${logFile}`)),
    );
  });
}

// --- readiness probes ---

function httpProbe(port, healthPath, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const req = http.get({ host: "localhost", port, path: healthPath, timeout: timeoutMs }, (res) => {
      const ok = typeof res.statusCode === "number" && res.statusCode < 500;
      res.resume();
      resolve(ok);
    });
    req.on("timeout", () => {
      req.destroy();
      resolve(false);
    });
    req.on("error", () => resolve(false));
  });
}

function tcpProbe(port, timeoutMs = 1000) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: "localhost", port, timeout: timeoutMs });
    socket.on("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.on("timeout", () => {
      socket.destroy();
      resolve(false);
    });
    socket.on("error", () => resolve(false));
  });
}

// HTTP only: a socket that accepts connections but never answers (a hung process) is "not ready".
async function isReady(service) {
  return httpProbe(service.port, service.healthPath);
}

function waitUntil(conditionFn, timeoutMs, intervalMs) {
  const start = Date.now();
  return new Promise((resolve) => {
    const tick = async () => {
      if (await conditionFn()) return resolve(true);
      if (Date.now() - start >= timeoutMs) return resolve(false);
      setTimeout(tick, intervalMs);
    };
    tick();
  });
}

// --- finding + force-stopping whatever owns a service's port ---
// No identity check: these are this project's dev ports, so whatever listens there is stopped.

function findPidsOnPort(port) {
  return new Promise((resolve) => {
    if (isWindows()) {
      execFile("netstat", ["-ano"], (err, stdout) => {
        if (err || !stdout) return resolve([]);
        const pids = new Set();
        for (const rawLine of stdout.split(/\r?\n/)) {
          const parts = rawLine.trim().split(/\s+/);
          if (parts.length < 5) continue;
          const [proto, localAddr, , state, pid] = parts;
          if (proto !== "TCP" || !/LISTENING/i.test(state) || !localAddr.endsWith(`:${port}`)) continue;
          if (/^\d+$/.test(pid) && pid !== "0") pids.add(pid);
        }
        resolve([...pids]);
      });
    } else {
      execFile("lsof", ["-ti", `tcp:${port}`, "-sTCP:LISTEN"], (err, stdout) => {
        if (err || !stdout) return resolve([]);
        resolve(stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean));
      });
    }
  });
}

function killPid(pid) {
  return new Promise((resolve) => {
    if (isWindows()) {
      // /T kills the whole tree, so no node process is left behind as an orphan.
      execFile("taskkill", ["/F", "/T", "/PID", pid], () => resolve());
    } else {
      try {
        process.kill(Number(pid), "SIGKILL");
      } catch {
        // already gone
      }
      resolve();
    }
  });
}

async function stopService(service) {
  const pids = await findPidsOnPort(service.port);
  if (pids.length === 0) {
    console.log(`[${service.name}] niets actief op poort ${service.port}`);
    return;
  }
  for (const pid of pids) {
    await killPid(pid);
    console.log(`[${service.name}] PID ${pid} op poort ${service.port} gestopt`);
  }
  // Wait until the OS really frees the port, or an immediate start sees it as still taken.
  await waitUntil(async () => !(await tcpProbe(service.port, 300)), 5000, 200);
}

function noServices() {
  console.log("Geen services gevonden (geen .claude/launch.json en geen package met een dev/start-script + herkenbare poort).");
}

async function stopAll(names) {
  const services = discoverServices(names);
  if (services.length === 0) return noServices();
  await Promise.all(services.map((service) => stopService(service)));
}

// --- starting ---
// Services start in parallel. One that crashes because something it needs isn't up yet gets retried.

const MAX_START_ATTEMPTS = 3;

async function startService(service, attempt = 1) {
  if (await isReady(service)) {
    console.log(`[${service.name}] draait al en reageert op poort ${service.port}`);
    return;
  }
  if (await tcpProbe(service.port, 300)) {
    console.log(`[${service.name}] poort ${service.port} bezet maar ongezond, wordt herstart`);
    await stopService(service);
  }

  const logFile = logPath(service.name);
  fs.writeFileSync(logFile, "", { flag: attempt === 1 ? "w" : "a" });
  const env = { ...process.env, ...service.env };
  const plan = buildSpawnPlan(service);
  const detached = (cwd) => {
    const fd = fs.openSync(logFile, "a");
    return { fd, options: { cwd, env, detached: true, windowsHide: true, stdio: ["ignore", fd, fd] } };
  };

  let child;
  if (plan.steps) {
    for (const step of plan.steps.slice(0, -1)) {
      await runStep(step, logFile, env);
    }
    const last = plan.steps[plan.steps.length - 1];
    const { fd, options } = detached(last.cwd);
    child = spawn(last.command, last.args, options);
    fs.closeSync(fd);
  } else if (plan.npmArgs) {
    const { fd, options } = detached(service.dir);
    child = spawnNpm(plan.npmArgs, options);
    fs.closeSync(fd);
  } else {
    const { fd, options } = detached(service.dir);
    child = spawn(plan.shellCommand, { ...options, shell: true });
    fs.closeSync(fd);
  }
  child.unref();

  let crashed = false;
  let readySignaled = false;
  child.once("exit", () => {
    if (!readySignaled) crashed = true;
  });

  const ready = await waitUntil(async () => crashed || isReady(service), service.timeoutMs, 500);
  readySignaled = true;
  if (ready && !crashed) {
    console.log(`[${service.name}] klaar op poort ${service.port} (log: ${logFile})`);
    return;
  }
  if (attempt < MAX_START_ATTEMPTS) {
    console.log(`[${service.name}] ${crashed ? "crashte meteen" : "niet op tijd klaar"} (poging ${attempt}/${MAX_START_ATTEMPTS}), nieuwe poging...`);
    await new Promise((resolve) => setTimeout(resolve, 2000));
    return startService(service, attempt + 1);
  }
  throw new Error(`[${service.name}] na ${MAX_START_ATTEMPTS} pogingen niet gestart. Log: ${logFile}`);
}

async function startAll(names) {
  const services = discoverServices(names);
  if (services.length === 0) return noServices();
  const results = await Promise.allSettled(services.map((service) => startService(service)));
  const failures = results
    .map((result, index) => ({ result, service: services[index] }))
    .filter(({ result }) => result.status === "rejected");
  if (failures.length > 0) {
    for (const { result, service } of failures) {
      console.error(`[${service.name}] ${result.reason?.message ?? result.reason}`);
    }
    throw new Error(`${failures.length} service(s) niet gestart.`);
  }
}

async function status(names) {
  const services = discoverServices(names);
  if (services.length === 0) return noServices();
  for (const service of services) {
    const ready = await isReady(service);
    const occupied = ready || (await tcpProbe(service.port, 300));
    const state = ready ? "klaar" : occupied ? "bezet maar ongezond" : "niet actief";
    console.log(`[${service.name}] poort ${service.port}: ${state}`);
  }
}

function list(names) {
  for (const service of discoverServices(names)) {
    const plan = buildSpawnPlan(service);
    const how = plan.steps ? `${plan.steps.length} stap(pen) via node.exe` : plan.npmArgs ? "via npm" : "via de shell";
    console.log(`${service.name}\t:${service.port}\t${[service.launch.executable, ...service.launch.args].join(" ")}\t(${how})`);
  }
}

async function runTests(names) {
  await startAll(names);
  console.log("--- npm test ---");
  await new Promise((resolve, reject) => {
    const child = spawnNpm(["test"], { cwd: repoRoot, stdio: "inherit" });
    child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`npm test faalde (exit code ${code})`))));
    child.on("error", reject);
  });
}

async function main() {
  const command = process.argv[2];
  const names = process.argv.slice(3);
  switch (command) {
    case "stop":
      await stopAll(names);
      break;
    case "start":
      await startAll(names);
      break;
    case "restart":
      await stopAll(names);
      await startAll(names);
      break;
    case "test":
      await runTests(names);
      break;
    case "status":
      await status(names);
      break;
    case "list":
      list(names);
      break;
    default:
      console.log("Gebruik: node manage.mjs <stop|start|restart|status|list|test> [service-naam ...]");
      process.exit(1);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
