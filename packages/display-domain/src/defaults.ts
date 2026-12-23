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
    overview: {
      name: "Overview",
      kind: "HALL",
      layout: { version: VIEW_VERSION, type: "FULL", regions: { top: [hall("banner")], centre: [hall("overview")], bottom: [hall("on-call")] } },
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
    "overlay-overview": {
      name: "Overlay overview",
      kind: "OVERLAY",
      layout: {
        version: VIEW_VERSION,
        type: "FULL",
        regions: { top: [overlay("banner"), overlay("phase"), overlay("clock")], centre: [overlay("overview")] },
      },
    },
    "overlay-next": {
      name: "Next match and overview",
      kind: "OVERLAY",
      layout: { version: VIEW_VERSION, type: "FULL", regions: { top: [overlay("banner")], centre: [overlay("overview")], bottom: [overlay("on-call")] } },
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
      TIMEOUT: view("overlay-overview"),
      ENDED: view("result-bar"),
      BETWEEN: view("overlay-next"),
      IDLE: view("banner-only"),
    },
  },
};

/** The template behind the director's "Live" button; hall screens go back to automatic instead. */
export const LIVE_VIEW_KEY = "live-bars";
/** The template behind the "Overview" button, per kind of screen. */
export const OVERVIEW_VIEW_KEYS: Record<ScreenKind, string> = { HALL: "overview", OVERLAY: "overlay-overview" };
