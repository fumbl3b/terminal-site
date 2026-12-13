import type {
  Chip,
  Command,
  Fx,
  Line,
  LineInput,
  ScreenMode,
  Session,
  Span,
  ThemeKey,
  Tone,
} from './types';

const MAX_LINES = 600;
const HISTORY_KEY = 'fb.history';
const THEME_KEY = 'fb.theme';
const MAX_HISTORY = 100;

export const t = (text: string, tone?: Tone): Span => ({ text, tone });
export const link = (text: string, href: string): Span => ({ text, href, tone: 'accent' });
export const cmd = (text: string, run = text): Span => ({ text, run, tone: 'accent' });

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const readStore = (key: string): string | null => {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
};

const writeStore = (key: string, value: string) => {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // private mode or storage disabled: the shell just forgets between visits
  }
};

export const store = { read: readStore, write: writeStore };

const toSpans = (input: LineInput): { spans: Span[]; pre?: boolean } => {
  if (typeof input === 'string') return { spans: input ? [{ text: input }] : [] };
  if (Array.isArray(input)) {
    return { spans: input.map((part) => (typeof part === 'string' ? { text: part } : part)) };
  }
  if ('pre' in input) return { spans: [{ text: input.pre, tone: input.tone }], pre: true };
  return { spans: [input] };
};

export type ChipContext = 'home' | 'projects' | 'guestbook' | 'help' | 'logs';

export class Shell {
  lines: Line[] = [];
  /** A command is running; input is ignored until it finishes. */
  busy = false;
  session: Session | null = null;
  theme: ThemeKey = 'p1';
  mode: ScreenMode = 'crt';
  cwd: string[] = [];
  history: string[] = [];
  context: ChipContext = 'home';
  /** The last command that ran at the top-level prompt, for `share`. */
  lastCommand = '';
  readonly bootedAt = Date.now();
  readonly reducedMotion: boolean;

  private commands = new Map<string, Command>();
  private listeners = new Set<() => void>();
  private fxListeners = new Set<(fx: Fx) => void>();
  private nextId = 1;
  private notifyQueued = false;
  private historyCursor = -1;
  private version = 0;

  constructor(commands: Command[]) {
    for (const command of commands) {
      this.commands.set(command.name, command);
      for (const alias of command.aliases ?? []) this.commands.set(alias, command);
    }
    this.reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
    const savedTheme = readStore(THEME_KEY);
    if (savedTheme === 'p1' || savedTheme === 'amber' || savedTheme === 'tube') this.theme = savedTheme;
    try {
      const saved = JSON.parse(readStore(HISTORY_KEY) ?? '[]') as unknown;
      if (Array.isArray(saved)) this.history = saved.filter((v): v is string => typeof v === 'string');
    } catch {
      this.history = [];
    }
  }

  // ---------- subscriptions ----------

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** A counter that changes whenever anything renderable changes. */
  getVersion = () => this.version;

  onFx(listener: (fx: Fx) => void) {
    this.fxListeners.add(listener);
    return () => {
      this.fxListeners.delete(listener);
    };
  }

  fx(effect: Fx) {
    this.fxListeners.forEach((listener) => listener(effect));
  }

  /** Coalesce bursts of output into one notification per frame. */
  private changed() {
    this.version += 1;
    if (this.notifyQueued) return;
    this.notifyQueued = true;
    const flush = () => {
      this.notifyQueued = false;
      this.listeners.forEach((listener) => listener());
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(flush);
    else setTimeout(flush, 0);
  }

  // ---------- output ----------

  print(input: LineInput = '') {
    const { spans, pre } = toSpans(input);
    if (pre) {
      // one Line per row so renderers can scroll and clip them like any other
      const tone = spans[0]?.tone;
      for (const row of spans[0].text.split('\n')) {
        this.lines.push({ id: this.nextId++, spans: [{ text: row, tone }], pre: true });
      }
    } else {
      this.lines.push({ id: this.nextId++, spans });
    }
    if (this.lines.length > MAX_LINES) this.lines.splice(0, this.lines.length - MAX_LINES);
    this.changed();
  }

  /** Print lines one after another with a short beat between them, like a fast tty. */
  async say(inputs: LineInput[], delay = 16) {
    const step = this.reducedMotion ? 0 : Math.min(delay, 520 / Math.max(1, inputs.length));
    for (const input of inputs) {
      this.print(input);
      if (step > 0) await sleep(step);
    }
  }

  /** Stream text onto the end of the last line; newlines start new lines. */
  append(text: string, tone?: Tone) {
    const parts = text.split('\n');
    parts.forEach((part, index) => {
      if (index > 0) this.lines.push({ id: this.nextId++, spans: [] });
      if (!part) return;
      let last = this.lines[this.lines.length - 1];
      if (!last) {
        last = { id: this.nextId++, spans: [] };
        this.lines.push(last);
      }
      const tail = last.spans[last.spans.length - 1];
      if (tail && tail.tone === tone && !tail.href && !tail.run) tail.text += part;
      else last.spans.push({ text: part, tone });
    });
    this.changed();
  }

  /** Rewrite the most recent line in place (progress readouts). */
  replaceLast(input: LineInput) {
    const last = this.lines[this.lines.length - 1];
    if (!last) return this.print(input);
    // a fresh object, so renderers that cache layout per line see the change
    this.lines[this.lines.length - 1] = { id: this.nextId++, spans: toSpans(input).spans };
    this.changed();
  }

  clear() {
    this.lines = [];
    this.changed();
  }

  setTheme(theme: ThemeKey) {
    this.theme = theme;
    writeStore(THEME_KEY, theme);
    this.changed();
  }

  setMode(mode: ScreenMode) {
    this.mode = mode;
    this.changed();
  }

  setContext(context: ChipContext) {
    this.context = context;
    this.changed();
  }

  // ---------- sessions ----------

  enter(session: Session) {
    this.session = session;
    this.changed();
  }

  leave() {
    this.session = null;
    this.changed();
  }

  // ---------- prompt, chips ----------

  prompt(): Span[] {
    if (this.session) return this.session.prompt();
    const path = this.cwd.length ? `~/${this.cwd.join('/')}` : '~';
    return [t('guest', 'user'), t('@', 'dim'), t('fumblebee', 'user'), t(':', 'dim'), t(path, 'path'), t('$ ', 'dim')];
  }

  /** Is the prompt accepting input right now? */
  get ready() {
    return !this.busy;
  }

  chipProvider: (sh: Shell) => Chip[] = () => [];
  /** Set by the app: leave the terminal for the plain page. */
  openPlain: () => void = () => {};

  chips(): Chip[] {
    if (this.session) return this.session.chips();
    return this.chipProvider(this);
  }

  // ---------- commands ----------

  listCommands(): Command[] {
    return Array.from(new Set(this.commands.values()));
  }

  find(name: string): Command | undefined {
    return this.commands.get(name.toLowerCase());
  }

  /** Run a line as if it had been typed: echo it, dispatch it, keep history. */
  async submit(raw: string, options: { echo?: boolean } = {}) {
    if (this.busy) return;
    const line = raw.replace(/\s+$/, '');
    const echo = options.echo ?? true;
    if (echo) this.print([...this.prompt(), t(line, 'hi')]);
    this.historyCursor = -1;
    if (!line.trim()) return;

    this.busy = true;
    this.changed();
    try {
      if (this.session) {
        await this.session.onLine(line);
      } else {
        this.remember(line);
        await this.dispatch(line.trim());
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'something broke';
      this.print(t(`error: ${message}`, 'error'));
    } finally {
      this.busy = false;
      this.changed();
    }
  }

  /** Run something that prints (the boot sequence) with the prompt held back. */
  async task(work: () => Promise<void>) {
    this.busy = true;
    this.changed();
    try {
      await work();
    } finally {
      this.busy = false;
      this.changed();
    }
  }

  private async dispatch(line: string) {
    const [name, ...args] = line.split(/\s+/);
    const command = this.find(name);
    if (!command) {
      this.context = 'home';
      this.print([t(`fsh: command not found: ${name}`, 'warn')]);
      const guess = this.closest(name);
      if (guess) this.print([t('did you mean ', 'dim'), cmd(guess), t('?', 'dim')]);
      else this.print([t('try ', 'dim'), cmd('help')]);
      return;
    }
    // commands that own a chip context set it themselves; everything else goes home
    this.context = 'home';
    if (command.name !== 'share') this.lastCommand = line;
    await command.run({ sh: this, args, rest: line.slice(name.length).trim() });
  }

  private closest(word: string): string | null {
    const lower = word.toLowerCase();
    let best: string | null = null;
    let bestScore = 3;
    for (const command of this.listCommands()) {
      if (command.hidden) continue;
      const score = editDistance(lower, command.name);
      if (score < bestScore) {
        best = command.name;
        bestScore = score;
      }
    }
    return best;
  }

  /** Ctrl+C / Esc. */
  interrupt() {
    if (this.session) {
      const stay = this.session.onInterrupt?.();
      if (stay) return;
      if (!this.busy) {
        this.print([...this.prompt(), t('^C', 'dim')]);
        this.leave();
      }
      return;
    }
    if (!this.busy) this.print([...this.prompt(), t('^C', 'dim')]);
  }

  // ---------- history ----------

  private remember(line: string) {
    if (this.history[this.history.length - 1] !== line) this.history.push(line);
    if (this.history.length > MAX_HISTORY) this.history.splice(0, this.history.length - MAX_HISTORY);
    writeStore(HISTORY_KEY, JSON.stringify(this.history));
  }

  /** Step through history. Returns the line to show, or null if there is nowhere to go. */
  historyStep(direction: -1 | 1): string | null {
    if (this.session || !this.history.length) return null;
    if (direction === -1) {
      this.historyCursor =
        this.historyCursor === -1 ? this.history.length - 1 : Math.max(0, this.historyCursor - 1);
      return this.history[this.historyCursor];
    }
    if (this.historyCursor === -1) return null;
    this.historyCursor += 1;
    if (this.historyCursor >= this.history.length) {
      this.historyCursor = -1;
      return '';
    }
    return this.history[this.historyCursor];
  }

  // ---------- completion ----------

  /**
   * Tab completion. Returns the new buffer (extended as far as the matches
   * agree) and, when it is still ambiguous, the options to show.
   */
  complete(buffer: string): { value: string; options: string[] } {
    if (this.session) return { value: buffer, options: [] };
    const firstSpace = buffer.search(/\s/);
    if (firstSpace === -1) {
      const names = this.listCommands()
        .filter((command) => !command.hidden)
        .map((command) => command.name)
        .filter((name) => name.startsWith(buffer.toLowerCase()))
        .sort();
      return finishCompletion('', buffer, names, ' ');
    }
    const name = buffer.slice(0, firstSpace);
    const command = this.find(name);
    if (!command?.complete) return { value: buffer, options: [] };
    const lastSpace = buffer.lastIndexOf(' ');
    const head = buffer.slice(0, lastSpace + 1);
    const partial = buffer.slice(lastSpace + 1);
    const matches = command.complete(this, partial).filter((option) => option.startsWith(partial));
    return finishCompletion(head, partial, matches, '');
  }
}

const finishCompletion = (head: string, partial: string, matches: string[], suffix: string) => {
  if (!matches.length) return { value: head + partial, options: [] };
  if (matches.length === 1) {
    const only = matches[0];
    return { value: head + only + (only.endsWith('/') ? '' : suffix), options: [] };
  }
  let prefix = matches[0];
  for (const match of matches) {
    while (!match.startsWith(prefix)) prefix = prefix.slice(0, -1);
  }
  return { value: head + (prefix.length > partial.length ? prefix : partial), options: matches };
};

const editDistance = (a: string, b: string) => {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let previous = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const current = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
      previous = current;
    }
  }
  return row[b.length];
};
