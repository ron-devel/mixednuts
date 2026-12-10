# Riffs

Clips recorded once from a MIDI keyboard and started in time by a pedal or a key, for a bass player whose hands are busy. At `/riffs/` (`src/riffs/`), linked from the home page. Started 10 December 2026.

## What the owner asked for

- "I play bass with both hands but sometimes I want to play riffs (guitar or keyboard) or chords or melodies simultaneously. I have footswitches and tap tempo." The trigger "might also be a midi keyboard".
- Phrases, not note-by-note stepping. "Record midi once. I can edit the clip anyway in Ableton." Ableton makes the sound ("I have a rich library already").
- The band plays without a click. The big wish: the app listens to the band, finds the tempo and the first beat of each bar, and a triggered clip plays quantized. "So cool I'd consider a native app or plugin for this." The same listener would serve a "co-jammer, like an AI musician".
- "I might want to use this live or with other DAWs": so the app holds the clips and plays the notes itself; no feature of one DAW is relied on.
- "This is one": "I could help with that if we can assign a footswitch. I'd tap the one from time to time."

## What is built (v46)

- **Eight slots.** Each holds a clip, a name, Once or Loop, and a MIDI channel (so each can play its own instrument in the DAW). Record: a count-in to the next bar line (a whole bar more when the line is under two beats away), then everything played on the keyboard is written down; Done (or the slot's own pedal) ends it. The clip is as many whole bars as it takes to hold the last note played; − and + change the length without losing notes.
- **The grid** (`core/grid.js`): tempo, beats in a bar, and where beat 0 is. Two taps move it:
  - **This is one:** the nearest bar line moves to the tap itself. The tempo is fitted through the last "one" taps that agree (up to 5, within 12 bars; a tap fits when the bars since the one before are within 12% of the tempo so far). Three evenly spaced taps set a new tempo however far from the old one (a new song); two do not (a slip of the foot).
  - **Starting a song:** three ones in three bars running, or four beat taps; then a tap on the one every four to eight bars. The bars between two taps are counted with the tempo so far, so far from it they are miscounted: on a fresh page (120) with a band at 97, two taps four bars apart count as five bars and give 121. Taps more than 16 bars apart only move the bar line. The page's help says so.
  - **Tap:** beat taps; from the second on their spacing is the tempo, and each puts a beat on the tap. A single tap only pulls the nearest beat onto it.
- **Starting a clip** (`launch` in `core/grid.js`, `core/deck.js`): on the next bar (or beat, or at once). A press up to 150 ms after a line starts on that line, at once. A clip pressed up to 300 ms before "This is one" starts on that one. A loop pressed again ends on the next line; a clip played once and pressed again starts again; a clip that waits and is pressed again is called off. **Stop all** ends everything at once.
- **Assigning:** press "Assign" on a control or slot, then the pedal (controller), key (note), program change or computer key. Esc leaves it, Backspace clears it. Assigned keys are not passed on or recorded as music, except while a slot records: then every key is music. Footswitches that flip on and off with each press have a checkbox (they then fire on both).
- **MIDI:** "Send to" a port, or the page's own plain sound (`sound.js`, to try it without a DAW; also the click while recording). "Listen to" every input or one; the port the notes are sent to is never listened to (an IAC bus shows up as both). "Pass on what I play" is off by default: the keyboard usually reaches the DAW on its own.
- **Kept in the browser** (`localStorage`, key `mixednuts.riffs`): slots, clips, assignments, settings. Nothing goes to the server.
- **Example clips** fill the empty slots, so a first look needs no keyboard.

## How it is put together

- `src/riffs/core/` has no browser APIs and is tested by `scripts/riffs.test.mjs`: `grid.js` (the grid and `launch`), `deck.js` (slots and what they play: `advance(now, to, late)` hands out note-ons and note-offs by beat; `Stamper` keeps a note-off from being sent before its note-on), `take.js` (a recording becomes a clip), `controls.js` (reading MIDI, assignments, names), `examples.js`. Keep it that way: the same code is meant to move into a native app or a Max for Live device one day.
- `src/riffs/riffs.js` is the page: ports, the slots on screen, storage. Every 25 ms (ticks from a worker, because a browser slows the timers of a page it cannot see) and after every press, `tick()` hands the port everything due in the next 100 ms with its exact time (`output.send(bytes, time)`). Times of taps and presses are the events' own timestamps.
- **No note is left sounding:** every note-on handed out is remembered until its note-off went out; stopping, a new clip, another channel, Stop all, another port and leaving the page all end what sounds. A test plays random presses and leaps of the grid and counts.
- A clip is `{ beats, notes: [{ at, len, note, vel }] }`, all in beats, so it follows the tempo.

## Measured

- **Tapping the one, made-up band** (steady at 97 while the grid was set to 100, a foot off by up to ±25 ms, 200 runs): after taps at bars 0, 4 and 8 the worst bar line in the next eight bars was about 50 to 70 ms off; taps in three bars running hold less well (up to about 0.2 s within eight bars), since a short stretch says little about the tempo. A band that speeds up steadily (0.1 bpm a bar) with a tap every four bars: up to about 0.1 s before the next tap. A longer fitting window (16 bars) was a little better for the steady band and worse for the drifting one; 12 is in between.
- A finger acts on lifting, a mouse on pressing down (`onPress` in `riffs.js`): a thumb that starts scrolling on a slot must not start its clip, and a touch-down may not count as the gesture a browser wants before a page may sound (iPhone; not tried).
- **In headless Chromium with stand-in ports:** the first note of a clip 0.0 ms from the bar line, handed over 90 ms ahead; a press 66 ms after the line starts at once; Stop all ends everything within a tenth of a second; a take of two notes over two bars becomes that clip; everything is there after a reload; a phone without MIDI plays the examples with the page's sound.

## Not tried

Nothing was tried on real gear: a real MIDI port, Ableton, a footswitch, a MIDI keyboard, a phone, Safari. How the page's sound and the click sound. Whether Chrome freezes a covered or minimised window in spite of the worker's ticks. How late a pedal's press arrives in the browser.

## The listener (next)

The plan agreed with the owner: the app listens to the band and holds the tempo and the beat between the owner's taps; the tap on the one stays the truth for where the bar starts.

- **Ableton's own Tempo Follower** (Live 11) follows a band's tempo from an audio input; its documentation says nothing about finding the first beat of a bar. It is Ableton only, so it is not the plan, but it is a quick way for the owner to see how far tempo following alone goes.
- **Beat This! Live** (`CPJKU/beat_this_live`, ISMIR 2026, code and weights under MIT): an online beat and downbeat tracker, three sizes (the plain one and "Zero" have a transformer 128 wide, "Large" 512), 50 frames a second. The abstract gives F1 on GTZAN of 86.7 for beats and 74.1 for downbeats, without saying for which size. The README warns that some training recordings are copyrighted, which matters if this becomes a product. The weights are on `cloud.cp.jku.at`, which the cloud environment does not allow yet: the first step is to ask the owner to allow that host, run the model on a recording of the band, and count how often it finds the beat and the one.
- **Wanted from the owner:** a recording of the band without a click, best what the listener would hear (drum microphone, full mix or the bass signal).
- Speed of the model in a browser is not measured. A web page can hear an audio input and the tracker predicts ahead, so the browser's delay is not the obstacle; the open question is how well it hears this band.
- If it moves into Ableton one day: a Max for Live device can set Live's tempo and start clips; an ordinary VST cannot. A web page cannot speak Ableton Link (it would need a small native helper).

## Offered, not built

- A MIDI file out of and into a slot, so a clip can be edited in Ableton and brought back (the owner expects to edit clips there).
- Sets of slots per song. Recording that stops by itself after a set number of bars. Sending a MIDI clock (a correction of the one would make a DAW jump). Stepping through a part note by note with the foot (the owner chose phrases).
