# Notes

Longer-lived state: what is in progress, and what was decided and why.

## In progress

- **Simulation** (`design/simulation.md`): a world that runs on its own from a seed, watched live on the site and nudged by its owner. Step 1 is built (`worker/`, `src/sim/`): one world, ticks on an alarm, live page, admin, export, daily budget. Staging is set up: Access (Worker-level, "Cloudflare account", previews only) and all four secrets work. Claude narration is ready to try on staging. Next: a first Claude world on staging, then step 2.

## Decisions

- **Stay on Cloudflare's free plan** for now. It stops for the day at its limits instead of billing.
- **Claude API, paid from the Max plan's monthly API credits** ($100 a month, no rollover). No purchased credits, so usage stops when they run out. The API key will be a Cloudflare secret, never in this repository.
- **Models:** Claude Haiku 5.5 for many small calls (characters), Claude Sonnet 5.5 where writing and plotting matter (the narrator).
- **Login with Cloudflare Access** (Google or emailed one-time code) on anything that changes things or spends credits, and the Worker checks the login itself as well: with static assets, Workers don't receive `ctx.access`, so `worker/admin.js` verifies Access's signed token.
- **Worlds through `ctx.exports`**, not an `env` binding: each staging Preview then gets its own Durable Object storage, separate from the real site's.
- **No framework or bundler of our own yet:** Wrangler bundles the Worker; the viewer is plain HTML and JS.
- **Claude key in a cloud session:** network secrets can't be saved for Anthropic's hosts, so it can only be an environment variable (`ANTHROPIC_API_KEY`) on the cloud environment, readable by its sessions. Use a separate key with a low workspace spend limit.

## Ideas for later

All written up in `design/ideas.md`: the daily nut (mixednuts grows itself), party games hosted by Claude, email address agents, photo tools, scheduled agents, a second brain, and a chat agent.

## Lessons

- **Secrets for staging:** the dashboard only sets Production and Previews Base, and Base secrets reach only Previews created afterwards. For the existing `staging` Preview the owner ran `npx wrangler preview secret put NAME --name staging` on their own computer. `/admin/` names any setting the Worker can't see.
- **Worker-level Access blocks WebSockets,** so on staging the viewer falls back to checking every 30 seconds.
