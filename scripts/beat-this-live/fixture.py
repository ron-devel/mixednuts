# Writes scripts/riffs-mel.fixture.json: a few rows of the model's input for a made-up sound, as the model's
# makers' code computes it (torchaudio), for the test of our own code in src/riffs/core/mel.js.
#   python fixture.py
import json, math, os, sys
import torch
from common import REPO
from beat_this.preprocessing import LogMelSpect

RATE, SECONDS, ROWS = 22050, 1, [5, 20, 33]
i = torch.arange(RATE * SECONDS, dtype=torch.float64)
# Three tones, the highest one switched on and off ten times a second: the test makes the same sound.
x = 0.5 * torch.sin(2 * math.pi * 220 * i / RATE) + 0.3 * torch.sin(2 * math.pi * 3000 * i / RATE) + 0.1 * torch.sin(2 * math.pi * 9000 * i / RATE) * ((i % 2205) < 1102)
rows = LogMelSpect()(x.float())
here = os.path.dirname(os.path.abspath(__file__))
json.dump({'about': 'Rows of the beat model\'s input for the made-up sound in scripts/beat-this-live/fixture.py, from torchaudio.',
           'rows': {str(k): [round(float(v), 4) for v in rows[k]] for k in ROWS}}, open(os.path.join(here, '..', 'riffs-mel.fixture.json'), 'w'))
print('rows', ROWS, 'of', len(rows))
