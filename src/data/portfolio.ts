export type FocusArea = {
  title: string;
  text: string;
};

export type ExperienceItem = {
  company: string;
  /** First year there. */
  from: number;
  /** Last year there; leave out for a current job. */
  to?: number;
};

export type Project = {
  name: string;
  headline: string;
  description: string;
  highlights: string[];
  tech: string[];
  liveUrl?: string;
};

export const profile = {
  name: 'Harry Winkler',
  tagLine: 'Software engineer, Philadelphia',
  // The opening paragraph of the plain page.
  heroSummary:
    'I build agentic workflows: the harnesses, skills and guardrails that let coding agents do real work in real codebases. Before that I spent years shipping Android and full-stack products. On the side I train very small language models from scratch to see how they work.',
  // Printed by `about`, one paragraph per entry. `backticks` become runnable commands.
  about: [
    "i'm harry. software engineer, philadelphia.",
    'i spent a few years building android apps for banks, which taught me kotlin and patience. then i built resum8, an ai resume optimizer, from an empty repo to something people paid for.',
    "these days i mostly want to know how language models actually work, so i trained a tiny shakespeare one from scratch on my laptop. it's running in this terminal. type `bard` and ask it something. it understands very little, which i find relatable.",
    "this site is a terminal because i like terminals. if you don't, `plain` has the normal version.",
  ],
  location: 'Philadelphia, PA',
  // shown as a badge on the plain page when set, e.g. 'open to new roles'
  availability: '',
};

// What the work is about these days. Printed by `skills` and listed on the plain page.
export const focus: FocusArea[] = [
  {
    title: 'Agentic workflows',
    text: 'Designing multi-step work that coding agents can run end to end, and working out where a person still needs to be in the loop.',
  },
  {
    title: 'Harnesses and skills',
    text: 'Packaging what a team knows into skills, tools and guardrails, so an agent can be useful in a real codebase instead of a demo.',
  },
  {
    title: 'Personal agents',
    text: 'I run my own always-on assistant that I can text or call.',
  },
  {
    title: 'Models from scratch',
    text: 'Bardlet, a 4.8M-parameter Shakespeare GPT, written and trained on a laptop to learn how these things actually work.',
  },
  {
    title: 'Shipping product',
    text: 'Years of Android and full-stack work before any of this. Kotlin, TypeScript and Python, mostly.',
  },
];

// Companies and years only, newest first. The details live on LinkedIn.
export const experiences: ExperienceItem[] = [
  { company: 'Comcast', from: 2026 },
  { company: 'Fumble Labs', from: 2022 },
  { company: 'JPMorgan Chase', from: 2023, to: 2024 },
  { company: 'Wells Fargo', from: 2021, to: 2023 },
  { company: 'Saxbys', from: 2019, to: 2020 },
  { company: 'La Colombe', from: 2014, to: 2019 },
];

export const projects: Project[] = [
  {
    name: 'Resum8',
    headline: 'AI Resume Optimizer for modern job hunts',
    description:
      'End-to-end platform that ingests resumes, scores them against job descriptions, and outputs LaTeX-polished PDFs ready for ATS systems.',
    highlights: [
      'Microservice split across Flask API, worker queue, and Next.js marketing site',
      'Keyword intelligence pipeline using OpenAI tools + custom heuristics',
      'Infrastructure-as-code with Render, Vercel, Supabase, and GitHub Actions',
    ],
    tech: ['Flask', 'Pandas', 'Next.js', 'Supabase', 'OpenAI API', 'Render', 'Vercel'],
    liveUrl: 'https://resum8.xyz',
  },
];

export const contactLinks = [
  { label: 'Email', href: 'mailto:harry@fumblebee.site' },
  { label: 'LinkedIn', href: 'https://linkedin.com/in/harry-winkler' },
  { label: 'GitHub', href: 'https://github.com/fumbl3b' },
];

export const resumeAsset = {
  file: '/Harry-Winkler.pdf',
  downloadName: 'Harrison-Winkler-Resume.pdf',
  lastUpdated: '2024',
};
