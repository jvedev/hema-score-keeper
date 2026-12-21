import { generateToken } from "../auth.js";

/**
 * A new single-use linking code for an event participant (spec 2026-12-08 section 3.5c): 16 URL-safe characters
 * (96 random bits), unique by the column's UNIQUE constraint.
 */
export function newLinkCode(): string {
  return generateToken(12);
}
