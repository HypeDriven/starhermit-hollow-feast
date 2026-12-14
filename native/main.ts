import { showCursor } from "./cursor.ts";
import { localizedStyle as __l10nStyle } from "./l10n/font.ts";
import { withLanguageRender as __l10nRender } from "./l10n/menu.ts";
// localization-runtime:attached
import { openLocalizedOptions as __l10nOptions } from "./l10n/menu.ts";
// Hollow Feast on the StarHermit engine: the entry module (starhermit.txt
// engine.entry), played natively by the StarHermit client and in browsers by
// the engine's web runtime. This module applies rules.js to the board
// state, moves and restarts by keys, pads and the control buttons, the
// sounds of each outcome, the records (best line, wins, the unfinished board
// resumed at the next start), the solve timer and the fastest-clear posting
// — and the page around the board as starhermit:ui: the header (title,
// subtitle, how-to line with rebound keys appended), the playfield, the
// HUD (Score, Eaten, Player, Best, Sync), the control bar (← ↑ ↓ → ↻ ⚙), the
// win banner with its leaderboard line, the Settings dialog (account and the
// runtime's Options) and the toast. The board is drawn by render.ts.
import "./classic.ts";
import { clipboard, frame, levelSettings, onPreferencesChange, onRender, onStart, onSuspend, onUpdate, preferences } from "starhermit:engine";
import { bindings, onAction, onBindingsChange, onGesture } from "starhermit:input";
import * as draw from "starhermit:draw";
import * as ui from "starhermit:ui";
import { requestSignIn } from "starhermit:platform";
import { TextureLoader, type Texture } from "starhermit:scene";
import { Progress as P, Rules as R, type Dir, type Refusal, type State } from "./classic.ts";
import * as audio from "./audio.ts";
import { tr } from "./i18n.ts";
import * as platform from "./platform.ts";
import { lookFor } from "./quality.ts";
import * as render from "./render.ts";
import { COLORS, initStyles } from "./style.ts";

// ------------------------------------------------------------------ state
let state: State = P.freshState(R);
/** Solve timer for the fastest-clear board: starts on the first input of a fresh board;
 * a board resumed from a save is never posted. Seconds of frame().time. */
let runStart: number | null = null;
let runFresh = true;
let runRoute: string | null = "";
let lb: { secs: string; key: "starhermit.leaderboardPosting" | "starhermit.leaderboardRank" | "starhermit.leaderboardPosted" | "starhermit.leaderboardNotPosted"; rank?: number | null } | null = null;
let settingsOpen = false;
let settingsOpenedFrame = -1;
let feastsOpen = false;
let publicFeasts: platform.PublicFeast[] | null | undefined;
let feastRequest = 0;
let feastLoadingUntil = 0;
let reduced = false;
let exploring = false;
type ClothResult = Pick<State, "score" | "invalidActions">;
let clothMatch: { solo: State; exploring: boolean; started: number; first: ClothResult | null } | null = null;
const REFUSAL_LABELS: Record<Refusal, string> = {
  edge: "offCloth", order: "outOfOrder", trail: "ownTrail", dish: "blockedDish",
  largeTrail: "largeNeedsTrail", largeSide: "largeWrongSide",
};
const MOVES: Record<Dir, string> = { left: "←", right: "→", up: "↑", down: "↓" };

function now(): number { return frame().time; }
function showToast(text: string): void {
  ui.toast!(text, { duration: 3.5, style: ["toast", "toast-text"], dismissible: false });
}

/** The unfinished board in the save (the browser build's saveProgress). */
function saveProgress(s: State): void {
  platform.records().inProgress = P.progressSummary(s, runRoute);
  platform.persist();
}

function coverageText(): string {
  const { visited, total } = R.coverage(state);
  return tr("clothCrossed", { n: visited, total });
}

function act(dir: Dir): void {
  const prev = state;
  if (prev.won) {
    if (!exploring) return;
    const next = R.explore(prev, dir);
    if (next === prev) { audio.play("invalid"); return; }
    state = next;
    render.sync(state);
    audio.play("void-move");
    if (next.visited !== prev.visited) {
      ui.announce(coverageText());
      const { visited, total } = R.coverage(state);
      if (visited === total) exploring = false;
    }
    return;
  }
  if (!clothMatch && runFresh && runStart === null) runStart = now();
  if (!clothMatch && runRoute !== null) runRoute = P.feastRoute(runRoute + dir[0]);
  const refusal = R.refusalKind(prev, dir);
  const next = R.applyAction(state, dir);
  state = next;
  render.sync(state);
  if (next.won) {
    if (!clothMatch) {
      P.recordWin(platform.records(), next, Date.now());
      P.recordFeast(platform.records(), next, crypto.randomUUID());
      platform.persist();
      if (runRoute) void platform.postCleanFeast(next, runRoute).catch(() => undefined);
      if (next.cloth === 0 && runFresh && runStart !== null) postRun(Math.max(1, Math.round((now() - runStart) * 1000)));
      runFresh = false;
    }
    ui.announce(tr("win"), { politeness: "assertive" });
  } else if (!clothMatch) saveProgress(next);
  if (next.won) audio.play("win");
  else if (next.score > prev.score) audio.play("eat");
  else if (refusal) {
    audio.play(refusal === "order" ? "wrong-order" : "invalid");
    ui.announce(tr(REFUSAL_LABELS[refusal]));
    showToast(tr(REFUSAL_LABELS[refusal]));
  }
  else audio.play("void-move");
}

function restart(cloth = state.cloth): void {
  if (clothMatch) return;
  audio.play("restart");
  state = P.freshState(R, cloth);
  exploring = false;
  runFresh = true;
  runStart = null;
  runRoute = "";
  lb = null;
  saveProgress(state);
  render.sync(state);
}

function startClothMatch(): void {
  clothMatch = { solo: state, exploring, started: now(), first: null };
  state = P.freshState(R, state.cloth);
  exploring = false;
  render.sync(state);
  ui.announce(tr("clothPlayer", { n: 1 }));
}

function nextClothTurn(): void {
  if (!clothMatch || !state.won || clothMatch.first) return;
  clothMatch.first = { score: state.score, invalidActions: state.invalidActions };
  state = P.freshState(R, state.cloth);
  render.sync(state);
  ui.announce(tr("clothPlayer", { n: 2 }));
}

function leaveClothMatch(): void {
  if (!clothMatch) return;
  state = clothMatch.solo;
  exploring = clothMatch.exploring;
  if (runStart !== null) runStart += now() - clothMatch.started;
  clothMatch = null;
  render.sync(state);
}

/** Signed in, a fresh board's solve time goes to the fastest-clear board; the line shows the rank. */
function postRun(ms: number): void {
  if (!platform.signedIn()) { lb = null; return; }
  const line: NonNullable<typeof lb> = { secs: (ms / 1000).toFixed(1) + " s · ", key: "starhermit.leaderboardPosting" };
  lb = line;
  void platform.postSolveTime(ms).then((r) => {
    if (lb !== line) return;
    line.key = !r.posted ? "starhermit.leaderboardNotPosted" : r.rank ? "starhermit.leaderboardRank" : "starhermit.leaderboardPosted";
    line.rank = r.rank;
  });
}

/** Records from the account arrived: an untouched board takes their unfinished one. */
function onMerged(): void {
  if (clothMatch || state.won || state.tick !== 0) return;
  if (resumeSavedBoard()) render.sync(state);
}

function resumeSavedBoard(): boolean {
  const saved = platform.records().inProgress as { route?: unknown } | null;
  const resumed = P.reviveState(R, saved);
  if (!resumed) return false;
  state = resumed;
  runFresh = state.tick === 0;
  const route = P.feastRoute(saved?.route);
  runRoute = state.tick === 0 ? "" : route?.length === state.tick ? route : null;
  return true;
}

// ------------------------------------------------------------------ input
onAction((e) => {
  if (!e.pressed || settingsOpen || feastsOpen) return;
  const a = e.action;
  if (a === "restart") { restart(); return; }
  if (a === "left" || a === "right" || a === "up" || a === "down") {
    // Arrows would also move the UI's focus between the control buttons.
    ui.setFocus(null);
    act(a);
  }
});

// Swipes on the board move one step; a tap moves toward the tapped spot (relative to the void).
let fieldRect: { x: number; y: number; width: number; height: number } | null = null;
const gestures: { dx: number; dy: number; x: number; y: number; tap: boolean }[] = [];
onGesture?.((e) => {
  if (e.type === "tap") gestures.push({ dx: 0, dy: 0, x: e.x, y: e.y, tap: true });
  else if (e.type === "dragEnd" && !e.cancelled) gestures.push({ dx: e.x - e.startX, dy: e.y - e.startY, x: e.startX, y: e.startY, tap: false });
});
function gestureInput(): void {
  const px = ui.preferences().scale;
  for (const g of gestures.splice(0)) {
    const r = fieldRect;
    if (!r || settingsOpen || feastsOpen || g.x < r.x || g.y < r.y || g.x > r.x + r.width || g.y > r.y + r.height) continue;
    let dx = g.dx, dy = g.dy;
    if (g.tap) {
      const v = render.voidScreen();
      if (!v) continue;
      dx = g.x - v.x; dy = g.y - v.y;
      if (Math.hypot(dx, dy) < 12 * px) continue;
    } else if (Math.hypot(dx, dy) < 24 * px) continue;
    ui.setFocus(null);
    act(Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? "left" : "right") : (dy < 0 ? "up" : "down"));
  }
}

// ------------------------------------------------------------------ the how-to line
const DEFAULT_KEYS: Record<string, string[]> = {
  left: ["ArrowLeft", "KeyA"], right: ["ArrowRight", "KeyD"], up: ["ArrowUp", "KeyW"], down: ["ArrowDown", "KeyS"], restart: ["KeyR"],
};
const GLYPH: Record<string, string> = { ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↑", ArrowDown: "↓" };
let keySuffix = "";
/** The how-to line names the default keys in prose; when the player rebound any, the effective keys follow it. */
function readBindings(): void {
  const keys = (a: string): string[] => bindings(a).filter((b) => b.device === "keyboard").map((b) => b.code);
  const changed = Object.keys(DEFAULT_KEYS).some((a) => keys(a).join() !== DEFAULT_KEYS[a]!.join());
  const name = (c: string): string => GLYPH[c] ?? c.replace(/^Key/, "").replace(/^Digit/, "");
  const list = (a: string): string => keys(a).map(name).join("/");
  keySuffix = changed ? ` (← ${list("left")} · → ${list("right")} · ↑ ${list("up")} · ↓ ${list("down")} · ↻ ${list("restart")})` : "";
}
onBindingsChange(readBindings);

// ------------------------------------------------------------------ the page
let backdrop: Texture | null = null;
new TextureLoader().loadAsync("assets/backdrop.webp").then((t) => { backdrop = t; }, () => undefined);

interface Lay { lw: number; lh: number; sc: number; short: boolean }
function layout(): Lay {
  const v = ui.viewport!();
  const lw = Math.max(1, v.width), lh = Math.max(1, v.height);
  return { lw, lh, sc: v.scale, short: lh <= 520 };
}

/** The page's backdrop (cover-fit), painted around the playfield so the board shows through. */
function paintBackdrop(r: { x: number; y: number; w: number; h: number }): void {
  const f = frame();
  const W = f.width, H = f.height;
  const strips = [
    { x: 0, y: 0, width: W, height: r.y },
    { x: 0, y: r.y + r.h, width: W, height: H - r.y - r.h },
    { x: 0, y: r.y, width: r.x, height: r.h },
    { x: r.x + r.w, y: r.y, width: W - r.x - r.w, height: r.h },
  ].filter((s) => s.width > 0 && s.height > 0);
  for (const clip of strips) {
    draw.rect(clip.x, clip.y, clip.width, clip.height, COLORS.bg, { clip });
    if (backdrop && backdrop.width > 0) {
      const iw = backdrop.width, ih = backdrop.height;
      const k = Math.max(W / iw, H / ih);
      draw.image(backdrop, (W - iw * k) / 2, (H - ih * k) / 2, iw * k, ih * k, { clip });
    }
  }
}

/** Text no wider than `width` (logical): a label when it fits, else a centred paragraph. */
function text(id: string, s: string, cls: string, width: number): void {
  const st = [cls];
  if (ui.measureText(s, { style: st }).width / ui.preferences().scale <= width) ui.id(id).style(__l10nStyle(cls)).label(s);
  else ui.id(id).style(__l10nStyle(cls), __l10nStyle({ text: { align: "center" } })).paragraph(s, width);
}

function header(L: Lay): void {
  ui.column("header", () => {
    ui.row("title-row", () => {
      ui.id("title").style(__l10nStyle(L.short ? "title-short" : "title")).label("Hollow Feast");
      const cloth = tr("clothNumber", { n: state.cloth + 1, total: P.CLOTH_COUNT });
      if (clothMatch) ui.label(cloth, { size: L.short ? 13 : 15 });
      else if (ui.id("next-cloth").style(__l10nStyle("acct-btn")).button(tr("nextCloth"), {
        content: () => ui.label(cloth + " ›", { size: L.short ? 13 : 15 }),
      })) restart((state.cloth + 1) % P.CLOTH_COUNT);
      if (!clothMatch || !state.won || exploring) clothModeControl();
      if (!clothMatch) cleanFeastsControl();
    }, { align: "center", justify: "center", spacing: 12, wrap: true, width: L.lw - 32 });
    if (!clothMatch) text("howto", tr("howto") + keySuffix, L.short ? "howto-short" : "howto", Math.min(L.lw - 32, 440));
    const guide = clothMatch ? tr("passRules") : exploring ? coverageText() : tr("trailGuide");
    text("trail-guide", guide, L.short ? "howto-short" : "howto", L.lw - 32);
    const firstLarge = state.largeCourses?.find((course) => course.order > P.eaten(state));
    if (firstLarge) {
      const trail = R.coverage(state).visited;
      text("large-course-guide", tr("largeCourseGuide", {
        n: firstLarge.order, move: MOVES[firstLarge.dir], current: trail, total: firstLarge.trail,
      }), L.short ? "howto-short" : "howto", L.lw - 32);
    }
  }, { align: "center", spacing: L.short ? 2 : 4, padding: { top: L.short ? 6 : 12, start: 16, end: 16 } });
}

function clothModeControl(): void {
  const label = clothMatch ? tr("soloReturn") : tr("passCloth");
  if (ui.id("cloth-match").style(__l10nStyle("acct-btn")).button(label)) {
    if (clothMatch) leaveClothMatch();
    else startClothMatch();
  }
}

const SYNC_CLASS: Record<platform.SyncKey, string> = {
  syncLocal: "sync-local", syncLoading: "sync-local", syncSaving: "sync-saving", syncSynced: "sync-synced", syncOffline: "sync-bad", syncError: "sync-bad",
};
interface Cell { id: string; label: string; value: string; cls: string; avatar?: boolean }
function hud(L: Lay): void {
  const recs = platform.records();
  const sync = platform.syncState();
  const name = clothMatch ? tr("clothPlayer", { n: clothMatch.first ? 2 : 1 })
    : platform.signedIn() ? platform.displayName() : tr("localPlayer");
  const cells: Cell[] = [
    { id: "score", label: tr("score"), value: String(state.score), cls: "hud-value" },
    { id: "eaten", label: tr("eaten"), value: `${P.eaten(state)} / ${P.courseCount(state)}`, cls: "hud-value" },
    { id: "refusals", label: tr("refusals"), value: String(state.invalidActions), cls: "hud-value" },
    { id: "player", label: tr("player"), value: name, cls: "hud-value", avatar: !clothMatch },
  ];
  if (!clothMatch) cells.push(
    { id: "best", label: tr("best"), value: P.bestLine(P.bestFor(recs, state.cloth)), cls: "hud-value" },
    { id: "sync", label: tr("sync"), value: tr(sync), cls: SYNC_CLASS[sync] },
  );
  const sc = ui.preferences().scale;
  const valueSize = L.short ? 16 : 20;
  const labelCls = L.short ? "hud-label-short" : "hud-label";
  const face = platform.avatarImage();
  // The player's name is cut at 170 px, as the browser build's ellipsis did.
  const long = (c: Cell): boolean => c.id === "player" && ui.measureText(c.value, { style: [c.cls], size: valueSize }).width / sc > 170;
  // flex-wrap: cells 16 px apart, lines 4 px apart, wrapping at the page width
  ui.column("hud", () => {
    ui.row("hud-cells", () => {
      for (const c of cells) {
        ui.column(`cell-${c.id}`, () => {
          ui.id(`${c.id}-label`).style(__l10nStyle(labelCls)).label(c.label);
          ui.row(`${c.id}-vrow`, () => {
            if (c.avatar && face) {
              ui.widget("avatar", {
                role: "image", size: { width: 16, height: 16 },
                draw: (r) => draw.image(face, r.x, r.y, r.width, r.height),
              });
            }
            ui.id(`${c.id}-value`).style(__l10nStyle(c.cls), __l10nStyle(long(c) && { width: 170, text: { overflow: "ellipsis" } })).label(c.value, { size: valueSize });
          }, { spacing: 4, align: "center" });
        }, { align: "center", spacing: 0 });
      }
    }, { wrap: true, width: L.lw - 24, gap: { column: 16, row: 4 }, justify: "center", align: "start" });
  }, { align: "center", spacing: 4, padding: { top: L.short ? 4 : 8 } });
}

function controls(L: Lay): void {
  const cls = L.short ? "ctl-short" : "ctl";
  const btn = (id: string, name: string, glyph: string, fn: () => void): void => {
    if (ui.id(id).style(__l10nStyle(cls)).button(name, { content: () => { ui.label(glyph, { size: 18 }); } })) fn();
  };
  const move = (d: Dir): () => void => () => { audio.play("ui-click"); act(d); };
  ui.row("controls", () => {
    btn("btn-left", tr("moveLeft"), "←", move("left"));
    btn("btn-up", tr("moveUp"), "↑", move("up"));
    btn("btn-down", tr("moveDown"), "↓", move("down"));
    btn("btn-right", tr("moveRight"), "→", move("right"));
    if (!clothMatch) btn("btn-restart", tr("restart"), "↻", () => restart());
    btn("btn-settings", tr("settings"), "⚙︎", () => { audio.play("ui-click"); settingsOpen = true; settingsOpenedFrame = frame().frame; });
  }, { spacing: 5, padding: { top: L.short ? 4 : 8, bottom: L.short ? 6 : 12 } });
}

/** The win banner and its leaderboard line over the playfield's centre. */
function banner(rect: ui.Rect, L: Lay): void {
  if (!state.won || exploring) return;
  ui.area(rect, () => {
    ui.column("win", () => {
      ui.column("win-box", () => {
        ui.id("win-text").style(__l10nStyle(L.short ? "win-text-short" : "win-text")).label(tr("win"));
        if (clothMatch) {
          clothMatchResult(rect, L);
          return;
        }
        text("covered-cloth", coverageText(), "panel-note", Math.max(1, rect.width / L.sc - 50));
        const parts = (Object.keys(state.refusals) as Refusal[]).map((kind) => ({
          key: REFUSAL_LABELS[kind], count: state.refusals[kind] ?? 0,
        }));
        const earlier = state.invalidActions - parts.reduce((total, entry) => total + entry.count, 0);
        if (earlier > 0) parts.push({ key: "earlierRefusals", count: earlier });
        for (const entry of parts) {
          text(entry.key, `${tr(entry.key)}: ${entry.count}`, "panel-note", Math.max(1, rect.width / L.sc - 50));
        }
      }, { style: "win-banner", align: "center", spacing: 2 });
      if (lb && !clothMatch) {
        const line = lb.secs + tr(lb.key, { rank: lb.rank ?? "" });
        ui.column("win-lb", () => { ui.id("win-lb-text").style(__l10nStyle("win-lb-text")).label(line); }, { style: "win-lb" });
      }
      if (clothMatch) clothModeControl();
      else if (ui.id("win-next-cloth").style(__l10nStyle("acct-btn")).button(tr("nextCloth"))) restart((state.cloth + 1) % P.CLOTH_COUNT);
    }, { align: "center", justify: "center", spacing: 8, width: rect.width / L.sc, height: rect.height / L.sc });
  });
}

function clothMatchResult(rect: ui.Rect, L: Lay): void {
  const first = clothMatch?.first;
  if (!first) {
    if (ui.id("next-player").style(__l10nStyle("acct-btn")).button(tr("nextPlayer"))) nextClothTurn();
    return;
  }
  const order = state.invalidActions - first.invalidActions || first.score - state.score;
  const result = order === 0 ? tr("clothTie") : tr("clothWinner", { n: order > 0 ? 1 : 2 });
  const width = Math.max(1, rect.width / L.sc - 50);
  text("cloth-match-result", result, "panel-title", width);
  [first, state].forEach((turn, i) => {
    const player = tr("clothPlayer", { n: i + 1 });
    text(`cloth-player-${i + 1}`, `${player} · ${tr("refusals")} ${turn.invalidActions} · ${tr("score")} ${turn.score}`, "panel-note", width);
  });
}

function explorationControl(): void {
  if (!state.won || clothMatch) return;
  const { visited, total } = R.coverage(state);
  if (visited === total) return;
  const label = exploring ? tr("finishExploring") : tr("exploreCloth");
  if (ui.id("btn-explore").style(__l10nStyle("acct-btn")).button(label)) {
    exploring = !exploring;
    ui.announce(coverageText());
  }
}

function settingsDialog(L: Lay): void {
  if (!settingsOpen) return;
  const w = Math.min(420, L.lw - 56);
  const open = ui.dialog("settings-dialog", "", true, () => {
    ui.column("settings-col", () => {
      ui.row("settings-head", () => {
        ui.id("settings-title").style(__l10nStyle("panel-title")).label(tr("settings"));
        ui.spacer();
        if (ui.id("settings-close").style(__l10nStyle("ctl")).button(tr("close"), { content: () => { ui.label("✕", { size: 18 }); } })) closeSettings();
      }, { width: w, align: "center" });
      ui.id("account-head").style(__l10nStyle("panel-head")).label(tr("sh.account").toUpperCase());
      if (!platform.signedIn()) {
        if (ui.id("signin").style(__l10nStyle("acct-btn"), __l10nStyle({ width: w })).button(tr("starhermit.signIn"))) void requestSignIn().catch(() => undefined);
      } else if (ui.id("invite").style(__l10nStyle("acct-btn"), __l10nStyle({ width: w })).button(tr("starhermit.invite"))) copyInvite();
      ui.id("options-head").style(__l10nStyle("panel-head")).label(tr("moreOptions").toUpperCase());
      ui.id("options-note").style(__l10nStyle("panel-note")).paragraph(tr("optionsNote"), w);
      if (ui.id("options").style(__l10nStyle("acct-btn"), __l10nStyle({ width: w })).button(tr("moreOptions"))) __l10nOptions();
    }, { spacing: 4, width: w });
  });
  // Escape or Back closes it (not on the frame the press that opened it arrived).
  if (!open && frame().frame !== settingsOpenedFrame) closeSettings();
}
function closeSettings(): void {
  settingsOpen = false;
  ui.setFocus("btn-settings");
}

function cleanFeastsControl(): void {
  if (ui.id("clean-feasts").style(__l10nStyle("acct-btn")).button(tr("cleanFeasts"))) openFeasts();
}

function openFeasts(): void {
  if (feastsOpen) return;
  feastsOpen = true;
  publicFeasts = undefined;
  feastLoadingUntil = now() + 2;
  const request = ++feastRequest;
  void platform.listCleanFeasts().then((rows) => { if (request === feastRequest) publicFeasts = rows; });
}

function feastBoard(L: Lay): void {
  if (!feastsOpen) return;
  const width = Math.min(420, L.lw - 52);
  const open = ui.dialog("feast-board", "", true, () => {
    ui.column("feast-board-body", () => {
      ui.row("feast-board-header", () => {
        ui.id("feast-board-title").style(__l10nStyle("panel-title")).label(tr("cleanFeasts"));
        ui.spacer();
        if (ui.id("close-feast-board").style(__l10nStyle("ctl")).button(tr("localization.close"), {
          content: () => { ui.label("✕", { size: 18 }); },
        })) feastsOpen = false;
      }, { width, align: "center" });
      ui.scrollArea("feast-board-rows", { width, height: Math.min(L.lh * 0.56, 410) }, () => {
        const row = (id: string, title: string, result: { score: number; refusals: number }): void => {
          text(id, `${title} · ${tr("refusals")} ${result.refusals} · ${tr("score")} ${result.score}`, "panel-note", width - 28);
        };
        ui.heading(tr("yourFeasts"));
        const local = platform.records().feasts ?? [];
        if (local.length === 0) text("no-personal-feasts", tr("noFeasts"), "panel-note", width - 28);
        local.forEach((entry, i) => row(`local-feast-${entry.id}`,
          `${i + 1}. ${tr("clothNumber", { n: entry.cloth + 1, total: P.CLOTH_COUNT })}`, entry));
        ui.heading(tr("publicFeasts"));
        if (publicFeasts?.length) publicFeasts.forEach((entry) => row(`public-feast-${entry.id}`, `${entry.rank}. ${entry.name}`, entry));
        else {
          const label = publicFeasts === undefined && now() < feastLoadingUntil ? tr("boardLoading")
            : publicFeasts == null ? tr("boardUnavailable") : tr("noFeasts");
          text("public-feast-status", label, "panel-note", width - 28);
        }
      });
    }, { width, spacing: 8, align: "center" });
  });
  if (!open) feastsOpen = false;
}
function copyInvite(): void {
  const link = platform.inviteLink();
  let ok = false;
  if (link) { try { clipboard.writeText(link); ok = true; } catch { ok = false; } }
  showToast(ok ? tr("starhermit.inviteCopied") : tr("starhermit.inviteLink", { link: link ?? "" }));
}

let rootH = 0;
function drawPage(): void {
  const L = layout();
  const f = frame();
  rootH = L.lh;
  let field: ui.Rect | null = null;
  ui.column("page", () => {
    header(L);
    field = ui.spacer();
    hud(L);
    explorationControl();
    controls(L);
  }, { width: L.lw, height: rootH, align: "center", spacing: 0 });
  // The playfield: the room the page leaves (8 px under the header, 16 px side margins, at most
  // 1200 wide, at least 140 tall), its aspect held between 1.0 and 1.6 and centred, as #game-wrap.
  const r = field as ui.Rect | null;
  if (r) {
    const sc = L.sc;
    const top = r.y + 8 * sc;
    const availW = Math.max(1, Math.min(f.width - 32 * sc, 1200 * sc));
    const availH = Math.max(1, r.height - 8 * sc);
    let w = availW, h = availH;
    if (w / h > 1.6) w = h * 1.6;
    if (w / h < 1.0) h = w;
    const x = (f.width - w) / 2, y = top + (availH - h) / 2;
    render.setRect(x, y, w, h, f.width, f.height);
    fieldRect = { x, y, width: w, height: h };
    gestureInput();
    banner({ x, y, width: w, height: h }, L);
  }
  settingsDialog(L);
  feastBoard(L);
}

// ------------------------------------------------------------------ boot and lifecycle
let lookKey = "";
function applyLook(): void {
  const f = frame();
  const k = f.level;
  if (k === lookKey) return;
  lookKey = k;
  render.applyLook(lookFor(levelSettings(f.level)));
}
onStart(() => {
  showCursor();
  initStyles();
  platform.initPlatform();
  platform.onRecordsMerged(onMerged);
  platform.onSignedOut(() => showToast(tr("starhermit.signedOut")));
  audio.loadSfx();
  reduced = preferences().reducedMotion;
  // An unfinished board from the save resumes where it left off (never posted).
  resumeSavedBoard();
  render.sync(state);
  applyLook();
});
onPreferencesChange((p) => { reduced = p.reducedMotion; });
onSuspend(() => platform.flush());

let frameDt = 0;
let boundRead = false;
onUpdate((dt) => {
  frameDt = dt;
  if (!boundRead) { boundRead = true; readBindings(); }
  applyLook();
});
onRender(__l10nRender(() => {
  drawPage();
  paintBackdrop(render.view);
  render.update(frameDt, reduced);
}));

// localization-runtime:menu
import { installLanguageMenu as __installLanguageMenu } from "./l10n/menu.ts";
__installLanguageMenu(false);
