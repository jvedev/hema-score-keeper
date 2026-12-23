/** Where the participant app lives when `VITE_PARTICIPANT_APP_URL` is not set: next to this app, as deployed. */
export const PARTICIPANT_APP_PATH = "/hema-score-keeper/competition";

/** The ring path: `/ring/<token>`. Null for any other path. */
export function ringTokenFromPath(pathname: string): string | null {
  const match = /^\/ring\/([^/]+)\/?$/.exec(pathname);
  if (!match) {
    return null;
  }
  try {
    return decodeURIComponent(match[1]!);
  } catch {
    return null;
  }
}

/** Ring mode moved to the participant app; ring links and QR codes with this app's address go on to it. */
export function participantRingUrl(ringToken: string, configured: string | undefined, origin: string): string {
  const base = (configured?.trim() || `${origin}${PARTICIPANT_APP_PATH}`).replace(/\/+$/, "");
  return `${base}/ring/${encodeURIComponent(ringToken)}`;
}
