"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { getSession, signIn, signOut, useSession } from "next-auth/react";
import { generateNickname } from "@/lib/nickname";
import {
  addToInventory,
  ammoRoundsPerPurchase,
  applyAutoSupplyFood,
  applyFavoriteKit,
  canApproveNewLicense,
  canBuyAmmoCaliber,
  canBuyHuntingRifle,
  consumeAmmoRound,
  countHuntingRifles,
  countPaidLicenses,
  createInitialStats,
  createWeaponLicense,
  ensureZeroingProfile,
  applyMountZeroingAfterKitChange,
  formatPermitFee,
  grantStarterGear,
  grantUncleRifle,
  ensureNamedStarterGear,
  applyAdminSessionPerks,
  isAutoSupplyFoodItem,
  isCheatPlayerName,
  isVipPlayerName,
  startingBalanceForName,
  resolvePlayerItem,
  saveZeroing,
  appendShotLogEntry,
  addDopeCardEntry,
  updateDopeCardEntry,
  removeDopeCardEntry,
  unusedLicenseCount,
  consumeInventoryItem,
  getInventoryQty,
  sellInventoryOnFinn,
  resetRifleBarrel,
  installCustomBarrel,
  reinstallFactoryBarrel,
  reinstallSpareCustomBarrel,
  fluteInstalledCustomBarrel,
  armHomeLoadedLot,
  disarmLoadPlan,
  loadHomeAmmoFromPlanRow,
  syncHomeLoadedLotCache,
  type PlayerStats,
  type ShotLogEntry,
  type DopeCardEntry,
  type ZeroingProfile,
} from "@/lib/player";
import {
  ownsKestrelDevice,
  upsertKestrelProfile as mergeKestrelProfile,
  type KestrelGunProfile,
} from "@/lib/ballistics/kestrelProfile";
import {
  removeRealLoadProfile,
  upsertRealLoadProfile,
  type RealLoadProfile,
} from "@/lib/ballistics/realLoad";
import { applyMeasuredSeriesToLoadDevRow } from "@/lib/reloading/loadDevTable";
import {
  buildLoadBookEntry,
  buildLoadBookEntryFromLot,
  upsertLoadBookEntry,
} from "@/lib/reloading/loadBook";
import { purchaseQtyForReloadingItem } from "@/lib/reloading/componentStock";
import { patchHomeLoadedLot, measurePatchForHomeLot, isHomeLoadAmmoId } from "@/lib/reloading/homeLoadedAmmo";
import { computeChronoSeriesStats } from "@/lib/ballistics/kestrelProfile";
import type { ShopItem } from "@/lib/shop/types";
import {
  isReloadStarterKitId,
  type StarterKitSelection,
} from "@/lib/reloading/starterKit";
import { resolveStarterKitPurchase, getShopItem } from "@/lib/shop/catalog";
import {
  buildInstalledCustomBarrel,
  type CustomBarrelConfig,
} from "@/lib/customs/customBarrel";
import { StatsFrame } from "@/components/hud/StatsFrame";
import { StatusBar } from "@/components/hud/StatusBar";
import { GameConfirmDialog } from "@/components/ui/GameConfirmDialog";
import { KaboomSplash } from "@/components/ui/KaboomSplash";
import { SaveConflictDialog } from "@/components/ui/SaveConflictDialog";
import {
  GameMusic,
  readMusicEnabled,
  writeMusicEnabled,
} from "@/components/hud/GameMusic";
import { musicSceneFromGame } from "@/lib/music/scenes";
import { WeatherFrame } from "@/components/hud/WeatherFrame";
import {
  advanceLiveWeather,
  createDayWeather,
  type DayWeather,
} from "@/lib/weather/spec";
import { createDayWeatherForHunt } from "@/lib/weather/forecast";
import { nextHuntDateAfter } from "@/lib/hunt/calendar";
import { TownHub, type TownLocationId } from "@/components/town/TownHub";
import { JegerproveView } from "@/components/town/JegerproveView";
import { isJegerproveCleared } from "@/lib/jegerprove/exam";
import { HowToPlayView } from "@/components/town/HowToPlayView";
import { PlayerSettingsView } from "@/components/town/PlayerSettingsView";
import { AdminOffice } from "@/components/town/AdminOffice";
import {
  SheriffOffice,
  type SheriffFinishResult,
} from "@/components/town/SheriffOffice";
import { XxlShop } from "@/components/town/XxlShop";
import { CbCustoms } from "@/components/town/CbCustoms";
import { BARREL_REPLACE_NOK } from "@/lib/rifle/barrelWear";
import { MeatMarket } from "@/components/town/MeatMarket";
import { RullesBar } from "@/components/town/RullesBar";
import { UGLE_TACO_NOK } from "@/lib/hunt/owlEasterEgg";
import { HomeBase, toggleKitItem } from "@/components/town/HomeBase";
import {
  applyGunKitToKitIds,
  clearGunKitSlot,
  gunKitFromKitIds,
  upsertGunKit,
  type GunKitBinding,
} from "@/lib/gunKit";
import { ShootingRange } from "@/components/town/ShootingRange";
import { HuntMapView, type HuntHudStatus } from "@/components/hunt/HuntMapView";
import { HuntStaminaBars } from "@/components/hunt/HuntStaminaBars";
import { formatHuntClock } from "@/lib/hunt/travel";
import {
  addCarcassToStatsCounts,
  removeCarcassFromStatsCounts,
  type GameCarcass,
} from "@/lib/hunt/carcass";
import { PINK_MIST_NICKNAME } from "@/lib/hunt/shoot";
import {
  CUSTOMS_SERVICES,
  HOME_LOAD_PER_ROUND_NOK,
  customsBeddingMoaDelta,
  customsCalmMultiplier,
  customsServiceLocked,
  customsTriggerPullScale,
  normalizeBoltKnobColor,
  type CustomsServiceId,
} from "@/lib/customs/spec";
import { isAmmoItem, isCamoItem, isFoodItem, isMiscItem, isRifleItem, isSkiItem, isSuppressorItem, isThermalItem } from "@/lib/shop/types";
import { camoSlot } from "@/lib/camo/spec";
import { skiKitSlot } from "@/lib/ski/spec";
import { isHeadlampMisc, isFireStarterMisc, isCamcorderMisc, isCamcorderTripodMisc, isBubbleLevelMisc } from "@/lib/misc/spec";
import { shotCamKitSlot } from "@/lib/hunt/shoot";
import { isBallisticsItem } from "@/lib/shop";
import { isWindMeterBallistics } from "@/lib/ballistics/spec";
import {
  getHuntingTerrain,
  type HuntingTerrainId,
} from "@/lib/hunt/terrain";
import {
  consumeJaktkortOnEndHunt,
  consumeJaktkortOnOvernight,
  createJaktkort,
  getJaktkortForTerrain,
  upsertJaktkort,
  type JaktkortKind,
} from "@/lib/hunt/jaktkort";
import {
  clearPlayerSave,
  loadPlayerSave,
  mergeLifetimeProgress,
  savePlayerStats,
  type PlayerSaveV1,
} from "@/lib/playerSave";
import {
  fetchCloudSave,
  putCloudSave,
  deleteCloudSave,
} from "@/lib/cloudSave";
import { AmigaChapterIntro } from "@/components/intro/AmigaChapterIntro";
import { clearShotPairsStorage } from "@/lib/aware/shotPairStorage";

type Phase =
  | "loading"
  | "chapter"
  | "name"
  | "welcome"
  | "town"
  | "location"
  | "sheriff-applied"
  | "hunt";

type AfterChapterPhase = Exclude<Phase, "loading" | "chapter">;

const LOADING_MS = 1000;

function displayName(raw: string): string {
  const trimmed = raw.trim().replace(/\s+/g, " ");
  if (!trimmed) return "";
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1).toLowerCase();
}

const ADMIN_SESSION_KEY = "toppjakt-admin-unlocked";

export function IntroScreen() {
  const { data: session, status: authStatus } = useSession();
  const [phase, setPhase] = useState<Phase>("loading");
  const [dots, setDots] = useState(".");
  const [name, setName] = useState("");
  const [stats, setStats] = useState<PlayerStats>(createInitialStats);
  const [location, setLocation] = useState<TownLocationId | null>(null);
  const [error, setError] = useState("");
  const [authNote, setAuthNote] = useState("");
  const [cloudSyncing, setCloudSyncing] = useState(false);
  const [weather, setWeather] = useState<DayWeather>(() => createDayWeather());
  const [lastPermit, setLastPermit] = useState<SheriffFinishResult | null>(
    null,
  );
  const [musicEnabled, setMusicEnabled] = useState(true);
  const [hunterStatusEnabled, setHunterStatusEnabled] = useState(true);
  const [huntHud, setHuntHud] = useState<HuntHudStatus | null>(null);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [kaboomNotice, setKaboomNotice] = useState(false);
  const [adminUnlocked, setAdminUnlocked] = useState(false);
  const [saveConflict, setSaveConflict] = useState<{
    local: PlayerSaveV1;
    cloud: PlayerSaveV1;
  } | null>(null);
  const statsRef = useRef(stats);
  const bootstrappedRef = useRef(false);
  /** Where to go after the Amiga chapter title card (+ optional cloud sync). */
  const afterChapterRef = useRef<AfterChapterPhase>("name");
  /**
   * Cloud PUT only once the current sign-in has actually been reconciled
   * against whatever is already saved in the cloud (fetched + merged, or the
   * user explicitly chose which save wins). Set it ONLY right after that —
   * never as a blanket "we passed the intro" flag — otherwise a later
   * mid-session login (e.g. the in-town "Logg inn med Google" button, after
   * playing a while unauthenticated) would let the autosave effect below
   * push the current local stats straight to the cloud with no comparison,
   * silently overwriting a real cloud save tied to that account.
   */
  const postIntroCloudOkRef = useRef(false);
  const chapterContinueLockRef = useRef(false);
  /** Last hunt HUD distance — used to delta-accumulate into lifetimeDistanceM. */
  const lastHuntDistanceMRef = useRef(0);

  const showStats =
    phase !== "loading" &&
    phase !== "chapter" &&
    phase !== "name" &&
    !!stats.name;
  const musicScene = musicSceneFromGame({ phase, location });
  const onHuntHudChange = useCallback((hud: HuntHudStatus) => {
    const next = Math.max(0, hud.distanceTravelledM ?? 0);
    const prev = lastHuntDistanceMRef.current;
    const delta = next > prev ? next - prev : 0;
    lastHuntDistanceMRef.current = next;
    setHuntHud(hud);
    if (delta > 0) {
      setStats((s) => ({
        ...s,
        lifetimeDistanceM: Math.max(0, s.lifetimeDistanceM) + delta,
      }));
    }
  }, []);

  function clearHuntHud() {
    lastHuntDistanceMRef.current = 0;
    setHuntHud(null);
  }
  const signedIn = authStatus === "authenticated" && !!session?.user;

  function applyChosenSave(chosen: PlayerSaveV1) {
    const next = ensureNamedStarterGear(chosen.stats);
    savePlayerStats(next);
    setStats(next);
    setName(next.name);
    afterChapterRef.current = "town";
  }

  useEffect(() => {
    try {
      setAdminUnlocked(sessionStorage.getItem(ADMIN_SESSION_KEY) === "1");
    } catch {
      /* private mode / SSR */
    }
  }, []);

  /** Admin PIN session: Finnskogen sesongkort + 999 CB Real loads. */
  useEffect(() => {
    if (!adminUnlocked) return;
    setStats((prev) => applyAdminSessionPerks(prev));
  }, [adminUnlocked, stats.name]);

  useEffect(() => {
    statsRef.current = stats;
    syncHomeLoadedLotCache(stats.homeLoadedLots);
  }, [stats]);

  /** Persist local always; debounced cloud only after intro continue. */
  useEffect(() => {
    if (!stats.name) return;
    savePlayerStats(stats);
    if (authStatus !== "authenticated") return;
    if (!postIntroCloudOkRef.current) return;
    const t = window.setTimeout(() => {
      void putCloudSave(stats).catch((err) => {
        console.warn("Cloud save failed", err);
      });
    }, 900);
    return () => window.clearTimeout(t);
  }, [stats, authStatus]);

  useEffect(() => {
    setMusicEnabled(readMusicEnabled());
  }, []);

  /** Keep loading dots alive while post-intro sky sync runs. */
  useEffect(() => {
    if (!cloudSyncing || phase !== "loading") return;
    const id = window.setInterval(() => {
      setDots((d) => (d.length >= 4 ? "." : `${d}.`));
    }, 380);
    return () => window.clearInterval(id);
  }, [cloudSyncing, phase]);

  /** Splash only — local save, no cloud fetch (sync waits for chapter continue). */
  useEffect(() => {
    if (phase !== "loading") return;
    if (bootstrappedRef.current) return;
    bootstrappedRef.current = true;

    const dotTimer = window.setInterval(() => {
      setDots((d) => (d.length >= 4 ? "." : `${d}.`));
    }, 380);

    let cancelled = false;

    async function bootstrap() {
      const started = Date.now();
      const local = loadPlayerSave();

      if (local?.stats.name) {
        applyChosenSave(local);
      } else {
        setName("");
        afterChapterRef.current = "name";
      }

      const wait = Math.max(0, LOADING_MS - (Date.now() - started));
      if (wait > 0) await new Promise((r) => window.setTimeout(r, wait));
      if (cancelled) return;
      setPhase("chapter");
    }

    void bootstrap();

    return () => {
      cancelled = true;
      window.clearInterval(dotTimer);
    };
  }, [phase]);

  function toggleMusic() {
    setMusicEnabled((prev) => {
      const next = !prev;
      writeMusicEnabled(next);
      return next;
    });
  }

  function toggleHunterStatus() {
    setHunterStatusEnabled((prev) => !prev);
  }

  /** Wipe local + cloud save — log out and create a new hunter. */
  function requestDeleteUser() {
    setDeleteConfirmOpen(true);
  }

  async function confirmDeleteUserAndRestart() {
    setDeleteConfirmOpen(false);
    if (signedIn) {
      try {
        await deleteCloudSave();
      } catch (err) {
        console.warn("Cloud delete failed", err);
      }
    }
    clearPlayerSave();
    clearShotPairsStorage();
    setStats(createInitialStats());
    setName("");
    setError("");
    setAuthNote("");
    setLocation(null);
    setLastPermit(null);
    clearHuntHud();
    setWeather(createDayWeather());
    setPhase("name");
    if (signedIn) void signOut({ redirect: false });
  }

  function loginWithGoogle() {
    setError("");
    void signIn("google", { callbackUrl: "/" });
  }

  async function logoutGoogle() {
    setAuthNote("");
    setSaveConflict(null);
    await signOut({ redirect: false });
  }

  function enterWithSave(save: PlayerSaveV1, note: string) {
    const next = ensureNamedStarterGear(save.stats);
    savePlayerStats(next);
    setStats(next);
    setName(next.name);
    setAuthNote(note);
    setSaveConflict(null);
    postIntroCloudOkRef.current = true;
    setPhase("town");
  }

  /**
   * Fetch local + cloud saves and reconcile them: show the conflict dialog
   * if both are named, otherwise apply whichever one exists. Does NOT touch
   * postIntroCloudOkRef itself — callers mark reconciliation done once this
   * resolves, so a result of "conflict" (modal shown, user hasn't chosen
   * yet) correctly leaves cloud autosave blocked until they do.
   */
  async function reconcileCloudSave(): Promise<"conflict" | "cloud" | "local" | "none"> {
    const local = loadPlayerSave();
    const cloud = await fetchCloudSave();

    const localNamed = !!local?.stats.name;
    const cloudNamed = !!cloud?.stats.name;

    if (localNamed && cloudNamed && local && cloud) {
      setSaveConflict({ local, cloud });
      setAuthNote("Innlogget — velg lokal eller sky-save.");
      return "conflict";
    }

    if (cloudNamed && cloud) {
      applyChosenSave(cloud);
      setAuthNote("Innlogget — save hentet fra sky.");
      return "cloud";
    }

    if (localNamed && local) {
      applyChosenSave(local);
      await putCloudSave(local.stats, local.savedAtMs);
      setAuthNote("Innlogget — lokal save lastet opp til sky.");
      return "local";
    }

    return "none";
  }

  /**
   * After Amiga title card: optional cloud sync, then town / name / exam.
   * Keeps sync UI and conflict dialog off the chapter screen.
   */
  async function continueAfterChapter() {
    if (chapterContinueLockRef.current) return;
    chapterContinueLockRef.current = true;

    const finish = (nextPhase: AfterChapterPhase) => {
      setCloudSyncing(false);
      setPhase(nextPhase);
      chapterContinueLockRef.current = false;
    };

    let authenticated = authStatus === "authenticated";
    if (authStatus === "loading") {
      setPhase("loading");
      setCloudSyncing(true);
      const sessionNow = await getSession();
      authenticated = !!sessionNow?.user;
    }

    if (!authenticated) {
      // Not signed in yet — nothing to reconcile against the cloud. Leave
      // postIntroCloudOkRef false: if the player signs in later mid-session,
      // the effect below will reconcile before any cloud push is allowed.
      finish(afterChapterRef.current);
      return;
    }

    setPhase("loading");
    setCloudSyncing(true);
    try {
      const result = await reconcileCloudSave();
      if (result === "conflict") {
        setCloudSyncing(false);
        // Conflict modal over name — never over the Amiga title card.
        setPhase("name");
        chapterContinueLockRef.current = false;
        return;
      }
      postIntroCloudOkRef.current = true;
      if (result === "none") {
        setName("");
        afterChapterRef.current = "name";
        setAuthNote("Innlogget — opprett jeger.");
      }
    } catch (err) {
      console.warn(err);
      setAuthNote(
        "Innlogget, men sky-save feilet — bruker lokal lagring.",
      );
      postIntroCloudOkRef.current = true;
    }

    finish(afterChapterRef.current);
  }

  /**
   * A login that happens mid-session (e.g. the in-town "Logg inn med
   * Google" button, after already playing unauthenticated) never goes
   * through continueAfterChapter. Without this, postIntroCloudOkRef would
   * still be false here, so nothing would ever sync to the cloud after such
   * a login — or worse, if it were set blindly, the autosave effect below
   * would push current local stats straight to the cloud with no
   * comparison. Reconcile explicitly the first time this happens instead.
   */
  useEffect(() => {
    if (authStatus !== "authenticated") return;
    if (postIntroCloudOkRef.current) return;
    if (phase === "loading" || phase === "chapter") return; // continueAfterChapter handles this pass
    let cancelled = false;
    (async () => {
      setCloudSyncing(true);
      try {
        const result = await reconcileCloudSave();
        if (cancelled) return;
        if (result !== "conflict") postIntroCloudOkRef.current = true;
      } catch (err) {
        console.warn("Cloud reconcile after mid-session login failed", err);
      } finally {
        if (!cancelled) setCloudSyncing(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authStatus, phase]);

  function chooseCloudSave() {
    if (!saveConflict) return;
    const { local, cloud } = saveConflict;
    const merged: PlayerSaveV1 = {
      ...cloud,
      savedAtMs: Date.now(),
      stats: mergeLifetimeProgress(cloud.stats, local.stats),
    };
    enterWithSave(
      merged,
      "Lastet inn save fra sky (livstids-km/fugl/skudd/Real data merget fra lokal).",
    );
    void putCloudSave(merged.stats, merged.savedAtMs).catch((err) => {
      console.warn("Cloud save after merge failed", err);
    });
  }

  async function chooseLocalOverwriteCloud() {
    if (!saveConflict) return;
    const { local, cloud } = saveConflict;
    const mergedStats = mergeLifetimeProgress(local.stats, cloud.stats);
    const merged: PlayerSaveV1 = {
      ...local,
      savedAtMs: Date.now(),
      stats: mergedStats,
    };
    try {
      setCloudSyncing(true);
      await putCloudSave(merged.stats, merged.savedAtMs);
      enterWithSave(
        merged,
        "Lokal save lastet opp — sky overskrevet (livstids-stats + Real data merget).",
      );
    } catch (err) {
      console.warn(err);
      setError(
        err instanceof Error
          ? err.message
          : "Kunne ikke overskrive sky — prøv igjen.",
      );
    } finally {
      setCloudSyncing(false);
    }
  }

  async function cancelConflictLogin() {
    const local = saveConflict?.local ?? loadPlayerSave();
    setSaveConflict(null);
    setAuthNote("");
    await signOut({ redirect: false });
    if (local?.stats.name) {
      enterWithSave(local, "Innlogging avbrutt — fortsetter med lokal save.");
    } else {
      postIntroCloudOkRef.current = true;
      setAuthNote("Innlogging avbrutt.");
      setPhase("name");
    }
  }

  /** Rename hunter in place — returns error string or null on success. */
  function renameHunter(raw: string): string | null {
    const trimmed = raw.trim();
    if (trimmed.length < 2) return "Navn må være minst 2 tegn.";
    if (trimmed.length > 24) return "Maks 24 tegn.";
    const nice = displayName(trimmed);
    setName(nice);
    setStats((prev) => ({
      ...prev,
      name: nice,
      nickname: generateNickname(trimmed),
    }));
    return null;
  }

  // Weather HUD only during mission — not town / shop / sheriff / home.
  const showWeather = false;

  useEffect(() => {
    if (!showWeather) return;
    const id = window.setInterval(() => {
      setWeather((w) => advanceLiveWeather(w, 2));
    }, 8000);
    return () => window.clearInterval(id);
  }, [showWeather]);

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (trimmed.length < 2) {
      setError("Name must be at least 2 characters.");
      return;
    }
    if (trimmed.length > 24) {
      setError("Keep it under 24 characters, partner.");
      return;
    }
    const nice = displayName(trimmed);
    setError("");
    setStats((prev) => ({
      ...prev,
      name: nice,
      nickname: generateNickname(trimmed),
      balance: startingBalanceForName(nice),
    }));
    setPhase("welcome");
  }

  function enterLocation(id: TownLocationId) {
    if (id === "admin-office" && !adminUnlocked) return;
    setLocation(id);
    setPhase("location");
  }

  function backToTown() {
    setLocation(null);
    setPhase("town");
  }

  function applyForPermit(result: SheriffFinishResult) {
    if (stats.balance < result.fee) return;
    setLastPermit(result);
    setStats((prev) => {
      let next: PlayerStats = {
        ...prev,
        balance: prev.balance - result.fee,
      };
      if (result.approved && canApproveNewLicense(prev)) {
        const license = createWeaponLicense(result.application);
        next = {
          ...next,
          weaponLicenses: [...next.weaponLicenses, license],
        };
      }
      return next;
    });
    setPhase("sheriff-applied");
  }

  function buyShopItem(
    item: ShopItem,
    qty = 1,
    opts?: { starterKit?: StarterKitSelection },
  ) {
    const n = Math.max(1, Math.min(99, Math.floor(qty)));
    setStats((prev) => {
      if (isReloadStarterKitId(item.id)) {
        const purchase = resolveStarterKitPurchase(opts?.starterKit);
        if (prev.balance < purchase.dealPriceNok) return prev;
        let inventory = prev.inventory;
        for (const partId of purchase.contentIds) {
          const part = getShopItem(partId);
          const qty =
            part && part.category === "reloading"
              ? purchaseQtyForReloadingItem(part)
              : 1;
          inventory = addToInventory(inventory, partId, qty);
        }
        return {
          ...prev,
          balance: prev.balance - purchase.dealPriceNok,
          inventory,
        };
      }
      if (item.bundleItemIds && item.bundleItemIds.length > 0) {
        if (prev.balance < item.priceNok) return prev;
        let inventory = prev.inventory;
        for (const partId of item.bundleItemIds) {
          const part = getShopItem(partId);
          const qty =
            part && part.category === "reloading"
              ? purchaseQtyForReloadingItem(part)
              : 1;
          inventory = addToInventory(inventory, partId, qty);
        }
        return {
          ...prev,
          balance: prev.balance - item.priceNok,
          inventory,
        };
      }
      const unitQty = isAmmoItem(item)
        ? ammoRoundsPerPurchase(item)
        : item.category === "reloading"
          ? purchaseQtyForReloadingItem(item)
          : isMiscItem(item) && isFireStarterMisc(item.misc)
            ? Math.max(1, item.misc.fireStarterUsesPerPack ?? 5)
            : 1;
      const cost = item.priceNok * n;
      if (prev.balance < cost) return prev;
      if (isRifleItem(item) && !canBuyHuntingRifle(prev)) return prev;
      if (
        isAmmoItem(item) &&
        !canBuyAmmoCaliber(prev.weaponLicenses, item.ammo.caliber)
      ) {
        return prev;
      }
      let next: PlayerStats = {
        ...prev,
        balance: prev.balance - cost,
        inventory: addToInventory(prev.inventory, item.id, unitQty * n),
      };
      if (isAutoSupplyFoodItem(item)) {
        next = applyAutoSupplyFood(next);
      }
      return next;
    });
  }

  function sellOnFinn(itemId: string) {
    setStats((prev) => {
      const result = sellInventoryOnFinn(prev, itemId);
      return result ? result.stats : prev;
    });
  }

  function harvestBird(carcass: GameCarcass) {
    setStats((prev) => {
      const counts = addCarcassToStatsCounts(
        prev.tiur,
        prev.orrhaner,
        carcass.species,
      );
      return {
        ...prev,
        ...counts,
        lifetimeTiur:
          carcass.species === "tiur"
            ? prev.lifetimeTiur + 1
            : prev.lifetimeTiur,
        lifetimeOrrhaner:
          carcass.species === "orrhane"
            ? prev.lifetimeOrrhaner + 1
            : prev.lifetimeOrrhaner,
        lifetimeUgle:
          carcass.species === "ugle"
            ? prev.lifetimeUgle + 1
            : prev.lifetimeUgle,
        carcasses: [...prev.carcasses, carcass],
        maxRange: Math.max(prev.maxRange, carcass.distanceM),
      };
    });
  }

  function consumeHuntCarcasses(carcassIds: string[]) {
    if (carcassIds.length === 0) return;
    const idSet = new Set(carcassIds);
    setStats((prev) => {
      const eaten = prev.carcasses.filter((c) => idSet.has(c.id));
      let tiur = prev.tiur;
      let orrhaner = prev.orrhaner;
      for (const c of eaten) {
        const counts = removeCarcassFromStatsCounts(tiur, orrhaner, c.species);
        tiur = counts.tiur;
        orrhaner = counts.orrhaner;
      }
      return {
        ...prev,
        tiur,
        orrhaner,
        carcasses: prev.carcasses.filter((c) => !idSet.has(c.id)),
      };
    });
  }

  /** Mid-hunt: pack → car (same freezer stash as end-of-hunt). */
  function depositCarcassesAtCar() {
    setStats((prev) => {
      if (prev.carcasses.length === 0) return prev;
      return {
        ...prev,
        freezerCarcasses: [...prev.freezerCarcasses, ...prev.carcasses],
        carcasses: [],
      };
    });
  }

  function sellCarcasses(carcassIds: string[]) {
    const idSet = new Set(carcassIds);
    setStats((prev) => {
      const selling = [...prev.freezerCarcasses, ...prev.carcasses].filter(
        (c) => idSet.has(c.id) && c.species !== "ugle",
      );
      if (selling.length === 0) return prev;
      let tiur = prev.tiur;
      let orrhaner = prev.orrhaner;
      let payout = 0;
      for (const c of selling) {
        payout += c.marketValueNok;
        const next = removeCarcassFromStatsCounts(tiur, orrhaner, c.species);
        tiur = next.tiur;
        orrhaner = next.orrhaner;
      }
      const soldIds = new Set(selling.map((c) => c.id));
      return {
        ...prev,
        balance: prev.balance + payout,
        tiur,
        orrhaner,
        freezerCarcasses: prev.freezerCarcasses.filter((c) => !soldIds.has(c.id)),
        carcasses: prev.carcasses.filter((c) => !soldIds.has(c.id)),
      };
    });
  }

  /** Rulle's off-menu Ugletaco — not advertised at Meat Market. */
  function sellUgleToRulle(carcassId: string): boolean {
    const prev = statsRef.current;
    const all = [...prev.freezerCarcasses, ...prev.carcasses];
    const ugle = all.find((c) => c.id === carcassId && c.species === "ugle");
    if (!ugle) return false;
    const next = {
      ...prev,
      balance: prev.balance + UGLE_TACO_NOK,
      soldUgleToRulle: true,
      freezerCarcasses: prev.freezerCarcasses.filter((c) => c.id !== carcassId),
      carcasses: prev.carcasses.filter((c) => c.id !== carcassId),
    };
    statsRef.current = next;
    setStats(next);
    return true;
  }

  function spendAtRulles(amountNok: number): boolean {
    if (amountNok <= 0) return true;
    const prev = statsRef.current;
    if (prev.balance < amountNok) return false;
    const next = { ...prev, balance: prev.balance - amountNok };
    statsRef.current = next;
    setStats(next);
    return true;
  }

  function unlockRullesTerrain(terrainId: HuntingTerrainId) {
    setStats((prev) => {
      if (prev.unlockedTerrainIds.includes(terrainId)) return prev;
      return {
        ...prev,
        unlockedTerrainIds: [...prev.unlockedTerrainIds, terrainId],
      };
    });
  }

  function unlockRullesCustoms(serviceId: CustomsServiceId) {
    setStats((prev) => {
      if (prev.unlockedCustomsIds.includes(serviceId)) return prev;
      return {
        ...prev,
        unlockedCustomsIds: [...prev.unlockedCustomsIds, serviceId],
      };
    });
  }

  function buyCustomsService(
    id: CustomsServiceId,
    opts?: { boltKnobColor?: string },
  ) {
    const svc = CUSTOMS_SERVICES.find((s) => s.id === id);
    if (!svc) return;
    setStats((prev) => {
      if (customsServiceLocked(svc, prev.unlockedCustomsIds)) return prev;
      if (prev.balance < svc.priceNok) return prev;
      const mods = { ...prev.customsMods };
      if (id === "bedding") {
        if (mods.bedding || mods.pillarBedding) return prev;
        mods.bedding = true;
      } else if (id === "pillar_bedding") {
        if (mods.pillarBedding) return prev;
        mods.pillarBedding = true;
        mods.bedding = true; // superseded, but mark as done
      } else if (id === "fluting") {
        if (mods.fluting) return prev;
        mods.fluting = true;
      } else if (id === "bolt_fluting") {
        if (mods.boltFluting) return prev;
        mods.boltFluting = true;
      } else if (id === "stock_slim") {
        if (mods.stockSlim) return prev;
        mods.stockSlim = true;
      } else if (id === "trigger_tuning") {
        if (mods.triggerTuning) return prev;
        mods.triggerTuning = true;
      } else if (id === "home_loads_setup") {
        if (mods.homeLoadsSetup) return prev;
        mods.homeLoadsSetup = true;
      } else if (id === "custom_camo") {
        if (mods.customCamo) return prev;
        mods.customCamo = true;
      } else if (id === "bagrider") {
        if (mods.bagrider) return prev;
        mods.bagrider = true;
      } else if (id === "action_trueing") {
        if (mods.actionTrueing) return prev;
        mods.actionTrueing = true;
      } else if (id === "action_ti_coating") {
        if (mods.actionTiCoating) return prev;
        mods.actionTiCoating = true;
      } else if (id === "cheek_riser") {
        if (mods.cheekRiser) return prev;
        mods.cheekRiser = true;
      } else if (id === "buttpad") {
        if (mods.buttpad) return prev;
        mods.buttpad = true;
      } else if (id === "barrel_crown") {
        if (mods.barrelCrown) return prev;
        mods.barrelCrown = true;
      } else if (id === "custom_bolt_knob") {
        if (mods.customBoltKnob) return prev;
        mods.customBoltKnob = true;
        mods.boltKnobColor = normalizeBoltKnobColor(
          opts?.boltKnobColor ?? mods.boltKnobColor,
        );
      } else if (id === "mag_10") {
        if (mods.magCapacity10 || mods.magCapacity15) return prev;
        mods.magCapacity10 = true;
      } else if (id === "mag_15") {
        if (mods.magCapacity15) return prev;
        mods.magCapacity15 = true;
        mods.magCapacity10 = true;
      } else if (id === "toppjaktspulk") {
        if (mods.toppjaktspulk) return prev;
        mods.toppjaktspulk = true;
      } else {
        return prev;
      }
      return {
        ...prev,
        balance: prev.balance - svc.priceNok,
        customsMods: mods,
      };
    });
  }

  function setBoltKnobColor(color: string) {
    setStats((prev) => {
      if (!prev.customsMods.customBoltKnob) return prev;
      return {
        ...prev,
        customsMods: {
          ...prev.customsMods,
          boltKnobColor: normalizeBoltKnobColor(color),
        },
      };
    });
  }

  function orderCustomsHomeLoads(ammoId: string, rounds: number) {
    const qty = Math.max(1, Math.floor(rounds));
    const cost = qty * HOME_LOAD_PER_ROUND_NOK;
    setStats((prev) => {
      if (!prev.customsMods.homeLoadsSetup) return prev;
      if (prev.balance < cost) return prev;
      const item = resolvePlayerItem(ammoId);
      if (!item || !isAmmoItem(item)) return prev;
      return {
        ...prev,
        balance: prev.balance - cost,
        inventory: addToInventory(prev.inventory, ammoId, qty),
      };
    });
  }

  function replaceCustomsBarrel(rifleId: string) {
    setStats((prev) => {
      const item = resolvePlayerItem(rifleId);
      if (!item || item.category !== "rifle") return prev;
      const rounds = prev.rifleRoundCounts[rifleId] ?? 0;
      const hasCustom = prev.customBarrels[rifleId] != null;
      if (rounds <= 0 && !hasCustom) return prev;
      return reinstallFactoryBarrel(prev, rifleId, BARREL_REPLACE_NOK);
    });
  }

  function installCustomsCustomBarrel(
    rifleId: string,
    config: CustomBarrelConfig,
    priceNok: number,
  ) {
    setStats((prev) => {
      const item = resolvePlayerItem(rifleId);
      if (!item || item.category !== "rifle") return prev;
      if (prev.balance < priceNok) return prev;
      const barrel = buildInstalledCustomBarrel(config, rifleId, priceNok);
      return installCustomBarrel(prev, rifleId, barrel, priceNok);
    });
  }

  function reinstallCustomsSpareBarrel(rifleId: string, storageId: string) {
    setStats((prev) => reinstallSpareCustomBarrel(prev, rifleId, storageId));
  }

  function fluteCustomsBarrel(rifleId: string, priceNok: number) {
    setStats((prev) => fluteInstalledCustomBarrel(prev, rifleId, priceNok));
  }

  const spendAmmoRound = useCallback(
    (ammoId: string, rifleId?: string): boolean => {
      const result = consumeAmmoRound(statsRef.current, ammoId, { rifleId });
      if (!result.ok) return false;
      setStats(result.stats);
      if (result.kaboom) {
        setKaboomNotice(true);
        return false;
      }
      return true;
    },
    [],
  );

  const ensureComboZero = useCallback(
    (
      rifleId: string,
      scopeId: string,
      ammoId: string,
    ): ZeroingProfile => {
      const ensured = ensureZeroingProfile(
        statsRef.current.zeroingProfiles,
        rifleId,
        scopeId,
        ammoId,
      );
      if (ensured.rolled) {
        setStats((prev) => ({
          ...prev,
          zeroingProfiles: ensured.map,
        }));
      }
      return ensured.profile;
    },
    [],
  );

  const saveComboZero = useCallback(
    (key: string, sessionXMm: number, sessionYMm: number) => {
      setStats((prev) => {
        const hasSuppressor = prev.kit.some((id) => {
          const item = resolvePlayerItem(id);
          return !!(item && isSuppressorItem(item));
        });
        return {
          ...prev,
          zeroingProfiles: saveZeroing(
            prev.zeroingProfiles,
            key,
            sessionXMm,
            sessionYMm,
            { withSuppressor: hasSuppressor },
          ),
        };
      });
    },
    [],
  );

  const addDopeEntry = useCallback(
    (entry: Omit<DopeCardEntry, "id" | "atMs">) => {
      setStats((prev) => ({
        ...prev,
        dopeCard: addDopeCardEntry(prev.dopeCard, entry),
      }));
    },
    [],
  );

  const updateDopeEntry = useCallback(
    (
      id: string,
      patch: Partial<
        Pick<
          DopeCardEntry,
          "distanceM" | "elevationClicks" | "windageClicks" | "ammoLabel"
        >
      >,
    ) => {
      setStats((prev) => ({
        ...prev,
        dopeCard: updateDopeCardEntry(prev.dopeCard, id, patch),
      }));
    },
    [],
  );

  const removeDopeEntry = useCallback((id: string) => {
    setStats((prev) => ({
      ...prev,
      dopeCard: removeDopeCardEntry(prev.dopeCard, id),
    }));
  }, []);

  const upsertKestrelProfile = useCallback((profile: KestrelGunProfile) => {
    setStats((prev) => ({
      ...prev,
      kestrelProfiles: mergeKestrelProfile(prev.kestrelProfiles, profile),
    }));
  }, []);

  /** Persist Real data immediately (local + cloud) — don't wait for debounce. */
  const commitRealDataStats = useCallback((next: PlayerStats) => {
    savePlayerStats(next);
    if (authStatus === "authenticated" && postIntroCloudOkRef.current) {
      void putCloudSave(next).catch((err) => {
        console.warn("Cloud save (Real data) failed", err);
      });
    }
  }, [authStatus]);

  const saveRealLoad = useCallback(
    (profile: RealLoadProfile) => {
      setStats((prev) => {
        const next: PlayerStats = {
          ...prev,
          realLoadProfiles: upsertRealLoadProfile(
            prev.realLoadProfiles ?? [],
            profile,
          ),
        };
        commitRealDataStats(next);
        return next;
      });
    },
    [commitRealDataStats],
  );

  const removeRealLoad = useCallback(
    (id: string) => {
      setStats((prev) => {
        const next: PlayerStats = {
          ...prev,
          realLoadProfiles: removeRealLoadProfile(
            prev.realLoadProfiles ?? [],
            id,
          ),
        };
        commitRealDataStats(next);
        return next;
      });
    },
    [commitRealDataStats],
  );

  const setUseRealData = useCallback(
    (enabled: boolean) => {
      setStats((prev) => {
        const next: PlayerStats = {
          ...prev,
          useRealDataInSimulation: enabled,
        };
        commitRealDataStats(next);
        return next;
      });
    },
    [commitRealDataStats],
  );

  const logRangeSeries = useCallback((entry: ShotLogEntry) => {
    setStats((prev) => {
      let next: PlayerStats = {
        ...prev,
        shotLog: appendShotLogEntry(prev.shotLog, entry),
      };
      const chronoStats = entry.chronoV0Mps?.length
        ? computeChronoSeriesStats(entry.chronoV0Mps)
        : null;
      const measure = {
        meanV0Mps: chronoStats?.meanMps ?? null,
        highV0Mps: chronoStats?.highMps ?? null,
        lowV0Mps: chronoStats?.lowMps ?? null,
        stdevV0Mps: chronoStats?.stdevMps ?? null,
        groupMoa: entry.groupMoa,
        extremeSpreadMm: entry.extremeSpreadMm,
        seriesId: entry.id,
      };

      const lotId =
        prev.armedLoadPlan?.homeLotId ??
        (isHomeLoadAmmoId(entry.ammoId) ? entry.ammoId : null);
      if (lotId) {
        const lot = next.homeLoadedLots.find((l) => l.id === lotId);
        if (lot) {
          const patched = patchHomeLoadedLot(
            next.homeLoadedLots,
            lotId,
            measurePatchForHomeLot(measure),
          );
          const updated = patched.find((l) => l.id === lotId)!;
          next = {
            ...next,
            homeLoadedLots: patched,
            loadBook: upsertLoadBookEntry(
              next.loadBook,
              buildLoadBookEntryFromLot(updated),
            ),
          };
          syncHomeLoadedLotCache(patched);
        }
        return next;
      }

      const rowId = prev.armedLoadPlan?.loadDevRowId;
      if (rowId) {
        const table = applyMeasuredSeriesToLoadDevRow(
          next.loadDevTable,
          rowId,
          measure,
        );
        const row = table.rows.find((r) => r.id === rowId);
        next = { ...next, loadDevTable: table };
        if (row) {
          next = {
            ...next,
            loadBook: upsertLoadBookEntry(
              next.loadBook,
              buildLoadBookEntry({
                caliberKey:
                  prev.armedLoadPlan?.caliberKey ??
                  prev.loadBenchRecipe.caliberKey,
                row,
                brassItemId: prev.loadBenchRecipe.brassItemId,
              }),
            ),
          };
        }
      }
      return next;
    });
  }, []);

  /** Persist load-test measures onto a lot without appending shotlog (switch / auto). */
  const persistHomeLotMeasure = useCallback(
    (
      lotId: string,
      measure: {
        meanV0Mps: number | null;
        highV0Mps: number | null;
        lowV0Mps: number | null;
        stdevV0Mps: number | null;
        groupMoa: number | null;
        extremeSpreadMm: number | null;
        seriesId?: string | null;
      },
    ) => {
      setStats((prev) => {
        if (!prev.homeLoadedLots.some((l) => l.id === lotId)) return prev;
        const patched = patchHomeLoadedLot(
          prev.homeLoadedLots,
          lotId,
          measurePatchForHomeLot({
            ...measure,
            seriesId: measure.seriesId ?? `live-${Date.now().toString(36)}`,
          }),
        );
        const updated = patched.find((l) => l.id === lotId)!;
        syncHomeLoadedLotCache(patched);
        return {
          ...prev,
          homeLoadedLots: patched,
          loadBook: upsertLoadBookEntry(
            prev.loadBook,
            buildLoadBookEntryFromLot(updated),
          ),
        };
      });
    },
    [],
  );

  function toggleKit(itemId: string) {
    setStats((prev) => {
      const before = prev.kit;
      const after = toggleKitItem(
        prev.kit,
        itemId,
        (id) => resolvePlayerItem(id)?.category,
        (id) => {
          const item = resolvePlayerItem(id);
          return item && isFoodItem(item) ? item.food.kind : undefined;
        },
        (id) => {
          const item = resolvePlayerItem(id);
          return item && isCamoItem(item) ? camoSlot(item.camo) : undefined;
        },
        (id) => {
          const item = resolvePlayerItem(id);
          if (!item) return undefined;
          if (
            isBallisticsItem(item) &&
            isWindMeterBallistics(item.ballistics)
          ) {
            return "windmeter";
          }
          if (!isMiscItem(item)) return undefined;
          if (isHeadlampMisc(item.misc)) return "headlamp";
          if (isCamcorderMisc(item.misc)) return "camcorder";
          if (isCamcorderTripodMisc(item.misc)) return "camcorderTripod";
          if (isBubbleLevelMisc(item.misc)) return "bubbleLevel";
          return shotCamKitSlot(id);
        },
        (id) => {
          const item = resolvePlayerItem(id);
          return !!(
            item &&
            isThermalItem(item) &&
            item.thermal.isThermalBinocular
          );
        },
        (id) => {
          const item = resolvePlayerItem(id);
          return item && isSkiItem(item) ? skiKitSlot(item.ski) : undefined;
        },
      );
      const profiles = applyMountZeroingAfterKitChange(
        prev.zeroingProfiles,
        before,
        after,
      );
      return {
        ...prev,
        kit: after,
        zeroingProfiles: profiles,
      };
    });
  }

  function selectHuntingTerrain(
    terrainId: string,
    kind: JaktkortKind,
    bookedDate: string,
  ) {
    setStats((prev) => {
      const terrain = getHuntingTerrain(terrainId);
      if (!terrain) return prev;
      const kort = createJaktkort(
        terrainId,
        kind,
        terrain.pricePerDayNok,
        bookedDate,
      );
      if (prev.balance < kort.paidNok) return prev;
      const existing = getJaktkortForTerrain(prev.jaktkort, terrainId);
      const sameActive =
        existing &&
        existing.kind === kind &&
        existing.daysRemaining > 0;
      if (sameActive) return prev;
      return {
        ...prev,
        balance: prev.balance - kort.paidNok,
        selectedHuntingTerrainId: terrainId,
        jaktkort: upsertJaktkort(prev.jaktkort, kort),
      };
    });
  }

  function advanceCalendarAndKort(
    prev: typeof stats,
    terrainId: string | null,
    jaktkortBook: typeof stats.jaktkort,
    huntedIso: string,
  ) {
    const nextIso = nextHuntDateAfter(huntedIso);
    const stillActive = getJaktkortForTerrain(jaktkortBook, terrainId);
    let finalBook = jaktkortBook;
    if (stillActive && terrainId) {
      finalBook = upsertJaktkort(jaktkortBook, {
        ...stillActive,
        bookedDate: nextIso,
      });
    }
    return {
      jaktkort: finalBook,
      nextHuntDate: nextIso,
    };
  }

  function startHunt(terrainId?: string) {
    const id = terrainId ?? stats.selectedHuntingTerrainId;
    const kort = getJaktkortForTerrain(stats.jaktkort, id);
    if (!id || !kort || kort.daysRemaining <= 0) return;
    const huntDateIso = kort.bookedDate ?? stats.nextHuntDate;
    setWeather(
      createDayWeatherForHunt(id, huntDateIso) ?? createDayWeather(),
    );
    // Fresh jaktdag: wipe leftover skuddmarkør / forfeited recoveries.
    clearShotPairsStorage();
    setStats((prev) =>
      applyAutoSupplyFood({
        ...prev,
        selectedHuntingTerrainId: id,
        awareHunt: null,
      }),
    );
    setLocation(null);
    clearHuntHud();
    setPhase("hunt");
  }

  function endHunt(opts?: { skipJaktkortConsume?: boolean }) {
    clearShotPairsStorage();
    if (!opts?.skipJaktkortConsume) {
      setStats((prev) => {
        const terrainId = prev.selectedHuntingTerrainId;
        const kortBefore = getJaktkortForTerrain(prev.jaktkort, terrainId);
        const huntedIso = kortBefore?.bookedDate ?? prev.nextHuntDate;
        const nextBook = consumeJaktkortOnEndHunt(prev.jaktkort, terrainId);
        const advanced = advanceCalendarAndKort(
          prev,
          terrainId,
          nextBook,
          huntedIso,
        );
        const stillActive = getJaktkortForTerrain(
          advanced.jaktkort,
          terrainId,
        );
        return {
          ...prev,
          ...advanced,
          selectedHuntingTerrainId: stillActive ? terrainId : null,
          awareHunt: null,
          freezerCarcasses: [...prev.freezerCarcasses, ...prev.carcasses],
          carcasses: [],
        };
      });
    } else {
      setStats((prev) => ({
        ...prev,
        awareHunt: null,
        freezerCarcasses: [...prev.freezerCarcasses, ...prev.carcasses],
        carcasses: [],
      }));
    }
    clearHuntHud();
    setLocation("home");
    setPhase("location");
  }

  /** Overnatting ute bruker én jaktdag. Returnerer om jakten kan fortsette. */
  function consumeJaktkortOvernight(): boolean {
    const prev = statsRef.current;
    const terrainId = prev.selectedHuntingTerrainId;
    const kortBefore = getJaktkortForTerrain(prev.jaktkort, terrainId);
    const huntedIso = kortBefore?.bookedDate ?? prev.nextHuntDate;
    const nextBook = consumeJaktkortOnOvernight(prev.jaktkort, terrainId);
    const advanced = advanceCalendarAndKort(
      prev,
      terrainId,
      nextBook,
      huntedIso,
    );
    const stillActive = getJaktkortForTerrain(advanced.jaktkort, terrainId);
    const updated = {
      ...prev,
      ...advanced,
      selectedHuntingTerrainId: stillActive ? terrainId : null,
    };
    statsRef.current = updated;
    setStats(updated);
    if (terrainId && stillActive) {
      const huntDateIso =
        stillActive.bookedDate ?? advanced.nextHuntDate;
      setWeather(
        createDayWeatherForHunt(terrainId, huntDateIso) ?? createDayWeather(),
      );
    }
    return stillActive != null && stillActive.daysRemaining > 0;
  }

  function consumeHuntFood(itemId: string): boolean {
    const prev = statsRef.current;
    const result = consumeInventoryItem(prev.inventory, itemId, 1);
    if (!result.ok) return false;
    let kit = prev.kit;
    if (getInventoryQty(result.inventory, itemId) === 0) {
      kit = kit.filter((id) => id !== itemId);
    }
    const next = applyAutoSupplyFood({
      ...prev,
      inventory: result.inventory,
      kit,
    });
    statsRef.current = next;
    setStats(next);
    return true;
  }

  function setAutoSupplyFood(enabled: boolean) {
    setStats((prev) =>
      applyAutoSupplyFood({ ...prev, autoSupplyFood: enabled }),
    );
  }

  function toggleFavoriteItem(itemId: string, enabled: boolean) {
    setStats((prev) => {
      if (!enabled) {
        return {
          ...prev,
          favoriteKitIds: prev.favoriteKitIds.filter((id) => id !== itemId),
        };
      }
      if (prev.favoriteKitIds.includes(itemId)) return prev;
      const after = toggleKitItem(
        prev.favoriteKitIds,
        itemId,
        (id) => resolvePlayerItem(id)?.category,
        (id) => {
          const item = resolvePlayerItem(id);
          return item && isFoodItem(item) ? item.food.kind : undefined;
        },
        (id) => {
          const item = resolvePlayerItem(id);
          return item && isCamoItem(item) ? camoSlot(item.camo) : undefined;
        },
        (id) => {
          const item = resolvePlayerItem(id);
          if (!item) return undefined;
          if (
            isBallisticsItem(item) &&
            isWindMeterBallistics(item.ballistics)
          ) {
            return "windmeter";
          }
          if (!isMiscItem(item)) return undefined;
          if (isHeadlampMisc(item.misc)) return "headlamp";
          if (isCamcorderMisc(item.misc)) return "camcorder";
          if (isCamcorderTripodMisc(item.misc)) return "camcorderTripod";
          if (isBubbleLevelMisc(item.misc)) return "bubbleLevel";
          return shotCamKitSlot(id);
        },
        (id) => {
          const item = resolvePlayerItem(id);
          return !!(
            item &&
            isThermalItem(item) &&
            item.thermal.isThermalBinocular
          );
        },
        (id) => {
          const item = resolvePlayerItem(id);
          return item && isSkiItem(item) ? skiKitSlot(item.ski) : undefined;
        },
      );
      return { ...prev, favoriteKitIds: after };
    });
  }

  function packFavoriteKit() {
    setStats((prev) => applyFavoriteKit(prev));
  }

  function saveGunKitSlot(slot: number) {
    setStats((prev) => {
      const binding = gunKitFromKitIds(slot, prev.kit);
      if (!binding) return prev;
      return { ...prev, gunKits: upsertGunKit(prev.gunKits, binding) };
    });
  }

  function activateGunKitSlot(slot: number) {
    setStats((prev) => {
      const binding = prev.gunKits.find((g) => g.slot === slot);
      if (!binding) return prev;
      const owned = new Set(
        prev.inventory.filter((e) => e.qty > 0).map((e) => e.itemId),
      );
      if (
        !owned.has(binding.rifleId) ||
        !owned.has(binding.scopeId) ||
        !owned.has(binding.mountId)
      ) {
        return prev;
      }
      if (
        binding.suppressorId &&
        !owned.has(binding.suppressorId)
      ) {
        // Activate platform without the missing can.
        const nextKit = applyGunKitToKitIds(prev.kit, {
          ...binding,
          suppressorId: null,
        });
        return { ...prev, kit: nextKit };
      }
      // Complete platform swap — keep zeroing profiles (no mount wipe).
      return {
        ...prev,
        kit: applyGunKitToKitIds(prev.kit, binding),
      };
    });
  }

  function clearGunKitSlotHandler(slot: number) {
    setStats((prev) => ({
      ...prev,
      gunKits: clearGunKitSlot(prev.gunKits, slot),
    }));
  }

  function assignGunKitBinding(binding: GunKitBinding) {
    setStats((prev) => ({
      ...prev,
      gunKits: upsertGunKit(prev.gunKits, binding),
    }));
  }

  function headIntoTown() {
    setStats((prev) => {
      const balance = startingBalanceForName(prev.name);
      const withBalance = { ...prev, balance };
      return isCheatPlayerName(prev.name) || isVipPlayerName(prev.name)
        ? ensureNamedStarterGear(withBalance)
        : grantUncleRifle(withBalance);
    });
    setLocation(null);
    setPhase("town");
  }

  return (
    <div className={showStats ? "intro-root intro-root-play" : "intro-root"}>
      <div className="intro-sky" aria-hidden />
      <div className="intro-scanlines" aria-hidden />

      {showStats ? (
        <div className="hud-stack">
          <StatusBar
            musicEnabled={musicEnabled}
            onMusicToggle={toggleMusic}
            hunterStatusEnabled={hunterStatusEnabled}
            onHunterStatusToggle={toggleHunterStatus}
          />
          {hunterStatusEnabled ? (
            <StatsFrame
              stats={stats}
              onRename={renameHunter}
              onDeleteUser={requestDeleteUser}
              onOpenJegerprove={() => {
                setLocation("jegerprove");
                setPhase("location");
              }}
              onLangChange={(lang) =>
                setStats((prev) =>
                  prev.lang === lang ? prev : { ...prev, lang },
                )
              }
              onRealismChange={(realism) =>
                setStats((prev) =>
                  prev.realism === realism ? prev : { ...prev, realism },
                )
              }
              onScopeAimControlChange={(scopeAimControl) =>
                setStats((prev) =>
                  prev.scopeAimControl === scopeAimControl
                    ? prev
                    : { ...prev, scopeAimControl },
                )
              }
              authEmail={signedIn ? session?.user?.email ?? "Google" : null}
              onGoogleLogin={signedIn ? undefined : loginWithGoogle}
              onGoogleLogout={signedIn ? () => void logoutGoogle() : undefined}
              adminUnlocked={adminUnlocked}
              onAdminUnlock={() => {
                try {
                  sessionStorage.setItem(ADMIN_SESSION_KEY, "1");
                } catch {
                  /* ignore */
                }
                setAdminUnlocked(true);
                setStats((prev) => applyAdminSessionPerks(prev));
              }}
              onAdminLock={() => {
                try {
                  sessionStorage.removeItem(ADMIN_SESSION_KEY);
                } catch {
                  /* ignore */
                }
                setAdminUnlocked(false);
                if (location === "admin-office") {
                  setLocation(null);
                  setPhase("town");
                }
              }}
            />
          ) : null}
        </div>
      ) : null}

      <GameMusic scene={musicScene} enabled={musicEnabled && showStats} />

      {showWeather ? <WeatherFrame weather={weather} /> : null}

      <main
        className={
          phase === "chapter" ? "intro-panel intro-panel-amiga" : "intro-panel"
        }
      >
        {phase !== "chapter" ? (
        <header
          className={
            phase === "hunt" ? "intro-header intro-header-hunt" : "intro-header"
          }
        >
          {phase === "hunt" && huntHud ? (
            <div className="intro-header-clock-stack">
              <p
                className={
                  huntHud.isDark
                    ? "intro-header-clock hunt-clock is-dark"
                    : "intro-header-clock hunt-clock"
                }
              >
                Kl {formatHuntClock(huntHud.clockMinutes)}
              </p>
              <p className="intro-header-distance">
                Distance travelled:{" "}
                {(huntHud.distanceTravelledM ?? 0) >= 1000
                  ? `${((huntHud.distanceTravelledM ?? 0) / 1000).toFixed(
                      (huntHud.distanceTravelledM ?? 0) % 1000 === 0 ? 0 : 1,
                    )} km`
                  : `${huntHud.distanceTravelledM ?? 0} m`}
              </p>
            </div>
          ) : phase === "hunt" ? (
            <span className="intro-header-side" aria-hidden />
          ) : null}
          <div className="intro-header-brand">
            <h1 className="intro-title">Cold Bore Toppjakt</h1>
            <p className="intro-subtitle">The Game!</p>
          </div>
          {phase === "hunt" && huntHud ? (
            <HuntStaminaBars
              physical={huntHud.physicalStamina}
              mental={huntHud.mentalStamina}
              thermalBattery={huntHud.thermalBattery}
              birdNerve={huntHud.birdNerve}
              heartRateBpm={huntHud.heartRateBpm}
            />
          ) : phase === "hunt" ? (
            <span className="intro-header-side" aria-hidden />
          ) : null}
        </header>
        ) : null}

        {phase === "loading" && (
          <p className="intro-prompt intro-loading" role="status">
            Loading {dots} Cold Bore Toppjakt - The Game!
            {cloudSyncing ? " · synker sky…" : ""}
          </p>
        )}

        {phase === "chapter" ? (
          <AmigaChapterIntro
            onContinue={() => void continueAfterChapter()}
          />
        ) : null}

        {phase === "name" && (
          <form className="intro-form" onSubmit={onSubmit}>
            <div className="intro-auth-block">
              {signedIn ? (
                <>
                  <p className="shop-row-note">
                    Innlogget som {session?.user?.email ?? "Google"}
                    {authNote ? ` — ${authNote}` : ""}
                  </p>
                  <button
                    type="button"
                    className="intro-button sheriff-secondary"
                    onClick={() => void logoutGoogle()}
                  >
                    Logg ut
                  </button>
                </>
              ) : (
                <>
                  <p className="intro-prompt">
                    Logg inn for å lagre på tvers av enheter (samme konto som
                    CBAware):
                  </p>
                  <button
                    type="button"
                    className="intro-button"
                    onClick={loginWithGoogle}
                  >
                    Logg inn med Google
                  </button>
                  <p className="shop-row-note">
                    Eller spill uten konto (kun denne nettleseren):
                  </p>
                </>
              )}
            </div>

            <label className="intro-prompt" htmlFor="player-name">
              {signedIn
                ? "Velg jegernavn (valgfritt — ikke knyttet til Google-navnet):"
                : "Please enter name:"}
            </label>
            <div className="intro-input-row">
              <span className="intro-cursor" aria-hidden>
                &gt;
              </span>
              <input
                id="player-name"
                className="intro-input"
                autoFocus
                autoComplete="off"
                spellCheck={false}
                maxLength={24}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            {error ? <p className="intro-error">{error}</p> : null}
            <button type="submit" className="intro-button">
              Continue
            </button>
          </form>
        )}

        {phase === "welcome" && (
          <div className="intro-dialogue">
            <p className="intro-line">
              Welcome {stats.name}! Or should I say &quot;{stats.nickname}&quot;?
            </p>
            <p className="intro-line">
              So you want to start with toppjakt, son! Couldn&apos;t be more
              stolt av deg!
            </p>
            <p className="intro-line intro-gift">
              Here, take my CZ452 — and that Biltema 3-9× I stuck on it. Great
              for squirrels in the back yard! Head into town — ammo, range, and
              the rest is up to you.
            </p>

            <blockquote className="intro-thought">
              Ah.. great.. uncle&apos;s .22 with a rattly Biltema 3-9×40. Clicks
              like Lego. Gee wiz, need to level up. Better buy some ammo and
              take it to the range.
            </blockquote>

            <button
              type="button"
              className="intro-button"
              onClick={headIntoTown}
            >
              Head into town
            </button>
          </div>
        )}

        {phase === "town" && (
          <TownHub
            playerName={stats.name}
            nickname={stats.nickname}
            onEnter={enterLocation}
            adminUnlocked={adminUnlocked}
          />
        )}

        {phase === "location" && location === "jegerprove" && (
          <JegerproveView
            playerName={stats.name}
            nickname={stats.nickname}
            alreadyPassed={stats.jegerprovePassed}
            locked={false}
            lang={stats.lang}
            onLangChange={(lang) =>
              setStats((prev) => (prev.lang === lang ? prev : { ...prev, lang }))
            }
            onPassed={() =>
              setStats((prev) =>
                prev.jegerprovePassed
                  ? prev
                  : { ...prev, jegerprovePassed: true },
              )
            }
            onLeave={backToTown}
          />
        )}

        {phase === "location" && location === "sheriff" && (
          <SheriffOffice
            playerName={stats.name}
            nickname={stats.nickname}
            balance={stats.balance}
            rifleCount={countHuntingRifles(stats)}
            licenseCount={stats.weaponLicenses.length}
            paidLicenseCount={countPaidLicenses(stats)}
            realism={stats.realism ?? "medium"}
            onPayAndFinish={applyForPermit}
            onLeave={backToTown}
          />
        )}

        {phase === "location" && location === "xxl" && (
          <XxlShop
            balance={stats.balance}
            inventory={stats.inventory}
            canBuyRifle={canBuyHuntingRifle(stats)}
            unusedLicenses={unusedLicenseCount(stats)}
            weaponLicenses={stats.weaponLicenses}
            isVip={isVipPlayerName(stats.name)}
            onBuy={buyShopItem}
            onLeave={backToTown}
          />
        )}

        {phase === "location" && location === "cb-customs" && (() => {
          const kitRifle = stats.kit
            .map((id) => resolvePlayerItem(id))
            .find((x) => x?.category === "rifle");
          const spareForKit =
            kitRifle != null ? stats.spareBarrels[kitRifle.id] ?? [] : [];
          return (
          <CbCustoms
            balance={stats.balance}
            customsMods={stats.customsMods}
            unlockedCustomsIds={stats.unlockedCustomsIds}
            kitItems={stats.kit
              .map((id) => resolvePlayerItem(id))
              .filter((x): x is ShopItem => x != null)}
            inventory={stats.inventory}
            rifleRoundCounts={stats.rifleRoundCounts}
            customBarrels={stats.customBarrels}
            spareBarrels={spareForKit}
            onBuyService={buyCustomsService}
            onSetBoltKnobColor={setBoltKnobColor}
            onOrderHomeLoads={orderCustomsHomeLoads}
            onReplaceBarrel={replaceCustomsBarrel}
            onInstallCustomBarrel={installCustomsCustomBarrel}
            onReinstallSpareBarrel={reinstallCustomsSpareBarrel}
            onFluteCustomBarrel={fluteCustomsBarrel}
            onLeave={backToTown}
          />
          );
        })()}

        {phase === "location" && location === "meat-market" && (
          <MeatMarket
            playerName={stats.name}
            nickname={stats.nickname}
            balance={stats.balance}
            carcasses={[...stats.freezerCarcasses, ...stats.carcasses]}
            onSell={sellCarcasses}
            onLeave={backToTown}
          />
        )}

        {phase === "location" && location === "rulles" && (
          <RullesBar
            playerName={stats.name}
            nickname={stats.nickname}
            balance={stats.balance}
            unlockedTerrainIds={stats.unlockedTerrainIds}
            unlockedCustomsIds={stats.unlockedCustomsIds}
            soldUgleToRulle={stats.soldUgleToRulle}
            hunter={{
              tiur: stats.tiur,
              orrhaner: stats.orrhaner,
              lifetimeTiur: stats.lifetimeTiur,
              lifetimeOrrhaner: stats.lifetimeOrrhaner,
              maxRange: stats.maxRange,
              lifetimeDistanceM: stats.lifetimeDistanceM,
            }}
            ugleCarcass={
              [...stats.freezerCarcasses, ...stats.carcasses].find(
                (c) => c.species === "ugle",
              ) ?? null
            }
            onSellUgle={sellUgleToRulle}
            onSpend={spendAtRulles}
            onEarn={(amountNok) => {
              if (amountNok <= 0) return;
              setStats((prev) => ({
                ...prev,
                balance: prev.balance + amountNok,
              }));
            }}
            onUnlockTerrain={unlockRullesTerrain}
            onUnlockCustoms={unlockRullesCustoms}
            onLeave={backToTown}
          />
        )}

        {phase === "location" && location === "home" && (
          <HomeBase
            balance={stats.balance}
            inventory={stats.inventory}
            kit={stats.kit}
            shotLog={stats.shotLog}
            dopeCard={stats.dopeCard}
            rifleRoundCounts={stats.rifleRoundCounts}
            customsMods={stats.customsMods}
            customBarrels={stats.customBarrels}
            freezerCarcasses={stats.freezerCarcasses}
            licenseCount={stats.weaponLicenses.length}
            rifleCount={countHuntingRifles(stats)}
            unusedLicenses={unusedLicenseCount(stats)}
            selectedHuntingTerrainId={stats.selectedHuntingTerrainId}
            jaktkort={stats.jaktkort}
            nextHuntDate={stats.nextHuntDate}
            jegerprovePassed={isJegerproveCleared(stats.jegerprovePassed)}
            unlockedTerrainIds={stats.unlockedTerrainIds}
            isVip={isVipPlayerName(stats.name)}
            isAdmin={adminUnlocked}
            zeroingProfiles={stats.zeroingProfiles}
            autoSupplyFood={stats.autoSupplyFood}
            favoriteKitIds={stats.favoriteKitIds}
            gunKits={stats.gunKits}
            loadBenchRecipe={stats.loadBenchRecipe}
            loadDevTable={stats.loadDevTable}
            loadBook={stats.loadBook}
            homeLoadedLots={stats.homeLoadedLots}
            powderOpenGrains={stats.powderOpenGrains}
            armedLoadPlan={stats.armedLoadPlan}
            onToggleKit={toggleKit}
            onSetAutoSupplyFood={setAutoSupplyFood}
            onToggleFavoriteItem={toggleFavoriteItem}
            onPackFavoriteKit={packFavoriteKit}
            onSaveGunKit={saveGunKitSlot}
            onActivateGunKit={activateGunKitSlot}
            onClearGunKit={clearGunKitSlotHandler}
            onAssignGunKit={assignGunKitBinding}
            onChangeLoadBenchRecipe={(recipe) =>
              setStats((prev) => ({ ...prev, loadBenchRecipe: recipe }))
            }
            onChangeLoadDevTable={(table) =>
              setStats((prev) => ({ ...prev, loadDevTable: table }))
            }
            onChangeLoadBook={(book) =>
              setStats((prev) => ({ ...prev, loadBook: book }))
            }
            onLoadHomeAmmo={(rowId) => {
              const result = loadHomeAmmoFromPlanRow(statsRef.current, rowId);
              if (result.ok) setStats(result.stats);
              return { ok: result.ok, error: result.error };
            }}
            onDisarmLoadPlan={() =>
              setStats((prev) => disarmLoadPlan(prev))
            }
            onSellOnFinn={sellOnFinn}
            onPurchaseJaktkort={selectHuntingTerrain}
            onUpdateDope={updateDopeEntry}
            onRemoveDope={removeDopeEntry}
            hasKestrel={ownsKestrelDevice(
              stats.inventory.map((e) => e.itemId),
              stats.kit,
            )}
            kestrelProfiles={stats.kestrelProfiles}
            onUpsertKestrelProfile={upsertKestrelProfile}
            realLoadProfiles={stats.realLoadProfiles}
            useRealDataInSimulation={stats.useRealDataInSimulation}
            onSaveRealLoad={saveRealLoad}
            onRemoveRealLoad={removeRealLoad}
            onSetUseRealData={setUseRealData}
            onStartHunt={startHunt}
            onLeave={backToTown}
          />
        )}

        {phase === "hunt" && stats.selectedHuntingTerrainId ? (
          <HuntMapView
            terrainId={stats.selectedHuntingTerrainId}
            kitItems={stats.kit
              .map((id) => resolvePlayerItem(id))
              .filter((x): x is ShopItem => x != null)}
            inventory={stats.inventory}
            ammoAffinities={stats.ammoAffinities}
            zeroingProfiles={stats.zeroingProfiles}
            rifleRoundCounts={stats.rifleRoundCounts}
            customBarrels={stats.customBarrels}
            dopeCard={stats.dopeCard}
            kestrelProfiles={stats.kestrelProfiles}
            realLoadProfiles={stats.realLoadProfiles}
            useRealDataInSimulation={stats.useRealDataInSimulation}
            realism={stats.realism ?? "medium"}
            scopeAimControl={stats.scopeAimControl ?? "target"}
            scopeZoomOnFocus={stats.scopeZoomOnFocus ?? true}
            focusTriggerBarLength={stats.focusTriggerBarLength ?? "short"}
            zenMode={stats.zenMode ?? false}
            smygjaktMode={stats.smygjaktMode ?? false}
            customsMods={stats.customsMods}
            weather={weather}
            onAffinitiesChange={(next) =>
              setStats((prev) => ({ ...prev, ammoAffinities: next }))
            }
            onConsumeAmmo={spendAmmoRound}
            onEnsureZeroing={ensureComboZero}
            onAddDope={addDopeEntry}
            onLogSeries={logRangeSeries}
            onConsumeFood={consumeHuntFood}
            onBirdHarvested={harvestBird}
            carcasses={stats.carcasses}
            onConsumeCarcasses={consumeHuntCarcasses}
            onDepositCarcassesAtCar={depositCarcassesAtCar}
            onHudChange={onHuntHudChange}
            onCampOvernight={consumeJaktkortOvernight}
            onLeave={endHunt}
            lifetimeTiur={stats.lifetimeTiur}
            lifetimeOrrhaner={stats.lifetimeOrrhaner}
            lifetimeUgle={stats.lifetimeUgle}
            owlLastOfferedMilestone={stats.owlLastOfferedMilestone}
            onOwlOffered={(milestone) =>
              setStats((prev) => ({
                ...prev,
                owlLastOfferedMilestone: milestone,
              }))
            }
            onAwareHuntChange={(next) =>
              setStats((prev) => {
                const a = prev.awareHunt;
                if (a == null && next == null) return prev;
                if (
                  a &&
                  next &&
                  a.terrainId === next.terrainId &&
                  a.pairs.length === next.pairs.length &&
                  a.pairs.every(
                    (p, i) =>
                      p.id === next.pairs[i]?.id &&
                      p.found === next.pairs[i]?.found &&
                      (p.ettersokAttempts ?? 0) ===
                        (next.pairs[i]?.ettersokAttempts ?? 0),
                  )
                ) {
                  return prev;
                }
                return { ...prev, awareHunt: next };
              })
            }
            onHeadshotNickname={() =>
              setStats((prev) =>
                prev.nickname === PINK_MIST_NICKNAME
                  ? prev
                  : { ...prev, nickname: PINK_MIST_NICKNAME },
              )
            }
            isAdmin={adminUnlocked}
          />
        ) : null}

        {phase === "location" && location === "shooting-range" && (
          <ShootingRange
            kitItems={stats.kit
              .map((id) => resolvePlayerItem(id))
              .filter((x): x is ShopItem => x != null)}
            inventory={stats.inventory}
            ammoAffinities={stats.ammoAffinities}
            zeroingProfiles={stats.zeroingProfiles}
            rifleRoundCounts={stats.rifleRoundCounts}
            customBarrels={stats.customBarrels}
            shotLog={stats.shotLog}
            dopeCard={stats.dopeCard}
            weather={weather}
            customsMoaDelta={customsBeddingMoaDelta(stats.customsMods)}
            customsCalmMult={customsCalmMultiplier(stats.customsMods)}
            customsTriggerPullScale={customsTriggerPullScale(stats.customsMods)}
            customsMods={stats.customsMods}
            balance={stats.balance}
            onPayCompetitionFee={(amountNok) => {
              let paid = false;
              setStats((prev) => {
                if (prev.balance < amountNok) return prev;
                paid = true;
                return { ...prev, balance: prev.balance - amountNok };
              });
              return paid;
            }}
            onAwardCompetitionPayout={(amountNok) => {
              if (amountNok <= 0) return;
              setStats((prev) => ({
                ...prev,
                balance: prev.balance + amountNok,
              }));
            }}
            onAffinitiesChange={(next) =>
              setStats((prev) => ({ ...prev, ammoAffinities: next }))
            }
            onConsumeAmmo={spendAmmoRound}
            onEnsureZeroing={ensureComboZero}
            onSaveZeroing={saveComboZero}
            onAddDope={addDopeEntry}
            onUpdateDope={updateDopeEntry}
            onRemoveDope={removeDopeEntry}
            onLogSeries={logRangeSeries}
            onPersistHomeLotMeasure={persistHomeLotMeasure}
            kestrelProfiles={stats.kestrelProfiles}
            onUpsertKestrelProfile={upsertKestrelProfile}
            realLoadProfiles={stats.realLoadProfiles}
            useRealDataInSimulation={stats.useRealDataInSimulation}
            realism={stats.realism ?? "medium"}
            scopeAimControl={stats.scopeAimControl ?? "target"}
            scopeZoomOnFocus={stats.scopeZoomOnFocus ?? true}
            focusTriggerBarLength={stats.focusTriggerBarLength ?? "short"}
            loadBenchRecipe={stats.loadBenchRecipe}
            homeLoadedLots={stats.homeLoadedLots}
            armedLoadPlan={stats.armedLoadPlan}
            onArmHomeLot={(lotId) =>
              setStats((prev) => armHomeLoadedLot(prev, lotId))
            }
            onDisarmLoadPlan={() =>
              setStats((prev) => disarmLoadPlan(prev))
            }
            favoriteKitIds={stats.favoriteKitIds}
            onPackFavoriteKit={packFavoriteKit}
            onRemoveFavoriteItem={(itemId) => toggleFavoriteItem(itemId, false)}
            onLeave={backToTown}
          />
        )}

        {phase === "location" && location === "how-to-play" && (
          <HowToPlayView onLeave={backToTown} />
        )}

        {phase === "location" && location === "settings" && (
          <PlayerSettingsView
            onLeave={backToTown}
            realism={stats.realism ?? "medium"}
            onRealismChange={(realism) =>
              setStats((prev) =>
                prev.realism === realism ? prev : { ...prev, realism },
              )
            }
            scopeAimControl={stats.scopeAimControl ?? "target"}
            onScopeAimControlChange={(scopeAimControl) =>
              setStats((prev) =>
                prev.scopeAimControl === scopeAimControl
                  ? prev
                  : { ...prev, scopeAimControl },
              )
            }
            scopeZoomOnFocus={stats.scopeZoomOnFocus ?? true}
            onScopeZoomOnFocusChange={(scopeZoomOnFocus) =>
              setStats((prev) =>
                prev.scopeZoomOnFocus === scopeZoomOnFocus
                  ? prev
                  : { ...prev, scopeZoomOnFocus },
              )
            }
            focusTriggerBarLength={stats.focusTriggerBarLength ?? "short"}
            onFocusTriggerBarLengthChange={(focusTriggerBarLength) =>
              setStats((prev) =>
                prev.focusTriggerBarLength === focusTriggerBarLength
                  ? prev
                  : { ...prev, focusTriggerBarLength },
              )
            }
            zenMode={stats.zenMode ?? false}
            onZenModeChange={(zenMode) =>
              setStats((prev) =>
                prev.zenMode === zenMode ? prev : { ...prev, zenMode },
              )
            }
            smygjaktMode={stats.smygjaktMode ?? false}
            onSmygjaktModeChange={(smygjaktMode) =>
              setStats((prev) =>
                prev.smygjaktMode === smygjaktMode
                  ? prev
                  : { ...prev, smygjaktMode },
              )
            }
          />
        )}

        {phase === "location" &&
          location === "admin-office" &&
          adminUnlocked && (
            <AdminOffice onLeave={backToTown} />
          )}

        {phase === "sheriff-applied" && (
          <div className="intro-dialogue">
            {lastPermit?.approved ? (
              <>
                <p className="intro-line intro-gift">Lisens GODKJENT</p>
                <p className="intro-line">
                  Takk for betalingen, {stats.name}.{" "}
                  {formatPermitFee(lastPermit.fee)} er trukket. Digipost kan
                  komme om 45–55 uker — men statusfeltet står allerede på
                  GODKJENT.
                </p>
                <p className="intro-line">
                  Lisens for {lastPermit.application.brand}{" "}
                  {lastPermit.application.type} (
                  {lastPermit.application.caliber}) er i systemet. Den ligger
                  ikke i inventory — den låser opp kjøp hos XXL.
                </p>
              </>
            ) : (
              <>
                <p className="intro-line intro-gift">Søknad mottatt (avslått)</p>
                <p className="intro-line">
                  Takk for betalingen, {stats.name}.{" "}
                  {formatPermitFee(lastPermit?.fee ?? 0)} er trukket. Du har
                  allerede maks antall våpenlisenser. Systemet nekter — penere
                  enn lenspersonen.
                </p>
              </>
            )}
            <button type="button" className="intro-button" onClick={backToTown}>
              ← Tilbake til byen
            </button>
          </div>
        )}

        {phase === "location" &&
          location &&
          location !== "sheriff" &&
          location !== "xxl" &&
          location !== "cb-customs" &&
          location !== "home" &&
          location !== "meat-market" &&
          location !== "rulles" &&
          location !== "shooting-range" &&
          location !== "how-to-play" &&
          location !== "settings" &&
          location !== "admin-office" &&
          location !== "jegerprove" && (
          <div className="intro-dialogue">
            <p className="intro-line intro-gift">{location}</p>
            <p className="intro-line">
              The door is unlocked, but the shelves are still being stocked.
              Come back soon.
            </p>
            <button type="button" className="intro-button" onClick={backToTown}>
              ← Tilbake til byen
            </button>
          </div>
        )}
      </main>

      {deleteConfirmOpen ? (
        <GameConfirmDialog
          title="Slett jeger"
          message={
            `Slette ${stats.name || "jegeren"} for godt?\n` +
            "Alt lagret (penger, kit, jakt, skuddmarkør, km, fugl) slettes lokalt" +
            (signedIn ? " og i skyen" : "") +
            ". Du kan logge inn på nytt med et nytt navn."
          }
          confirmLabel="Slett"
          cancelLabel="Avbryt"
          danger
          onConfirm={confirmDeleteUserAndRestart}
          onCancel={() => setDeleteConfirmOpen(false)}
        />
      ) : null}

      {kaboomNotice ? (
        <KaboomSplash
          onDismiss={() => {
            setKaboomNotice(false);
            if (phase === "hunt") {
              setPhase("town");
              setLocation(null);
              setHuntHud(null);
            } else if (location === "shooting-range") {
              setLocation(null);
              setPhase("town");
            }
          }}
        />
      ) : null}

      {saveConflict && phase !== "chapter" ? (
        <SaveConflictDialog
          local={saveConflict.local}
          cloud={saveConflict.cloud}
          onChooseCloud={chooseCloudSave}
          onChooseLocal={() => void chooseLocalOverwriteCloud()}
          onCancelLogin={() => void cancelConflictLogin()}
        />
      ) : null}
    </div>
  );
}
