import type { DisplayData } from "@hema/display-domain";
import { describe, expect, it } from "vitest";
import { DisplayClient, INVALID_POLL_MS, LOST_AFTER_MS, POLL_MS, type PollTimers } from "./display-client";
import { sampleData } from "./test-data";

class FakeTimers implements PollTimers {
  intervals: Array<{ run: () => void; ms: number; cancelled: boolean }> = [];
  every(run: () => void, ms: number) {
    const handle = { run, ms, cancelled: false };
    this.intervals.push(handle);
    return handle;
  }
  cancel(handle: unknown): void {
    (handle as { cancelled: boolean }).cancelled = true;
  }
  active() {
    return this.intervals.filter((interval) => !interval.cancelled);
  }
}

function response(status: number, body?: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function setup(answers: Array<Response | Error>) {
  let now = 1_000_000;
  const urls: string[] = [];
  const timers = new FakeTimers();
  const fetcher = (async (url: string) => {
    urls.push(url);
    const next = answers.shift() ?? new Error("offline");
    if (next instanceof Error) throw next;
    return next;
  }) as unknown as typeof fetch;
  const client = new DisplayClient({ baseUrl: "/api/v1", token: "tok en", fetcher, timers, now: () => now });
  return { client, timers, urls, advance: (ms: number) => (now += ms), now: () => now };
}

describe("DisplayClient", () => {
  it("polls every second", async () => {
    const data = sampleData();
    const { client, timers, urls } = setup([response(200, data), response(200, data)]);
    client.start();
    await client.idle();
    expect(urls).toEqual(["/api/v1/display/tok%20en"]);
    expect(timers.active().map((interval) => interval.ms)).toEqual([POLL_MS]);
    timers.active()[0]!.run();
    await client.idle();
    expect(urls).toHaveLength(2);
    expect(client.snapshot.data?.screen.name).toBe(data.screen.name);
  });

  it("keeps last data and shows lost after 5 s", async () => {
    const data = sampleData();
    const { client, timers, advance, now } = setup([response(200, data)]);
    client.start();
    await client.idle();
    advance(LOST_AFTER_MS - 1000);
    timers.active()[0]!.run();
    await client.idle();
    expect(client.isLost(now())).toBe(false);
    advance(2000);
    timers.active()[0]!.run();
    await client.idle();
    expect(client.isLost(now())).toBe(true);
    expect(client.snapshot.data).toEqual(data);
  });

  it("a server error keeps the last data too", async () => {
    const data: DisplayData = sampleData();
    const { client, timers } = setup([response(200, data), response(500, { error: "boom" })]);
    client.start();
    await client.idle();
    timers.active()[0]!.run();
    await client.idle();
    expect(client.snapshot.data).toEqual(data);
    expect(client.snapshot.invalid).toBe(false);
  });

  it("goes to slow polling on 404 and recovers", async () => {
    const data = sampleData();
    const { client, timers } = setup([response(404, { error: "This screen link is no longer valid." }), response(200, data)]);
    client.start();
    await client.idle();
    expect(client.snapshot.invalid).toBe(true);
    expect(timers.active().map((interval) => interval.ms)).toEqual([INVALID_POLL_MS]);
    timers.active()[0]!.run();
    await client.idle();
    expect(client.snapshot.invalid).toBe(false);
    expect(timers.active().map((interval) => interval.ms)).toEqual([POLL_MS]);
  });

  it("stop cancels polling", async () => {
    const { client, timers } = setup([response(200, sampleData())]);
    client.start();
    client.stop();
    expect(timers.active()).toEqual([]);
  });
});
