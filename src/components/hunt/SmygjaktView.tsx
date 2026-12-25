"use client";

import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { ENCOUNTER_NERVE } from "@/lib/game/nervousness";
import type {
  SmygjaktCancelPayload,
  SmygjaktReadyPayload,
  SmygjaktSeason,
  SmygjaktSpecies,
  SmygjaktSpookPayload,
} from "@/lib/smygjakt/bridge";

type SmygjaktViewProps = {
  /** Stable per-encounter seed (e.g. hashed bird/stand id) so a retry regrows the same forest. */
  seed: number;
  distanceM: number;
  /** Real compass bearing hunter -> bird right now (deg, 0 = north). */
  bearingDeg: number;
  species: SmygjaktSpecies;
  season: SmygjaktSeason;
  /** Not yet wired into the embedded game — kept for interface parity. */
  camoSneakPct: number;
  initialNerve: number;
  windSpeedMs: number;
  windFromDeg: number;
  /** Equipped LRF's ranging error (±%). Omit when no rangefinder is in kit — only presence is passed to the embedded game. */
  lrfRangeErrorPercent?: number;
  realismNerveRateMult?: number;
  zenMode?: boolean;
  onGameSeconds: (sec: number) => void;
  onNerveChange?: (nerve: number) => void;
  /** Lying down with clear or partial line of sight — hand off to the real shot. */
  onReady: (payload: SmygjaktReadyPayload) => void;
  /** Player gave up (or ran out of daylight) — no shot taken. */
  onCancel: (payload: SmygjaktCancelPayload) => void;
  /** Bird flushed for good (second spook) — back to the map, no shot. */
  onSpook: (payload: SmygjaktSpookPayload) => void;
};

const SMYGJAKT_SRC = "/smygjakt/index.html";
// The embedded game's own "alert" meter is 0..1; flushThreshold is the host
// nerve value at which a bird flushes, so it's the natural 0..1 -> host scale.
const NERVE_SCALE = ENCOUNTER_NERVE.flushThreshold;

type BridgeProgress = { nerve01: number; elapsedGameSec: number };
type BridgeReady = {
  distanceM: number;
  bearingDeg: number;
  losGrade: "clear" | "partial";
  nerve01: number;
  elapsedGameSec: number;
};
type BridgeCancel = { distanceM: number; bearingDeg: number; nerve01: number; elapsedGameSec: number };

/**
 * Hosts the original Smygjakt game (public/smygjakt/index.html) unmodified
 * in an iframe. Only a minimal postMessage bridge crosses the boundary: init
 * params in (seed, distance, bearing, species, season, inherited nerve,
 * whether an LRF is equipped), and end position/bearing/time/LOS/nerve out.
 * The stalk itself — movement, sound, line of sight, the nerve meter — is
 * entirely the embedded game's own code.
 */
export function SmygjaktView(props: SmygjaktViewProps) {
  const propsRef = useRef(props);
  useEffect(() => {
    propsRef.current = props;
  });

  const iframeRef = useRef<HTMLIFrameElement>(null);
  const lastGameSecRef = useRef(0);

  useEffect(() => {
    lastGameSecRef.current = 0;
    function reportGameSeconds(elapsedGameSec: number) {
      const delta = elapsedGameSec - lastGameSecRef.current;
      lastGameSecRef.current = elapsedGameSec;
      if (delta > 0) propsRef.current.onGameSeconds(delta);
    }
    function onMessage(e: MessageEvent) {
      if (!iframeRef.current || e.source !== iframeRef.current.contentWindow) return;
      const data = e.data as { type?: string } | null;
      if (!data || typeof data.type !== "string") return;
      const p = propsRef.current;
      switch (data.type) {
        case "smygjakt:boot": {
          iframeRef.current.contentWindow?.postMessage(
            {
              type: "smygjakt:init",
              seed: p.seed,
              distanceM: p.distanceM,
              bearingDeg: p.bearingDeg,
              species: p.species === "tiur" ? "caper" : "grouse",
              season: p.season,
              hasLrf: p.lrfRangeErrorPercent != null,
              initialNerve01: Math.min(0.95, Math.max(0, p.initialNerve / NERVE_SCALE)),
            },
            "*",
          );
          return;
        }
        case "smygjakt:progress": {
          const d = data as BridgeProgress & { type: string };
          reportGameSeconds(d.elapsedGameSec);
          p.onNerveChange?.(d.nerve01 * NERVE_SCALE);
          return;
        }
        case "smygjakt:ready": {
          const d = data as BridgeReady & { type: string };
          reportGameSeconds(d.elapsedGameSec);
          p.onReady({
            distanceM: d.distanceM,
            bearingDeg: d.bearingDeg,
            losGrade: d.losGrade,
            nerve: d.nerve01 * NERVE_SCALE,
            elapsedGameSec: d.elapsedGameSec,
          });
          return;
        }
        case "smygjakt:cancel": {
          const d = data as BridgeCancel & { type: string };
          reportGameSeconds(d.elapsedGameSec);
          p.onCancel({
            distanceM: d.distanceM,
            bearingDeg: d.bearingDeg,
            nerve: d.nerve01 * NERVE_SCALE,
            elapsedGameSec: d.elapsedGameSec,
          });
          return;
        }
        case "smygjakt:spook": {
          const d = data as BridgeProgress & { type: string };
          reportGameSeconds(d.elapsedGameSec);
          p.onSpook({ nerve: d.nerve01 * NERVE_SCALE, elapsedGameSec: d.elapsedGameSec });
          return;
        }
        default:
          return;
      }
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  // Portal to <body>: the host page's panel keeps a lingering (fill-mode)
  // transform after its entrance animation, which would otherwise make this
  // position:fixed overlay size itself against that shrink-wrapped panel
  // instead of the real viewport.
  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="smygjakt-root" role="dialog" aria-modal="true" aria-label="Smygjakt">
      <iframe ref={iframeRef} src={SMYGJAKT_SRC} className="smygjakt-frame" title="Smygjakt" />
    </div>,
    document.body,
  );
}
