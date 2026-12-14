import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const progress = require('../../js/progress.js');
const host = `http://127.0.0.1:${process.env.STARHERMIT_LOCAL_PLATFORM_PORT}`;
const boardKey = 'clean-feasts';
const clothOne = 'llldrrdlldrr';
const clothFour = 'rrrdlllddurrdl';

async function request(path, { method = 'GET', token, body } = {}) {
  const headers = { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) };
  const response = await fetch(host + path, { method, headers, body: body && JSON.stringify(body), signal: AbortSignal.timeout(6000) });
  assert.ok(response.ok, `${method} ${path} returned ${response.status}`);
  return response.json();
}

function event(socket, type, accepts = () => true) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.removeEventListener(type, receive);
      reject(new Error(`Timed out waiting for ${type}`));
    }, 10000);
    function receive(value) {
      if (!accepts(value)) return;
      clearTimeout(timer);
      socket.removeEventListener(type, receive);
      resolve(value);
    }
    socket.addEventListener(type, receive);
  });
}

const { game } = await request('/local/v1/hello');
assert.match(game, /^[a-zA-Z0-9_-]+$/);
async function submit(player, cloth, route, score, accept) {
  const auth = await request('/local/v1/sign-in', { method: 'POST', body: { player } });
  const session = await request(`/api/v1/games/${game}/sessions/ai`, { method: 'POST', token: auth.token });
  const { ticket } = await request('/api/v1/realtime/connection-tickets', { method: 'POST', token: auth.token });
  const params = new URLSearchParams({ sessionId: session.sessionId, ticket });
  const socket = new WebSocket(host.replace('http:', 'ws:') + '/ws/v1/games?' + params);
  try {
    await event(socket, 'open');
    const ack = event(socket, 'message', entry => JSON.parse(entry.data).data?.type === 'result-ack');
    socket.send(JSON.stringify({ type: 'cmd', data: {
      type: 'result', v: 1, board: boardKey, scores: { [boardKey]: score }, evidence: { cloth, route },
    } }));
    const response = JSON.parse((await ack).data).data;
    assert.deepEqual(response.accepted, accept ? [boardKey] : []);
    if (!accept) assert.equal(response.rejected[boardKey], 'replay-mismatch');
    return auth;
  } finally { socket.close(); }
}

const oneRefusal = progress.cleanFeastRank(1, 450);
const fewerPoints = progress.cleanFeastRank(0, 325);
const morePoints = progress.cleanFeastRank(0, 450);
const alpha = await submit('alpha', 0, 'u' + clothOne, oneRefusal, true);
const beta = await submit('beta', 3, clothFour, fewerPoints, true);
const gamma = await submit('gamma', 0, clothOne, morePoints, true);
await submit('forged', 0, 'l', morePoints, false);
const boards = await request(`/api/v1/games/${game}/leaderboards`, { token: beta.token });
const clean = boards.find(({ key }) => key === boardKey);
assert.ok(clean);
const board = await request(`/api/v1/leaderboards/${clean.id}/entries?page=1&pageSize=10`, { token: beta.token });
assert.deepEqual(board.items.map(({ userId, score, rank }) => [userId, score, rank]), [
  [gamma.userId, morePoints, 1], [beta.userId, fewerPoints, 2], [alpha.userId, oneRefusal, 3],
]);
console.log(JSON.stringify({ board: boardKey, rankings: board.items.map(({ score, rank }) => ({ rank, ...progress.decodeFeastRank(score) })), forgedRejected: true }));
