'use strict';

/*
 * Hollow Feast save document and round bookkeeping (pure: no engine, no DOM).
 *
 * The save is one JSON document { v: 1, records } — the browser build's
 * js/platform.js shape, so the browser build's cloud save (the JS SDK's
 * save.json in the game:<slug> slot) reads unchanged:
 *   records.best        { score, refusals, ticks, when } — the best finished board
 *                        (score, then fewer refusals, then fewer ticks)
 *   records.wins        finished boards
 *   records.cleanWins   finished boards without a refusal
 *   records.inProgress  the unfinished board ({ tick, score, invalidActions, won,
 *                        cells, voidPos }), resumed at the next start
 * Loaded as a classic script by the engine client (native/classic.ts) and
 * required by the node tests.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HFProgress = factory();
})(globalThis, function () {
  // Zero is open cloth and -1 is a fixed dish. Cloth zero is the published layout.
  var CLOTHS = [
    { start: [3, 0], order: [
      3, 2, 1, 0,
      4, 5, 6, 0,
      9, 8, 7, 0,
      10, 11, 12, 0,
    ] },
    { start: [0, 0], order: [
      0, 0, 1, 2,
      -1, -1, 4, 3,
      11, 12, 5, 6,
      10, 9, 8, 7,
    ] },
    { start: [3, 3], order: [
      12, 11, 10, -1,
      7, 8, 9, -1,
      6, 3, 2, -1,
      5, 4, 1, 0,
    ] },
    { start: [0, 0], order: [
      0, 1, 2, 3,
      7, 6, 5, 4,
      0, 0, 8, 8,
      0, 10, 10, 9,
    ], largeCourses: [
      { order: 8, entry: 10, dir: 'right', trail: 11 },
      { order: 10, entry: 14, dir: 'left', trail: 14 },
    ] },
  ];

  function num(v) { return typeof v === 'number' && isFinite(v) ? Math.max(0, Math.floor(v)) : 0; }

  function sanitizeBest(best) {
    return best && typeof best === 'object' && typeof best.score === 'number'
      ? { score: num(best.score), refusals: num(best.refusals), ticks: num(best.ticks), when: num(best.when) }
      : null;
  }

  const FEAST_LIMIT = 20;
  const MAX_FEAST_MOVES = 8192;
  const FEAST_SCORE_UNIT = 1024;
  const MOVES = { l: 'left', r: 'right', u: 'up', d: 'down' };

  function orderedFeasts(entries) {
    const unique = new Map();
    for (const entry of entries) {
      if (!entry || typeof entry.id !== 'string' || !/^[a-zA-Z0-9-]{1,64}$/.test(entry.id)
          || !Number.isInteger(entry.cloth) || !CLOTHS[entry.cloth]
          || !Number.isSafeInteger(entry.refusals) || entry.refusals < 0
          || !Number.isInteger(entry.score) || entry.score < 1 || entry.score >= FEAST_SCORE_UNIT) continue;
      unique.set(entry.id, { id: entry.id, cloth: entry.cloth, score: entry.score, refusals: entry.refusals });
    }
    return [...unique.values()].sort((a, b) => a.refusals - b.refusals || b.score - a.score || a.id.localeCompare(b.id)).slice(0, FEAST_LIMIT);
  }

  function feastRoute(route) {
    return typeof route === 'string' && route.length <= MAX_FEAST_MOVES && /^[lrud]*$/.test(route) ? route : null;
  }

  function replayFeast(rules, cloth, route) {
    if (!Number.isInteger(cloth) || !CLOTHS[cloth] || !feastRoute(route)) return null;
    let state = freshState(rules, cloth);
    for (const move of route) {
      if (state.won) return null;
      state = rules.applyAction(state, MOVES[move]);
    }
    return state.won ? state : null;
  }

  function cleanFeastRank(refusals, score) {
    if (!Number.isInteger(refusals) || refusals < 0 || refusals > MAX_FEAST_MOVES
        || !Number.isInteger(score) || score < 1 || score >= FEAST_SCORE_UNIT) return null;
    return (MAX_FEAST_MOVES - refusals) * FEAST_SCORE_UNIT + score;
  }

  function decodeFeastRank(rank) {
    if (!Number.isInteger(rank) || rank < 0) return null;
    const refusals = MAX_FEAST_MOVES - Math.floor(rank / FEAST_SCORE_UNIT);
    const score = rank % FEAST_SCORE_UNIT;
    return cleanFeastRank(refusals, score) === null ? null : { refusals, score };
  }

  function sanitizeRecords(rec) {
    var r = rec && typeof rec === 'object' ? rec : {};
    var ip = r.inProgress && typeof r.inProgress === 'object' && Array.isArray(r.inProgress.cells) && r.inProgress.cells.length === 16
      ? r.inProgress
      : null;
    var result = { best: sanitizeBest(r.best), wins: num(r.wins), cleanWins: num(r.cleanWins), inProgress: ip };
    if (Array.isArray(r.feasts)) {
      const entries = orderedFeasts(r.feasts);
      if (entries.length) result.feasts = entries;
    }
    for (var i = 1; i < CLOTHS.length; i++) {
      var alternate = sanitizeBest(r.clothBests && r.clothBests[i]);
      if (alternate) (result.clothBests || (result.clothBests = {}))[i] = alternate;
    }
    return result;
  }

  function emptyRecords() { return sanitizeRecords(null); }

  /** The better of two best lines by the §4 tie-breaks (score, fewer refusals, fewer ticks). */
  function better(a, b) {
    if (!a) return b || null;
    if (!b) return a;
    if (b.score !== a.score) return b.score > a.score ? b : a;
    if (b.refusals !== a.refusals) return b.refusals < a.refusals ? b : a;
    if (b.ticks !== a.ticks) return b.ticks < a.ticks ? b : a;
    return a;
  }

  /** Two devices' records: the better best line, the larger counters, and the
   * local unfinished board (else the remote one). */
  function mergeRecords(remote, local) {
    var a = sanitizeRecords(remote), b = sanitizeRecords(local);
    var merged = {
      best: better(a.best, b.best),
      wins: Math.max(a.wins, b.wins),
      cleanWins: Math.max(a.cleanWins, b.cleanWins),
      inProgress: b.inProgress || a.inProgress,
    };
    const entries = orderedFeasts([...(a.feasts ?? []), ...(b.feasts ?? [])]);
    if (entries.length) merged.feasts = entries;
    for (var i = 1; i < CLOTHS.length; i++) {
      var alternate = better(bestFor(a, i), bestFor(b, i));
      if (alternate) (merged.clothBests || (merged.clothBests = {}))[i] = alternate;
    }
    return merged;
  }

  /** A save's data as the document, or null when it is not one. */
  function docFromSave(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    return { v: 1, records: sanitizeRecords(data.records) };
  }

  /** The browser build's cloud save text (its save.json), or null. */
  function fromBrowserSave(text) {
    var raw = null;
    try { raw = typeof text === 'string' ? JSON.parse(text) : null; } catch (e) { raw = null; }
    return docFromSave(raw);
  }

  function mergeDocs(a, b) {
    var da = docFromSave(a), db = docFromSave(b);
    return { v: 1, records: mergeRecords(db ? db.records : null, da ? da.records : null) };
  }

  function sameRecords(a, b) { return JSON.stringify(sanitizeRecords(a)) === JSON.stringify(sanitizeRecords(b)); }

  // -- rounds ------------------------------------------------------------------------------
  function freshState(rules, cloth = 0) {
    var layout = CLOTHS[cloth];
    var cells = layout.order.map(function (order) {
      return order > 0 ? { kind: 'item', order: order } : { kind: order < 0 ? 'dish' : null, order: null };
    });
    return rules.initialState(null, cells, layout.start, cloth, layout.largeCourses);
  }

  /** The unfinished board kept in the save. */
  function progressSummary(s, route) {
    return { cloth: s.cloth, tick: s.tick, score: s.score, invalidActions: s.invalidActions, refusals: s.refusals, won: !!s.won, cells: s.cells, voidPos: s.voidPos, visited: s.visited,
      ...(feastRoute(route) !== null && route.length === s.tick ? { route } : {}) };
  }

  /** A saved unfinished board as a rules state, or null (finished, empty or malformed). */
  function reviveState(rules, summary) {
    try {
      if (!summary || summary.won) return null;
      if (!Array.isArray(summary.cells) || summary.cells.length !== 16) return null;
      var cloth = summary.cloth == null ? 0 : summary.cloth;
      if (!Number.isInteger(cloth) || !CLOTHS[cloth]) return null;
      var layout = CLOTHS[cloth];
      var cells = summary.cells.map(function (c, index) {
        var order = layout.order[index];
        if (!c || typeof c !== 'object' || c.order !== (order > 0 ? order : null)) throw new Error('bad cell');
        if (order < 0 && c.kind !== 'dish') throw new Error('bad dish');
        if (order === 0 && c.kind !== null) throw new Error('bad empty cell');
        if (order > 0 && c.kind !== null && c.kind !== 'item') throw new Error('bad course');
        return { kind: c.kind, order: c.order };
      });
      if (!cells.some(function (c) { return c.kind === 'item'; })) return null;
      for (const course of layout.largeCourses || []) {
        const parts = cells.filter((cell) => cell.order === course.order);
        if (parts.some((cell) => cell.kind !== parts[0].kind)) return null;
      }
      var vp = summary.voidPos;
      if (!Array.isArray(vp) || vp.length !== 2 || !vp.every(function (coord) { return Number.isInteger(coord) && coord >= 0 && coord < 4; })) return null;
      if (cells[vp[1] * 4 + vp[0]].kind !== null) return null;
      var s = rules.initialState(null, cells, vp, cloth, layout.largeCourses);
      var visited = Number.isInteger(summary.visited) ? summary.visited : 0;
      var open = cells.reduce(function (mask, cell, index) {
        return cell.kind === null ? mask | (1 << index) : mask;
      }, 0);
      s.visited |= (visited & open) | (1 << (layout.start[1] * 4 + layout.start[0]));
      s.score = num(summary.score);
      s.invalidActions = num(summary.invalidActions);
      s.tick = num(summary.tick);
      var counts = summary.refusals || {};
      for (var key of Object.keys(s.refusals)) s.refusals[key] = num(counts[key]);
      if (Object.values(s.refusals).reduce(function (a, b) { return a + b; }, 0) > s.invalidActions) {
        return null;
      }
      return s;
    } catch (e) { return null; }
  }

  /** Records a finished board (wins, clean wins, the best line); clears the unfinished board. */
  function recordWin(records, finalState, now) {
    records.wins = (records.wins || 0) + 1;
    if (finalState.invalidActions === 0) records.cleanWins = (records.cleanWins || 0) + 1;
    var candidate = { score: finalState.score, refusals: finalState.invalidActions, ticks: finalState.tick, when: num(now) };
    var best = better(bestFor(records, finalState.cloth), candidate);
    if (!finalState.cloth) records.best = best;
    else (records.clothBests || (records.clothBests = {}))[finalState.cloth] = best;
    records.inProgress = null;
    return records;
  }

  function recordFeast(records, finalState, id) {
    const { cloth, score, invalidActions: refusals } = finalState;
    records.feasts = orderedFeasts([...(records.feasts ?? []), { id, cloth, score, refusals }]);
  }

  /** The HUD's Best cell: "score · refusals R · ticks T", or an em dash. */
  function bestLine(best) { return best ? best.score + ' · ' + best.refusals + 'R · ' + best.ticks + 'T' : '—'; }
  function bestFor(records, cloth) { return cloth ? records.clothBests && records.clothBests[cloth] || null : records.best; }

  /** Morsels eaten so far. */
  function eaten(s) { return new Set(s.cells.filter((c) => !c.kind && c.order != null).map((c) => c.order)).size; }
  function courseCount(s) { return new Set(s.cells.map((cell) => cell.order).filter((order) => order != null)).size; }

  return {
    CLOTH_COUNT: CLOTHS.length,
    sanitizeRecords: sanitizeRecords, emptyRecords: emptyRecords, mergeRecords: mergeRecords, mergeDocs: mergeDocs,
    docFromSave: docFromSave, fromBrowserSave: fromBrowserSave, sameRecords: sameRecords,
    freshState: freshState, progressSummary: progressSummary, reviveState: reviveState, recordWin: recordWin,
    bestLine: bestLine, bestFor: bestFor, eaten: eaten, courseCount: courseCount,
    recordFeast, cleanFeastRank, decodeFeastRank, replayFeast, feastRoute,
  };
});
