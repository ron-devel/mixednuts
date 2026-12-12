# The jam companion

State on 12 December 2026. Nothing of this is built. This file is the brief for the next session, which runs
on the owner's MacBook: read it whole before doing anything.

## What the owner wants

In their words: "my dream is an effortless jamming companion eg I would play something on drums for a few bars
and it would think about a bass line or rhythm guitar etc that fits. (I can also give some basic helper prompts
like style or genre of music, artist style etc) then it will jam with me. Or conversely maybe I play a chord
sequence in guitar and after a few bars it will jam with me by playing bass and or drums or even melodies."

It grows out of Riffs (`design/riffs.md`), which can already hear the beat and the one from the band's audio.
The owner plays bass with both hands, uses footswitches and a MIDI keyboard, and Ableton for sounds.

## Two routes

| | Notes into Ableton | Audio model |
|---|---|---|
| How | Listen a few bars, write a MIDI clip, loop it in a Riffs slot, revise every few bars | A model hears the audio and plays audio back |
| Sound | The owner's Ableton library | The model's own sound, described in words |
| Missing | Hearing drum patterns or chords from audio, and the writer of the part | See below |

The notes route was not started. A cheap first step was suggested for it and not taken up: a "write me a part"
button (type style and key or chords, get a clip in a slot, no listening).

The owner turned to the audio route on hearing that such a model exists: "If I can describe the sound maybe it's
fine that it's audio and not midi." Everything below is about that model.

## Magenta RealTime 3

Read from its model card and its repository's documentation, not tested unless a later section says so:

- Google's `mrt3_base`, on Hugging Face (`google/magenta-realtime-3`) since 7 December 2026. Weights under
  CC-BY 4.0, code under Apache 2.0. Read the card's terms before anything made with it is published.
- Audio in, accompaniment audio out: 48 kHz stereo, one 40 ms frame out per 40 ms in. 2.3 billion parameters.
- Steered by a role (`bass`, `drums`, `other`, `bass+drums`, `bass+other`, `drums+other`, `bass+drums+other`)
  and a style, given as text or as an audio example.
- Code: `github.com/magenta/magenta-realtime`, PyPI package `magenta-rt` (3.0.0 was used), Python 3.12.
- Live playing needs Apple silicon. The makers' table says yes for M5 Max, M3 Max, M2 Max and M4 Pro, and no
  for M2 Pro, M1 Pro and the Airs. The owner's MacBook Pro has an M2 Max.
- For live use the repository lists `examples/python/a2a_live.py` (needs `sounddevice` and headphones), an app
  `examples/hello_a2a/` (built with cmake, needs Xcode) and ready-made apps at `magenta.withgoogle.com/mrt3`.
  None of these was run or seen. The DAW plugin in the repository is for the older MIDI-steered model.
- The makers say the output of the file tool is one frame (40 ms) behind its input.
- A third party's notes (the `audio.cpp` project) say that the makers' live example, in
  `examples/hello_a2a/HelloA2aProcessor.h`, documents "the trained anticipation of eight frames, a six-frame
  content lead after encoder and decoder lookahead, and a five-frame live budget after frame collection". That
  header was not read. Read it before deciding how a render lines up with its input, live or in a file.

## What was tried in the cloud (12 December)

The official model and weights were run on a Linux machine with no graphics chip, file in and file out, about
16 times slower than real time. That needed changes to MLX that do not belong on a Mac (last section). The
output was never compared with a render on a Mac. The session could not hear: every figure below is measured.

**Inputs.** The first 19.2 s (8 bars) of two stems of the owner's Lyrical export "Amazing Grace - Demo - 100bpm
- key G" (4/4; bars 1 to 4 G Em7 C D, bars 5 to 8 C G/B Am7 D), loudest sample set to 0.7:
the Drums stem and the Grand piano stem. `scripts/magenta/cut.py` makes the same files.

**Command**, with the tool's own defaults for audio input (temperature 1.0, top-k 30, guidance 1.4 for style,
0.6 for the input audio, 3.6 for the role):

```
mrt mlx generate --model=mrt3_base --input-audio <input.wav> --prompt "<prompt>" --role <role> -o <out.wav>
```

**Four takes**, one draw each, none re-rolled:

| Take | Input | Prompt | Role |
|---|---|---|---|
| 1 | drums | warm electric bass guitar, fingerstyle, soul groove | bass |
| 2 | piano | gospel soul band, warm electric bass and a relaxed drum kit | bass+drums |
| 3 | drums | deep analog synth bass, funk, short punchy notes | bass |
| 4 | piano | relaxed soul drum kit, brushes and rim clicks | drums |

**What the measurements show** (scripts in `scripts/magenta/`):

| | Take 1 | Take 2 | Take 3 | Take 4 |
|---|---|---|---|---|
| Peak, rms | 0.98, 0.073 | 0.89, 0.041 | 0.77, 0.058 | 0.76, 0.031 |
| Energy below 60 Hz, 60 to 250, 250 to 2000, above | 3, 71, 24, 2% | 14, 76, 9, 1% | 14, 80, 3, 2% | 47, 39, 9, 5% |
| Silent 40 ms frames | 8% | 6% | 20% | 53% |
| Onsets within 30 ms of the sixteenths at 100 bpm (chance 40%) | 70% | 32% | 74% | 59% |
| Its own tempo (strongest repeat) | half a beat | 0.600 s, one beat | two beats | 0.600 s, one beat |
| Onsets on the beat, on the off-beat, just after it | 38, 46, 7% | 21, 35, 19% | 44, 34, 6% | 22, 39, 15% |
| Sharp sounds against the eighth-note grid (both stems themselves read +12 ms) | +32 ms | +36 ms | +30 ms | +30 ms |
| Lowest strong note per bar | F# B B A C# B G C | G E E G D D C D | A# C F F D C D# G# | (drums) |
| Loud moments above 0.4, of which shorter than 2 ms | 7, 5 | 7, 5 | 8, 8 | 15, 13 |

In plain words:

- **It is real music in the asked role.** Bass takes sit in the bass range, none is the input played back
  (waveform likeness under 0.05), none is a stuck frame.
- **The description changes the sound.** Take 3 is darker and deeper than take 1 on the same drums.
- **From piano alone it found the tempo** (takes 2 and 4 repeat every 0.600 s, the beat at 100 bpm) **and the
  key** (88% of take 2's low energy is on the seven notes of G major; 58% would be chance). Bar by bar it
  follows the chords loosely: the root in 3 bars of 8, another chord note in 3, a note outside the chord in 2.
- **From drums alone it has no key.** Takes 1 and 3 wander through unrelated notes. Whether a key in the prompt
  helps was not tried.
- **Take 2 is mostly bass**, the drums in it are faint. **Take 4 is sparse**: half of it is silence, mostly low
  hits on the off-beat. Take 3's first second is nearly silent.

**Not settled. Do not pass these on as facts:**

- **Clicks.** Every take has spikes a few samples wide; the loudest is 0.98 in take 1 at 11.1 s. In the bass
  takes each sits about 20 ms after a drum hit. Whether the model makes them or the Linux changes do is not
  known. A check on an early 2-second render made with MLX's own code showed nothing either way.
- **"Locked to the drums" may be the same thing as the clicks.** The timing figures come from sharp onsets, and
  a click after every drum hit would produce them. If the Mac renders have no such clicks, discount the cloud's
  timing figures for takes 1 and 3.
- **How late the file is.** Measured about 20 ms (render against input in takes 1 and 3; against the grid, less
  the stems' own +12 ms, in all four). The makers say 40 ms. The mixes sent to the owner have the render moved
  20 ms earlier and both parts at equal loudness; the "alone" files are as rendered.
- **Frame edges.** At 100 bpm a beat is exactly 15 frames, so a fault at frame edges and musical timing cannot
  be told apart on this input. Use another tempo to check.
- **Speed.** The cloud figure says nothing about the Mac.

The owner has the eight files (four mixes, four "alone") and had not yet said how they sound.

**What did not work:**

- `audio.cpp` (a third party's C++ engine, with an 8-bit conversion of the weights) on a plain processor gave
  one 40 ms frame repeated for every input and setting. Its Apple build was not tried.
- `mrt models init` and `mrt models download` failed in the cloud only because that network blocks the host
  Hugging Face downloads large files from. On a Mac they should just work.
- The package's JAX route for Linux was not tried.

## For the session on the Mac

You cannot hear either. The owner can, and their ears decide; say which of your statements are measured and
which are theirs. Go in this order and stop at each point marked "owner".

1. **Owner: how did the eight cloud files sound?** If the answer is "not worth it", talk before installing.
2. **Install the official package, unchanged**, in a folder outside this repository. It downloads about 4 GB
   to `~/Documents/Magenta/magenta-rt-v3/`: say so first.
   ```
   uv venv --python 3.12 && source .venv/bin/activate
   uv pip install "magenta-rt[mlx]"
   mrt models init --a2a
   mrt models download mrt3_base --a2a
   ```
3. **Re-render the four takes** with the same inputs, prompts and roles (ask the owner for the Lyrical export
   and cut the inputs with `scripts/magenta/cut.py`). Note the tool's own line "Generated N frames in ... (x
   steps/s)": live playing needs 25 steps a second or more. The draws will differ from the cloud's, so compare
   figures, not samples.
4. **Run the checks** in `scripts/magenta/` on the new renders and set them beside the table above. This
   settles the clicks, and with them the timing figures. Render one input that is not at 100 bpm as well.
5. **Owner listens** to the Mac renders, alone and mixed (`mix.py`; decide the shift from step 4).
6. **Cheap things worth a render each**, if the owner is still interested: a key in the prompt for drums-only
   input; an audio example as the style (the owner's own bass sound); the role `other` for rhythm guitar or
   keys; a real recording of the owner playing, longer than 8 bars; other guidance values.
7. **Live, with headphones**: the makers' `a2a_live.py` or their app. Headphones matter twice: the model would
   hear itself, and Riffs' beat follower is pulled by the companion's sound (3 of 16 test cases in by-ear mode).
   Measure the delay from a played note to the answer, and whether Ableton and the model run side by side
   without dropouts. Ask before installing audio drivers or changing audio routing on the owner's machine.
8. **Owner decides** whether and how this joins Riffs. Options seen so far, none chosen: run the makers' app
   beside Ableton with no code of ours; a small local helper that Riffs steers over MIDI (start on the bar line,
   "listen four bars, then join", change role by pedal); or back to the notes route.

Write what you find into this file under a new heading and one line into `NOTES.md`, as a `Notes:` commit.
Never commit audio or weights: the repository is public and Cloudflare refuses large files.

Questions the owner has not answered yet: what they will play into it (acoustic drums by microphone, e-drums
or keyboard over MIDI, guitar as audio), and which pairing matters first (drums in and bass out, or chords in
and bass and drums out).

## The Linux changes, for the record only

Do not use any of this on a Mac. MLX's Linux build cannot run a model exported on a Mac as it is, so the cloud
session rewrote the device markers in the two exported files, replaced five functions MLX lacks on a plain
processor (unpacking 8-bit weights, two normalisations, rotary positions, attention), and sped up three slow
parts (the 8-bit weight multiplication, the bundled maths library, the upsampling convolutions). That took a
40 ms step from 20 s to 0.65 s. The fast multiplication was checked against unpacking the weights and
multiplying plainly (72 cases), the convolutions against MLX's own slow code (438 cases); the five stand-ins
were not checked one by one. The sources and the exact steps went to the owner as `linux-cpu-port.zip` and are
not in this repository.
