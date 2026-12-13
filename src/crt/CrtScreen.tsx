import { useEffect, useRef, useSyncExternalStore } from 'react';

import type { Shell } from '../shell/shell';
import type { Span } from '../shell/types';
import { MONITORS, PARCHMENT_TONES } from '../themes';
import { Tube, warp } from './gl';
import type { TubeState } from './gl';
import { TextLayer } from './textLayer';

type CrtScreenProps = {
  shell: Shell;
  /** The tube could not start (driver or shader trouble); the app falls back to the deck. */
  onFail?: () => void;
};

const MAX_DPR = 2;
const MAX_BUFFER_WIDTH = 2880;
const BURN_SECONDS = 1.3;

/** Fraction of phosphor glow left after one second, per monitor. Smaller fades faster. */
const PERSISTENCE = { p1: 3e-6, amber: 3e-5, tube: 1e-10 } as const;

/** The desktop terminal: a canvas drawn through the picture-tube shader, driven by the keyboard. */
export function CrtScreen({ shell, onFail }: CrtScreenProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    let tube: Tube;
    let text: TextLayer;
    try {
      tube = new Tube(canvas);
      text = new TextLayer();
    } catch (error) {
      console.warn('picture tube unavailable, using the deck instead', error);
      onFail?.();
      return undefined;
    }

    let input = '';
    let cursor = 0;
    let scroll = 0;
    let hover: Span | null = null;
    let dirty = true;
    let dpr = 1;
    let lastKey = performance.now();
    let cursorOn = true;
    let raf = 0;
    let previous = performance.now();
    const calm = shell.reducedMotion ? 0 : 1;
    const anim = {
      power: shell.reducedMotion ? 1 : 0,
      powerTarget: 1,
      jolt: 0,
      melt: 0,
      melting: false,
      mode: shell.mode === 'parchment' ? 1 : 0,
      pointer: [0.5, 0.5] as [number, number],
    };

    const curve = () => 0.16 - 0.08 * anim.mode;
    // the typeface and ink only change once the burn has finished
    const parchment = () => shell.mode === 'parchment' && anim.mode >= 1;

    const resize = () => {
      const width = window.innerWidth;
      const height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR, MAX_BUFFER_WIDTH / width);
      text.resize(width, height, dpr);
      tube.resize(text.canvas.width, text.canvas.height);
      dirty = true;
    };

    const paint = () => {
      const monitor = MONITORS[shell.theme];
      text.draw({
        lines: shell.lines,
        prompt: shell.ready ? shell.prompt() : null,
        input,
        cursor,
        cursorOn,
        scroll,
        tones: parchment() ? PARCHMENT_TONES : monitor.tones,
        parchment: parchment(),
        hover,
      });
      scroll = Math.min(scroll, text.maxScroll);
      tube.setSource(text.canvas);
      dirty = false;
    };

    const frame = (now: number) => {
      const dt = Math.min(0.1, (now - previous) / 1000);
      previous = now;

      const powerRate = anim.powerTarget > anim.power ? 1 / 1.15 : 1 / 0.45;
      const powerStep = Math.sign(anim.powerTarget - anim.power) * powerRate * dt;
      anim.power = Math.max(0, Math.min(1, Math.abs(anim.powerTarget - anim.power) < Math.abs(powerStep) ? anim.powerTarget : anim.power + powerStep));
      anim.jolt *= Math.exp(-dt * 8);
      if (anim.jolt < 0.002) anim.jolt = 0;
      if (anim.melting) anim.melt = Math.min(1, anim.melt + dt / 2.1);

      const modeTarget = shell.mode === 'parchment' ? 1 : 0;
      if (anim.mode !== modeTarget) {
        const wasParchment = parchment();
        const step = shell.reducedMotion ? 1 : dt / BURN_SECONDS;
        anim.mode = modeTarget > anim.mode ? Math.min(1, anim.mode + step) : Math.max(0, anim.mode - step);
        if (parchment() !== wasParchment) dirty = true;
      }

      if (typeAhead.length) replayTypeAhead();
      const blink = (now - lastKey) % 1060 < 530;
      if (blink !== cursorOn) {
        cursorOn = blink;
        dirty = true;
      }
      if (dirty) paint();

      const monitor = MONITORS[shell.theme];
      const state: TubeState = {
        time: now / 1000,
        power: anim.power,
        jolt: anim.jolt * calm,
        melt: anim.melt,
        mode: anim.mode,
        curve: curve(),
        mono: monitor.mono,
        scan: 0.24,
        mask: monitor.mono ? 0 : 0.4,
        calm,
        phosphor: monitor.phosphor,
        glass: monitor.glass,
        pointer: anim.pointer,
        persistence: parchment() || shell.reducedMotion ? 0 : PERSISTENCE[shell.theme],
      };
      tube.frame(state, dt, dpr);
      raf = requestAnimationFrame(frame);
    };

    // ---------- input ----------

    const setInput = (value: string, at = value.length) => {
      input = value;
      cursor = Math.max(0, Math.min(at, Array.from(value).length));
      lastKey = performance.now();
      scroll = 0;
      dirty = true;
    };

    const insert = (textToAdd: string) => {
      const chars = Array.from(input);
      const added = Array.from(textToAdd.replace(/[\r\n]+/g, ' '));
      chars.splice(cursor, 0, ...added);
      setInput(chars.join(''), cursor + added.length);
    };

    const submit = (line: string) => {
      setInput('');
      void shell.submit(line);
    };

    const typeAhead: string[] = [];
    const replayTypeAhead = () => {
      while (typeAhead.length && shell.ready) {
        const key = typeAhead.shift() ?? '';
        if (key === 'Enter') submit(input);
        else if (key === 'Backspace') setInput(Array.from(input).slice(0, -1).join(''));
        else insert(key);
      }
    };

    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey) return; // leave browser shortcuts alone
      const key = event.key;
      const chars = Array.from(input);

      if (event.ctrlKey) {
        const lower = key.toLowerCase();
        if (lower === 'c') {
          event.preventDefault();
          typeAhead.length = 0;
          if (!shell.busy && !shell.session && input) shell.print([...shell.prompt(), { text: `${input}^C`, tone: 'dim' }]);
          else shell.interrupt();
          setInput('');
        } else if (lower === 'l') {
          event.preventDefault();
          shell.clear();
        } else if (lower === 'a') {
          event.preventDefault();
          setInput(input, 0);
        } else if (lower === 'e') {
          event.preventDefault();
          setInput(input);
        } else if (lower === 'u') {
          event.preventDefault();
          setInput(chars.slice(cursor).join(''), 0);
        } else if (lower === 'k') {
          event.preventDefault();
          setInput(chars.slice(0, cursor).join(''));
        } else if (lower === 'w') {
          event.preventDefault();
          const head = chars.slice(0, cursor).join('').replace(/\S+\s*$/, '');
          setInput(head + chars.slice(cursor).join(''), Array.from(head).length);
        }
        return;
      }

      if (key === 'Escape') {
        if (shell.session || shell.busy) shell.interrupt();
        return;
      }
      if (key === 'PageUp' || key === 'PageDown') {
        event.preventDefault();
        const delta = Math.max(1, text.rowsPerPage - 2) * (key === 'PageUp' ? 1 : -1);
        scroll = Math.max(0, Math.min(text.maxScroll, scroll + delta));
        dirty = true;
        return;
      }
      if (!shell.ready) {
        // type-ahead: keys pressed while a command is still printing are replayed afterwards
        if (key.length === 1 || key === 'Enter' || key === 'Backspace') {
          event.preventDefault();
          if (typeAhead.length < 240) typeAhead.push(key);
        } else if (key === 'Tab') {
          event.preventDefault();
        }
        return;
      }

      switch (key) {
        case 'Enter':
          event.preventDefault();
          submit(input);
          break;
        case 'Tab': {
          event.preventDefault();
          const { value, options } = shell.complete(input);
          if (options.length) {
            shell.print([...shell.prompt(), { text: input, tone: 'hi' }]);
            shell.print({ text: options.join('   '), tone: 'dim' });
          } else if (value === input) {
            anim.jolt = Math.max(anim.jolt, 0.25); // nothing to complete: the screen flinches instead of beeping
          }
          setInput(value);
          break;
        }
        case 'Backspace':
          event.preventDefault();
          if (cursor > 0) {
            chars.splice(cursor - 1, 1);
            setInput(chars.join(''), cursor - 1);
          }
          break;
        case 'Delete':
          chars.splice(cursor, 1);
          setInput(chars.join(''), cursor);
          break;
        case 'ArrowLeft':
          setInput(input, cursor - 1);
          break;
        case 'ArrowRight':
          setInput(input, cursor + 1);
          break;
        case 'Home':
          setInput(input, 0);
          break;
        case 'End':
          setInput(input);
          break;
        case 'ArrowUp':
        case 'ArrowDown': {
          event.preventDefault();
          const recalled = shell.historyStep(key === 'ArrowUp' ? -1 : 1);
          if (recalled !== null) setInput(recalled);
          break;
        }
        default:
          if (key.length === 1 || Array.from(key).length === 1) {
            event.preventDefault();
            insert(key);
          }
      }
    };

    const onPaste = (event: ClipboardEvent) => {
      const pasted = event.clipboardData?.getData('text');
      if (pasted && shell.ready) {
        event.preventDefault();
        insert(pasted.split(/\r?\n/)[0]);
      }
    };

    // ---------- pointer ----------

    /** What is under the pointer, following the curve of the glass. */
    const spanAt = (event: MouseEvent): Span | null => {
      if (anim.power < 1 || anim.melt > 0) return null;
      const rect = canvas.getBoundingClientRect();
      const u = (event.clientX - rect.left) / rect.width;
      const v = 1 - (event.clientY - rect.top) / rect.height;
      const [gu, gv] = warp(u, v, curve());
      return text.hitTest(gu * text.canvas.width, (1 - gv) * text.canvas.height);
    };

    const onMove = (event: MouseEvent) => {
      anim.pointer = [event.clientX / window.innerWidth, 1 - event.clientY / window.innerHeight];
      const span = spanAt(event);
      if (span !== hover) {
        hover = span;
        canvas.style.cursor = span ? 'pointer' : 'default';
        dirty = true;
      }
    };

    const onClick = (event: MouseEvent) => {
      const span = spanAt(event);
      if (!span) return;
      if (span.href) {
        if (span.href.startsWith('mailto:')) window.location.href = span.href;
        else window.open(span.href, '_blank', 'noopener,noreferrer');
      } else if (span.run && shell.ready) {
        submit(span.run);
      }
    };

    const onWheel = (event: WheelEvent) => {
      const rows = Math.round(event.deltaY / 40) || Math.sign(event.deltaY);
      const next = Math.max(0, Math.min(text.maxScroll, scroll - rows));
      if (next !== scroll) {
        scroll = next;
        dirty = true;
      }
    };

    // ---------- wiring ----------

    const unsubscribe = shell.subscribe(() => {
      dirty = true;
    });
    const unsubscribeFx = shell.onFx((fx) => {
      if (fx.type === 'power') {
        anim.powerTarget = fx.on ? 1 : 0;
        if (fx.on) {
          anim.melt = 0;
          anim.melting = false;
        }
      } else if (fx.type === 'jolt' || fx.type === 'bell') {
        anim.jolt = 1;
      } else if (fx.type === 'melt') {
        anim.melting = true;
      }
    });

    resize();
    void Promise.all([
      document.fonts.load('500 16px "IBM Plex Mono"'),
      document.fonts.load('16px "IM Fell English"'),
    ]).then(() => {
      text.invalidate();
      dirty = true;
    });

    window.addEventListener('resize', resize);
    window.addEventListener('keydown', onKey);
    window.addEventListener('paste', onPaste);
    canvas.addEventListener('mousemove', onMove);
    canvas.addEventListener('click', onClick);
    canvas.addEventListener('wheel', onWheel, { passive: true });
    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      unsubscribe();
      unsubscribeFx();
      window.removeEventListener('resize', resize);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('paste', onPaste);
      canvas.removeEventListener('mousemove', onMove);
      canvas.removeEventListener('click', onClick);
      canvas.removeEventListener('wheel', onWheel);
      tube.dispose();
    };
  }, [shell, onFail]);

  return (
    <div className="fixed inset-0 overflow-hidden bg-black">
      <canvas ref={canvasRef} className="block h-full w-full" aria-hidden="true" />
      <Transcript shell={shell} />
    </div>
  );
}

/** The same output as plain text, for screen readers and anything else that can't see a canvas. */
function Transcript({ shell }: { shell: Shell }) {
  useSyncExternalStore(shell.subscribe, shell.getVersion);
  return (
    <div className="sr-only" role="log" aria-live="polite" aria-label="terminal output">
      {shell.lines.slice(-40).map((line) => (
        <div key={line.id}>{line.spans.map((span) => span.text).join('')}</div>
      ))}
      <button type="button" onClick={() => shell.openPlain()}>
        Open the plain, non-terminal version of this page
      </button>
    </div>
  );
}
