# /// script
# requires-python = ">=3.10"
# dependencies = ["torch", "numpy"]
# ///
"""Export a bardlet checkpoint to the compact format the site's in-browser bard reads.

    uv run scripts/export-bard.py ~/tinylm/model.pt

Writes public/bard/bard.bin (weights) and public/bard/bard.json (manifest).
Linear weight matrices are stored as int8 with one float32 scale per output row;
everything else (embeddings, biases, layer norms) stays float32. That takes the
25 MB checkpoint to about 5 MB. Pass --check <input.txt> to measure what the
quantization costs in validation loss, and --testvec <path> to write a logits
fixture for the JavaScript implementation.
"""
import argparse
import json
import os
import sys

import numpy as np
import torch
from torch.nn import functional as F


def quantize_rows(w):
    """int8 per output row. Returns (q, scale) with w ~= q * scale[:, None]."""
    scale = np.abs(w).max(axis=1) / 127.0
    scale[scale == 0] = 1.0
    q = np.clip(np.round(w / scale[:, None]), -127, 127).astype(np.int8)
    return q, scale.astype(np.float32)


def collect(state, cfg):
    """Flatten the checkpoint into named arrays, with each layer's heads stacked."""
    out = []
    np_ = lambda key: state[key].detach().cpu().numpy().astype(np.float32)
    out.append(("tok", np_("token_embedding.weight"), False))
    out.append(("pos", np_("position_embedding.weight"), False))
    for i in range(cfg["n_layer"]):
        p = f"blocks.{i}."
        out.append((f"l{i}.ln1.w", np_(p + "ln1.weight"), False))
        out.append((f"l{i}.ln1.b", np_(p + "ln1.bias"), False))
        for short, name in (("q", "query"), ("k", "key"), ("v", "value")):
            stacked = np.concatenate(
                [np_(f"{p}sa.heads.{h}.{name}.weight") for h in range(cfg["n_head"])], axis=0)
            out.append((f"l{i}.{short}", stacked, True))
        out.append((f"l{i}.proj.w", np_(p + "sa.proj.weight"), True))
        out.append((f"l{i}.proj.b", np_(p + "sa.proj.bias"), False))
        out.append((f"l{i}.ln2.w", np_(p + "ln2.weight"), False))
        out.append((f"l{i}.ln2.b", np_(p + "ln2.bias"), False))
        out.append((f"l{i}.ff1.w", np_(p + "ff.net.0.weight"), True))
        out.append((f"l{i}.ff1.b", np_(p + "ff.net.0.bias"), False))
        out.append((f"l{i}.ff2.w", np_(p + "ff.net.2.weight"), True))
        out.append((f"l{i}.ff2.b", np_(p + "ff.net.2.bias"), False))
    out.append(("lnf.w", np_("ln_f.weight"), False))
    out.append(("lnf.b", np_("ln_f.bias"), False))
    out.append(("head.w", np_("lm_head.weight"), True))
    out.append(("head.b", np_("lm_head.bias"), False))
    return out


def dequantized_state(state, cfg):
    """The checkpoint as the browser will see it, for measuring quantization loss."""
    new = {k: v.clone() for k, v in state.items()}
    for key, value in state.items():
        if value.dim() == 2 and "embedding" not in key and key.endswith("weight"):
            q, scale = quantize_rows(value.cpu().numpy().astype(np.float32))
            new[key] = torch.from_numpy(q.astype(np.float32) * scale[:, None])
    return new


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("checkpoint")
    parser.add_argument("--out", default=os.path.join(os.path.dirname(__file__), "..", "public", "bard"))
    parser.add_argument("--check", help="training text; reports val loss before and after quantization")
    parser.add_argument("--testvec", help="write a logits fixture for the JS implementation here")
    args = parser.parse_args()

    ckpt = torch.load(args.checkpoint, map_location="cpu")
    state, cfg, chars = ckpt["model"], ckpt["config"], ckpt["chars"]
    os.makedirs(args.out, exist_ok=True)

    blob = bytearray()
    tensors = []
    for name, array, quantize in collect(state, cfg):
        entry = {"name": name, "shape": list(array.shape)}
        if quantize:
            q, scale = quantize_rows(array)
            entry["kind"] = "q8"
            entry["offset"] = len(blob)
            blob += q.tobytes()
            blob += b"\0" * (-len(blob) % 4)
            entry["scale"] = len(blob)
            blob += scale.tobytes()
        else:
            blob += b"\0" * (-len(blob) % 4)
            entry["kind"] = "f32"
            entry["offset"] = len(blob)
            blob += array.tobytes()
        blob += b"\0" * (-len(blob) % 4)
        tensors.append(entry)

    with open(os.path.join(args.out, "bard.bin"), "wb") as f:
        f.write(blob)
    manifest = {"config": cfg, "chars": "".join(chars), "bytes": len(blob), "tensors": tensors}
    with open(os.path.join(args.out, "bard.json"), "w") as f:
        json.dump(manifest, f)
    params = sum(v.numel() for k, v in state.items() if "tril" not in k)
    print(f"{params:,} parameters -> {len(blob) / 1e6:.2f} MB in {args.out}")

    if not (args.check or args.testvec):
        return

    sys.path.insert(0, os.path.dirname(os.path.abspath(args.checkpoint)))
    from chat import GPT  # the inference-time model definition that ships with bardlet

    def build(weights):
        model = GPT(cfg, len(chars))
        model.load_state_dict(weights)
        return model.eval()

    original, quantized = build(state), build(dequantized_state(state, cfg))
    stoi = {ch: i for i, ch in enumerate(chars)}

    if args.check:
        text = open(args.check).read()
        data = torch.tensor([stoi[c] for c in text], dtype=torch.long)
        val = data[int(0.9 * len(data)):]
        block = cfg["block_size"]
        torch.manual_seed(0)
        starts = torch.randint(len(val) - block - 1, (200,))
        x = torch.stack([val[s:s + block] for s in starts])
        y = torch.stack([val[s + 1:s + block + 1] for s in starts])
        with torch.no_grad():
            for label, model in (("float32", original), ("int8   ", quantized)):
                logits = model(x)
                loss = F.cross_entropy(logits.view(-1, logits.size(-1)), y.view(-1))
                print(f"val loss {label}: {loss.item():.4f}")

    if args.testvec:
        prompt = "ROMEO:\nGood morrow! What news from court?\n\nJULIET:\n"
        ids = [stoi[c] for c in prompt]
        with torch.no_grad():
            logits = quantized(torch.tensor([ids]))[0, -1]
        with open(args.testvec, "w") as f:
            json.dump({"prompt": prompt, "logits": logits.tolist()}, f)
        print(f"wrote test vector to {args.testvec}")


if __name__ == "__main__":
    main()
