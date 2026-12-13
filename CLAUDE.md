# Portfolio Terminal Project Guidelines

## Build & Development Commands
- `npm run dev` - Start development server
- `npm run build` - Build for production
- `npm run lint` - Run ESLint
- `npm run preview` - Preview production build

## Code Style Guidelines
- **TypeScript**: Use strict type checking with proper interfaces/types
- **React**: Function components with hooks, no class components
- **Imports**: Group and sort imports (React, libraries, components, styles)
- **Naming**: 
  - Components: PascalCase
  - Functions/variables: camelCase
  - Types/interfaces: PascalCase
- **Formatting**: Use TypeScript's strict mode, avoid any types
- **Error Handling**: Use try/catch blocks for async operations
- **State Management**: Use React hooks (useState, useEffect, useRef)
- **Styling**: Use Tailwind CSS with className approach
- **Component Structure**: Small, reusable components with single responsibility
- **File Organization**: Related components in same directory

## Project Structure
- Frontend only React application with TypeScript, Vite, Tailwind CSS
- `src/shell/` - the terminal engine, independent of how it is drawn: `shell.ts` (output, sessions, history, completion), `commands.ts` (every command, the boot text, the deck's keys), `fs.ts` (virtual filesystem), `guestbook.ts`
- `src/crt/` - desktop renderer: `textLayer.ts` lays text out on a 2D canvas, `gl.ts` is the WebGL2 picture-tube shader, `CrtScreen.tsx` handles keyboard and mouse
- `src/deck/` - phone renderer: a DOM thread plus a tray of tappable keys (`?ui=deck` forces it on desktop, `?ui=crt` forces the tube)
- `src/bard/` - the bardlet GPT in plain TypeScript (`model.ts`), run in a Web Worker; weights live in `public/bard/`
- `src/themes.ts` - the monitors (`p1`, `amber`, `tube`) and the parchment palette
- `src/data/portfolio.ts` - hand-written copy (about, experience, skills); `content/now.md` and `content/logs/*.md` are the notes
- `src/generated/github.json` - public repos and commits, refreshed by `npm run content` (also runs before every build; unauthenticated, so private repos never appear). Only repos named in `SHOWN` in `scripts/gen-content.mjs` appear; add one there when it is finished and worth showing.

## Regenerating assets
- Bard weights: `uv run scripts/export-bard.py ~/tinylm/model.pt --check ~/tinylm/input.txt`
- Social card (`public/og.png`), with the dev server running: headless Chrome at 800x420, scale 1.5, `--force-prefers-reduced-motion --enable-unsafe-swiftshader --virtual-time-budget=9000 --screenshot`, URL `/?ui=crt#neofetch`
