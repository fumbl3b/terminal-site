import type { BardEvent, BardRequest } from './worker';

type Handlers = {
  progress?: (loaded: number, total: number) => void;
  char?: (ch: string) => void;
  settle?: (error?: Error) => void;
};

/** Main-thread handle on the bard worker. The worker and weights load on first use. */
class BardClient {
  private worker: Worker | null = null;
  private handlers: Handlers = {};
  private loading: Promise<number> | null = null;
  params = 0;

  private send(request: BardRequest) {
    this.worker?.postMessage(request);
  }

  private start() {
    const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (message: MessageEvent<BardEvent>) => {
      const event = message.data;
      if (event.type === 'progress') this.handlers.progress?.(event.loaded, event.total);
      else if (event.type === 'char') this.handlers.char?.(event.ch);
      else if (event.type === 'ready') {
        this.params = event.params;
        this.handlers.settle?.();
      } else if (event.type === 'done') this.handlers.settle?.();
      else this.handlers.settle?.(new Error(event.message));
    };
    worker.onerror = () => this.handlers.settle?.(new Error('the bard could not start'));
    this.worker = worker;
  }

  /** Fetch the weights (once). Resolves with the parameter count. */
  load(onProgress?: (loaded: number, total: number) => void): Promise<number> {
    if (this.loading) return this.loading;
    this.loading = new Promise<number>((resolve, reject) => {
      this.start();
      this.handlers = {
        progress: onProgress,
        settle: (error) => {
          this.handlers = {};
          if (error) {
            this.loading = null;
            this.worker?.terminate();
            this.worker = null;
            reject(error);
          } else {
            resolve(this.params);
          }
        },
      };
      this.send({ type: 'load', base: `${import.meta.env.BASE_URL}bard/` });
    });
    return this.loading;
  }

  /** Speak a line to the bard; his reply streams back one character at a time. */
  say(text: string, onChar: (ch: string) => void): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      this.handlers = {
        char: onChar,
        settle: (error) => {
          this.handlers = {};
          if (error) reject(error);
          else resolve();
        },
      };
      this.send({ type: 'say', text, temperature: 0.7, topK: 8, maxChars: 400 });
    });
  }

  stop() {
    this.send({ type: 'stop' });
  }

  /** Forget the conversation so far. */
  reset() {
    this.send({ type: 'reset' });
  }
}

export const bard = new BardClient();
