# mixednuts

A site on Cloudflare: static pages, and a simulation of a small world that runs on its own (`/sim/`, design in `design/simulation.md`).

## Working on it

```bash
npm run build   # src/ → dist/, with the version and stage stamped in
npm test        # checks the staging and version rules
npm run dev     # builds and serves it on localhost:8787 with wrangler (you are admin there)
```

## Branches and addresses

- **`main`** is the real site. Cloudflare builds and deploys it on every push.
- **`staging`** is where work lands first. Cloudflare builds it as a preview, which calls itself "mixednuts Staging" and has an orange icon so the two are never mixed up.

The page's version (`v<number> · <day> · <commit>`) sits faintly in the bottom corner.

## The simulation's settings in Cloudflare

Nothing secret is in this repository. In the Cloudflare dashboard, **Workers & Pages → mixednuts → Settings → Variables and secrets**, add these as **secrets**, once for **Production** and once for **Previews Base** (staging). Base secrets only reach Previews created afterwards; for an existing one, use `npx wrangler preview secret put NAME --name staging`.

| Secret | What it is |
| --- | --- |
| `ANTHROPIC_API_KEY` | A Claude API key. Without it, worlds use the free placeholder narrator. |
| `ACCESS_TEAM_DOMAIN` | Your Zero Trust team domain, e.g. `yourteam.cloudflareaccess.com`. |
| `ACCESS_AUD` | The Access application's audience tag (Zero Trust → Access → Applications → the app → Overview). |
| `ADMIN_EMAILS` | Emails allowed to run worlds, separated by commas. |

The admin parts also need a **Cloudflare Access** application in front of the site (Zero Trust → Access → Applications), with a policy allowing those emails, and Google or one-time PIN as login methods. The Worker checks the login itself as well, so an address without Access in front can read worlds but never change them or spend credits.

Not secret, in `wrangler.jsonc`: `TICK_MINUTES` (default tick interval for new worlds) and `DAILY_BUDGET_USD` (Claude spending per world per day before it pauses itself; $1 on the real site, $0.50 on staging).
