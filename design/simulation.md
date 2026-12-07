# Simulation: a world that runs on its own

**Status:** step 1 (below) is built: one world ticks, narrated by a free placeholder until a Claude key is set. Later steps are still design. This is the starting point for shaping the idea together; every number below is an estimate to revisit.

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
2a. **People in the same place talk (Haiku, a few small calls; see "Talk within the hour"):** they answer each other's words in turn, and may change what they mean to do.
3. **Rules check (our code):** simple bookkeeping: who is where, who has what, what is possible.
4. **Narrator resolves (Sonnet 5.5, one call; see "The narrator is the game master"):** sees all intentions and the world, settles conflicts (two people reach for the same knife), decides what actually happens, and writes the tick's prose.
5. **Memories update:** each character learns only what they witnessed.
6. **Save and broadcast:** write to the archive, push to the viewers, set the next alarm.

Intentions are private, outcomes are shared, so secrets, lies and misunderstandings happen on their own.

## Pressure: needs, resources, drives and goals

- **Routine is automatic:** someone awake and very hungry (hunger 70) who carries food eats one along the way, whatever else they do that hour.
- **Nobody starves beside food (v35):** from hunger 80, where it starts to cost health, a person eats one without being told, from the common stores if they carry none, asleep or not. And when the narrator writes that someone eats, the books follow: what they don't carry is taken from the common stores, and "eats" with no resource named means the food where the world has one kind. Real hunger begins when the stores are empty. Before this, a character on the liner starved to death in her sleep with 168 rations in the stores, while the story said she ate.
- **Starving is slow:** hunger from 80 costs 1 health an hour, at 100 it costs 2 (about two days from full health), so there is time to see it and help. A death is noted with its cause ("has died of hunger, asleep, at …") and kept, so the story tells the death that happened.
- **The narrator is told who is in danger:** anyone famished, exhausted or at half health or less is listed outright with what they lack, and both the narrator and the characters see "no Ration Bricks" rather than a zero left out.
- **Healing:** sleep gives back 2 health an hour unless very hungry or exhausted.
- **The narrator learns from the rules:** it is told what the rules refused last hour.
- **No loops:** each character sees their last four tries; they're told to change tack when something isn't working, and the narrator to bring a standoff to a head. **Pacing (v35):** every hour has a score for how much it changed (the timeline's salience); after three told hours in a row under 4, the narrator's prompt gains a "Pacing" section telling it to settle something this hour and leave marks in the effects. On the liner this would have fired 9 times in 116 told hours.

A model left alone tends to be polite: conflicts soften, everyone gets along, things drift. Pressure written into the world keeps it moving, and gives the viewer something to show.

**Kept by our code (hard facts, can't be talked away):**
- **Resources:** food, firewood, money, medicine, boats, whatever the bible says matters, and who owns how much. They run down by rules each tick (people eat, fires burn), and scarcity is a seed's best friend (the last ferry, the long winter).
- **Bodies (only when the world is about survival):** hunger, energy, health. The bible lists which ones a world tracks, and leaves the list empty unless survival is central (a siege, a shipwreck, zombies, the polar station). Tracking them costs nothing in code; the cost is putting them in every prompt and having the narrator manage them, so a world about love or ambition doesn't. Tracking hunger or energy brings health with it. People still sleep in every world (23:00 to 06:00): a night when everyone sleeps passes without any Claude call.
- **Countdowns:** deadlines from the seed ("the ferry stops in 60 days"), visible to everyone.
- **A world's own rules (v39): needs, conditions and meters from the bible.** Hunger, energy and health are the three the code knows; a seed about vampires, a plague or spies needs others, so the bible can define them and the code runs them like the rest.
  - **Needs of its own** (`worldNeeds`): something that builds up in a person hour by hour, 0 to 100, worse when high (a vampire's thirst, cold, dread, the suspicion on a spy). Each has a rate, a start, a harm (health an hour at 100, half from 80; 0 if it presses but doesn't kill) and optionally a condition it belongs to (only vampires thirst). A resource can relieve one by name. One that harms is seen to like hunger: used along the way, taken from the common stores from 80.
  - **Conditions** (`conditions`): states a person can be in, gained and lost (bitten, wounded, a vampire, crowned, in disguise). Each says what it means (told to whoever is in it), whether it is hidden, what it does to health each hour, how long it lasts and what follows (another condition, death, nothing). The narrator gives and takes them with a `condition` effect. Hidden ones are known to the bearer, the narrator and admins only: the public page, timeline and change chips never show them, and a hidden condition turning (the bite becoming a vampire) is told to the narrator as "seen by nobody".
  - **Meters** (`meters`): numbers about the whole world, 0 to 100, in plain sight (the horde at the gates, public order, the town's suspicion). Each drifts by itself once a day, the narrator moves it with a `meter` effect (at most 30 an hour), and reaching 100 or 0 is announced once with what the bible says happens.
  - Worlds from before this have none of it and run as they did. Not yet: who is awake at night (everyone still sleeps 23:00 to 06:00), and moving a meter or giving a condition from the god panel (send an event and the narrator does it).

**Kept as numbers, changed by the narrator (soft, with reasons):**
- **Drives** per character, 0–10: ambition, faith, fear, pride, desire, loyalty, greed, curiosity…, chosen per world by the bible.
- **Relationships** per pair: trust, affection, attraction, resentment, jealousy. Love triangles and grudges come out of these on their own.
- Each tick the narrator may propose changes ("Ana's trust in Bram −2: he lied about the letter"). Our code clamps them, keeps the reason, and the history is visible.
- **Feelings move in steps that show (v36).** A change is 2 to 5 (2: remembered tomorrow; 3: it hurt or warmed; 4 or 5: a turning point); a change of 1 is counted as 2. After a feeling towards someone has moved, it moves the same way again within two hours only by 3 or more: otherwise the rules refuse it and the narrator is told. The narrator also sees how everyone feels about everyone now (what isn't 0), so it knows what is already at the end of the scale and that trust is not the only feeling. Why: on the liner the narrator moved the same feeling by 1, hour after hour, for the same reason ("her grief arrives a beat too neat", four hours running), 209 of 211 changes were by 1, and four in five were trust. An hour played again from its record applies as recorded.

**Goals:** each character has a long goal (ambition) and a goal for today, and the bible makes some of them collide. Goals can be reached, abandoned or replaced. **Built (v37):** when a character looks back on the day (the same Haiku call that rewrites their life so far, so it costs nothing more), they also restate their long-term goal, keeping it in the same words if it stands and replacing it if they reached it, gave it up or events made it pointless, and say what they mean to do tomorrow, which becomes the next day's goal. The narrator can still change a goal in the hour it happens, and sees any long-term goal that is no longer the one in the bible. Before this, long-term goals never changed: on the liner Idris still wanted "the captain's log sealed" two days after he read it aloud. The dead no longer write a life.

**Why both:** the model is good at *why* (motives, feelings, surprises) and bad at bookkeeping over hundreds of ticks; code is the opposite. Numbers keep the story consistent, and they drive the viewer: a mood marker over each head, a hunger icon, a relationship web.

This belongs in step 2, together with characters having their own minds.

## Things there is only one of, and closed places (v43)

Stores are counted; a key, a seal or the only revolver is not. A bible can now list **things** (`worker/rules.js`), usually none to three, and only where one person holding one changes what the others can do.

- **A thing** has a name, what it gives its holder (told to everyone, so they know why it is worth having), and optionally: an **edge** on the holder's dice each hour (-3 to 3, a burden if negative), a place it **opens**, and whether it is **hidden** (then only its holder, the narrator and admins know where it is).
- **A closed place:** a place a thing opens is closed to everyone without it. The holder walks in; anyone may enter while the holder is inside (they were let in). A move anywhere else is refused with the reason, which names the key and who has it.
- **Locked stores:** a resource can be **kept at** a closed place. Then only people who can get in can take from the common stock or eat from it, also when the code feeds the hungry on its own. This is how one person comes to decide who eats.
- **Changing hands:** a thing is given (by its holder, to someone in the same place), left where the holder stands, or picked up from where it lies. Nobody takes it from a holder: that is the holder giving it, willingly or because the narrator ruled they lost it. When a holder dies, what they held lies where they fell.
- **Who is told what:** each mind sees what it holds, what lies where it stands, where the known things are, and which places and stores are closed to it now and why. The narrator sees all of it, with the edge noted on each roll.
- **The check at seeding** knows things: a thing that opens no known place, starts with an unknown person, gives nothing, or one person starting with every thing is flagged.
- **On the page:** a ◆ chip per thing among the stakes (who has it or where it lies), a ◆ on the holder's face, a tag on their card, "Closed to anyone without …" on the place, and a line in the hour's changes when one changes hands. Visitors never see hidden things.
- **A god can make one in a running world** ("Make a thing there is only one of" in the god panel): its name and what it gives, who has it or where it lies, the dice edge, the place it opens, the stock kept there, and whether it is hidden. That is how a world seeded before v43, like the liner, gets one.

## Talk within the hour (v43)

Until now each person said one line an hour, written without hearing anyone else's, and the narrator invented the conversation around them. Now people in the same place answer each other in their own voices, before the narrator tells the hour (`talkOf` in `worker/sim.js`).

- **When:** two or more awake people share a place and at least one of them means to say something. Everyone decides as before (one Haiku call each); those calls are unchanged.
- **How:** whoever rolled best speaks first, with the line they planned. Then one person at a time is asked to answer (a small Haiku call, `reply`): whoever was named in the last line, else the next in turn. They see everything said in the place so far and answer with what they say, what they think, what they now mean to do, and whether they are done. Saying nothing is allowed and usual.
- **What it changes:** the words are fact. The narrator gets them in order, place by place, and is told they were said: it tells what came of them and may not rewrite them. What someone means to do after the talk replaces their earlier intention, so a conversation can change the hour. Memories still come from the narrator, who writes for each person who talked what they were told, asked or promised, and by whom.
- **Against going round in circles:** at most 3 lines a person and 10 a place in an hour, and 12 answers an hour in the whole world (the free plan allows 50 outgoing requests per run of the Worker); a line that repeats what the same person already said counts as silence; silent twice, or saying they are done, ends their part; the talk ends when everyone has. Where a limit cut a talk short it is marked, and "How the world is doing" flags a world where most are.
- **Cost:** an answer is a Haiku call the size of a mind's, about $0.0003, so at most about $0.004 an hour on top of about $0.029 (an estimate from the liner's export, not measured yet with real talk).
- **On the page:** the hour's story shows each conversation in order under "Said at …"; admins also see the thoughts behind the lines. Packs and exports carry it.
- **Not built:** private asides within a room (everyone present hears everything), and talk between places.

## Checked before it runs, watched while it runs (v40)

The liner taught that a world can be broken by arithmetic before anyone speaks (food for 47 days, deadlines 42 days off: nothing pressed), and that problems only showed in an export read by hand. Both are now code (`worker/check.js`, no model, no cost).

- **The bible is checked at seeding** (`checkBible`): names that match nothing (a character's place, condition or drive; a need that belongs to an unknown condition; a resource relieving a need the world doesn't track); stores of anything people live on that would last more than 14 days or less than a day and a half; nothing due within the first 10 days (a note, not a fault).
- **A dry run** (`dryRun`): the first 48 hours with the rules alone, nobody doing anything but eating what is there. Anyone who dies of arithmetic in the first day is a fault of the bible.
- **What is worth putting right goes back to the author once** (`reviseBible`, one more Opus call, only when something was found): the bible comes back changed in those points only, and is kept if it has fewer faults than before. What was sent back, and what the check still says, is kept with the world and in the flight recorder.
- **"How the world is doing"** on the admin tab (`GET /admin/api/world/health`, `healthOf`), from the last 72 hours: what the rules refuse and why, how many told hours changed little, how feelings move (how many, how big, which kind), how much people get about, who is in danger, how many days the stores last, who has no plan, whose long-term goal changed, and the cost by kind and per told hour. Orange lines on top say what needs a look (more than 12% refused, three quiet hours in a row, three in four changes of feeling the same kind or none of 3 or more, everyone in one place, someone famished, in poor health or dying of a condition, under two days of food).
- The bible's own calls are now counted with the world they made (they used to be cleared with the world before).

## The narrator is the game master

Like a tabletop game master (a D&D dungeon master), the narrator is more than a writer. It has three jobs:

- **Referee:** decides what actually happens when intentions meet the world: who gets the knife, whether the lie is believed. Fair, not scripted: characters' choices matter.
- **The world itself:** plays the weather, animals, crowds and minor people who have no mind of their own, and brings your interventions into the story in a way that fits.
- **Director:** keeps an eye on pacing. When things have been quiet for a while it can add a complication (a ship on the horizon, a letter arrives). When a lot is happening it lets things play out. It also decides who is drawn into a scene and wakes sleeping characters.

**Dice in code:** when chance matters, our code rolls the dice with the world's seeded random number generator and hands the result to the narrator ("the climb: 4 out of 20"). The game master can't fudge rolls, outcomes stay surprising even to it, and the same seed gives the same rolls.

Its guidance lives in the world bible (tone, how dark it may get, how often to stir things up), so different worlds can have different game masters: a gentle one for a cozy village, a cruel one for a shipwreck.

## Memory: keeping the prompt small forever

The prompt is rebuilt every tick from layers. It never contains the full history, so its size stays about the same on day 1 and day 300.

| Layer | Content | Changes |
| --- | --- | --- |
| 1. World bible | Rules, seed, setting, tone | Never (cached) |
| 2. Characters | Who they are, their goals, their life so far | Once a world day (cached) |
| 3. Story so far | The chronicle: last 2 days in full, earlier days by the narrator's notes | Once a world day (cached) |
| 4. Recent events | Last 3 hours in full, the 17 before in a line each | Every tick |
| 5. Now | Current state and any interventions | Every tick |

- **Built: the narrator's memory is the chronicle.** At the end of each world day the narrator writes the public entry and, for itself, a short memo (who knows which secret now, debts, alliances, open threads; admins see it under the entry). Every hour it rereads the story so far: the last 2 days in full, earlier days by title and memo (the oldest drop out after 60 days). Later, when days pile up: **chapters** and **ages** that fold many days into one.
- **Built: recent hours in two depths (v35).** The narrator rereads the last 3 hours word for word and the 17 before them as their one-line summaries (a night when everyone slept is one line). Before, it reread 10 hours in full: about two thirds of what it read each hour, and still too short to see the morning by evening, so promises made at breakfast were forgotten by supper.
- **Built: each character's life so far.** At the end of each world day every character (Haiku) rewrites a short first-person "life so far" from their old one and that day's memories, their own only; then only their last 6 memories are kept word for word (up to 40 during a day). So they hold grudges and remember favours for good, at a few calls a day.
- We manage memory ourselves rather than using the API's automatic compaction: the prompt stays stable for caching, the summaries become part of the site, and costs stay flat.

**Built: prompt caching.** Each system prompt is sent as parts, each a cache breakpoint with the 1-hour cache (hours are usually more than 5 minutes apart; writing costs 2× the input price, reading 0.05× on Sonnet and 0.1× on Haiku): for characters, first the world as all of them know it (the same for the whole cast, so it's written once), then who this one is and their life so far; for the narrator, the rules and the world, then the story so far. `cost.js` prices cache writes by how long they're kept.

## How big a world can be

Each character that acts in a tick adds about **$0.001**: ~$0.0003 for its own decision (Haiku) and ~$0.0008 of narrator reading and writing (Sonnet). The narrator itself costs ~$0.008 a tick on top.

For a simulation budget of **$50 a month** (half the monthly credits), all estimates:

| Tick every | Characters acting each tick |
| --- | --- |
| 10 minutes | ~6 |
| 20 minutes | ~14 |
| 1 hour | ~50 |

**Ways to go bigger:**
- **Not everyone acts every tick.** Characters on the side (asleep, travelling, at work) act every 5–10 ticks, so a world of 40 with 10 in the thick of things costs about as much as a world of 12.
- **Tiers of characters:**

  | Tier | How many | How they think | Cost |
  | --- | --- | --- | --- |
  | Main characters | ~10–20 | Their own Claude mind, memories and secrets | Per character |
  | Supporting characters | Dozens | One Haiku call plays a whole group ("the fishermen", "the council") | Per group |
  | Crowd | Hundreds or thousands | Plain rules in code or in the browser (schedules, needs, moods); the narrator only notices them when something interesting happens | Nothing |

- **Scenes instead of one narrator.** Characters in different places are resolved in separate scenes: quiet scenes on Haiku, the important scene and the chapters on Sonnet, so the narrator's cost grows slowly with the cast.

**Cloudflare limits:** at most 50 outside requests per tick and 6 waiting at once, so 20 characters means about 4 batches of ~10 s each, a ~40 s tick. Alarms may run 15 minutes, and the daily duration allowance still covers hundreds of such ticks.

**Suggested first world:** 6–8 main characters, a village of ~50 people as a crowd, a tick every 20–30 minutes: about $20–30 a month.

## Interventions (you, as a minor god) (built)

- **Events:** "a storm hits", "a stranger arrives", "the well runs dry". Queued and handed to the narrator at the next tick.
- **Whispers:** a thought or dream planted in one character's mind.
- **Stores and deadlines:** change the common stores or move a countdown, at once (the narrator is told the next hour).
- **A thing there is only one of** (v43): a key, a seal, a weapon, given to someone or left somewhere, at once; see "Things there is only one of".
- **How it is built:** the `interventions` table in the world; events and whispers wait until the next hour runs (a whisper until the next hour its person is awake) and are marked with the hour that delivered them; waiting ones can be cancelled; "and run the hour now" ticks at once. A whisper comes into the character's prompt as a thought from nowhere and is remembered; events go to the narrator under "Sent by the gods this hour", and even wake it at night. The timeline marks hours the gods touched (whispers only for admins) and they count towards salience.
- **Clock:** pause, resume, change the tick speed, run one tick now.
- **New world:** start another seed. Each world is its own Durable Object, so several can run side by side.

## The website

- **One screen (built, v29):** the scene and the hour's story side by side (stacked on a phone), so nothing needs scrolling to follow the world.
  - **Head:** title, premise, then the stakes as chips: the clock coloured by the time of day, the time to the next hour, each deadline (orange in its last week) and the stores.
  - **Cast strip:** everyone's portrait with first name and mood; marks for asleep, hungry or hurt, dead. Click one to **follow** them: their bubble opens, the timeline fades the hours that aren't theirs and offers "their hour before" and "their next hour".
  - **The story panel** always shows the hour chosen on the timeline (the latest when watching now): headline, summary, picture, prose, then **Said this hour** (who said what, by place; admins also see thoughts and whispers) and **What changed** (moves, things changing hands, stores, deadlines, deaths; for admins also feelings, drives and goals). `changesOf` in `worker/timeline.js` makes that list from the hour's applied effects.
  - **Tabs below:** Chronicle, People (cards, each with "in their own words" across the hours), Hour by hour (one folded line per hour), The world, and for admins Feelings and Gods and admin.
- **Characters:** admins see minds: private thoughts, intentions, memories. Visitors see only what is said and done.
- **God panel:** interventions and the clock (login required), with idea buttons that fill the form.

### The scene: a little diorama in three.js

- **Look:** a model village on a table: low-poly, angled camera, soft shadows, day and night, weather. Simple shapes or free CC0 low-poly assets (for example Kenney's). Visually interesting, not AAA.
- **Life between ticks:** each tick gives every character a short **plan** ("walk to the well, talk to Ana, go home"). The browser plays it out over the tick's interval: walking along paths, idling, turning to talk. So the world moves all the time, even though Claude thinks only every 20 minutes or so.
- **Life-sim touches:** speech and thought bubbles with small icons above heads, a mood marker over each character, click someone to open their mind.
- **All in the browser,** so it costs Cloudflare nothing.
- **Built first: the 2D view** (`src/sim/views.js`, plain DOM and SVG). A plan of the world's places as rooms (with their pictures as backdrops) and everyone's portrait in the room they're in, gliding to the next room when they move; click a portrait for their card. For admins, "Who feels what": the cast on a circle, an arrow for the strongest feeling each way (colour per aspect, width per strength, dashed when negative), with a legend and a plain list. In 2D the rooms are still a grid in the bible's order; the 3D scene is built from the bible's map (see step 5).

## Archive, export and replay

- **Everything is kept** in the world's database: every tick, thought, intention, dice roll, intervention, and every Claude call (see "Flight recorder").
- **Export** (admins): the whole world as one JSON file, flight recorder included (every prompt and reply, nine tenths of the file). It is for looking into how a world went, not for watching it. Sent row by row as a stream, because a long world's export is too big for one message between the Worker and the world.
- **Replay pack (built, v42)** (admins): a zip to watch a world again anywhere, without a server: `world.json` (the bible and how it ended), `timeline.json` (every hour: where everyone was, what was said, what changed), `hours.json` (the story as told), the chronicle and the pictures. Two kinds: **what visitors see**, and **with secrets** (thoughts, feelings, secrets, the dice, the narrator's notes). Neither has the flight recorder or what the world cost. Any unzip opens it; text is deflated, pictures are stored as they are (`src/sim/zip.js`, our own, about 130 lines).
- **Replay page:** `/sim/?replay` is the viewer fed from a pack instead of the live world: choose the file or drop it on the page, and it starts at the first hour with the timeline to scrub or play. Nothing is asked of the server. `?replay=/some/file.zip` opens a pack kept on the site itself, so a finished world can be published as a static file (Cloudflare takes files up to 25 MiB).
- **The whole world, to carry on elsewhere (built, v44)** (admins): a third download, a zip with everything a world needs to go on: the bible, where everything stands now with everyone's memories, every hour with its workings, the chronicle and the narrator's notes, the gods' doings (those still waiting too), the log, and the pictures themselves; optionally the flight recorder. It is the world at one moment: hours told while it is being sent are not in it. `world.json` says what it is (`format: "mixednuts-world"`), `meta.json` holds the world's settings and state, each table comes as files of a few rows (`ticks/000001.json`), each picture as its row and its file.
- **Continue a world from a file** (admins, "Gods and admin"; `POST /admin/api/world/import`, `importWorld`): the world in the file replaces the one running on that site and arrives paused, at the hour it was saved. Good for moving a world (staging to the real site, or to a computer with `npm run dev`), for a backup to restore, and for trying something risky on a copy. With the fake Claude the next hour told from a copy is the same, word for word and dice for dice, as on the original.
  - **All or nothing:** the file is read as it arrives (`unzipStream`, never held whole, so memory doesn't grow with the world) into tables of its own; only when all of it is there and adds up (the right kind of file, every hour, every picture, each checksum) does it take the world's place, in one transaction. A replay pack, a file cut short or a damaged one is refused and the world here stays as it was.
  - **What stays with the site:** today's spending on Claude and on pictures (loading a file can't reset the budget), the Cloudflare meter, and the keys: on a site without a Claude key, a world played by Claude pauses itself again when resumed and says why.
  - **Pictures get new numbers** above any the site has used, because browsers keep a picture by its number for a year.
  - **Limits:** Cloudflare takes at most 100 MB in one upload, and the free plan 100,000 rows written a day (a load writes each row twice, so the flight recorder of a long world may not fit; leave it out). Only from the end: the hourly snapshots don't hold memories, so a world can't go back to an earlier hour and take another road.
  - **Who:** admins only; the upload must be `application/zip`, a type a form on another site can't send, as the other admin requests must be JSON.
- **No email addresses in what is downloaded** (`worker/scrub.js`): the flight recorder says who started a world or sent something as a god, by login; in the export and the packs that reads "an admin", and who sent which intervention stays in the world.
- Claude doesn't answer the same way twice, so a replay plays back what happened rather than running it again. Starting a new world from the same seed gives a different story from the same beginning.

## The chronicle (built)

At the end of each world day the narrator (Sonnet) writes the day up as a short blog post: what changed, who gained and lost, what is brewing, secrets hinted at, not told. It's on the page above the hours, and is the start of the memory layers (step 3: chapters).

## Character blogs

Once a day, some main characters write a blog post in their own voice, from their own memories and with their own blind spots. Three characters describing the same week differently is half the fun. A few calls a day: cheap.

## Pictures (Venice.ai)

Uses the owner's Venice.ai API credits (key: the Cloudflare secret `VENICE_API_KEY`), with its own daily budget next to Claude's.

- **Built: portraits and places.** A world seeded with pictures on gets a portrait of every character and a picture of every place, once, at the start (4 at a time, after the first hours or with the admin's Paint button). `worker/venice.js` calls `POST /api/v1/image/generate` with `return_binary`, `safe_mode` on (the site is public) and the model in `VENICE_IMAGE_MODEL` (default Seedream V5 Pro, `seedream-v5-pro`, $0.06 at 1K; "anonymized": its maker may keep the prompt, without knowing who sent it). Pictures are kept in the world's own SQLite (a few MB a world) and served from `/api/world/pictures/<id>`.
- **Built: moments, 4 per world day at most.** The narrator marks an hour worth a picture (it's told how many are left today; code enforces the cap). The moment is drawn with `POST /api/v1/image/multi-edit` (default Seedream V5 Pro Edit, `seedream-v5-pro-edit`, $0.06 plus $0.00345 per extra reference; asked again with three references if five are refused) from the picture of the place and the portraits of the people in it, so faces stay the same, and shown with its hour.
- **Consistency:** one house style for every world, a dark noir comic for grown-up readers (`HOUSE_STYLE` in `worker/venice.js`, owner's call; it replaces the art style the bible still carries), and from the bible a look for every character (written by Claude, nothing secret). Every picture prompt is built from those, and Venice never sees minds, secrets or the story.
- **Repaint (admin):** after the style or model changes, paints every portrait and place again; the old ones stay until replaced, moments already painted stay as they are, and new moments are drawn from the new pictures.
- **Prices (December 2026):** no image model is free on the API; the cheapest are $0.01 (Z-Image Turbo, Chroma), Krea 2 Turbo $0.04, Krea 3 $0.07. Edit models take reference pictures: `POST /api/v1/image/multi-edit` with several input images (e.g. Grok Imagine Edit $0.03, Krea 3 Edit $0.07 plus $0.025 per extra picture).
- **Later:** pictures for the chronicle, character blogs. Hundreds of pictures would move to R2.

## Seeds to start from

A seed with tension built in makes a good world. Candidates:

1. **The last ferry:** a small island learns the ferry stops running in 60 days. Who leaves, who stays, who sabotages the ferry?
2. **Generation ship, year 212:** nobody alive has seen Earth. The ship's mind is quietly failing, and only the maintenance kid has noticed.
3. **The neutral tavern:** an inn on the border between two kingdoms at war. Spies, deserters and smugglers share tables; the innkeeper's one rule is no blood indoors.
4. **Winter at the station:** six researchers at a polar station at the start of six months of darkness, then a seventh arrives on the last flight, whom nobody ordered.
5. **The animal village that just invented money:** cozy, funny, and secretly about economics. The magpie opens a bank.
6. **Retired spies:** a seaside retirement home whose residents were all spies, on different sides. A new resident moves in.
7. **Last month of runway:** a five-person startup with 30 days of cash. Loyalty, pivots, a buyer who might be lying.
8. **The ghosts' house:** the characters are the ghosts of an old house, and a new family moves in. The ghosts disagree about what to do.

## Developing it together

- **Local loop:** `npm run dev` runs the Worker, Durable Objects and alarms on one machine with `wrangler dev`, including in a Claude cloud session, where a headless browser can screenshot the viewer and read its console. Without a key, worlds use the placeholder minds (simple rules: eat when hungry, take, ask, steal, search, talk, wander).
- **A fake Claude (built, `scripts/fake-claude.mjs`):** a small local server that answers like the Claude API, pointed at by the real Claude code (the SDK's base URL, `ANTHROPIC_BASE_URL`). Tests script its replies to make characters do exactly what a test needs (a theft, a refusal, an API error) at no cost, through the real request and parsing code (`worker/sim.test.mjs`). `npm run dev:fake` runs the site with it, so a "Claude" world can be seeded locally. Real Claude runs are then only needed to judge the writing.
- **Flight recorder:** each world records every Claude call (model, prompt, reply, tokens, cost, time taken, errors) next to its ticks. When something goes wrong on staging, export the world and hand it over: it says exactly what happened.
- **Cloudflare's logs:** `wrangler.jsonc` turns on Workers Logs, so errors show up in the dashboard (**Workers & Pages → mixednuts → Logs**) to copy from. Later, a read-only Cloudflare API token would let a Claude session query them itself, and an Access service token would let it download exports from behind the login.
- **No deploys from a session:** pushing to `staging` stays the only way anything goes live.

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

1. **One world that ticks, text only:**
   - The site gets a Worker next to its static files (Wrangler bundles it), keeping the staging look and version line from `CLAUDE.md`.
   - One world in a Durable Object, with its archive and flight recorder in SQLite.
   - An alarm ticks every N minutes; each tick is one narrator call. A placeholder narrator (no key, no cost) stands in until a Claude key is set; with one, the narrator is Claude Sonnet 5.5, and the world's bible is written by Claude from the seed.
   - A page that shows the ticks arriving live, and an export button.
   - Admin (seed, pause, resume, tick now) only for approved emails: the Worker checks Cloudflare Access's signed token itself, because Workers with static files don't receive `ctx.access`.
   - A daily budget: the world pauses itself when the day's Claude spending reaches it.
2. **Characters with their own minds, under pressure (built):** intention calls on Haiku, private memories, resources, optional body needs, countdowns, drives, relationships and goals; the narrator's effects are checked and clamped by `worker/rules.js`; character cards on the page, and each mind and each hour's workings for admins. Tested with the fake Claude.
   - Code: `rules.js` (the world's rules), `prompts.js`, `claude.js` (Claude's minds), `placeholder.js` (free minds), `sim.js` (one hour), `world.js` (storage, clock, views).
   - Not yet: characters who stay awake at night.
3. **Memory layers (built):** the chronicle with the narrator's notes as the story so far, each character's life so far, prompt caching. Not yet: chapters and ages for long-running worlds.
   - Also: a rough meter of the world's Cloudflare use today (requests, duration, storage against the free plan) on the admin page.
4. **Interventions (built):** the god panel (events, whispers, stores, deadlines), in the admin section.
5. **The scene (built):** the 2D map, the web of feelings, and a three.js diorama (`src/sim/scene3d.js`, three.js served from `/vendor/three/`, copied there by the build): places as platforms on a ring with their pictures standing behind, everyone a small jointed figure with their portrait for a head (see Figures below); light by the world's hour, lamps at night; drag to turn, click someone for their card.
   - **The timeline (built):** every hour keeps a snapshot of the world after it (where everyone is, states, belongings, needs, feelings, stores) and a salience score (feelings and drives moved, things changing hands, new goals, deadlines, deaths, pictured hours). The page shows an hour per bar, a scrubber, turning points and Play; choosing an hour shows the map, 3D scene and web as they were, with that hour's story. Hours from before snapshots existed are rebuilt by replaying each hour's recorded effects from the bible's start (`worker/timeline.js`), checked against the real world where the replay ends. Feelings in snapshots are for admins only.
   - **Summaries (built):** the narrator writes one or two plain sentences per hour (the gist, for skimming), shown on the timeline as you scrub, at the head of each hour and in the list. Hours told before summaries existed get one from Haiku, 15 hours a call, in the background (nights need none). The dice are never mentioned in the prose.
   - **Bubbles (built):** click someone (2D or 3D) for a bubble over them: mood, needs as bars, where they are and what they carry, what they said this hour; for admins also what they thought, tried and were whispered, with Card and Whisper buttons. "Voices" shows a speech bubble over everyone who spoke in the hour shown: three lines (all of it on hover), each in the nearest spot that covers no other bubble and no face; with no such spot, a small "…" that opens on hover or tap. Timeline rows carry each hour's voices (said aloud for everyone; thoughts for admins).
   - **Places (built):** click a place in 3D to fly in to it ("Whole world" flies back); pan with right-drag, Shift-drag, two fingers or the arrow keys, kept over the world. In 2D, click a room to make it full width.
   - **Matrix (built):** next to the web, the same feelings as a matrix: a row per who feels, a column per about whom, five small bars per cell.
   - **Figures (built, v31):** `src/sim/figure.js` builds each person from a few shapes (coat, legs, arms with elbows; height, build and a long coat from their name; smaller when the bible says they are a child) and moves them in code, so the loops follow the simulation: walking to the next place (down to the ground and up again, longer for longer ways), hand gestures in bursts when they spoke in the hour shown, a bearing from the mood's words (low, tense, hot, bright, firm or calm), a hand on the belly when very hungry, a limp when hurt, on their back with a drifting "z z" asleep, grey when dead. Over the stance, **idle variations** (v34): time is cut into stretches of 6 to 11 seconds, each person their own length so nobody falls into step, and most stretches hold one short thing drawn for the bearing (calm: a glance over the shoulder, a stretch, sitting down for a while; tense: peering both ways, rubbing hands, a shiver; hot: a jabbed finger, turning away, a kick; and so on, 20 in all, in `BITS` and `IDLES`); gestures of speech pause while one plays. No model files and no licences. Skinned models (glTF with clips) could replace the shapes later: CC0 packs (Quaternius, Kenney) may live in a public repository; Mixamo's files may be used in a project but not handed on as files, which a public repository does.
   - **The map (built, v32):** the bible carries a rough plan of the world drawn in text by its author: a block of letters per place (A is the first place in the list), dots for paths, `~` for water, at most 36 by 18 (`MAP_RULES` in `worker/prompts.js`; read by `src/sim/plan.js`, which the Worker and the 3D scene share). The 3D world is built from it, 3 units a character: a floor per place in the shape drawn, with its picture on the edge that has nothing behind it, paths and water between; people walk along floors and paths (shortest way over the grid), so far places take a while to reach. A world without a usable map (older worlds, or a drawing the reader rejects) gets one from a small call to the bible's author on its next alarm, asked once more with the reader's complaints; failing that it stays on the old ring. "Draw map" in the admin row asks for a new one; "The world" shows the drawing.
   - **Distance in the story (built, v33):** `worker/geography.js` works out from the map how far every place is from every other, by the cells walked between them: next door (0 or 1), a short walk (up to 6), a long walk (more, or no way drawn), and which places the way passes through. The bible text every mind reads gets a section "How far things are"; each character is also told what is near them now and whether they hear someone next door (how many, not who). The narrator is told that a long walk takes a good part of the hour and that only people in a place witness what happens there; characters are told to go far to be alone and near to overhear. One rule is kept by code: someone whose way led through another place is remembered by whoever stayed there awake ("I saw Idris pass through…"), and knows they were seen. Worlds without a usable map get none of this.
   - Not yet: plans played out between ticks, the 2D map laid out from the same plan.
6. **Extras:** character blogs, pictures, replay, several worlds.
