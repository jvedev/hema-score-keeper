import type { ContentRef, RingState } from "./state.js";
import { VIEW_VERSION, type BlockPlacement, type ScreenKind, type ViewLayout } from "./views.js";

export interface DefaultTemplates {
  views: Record<string, { name: string; kind: ScreenKind; layout: ViewLayout }>;
  collections: Record<string, { name: string; items: { view: string; seconds: number }[] }>;
  rules: Record<ScreenKind, Record<RingState, ContentRef>>;
}

const hall = (block: string, size?: BlockPlacement["size"]): BlockPlacement => (size ? { block, style: "hall", size } : { block, style: "hall" });
const overlay = (block: string): BlockPlacement => ({ block, style: "overlay" });

const view = (key: string): ContentRef => ({ type: "VIEW", key });
const collection = (key: string): ContentRef => ({ type: "COLLECTION", key });

/**
 * The built-in templates every Event starts with (spec 5.2), so every screen works without setup. Seeded per Event
 * and marked with their key, so the editor (later) can copy from them.
 */
export const DEFAULTS: DefaultTemplates = {
  views: {
    scoreboard: {
      name: "Scoreboard",
      kind: "HALL",
      layout: {
        version: VIEW_VERSION,
        type: "FULL",
        regions: {
          top: [hall("banner")],
          left: [hall("nameplate-left")],
          centre: [hall("score", "L"), hall("warnings")],
          right: [hall("nameplate-right")],
          bottom: [hall("phase"), hall("clock", "L"), hall("on-call")],
        },
      },
    },
    result: {
      name: "Result",
      kind: "HALL",
      layout: { version: VIEW_VERSION, type: "FULL", regions: { top: [hall("banner")], centre: [hall("result", "L")], bottom: [hall("on-call")] } },
    },
    "on-call": {
      name: "On call",
      kind: "HALL",
      layout: { version: VIEW_VERSION, type: "FULL", regions: { top: [hall("banner")], centre: [hall("on-call", "L")] } },
    },
    idle: {
      name: "Banner and schedule",
      kind: "HALL",
      layout: { version: VIEW_VERSION, type: "FULL", regions: { top: [hall("banner", "L")], centre: [hall("schedule")] } },
    },
    "live-bars": {
      name: "Live bars",
      kind: "OVERLAY",
      layout: {
        version: VIEW_VERSION,
        type: "BARS",
        regions: {
          top: [overlay("banner"), overlay("phase"), overlay("clock")],
          bottom: [overlay("nameplate-left"), overlay("score"), overlay("warnings"), overlay("nameplate-right")],
        },
      },
    },
    "result-bar": {
      name: "Result bar",
      kind: "OVERLAY",
      layout: { version: VIEW_VERSION, type: "BARS", regions: { top: [overlay("banner")], bottom: [overlay("result")] } },
    },
    "banner-only": {
      name: "Banner only",
      kind: "OVERLAY",
      layout: { version: VIEW_VERSION, type: "BARS", regions: { top: [overlay("banner")] } },
    },
  },
  collections: {
    // Phase 3 adds standings, bracket and schedule to this rotation.
    between: { name: "Between matches", items: [{ view: "on-call", seconds: 20 }] },
  },
  rules: {
    HALL: {
      RUNNING: view("scoreboard"),
      TIMEOUT: view("scoreboard"),
      ENDED: view("result"),
      BETWEEN: collection("between"),
      IDLE: view("idle"),
    },
    OVERLAY: {
      RUNNING: view("live-bars"),
      // Overview views for timeouts and between matches arrive in phases 2–3.
      TIMEOUT: view("live-bars"),
      ENDED: view("result-bar"),
      BETWEEN: view("live-bars"),
      IDLE: view("banner-only"),
    },
  },
};
