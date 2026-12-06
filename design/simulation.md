# Simulation: a world that runs on its own

**Status:** design draft, nothing built yet. This is the starting point for shaping the idea together; every number below is an estimate to revisit.

## The idea

You give mixednuts a **seed**, and a small world comes to life: a place, a handful of characters, a situation. It then runs **on its own**, one tick at a time, whether anyone is watching or not. Through the website you **watch** it unfold live, read its history, peek into characters' private thoughts, and **perturb** it now and then: a storm, a stranger, a rumour.

Claude does the thinking: characters decide what to do, and a narrator settles what actually happens and writes it up. Our code only keeps the books.

## Building blocks (Cloudflare, free plan)

| Piece | What it does here |
| --- | --- |
| **Durable Object** (one per world) | Holds the world: its state, characters, memories and full history, in its own SQLite database. |
| **Alarm** on the Durable Object | The clock. Each alarm runs one tick, then sets the next one. |
| **WebSocket** to the browser | Pushes each tick to whoever is watching, live. |
| **Static site** (`dist/`) | The viewer. Heavy work (maps, animation, charts) happens in the browser. |
| **Claude API** | Characters on Claude Haiku 5.5, the narrator on Claude Sonnet 5.5. Paid from the monthly API credits of the owner's Max plan. |
| **Cloudflare Access** | Login (Google or emailed one-time code) for the parts that change things or spend money. |

**Limits that shape the design:**
- **CPU:** 10 ms per invocation on the free plan. Waiting for Claude doesn't count, so a tick only spends CPU on building prompts and saving results (a few ms). Anything heavy runs in the browser.
- **Wall time:** an alarm may run 15 minutes, so slow replies are fine.
- **Outgoing requests:** at most 50 per invocation, and 6 waiting for a response at once, so character calls go out in small batches.
- **Storage:** 1 GB per Durable Object on the free plan, years of ticks of text.
- **How often a world can tick:** there's no minimum interval. Each Durable Object holds one alarm at a time and sets the next one when a tick ends. The free plan's daily allowance is what counts: 100,000 Durable Object requests (alarms included) and 13,000 GB-s of duration. A Durable Object is billed at 128 MB while awake, so a tick that waits ~30 s for Claude costs ~3.75 GB-s: about **3,400 ticks a day across all worlds**, one every ~25 s. Claude credits run out long before that, so the real limit is cost. Watchers stay cheap if the WebSockets use the Hibernation API (no duration while idle).
- **Failed ticks:** alarms retry up to 6 times on an uncaught error, so the tick handler catches errors and always schedules the next alarm itself.

## A world

- **Seed:** a short prompt ("a fishing village the winter the lighthouse went dark") plus a random number. The same seed starts the same world. Claude expands it once into the world bible and the first characters.
- **World bible:** setting, rules, tone. Fixed after creation.
- **Characters:** name, personality, goals, relationships, where they are, what they carry, their private memories.
- **State:** places, objects, time of day, weather: plain data our code can check.
- **Archive:** every tick, intention, event and intervention, kept forever for the website. Claude never sees it whole.

## A tick

1. **Who acts:** characters in the middle of things act every tick. Sleeping, travelling or far-off characters act every few ticks, and an event nearby wakes them.
2. **Characters decide (Haiku 5.5, one call each, in batches):** each one sees only their own memories and what they can perceive right now, and answers with an **intention** ("I sneak into the granary"), plus a private thought.
3. **Rules check (our code):** simple bookkeeping: who is where, who has what, what is possible.
4. **Narrator resolves (Sonnet 5.5, one call):** sees all intentions and the world, settles conflicts (two people reach for the same knife), decides what actually happens, and writes the tick's prose.
5. **Memories update:** each character learns only what they witnessed.
6. **Save and broadcast:** write to the archive, push to the viewers, set the next alarm.

Intentions are private, outcomes are shared, so secrets, lies and misunderstandings happen on their own.

## Memory: keeping the prompt small forever

The prompt is rebuilt every tick from layers. It never contains the full history, so its size stays about the same on day 1 and day 300.

| Layer | Content | Changes |
| --- | --- | --- |
| 1. World bible | Rules, seed, setting, tone | Never (cached) |
| 2. Characters | Who they are, their goals | Rarely (cached) |
| 3. Story so far | Chapter summaries | Every ~50 ticks |
| 4. Recent events | Last ~10 ticks in full | Every tick |
| 5. Now | Current state and any interventions | Every tick |

- Every ~50 ticks, the narrator folds the oldest recent events into a new **chapter**. When chapters pile up, they're compressed into **ages**. The chronicle is readable on the site.
- Each character keeps their own memories the same way (vivid recent ones, summarised older ones), so they hold grudges and remember favours.
- We manage memory ourselves rather than using the API's automatic compaction: the prompt stays stable for caching, the summaries become part of the site, and costs stay flat.

**Prompt caching:** layers 1–2 are a fixed prefix, marked for caching. A cache entry lasts 5 minutes by default; if ticks are further apart, use the 1-hour cache.

## Interventions (you, as a minor god)

- **Events:** "a storm hits", "a stranger arrives", "the well runs dry". Queued and handed to the narrator at the next tick.
- **Whispers:** a thought or dream planted in one character's mind.
- **Clock:** pause, resume, change the tick speed, run one tick now.
- **New world:** start another seed. Each world is its own Durable Object, so several can run side by side.

## The website

- **Live view:** the latest tick's prose, a map or scene of the world (drawn in the browser), who is where.
- **Characters:** click one to see their mind: private thoughts, intentions, memories. You see the plots before they happen.
- **Chronicle:** chapters and ages, and the full archive to scroll back through.
- **God panel:** interventions and the clock (login required).

## Who can do what

| Path (example) | Who |
| --- | --- |
| `/sim/…` watch and read | Everyone, or only approved emails while it's early |
| `/sim/…/admin` interventions, new worlds | Approved emails only (Cloudflare Access) |

Access is set up in the Cloudflare dashboard. The Worker also checks the login itself before anything that changes a world or calls Claude, so a forgotten address (workers.dev, a preview URL) can't be used to spend credits.

## Cost (rough)

Claude Haiku 5.5: $0.10 per million tokens in ($0.01 cached), $0.50 out. Claude Sonnet 5.5: $2 in ($0.10 cached), $10 out.

| Per tick | Estimate |
| --- | --- |
| One character (Haiku, ~5k tokens in mostly cached, ~300 out) | ~$0.0003 |
| Narrator (Sonnet, ~8k in mostly cached, ~800 out) | ~$0.013 |
| A tick with 8 characters | ~$0.016 |

| Tick every | Ticks a month | Cost a month (8 characters + narrator) |
| --- | --- | --- |
| 10 minutes | ~4,300 | ~$70 |
| 20 minutes | ~2,200 | ~$35 |
| 1 hour | ~720 | ~$12 |

The narrator's prose is most of the cost. To stay well inside the $100 monthly credits: slower ticks, a shorter narrator reply on quiet ticks, or several quiet ticks summarised in one. Safety nets: a daily budget the world checks before each tick (it pauses itself when spent), a separate Console workspace with its own spend limit, and no purchased credits, so requests simply stop when the monthly credits are used up.

## Open questions

- **Genre and scale** of the first world: a village, a spaceship, an office, an island of animals?
- **Tick speed:** minutes or hours? Should the world sleep at night (ours or theirs)?
- **Public or private** watching to begin with?
- **What the viewer looks like:** text first, or a map or picture from the start?
- **Can visitors intervene,** maybe by voting, or only you?
- **Endings:** do worlds end, or run forever?

## Building it in steps

1. **One world, text only:** a seed, a Durable Object, alarm ticks, a narrator-only tick (one Sonnet call), a page that shows the latest ticks live. Login on the admin path.
2. **Characters with their own minds:** intention calls on Haiku, private memories, the character view.
3. **Memory layers:** chapters, ages, caching, the chronicle page.
4. **Interventions:** the god panel.
5. **Polish:** map or scene in the browser, several worlds, budget display.

Before step 1 the site needs a Worker (today it only serves static files) and a build that can bundle it, keeping the staging look and version line described in `CLAUDE.md`.
