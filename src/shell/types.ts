export type Tone =
  | 'text'
  | 'dim'
  | 'accent'
  | 'hi'
  | 'user'
  | 'path'
  | 'warn'
  | 'error'
  | 'ok';

/** A run of text. `href` opens a link; `run` executes a command when clicked or tapped. */
export type Span = {
  text: string;
  tone?: Tone;
  href?: string;
  run?: string;
};

export type Line = {
  id: number;
  spans: Span[];
  /** Preformatted (ASCII art, tables): keep monospace, never re-wrap. */
  pre?: boolean;
};

export type LineInput = string | Span | (string | Span)[] | { pre: string; tone?: Tone };

/** A tappable suggestion in the mobile command deck. */
export type Chip = {
  label: string;
  /** Command to run when tapped. */
  run: string;
  /** Send Ctrl+C instead of running anything (works while a command is busy). */
  interrupt?: boolean;
  kind?: 'primary' | 'plain' | 'quiet';
};

export type ThemeKey = 'p1' | 'amber' | 'tube';
export type ScreenMode = 'crt' | 'parchment';

/** One-off visual events the renderers react to. */
export type Fx =
  | { type: 'power'; on: boolean }
  | { type: 'jolt' }
  | { type: 'melt' }
  | { type: 'bell' };

/**
 * An interactive program that has taken over the prompt (the bard, vim, the
 * guestbook form, the word game). While one is active every line goes to it.
 */
export type Session = {
  name: string;
  prompt: () => Span[];
  onLine: (line: string) => Promise<void> | void;
  chips: () => Chip[];
  /** Ctrl+C / Esc. Return true to stay in the session (it only stopped something). */
  onInterrupt?: () => boolean | void;
  /** The session wants free typing, so mobile keeps the text field open. */
  freeText?: boolean;
  placeholder?: string;
};

export type CommandContext = {
  sh: import('./shell').Shell;
  args: string[];
  /** Everything after the command name, untouched. */
  rest: string;
};

export type Command = {
  name: string;
  aliases?: string[];
  summary: string;
  usage?: string;
  /** Longer description for `man`. */
  man?: string[];
  group?: 'about' | 'files' | 'social' | 'toys' | 'system';
  hidden?: boolean;
  run: (ctx: CommandContext) => Promise<void> | void;
  /** Completions for the argument being typed. */
  complete?: (sh: import('./shell').Shell, partial: string) => string[];
};
