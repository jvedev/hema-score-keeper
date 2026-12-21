import qrcode from "qrcode-generator";
import { escapeHtml } from "./escape-html.js";

/** Modules of white around the code; phones need it to find the code on a dark page. */
const QUIET_ZONE = 4;

/**
 * `text` as a QR code in inline SVG: dark modules on a white plate with a quiet zone, so it scans in
 * the dark theme. `label` is the accessible name. Returns "" when the text is too long to encode.
 */
export function qrSvg(text: string, label: string): string {
  try {
    const code = qrcode(0, "M");
    code.addData(text);
    code.make();
    const count = code.getModuleCount();
    const size = count + QUIET_ZONE * 2;
    let modules = "";
    for (let row = 0; row < count; row++) {
      for (let column = 0; column < count; column++) {
        if (code.isDark(row, column)) {
          modules += `M${column + QUIET_ZONE} ${row + QUIET_ZONE}h1v1h-1z`;
        }
      }
    }
    return `<svg class="qr" viewBox="0 0 ${size} ${size}" role="img" aria-label="${escapeHtml(label)}" shape-rendering="crispEdges">
      <rect class="bg" width="${size}" height="${size}" fill="#fff"></rect>
      <path class="modules" fill="#000" d="${modules}"></path>
    </svg>`;
  } catch {
    return "";
  }
}
