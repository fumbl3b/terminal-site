// The terminal's filesystem. Nothing here is hand-maintained except the copy in
// src/data/portfolio.ts and the markdown in content/: project files come from
// the GitHub snapshot that scripts/gen-content.mjs refreshes on every build.

import { contactLinks, profile, projects as curated, resumeAsset } from '../data/portfolio';
import github from '../generated/github.json';
import { cmd, link, t } from './shell';
import type { Shell } from './shell';
import type { LineInput, Span } from './types';

export type Repo = (typeof github.repos)[number];
export type Commit = (typeof github.commits)[number];

export const repos: Repo[] = github.repos;
export const commits: Commit[] = github.commits;

export type FileNode = { type: 'file'; render: (sh: Shell) => LineInput[]; hidden?: boolean };
export type DirNode = { type: 'dir'; children: Record<string, FsNode>; hidden?: boolean };
export type FsNode = FileNode | DirNode;

const rawNow = import.meta.glob('../../content/now.md', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;
const rawLogs = import.meta.glob('../../content/logs/*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

export const relativeTime = (iso: string, now = Date.now()) => {
  const days = Math.floor((now - new Date(iso).getTime()) / 86_400_000);
  if (Number.isNaN(days)) return '';
  if (days < 1) return 'today';
  if (days < 2) return 'yesterday';
  if (days < 14) return `${days} days ago`;
  if (days < 60) return `${Math.floor(days / 7)} weeks ago`;
  if (days < 730) return `${Math.floor(days / 30)} months ago`;
  return `${Math.floor(days / 365)} years ago`;
};

/** `code` that names a real command becomes something you can click or tap. */
export const inline = (text: string, sh: Shell): (string | Span)[] => {
  const parts: (string | Span)[] = [];
  text.split(/(`[^`]+`)/).forEach((piece) => {
    if (!piece) return;
    if (piece.startsWith('`') && piece.endsWith('`')) {
      const code = piece.slice(1, -1);
      parts.push(sh.find(code.split(/\s+/)[0]) ? cmd(code) : t(code, 'hi'));
    } else {
      parts.push(piece);
    }
  });
  return parts;
};

/** Just enough markdown for notes: headings, bullets, blank lines, inline code. */
export const renderMarkdown = (markdown: string, sh: Shell): LineInput[] =>
  markdown
    .trim()
    .split('\n')
    .map((line): LineInput => {
      if (/^#+\s/.test(line)) return t(line.replace(/^#+\s/, ''), 'hi');
      if (/^\s*-\s/.test(line)) return [t('  • ', 'dim'), ...inline(line.replace(/^\s*-\s/, ''), sh)];
      return inline(line, sh);
    });

const repoFile = (repo: Repo): FileNode => ({
  type: 'file',
  render: () => {
    const meta = [repo.language.toLowerCase(), `pushed ${relativeTime(repo.pushedAt)}`];
    if (repo.stars > 0) meta.push(`★ ${repo.stars}`);
    const lines: LineInput[] = [t(repo.name, 'hi')];
    if (repo.description) lines.push(repo.description);
    lines.push(t(meta.filter(Boolean).join(' · '), 'dim'), '');
    if (repo.readme) {
      repo.readme.split('\n').forEach((row) => {
        if (row.startsWith('    ')) lines.push({ pre: row, tone: 'dim' });
        else if (row.startsWith('- ')) lines.push([t('  • ', 'dim'), row.slice(2)]);
        else lines.push(row);
      });
      lines.push('');
    }
    if (repo.name === 'bardlet') lines.push([t('it runs right here: ', 'dim'), cmd('bard')]);
    lines.push([t('source  ', 'dim'), link(repo.url.replace('https://', ''), repo.url)]);
    if (repo.homepage) lines.push([t('live    ', 'dim'), link(repo.homepage.replace(/^https?:\/\//, ''), repo.homepage)]);
    return lines;
  },
});

const curatedFile = (project: (typeof curated)[number]): FileNode => ({
  type: 'file',
  render: () => {
    const lines: LineInput[] = [t(project.name.toLowerCase(), 'hi'), project.headline, ''];
    lines.push(project.description, '');
    project.highlights.forEach((item) => lines.push([t('  • ', 'dim'), item]));
    lines.push('', t(project.tech.join(' · ').toLowerCase(), 'dim'));
    if (project.liveUrl) {
      lines.push([t('live    ', 'dim'), link(project.liveUrl.replace(/^https?:\/\//, ''), project.liveUrl)]);
    }
    return lines;
  },
});

const projectFiles: Record<string, FsNode> = {};
for (const repo of repos) projectFiles[`${repo.name}.md`] = repoFile(repo);
for (const project of curated) {
  // a hand-written entry covers work whose source is not public
  if (!repos.some((repo) => repo.name.toLowerCase() === project.name.toLowerCase())) {
    projectFiles[`${project.name.toLowerCase()}.md`] = curatedFile(project);
  }
}

const logFiles: Record<string, FsNode> = {};
for (const [path, body] of Object.entries(rawLogs)) {
  const name = path.split('/').pop() ?? path;
  logFiles[name] = { type: 'file', render: (sh) => renderMarkdown(body, sh) };
}

export const logNames = () => Object.keys(logFiles).sort().reverse();
export const logTitle = (name: string) => {
  const body = Object.entries(rawLogs).find(([path]) => path.endsWith(`/${name}`))?.[1] ?? '';
  return body.match(/^#\s+(.*)$/m)?.[1] ?? name;
};

export const nowLines = (sh: Shell) => renderMarkdown(Object.values(rawNow)[0] ?? '# now\n\nnothing yet.', sh);

export const ROOT: DirNode = {
  type: 'dir',
  children: {
    'README.md': {
      type: 'file',
      render: () => [
        t('fumblebee.site', 'hi'),
        '',
        "harry winkler's corner of the internet. it's a terminal.",
        [t('start with ', 'dim'), cmd('about'), t(', ', 'dim'), cmd('projects'), t(' or ', 'dim'), cmd('bard'), t('.', 'dim')],
      ],
    },
    'about.md': {
      type: 'file',
      render: (sh) => profile.about.flatMap((paragraph, i) => (i ? ['', inline(paragraph, sh)] : [inline(paragraph, sh)])),
    },
    'now.md': { type: 'file', render: nowLines },
    'resume.pdf': {
      type: 'file',
      render: () => [
        t('%PDF-1.7 (binary, so here is a link instead)', 'dim'),
        link('open resume.pdf', resumeAsset.file),
      ],
    },
    'contact.txt': {
      type: 'file',
      render: () => contactLinks.map((entry) => [t(entry.label.toLowerCase().padEnd(10), 'dim'), link(entry.href.replace(/^(mailto:|https?:\/\/)/, ''), entry.href)]),
    },
    '.plan': {
      type: 'file',
      hidden: true,
      render: () => ['1. ship the site', '2. stop redesigning the site', '3. see 1'],
    },
    projects: { type: 'dir', children: projectFiles },
    logs: { type: 'dir', children: logFiles },
  },
};

/** Resolve a path against the working directory. Returns null if it does not exist. */
export const resolvePath = (cwd: string[], path: string): { node: FsNode; segments: string[] } | null => {
  const segments = path.startsWith('~') || path.startsWith('/') ? [] : [...cwd];
  for (const part of path.replace(/^~/, '').split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') segments.pop();
    else segments.push(part);
  }
  let node: FsNode = ROOT;
  for (const segment of segments) {
    if (node.type !== 'dir') return null;
    const children: Record<string, FsNode> = node.children;
    // forgiving lookup: `cat projects/bardlet` finds bardlet.md
    const key: string | undefined = children[segment]
      ? segment
      : Object.keys(children).find((name) => name.replace(/\.[a-z]+$/, '') === segment);
    if (!key) return null;
    node = children[key];
  }
  return { node, segments };
};

/** Completions for a partially typed path. */
export const completePath = (cwd: string[], partial: string, want: 'any' | 'dir' = 'any'): string[] => {
  const slash = partial.lastIndexOf('/');
  const dirPart = slash === -1 ? '' : partial.slice(0, slash + 1);
  const base = partial.slice(slash + 1);
  const resolved = resolvePath(cwd, dirPart || '.');
  if (!resolved || resolved.node.type !== 'dir') return [];
  return Object.entries(resolved.node.children)
    .filter(([name, node]) => name.startsWith(base) && (!node.hidden || base.startsWith('.')))
    .filter(([, node]) => want === 'any' || node.type === 'dir')
    .map(([name, node]) => `${dirPart}${name}${node.type === 'dir' ? '/' : ''}`)
    .sort();
};
