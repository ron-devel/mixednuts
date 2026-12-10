# Checks the one-frame step against the model's whole pass, exports it as an ONNX file, checks that file with
# onnxruntime and times it, and writes what the browser check needs (frames and the whole pass's answers).
#   python export.py <model> <recording.f32> [frames] [first frame number]
import json, os, sys, time, warnings
warnings.filterwarnings('ignore')
import numpy as np, torch, onnxruntime as ort
from common import WORK, load, spectrogram
from step import Step, Memory, angles, WINDOW, HEAD

name, recording = sys.argv[1], sys.argv[2]
frames = int(sys.argv[3]) if len(sys.argv) > 3 else 3600
first = int(sys.argv[4]) if len(sys.argv) > 4 else 0   # try 1000000: a session hours long must give the same
out_dir = f'{WORK}/web/{name}'; os.makedirs(out_dir, exist_ok=True)
model, _ = load(name)
spect = spectrogram(recording, frames)
with torch.inference_mode():
    whole = model(spect.unsqueeze(0))
whole = np.stack([whole['beat'][0].numpy(), whole['downbeat'][0].numpy()], axis=1)
furthest = lambda got: float(np.abs(np.array(got) - whole).max())

# 1. One frame at a time in PyTorch.
step = Step(model).eval(); memory = Memory(step)
got = []
with torch.inference_mode():
    for n in range(frames):
        out = step(spect[n], *angles(model, first + n), memory.mask, *memory.tensors)
        got.append((float(out[0]), float(out[1]))); memory.update(out[2:])
print(f'{name}: {frames} frames one at a time, numbered from {first}: furthest from the whole pass {furthest(got):.5f} (its values run from {whole.min():.1f} to {whole.max():.1f})')

# 2. The export. (The newer exporter, dynamo=True, failed on this model with torch 2.15; the tracing one works.)
names = ['frame', 'cos', 'sin', 'mask'] + memory.names
outputs = ['beat', 'downbeat'] + [f'{n}_next' for n in memory.names[:4]] + [f'{n}_new' for n in memory.names[4:]]
fresh = Memory(step)
path = f'{out_dir}/step.onnx'
torch.onnx.export(step, (torch.zeros(128), *angles(model, 0), fresh.mask, *fresh.tensors), path, input_names=names, output_names=outputs, dynamo=False, opset_version=17, do_constant_folding=True)
print(f'exported {path}: {os.path.getsize(path) / 1e6:.1f} MB')

# 3. The same frames through onnxruntime on one thread, the memory kept as the page keeps it.
freqs = model.frontend.blocks[0].partial.attnT.rotary_embed.freqs.detach().double().numpy()
options = ort.SessionOptions(); options.intra_op_num_threads = 1; options.inter_op_num_threads = 1
session = ort.InferenceSession(path, options, providers=['CPUExecutionProvider'])
tensors = [np.zeros(s, dtype=np.float32) for _, s in step.shapes()]
mask = np.full(WINDOW, -1e9, dtype=np.float32)
got, times, frames_np = [], [], spect.numpy()
for n in range(frames):
    t = time.perf_counter()
    angle = np.repeat(np.mod(freqs * (first + n), 2 * np.pi), 2)
    feed = {'frame': frames_np[n], 'cos': np.cos(angle).astype(np.float32), 'sin': np.sin(angle).astype(np.float32), 'mask': mask, **dict(zip(memory.names, tensors))}
    out = session.run(None, feed)
    slot = n % WINDOW
    for i in range(4): tensors[i] = out[2 + i]
    for i in range(4, len(tensors)): tensors[i][:, :, slot] = out[2 + i][:, :, 0]
    mask[slot] = 0
    times.append((time.perf_counter() - t) * 1000); got.append((float(out[0]), float(out[1])))
times = np.sort(times[WINDOW + 1:])
print(f'in onnxruntime on one thread: furthest from the whole pass {furthest(got):.5f}; a step with the memory full: median {np.median(times):.2f} ms, 95% under {times[int(len(times) * 0.95)]:.2f}, worst {times[-1]:.2f} ms')

frames_np.astype(np.float32).tofile(f'{out_dir}/frames.f32')
whole.astype(np.float32).tofile(f'{out_dir}/expected.f32')
json.dump({'model': name, 'frames': frames, 'window': WINDOW, 'head': HEAD, 'freqs': [float(x) for x in freqs],
           'memory': [{'name': n, 'shape': list(s)} for n, s in step.shapes()], 'outputs': outputs}, open(f'{out_dir}/manifest.json', 'w'))
