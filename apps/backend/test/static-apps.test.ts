import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { manualMount, registerStaticApps } from "../src/static-apps.js";

describe("production app hosting", () => {
  it("serves app assets and deep links without intercepting API routes", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "hema-static-"));
    await mkdir(path.join(root, "assets"));
    await writeFile(path.join(root, "index.html"), "<main>app shell</main>");
    await writeFile(path.join(root, "assets", "main.js"), "console.log('app');");
    const app = Fastify();
    app.get("/api/v1/health", async () => ({ ok: true }));
    registerStaticApps(app, [{ id: "sample", base: "/sample/", root }]);

    try {
      const home = await app.inject({ method: "GET", url: "/sample/" });
      expect(home.statusCode).toBe(200);
      expect(home.body).toContain("app shell");
      expect(home.headers["cache-control"]).toContain("max-age=0");

      const deepLink = await app.inject({
        method: "GET",
        url: "/sample/ring/token",
        headers: { accept: "text/html" },
      });
      expect(deepLink.statusCode).toBe(200);
      expect(deepLink.body).toContain("app shell");

      const deepLinkWildcard = await app.inject({
        method: "GET",
        url: "/sample/events/015314f2-190a-4868-a96c-b5d77111bd0c",
        headers: { accept: "*/*" },
      });
      expect(deepLinkWildcard.statusCode).toBe(200);
      expect(deepLinkWildcard.body).toContain("app shell");

      const deepLinkNoAccept = await app.inject({
        method: "GET",
        url: "/sample/events/015314f2-190a-4868-a96c-b5d77111bd0c",
      });
      expect(deepLinkNoAccept.statusCode).toBe(200);
      expect(deepLinkNoAccept.body).toContain("app shell");

      const asset = await app.inject({ method: "GET", url: "/sample/assets/main.js" });
      expect(asset.statusCode).toBe(200);
      expect(asset.body).toContain("console.log");

      const missingAsset = await app.inject({
        method: "GET",
        url: "/sample/assets/missing.js",
        headers: { accept: "text/html" },
      });
      expect(missingAsset.statusCode).toBe(404);

      const noSlash = await app.inject({ method: "GET", url: "/sample", headers: { accept: "text/html" } });
      expect(noSlash.statusCode).toBe(200);
      expect(noSlash.body).toContain("app shell");

      const api = await app.inject({ method: "GET", url: "/api/v1/health" });
      expect(api.statusCode).toBe(200);
      expect(api.json()).toEqual({ ok: true });
    } finally {
      await app.close();
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("user manual hosting", () => {
  it("mounts the generated manual at /manual/ only when it has been built", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "hema-manual-"));
    try {
      expect(manualMount(root)).toEqual([]);
      await writeFile(path.join(root, "index.html"), "<main>manual</main>");
      expect(manualMount(root)).toEqual([{ id: "manual", base: "/manual/", root }]);
      const app = Fastify();
      registerStaticApps(app, manualMount(root));
      const page = await app.inject({ method: "GET", url: "/manual/" });
      expect(page.statusCode).toBe(200);
      expect(page.body).toContain("manual");
      await app.close();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("landing page", () => {
  it("links every app, the manual when present, and the LAN addresses", async () => {
    const { renderLandingPage } = await import("../src/landing-page.js");
    const apps = [{ id: "event-admin", base: "/event-admin/" }, { id: "score-keeper", base: "/score-keeper/" }];
    const html = renderLandingPage({ apps, manual: true, port: 3001, addresses: ["192.168.1.10"] });
    expect(html).toContain('href="/event-admin/"');
    expect(html).toContain('href="/score-keeper/"');
    expect(html).toContain('href="/manual/complete.html"');
    expect(html).toContain("http://192.168.1.10:3001/");
    expect(renderLandingPage({ apps, manual: false, addresses: [] })).not.toContain("/manual/");
  });
});
