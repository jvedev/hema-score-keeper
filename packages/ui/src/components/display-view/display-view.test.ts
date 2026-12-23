import type { DisplayValues, ViewLayout } from "@hema/display-domain";
import { afterEach, describe, expect, it } from "vitest";
import "./display-view.js";
import type { DisplayView } from "./display-view.js";

const values: DisplayValues = {
  event: { name: "Cup", logos: [] },
  ring: null,
  current: null,
  onCall: [{ label: "1", fighterLeft: "Anna", fighterRight: "Bram" }],
  lastResult: null,
  schedule: [],
  overview: null,
};

const full: ViewLayout = {
  version: 1,
  type: "FULL",
  regions: {
    bottom: [{ block: "on-call", style: "hall" }],
    top: [{ block: "banner", style: "hall" }],
    centre: [{ block: "schedule", style: "hall" }, { block: "unknown-block", style: "hall" }],
  },
};

function mount(layout: ViewLayout, kind: "HALL" | "OVERLAY" = "HALL"): DisplayView {
  const view = document.createElement("display-view") as DisplayView;
  view.kind = kind;
  view.layout = layout;
  view.values = values;
  document.body.append(view);
  return view;
}

describe("<display-view>", () => {
  afterEach(() => document.body.replaceChildren());

  it("display-view renders regions of a FULL layout in order", () => {
    const view = mount(full);
    const regions = [...view.shadowRoot!.querySelectorAll<HTMLElement>(".region")].map((region) => region.dataset.region);
    expect(regions).toEqual(["top", "left", "centre", "right", "bottom"]);
    const centre = view.shadowRoot!.querySelector(".region-centre")!;
    // The unknown block leaves no trace; the known one renders.
    expect(centre.querySelectorAll(".blk")).toHaveLength(1);
    expect(view.shadowRoot!.querySelector(".region-bottom")!.textContent).toContain("Anna");
  });

  it("a view without side blocks gives the centre the whole width", () => {
    const view = mount(full);
    expect(view.shadowRoot!.querySelector<HTMLElement>(".display")!.dataset.sides).toBe("none");
    view.layout = { ...full, regions: { ...full.regions, left: [{ block: "nameplate-left", style: "hall" }] } };
    expect(view.shadowRoot!.querySelector<HTMLElement>(".display")!.dataset.sides).toBe("some");
  });

  it("a BARS layout has only its top and bottom bars", () => {
    const view = mount({ version: 1, type: "BARS", regions: { top: [{ block: "banner", style: "overlay" }], centre: [{ block: "on-call", style: "overlay" }] } }, "OVERLAY");
    const regions = [...view.shadowRoot!.querySelectorAll<HTMLElement>(".region")].map((region) => region.dataset.region);
    expect(regions).toEqual(["top", "bottom"]);
    expect(view.shadowRoot!.querySelector(".display")!.classList.contains("kind-overlay")).toBe(true);
  });

  it("re-renders only the regions whose values changed", () => {
    const view = mount(full);
    const top = view.shadowRoot!.querySelector(".region-top")!.firstElementChild;
    const bottom = view.shadowRoot!.querySelector(".region-bottom")!.firstElementChild;
    view.values = { ...values, onCall: [{ label: "2", fighterLeft: "Carla", fighterRight: "Dirk" }] };
    expect(view.shadowRoot!.querySelector(".region-top")!.firstElementChild).toBe(top);
    expect(view.shadowRoot!.querySelector(".region-bottom")!.firstElementChild).not.toBe(bottom);
    expect(view.shadowRoot!.querySelector(".region-bottom")!.textContent).toContain("Carla");
  });
});
