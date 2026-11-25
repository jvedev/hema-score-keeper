import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

function writePrefixed(stream, prefix, chunk) {
  const text = prefix + chunk.toString().replace(/\n/g, "\n" + prefix);
  stream.write(text.endsWith(prefix) ? text.slice(0, -prefix.length) : text);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";

const children = [];
let shuttingDown = false;

function run(label, command, args, options = {}) {
  const child = spawn(command, args, {
    cwd: options.cwd || root,
    env: { ...process.env, ...options.env },
    shell: true,
    stdio: ["inherit", "pipe", "pipe"],
  });
  const prefix = `[${label}] `;
  child.stdout.on("data", (chunk) => writePrefixed(process.stdout, prefix, chunk));
  child.stderr.on("data", (chunk) => writePrefixed(process.stderr, prefix, chunk));
  child.on("exit", (code) => {
    if (!shuttingDown) {
      console.error(`${prefix}exited with code ${code}`);
    }
  });
  children.push(child);
  return child;
}

function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    try { child.kill("SIGTERM"); } catch { /* ignore */ }
  }
  setTimeout(() => process.exit(0), 1000);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

// Clickable link (OSC 8) for terminals that support it.
const link = "\u001b]8;;http://localhost:3001\u0007http://localhost:3001\u001b]8;;\u0007";
console.log(`\nHEMA dev live: backend + Vite apps. Open ${link}\n`);

// Initial backend build (dependencies + TypeScript).
console.log("Building backend (first run may take a while)...");
const build = spawn(npm, ["run", "build", "--workspace", "@hema/backend"], { cwd: root, shell: true, stdio: "inherit" });
build.on("exit", (code) => {
  if (code !== 0) {
    console.error("Backend build failed; stopping.");
    shutdown();
    return;
  }
  const backendDir = path.join(root, "apps", "backend");

  // Watch TypeScript and rebuild on change.
  run("backend:tsc", npm, ["exec", "--", "tsc", "-w", "-p", "tsconfig.json"], { cwd: backendDir });

  // Restart the server automatically when dist/server.js changes.
  const serverEnv = {
    APP_DATA_DIR: path.join(backendDir, "data"),
    DATABASE_URL: "file:./dev.db",
    HOST: "localhost",
    PORT: "3001",
    NODE_ENV: "development",
  };
  let backendProc = null;
  let backendRestartTimer = null;
  const startBackend = () => {
    if (backendProc) {
      try { backendProc.kill(); } catch { /* ignore */ }
      backendProc = null;
    }
    backendProc = spawn(process.execPath, ["dist/server.js"], {
      cwd: backendDir,
      env: { ...process.env, ...serverEnv },
      shell: false,
      stdio: ["inherit", "pipe", "pipe"],
    });
    const prefix = "[backend] ";
    backendProc.stdout.on("data", (chunk) => writePrefixed(process.stdout, prefix, chunk));
    backendProc.stderr.on("data", (chunk) => writePrefixed(process.stderr, prefix, chunk));
    backendProc.on("exit", (code) => {
      if (!shuttingDown) console.error(`${prefix}exited with code ${code}`);
    });
    children.push(backendProc);
  };
  startBackend();
  fs.watchFile(path.join(backendDir, "dist", "server.js"), { interval: 500 }, () => {
    if (backendRestartTimer) clearTimeout(backendRestartTimer);
    backendRestartTimer = setTimeout(() => {
      console.log("[backend] Change detected in dist/server.js; restarting...");
      startBackend();
    }, 300);
  });

  // Vite apps.
  run("event-admin", npm, ["run", "dev", "--workspace", "@hema/event-admin", "--", "--port", "5182", "--strictPort"], {
    env: { VITE_SCORE_KEEPER_URL: "http://localhost:5180/score-keeper", VITE_DISPLAY_URL: "http://localhost:5183/display" },
  });
  run("score-keeper", npm, ["run", "dev", "--workspace", "@hema/score-keeper", "--", "--port", "5180", "--strictPort"], {
    env: { VITE_USE_MOCK_API: "false" },
  });
  run("competition-admin", npm, ["run", "dev", "--workspace", "@hema/competition-admin", "--", "--port", "5181", "--strictPort"], {});
  run("display", npm, ["run", "dev", "--workspace", "@hema/display", "--", "--port", "5183", "--strictPort"], {});
  run("competition-app", npm, ["run", "dev", "--workspace", "@hema/competition", "--", "--port", "5173", "--strictPort"], {});
});
