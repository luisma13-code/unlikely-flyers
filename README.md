# Unlikely Flyers

A one-button browser game where animals that have no business flying do it anyway. Flap a walrus, an elephant, a pig, a sloth or an office worker in a space helmet through the gaps, and cross into a new world every 10 points.

## Play

Open `public/index.html` in any modern browser. Tap, click or press space to flap. `P` pauses and `M` mutes.

## How it is built

The game is `public/index.html`: HTML and CSS for the page, and plain JavaScript drawing on a canvas. There is nothing to install or build. The art and sounds are made in code.

- **Tuning:** gravity, speed and gap size are constants at the top of the script.
- **Worlds:** each entry in the `WORLDS` list has its own scenery, obstacle and animal. Add an entry to add a world.
- **Leaderboard:** the only part that needs a server. See below.

## Leaderboard

Each browser makes up a secret id and keeps it, so there are no accounts or passwords. The id, the name a player types and their best score are all that is stored.

1. When a run starts, the game asks the server for a ticket, and the server notes the time.
2. When the run ends, the game sends the ticket and the score.
3. The server checks that the ticket is real, unused, and old enough for that score, since every point takes about a second and a half. Then it saves the score if it is that player's best.

This stops made-up scores sent in an instant. It can't stop someone patient who writes their own program, because the score is still counted in the player's browser.

- `src/worker.js` receives the requests. It runs on Cloudflare Workers and keeps the scores in a Durable Object, a small program with its own SQLite database.
- `src/board.js` holds the rules and the database queries.
- `src/names.js` turns away rude names, adverts and blank names. The words are in `src/blocked-words.js`. Blocking a new one also takes names that use it off the board.

If the server can't be reached, the game plays on without a leaderboard. Each preview gets its own empty one, so testing never touches the real scores.

## Test

With [Node.js](https://nodejs.org) 22.19 or newer installed, run this in the project folder:

```bash
node --test
```

The tests load the real game with a pretend browser around it and play it, and try the leaderboard's rules on a database in memory. There are no packages to install. GitHub runs them on every pull request too.

## Make a change

Every change gets its own branch, so `main` always matches the live game.

```bash
git switch -c my-change                # start a branch
git add . && git commit -m "Say what changed"
git push -u origin my-change           # Cloudflare builds a preview of this branch
gh pr create --fill                    # ask to merge it; the preview link appears here
gh pr merge --squash --delete-branch   # merge, delete the branch, go back to main
```

This needs the repo connected to Cloudflare, with preview builds turned on. Without that, `npx wrangler preview` makes a preview from your computer.

## Put it online

The game is hosted on Cloudflare Workers. `wrangler.jsonc` holds the settings. The `public` folder goes online as it is, and `src` runs on the server.

```bash
npx wrangler dev      # try it, leaderboard included, at http://localhost:8787
npx wrangler deploy   # update the live game
```

Wrangler needs Node.js 22.19 or newer.
