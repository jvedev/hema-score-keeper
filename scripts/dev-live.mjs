import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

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
  const writePrefixed = (stream, chunk) => {
    const text = prefix + chunk.toString().replace(/\n/g, "\n" + prefix);
    stream.write(text.endsWith(prefix) ? text.slice(0, -prefix.length) : text);
  };
  child.stdout.on("data", (chunk) => writePrefixed(process.stdout, chunk));
  child.stderr.on("data", (chunk) => writePrefixed(process.stderr, chunk));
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

  // Restart the server automatically when dist changes.
  run("backend", process.execPath, ["--watch", "dist/server.js"], {
    cwd: backendDir,
    env: {
      APP_DATA_DIR: path.join(backendDir, "data"),
      DATABASE_URL: "file:./dev.db",
      HOST: "0.0.0.0",
      PORT: "3001",
      NODE_ENV: "development",
    },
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
