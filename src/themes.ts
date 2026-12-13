import type { ThemeKey, Tone } from './shell/types';

type Rgb = [number, number, number];

export type Monitor = {
  key: ThemeKey;
  name: string;
  blurb: string;
  /** Monochrome tubes draw everything in one phosphor colour; the tube keeps hue. */
  mono: boolean;
  /** Phosphor colour at full drive, linear-ish 0..1. */
  phosphor: Rgb;
  /** Glass colour with the beam off. */
  glass: Rgb;
  /** Text colours as drawn before the shader. For mono tubes only brightness matters. */
  tones: Record<Tone, string>;
  /** CSS colours for the DOM renderer (the phone command deck). */
  css: { bg: string; text: string; dim: string; accent: string; hi: string; user: string; path: string; warn: string; error: string; ok: string; glow: string };
};

const grey = (v: number) => {
  const c = Math.round(v * 255);
  return `rgb(${c},${c},${c})`;
};

const monoTones: Record<Tone, string> = {
  text: grey(0.76),
  dim: grey(0.44),
  accent: grey(1),
  hi: grey(1),
  user: grey(0.9),
  path: grey(0.8),
  warn: grey(0.9),
  error: grey(1),
  ok: grey(0.95),
};

export const MONITORS: Record<ThemeKey, Monitor> = {
  p1: {
    key: 'p1',
    name: 'P1 green phosphor',
    blurb: 'the classic. 1979, lab surplus.',
    mono: true,
    phosphor: [0.25, 1.0, 0.42],
    glass: [0.012, 0.03, 0.018],
    tones: monoTones,
    css: {
      bg: '#020a05', text: '#7ee69b', dim: '#3f8a57', accent: '#c8ffd8', hi: '#e6ffee', user: '#a6f5bd',
      path: '#8eeaa8', warn: '#d5ffb0', error: '#ffffff', ok: '#c8ffd8', glow: 'rgba(80, 255, 140, 0.55)',
    },
  },
  amber: {
    key: 'amber',
    name: 'P3 amber',
    blurb: 'easier on the eyes at 2am. allegedly.',
    mono: true,
    phosphor: [1.0, 0.66, 0.16],
    glass: [0.03, 0.018, 0.006],
    tones: monoTones,
    css: {
      bg: '#0b0601', text: '#f0b452', dim: '#96692a', accent: '#ffe2a8', hi: '#fff1d2', user: '#ffd08a',
      path: '#f7c470', warn: '#ffe9b8', error: '#ffffff', ok: '#ffe2a8', glow: 'rgba(255, 176, 60, 0.55)',
    },
  },
  tube: {
    key: 'tube',
    name: 'colour tube',
    blurb: 'a 90s trinitron somebody left on the kerb.',
    mono: false,
    phosphor: [1, 1, 1],
    glass: [0.016, 0.018, 0.03],
    tones: {
      text: '#c9d3e6',
      dim: '#6f7c96',
      accent: '#5fe0ff',
      hi: '#ffffff',
      user: '#ffd166',
      path: '#7aa8ff',
      warn: '#ffb86b',
      error: '#ff6b81',
      ok: '#7dffb0',
    },
    css: {
      bg: '#05060c', text: '#c9d3e6', dim: '#6f7c96', accent: '#5fe0ff', hi: '#ffffff', user: '#ffd166',
      path: '#7aa8ff', warn: '#ffb86b', error: '#ff6b81', ok: '#7dffb0', glow: 'rgba(120, 190, 255, 0.45)',
    },
  },
};

export const MONITOR_ORDER: ThemeKey[] = ['p1', 'amber', 'tube'];

/** Ink on parchment, used while the bard has the screen. Red channel alone marks rubric ink. */
export const PARCHMENT_TONES: Record<Tone, string> = {
  text: grey(0.82),
  dim: grey(0.5),
  accent: 'rgb(255,0,0)',
  hi: grey(1),
  user: 'rgb(200,0,0)',
  path: grey(0.8),
  warn: grey(0.9),
  error: 'rgb(255,0,0)',
  ok: grey(0.9),
};

export const PARCHMENT_CSS = {
  bg: '#e6d4a8', text: '#3a2a18', dim: '#7d6846', accent: '#8f1d14', hi: '#20140a', user: '#8f1d14',
  path: '#3a2a18', warn: '#5a3a12', error: '#8f1d14', ok: '#3a2a18', glow: 'rgba(0,0,0,0)',
};
