import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { CSSProperties, FormEvent } from 'react';

import type { Shell } from '../shell/shell';
import type { Chip, Line, Span } from '../shell/types';
import { MONITORS, PARCHMENT_CSS } from '../themes';
import './deck.css';

type CommandDeckProps = { shell: Shell };

const buzz = (ms = 8) => {
  try {
    navigator.vibrate?.(ms);
  } catch {
    // no haptics here
  }
};

const openLink = (href: string) => {
  if (href.startsWith('mailto:')) window.location.href = href;
  else window.open(href, '_blank', 'noopener,noreferrer');
};

/**
 * The phone interface: the same shell, but the screen is a scrolling thread and
 * the keyboard is a deck of keys that changes with what you are doing. Typing is
 * always possible and never required.
 */
export function CommandDeck({ shell }: CommandDeckProps) {
  useSyncExternalStore(shell.subscribe, shell.getVersion);
  const rootRef = useRef<HTMLDivElement>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [value, setValue] = useState('');
  const [powered, setPowered] = useState(shell.reducedMotion);
  const [effect, setEffect] = useState<'jolt' | 'melt' | null>(null);

  const palette = shell.mode === 'parchment' ? PARCHMENT_CSS : MONITORS[shell.theme].css;
  const session = shell.session;
  const chips = shell.chips();
  const keysRef = useRef<HTMLDivElement>(null);
  const chipSignature = chips.map((chip) => chip.label).join('|');

  // a new set of keys starts from its first key, not wherever the last set was scrolled to
  useLayoutEffect(() => {
    keysRef.current?.scrollTo({ left: 0 });
  }, [chipSignature]);

  // keep the newest output in view unless the visitor has scrolled back
  useLayoutEffect(() => {
    const thread = threadRef.current;
    if (thread && stick.current) thread.scrollTop = thread.scrollHeight;
  });

  useEffect(() => {
    const id = requestAnimationFrame(() => setPowered(true));
    const offFx = shell.onFx((fx) => {
      if (fx.type === 'power') {
        setPowered(fx.on);
        if (fx.on) setEffect(null);
      } else if (fx.type === 'melt') {
        setEffect('melt');
      } else {
        setEffect('jolt');
        buzz(20);
        window.setTimeout(() => setEffect((current) => (current === 'jolt' ? null : current)), 380);
      }
    });
    return () => {
      cancelAnimationFrame(id);
      offFx();
    };
  }, [shell]);

  // size to the visible viewport so the deck stays above the on-screen keyboard
  useEffect(() => {
    const viewport = window.visualViewport;
    const root = rootRef.current;
    if (!viewport || !root) return undefined;
    const fit = () => {
      root.style.setProperty('--deck-h', `${viewport.height}px`);
      window.scrollTo(0, 0);
    };
    fit();
    viewport.addEventListener('resize', fit);
    return () => viewport.removeEventListener('resize', fit);
  }, []);

  // tilt moves the reflection on the glass; a shake clears the screen.
  // Only where the browser allows motion without a permission prompt.
  useEffect(() => {
    const root = rootRef.current;
    const needsPermission =
      typeof DeviceOrientationEvent !== 'undefined' &&
      typeof (DeviceOrientationEvent as unknown as { requestPermission?: unknown }).requestPermission === 'function';
    if (!root || shell.reducedMotion || needsPermission || typeof DeviceOrientationEvent === 'undefined') return undefined;
    let lastShake = 0;
    const onTilt = (event: DeviceOrientationEvent) => {
      const x = Math.max(-30, Math.min(30, event.gamma ?? 0)) / 30;
      const y = Math.max(-30, Math.min(30, (event.beta ?? 45) - 45)) / 30;
      root.style.setProperty('--tilt-x', x.toFixed(3));
      root.style.setProperty('--tilt-y', y.toFixed(3));
    };
    const onMotion = (event: DeviceMotionEvent) => {
      const a = event.acceleration;
      if (!a) return;
      const force = Math.hypot(a.x ?? 0, a.y ?? 0, a.z ?? 0);
      const now = Date.now();
      if (force > 26 && now - lastShake > 1500 && shell.ready && !shell.session) {
        lastShake = now;
        shell.fx({ type: 'jolt' });
        shell.clear();
      }
    };
    window.addEventListener('deviceorientation', onTilt);
    window.addEventListener('devicemotion', onMotion);
    return () => {
      window.removeEventListener('deviceorientation', onTilt);
      window.removeEventListener('devicemotion', onMotion);
    };
  }, [shell]);

  const run = useCallback(
    (command: string) => {
      if (!shell.ready) return;
      stick.current = true;
      buzz();
      void shell.submit(command);
    },
    [shell],
  );

  const tapChip = (chip: Chip) => {
    if (chip.interrupt) {
      buzz();
      shell.interrupt();
    } else {
      run(chip.run);
    }
  };

  const send = (event: FormEvent) => {
    event.preventDefault();
    if (!value.trim() || !shell.ready) return;
    run(value);
    setValue('');
  };

  const onScroll = () => {
    const thread = threadRef.current;
    if (thread) stick.current = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 48;
  };

  const style = {
    '--bg': palette.bg,
    '--text': palette.text,
    '--dim': palette.dim,
    '--accent': palette.accent,
    '--hi': palette.hi,
    '--user': palette.user,
    '--path': palette.path,
    '--warn': palette.warn,
    '--error': palette.error,
    '--ok': palette.ok,
    '--glow': palette.glow,
    '--crt-bg': MONITORS[shell.theme].css.bg,
    '--crt-glow': MONITORS[shell.theme].css.glow,
    '--key': MONITORS[shell.theme].css.text,
    '--key-hi': MONITORS[shell.theme].css.accent,
  } as CSSProperties;

  const promptText = shell.prompt().map((span) => span.text).join('');

  return (
    <div
      ref={rootRef}
      className="deck"
      style={style}
      data-mode={shell.mode}
      data-power={powered ? 'on' : 'off'}
      data-effect={effect ?? undefined}
    >
      <header className="deck-bar">
        <span className="deck-led" aria-hidden="true" />
        <span className="deck-title">fumblebee.site</span>
        <button type="button" className="deck-bar-button" onClick={() => run('theme next')} disabled={shell.mode === 'parchment'}>
          {MONITORS[shell.theme].name}
        </button>
        <button type="button" className="deck-bar-button" onClick={() => shell.openPlain()}>
          plain
        </button>
      </header>

      <main className="deck-screen">
        <div className="deck-paper" aria-hidden="true" />
        <div className="deck-ember" aria-hidden="true" />
        <div className="deck-thread" ref={threadRef} onScroll={onScroll} role="log" aria-live="polite">
          {shell.lines.map((line) => (
            <ThreadLine key={line.id} line={line} onRun={run} />
          ))}
          {shell.ready ? (
            <div className="deck-line deck-prompt">
              {shell.prompt().map((span, index) => (
                <span key={index} className={`t-${span.tone ?? 'text'}`}>
                  {span.text}
                </span>
              ))}
              <span className="t-hi">{value}</span>
              <span className="deck-cursor" aria-hidden="true" />
            </div>
          ) : (
            <div className="deck-line deck-working" aria-hidden="true">
              <span className="deck-cursor" />
            </div>
          )}
        </div>
        <div className="deck-glass" aria-hidden="true" />
      </main>

      <footer className="deck-tray">
        <div className="deck-keys" ref={keysRef} role="group" aria-label="commands">
          {chips.map((chip) => (
            <button
              key={`${chip.label}:${chip.run}`}
              type="button"
              className="deck-key"
              data-kind={chip.kind ?? 'plain'}
              disabled={!chip.interrupt && !shell.ready}
              onClick={() => tapChip(chip)}
            >
              {chip.label}
            </button>
          ))}
        </div>
        <form className="deck-entry" onSubmit={send}>
          <label className="sr-only" htmlFor="deck-input">
            {promptText}
          </label>
          <input
            id="deck-input"
            className="deck-input"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            placeholder={session?.placeholder ?? 'or type a command…'}
            autoCapitalize={session?.name === 'bard' || session?.name === 'sign' ? 'sentences' : 'none'}
            autoCorrect="off"
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="send"
          />
          <button type="submit" className="deck-send" disabled={!value.trim() || !shell.ready} aria-label="send">
            ↵
          </button>
        </form>
      </footer>
    </div>
  );
}

function ThreadLine({ line, onRun }: { line: Line; onRun: (command: string) => void }) {
  return (
    <div className={line.pre ? 'deck-line deck-pre' : 'deck-line'}>
      {line.spans.length === 0 ? '​' : line.spans.map((span, index) => <ThreadSpan key={index} span={span} onRun={onRun} />)}
    </div>
  );
}

function ThreadSpan({ span, onRun }: { span: Span; onRun: (command: string) => void }) {
  const tone = `t-${span.tone ?? 'text'}`;
  if (span.href) {
    return (
      <button type="button" className={`deck-link ${tone}`} onClick={() => openLink(span.href ?? '')}>
        {span.text}
      </button>
    );
  }
  if (span.run) {
    const command = span.run;
    return (
      <button type="button" className={`deck-link ${tone}`} onClick={() => onRun(command)}>
        {span.text}
      </button>
    );
  }
  return <span className={tone}>{span.text}</span>;
}
