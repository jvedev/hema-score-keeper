import { REGIONS, type RegionName, type ScreenKind, type ViewLayout } from "@hema/display-domain";
import blockCss from "../display-blocks/display-blocks.css?raw";
import "../display-blocks/blocks.js";
import { renderPlacement, type DisplayValues, type Translate } from "../display-blocks/registry.js";
import { t } from "../../i18n/i18n.js";
import { BaseComponent } from "../base-component/base-component.js";
import css from "./display-view.css?raw";

/**
 * One display view: the blocks of a layout in its fixed regions, drawn with the screen's values. Set `kind`,
 * `layout` and `values` as properties; a new `values` redraws only the regions whose HTML changed, so a clock tick
 * does not rebuild the banner (and its logos). Shows no controls and fires no events.
 */
export class DisplayView extends BaseComponent {
  #layout: ViewLayout | null = null;
  #values: DisplayValues | null = null;
  #kind: ScreenKind = "HALL";
  #skeleton = "";
  #regionHtml = new Map<RegionName, string>();

  set layout(layout: ViewLayout | null) {
    this.#layout = layout;
    this.#draw();
  }

  get layout(): ViewLayout | null {
    return this.#layout;
  }

  set values(values: DisplayValues | null) {
    this.#values = values;
    this.#draw();
  }

  get values(): DisplayValues | null {
    return this.#values;
  }

  set kind(kind: ScreenKind) {
    this.#kind = kind;
    this.#draw();
  }

  get kind(): ScreenKind {
    return this.#kind;
  }

  connectedCallback(): void {
    this.onLocaleChange(() => {
      this.#regionHtml.clear();
      this.#draw();
    });
    this.#draw();
  }

  #draw(): void {
    const layout = this.#layout;
    const values = this.#values;
    if (!layout || !values) return;
    const regions = REGIONS[layout.type] ?? REGIONS.FULL;
    const skeleton = `${layout.type}|${this.#kind}`;
    if (skeleton !== this.#skeleton) {
      const cells = regions.map((name) => `<div class="region region-${name}" data-region="${name}"></div>`).join("");
      this.render(`${css}\n${blockCss}`, `<div class="display type-${layout.type.toLowerCase()} kind-${this.#kind.toLowerCase()}">${cells}</div>`);
      this.#skeleton = skeleton;
      this.#regionHtml.clear();
    }
    // A view without side blocks gives the centre the whole width.
    const sides = (layout.regions.left?.length ?? 0) + (layout.regions.right?.length ?? 0) > 0 ? "some" : "none";
    const display = this.queryRoot<HTMLElement>(".display");
    if (display.dataset.sides !== sides) display.dataset.sides = sides;
    for (const name of regions) {
      const html = (layout.regions[name] ?? []).map((placement) => renderPlacement(placement, values, t as Translate)).join("");
      if (this.#regionHtml.get(name) === html) continue;
      this.queryRoot<HTMLElement>(`.region-${name}`).innerHTML = html;
      this.#regionHtml.set(name, html);
    }
  }
}

if (!customElements.get("display-view")) {
  customElements.define("display-view", DisplayView);
}
