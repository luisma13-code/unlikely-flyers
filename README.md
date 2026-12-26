# Unlikely Flyers

A one-button browser game where animals that have no business flying do it anyway. Flap a walrus, an elephant, a pig, a sloth or an office worker in a space helmet through the gaps, and cross into a new world every 10 gaps.

**[Play it now](https://play.unlikely-flyers.workers.dev/)** on a phone or a computer.

[![A walrus flapping between blocks of ice, with the savanna waiting on the other side of a wall of cloud](docs/screenshot.jpg)](https://play.unlikely-flyers.workers.dev/)

## Play

Tap, click or press space to flap. `P` pauses and `M` mutes.

Each world has a twist: gusts in the Arctic, a heavy elephant, mud on the screen at the farm, moving vines in the jungle and low gravity in space. There are also snacks: each one gives 2 bonus points and makes you rounder and heavier, up to five levels. Every 3 gaps without a snack slim you down by one. Now and then a power-up with rays around it takes the place of a snack: a golden snack to fly through obstacles, a berry that makes you tiny, a snack magnet, a bubble that takes one hit, or a slow-motion snail. Yellow flags on the way show where the best runs of other players on the leaderboard ended, and a red one shows yours. Turn all of this off in the settings to play the original game.

The daily challenge gives everyone the same run for one day, with a leaderboard that starts empty every morning. Each day of the week has its own silly rule, such as low gravity everywhere on Moon Day, and a goal that earns a stamp. Come back every day to build a streak. Try as often as you like: your best score counts.

Stamps unlock things to wear, from ant antennae to an inside-out umbrella, and more characters: a second one for every world. Pick who flies where, and dress each of them, in the wardrobe behind the shirt button. It never changes how the game plays.

To play from your own copy, open `public/index.html` in any modern browser. The leaderboard and the two recorded sounds need a server, so they are missing there.

## How it is built

The game is `public/index.html`: HTML and CSS for the page, and plain JavaScript drawing on a canvas. There is nothing to install or build. The art and most sounds are made in code.

Two sounds are recordings from Freesound, trimmed to fit and free for anyone to use ([CC0](https://creativecommons.org/publicdomain/zero/1.0/)): the munch is [crunch_munch.wav by konstati](https://freesound.org/people/konstati/sounds/646849/) and the mud is [Cartoon Splat by Breviceps](https://freesound.org/people/Breviceps/sounds/445117/). They are in `public/sounds`.

- **Tuning:** gravity, speed and gap size are constants at the top of the script.
- **Worlds:** each entry in the `WORLDS` list has its own scenery, obstacle and twist. Add an entry to add a world, and an animal with that `home` in `CHARACTERS`.
- **Twists:** a world's `twist` lists only what is different there, such as `gravity: 900`. The game asks `rule('gravity')` as it runs and uses the usual number when there is no answer, which is always the case with twists off.
- **Flags:** `TWISTS`, near the top of the script, has one flag per twist: `quirks` for the worlds' own rules, `snacks` for snacks and the chonk meter, `powers` for power-ups, `ghosts` for the flags where your best run and others' ended, `daily` for the daily challenge, `rewards` for stamps, outfits and more characters, `decor` for Christmas in the worlds, and `modes` for the Christmas modes. Set one to `false` to take that twist out for everyone. Players only see the single switch in the settings.
- **Snacks:** a snack appears between some obstacles, always off the direct line, so it's a choice. Eating raises `G.chonk`, and size, hit area and weight all follow from that one number. Every character has its own favorite, so a lion finds steaks where an elephant finds peanuts: `snack` in `CHARACTERS` names a drawing in `SNACKS`. It only changes how a snack looks.
- **Power-ups:** the first comes after 6 to 8 gaps, then one every 10 or so. `POWERS` says how often each kind is picked and how long it lasts, `POWER_LOOKS` how it looks. The golden snack and the berry end only just after an obstacle, with room before the next and its gap in reach, so nobody turns solid or big inside one or gets stuck. The magnet brings a snack at every gap and ends at maximum chonk. The bubble has no time limit and can go together with another power-up. The snail slows down the clock that everything in `step()` runs on, so nothing flies differently, while the power-ups' own time goes on as usual. The daily challenge has no power-ups. On a preview, the settings can bring one kind every few gaps to try it out.
- **Ghosts:** the leaderboard's reply says how many gaps each player's best run cleared, and `flag` draws a flag at the obstacle after that. Up to 12 players are in a reply: the top 10, you, and whoever is just ahead of you. Your own flag comes from your browser, so it works without the leaderboard too. The daily challenge has its own flags, from that day's runs.
- **Leaderboard:** the only part that needs a server. See below.

## Daily challenge

The day is the player's own calendar date, so a new challenge starts at midnight wherever they are. The run isn't stored or sent anywhere: the date itself makes it.

- **Same luck for everyone:** a computer's random numbers can come from a starting value, called a seed, and the same seed always gives the same numbers. A normal game uses `Math.random()`, which can't be repeated. The daily challenge uses `seeded()` with the date as the seed. Obstacles, snacks, wind and mud all take their numbers from `luck`, so anything new that is random and changes how a run plays must do that too. What only looks nice, such as splashes, can keep using `Math.random()`.
- **Same timing for everyone:** the first obstacle is equally far away on every screen, and moving vines start from the same place.
- **First world:** it moves on by one each day.
- **Rule of the day:** `DAYS` has an entry for each day of the week. Its `rule` works like a world's `twist`, but counts in every world and wins from the world's own. `rule('gravity')` looks at the day first, then at the world.
- **Goal of the day:** each entry in `DAYS` has four goals that take turns, one a week, and `GOALS` says how each kind is counted and how the badge puts it into words, such as "Jungle in 12 gaps". The day's emoji belongs to its name only, never next to the goal, where it looks like the thing to collect. A test looks for a way to do every goal on its own day's run, then plays it back in the real game. If you add a rule or a goal that can't be done, it fails.
- **Streak and stamp:** the days in a row, the goal and the best score of the day are kept in the player's browser, so they don't follow them to another device.
- **Trying other days:** on a preview (or `localhost`) the challenge has buttons for the next day and for the same rule a week later, with another goal. Those runs are not saved and not sent to the leaderboard. The live game doesn't have the buttons, so nobody can practise tomorrow's run.
- **Leaderboard:** the server only takes a score for a date that it is somewhere in the world at that moment.
- **Sharing:** the score card shares the day's name, your best score, place and streak, with a link to `/daily`. That opens the challenge of the day it is opened.

Changing the tuning, the worlds or the order in which numbers are taken from `luck` also changes that day's run, so scores from before and after such an update don't compare.

## Christmas modes

From December 24 to 26, by the player's own date, a button on the title screen offers two extra games. They show up again every year.

- **Special Delivery** is the easy one. The character is smaller, the gaps are bigger, everything is slower, and every flap drops a present. One in a chimney gives 2 points, and a miss costs nothing.
- **Red Nose Night** is the hard one. It's dark, and only the character's red nose gives light, which slowly fades. A test plays it with a bot that can't react to a gap before it is lit, so the dark stays fair.

Both are dressed up for looks only: candy canes for obstacles (`candy`), snow in every world, and a Santa hat or antlers for everyone (`COSTUMES`), whatever they wear otherwise. Every flap rings the next note of an old carol that is free for anyone to use.

`MODES` has their names and rules, which work like a rule of the day, and `MODE_DAYS` the dates. The worlds' own rules, snacks and flags are off. Only a best score for each mode is kept, in the browser: nothing goes to the leaderboard, and there are no stamps or dares. To see the modes on other days, open the wardrobe on a preview and press "Xmas" ("No Xmas" hides them, and if it says that while they are missing, press it twice).

## Rewards

Doing the goal of the day earns a stamp, at most one a day. Rewards only change how things look, so scores stay fair.

| Reward | How to get it |
| --- | --- |
| The outfit of a weekday | 1 stamp on that weekday |
| Its gold version | 4 different goals on that weekday |
| More characters: polar bear, lion, cow and monkey | 10, 20, 32 and 39 stamps |
| Outfits for everyone, such as the wizard hat | 8 to 43 stamps, one at a time |
| An outfit made for one character, such as the lion's crown | 13 to 45 stamps, one at a time |
| Seven trails that follow a character, such as hearts or a rainbow | A stamp that brings nothing else |
| A Christmas outfit for each character | Free from December 1 to January 6 |

The scientist in space is there from the start. Every stamp brings something new until there is nothing left, after 45 stamps at most. If its weekday, goal and number bring nothing, it gives the next thing in line: a weekday outfit the player missed, a trail, the next prize with a number, and last a gold version. So missing a day costs nothing. The game shows only the next thing to unlock.

A banner on the title and under the score card teases the next character: its shadow, a clue and how many stamps are left. A tap on it explains stamps and leads to the challenge and the wardrobe. A "Dress up!" label points at the wardrobe button until a player has opened it once.

- **Add outfits:** draw them in `OUTFITS`, then add a set of seven to the end of `SETS`, from Sunday to Saturday. `from` is the first day they can be won, and until then the game doesn't show them. A stamp unlocks the outfit from the oldest set that the player is still missing for that weekday, so newcomers miss nothing.
- **Add a character:** add an entry to `CHARACTERS` with a drawing, a snack, a home world, a number of stamps and a `clue` that doesn't give it away. `from` can hide it until a first day. It also needs one outfit of its own and one for Christmas.
- **Add a single outfit:** put it in `OUTFITS` with a number of `stamps`. With a character in `only`, just that one can wear it.
- **Seasons:** an outfit with a `season` needs no stamps. `SEASONS` has the first and last day, which go by the player's own date and return every year. A character puts its outfit on by itself, unless the player chose other clothes for it or took it off. When a season ends, everyone is back in what they wore before. The worlds are decorated on the same days, for looks only: whatever is far away has no dark outline, so it can't pass for a snack or an obstacle, and what hangs on an obstacle stays inside it (`TRIMS`).
- **Add a trail:** draw one of its shapes in `TRAILS` and give it a `from`, the first day it can be won. Do the same for any new outfit or character with a number, so that what older stamps gave doesn't change.
- **One drawing fits everyone:** each character calls `dress()` for its back, feet, waist, eyes, hat, feelers, head and own outfit, and whatever it wears is drawn at that spot. A test puts every outfit on every character.
- **Change the pace:** the numbers are `GOLD_GOALS` and the `stamps` of each character and outfit. Raising a number after it is live takes the reward away from players who had it.
- **Saved as two short texts:** the browser keeps the list of stamps, and who flies where in which outfit. What is unlocked is worked out from the stamps every time, so never reorder sets or rename an outfit's id once they are live.
- **Trying it out:** on a preview (or `localhost`) the wardrobe has buttons that add made-up stamps, unlock everything, or switch Christmas on and off. They are forgotten when the page closes, and the live game doesn't have them.

## Challenges

"Dare a friend" on the score card shares a link such as `/beat/14/walrus`, or `/beat/14/walrus/original` for a score from the game without twists. Opening it starts the same game with that animal and shows the score to beat. The score is in the link itself, so nothing is stored, and anyone can edit the number. It never counts for the leaderboard.

Chat apps read a page's `og:` tags to draw a link's preview, and they don't run its JavaScript. So `src/challenge.js` sends the usual page for these links with the score already written into the tags.

The friend flies the same character for that dare, even if they haven't unlocked it. A new character needs a line in `BRAGS` in `public/index.html` and in `WHO` in `src/challenge.js`. The tests say so if one is missing.

## Leaderboard

Each browser makes up a secret id and keeps it, so there are no accounts or passwords. The id, the name a player types, their best scores and how far the best runs with twists got are all that is stored. The game with twists and the original have separate boards, and so does each day of the daily challenge.

1. When a run starts, the game asks the server for a ticket, and the server notes the time.
2. When the run ends, the game sends the ticket and the score.
3. The server checks that the ticket is real, unused, and old enough for that score, since a gap takes about a second and a half and brings 1 point, or up to 2 on average with snacks (3 in the daily challenge, which has a day with a snack at every gap). Then it saves the score if it is that player's best.

Each internet connection can send up to 200 requests a minute, far more than a houseful of players needs. Past that, the server answers "too many requests" without touching the database, and the game plays on. It counts connections because a script can make up a new player id for every request. Cloudflare does the counting, roughly and separately in each of its locations. The cap is under `ratelimits` in `wrangler.jsonc`, once for the live game and once for previews.

The ticket stops made-up scores sent in an instant, and the cap slows down floods. Neither can stop someone patient who writes their own program, because the score is still counted in the player's browser.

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

Ideas and new animals are welcome. If this isn't your repo, fork it on GitHub, make the change in your fork, and open a pull request.

In the main repo, every change gets its own branch, so `main` always matches the live game.

[CHANGELOG.md](CHANGELOG.md) lists what has changed. If players would notice your change, add a line there in the same pull request.

```bash
git switch -c my-change                # start a branch
git add . && git commit -m "Say what changed"
git push -u origin my-change           # Cloudflare builds a preview of this branch
gh pr create --fill                    # ask to merge it; the preview link appears here
gh pr merge --squash --delete-branch   # merge, delete the branch, go back to main
```

The previews need the repo connected to Cloudflare, with preview builds turned on. Without that, `npx wrangler preview` makes a preview from your computer.

## Put it online

The game is hosted on Cloudflare Workers. `wrangler.jsonc` holds the settings. The `public` folder goes online as it is, and `src` runs on the server.

```bash
npx wrangler dev      # try it, leaderboard included, at http://localhost:8787
npx wrangler deploy   # update the live game
```

Wrangler needs Node.js 22.19 or newer. To host your own copy, sign in to your own Cloudflare account with `npx wrangler login` first, and change the full web addresses near the top of `public/index.html` to yours.

## License

[MIT](LICENSE). You can use, change and share the code, as long as you keep the copyright notice.
