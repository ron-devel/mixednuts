# Shared by the scripts here: where things are, loading a model from our plain copy of its weights, its input.
#   BEAT_THIS_LIVE  the clone of https://github.com/CPJKU/beat_this_live
#   BEAT_THIS_WORK  a working folder: weights/ (the downloaded .ckpt files), plain/ (our copies), web/ (exports)
import inspect, os, sys
import numpy as np
import torch

REPO = os.environ.get('BEAT_THIS_LIVE', os.path.expanduser('~/beat_this_live'))
WORK = os.environ.get('BEAT_THIS_WORK', os.path.expanduser('~/beat-this-work'))
sys.path.insert(0, REPO)
SR = 22050   # the model's sample rate; 441 samples (20 ms) a frame


def load(name):
    """The model `name` (beat_this_live, beat_this_live_zero, beat_this_live_large) and its settings."""
    from beat_this.model.beat_tracker import BeatThis
    saved = torch.load(f'{WORK}/plain/{name}.pt', map_location='cpu', weights_only=True)
    settings = saved['hyper_parameters']
    model = BeatThis(**{k: v for k, v in settings.items() if k in set(inspect.signature(BeatThis).parameters)})
    model.load_state_dict(saved['state_dict'])
    return model.eval(), settings


def spectrogram(path, frames):
    """The first `frames` frames of the model's input for a recording saved as raw mono float32 at 22050 Hz."""
    from beat_this.preprocessing import LogMelSpect
    audio = np.fromfile(path, dtype=np.float32)[: SR * (frames // 50 + 2)]
    return LogMelSpect()(torch.tensor(audio))[:frames]
