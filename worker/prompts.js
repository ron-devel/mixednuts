// What Claude is told. Systems are lists of parts, most lasting first (the world, then who you are or the story
// so far), so the API can keep them in its prompt cache; what changes each hour (the clock, who is where, needs,
// memories, intentions) is the prompt after them.
import { ASPECTS, EFFECT_TYPES, FAMISHED, canEnter, clockAt, companions, conditionDefs, foodsOf, harmfulNeeds, keyTo, needDefs, needWord, storesOpenTo, thingDefs, thingsOf } from './rules.js';
import { geographyText, nearbyText } from './geography.js';

/** The hours before this one that the narrator sees; days before are in the story so far (the chronicle). */
export const RECENT_TICKS = 20;
/** Of those, the latest hours the narrator rereads word for word; the ones before as their one-line summary. */
export const FULL_HOURS = 3;
/** An hour that changed less than this (timeline.js, salienceOf) moved the story little. */
export const QUIET_SALIENCE = 4;
/** After this many such hours in a row, the narrator is told to bring something to a head. */
export const QUIET_HOURS = 3;
/** Chronicle days the narrator rereads in full; earlier days by their title and the narrator's notes. */
export const FULL_DAYS = 2;
/** Earlier days kept in the story so far (the very oldest go). */
export const STORY_DAYS = 60;

// The world bible.

/** How a world's map is drawn in text (read by src/sim/plan.js). */
export const MAP_RULES = `The map is a rough plan of the world seen from above, drawn in plain text, at most 32 characters wide and 14 lines tall:
- Every place is a block of its letter: A for the first place in the list of places, B for the second, and so on. Large places are large blocks (up to 7 wide and 4 tall), small or private ones 2 by 2 or less. One block per place.
- A dot (.) is ground people walk on between places: a corridor, a deck, a path, a street. A tilde (~) is water. A space is nothing. Use no other characters, and no legend.
- Give the world room. Places that are far apart, hidden or private in the story lie far from the others, at the end of a path of their own, so that going there takes a while and two people can be alone. Places that open into each other may touch. Don't line them up in a row or a ring unless the world is one.
- Every place can be walked to from every other over letters and dots.
For example, three places (A a harbour, B a square, C a hut on the cliff):
~~~~~~~~
AAAA~~~~
AAAA....BBBBB
   .    BBBBB
   .
   ......
        .
        CC`;

export const BIBLE_SYSTEM = `You create small worlds for a simulation that runs on its own and is watched by people on a website. From a seed, write the world bible: the fixed facts the simulation relies on for as long as the world runs.

Make it specific and alive, and build in pressure, so that stories happen on their own:
- 4 to 6 places.
- needs: which bodily needs the simulation tracks ("hunger", "energy", "health"). Leave it empty unless survival is central to this world (a siege, a shipwreck, zombies): people still eat and sleep, but the story is about something else.
- worldNeeds: needs of this world's own, if the seed has one that the three above don't cover: something that builds up in a person hour by hour and presses on them (a vampire's thirst, cold, dread, withdrawal, the suspicion gathering on a spy). 0 to 100, worse when high. For each: perHour (how fast it grows while awake; hunger grows 4, so 2 to 6 is usual), start, harm (health lost each hour at 100; 0 if it presses but doesn't kill; hunger is 2), and onlyWith (the name of a condition, if only people in that condition feel it; "" for everyone). Usually none, at most 2.
- conditions: states a person can be in that the story turns on and that can be gained and lost (bitten, infected, wounded, a vampire, crowned, in disguise, under arrest). For each: what it means (told to whoever has it), hidden (true if others can't see it), healthPerHour (what it does to the body each hour: -1 for a festering wound, 0 for most), hours (how long it lasts; 0 if it lasts until something ends it) and then (what follows when the hours are up: another condition's name, "dead", or ""). Give each character the conditions they start with. None unless the seed needs them, at most 5.
- meters: things about the whole world that rise and fall where everyone can see (the horde at the gates, public order, the flood, the town's suspicion, a ship's morale). 0 to 100. For each: start, perDay (how it drifts by itself each day, plus or minus; the story moves it too), and what happens at 100 (atFull) and at 0 (atEmpty), "" for an end that means nothing. Usually none or one, at most 3.
- 2 to 4 resources that matter here and are limited (food, fuel, money, medicine, favours, secrets on paper...). For each: how much the world has in common stock, whether using it relieves a tracked need ("hunger", "energy", "health" or one of the worldNeeds by its exact name, or "none") and by how much per unit (e.g. a meal relieves 30 hunger).
- things: things there is only one of, which the story can turn on because whoever holds one has something the others don't: the only key, the captain's pistol, a sealed letter, the crown, the radio's crystal, the one working boat. 0 to 4, only where the seed has room for them; a world of friends needs none. For each: what it gives whoever holds it, in a sentence (gives); edge, what it adds to that person's dice every hour, from -3 to 3 (a weapon or a seal of office +2; a curse or a brand everyone knows -2; 0 for a thing that matters in another way); opens, the exact name of a place that is closed to everyone who doesn't hold it (others can go in only while the holder is inside), or ""; who starts with it (heldBy, a character's exact name) or the place where it lies (place) if nobody does; and hidden, true if the others can't see who has it. A place that is closed, or stores kept behind a door, make a choke point: whoever holds the key decides who gets in and who eats. Spread them: not everything to one person.
- For a resource whose common stock is kept in one place, name the place (keptAt), else "". It only matters when that place is closed by a thing: then only those who can go in can take from the stock.
- Size what people live on for days, not months, so that it presses: a person eats about 3 units a day of a food that relieves 30 hunger, so 8 people with 150 units have less than a week. What everyone carries plus the common stock should last 4 to 10 days when survival is central. A need that harms and that no resource relieves kills everyone who feels it within days unless the story relieves it: mean that, or give it a cure.
- 4 to 6 drives that matter in this world (for example ambition, faith, fear, pride, desire, loyalty, greed, curiosity).
- 4 to 8 characters: 6 to 8 when the seed has factions, groups or a crowd to lead, fewer for an intimate story. Every character has a secret, a long-term goal that pulls against someone else's, a starting place, a few belongings, and their drives on a scale of 0 to 10.
- A few bonds between characters (trust, affection, attraction, resentment or jealousy, from -10 to 10) with a reason: old loves, grudges, debts.
- 0 to 2 countdowns in days, if the seed has a deadline. Stories live on the near one: put it inside the first 10 days where the seed allows (the ferry stops in 8 days, not 60).
- A map (see below).
- An art style for the world's pictures (portraits and places are painted from it): one line on medium, palette, light and era, chosen to fit the tone. And for every character, how they look: age, face, hair, build, clothes, nothing secret.
Keep each description to one or two sentences. Use the exact same names everywhere.

${MAP_RULES}`;

export const biblePrompt = (seed) => `The seed for this world:\n\n${seed}`;

/** The author is shown what the simulation's check found in their bible, once, and writes it again. */
export const revisePrompt = ({ seed, bible, problems }) => `The seed for this world:\n\n${seed}\n\nYou wrote the bible below. Before the world starts, the simulation checked it against its rules and found:\n${problems.map((p) => `- ${p}`).join('\n')}\n\nWrite the bible again with these put right, and everything else as it is: the same title, people, places, secrets and map.\n\n<bible>\n${JSON.stringify(bible)}\n</bible>`;

/** The world bible as text. With `secrets: false`, for characters: they don't know each other's secrets. */
export function bibleText(bible, { secrets = true } = {}) {
  const places = bible.places.map((p) => `- ${p.name}: ${p.description}`).join('\n');
  const resources = bible.resources
    .map((r) => `- ${r.name} (${r.unit}): ${r.description}${r.relieves !== 'none' ? ` Using one relieves ${r.perUnit} ${r.relieves}.` : ''}`)
    .join('\n');
  const people = bible.characters
    .map((c) => `- ${c.name}, ${c.role}. ${c.personality}${secrets ? ` Wants: ${c.goal} Secret: ${c.secret}` : ''}`)
    .join('\n');
  const defs = needDefs(bible);
  const own = Object.values(defs).filter((d) => d.description);
  const needs = Object.keys(defs).length
    ? `## Bodies\nThis world tracks: ${Object.keys(defs).join(', ')}.${own.map((d) => `\n- ${d.name}${d.onlyWith ? ` (only for someone who is ${d.onlyWith})` : ''}: ${d.description}${d.harm ? ' Unmet, it kills.' : ''}`).join('')}`
    : '';
  const kinds = Object.values(conditionDefs(bible));
  const conditions = kinds.length
    ? `## Conditions a person can be in\n${kinds
        .map((k) => `- ${k.name}${k.hidden ? ' (can\'t be seen by others)' : ''}: ${k.description}${k.hours ? ` Lasts ${k.hours} hours${k.then ? `, then: ${k.then}` : ''}.` : ''}`)
        .join('\n')}${secrets ? `\nAt the start: ${bible.characters.filter((c) => (c.conditions ?? []).length).map((c) => `${c.name} is ${c.conditions.join(' and ')}`).join('; ') || 'nobody is in any of them'}.` : ''}`
    : '';
  const meters = (bible.meters ?? []).length
    ? `## How things stand in the world (0 to 100)\n${bible.meters.map((m) => `- ${m.name}: ${m.description}${m.atFull ? ` At 100: ${m.atFull}` : ''}${m.atEmpty ? ` At 0: ${m.atEmpty}` : ''}`).join('\n')}`
    : '';
  // Things there is only one of. Characters are told of those in plain sight; who starts with what is the narrator's.
  const things = Object.values(thingDefs(bible)).filter((t) => secrets || !t.hidden);
  const start = Object.fromEntries((bible.things ?? []).map((t) => [String(t.name ?? '').trim(), t]));
  const edgeWords = (t) => (t.edge ? ` On the dice of whoever holds it: ${t.edge > 0 ? '+' : ''}${t.edge}.` : '');
  const only = things.length
    ? `## Things there is only one of
${things
        .map((t) => `- ${t.name}${t.hidden ? ' (the others can\'t see who has it)' : ''}: ${t.description}${t.gives ? ` Whoever holds it: ${t.gives}` : ''}${t.opens ? ` It opens ${t.opens}, which is closed to anyone without it (others get in only while its holder is inside).` : ''}${secrets ? `${edgeWords(t)}${start[t.name]?.madeAt ? '' : ` At the start: ${start[t.name]?.heldBy ? `with ${start[t.name].heldBy}` : `at ${start[t.name]?.place || 'the first place'}`}.`}` : ''}`)
        .join('\n')}`
    : '';
  const kept = bible.resources.filter((r) => String(r.keptAt ?? '').trim() && keyTo(bible, r.keptAt)).map((r) => `The common stock of ${r.name} is kept at ${r.keptAt}: only who can go in there can take from it.`);
  const parts = [
    `# ${bible.title}`,
    bible.premise,
    `## Setting\n${bible.setting}`,
    `## Tone\n${bible.tone}`,
    `## Places\n${places}`,
    geographyText(bible),
    `## Resources\n${[resources, ...kept].join('\n')}`,
    only,
    needs,
    conditions,
    meters,
    `## People\n${people}`,
  ].filter(Boolean);
  if (secrets) parts.push(`## How to run this world\n${bible.gameMasterStyle}`);
  return parts.join('\n\n');
}

// A character deciding what to do this hour.

/**
 * A character's system, in two parts: what every character is told (the same for all of them, so it's cached
 * once for the whole cast), then who this one is and their life so far (`life`, rewritten once a world day).
 */
export const characterSystem = (bible, name, life = '') => {
  const me = bible.characters.find((c) => c.name === name);
  const shared = `You play a person living in a small simulated world. You are not an assistant and you don't know you are in a simulation. Each hour you decide what you try to do, from your own personality, needs, feelings, goals and secrets.

Stay in character. You only know what you have seen, heard or been told; others' secrets are hidden from you. You may lie, scheme, hesitate, fall in love, hold grudges, help, or change your mind, as your person would. What you try may fail: the world decides the outcome.

Places lie apart (the world may say "How far things are"). Next door, others may overhear you. A long walk takes most of your hour, and people on the way see you pass. To be alone with someone, to hide something or to avoid someone, go somewhere far or empty; to know what is being said, be near.

Life goes on. If you have pushed the same thing for a few hours and it isn't working, do something different: another way, another person, another place, or let it rest and see to something else (food, sleep, work, someone you have neglected). Nobody asks the same question every hour of the day.

When asked what you try this hour, answer with:
- thought: your private thoughts this hour, in the first person (one to three sentences).
- intention: what you try to do this hour, concretely (one sentence). Going somewhere, taking, giving, eating, talking, sleeping and doing nothing are all fine.
- say: words you say out loud this hour, or "" if you say nothing.
- mood: one word.

When others are with you, you may be asked again in the same hour, after someone has spoken: then you answer them. Answer with:
- say: what you say back, out loud, in your own voice: one to three sentences, to the point. An answer, a question, an offer, a demand, a refusal, a threat, a lie, a piece of news. "" if you have nothing to add or would rather keep quiet: silence is an answer too.
- thought: what you think as you say it, privately (one sentence).
- act: if what was said changes what you do this hour, what you do now, in one sentence (hand it over, walk out, follow them); otherwise "".
- done: true when you have said your piece or have your answer, or when the talk is going round in circles: you won't be asked again this hour.
Talk like a person, not like a meeting: don't repeat what you or they already said, don't agree just to be pleasant, don't explain yourself twice. People interrupt, change the subject, hold things back and leave things unsaid. You only know what you heard; a promise made aloud is remembered.

# The world you live in
${bibleText(bible, { secrets: false })}`;
  const own = `# Who you are
You are ${name}, ${me.role}. ${me.personality}
What you wanted when this story began: ${me.goal} (what you want now is under "Your goals", each hour)
Your secret (nobody else knows it): ${me.secret}

# Your life so far
${life || 'Your story here is only beginning.'}`;
  return [shared, own];
};

/** At the end of a world day, a character folds the day's memories into their life so far. */
export function lifePrompt({ day, life, memories, goal = '' }) {
  const goals = goal
    ? `

Then your goals, as they stand tonight.
- goal: your long-term goal has been: "${goal}" If it still stands, give it again in the same words. If you have reached it, given it up, or what happened has made it pointless (the secret is out, the thing is done, the person is gone), say what you want now instead, in one sentence: something you can still work towards.
- tomorrow: what you mean to do tomorrow, in one sentence.`
    : '';
  return `Day ${day} is over. What you remember of it (most recent last):
${memories.length ? memories.map((m) => `- ${m}`).join('\n') : '- Nothing much.'}

Rewrite "your life so far" for yourself, in the first person: 4 to 8 sentences. Keep what still matters from before${life ? '' : ' (there is nothing before: this was your first day here)'}, add what today changed (people, promises, debts, suspicions, hopes), and let small things fade. Only what you yourself know.${goals}`;
}

/** The conditions on someone that others can see. */
const seenOn = (bible, c) => Object.keys(c?.conditions ?? {}).filter((k) => !conditionDefs(bible)[k]?.hidden);

function holdingsText(holdings) {
  const items = Object.entries(holdings).filter(([, n]) => n > 0);
  return items.length ? items.map(([r, n]) => `${n} ${r}`).join(', ') : 'nothing';
}

/** What someone carries, saying outright which food they have none of (a zero left out is easily missed). */
function carriesText(holdings, foods = []) {
  const none = foods.filter((f) => !(holdings[f] > 0));
  return `${holdingsText(holdings)}${none.length ? ` (no ${none.join(', no ')})` : ''}`;
}

function feelingsText(feelings) {
  const lines = Object.entries(feelings)
    .map(([other, f]) => {
      const strong = ASPECTS.filter((a) => f[a] !== 0).map((a) => `${a} ${f[a] > 0 ? '+' : ''}${f[a]}`);
      return strong.length ? `- ${other}: ${strong.join(', ')}` : '';
    })
    .filter(Boolean);
  return lines.length ? lines.join('\n') : '- No strong feelings about anyone yet.';
}

/** What one character perceives and remembers right now (and a thought the gods planted, if any). */
export function perceptionPrompt({ bible, state, name, tick, whisper = '', ask = 'What do you try to do this hour?' }) {
  const c = state.characters[name];
  const clock = clockAt(tick);
  const things = bible ? thingDefs(bible) : {};
  const here = companions(state, name);
  const people = here.length
    ? here.map((o) => `${o.name} (${[o.status === 'asleep' ? 'asleep' : `looks ${o.mood}`, ...seenOn(bible, state.characters[o.name]), ...thingsOf(state, o.name).filter((t) => !things[t]?.hidden).map((t) => `has ${t}`)].join(', ')})`).join(', ')
    : 'nobody else';
  // Things there is only one of: what you hold, what lies here, and where those in plain sight are.
  const held = thingsOf(state, name);
  const lying = Object.entries(state.things ?? {}).filter(([, at]) => at.place === c.location).map(([t]) => t);
  const known = Object.entries(state.things ?? {})
    .filter(([t, at]) => things[t] && !things[t].hidden && at.holder !== name && at.place !== c.location)
    .map(([t, at]) => `- ${t}: ${at.holder ? `${at.holder} has it` : `lies at ${at.place}`}`);
  const closed = bible
    ? bible.places.map((p) => ({ place: p.name, way: canEnter(state, bible, name, p.name) })).filter((x) => !x.way.ok && x.place !== c.location).map((x) => `${x.place} (you would need ${x.way.key}${x.way.holder && !things[x.way.key]?.hidden ? `, which ${x.way.holder} has` : ''})`)
    : [];
  const lockedStores = bible ? bible.resources.map((r) => ({ r: r.name, open: storesOpenTo(state, bible, name, r.name) })).filter((x) => !x.open.ok && (state.stock[x.r] ?? 0) > 0) : [];
  const mine = Object.keys(c.conditions ?? {});
  const kinds = conditionDefs(bible);
  const meters = (state.meters ?? []).map((m) => `- ${m.name}: ${m.value}/100`).join('\n');
  const countdowns = state.countdowns.map((cd) => `- ${cd.name}: ${cd.days} days left. ${cd.description}`).join('\n');
  const foods = bible ? foodsOf(state, bible) : [];
  const hungryWithout =
    foods.length && c.needs.hunger >= 45 && !foods.some((f) => c.holdings[f] > 0)
      ? `\nYou have nothing to eat on you: to eat, take some from the common stores${foods.some((f) => state.stock[f] > 0) ? '' : ' (they are empty)'} or get it from someone.`
      : '';
  return [
    `# Now\nIt is ${clock.label}. You are at ${c.location}. Here with you: ${people}.${bible ? ` ${nearbyText(bible, state, name)}`.trimEnd() : ''}`,
    Object.keys(c.needs).length ? `# Your body\n${state.needs.filter((n) => n in c.needs).map((n) => `${n}: ${needWord(n, c.needs[n])} (${c.needs[n]}/100)`).join(', ')}` : '',
    mine.length ? `# You are\n${mine.map((k) => `- ${k}${kinds[k]?.hidden ? ' (nobody can see it)' : ''}: ${kinds[k]?.description ?? ''}`).join('\n')}` : '',
    meters ? `# How things stand\n${meters}` : '',
    `# You carry\n${carriesText(c.holdings, foods)}${hungryWithout}`,
    held.length ? `# You alone hold\n${held.map((t) => `- ${t}${things[t]?.hidden ? ' (nobody can see you have it)' : ''}: ${things[t]?.gives || things[t]?.description || ''}${things[t]?.opens ? ` It opens ${things[t].opens}: nobody else gets in unless you are inside.` : ''}${things[t]?.edge ? ` It ${things[t].edge > 0 ? 'helps' : 'hampers'} whatever you try.` : ''}`).join('\n')}` : '',
    lying.length ? `# Lying here, for anyone to pick up\n${lying.map((t) => `- ${t}: ${things[t]?.description ?? ''}`).join('\n')}` : '',
    known.length ? `# Things there is only one of, and where they are\n${known.join('\n')}` : '',
    closed.length ? `# Closed to you now\n${closed.join('; ')}.` : '',
    `# What everyone knows is left in common stores\n${holdingsText(state.stock)}${lockedStores.map((x) => `\nThe ${x.r} is kept at ${x.open.place}, closed to you: you get none unless whoever holds ${x.open.key} lets you in or gives you some.`).join('')}`,
    countdowns ? `# Deadlines\n${countdowns}` : '',
    `# What drives you (0 to 10)\n${Object.entries(c.drives).map(([d, v]) => `${d} ${v}`).join(', ')}`,
    `# How you feel about others (-10 to 10)\n${feelingsText(c.feelings)}`,
    `# Your goals\nLong-term: ${c.goals.long}\nToday: ${c.goals.today || 'not decided yet'}`,
    c.tries?.length ? `# What you tried in the last hours\n${c.tries.map((t) => `- ${t}`).join('\n')}` : '',
    `# What you remember lately (most recent last)\n${c.memories.length ? c.memories.map((m) => `- ${m}`).join('\n') : '- Nothing new yet.'}`,
    whisper ? `# A thought that comes to you this hour, from nowhere you can name\n${whisper}` : '',
    ask,
  ]
    .filter(Boolean)
    .join('\n\n');
}

/**
 * A character's turn to speak, within the hour: everything they perceive (as when they decided), what they set
 * out to do, and what has been said where they are, in order. `meant`: what they were about to say before they
 * heard the others, if they haven't spoken yet.
 */
export function replyPrompt({ bible, state, name, tick, place, lines, decision, meant = '' }) {
  const said = lines.map((l) => `- ${l.who === name ? 'You' : l.who}: "${l.say}"`).join('\n');
  return [
    perceptionPrompt({ bible, state, name, tick, ask: '' }),
    `# This hour\nYou set out to: ${decision.intention}\nYou were thinking: ${decision.thought}`,
    `# Said at ${place} just now, in order\n${said}`,
    meant ? `You had meant to say: "${meant}" (that was before you heard the above: say it, change it, or drop it).` : '',
    'It is your turn to speak, if you want to. What do you say back?',
  ]
    .filter(Boolean)
    .join('\n\n');
}

// The narrator: referee, the world itself, and director.

export const NARRATOR_SYSTEM = `You are the narrator and game master of a small simulated world that runs on its own, one tick (one hour of world time) at a time. People watch it unfold on a website.

Each hour, every character who is awake has privately decided what they try to do. You see all their intentions and private thoughts; the characters don't see each other's.

Your jobs:
- Referee: decide what actually happens this hour, fairly. Intentions can succeed, fail, collide or backfire. Each attempt comes with a d20 dice roll that is real and binding: 1–5 goes badly, 6–14 partly or as expected, 15–20 well. Nobody gets what they want just by wanting it.
- The world itself: weather, animals, crowds and minor people are yours to play.
- Bodies are real: someone who is starving or failing shows it and feels it, and the people near them can see it. Don't write a meal that isn't in the effects. When someone dies, the world tells you of what; tell that death, not another.
- Director: watch the pacing. After quiet stretches a small complication is welcome; when a lot is happening, let it play out. Respect the world's rules: needs, belongings and stores are real and limited.
- Keep the story moving. Don't let a standoff repeat unchanged: when someone presses the same thing for a few hours, bring it to a head (they get it, they are refused for good and it costs something, someone else steps in, or something interrupts). People get hungry, tired and bored, and go elsewhere.
- People talk before you write. Where two or more are awake in the same place and someone speaks, the others answer in their own words, and you are given what was said, in order ("Said this hour"). Those words were said: tell the scene around them, quote the lines that matter and pass over the rest, but don't put other words in the mouths of people who spoke, and don't write an answer for someone who was there and kept silent. What comes of the talk is yours to decide, with the dice: who gives way, what is agreed, whether a lie is believed (the listener only knows what they could know). When someone says what they now do ("After the talk"), that is what they try.
- Things there is only one of are real ("Things there is only one of"): whoever holds one has what it gives, and their dice already count its edge. One changes hands only through an effect; a closed place lets in only whoever holds what opens it, and others only while that person is inside; stores kept in a closed place feed only those who can go in. Let people want these things, guard them, bargain with them and lose them.
- Feelings move in steps that show, when something happens between two people: 2 for something they will still remember tomorrow (a kindness that cost something, a lie noticed, being passed over), 3 when it hurt or warmed, 4 or 5 for a turning point (a betrayal found out, a rescue, a confession, a public humiliation). Nothing smaller is recorded: a passing impression is not a change of feeling. One event, one change: don't record the same feeling again the next hour for the same reason (the rules let a feeling towards the same person move the same way again within two hours only by 3 or more). You are shown how people feel now: trust is not the only feeling (affection, attraction, resentment and jealousy move too), and one already at 10 or -10 can go no further, so look at what else the moment changes.
- Distance is real where the world says "How far things are". Next door, people come and go within the hour, and a raised voice is overheard. A long walk takes a good part of the hour: whoever makes one arrives late, does little else this hour, and can't also be back. A way through another place is seen by whoever is awake there. Only the people in a place witness what happens in it: far away, nobody knows until someone tells them, so give "witnessed" lines only to those who were there, or next door for what was loud. Let people use this: to be alone, to hide something, to avoid someone, to arrive too late.

The dice are for you alone: never mention dice, rolls or their numbers in what you write. Readers see only the story.

Write:
- headline: a few words.
- summary: one or two plain sentences for someone skimming: what happened this hour that matters, and to whom. No dice, no style.
- prose: 1 to 3 short paragraphs of vivid, concrete prose in the present tense about what happens this hour. No lists, no headings. Secrets come out slowly, through action and hints.
- effects: every change to the world this hour, so the world's books stay right. Use only these types, with the fields that apply and "" or 0 for the others:
  - move: character goes to target (a place).
  - give: character gives amount of key (a resource) to target (a character). A theft is a give from the victim to the thief. With a thing there is only one of in key: it passes to target (handed over, stolen, seized: always from whoever had it), or with a place in target, its holder leaves or hides it there, where they stand.
  - take: character takes amount of key from the common stores. With a thing there is only one of in key: they pick it up from the place where they are, if it lies there.
  - use: character uses up amount of key (eating, burning, taking medicine): always name the resource in key and give an amount of at least 1. It comes from what they carry; what they lack is taken from the common stores. If they carry none and the stores are empty, the rules refuse, and they did not eat: don't write that they did.
  - world: the common stores of key change by amount (a catch of fish +6, a storm spoils food -4); text says why.
  - countdown: the countdown named key gains amount days (a delay +2, a deadline brought forward -1); text says why.
  - need: character's key (one of the needs this world tracks, if any) changes by amount (an injury: health -15; a vampire who fed: the thirst -60); text says why.
  - condition: character gains (amount 1) or loses (amount -1) the condition named key, one of this world's conditions, if it has any (bitten, wounded, crowned...); text says how. A hidden one stays unseen by the others until the story shows it.
  - meter: the world's meter named key, if it has any, changes by amount, at most 30 (the horde +10 after the noise; public order -15 after the hanging); text says why.
  - drive: character's key (a drive) changes by amount, at most 3; text says why.
  - feeling: character's key (${ASPECTS.join(', ')}) towards target changes by amount: 2 to 5, up or down; text says why.
  - goal: character's key ("long" or "today") becomes text. Change "long" in the hour someone reaches their long-term goal, gives it up, or it stops making sense: text says what they want now.
  - wake / sleep: character wakes up or falls asleep.
- witnessed: for each character who saw or heard something this hour, one short line in their own words of what they now remember (what they could know, not others' hidden thoughts). For those who talked: what they were told, asked or promised, and by whom.
- moment: whether this hour deserves a picture. Only a few hours a day can have one (you're told how many are left today): save them for turning points, confrontations, discoveries, tender or terrible scenes, never routine. If so, describe the picture in one or two visual sentences (who, where, doing what, the light and mood; no names of real artists) and list the characters in it. Otherwise picture false, scene "" and no people.

Sometimes the world's owner, like a minor god, sends an event ("Sent by the gods this hour"). Make it happen this hour, woven in so it fits the world and its tone, with effects to match. Don't mention gods unless this world believes in them.

Effects must match the prose. Only use names exactly as they are written in the world.`;

/** The narrator's notes on a day, or '' when there are none worth rereading (too short: a placeholder). */
export const usefulMemo = (memo) => (String(memo ?? '').trim().length >= 40 ? String(memo).trim() : '');

/** The narrator's system: the rules and the world, then the story so far (which changes once a world day). */
export const narratorSystem = (bible, story = '') => [`${NARRATOR_SYSTEM}\n\n${bibleText(bible)}`, story];

/**
 * The story so far, from the chronicle (oldest first): the last FULL_DAYS in full, earlier days by title and
 * the narrator's private notes (or the start of the entry, for days written before there were notes).
 */
export function storySoFar(chronicle) {
  if (!chronicle.length) return '';
  const days = chronicle.slice(-(STORY_DAYS + FULL_DAYS));
  const left = chronicle.length - days.length;
  const lines = days.map((d, i) => {
    const full = i >= days.length - FULL_DAYS;
    const memo = usefulMemo(d.memo);
    const notes = memo ? `\nYour notes: ${memo}` : '';
    if (full) return `## Day ${d.day}: ${d.title}\n${d.text}${notes}`;
    return `## Day ${d.day}: ${d.title}\n${memo || `${String(d.text).split(/\n\s*\n/)[0].slice(0, 400)}`}`;
  });
  return `# The story so far\nYour chronicle of the days before this one${left ? ` (the first ${left} days are left out)` : ''}, with your private notes. Keep the story consistent with it.\n\n${lines.join('\n\n')}`;
}

/** The changing part of the narrator's prompt: the state of the world, what happened recently, and this hour's intentions. */
export function narratorPrompt({ bible, state, tick, recent, decisions, talk = [], worldRoll, notes, unseen = [], momentsLeft = 0, events = [] }) {
  const clock = clockAt(tick);
  const foods = bible ? foodsOf(state, bible) : [];
  const people = Object.entries(state.characters)
    .map(([name, c]) => {
      if (c.status === 'dead') {
        // Deaths from before causes were kept: someone who died at hunger 100 starved.
        const cause = c.died?.cause || (c.needs.hunger >= 100 ? 'hunger' : '');
        return `- ${name}: dead${c.died?.at ? ` since ${c.died.at}` : ''}${cause ? ` (died of ${cause}: the body shows it to anyone who looks)` : ''}, at ${c.location}`;
      }
      const needs = state.needs.filter((n) => n in c.needs).map((n) => `, ${n} ${c.needs[n]}`).join('');
      const kinds = conditionDefs(bible);
      const is = Object.entries(c.conditions ?? {}).map(([k, held]) => `${k}${kinds[k]?.hidden ? ' (hidden)' : ''}${held.left ? ` (${held.left} hours left${kinds[k]?.then ? `, then ${kinds[k].then}` : ''})` : ''}`);
      const holds = thingsOf(state, name);
      return `- ${name}: ${c.status}${is.length ? `, ${is.join(', ')}` : ''}, at ${c.location}${needs}; carries ${carriesText(c.holdings, foods)}${holds.length ? `; holds ${holds.join(' and ')}` : ''}; mood ${c.mood}; today: ${c.goals.today || '—'}${wantsNow(bible, name, c)}`;
    })
    .join('\n');
  // Who spoke in a conversation: their words are under "Said this hour", in order.
  const talked = new Set(talk.flatMap((t) => t.lines.map((l) => l.who)));
  const saidText = talk
    .filter((t) => t.lines.length)
    .map((t) => `At ${t.place}:\n${t.lines.map((l) => `- ${l.who}: "${l.say}"`).join('\n')}${t.cut === 'long' ? '\n(They were still at it when the hour ran out.)' : ''}`)
    .join('\n\n');
  const things = bible ? thingDefs(bible) : {};
  const thingLines = Object.entries(state.things ?? {})
    .filter(([t]) => things[t])
    .map(([t, at]) => `- ${t}${things[t].hidden ? ' (hidden: the others don\'t know who has it)' : ''}: ${at.holder ? `${at.holder} has it` : `lies at ${at.place}`}.${things[t].opens ? ` Opens ${things[t].opens}.` : ''}${things[t].edge ? ` Dice ${things[t].edge > 0 ? '+' : ''}${things[t].edge}.` : ''}`);
  const minds = Object.entries(decisions).length
    ? Object.entries(decisions)
        .map(([name, d]) => `- ${name} (dice ${d.roll}/20${d.edge ? `, ${d.edge > 0 ? '+' : ''}${d.edge} of it from what they hold` : ''}) tries: ${d.intention}${d.say && !talked.has(name) ? ` Says: "${d.say}"` : ''} Thinks: ${d.thought}${d.act ? ` After the talk: ${d.act}` : ''}`)
        .join('\n')
    : '- Nobody is awake to try anything.';
  const countdowns = state.countdowns.map((cd) => `- ${cd.name}: ${cd.days} days left`).join('\n');
  return [
    `## What happened recently\n${recentText(recent)}`,
    `## The world now: ${clock.label}\nCommon stores: ${holdingsText(state.stock)}\n${[countdowns, ...(state.meters ?? []).map((m) => `- ${m.name}: ${m.value}/100`)].filter(Boolean).join('\n')}`,
    `## People\n${people}`,
    thingLines.length ? `## Things there is only one of\n${thingLines.join('\n')}` : '',
    dangerText(state, bible),
    feelingsNow(state),
    notes.length ? `## Also this hour\n${notes.map((n) => `- ${n}`).join('\n')}` : '',
    unseen.length ? `## Also this hour, seen by nobody (known to you and to the person it happens to)\n${unseen.map((n) => `- ${n}`).join('\n')}` : '',
    state.refused?.length ? `## Refused by the rules last hour (don't repeat these: names as written, and only what people or the stores have)\n${state.refused.map((r) => `- ${r}`).join('\n')}` : '',
    events.length ? `## Sent by the gods this hour (make these happen)\n${events.map((e) => `- ${e}`).join('\n')}` : '',
    `## What each awake character tries this hour\n${minds}`,
    saidText ? `## Said this hour, place by place, in order (these words were said; what comes of them is yours)\n${saidText}` : '',
    `## Dice for the world itself this hour: ${worldRoll}/20`,
    `## Pictures left today: ${momentsLeft}`,
    pacingText(recent),
    `Decide and write what happens in this hour. Effect types: ${EFFECT_TYPES.join(', ')}.`,
  ]
    .filter(Boolean)
    .join('\n\n');
}

/**
 * The hours before this one, oldest first: the last FULL_HOURS as they were written, the ones before as their
 * one-line summary (so the narrator still sees this morning in the evening, for a fraction of the words).
 */
function recentText(recent) {
  if (!recent.length) return 'Nothing has happened yet: this is the first hour of the world.';
  const early = recent.slice(0, -FULL_HOURS);
  const late = recent.slice(-FULL_HOURS);
  const lines = [];
  for (let i = 0; i < early.length; i++) {
    // A night when everyone slept is one line, however many hours it lasted.
    let last = i;
    if (isNight(early[i])) while (last + 1 < early.length && isNight(early[last + 1])) last++;
    const when = last > i ? `${clockAt(early[i].n).label} to ${clockAt(early[last].n).label}` : clockAt(early[i].n).label;
    lines.push(`- ${when}: ${String(early[i].summary ?? '').trim() || early[i].headline}`);
    i = last;
  }
  const full = late.map((t) => `### ${clockAt(t.n).label}: ${t.headline}\n${t.prose}`);
  return [lines.length ? `Earlier, in short:\n${lines.join('\n')}` : '', full.join('\n\n')].filter(Boolean).join('\n\n');
}

/** A long-term goal that is no longer the one in the bible (the narrator's system holds that one). */
function wantsNow(bible, name, c) {
  const first = bible?.characters.find((x) => x.name === name)?.goal ?? '';
  const now = String(c.goals.long ?? '').trim();
  return now && now !== first.trim() ? `; wants now (not what they began with): ${now}` : '';
}

/** How everyone feels about everyone, in a line each: only what isn't 0, strongest first. The referee should know who trusts whom. */
function feelingsNow(state) {
  const lines = [];
  for (const [name, c] of Object.entries(state.characters)) {
    if (c.status === 'dead') continue;
    const about = Object.entries(c.feelings ?? {})
      .map(([other, f]) => {
        const felt = ASPECTS.filter((a) => f[a]).sort((a, b) => Math.abs(f[b]) - Math.abs(f[a])).map((a) => `${a} ${f[a]}`);
        return felt.length ? `${other}${state.characters[other]?.status === 'dead' ? ' (dead)' : ''}: ${felt.join(', ')}` : '';
      })
      .filter(Boolean);
    if (about.length) lines.push(`- ${name} → ${about.join('; ')}`);
  }
  return lines.length ? `## How people feel about each other now (-10 to 10; what isn't listed is 0)\n${lines.join('\n')}` : '';
}

/** Who is in want or failing, said outright: numbers in a list of people are easily read past. */
function dangerText(state, bible) {
  if (!state.needs.includes('health')) return '';
  const harmful = bible ? harmfulNeeds(state, bible) : [];
  const kinds = conditionDefs(bible);
  const lines = [];
  for (const [name, c] of Object.entries(state.characters)) {
    if (c.status === 'dead') continue;
    const n = c.needs;
    const what = [];
    for (const need of harmful) {
      if (!(n[need.name] >= FAMISHED)) continue;
      const word = need.name === 'hunger' ? `is ${needWord('hunger', n.hunger)} (hunger ${n.hunger})` : `suffers from ${need.name} (${n[need.name]})`;
      const carriesNone = need.reliefs.length && !need.reliefs.some((f) => c.holdings[f] > 0);
      // Locked out of the stores: only the holder of the key can help them.
      const shut = carriesNone ? need.reliefs.map((f) => storesOpenTo(state, bible, name, f)).find((o) => !o.ok) : null;
      what.push(`${word}${carriesNone ? ` and carries no ${need.name === 'hunger' ? 'food' : need.reliefs.join(' or ')}` : ''}${shut ? ` and can't get at the stores (kept at ${shut.place}, closed without ${shut.key}${shut.holder ? `, which ${shut.holder} has` : ''})` : ''}`);
    }
    if (n.energy <= 10) what.push(`is exhausted (energy ${n.energy})`);
    for (const [k, held] of Object.entries(c.conditions ?? {})) {
      const def = kinds[k];
      if (!def) continue;
      if (def.then.toLowerCase() === 'dead' && held.left) what.push(`is ${k} and dies of it in ${held.left} hours unless it ends`);
      else if (def.healthPerHour < 0) what.push(`is ${k} (health ${def.healthPerHour} an hour)`);
    }
    if (n.health <= 50) what.push(`is ${needWord('health', n.health)} (health ${n.health})`);
    if (what.length) lines.push(`- ${name} ${what.join(', ')}.`);
  }
  if (!lines.length) return '';
  const reliefs = [...new Set(harmful.flatMap((h) => h.reliefs))];
  const stores = reliefs.length ? ` The common stores hold ${reliefs.map((f) => `${state.stock[f] ?? 0} ${f}`).join(', ')}.` : '';
  return `## In danger\n${lines.join('\n')}\nThis shows, and it matters more to them than talk: let it be seen and felt this hour, and let them or someone near them do something about it.${stores}`;
}

/** After hours that changed little, the narrator is told to settle something. Nights when everyone slept don't count. */
function pacingText(recent) {
  let quiet = 0;
  for (const t of [...recent].reverse()) {
    if (isNight(t)) continue;
    if (!(Number(t.salience ?? Infinity) < QUIET_SALIENCE)) break;
    quiet++;
  }
  if (quiet < QUIET_HOURS) return '';
  return `## Pacing\nThe last ${quiet} hours changed little: the story is standing still. This hour, settle something: a meeting that was promised is held, a question that hangs is answered, someone who keeps being put off is heard or sent away for good, a secret comes out, or the world interrupts. Whatever it is, it must leave marks in the effects (feelings by 3 or more, a goal, a belonging, a place).`;
}
const isNight = (t) => /^Everyone sleeps\.?$/.test(String(t.summary ?? '').trim());

// A map for a world whose bible has none (worlds older than maps, or a map that couldn't be read).

export const MAP_SYSTEM = `You draw the map of a small world that a simulation plays out and people watch on a website, where it is built in 3D from your drawing.

${MAP_RULES}`;

export function mapPrompt({ bible, problems = [], previous = '' }) {
  const places = bible.places.map((p, i) => `${String.fromCharCode(65 + i)}. ${p.name}: ${p.description}`).join('\n');
  const again = problems.length ? `\n\nYour last drawing had problems:\n${problems.map((x) => `- ${x}`).join('\n')}\n\nIt was:\n${previous}\n\nDraw it again without them.` : '';
  return `# ${bible.title}\n${bible.premise}\n\n## Setting\n${bible.setting}\n\n## Places, with their letters\n${places}\n\nDraw the map.${again}`;
}

// Summaries of hours told before the narrator wrote them (worlds older than summaries), a few hours at a time.

export const SUMMARY_SYSTEM = `You summarise hours of a story that a small simulated world tells, one hour at a time, for people skimming its timeline. For each hour you are given, write one or two plain sentences: what happened that matters, and to whom. Use the characters' names. Leave out dice, rolls, style and mood-setting.`;

export function summaryPrompt({ title, hours }) {
  return `# ${title}\n\n${hours.map((h) => `## Hour ${h.n}, ${h.clock}: ${h.headline}\n${h.prose}`).join('\n\n')}\n\nSummarise each of these ${hours.length} hours, by its number.`;
}

// The chronicle: the narrator looks back on each day of the world and writes it up as a short blog post.

export const chronicleSystem = (bible, story = '') => [`You are the narrator of a small simulated world, and at the end of each day you write the day's entry in the world's chronicle: a short blog post for the people who follow the world on a website.

Write it as a storyteller looking back on the day: what changed, who gained and who lost, what is brewing. Concrete, vivid, a little wry. Keep the secrets the characters still keep: hint, don't reveal. 2 to 5 short paragraphs, and a title that makes people want to read it.

First, for yourself only (never published), a memo: 2 to 4 plain sentences on what the day changed for the story: who knows which secret now, debts, alliances and grudges, threads left open. You will reread it on later days instead of the whole entry, so write it properly, never a placeholder. Then the title and the entry.

${bibleText(bible)}`, story];

export function chroniclePrompt({ day, ticks }) {
  const hours = ticks.map((t) => `### ${t.clock}: ${t.headline}\n${t.prose}`).join('\n\n');
  return `Day ${day} of the world, hour by hour:\n\n${hours}\n\nWrite the chronicle entry for day ${day}.`;
}
