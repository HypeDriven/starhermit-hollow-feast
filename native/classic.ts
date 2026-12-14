// The game's pure scripts, shared with the node tests: the rules (rules.js,
// unchanged from the browser build), the save document and round bookkeeping
// (js/progress.js), evaluated as classic scripts that leave their API on globalThis.
import { loadClassic } from "starhermit:script";

for (const f of ["rules.js", "js/progress.js"]) loadClassic(f);

export type Dir = "left" | "right" | "up" | "down";
export type Refusal = "edge" | "order" | "trail" | "dish" | "largeTrail" | "largeSide";
export interface LargeCourse { order: number; entry: number; dir: Dir; trail: number }
export interface Cell { kind: "item" | "dish" | null; order: number | null }
export interface State {
  seed?: number; cells: Cell[]; voidPos: [number, number]; cloth: number; score: number; invalidActions: number;
  refusals: Partial<Record<Refusal, number>>; tick: number; won: boolean; visited: number; largeCourses?: readonly LargeCourse[];
}
export interface Best { score: number; refusals: number; ticks: number; when: number }
export interface FeastRank { score: number; refusals: number }
export interface FeastEntry extends FeastRank { id: string; cloth: number }
export interface Records { best: Best | null; clothBests?: Record<number, Best>; feasts?: FeastEntry[]; wins: number; cleanWins: number; inProgress: unknown }
export interface Doc { v: 1; records: Records }

interface RulesApi {
  initialState(seed: number | null, cells: Cell[], voidPos: [number, number], cloth?: number, largeCourses?: readonly LargeCourse[]): State;
  isLegal(s: State, dir: Dir): boolean;
  applyAction(s: State, dir: Dir): State;
  refusalKind(s: State, dir: Dir): Refusal | null;
  explore(s: State, dir: Dir): State;
  coverage(s: State): { visited: number; total: number };
}
interface ProgressApi {
  CLOTH_COUNT: number;
  emptyRecords(): Records;
  sanitizeRecords(r: unknown): Records;
  mergeDocs(a: unknown, b: unknown): Doc;
  docFromSave(data: unknown): Doc | null;
  fromBrowserSave(text: string | null): Doc | null;
  sameRecords(a: unknown, b: unknown): boolean;
  freshState(rules: RulesApi, cloth?: number): State;
  progressSummary(s: State, route?: string | null): unknown;
  reviveState(rules: RulesApi, summary: unknown): State | null;
  recordWin(records: Records, s: State, now: number): Records;
  bestLine(best: Best | null): string;
  bestFor(records: Records, cloth: number): Best | null;
  eaten(s: State): number;
  courseCount(s: State): number;
  feastRoute(route: unknown): string | null;
  recordFeast(records: Records, s: State, id: string): void;
  cleanFeastRank(refusals: number, score: number): number | null;
  decodeFeastRank(rank: number): FeastRank | null;
}
const g = globalThis as unknown as { HFRules: RulesApi; HFProgress: ProgressApi };
export const Rules = g.HFRules;
export const Progress = g.HFProgress;
