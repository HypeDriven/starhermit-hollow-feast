// BOARDS:BEGIN — JSON, read by tools/leaderboards.mjs to create the boards.
var BOARDS = {
  "fastest-clear": { "name": "Fastest clear", "scoreType": "time-ms", "sortDirection": "asc", "minScore": 300, "maxScore": 3600000 },
  "clean-feasts": { "name": "Clean feasts", "scoreType": "integer", "sortDirection": "desc", "minScore": 1, "maxScore": 8389631 }
};
// BOARDS:END

function valid(board, v) {
  if (typeof v !== 'number' || !isFinite(v)) return false;
  if (board.scoreType !== 'decimal' && Math.floor(v) !== v) return false;
  if (board.scoreType === 'time-ms' && v < 0) return false;
  if (board.minScore != null && v < board.minScore) return false;
  if (board.maxScore != null && v > board.maxScore) return false;
  return true;
}

globalThis.game = {
  tickRateHz: 0,

  createSession: function (ctx) {
    return { ok: true, sessionState: { startedAt: ctx.now, summary: { status: 'active' } } };
  },

  onPlayerMessage: function (ctx) {
    var data = ctx.message.data || {};
    if (data.type !== 'result' || !data.scores || typeof data.scores !== 'object') {
      return { ok: false, error: 'Unknown command' };
    }
    var state = ctx.sessionState || {};
    if (state.summary && state.summary.status === 'finished') return { ok: false, error: 'Result already submitted' };
    var from = ctx.message.from;
    var scores = {}, accepted = [], rejected = {}, n = 0;
    for (var key in BOARDS) {
      if (!Object.prototype.hasOwnProperty.call(BOARDS, key)) continue;
      if (!Object.prototype.hasOwnProperty.call(data.scores, key) || n >= 16) continue;
      var v = data.scores[key];
      if (!valid(BOARDS[key], v)) continue;
      if (key === 'clean-feasts') {
        var evidence = data.evidence || {};
        var run = globalThis.HFProgress.replayFeast(globalThis.HFRules, evidence.cloth, evidence.route);
        if (!run || globalThis.HFProgress.cleanFeastRank(run.invalidActions, run.score) !== v) {
          rejected[key] = 'replay-mismatch';
          continue;
        }
      }
      scores[key] = {}; scores[key][from] = v; accepted.push(key); n++;
    }
    state.summary = { status: 'finished' };
    return {
      ok: true,
      sessionState: state,
      scores: scores,
      broadcast: [{ to: [from], data: { type: 'result-ack', accepted: accepted, rejected: rejected } }],
      result: { kind: 'finished', reason: 'result' }
    };
  },

  onTick: function () { return { ok: true }; }
};
