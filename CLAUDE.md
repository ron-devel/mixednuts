# mixednuts

What this project is: _not decided yet — fill in once it is._

This repository is public: never commit keys, `.env` files, email addresses or other personal details.

## Branches

- Work is committed and pushed to **`staging`**, also when a session's set-up names another branch (cloud sessions often name a `claude/…` branch; use `staging` anyway and say so).
- **`main` is the real site.** It moves only when the owner says **"merge to main"**, and only as a fast-forward:
  `git fetch origin main && git merge-base --is-ancestor FETCH_HEAD HEAD && git push origin HEAD:main`
- Never rebase or force-push `staging` or `main`. No pull requests unless asked.

## Deploying

- **A push is the deploy.** Cloudflare builds the repository from GitHub: `main` is the real site, other branches (`staging`) get a preview address. Never run `wrangler deploy` from a session; Cloudflare is usually not reachable from the cloud container anyway.
- `wrangler.jsonc`: the Worker's `name` must match the Cloudflare project; `assets.directory` (`dist/`) is the folder served.
- Cloudflare refuses single files over 25 MiB.
- Before pushing, run `npm test` and `npm run build`, and check the change in the headless browser where it matters. After pushing, tell the owner what to look at on staging.

## Building

- No framework yet: `npm run build` (`scripts/build.mjs`) copies `src/` to `dist/` and writes `dist/build.js` (`window.BUILD`: version, commit, branch, stage). `npm test` runs `scripts/*.test.mjs` and `worker/*.test.mjs` with Node's test runner. `npm run dev` builds and serves with `wrangler dev` on localhost:8787, where requests count as an admin. `npm run dev:fake` does the same with a fake Claude and a fake Venice (`scripts/fake-claude.mjs`, `scripts/fake-venice.mjs`) standing in for the real ones: no keys, no cost.
- **Worker** (`worker/index.js`, bundled by Wrangler): serves `dist/`, the simulation's public API under `/api/` and its admin page and API under `/admin/` (Access guards `/admin/*`). Worlds are Durable Objects reached through `ctx.exports`, so each staging Preview has its own storage. Admin = a valid Cloudflare Access token with an email in `ADMIN_EMAILS` (`worker/admin.js`). Secrets (`ANTHROPIC_API_KEY`, `VENICE_API_KEY`, `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`, `ADMIN_EMAILS`) live in Cloudflare only; see `README.md`. `worker/check.js` checks a bible against the rules at seeding and feeds the admin tab's "How the world is doing". Downloads (the export, the replay packs played at `/sim/?replay`, the whole-world file) are streamed from the world and pass through `worker/scrub.js`, which takes email addresses out: keep new downloads behind it. A whole-world file can be loaded on any site ("Continue a world from a file"): what a world keeps must be in `CARRIED` or a table in `TABLES` (`worker/world.js`) to travel with it.
- **Running worlds survive pushes:** a push redeploys but keeps the Durable Object storage. Change their data in place (new columns via `addColumn`, defaults for missing fields); never reseed or wipe a world because of a code change.
- **Riffs** (`src/riffs/`, plain HTML and JS, nothing on the server): its timing code in `src/riffs/core/` uses no browser APIs and is tested by `scripts/riffs.test.mjs`; see `design/riffs.md`. Its beat model (`src/riffs/model/`, 8.6 MB, MIT, served from the site; onnxruntime-web is copied to `/vendor/ort/` by the build) was exported and checked with `scripts/beat-this-live/`, which is run by hand (Python, Node and a browser page) and is not part of the site.
- **The jam companion** (not built; an audio model that plays along, Magenta RealTime 3): what was tried, what is not settled and the steps for the next session, which runs on the owner's Mac, are in `design/companion.md`. Read it before touching the subject. Its checking scripts are in `scripts/magenta/` (Python, run by hand, not part of the site).
- **Version** shown faint at the page's foot: `v<commit count> · <commit day> · <short hash>`. The build completes a shallow clone first; if it cannot, the number is left out rather than wrong.
- **Staging is never mistaken for the real site:** a build from any known branch but `main` (or with the build variable `STAGE` set to a word) shows "mixednuts Staging" in the title, an orange badge and `favicon-staging.svg`; `STAGE=production` forces the real look; localhost shows "Local". The logic is `stageOf` in `scripts/stage.mjs` (tested), applied in `src/app.js`. Keep this when a framework replaces the build.

## Commit messages (ready for a changelog)

- Subject: one plain sentence a user could read, ending with the version, e.g. `The menu stays open on phones (v12)`.
- The version is the number of commits including this one: `git rev-list --count HEAD` plus one. Cloud clones are often shallow, which gives a wrong count: if `git rev-parse --is-shallow-repository` prints `true`, run `git fetch --unshallow` first.
- Body: a few lines starting with `- ` saying what changed.
- Commits that only touch notes start with `Notes:`.

## Notes

Keep this file short: rules and facts every session needs. Longer state (what is in progress, what was decided and why) goes in `NOTES.md`.
