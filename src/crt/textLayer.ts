// Lays the shell's output out as rows of text and paints them, light on black,
// to an offscreen canvas. The WebGL pass in gl.ts treats that canvas as the
// signal fed to the picture tube.

import type { Line, Span, Tone } from '../shell/types';

export type Hit = { x: number; y: number; w: number; h: number; span: Span };

type Segment = { text: string; x: number; span: Span; mono: boolean };
type Row = { segments: Segment[] };

export type TextState = {
  lines: Line[];
  /** Null while a command is running and no input is being taken. */
  prompt: Span[] | null;
  input: string;
  cursor: number;
  cursorOn: boolean;
  /** Rows scrolled up from the bottom. */
  scroll: number;
  tones: Record<Tone, string>;
  parchment: boolean;
  hover: Span | null;
};

const MONO = '"IBM Plex Mono", ui-monospace, "SF Mono", Menlo, Consolas, monospace';
const SERIF = '"IM Fell English", "Iowan Old Style", Georgia, serif';

export class TextLayer {
  readonly canvas = document.createElement('canvas');
  hits: Hit[] = [];
  /** How far the view can scroll up, in rows. */
  maxScroll = 0;
  rowsPerPage = 1;

  private ctx: CanvasRenderingContext2D;
  private dpr = 1;
  private fontPx = 16;
  private lineH = 24;
  private padX = 40;
  private padY = 40;
  private epoch = 0;
  private widths = new Map<string, number>();
  private cache = new WeakMap<Line, { key: string; rows: Row[] }>();

  constructor() {
    const ctx = this.canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('2d canvas unavailable');
    this.ctx = ctx;
  }

  resize(cssWidth: number, cssHeight: number, dpr: number) {
    this.dpr = dpr;
    this.canvas.width = Math.max(2, Math.round(cssWidth * dpr));
    this.canvas.height = Math.max(2, Math.round(cssHeight * dpr));
    const css = cssWidth < 620 ? 13 : cssWidth < 1000 ? 15 : cssWidth < 1700 ? 16.5 : 18;
    this.fontPx = Math.round(css * dpr);
    this.lineH = Math.round(this.fontPx * 1.5);
    // the glass curves away at the edges, so keep text clear of them
    this.padX = Math.round(Math.max(26 * dpr, this.canvas.width * 0.055));
    this.padY = Math.round(Math.max(26 * dpr, this.canvas.height * 0.07));
    this.invalidate();
  }

  /** Forget cached layout (fonts finished loading, size or typeface changed). */
  invalidate() {
    this.epoch += 1;
    this.widths.clear();
  }

  private font(mono: boolean) {
    return mono ? `500 ${this.fontPx}px ${MONO}` : `${Math.round(this.fontPx * 1.2)}px ${SERIF}`;
  }

  private measure(text: string, mono: boolean) {
    const key = (mono ? 'm' : 's') + text;
    let width = this.widths.get(key);
    if (width === undefined) {
      this.ctx.font = this.font(mono);
      width = this.ctx.measureText(text).width;
      this.widths.set(key, width);
    }
    return width;
  }

  /** Word-wrap one line into rows no wider than the screen. */
  private layout(line: Line, parchment: boolean): Row[] {
    const maxWidth = this.canvas.width - this.padX * 2;
    const mono = !parchment || line.pre === true;
    const rows: Row[] = [];
    let row: Row = { segments: [] };
    let x = 0;

    if (line.pre) {
      // never wrapped: art and tables keep their shape
      for (const span of line.spans) {
        row.segments.push({ text: span.text, x, span, mono: true });
        x += this.measure(span.text, true);
      }
      return [row];
    }

    // continuation rows line up under the text, past any indent or bullet
    const lead = line.spans.map((s) => s.text).join('').match(/^(\s*(?:•\s+)?)/)?.[1] ?? '';
    const indent = Math.min(this.measure(lead, mono), maxWidth * 0.5);

    const push = (text: string, span: Span) => {
      const last = row.segments[row.segments.length - 1];
      if (last && last.span === span) last.text += text;
      else row.segments.push({ text, x, span, mono });
      x += this.measure(text, mono);
    };
    const wrap = () => {
      rows.push(row);
      row = { segments: [] };
      x = indent;
    };

    for (const span of line.spans) {
      for (const piece of span.text.split(/(\s+)/)) {
        if (!piece) continue;
        const isSpace = /^\s+$/.test(piece);
        const width = this.measure(piece, mono);
        if (x + width <= maxWidth) {
          push(piece, span);
        } else if (isSpace) {
          wrap(); // whitespace at a break is swallowed
        } else if (width > maxWidth - indent) {
          // a word longer than the screen (a URL): break it by character
          for (const ch of piece) {
            if (x + this.measure(ch, mono) > maxWidth) wrap();
            push(ch, span);
          }
        } else {
          wrap();
          push(piece, span);
        }
      }
    }
    rows.push(row);
    return rows;
  }

  private rowsFor(line: Line, parchment: boolean): Row[] {
    let size = 0;
    for (const span of line.spans) size += span.text.length;
    const key = `${this.epoch}:${parchment ? 1 : 0}:${line.spans.length}:${size}`;
    const cached = this.cache.get(line);
    if (cached && cached.key === key) return cached.rows;
    const rows = this.layout(line, parchment);
    this.cache.set(line, { key, rows });
    return rows;
  }

  draw(state: TextState) {
    const { ctx, canvas, lineH, padX, padY } = this;
    const parchment = state.parchment;
    const maxWidth = canvas.width - padX * 2;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.textBaseline = 'alphabetic';
    this.hits = [];

    const rows: Row[] = [];
    for (const line of state.lines) for (const row of this.rowsFor(line, parchment)) rows.push(row);

    // the prompt and whatever is being typed, hard-wrapped by character
    const inputMono = !parchment;
    const inputSpan: Span = { text: state.input, tone: 'hi' };
    let cursorAt: { row: number; x: number; ch: string } | null = null;
    if (state.prompt) {
      let row: Row = { segments: [] };
      let x = 0;
      for (const span of state.prompt) {
        row.segments.push({ text: span.text, x, span, mono: inputMono });
        x += this.measure(span.text, inputMono);
      }
      const chars = Array.from(state.input);
      let segment: Segment | null = null;
      for (let i = 0; i <= chars.length; i += 1) {
        const ch = chars[i] ?? ' ';
        const width = this.measure(ch, inputMono);
        if (x + width > maxWidth) {
          rows.push(row);
          row = { segments: [] };
          x = 0;
          segment = null;
        }
        if (i === state.cursor) cursorAt = { row: rows.length, x, ch };
        if (i < chars.length) {
          if (!segment) {
            segment = { text: '', x, span: inputSpan, mono: inputMono };
            row.segments.push(segment);
          }
          segment.text += ch;
          x += width;
        }
      }
      rows.push(row);
    }

    this.rowsPerPage = Math.max(1, Math.floor((canvas.height - padY * 2) / lineH));
    this.maxScroll = Math.max(0, rows.length - this.rowsPerPage);
    const scroll = Math.min(state.scroll, this.maxScroll);
    const first = Math.max(0, rows.length - this.rowsPerPage - scroll);
    const last = Math.min(rows.length, first + this.rowsPerPage);
    const underline = Math.max(1, Math.round(this.dpr));

    for (let r = first; r < last; r += 1) {
      const top = padY + (r - first) * lineH;
      const baseline = top + Math.round(lineH * 0.72);
      for (const segment of rows[r].segments) {
        const { span } = segment;
        const x = padX + segment.x;
        const width = this.measure(segment.text, segment.mono);
        const colour = state.tones[span.tone ?? 'text'];
        const clickable = Boolean(span.href || span.run);
        ctx.font = this.font(segment.mono);
        if (clickable && state.hover === span) {
          // inverse video under the pointer
          ctx.fillStyle = colour;
          ctx.fillRect(x - 2, top + 1, width + 4, lineH - 2);
          ctx.fillStyle = '#000';
          ctx.fillText(segment.text, x, baseline);
        } else {
          ctx.fillStyle = colour;
          ctx.fillText(segment.text, x, baseline);
          if (clickable) {
            ctx.globalAlpha = 0.55;
            ctx.fillRect(x, baseline + Math.round(this.fontPx * 0.18), width, underline);
            ctx.globalAlpha = 1;
          }
        }
        if (clickable) this.hits.push({ x: x - 2, y: top, w: width + 4, h: lineH, span });
      }

      if (cursorAt && cursorAt.row === r && state.cursorOn && scroll === 0) {
        const x = padX + cursorAt.x;
        const width = Math.max(this.measure(cursorAt.ch, inputMono), this.fontPx * 0.5);
        ctx.fillStyle = state.tones.hi;
        if (parchment) {
          ctx.fillRect(x, top + 3, Math.max(2, Math.round(2 * this.dpr)), lineH - 6); // a quill stroke, not a block
        } else {
          ctx.fillRect(x, top + 2, width, lineH - 3);
          ctx.fillStyle = '#000';
          ctx.font = this.font(inputMono);
          ctx.fillText(cursorAt.ch, x, baseline);
        }
      }
    }

    if (scroll > 0) {
      const label = `▼ ${scroll} more`;
      ctx.font = this.font(true);
      ctx.fillStyle = state.tones.dim;
      ctx.fillText(label, canvas.width - padX - this.measure(label, true), canvas.height - Math.round(padY * 0.35));
    }
  }

  /** The clickable span at a point given in canvas pixels, if any. */
  hitTest(x: number, y: number): Span | null {
    for (const hit of this.hits) {
      if (x >= hit.x && x <= hit.x + hit.w && y >= hit.y && y <= hit.y + hit.h) return hit.span;
    }
    return null;
  }
}
