"""Lists the loud moments of a render and how short they are: python spikes.py <render-48k.wav> <bpm> [level=0.4]
A moment only a few samples wide is a click or a very sharp hit; the cloud renders had several, each about
20 ms after a drum hit. For each: its time, how far it is from the nearest eighth note, its width, and the
level just before and after."""
import sys, numpy as np, wavio
sr, y = wavio.read(sys.argv[1]); bpm = float(sys.argv[2]); level = float(sys.argv[3]) if len(sys.argv) > 3 else 0.4
a = np.abs(y).max(1); eighth = 60/bpm/2
idx = np.where(a > level)[0]
print(f'peak {a.max():.2f}; rms {np.sqrt((y**2).mean()):.3f}; 99.9th percentile of level {np.percentile(a, 99.9):.2f}; samples above {level}: {len(idx)}')
if len(idx):
    runs = np.split(idx, np.where(np.diff(idx) > sr//20)[0] + 1)
    for r in runs:
        i = r[np.argmax(a[r])]
        rms = lambda s: float(np.sqrt((s**2).mean())) if len(s) else 0.0
        print('  %.3f s: top %.2f, %+.0f ms from an eighth note, %.1f ms wide (%d samples above the level); rms 10 ms before %.3f, 10 to 30 ms after %.3f' % (
            i/sr, a[i], ((i/sr/eighth + 0.5) % 1 - 0.5)*eighth*1000, (r[-1]-r[0])*1000/sr, len(r), rms(y[max(0, i-sr//100):i]), rms(y[i+sr//100:i+3*sr//100])))
    print(f'{len(runs)} loud moments, {sum((r[-1]-r[0]) < sr//500 for r in runs)} of them shorter than 2 ms')
