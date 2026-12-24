# SongSwipe

Desktop app for Rekordbox DJs to swipe through a playlist, keep or cull each
track, and write the decisions back to the library. "Cull" adds to a playlist;
audio files are never deleted.

Stack: Electron, React 19, TypeScript, Vite, Zustand, wavesurfer.js, and a
Python sidecar (pyrekordbox, SQLCipher, librosa).

## Ship policy (default set 2026-12-24; Cole to edit)
- Without asking: commit, push a branch, open a PR. Merge it once `npm run test:all`, the type check and `node scripts/smoke-browser.mjs` pass, for docs and tests only.
- Ask first: merging a change to app code; anything that runs against the real Rekordbox library or `master.db`.
- Never: publish a release or installer; force-push to `master`.
- Deploys: nothing deploys from this repo.
- Project status: inactive since 2026-12 (Cole). Do not start upkeep work here unasked.

## Commands

- Install: `npm run setup` (Python venv and npm packages). A plain `npm install`
  fails on a React peer conflict; it needs `--legacy-peer-deps`.
- Test: `npm run test:all`
- Build main, preload and renderer: `npx vite build`
- Start the renderer with fake data and check it:
  `node scripts/smoke-browser.mjs --out <folder>`
- Start the app: `SONGSWIPE_DB_PATH=/path/to/copy/master.db npm run dev`
  (from the README; opens Electron, so it is for a person at the machine)
- Package installers: `npm run build` (builds the sidecar with PyInstaller too)

`npm run dev` and `npm run build` were not run when this file was written.

Verify a change with [the verify skill](.claude/skills/verify/SKILL.md).

## Rules

- Never open the real Rekordbox library. From source the app refuses it unless
  `SONGSWIPE_ALLOW_REAL=1`; never set that. See `sidecar/real_library.py`.
- Writes to `master.db` are limited to rating, color, My Tags and playlist
  membership, with a backup first. Hot cues and beatgrids are read-only.

## Conventions

- `src/` renderer, `electron/` main and preload, `sidecar/` Python, tests in
  `test/` (vitest) and `sidecar/tests/` (pytest).
- TypeScript: single quotes, no semicolons, `@/` for `src/`, PascalCase
  component files, state in `src/store/`.
- The renderer reaches the database only through `rb()` in `src/lib/ipc.ts`.
  A new method goes in `sidecar/commands.py` and in
  `electron/main/sidecar-allowlist.ts`.
- CI only lints Markdown on pull requests; no tests run there.
