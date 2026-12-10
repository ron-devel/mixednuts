import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Grid, launch, GRACE_MS } from '../src/riffs/core/grid.js';
import { Deck, Stamper, bytesOf } from '../src/riffs/core/deck.js';
import { Take } from '../src/riffs/core/take.js';
import { Controls, readMessage, label, noteName } from '../src/riffs/core/controls.js';
import { EXAMPLES } from '../src/riffs/core/examples.js';
import { Ear, Follower } from '../src/riffs/core/listen.js';

// A small seeded random source, so a failing run can be repeated.
const random = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const near = (a, b, by, what) => assert.ok(Math.abs(a - b) <= by, `${what ?? 'value'}: ${a} is not within ${by} of ${b}`);

// ---- The grid ----

test('the grid counts beats and bars from its start', () => {
  const grid = new Grid({ bpm: 120, beatsPerBar: 4 });
  assert.equal(grid.running, false);
  grid.start(1000);
  assert.equal(grid.beatAt(1000), 0);
  assert.equal(grid.beatAt(3000), 4);
  assert.equal(grid.timeAt(6), 4000);
  assert.deepEqual(grid.count(1000), { bar: 1, beat: 1 });
  assert.deepEqual(grid.count(3600), { bar: 2, beat: 2 });
});

test('a new tempo keeps the place', () => {
  const grid = new Grid({ bpm: 120 });
  grid.start(0);
  grid.setBpm(90, 2750);
  near(grid.beatAt(2750), 5.5, 1e-9);
  assert.equal(grid.bpm, 90);
});

test('beat taps set the tempo and put a beat on each tap', () => {
  const grid = new Grid({ bpm: 120 });
  for (const t of [1000, 1600, 2200, 2800]) grid.tap(t);
  near(grid.bpm, 100, 1e-9);
  near(grid.beatAt(2800), 3, 1e-9, 'the fourth tap is the fourth beat');
  // A single tap later only pulls the nearest beat onto it.
  grid.tap(2800 + 600 * 20 + 80);
  near(grid.bpm, 100, 1e-9);
  near(grid.beatAt(2800 + 600 * 20 + 80), 23, 1e-9);
});

test('a "one" tap moves the bar line to the tap itself', () => {
  const grid = new Grid({ bpm: 120, beatsPerBar: 4 });
  grid.start(0);
  grid.one(8300); // bar lines were at 8000 and 10000
  near(grid.beatAt(8300), 16, 1e-9);
  assert.deepEqual(grid.count(8300), { bar: 5, beat: 1 });
  assert.equal(grid.bpm, 120);
});

test('"one" taps a few bars apart correct the tempo', () => {
  const grid = new Grid({ bpm: 100, beatsPerBar: 4 }); // the band plays 97
  const bar = 240000 / 97;
  grid.one(0);
  grid.one(4 * bar);
  near(grid.bpm, 97, 0.01);
  near(grid.timeAt(grid.beatsPerBar * 8), 8 * bar, 1, 'the bar line four bars on');
});

test('three evenly spaced "one" taps set a new tempo, however far from the old one', () => {
  const grid = new Grid({ bpm: 100, beatsPerBar: 4 });
  grid.start(0);
  const bar = 240000 / 140;
  for (const k of [0, 1, 2]) grid.one(50000 + k * bar);
  near(grid.bpm, 140, 0.01);
  assert.equal(grid.count(50000 + 2 * bar).beat, 1);
  // Two taps far from the tempo do not change it: it could be a slip of the foot.
  const other = new Grid({ bpm: 100 });
  other.start(0);
  other.one(50000);
  other.one(50000 + bar);
  assert.equal(other.bpm, 100);
});

test('a song is started with three ones in a row, then a tap every few bars keeps it', () => {
  const bar = 240000 / 97;
  const grid = new Grid({ bpm: 120, beatsPerBar: 4 }); // a fresh page, far from the band's 97
  for (const tapped of [0, 1, 2]) grid.one(tapped * bar + [8, -12, 10][tapped]);
  near(grid.bpm, 97, 0.6);
  grid.one(8 * bar + 15);
  near(grid.bpm, 97, 0.15);
  assert.deepEqual(grid.count(8 * bar + 15), { bar: 9, beat: 1 }, 'the bars between were counted right');
  // Without that start, taps four bars apart at a tempo this far off are miscounted (five bars of 120 fit as well).
  const cold = new Grid({ bpm: 120, beatsPerBar: 4 });
  cold.one(0);
  cold.one(4 * bar);
  assert.ok(Math.abs(cold.bpm - 97) > 5, `known limit: the tempo came out as ${cold.bpm.toFixed(1)}`);
});

test('with a steady band and a foot that wobbles by 25 ms, the grid stays close', () => {
  // The band plays 97 while the grid was set to 100. Taps on the one at bars 0, 4, 8, then every 8 bars.
  const bar = 240000 / 97;
  let worst = 0;
  for (let seed = 1; seed <= 100; seed++) {
    const r = random(seed);
    const grid = new Grid({ bpm: 100, beatsPerBar: 4 });
    for (const tapped of [0, 4, 8, 16, 24]) {
      grid.one(tapped * bar + (r() * 2 - 1) * 25);
      if (tapped < 8) continue;
      for (let ahead = 1; ahead <= 8; ahead++) {
        const line = (tapped + ahead) * bar;
        const nearest = Math.round(grid.beatAt(line) / 4) * 4;
        worst = Math.max(worst, Math.abs(grid.timeAt(nearest) - line));
      }
    }
  }
  assert.ok(worst < 80, `the worst bar line in the eight bars after a tap was ${worst.toFixed(0)} ms off`);
});

test('a clip starts on the next line, or on the line just passed', () => {
  const grid = new Grid({ bpm: 120, beatsPerBar: 4 });
  grid.start(0);
  assert.deepEqual(launch(grid, 1000), { start: 4, line: 4 });
  assert.deepEqual(launch(grid, 2000 + GRACE_MS - 1), { start: 4, line: 8 }, 'a little late still counts');
  assert.deepEqual(launch(grid, 2000 + GRACE_MS + 1), { start: 8, line: 8 });
  assert.deepEqual(launch(grid, 1100, 'beat'), { start: 2, line: 3 });
  assert.deepEqual(launch(grid, 1250, 'off'), { start: 2.5, line: 2.5 });
});

// ---- The deck ----

const riff = { beats: 4, notes: [{ at: 0, len: 1, note: 60, vel: 100 }, { at: 1, len: 0.5, note: 62, vel: 90 }, { at: 3.5, len: 1, note: 64, vel: 80 }] };
const brief = (events) => events.map((e) => `${e.on ? 'on' : 'off'} ${e.note} @${e.beat}`);

test('a clip played once plays through and ends, every note with its end', () => {
  const deck = new Deck(2);
  deck.set(0, { clip: riff, ch: 2 });
  assert.equal(deck.state(0, 0), 'ready');
  deck.trigger(0, 3, 4, 4);
  assert.equal(deck.state(0, 3), 'waiting');
  assert.deepEqual(deck.advance(3, 3.9), []);
  assert.deepEqual(brief(deck.advance(3.9, 5.2)), ['on 60 @4', 'off 60 @5', 'on 62 @5']);
  assert.equal(deck.state(0, 5), 'playing');
  near(deck.progress(0, 5), 0.25, 1e-9);
  assert.deepEqual(brief(deck.advance(5.2, 9)), ['off 62 @5.5', 'on 64 @7.5', 'off 64 @8.5']);
  assert.equal(deck.state(0, 9), 'ready');
  assert.equal(deck.busy, false);
  assert.deepEqual(bytesOf({ on: true, note: 60, vel: 100, ch: 2 }), [0x92, 60, 100]);
  assert.deepEqual(bytesOf({ on: false, note: 60, vel: 0, ch: 2 }), [0x82, 60, 0]);
});

test('a loop goes round until pressed again, and then ends on the line', () => {
  const deck = new Deck(1);
  deck.set(0, { clip: riff, mode: 'loop' });
  deck.trigger(0, 0, 0, 4);
  const first = deck.advance(0, 9);
  assert.deepEqual(brief(first).filter((e) => e.startsWith('on 60')), ['on 60 @0', 'on 60 @4', 'on 60 @8']);
  deck.trigger(0, 9, 12, 12);
  assert.equal(deck.state(0, 9), 'stopping');
  const rest = deck.advance(9, 20);
  assert.ok(rest.every((e) => !e.on || e.beat < 12), 'nothing begins after the line');
  assert.equal(deck.state(0, 20), 'ready');
  assert.equal(deck.busy, false);
});

test('a press while a clip waits calls it off; a press while it plays once starts it again', () => {
  const deck = new Deck(1);
  deck.set(0, { clip: riff });
  deck.trigger(0, 1, 4, 4);
  deck.trigger(0, 2, 4, 4);
  assert.equal(deck.state(0, 2), 'ready');
  deck.trigger(0, 3.9, 4, 4);
  deck.advance(3.9, 5.5);
  deck.trigger(0, 5.5, 8, 8);
  assert.equal(deck.state(0, 5.5), 'waiting');
  const events = brief(deck.advance(5.5, 8.1));
  assert.ok(events.includes('on 60 @8'));
  assert.ok(!events.includes('on 64 @7.5'), 'the first run does not go on');
});

test('a clip that waits can be moved to another line; one that plays stays', () => {
  const deck = new Deck(1);
  deck.set(0, { clip: riff });
  deck.trigger(0, 4.3, 8, 8);
  deck.move(0, 4); // "This is one" came right after the press: the line is here
  assert.deepEqual(brief(deck.advance(4, 4.2)), ['on 60 @4']);
  deck.move(0, 12);
  assert.equal(deck.state(0, 4.2), 'playing');
  assert.ok(brief(deck.advance(4.2, 5.2)).includes('on 62 @5'));
});

test('the same note played again while it still sounds ends first', () => {
  const deck = new Deck(1);
  deck.set(0, { clip: { beats: 2, notes: [{ at: 0, len: 3, note: 60, vel: 100 }] }, mode: 'loop' });
  deck.trigger(0, 0, 0, 2);
  assert.deepEqual(brief(deck.advance(0, 2.5)), ['on 60 @0', 'off 60 @2', 'on 60 @2']);
});

test('notes the grid leapt past are left out, their neighbours are not', () => {
  const deck = new Deck(1);
  deck.set(0, { clip: riff });
  deck.trigger(0, 0, 0, 4);
  deck.advance(0, 0.2);
  // The grid leaps from beat 0.2 to 3.4: the note at beat 1 is long gone, the one at 3.5 is ahead.
  assert.deepEqual(brief(deck.advance(3.4, 3.6, 0.3)), ['off 60 @1', 'on 64 @3.5']);
});

/** Counts what is left sounding after a list of events: note-ons minus note-offs, by channel and note. */
function sounding(events, left = new Map()) {
  for (const e of events) {
    const key = `${e.ch}:${e.note}`;
    left.set(key, (left.get(key) ?? 0) + (e.on ? 1 : -1));
  }
  return left;
}

test('whatever is pressed, and wherever the grid leaps, no note is left sounding', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const r = random(seed);
    const deck = new Deck(4);
    const clips = [riff, EXAMPLES[0].clip, EXAMPLES[1].clip, { beats: 8, notes: [{ at: 7.9, len: 6, note: 40, vel: 100 }] }];
    clips.forEach((clip, i) => deck.set(i, { clip, mode: i % 2 ? 'loop' : 'once', ch: i % 2 }));
    const left = new Map();
    let beat = 0;
    for (let step = 0; step < 400; step++) {
      const what = r();
      const i = Math.floor(r() * 4);
      if (what < 0.08) deck.trigger(i, beat, Math.ceil(beat / 4) * 4, Math.ceil(beat / 4) * 4 + 4);
      else if (what < 0.1) deck.set(i, { ch: Math.floor(r() * 3) });
      else if (what < 0.12) deck.set(i, { clip: clips[Math.floor(r() * 4)] });
      else if (what < 0.14) deck.cut(i);
      else if (what < 0.18) beat += (r() - 0.5) * 3; // a "one" tap moved the bar line
      else if (what < 0.19) sounding(deck.panic(), left);
      beat += 0.2;
      sounding(deck.advance(beat, beat + 0.25, 0.4), left);
      for (const [key, count] of left) assert.ok(count >= 0, `seed ${seed}: an end before its beginning for ${key}`);
    }
    sounding(deck.panic(), left);
    for (const [key, count] of left) assert.equal(count, 0, `seed ${seed}: ${key} was left sounding`);
    assert.equal(deck.busy, false);
  }
});

test('a note-off is never sent before its note-on', () => {
  const stamper = new Stamper();
  const on = { on: true, note: 60, ch: 0 };
  const off = { on: false, note: 60, ch: 0 };
  assert.equal(stamper.stamp(on, 1080, 1000), 1080, 'a note a little ahead keeps its time');
  assert.equal(stamper.stamp(off, 1000, 1010), 1081, 'its end, decided at once, waits for it');
  assert.equal(stamper.stamp(on, 900, 1200), 1200, 'nothing is sent into the past');
  assert.equal(stamper.stamp({ on: false, note: 61, ch: 0 }, 1300, 1200), 1300);
});

// ---- Recording ----

test('a take becomes a clip of whole bars', () => {
  const take = new Take(8);
  take.noteOn(7.2, 50, 100); // noodling in the count-in
  take.noteOff(7.4, 50);
  take.noteOn(7.9, 60, 100); // a hair early: on the line
  take.noteOff(8.5, 60);
  take.noteOn(9, 62, 90);
  take.noteOff(9.5, 62);
  take.noteOn(13, 64, 80); // in the second bar, still held at the end
  const clip = take.finish(15.2, 4);
  assert.equal(clip.beats, 8);
  assert.deepEqual(clip.notes, [
    { at: 0, len: 0.5, note: 60, vel: 100 },
    { at: 1, len: 0.5, note: 62, vel: 90 },
    { at: 5, len: 2.2, note: 64, vel: 80 },
  ]);
  assert.equal(new Take(0).finish(4, 4), null, 'nothing played, no clip');
});

// ---- Controls ----

test('MIDI messages are read, and named as Ableton names them', () => {
  assert.deepEqual(readMessage([0x91, 60, 100]), { kind: 'note', ch: 1, num: 60, val: 100 });
  assert.deepEqual(readMessage([0x91, 60, 0]), { kind: 'noteoff', ch: 1, num: 60, val: 0 });
  assert.deepEqual(readMessage([0x81, 60, 64]), { kind: 'noteoff', ch: 1, num: 60, val: 0 });
  assert.deepEqual(readMessage([0xb0, 64, 127]), { kind: 'cc', ch: 0, num: 64, val: 127 });
  assert.deepEqual(readMessage([0xc3, 5]), { kind: 'pc', ch: 3, num: 5, val: 0 });
  assert.equal(readMessage([0xf8]), null);
  assert.equal(noteName(60), 'C3');
  assert.equal(label({ kind: 'note', ch: 0, num: 61 }), 'C#3 · ch 1');
  assert.equal(label({ kind: 'cc', ch: 1, num: 64 }), 'CC 64 · ch 2');
  assert.equal(label({ kind: 'key', code: 'KeyA' }), 'A');
});

test('a switch fires on the press, not on lifting; one that flips fires both ways', () => {
  const assigns = { one: { kind: 'cc', ch: 0, num: 64 }, 'slot:0': { kind: 'note', ch: 0, num: 36 }, tap: { kind: 'key', code: 'KeyT' } };
  const controls = new Controls(assigns);
  const down = readMessage([0xb0, 64, 127]);
  const up = readMessage([0xb0, 64, 0]);
  assert.deepEqual(controls.namesFor(down), ['one']);
  assert.deepEqual([controls.pressed(down), controls.pressed(up), controls.pressed(down)], [true, false, true]);
  const flips = new Controls(assigns, true);
  assert.deepEqual([flips.pressed(down), flips.pressed(up), flips.pressed(down)], [true, true, true]);
  assert.ok(controls.owns(readMessage([0x80, 36, 0])), 'lifting an assigned key is not music either');
  assert.ok(!controls.owns(readMessage([0x90, 37, 100])));
  assert.deepEqual(controls.namesForKey('KeyT'), ['tap']);
});

test('the examples are clips that fit their length', () => {
  assert.ok(EXAMPLES.length >= 2);
  for (const { name, clip } of EXAMPLES) {
    assert.ok(name && clip.beats > 0);
    for (const note of clip.notes) assert.ok(note.at >= 0 && note.at < clip.beats && note.len > 0 && note.note >= 0 && note.note < 128, name);
  }
});

// ---- Listening ----

const RATE = 22050;
/** Made-up band sound with the truth known: a kick on beats 1 and 3, a snare on 2 and 4, hats, a little hiss. */
function band(seconds, beats, { seed = 1, from = 0, to = Infinity } = {}) {
  const r = random(seed);
  const out = new Float32Array(Math.round(seconds * RATE));
  const add = (at, length, wave) => {
    const start = Math.round(at * RATE);
    for (let i = 0; i < length * RATE && start + i < out.length; i++) out[start + i] += wave(i / RATE);
  };
  beats.forEach((t, k) => {
    if (t < from || t >= to) return;
    const human = () => (r() * 2 - 1) * 0.008;
    if (k % 2 === 0) add(t + human(), 0.25, (x) => 0.8 * Math.sin(2 * Math.PI * (50 + 80 * Math.exp(-x * 30)) * x) * Math.exp(-x * 18));
    else add(t + human(), 0.2, (x) => 0.5 * (r() * 2 - 1) * Math.exp(-x * 25) + 0.3 * Math.sin(2 * Math.PI * 190 * x) * Math.exp(-x * 30));
    const next = beats[k + 1] ?? t + 0.5;
    for (const part of [0, 0.5]) add(t + part * (next - t) + human(), 0.05, (x) => 0.12 * (r() * 2 - 1) * Math.exp(-x * 90));
  });
  for (let i = 0; i < out.length; i++) out[i] += (r() * 2 - 1) * 0.02;
  return out;
}
/** The time (s) of every beat of a band whose tempo at time t is bpmAt(t). */
function beatTimes(seconds, bpmAt) {
  const beats = [];
  for (let t = 0.5; t < seconds; t += 60 / bpmAt(t)) beats.push(t);
  return beats;
}
/**
 * Plays the sound to the listener as it would come in, a hundredth of a second at a time. `taps` are
 * { t (ms), far } "one" taps. Returns how far the grid's bar lines were from the band's, in ms, each judged
 * a tenth of a second before it came (when a clip for it would be sent).
 */
function hear(sound, beats, { taps, listening = true, firstBar = 2, then = () => {} }) {
  const ear = new Ear(RATE);
  const grid = new Grid({ bpm: 120 });
  const follower = new Follower(ear, grid);
  const queue = [...taps];
  const errors = [];
  let bar = firstBar + 3;
  const chunk = RATE / 100;
  for (let i = 0; i < sound.length; i += chunk) {
    const now = ((i + chunk) / RATE) * 1000;
    ear.push(sound.subarray(i, i + chunk), (i / RATE) * 1000);
    while (queue.length && queue[0] <= now) {
      const t = queue.shift();
      if (listening) follower.one(t);
      else grid.one(t);
    }
    if (listening) follower.update();
    while (bar * 4 < beats.length && beats[bar * 4] * 1000 - 100 <= now) {
      errors.push(grid.timeAt((bar - firstBar) * 4) - beats[bar * 4] * 1000);
      bar++;
    }
    then({ now, grid, follower, ear });
  }
  return { errors, grid, follower };
}
/** Three taps on the first beats of bars 2, 3 and 4, each off by up to 25 ms as a foot is. */
function threeOnes(beats, seed = 1) {
  const r = random(seed);
  return [2, 3, 4].map((bar) => beats[bar * 4] * 1000 + (r() * 2 - 1) * 25);
}
const worst = (errors) => Math.max(...errors.map(Math.abs));

test('the ear places a hit where it was', () => {
  for (const rate of [22050, 44100, 48000]) {
    const ear = new Ear(rate);
    const r = random(rate);
    const sound = Float32Array.from({ length: rate * 2 }, () => (r() * 2 - 1) * 0.001); // a little hiss, as every input has
    for (const hit of [0.5, 1.2]) for (let i = 0; i < rate * 0.05; i++) sound[Math.round(hit * rate) + i] += Math.sin((2 * Math.PI * 1000 * i) / rate) * Math.exp((-i / rate) * 60);
    ear.push(sound, 0);
    for (const hit of [500, 1200]) {
      let loudest = 0;
      for (let t = hit - 100; t <= hit + 100; t++) if (ear.at(t) > ear.at(loudest)) loudest = t;
      near(loudest, hit, 6, `a hit at ${hit} ms, heard at ${rate} Hz`);
    }
    assert.ok(ear.at(900) < ear.at(500) / 20, 'next to nothing between the hits');
  }
});

test('listening holds a steady band after three taps; the taps alone drift away', () => {
  const beats = beatTimes(60, () => 97);
  const sound = band(60, beats);
  const heard = hear(sound, beats, { taps: threeOnes(beats) });
  assert.ok(heard.errors.length > 15);
  assert.ok(worst(heard.errors) < 30, `listening: every bar line within 30 ms (worst ${worst(heard.errors).toFixed(0)})`);
  near(heard.grid.bpm, 97, 0.5, 'the tempo');
  assert.ok(heard.follower.sure);
  // The same foot without listening: 20 ms early on the first tap and 20 ms late on the third is a tempo 0.8% off.
  const foot = [beats[8] * 1000 - 20, beats[12] * 1000, beats[16] * 1000 + 20];
  assert.ok(worst(hear(sound, beats, { taps: foot, listening: false }).errors) > 150, 'three taps alone drift away');
  // The first bar after a tap is the foot's (the tap stands for a bar); from the second on it is the ear's.
  const made = hear(sound, beats, { taps: foot }).errors;
  assert.ok(Math.abs(made[0]) < 50 && worst(made.slice(1)) < 30, `and listening makes up for that foot (${made.slice(0, 4).map((e) => e.toFixed(0))})`);
});

test('listening follows a band that speeds up, and one whose tempo wanders', () => {
  const faster = beatTimes(90, (t) => 96 + (12 * t) / 90);
  assert.ok(worst(hear(band(90, faster, { seed: 2 }), faster, { taps: threeOnes(faster, 2) }).errors) < 40, 'speeding up from 96 to 108');
  const wanders = beatTimes(90, (t) => 104 * (1 + 0.04 * Math.sin((2 * Math.PI * t) / 60)));
  assert.ok(worst(hear(band(90, wanders, { seed: 3 }), wanders, { taps: threeOnes(wanders, 3) }).errors) < 60, 'wandering 4% either way');
});

test('where the band stops, the grid keeps its tempo and says it is not sure', () => {
  const beats = beatTimes(60, () => 110);
  // The band plays to 0:25, is silent (only hiss) to 0:40, and comes back in time.
  const sound = band(60, beats, { from: 0, to: 25 });
  const back = band(60, beats, { from: 40, seed: 5 });
  for (let i = 0; i < sound.length; i++) sound[i] += back[i] * (i > 40 * RATE ? 1 : 0);
  let inGap = null;
  const heard = hear(sound, beats, {
    taps: threeOnes(beats),
    then: ({ now, grid, follower }) => {
      if (now >= 38000 && !inGap) inGap = { sure: follower.sure, bpm: grid.bpm };
    },
  });
  assert.equal(inGap.sure, false, 'not sure in the silence');
  near(inGap.bpm, 110, 0.6, 'the tempo held through the silence');
  assert.ok(worst(heard.errors) < 40, `still on the bar line when the band is back (worst ${worst(heard.errors).toFixed(0)} ms)`);
  assert.ok(heard.follower.sure, 'sure again');
});

test('while it hears the beat, a tap near a beat only says which beat is the one', () => {
  const beats = beatTimes(40, () => 100);
  const sound = band(40, beats);
  // At 0:20 the foot comes down on the THIRD beat of a bar, 30 ms early: that beat becomes the one.
  const tap = beats[9 * 4 + 2] * 1000 - 30;
  let after = null;
  hear(sound, beats, {
    taps: [...threeOnes(beats), tap],
    then: ({ now, grid }) => {
      if (!after && now > tap + 20) after = { one: grid.timeAt(Math.round(grid.beatAt(tap) / 4) * 4), bpm: grid.bpm };
    },
  });
  near(after.one, beats[9 * 4 + 2] * 1000, 15, 'the bar line is on the beat as heard, not on the foot');
  near(after.bpm, 100, 0.5, 'the tempo did not move');
});

test('a tap far from the beats it hears is believed: the bar line moves to the tap', () => {
  const beats = beatTimes(40, () => 100);
  const sound = band(40, beats);
  // The foot comes down 0.4 of a beat (240 ms) after a beat: the listener must have been wrong.
  const tap = beats[9 * 4] * 1000 + 240;
  let after = null;
  hear(sound, beats, {
    taps: [...threeOnes(beats), tap],
    then: ({ now, grid, follower }) => {
      // Looked at most of a bar later: the tap still stands, so a clip started with it begins on it.
      if (!after && now >= tap + 2000) after = { one: grid.timeAt(Math.round(grid.beatAt(tap) / 4) * 4), sure: follower.sure };
    },
  });
  near(after.one, tap, 0.001, 'the bar line is the tap');
  assert.equal(after.sure, false, 'and listening starts afresh from there');
});

test('two "one" taps in a row give the tempo, also while the listener moves the grid', () => {
  const grid = new Grid({ bpm: 100 });
  grid.one(0);
  grid.follow(1, 601, 100.2); // the listener, between the taps
  grid.follow(2, 1203, 100.1);
  grid.one(2500); // a bar of 2500 ms: 96 bpm
  near(grid.bpm, 96, 0.01, 'the tempo from the two taps');
  near(grid.timeAt(4), 2500, 0.001, 'the bar line on the second');
});

test('with no tap it leaves the grid alone: a grid that merely started is not followed', () => {
  const beats = beatTimes(30, () => 97);
  const sound = band(30, beats);
  const ear = new Ear(RATE);
  const grid = new Grid({ bpm: 120 });
  const follower = new Follower(ear, grid);
  grid.start(1234); // a clip was pressed: the count runs, at the tempo typed in
  for (let i = 0; i < sound.length; i += RATE / 100) {
    ear.push(sound.subarray(i, i + RATE / 100), (i / RATE) * 1000);
    follower.update();
  }
  assert.equal(grid.bpm, 120);
  assert.equal(grid.timeAt(0), 1234);
  assert.equal(follower.sure, false);
});
