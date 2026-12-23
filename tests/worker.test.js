// Run with: node --test
// Sends real requests to src/worker.js, with a small stand-in for the part of Cloudflare it needs.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { registerHooks } = require('node:module');
const { DatabaseSync } = require('node:sqlite');

registerHooks({
  // Wrangler gives .html files to the code as text, so do the same here.
  load: (address, context, next) => address.endsWith('.html')
    ? { format: 'module', source: `export default ${JSON.stringify(readFileSync(new URL(address), 'utf8'))}`, shortCircuit: true } : next(address, context),
  resolve: (name, context, next) => name === 'cloudflare:workers'
    ? { url: 'data:text/javascript,export class DurableObject {}', shortCircuit: true } : next(name, context)
});

const ANA = '11111111-1111-4111-8111-111111111111';

async function newServer() {
  const { default: worker, Leaderboard } = await import('../src/worker.js');
  const db = new DatabaseSync(':memory:');
  const sql = { exec(query, ...values) { const rows = db.prepare(query).all(...values); return { toArray: () => rows }; } };
  const leaderboard = new Leaderboard({ storage: { sql } }, {});
  const ctx = { exports: { Leaderboard: { getByName: () => leaderboard } } };
  return (action, body, { method = 'POST', type = 'application/json' } = {}) => worker.fetch(new Request('https://game.test' + action, {
    method, headers: { 'content-type': type }, body: method === 'GET' ? undefined : body, duplex: 'half'
  }), {}, ctx);
}

test('a player can join, start a run and finish it', async () => {
  const send = await newServer();
  const ask = async (action, more) => (await send('/api/' + action, JSON.stringify({ player: ANA, ...more }))).json();
  assert.equal((await ask('rename', { name: 'Ana' })).you.name, 'Ana');
  const { run } = await ask('start');
  const news = await ask('finish', { run, score: 1 });
  assert.equal(news.counted, true);
  assert.deepEqual(news.rows, [{ rank: 1, name: 'Ana', score: 1, you: true }]);
  assert.equal((await ask('show')).total, 1);
  assert.equal((await ask('show', { twists: true })).total, 0, 'the twists have their own board');
});

test('a challenge link gets the game, with the score in its preview', async () => {
  const send = await newServer(), open = path => send(path, null, { method: 'GET' });
  const reply = await open('/beat/14/walrus'), html = await reply.text();
  assert.match(reply.headers.get('content-type'), /text\/html/);
  assert.match(html, /og:title" content="Can you beat 14\?"/);
  assert.match(html, /og:description" content="A walrus scored 14 with fun twists/);
  assert.match(html, /og:url" content="https:\/\/game\.test\/beat\/14\/walrus"/);
  assert.match(html, /<canvas id="c"/);
  assert.match(await (await open('/beat/3/elephant/original')).text(), /An elephant scored 3 in the original game/);
});

test('the daily link gets the game with its own preview', async () => {
  const send = await newServer();
  for (const path of ['/daily', '/Daily/']) {
    const html = await (await send(path, null, { method: 'GET' })).text();
    assert.match(html, /og:title" content="Can you beat the daily challenge\?"/);
    assert.match(html, /og:url" content="https:\/\/game\.test\/daily"/);
    assert.match(html, /<canvas id="c"/);
  }
  assert.equal((await send('/dailyish', null, { method: 'GET' })).status, 404);
});

test('a daily score goes to its own board, and an odd day is refused', async () => {
  const send = await newServer(), day = new Date().toISOString().slice(0, 10);
  const ask = (action, more) => send('/api/' + action, JSON.stringify({ player: ANA, twists: true, ...more }));
  await ask('rename', { name: 'Ana', day });
  const { run } = await (await ask('start')).json();
  assert.equal((await (await ask('finish', { run, score: 1, day })).json()).counted, true);
  assert.equal((await (await ask('show', { day })).json()).total, 1);
  assert.equal((await (await ask('show')).json()).total, 0);
  for (const odd of ['', 'today', '2026-1-1', 20261223, null, [day]]) assert.equal((await ask('show', { day: odd })).status, 400, JSON.stringify(odd));
});

test('a challenge link still works with capitals or a slash at the end', async () => {
  const send = await newServer();
  for (const path of ['/beat/14/walrus/', '/Beat/14/Walrus']) {
    assert.match(await (await send(path, null, { method: 'GET' })).text(), /og:url" content="https:\/\/game\.test\/beat\/14\/walrus"/, path);
  }
});

test('a broken challenge link goes to the normal game', async () => {
  const send = await newServer();
  for (const path of ['/beat/', '/beat/0/walrus', '/beat/12345/pig', '/beat/5/cat', '/beat/5/constructor', '/beat/5/pig/other', '/beat/5/%22%3E%3Cscript%3E']) {
    const reply = await send(path, null, { method: 'GET' });
    assert.equal(reply.status, 302, path);
    assert.equal(reply.headers.get('location'), 'https://game.test/');
  }
});

test('only the four actions exist, and only as JSON sent with POST', async () => {
  const send = await newServer(), body = JSON.stringify({ player: ANA });
  assert.equal((await send('/api/other', body)).status, 404);
  assert.equal((await send('/api/constructor', body)).status, 404);
  assert.equal((await send('/api/show', body, { method: 'GET' })).status, 405);
  assert.equal((await send('/api/show', body, { type: 'text/plain' })).status, 415);
});

test('a player id must be text in the right format', async () => {
  const send = await newServer();
  for (const player of [[ANA], { id: ANA }, ANA + 'x', '', 7, null, undefined]) {
    assert.equal((await send('/api/show', JSON.stringify({ player }))).status, 400, JSON.stringify(player));
  }
  for (const body of ['null', 'not json', '']) assert.equal((await send('/api/show', body)).status, 400, body);
});

test('a long request is refused, even if it hides its size', async () => {
  const send = await newServer(), long = JSON.stringify({ player: ANA, name: 'x'.repeat(5000) });
  assert.equal((await send('/api/rename', long)).status, 413);
  let sent = 0;
  const endless = new ReadableStream({ pull(controller) { sent += 500; controller.enqueue(new Uint8Array(500).fill(120)); } });
  assert.equal((await send('/api/rename', endless)).status, 413);
  assert.ok(sent < 5000, 'the server should stop reading early');
});

test('a name in any language arrives whole, even when it is split between two packets', async () => {
  const send = await newServer();
  const bytes = new TextEncoder().encode(JSON.stringify({ player: ANA, name: 'Мария' }));
  const cut = bytes.indexOf(0xd0) + 1;
  const parts = new ReadableStream({ start(c) { c.enqueue(bytes.slice(0, cut)); c.enqueue(bytes.slice(cut)); c.close(); } });
  assert.equal((await (await send('/api/rename', parts)).json()).you.name, 'Мария');
});
