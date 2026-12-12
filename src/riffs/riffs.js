// Riffs: clips recorded once from a MIDI keyboard, started in time by a pedal, a key or a click.
// The timing lives in core/ (no browser APIs, tested); this file is the page around it:
// MIDI ports, the audio input it listens to, the slots on screen, assignments, and what is kept in this browser.

import { Grid, launch, MIN_BPM, MAX_BPM } from './core/grid.js';
import { Deck, Sequence, Stamper, bytesOf } from './core/deck.js';
import { Take } from './core/take.js';
import { Controls, readMessage, label } from './core/controls.js';
import { EXAMPLES } from './core/examples.js';
import { Ear, Follower } from './core/listen.js';
import { Tracker } from './core/beats.js';
import { PageSound } from './sound.js';
import { Hearing } from './hear.js';
import { BarView } from './bar.js';
import { BeatModel } from './beat-model.js';

const SLOTS = 8;
/** Notes are handed to the port this far ahead of their time, so a busy page cannot make them late. */
const AHEAD_MS = 100;
/** A note the grid leapt past by more than this is left out instead of played late. */
const LATE_MS = 200;
const TICK_MS = 25;
/** A clip pressed no longer than this before "This is one" counts as pressed together with it. */
const TOGETHER_MS = 300;
const STORE = 'mixednuts.riffs';
const PAGE = 'page';
const MAX_BARS = 32;

const $ = (id) => document.getElementById(id);

// ---- What is kept in this browser ----

const blank = () => ({ name: '', clip: null, mode: 'once', ch: 0, seq: true });
function load() {
  let kept = {};
  try {
    kept = JSON.parse(localStorage.getItem(STORE)) ?? {};
  } catch {
    // Nothing kept, or storage is closed to this page: start afresh.
  }
  const slots = Array.from({ length: SLOTS }, (_, i) => ({ ...blank(), ch: i % 16, ...(kept.slots?.[i] ?? {}) }));
  return { bpm: 120, beatsPerBar: 4, quantize: 'bar', out: PAGE, input: '', thru: false, click: true, latching: false, wanted: false, look: 'ring', hearIn: '', hearShift: 0, hearBy: 'ear', assigns: {}, ...kept, slots };
}
const state = load();
let saving = 0;
function save() {
  clearTimeout(saving);
  saving = setTimeout(() => {
    try {
      localStorage.setItem(STORE, JSON.stringify(state));
    } catch {
      say('This browser would not keep the clips: they are lost when the page closes.');
    }
  }, 200);
}

// ---- The parts ----

const grid = new Grid({ bpm: state.bpm, beatsPerBar: state.beatsPerBar });
const deck = new Deck(SLOTS);
state.slots.forEach((slot, i) => deck.set(i, { clip: slot.clip, mode: slot.mode, ch: slot.ch }));
const sequence = new Sequence(deck);
state.slots.forEach((slot, i) => sequence.include(i, slot.seq !== false));
const controls = new Controls(state.assigns, state.latching);
const stamper = new Stamper();
const sound = new PageSound();
const hearing = new Hearing();
const barView = new BarView($('ring'), $('track'));
let ear = null; // while listening: what is heard, and what keeps the grid on it:
let follower = null; // by ear, from the taps on,
let tracker = null; // or by the beats a model hears (then `model` runs it)
let modelFailed = ''; // why the model stopped by itself, to say so once
const model = new BeatModel({
  onBeat(t, down) {
    if (!tracker) return;
    tracker.beat(t, down);
    tempoMoved(false);
    tick();
  },
  onEnd(why, detail) {
    modelFailed =
      why === 'slow'
        ? `This computer could not keep up with the model${detail > 0 ? ` (it took ${Math.round(detail)} ms for every 20 ms of sound)` : ''}, so listening goes on by ear, after your taps.`
        : 'The model could not be loaded, so listening goes on by ear, after your taps.';
    if (why === 'error') console.warn('Riffs: the beat model stopped:', detail);
    state.hearBy = 'ear';
    save();
    listen(true).then(() => say(modelFailed));
  },
});
let tapped = false; // a tap has said where the beat is, since the page was opened

let access = null; // the browser's MIDI ports, once allowed
let rec = null; // { slot, take, start, clicked }: the recording going on
let learning = null; // the name of the control waiting for its key or pedal
const presses = new Map(); // slot → when it was last pressed
let stepped = 0; // when "Next clip" was last pressed
const through = new Map(); // notes passed on from the keyboard that are still down: key → [channel, note]

function say(text) {
  $('hint').textContent = text;
}

// ---- Sending ----

/** Where the notes go: the page's own sound, a MIDI port, or nowhere when the chosen port is gone. */
function out() {
  if (state.out === PAGE) return sound;
  return [...(access?.outputs.values() ?? [])].find((port) => port.name === state.out) ?? null;
}
function send(bytes, time) {
  try {
    out()?.send(bytes, time);
  } catch {
    // A port that was just unplugged: the status line says so.
  }
}
function sendEvent(event, now) {
  const due = event.beat === null || event.beat === undefined ? now : grid.timeAt(event.beat);
  send(bytesOf(event), stamper.stamp(event, due, now));
}

/** The heart: hands the port everything due in the next moment. Runs on every tick and after every press. */
function tick() {
  const now = performance.now();
  if (!grid.running) {
    for (const event of deck.advance(0, 0)) sendEvent(event, now);
    return;
  }
  const beat = grid.beatAt(now);
  const to = grid.beatAt(now + AHEAD_MS);
  for (const event of deck.advance(beat, to, LATE_MS / grid.beatMs)) sendEvent(event, now);
  if (rec && state.click) {
    for (let b = Math.max(rec.clicked, Math.ceil(beat)); b < to; b++) {
      sound.click(grid.timeAt(b), ((b % grid.beatsPerBar) + grid.beatsPerBar) % grid.beatsPerBar === 0);
      rec.clicked = b + 1;
    }
  }
}
// The ticks come from a worker: a browser slows the timers of a page that is covered by another window.
try {
  const ticker = new Worker(URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${TICK_MS})`], { type: 'text/javascript' })));
  ticker.onmessage = tick;
} catch {
  setInterval(tick, TICK_MS);
}

/** Ends every sound, now. */
function silence() {
  const now = performance.now();
  if (rec) finishRecording(false);
  for (const event of deck.panic()) sendEvent(event, now);
  for (const [ch, note] of through.values()) send([0x80 | ch, note, 0], now);
  through.clear();
  for (const ch of new Set(state.slots.filter((slot) => slot.clip).map((slot) => slot.ch))) send([0xb0 | ch, 123, 0], now);
}

// ---- What the controls do ----

function tempoMoved(keep = true) {
  state.bpm = Math.round(grid.bpm * 10) / 10;
  if (document.activeElement !== $('bpm')) $('bpm').value = state.bpm;
  if (keep) save();
}

function act(name, t) {
  if (name === 'tap') {
    tapped = true;
    grid.tap(t);
    follower?.reset(t);
    tracker?.forget();
    tempoMoved();
  } else if (name === 'one') {
    // While listening, a tap near a beat it hears names that beat the one; otherwise the tap is the bar line.
    tapped = true;
    if (tracker) tracker.one(t);
    else if (follower) follower.one(t);
    else grid.one(t);
    tempoMoved();
    // A clip pressed together with "one" (a moment before it) starts on this bar line, not the next.
    for (const [i, at] of presses) {
      if (t - at > TOGETHER_MS) continue;
      const { start } = launch(grid, at, state.quantize);
      if (deck.state(i, grid.beatAt(t)) === 'waiting') deck.move(i, start);
      if (at === stepped && i === sequence.last) sequence.move(start);
    }
  } else if (name === 'stop') {
    // The first press ends the sound and keeps the sequence's place; a press when all is silent rewinds it.
    const sounded = deck.busy || Boolean(rec);
    const begun = sequence.last !== null;
    silence();
    if (!sounded) sequence.reset();
    if (begun) say(sounded ? '“Next clip” carries on where it was. Press “Stop all” once more to go back to the first clip.' : '“Next clip” is back at the first clip.');
  } else if (name === 'next') step(t);
  else if (name.startsWith('slot:')) press(Number(name.slice(5)), t);
  flash(name);
  tick();
}

/** A press on a slot: its clip starts on the line (or stops, or starts again: see Deck.trigger). */
function press(i, t) {
  if (rec?.slot === i) return finishRecording(true);
  if (!state.slots[i].clip) return say(`Slot ${i + 1} is empty: record into it first.`);
  if (!out()) say(`"${state.out}" is not connected, so nothing sounds.`);
  if (!grid.running) grid.start(t);
  const { start, line } = launch(grid, t, state.quantize);
  deck.trigger(i, grid.beatAt(t), start, line);
  presses.set(i, t);
}

/** A press on "Next clip": the next clip of the sequence starts on the line, and the one before it ends there. */
function step(t) {
  const i = sequence.next;
  if (i === null) return say('No clip is in the sequence: record one first.');
  if (rec?.slot === i) return finishRecording(true);
  if (!out()) say(`"${state.out}" is not connected, so nothing sounds.`);
  if (!grid.running) grid.start(t);
  sequence.step(grid.beatAt(t), launch(grid, t, state.quantize).start);
  presses.set(i, t);
  stepped = t;
}

/** Makes a slot the one "Next clip" starts. */
function makeNext(i) {
  const slot = state.slots[i];
  if (!slot.clip) return say(`Slot ${i + 1} is empty: record into it first.`);
  if (slot.seq === false) return say(`Slot ${i + 1} is not in the sequence.`);
  sequence.jump(i);
  say(`“Next clip” now starts slot ${i + 1}.`);
}

// ---- Recording ----

function record(i) {
  if (rec) {
    const same = rec.slot === i;
    finishRecording(true);
    if (same) return;
  }
  const now = performance.now();
  if (!grid.running) grid.start(now);
  const beat = grid.beatAt(now);
  const bar = grid.beatsPerBar;
  // A count-in to the next bar line, and a whole bar more when that line is almost here.
  let start = (Math.floor(beat / bar) + 1) * bar;
  if (start - beat < 2) start += bar;
  deck.cut(i);
  rec = { slot: i, take: new Take(start), start, clicked: Math.ceil(beat) };
  if (state.click) sound.audio();
  say(access ? 'Play after the count-in. Press Done when you have played it.' : 'Recording needs a MIDI keyboard: connect MIDI first.');
  tick();
}

function finishRecording(keep) {
  const now = performance.now();
  const { slot, take } = rec;
  rec = null;
  for (const [ch, note] of through.values()) send([0x80 | ch, note, 0], now);
  through.clear();
  if (!keep) return say('');
  const clip = take.finish(grid.beatAt(now), grid.beatsPerBar);
  if (!clip) return say('Nothing was played, so the slot is as it was.');
  state.slots[slot].clip = clip;
  deck.set(slot, { clip });
  save();
  drawSlot(slot);
  say(`Slot ${slot + 1}: ${clip.notes.length} notes in ${clip.beats / grid.beatsPerBar} ${clip.beats === grid.beatsPerBar ? 'bar' : 'bars'}.`);
}

// ---- MIDI in ----

function onMidi(event) {
  const message = readMessage(event.data);
  if (!message) return;
  const t = event.timeStamp || performance.now();
  const pressed = controls.pressed(message);
  if (learning) {
    if (message.kind !== 'noteoff') assign(learning, { kind: message.kind, ch: message.ch, num: message.num });
    return;
  }
  const isNote = message.kind === 'note' || message.kind === 'noteoff';
  if (rec && isNote) {
    // While a slot records, every key is music: it is written down and passed on to the slot's instrument.
    const beat = grid.beatAt(t);
    const ch = state.slots[rec.slot].ch;
    if (message.kind === 'note') rec.take.noteOn(beat, message.num, message.val);
    else rec.take.noteOff(beat, message.num);
    if (passes()) pass(message, ch);
    return;
  }
  if (controls.owns(message)) {
    if (pressed && message.kind !== 'noteoff') for (const name of controls.namesFor(message)) act(name, t);
    return;
  }
  if (isNote && passes()) pass(message, message.ch);
}

/** The page's own sound always lets the keyboard be heard; a MIDI port only when asked to. */
const passes = () => state.out === PAGE || state.thru;
function pass(message, ch) {
  const key = ch * 128 + message.num;
  if (message.kind === 'note') {
    through.set(key, [ch, message.num]);
    send([0x90 | ch, message.num, message.val], performance.now());
  } else if (through.delete(key)) send([0x80 | ch, message.num, 0], performance.now());
}

// ---- MIDI ports ----

async function connect() {
  if (!navigator.requestMIDIAccess) {
    $('midi-status').textContent = 'This browser has no MIDI. Use Chrome or Edge on a computer; here you can still try it with the page’s own sound.';
    $('connect').hidden = true;
    return;
  }
  try {
    access = await navigator.requestMIDIAccess({ sysex: false });
  } catch {
    $('midi-status').textContent = 'The browser did not allow MIDI. Allow it for this site (the icon beside the address) and press Connect MIDI again.';
    return;
  }
  state.wanted = true;
  save();
  access.onstatechange = ports;
  ports();
}

/** Fills the two lists and listens to the chosen inputs (never to the port the notes are sent to). */
function ports() {
  const outs = [...(access?.outputs.values() ?? [])].map((port) => port.name);
  const ins = [...(access?.inputs.values() ?? [])];
  const options = (select, rows, chosen) => {
    select.replaceChildren(...rows.map(([value, text]) => Object.assign(document.createElement('option'), { value, textContent: text })));
    select.value = chosen;
  };
  const gone = state.out !== PAGE && !outs.includes(state.out);
  options($('out'), [[PAGE, 'This page’s own sound (to try it)'], ...(gone ? [[state.out, `${state.out} (not connected)`]] : []), ...outs.map((name) => [name, name])], state.out);
  const lost = state.input && !ins.some((port) => port.name === state.input);
  options($('in'), [['', 'Every keyboard and pedal'], ...(lost ? [[state.input, `${state.input} (not connected)`]] : []), ...ins.map((port) => [port.name, port.name])], state.input);
  let heard = 0;
  for (const port of ins) {
    const listen = (state.input === '' || port.name === state.input) && port.name !== state.out;
    port.onmidimessage = listen ? onMidi : null;
    if (listen) heard++;
  }
  $('connect').hidden = Boolean(access);
  if (access) {
    const to = state.out === PAGE ? 'the page’s own sound' : gone ? `"${state.out}", which is not connected` : `"${state.out}"`;
    $('midi-status').textContent = `Listening to ${heard} ${heard === 1 ? 'input' : 'inputs'}; sending to ${to}.`;
  } else $('midi-status').textContent = 'MIDI is not connected yet. The page’s own sound works without it.';
}

// ---- Listening to the band ----

/** How long without sound coming in counts as the input having gone quiet (it sends silence, or nothing). */
const DEAF_MS = 1000;

/** Sound from the input: the ear takes it in, and once a beat the follower moves the grid to what was heard. */
function onSound(samples, t) {
  if (!ear) return;
  // "Play clips earlier": the band is taken to be that much earlier than it was heard.
  ear.push(samples, t - state.hearShift);
  if (follower?.update()) tempoMoved(false);
  if (tracker) model.push(samples, t - state.hearShift);
}

async function listen(on) {
  hearing.stop();
  model.stop();
  ear = follower = tracker = null;
  $('hear').checked = on;
  $('hear-more').hidden = !on;
  shown.heard = '';
  if (!on) return;
  $('hear-state').textContent = 'Asking the browser for the audio input…';
  try {
    if (!(await hearing.start(state.hearIn, onSound, () => listen(false).then(() => say('The audio input went away, so listening is off.'))))) return;
  } catch (error) {
    await listen(false);
    const denied = error.name === 'NotAllowedError' || error.name === 'SecurityError';
    return say(denied ? 'The browser did not allow the audio input. Allow the microphone for this site (the icon beside the address) and try again.' : 'No audio input could be opened.');
  }
  ear = new Ear(hearing.sampleRate);
  const byModel = state.hearBy === 'model' && BeatModel.possible;
  $('hear-by').value = byModel ? 'model' : 'ear';
  $('hear-more').dataset.by = byModel ? 'model' : 'ear';
  if (byModel) {
    tracker = new Tracker(grid);
    model.start(hearing.sampleRate);
  } else {
    follower = new Follower(ear, grid);
    follower.seeded = tapped;
  }
  const inputs = await hearing.inputs().catch(() => []);
  const usual = Object.assign(document.createElement('option'), { value: '', textContent: 'The computer’s usual input' });
  $('hear-in').replaceChildren(usual, ...inputs.map(({ id, name }) => Object.assign(document.createElement('option'), { value: id, textContent: name })));
  $('hear-in').value = inputs.some(({ id }) => id === state.hearIn) ? state.hearIn : '';
  $('hear-in').title = hearing.label;
}

/** The level and what it makes of the beat, drawn when they change. */
function drawHearing(now) {
  if (!ear) return;
  const deaf = now - hearing.lastSound > DEAF_MS;
  // The meter is in decibels: from -60 (empty) to 0 (full).
  const level = deaf ? 0 : Math.round(Math.min(1, Math.max(0, 1 + Math.log10(ear.level + 1e-9) / 3)) * 50) * 2;
  const text = tracker
    ? modelSays(now, deaf || level === 0)
    : deaf || level === 0
    ? 'No sound comes in.'
    : !grid.running || !follower.seeded
      ? 'Sound comes in. Tap “This is one” on three bars running; from there it keeps the beat by ear.'
      : follower.sure
        ? 'Hears the beat.'
        : !follower.lost
          ? 'Listening for the beat…'
          : 'Cannot make out the beat: holding the tempo. If it has drifted when the beat is back, tap “This is one” on two bars running.';
  const key = `${level}|${text}`;
  if (shown.heard === key) return;
  shown.heard = key;
  $('level').style.width = `${level}%`;
  $('hear-state').textContent = text;
  const sure = tracker ? tracker.held(now) && tracker.oneKnown : grid.running && follower.seeded && follower.sure;
  $('hear-state').dataset.sure = String(Boolean(sure && !deaf));
}

/** What the model makes of the band, in words. */
function modelSays(now, silent) {
  if (!model.ready) return 'Loading the model (about 25 MB the first time)…';
  if (silent) return 'No sound comes in.';
  const late = model.behind > 25 ? ' The model is running behind on this computer.' : '';
  if (!tracker.held(now)) return (tracker.following ? 'Cannot make out the beat: holding the tempo.' : 'Listening for the beat…') + late;
  if (tracker.pinned) return `Hears the beat. The one is where you tapped it.${late}`;
  return (tracker.agreed ? 'Hears the beat and the one.' : 'Hears the beat; working out where the one is… (tap “This is one” to say so yourself)') + late;
}

// ---- Assigning keys and pedals ----

function assign(name, what) {
  if (what) state.assigns[name] = what;
  else delete state.assigns[name];
  learning = null;
  save();
  drawAssigns();
  say(what ? `${label(what)} is now ${nameOf(name)}.` : '');
}
const nameOf = (name) => ({ tap: 'Tap', one: 'This is one', stop: 'Stop all', next: 'Next clip' })[name] ?? `slot ${Number(name.slice(5)) + 1}`;

function drawAssigns() {
  for (const button of document.querySelectorAll('.assign')) {
    const name = button.dataset.control;
    const what = state.assigns[name];
    button.textContent = learning === name ? 'Press a key or pedal…' : what ? label(what) : 'Assign';
    button.classList.toggle('learning', learning === name);
    button.classList.toggle('set', Boolean(what) && learning !== name);
    button.title = what ? 'Press to change it' : 'Choose the key, pedal or computer key that does this';
  }
}

document.addEventListener('click', (event) => {
  const button = event.target.closest('.assign');
  if (!button) return;
  learning = learning === button.dataset.control ? null : button.dataset.control;
  drawAssigns();
  say(learning ? 'Press the pedal, the key on your keyboard or the computer key to use. Esc leaves it as it is; Backspace takes it away.' : '');
});

window.addEventListener('keydown', (event) => {
  if (event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
  if (learning) {
    event.preventDefault();
    if (event.code === 'Escape') {
      learning = null;
      drawAssigns();
      say('');
    } else if (event.code === 'Backspace' || event.code === 'Delete') assign(learning, null);
    else assign(learning, { kind: 'key', code: event.code });
    return;
  }
  if (event.code === 'Escape' && rec) return finishRecording(false);
  if (event.target.closest?.('input, select, textarea')) return;
  const names = controls.namesForKey(event.code);
  if (names.length === 0) return;
  event.preventDefault();
  for (const name of names) act(name, event.timeStamp);
});

// ---- The page ----

/**
 * A press on a button. A mouse acts when its button goes down, which is quickest. A finger acts on lifting
 * (the click), so that a thumb that starts scrolling on a slot does not start its clip, and so that the
 * press counts as the gesture a browser wants before a page may sound. Enter and Space work too.
 */
function onPress(element, run) {
  let taken = false;
  element.addEventListener('pointerdown', (event) => {
    taken = event.pointerType === 'mouse' && event.button === 0;
    if (taken) run(event.timeStamp);
  });
  element.addEventListener('click', (event) => {
    if (!taken) run(event.timeStamp);
    taken = false;
  });
}

function flash(name) {
  const element = name.startsWith('slot:') ? document.querySelector(`.slot[data-slot="${name.slice(5)}"] .fire`) : $(name);
  if (!element) return;
  element.classList.remove('hit');
  void element.offsetWidth;
  element.classList.add('hit');
}

function buildSlots() {
  const list = $('slots');
  state.slots.forEach((slot, i) => {
    const item = document.createElement('li');
    item.className = 'slot';
    item.dataset.slot = i;
    item.innerHTML = `
      <div class="slot-head">
        <button type="button" class="num" title="Make this the next clip of the sequence" aria-label="Slot ${i + 1}: make it the next clip of the sequence">${i + 1}</button>
        <span class="upnext">next</span>
        <input class="name" type="text" maxlength="40" placeholder="Name" aria-label="Name of slot ${i + 1}" />
        <button type="button" class="assign" data-control="slot:${i}"></button>
      </div>
      <button type="button" class="fire">
        <canvas class="roll" width="600" height="96" aria-hidden="true"></canvas>
        <span class="progress"></span>
        <span class="what"></span>
      </button>
      <div class="tools">
        <button type="button" class="rec">Record</button>
        <button type="button" class="mode" title="Played once, or round and round until pressed again"></button>
        <label>Ch <select class="ch" aria-label="MIDI channel">${Array.from({ length: 16 }, (_, c) => `<option value="${c}">${c + 1}</option>`).join('')}</select></label>
        <span class="len"><button type="button" class="less" aria-label="A bar shorter">−</button><span class="bars"></span><button type="button" class="more" aria-label="A bar longer">+</button></span>
        <button type="button" class="seq" title="Whether “Next clip” plays this slot in its turn"></button>
        <button type="button" class="clear">Clear</button>
      </div>`;
    list.append(item);
    const q = (selector) => item.querySelector(selector);
    q('.name').value = slot.name;
    q('.name').addEventListener('input', (event) => {
      slot.name = event.target.value;
      save();
    });
    onPress(q('.fire'), (t) => act(`slot:${i}`, t));
    q('.rec').addEventListener('click', () => record(i));
    q('.num').addEventListener('click', () => makeNext(i));
    q('.seq').addEventListener('click', () => {
      slot.seq = slot.seq === false;
      sequence.include(i, slot.seq);
      save();
      drawSlot(i);
    });
    q('.mode').addEventListener('click', () => {
      slot.mode = slot.mode === 'loop' ? 'once' : 'loop';
      deck.set(i, { mode: slot.mode });
      save();
      drawSlot(i);
    });
    q('.ch').addEventListener('change', (event) => {
      slot.ch = Number(event.target.value);
      deck.set(i, { ch: slot.ch });
      save();
      tick();
    });
    const resize = (by) => {
      if (!slot.clip) return;
      const bars = Math.min(MAX_BARS, Math.max(1, Math.round(slot.clip.beats / grid.beatsPerBar) + by));
      slot.clip = { ...slot.clip, beats: bars * grid.beatsPerBar };
      deck.set(i, { clip: slot.clip });
      save();
      drawSlot(i);
      tick();
    };
    q('.less').addEventListener('click', () => resize(-1));
    q('.more').addEventListener('click', () => resize(1));
    let sure = 0;
    q('.clear').addEventListener('click', (event) => {
      if (!slot.clip) return;
      if (!sure) {
        event.target.textContent = 'Really clear?';
        sure = setTimeout(() => {
          sure = 0;
          event.target.textContent = 'Clear';
        }, 3000);
        return;
      }
      clearTimeout(sure);
      sure = 0;
      event.target.textContent = 'Clear';
      slot.clip = null;
      deck.set(i, { clip: null });
      save();
      drawSlot(i);
      tick();
    });
    drawSlot(i);
  });
}

/** The parts of a slot that change only when its clip or settings do. */
function drawSlot(i) {
  const slot = state.slots[i];
  const item = document.querySelector(`.slot[data-slot="${i}"]`);
  const q = (selector) => item.querySelector(selector);
  q('.mode').textContent = slot.mode === 'loop' ? 'Loop' : 'Once';
  q('.seq').textContent = slot.seq === false ? 'Not in sequence' : 'In sequence';
  q('.seq').setAttribute('aria-pressed', String(slot.seq !== false));
  q('.ch').value = slot.ch;
  const bars = slot.clip ? slot.clip.beats / grid.beatsPerBar : 0;
  q('.bars').textContent = slot.clip ? `${Number.isInteger(bars) ? bars : bars.toFixed(1)} ${bars === 1 ? 'bar' : 'bars'}` : '';
  for (const selector of ['.less', '.more', '.clear', '.mode']) q(selector).disabled = !slot.clip;
  if (q('.name').value !== slot.name) q('.name').value = slot.name;
  drawRoll(q('.roll'), slot.clip);
}

/** The clip's notes as small bars: time across, pitch up. */
function drawRoll(canvas, clip) {
  const ctx = canvas.getContext('2d');
  const { width, height } = canvas;
  ctx.clearRect(0, 0, width, height);
  if (!clip) return;
  const notes = clip.notes.filter((note) => note.at < clip.beats);
  if (notes.length === 0) return;
  const low = Math.min(...notes.map((note) => note.note));
  const high = Math.max(...notes.map((note) => note.note));
  const rows = Math.max(8, high - low + 1);
  const row = height / (rows + 2);
  ctx.fillStyle = getComputedStyle(canvas).color;
  ctx.globalAlpha = 0.25;
  for (let beat = grid.beatsPerBar; beat < clip.beats; beat += grid.beatsPerBar) ctx.fillRect((beat / clip.beats) * width, 0, 1, height);
  ctx.globalAlpha = 0.8;
  for (const note of notes) {
    const x = (note.at / clip.beats) * width;
    const w = Math.max(3, (Math.min(note.len, clip.beats - note.at) / clip.beats) * width - 1);
    const y = height - row * (note.note - low + (rows - (high - low + 1)) / 2 + 2);
    ctx.fillRect(x, y, w, Math.max(2, row - 1));
  }
}

const WORDS = {
  empty: 'Empty',
  ready: 'Play',
  waiting: 'Starts on the line…',
  playing: 'Playing',
  looping: 'Playing: press to end',
  stopping: 'Ends on the line',
  counting: 'Recording in',
  recording: 'Recording: press when done',
};
const shown = { place: '', bar: '', slots: [], heard: '', next: '' };

/** What changes all the time: the count, and each slot's state. */
function frame() {
  const now = performance.now();
  const beat = grid.beatAt(now);
  const { bar, beat: inBar } = grid.count(now);
  const place = grid.running ? `${bar}.${inBar}` : '–';
  if (place !== shown.place) {
    shown.place = place;
    $('place').textContent = place;
    $('place').dataset.long = String(place.length > 5);
  }
  // The bar as a ring or a track: drawn anew while the count runs, and once when something else changes.
  const per = grid.beatsPerBar;
  tracker?.idle(now);
  const doubt = tracker ? !tracker.oneKnown : Boolean(follower?.lost);
  const barKey = grid.running ? '' : `${state.look}|${per}|${doubt}|${$('ring').clientWidth}|${$('track').clientWidth}`;
  if (grid.running || barKey !== shown.bar) {
    shown.bar = barKey;
    barView.draw({ look: state.look, running: grid.running, beats: per, pos: ((beat % per) + per) % per, beatMs: grid.beatMs, doubt });
  }
  state.slots.forEach((slot, i) => {
    let what = deck.state(i, beat);
    let text = '';
    if (rec?.slot === i) {
      what = beat < rec.start ? 'counting' : 'recording';
      text = what === 'counting' ? `${WORDS.counting} ${Math.max(1, Math.ceil(rec.start - beat))}` : WORDS.recording;
    } else {
      if (what === 'playing' && slot.mode === 'loop') what = 'looping';
      text = WORDS[what];
    }
    const progress = Math.round((deck.progress(i, beat) ?? 0) * 200) / 2;
    const key = `${what}|${text}|${progress}`;
    if (shown.slots[i] === key) return;
    shown.slots[i] = key;
    const item = document.querySelector(`.slot[data-slot="${i}"]`);
    item.dataset.state = what;
    item.querySelector('.what').textContent = text;
    item.querySelector('.progress').style.width = `${progress}%`;
    item.querySelector('.rec').textContent = rec?.slot === i ? 'Done' : 'Record';
  });
  // Which clip "Next clip" starts.
  const upNext = sequence.next;
  const nextKey = upNext === null ? '' : `${upNext}|${state.slots[upNext].name}`;
  if (nextKey !== shown.next) {
    shown.next = nextKey;
    for (const item of document.querySelectorAll('.slot')) item.toggleAttribute('data-next', Number(item.dataset.slot) === upNext);
    $('next-name').textContent = upNext === null ? '' : `${upNext + 1}${state.slots[upNext].name ? ` · ${state.slots[upNext].name}` : ''}`;
  }
  drawHearing(now);
  requestAnimationFrame(frame);
}

// ---- Setting up ----

buildSlots();
drawAssigns();
if (state.look !== 'track') state.look = 'ring';
$('look').value = state.look;
document.querySelector('.transport').dataset.look = state.look;
$('bpm').value = state.bpm;
$('beats').value = state.beatsPerBar;
$('quantize').value = state.quantize;
$('thru').checked = state.thru;
$('click').checked = state.click;
$('latching').checked = state.latching;
ports();

onPress($('tap'), (t) => act('tap', t));
onPress($('one'), (t) => act('one', t));
onPress($('stop'), (t) => act('stop', t));
onPress($('next'), (t) => act('next', t));

$('bpm').addEventListener('change', (event) => {
  const bpm = Number(event.target.value);
  if (!(bpm >= MIN_BPM && bpm <= MAX_BPM)) return (event.target.value = state.bpm);
  grid.setBpm(bpm, performance.now());
  follower?.reset();
  tracker?.forget();
  state.bpm = bpm;
  save();
});
$('beats').addEventListener('change', (event) => {
  // Clips are whole bars: with another bar length they would no longer fit, so everything stops first.
  silence();
  tick();
  state.beatsPerBar = Number(event.target.value);
  grid.setBeatsPerBar(state.beatsPerBar, performance.now());
  follower?.reset();
  tracker?.reset();
  save();
  shown.place = '';
  state.slots.forEach((_, i) => drawSlot(i));
});
$('quantize').addEventListener('change', (event) => {
  state.quantize = event.target.value;
  save();
});
$('look').addEventListener('change', (event) => {
  state.look = event.target.value;
  document.querySelector('.transport').dataset.look = state.look;
  save();
});
$('out').addEventListener('change', (event) => {
  silence();
  tick();
  state.out = event.target.value;
  save();
  ports();
});
$('in').addEventListener('change', (event) => {
  state.input = event.target.value;
  save();
  ports();
});
for (const id of ['thru', 'click', 'latching']) {
  $(id).addEventListener('change', (event) => {
    state[id] = event.target.checked;
    controls.latching = state.latching;
    save();
  });
}
$('connect').addEventListener('click', connect);

// Listening is switched on by hand each time the page is opened: a browser wants a press before it listens.
if (Hearing.possible) {
  $('hear-shift').value = state.hearShift;
  $('hear').addEventListener('change', (event) => listen(event.target.checked));
  $('hear-in').addEventListener('change', (event) => {
    state.hearIn = event.target.value;
    save();
    listen(true);
  });
  $('hear-by').addEventListener('change', (event) => {
    state.hearBy = event.target.value;
    save();
    listen(true);
  });
  $('hear-shift').addEventListener('change', (event) => {
    const shift = Number(event.target.value);
    if (!(Math.abs(shift) <= 300)) return (event.target.value = state.hearShift);
    state.hearShift = shift;
    save();
  });
} else {
  $('hear').disabled = true;
  $('hear-no').hidden = false;
}
$('examples').addEventListener('click', () => {
  let next = 0;
  state.slots.forEach((slot, i) => {
    if (slot.clip || next >= EXAMPLES.length) return;
    const example = EXAMPLES[next++];
    // The examples are written in four beats to the bar.
    Object.assign(slot, { name: slot.name || example.name, clip: structuredClone(example.clip), mode: example.mode });
    deck.set(i, { clip: slot.clip, mode: slot.mode });
    drawSlot(i);
  });
  save();
  say(next ? 'Press a slot to play it. "This is one" and Tap set where the bar is.' : 'There is no empty slot left.');
});

// Nothing is left sounding when the page goes away.
window.addEventListener('pagehide', () => {
  silence();
  tick();
  hearing.stop();
  model.stop();
});

// For looking at the parts from the browser's console, and for checks without a band.
window.riffsParts = {
  grid,
  deck,
  sequence,
  bar: barView,
  get ear() {
    return ear;
  },
  get follower() {
    return follower;
  },
  get tracker() {
    return tracker;
  },
  model,
};

if (!navigator.requestMIDIAccess) connect();
else if (state.wanted) connect();
requestAnimationFrame(frame);
