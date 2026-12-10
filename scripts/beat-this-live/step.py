# Beat This! Live, one frame (20 ms of sound) at a time.
#
# The published model is run over a whole recording at once. For live use each frame has to be worked out
# once, when it arrives, from what the model remembers of the frames before. What it has to remember:
#   - the last two frames going into each of its four convolutions (they look at three frames),
#   - the keys and values of the last WINDOW frames for each of its nine attentions over time
#     (three in the front end, one per frequency band; six in the main stack).
# That memory is passed in and handed back, so the step itself keeps nothing: the caller owns it, and can
# keep the keys and values as a ring (their order does not matter; the positions are already in them).
#
# The position of a frame goes into its keys by a rotation (rotary embedding). The caller passes the cosines
# and sines for the frame's number, worked out in double precision, so a long session loses nothing.
import math
import torch
from torch import nn
import torch.nn.functional as F

WINDOW = 512   # frames an attention looks back, besides the frame itself (the model's sw_attention_window_size)
HEAD = 32      # numbers per attention head


def rotate(x, cos, sin):
    """Rotary embedding of x (..., HEAD) for one position: pairs (a, b) become (a cos - b sin, b cos + a sin)."""
    pairs = x.reshape(*x.shape[:-1], HEAD // 2, 2)
    half = torch.stack((-pairs[..., 1], pairs[..., 0]), dim=-1).reshape(x.shape)
    return x * cos + half * sin


class Step(nn.Module):
    def __init__(self, model):
        super().__init__()
        self.model = model
        f = model.frontend
        self.blocks = list(f.blocks)
        # The attentions over time, in the order of their memories: three front-end blocks, then the stack.
        self.time_attentions = [b.partial.attnT for b in self.blocks] + [attn for attn, _ in model.transformer_blocks.layers]
        self.convs = [f.stem.conv2d] + [b.conv2d for b in self.blocks]

    def shapes(self):
        """The memories and their shapes: (name, shape) in the order forward() takes and returns them."""
        out = []
        freqs = 128
        for i, conv in enumerate(self.convs):
            out.append((f'conv{i}', (1, conv.conv.in_channels, freqs, 2)))
            freqs //= conv.conv.stride[0]
        for i, attn in enumerate(self.time_attentions):
            rows = 128 // 4 // 2 ** i if i < 3 else 1   # in the front end one row per frequency band: 32, 16, 8
            for kind in 'kv':
                out.append((f'{kind}{i}', (rows, attn.heads, WINDOW, HEAD)))
        return out

    def attend(self, attn, x, cos, sin, keys, values, mask):
        """One attention over time for the newest frame. x: (rows, 1, dim). Returns (output, new key, new value)."""
        rows = x.shape[0]
        normed = attn.norm(x)
        q, k, v = attn.to_qkv(normed).reshape(rows, 1, 3, attn.heads, HEAD).permute(2, 0, 3, 1, 4).unbind(0)   # each (rows, heads, 1, HEAD)
        q = rotate(q, cos, sin)
        k = rotate(k, cos, sin)
        all_keys = torch.cat((keys, k), dim=2)        # the remembered frames and this one
        all_values = torch.cat((values, v), dim=2)
        scores = q @ all_keys.transpose(-1, -2) / math.sqrt(HEAD) + mask
        out = scores.softmax(dim=-1) @ all_values     # (rows, heads, 1, HEAD)
        out = out * attn.to_gates(normed).sigmoid().permute(0, 2, 1).unsqueeze(-1)
        out = out.permute(0, 2, 1, 3).reshape(rows, 1, attn.heads * HEAD)
        return attn.to_out(out), k, v

    def conv(self, i, x, memory):
        conv = self.convs[i].conv
        joined = torch.cat((memory, x), dim=-1)       # the two frames before and this one
        return F.conv2d(joined, conv.weight, None, conv.stride, (conv.padding[0], 0)), joined[..., 1:]

    def forward(self, frame, cos, sin, mask, *memory):
        """
        frame: (128,) one frame of the log mel spectrogram. cos, sin: (HEAD,) for this frame's number.
        mask: (WINDOW,) 0 for remembered frames that exist, a large negative number for slots still empty.
        memory: as shapes(). Returns (beat, downbeat, new conv memories..., new key and value per attention...).
        """
        convs, kv = memory[:4], memory[4:]
        f = self.model.frontend
        mask = torch.cat((mask, mask.new_zeros(1))).reshape(1, 1, 1, WINDOW + 1)
        new_convs, new_kv = [], []
        x = f.stem.bn1d(frame.reshape(1, 128, 1)).reshape(1, 1, 128, 1)
        x, kept = self.conv(0, x, convs[0]); new_convs.append(kept)
        x = f.stem.activation(f.stem.bn2d(x))
        for i, block in enumerate(self.blocks):
            p = block.partial
            channels, freqs = x.shape[1], x.shape[2]
            across = x.reshape(1, channels, freqs).permute(0, 2, 1)             # (1, freqs, channels): across frequencies, within the frame
            across = across + p.attnF(across)
            across = across + p.ffF(across)
            along = across.permute(1, 0, 2)                                     # (freqs, 1, channels): each band along time
            out, k, v = self.attend(p.attnT, along, cos, sin, kv[2 * i], kv[2 * i + 1], mask); new_kv += [k, v]
            along = along + out
            along = along + p.ffT(along)
            x = along.permute(1, 2, 0).reshape(1, channels, freqs, 1)
            x, kept = self.conv(i + 1, x, convs[i + 1]); new_convs.append(kept)
            x = block.activation(block.norm(x))
        x = f.linear(x.reshape(1, 1, -1))                                       # "b c f t -> b t (c f)"
        for j, (attn, ff) in enumerate(self.model.transformer_blocks.layers):
            out, k, v = self.attend(attn, x, cos, sin, kv[6 + 2 * j], kv[7 + 2 * j], mask); new_kv += [k, v]
            x = x + out
            x = x + ff(x)
        x = self.model.transformer_blocks.norm(x)
        both = self.model.task_heads.beat_downbeat_lin(x).reshape(2)
        return (both[0] + both[1], both[1], *new_convs, *new_kv)


def angles(model, position):
    """cos and sin (HEAD,) for a frame number, in double precision, as float32."""
    freqs = model.frontend.blocks[0].partial.attnT.rotary_embed.freqs.detach().double()
    angle = torch.remainder(freqs * position, 2 * math.pi).repeat_interleave(2)
    return angle.cos().float(), angle.sin().float()


class Memory:
    """The caller's side: the memories, with keys and values kept as rings."""
    def __init__(self, step):
        self.names = [n for n, _ in step.shapes()]
        self.tensors = [torch.zeros(s) for _, s in step.shapes()]
        self.mask = torch.full((WINDOW,), -1e9)
        self.count = 0

    def update(self, outputs):
        slot = self.count % WINDOW
        for i in range(4): self.tensors[i] = outputs[i]
        for i, new in enumerate(outputs[4:]): self.tensors[4 + i][:, :, slot] = new[:, :, 0]
        self.mask[slot] = 0
        self.count += 1
