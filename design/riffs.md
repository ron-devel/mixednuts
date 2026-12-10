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

- `src/riffs/core/` has no browser APIs and is tested by `scripts/riffs.test.mjs`: `listen.js` (the ear and the follower, see Listening below), `grid.js` (the grid and `launch`), `deck.js` (slots and what they play: `advance(now, to, late)` hands out note-ons and note-offs by beat; `Stamper` keeps a note-off from being sent before its note-on), `take.js` (a recording becomes a clip), `controls.js` (reading MIDI, assignments, names), `examples.js`. Keep it that way: the same code is meant to move into a native app or a Max for Live device one day.
- `src/riffs/riffs.js` is the page: ports, the slots on screen, storage. Every 25 ms (ticks from a worker, because a browser slows the timers of a page it cannot see) and after every press, `tick()` hands the port everything due in the next 100 ms with its exact time (`output.send(bytes, time)`). Times of taps and presses are the events' own timestamps.
- **No note is left sounding:** every note-on handed out is remembered until its note-off went out; stopping, a new clip, another channel, Stop all, another port and leaving the page all end what sounds. A test plays random presses and leaps of the grid and counts.
- A clip is `{ beats, notes: [{ at, len, note, vel }] }`, all in beats, so it follows the tempo.

## Measured

- **Tapping the one, made-up band** (steady at 97 while the grid was set to 100, a foot off by up to ±25 ms, 200 runs): after taps at bars 0, 4 and 8 the worst bar line in the next eight bars was about 50 to 70 ms off; taps in three bars running hold less well (up to about 0.2 s within eight bars), since a short stretch says little about the tempo. A band that speeds up steadily (0.1 bpm a bar) with a tap every four bars: up to about 0.1 s before the next tap. A longer fitting window (16 bars) was a little better for the steady band and worse for the drifting one; 12 is in between.
- A finger acts on lifting, a mouse on pressing down (`onPress` in `riffs.js`): a thumb that starts scrolling on a slot must not start its clip, and a touch-down may not count as the gesture a browser wants before a page may sound (iPhone; not tried).
- **In headless Chromium with stand-in ports:** the first note of a clip 0.0 ms from the bar line, handed over 90 ms ahead; a press 66 ms after the line starts at once; Stop all ends everything within a tenth of a second; a take of two notes over two bars becomes that clip; everything is there after a reload; a phone without MIDI plays the examples with the page's sound.

## Not tried

Nothing was tried on real gear: a real MIDI port, Ableton, a footswitch, a MIDI keyboard, a phone, Safari. How the page's sound and the click sound. Whether Chrome freezes a covered or minimised window in spite of the worker's ticks. How late a pedal's press arrives in the browser.

## Listening (v47, a try-out)

The owner: "Can't you write our own tempo follower", "I might want to use this live or with other DAWs", and of the one: "I'd tap the one from time to time." So the app has a listener of its own, with no model and nothing downloaded. It is off until the box "Listen to the band" is ticked, each time the page is opened; with it off everything is as in v46.

- **What it does.** It holds the tempo and the place of the beats by ear, so the taps can stop. It does **not** find the tempo or the first beat of a bar by itself: a song is still started with three ones (or beat taps), and the one stays the owner's to say.
- **The ear** (`Ear` in `core/listen.js`): every 10 ms, how much louder each of 24 bands (50 Hz to 9 kHz) got in a window of 23 ms, added up: a number that is high where a drum hit or a plucked note begins. Its own small FFT; about 5 ms of work for a second of sound.
- **The follower** (`Follower`): once a beat it looks where the last eight beats of the grid fell against what the ear heard, tries the grid a little earlier and later (up to 0.18 of a beat), and moves it half of the way to the best fit, and the length of a beat by a tenth of that. Beats that stand out 1.6 times from the sound around them count fully ("Hears the beat" after four in a row), fainter ones count less, below 1.1 times not at all: then the grid keeps its tempo ("Cannot make out the beat" after eight in a row).
- **It waits for a tap.** A grid that merely started (a clip was pressed, at whatever tempo is typed in) is not followed: tried on the four recordings from 120 with no tap, it settled on the band's tempo in two and on a wrong one in two. One tap is enough to set it going, so with a wrong tempo and a single tap it can still settle wrongly and say it hears the beat; three ones give it the tempo.
- **"This is one" while listening.** When it hears the beat and the tap is within 0.15 of a beat of one, that beat becomes the first of the bar and nothing else moves (the ear places a beat better than a foot). Otherwise the tap is believed as in v46: the bar line moves to the tap, and for one bar the listener leaves the grid alone, so a clip started with the tap begins on it and taps on bars running are not disturbed. Two taps on bars running give the tempo too, which is what brings it back after a passage where it lost the band.
- **The page** (`hear.js`, `hear-worklet.js`): the audio input is opened with echo cancelling, noise removal and levelling off; an audio worklet hands the samples to the page; their time is counted in samples and tied to the page's clock by the promptest arrivals (a piece can come late, never early), so a busy page does not shake it. The input is never played: it leads to the output only through a gain of nothing. A level, what it makes of the beat, the choice of input, and "Play clips earlier by … ms" (moves everything heard, to make up for the delay of the input and of the DAW's sound; set by ear). The chosen input and that number are kept; that listening is on is not.

### Measured (offline, the same code)

Bar lines count as in time within 80 ms, judged 100 ms before each (when a clip would be sent). The foot is off by up to ±25 ms. Listening and tapping were given the same three taps to start.

- **Made-up bands** (drums, bass, hiss; 150 s, five runs each): listening held every bar in all six: steady 97 (median 3 ms), kick only on the one at 132 (4 ms), tempo wandering 4% either way in a minute (15 ms, worst 64), speeding up 96 to 108 (6 ms), fills every four bars (2 ms), a drummer loose by ±25 ms (12 ms). Three taps alone were lost within two bars; a tap every eight bars alone: about 20 ms on steady bands with a worst of 0.2 s, and lost on the two whose tempo moves.
- **Four finished recordings** (full mixes with a steady beat, of nine tried; the other five had no beat truth to measure against), each as recorded and with the tempo bent three ways (swaying 3% either way in 50 s, in 120 s, and 6% faster by the end): 16 cases of 200 s, two runs each.
  - Listening, no more taps: all bars held in 13 of 16; 96% of all bars in time, median 7 ms. The three it lost (all with bent tempo) went wrong in a passage without clear beats, where it kept its tempo while the bent tempo moved on, and it did not find the band again by itself.
  - Listening and one tap every 16 bars: 98% in time (worst case 87%). With two taps on bars running every 16 bars: 98.5% (worst case 89%).
  - It said "hears the beat" at 19 of the 113 bars that were off (2944 bars in all), all in one recording where it sat half a beat out for a while: there one tap on the one is far from its beats and so is believed.
  - Taps alone every 8 bars: 68% in time, no case held throughout. Every 4 bars: 78%, 8 of 16.
  - With the app's own clip mixed into what it hears (a tone on every half beat of its grid, a third as loud as the band): 10 of 16, 91%. So the input should carry the band and not these clips.
- **In headless Chromium**, a made-up band at 97 played into a stand-in microphone, the page starting at 120: after three taps and 25 s the tempo read 96.97, the grid's beats were on the heard beats within 2 ms, a clip's first note fell 1 ms from a beat of the band, and after 45 s the loop's notes were within 4 ms. A tap 25 ms before the third beat of the bar made that beat the one and moved no beat by more than 4 ms. Unticking stops it.

### Not known

- Everything on real gear: which channels of an audio interface a browser will open, the real delay of an input (the page does not know it; "Play clips earlier" is there to make up for it), how it does with a microphone in a room, with a bass signal alone, or with this band. The recordings above are finished mixes with their tempo bent by a computer, not a band without a click.
- The message for a refused microphone was not seen in a browser (the headless one answers differently); a missing input was.
- Tempo bent inside a passage without drums is the known weak spot. Tried and dropped: looking further for the beat the longer it is unsure (it did worse on the same recordings).

## A model for the one: Beat This! Live, tried offline and timed in a browser

What our listener cannot do is find the tempo and the first beat of a bar with no tap at all. That takes a trained model. The owner allowed its weights' host on 10 December 2026; it was run on the same recordings, and then (the owner: "do the speed streaming measurement") made to run one frame at a time and timed in a browser. Not in the app yet.

- **What it is.** Beat This! Live (`CPJKU/beat_this_live`, ISMIR 2026, code and weights under MIT): a beat and downbeat tracker made for live use. It only looks back; every 20 ms it says how likely a beat and a first beat of a bar is now. Three sizes: the plain one and "Zero" (2.1 million numbers, 8 MB), and "Large" (20 million, 81 MB). The abstract gives F1 on GTZAN of 86.7 for beats and 74.1 for downbeats, without saying for which size. The README warns that some training recordings are copyrighted, which matters if this becomes a product.
- **How it was run.** As the paper does for live use: one pass that only looks back, then its own peak picking that only looks back (`shifted_causal_local_max`). The checkpoints were loaded as plain weights only (they hold a file path besides numbers; nothing else was unpickled). Two opinions of the truth: the steady beat our own ear fits (beats only), and the offline Beat This! model (`final0`, which sees the whole recording and so is not for live use) for beats and for which beat is the one. The offline model is a relative of the live one, so the two can be wrong together; nobody checked the ones by ear.
- **The 16 cases above** (four recordings, tempo bent three ways), no taps at all:

  | | beats found (F, within 70 ms) against our ear / the offline model | downbeats (F) against the offline model | downbeats it named that are the offline model's one |
  |---|---|---|---|
  | plain (small) | 96.3 / 96.6 | 94.8 | 95.8% |
  | Zero (small, 40 ms ahead) | 95.4 / 95.9 | 95.3 | 95.4% |
  | Large | 96.9 / 97.5 | 96.4 | 97.6% |

  It named the one rightly three bars running after a median of 6 s, in every case. Its beats sit about 12 ms after where our ear puts them.
- **As the app needs it.** A grid made only from its beats and downbeats (the last nine beats give tempo and place, the last three downbeats vote on the one), asked 100 ms before each true bar line where that line is: in time (within 80 ms) at 94.6% of 1452 bar lines for the plain model, 94.8% for Zero, 96.8% for Large; the worst case 88%, median 12 to 14 ms. Our own listener, started with three taps: 96.2%, worst case 57%, and it cannot find the one. So the model without a single tap is level with our listener after three, and it does not lose the band for good when the tempo bends.
- **The five recordings our test left out** (no steady beat to measure against; the offline model is the only truth here): four went very well (bar lines in time 95 to 100% for the plain model, 89 to 100% for Large), and one, a stripped-down song without drums at about 75 bpm, badly: beats F 71 (Large 77), bar lines in time 44% (48%). All five together: 90.2% for both sizes.
- **Speed, as published.** One pass over a whole recording took 23 to 43 s for 200 s of sound on one core of the cloud server (either size): 2 to 4 ms for each 20 ms frame. Run the way the repository streams it (the whole window looked at again at every step), one step of the small model took 68 ms with a window of 2.6 s, 130 ms with 5 s and 319 ms with the 10 s it was trained on (262 ms with the repository's cache for the attention), against the 20 ms there is; and the shorter windows agree less with the whole pass (0.86, 0.97, 0.99).
- **Speed, one frame at a time, in a browser** (`scripts/beat-this-live/` has the step, the export and the check; its README has the full table). The step was written anew so that every frame is worked out once: the model's memory (the last two frames into four convolutions, the keys and values of the last 512 frames for nine attentions, 16 MB) is passed in and handed back. It gives the whole pass's values within 0.0012 (they run from about -13 to 10), also past the 512 frames and with frames numbered from a million. Exported as ONNX (8.6 MB for the small model) and run with onnxruntime-web (WebAssembly) in a worker in headless Chromium on the cloud server (Xeon at 2.3 GHz): **the small model takes a median of 8 to 11 ms a step on one thread** (three runs), 95% of steps under 11 to 15 ms, the worst 19 to 40 ms; 0, 2 and 11 of 3087 steps took longer than the 20 ms there is. With two threads 5.9 ms. Outside the browser (onnxruntime, one thread) 4.5 to 5.6 ms. The large model on one thread takes 24 to 26 ms and so does not keep up; with four threads 12 ms.
- **What that means.** The small model can run live in a browser on one thread, with about half its time to spare on this server, and it is the one that would be used. A step that is late once in a while delays what it hears by a frame or two; the grid plays ahead from the beats before. Not measured: any other computer or browser, a phone, WebGPU, the model's input (expected small: our own ear does comparable work in a small part of a millisecond), sound arriving in real time, and the page doing its other work at the same time. Several threads need headers the site does not send today.
- **What it would still take to use it.** The model file served from our own site (8.6 MB, loaded only when asked for), its input computed in the page exactly as the model was trained (a mel spectrogram, 50 frames a second; each frame needs 23 ms of sound after its moment), the model's own peak picking, and a grid like the one above in place of, or beside, our follower; "This is one" stays as the correction. Then the same tests as for our listener, and a recording of the band without a click, which is still the test that counts.
- **Ableton's own Tempo Follower** (Live 11) follows a band's tempo from an audio input; its documentation says nothing about finding the first beat of a bar. Ableton only.
- If it moves into Ableton one day: a Max for Live device can set Live's tempo and start clips; an ordinary VST cannot. A web page cannot speak Ableton Link (it would need a small native helper). `core/listen.js` has no browser APIs, so it can move with the rest.

## The bar on screen (v50)

The owner: "The bar.beat is nice but can you think of other good visuals that will emphasize the one and at the same time show me where I am and relative to the bar length? (But please nothing that can cause seizures)".

- **A ring** (the default) round the count: once round is one bar, the one is at the top. A dot goes round; a thin band grows behind it; a notch marks each beat. The one is a socket the dot lands in, and the socket grows a little through the last beat before the one, so the one is seen coming.
- **A track** ("Show the bar as"): the same bar from left to right across the top, a socket at both ends (this bar's one and the next).
- **Nothing blinks** (`src/riffs/bar.js`). The tempo goes up to 300, five beats a second; more than three flashes a second is what is unsafe for photosensitive epilepsy (WCAG 2.3.1). So the place is shown by position and size: the band of the bar just ended fades over 350 ms instead of vanishing, and the socket changes size, not brightness. The row of dots that lit one per beat is gone. With "reduce motion" set on the device, the dot steps from beat to beat and nothing fades or grows.
- **When the one may be wrong** (the listener has lost the beat), the socket is drawn open and grey and so is the band.
- Looked at in headless Chromium: light and dark, desktop and phone width, 2 beats at 300 and 12 beats at 30, a bar number of four digits, reduced motion. One drawing takes about 0.01 ms. Not seen moving by a person, and not on a stage from a distance.
- Thought of, not built: a ball that bounces on every beat and highest into the one (good for the beat, poor for the place in the bar); the same ring filling the whole window for a stage view; marks for four-bar phrases round the ring.

## Offered, not built

- A MIDI file out of and into a slot, so a clip can be edited in Ableton and brought back (the owner expects to edit clips there).
- Sets of slots per song. Recording that stops by itself after a set number of bars. Sending a MIDI clock (a correction of the one would make a DAW jump). Stepping through a part note by note with the foot (the owner chose phrases).
