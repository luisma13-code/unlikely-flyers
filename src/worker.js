// The server side of the game. Cloudflare serves the files in public/ by itself; only other addresses reach this code.
import { DurableObject } from 'cloudflare:workers';
import { Board } from './board.js';
import { challengePage } from './challenge.js';
import page from '../public/index.html';                         // Wrangler hands over .html files as text

// One long-lived object holds the whole leaderboard and its database, and handles one request at a time.
export class Leaderboard extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.board = new Board(ctx.storage.sql);
  }
  // `twists` is true for the game with fun twists. A page from before they existed doesn't send it, and gets the original board.
  // `day` is only there in the daily challenge, which has a board for each day.
  start({ player }) { return this.board.start(player); }
  finish({ player, run, score, twists, gaps, day }) { return this.board.finish(player, String(run), score, twists === true, gaps, day); }
  rename({ player, name, twists, day }) { return this.board.rename(player, name, twists === true, day); }
  show({ player, twists, day }) { return this.board.show(player, twists === true, day); }
}

const ACTIONS = { '/api/start': 'start', '/api/finish': 'finish', '/api/rename': 'rename', '/api/show': 'show' };
const LIMIT = 1000;                                               // bytes in a request; the game sends about 150
const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const DAY = /^\d{4}-\d\d-\d\d$/;

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (/^\/(beat\/|daily\/?$)/i.test(url.pathname)) {
      const html = challengePage(page, url);
      if (!html) return Response.redirect(url.origin + '/', 302);       // a mistyped link still gets you a game
      return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' } });
    }
    if (!Object.hasOwn(ACTIONS, url.pathname)) return new Response('Not found', { status: 404 });
    if (request.method !== 'POST') return new Response('Use POST', { status: 405, headers: { allow: 'POST' } });
    // Browsers won't let another website send this type without permission, which this server never gives.
    if (request.headers.get('content-type') !== 'application/json') return new Response('Send JSON', { status: 415 });
    // Checked before the database is touched, so a flood of requests stops here. The cap is in wrangler.jsonc.
    const { success } = await env.LIMITER.limit({ key: connection(request.headers.get('cf-connecting-ip') ?? '') });
    if (!success) return new Response('Too many requests', { status: 429, headers: { 'retry-after': '60' } });

    const text = await readUpTo(LIMIT, request.body);
    if (text === null) return new Response('Too long', { status: 413 });
    const body = parse(text);
    if (typeof body?.player !== 'string' || !ID.test(body.player) || !isDay(body.day)) return new Response('Bad request', { status: 400 });

    const leaderboard = ctx.exports.Leaderboard.getByName('main');
    return Response.json(await leaderboard[ACTIONS[url.pathname]](body), { headers: { 'cache-control': 'no-store' } });
  }
};

// The part of an internet address that stands for one connection. An IPv4 address is one already. With IPv6, a home gets
// at least 2^64 addresses that share their first four groups, so a script could use a new one for every request.
function connection(ip) {
  if (!ip.includes(':')) return ip;
  const [start, end] = ip.split('::').map(part => part ? part.split(':') : []);
  const groups = end ? [...start, ...Array(8 - start.length - end.length).fill('0'), ...end] : start;      // :: stands for the zeros left out
  return groups.slice(0, 4).join(':');
}

// Every request but the daily challenge's leaves the day out.
function isDay(day) { return day === undefined || (typeof day === 'string' && DAY.test(day)); }
// Counts the bytes as they arrive, since a request doesn't have to say how long it is. Gives null if there are too many.
async function readUpTo(limit, stream) {
  const decoder = new TextDecoder();
  let text = '', size = 0;
  for await (const chunk of stream ?? []) {
    size += chunk.byteLength;
    if (size > limit) return null;                                  // leaving the loop also stops the upload
    text += decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
}
function parse(text) { try { return JSON.parse(text); } catch { return null; } }
