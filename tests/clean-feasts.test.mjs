import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const require = createRequire(import.meta.url);
const rules = require('../rules.js');
const progress = require('../js/progress.js');
const firstCloth = 'llldrrdlldrr';
const fourthCloth = 'rrrdlllddurrdl';

test('finished feasts are saved and ranked by refusals before score', () => {
  const local = progress.emptyRecords();
  const remote = progress.emptyRecords();
  const clean = progress.replayFeast(rules, 0, firstCloth);
  const onceRefused = progress.replayFeast(rules, 0, 'u' + firstCloth);
  const smallerClean = progress.replayFeast(rules, 3, fourthCloth);
  assert.equal(smallerClean.score, 325);
  progress.recordFeast(local, onceRefused, 'one-refusal');
  progress.recordFeast(local, clean, 'first-clean');
  progress.recordFeast(remote, smallerClean, 'fourth-clean');
  progress.recordFeast(remote, clean, 'first-clean');
  const merged = progress.mergeDocs({ records: local }, { records: remote });
  const saved = progress.fromBrowserSave(JSON.stringify(merged));
  assert.deepEqual(saved.records.feasts.map(entry => entry.id), ['first-clean', 'fourth-clean', 'one-refusal']);
  const scores = saved.records.feasts.map(({ refusals, score }) => progress.cleanFeastRank(refusals, score));
  assert.ok(scores[0] > scores[1] && scores[1] > scores[2]);
  for (const { refusals, score } of saved.records.feasts) {
    assert.deepEqual(progress.decodeFeastRank(progress.cleanFeastRank(refusals, score)), { refusals, score });
  }
  assert.equal(progress.progressSummary(rules.applyAction(progress.freshState(rules), 'left'), 'l').route, 'l');
});

test('server reconstructs finished cloths and refuses mismatched or incomplete claims', () => {
  const ctx = {};
  runInNewContext(readFileSync(new URL('../score-script.js', import.meta.url), 'utf8'), ctx);
  const score = progress.cleanFeastRank(1, 450);
  const reply = (cloth, route, claim = score) => JSON.parse(JSON.stringify(ctx.game.onPlayerMessage({
    sessionState: { summary: { status: 'active' } }, message: {
      from: 'pilot', data: { type: 'result', scores: { 'clean-feasts': claim, 'fastest-clear': 400 }, evidence: { cloth, route } },
    },
  })));
  const valid = reply(0, 'u' + firstCloth);
  assert.equal(valid.scores['clean-feasts'].pilot, score);
  assert.equal(valid.scores['fastest-clear'].pilot, 400);
  for (const [cloth, route, claim] of [[0, firstCloth, score], [0, 'l', score], [4, firstCloth, score], [0,'u' + firstCloth + 'u',score]]) {
    const invalid = reply(cloth, route, claim);
    assert.equal(invalid.scores['clean-feasts'], undefined);
    assert.equal(invalid.broadcast[0].data.rejected['clean-feasts'], 'replay-mismatch');
  }
  assert.equal(reply(3, fourthCloth, progress.cleanFeastRank(0, 325)).scores['clean-feasts'].pilot,
    progress.cleanFeastRank(0, 325));
});
