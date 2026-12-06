# Notes

Longer-lived state: what is in progress, and what was decided and why.

## In progress

- **Simulation** (`design/simulation.md`): a world that runs on its own from a seed, watched live on the site and nudged by its owner. Design draft only; nothing built yet.

## Decisions

- **Stay on Cloudflare's free plan** for now. It stops for the day at its limits instead of billing.
- **Claude API, paid from the Max plan's monthly API credits** ($100 a month, no rollover). No purchased credits, so usage stops when they run out. The API key will be a Cloudflare secret, never in this repository.
- **Models:** Claude Haiku 5.5 for many small calls (characters), Claude Sonnet 5.5 where writing and plotting matter (the narrator).
- **Login with Cloudflare Access** (Google or emailed one-time code) on anything that changes things or spends credits, and the Worker checks the login itself as well.

## Ideas for later

- A party game for friends on their phones, hosted by Claude (an original game).
- Email agents on the site's domain (Cloudflare Email Routing to a Worker), limited to known senders.
- Agents on a schedule (daily digest, watchers).
- mixednuts grows itself: Claude builds a small "nut" (toy, puzzle, game) that goes live after approval.
