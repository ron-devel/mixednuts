# Turns the published checkpoints into plain files of weights and settings.
# A checkpoint is a Python pickle, which can run code when opened: it is read in PyTorch's weights-only mode,
# which refuses anything but numbers and plain values (one harmless type, a file path, has to be let through).
import os, pathlib, sys
import torch
from common import WORK

torch.serialization.add_safe_globals([(pathlib.PosixPath, 'pathlib.PosixPath')])
os.makedirs(f'{WORK}/plain', exist_ok=True)
for path in sys.argv[1:]:
    saved = torch.load(path, map_location='cpu', weights_only=True)
    weights = {k[len('model.'):]: v for k, v in saved['state_dict'].items() if k.startswith('model.')}
    settings = {k: (str(v) if isinstance(v, pathlib.PurePath) else v) for k, v in saved['hyper_parameters'].items()}
    name = os.path.basename(path).removesuffix('.ckpt')
    torch.save({'state_dict': weights, 'hyper_parameters': settings}, f'{WORK}/plain/{name}.pt')
    print(name, f'{sum(v.numel() for v in weights.values()) / 1e6:.2f} million numbers')
