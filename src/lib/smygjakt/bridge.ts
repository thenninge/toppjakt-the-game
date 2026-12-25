/**
 * Smygjakt — thin postMessage bridge types for the embedded original game
 * (public/smygjakt/index.html, linked in unmodified via an iframe). The host
 * only ever sees: init params in, and end position/time/LOS/nerve out. The
 * stalk itself — movement, line-of-sight, noise, the nerve/alert meter — is
 * entirely the original game's own code, unported.
 */

export type SmygjaktSpecies = "tiur" | "orrhane";
export type SmygjaktSeason = "early" | "late" | "winter";

/** Stable numeric seed from a bird/stand id, so re-entering the same encounter regrows the same forest. */
export function hashSeedFromString(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0;
  return h >>> 0;
}

export type SmygjaktReadyPayload = {
  distanceM: number;
  bearingDeg: number;
  losGrade: "clear" | "partial";
  nerve: number;
  elapsedGameSec: number;
};

export type SmygjaktCancelPayload = {
  distanceM: number;
  bearingDeg: number;
  nerve: number;
  elapsedGameSec: number;
};

export type SmygjaktSpookPayload = {
  nerve: number;
  elapsedGameSec: number;
};
