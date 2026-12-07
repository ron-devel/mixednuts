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

Watching (`/sim/`) is open to everyone. The admin page (`/admin/`) and its API (`/admin/api/`) need a Cloudflare Access login **and** an email listed in `ADMIN_EMAILS`: the Worker checks Access's signed token itself, so an address without Access in front can read worlds but never change them or spend credits.

Nothing secret is in this repository. In the Cloudflare dashboard, **Workers & Pages → mixednuts → Settings → Variables and secrets**, add these as **secrets**, once for **Production** and once for **Previews Base** (staging). Base secrets only reach Previews created afterwards; for an existing one, use `npx wrangler preview secret put NAME --name staging`.

| Secret | What it is | Where to find it |
| --- | --- | --- |
| `ANTHROPIC_API_KEY` | A Claude API key. Without it, worlds use the free placeholder minds. | platform.claude.com → API keys (best in a workspace of its own with a spend limit) |
| `ACCESS_TEAM_DOMAIN` | Your Zero Trust team domain, e.g. `yourteam.cloudflareaccess.com`. | Zero Trust → Settings |
| `ACCESS_AUD` | The audience tag of the Access application in front of this address. Production and staging have different applications, so different values. | Zero Trust → Access → Applications → the application → Overview |
| `ADMIN_EMAILS` | Emails allowed to run worlds, separated by commas. | — |
| `VENICE_API_KEY` | Optional: a Venice.ai API key, for portraits of characters and pictures of places. | venice.ai → Settings → API |

Access applications (Zero Trust → Access → Applications), each with a policy allowing your emails:
- **Real site:** a self-hosted application for `yourdomain/admin` and `yourdomain/admin/*` (only the admin part; the rest stays public).
- **Staging, simplest:** Workers & Pages → mixednuts → **Access** → Protect this Worker behind Access → **Previews only**, policy **Cloudflare account** (members of your Cloudflare account; this dialog offers no single emails). Its AUD tag is on the application it creates under Zero Trust → Access → Applications. Worker-level Access blocks WebSockets, so on staging the viewer checks for new hours every 30 seconds instead of live.
- **Staging, with live updates:** instead, a self-hosted application for the staging hostname, with a policy Include → Emails.

Not secret, in `wrangler.jsonc`: `TICK_MINUTES` (default tick interval for new worlds), `DAILY_BUDGET_USD` (Claude spending per world per day before it pauses itself; $1 on the real site, $20 on staging for play-testing) and `DAILY_PICTURE_BUDGET_USD` (Venice spending per world per day; $0.50 and $3). Optional: `VENICE_IMAGE_MODEL` for portraits and places (default `seedream-v5-pro`, $0.06) and `VENICE_EDIT_MODEL` for moments (default `seedream-v5-pro-edit`, $0.06 plus $0.00345 per extra reference picture); ids and prices at docs.venice.ai/models/image.
