"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  createSmygjaktEngine,
  type SmygjaktCancelPayload,
  type SmygjaktEngine,
  type SmygjaktReadyPayload,
  type SmygjaktSeason,
  type SmygjaktSpecies,
  type SmygjaktSpookPayload,
  type SmygjaktStateSnapshot,
} from "@/lib/smygjakt/engine";
import { ENCOUNTER_NERVE } from "@/lib/game/nervousness";
import { BirdNerveBar } from "@/components/hunt/BirdNerveBar";

type SmygjaktViewProps = {
  /** Stable per-encounter seed (e.g. hashed bird/stand id) so a retry regrows the same forest. */
  seed: number;
  distanceM: number;
  /** Real compass bearing hunter -> bird right now (deg, 0 = north). */
  bearingDeg: number;
  species: SmygjaktSpecies;
  season: SmygjaktSeason;
  camoSneakPct: number;
  initialNerve: number;
  windSpeedMs: number;
  windFromDeg: number;
  /** Equipped LRF's ranging error (±%). Omit when no rangefinder is in kit. */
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

const PACE_LABEL: Record<SmygjaktStateSnapshot["pace"], string> = {
  walk: "Gå",
  sneak: "Snik",
  creep: "Krype",
};
const LIE_LABEL: Record<string, string> = {
  clear: "Fri bane",
  partial: "Grener i veien",
  trees: "Skjult av skog",
  terrain: "Skjult av terreng",
  veg: "Skjult av kratt",
};

export function SmygjaktView(props: SmygjaktViewProps) {
  const {
    seed,
    distanceM,
    bearingDeg,
    species,
    season,
    camoSneakPct,
    initialNerve,
    windSpeedMs,
    windFromDeg,
    lrfRangeErrorPercent,
    realismNerveRateMult,
    zenMode,
  } = props;

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<SmygjaktEngine | null>(null);
  const [snap, setSnap] = useState<SmygjaktStateSnapshot | null>(null);

  // Callback props are read through this ref (kept fresh every render) so the
  // engine's own callbacks always call the latest handlers without the mount
  // effect below needing to depend on them (which would recreate the session).
  const propsRef = useRef(props);
  useEffect(() => {
    propsRef.current = props;
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const p = propsRef.current;
    const engine = createSmygjaktEngine(canvas, {
      seed: p.seed,
      distanceM: p.distanceM,
      bearingDeg0: p.bearingDeg,
      species: p.species,
      season: p.season,
      camoSneakPct: p.camoSneakPct,
      initialNerve: p.initialNerve,
      windSpeedMs: p.windSpeedMs,
      windFromDeg: p.windFromDeg,
      lrfRangeErrorPercent: p.lrfRangeErrorPercent,
      realismNerveRateMult: p.realismNerveRateMult,
      zenMode: p.zenMode,
      onGameSeconds: (sec) => propsRef.current.onGameSeconds(sec),
      onNerveChange: (nerve) => propsRef.current.onNerveChange?.(nerve),
      onReady: (payload) => propsRef.current.onReady(payload),
      onCancel: (payload) => propsRef.current.onCancel(payload),
      onSpook: (payload) => propsRef.current.onSpook(payload),
      onState: (s) => setSnap(s),
    });
    engineRef.current = engine;
    return () => {
      engine.destroy();
      engineRef.current = null;
    };
  }, [seed, distanceM, bearingDeg, species, season, camoSneakPct, initialNerve, windSpeedMs, windFromDeg, lrfRangeErrorPercent, realismNerveRateMult, zenMode]);

  // Keyboard shortcuts for the actions that don't have their own joystick/drag input.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const engine = engineRef.current;
      if (!engine) return;
      const k = e.key.toLowerCase();
      if (k === "g") engine.toggleGlass();
      else if (k === "x" || k === " ") {
        if (snap?.prone) engine.getUp();
        else engine.lieDown();
        e.preventDefault();
      } else if (k === "f" || k === "enter") {
        if (snap?.prone) engine.aim();
      } else if (k === "r") engine.useRange();
      else if (k === "escape") engine.requestCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [snap?.prone]);

  const handleCancel = useCallback(() => engineRef.current?.requestCancel(), []);

  const nerveCap = ENCOUNTER_NERVE.flushThreshold;

  // Portal to <body>: the host page's panel keeps a lingering (fill-mode)
  // transform after its entrance animation, which would otherwise make this
  // position:fixed overlay size itself against that shrink-wrapped panel
  // instead of the real viewport.
  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="smygjakt-root" role="dialog" aria-modal="true" aria-label="Smygjakt">
      <div className="smygjakt-canvas-wrap">
        <canvas ref={canvasRef} className="smygjakt-canvas" />
        <div className="smygjakt-hud-top">
          <span>
            {species === "tiur" ? "Tiur" : "Orrhane"} · {Math.round(snap?.distanceM ?? distanceM)} m ·{" "}
            {Math.round(snap?.bearingDeg ?? bearingDeg)}°
          </span>
          {snap?.measuredDistanceM != null && <span>LRF: {snap.measuredDistanceM} m</span>}
          <span className="smygjakt-msg">{snap?.msg ?? ""}</span>
        </div>

        <div className="smygjakt-hud-meters">
          <BirdNerveBar nerve={snap?.nerve01 != null ? snap.nerve01 * nerveCap : initialNerve} threshold={nerveCap} />
          <div className="smygjakt-noise-wrap" role="meter" aria-label="Støy" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((snap?.noise01 ?? 0) * 100)}>
            <div className="smygjakt-noise-label">
              <span>Lyd — {snap?.noiseSrc ?? ""}</span>
            </div>
            <div className="smygjakt-noise-track">
              <div className="smygjakt-noise-fill" style={{ width: `${(snap?.noise01 ?? 0) * 100}%` }} />
            </div>
          </div>
        </div>

        {snap?.prone && (
          <div className="smygjakt-lie-banner">
            {LIE_LABEL[snap.lieGrade ?? "terrain"] ?? "Skjult"}
            {snap.lieGrade === "partial" ? " — risikabelt skudd" : ""}
          </div>
        )}

        <div className="smygjakt-hud-bottom">
          <div className="smygjakt-btn-row">
            {(["walk", "sneak", "creep"] as const).map((p) => (
              <button
                key={p}
                type="button"
                className={snap?.pace === p && !snap?.prone ? "smygjakt-btn smygjakt-btn-active" : "smygjakt-btn"}
                disabled={!!snap?.prone}
                onClick={() => engineRef.current?.setPace(p)}
              >
                {PACE_LABEL[p]}
              </button>
            ))}
            <button
              type="button"
              className={snap?.glassMode ? "smygjakt-btn smygjakt-btn-active" : "smygjakt-btn"}
              onClick={() => engineRef.current?.toggleGlass()}
            >
              Kikkert
            </button>
            {snap?.rangefinderEquipped && (
              <button type="button" className="smygjakt-btn" onClick={() => engineRef.current?.useRange()}>
                Avstand
              </button>
            )}
            {season === "winter" && (
              <button
                type="button"
                className={snap?.skis ? "smygjakt-btn smygjakt-btn-active" : "smygjakt-btn"}
                onClick={() => engineRef.current?.toggleSkis()}
              >
                Ski
              </button>
            )}
          </div>
          <div className="smygjakt-btn-row">
            {!snap?.prone ? (
              <button type="button" className="smygjakt-btn smygjakt-btn-wide" onClick={() => engineRef.current?.lieDown()}>
                Legg deg ned
              </button>
            ) : (
              <>
                <button type="button" className="smygjakt-btn" onClick={() => engineRef.current?.getUp()}>
                  Reis deg
                </button>
                <button
                  type="button"
                  className="smygjakt-btn smygjakt-btn-wide smygjakt-btn-primary"
                  disabled={!snap?.canAim}
                  onClick={() => engineRef.current?.aim()}
                >
                  Sikt
                </button>
              </>
            )}
            <button type="button" className="smygjakt-btn smygjakt-btn-danger" onClick={handleCancel}>
              Avbryt
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
