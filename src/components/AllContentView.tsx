import { useEffect } from 'react';

import { contactLinks, experiences, focus, profile, projects, resumeAsset } from '../data/portfolio';
import './plain.css';

type AllContentViewProps = {
  onReturnToTerminal: () => void;
};

const BARDLET_URL = 'https://github.com/fumbl3b/bardlet';

/** The plain page: no terminal, no effects, just the facts on a white page. */
export function AllContentView({ onReturnToTerminal }: AllContentViewProps) {
  // the terminal paints the page black; this page is white edge to edge
  useEffect(() => {
    const previous = document.body.style.background;
    document.body.style.background = '#fff';
    document.documentElement.style.background = '#fff';
    return () => {
      document.body.style.background = previous;
      document.documentElement.style.background = '';
    };
  }, []);

  return (
    <div className="plain">
      <h1>{profile.name}</h1>
      <p className="plain-sub">{profile.tagLine}</p>

      <ul className="plain-links">
        {contactLinks.map((entry) => (
          <li key={entry.label}>
            <a href={entry.href}>{entry.label}</a>
          </li>
        ))}
        <li>
          <a href={resumeAsset.file}>Résumé (PDF)</a>
        </li>
        <li>
          <a href={BARDLET_URL}>Bardlet, a tiny Shakespeare GPT</a>
        </li>
        <li>
          <button type="button" onClick={onReturnToTerminal}>
            The terminal version of this site
          </button>
        </li>
      </ul>

      <p>{profile.heroSummary}</p>
      {profile.availability && <p>{profile.availability}</p>}

      <h2>What I work on</h2>
      <dl>
        {focus.map((area) => (
          <div key={area.title}>
            <dt>{area.title}</dt>
            <dd>{area.text}</dd>
          </div>
        ))}
      </dl>

      <h2>Experience</h2>
      <table>
        <tbody>
          {experiences.map((job) => (
            <tr key={job.company}>
              <td>{job.company}</td>
              <td>
                {job.from}–{job.to ?? 'present'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2>Projects</h2>
      <p>
        <a href={BARDLET_URL}>Bardlet</a>. A 4.8M-parameter GPT written and trained from scratch on a laptop. It runs in the
        browser in the terminal version of this site.
      </p>
      {projects.map((project) => (
        <p key={project.name}>
          {project.liveUrl ? <a href={project.liveUrl}>{project.name}</a> : project.name}. {project.description} Closed
          source.
        </p>
      ))}

      <p className="plain-foot">{profile.location}</p>
    </div>
  );
}
