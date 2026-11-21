import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

/** Logos are at most this big (2 MB). */
export const MAX_LOGO_BYTES = 2 * 1024 * 1024;

export type LogoContentType = "image/png" | "image/jpeg" | "image/webp";
export const LOGO_CONTENT_TYPES: readonly LogoContentType[] = ["image/png", "image/jpeg", "image/webp"];

/**
 * The bytes really are the image type they claim to be. No SVG (or anything else) gets in under an image label, so
 * nothing that can carry a script is ever served from the logo route.
 */
export function matchesSignature(contentType: LogoContentType, bytes: Buffer): boolean {
  switch (contentType) {
    case "image/png":
      return bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    case "image/jpeg":
      return bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    case "image/webp":
      return bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP";
  }
}

/** Where logo files live: `<data dir>/logos/<id>`, beside the database and outside replaceable release files. */
export class LogoFiles {
  constructor(private readonly dataDir: string) {}

  #path(id: string): string {
    // Ids are server-made UUIDs; anything with a path separator is refused rather than resolved.
    if (!/^[0-9a-zA-Z-]+$/.test(id)) throw new Error("Invalid logo id.");
    return path.join(this.dataDir, "logos", id);
  }

  async write(id: string, bytes: Buffer): Promise<void> {
    await mkdir(path.join(this.dataDir, "logos"), { recursive: true });
    await writeFile(this.#path(id), bytes);
  }

  /** The file's bytes, or null when it is gone. */
  async read(id: string): Promise<Buffer | null> {
    try {
      return await readFile(this.#path(id));
    } catch {
      return null;
    }
  }

  async remove(ids: readonly string[]): Promise<void> {
    await Promise.all(ids.map((id) => rm(this.#path(id), { force: true })));
  }
}
