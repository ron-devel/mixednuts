"""Cuts a test input the way the cloud test did: the first <seconds> of a stem, loudest sample set to 0.7,
sample rate left as it is (the generate command resamples to 48 kHz itself). A second copy at 48 kHz is written
beside it for the checks: python cut.py <stem.wav> <out.wav> [seconds=19.2]"""
import sys, numpy as np, soxr, wavio
sr, x = wavio.read(sys.argv[1]); seconds = float(sys.argv[3]) if len(sys.argv) > 3 else 19.2
x = x[:int(round(seconds*sr))]; x = x/np.abs(x).max()*0.7
wavio.write(sys.argv[2], sr, x)
k = sys.argv[2][:-4] + '-48k.wav'
wavio.write(k, 48000, x if sr == 48000 else soxr.resample(x, sr, 48000, 'HQ'))
print(f'{sys.argv[2]}: {len(x)/sr:.2f} s at {sr} Hz; {k} for the checks')
