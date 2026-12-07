# Notes

Longer-lived state: what is in progress, and what was decided and why.

## In progress

- **Simulation** (`design/simulation.md`): a world that runs on its own from a seed, watched live on the site and nudged by its owner. Steps 1 and 2 are built: characters decide on Haiku, the narrator referees on Sonnet, code keeps the books (resources, optional body needs, countdowns, drives, feelings, goals, memories). Tested against a fake Claude. Staging is set up (Access, secrets). Pictures from Venice (portraits, places, 4 moments per world day) and the daily chronicle are built; Opus 5.5 writes each world's bible, in the background. Step 3 (memory) is built: the narrator rereads the chronicle and its own notes, each character keeps a "life so far", prompts are cached for an hour, and the admin page shows a rough Cloudflare meter. The drifting liner world runs on staging. The 2D view is built (a map of rooms with portraits moving, and a web of feelings for admins). The three.js scene and a scrubbable timeline (snapshots per hour, turning points, play) are built. Interventions (the god panel: events, whispers, stores, deadlines), bubbles over people (mood, needs, belongings, what they said and, for admins, thought), zooming in to a place and panning in 3D, and a feelings matrix are built. The page was reworked in v29 after a design review: scene and story side by side, stakes as chips, a cast strip, following one person, what was said and what changed per hour, tabs. Next: to be decided with the owner (see the review's suggestions under Ideas for later).

## Decisions

- **Stay on Cloudflare's free plan** for now. It stops for the day at its limits instead of billing.
- **Claude API, paid from the Max plan's monthly API credits** ($100 a month, no rollover). No purchased credits, so usage stops when they run out. The API key will be a Cloudflare secret, never in this repository.
- **Models:** Claude Haiku 5.5 for many small calls (characters), Claude Sonnet 5.5 where writing and plotting matter (the narrator).
- **Login with Cloudflare Access** (Google or emailed one-time code) on anything that changes things or spends credits, and the Worker checks the login itself as well: with static assets, Workers don't receive `ctx.access`, so `worker/admin.js` verifies Access's signed token.
- **Worlds through `ctx.exports`**, not an `env` binding: each staging Preview then gets its own Durable Object storage, separate from the real site's.
- **No framework or bundler of our own yet:** Wrangler bundles the Worker; the viewer is plain HTML and JS.
- **Claude key in a cloud session:** network secrets can't be saved for Anthropic's hosts, so it can only be an environment variable (`ANTHROPIC_API_KEY`) on the cloud environment, readable by its sessions. Use a separate key with a low workspace spend limit.

- **Body needs only where survival is the point** (owner's call): the bible lists the needs a world tracks, usually none, so prompts stay short. Sleep stays in every world: it makes nights free.
- **The placeholder minds' calls aren't recorded** in the flight recorder (they cost nothing and would only fill it); Claude's are, fake or real.

- **Venice pictures, cheapest models at first** (owner's call, until v30): Chroma ($0.01) for portraits and places, Grok Imagine Edit ($0.03) for moments, at most 4 moments per world day; own daily budget ($3 on staging), kept in the world's SQLite. Only the art style, looks and the moment's scene reach Venice.
- **Pictures changed on 7 December** (owner's call, replacing the cheapest models): Seedream V5 Pro for portraits and places and Seedream V5 Pro Edit for moments ($0.06 each, so about $0.85 to paint a world of 8 people and 6 places, and about $0.30 a world day for moments), in one house style for every world: a dark noir comic for grown-up readers. The prompt avoids the word "adult" (picture models read it as nudity) and `safe_mode` stays on: the site is public. The real site's picture budget is still $0.50 a day, so a new world there is painted over two days.
- **Opus 5.5 writes the bible** (owner's call: people, motives and secrets matter most), with high effort, in an alarm, because it can take minutes; Sonnet narrates and writes the chronicle, Haiku plays the characters.
- **A running world must survive code changes:** pushes redeploy staging but keep the Preview's Durable Object storage. New columns and fields are added in place (`addColumn`, `?? defaults`); never reseed or wipe a world because of a code change. The owner doesn't want to re-seed and re-paint.
- **Staging budget raised to $20 a day** (owner's call: Max credits expiring, wanted real play-testing).
- **This repository's cloud sessions use the environment "lyrical"**, which now also allows docs.venice.ai.
- **Memory as daily summaries, not chapters every ~50 ticks:** the chronicle already folds each day, so the narrator's notes ride on it (no extra call), and characters' lives are 8 Haiku calls a day. 1-hour cache because ticks are 5 to 20 minutes apart.

## Ideas for later

- **Skinned 3D models with animation clips** (owner's idea, 7 December): the figures are our own shapes moved in code for now (v31). If models are wanted, use a CC0 pack (Quaternius, Kenney): Mixamo's licence lets files be used in a project but not handed on, and this repository is public.
- **The map could do more** (after v33): lay out the 2D map from it too. Distance is told to the minds and sightings on the way are kept by code, but nothing stops the narrator moving someone far and back within an hour: watch the next export for whether it respects "a long walk takes a good part of the hour".
- **From the design review (7 December), not built yet:** stakes that bite (the liner has 895 bricks and deadlines 42 and 117 days off, so nothing presses: bibles should set stores for days, not months, and a deadline inside the first week); nights in one line instead of 7 empty hours, and people who keep different hours; an event deck the narrator draws from on quiet days; letting visitors see one mind a day (a "diary") since thoughts are the best part and only admins see them; visitors voting on the next god event; an ending (worlds that conclude and get an epilogue).
All written up in `design/ideas.md`: the daily nut (mixednuts grows itself), party games hosted by Claude, email address agents, photo tools, scheduled agents, a second brain, and a chat agent.

## Lessons

- **Secrets for staging:** the dashboard only sets Production and Previews Base, and Base secrets reach only Previews created afterwards. For the existing `staging` Preview the owner ran `npx wrangler preview secret put NAME --name staging` on their own computer. `/admin/` names any setting the Worker can't see.
- **Worker-level Access blocks WebSockets,** so on staging the viewer falls back to checking every 30 seconds.
- **From the liner world's first 14 hours (export of 7 December):** about $0.03 a world hour (Sonnet narrator $0.027, eight Haiku minds $0.002). Three problems, fixed in v26: the narrator writes names loosely ("Mbali Okonkwo" for "Dr. Mbali Okonkwo", "brick" for "Ration Bricks") and the rules rejected them, so names now match leniently when only one fits; nobody ate although everyone was very hungry and carried food, so the very hungry now eat one along the way; standoffs repeated for hours (the same demand, the same offered drink), so characters see their last four tries and are told to change tack, and the narrator is told to bring a standoff to a head.
- **From the liner's first 64 hours (export of 7 December, 07:00):** the v26 fixes worked: meals happen, about 1 change in 11 is refused (was 1 in 4), standoffs resolve and people move around. About $1.60 for the 64 hours, Venice included. Fixed in v27: Sonnet sometimes wrote the chronicle's private notes as "x" (now asked first, and notes under 40 characters are ignored); the narrator kept having Yusuf eat bricks he didn't carry while 895 sat in the stores (now it hears last hour's refusals and is told to take before using); health never came back (now sleep heals 2 an hour when not very hungry).
- **Owner, 7 December:** the narration kept stating the rolls ("on a 14"): the narrator is now told the dice are for it alone (v28). Hours now have a one- or two-sentence summary, retrofitted for older hours with Haiku (about a tenth of a cent for the liner's first 64 hours).
