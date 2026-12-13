// A from-scratch forward pass for the bardlet GPT (github.com/fumbl3b/bardlet),
// reading the weights written by scripts/export-bard.py. No dependencies, so the
// same file runs in a Web Worker and under Node for testing.
//
// It generates one character at a time with a key/value cache: each new token
// costs one pass through the linear layers instead of re-running the whole
// context, which is what makes a 4.8M-parameter model comfortable in plain JS.

export type BardManifest = {
  config: { n_embd: number; n_head: number; n_layer: number; block_size: number };
  chars: string;
  bytes: number;
  tensors: {
    name: string;
    shape: number[];
    kind: 'q8' | 'f32';
    offset: number;
    scale?: number;
  }[];
};

type Layer = {
  ln1w: Float32Array;
  ln1b: Float32Array;
  q: Float32Array;
  k: Float32Array;
  v: Float32Array;
  projW: Float32Array;
  projB: Float32Array;
  ln2w: Float32Array;
  ln2b: Float32Array;
  ff1W: Float32Array;
  ff1B: Float32Array;
  ff2W: Float32Array;
  ff2B: Float32Array;
  kCache: Float32Array;
  vCache: Float32Array;
};

/** out[r] = sum_c W[r, c] * x[c] (+ bias[r]) */
const matVec = (
  w: Float32Array,
  x: Float32Array,
  rows: number,
  cols: number,
  out: Float32Array,
  bias?: Float32Array,
) => {
  for (let r = 0; r < rows; r += 1) {
    let sum = bias ? bias[r] : 0;
    const base = r * cols;
    for (let c = 0; c < cols; c += 1) sum += w[base + c] * x[c];
    out[r] = sum;
  }
};

const layerNorm = (x: Float32Array, w: Float32Array, b: Float32Array, out: Float32Array) => {
  const n = x.length;
  let mean = 0;
  for (let i = 0; i < n; i += 1) mean += x[i];
  mean /= n;
  let variance = 0;
  for (let i = 0; i < n; i += 1) variance += (x[i] - mean) * (x[i] - mean);
  const inv = 1 / Math.sqrt(variance / n + 1e-5);
  for (let i = 0; i < n; i += 1) out[i] = (x[i] - mean) * inv * w[i] + b[i];
};

export class BardModel {
  readonly chars: string;
  readonly blockSize: number;
  readonly paramCount: number;

  private readonly C: number;
  private readonly heads: number;
  private readonly vocab: number;
  private readonly tok: Float32Array;
  private readonly posEmb: Float32Array;
  private readonly layers: Layer[] = [];
  private readonly lnfW: Float32Array;
  private readonly lnfB: Float32Array;
  private readonly headW: Float32Array;
  private readonly headB: Float32Array;
  private readonly stoi = new Map<string, number>();

  private readonly x: Float32Array;
  private readonly h: Float32Array;
  private readonly qv: Float32Array;
  private readonly att: Float32Array;
  private readonly mid: Float32Array;
  private readonly tmp: Float32Array;
  private readonly scores: Float32Array;
  private readonly logits: Float32Array;

  /** Number of tokens currently in the cache. */
  private pos = 0;
  /** Every token fed since the last reset, so the window can slide. */
  private history: number[] = [];

  constructor(manifest: BardManifest, buffer: ArrayBuffer) {
    const { n_embd: C, n_head, n_layer, block_size } = manifest.config;
    this.C = C;
    this.heads = n_head;
    this.blockSize = block_size;
    this.chars = manifest.chars;
    this.vocab = manifest.chars.length;
    Array.from(manifest.chars).forEach((ch, i) => this.stoi.set(ch, i));

    let params = 0;
    const tensors = new Map<string, Float32Array>();
    for (const t of manifest.tensors) {
      const size = t.shape.reduce((a, b) => a * b, 1);
      params += size;
      if (t.kind === 'f32') {
        tensors.set(t.name, new Float32Array(buffer, t.offset, size));
      } else {
        // int8 rows with a float scale each; expand once so the hot loop is plain float math
        const [rows, cols] = t.shape;
        const q = new Int8Array(buffer, t.offset, size);
        const scale = new Float32Array(buffer, t.scale ?? 0, rows);
        const full = new Float32Array(size);
        for (let r = 0; r < rows; r += 1) {
          const s = scale[r];
          for (let c = 0; c < cols; c += 1) full[r * cols + c] = q[r * cols + c] * s;
        }
        tensors.set(t.name, full);
      }
    }
    this.paramCount = params;
    const get = (name: string) => {
      const value = tensors.get(name);
      if (!value) throw new Error(`bard weights are missing ${name}`);
      return value;
    };

    this.tok = get('tok');
    this.posEmb = get('pos');
    for (let i = 0; i < n_layer; i += 1) {
      this.layers.push({
        ln1w: get(`l${i}.ln1.w`),
        ln1b: get(`l${i}.ln1.b`),
        q: get(`l${i}.q`),
        k: get(`l${i}.k`),
        v: get(`l${i}.v`),
        projW: get(`l${i}.proj.w`),
        projB: get(`l${i}.proj.b`),
        ln2w: get(`l${i}.ln2.w`),
        ln2b: get(`l${i}.ln2.b`),
        ff1W: get(`l${i}.ff1.w`),
        ff1B: get(`l${i}.ff1.b`),
        ff2W: get(`l${i}.ff2.w`),
        ff2B: get(`l${i}.ff2.b`),
        kCache: new Float32Array(block_size * C),
        vCache: new Float32Array(block_size * C),
      });
    }
    this.lnfW = get('lnf.w');
    this.lnfB = get('lnf.b');
    this.headW = get('head.w');
    this.headB = get('head.b');

    this.x = new Float32Array(C);
    this.h = new Float32Array(C);
    this.qv = new Float32Array(C);
    this.att = new Float32Array(C);
    this.mid = new Float32Array(4 * C);
    this.tmp = new Float32Array(C);
    this.scores = new Float32Array(block_size);
    this.logits = new Float32Array(this.vocab);
  }

  /** Characters the model has never seen are dropped, as in chat.py. */
  encode(text: string): number[] {
    const ids: number[] = [];
    for (const ch of text) {
      const id = this.stoi.get(ch);
      if (id !== undefined) ids.push(id);
    }
    return ids;
  }

  reset() {
    this.pos = 0;
    this.history = [];
  }

  /** Feed one token; returns the logits for the token after it (valid until the next call). */
  step(token: number): Float32Array {
    if (this.pos >= this.blockSize) this.slide();
    this.history.push(token);
    return this.forward(token);
  }

  /** Feed several tokens, returning the logits after the last. */
  feed(tokens: number[]): Float32Array {
    let out = this.logits;
    for (const token of tokens) out = this.step(token);
    return out;
  }

  /**
   * The context is full. Positions are learned, so the cache can't just shift:
   * keep the most recent half and replay it from position zero.
   */
  private slide() {
    const keep = this.history.slice(-(this.blockSize >> 1));
    this.pos = 0;
    this.history = keep;
    for (const token of keep) this.forward(token);
  }

  private forward(token: number): Float32Array {
    const { C, heads, x, h, qv, att, mid, tmp, scores } = this;
    const t = this.pos;
    const headSize = C / heads;
    const attScale = 1 / Math.sqrt(headSize);

    for (let i = 0; i < C; i += 1) x[i] = this.tok[token * C + i] + this.posEmb[t * C + i];

    for (const layer of this.layers) {
      layerNorm(x, layer.ln1w, layer.ln1b, h);
      matVec(layer.q, h, C, C, qv);
      matVec(layer.k, h, C, C, layer.kCache.subarray(t * C, (t + 1) * C));
      matVec(layer.v, h, C, C, layer.vCache.subarray(t * C, (t + 1) * C));

      for (let hd = 0; hd < heads; hd += 1) {
        const off = hd * headSize;
        let max = -Infinity;
        for (let j = 0; j <= t; j += 1) {
          let dot = 0;
          const base = j * C + off;
          for (let d = 0; d < headSize; d += 1) dot += qv[off + d] * layer.kCache[base + d];
          dot *= attScale;
          scores[j] = dot;
          if (dot > max) max = dot;
        }
        let total = 0;
        for (let j = 0; j <= t; j += 1) {
          scores[j] = Math.exp(scores[j] - max);
          total += scores[j];
        }
        for (let d = 0; d < headSize; d += 1) att[off + d] = 0;
        for (let j = 0; j <= t; j += 1) {
          const weight = scores[j] / total;
          const base = j * C + off;
          for (let d = 0; d < headSize; d += 1) att[off + d] += weight * layer.vCache[base + d];
        }
      }
      matVec(layer.projW, att, C, C, tmp, layer.projB);
      for (let i = 0; i < C; i += 1) x[i] += tmp[i];

      layerNorm(x, layer.ln2w, layer.ln2b, h);
      matVec(layer.ff1W, h, 4 * C, C, mid, layer.ff1B);
      for (let i = 0; i < 4 * C; i += 1) if (mid[i] < 0) mid[i] = 0;
      matVec(layer.ff2W, mid, C, 4 * C, tmp, layer.ff2B);
      for (let i = 0; i < C; i += 1) x[i] += tmp[i];
    }

    layerNorm(x, this.lnfW, this.lnfB, h);
    matVec(this.headW, h, this.vocab, C, this.logits, this.headB);
    this.pos = t + 1;
    return this.logits;
  }

  /** Temperature + top-k sampling, matching GPT.next_token in chat.py. */
  sample(logits: Float32Array, temperature: number, topK: number, random = Math.random): number {
    const n = logits.length;
    let cutoff = -Infinity;
    if (topK > 0 && topK < n) {
      const sorted = Array.from(logits).sort((a, b) => b - a);
      cutoff = sorted[topK - 1];
    }
    let max = -Infinity;
    for (let i = 0; i < n; i += 1) if (logits[i] >= cutoff && logits[i] > max) max = logits[i];
    const probs = new Float64Array(n);
    let total = 0;
    for (let i = 0; i < n; i += 1) {
      if (logits[i] < cutoff) continue;
      probs[i] = Math.exp((logits[i] - max) / temperature);
      total += probs[i];
    }
    let r = random() * total;
    for (let i = 0; i < n; i += 1) {
      r -= probs[i];
      if (probs[i] > 0 && r <= 0) return i;
    }
    for (let i = n - 1; i >= 0; i -= 1) if (probs[i] > 0) return i;
    return 0;
  }
}
