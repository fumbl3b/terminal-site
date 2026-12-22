// Link previews for barista throwdowns. The whole challenge travels in the link, so nothing is stored:
//   /barista/vs?t=<pour>&p=<picture>       a page with preview tags that hands straight over to the game
//   /barista/vs.png?c=<cup>&p=<picture>    the drink, drawn from a small bitmap of the milk
import { deflateSync, inflateRawSync } from 'node:zlib'

const CUPS = [
  { name: 'macchiato', saucer: [228, 71, 44], cup: 0.8 },
  { name: 'cortado', saucer: [226, 215, 193], cup: 0.86 },
  { name: 'latte', saucer: [243, 176, 38], cup: 1 },
]
const N = 128 // the milk bitmap is N by N, one bit a dot...
const SPAN = 0.86 // ...and covers this much of the cup's width
const CODE = /^[\w-]{4,4000}$/

const bytes = (code) => Buffer.from(code, 'base64url')
const escape = (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t) }

/** Cup, score and name sit at the front of the pour; see `pack` in the game. */
function readPour(code) {
  if (typeof code !== 'string' || !CODE.test(code)) return null
  const b = bytes(code)
  if ((b[0] !== 1 && b[0] !== 2) || !CUPS[b[1]] || b[2] > 100 || b[3] > 40 || b.length < 5 + b[3]) return null
  const name = new TextDecoder().decode(b.subarray(4, 4 + b[3])).replace(/\p{C}/gu, '').trim().slice(0, 16)
  return { cup: b[1], score: b[2], name: name || 'Someone' }
}

/** One bit a dot, each row stored as its difference from the row above, deflated.  */
function readMilk(code) {
  const field = new Float32Array(N * N)
  if (typeof code !== 'string' || !CODE.test(code)) return field
  const row = N / 8
  const raw = inflateRawSync(bytes(code), { maxOutputLength: row * N })
  if (raw.length !== row * N) return field
  for (let i = row; i < raw.length; i++) raw[i] ^= raw[i - row]
  const bit = (x, y) => (x < 0 || y < 0 || x >= N || y >= N ? 0 : (raw[y * row + (x >> 3)] >> (7 - (x & 7))) & 1)
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    field[y * N + x] = bit(x, y)
  }
  return field
}

function drawCup(cupIndex, milk) {
  const W = 1200, H = 630, cup = CUPS[cupIndex], cx = 600, cy = 315
  const saucer = 292, rim = 226 * cup.cup, inner = rim - 15, coffee = inner - 9
  const at = (x, y) => (x < 0 || y < 0 || x >= N || y >= N ? 0 : milk[y * N + x])
  const weight = (t) => [(1 - t) ** 3 / 6, (3 * t ** 3 - 6 * t * t + 4) / 6, (-3 * t ** 3 + 3 * t * t + 3 * t + 1) / 6, t ** 3 / 6]
  const white = (u, v) => { // u, v from -1 to 1; the drink faces the person it was poured for
    const fx = (0.5 - u / 2 / SPAN) * N - 0.5, fy = (v / 2 / SPAN + 0.5) * N - 0.5, x = Math.floor(fx), y = Math.floor(fy)
    const a = weight(fx - x), b = weight(fy - y)
    let s = 0
    for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) s += a[i] * b[j] * at(x + i - 1, y + j - 1)
    return smooth(0.42, 0.6, s)
  }
  const chips = []
  let q = 11
  const rnd = () => (q = (q * 16807) % 2147483647) / 2147483647
  for (let i = 0; i < 190; i++) chips.push([rnd() * W, rnd() * H, 2 + rnd() * 5, [[43, 127, 138], [10, 70, 80], [143, 185, 182], [233, 189, 85]][Math.min(3, Math.floor(rnd() * rnd() * 5))]])
  const px = new Float32Array(W * H * 3)
  for (let i = 0; i < W * H; i++) { px[i * 3] = 18; px[i * 3 + 1] = 92; px[i * 3 + 2] = 104 }
  const paint = (i, c, a) => { for (let k = 0; k < 3; k++) px[i * 3 + k] += (c[k] - px[i * 3 + k]) * a }
  for (const [x0, y0, r, c] of chips) for (let y = Math.max(0, Math.floor(y0 - r - 1)); y < Math.min(H, y0 + r + 1); y++) for (let x = Math.max(0, Math.floor(x0 - r - 1)); x < Math.min(W, x0 + r + 1); x++) paint(y * W + x, c, smooth(r + 0.7, r - 0.7, Math.hypot(x - x0, y - y0)))
  const disc = (d, r) => smooth(r + 0.9, r - 0.9, d)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, dx = x - cx, dy = y - cy, d = Math.hypot(dx, dy), light = 1 - (dx + dy) / 2600
    paint(i, [3, 26, 31], 0.5 * smooth(saucer + 26, saucer - 16, Math.hypot(dx - 10, dy - 14)))
    if (d > saucer + 60 && Math.abs(dy) > 60) continue
    const tone = (c, k) => c.map((v) => Math.min(255, v * k * light))
    paint(i, tone(cup.saucer, 1 - 0.13 * smooth(saucer - 26, saucer, d) + 0.06 * smooth(rim + 50, rim + 44, d)), disc(d, saucer))
    paint(i, [40, 20, 6], 0.34 * smooth(rim + 24, rim - 8, Math.hypot(dx - 7, dy - 10)))
    const hx = dx - rim - 18, handle = Math.abs(Math.hypot(hx / 1.25, dy) - 34) // a loop on the right
    if (cupIndex !== 1) paint(i, tone(cup.saucer, 1.08 - handle / 60), smooth(11, 9, handle) * smooth(rim - 6, rim, d))
    paint(i, tone([255, 249, 236], 1 - 0.1 * smooth(rim - 4, inner, d)), disc(d, rim))
    paint(i, tone([222, 211, 190], 1), disc(d, inner))
    if (d < coffee + 2) {
      const r = d / coffee, k = 1 - 0.32 * smooth(0.82, 1, r), w = r < 1 ? white(dx / coffee, dy / coffee) : 0
      paint(i, [156 * k, 92 * k, 46 * k], disc(d, coffee))
      paint(i, [252, 243, 226], w * disc(d, coffee - 6))
    }
  }
  const out = Buffer.alloc((W * 3 + 1) * H)
  for (let y = 0; y < H; y++) for (let x = 0; x < W * 3; x++) out[y * (W * 3 + 1) + 1 + x] = Math.max(0, Math.min(255, Math.round(px[y * W * 3 + x])))
  return png(W, H, out)
}

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0 })
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = TABLE[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
function png(w, h, rows) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]), head = Buffer.alloc(4), tail = Buffer.alloc(4)
    head.writeUInt32BE(data.length); tail.writeUInt32BE(crc(body))
    return Buffer.concat([head, body, tail])
  }
  const size = Buffer.alloc(13)
  size.writeUInt32BE(w, 0); size.writeUInt32BE(h, 4); size.set([8, 2, 0, 0, 0], 8)
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', size), chunk('IDAT', deflateSync(rows, { level: 6 })), chunk('IEND', Buffer.alloc(0))])
}

export default function handler(req, res) {
  const url = new URL(req.url, 'https://fumblebee.site'), q = url.searchParams
  if (q.has('c')) {
    const cup = CUPS[q.get('c')] ? Number(q.get('c')) : 2
    let milk
    try { milk = readMilk(q.get('p')) } catch { milk = new Float32Array(N * N) }
    res.setHeader('Content-Type', 'image/png')
    res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=31536000, immutable')
    return res.end(drawCup(cup, milk))
  }
  const pour = readPour(q.get('t')), picture = CODE.test(q.get('p') ?? '') ? q.get('p') : ''
  if (!pour) { res.statusCode = 302; res.setHeader('Location', '/barista'); return res.end() }
  const title = escape(`${pour.name} threw down: ${CUPS[pour.cup].name}, ${pour.score}/100`)
  const image = `https://fumblebee.site/barista/vs.png?c=${pour.cup}&amp;p=${picture}`
  const game = `/barista#t=${q.get('t')}`
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=86400')
  res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<meta property="og:type" content="website"><meta property="og:site_name" content="Latte art pour"><meta property="og:title" content="${title}"><meta property="og:description" content="See the pour, then beat it.">
<meta property="og:image" content="${image}"><meta property="og:image:type" content="image/png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${title}"><meta name="twitter:description" content="See the pour, then beat it."><meta name="twitter:image" content="${image}">
<style>body{margin:0;background:#0f4a52;color:#fff6e3;font:18px/1.5 sans-serif;display:grid;place-items:center;height:100vh}a{color:inherit}</style></head>
<body><a href="${game}">Take the challenge</a><script>location.replace(${JSON.stringify(game)})</script></body></html>`)
}
