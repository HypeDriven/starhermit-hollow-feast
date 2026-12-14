'use strict';

const DIRS = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };

function cellAt([x, y]) {
  return y * 4 + x;
}

function initialState(seed, cells, voidPos, cloth = 0, largeCourses = []) {
  const s = {};
  if (seed !== undefined && seed !== null) s.seed = seed;
  s.cells = (cells || []).slice();
  s.voidPos = (voidPos || [0, 0]).slice();
  s.visited = s.cells.reduce((mask, cell, index) =>
    cell.kind === null && cell.order != null ? mask | (1 << index) : mask, 1 << cellAt(s.voidPos));
  s.cloth = cloth;
  if (largeCourses.length) s.largeCourses = largeCourses;
  s.score = 0;
  s.invalidActions = 0;
  s.refusals = { edge: 0, order: 0, trail: 0, dish: 0 };
  if (largeCourses.length) Object.assign(s.refusals, { largeTrail: 0, largeSide: 0 });
  s.tick = 0;
  s.won = false;
  return s;
}

function destination(state, dir) {
  if (!Object.prototype.hasOwnProperty.call(DIRS, dir)) return null;
  const [dx, dy] = DIRS[dir];
  const x = state.voidPos[0] + dx;
  const y = state.voidPos[1] + dy;
  return x < 0 || x > 3 || y < 0 || y > 3 ? null : [x, y];
}

function refusalKind(state, dir) {
  const pos = destination(state, dir);
  if (!pos) return 'edge';
  const cell = state.cells[cellAt(pos)];
  if (cell.kind === 'dish') return 'dish';
  if (cell.kind === 'item') {
    if (cell.order !== countConsumed(state.cells) + 1) return 'order';
    const large = state.largeCourses?.find((course) => course.order === cell.order);
    if (!large) return null;
    if (coverage(state).visited < large.trail) return 'largeTrail';
    return cellAt(pos) === large.entry && dir === large.dir ? null : 'largeSide';
  }
  return cell.order != null ? 'trail' : null;
}

function isLegal(state, dir) {
  return refusalKind(state, dir) === null;
}

function applyAction(prev, dir) {
  const refusal = refusalKind(prev, dir);
  const tick = prev.tick + 1;
  if (prev.won || refusal) {
    const refusals = refusal ? { ...prev.refusals, [refusal]: prev.refusals[refusal] + 1 } : prev.refusals;
    return { ...prev, tick, invalidActions: prev.invalidActions + 1, refusals };
  }
  let voidPos = destination(prev, dir);
  const index = cellAt(voidPos);
  const cell = prev.cells[index];
  let visited = prev.visited | (1 << index);
  if (cell.kind !== 'item') return { ...prev, voidPos, visited, tick };
  const cells = prev.cells.map((part, i) => {
    if (part.kind !== 'item' || part.order !== cell.order) return part;
    visited |= 1 << i;
    return { kind: null, order: part.order };
  });
  if (prev.largeCourses?.some((course) => course.order === cell.order)) {
    const [dx, dy] = DIRS[dir];
    let x = voidPos[0] + dx;
    let y = voidPos[1] + dy;
    while (x >= 0 && x < 4 && y >= 0 && y < 4 && prev.cells[cellAt([x, y])].order === cell.order) {
      voidPos = [x, y];
      x += dx;
      y += dy;
    }
  }
  const score = prev.score + 10 + countConsumed(prev.cells) * 5;
  return { ...prev, cells, voidPos, visited, score, tick, won: !cells.some((c) => c.kind === 'item') };
}

/** After the feast, the void can cross its trail without changing the recorded win. */
function explore(state, dir) {
  const voidPos = destination(state, dir);
  if (!state.won || !voidPos) return state;
  const index = cellAt(voidPos);
  if (state.cells[index].kind !== null) return state;
  return { ...state, voidPos, visited: state.visited | (1 << index) };
}

function coverage(state) {
  let visited = 0;
  let total = 0;
  state.cells.forEach((cell, index) => {
    if (cell.kind === 'dish') return;
    total++;
    if (state.visited & (1 << index)) visited++;
  });
  return { visited, total };
}

// Total items consumed so far: cells that held an item (order != null)
// whose kind has been cleared.
function countConsumed(cells) {
  return new Set(cells.filter((c) => !c.kind && c.order != null).map((c) => c.order)).size;
}

const api = { initialState, isLegal, applyAction, refusalKind, explore, coverage };
// CommonJS for the node tests; a global for the engine client (loadClassic).
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else globalThis.HFRules = api;
