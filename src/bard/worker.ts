/// <reference lib="webworker" />
// Runs the bard off the main thread so the screen keeps animating while he thinks.

import { BardModel } from './model';
import type { BardManifest } from './model';

export type BardRequest =
  | { type: 'load'; base: string }
  | { type: 'say'; text: string; temperature: number; topK: number; maxChars: number }
  | { type: 'stop' }
  | { type: 'reset' };

export type BardEvent =
  | { type: 'progress'; loaded: number; total: number }
  | { type: 'ready'; params: number }
  | { type: 'char'; ch: string }
  | { type: 'done' }
  | { type: 'error'; message: string };

// The model only knows how to continue a play script, so a chat is written as
// one: the visitor's line under one name, then the model writes the next speech.
const YOU = 'ROMEO';
const BOT = 'JULIET';

const scope = self as unknown as DedicatedWorkerGlobalScope;
const post = (event: BardEvent) => scope.postMessage(event);

let model: BardModel | null = null;
let stopRequested = false;
let speaking = false;

const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const load = async (base: string) => {
  const manifest = (await (await fetch(`${base}bard.json`)).json()) as BardManifest;
  const response = await fetch(`${base}bard.bin`);
  if (!response.ok || !response.body) throw new Error(`weights returned ${response.status}`);
  const total = manifest.bytes;
  const bytes = new Uint8Array(total);
  const reader = response.body.getReader();
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes.set(value.subarray(0, Math.max(0, total - loaded)), loaded);
    loaded += value.length;
    post({ type: 'progress', loaded: Math.min(loaded, total), total });
  }
  if (loaded !== total) throw new Error('weights arrived incomplete');
  model = new BardModel(manifest, bytes.buffer);
  post({ type: 'ready', params: model.paramCount });
};

const say = async (text: string, temperature: number, topK: number, maxChars: number) => {
  if (!model || speaking) return;
  speaking = true;
  stopRequested = false;
  let logits = model.feed(model.encode(`${YOU}:\n${text}\n\n${BOT}:\n`));
  let reply = '';
  while (reply.length < maxChars && !reply.endsWith('\n\n') && !stopRequested) {
    const id = model.sample(logits, temperature, topK);
    const ch = model.chars[id];
    reply += ch;
    logits = model.step(id);
    post({ type: 'char', ch });
    await pause(); // lets a stop message in, and paces the typing
  }
  // close the speech in the script too, so the next turn starts cleanly
  if (!reply.endsWith('\n\n')) model.feed(model.encode('\n\n'));
  speaking = false;
  post({ type: 'done' });
};

scope.onmessage = (message: MessageEvent<BardRequest>) => {
  const request = message.data;
  if (request.type === 'stop') {
    stopRequested = true;
    return;
  }
  if (request.type === 'reset') {
    model?.reset();
    return;
  }
  const task =
    request.type === 'load'
      ? load(request.base)
      : say(request.text, request.temperature, request.topK, request.maxChars);
  task.catch((error: unknown) => {
    speaking = false;
    post({ type: 'error', message: error instanceof Error ? error.message : 'the bard fell over' });
  });
};
