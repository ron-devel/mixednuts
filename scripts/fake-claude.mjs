// A fake Claude: a local server that speaks enough of the Messages API for the simulation, so tests and local
// runs need no key and cost nothing, and we decide what the characters do. Point the Worker at it with
// ANTHROPIC_BASE_URL (`npm run dev:fake` does), or start it from a test with `startFakeClaude({ respond })`.
//
// `respond({ kind, request, system, prompt, name })` gives the reply for one call: an object (the JSON the
// model would write), or { refusal: true }, or { error: 500, message }. `kind` is 'bible', 'decision',
// 'reply' (a turn in the hour's talk), 'narration', 'chronicle', 'life' or 'summaries'; `name` is the character,
// for decisions, replies and lives.
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

const kindOf = (request) => {
  const props = request.output_config?.format?.schema?.properties ?? {};
  if ('premise' in props) return 'bible';
  if ('intention' in props) return 'decision';
  if ('done' in props) return 'reply';
  if ('effects' in props) return 'narration';
  if ('text' in props && 'title' in props) return 'chronicle';
  if ('life' in props) return 'life';
  if ('summaries' in props) return 'summaries';
  if ('map' in props) return 'map';
  return 'unknown';
};

const textOf = (content) => (typeof content === 'string' ? content : (content ?? []).map((b) => b.text ?? '').join(''));

export async function startFakeClaude({ respond = defaultResponder, port = 0 } = {}) {
  const calls = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const send = (status, payload) => {
      res.writeHead(status, { 'content-type': 'application/json', 'request-id': `req_fake_${calls.length}` });
      res.end(JSON.stringify(payload));
    };
    if (req.method !== 'POST' || !req.url.startsWith('/v1/messages')) return send(404, { type: 'error', error: { type: 'not_found_error', message: 'Not found' } });

    const request = JSON.parse(body);
    const system = textOf(request.system);
    const prompt = textOf(request.messages?.at(-1)?.content);
    const call = { kind: kindOf(request), request, system, prompt, name: system.match(/# Who you are\nYou are ([^,]+),/)?.[1] ?? '' };
    calls.push(call);
    const reply = await respond(call);
    const usage = { input_tokens: Math.ceil((system.length + prompt.length) / 4), output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
    const message = (content, stop_reason, extra = {}) =>
      send(200, { id: `msg_fake_${calls.length}`, type: 'message', role: 'assistant', model: request.model, content, stop_reason, stop_sequence: null, usage, ...extra });

    if (reply?.error) return send(reply.error, { type: 'error', error: { type: 'api_error', message: reply.message ?? 'Fake failure' } });
    if (reply?.refusal) return message([], 'refusal', { stop_details: { type: 'refusal', category: 'cyber', explanation: 'Fake refusal' } });
    // Like the real API, every required field is there: scripts written before a field existed get a blank one.
    const schema = request.output_config?.format?.schema;
    const blank = { string: '', number: 0, boolean: false, array: [], object: {} };
    for (const key of schema?.required ?? []) if (reply && !(key in reply)) reply[key] = blank[schema.properties[key]?.type] ?? '';
    const text = JSON.stringify(reply);
    usage.output_tokens = Math.ceil(text.length / 4);
    return message([{ type: 'text', text }], 'end_turn');
  });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  return { url, calls, close: () => new Promise((resolve) => server.close(resolve)) };
}

/**
 * For local runs: a world of four in a lighthouse town; characters do small, plausible things and the
 * narrator moves them around and writes what they did. Replace it in tests to script what happens.
 */
export async function defaultResponder({ kind, prompt, name }) {
  if (kind === 'bible') {
    const { placeholderBible } = await import('../worker/placeholder.js');
    // Asked to put right what the check found: the same bible, with the stores cut to size.
    const before = prompt.match(/<bible>\n([^]*)\n<\/bible>/)?.[1];
    if (before) {
      const bible = JSON.parse(before);
      return { ...bible, resources: bible.resources.map((r) => (r.worldStock > 100 ? { ...r, worldStock: 20 } : r)) };
    }
    const seed = prompt.replace(/^The seed for this world:\s*/, '');
    const bible = { ...placeholderBible(seed), premise: `A world from the fake Claude, grown from "${seed}".`, needs: [] };
    // A seed with "feast" in it: bread for months, which the check should catch and have put right.
    if (/feast/i.test(seed)) return { ...bible, needs: ['hunger'], resources: bible.resources.map((r) => (r.name === 'bread' ? { ...r, worldStock: 900 } : r)) };
    // A seed with "key" in it: one key that opens the place where the bread is kept, and a lucky coin lying about.
    if (/\bkey\b/i.test(seed)) {
      const [keeper] = bible.characters;
      const store = bible.places[0].name;
      return {
        ...bible,
        needs: ['hunger'],
        resources: bible.resources.map((r) => (r.name === 'bread' ? { ...r, worldStock: 30, keptAt: store } : r)),
        things: [
          { name: 'the Storehouse Key', description: 'An iron key on a leather loop.', gives: `It opens ${store}, where the bread is kept: whoever carries it decides who eats.`, edge: 0, opens: store, heldBy: keeper.name, place: '', hidden: false },
          { name: 'the Lucky Coin', description: 'A worn silver coin with a hole in it.', gives: 'Things go its holder\'s way a little more often.', edge: 2, opens: '', heldBy: '', place: bible.places[1].name, hidden: true },
        ],
      };
    }
    if (!/vampire/i.test(seed)) return bible;
    // A seed with "vampire" in it: a world with a need, conditions and a meter of its own, to try them locally.
    const [first, second] = bible.characters;
    return {
      ...bible,
      needs: ['hunger'],
      worldNeeds: [{ name: 'Blood thirst', description: 'A dry burning that drowns out every other thought.', perHour: 6, start: 50, harm: 2, onlyWith: 'a vampire' }],
      conditions: [
        { name: 'a vampire', description: 'You must drink, and the townsfolk must never know.', hidden: true, healthPerHour: 0, hours: 0, then: '' },
        { name: 'bitten', description: 'The bite burns. By tomorrow you will be one of them.', hidden: true, healthPerHour: 0, hours: 8, then: 'a vampire' },
        { name: 'wounded', description: 'Bleeding, and slower for it.', hidden: false, healthPerHour: -1, hours: 0, then: '' },
      ],
      meters: [{ name: "The town's suspicion", description: 'How sure the town is that something walks among them.', start: 20, perDay: 5, atFull: 'The townsfolk take up torches.', atEmpty: '' }],
      resources: [...bible.resources, { name: 'Blood vials', unit: 'vial', description: 'Stolen from the surgery.', worldStock: 2, relieves: 'Blood thirst', perUnit: 50 }],
      characters: bible.characters.map((c) => ({ ...c, conditions: c === first ? ['a vampire'] : c === second ? ['bitten'] : [] })),
    };
  }
  if (kind === 'decision') {
    const here = prompt.match(/Here with you: ([^.]*)\./)?.[1] ?? 'nobody else';
    const other = here === 'nobody else' ? '' : here.split(' (')[0];
    return other
      ? { thought: `I wonder what ${other} knows.`, intention: `Talk with ${other}.`, say: `Morning, ${other}.`, mood: 'curious' }
      : { thought: 'Too quiet here.', intention: 'Walk to the square.', say: '', mood: 'restless' };
  }
  if (kind === 'reply') {
    // Two lines each at most: an answer, then a goodbye; whoever holds a key is asked for it once and refuses.
    const lines = [...prompt.matchAll(/^- (.+?): "(.*)"$/gm)].map((m) => ({ who: m[1], say: m[2] }));
    const mine = lines.filter((l) => l.who === 'You').length;
    const last = lines.at(-1)?.who ?? 'you';
    if (mine >= 2) return { say: '', thought: 'Enough said.', act: '', done: true };
    if (/# You alone hold\n- the Storehouse Key/.test(prompt) && !mine) return { say: `The key stays with me, ${last}.`, thought: 'They all want it.', act: '', done: false };
    return mine
      ? { say: `Well. I should get on, ${last}.`, thought: 'Nothing more to learn here.', act: 'I go back to what I was doing.', done: true }
      : { say: `And to you, ${last}. What brings you here?`, thought: `What does ${last} want?`, act: '', done: false };
  }
  if (kind === 'narration') {
    const tries = [...prompt.matchAll(/^- (.+?) \(dice (\d+)\/20\) tries: (.*?)(?: Says:| Thinks:)/gm)].map((m) => ({ name: m[1], roll: +m[2], what: m[3] }));
    const effects = tries
      .filter((t) => /Walk to the square/.test(t.what))
      .map((t) => ({ type: 'move', character: t.name, target: 'the square', key: '', amount: 0, text: '' }));
    // In a world with a meter and conditions (the fake's vampire world): the meter creeps, and a very bad roll wounds.
    // A thing lying where someone stands is picked up by the first of them (the fake's world with a key).
    const lying = [...prompt.matchAll(/^- (.+?)(?: \(hidden[^)]*\))?: lies at (.+?)\./gm)].map((m) => ({ thing: m[1], place: m[2] }));
    for (const l of lying) {
      const finder = tries.find((t) => new RegExp(`^- ${t.name}: awake.*?, at ${l.place}[;,]`, 'm').test(prompt));
      if (finder) effects.push({ type: 'take', character: finder.name, target: '', key: l.thing, amount: 1, text: 'found on the ground' });
    }
    const meter = prompt.match(/^- (The town's suspicion): \d+\/100$/m)?.[1];
    if (meter && tries.length) effects.push({ type: 'meter', character: '', target: '', key: meter, amount: 2, text: 'talk in the square' });
    if (meter) for (const t of tries.filter((x) => x.roll <= 2)) effects.push({ type: 'condition', character: t.name, target: '', key: 'wounded', amount: 1, text: 'a fall on the ice' });
    return {
      headline: tries.length ? `${tries[0].name} and the others` : 'Quiet',
      summary: tries.length ? `${tries.map((t) => t.name).join(', ')} go about their hour.` : 'Nothing happens.',
      prose: tries.map((t) => `${t.name} tries to ${t.what.replace(/\.$/, '').toLowerCase()}${t.roll >= 15 ? ', and it goes well' : t.roll <= 5 ? ', and it goes badly' : ''}.`).join(' ') || 'Nothing happens.',
      effects,
      witnessed: tries.map((t) => ({ character: t.name, memory: `I tried to ${t.what.replace(/\.$/, '').toLowerCase()}.` })),
      moment: { picture: tries.length > 1, scene: tries.length > 1 ? `${tries[0].name} and ${tries[1].name} talking in the square.` : '', people: tries.slice(0, 2).map((t) => t.name) },
    };
  }
  if (kind === 'chronicle') {
    const day = prompt.match(/^Day (\d+)/)?.[1] ?? '?';
    return {
      title: `The fake chronicle, day ${day}`,
      text: `A day passed in the world.\n\n${prompt.split('\n').filter((l) => l.startsWith('### ')).length} hours were told.`,
      memo: `Fake notes for day ${day}.`,
    };
  }
  if (kind === 'life') {
    const day = prompt.match(/^Day (\d+)/)?.[1] ?? '?';
    // The goal stands, unless the day's memories say it was reached ("I did it").
    const goal = prompt.match(/your long-term goal has been: "(.*)" If it still stands/)?.[1] ?? '';
    return {
      life: `I am ${name}. By the end of day ${day} I had seen ${prompt.split('\n').filter((l) => l.startsWith('- ') && !/^- (goal|tomorrow):/.test(l)).length} things worth remembering.`,
      goal: /I did it/.test(prompt) ? 'Keep what I have won.' : goal,
      tomorrow: 'Carry on where I left off.',
    };
  }
  if (kind === 'summaries') {
    return { summaries: [...prompt.matchAll(/^## Hour (\d+), .*?\): (.*)$/gm)].map((m) => ({ n: Number(m[1]), summary: `In short: ${m[2]}.` })) };
  }
  if (kind === 'map') {
    const { PLACEHOLDER_MAP } = await import('../worker/placeholder.js');
    return { map: PLACEHOLDER_MAP };
  }
  return { error: 400, message: `The fake Claude doesn't know this kind of request (${kind})` };
}

// Run directly: listen on a fixed port for `wrangler dev`.
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const port = Number(process.env.FAKE_CLAUDE_PORT ?? 8788);
  const fake = await startFakeClaude({ port });
  console.log(`Fake Claude listening on ${fake.url}`);
}
