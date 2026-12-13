import { bard } from '../bard/client';
import { experiences, focus, profile, projects as curated, resumeAsset } from '../data/portfolio';
import { MONITOR_ORDER, MONITORS } from '../themes';
import {
  commits,
  completePath,
  inline,
  logNames,
  logTitle,
  nowLines,
  relativeTime,
  repos,
  resolvePath,
  ROOT,
} from './fs';
import { fetchEntries, postEntry } from './guestbook';
import { cmd, link, store, t } from './shell';
import type { Shell } from './shell';
import type { Chip, Command, LineInput, Span, ThemeKey } from './types';

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const HANDLE_KEY = 'fb.handle';
const VISIT_KEY = 'fb.lastVisit';
const SITE = 'https://fumblebee.site';

// ---------- boot ----------

export const boot = async (sh: Shell) => {
  const last = store.read(VISIT_KEY);
  store.write(VISIT_KEY, new Date().toISOString());
  const lines: LineInput[] = [
    [t('fumbleOS 3.1', 'hi'), t('  tty1  philadelphia', 'dim')],
    t(last ? `last login: ${relativeTime(last)}, from this browser` : 'last login: never. welcome.', 'dim'),
    '',
    [t('harry winkler', 'hi'), ' · software engineer'],
    [
      t('try ', 'dim'),
      cmd('about'),
      t(' · ', 'dim'),
      cmd('projects'),
      t(' · ', 'dim'),
      cmd('bard'),
      t(' · ', 'dim'),
      cmd('now'),
      t(' · or ', 'dim'),
      cmd('help'),
    ],
    '',
  ];
  await sh.say(lines, 70);
};

// ---------- the bard ----------

const PORTRAIT = String.raw`         _.-------._
       .'           '.
      /               \
    ,|                 |,
   {{|   ___     ___   |}}
   {{|   <o>     <o>   |}}
   {{|        |        |}}
   {{|       ._.       |}}
    {|    ,~~~~~~~,    |}
     \    '-.___.-'    /
      \     \:::/     /
       '.    ':'    .'
    .-~~~'-._____.-'~~~-.
  {~{~{~{~{~~{_}~~}~}~}~}~}
   '~{~{~{~{~~~~~}~}~}~}~'`;

const BARD_OPENERS = [
  'Good morrow!',
  'What news from court?',
  'Speak to me of love.',
  'Who art thou?',
  'To be, or not to be?',
];

const startBard = async (sh: Shell) => {
  await sh.say(
    [
      t('GLOBE SOFTWORKS BIOS v15.99', 'hi'),
      '',
      'MEMORY CHECK ............ 640K OK',
      'QUILL DRIVER ............ OK',
      'INKWELL ................. FULL',
    ],
    130,
  );
  sh.print('LOADING BARD.BIN ...');
  let params = 0;
  try {
    params = await bard.load((loaded, total) => {
      const pct = Math.round((loaded / total) * 100);
      const bar = '█'.repeat(Math.round(pct / 5)).padEnd(20, '░');
      sh.replaceLast(`LOADING BARD.BIN ... ${bar} ${String(pct).padStart(3)}%`);
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unknown';
    sh.print(t(`  THE BARD IS INDISPOSED (${message})`, 'error'));
    return;
  }
  await sh.say([`  ${params.toLocaleString('en-US')} PARAMETERS OK`, '', t('SUMMONING THE BARD ...', 'hi')], 160);
  sh.setMode('parchment');
  await sleep(sh.reducedMotion ? 0 : 1500);
  sh.clear();
  sh.print({ pre: PORTRAIT });
  await sh.say(
    [
      '',
      t('Y E   O L D E   B A R D', 'accent'),
      '',
      'Speak, friend, and the Bard shall answer.',
      t('(He knoweth only Shakespeare, and understandeth little.)', 'dim'),
      [t('A tiny GPT, trained from scratch, running in thy browser. ', 'dim'), cmd('exit'), t(' to leave.', 'dim')],
      '',
    ],
    90,
  );

  let speaking = false;
  const leave = () => {
    bard.reset();
    sh.print(t('Exeunt.', 'accent'));
    sh.print('');
    sh.leave();
    sh.setMode('crt');
  };

  sh.enter({
    name: 'bard',
    freeText: true,
    placeholder: 'speak to the bard…',
    prompt: () => [t('THOU> ', 'user')],
    chips: (): Chip[] =>
      speaking
        ? [{ label: 'cut him short', run: '', interrupt: true, kind: 'primary' }]
        : [
            ...BARD_OPENERS.map((line): Chip => ({ label: line, run: line })),
            { label: 'exeunt', run: 'exit', kind: 'quiet' },
          ],
    onInterrupt: () => {
      if (speaking) bard.stop();
      else leave();
      return true;
    },
    onLine: async (line) => {
      if (/^(exit|quit|leave|farewell|adieu|:q)$/i.test(line.trim())) {
        leave();
        return;
      }
      speaking = true;
      sh.print([t('BARD> ', 'accent')]);
      // hold newlines back until more text arrives, so the speech never ends on blank lines
      let pending = '';
      try {
        await bard.say(line, (ch) => {
          if (ch === '\n') {
            pending += ch;
            return;
          }
          if (pending) {
            sh.append(pending.length > 1 ? '\n\n      ' : '\n      ');
            pending = '';
          }
          sh.append(ch);
        });
      } finally {
        speaking = false;
      }
      sh.print('');
    },
  });
};

// ---------- guestbook ----------

const askThenPost = (sh: Shell, message: string | null) => {
  let name = store.read(HANDLE_KEY) ?? '';
  let text = message;
  const post = async () => {
    sh.leave();
    sh.setContext('guestbook');
    try {
      await postEntry(name, text ?? '');
      sh.print(t('signed. thanks for stopping by.', 'ok'));
    } catch (error) {
      sh.print(t(`could not sign: ${error instanceof Error ? error.message : 'unknown error'}`, 'error'));
    }
    sh.print('');
  };
  if (name && text) return post();
  if (!name) sh.print(t('who is this? (a name, a handle, anything)', 'dim'));
  else sh.print(t(`signing as ${name}. what do you want to say?`, 'dim'));
  sh.enter({
    name: 'sign',
    freeText: true,
    get placeholder() {
      return name ? 'your message…' : 'your name…';
    },
    prompt: () => [t(name ? 'message> ' : 'name> ', 'user')],
    chips: () => [{ label: 'cancel', run: '', interrupt: true, kind: 'quiet' }],
    onLine: async (line) => {
      const value = line.trim().slice(0, name ? 280 : 40);
      if (!value) return;
      if (!name) {
        name = value;
        store.write(HANDLE_KEY, name);
        if (text) return post();
        sh.print(t(`hi ${name}. what do you want to say?`, 'dim'));
        return;
      }
      text = value;
      return post();
    },
  });
};

const showGuestbook = async (sh: Shell) => {
  sh.setContext('guestbook');
  sh.print(t('dialing the guestbook...', 'dim'));
  try {
    const entries = await fetchEntries(20);
    if (!entries.length) {
      sh.replaceLast('the guestbook is empty. be the first.');
    } else {
      sh.replaceLast(t(`${entries.length} recent entries`, 'dim'));
      const lines: LineInput[] = [];
      entries.forEach((entry) => {
        lines.push('', [t(entry.name, 'hi'), t(entry.date ? `  ${entry.date.slice(0, 10)}` : '', 'dim')], `  ${entry.message}`);
      });
      await sh.say(lines, 20);
    }
  } catch (error) {
    sh.replaceLast(t(`${error instanceof Error ? error.message : 'something went wrong'}. try again in a bit.`, 'warn'));
  }
  sh.print('');
  sh.print([t('leave a note with ', 'dim'), cmd('sign'), t(', or shout with ', 'dim'), cmd('wall <message>', 'wall')]);
};

// ---------- word game ----------

const WORDS = ['KOTLIN', 'PYTHON', 'SHADER', 'TENSOR', 'COMMIT', 'SONNET', 'CURSOR', 'KERNEL', 'BUFFER', 'PHILLY'];

const startGame = (sh: Shell) => {
  const word = WORDS[Math.floor(Math.random() * WORDS.length)];
  let attempts = 0;
  const max = 6;
  sh.print(`i'm thinking of a ${word.length}-letter word. ${max} guesses.`);
  sh.print(t('[A] right spot   (A) wrong spot    A  not in the word', 'dim'));
  sh.enter({
    name: 'game',
    freeText: true,
    placeholder: `${word.length} letters…`,
    prompt: () => [t(`guess ${attempts + 1}/${max}> `, 'user')],
    chips: () => [{ label: 'give up', run: '', interrupt: true, kind: 'quiet' }],
    onInterrupt: () => {
      sh.print(t(`it was ${word}.`, 'dim'));
      sh.leave();
      return true;
    },
    onLine: (line) => {
      const guess = line.trim().toUpperCase();
      if (guess.length !== word.length || /[^A-Z]/.test(guess)) {
        sh.print(t(`${word.length} letters, a to z.`, 'warn'));
        return;
      }
      attempts += 1;
      const spans: Span[] = [t('  ')];
      Array.from(guess).forEach((letter, i) => {
        if (letter === word[i]) spans.push(t(`[${letter}]`, 'hi'));
        else if (word.includes(letter)) spans.push(t(`(${letter})`, 'text'));
        else spans.push(t(` ${letter} `, 'dim'));
      });
      sh.print(spans);
      if (guess === word) {
        sh.print(t(`got it in ${attempts}.`, 'ok'));
        sh.leave();
      } else if (attempts >= max) {
        sh.print(t(`out of guesses. it was ${word}.`, 'warn'));
        sh.leave();
      }
    },
  });
};

// ---------- vim ----------

const startVim = (sh: Shell, file: string) => {
  let tries = 0;
  const replies = [
    'E37: No write since last change (add ! to override)',
    'E492: Not an editor command. (it is. i just do not feel like it.)',
    "E45: 'readonly' option is set (add ! to override) (it will not help)",
    'E999: have you tried turning the monitor off',
  ];
  sh.clear();
  sh.print({ pre: ['i have been in here since 2019.', '', ...Array.from({ length: 9 }, () => '~')].join('\n') });
  sh.print(t(`"${file || '[No Name]'}" [readonly] 1L, 31B`, 'dim'));
  const quit = () => {
    sh.leave();
    sh.clear();
    sh.print(t('you made it out. most people just close the tab.', 'ok'));
    sh.print('');
  };
  sh.enter({
    name: 'vim',
    freeText: true,
    placeholder: ':q',
    prompt: () => [t(':', 'hi')],
    chips: () => [
      { label: ':q', run: 'q' },
      { label: ':q!', run: 'q!' },
      { label: ':wq', run: 'wq' },
      { label: 'ZZ', run: 'ZZ' },
      { label: 'pull the plug', run: '', interrupt: true, kind: 'quiet' },
    ],
    onInterrupt: () => {
      quit();
      return true;
    },
    onLine: () => {
      tries += 1;
      if (tries > replies.length) {
        sh.print(t('hint: ctrl+c. it is always ctrl+c.', 'dim'));
        return;
      }
      sh.print(t(replies[tries - 1], 'warn'));
    },
  });
};

// ---------- helpers ----------

const section = (title: string): LineInput => t(title, 'hi');

const printFile = async (sh: Shell, path: string) => {
  const found = resolvePath(sh.cwd, path);
  if (!found) return sh.print(t(`cat: ${path}: no such file or directory`, 'warn'));
  if (found.node.type === 'dir') return sh.print(t(`cat: ${path}: is a directory. try ls.`, 'warn'));
  if (found.segments[0] === 'projects') sh.setContext('projects');
  if (found.segments[0] === 'logs') sh.setContext('logs');
  await sh.say([...found.node.render(sh), '']);
};

const projectList = (): LineInput[] => {
  const lines: LineInput[] = [];
  const projectsDir = ROOT.children.projects;
  if (projectsDir.type !== 'dir') return lines;
  const names = Object.keys(projectsDir.children);
  for (const file of names) {
    const name = file.replace(/\.md$/, '');
    const repo = repos.find((r) => r.name === name);
    const meta = repo ? [repo.language.toLowerCase(), relativeTime(repo.pushedAt)].filter(Boolean).join(' · ') : 'closed source';
    lines.push([cmd(name, `cat projects/${file}`), t(`  ${meta}`, 'dim')]);
    const blurb = repo?.description ?? curated.find((p) => p.name.toLowerCase() === name)?.headline;
    if (blurb) lines.push(t(`  ${blurb}`, 'text'));
  }
  return lines;
};

// ---------- commands ----------

export const commands: Command[] = [
  {
    name: 'help',
    aliases: ['?', 'commands'],
    group: 'system',
    summary: 'this list',
    run: async ({ sh }) => {
      sh.setContext('help');
      const groups: [string, Command['group']][] = [
        ['about me', 'about'],
        ['files', 'files'],
        ['people', 'social'],
        ['toys', 'toys'],
        ['system', 'system'],
      ];
      const lines: LineInput[] = [];
      for (const [title, group] of groups) {
        lines.push(section(title));
        sh.listCommands()
          .filter((command) => command.group === group && !command.hidden)
          .forEach((command) => {
            const usage = command.usage ?? command.name;
            lines.push([t('  '), cmd(usage, command.usage ? command.name : usage), t(' '.repeat(Math.max(2, 20 - usage.length))), t(command.summary, 'dim')]);
          });
        lines.push('');
      }
      lines.push(t('tab completes. ↑ recalls. some things are not listed.', 'dim'));
      await sh.say(lines, 12);
    },
  },
  {
    name: 'about',
    group: 'about',
    summary: 'who this is',
    run: async ({ sh }) => {
      await sh.say([...profile.about.flatMap((p, i) => (i ? ['', inline(p, sh)] : [inline(p, sh)])), ''], 60);
    },
  },
  {
    name: 'now',
    group: 'about',
    summary: 'what i am doing lately',
    run: async ({ sh }) => {
      await sh.say([...nowLines(sh), ''], 40);
    },
  },
  {
    name: 'projects',
    group: 'about',
    summary: 'things i have built',
    man: ['Lists everything in ~/projects. The list is generated from GitHub when the site is built, so it is as current as the last deploy.'],
    run: async ({ sh }) => {
      sh.setContext('projects');
      await sh.say([...projectList(), '', t('pick one, or: cat projects/<name>', 'dim'), '']);
    },
  },
  {
    name: 'experience',
    aliases: ['work', 'jobs'],
    group: 'about',
    summary: 'where i have worked',
    run: async ({ sh }) => {
      // a timeline: one column per year, a block for every year spent there
      const thisYear = new Date().getFullYear();
      const first = Math.min(...experiences.map((job) => job.from));
      const years = Array.from({ length: thisYear - first + 1 }, (_, i) => first + i);
      const nameWidth = Math.max(...experiences.map((job) => job.company.length)) + 2;
      const rows = experiences.map((job) => {
        const span = `${job.from}–${job.to ?? 'now '}`;
        const bar = years.map((year) => (year >= job.from && year <= (job.to ?? thisYear) ? '█' : '·')).join('');
        return `${span}  ${job.company.toLowerCase().padEnd(nameWidth)}${bar}`;
      });
      const axis = `${' '.repeat(11 + nameWidth)}${String(first).padEnd(years.length - 3)}now`;
      await sh.say([{ pre: [...rows, axis].join('\n') }, '', t('the first six years were coffee. the details are on linkedin.', 'dim'), '']);
    },
  },
  {
    name: 'skills',
    aliases: ['focus', 'stack'],
    group: 'about',
    summary: 'what i actually work on',
    run: async ({ sh }) => {
      const lines: LineInput[] = [];
      focus.forEach((area) => lines.push(t(area.title.toLowerCase(), 'hi'), `  ${area.text.toLowerCase()}`, ''));
      await sh.say(lines, 40);
    },
  },
  {
    name: 'contact',
    aliases: ['email'],
    group: 'about',
    summary: 'how to reach me',
    run: async ({ sh }) => {
      await printFile(sh, '~/contact.txt');
    },
  },
  {
    name: 'resume',
    aliases: ['cv'],
    group: 'about',
    summary: 'the pdf',
    run: ({ sh }) => {
      sh.print([t('résumé  ', 'dim'), link('open the pdf', resumeAsset.file)]);
      sh.print('');
    },
  },
  {
    name: 'ls',
    aliases: ['dir', 'll'],
    group: 'files',
    usage: 'ls [path]',
    summary: 'look around',
    complete: (sh, partial) => completePath(sh.cwd, partial),
    run: ({ sh, args }) => {
      const showHidden = args.some((arg) => /^-.*a/.test(arg));
      const target = args.find((arg) => !arg.startsWith('-')) ?? '.';
      const found = resolvePath(sh.cwd, target);
      if (!found) return sh.print(t(`ls: ${target}: no such file or directory`, 'warn'));
      const base = found.segments.length ? `~/${found.segments.join('/')}` : '~';
      if (found.node.type === 'file') return sh.print(cmd(target, `cat ${base}`));
      if (found.segments[0] === 'projects') sh.setContext('projects');
      if (found.segments[0] === 'logs') sh.setContext('logs');
      const spans: Span[] = [];
      Object.entries(found.node.children)
        .filter(([, node]) => showHidden || !node.hidden)
        .sort(([a, an], [b, bn]) => Number(bn.type === 'dir') - Number(an.type === 'dir') || a.localeCompare(b))
        .forEach(([name, node]) => {
          if (spans.length) spans.push(t('   '));
          if (node.type === 'dir') spans.push({ text: `${name}/`, tone: 'path', run: `ls ${base}/${name}` });
          else spans.push({ text: name, tone: 'text', run: `cat ${base}/${name}` });
        });
      sh.print(spans.length ? spans : t('(empty)', 'dim'));
      sh.print('');
    },
  },
  {
    name: 'cat',
    aliases: ['less', 'more', 'open'],
    group: 'files',
    usage: 'cat <file>',
    summary: 'read a file',
    complete: (sh, partial) => completePath(sh.cwd, partial),
    run: async ({ sh, args }) => {
      if (!args.length) return sh.print(t('usage: cat <file>', 'dim'));
      await printFile(sh, args[0]);
    },
  },
  {
    name: 'cd',
    group: 'files',
    usage: 'cd <dir>',
    summary: 'go somewhere',
    complete: (sh, partial) => completePath(sh.cwd, partial, 'dir'),
    run: ({ sh, args }) => {
      const target = args[0] ?? '~';
      const found = resolvePath(sh.cwd, target);
      if (!found) return sh.print(t(`cd: ${target}: no such directory`, 'warn'));
      if (found.node.type !== 'dir') return sh.print(t(`cd: ${target}: not a directory`, 'warn'));
      sh.cwd = found.segments;
      if (found.segments[0] === 'projects') sh.setContext('projects');
      if (found.segments[0] === 'logs') sh.setContext('logs');
    },
  },
  { name: 'pwd', group: 'files', hidden: true, summary: 'where am i', run: ({ sh }) => sh.print(`/home/guest${sh.cwd.length ? `/${sh.cwd.join('/')}` : ''}`) },
  {
    name: 'logs',
    aliases: ['blog', 'log'],
    group: 'files',
    summary: 'notes, newest first',
    run: async ({ sh }) => {
      sh.setContext('logs');
      const names = logNames();
      if (!names.length) return sh.print(t('nothing written yet.', 'dim'));
      await sh.say([
        ...names.map((name): LineInput => [t(`${name.replace(/\.md$/, '')}  `, 'dim'), cmd(logTitle(name), `cat logs/${name}`)]),
        '',
      ]);
    },
  },
  {
    name: 'git',
    group: 'files',
    usage: 'git log',
    summary: 'my recent commits, for real',
    man: ['git log prints recent commits from my public GitHub repositories, captured when the site was built. Other subcommands respond about as helpfully as git usually does.'],
    complete: () => ['log', 'status', 'blame', 'push'],
    run: async ({ sh, args }) => {
      const sub = args[0] ?? '';
      if (sub === 'log') {
        if (!commits.length) return sh.print(t('no commits in the snapshot.', 'dim'));
        await sh.say(
          [
            ...commits.slice(0, 16).map((commit): LineInput => [
              t(commit.sha, 'accent'),
              t(` ${commit.repo} `, 'path'),
              commit.message,
              t(`  ${relativeTime(commit.date)}`, 'dim'),
            ]),
            '',
          ],
          18,
        );
      } else if (sub === 'status') {
        sh.print('On branch main');
        sh.print('nothing to commit, working tree haunted');
      } else if (sub === 'blame') {
        sh.print("harry. it's always harry.");
      } else if (sub === 'push') {
        sh.print(t('remote: permission denied (it is my website)', 'warn'));
      } else {
        sh.print([t('usage: ', 'dim'), cmd('git log')]);
      }
    },
  },
  {
    name: 'bard',
    aliases: ['shakespeare', 'bardlet'],
    group: 'toys',
    summary: 'talk to a tiny shakespeare gpt',
    man: [
      'Loads bardlet, a 4.8 million parameter GPT written and trained from scratch on a laptop, and runs it in your browser. About 5 MB of weights, no server.',
      'It only knows how to continue a play, so your line is written into a hidden script as one character and the model writes the next speech. Ctrl+C cuts a speech short; exit leaves.',
    ],
    run: ({ sh }) => startBard(sh),
  },
  { name: 'game', aliases: ['wordle'], group: 'toys', summary: 'guess a word', run: ({ sh }) => startGame(sh) },
  {
    name: 'theme',
    aliases: ['monitor'],
    group: 'toys',
    usage: 'theme [name]',
    summary: 'swap the monitor',
    complete: () => [...MONITOR_ORDER, 'next'],
    run: ({ sh, args }) => {
      const want = (args[0] ?? '').toLowerCase();
      const next = want === 'next' ? MONITOR_ORDER[(MONITOR_ORDER.indexOf(sh.theme) + 1) % MONITOR_ORDER.length] : (want as ThemeKey);
      if (!want) {
        MONITOR_ORDER.forEach((key) => {
          const monitor = MONITORS[key];
          sh.print([t(key === sh.theme ? '● ' : '○ ', 'dim'), cmd(key.padEnd(6), `theme ${key}`), t(` ${monitor.name}. `, 'text'), t(monitor.blurb, 'dim')]);
        });
        sh.print('');
        return;
      }
      if (!(next in MONITORS)) return sh.print(t(`no monitor called ${want}. try: ${MONITOR_ORDER.join(', ')}`, 'warn'));
      sh.fx({ type: 'jolt' });
      sh.setTheme(next);
      sh.print(t(`${MONITORS[next].name}. ${MONITORS[next].blurb}`, 'dim'));
    },
  },
  {
    name: 'guestbook',
    aliases: ['gb'],
    group: 'social',
    summary: 'read what visitors left',
    run: ({ sh }) => showGuestbook(sh),
  },
  {
    name: 'sign',
    group: 'social',
    summary: 'sign the guestbook',
    run: ({ sh }) => {
      askThenPost(sh, null);
    },
  },
  {
    name: 'wall',
    group: 'social',
    usage: 'wall <message>',
    summary: 'leave a one-liner for the next visitor',
    man: ['Posts a one-line message to the guestbook under your name. It asks for a name the first time and remembers it in this browser.'],
    run: ({ sh, rest }) => {
      if (!rest) return sh.print(t('usage: wall <message>', 'dim'));
      return askThenPost(sh, rest.slice(0, 280));
    },
  },
  {
    name: 'who',
    aliases: ['w'],
    group: 'social',
    summary: 'who has been here',
    run: async ({ sh }) => {
      sh.setContext('guestbook');
      const me = store.read(HANDLE_KEY) ?? 'guest';
      sh.print([t(me.padEnd(16), 'hi'), t('tty1   now   (you)', 'dim')]);
      try {
        const seen = new Set<string>();
        const entries = (await fetchEntries(40)).filter((entry) => !seen.has(entry.name) && seen.add(entry.name));
        entries.slice(0, 12).forEach((entry, i) => {
          sh.print([t(entry.name.slice(0, 15).padEnd(16), 'text'), t(`pts/${i}  ${entry.date.slice(0, 10)}`, 'dim')]);
        });
      } catch {
        sh.print(t('(the guestbook server is not answering, so that is everyone i know about)', 'dim'));
      }
      sh.print('');
    },
  },
  {
    name: 'man',
    group: 'system',
    usage: 'man <command>',
    summary: 'the manual',
    complete: (sh) => sh.listCommands().filter((c) => !c.hidden).map((c) => c.name),
    run: async ({ sh, args }) => {
      if (!args.length) return sh.print('what manual page do you want?');
      const command = sh.find(args[0]);
      if (!command) return sh.print(t(`no manual entry for ${args[0]}`, 'warn'));
      await sh.say([
        section('NAME'),
        `    ${command.name} - ${command.summary}`,
        '',
        section('SYNOPSIS'),
        `    ${command.usage ?? command.name}`,
        '',
        ...(command.man ? [section('DESCRIPTION'), ...command.man.flatMap((p): LineInput[] => [`    ${p}`, ''])] : []),
        ...(command.aliases?.length ? [section('ALSO KNOWN AS'), `    ${command.aliases.join(', ')}`, ''] : []),
      ]);
    },
  },
  {
    name: 'share',
    group: 'system',
    summary: 'link to the last thing you ran',
    man: ['Prints a link that opens the site and runs your previous command, e.g. fumblebee.site/#bard.'],
    run: async ({ sh }) => {
      const url = sh.lastCommand ? `${SITE}/#${encodeURIComponent(sh.lastCommand)}` : SITE;
      let copied = false;
      try {
        await navigator.clipboard.writeText(url);
        copied = true;
      } catch {
        copied = false;
      }
      sh.print([link(url.replace('https://', ''), url), t(copied ? '  (copied)' : '', 'dim')]);
    },
  },
  {
    name: 'plain',
    aliases: ['just-show-me-everything', 'gui'],
    group: 'system',
    summary: 'the normal, non-terminal page',
    run: ({ sh }) => sh.openPlain(),
  },
  { name: 'clear', aliases: ['cls'], group: 'system', summary: 'wipe the screen', run: ({ sh }) => sh.clear() },
  {
    name: 'history',
    group: 'system',
    hidden: true,
    summary: 'what you typed',
    run: ({ sh }) => sh.history.slice(-20).forEach((line, i) => sh.print([t(`${String(i + 1).padStart(3)}  `, 'dim'), cmd(line)])),
  },
  {
    name: 'neofetch',
    aliases: ['fetch', 'uname'],
    group: 'system',
    summary: 'system info',
    run: ({ sh }) => {
      const up = Math.max(1, Math.round((Date.now() - sh.bootedAt) / 1000));
      const info = [
        'guest@fumblebee',
        '---------------',
        'os      fumbleOS 3.1',
        `screen  ${MONITORS[sh.theme].name}`,
        `uptime  ${up < 90 ? `${up}s` : `${Math.round(up / 60)}m`}`,
        `disk    ${projectList().filter((line) => Array.isArray(line)).length} projects, ${commits.length} commits`,
        'cpu     one tiny shakespeare gpt',
      ];
      const art = ['    __      ', ' __/  \\__   ', '/  \\__/  \\  ', '\\__/  \\__/  ', '/  \\__/  \\  ', '\\__/  \\__/  ', '   \\__/     '];
      sh.print({ pre: art.map((row, i) => `${row}  ${info[i] ?? ''}`).join('\n') });
      sh.print('');
    },
  },
  { name: 'date', hidden: true, summary: 'the time', run: ({ sh }) => sh.print(new Date().toString()) },
  { name: 'echo', hidden: true, summary: 'say it back', run: ({ sh, rest }) => sh.print(rest) },
  {
    name: 'whoami',
    hidden: true,
    summary: 'you',
    run: ({ sh }) => sh.print(`${store.read(HANDLE_KEY) ?? 'guest'}. (harry is the other one.)`),
  },

  // ---------- not listed ----------
  {
    name: 'sudo',
    hidden: true,
    summary: 'no',
    run: ({ sh }) => {
      sh.fx({ type: 'jolt' });
      sh.print(t('guest is not in the sudoers file. this incident will be reported.', 'warn'));
      sh.print(t('(to nobody. i live alone in here.)', 'dim'));
    },
  },
  {
    name: 'vim',
    aliases: ['vi', 'nvim', 'nano', 'emacs'],
    hidden: true,
    summary: 'a place you can check into',
    run: ({ sh, args }) => startVim(sh, args[0] ?? ''),
  },
  {
    name: 'ssh',
    hidden: true,
    summary: 'go elsewhere',
    run: async ({ sh, args }) => {
      const host = args[0] ?? 'somewhere';
      sh.print(`connecting to ${host}...`);
      await sleep(900);
      sh.print(t(`ssh: connection to ${host} closed by remote host. (they saw you coming.)`, 'warn'));
    },
  },
  {
    name: 'rm',
    hidden: true,
    summary: 'do not',
    run: async ({ sh, rest }) => {
      if (!/-\w*r/.test(rest) || !/(\s|^)(\/|~|\*|\.)(\s|$)/.test(rest)) {
        return sh.print(t('rm: permission denied. this is a read-only kind of website.', 'warn'));
      }
      await sh.say(['rm: removing ~/projects', 'rm: removing ~/logs', 'rm: removing ~/about.md', 'rm: removing ~/.plan', 'rm: removing /usr/share/dignity'], 220);
      sh.fx({ type: 'melt' });
      await sleep(sh.reducedMotion ? 300 : 2200);
      sh.fx({ type: 'power', on: false });
      await sleep(1100);
      sh.clear();
      sh.cwd = [];
      sh.fx({ type: 'power', on: true });
      await sleep(500);
      await sh.say([t('restored from backup.', 'ok'), 'everybody tries that. everybody.', ''], 300);
    },
  },
  {
    name: 'exit',
    aliases: ['logout', 'quit'],
    hidden: true,
    summary: 'leave',
    run: async ({ sh }) => {
      sh.fx({ type: 'power', on: false });
      await sleep(1300);
      sh.fx({ type: 'power', on: true });
      sh.print("you can't log out of a website. welcome back.");
    },
  },
  {
    name: 'reboot',
    aliases: ['shutdown'],
    hidden: true,
    summary: 'off and on again',
    run: async ({ sh }) => {
      sh.fx({ type: 'power', on: false });
      await sleep(1200);
      sh.clear();
      sh.cwd = [];
      sh.fx({ type: 'power', on: true });
      await sleep(400);
      await boot(sh);
    },
  },
  {
    name: 'coffee',
    aliases: ['make'],
    hidden: true,
    summary: 'brew',
    run: ({ sh }) => sh.print("418: i'm a teapot. also there's a line for cortados."),
  },
];

// ---------- chips for the command deck ----------

const HOME_CHIPS: Chip[] = [
  { label: 'about', run: 'about' },
  { label: 'projects', run: 'projects' },
  { label: 'talk to the bard', run: 'bard', kind: 'primary' },
  { label: 'experience', run: 'experience' },
  { label: 'now', run: 'now' },
  { label: 'guestbook', run: 'guestbook' },
  { label: 'contact', run: 'contact' },
  { label: 'résumé', run: 'resume' },
  { label: 'logs', run: 'logs' },
  { label: 'swap monitor', run: 'theme next' },
  { label: 'more…', run: 'help', kind: 'quiet' },
];

export const chipsFor = (sh: Shell): Chip[] => {
  let context: Chip[] = [];
  if (sh.context === 'projects') {
    const dir = ROOT.children.projects;
    const names = dir.type === 'dir' ? Object.keys(dir.children).slice(0, 7) : [];
    context = [
      ...names.map((file): Chip => ({ label: file.replace(/\.md$/, ''), run: `cat projects/${file}`, kind: 'primary' })),
      { label: 'git log', run: 'git log' },
    ];
  } else if (sh.context === 'guestbook') {
    context = [
      { label: 'sign it', run: 'sign', kind: 'primary' },
      { label: 'who', run: 'who' },
      { label: 'read again', run: 'guestbook' },
    ];
  } else if (sh.context === 'logs') {
    context = logNames()
      .slice(0, 6)
      .map((name): Chip => ({ label: name.replace(/\.md$/, ''), run: `cat logs/${name}`, kind: 'primary' }));
  } else if (sh.context === 'help') {
    context = [
      { label: 'git log', run: 'git log', kind: 'primary' },
      { label: 'ls', run: 'ls' },
      { label: 'neofetch', run: 'neofetch' },
      { label: 'game', run: 'game' },
      { label: 'vim', run: 'vim' },
      { label: 'sudo', run: 'sudo make me a sandwich' },
      { label: 'rm -rf /', run: 'rm -rf /' },
      { label: 'share', run: 'share' },
      { label: 'plain page', run: 'plain' },
    ];
  }
  const taken = new Set(context.map((chip) => chip.run));
  return [...context, ...HOME_CHIPS.filter((chip) => !taken.has(chip.run))];
};
