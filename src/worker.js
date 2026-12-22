// The server side of the game. Cloudflare serves the files in public/ by itself; only other addresses reach this code.
import { DurableObject } from 'cloudflare:workers';
import { Board } from './board.js';

// One long-lived object holds the whole leaderboard and its database, and handles one request at a time.
export class Leaderboard extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.board = new Board(ctx.storage.sql);
  }
  start({ player }) { return this.board.start(player); }
  finish({ player, run, score }) { return this.board.finish(player, String(run), score); }
  rename({ player, name }) { return this.board.rename(player, name); }
  show({ player }) { return this.board.show(player); }
}

const ACTIONS = { '/api/start': 'start', '/api/finish': 'finish', '/api/rename': 'rename', '/api/show': 'show' };
const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (!Object.hasOwn(ACTIONS, url.pathname)) return new Response('Not found', { status: 404 });
    if (request.method !== 'POST') return new Response('Use POST', { status: 405, headers: { allow: 'POST' } });
    // Browsers won't let another website send this type without permission, which this server never gives.
    if (request.headers.get('content-type') !== 'application/json') return new Response('Send JSON', { status: 415 });
    if (!(Number(request.headers.get('content-length')) <= 1000)) return new Response('Too long', { status: 413 });

    const body = await request.json().catch(() => null);
    if (!ID.test(body?.player)) return new Response('Bad request', { status: 400 });

    const leaderboard = ctx.exports.Leaderboard.getByName('main');
    return Response.json(await leaderboard[ACTIONS[url.pathname]](body), { headers: { 'cache-control': 'no-store' } });
  }
};
