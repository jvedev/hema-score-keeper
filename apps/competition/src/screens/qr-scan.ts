import { escapeHtml, t } from "@hema/ui";

/**
 * The desk's "Scan code" (plan phase 5, decision 11): the browser's own `BarcodeDetector` with the camera, in a
 * full-screen overlay. No npm package; Chromium/Android only, so the button appears only after `qrScanAvailable()`.
 * Needs a camera and a browser, so it is not unit-tested; parsing the text is `parseParticipantQr` in mappers/desk.ts.
 */

interface DetectedBarcode {
  rawValue: string;
}

interface BarcodeDetectorInstance {
  detect(source: HTMLVideoElement): Promise<DetectedBarcode[]>;
}

interface BarcodeDetectorClass {
  new (options?: { formats: string[] }): BarcodeDetectorInstance;
  getSupportedFormats(): Promise<string[]>;
}

function detectorClass(): BarcodeDetectorClass | null {
  const candidate = (window as unknown as { BarcodeDetector?: BarcodeDetectorClass }).BarcodeDetector;
  return typeof candidate === "function" ? candidate : null;
}

/** Whether this browser can read QR codes from the camera. */
export async function qrScanAvailable(): Promise<boolean> {
  const Detector = detectorClass();
  if (!Detector || !navigator.mediaDevices?.getUserMedia) return false;
  try {
    return (await Detector.getSupportedFormats()).includes("qr_code");
  } catch {
    return false;
  }
}

/**
 * Opens the camera overlay. `onText` gets each code read; it returns a message to show (keep scanning) or null to
 * close the overlay (found). Returns a function that closes it (also stops the camera); safe to call twice.
 */
export function openQrScanner(onText: (text: string) => string | null): () => void {
  const Detector = detectorClass();
  const overlay = document.createElement("div");
  overlay.className = "qr-scan";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", t("app.desk.scan.title"));
  overlay.innerHTML = `<div class="qr-scan-bar">
      <strong>${escapeHtml(t("app.desk.scan.title"))}</strong>
      <button type="button" class="primary" data-close>${escapeHtml(t("app.desk.scan.close"))}</button>
    </div>
    <video playsinline muted></video>
    <p class="qr-scan-status" aria-live="polite">${escapeHtml(t("app.desk.scan.hint"))}</p>`;
  document.body.append(overlay);
  const video = overlay.querySelector("video")!;
  const status = overlay.querySelector<HTMLElement>(".qr-scan-status")!;

  let stream: MediaStream | null = null;
  let timer: number | null = null;
  let closed = false;

  const close = (): void => {
    if (closed) return;
    closed = true;
    if (timer !== null) window.clearTimeout(timer);
    stream?.getTracks().forEach((track) => track.stop());
    video.srcObject = null;
    overlay.remove();
    document.removeEventListener("keydown", onKey);
  };
  const onKey = (event: KeyboardEvent): void => {
    if (event.key === "Escape") close();
  };
  document.addEventListener("keydown", onKey);
  overlay.querySelector<HTMLButtonElement>("[data-close]")!.addEventListener("click", close);

  if (!Detector) {
    status.textContent = t("app.desk.scan.noCamera", { message: "BarcodeDetector" });
    return close;
  }
  const detector = new Detector({ formats: ["qr_code"] });

  const scan = async (): Promise<void> => {
    if (closed) return;
    try {
      if (video.readyState >= 2) {
        for (const code of await detector.detect(video)) {
          const message = onText(code.rawValue);
          if (message === null) {
            close();
            return;
          }
          status.textContent = message;
        }
      }
    } catch {
      // A frame that cannot be read; try the next one.
    }
    if (!closed) timer = window.setTimeout(() => void scan(), 250);
  };

  void navigator.mediaDevices
    .getUserMedia({ video: { facingMode: "environment" }, audio: false })
    .then(async (media) => {
      if (closed) {
        media.getTracks().forEach((track) => track.stop());
        return;
      }
      stream = media;
      video.srcObject = media;
      await video.play();
      void scan();
    })
    .catch((error: unknown) => {
      status.textContent = t("app.desk.scan.noCamera", { message: error instanceof Error ? error.message : String(error) });
    });

  return close;
}
