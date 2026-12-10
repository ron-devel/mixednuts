// Controls: which key, pedal or computer key does what. No browser APIs.
//
// An assignment is { kind: 'note' | 'cc' | 'pc', ch, num } for MIDI or { kind: 'key', code } for the
// computer keyboard. Footswitches come in two kinds: one sends "down" on the press and "up" on lifting,
// the other flips between on and off with every press. The page asks which; nothing here guesses.

/** What a MIDI message is: { kind: 'note' | 'noteoff' | 'cc' | 'pc', ch, num, val }, or null for anything else. */
export function readMessage(data) {
  const [status, a = 0, b = 0] = data;
  const ch = status & 0x0f;
  switch (status & 0xf0) {
    case 0x90:
      return b > 0 ? { kind: 'note', ch, num: a, val: b } : { kind: 'noteoff', ch, num: a, val: 0 };
    case 0x80:
      return { kind: 'noteoff', ch, num: a, val: 0 };
    case 0xb0:
      return { kind: 'cc', ch, num: a, val: b };
    case 0xc0:
      return { kind: 'pc', ch, num: a, val: 0 };
    default:
      return null;
  }
}

const same = (assign, message) => assign && assign.kind === message.kind && assign.ch === message.ch && assign.num === message.num;

export class Controls {
  /** `assigns` maps a control's name to its assignment; `latching` is true for switches that flip on every press. */
  constructor(assigns = {}, latching = false) {
    this.assigns = assigns;
    this.latching = latching;
    this.levels = new Map(); // the last value of each controller, to tell a press from a lift
  }

  /** True when the message is a press: a key going down, a program change, a switch pressed. */
  pressed(message) {
    if (message.kind === 'note' || message.kind === 'pc') return true;
    if (message.kind !== 'cc') return false;
    const key = message.ch * 128 + message.num;
    const was = this.levels.get(key) ?? 0;
    this.levels.set(key, message.val);
    const up = was < 64 && message.val >= 64;
    const down = was >= 64 && message.val < 64;
    return this.latching ? up || down : up;
  }

  /** The names of the controls this message is assigned to (it may be a lift: ask pressed() too). */
  namesFor(message) {
    return Object.keys(this.assigns).filter((name) => same(this.assigns[name], message));
  }

  /** True when the message belongs to an assigned control, press or lift (so it is not passed on as music). */
  owns(message) {
    const as = message.kind === 'noteoff' ? { ...message, kind: 'note' } : message;
    return this.namesFor(as).length > 0;
  }

  /** The names of the controls a computer key is assigned to. */
  namesForKey(code) {
    return Object.keys(this.assigns).filter((name) => this.assigns[name]?.kind === 'key' && this.assigns[name].code === code);
  }
}

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
/** A note's name as Ableton writes it: 60 is C3. */
export const noteName = (num) => `${NAMES[num % 12]}${Math.floor(num / 12) - 2}`;

/** An assignment in a few signs, for the button that shows it. */
export function label(assign) {
  if (!assign) return '';
  if (assign.kind === 'key') return assign.code.replace(/^Key|^Digit/, '').replace(/^Arrow/, '');
  const ch = `ch ${assign.ch + 1}`;
  if (assign.kind === 'note') return `${noteName(assign.num)} · ${ch}`;
  if (assign.kind === 'cc') return `CC ${assign.num} · ${ch}`;
  return `PC ${assign.num + 1} · ${ch}`;
}
