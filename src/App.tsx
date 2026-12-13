import { lazy, Suspense, useCallback, useEffect, useState } from 'react';

import { CrtScreen } from './crt/CrtScreen';
import { Tube } from './crt/gl';
import { CommandDeck } from './deck/CommandDeck';
import { boot, chipsFor, commands } from './shell/commands';
import { Shell } from './shell/shell';

// the plain page is rarely opened, so it (and its icon set) loads on demand
const AllContentView = lazy(() =>
  import('./components/AllContentView').then((module) => ({ default: module.AllContentView })),
);

const shell = new Shell(commands);
shell.chipProvider = chipsFor;
let booted = false;

// Links may run a command on arrival (fumblebee.site/#bard), but never one that posts for the visitor.
const NO_DEEP_LINK = new Set(['wall', 'sign']);

const deepLink = () => {
  let command = '';
  try {
    command = decodeURIComponent(window.location.hash.slice(1)).trim();
  } catch {
    command = '';
  }
  if (!command || command.length > 120) return null;
  return NO_DEEP_LINK.has(command.split(/\s+/)[0].toLowerCase()) ? null : command;
};

/** The picture tube needs WebGL2, a real keyboard and some room. Everything else gets the deck. */
const pickInterface = (): 'crt' | 'deck' => {
  const forced = new URLSearchParams(window.location.search).get('ui');
  if (forced === 'deck') return 'deck';
  if (forced === 'crt' && Tube.supported()) return 'crt';
  const touchFirst = window.matchMedia('(pointer: coarse)').matches;
  return !touchFirst && window.innerWidth >= 760 && Tube.supported() ? 'crt' : 'deck';
};

function App() {
  const [ui, setUi] = useState(pickInterface);
  const useDeck = useCallback(() => setUi('deck'), []);
  const [plain, setPlain] = useState(() => window.location.hash === '#plain');

  useEffect(() => {
    shell.openPlain = () => setPlain(true);
    const onHash = () => {
      if (window.location.hash === '#plain') return setPlain(true);
      const command = deepLink();
      if (command && shell.ready) void shell.submit(command);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    if (booted) return;
    booted = true;
    void shell
      .task(async () => {
        // let the tube warm up before the first line appears
        if (!shell.reducedMotion) await new Promise((resolve) => setTimeout(resolve, ui === 'crt' ? 950 : 500));
        await boot(shell);
      })
      .then(() => {
        const command = deepLink();
        if (command && command !== 'plain') void shell.submit(command);
      });
  }, [ui]);

  if (plain) {
    return (
      <Suspense fallback={null}>
        <AllContentView
          onReturnToTerminal={() => {
            if (window.location.hash === '#plain') window.history.replaceState(null, '', window.location.pathname);
            setPlain(false);
          }}
        />
      </Suspense>
    );
  }

  return ui === 'crt' ? <CrtScreen shell={shell} onFail={useDeck} /> : <CommandDeck shell={shell} />;
}

export default App;
