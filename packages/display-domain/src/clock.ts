import type { BoutPeriod } from "@hema/competition-domain";

export interface ClockFace {
  text: string;
  negative: boolean;
  red: boolean;
  label: "TIMEOUT" | null;
}

export interface ClockFaceInput {
  period: BoutPeriod;
  remainingSeconds: number;
  /** Seconds into sudden death, else null. */
  overtimeSeconds: number | null;
  timeout: boolean;
}

/** U+2212, the real minus sign. */
export const MINUS = "−";

function minutesSeconds(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/**
 * How a screen's clock reads: a bout and the break count down; overtime (an extension or sudden death) is red, and
 * sudden death counts on as negative time (−0:07); a timeout shows no time, only its label.
 */
export function clockFace(input: ClockFaceInput): ClockFace {
  if (input.timeout) return { text: "", negative: false, red: false, label: "TIMEOUT" };
  if (input.period === "SUDDEN_DEATH") {
    return { text: `${MINUS}${minutesSeconds(input.overtimeSeconds ?? 0)}`, negative: true, red: true, label: null };
  }
  return { text: minutesSeconds(input.remainingSeconds), negative: false, red: input.period === "EXTENSION", label: null };
}
