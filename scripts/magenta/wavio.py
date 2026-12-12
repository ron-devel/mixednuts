"""Reads WAV files (16, 24 or 32 bits, or 32-bit float) and writes 16-bit ones, with numpy alone."""
import wave, struct, numpy as np

def read(path):
    with open(path, 'rb') as f:
        data = f.read()
    assert data[:4] == b'RIFF' and data[8:12] == b'WAVE', path
    pos, fmt, body = 12, None, None
    while pos + 8 <= len(data):
        tag, size = data[pos:pos+4], struct.unpack('<I', data[pos+4:pos+8])[0]
        if tag == b'fmt ':
            fmt = struct.unpack('<HHIIHH', data[pos+8:pos+24])
        elif tag == b'data':
            body = data[pos+8:pos+8+size]
        pos += 8 + size + (size & 1)
    kind, ch, sr, _, _, bits = fmt
    if kind == 3 and bits == 32: x = np.frombuffer(body, '<f4')
    elif bits == 16: x = np.frombuffer(body, '<i2').astype(np.float32) / 32768
    elif bits == 24:
        b = np.frombuffer(body, np.uint8).reshape(-1, 3).astype(np.int32)
        v = b[:, 0] | (b[:, 1] << 8) | (b[:, 2] << 16); v = np.where(v >= 1 << 23, v - (1 << 24), v)
        x = v.astype(np.float32) / (1 << 23)
    elif bits == 32: x = np.frombuffer(body, '<i4').astype(np.float32) / 2**31
    else: raise ValueError(f'{path}: kind {kind}, {bits} bits')
    return sr, x.reshape(-1, ch).copy()

def write(path, sr, x):
    x = np.asarray(x, np.float32)
    if x.ndim == 1: x = x[:, None]
    y = (np.clip(x, -1, 1) * 32767).astype('<i2')
    with wave.open(path, 'wb') as w:
        w.setnchannels(y.shape[1]); w.setsampwidth(2); w.setframerate(sr); w.writeframes(y.tobytes())
