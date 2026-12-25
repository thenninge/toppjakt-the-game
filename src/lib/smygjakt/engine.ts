/**
 * Smygjakt — procedural forest stalking engine (ported from a standalone
 * canvas prototype). Framework-agnostic: mounts on a given canvas and talks
 * to the host (SmygjaktView) only through the options below.
 *
 * Scope: approach + lying-down + line-of-sight only. The prototype's own
 * aim/scope/fire scene is intentionally not ported — a successful stalk
 * hands off to the game's real HuntShootView/ballistics instead.
 */

import { measureDistanceWithLrf } from "@/lib/optics/spec";
import { tickEncounterNerve } from "@/lib/game/nervousness";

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
  branchHits: number;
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

export type SmygjaktInitOptions = {
  /** Stable per-encounter seed (e.g. hashed bird id) so a retry regrows the same forest. */
  seed: number;
  /** Real distance to the bird right now (m). */
  distanceM: number;
  /** Real compass bearing hunter → bird at session start (deg, 0 = north). */
  bearingDeg0: number;
  species: SmygjaktSpecies;
  season: SmygjaktSeason;
  /** Combined kit camo sneak % (higher = birds spook slower). */
  camoSneakPct: number;
  /** Starting nerve (0..cap) — e.g. already-spooked bird. */
  initialNerve: number;
  windSpeedMs: number;
  windFromDeg: number;
  /** Equipped LRF's ranging error (±%). Omit = no rangefinder in kit. */
  lrfRangeErrorPercent?: number;
  /** Realism nerve-rate multiplier (Low eases nerve). Default 1. */
  realismNerveRateMult?: number;
  zenMode?: boolean;
  onNerveChange?: (nerve: number) => void;
  onProgress?: (p: { distanceM: number; bearingDeg: number }) => void;
  /** Whole elapsed seconds, called incrementally — mirrors AwareAppView's onGameSeconds contract. */
  onGameSeconds?: (sec: number) => void;
  onStatus?: (text: string) => void;
  onReady: (payload: SmygjaktReadyPayload) => void;
  onCancel: (payload: SmygjaktCancelPayload) => void;
  onSpook: (payload: SmygjaktSpookPayload) => void;
  /** Fires on every tick with a serializable snapshot — drive the HUD (buttons/bars) from this, not the canvas. */
  onState?: (s: SmygjaktStateSnapshot) => void;
};

export type SmygjaktStateSnapshot = {
  pace: Pace;
  moving: boolean;
  prone: boolean;
  lieGrade: LieView["view"] | null;
  canAim: boolean;
  glassMode: boolean;
  glassLocked: boolean;
  skis: boolean;
  nerve01: number;
  noise01: number;
  noiseSrc: string;
  nerveReason: "seen" | "heard" | "close" | null;
  distanceM: number;
  bearingDeg: number;
  measuredDistanceM: number | null;
  rangefinderEquipped: boolean;
  msg: string;
  over: SmygjaktSession["over"];
};

export type SmygjaktEngine = {
  destroy(): void;
  requestCancel(): void;
  setPace(p: Pace): void;
  setMoveInput(dx: number, dy: number): void;
  toggleGlass(): void;
  setGlassCursor(dx: number, dy: number): void;
  toggleSkis(): void;
  lieDown(): void;
  getUp(): void;
  aim(): void;
  useRange(): void;
};

const MPX = 0.42,
  MPY = 0.667,
  CELL = 2;

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

function mulberry(a: number) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hash(x: number, y: number, s: number) {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(s | 0, 982451653);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function vn(x: number, y: number, s: number) {
  const xi = Math.floor(x),
    yi = Math.floor(y),
    xf = x - xi,
    yf = y - yi,
    u = xf * xf * (3 - 2 * xf),
    v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi, s),
    b = hash(xi + 1, yi, s),
    c = hash(xi, yi + 1, s),
    d = hash(xi + 1, yi + 1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
const fbm = (x: number, y: number, sc: number, s: number) =>
  0.5 * vn(x / sc, y / sc, s) + 0.3 * vn((x / sc) * 2, (y / sc) * 2, s + 7) + 0.2 * vn((x / sc) * 4, (y / sc) * 4, s + 13);

function smooth(pts: number[][], n = 8) {
  const out: number[][] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)],
      p1 = pts[i],
      p2 = pts[i + 1],
      p3 = pts[Math.min(pts.length - 1, i + 2)];
    for (let k = 0; k < n; k++) {
      const t = k / n,
        t2 = t * t,
        t3 = t2 * t;
      out.push(
        [0, 1].map(
          (j) =>
            0.5 *
            (2 * p1[j] +
              (-p0[j] + p2[j]) * t +
              (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t2 +
              (-p0[j] + 3 * p1[j] - 3 * p2[j] + p3[j]) * t3),
        ),
      );
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}
function segDist(x: number, y: number, pts: number[][]) {
  let d = 1e9;
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, y0] = pts[i],
      [x1, y1] = pts[i + 1],
      vx = x1 - x0,
      vy = y1 - y0;
    const t = clamp(((x - x0) * vx + (y - y0) * vy) / (vx * vx + vy * vy), 0, 1),
      dx = x - x0 - t * vx,
      dy = y - y0 - t * vy;
    const q = dx * dx + dy * dy;
    if (q < d) d = q;
  }
  return Math.sqrt(d);
}
function distField(pts: number[][], maxd: number, N: number) {
  const f = new Float32Array(N * N).fill(999);
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, y0] = pts[i],
      [x1, y1] = pts[i + 1];
    const xa = Math.max(0, Math.floor(Math.min(x0, x1) - maxd)),
      xb = Math.min(N - 1, Math.ceil(Math.max(x0, x1) + maxd));
    const ya = Math.max(0, Math.floor(Math.min(y0, y1) - maxd)),
      yb = Math.min(N - 1, Math.ceil(Math.max(y0, y1) + maxd));
    const vx = x1 - x0,
      vy = y1 - y0,
      L = vx * vx + vy * vy || 1;
    for (let y = ya; y <= yb; y++)
      for (let x = xa; x <= xb; x++) {
        const t = clamp(((x - x0) * vx + (y - y0) * vy) / L, 0, 1),
          dx = x - x0 - t * vx,
          dy = y - y0 - t * vy,
          d = Math.sqrt(dx * dx + dy * dy);
        const k = y * N + x;
        if (d < f[k]) f[k] = d;
      }
  }
  return f;
}

/** Compass bearing (0=N) <-> this engine's internal math-angle convention (atan2(dx,-dy)). */
function compassToVec(bearingDeg: number): [number, number] {
  const r = (bearingDeg * Math.PI) / 180;
  return [Math.sin(r), -Math.cos(r)];
}
function vecToCompass(dx: number, dy: number): number {
  let deg = (Math.atan2(dx, -dy) * 180) / Math.PI;
  if (deg < 0) deg += 360;
  return deg;
}

const GT = { MOSS: 0, BERRY: 1, HEATH: 2, LICHEN: 3, BOG: 4, ROCK: 5, ROAD: 6, WATER: 7, VERGE: 8 };

type GenSpecies = "caper" | "grouse";
type GenSeason = "early" | "late" | "winter";
const SEASONS: Record<GenSeason, { start: number; dark: number }> = {
  early: { start: 12 * 60 + 40, dark: 15 * 60 + 20 },
  late: { start: 12 * 60 + 20, dark: 15 * 60 },
  winter: { start: 11 * 60 + 40, dark: 14 * 60 + 40 },
};

type Obj = {
  x: number;
  y: number;
  k: string;
  r?: number;
  hm?: number;
  v?: number;
  birdTree?: boolean;
  perch?: string | null;
};
type Bird = { tree: Obj; slot: number; x: number; y: number; eyeZ: number };
type World = {
  seed: number;
  s: number;
  dist: number;
  species: GenSpecies;
  season: GenSeason;
  bird: { x: number; y: number };
  start: { x: number; y: number };
  h: Float32Array;
  dens: Float32Array;
  gt: Uint8Array;
  ft: Uint8Array;
  birchy: Uint8Array;
  crest: Uint8Array;
  ice: Uint8Array;
  lake: Uint8Array;
  snow: Uint8Array;
  broken: Uint8Array;
  block: Uint8Array;
  canopy: Float32Array;
  objs: Obj[];
  birds: Bird[];
  wind: [number, number];
  clock: number;
  N: number;
  GN: number;
  WORLD: number;
  WW: number;
  WH: number;
  hs?: Uint8Array;
  hb?: Uint8Array;
  hp?: Uint8Array;
};

function generate(
  seed: number,
  dist: number,
  species: GenSpecies,
  season: GenSeason,
  bearingDeg0: number,
): World {
  const WORLD = Math.round(clamp(dist + 280, 560, 900) / 2) * 2;
  const N = WORLD,
    GN = WORLD / CELL;
  const R = mulberry(seed * 9301 + 49297),
    s = seed % 100000;
  const half = dist / 2,
    cx = WORLD / 2 + (R() - 0.5) * 60,
    cy = WORLD / 2 + (R() - 0.5) * 60;
  // Anchored to the real compass bearing so live in-session bearing stays truthful.
  const [ux, uy] = compassToVec(bearingDeg0);
  const bird = { x: cx + ux * half, y: cy + uy * half };
  const start = { x: cx - ux * half, y: cy - uy * half };
  const ang = Math.atan2(uy, ux),
    dx = ux,
    dy = uy;

  const hasRidge = R() < (species === "grouse" ? 0.5 : 0.8),
    ra = ang + Math.PI / 2 + (R() - 0.5) * 1.2,
    rl = 150 + R() * 90;
  const rcx = bird.x + dx * (R() * 20 + (species === "grouse" ? 50 : 0)),
    rcy = bird.y + dy * (R() * 20 + (species === "grouse" ? 50 : 0)),
    bend = (R() - 0.5) * 60;
  const ridge = smooth([
    [rcx - Math.cos(ra) * rl, rcy - Math.sin(ra) * rl],
    [rcx + dx * bend * 0.3, rcy + dy * bend * 0.3],
    [rcx + Math.cos(ra) * rl, rcy + Math.sin(ra) * rl],
  ]);
  const RH = hasRidge ? 15 + R() * 10 : 7,
    RW = 45 + R() * 30;
  const hill = { x: R() * WORLD, y: R() * WORLD, h: 6 + R() * 8, r: 80 + R() * 80 };
  const hasStream = R() < 0.75;
  let stream: number[][] | null = null;
  if (hasStream) {
    const t = 0.3 + R() * 0.35,
      px = start.x + (bird.x - start.x) * t,
      py = start.y + (bird.y - start.y) * t;
    const sa = ang + Math.PI / 2 + (R() - 0.5) * 0.9,
      pts: number[][] = [];
    for (let k = -6; k <= 6; k++) {
      const d = k * 70,
        off = Math.sin(k * 1.3 + R() * 6) * 22 + (R() - 0.5) * 18;
      pts.push([px + Math.cos(sa) * d - Math.sin(sa) * off, py + Math.sin(sa) * d + Math.cos(sa) * off]);
    }
    stream = smooth(pts, 6);
  }
  let road: number[][] | null = null;
  if (R() < 0.65) {
    const e = (): number[] => {
      const side = Math.floor(R() * 4),
        u = 60 + R() * (WORLD - 120);
      return side === 0 ? [u, -20] : side === 1 ? [WORLD + 20, u] : side === 2 ? [u, WORLD + 20] : [-20, u];
    };
    const a = e();
    let b = e();
    while (Math.hypot(a[0] - b[0], a[1] - b[1]) < WORLD * 0.8) b = e();
    const pts: number[][] = [];
    for (let k = 0; k <= 6; k++) {
      const t = k / 6;
      pts.push([a[0] + (b[0] - a[0]) * t + (R() - 0.5) * (k % 6 ? 70 : 0), a[1] + (b[1] - a[1]) * t + (R() - 0.5) * (k % 6 ? 70 : 0)]);
    }
    road = smooth(pts, 8);
    if (segDist(bird.x, bird.y, road) < 70) road = null;
  }
  const bogs: { x: number; y: number; rx: number; ry: number }[] = [];
  for (let k = 0; k < 3 + Math.floor(R() * 3); k++) bogs.push({ x: R() * WORLD, y: R() * WORLD, rx: 40 + R() * 90, ry: 28 + R() * 50 });
  if (species === "grouse")
    bogs.push({ x: bird.x + dx * 55 + (R() - 0.5) * 30, y: bird.y + dy * 55 + (R() - 0.5) * 30, rx: 60 + R() * 40, ry: 40 + R() * 25 });
  const lakes: { x: number; y: number; rx: number; ry: number }[] = [];
  for (
    let n2 = R() < 0.7 ? 1 + (R() < 0.4 ? 1 : 0) : 0, tries = 0;
    lakes.length < n2 && tries < 40;
    tries++
  ) {
    const L = { x: 60 + R() * (WORLD - 120), y: 60 + R() * (WORLD - 120), rx: 30 + R() * 40, ry: 22 + R() * 26 };
    if (Math.hypot(L.x - start.x, L.y - start.y) < 90 || Math.hypot(L.x - bird.x, L.y - bird.y) < 100) continue;
    if (stream && segDist(L.x, L.y, stream) < 70) continue;
    lakes.push(L);
  }

  const rdist = distField(ridge, RW * 2.5, N),
    sdist = stream ? distField(stream, 80, N) : null,
    ddist = road ? distField(road, 12, N) : null;
  const NN = N * N,
    h = new Float32Array(NN),
    dens = new Float32Array(NN),
    gt = new Uint8Array(NN),
    ft = new Uint8Array(NN),
    birchy = new Uint8Array(NN),
    crest = new Uint8Array(NN);
  const ice = new Uint8Array(NN),
    lake = new Uint8Array(NN),
    snow = new Uint8Array(NN);
  const broken = new Uint8Array(NN);

  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const k = y * N + x,
        rd = rdist[k],
        sd = sdist ? sdist[k] : 999,
        dd = ddist ? ddist[k] : 999;
      let hh =
        RH * Math.exp(-((rd / RW) ** 2)) +
        hill.h * Math.exp(-(((x - hill.x) ** 2 + (y - hill.y) ** 2) / hill.r ** 2)) +
        (fbm(x, y, 90, s + 1) - 0.5) * 14;
      if (sd < 200) hh -= 6 * Math.exp(-((sd / 60) ** 2));
      let lv = 9,
        lr = 0;
      for (const L of lakes) {
        const v = Math.hypot((x - L.x) / L.rx, (y - L.y) / L.ry) + (fbm(x, y, 18, s + 50) - 0.5) * 0.3;
        if (v < lv) {
          lv = v;
          lr = Math.min(L.rx, L.ry);
        }
      }
      if (lv < 1.3) hh = Math.min(hh, -3 + (lv - 1) * 4);
      h[k] = hh;
      let bogv = 9;
      for (const b of bogs) bogv = Math.min(bogv, Math.hypot((x - b.x) / b.rx, (y - b.y) / b.ry) + (fbm(x, y, 20, s + 12) - 0.5) * 0.5);
      if (sd < 60) bogv = Math.min(bogv, sd / 34 + 0.25 + (fbm(x, y, 25, s + 14) - 0.5) * 0.9);
      if (lv < 1.4) bogv = Math.min(bogv, (lv - 1) * 4 + 0.6);
      const isCrest = rd < RW * 0.45 && hasRidge && hh > RH * 0.6;
      crest[k] = isCrest ? 1 : 0;
      let dn = clamp((fbm(x, y, 37, s + 21) - 0.41) * 2.6, 0, 1) * clamp((bogv - 1) * 3, 0, 1);
      if (dd < 7 || sd < 3 || lv < 1.05) dn = 0;
      if (isCrest) dn *= 0.35;
      dens[k] = dn;
      ft[k] = hh > RH * 0.55 || fbm(x, y, 60, s + 22) > 0.58 ? 1 : 0;
      birchy[k] = (bogv > 0.95 && bogv < 1.45) || fbm(x, y, 25, s + 24) > 0.7 ? 1 : 0;
      let t = GT.MOSS;
      if (fbm(x, y, 30, s + 41) > 0.53) t = GT.BERRY;
      if (fbm(x, y, 24, s + 42) > 0.58) t = GT.HEATH;
      if (fbm(x, y, 14, s + 26) > 0.6 && dn < 0.35 && bogv > 1) t = GT.LICHEN;
      if (bogv < 1) t = GT.BOG;
      if (isCrest && fbm(x, y, 8, s + 34) > 0.42) t = GT.ROCK;
      if (dd < 3.4) t = GT.VERGE;
      if (dd < 2.5) t = GT.ROAD;
      if (sd < 1.6) t = GT.WATER;
      if (lv < 1) {
        t = GT.WATER;
        lake[k] = 1;
      }
      gt[k] = t;
      if (t === GT.WATER) {
        if (season === "winter") ice[k] = 2;
        else if (season === "late") {
          if (lake[k]) {
            const shore = (1 - lv) * lr;
            ice[k] = shore < 9 ? (fbm(x, y, 9, s + 62) > 0.47 ? 2 : 1) : 0;
          } else {
            const n3 = fbm(x, y, 14, s + 60);
            ice[k] = n3 < 0.44 ? 0 : n3 < 0.58 ? 1 : 2;
          }
        }
      }
      if (season === "winter") snow[k] = 1;
      else if (season === "late" && t !== GT.WATER) snow[k] = fbm(x, y, 10, s + 61) + 0.012 * hh - 0.22 * dn > 0.55 ? 1 : 0;
    }

  const objs: Obj[] = [],
    canopy = new Float32Array(GN * GN),
    block = new Uint8Array(NN);
  const blk = (x: number, y: number, rm: number) => {
    const r = Math.ceil(rm);
    for (let j = -r; j <= r; j++)
      for (let i = -r; i <= r; i++) {
        if (i * i + j * j > rm * rm) continue;
        const X = (x | 0) + i,
          Y = (y | 0) + j;
        if (X >= 0 && Y >= 0 && X < N && Y < N) block[Y * N + X] = 1;
      }
  };
  const foot = (x: number, y: number, rm: number, hm: number) => {
    const r = Math.ceil(rm / CELL),
      cx_ = Math.floor(x / CELL),
      cy_ = Math.floor(y / CELL);
    for (let j = -r; j <= r; j++)
      for (let i = -r; i <= r; i++) {
        const X = cx_ + i,
          Y = cy_ + j;
        if (X < 0 || Y < 0 || X >= GN || Y >= GN) continue;
        if ((i * CELL) ** 2 + (j * CELL) ** 2 <= rm * rm + 1) {
          const q = Y * GN + X;
          if (hm > canopy[q]) canopy[q] = hm;
        }
      }
  };
  const at = (x: number, y: number) => Math.min(N - 1, Math.max(0, y | 0)) * N + Math.min(N - 1, Math.max(0, x | 0));
  const SP = 6.4,
    nearBird = (x: number, y: number) => Math.hypot(x - bird.x, y - bird.y) < (species === "grouse" ? 28 : 9);
  for (let gy = 0; gy < WORLD; gy += SP)
    for (let gx = 0; gx < WORLD; gx += SP) {
      const x = gx + (R() - 0.5) * 4,
        y = gy + (R() - 0.5) * 4;
      if (x < 0 || y < 0 || x >= WORLD || y >= WORLD) continue;
      if (nearBird(x, y) || Math.hypot(x - start.x, y - start.y) < 5) continue;
      const k = at(x, y),
        t = gt[k];
      if (t === GT.ROAD || t === GT.VERGE || t === GT.WATER) continue;
      const d = dens[k];
      if (birchy[k] && R() < 0.22) {
        objs.push({ x, y, k: "b", hm: 8 + R() * 5, v: R() });
        blk(x, y, 0.5);
        continue;
      }
      if (R() < d ** 1.25 || R() < 0.02) {
        if (ft[k] === 0) {
          const hm = 10 + R() * 8;
          objs.push({ x, y, k: "s", hm, v: R() });
          foot(x, y, hm * 0.17, hm * 0.85);
          blk(x, y, 0.9);
        } else {
          const hm = 12 + R() * 8;
          objs.push({ x, y, k: "p", hm, v: R() });
          foot(x, y, 1.2, hm * 0.35);
          blk(x, y, 0.6);
        }
      } else if (R() < 0.05 && t !== GT.LICHEN && t !== GT.BOG) {
        objs.push({ x, y, k: "j", v: R() });
        foot(x, y, 1.0, 1.8);
        blk(x, y, 0.8);
      }
    }
  for (let n4 = 0; n4 < 900; n4++) {
    const x = R() * WORLD,
      y = R() * WORLD,
      k = at(x, y),
      t = gt[k];
    if (t === GT.ROAD || t === GT.WATER || t === GT.VERGE || t === GT.BOG || nearBird(x, y)) continue;
    if ((crest[k] && R() < 0.5) || fbm(x, y, 30, s + 40) > 0.7) {
      const r = [5, 6, 8, 10, 13, 16][Math.floor(R() * 6)];
      objs.push({ x, y, k: "r", r, v: R() });
      foot(x, y, r * MPX * 0.9, r * 0.09 + 0.3);
      blk(x, y, r * MPX * 0.75);
    }
  }
  for (let n5 = 0; n5 < 1800; n5++) {
    const x = R() * WORLD,
      y = R() * WORLD,
      k = at(x, y),
      t = gt[k];
    if (t === GT.WATER || t === GT.ROAD) continue;
    if (crest[k] || fbm(x, y, 30, s + 40) > 0.63) objs.push({ x, y, k: "t", r: [1.5, 2, 2.5, 3][Math.floor(R() * 4)] });
  }

  const birds: Bird[] = [];
  if (species === "grouse") {
    const n6 = 1 + Math.floor(R() * 6),
      trees: Obj[] = [];
    for (let tries = 0; trees.length < Math.max(2, Math.ceil(n6 * 0.8)) && tries < 200; tries++) {
      const a = R() * 6.283,
        r = R() * 24,
        x = bird.x + Math.cos(a) * r,
        y = bird.y + Math.sin(a) * r;
      if (gt[at(x, y)] === GT.WATER || trees.some((t) => Math.hypot(t.x - x, t.y - y) < 7)) continue;
      const o: Obj = { x, y, k: "b", hm: 11 + R() * 3, v: R(), birdTree: true };
      objs.push(o);
      trees.push(o);
      blk(x, y, 0.5);
    }
    for (let i = 0; i < n6; i++) {
      const t = trees[i % trees.length];
      birds.push({ tree: t, slot: Math.floor(i / trees.length), x: t.x, y: t.y, eyeZ: 0 });
    }
  } else {
    const bth = 17 + R() * 3,
      o: Obj = { x: bird.x, y: bird.y, k: "p", hm: bth, v: R(), birdTree: true, perch: R() < 0.6 ? "top" : "branch" };
    objs.push(o);
    foot(o.x, o.y, 1.2, bth * 0.35);
    blk(o.x, o.y, 0.6);
    birds.push({ tree: o, slot: 0, x: o.x, y: o.y, eyeZ: 0 });
  }

  const G: World = {
    seed,
    s,
    dist,
    species,
    season,
    bird,
    start,
    h,
    dens,
    gt,
    ft,
    birchy,
    crest,
    ice,
    lake,
    snow,
    broken,
    block,
    canopy,
    objs,
    birds,
    wind: [0, 1],
    clock: SEASONS[season].start + Math.floor(R() * 60),
    N,
    GN,
    WORLD,
    WW: Math.round(WORLD / MPX),
    WH: Math.round(WORLD / MPY),
  };
  setBirdEyes(G);
  return G;
}

function setBirdEyes(G: World) {
  for (const b of G.birds) {
    const t = b.tree;
    b.x = t.x + (b.slot ? (b.slot % 2 ? 1.2 : -1.2) : 0);
    b.y = t.y;
    const gh = G.h[Math.min(G.N - 1, t.y | 0) * G.N + Math.min(G.N - 1, t.x | 0)];
    b.eyeZ = gh + (G.species === "grouse" ? (t.hm ?? 0) * 0.92 : t.perch === "top" ? (t.hm ?? 0) + 0.6 : (t.hm ?? 0) * 0.62);
  }
  let sx = 0,
    sy = 0;
  for (const b of G.birds) {
    sx += b.x;
    sy += b.y;
  }
  G.bird = { x: sx / G.birds.length, y: sy / G.birds.length };
}

/**
 * Line of sight from the birds to every 2 m cell, for three observer
 * heights (standing / bent / prone). Hidden only where every traced bird's
 * view is blocked.
 */
function computeSight(G: World) {
  const GN = G.GN,
    N = G.N;
  const surf = new Float32Array(GN * GN),
    hc = new Float32Array(GN * GN);
  for (let j = 0; j < GN; j++)
    for (let i = 0; i < GN; i++) {
      const k = j * GN + i,
        hh = G.h[(j * CELL + 1) * N + i * CELL + 1];
      hc[k] = hh;
      surf[k] = hh + G.canopy[k];
    }
  let eyes = G.birds.slice();
  if (eyes.length > 3) {
    const a = eyes[0];
    eyes.sort((p, q) => Math.hypot(q.x - a.x, q.y - a.y) - Math.hypot(p.x - a.x, p.y - a.y));
    eyes = [a, eyes[0], eyes[Math.floor(eyes.length / 2)]];
  }
  const NC = GN * GN,
    hs = new Uint8Array(NC).fill(1),
    hb = new Uint8Array(NC).fill(1),
    hp = new Uint8Array(NC).fill(1);
  const OB = [1.8, 1.2, 0.5];
  for (const e of eyes) {
    const bx = e.x / CELL,
      by = e.y / CELL,
      zb = e.eyeZ;
    for (let j = 0; j < GN; j++)
      for (let i = 0; i < GN; i++) {
        const k = j * GN + i;
        if (!hp[k] && !hb[k] && !hs[k]) continue;
        const cx = i + 0.5,
          cy = j + 0.5,
          len = Math.hypot(cx - bx, cy - by);
        const n = Math.max(8, Math.ceil(len / 1.2)),
          z0 = hc[k] + OB[0] - zb,
          z1 = hc[k] + OB[1] - zb,
          z2 = hc[k] + OB[2] - zb;
        let b0 = 0,
          b1 = 0,
          b2 = 0;
        for (let q = 1; q < n; q++) {
          const t = q / n;
          if (t > 0.985) break;
          const X = (bx + (cx - bx) * t) | 0,
            Y = (by + (cy - by) * t) | 0;
          const sv = surf[Y * GN + X] - zb;
          if (!b2 && sv > z2 * t) {
            b2 = 1;
            if (sv > z1 * t) {
              b1 = 1;
              if (sv > z0 * t) {
                b0 = 1;
                break;
              }
            }
          } else if (b2 && !b1 && sv > z1 * t) {
            b1 = 1;
            if (sv > z0 * t) {
              b0 = 1;
              break;
            }
          } else if (b1 && sv > z0 * t) {
            b0 = 1;
            break;
          }
        }
        if (!b0) hs[k] = 0;
        if (!b1) hb[k] = 0;
        if (!b2) hp[k] = 0;
      }
  }
  for (let k = 0; k < NC; k++)
    if (G.canopy[k] > 3) {
      hs[k] = 1;
      hb[k] = 1;
      hp[k] = 1;
    }
  G.hs = hs;
  G.hb = hb;
  G.hp = hp;
}

/** There must be open ground in range that sees the birds from a lying position, with cover nearby. */
function mapIsPlayable(G: World): boolean {
  let n = 0;
  const GN = G.GN;
  for (let j = 2; j < GN - 2; j += 2)
    for (let i = 2; i < GN - 2; i += 2) {
      const k = j * GN + i,
        x = i * CELL + 1,
        y = j * CELL + 1,
        t = G.gt[(y | 0) * G.N + (x | 0)];
      if (t === GT.WATER || t === GT.HEATH || G.canopy[k] > 0 || (G.hp && G.hp[k])) continue;
      const d = Math.hypot(x - G.bird.x, y - G.bird.y);
      if (d < 100 || d > Math.min(380, G.dist - 20)) continue;
      let cov = false;
      for (let b = -5; b <= 5 && !cov; b++)
        for (let a = -5; a <= 5; a++)
          if (G.hs && G.hs[(j + b) * GN + i + a]) {
            cov = true;
            break;
          }
      if (cov) n++;
    }
  return n >= 6;
}

// ===================== sprites =====================
type RGB = [number, number, number];
function mk(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}
function snap(c: HTMLCanvasElement, thr = 110, outline: RGB | null = null) {
  const x = c.getContext("2d")!,
    id = x.getImageData(0, 0, c.width, c.height),
    d = id.data,
    w = c.width,
    hgt = c.height;
  const m = new Uint8Array(w * hgt);
  for (let i = 0; i < w * hgt; i++) {
    if (d[i * 4 + 3] >= thr) {
      d[i * 4 + 3] = 255;
      m[i] = 1;
    } else d[i * 4 + 3] = 0;
  }
  if (outline)
    for (let y = 0; y < hgt; y++)
      for (let xx = 0; xx < w; xx++) {
        const i = y * w + xx;
        if (m[i]) continue;
        if ((xx > 0 && m[i - 1]) || (xx < w - 1 && m[i + 1]) || (y > 0 && m[i - w]) || (y < hgt - 1 && m[i + w])) {
          d[i * 4] = outline[0];
          d[i * 4 + 1] = outline[1];
          d[i * 4 + 2] = outline[2];
          d[i * 4 + 3] = 255;
        }
      }
  x.putImageData(id, 0, 0);
  return c;
}
function snowify(c: HTMLCanvasElement, pTop: number, pFleck: number, seed: number, deep = 1) {
  if (!pTop && !pFleck) return c;
  const x = c.getContext("2d")!,
    id = x.getImageData(0, 0, c.width, c.height),
    d = id.data,
    w = c.width,
    h = c.height,
    R = mulberry(seed);
  const a = (i: number) => d[i * 4 + 3] > 0,
    set = (i: number, v: RGB) => {
      d[i * 4] = v[0];
      d[i * 4 + 1] = v[1];
      d[i * 4 + 2] = v[2];
    };
  const W1: RGB = [242, 246, 252],
    W2: RGB = [206, 216, 234];
  for (let yy = 1; yy < h; yy++)
    for (let xx = 0; xx < w; xx++) {
      const i = yy * w + xx;
      if (!a(i)) continue;
      if (!a(i - w) && R() < pTop) {
        set(i, W1);
        for (let q = 1; q <= deep; q++) if (yy + q < h && a(i + q * w)) set(i + q * w, q === deep ? W2 : W1);
      } else if (R() < pFleck) set(i, R() < 0.5 ? W1 : W2);
    }
  x.putImageData(id, 0, 0);
  return c;
}
function P(c: CanvasRenderingContext2D, pts: number[][]) {
  c.beginPath();
  c.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) c.lineTo(pts[i][0], pts[i][1]);
  c.closePath();
}
function E(c: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, rot = 0) {
  c.beginPath();
  c.ellipse(x, y, Math.max(rx, 0.01), Math.max(ry, 0.01), rot, 0, 6.2832);
}
function rgb(c: RGB | number[]) {
  return `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})`;
}
function F(c: CanvasRenderingContext2D, col: RGB | number[]) {
  c.fillStyle = rgb(col);
  c.fill();
}
const lit = (c: RGB | number[], f: number): number[] => c.map((v) => clamp(v * f, 0, 255));
function ramp(cols: RGB[], v: number, b: number) {
  v = clamp(v, 0, 0.999) * (cols.length - 1);
  const i = clamp(Math.round(v + (b - 0.5) * 0.9), 0, cols.length - 1);
  return cols[i];
}
const BAY = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => v / 16);

const SPP: RGB[] = [
  [17, 28, 30],
  [30, 48, 40],
  [50, 74, 48],
  [90, 104, 56],
];
const PPP: RGB[] = [
  [20, 36, 34],
  [36, 58, 44],
  [60, 84, 52],
  [100, 112, 62],
];
const RKP: RGB[] = [
  [54, 54, 62],
  [86, 84, 90],
  [124, 120, 118],
  [170, 162, 146],
];
const SNOWP: Record<GenSeason, [number, number, number]> = { early: [0, 0, 1], late: [0.3, 0.02, 1], winter: [0.92, 0.12, 2] };

function clump(c: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, pal: RGB[], R: () => number) {
  E(c, x, y, rx, ry);
  F(c, pal[0]);
  E(c, x - rx * 0.18, y - ry * 0.2, rx * 0.75, ry * 0.68);
  F(c, pal[1]);
  for (let n = 0; n < rx * ry * 0.5; n++) {
    const a = R() * 6.283,
      q = Math.sqrt(R()),
      u = Math.cos(a) * q,
      v = Math.sin(a) * q;
    if (u + v < -0.2) {
      c.fillStyle = rgb(pal[Math.min(pal.length - 1, R() < 0.66 ? 2 : 3)]);
      c.fillRect(Math.floor(x + u * rx), Math.floor(y + v * ry), 1, 1);
    }
  }
}

function sprSpruce(hp: number, r: number, seed: number, season: GenSeason) {
  const R = mulberry(seed),
    w = Math.ceil(r * 2 + 12),
    H = Math.ceil(hp + 8),
    c = mk(w, H),
    g = c.getContext("2d")!,
    x = w / 2,
    y = H - 2;
  g.fillStyle = "rgb(60,44,40)";
  g.fillRect(x - 1, y - hp * 0.12, 2, hp * 0.12);
  const n = Math.max(5, Math.floor(hp / 7)),
    lean = (R() - 0.5) * 0.08,
    tone = 0.85 + R() * 0.27,
    pal = SPP.map((p) => lit(p, tone) as RGB);
  for (let i = 0; i < n; i++) {
    const f = i / n,
      yb = y - hp * 0.1 - f * hp * 0.86,
      rad = r * (1 - f) ** 0.9 + 1.4,
      ht = (hp / n) * 1.9,
      cx = x + lean * (y - yb),
      pts: number[][] = [],
      m = Math.max(5, Math.floor(rad * 1.2));
    for (let k = 0; k <= m; k++) {
      const u = k / m;
      pts.push([cx - rad + 2 * rad * u, yb + rad * 0.22 * Math.sin(Math.PI * u) + (k > 0 && k < m ? -0.4 + R() * 2 : 0)]);
    }
    pts.push([cx + lean * ht, yb - ht]);
    P(g, pts);
    F(g, pal[0]);
    g.save();
    P(g, pts);
    g.clip();
    P(g, [
      [cx - rad - 1, yb + 3],
      [cx + rad * 0.05, yb + 3],
      [cx + lean * ht, yb - ht - 1],
    ]);
    F(g, pal[1]);
    for (let q = 0; q < rad * 1.6; q++) {
      const u = -1 + R() * 0.9;
      g.fillStyle = rgb(pal[R() < 0.66 ? 2 : 3]);
      g.fillRect(Math.floor(cx + u * rad), Math.floor(yb - R() * ht * 0.55), 1, 1);
    }
    g.restore();
    if (season === "winter") {
      g.fillStyle = "rgb(232,238,248)";
      for (let q = 0; q < rad * 1.2; q++) g.fillRect(Math.floor(cx + (R() * 2 - 1) * rad * 0.8), Math.floor(yb - R() * ht * 0.4), 2, 1);
    }
  }
  snap(c);
  const sp = SNOWP[season];
  snowify(c, sp[0], sp[1], seed + 3, sp[2]);
  return { c, ax: x, ay: y };
}

function sprPine(hp: number, seed: number, season: GenSeason, perch: string | null = null) {
  const R = mulberry(seed),
    w = 64,
    H = Math.ceil(hp * 1.12 + 12),
    c = mk(w, H),
    g = c.getContext("2d")!,
    x = w / 2,
    y = H - 2;
  const cv_ = perch ? 0 : (R() - 0.5) * 12,
    X_ = (f: number) => x + cv_ * f * f;
  const trunk = (y0: number, hh: number, w0: number, w1: number, ca: RGB, cb: RGB) => {
    const tx = X_((y - y0 + hh) / hp);
    P(g, [
      [x - w0, y0],
      [tx - w1, y0 - hh],
      [tx + w1, y0 - hh],
      [x + w0, y0],
    ]);
    F(g, cb);
    P(g, [
      [x - w0, y0],
      [tx - w1, y0 - hh],
      [tx, y0 - hh],
      [x, y0],
    ]);
    F(g, ca);
  };
  trunk(y, hp * 0.55, 2.2, 1.6, [150, 104, 78], [74, 56, 52]);
  trunk(y - hp * 0.55 + 0.5, hp * 0.42, 1.6, 0.7, [236, 140, 70], [150, 76, 44]);
  let cr: [number, number, number, number][] = (
    [
      [0.6, -1],
      [0.67, 1],
      [0.76, -1],
      [0.82, 1],
      [0.9, -1],
      [0.96, 1],
      [1.02, 0],
    ] as [number, number][]
  ).map(([f, s]) => [(R() - 0.5) * 10 + s * (5 + R() * 10) * (1.25 - f), f, 8 + R() * 5, 5 + R() * 2.5]);
  const lv = 0.56;
  if (perch === "branch") cr = cr.filter((k) => !(k[0] < 0 && Math.abs(k[1] - lv) < 0.16)).concat([[16, lv - 0.04, 12, 5]]);
  g.lineWidth = 1;
  g.strokeStyle = "rgb(120,70,46)";
  for (const [ox, f] of cr) {
    g.beginPath();
    g.moveTo(X_(f - 0.08), y - (f - 0.08) * hp);
    g.lineTo(X_(f) + ox * 0.8, y - f * hp + 2);
    g.stroke();
  }
  if (perch === "branch") {
    g.lineWidth = 2;
    g.strokeStyle = "rgb(112,66,44)";
    g.beginPath();
    g.moveTo(X_(lv), y - lv * hp + 1);
    g.lineTo(x - 22, y - lv * hp - 1);
    g.stroke();
  }
  for (const [ox, f, rx, ry] of cr) clump(g, X_(f) + ox, y - f * hp, rx, ry, PPP, R);
  snap(c);
  const sp = SNOWP[season];
  snowify(c, sp[0], sp[1], seed + 5, sp[2]);
  const pp = perch === "top" ? [x, y - hp * 1.07] : perch === "branch" ? [x - 18, y - lv * hp - 1] : null;
  return { c, ax: x, ay: y, perch: pp ? [pp[0] - x, pp[1] - y] : null };
}

const BCP: RGB[][] = [
  [
    [150, 96, 30],
    [206, 142, 40],
    [236, 184, 64],
    [255, 222, 120],
  ],
  [
    [130, 60, 30],
    [190, 96, 40],
    [226, 142, 56],
    [248, 190, 100],
  ],
  [
    [120, 116, 40],
    [170, 152, 50],
    [214, 186, 74],
    [244, 220, 120],
  ],
];

function sprBirch(hp: number, seed: number, season: GenSeason, perch = false) {
  const R = mulberry(seed),
    w = 48,
    H = Math.ceil(hp + 14),
    c = mk(w, H),
    g = c.getContext("2d")!,
    x = w / 2,
    y = H - 2;
  const pal = BCP[Math.floor(R() * 3)],
    cv_ = (R() - 0.5) * 12,
    X_ = (f: number) => x + cv_ * f * f,
    blobs: number[][] = [],
    twigs: number[][] = [];
  const bare = season !== "early";
  g.lineWidth = 1;
  g.strokeStyle = "rgb(96,84,82)";
  for (const [f, s] of [
    [0.5, -1],
    [0.58, 1],
    [0.68, -1],
    [0.76, 1],
    [0.86, -1],
  ]) {
    const L = (7 + R() * 6) * (1.2 - f * 0.6),
      ex = X_(f) + s * L,
      ey = y - f * hp - L * 0.7;
    g.beginPath();
    g.moveTo(X_(f), y - f * hp);
    g.lineTo(ex, ey);
    g.stroke();
    blobs.push([X_(f) + s * L * 0.8, y - f * hp - L * 0.6, 5 + R() * 3, 4 + R() * 2.5]);
    twigs.push([ex, ey, s]);
  }
  blobs.push([X_(0.95), y - hp * 0.95, 6 + R() * 3, 6 + R() * 2]);
  P(g, [
    [x - 1.3, y],
    [X_(0.95) - 0.6, y - hp * 0.95],
    [X_(0.95) + 0.6, y - hp * 0.95],
    [x + 1.3, y],
  ]);
  F(g, [170, 164, 166]);
  P(g, [
    [x - 1.3, y],
    [X_(0.95) - 0.6, y - hp * 0.95],
    [X_(0.95), y - hp * 0.95],
    [x, y],
  ]);
  F(g, [240, 236, 224]);
  g.fillStyle = "rgb(40,34,38)";
  for (let k = 0; k < hp / 5; k++) {
    const f = 0.02 + R() * 0.88;
    g.fillRect(X_(f) - 1, y - f * hp, 1 + R(), 1);
  }
  if (bare) {
    g.strokeStyle = "rgb(112,92,98)";
    g.lineWidth = 1;
    for (const [ex, ey, s] of twigs.concat([[X_(0.95), y - hp * 0.95, 0]]))
      for (let q = 0; q < 4; q++) {
        const a = -Math.PI / 2 + s * 0.6 + (R() - 0.5) * 1.6,
          L = 3 + R() * 4;
        g.beginPath();
        g.moveTo(ex, ey);
        g.lineTo(ex + Math.cos(a) * L, ey + Math.sin(a) * L);
        g.stroke();
      }
    if (season === "late") for (const b of blobs) if (R() < 0.3) clump(g, b[0], b[1], b[2] * 0.4, b[3] * 0.4, pal, R);
  } else for (const b of blobs) clump(g, b[0], b[1], b[2], b[3], pal, R);
  snap(c);
  if (season === "winter") snowify(c, 0.35, 0, seed + 9, 1);
  return { c, ax: x, ay: y, perch: perch ? [X_(0.95) - x, -hp * 0.95 - 3] : null };
}

function sprBoulder(r: number, seed: number, season: GenSeason) {
  const R = mulberry(seed),
    hgt = r * (0.8 + R() * 0.35),
    w = Math.ceil(r * 2 + 6),
    H = Math.ceil(hgt + r * 0.3 + 6),
    c = mk(w, H),
    g = c.getContext("2d")!,
    x = w / 2,
    y = H - Math.ceil(r * 0.3) - 2;
  const pts: number[][] = [[x - r, y + 1]];
  for (let k = 1; k < 8; k++) {
    const a = (Math.PI * k) / 8;
    pts.push([x - Math.cos(a) * r * (0.85 + R() * 0.2), y - Math.sin(a) ** 0.8 * hgt * (0.82 + R() * 0.23)]);
  }
  pts.push([x + r, y + 1], [x, y + r * 0.25]);
  P(g, pts);
  F(g, RKP[0]);
  g.save();
  P(g, pts);
  g.clip();
  const ridge = (R() * 0.45 - 0.2) * r;
  P(g, [
    [x - r - 2, y + 4],
    [x - r - 2, y - hgt - 2],
    [x + ridge + r * 0.5, y - hgt - 2],
    [x + ridge, y - hgt * 0.35],
    [x + ridge - r * 0.2, y + 4],
  ]);
  F(g, RKP[1]);
  P(g, [
    [x - r - 2, y - hgt * 0.4],
    [x - r - 2, y - hgt - 2],
    [x + ridge + r * 0.5, y - hgt - 2],
    [x + ridge * 0.5, y - hgt * 0.7],
  ]);
  F(g, RKP[2]);
  if (season === "winter") {
    E(g, x, y - hgt * 0.82, r * 1.05, hgt * 0.38);
    F(g, [236, 240, 248]);
    E(g, x - r * 0.25, y - hgt * 0.9, r * 0.6, hgt * 0.18);
    F(g, [252, 252, 255]);
  } else {
    E(g, x - r * 0.2 + (R() - 0.5) * 4, y - hgt * 0.95, r * 0.55, hgt * 0.2);
    F(g, season === "late" ? [232, 236, 246] : [92, 112, 52]);
    g.fillStyle = "rgb(176,180,150)";
    for (let k = 0; k < r; k++) g.fillRect(Math.floor(x + (R() * 2 - 1) * r * 0.6), Math.floor(y - hgt * (0.4 + R() * 0.5)), 1, 1);
  }
  if (r > 12) {
    g.strokeStyle = rgb(RKP[0]);
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(x + ridge - r * 0.3, y - hgt * 0.7);
    g.lineTo(x + ridge - r * 0.5, y - hgt * 0.4);
    g.lineTo(x + ridge - r * 0.3, y);
    g.stroke();
  }
  g.restore();
  return { c: snap(c), ax: x, ay: y };
}

function sprJuniper(seed: number, season: GenSeason) {
  const R = mulberry(seed),
    r = 4 + R() * 2,
    hh = 9 + R() * 5,
    c = mk(20, 22),
    g = c.getContext("2d")!,
    x = 10,
    y = 20,
    pal: RGB[] = [
      [24, 40, 36],
      [38, 60, 48],
      [62, 86, 60],
      [96, 116, 76],
    ];
  for (const [o, s] of [
    [-0.45, 0.75],
    [0.4, 0.85],
    [0, 1],
  ])
    clump(g, x + o * r, y - hh * s * 0.5, r * 0.62, hh * s * 0.52, pal, R);
  snap(c);
  const sp = SNOWP[season];
  snowify(c, sp[0], sp[1] * 2, seed, sp[2]);
  return { c, ax: x, ay: y };
}

function sprStone(r: number, season: GenSeason) {
  const c = mk(10, 8),
    g = c.getContext("2d")!;
  E(g, 5, 5, r, r * 0.62);
  F(g, RKP[1]);
  E(g, 5 - r * 0.3, 5 - r * 0.25, r * 0.55, r * 0.35);
  F(g, season === "early" ? RKP[3] : [236, 240, 248]);
  return { c: snap(c), ax: 5, ay: 5 };
}

// ---- hunter (muted clothing; snow camo in winter)
type HunterPalette = Record<string, RGB>;
const HU0: HunterPalette = {
  jacket: [92, 100, 58],
  jl: [130, 138, 82],
  jd: [58, 64, 40],
  pants: [66, 60, 48],
  pl: [96, 88, 66],
  pack: [122, 84, 50],
  packl: [162, 118, 70],
  boot: [44, 34, 30],
  skin: [226, 170, 130],
  cap: [78, 74, 50],
  capl: [108, 104, 70],
  stock: [138, 84, 44],
  metal: [38, 38, 44],
  glass: [30, 30, 36],
};
const HUW: HunterPalette = {
  ...HU0,
  jacket: [210, 214, 220],
  jl: [240, 242, 246],
  jd: [150, 156, 166],
  pants: [192, 196, 202],
  pl: [224, 226, 230],
  pack: [186, 186, 182],
  packl: [218, 218, 212],
  cap: [224, 226, 230],
  capl: [250, 250, 252],
};
function limb(g: CanvasRenderingContext2D, pts: number[][], w: number, col: RGB) {
  g.lineCap = "round";
  g.lineJoin = "round";
  g.beginPath();
  g.moveTo(pts[0][0], pts[0][1]);
  for (const p of pts.slice(1)) g.lineTo(p[0], p[1]);
  g.lineWidth = w;
  g.strokeStyle = rgb(col);
  g.stroke();
}
function lineSeg(g: CanvasRenderingContext2D, a: number[], b: number[], w: number, col: RGB) {
  g.lineCap = "butt";
  g.beginPath();
  g.moveTo(a[0], a[1]);
  g.lineTo(b[0], b[1]);
  g.lineWidth = w;
  g.strokeStyle = rgb(col);
  g.stroke();
}
function head(g: CanvasRenderingContext2D, HU: HunterPalette, hx: number, hy: number) {
  E(g, hx, hy, 0.065, 0.075);
  F(g, HU.skin);
  E(g, hx - 0.02, hy - 0.03, 0.072, 0.055);
  F(g, HU.cap);
  P(g, [
    [hx - 0.06, hy - 0.035],
    [hx + 0.08, hy - 0.05],
    [hx + 0.14, hy - 0.035],
    [hx + 0.07, hy - 0.015],
    [hx - 0.05, hy - 0.01],
  ]);
  F(g, HU.cap);
  E(g, hx - 0.03, hy - 0.05, 0.03, 0.018);
  F(g, HU.capl);
}
function packRifle(g: CanvasRenderingContext2D, HU: HunterPalette, px: number, py: number, rot: number, rb: number[], re: number[]) {
  lineSeg(g, rb, re, 0.032, HU.metal);
  g.save();
  g.translate(px, py);
  g.rotate(rot);
  P(g, [
    [-0.08, -0.13],
    [0.07, -0.14],
    [0.08, 0.12],
    [-0.09, 0.13],
  ]);
  F(g, HU.pack);
  P(g, [
    [-0.08, -0.13],
    [-0.01, -0.135],
    [-0.02, 0.125],
    [-0.09, 0.13],
  ]);
  F(g, HU.packl);
  g.restore();
  lineSeg(g, re, [re[0] + 0.05, re[1] + 0.12], 0.065, HU.stock);
}
function skis(g: CanvasRenderingContext2D, st_: number) {
  lineSeg(g, [-0.58 + st_ * 0.3, -0.012], [0.56 + st_ * 0.3, -0.012], 0.035, [110, 80, 52]);
  lineSeg(g, [0.56 + st_ * 0.3, -0.012], [0.64 + st_ * 0.3, -0.06], 0.03, [110, 80, 52]);
  lineSeg(g, [-0.5 - st_ * 0.3, 0.02], [0.6 - st_ * 0.3, 0.02], 0.035, [90, 66, 44]);
  lineSeg(g, [0.6 - st_ * 0.3, 0.02], [0.68 - st_ * 0.3, -0.03], 0.03, [90, 66, 44]);
}
function drawHunter(g: CanvasRenderingContext2D, HU: HunterPalette, pose: string, f: number, ski: boolean) {
  const ph = (f / 4) * 6.2832,
    s = Math.sin(ph);
  if (ski && pose !== "prone" && pose !== "kneel") skis(g, pose === "glassS" ? 0 : s * 0.4);
  if (pose === "stand" || pose === "glassS") {
    const st_ = pose === "stand" ? (ski ? 0.07 : 0.13) * s : 0;
    limb(
      g,
      [
        [0.01, -0.47],
        [0.03 - st_ * 0.5, -0.25],
        [-st_, -0.03],
      ],
      0.11,
      lit(HU.pants, 0.8) as RGB,
    );
    P(g, [
      [-st_ - 0.05, -0.06],
      [-st_ + 0.07, -0.05],
      [-st_ + 0.08, 0],
      [-st_ - 0.05, 0],
    ]);
    F(g, HU.boot);
    packRifle(g, HU, -0.1, -0.68, -0.12, [-0.17, -1.02], [-0.03, -0.52]);
    P(g, [
      [-0.08, -0.45],
      [0.08, -0.45],
      [0.1, -0.84],
      [-0.07, -0.86],
    ]);
    F(g, HU.jacket);
    P(g, [
      [-0.08, -0.45],
      [-0.02, -0.45],
      [0, -0.85],
      [-0.07, -0.86],
    ]);
    F(g, HU.jl);
    limb(
      g,
      [
        [0, -0.47],
        [0.03 + st_ * 0.5, -0.25],
        [st_, -0.03],
      ],
      0.11,
      HU.pants,
    );
    P(g, [
      [st_ - 0.04, -0.06],
      [st_ + 0.08, -0.05],
      [st_ + 0.1, 0],
      [st_ - 0.04, 0],
    ]);
    F(g, HU.boot);
    head(g, HU, 0.03, -0.93);
    if (pose === "glassS") {
      limb(
        g,
        [
          [0.03, -0.82],
          [0.13, -0.75],
          [0.12, -0.9],
        ],
        0.075,
        HU.jacket,
      );
      g.save();
      g.translate(0.14, -0.92);
      g.rotate(-0.3);
      P(g, [
        [-0.04, -0.03],
        [0.06, -0.03],
        [0.06, 0.03],
        [-0.04, 0.03],
      ]);
      F(g, HU.glass);
      g.restore();
    } else {
      limb(
        g,
        [
          [0.02, -0.82],
          [0.02 - st_ * 0.6, -0.66],
          [0.03 - st_ * 0.9, -0.52],
        ],
        0.075,
        HU.jacket,
      );
      if (ski) lineSeg(g, [0.03 - st_ * 0.9, -0.52], [0.1 - st_ * 1.4, 0], 0.02, [60, 60, 66]);
    }
  } else if (pose === "bent") {
    const st_ = (ski ? 0.07 : 0.11) * s;
    limb(
      g,
      [
        [0.0, -0.4],
        [0.1 - st_ * 0.4, -0.22],
        [-st_ * 0.8, -0.03],
      ],
      0.11,
      lit(HU.pants, 0.8) as RGB,
    );
    P(g, [
      [-st_ * 0.8 - 0.05, -0.06],
      [-st_ * 0.8 + 0.07, -0.05],
      [-st_ * 0.8 + 0.08, 0],
      [-st_ * 0.8 - 0.05, 0],
    ]);
    F(g, HU.boot);
    packRifle(g, HU, 0.0, -0.6, -0.75, [-0.24, -0.86], [0.05, -0.48]);
    P(g, [
      [-0.07, -0.38],
      [0.08, -0.4],
      [0.22, -0.68],
      [0.08, -0.76],
    ]);
    F(g, HU.jacket);
    P(g, [
      [-0.07, -0.38],
      [-0.01, -0.39],
      [0.12, -0.74],
      [0.08, -0.76],
    ]);
    F(g, HU.jl);
    limb(
      g,
      [
        [0.02, -0.4],
        [0.12 + st_ * 0.4, -0.22],
        [st_ * 0.8, -0.03],
      ],
      0.11,
      HU.pants,
    );
    P(g, [
      [st_ * 0.8 - 0.04, -0.06],
      [st_ * 0.8 + 0.08, -0.05],
      [st_ * 0.8 + 0.1, 0],
      [st_ * 0.8 - 0.04, 0],
    ]);
    F(g, HU.boot);
    head(g, HU, 0.24, -0.78);
    limb(
      g,
      [
        [0.15, -0.7],
        [0.2 - st_ * 0.3, -0.56],
        [0.22 - st_ * 0.5, -0.44],
      ],
      0.075,
      HU.jacket,
    );
    if (ski) lineSeg(g, [0.22 - st_ * 0.5, -0.44], [0.3 - st_ * 1.2, 0], 0.02, [60, 60, 66]);
  } else if (pose === "kneel") {
    limb(
      g,
      [
        [0.16, -0.66],
        [0.28, -0.62],
        [0.31, -0.75],
      ],
      0.075,
      HU.jd,
    );
    lineSeg(g, [-0.34, -1.02], [-0.06, -0.48], 0.032, HU.metal);
    P(g, [
      [-0.08, -0.5],
      [-0.02, -0.5],
      [0.06, -0.3],
      [0.02, -0.24],
      [-0.04, -0.3],
    ]);
    F(g, HU.stock);
    g.save();
    g.translate(-0.12, -0.55);
    g.rotate(-0.22);
    P(g, [
      [-0.12, -0.16],
      [0.06, -0.17],
      [0.07, 0.14],
      [-0.13, 0.15],
    ]);
    F(g, HU.pack);
    P(g, [
      [-0.12, -0.16],
      [-0.02, -0.165],
      [-0.03, 0.145],
      [-0.13, 0.15],
    ]);
    F(g, HU.packl);
    g.restore();
    limb(
      g,
      [
        [-0.03, -0.34],
        [0, -0.07],
        [-0.3, -0.05],
      ],
      0.14,
      lit(HU.pants, 0.8) as RGB,
    );
    P(g, [
      [-0.4, -0.09],
      [-0.27, -0.11],
      [-0.27, 0],
      [-0.42, -0.01],
    ]);
    F(g, HU.boot);
    limb(
      g,
      [
        [0.02, -0.36],
        [0.24, -0.36],
        [0.25, -0.06],
      ],
      0.14,
      HU.pants,
    );
    P(g, [
      [0.18, -0.09],
      [0.31, -0.07],
      [0.37, -0.01],
      [0.18, 0],
    ]);
    F(g, HU.boot);
    P(g, [
      [-0.13, -0.3],
      [0.1, -0.3],
      [0.2, -0.7],
      [0.12, -0.78],
      [-0.04, -0.76],
    ]);
    F(g, HU.jacket);
    P(g, [
      [-0.13, -0.3],
      [-0.04, -0.3],
      [0.04, -0.76],
      [-0.04, -0.76],
    ]);
    F(g, HU.jl);
    E(g, 0.16, -0.82, 0.075, 0.085);
    F(g, HU.skin);
    E(g, 0.13, -0.85, 0.083, 0.07);
    F(g, HU.cap);
    P(g, [
      [0.05, -0.86],
      [0.21, -0.88],
      [0.29, -0.86],
      [0.2, -0.83],
      [0.06, -0.83],
    ]);
    F(g, HU.cap);
    g.save();
    g.translate(0.27, -0.82);
    g.rotate(-0.45);
    P(g, [
      [-0.05, -0.035],
      [0.07, -0.035],
      [0.07, 0.035],
      [-0.05, 0.035],
    ]);
    F(g, HU.glass);
    g.restore();
    limb(
      g,
      [
        [0.06, -0.68],
        [0.2, -0.58],
        [0.25, -0.77],
      ],
      0.085,
      HU.jacket,
    );
  } else if (pose === "prone") {
    limb(g, [[-0.66, -0.06], [-0.16, -0.09]], 0.11, lit(HU.pants, 0.8) as RGB);
    P(g, [
      [-0.74, -0.12],
      [-0.64, -0.12],
      [-0.64, -0.01],
      [-0.74, -0.02],
    ]);
    F(g, HU.boot);
    limb(g, [[-0.62, -0.03], [-0.14, -0.06]], 0.11, HU.pants);
    P(g, [
      [-0.7, -0.08],
      [-0.6, -0.08],
      [-0.6, 0.02],
      [-0.7, 0.02],
    ]);
    F(g, HU.boot);
    P(g, [
      [0.36, -0.12],
      [0.52, -0.13],
      [0.52, -0.01],
      [0.36, -0.01],
    ]);
    F(g, HU.pack);
    lineSeg(g, [0.06, -0.16], [0.82, -0.2], 0.03, HU.metal);
    lineSeg(g, [-0.02, -0.12], [0.12, -0.16], 0.07, HU.stock);
    P(g, [
      [-0.2, -0.15],
      [0.18, -0.19],
      [0.2, -0.06],
      [-0.18, -0.03],
    ]);
    F(g, HU.jacket);
    P(g, [
      [-0.2, -0.15],
      [0.18, -0.19],
      [0.18, -0.15],
      [-0.2, -0.11],
    ]);
    F(g, HU.jl);
    E(g, 0.26, -0.2, 0.06, 0.065);
    F(g, HU.skin);
    E(g, 0.24, -0.23, 0.068, 0.05);
    F(g, HU.cap);
    limb(
      g,
      [
        [0.12, -0.12],
        [0.22, -0.06],
        [0.3, -0.15],
      ],
      0.075,
      HU.jacket,
    );
  }
}
function sprHunter(HU: HunterPalette, pose: string, f: number, face: number, ski: boolean) {
  const HH = 36,
    w = 80,
    H = 48,
    c = mk(w, H),
    g = c.getContext("2d")!;
  g.translate(w / 2, H - 4);
  if (face < 0) g.scale(-1, 1);
  g.scale(HH, HH);
  drawHunter(g, HU, pose, f, ski);
  return { c: snap(c, 100, [16, 14, 20]), ax: w / 2, ay: H - 4 };
}

// ---- birds (upright capercaillie cock / black grouse cock; pose feed / look / alert)
const BI = {
  body: [36, 36, 44] as RGB,
  neck: [74, 78, 92] as RGB,
  neckl: [120, 126, 140] as RGB,
  breast: [24, 88, 78] as RGB,
  breastl: [70, 160, 130] as RGB,
  wing: [112, 76, 48] as RGB,
  wingl: [150, 108, 70] as RGB,
  tail: [24, 22, 26] as RGB,
  beak: [236, 228, 196] as RGB,
  comb: [226, 44, 40] as RGB,
  white: [246, 246, 240] as RGB,
};
function drawCaper(g: CanvasRenderingContext2D, pose: string) {
  const H = pose === "feed" ? [-0.27, -0.62] : pose === "alert" ? [-0.1, -1.0] : [-0.09, -0.88],
    hx = H[0],
    hy = H[1];
  P(g, [
    [0.26, -0.25],
    [0.4, -0.1],
    [0.56, 0.03],
    [0.58, 0.09],
    [0.53, 0.11],
    [0.36, -0.01],
    [0.22, -0.1],
  ]);
  F(g, BI.tail);
  E(g, 0.04, -0.38, 0.2, 0.29, -0.35);
  F(g, BI.body);
  P(g, [
    [-0.16, -0.56],
    [0.06, -0.62],
    [hx + 0.07, hy + 0.02],
    [hx - 0.05, hy + 0.04],
  ]);
  F(g, BI.neck);
  P(g, [
    [0.06, -0.62],
    [-0.02, -0.6],
    [hx + 0.01, hy - 0.01],
    [hx + 0.07, hy + 0.02],
  ]);
  F(g, BI.neckl);
  E(g, -0.1, -0.44, 0.1, 0.11, 0.2);
  F(g, BI.breast);
  E(g, -0.13, -0.48, 0.04, 0.045);
  F(g, BI.breastl);
  P(g, [
    [0.04, -0.62],
    [0.15, -0.5],
    [0.24, -0.33],
    [0.27, -0.24],
    [0.17, -0.16],
    [0.04, -0.2],
    [-0.02, -0.36],
  ]);
  F(g, BI.wing);
  P(g, [
    [0.04, -0.62],
    [0.15, -0.5],
    [0.2, -0.4],
    [0.06, -0.44],
  ]);
  F(g, BI.wingl);
  E(g, 0.02, -0.53, 0.035, 0.028);
  F(g, BI.white);
  E(g, 0.14, -0.1, 0.04, 0.025);
  F(g, BI.white);
  P(g, [
    [hx - 0.04, hy + 0.05],
    [hx - 0.08, hy + 0.14],
    [hx - 0.01, hy + 0.12],
  ]);
  F(g, BI.tail);
  E(g, hx, hy, 0.085, 0.07, -0.1);
  F(g, BI.body);
  P(g, [
    [hx - 0.04, hy - 0.03],
    [hx - 0.13, hy - 0.005],
    [hx - 0.14, hy + 0.035],
    [hx - 0.1, hy + 0.035],
    [hx - 0.05, hy + 0.04],
  ]);
  F(g, BI.beak);
  E(g, hx + 0.01, hy - 0.045, 0.045, 0.02, -0.15);
  F(g, BI.comb);
  E(g, hx, hy - 0.02, 0.015, 0.015);
  F(g, [10, 10, 12]);
  g.lineWidth = 0.05;
  g.strokeStyle = "rgb(70,66,64)";
  g.beginPath();
  g.moveTo(-0.02, -0.1);
  g.lineTo(-0.03, 0);
  g.moveTo(0.06, -0.09);
  g.lineTo(0.06, 0);
  g.stroke();
}
function drawGrouse(g: CanvasRenderingContext2D, pose: string) {
  const H = pose === "feed" ? [-0.36, -0.42] : pose === "alert" ? [-0.16, -0.86] : [-0.18, -0.72],
    hx = H[0],
    hy = H[1];
  g.lineCap = "round";
  g.strokeStyle = "rgb(18,18,28)";
  g.lineWidth = 0.07;
  g.beginPath();
  g.moveTo(0.22, -0.3);
  g.quadraticCurveTo(0.5, -0.24, 0.58, -0.04);
  g.quadraticCurveTo(0.62, 0.04, 0.72, -0.04);
  g.stroke();
  g.beginPath();
  g.moveTo(0.22, -0.26);
  g.quadraticCurveTo(0.46, -0.12, 0.5, 0.06);
  g.quadraticCurveTo(0.52, 0.14, 0.62, 0.1);
  g.stroke();
  E(g, 0.3, -0.2, 0.09, 0.065, 0.4);
  F(g, [246, 246, 246]);
  E(g, 0.03, -0.34, 0.27, 0.2, -0.2);
  F(g, [22, 24, 40]);
  E(g, -0.04, -0.42, 0.14, 0.07, -0.2);
  F(g, [56, 64, 116]);
  P(g, [
    [-0.08, -0.44],
    [0.12, -0.46],
    [0.26, -0.34],
    [0.18, -0.22],
    [-0.02, -0.24],
  ]);
  F(g, [44, 38, 40]);
  lineSeg(g, [-0.04, -0.33], [0.2, -0.29], 0.04, [246, 246, 246]);
  P(g, [
    [-0.16, -0.46],
    [0.0, -0.52],
    [hx + 0.06, hy + 0.02],
    [hx - 0.05, hy + 0.05],
  ]);
  F(g, [22, 24, 40]);
  E(g, hx, hy, 0.075, 0.065);
  F(g, [22, 24, 40]);
  E(g, hx + 0.02, hy - 0.03, 0.03, 0.02);
  F(g, [70, 80, 140]);
  P(g, [
    [hx - 0.05, hy - 0.01],
    [hx - 0.12, hy + 0.02],
    [hx - 0.05, hy + 0.035],
  ]);
  F(g, [30, 30, 30]);
  E(g, hx + 0.005, hy - 0.04, 0.04, 0.02);
  F(g, [230, 40, 40]);
  g.lineWidth = 0.045;
  g.strokeStyle = "rgb(60,56,56)";
  g.beginPath();
  g.moveTo(0, -0.15);
  g.lineTo(-0.01, 0);
  g.moveTo(0.08, -0.15);
  g.lineTo(0.08, 0);
  g.stroke();
}
function sprBird(species: GenSpecies, pose: string, L: number, face = 1) {
  const w = Math.ceil(L * 1.7),
    H = Math.ceil(L * 1.3),
    c = mk(w, H),
    g = c.getContext("2d")!,
    x = w * 0.45,
    y = H - 2;
  g.translate(x, y);
  g.scale(L * face, L);
  (species === "grouse" ? drawGrouse : drawCaper)(g, pose);
  return { c: snap(c, 100, [16, 14, 20]), ax: x, ay: y };
}

/** What you see when lying down with the view blocked, drawn around the bird's position. */
function drawObstruction(
  g: CanvasRenderingContext2D,
  type: string | null,
  cx: number,
  cy: number,
  sc: number,
  seed: number,
  season: GenSeason,
  W: number,
  H: number,
  bh: number,
) {
  if (type === "clear" || !type) return;
  const R = mulberry(seed);
  const snowy = season === "winter";
  if (type === "veg") {
    const cols: RGB[] = [
      [84, 56, 64],
      [112, 78, 80],
      [70, 88, 52],
      [138, 104, 72],
      [52, 64, 40],
    ];
    for (let i = 0; i < 110; i++) {
      const x = cx + (R() - 0.5) * W * 1.1,
        base = cy + H * 0.6,
        top = cy - bh * (0.9 + R() * 0.9) - R() * H * 0.15;
      g.strokeStyle = rgb(cols[Math.floor(R() * cols.length)]);
      g.lineWidth = (2 + R() * 5) * sc;
      g.lineCap = "round";
      g.globalAlpha = 0.55 + R() * 0.4;
      g.beginPath();
      g.moveTo(x, base);
      g.quadraticCurveTo(x + (R() - 0.5) * 20 * sc, (base + top) / 2, x + (R() - 0.5) * 26 * sc, top);
      g.stroke();
    }
    g.globalAlpha = 1;
  } else if (type === "trees" || type === "partial") {
    const n = type === "trees" ? 46 : 12,
      cols: RGB[] = [
        [16, 26, 24],
        [26, 42, 34],
        [38, 58, 44],
      ];
    g.strokeStyle = "rgb(70,48,38)";
    g.lineWidth = 3 * sc;
    for (let i = 0; i < (type === "trees" ? 6 : 3); i++) {
      const y = cy + (R() - 0.5) * H * 0.9;
      g.beginPath();
      g.moveTo(cx - W * 0.7, y);
      g.lineTo(cx + W * 0.7, y + (R() - 0.5) * 30 * sc);
      g.stroke();
    }
    if (type === "trees")
      for (let i = 0; i < 14; i++) {
        const a = R() * 6.283,
          r = R() * bh * 0.8;
        g.fillStyle = rgb(cols[Math.floor(R() * 3)]);
        g.beginPath();
        g.ellipse(cx + Math.cos(a) * r, cy + Math.sin(a) * r * 0.8, bh * (0.7 + R() * 0.5), bh * (0.4 + R() * 0.3), (R() - 0.5) * 0.6, 0, 6.2832);
        g.fill();
      }
    for (let i = 0; i < n; i++) {
      let x = cx + (R() - 0.5) * W;
      const y = cy + (R() - 0.5) * H;
      if (type === "partial" && Math.hypot(x - cx, y - cy) < bh * 1.1) x += (x < cx ? -1 : 1) * bh * 1.2;
      const rx = (10 + R() * 26) * sc,
        ry = (5 + R() * 12) * sc;
      g.fillStyle = rgb(cols[Math.floor(R() * 3)]);
      g.beginPath();
      g.ellipse(x, y, rx, ry, (R() - 0.5) * 0.6, 0, 6.2832);
      g.fill();
      if (snowy && R() < 0.6) {
        g.fillStyle = "#e8eef8";
        g.beginPath();
        g.ellipse(x, y - ry * 0.5, rx * 0.8, ry * 0.4, 0, 0, 6.2832);
        g.fill();
      }
    }
  } else if (type === "terrain") {
    const top = cy - bh * 1.15;
    g.fillStyle = snowy ? "#dfe6f2" : "#4e4a36";
    g.beginPath();
    g.moveTo(cx - W, cy + H);
    for (let x = -W; x <= W; x += 8 * sc) g.lineTo(cx + x, top + Math.sin(x / (40 * sc) + seed) * 8 * sc + (R() - 0.5) * 4 * sc);
    g.lineTo(cx + W, cy + H);
    g.closePath();
    g.fill();
    g.strokeStyle = snowy ? "#f6f8fc" : "#6e7a44";
    g.lineWidth = 2 * sc;
    for (let x = -W; x <= W; x += 5 * sc) {
      const yy = top + Math.sin(x / (40 * sc) + seed) * 8 * sc;
      g.beginPath();
      g.moveTo(cx + x, yy + 2 * sc);
      g.lineTo(cx + x + (R() - 0.5) * 6 * sc, yy - (3 + R() * 7) * sc);
      g.stroke();
    }
  }
}

// ===================== object sprites + ground/overlay render =====================
type SpriteCache = Record<string, { c: HTMLCanvasElement; ax: number; ay: number; perch?: number[] | null }>;
type ObjRuntime = Obj & {
  px: number;
  py: number;
  spr?: { c: HTMLCanvasElement; ax: number; ay: number; perch?: number[] | null };
  sh?: number;
};

function setSprite(G: World, o: ObjRuntime, get: (key: string, fn: () => { c: HTMLCanvasElement; ax: number; ay: number; perch?: number[] | null }) => { c: HTMLCanvasElement; ax: number; ay: number; perch?: number[] | null }) {
  const ss = G.season;
  o.px = o.x / MPX;
  o.py = o.y / MPY;
  if (o.birdTree) {
    if (o.k === "b") {
      o.spr = sprBirch((o.hm ?? 10) * 3.1, G.s + (o.x | 0), ss, true);
      o.sh = 6;
    } else {
      o.spr = sprPine((o.hm ?? 15) * 2.9, G.s + 5 + (o.x | 0), ss, o.perch || "top");
      o.sh = 10;
    }
  } else if (o.k === "s") {
    const b = Math.round(((o.hm ?? 10) - 10) / 2),
      v = Math.floor((o.v ?? 0) * 4),
      hp = (10 + b * 2) * 3;
    o.spr = get(`s${b}${v}`, () => sprSpruce(hp, hp * 0.24, b * 31 + v * 7 + G.s, ss));
    o.sh = hp * 0.22;
  } else if (o.k === "p") {
    const b = Math.round(((o.hm ?? 12) - 12) / 2),
      v = Math.floor((o.v ?? 0) * 4),
      hp = (12 + b * 2) * 2.9;
    o.spr = get(`p${b}${v}`, () => sprPine(hp, b * 13 + v * 5 + G.s, ss));
    o.sh = 9;
  } else if (o.k === "b") {
    const b = Math.round(((o.hm ?? 8) - 8) / 2.5),
      v = Math.floor((o.v ?? 0) * 3),
      hp = (8 + b * 2.5) * 3.1;
    o.spr = get(`b${b}${v}`, () => sprBirch(hp, b * 17 + v * 3 + G.s, ss));
    o.sh = 6;
  } else if (o.k === "r") {
    const v = Math.floor((o.v ?? 0) * 2);
    o.spr = get(`r${o.r}${v}`, () => sprBoulder(o.r ?? 8, (o.r ?? 8) * 11 + v + G.s, ss));
    o.sh = o.r ?? 8;
  } else if (o.k === "j") {
    const v = Math.floor((o.v ?? 0) * 3);
    o.spr = get(`j${v}`, () => sprJuniper(v * 19 + G.s, ss));
    o.sh = 5;
  } else if (o.k === "t") {
    o.spr = get(`t${o.r}`, () => sprStone(o.r ?? 2, ss));
    o.sh = 0;
  }
}

const PALS: Record<number, RGB[]> = {
  0: [
    [34, 44, 30],
    [50, 62, 34],
    [70, 82, 40],
    [96, 102, 50],
    [124, 124, 62],
  ],
  1: [
    [60, 34, 34],
    [94, 42, 38],
    [128, 52, 40],
    [156, 74, 46],
    [110, 88, 46],
  ],
  2: [
    [64, 46, 46],
    [92, 64, 58],
    [120, 86, 68],
    [146, 112, 84],
  ],
  3: [
    [108, 110, 92],
    [142, 144, 120],
    [176, 178, 150],
    [204, 204, 176],
  ],
  4: [
    [130, 96, 46],
    [172, 132, 58],
    [204, 166, 80],
    [226, 196, 112],
  ],
  5: [
    [76, 76, 82],
    [106, 104, 106],
    [140, 136, 128],
    [176, 170, 156],
  ],
  6: [
    [146, 130, 100],
    [180, 164, 128],
    [208, 194, 158],
  ],
  7: [
    [26, 38, 54],
    [40, 58, 76],
    [66, 88, 104],
    [120, 136, 140],
  ],
  8: [
    [88, 80, 60],
    [100, 92, 68],
  ],
};
const SNOWC: RGB[] = [
  [168, 182, 208],
  [196, 208, 228],
  [220, 228, 242],
  [240, 244, 252],
];
const ICE_THIN: RGB[] = [
  [52, 66, 84],
  [70, 86, 104],
  [90, 106, 122],
];
const ICE_SAFE: RGB[] = [
  [196, 208, 226],
  [216, 224, 238],
  [234, 238, 248],
];
const LEAF: RGB[] = [
  [222, 164, 52],
  [196, 104, 40],
  [240, 196, 84],
  [150, 60, 38],
  [60, 44, 34],
  [92, 108, 50],
];

function renderGround(G: World, objs: ObjRuntime[]) {
  const WW = G.WW,
    WH = G.WH,
    N = G.N;
  const c = mk(WW, WH),
    x = c.getContext("2d")!,
    id = x.createImageData(WW, WH),
    d = id.data,
    s = G.s,
    ss = G.season;
  for (let py = 0; py < WH; py++) {
    const ym = py * MPY,
      yi = Math.min(N - 1, ym | 0);
    for (let px = 0; px < WW; px++) {
      const xm = px * MPX,
        xi = Math.min(N - 1, xm | 0),
        k = yi * N + xi,
        t = G.gt[k],
        b = BAY[(py & 3) * 4 + (px & 3)];
      const tex = 0.45 * fbm(xm, ym, 6, s + 31) + 0.55 * hash(px, py, s + 5);
      const hx = G.h[yi * N + Math.min(N - 1, xi + 1)] - G.h[yi * N + Math.max(0, xi - 1)],
        hy = G.h[Math.min(N - 1, yi + 1) * N + xi] - G.h[Math.max(0, yi - 1) * N + xi];
      const sh = clamp(1 - hx * 0.55 + hy * 0.28, 0.6, 1.4);
      let col: number[];
      if (t === 7) {
        const ic = G.ice[k];
        if (ic === 2) col = ramp(ICE_SAFE, 0.3 + hash(px, py, s + 35) * 0.6, b);
        else if (ic === 1) {
          col = ramp(ICE_THIN, 0.3 + hash(px, py, s + 35) * 0.5, b);
          if (hash(px >> 1, py, s + 70) < 0.04) col = [140, 156, 170];
        } else col = ramp(PALS[7], 0.3 + hash(px, py, s + 35) * 0.5, b);
      } else if (G.snow[k]) {
        col = ramp(SNOWC, tex * 0.7 + 0.35 + (sh - 1) * 1.6, b);
        if (ss === "winter" && G.dens[k] > 0.5 && hash(px, py, s + 80) < 0.12) col = [88, 92, 84];
      } else {
        if (t === 6) {
          col = ramp(PALS[6], 0.4 + hash(px, py, s + 37) * 0.5, b);
        } else if (t === 4 && fbm(xm, ym, 5, s + 36) > 0.7) {
          col = ss === "late" ? ramp(ICE_SAFE, 0.4, b) : (lit(ramp(PALS[7], 0.3 + hash(px, py, s + 9) * 0.5, b), 0.9) as RGB);
        } else col = ramp(PALS[t], tex * 1.5 - 0.3, b);
        if (t !== 6) {
          if (G.dens[k] > 0.5) col = lit(col, 0.82);
          col = lit(col, sh);
          if ((sh - 1.06) * 3 > b && t !== 4) col = [col[0] * 0.8 + 51, col[1] * 0.8 + 39, col[2] * 0.8 + 22];
          if (ss === "late") {
            if (t === 4) col = [col[0] * 0.7 + 66, col[1] * 0.7 + 68, col[2] * 0.7 + 74];
            if (b > 0.8) col = [col[0] * 0.6 + 90, col[1] * 0.6 + 94, col[2] * 0.6 + 100];
          }
          if (t < 4 && hash(px, py, s + 77) < (ss === "early" ? 0.012 : 0.004)) col = LEAF[Math.floor(hash(px, py, s + 78) * 6)];
        }
      }
      const i = (py * WW + px) * 4;
      d[i] = col[0];
      d[i + 1] = col[1];
      d[i + 2] = col[2];
      d[i + 3] = 255;
    }
  }
  for (const o of objs) {
    if (!o.sh) continue;
    const r = o.sh,
      cx = o.px + 2 + r * 0.35,
      cy = o.py,
      k = ss === "early" ? 0.55 : 0.78;
    for (let yy = Math.floor(cy - r * 0.45); yy <= cy + r * 0.5; yy++)
      for (let xx = Math.floor(cx - r); xx <= cx + r * 1.6; xx++) {
        if (xx < 0 || yy < 0 || xx >= WW || yy >= WH || (xx + yy) % 2) continue;
        const u = (xx - cx) / (xx < cx ? r : r * 1.6);
        if (u * u + ((yy - cy) / (r * 0.42)) ** 2 >= 1) continue;
        const i = (yy * WW + xx) * 4;
        d[i] *= k;
        d[i + 1] *= k;
        d[i + 2] *= k + 0.05;
      }
  }
  x.putImageData(id, 0, 0);
  return c;
}

function renderOverlay(G: World) {
  const WW = G.WW,
    WH = G.WH,
    GN = G.GN;
  const c = mk(WW, WH),
    x = c.getContext("2d")!,
    id = x.createImageData(WW, WH),
    d = id.data,
    win = G.season === "winter";
  const E1 = win ? [30, 80, 200] : [170, 230, 255],
    C1 = win ? [60, 110, 230] : [70, 122, 240],
    B1 = win ? [40, 120, 220] : [130, 210, 255];
  const cellOf = (px: number, py: number) => {
    const X = Math.min(GN - 1, ((px * MPX) / CELL) | 0),
      Y = Math.min(GN - 1, ((py * MPY) / CELL) | 0);
    return Y * GN + X;
  };
  for (let py = 1; py < WH - 1; py++)
    for (let px = 1; px < WW - 1; px++) {
      const k = cellOf(px, py);
      if (G.canopy[k] > 3) continue;
      const mi = Math.min(G.N - 1, (py * MPY) | 0) * G.N + Math.min(G.N - 1, (px * MPX) | 0);
      if (G.gt[mi] === 7 && G.ice[mi] === 0) continue;
      const i = (py * WW + px) * 4,
        s0 = G.hs?.[k],
        b0 = G.hb?.[k];
      if (s0) {
        const edge = !G.hs?.[cellOf(px - 1, py)] || !G.hs?.[cellOf(px + 1, py)] || !G.hs?.[cellOf(px, py - 1)] || !G.hs?.[cellOf(px, py + 1)];
        if (edge) {
          d[i] = E1[0];
          d[i + 1] = E1[1];
          d[i + 2] = E1[2];
          d[i + 3] = 235;
        } else if ((px + py) % 2 === 0) {
          d[i] = C1[0];
          d[i + 1] = C1[1];
          d[i + 2] = C1[2];
          d[i + 3] = win ? 150 : 200;
        }
      } else if (b0 && (px + py) % 6 < 2) {
        d[i] = B1[0];
        d[i + 1] = B1[1];
        d[i + 2] = B1[2];
        d[i + 3] = 185;
      }
    }
  x.putImageData(id, 0, 0);
  return c;
}

function renderWorld(G: World, sorted: ObjRuntime[], ground: HTMLCanvasElement) {
  const c = mk(G.WW, G.WH),
    g = c.getContext("2d")!;
  g.drawImage(ground, 0, 0);
  for (const o of sorted) if (o.spr) g.drawImage(o.spr.c, Math.round(o.px - o.spr.ax), Math.round(o.py - o.spr.ay));
  return c;
}

const GROUND_INFO: [string, number][] = [
  ["wet moss, quiet", 0.12],
  ["bilberry, rustling", 0.3],
  ["heather, rustling", 0.45],
  ["dry lichen, crunchy", 0.62],
  ["bog, squelching", 0.5],
  ["bare rock", 0.3],
  ["gravel road, crunchy", 0.85],
  ["stream, splashing", 1],
  ["road verge", 0.35],
];

const SPEED_PACE = { walk: 9, sneak: 3.4, creep: 1.4 };
const SKI_PACE = { walk: 7, sneak: 3, creep: 1.3 };
const NOISE_FACTOR: Record<string, number> = { walk: 1, sneak: 0.4, creep: 0.15 };

type LieView = { view: "clear" | "partial" | "trees" | "terrain" | "veg"; obs: number; hits: number };
type Pace = "walk" | "sneak" | "creep";

/**
 * Runtime session: everything that changes while the player plays one
 * Smygjakt attempt. Mirrors the ported prototype's module-level `st`
 * object, but scoped to one engine instance instead of globals.
 */
class SmygjaktSession {
  G: World;
  objs: ObjRuntime[] = [];
  sorted: ObjRuntime[] = [];
  ground!: HTMLCanvasElement;
  overlay!: HTMLCanvasElement;
  worldImg!: HTMLCanvasElement;
  spriteCache: SpriteCache = {};

  hx: number;
  hy: number;
  pace: Pace = "sneak";
  moving = false;
  face = 1;
  frame = 0;
  fT = 0;
  stepT = 0;
  moveHoldSec = 0;
  still = 9;
  markA = 1;
  glassed = false;
  glassMode = false;
  gc: { x: number; y: number } | null = null;
  lockT = 0;
  lockNeed = 1;
  glassSees = false;
  bface = 1;
  bfT = 2;
  bstate: "feed" | "look" = "feed";
  btimer = 4;
  known = true;
  spooks = 0;
  skis: boolean;
  trail: { x: number; y: number; ang: number; len: number; t: number } | null = null;
  rings: { x: number; y: number; r: number; t: number; loud: boolean }[] = [];

  nerve: number;
  alert = 0;
  meas: number | null = null;
  reason: "seen" | "heard" | "close" | null = null;
  noise = 0;
  noiseSrc = "standing still";

  prone = 0;
  lieSeed = 0;

  msg = "";
  msgT = 0;

  elapsedSec = 0;
  gameSecAcc = 0;
  over: "cancelled" | "spooked" | "dark" | "ready" | null = null;

  constructor(G: World) {
    this.G = G;
    this.hx = G.start.x;
    this.hy = G.start.y;
    this.skis = G.season === "winter";
    this.nerve = 0;
    this.face = G.bird.x >= this.hx ? 1 : -1;
  }
}

function nearestBird(S: SmygjaktSession): Bird {
  let b = S.G.birds[0],
    bd = 1e9;
  for (const q of S.G.birds) {
    const d = Math.hypot(q.x - S.hx, q.y - S.hy);
    if (d < bd) {
      bd = d;
      b = q;
    }
  }
  return b;
}
function distBird(S: SmygjaktSession): number {
  const b = nearestBird(S);
  return Math.hypot(S.hx - b.x, S.hy - b.y);
}
function liveBearing(S: SmygjaktSession): number {
  return vecToCompass(S.G.bird.x - S.hx, S.G.bird.y - S.hy);
}
function cellIdx(S: SmygjaktSession, x: number, y: number) {
  const GN = S.G.GN;
  return clamp(Math.floor(y / CELL), 0, GN - 1) * GN + clamp(Math.floor(x / CELL), 0, GN - 1);
}
function mIdx(S: SmygjaktSession, x: number, y: number) {
  const N = S.G.N;
  return clamp(y | 0, 0, N - 1) * N + clamp(x | 0, 0, N - 1);
}
function blocked(S: SmygjaktSession, x: number, y: number) {
  const WORLD = S.G.WORLD;
  if (x < 2 || y < 2 || x > WORLD - 2 || y > WORLD - 2) return true;
  const k = mIdx(S, x, y);
  return S.G.block[k] === 1 || (S.G.lake[k] === 1 && S.G.ice[k] === 0 && S.G.broken[k] === 0);
}
function say(S: SmygjaktSession, t: string, onStatus?: (t: string) => void) {
  S.msg = t;
  S.msgT = 3.5;
  onStatus?.(t);
}
function groundInfo(S: SmygjaktSession, x: number, y: number) {
  const k = mIdx(S, x, y),
    t = S.G.gt[k],
    ss = S.G.season;
  if (t === GT.WATER) {
    const ic = S.G.ice[k];
    if (S.G.broken[k] || ic === 0) return { name: "water, splashing", noise: 1, speed: 0.4 };
    if (ic === 1) return { name: "dark ice, creaking", noise: 0.55, speed: 0.9, thin: true };
    return { name: "snowy ice, firm", noise: 0.2, speed: 1 };
  }
  if (ss === "winter") return S.skis ? { name: "powder snow, skis gliding", noise: 0.22, speed: 1 } : { name: "deep snow, sinking in", noise: 0.3, speed: 0.3 };
  if (S.G.snow[k]) return { name: "thin snow, crunchy", noise: 0.45, speed: 0.95 };
  if (ss === "late" && t === GT.BOG) return { name: "frozen bog, firm", noise: 0.3, speed: 1.25 };
  return { name: GROUND_INFO[t][0], noise: GROUND_INFO[t][1], speed: t === GT.BOG ? 0.7 : 1 };
}
function tryMove(S: SmygjaktSession, dx: number, dy: number) {
  for (const a of [0, 0.5, -0.5, 1, -1, 1.4, -1.4]) {
    const c = Math.cos(a),
      sn = Math.sin(a),
      mx = dx * c - dy * sn,
      my = dx * sn + dy * c;
    if (!blocked(S, S.hx + mx, S.hy + my)) {
      S.hx += mx;
      S.hy += my;
      return true;
    }
  }
  return false;
}

/** The view from a lying position: clear, partial, trees, terrain or vegetation right in front. */
function lieView(S: SmygjaktSession): LieView {
  const G = S.G,
    b = nearestBird(S),
    k0 = cellIdx(S, S.hx, S.hy),
    m0 = mIdx(S, S.hx, S.hy),
    gt = G.gt[m0];
  if (G.canopy[k0] > 3) return { view: "trees", obs: 1.5, hits: 99 };
  const veg = G.season !== "winter" && !G.snow[m0] && (gt === GT.HEATH || gt === GT.BERRY);
  const L = Math.hypot(b.x - S.hx, b.y - S.hy),
    n = Math.ceil(L),
    h0 = G.h[m0] + 0.35,
    zb = b.eyeZ;
  let hits = 0,
    first: number | null = null;
  for (let q = 1; q < n; q++) {
    const t = q / n;
    if (t > 0.985) break;
    const x = S.hx + (b.x - S.hx) * t,
      y = S.hy + (b.y - S.hy) * t,
      z = h0 + (zb - h0) * t,
      hh = G.h[mIdx(S, x, y)],
      c = G.canopy[cellIdx(S, x, y)];
    if (hh > z) {
      if (veg) return { view: "veg", obs: 1, hits };
      return { view: "terrain", obs: first ?? q, hits };
    }
    if (c > 0 && hh + c > z) {
      hits++;
      if (first === null) first = q;
    }
  }
  if (veg) return { view: "veg", obs: 1, hits };
  if (hits > 3) return { view: "trees", obs: first ?? L, hits };
  if (hits > 0) return { view: "partial", obs: first ?? L, hits };
  return { view: "clear", obs: L, hits: 0 };
}

/** The bird relocates to a fresh tree after the first spook, instead of leaving for good. */
function relocateGroup(S: SmygjaktSession) {
  const G = S.G,
    R = mulberry((G.seed + S.spooks * 777) | 0),
    away = Math.atan2(S.hy - G.bird.y, S.hx - G.bird.x) + Math.PI;
  let best: Obj | null = null,
    bestScore = -1;
  for (const o of S.objs) {
    if (!(o.k === "s" || o.k === "p" || o.k === "b") || o.birdTree) continue;
    const a = Math.atan2(o.y - G.bird.y, o.x - G.bird.x),
      d = Math.hypot(o.x - G.bird.x, o.y - G.bird.y);
    if (d < 40 || d > 220) continue;
    const align = Math.cos(a - away);
    const score = align * 2 - d / 200 + R() * 0.3;
    if (score > bestScore) {
      bestScore = score;
      best = o;
    }
  }
  if (!best) return;
  best.birdTree = true;
  best.perch = G.species === "caper" ? (R() < 0.6 ? "top" : "branch") : null;
  const idx = S.objs.indexOf(best as ObjRuntime);
  if (idx >= 0) setSprite(G, S.objs[idx], (k, fn) => S.spriteCache[k] ?? (S.spriteCache[k] = fn()));
  for (const o of S.objs) if (o.birdTree && o !== best) o.birdTree = false;
  G.birds = G.birds.map((b, i) => ({ tree: best!, slot: i, x: best!.x, y: best!.y, eyeZ: 0 }));
  setBirdEyes(G);
  computeSight(G);
  S.known = false;
  S.glassSees = false;
  S.gc = null;
}

function flush(S: SmygjaktSession, onStatus?: (t: string) => void) {
  S.spooks++;
  const b = nearestBird(S);
  S.trail = { x: b.x, y: b.y, ang: Math.atan2(S.hx - b.x, -(S.hy - b.y)), len: 60 + Math.random() * 60, t: 6 };
  if (S.spooks >= 2) {
    S.over = "spooked";
    say(S, "Fuglen letter for godt. Jakten er over for denne gang.", onStatus);
    return;
  }
  say(S, "Fuglen letter, men slår seg ned igjen i nærheten.", onStatus);
  relocateGroup(S);
  S.nerve = Math.min(S.nerve, 0.4);
  S.alert = S.nerve;
}

function useRange(S: SmygjaktSession, lrfRangeErrorPercent: number | undefined, onStatus?: (t: string) => void) {
  const d = distBird(S);
  if (lrfRangeErrorPercent == null) {
    say(S, "Ingen avstandsmåler i utstyret.", onStatus);
    return;
  }
  S.meas = Math.round(measureDistanceWithLrf(d, { rangeErrorPercent: lrfRangeErrorPercent }, Math.random));
  say(S, `Avstandsmåler: ca ${S.meas} m`, onStatus);
}

const GLASS_R = 140;

/** Can the player, while glassing, actually resolve the bird at the cursor? Real LOS + distance + hold time gate it. */
function canSeeBird(S: SmygjaktSession): boolean {
  if (!S.gc) return false;
  const b = nearestBird(S),
    k = cellIdx(S, S.hx, S.hy);
  const hidden = S.prone ? !S.G.hp?.[k] : S.moving ? !S.G.hs?.[k] : !S.G.hb?.[k];
  if (hidden) return false;
  const dx = b.x - S.gc.x,
    dy = b.y - S.gc.y;
  return Math.hypot(dx, dy) < GLASS_R / 10;
}

function tickBirdAi(S: SmygjaktSession, dt: number) {
  S.btimer -= dt;
  if (S.btimer <= 0) {
    S.btimer = 2.5 + Math.random() * 4;
    S.bstate = S.bstate === "feed" ? "look" : Math.random() < 0.65 ? "feed" : "look";
  }
  S.bfT -= dt;
  if (S.bfT <= 0) {
    S.bfT = 1.5 + Math.random() * 3;
    S.bface = Math.random() < 0.5 ? 1 : -1;
  }
}

function worldToCam(S: SmygjaktSession) {
  return { x: S.hx / MPX, y: S.hy / MPY };
}

/** One physics/AI tick. Nerve now runs through the canonical encounter-nerve engine (see nervousness.ts), not an internal copy. */
function update(
  S: SmygjaktSession,
  dt: number,
  input: { dx: number; dy: number },
  opts: SmygjaktInitOptions,
  onStatus?: (t: string) => void,
) {
  if (S.over) return;
  const G = S.G;
  S.fT += dt;
  if (S.fT > 0.14) {
    S.fT = 0;
    S.frame = (S.frame + 1) % 4;
  }
  if (S.msgT > 0) S.msgT -= dt;
  if (S.trail) {
    S.trail.t -= dt;
    if (S.trail.t <= 0) S.trail = null;
  }
  S.rings = S.rings.filter((r) => {
    r.t -= dt;
    r.r += dt * 60;
    return r.t > 0;
  });
  tickBirdAi(S, dt);

  if (!S.prone) {
    const mag = Math.hypot(input.dx, input.dy);
    S.moving = mag > 0.05;
    if (S.moving) {
      S.face = input.dx >= 0 ? 1 : input.dx < -0.05 ? -1 : S.face;
      const pace = S.pace,
        base = (S.skis ? SKI_PACE : SPEED_PACE)[pace],
        gi = groundInfo(S, S.hx, S.hy),
        spd = base * (gi.speed ?? 1) * dt;
      const ux = input.dx / mag,
        uy = input.dy / mag;
      if (tryMove(S, ux * spd, uy * spd)) {
        S.stepT += dt;
        const stepEvery = pace === "walk" ? 0.42 : pace === "sneak" ? 0.6 : 0.85;
        if (S.stepT > stepEvery) {
          S.stepT = 0;
          const n = (gi.noise ?? 0.3) * (NOISE_FACTOR[pace] ?? 1);
          if (n > 0.42) S.rings.push({ x: S.hx, y: S.hy, r: 2, t: 0.8, loud: n > 0.7 });
        }
      }
      S.noiseSrc = groundInfo(S, S.hx, S.hy).name;
    } else S.stepT = 0;
    S.moveHoldSec = S.moving ? S.moveHoldSec + dt : 0;
  } else {
    S.moving = false;
    S.moveHoldSec = 0;
  }
  S.noise = S.moving ? (groundInfo(S, S.hx, S.hy).noise ?? 0.3) * (NOISE_FACTOR[S.pace] ?? 1) : 0.05;

  if (S.glassMode) {
    if (canSeeBird(S)) {
      S.lockT += dt;
      if (S.lockT >= S.lockNeed) {
        S.glassSees = true;
        S.known = true;
      }
    } else S.lockT = Math.max(0, S.lockT - dt * 1.5);
  }

  const k = cellIdx(S, S.hx, S.hy),
    hidden = S.prone ? !G.hp?.[k] : S.moving ? !G.hs?.[k] : !G.hb?.[k];
  const losActive = !hidden;
  const d = distBird(S);
  const tick = tickEncounterNerve(S.nerve, dt, {
    distanceM: d,
    isMoving: S.moving,
    moveHoldSec: S.moveHoldSec,
    camoSneakPct: opts.camoSneakPct,
    losActive,
    birdSeesPlayer: S.bstate !== "feed" ? 0.8 : 0.3,
    nerveRateMult: opts.realismNerveRateMult,
    zenMode: opts.zenMode,
  });
  S.nerve = tick.nerve;
  S.alert = tick.nerve;
  if (tick.reason === "always_flush") S.reason = "close";
  else if (S.moving) S.reason = "seen";
  else if (losActive) S.reason = "seen";
  else S.reason = S.alert > 0.3 ? "heard" : null;
  if (tick.flushes && !S.over) flush(S, onStatus);

  if (!S.over) {
    S.elapsedSec += dt;
    S.gameSecAcc += dt;
    const whole = Math.floor(S.gameSecAcc);
    if (whole > 0) {
      S.gameSecAcc -= whole;
      opts.onGameSeconds?.(whole);
    }
    G.clock += dt * 2; // in-scene day clock runs faster than the host's hunt clock (see onGameSeconds)
    if (G.clock >= SEASONS[G.season].dark && S.over === null) {
      S.over = "dark";
      say(S, "Det mørkner. Du må gi deg for i dag.", onStatus);
    }
  }
}

function snapshot(S: SmygjaktSession, opts: SmygjaktInitOptions): SmygjaktStateSnapshot {
  const lv = S.prone ? lieView(S) : null;
  return {
    pace: S.pace,
    moving: S.moving,
    prone: !!S.prone,
    lieGrade: lv ? lv.view : null,
    canAim: !!lv && (lv.view === "clear" || lv.view === "partial"),
    glassMode: S.glassMode,
    glassLocked: S.glassSees,
    skis: S.skis,
    nerve01: clamp(S.alert, 0, 1.35) / 1.35,
    noise01: clamp(S.noise, 0, 1),
    noiseSrc: S.noiseSrc,
    nerveReason: S.reason,
    distanceM: distBird(S),
    bearingDeg: liveBearing(S),
    measuredDistanceM: S.meas,
    rangefinderEquipped: opts.lrfRangeErrorPercent != null,
    msg: S.msg,
    over: S.over,
  };
}

function draw(S: SmygjaktSession, ctx: CanvasRenderingContext2D, vw: number, vh: number) {
  const G = S.G;
  ctx.fillStyle = "#0a0f0a";
  ctx.fillRect(0, 0, vw, vh);
  const cam = worldToCam(S);
  let camX = cam.x - vw / 2,
    camY = cam.y - vh / 2;
  camX = clamp(camX, 0, Math.max(0, G.WW - vw));
  camY = clamp(camY, 0, Math.max(0, G.WH - vh));
  const sx = (wx: number) => wx / MPX - camX,
    sy = (wy: number) => wy / MPY - camY;

  ctx.drawImage(S.worldImg, camX, camY, vw, vh, 0, 0, vw, vh);
  ctx.globalAlpha = 0.9;
  ctx.drawImage(S.overlay, camX, camY, vw, vh, 0, 0, vw, vh);
  ctx.globalAlpha = 1;

  for (const r of S.rings) {
    ctx.globalAlpha = clamp(r.t / 0.8, 0, 1) * (r.loud ? 0.5 : 0.3);
    ctx.strokeStyle = r.loud ? "#ffdf6b" : "#cfe6ff";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(sx(r.x), sy(r.y), r.r, 0, 6.2832);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  if (S.trail) {
    ctx.save();
    ctx.globalAlpha = clamp(S.trail.t / 6, 0, 1) * 0.7;
    ctx.strokeStyle = "#e8e4d8";
    ctx.setLineDash([6, 6]);
    ctx.lineWidth = 2;
    const [ux, uy] = compassToVec((S.trail.ang * 180) / Math.PI);
    ctx.beginPath();
    ctx.moveTo(sx(S.trail.x), sy(S.trail.y));
    ctx.lineTo(sx(S.trail.x + ux * S.trail.len), sy(S.trail.y + uy * S.trail.len));
    ctx.stroke();
    ctx.restore();
  }

  const playerCellK = cellIdx(S, S.hx, S.hy),
    playerHidden = S.prone ? !G.hp?.[playerCellK] : S.moving ? !G.hs?.[playerCellK] : !G.hb?.[playerCellK];
  const birdVisible = S.known && !playerHidden;
  if (birdVisible)
    for (const b of G.birds) {
      const pose = S.bstate === "feed" ? "feed" : "alert",
        L = G.species === "grouse" ? 20 : 30;
      const spr = sprBird(G.species, pose, L, S.bface);
      ctx.drawImage(spr.c, sx(b.x) - spr.ax, sy(b.y) - spr.ay);
    }

  const hunterPose = S.prone ? "prone" : S.pace === "walk" ? "stand" : S.pace === "sneak" ? "bent" : "kneel",
    HU = G.season === "winter" ? HUW : HU0;
  const hspr = sprHunter(HU, hunterPose, S.frame, S.face, S.skis);
  ctx.drawImage(hspr.c, sx(S.hx) - hspr.ax, sy(S.hy) - hspr.ay);

  if (S.prone) {
    const lv = lieView(S);
    if (lv.view !== "clear") {
      const bearR = (liveBearing(S) * Math.PI) / 180,
        [ux, uy] = [Math.sin(bearR), -Math.cos(bearR)];
      drawObstruction(ctx, lv.view, sx(S.hx) + ux * 40, sy(S.hy) + uy * 40 - 20, 1, (G.s + S.lieSeed) | 0, G.season, vw * 0.9, vh * 0.7, 30);
    }
  }

  if (S.glassMode) {
    ctx.save();
    ctx.fillStyle = "rgba(4,6,4,0.93)";
    ctx.fillRect(0, 0, vw, vh);
    const gx = S.gc ? sx(S.gc.x) : vw / 2,
      gy = S.gc ? sy(S.gc.y) : vh / 2;
    ctx.globalCompositeOperation = "destination-out";
    ctx.beginPath();
    ctx.ellipse(gx - GLASS_R * 0.55, gy, GLASS_R, GLASS_R, 0, 0, 6.2832);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(gx + GLASS_R * 0.55, gy, GLASS_R, GLASS_R, 0, 0, 6.2832);
    ctx.fill();
    ctx.globalCompositeOperation = "source-over";
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(gx - GLASS_R * 0.55, gy, GLASS_R, GLASS_R, 0, 0, 6.2832);
    ctx.ellipse(gx + GLASS_R * 0.55, gy, GLASS_R, GLASS_R, 0, 0, 6.2832);
    ctx.clip();
    ctx.drawImage(S.worldImg, camX, camY, vw, vh, 0, 0, vw, vh);
    ctx.globalAlpha = 0.9;
    ctx.drawImage(S.overlay, camX, camY, vw, vh, 0, 0, vw, vh);
    ctx.globalAlpha = 1;
    if (birdVisible)
      for (const b of G.birds) {
        const spr = sprBird(G.species, S.bstate === "feed" ? "feed" : "alert", (G.species === "grouse" ? 20 : 30) * 2, S.bface);
        ctx.drawImage(spr.c, sx(b.x) - spr.ax, sy(b.y) - spr.ay);
      }
    ctx.restore();
    ctx.strokeStyle = S.glassSees ? "#7CFC8A" : "#444";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.ellipse(gx - GLASS_R * 0.55, gy, GLASS_R, GLASS_R, 0, 0, 6.2832);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(gx + GLASS_R * 0.55, gy, GLASS_R, GLASS_R, 0, 0, 6.2832);
    ctx.stroke();
    if (S.lockT > 0 && !S.glassSees) {
      ctx.strokeStyle = "#ffe08a";
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.arc(gx, gy, GLASS_R * 1.12, -Math.PI / 2, -Math.PI / 2 + (S.lockT / S.lockNeed) * 6.2832);
      ctx.stroke();
    }
    ctx.restore();
  } else if (!S.known) {
    const bearR = (liveBearing(S) * Math.PI) / 180,
      [ux, uy] = [Math.sin(bearR), -Math.cos(bearR)],
      ax = vw / 2 + ux * Math.min(vw, vh) * 0.38,
      ay = vh / 2 + uy * Math.min(vw, vh) * 0.38;
    ctx.save();
    ctx.translate(ax, ay);
    ctx.rotate(Math.atan2(uy, ux) + Math.PI / 2);
    ctx.fillStyle = "rgba(255,224,138,0.85)";
    ctx.beginPath();
    ctx.moveTo(0, -10);
    ctx.lineTo(8, 8);
    ctx.lineTo(-8, 8);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
}

function seasonToGen(season: SmygjaktSeason): GenSeason {
  return season;
}
function speciesToGen(species: SmygjaktSpecies): GenSpecies {
  return species === "tiur" ? "caper" : "grouse";
}

export function createSmygjaktEngine(canvas: HTMLCanvasElement, opts: SmygjaktInitOptions): SmygjaktEngine {
  const genSeason = seasonToGen(opts.season),
    genSpecies = speciesToGen(opts.species);

  let G: World | null = null;
  for (let tries = 0; tries < 6; tries++) {
    const cand = generate(opts.seed + tries * 101, opts.distanceM, genSpecies, genSeason, opts.bearingDeg0);
    computeSight(cand);
    if (mapIsPlayable(cand) || tries === 5) {
      G = cand;
      break;
    }
  }
  if (!G) throw new Error("smygjakt: world generation failed");
  G.wind = compassToVec(opts.windFromDeg) as [number, number];

  const S = new SmygjaktSession(G);
  S.nerve = clamp(opts.initialNerve, 0, 1.35);
  S.alert = S.nerve;

  const spriteCache: SpriteCache = S.spriteCache;
  const getSprite = (key: string, fn: () => SpriteCache[string]) => spriteCache[key] ?? (spriteCache[key] = fn());
  S.objs = (G.objs as unknown as ObjRuntime[]).slice();
  for (const o of S.objs) setSprite(G, o, getSprite);
  S.sorted = S.objs.slice().sort((a, b) => a.py - b.py);
  S.ground = renderGround(G, S.objs);
  S.overlay = renderOverlay(G);
  S.worldImg = renderWorld(G, S.sorted, S.ground);

  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("smygjakt: canvas 2D context unavailable");

  let vw = 0,
    vh = 0,
    dpr = 1;
  function resize() {
    const rect = canvas.getBoundingClientRect();
    dpr = Math.min(2, window.devicePixelRatio || 1);
    vw = Math.max(1, Math.round(rect.width));
    vh = Math.max(1, Math.round(rect.height));
    canvas.width = Math.round(vw * dpr);
    canvas.height = Math.round(vh * dpr);
  }
  resize();
  const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => resize()) : null;
  ro?.observe(canvas);

  const moveInput = { dx: 0, dy: 0 };
  const keys = new Set<string>();
  function recomputeKeyMove() {
    let dx = 0,
      dy = 0;
    if (keys.has("w") || keys.has("arrowup")) dy -= 1;
    if (keys.has("s") || keys.has("arrowdown")) dy += 1;
    if (keys.has("a") || keys.has("arrowleft")) dx -= 1;
    if (keys.has("d") || keys.has("arrowright")) dx += 1;
    if (dx || dy) {
      const m = Math.hypot(dx, dy);
      dx /= m;
      dy /= m;
    }
    moveInput.dx = dx;
    moveInput.dy = dy;
  }
  function onKeyDown(e: KeyboardEvent) {
    const k = e.key.toLowerCase();
    if (["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright"].includes(k)) {
      keys.add(k);
      recomputeKeyMove();
      e.preventDefault();
    }
  }
  function onKeyUp(e: KeyboardEvent) {
    keys.delete(e.key.toLowerCase());
    recomputeKeyMove();
  }
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);

  let dragging = false;
  function pointerToWorld(clientX: number, clientY: number) {
    const rect = canvas.getBoundingClientRect(),
      cam = worldToCam(S);
    let camX = cam.x - vw / 2,
      camY = cam.y - vh / 2;
    camX = clamp(camX, 0, Math.max(0, G!.WW - vw));
    camY = clamp(camY, 0, Math.max(0, G!.WH - vh));
    const px = clientX - rect.left + camX,
      py = clientY - rect.top + camY;
    return { x: px * MPX, y: py * MPY };
  }
  function onPointerDown(e: PointerEvent) {
    if (!S.glassMode) return;
    dragging = true;
    const w = pointerToWorld(e.clientX, e.clientY);
    S.gc = w;
    S.lockT = 0;
    S.glassSees = false;
  }
  function onPointerMove(e: PointerEvent) {
    if (!dragging || !S.glassMode) return;
    const w = pointerToWorld(e.clientX, e.clientY);
    S.gc = w;
  }
  function onPointerUp() {
    dragging = false;
  }
  canvas.addEventListener("pointerdown", onPointerDown);
  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", onPointerUp);

  let raf = 0,
    last = performance.now(),
    destroyed = false,
    spookedFired = false,
    cancelFired = false;
  function frame(now: number) {
    if (destroyed) return;
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
    last = now;
    update(S, dt, moveInput, opts, opts.onStatus);
    opts.onProgress?.({ distanceM: distBird(S), bearingDeg: liveBearing(S) });
    opts.onNerveChange?.(S.alert);
    opts.onState?.(snapshot(S, opts));

    if (S.over === "spooked" && !spookedFired) {
      spookedFired = true;
      opts.onSpook({ nerve: S.alert, elapsedGameSec: Math.round(S.elapsedSec) });
    } else if (S.over === "dark" && !cancelFired) {
      cancelFired = true;
      opts.onCancel({ distanceM: distBird(S), bearingDeg: liveBearing(S), nerve: S.alert, elapsedGameSec: Math.round(S.elapsedSec) });
    }

    ctx!.save();
    ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
    draw(S, ctx!, vw, vh);
    ctx!.restore();
    raf = requestAnimationFrame(frame);
  }
  raf = requestAnimationFrame(frame);

  function destroy() {
    destroyed = true;
    cancelAnimationFrame(raf);
    ro?.disconnect();
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("keyup", onKeyUp);
    canvas.removeEventListener("pointerdown", onPointerDown);
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", onPointerUp);
  }

  return {
    destroy,
    requestCancel() {
      if (S.over) return;
      S.over = "cancelled";
      opts.onCancel({ distanceM: distBird(S), bearingDeg: liveBearing(S), nerve: S.alert, elapsedGameSec: Math.round(S.elapsedSec) });
    },
    setPace(p) {
      S.pace = p;
    },
    setMoveInput(dx, dy) {
      moveInput.dx = dx;
      moveInput.dy = dy;
    },
    toggleGlass() {
      S.glassMode = !S.glassMode;
      if (!S.glassMode) {
        S.lockT = 0;
      } else if (!S.gc) {
        S.gc = { x: G!.bird.x, y: G!.bird.y };
      }
    },
    setGlassCursor(dx, dy) {
      if (!S.gc) S.gc = { x: S.hx, y: S.hy };
      S.gc = { x: S.gc.x + dx * MPX, y: S.gc.y + dy * MPY };
    },
    toggleSkis() {
      S.skis = !S.skis;
    },
    lieDown() {
      if (S.over || S.prone) return;
      S.prone = 1;
      S.lieSeed = Math.random() * 1e6;
      say(S, "Du legger deg ned.", opts.onStatus);
    },
    getUp() {
      if (!S.prone) return;
      S.prone = 0;
      say(S, "Du reiser deg.", opts.onStatus);
    },
    aim() {
      if (S.over || !S.prone) return;
      const lv = lieView(S);
      if (lv.view !== "clear" && lv.view !== "partial") {
        say(S, "Ikke fri bane herfra — finn et annet sted å ligge.", opts.onStatus);
        return;
      }
      S.over = "ready";
      opts.onReady({
        distanceM: distBird(S),
        bearingDeg: liveBearing(S),
        losGrade: lv.view,
        branchHits: lv.hits,
        nerve: S.alert,
        elapsedGameSec: Math.round(S.elapsedSec),
      });
    },
    useRange() {
      useRange(S, opts.lrfRangeErrorPercent, opts.onStatus);
    },
  };
}
