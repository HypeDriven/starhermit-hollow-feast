/**
 * Hollow Feast — save document and round bookkeeping tests (js/progress.js):
 * the browser build's cloud save (its save.json) read as the engine save,
 * sanitizing, two devices' merge, wins and the best line's tie-breaks, and
 * the unfinished board's round trip.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const R = require('../rules.js');
const P = require('../js/progress.js');
const SOLUTION = ['left', 'left', 'left', 'down', 'right', 'right', 'down', 'left', 'left', 'down', 'right', 'right'];

test('coverage survives a save, and older saves recover the visible trail and starting cell', () => {
  const before = ['down', 'up', 'left'].reduce(R.applyAction, P.freshState(R));
  const summary = plain(P.progressSummary(before));
  assert.equal(R.coverage(P.reviveState(R, summary)).visited, 3);
  delete summary.visited;
  assert.equal(R.coverage(P.reviveState(R, summary)).visited, 2);
});
const plain = (v) => JSON.parse(JSON.stringify(v));

test('the browser build\'s cloud save text reads as the save document', () => {
  // As js/platform.js saved it through the JS SDK's saveJSON (save.json in the zip slot).
  const text = JSON.stringify({ v: 1, records: { best: { score: 450, refusals: 0, ticks: 12, when: 1760000000000 }, wins: 3, cleanWins: 2, inProgress: null } });
  const doc = P.fromBrowserSave(text);
  assert.deepEqual(plain(doc), { v: 1, records: { best: { score: 450, refusals: 0, ticks: 12, when: 1760000000000 }, wins: 3, cleanWins: 2, inProgress: null } });
  assert.equal(P.fromBrowserSave('not json'), null);
  assert.equal(P.fromBrowserSave(null), null);
  assert.equal(P.docFromSave([1, 2]), null);
});

test('sanitizing drops malformed fields', () => {
  const r = P.sanitizeRecords({ best: { score: 'x' }, wins: -4, cleanWins: 2.7, inProgress: { cells: [1, 2] } });
  assert.deepEqual(plain(r), { best: null, wins: 0, cleanWins: 2, inProgress: null });
});

test('two devices merge: better best by score, refusals, ticks; larger counters; local board', () => {
  const remote = { v: 1, records: { best: { score: 450, refusals: 1, ticks: 13, when: 1 }, wins: 5, cleanWins: 1, inProgress: null } };
  const local = { v: 1, records: { best: { score: 450, refusals: 0, ticks: 12, when: 2 }, wins: 2, cleanWins: 2, inProgress: P.progressSummary(P.freshState(R)) } };
  const m = P.mergeDocs(local, remote);
  assert.equal(m.records.best.refusals, 0);
  assert.equal(m.records.wins, 5);
  assert.equal(m.records.cleanWins, 2);
  assert.ok(m.records.inProgress);
});

test('a finished board records a win, the best line and clears the unfinished board', () => {
  let s = R.applyAction(P.freshState(R), 'up'); // one refusal
  for (const d of SOLUTION) s = R.applyAction(s, d);
  assert.equal(s.won, true);
  const rec = P.emptyRecords();
  rec.inProgress = { cells: [] };
  P.recordWin(rec, s, 5);
  assert.deepEqual(plain(rec.best), { score: 450, refusals: 1, ticks: 13, when: 5 });
  assert.equal(rec.wins, 1);
  assert.equal(rec.cleanWins, 0);
  assert.equal(rec.inProgress, null);
  assert.equal(P.bestLine(rec.best), '450 · 1R · 13T');
  let clean = P.freshState(R);
  for (const d of SOLUTION) clean = R.applyAction(clean, d);
  P.recordWin(rec, clean, 6);
  assert.equal(rec.best.refusals, 0, 'fewer refusals win the tie');
  assert.equal(rec.cleanWins, 1);
  assert.equal(P.bestLine(null), '—');
});

test('the unfinished board survives the save round trip', () => {
  let s = P.freshState(R);
  for (const d of SOLUTION.slice(0, 5)) s = R.applyAction(s, d);
  const back = P.reviveState(R, plain(P.progressSummary(s)));
  assert.deepEqual(plain(back), plain(s));
  assert.equal(P.eaten(back), 5);
  assert.equal(P.reviveState(R, { won: true, cells: s.cells }), null);
  assert.equal(P.reviveState(R, { cells: [] }), null);
});

test('the two authored cloths preserve fixed dishes, distinct solves and separate best lines', () => {
  const paths = [
    ['right', 'right', 'right', 'down', 'left', 'down', 'right', 'down', 'left', 'left', 'left', 'up', 'right'],
    ['left', 'up', 'left', 'down', 'left', 'up', 'up', 'right', 'right', 'up', 'left', 'left'],
  ];
  const records = P.emptyRecords();
  for (const [i, path] of paths.entries()) {
    const cloth = i + 1;
    let s = P.freshState(R, cloth);
    assert.equal(s.cells.filter((c) => c.kind === 'dish').length, cloth + 1);
    const direction = cloth === 1 ? 'down' : 'up';
    assert.equal(R.refusalKind(s, direction), 'dish');
    s = R.applyAction(s, direction);
    assert.equal(s.refusals.dish, 1);
    assert.deepEqual(P.reviveState(R, plain(P.progressSummary(s))), s);
    for (const dir of path) {
      assert.ok(R.isLegal(s, dir), `cloth ${cloth} at ${s.voidPos} toward ${dir}`);
      s = R.applyAction(s, dir);
    }
    assert.equal(s.won, true);
    assert.equal(s.score, 450);
    P.recordWin(records, s, 5);
  }
  const merged = P.mergeDocs({ v: 1, records }, { v: 1, records: P.emptyRecords() });
  assert.equal(merged.records.best, null);
  assert.equal(P.bestFor(merged.records, 1).ticks, 14);
  assert.equal(P.bestFor(merged.records, 2).ticks, 13);
});

test('a legacy save restores its eaten trail and keeps old refusal totals unclassified', () => {
  let s = P.freshState(R);
  for (const dir of ['up', 'down', 'left', 'up', 'left', 'left']) s = R.applyAction(s, dir);
  const before = plain(P.progressSummary(s));
  delete before.refusals;
  delete before.cloth;
  const restored = P.reviveState(R, before);
  assert.equal(restored.invalidActions, 2);
  assert.equal(restored.cloth, 0);
  assert.equal(P.eaten(restored), 2);
  assert.equal(R.refusalKind(restored, 'right'), 'trail');
  assert.deepEqual(Object.values(restored.refusals), [0, 0, 0, 0]);
});
