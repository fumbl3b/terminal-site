#!/usr/bin/env node
// Pulls the chosen public repos, README excerpts and recent commits that the terminal's
// filesystem (`ls projects/`, `cat projects/<repo>.md`, `git log`) is built from,
// and writes them to src/generated/github.json.
//
// Runs before every build. It only ever asks GitHub's public, unauthenticated
// endpoints, so a private repo can never end up on the site. If GitHub is
// unreachable or rate-limited, the last committed snapshot is kept and the
// build carries on.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const USER = 'fumbl3b';
const OUT = resolve(dirname(fileURLToPath(import.meta.url)), '../src/generated/github.json');

// The only repos that appear under ~/projects, in this order. Add one here when
// it is finished and worth showing; everything else stays off the site.
const SHOWN = ['bardlet'];
// `git log` also includes the history of the site itself.
const COMMIT_SOURCES = [...SHOWN, 'terminal-site'];
const README_REPOS = 10;
const COMMITS_PER_REPO = 5;
const README_CHARS = 700;

const headers = {
  Accept: 'application/vnd.github+json',
  'User-Agent': 'site-build',
  'X-GitHub-Api-Version': '2022-11-28',
};

const get = async (url, accept) => {
  const response = await fetch(url, { headers: accept ? { ...headers, Accept: accept } : headers });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`${response.status} ${response.statusText} for ${url}`);
  return accept ? response.text() : response.json();
};

/** The opening of a README as readable terminal text: no badges, images, HTML, tables or art. */
const excerpt = (markdown) => {
  const paragraphs = [];
  let current = [];
  let inFence = false;
  let fence = [];
  const flush = () => {
    if (current.length) paragraphs.push(current.join(' '));
    current = [];
  };
  for (const raw of markdown.replace(/\r/g, '').split('\n')) {
    if (/^\s*```/.test(raw)) {
      if (inFence) {
        // keep short code blocks (install commands), drop long ones (ASCII art, logs)
        if (fence.length <= 4 && fence.every((row) => row.length <= 72)) {
          flush();
          paragraphs.push(fence.map((row) => `    ${row}`).join('\n'));
        }
        fence = [];
      }
      inFence = !inFence;
      continue;
    }
    if (inFence) {
      fence.push(raw);
      continue;
    }
    if (/^#+\s/.test(raw)) {
      flush();
      if (paragraphs.length) break; // the intro ends at the first section heading
      continue; // the title repeats the repo name
    }
    if (/^\s*(<|!\[|\[!\[|\|)/.test(raw)) continue;
    const line = raw
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/<[^>]+>/g, '')
      .replace(/[*_]{2}([^*_]+)[*_]{2}/g, '$1')
      .replace(/`([^`]+)`/g, '$1')
      .trim();
    if (!line) flush();
    else if (/^[-*]\s/.test(line)) {
      flush();
      paragraphs.push(`- ${line.replace(/^[-*]\s+/, '')}`);
    } else current.push(line);
  }
  flush();
  let text = '';
  for (const paragraph of paragraphs) {
    if (text.length + paragraph.length > README_CHARS) break;
    text += `${paragraph}\n\n`;
  }
  return text.trim();
};

const main = async () => {
  const all = await get(`https://api.github.com/users/${USER}/repos?per_page=100&sort=pushed&type=owner`);
  const publicRepos = all.filter((r) => !r.fork && !r.private);
  const picked = SHOWN.map((name) => publicRepos.find((r) => r.name === name)).filter(Boolean);

  const repos = [];
  for (const [index, r] of picked.entries()) {
    let readme = '';
    if (index < README_REPOS) {
      const raw = await get(
        `https://api.github.com/repos/${USER}/${r.name}/readme`,
        'application/vnd.github.raw+json',
      );
      if (raw) readme = excerpt(raw);
    }
    repos.push({
      name: r.name,
      description: r.description ?? '',
      language: r.language ?? '',
      pushedAt: r.pushed_at,
      stars: r.stargazers_count,
      url: r.html_url,
      homepage: r.homepage ?? '',
      readme,
    });
  }

  const commits = [];
  const recent = COMMIT_SOURCES.map((name) => publicRepos.find((r) => r.name === name)).filter(Boolean);
  for (const r of recent) {
    const list = await get(
      `https://api.github.com/repos/${USER}/${r.name}/commits?per_page=${COMMITS_PER_REPO}`,
    );
    for (const c of list ?? []) {
      commits.push({
        repo: r.name,
        sha: c.sha.slice(0, 7),
        message: c.commit.message.split('\n')[0],
        date: c.commit.author?.date ?? c.commit.committer?.date ?? '',
      });
    }
  }
  commits.sort((a, b) => b.date.localeCompare(a.date));

  await mkdir(dirname(OUT), { recursive: true });
  const body = { generatedAt: new Date().toISOString(), user: USER, repos, commits: commits.slice(0, 24) };
  await writeFile(OUT, `${JSON.stringify(body, null, 2)}\n`);
  console.log(`gen-content: ${repos.length} repos, ${body.commits.length} commits`);
};

main().catch(async (error) => {
  try {
    await readFile(OUT);
    console.warn(`gen-content: keeping the existing snapshot (${error.message})`);
  } catch {
    console.error(`gen-content: no snapshot to fall back on (${error.message})`);
    process.exit(1);
  }
});
