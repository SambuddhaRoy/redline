"""GGUF headers and a fit estimate for the llama.cpp engine.

A header is read from a local file or, with HTTP range requests, straight from Hugging Face, so whether a model
fits (VRAM for the dense part and KV cache, RAM for the experts that won't) is known before the download starts.
At load time llama-server's own --fit measures the real buffers and does the placement.
"""
import re
import struct

FMT = {0: "B", 1: "b", 2: "H", 3: "h", 4: "I", 5: "i", 6: "f", 7: "?", 10: "Q", 11: "q", 12: "d"}
Q8 = 34 / 32  # q8_0 KV cache: bytes per element (32 int8 + an f16 scale per block)
EXPERTS = re.compile(r"^blk\.(\d+)\.ffn_\w*_exps\.")
LAYER = re.compile(r"^blk\.(\d+)\.")
CPU_ALWAYS = re.compile(r"^(per_layer_)?token_embd\.")  # llama.cpp keeps input embeddings in (mmapped) RAM


class _Reader:
    """Sequential reader over a file object, or over a URL fetched in growing ranges."""

    def __init__(self, src):
        self.pos, self.buf, self.src = 0, b"", src
        if hasattr(src, "read"):
            self.buf = src.read(64 << 20)  # headers are a few MB (vocab); 64 MB covers 1M-token vocabs

    def take(self, n: int) -> bytes:
        while self.pos + n > len(self.buf):
            if hasattr(self.src, "read"):
                more = self.src.read(max(n, 16 << 20))
            else:
                import httpx
                want = max(n, max(len(self.buf), 8 << 20))
                r = httpx.get(self.src, headers={"Range": f"bytes={len(self.buf)}-{len(self.buf) + want - 1}"},
                              follow_redirects=True, timeout=60)
                r.raise_for_status()
                more = r.content
            if not more:
                raise EOFError("truncated GGUF header")
            self.buf += more
        out = self.buf[self.pos:self.pos + n]
        self.pos += n
        return out

    def unpack(self, fmt: str):
        return struct.unpack("<" + fmt, self.take(struct.calcsize("<" + fmt)))

    def string(self) -> str:
        n, = self.unpack("Q")
        return self.take(n).decode("utf-8", "replace")

    def value(self, t: int):
        if t == 8:
            return self.string()
        if t == 9:
            et, n = self.unpack("IQ")
            if et == 8:
                items = [self.string() for _ in range(n)]
            else:
                items = list(self.unpack(f"{n}{FMT[et]}"))
            return items if n <= 256 else len(items)  # long arrays (vocab) only matter by length
        return self.unpack(FMT[t])[0]


def header(src, file_size: int | None = None) -> dict:
    """{'meta': {...}, 'tensors': {name: bytes}} from a binary file object or an https URL.
    Tensor sizes are offset differences, so quant types this code has never heard of still count right."""
    r = _Reader(src)
    magic, version, n_tensors, n_kv = r.unpack("4sIQQ")
    if magic != b"GGUF":
        raise ValueError("not a GGUF file")
    meta = {}
    for _ in range(n_kv):
        k = r.string()
        t, = r.unpack("I")
        meta[k] = r.value(t)
    infos = []
    for _ in range(n_tensors):
        name = r.string()
        nd, = r.unpack("I")
        r.unpack(f"{nd}Q")
        _type, offset = r.unpack("IQ")
        infos.append((offset, name))
    align = meta.get("general.alignment", 32)
    data_start = -(-r.pos // align) * align
    if file_size is None and hasattr(src, "seek"):
        file_size = src.seek(0, 2)
    infos.sort()
    ends = [o for o, _ in infos[1:]] + [file_size - data_start if file_size else infos[-1][0]]
    return {"meta": meta, "tensors": {name: end - off for (off, name), end in zip(infos, ends)},
            "data_bytes": (file_size - data_start) if file_size else None}


def merge(headers: list[dict]) -> dict:
    """One header out of a split GGUF's shards: metadata from the first, tensors from all."""
    return {"meta": headers[0]["meta"], "tensors": {k: v for h in headers for k, v in h["tensors"].items()}}


def arch_info(h: dict) -> dict:
    """Layer count, expert bytes per layer, and how many times each layer runs per token (looped models)."""
    meta, arch = h["meta"], h["meta"].get("general.architecture", "")
    n_layer = meta.get(f"{arch}.block_count") or 1 + max((int(m[1]) for n in h["tensors"] if (m := LAYER.match(n))), default=-1)
    experts = [0] * n_layer
    for name, size in h["tensors"].items():
        if (m := EXPERTS.match(name)) and int(m[1]) < n_layer:
            experts[int(m[1])] += size
    passes = [1] * n_layer
    start, end, n = (meta.get(f"{arch}.loop.{k}") for k in ("start", "end", "count"))
    if start is not None and end is not None and n:  # Inkling-style looped core: those layers run n times a token
        for i in range(start, min(end, n_layer)):
            passes[i] = n
    def per_layer(key, default):
        v = meta.get(f"{arch}.{key}", default)
        return v if isinstance(v, list) else [v] * n_layer
    kvh, swa = per_layer("attention.head_count_kv", 0), per_layer("attention.sliding_window_pattern", False)
    kvh = [0 if r else k for k, r in zip(kvh, per_layer("attention.recurrent_layers", False))]  # SSM layers keep no KV
    hd = meta.get(f"{arch}.attention.key_length") or meta.get(f"{arch}.embedding_length", 0) // max(per_layer("attention.head_count", 1)[0], 1)
    window = meta.get(f"{arch}.attention.sliding_window") or 0
    elems = [2 * k * hd for k in kvh]  # K and V per token per layer; 0 for SSM/recurrent layers
    cpu_fixed = sum(v for n, v in h["tensors"].items() if CPU_ALWAYS.match(n))
    return {"arch": arch, "n_layer": n_layer, "experts": experts, "passes": passes,
            "total": sum(h["tensors"].values()) - cpu_fixed, "file_bytes": sum(h["tensors"].values()), "context_max": meta.get(f"{arch}.context_length") or 32768,
            "kv_full": int(Q8 * sum(e for e, s in zip(elems, swa) if not (s and window))),
            "kv_swa": int(Q8 * sum(e for e, s in zip(elems, swa) if s and window)), "window": window,
            "template": meta.get("tokenizer.chat_template") or "", "mtp": bool(meta.get(f"{arch}.nextn_predict_layers"))}


def plan(info: dict, gpu_bytes: int) -> list[int]:
    """Layers whose MoE experts go to system RAM so the rest fits in gpu_bytes (weights only; the caller
    has already taken KV cache and compute buffers off). Layers that run once per token go first, since a
    looped layer's experts would cross to the CPU on every pass. Empty list: everything fits on the GPU.
    Raises ValueError when even all experts on the CPU leave too much (a dense model that is too big)."""
    need = info["total"] - gpu_bytes
    if need <= 0:
        return []
    order = sorted((i for i in range(info["n_layer"]) if info["experts"][i]),
                   key=lambda i: (info["passes"][i], -info["experts"][i]))
    moved, freed = [], 0
    for i in order:
        if freed >= need:
            break
        moved.append(i)
        freed += info["experts"][i]
    if freed < need:
        raise ValueError(f"needs {need / 2**30:.1f} GiB more GPU memory than is free even with every expert in RAM")
    return sorted(moved)


def fit(info: dict, budget: int, ram: int, overhead: int, ctx: int | None = None) -> dict:
    """Context and placement for one load. budget: free VRAM bytes; ram: system RAM the CPU experts may use.
    ctx None: the largest of 64K and the model's max that fits. The KV cache stays on the GPU."""
    from . import DEFAULT_CONTEXT, HERMES_MIN_CONTEXT
    gpu_min = info["total"] - sum(info["experts"]) + info["kv_swa"] * (info["window"] + 512)  # dense weights + SWA cache
    room = budget - overhead - gpu_min
    max_ctx = min(info["context_max"], room // info["kv_full"]) if info["kv_full"] else info["context_max"]
    max_ctx = max(int(max_ctx), 0)
    default = min(max_ctx, DEFAULT_CONTEXT)
    default -= default % 1024
    want = ctx or default
    out = {"max_context": max_ctx, "default_context": default, "model_max": info["context_max"],
           "kv_bytes_per_token": info["kv_full"], "weights_bytes": info["total"], "budget_bytes": budget,
           "overhead_bytes": overhead, "cpu_layers": [], "cpu_bytes": 0, "fits": False,
           "gpu_min_bytes": gpu_min, "ram_bytes": ram,
           "hermes_ready": default >= HERMES_MIN_CONTEXT, "reason": None}
    try:
        layers = plan(info, budget - overhead - info["kv_full"] * want - info["kv_swa"] * (info["window"] + 512))
    except ValueError as e:
        out["reason"] = f"Too large for this GPU: {e}."
        return out
    cpu = sum(info["experts"][i] for i in layers)
    out.update(cpu_layers=layers, cpu_bytes=cpu)
    if cpu > ram:
        out["reason"] = f"Needs {cpu / 2**30:.1f} GiB of system RAM for experts, {ram / 2**30:.1f} GiB is free."
    else:
        out["fits"] = want >= 4096
    return out


if __name__ == "__main__":  # self-check: a fake 6-layer MoE with a looped middle
    info = {"n_layer": 6, "experts": [10, 10, 10, 10, 10, 0], "passes": [1, 1, 3, 3, 1, 1], "total": 100}
    assert plan(info, 100) == []
    assert plan(info, 85) == [0, 1]  # single-pass layers first
    assert plan(info, 75) == [0, 1, 4]
    assert plan(info, 65) == [0, 1, 2, 4]  # looped ones only when the single-pass ones run out
    try:
        plan(info, 40)
        raise AssertionError("dense remainder must not fit")
    except ValueError:
        pass
    print("gguf plan: ok")
