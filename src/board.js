// The rules of the leaderboard, and nothing about Cloudflare, so the tests can run it on their own.
// `sql` is a small SQLite database: sql.exec(query, ...values).toArray() gives back rows.
import { tidyName, isAllowed } from './names.js';

// The quickest the game can score, with the numbers from public/index.html: the time between two gaps is their distance
// over their speed. A gap is 1 point. With twists, a snack worth 2 can follow every second gap, so a gap brings up to 2.
// The daily challenge has days with a snack at every gap, so there a gap brings up to 3.
const SECONDS_PER_GAP = 270 / 175;
export const secondsPerPoint = (twists, day) => SECONDS_PER_GAP / (day ? 3 : twists ? 2 : 1);
const GRACE = 3;                                                  // seconds of slow connection to forgive
const RUN_LASTS = 24 * 60 * 60 * 1000;                            // a run not finished within a day is forgotten
const SHOWN = 10;
const HOUR = 60 * 60 * 1000;

// Three kinds of board. The original game's scores sit next to the names, where they have been since the first version.
// The fun twists came later and have a table of their own.
// The daily challenge has a board for each day. All use the same names.
const ORIGINAL = 'SELECT id, name, score, at, NULL AS gaps FROM players';
const TWISTS = 'SELECT p.id, p.name, t.score, t.at, t.gaps FROM twist_scores t JOIN players p ON p.id = t.player';
const DAILY = 'SELECT p.id, p.name, d.score, d.at, d.gaps FROM day_scores d JOIN players p ON p.id = d.player WHERE d.day = ?3';

// With twists, a best score also keeps how many gaps that run cleared, so the game can plant a flag where it ended.
// Before snacks went live, every point was a gap, so older scores say it themselves. A few in between never will.
const SNACKS_LIVE = Date.parse('2026-12-23T02:41:00Z');

// Players use their own calendar date, so a day such as '2026-12-31' starts 14 hours early in Kiribati and ends 12 hours late
// in the last places west. In between, it is that day somewhere.
const isDaySomewhere = (day, now) => now >= Date.parse(day) - 14 * HOUR && now < Date.parse(day) + (24 + 12) * HOUR;

export class Board {
  constructor(sql, clock = Date.now) {
    this.sql = sql;
    this.clock = clock;
    sql.exec(`CREATE TABLE IF NOT EXISTS players (id TEXT PRIMARY KEY, name TEXT, score INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL)`);
    sql.exec(`CREATE TABLE IF NOT EXISTS runs (id TEXT PRIMARY KEY, player TEXT NOT NULL, started INTEGER NOT NULL)`);
    sql.exec(`CREATE TABLE IF NOT EXISTS twist_scores (player TEXT PRIMARY KEY, score INTEGER NOT NULL, at INTEGER NOT NULL)`);
    if (!sql.exec('PRAGMA table_info(twist_scores)').toArray().some(column => column.name === 'gaps')) {
      sql.exec('ALTER TABLE twist_scores ADD COLUMN gaps INTEGER');
      sql.exec('UPDATE twist_scores SET gaps = score WHERE at < ?', SNACKS_LIVE);
    }
    sql.exec(`CREATE TABLE IF NOT EXISTS day_scores (day TEXT, player TEXT, score INTEGER NOT NULL, at INTEGER NOT NULL, gaps INTEGER, PRIMARY KEY (day, player))`);
    // Names from before a word was blocked come off the board. The score stays, and counts again under a new name.
    for (const { id, name } of sql.exec('SELECT id, name FROM players WHERE name IS NOT NULL').toArray()) {
      if (!isAllowed(name)) sql.exec('UPDATE players SET name = NULL WHERE id = ?', id);
    }
  }

  // A run begins: note the time, and hand out a ticket that is good for one score.
  start(player) {
    const run = crypto.randomUUID(), now = this.clock();
    this.sql.exec('DELETE FROM runs WHERE started < ?', now - RUN_LASTS);
    this.sql.exec('INSERT INTO runs VALUES (?, ?, ?)', run, player, now);
    return { run };
  }

  // A run ends: the score counts if its ticket is real and enough time has passed to earn it.
  // `gaps` only places a flag. One that can't be right, or is missing, leaves the score without a flag.
  // `day` is only there for the daily challenge, and picks that day's board. It must be the date when the run started.
  finish(player, run, score, twists, gaps, day) {
    const now = this.clock();
    const [ticket] = this.sql.exec('DELETE FROM runs WHERE id = ? AND player = ? RETURNING started', run, player).toArray();
    const counted = !!ticket && Number.isInteger(score) && score > 0 &&
      now - ticket.started < RUN_LASTS && (now - ticket.started) / 1000 + GRACE >= score * secondsPerPoint(twists, day) &&
      (!day || isDaySomewhere(day, ticket.started));
    if (counted) {
      const reached = Number.isInteger(gaps) && gaps > 0 && gaps <= score ? gaps : null;
      if (day) this.keepBest('day_scores', 'day, player', { day, player, score, at: now, gaps: reached });
      else if (twists) this.keepBest('twist_scores', 'player', { player, score, at: now, gaps: reached });
      else this.keepBest('players', 'id', { id: player, score, at: now });
    }
    return { counted, ...this.show(player, twists, day) };
  }

  // Writes a score down, unless `key` already has one that is as good. A better one brings its own date and flag.
  keepBest(table, key, row) {
    const names = Object.keys(row);
    this.sql.exec(`INSERT INTO ${table} (${names}) VALUES (${names.map(() => '?')})
      ON CONFLICT (${key}) DO UPDATE SET ${names.map(name => `${name} = excluded.${name}`)} WHERE excluded.score > score`, ...Object.values(row));
  }

  // A name that isn't allowed changes nothing, and the game asks for another.
  rename(player, name, twists, day) {
    const tidy = tidyName(name);
    if (!isAllowed(tidy)) return { refused: true, ...this.show(player, twists, day) };
    this.sql.exec(`INSERT INTO players (id, name, at) VALUES (?, ?, ?)
      ON CONFLICT (id) DO UPDATE SET name = excluded.name`, player, tidy, this.clock());
    return this.show(player, twists, day);
  }

  // The top of the board, plus this player and whoever is just ahead. Players without a name or a score stay off it.
  // Ids never leave the server: knowing someone's id is what lets you play as them.
  show(player, twists, day) {
    const rows = this.sql.exec(`
      WITH ranked AS (
        SELECT id, name, score, gaps, ROW_NUMBER() OVER (ORDER BY score DESC, at, id) AS rank, COUNT(*) OVER () AS total
        FROM (${day ? DAILY : twists ? TWISTS : ORIGINAL}) WHERE name IS NOT NULL AND score > 0
      ), mine AS (SELECT rank FROM ranked WHERE id = ?1)
      SELECT * FROM ranked WHERE rank <= ?2 OR rank IN (SELECT rank FROM mine UNION SELECT rank - 1 FROM mine) ORDER BY rank`,
      player, SHOWN, ...(day ? [day] : [])).toArray();
    const [me] = this.sql.exec('SELECT name FROM players WHERE id = ?', player).toArray();
    const [mine] = (day ? this.sql.exec('SELECT score FROM day_scores WHERE player = ? AND day = ?', player, day)
      : this.sql.exec(twists ? 'SELECT score FROM twist_scores WHERE player = ?' : 'SELECT score FROM players WHERE id = ?', player)).toArray();
    return {
      total: rows[0]?.total ?? 0,
      rows: rows.map(({ id, name, score, rank, gaps }) => ({ rank, name, score, you: id === player, ...(twists && { gaps }) })),
      you: { name: me?.name ?? null, score: mine?.score ?? 0 }
    };
  }
}
