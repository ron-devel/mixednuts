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
- `wrangler.jsonc`: the Worker's `name` must match the Cloudflare project; `assets.directory` is the folder served (today `public/`, with no build step). When a build step is added, point it at the build's output folder and update this file.
- Cloudflare refuses single files over 25 MiB.
- Before pushing, build and check the change in the headless browser where it matters. After pushing, tell the owner what to look at on staging.

## Commit messages (ready for a changelog)

- Subject: one plain sentence a user could read, ending with the version, e.g. `The menu stays open on phones (v12)`.
- The version is the number of commits including this one: `git rev-list --count HEAD` plus one. Cloud clones are often shallow, which gives a wrong count: if `git rev-parse --is-shallow-repository` prints `true`, run `git fetch --unshallow` first.
- Body: a few lines starting with `- ` saying what changed.
- Commits that only touch notes start with `Notes:`.

## Notes

Keep this file short: rules and facts every session needs. Longer state (what is in progress, what was decided and why) goes in `NOTES.md`.
