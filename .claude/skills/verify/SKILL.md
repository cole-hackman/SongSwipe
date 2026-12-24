---
name: verify
description: Check that a change to SongSwipe works by driving the UI with made-up tracks and running the tests, without touching a Rekordbox library. Use before finishing any change to src/, electron/ or sidecar/. Skip for docs-only changes.
---

# Verify SongSwipe

Run from the repo root (a worktree is fine). Needs Node 22.18+, Python 3 and a
Playwright headless Chromium (or `CHROME_BIN`). No account, key or library.

## Run

1. `npm run setup` once per checkout (creates `.venv`, installs npm packages).
2. `npm run test:all` (vitest and sidecar pytest; one pytest test skips without
   `SONGSWIPE_TEST_DB`).
3. Type check without rewriting the tracked `tsconfig.node.tsbuildinfo`, which
   `npm run typecheck` does:

   ```bash
   npx tsc --noEmit -p tsconfig.json
   npx tsc --noEmit -p tsconfig.node.json --tsBuildInfoFile "$(mktemp -d)/node.tsbuildinfo"
   ```

4. `node scripts/smoke-browser.mjs --out <folder>` serves the React renderer on
   port 4400 (`--port` to change), replaces the preload bridge with an in-page
   fake, and drives it in a headless Chromium that can only reach this
   machine: load a playlist, play, keep and cut, undo, rate, reload, dry run,
   commit, then Audit and Compare. Ready when it prints
   `smoke-browser: N checks passed`. It stops everything it starts.
5. Look at the screenshots. A passing count does not mean the screen looks right.
6. If you changed `electron/`, also run `npx vite build` (compiles main and
   preload; no packaging).

If you changed something the script does not exercise, add a check to it. A new
sidecar method needs an answer in the script's fake and a pytest test.

## Known

The script prints these as `note known bug` and does not fail. Remove the note
and assert the right behavior when you fix one.

- Dragging the card does not record a decision and leaves the card tilted.
- A 3 px mouse movement with a quick release on the card keeps the track.
- Shift+1 to Shift+5 do not rate, and `?` does not open help.
- At 1024x700, the minimum window size, triage does not show the track card.

## What this does not prove

The fake stands in for Electron, the preload bridge, the media server and the
Python sidecar. Real `master.db` reads and writes, backups, restore, audio
decoding of real files, XML export, gamepad, MIDI and the packaged app are not
exercised. For sidecar or database changes rely on pytest, and say that no real
library was tried. `docs/manual-test.md` is the manual pass for Cole.

## Never

- Open the real Rekordbox library: do not set `SONGSWIPE_ALLOW_REAL`, do not
  run `start-mac.command` or `start-windows.bat`, do not point
  `SONGSWIPE_DB_PATH` or `SONGSWIPE_TEST_DB` into a Pioneer folder.
- Start the Electron app (`npm run dev`) as a check: it opens a window and reads
  the saved settings of the person at the machine.
- Touch files under the music library or external volumes, or publish a release
  or installer.

Report the exact commands, what you saw and what was not tested.
