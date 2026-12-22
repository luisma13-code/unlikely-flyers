# Unlikely Flyers

A one-button browser game where animals that have no business flying do it anyway. Flap a walrus, an elephant, a pig, a sloth or an office worker in a space helmet through the gaps, and cross into a new world every 10 points.

## Play

Open `public/index.html` in any modern browser. Tap, click or press space to flap. `P` pauses and `M` mutes.

## How it is built

The whole game is `public/index.html`: HTML and CSS for the page, and plain JavaScript drawing on a canvas. There is nothing to install or build. The art and sounds are made in code.

- **Tuning:** gravity, speed and gap size are constants at the top of the script.
- **Worlds:** each entry in the `WORLDS` list has its own scenery, obstacle and animal. Add an entry to add a world.

## Test

With [Node.js](https://nodejs.org) 20 or newer installed, run this in the project folder:

```bash
node --test
```

The tests load the real game with a pretend browser around it and play it. There are no packages to install.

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

The game is hosted on Cloudflare Workers. `wrangler.jsonc` holds the settings, and only the `public` folder goes online.

```bash
npx wrangler dev      # try it at http://localhost:8787
npx wrangler deploy   # update the live game
```

Wrangler needs Node.js 22.19 or newer.
