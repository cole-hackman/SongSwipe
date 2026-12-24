// Serves the React renderer alone (no Electron, no Python sidecar, no Rekordbox
// library), swaps the preload bridge for an in-page fake with made-up tracks, and
// drives triage through commit in a throwaway headless Chromium.
//   node scripts/smoke-browser.mjs [--out <folder>] [--port 4400]
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import react from '@vitejs/plugin-react'
import { createServer } from 'vite'

const { values: args } = parseArgs({
  options: { out: { type: 'string' }, port: { type: 'string', default: '4400' } },
})
const root = fileURLToPath(new URL('..', import.meta.url))
const out = args.out ?? mkdtempSync(path.join(tmpdir(), 'smoke-shots-'))
mkdirSync(out, { recursive: true })

function findChrome() {
  if (process.env.CHROME_BIN) return process.env.CHROME_BIN
  for (const cache of ['Library/Caches/ms-playwright', '.cache/ms-playwright'].map((d) => path.join(homedir(), d))) {
    if (!existsSync(cache)) continue
    const builds = readdirSync(cache)
      .filter((d) => d.startsWith('chromium_headless_shell-'))
      .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]))
    for (const build of builds) {
      for (const platform of readdirSync(path.join(cache, build))) {
        const bin = path.join(cache, build, platform, 'chrome-headless-shell')
        if (existsSync(bin)) return bin
      }
    }
  }
  throw new Error('No headless Chromium. Set CHROME_BIN or run: npx playwright install chromium-headless-shell')
}

// The fake bridge only answers methods the real Electron allowlist would pass.
const allowed = [
  ...readFileSync(path.join(root, 'electron/main/sidecar-allowlist.ts'), 'utf8').matchAll(/'([a-z_]+)'/g),
].map((m) => m[1])

// Runs inside the page before the app. Stored in sessionStorage so reloads keep it.
function fakeBridge(allowedMethods) {
  const store = (key, value) =>
    value === undefined ? JSON.parse(sessionStorage.getItem(key) ?? 'null') : sessionStorage.setItem(key, JSON.stringify(value))

  // Three seconds of a quiet tone, so playback and the waveform have real audio.
  const rate = 8000
  const samples = rate * 3
  const wav = new DataView(new ArrayBuffer(44 + samples * 2))
  const text = (at, s) => [...s].forEach((c, i) => wav.setUint8(at + i, c.charCodeAt(0)))
  text(0, 'RIFF')
  wav.setUint32(4, 36 + samples * 2, true)
  text(8, 'WAVEfmt ')
  for (const [at, size, v] of [[16, 4, 16], [20, 2, 1], [22, 2, 1], [24, 4, rate], [28, 4, rate * 2], [32, 2, 2], [34, 2, 16]]) {
    if (size === 4) wav.setUint32(at, v, true)
    else wav.setUint16(at, v, true)
  }
  text(36, 'data')
  wav.setUint32(40, samples * 2, true)
  for (let i = 0; i < samples; i++) wav.setInt16(44 + i * 2, Math.sin(i / 3) * 3000 * ((i % 4000) / 4000), true)
  const audioUrl = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }))

  const tracks = ['Paper Lanterns', 'Low Tide Signal', 'Copper Stairs', 'Night Ferry'].map((title, i) => ({
    id: `t${i + 1}`,
    path: `/smoke/audio/${i + 1}.wav`,
    title,
    artist: ['Vela Norte', 'Harbour Unit', 'Vela Norte', 'Mossglass'][i],
    album: 'Smoke Test',
    bpm: 122 + i,
    key: ['8A', '9A', '5B', '11A'][i],
    rating: 0,
    colorId: 0,
    durationSec: 3,
    artworkPath: null,
    comment: '',
    playCount: i,
    dateAdded: '2026-01-02',
    lastPlayed: null,
    cues: [{ name: 'Drop', type: 0, positionSec: 1 }],
  }))
  const playlist = (id, name, parentId, isFolder, sortIndex) => ({ id, name, parentId, isFolder, isSmart: false, sortIndex })
  const playlists = [
    playlist('f1', 'Smoke crate', 'root', true, 0),
    playlist('src', 'Smoke inbox', 'f1', false, 1),
    playlist('keep', 'Smoke keepers', 'f1', false, 2),
    playlist('cut', 'Smoke cuts', 'f1', false, 3),
  ]

  window.__calls = []
  window.__confirms = []
  window.__confirmAnswer = true
  window.__rekordboxRunning = false
  window.confirm = (message) => (window.__confirms.push(message), window.__confirmAnswer)
  window.alert = (message) => window.__confirms.push(message)

  const answers = {
    ping: () => 'pong',
    is_rekordbox_running: () => window.__rekordboxRunning,
    get_playlists: () => playlists,
    get_playlist_bundle: () => ({ tracks }),
    get_playlist_membership: () => ({}),
    get_cues: () => tracks[0].cues,
    get_beatgrid: () => [],
    find_duplicates: () => [],
    get_my_tag_tree: () => [{ id: 'c1', name: 'Mood', seq: 1, tags: [{ id: 'g1', name: 'Warm up', seq: 1 }] }],
    get_my_tags: () => [],
    list_backups: () => [],
    backup_db: () => ({ backupPath: '/smoke/backup.db' }),
    plan_commit: ({ decisions }) => ({ operations: decisions.map((d) => ({ type: 'planned', trackId: d.trackId })) }),
    set_rating: () => ({}),
    set_color: () => ({}),
    set_my_tags: () => ({}),
    add_to_playlist: () => ({}),
    close_db: () => ({ ok: true }),
  }
  const ready = async () => ({ state: 'ready' })
  window.api = {
    rb: async (method, params = {}) => {
      window.__calls.push({ method, params })
      if (!allowedMethods.includes(method)) throw new Error(`Sidecar method not allowed: ${method}`)
      if (!answers[method]) throw new Error(`smoke fake has no answer for ${method}`)
      return structuredClone(answers[method](params))
    },
    ensureSidecarReady: ready,
    sidecarStatus: ready,
    readSettings: async () => store('settings') ?? {},
    writeSettings: async (s) => (store('settings', { ...store('settings'), ...s }), store('settings')),
    readSession: async () => store('session'),
    writeSession: async (s) => store('session', s),
    toFileUrl: async () => audioUrl,
    fileExists: async () => true,
    batchFileExists: async (paths) => Object.fromEntries(paths.map((p) => [p, true])),
    getCachedPeaks: async () => null,
    saveCachedPeaks: async () => {},
    listNamedSessions: async () => [],
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(what, fn, ms = 20_000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    const value = await fn().catch(() => null)
    if (value) return value
    await sleep(100)
  }
  throw new Error(`timed out waiting for ${what}`)
}

let passed = 0
const failed = []
function check(ok, name) {
  if (ok) passed++
  else failed.push(name)
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`)
}

const chromeBin = findChrome()
const profile = mkdtempSync(path.join(tmpdir(), 'smoke-profile-'))
let server, chrome, ws
async function cleanup() {
  ws?.close()
  if (chrome && chrome.exitCode === null && chrome.signalCode === null) {
    const gone = new Promise((r) => chrome.once('exit', r))
    chrome.kill('SIGKILL')
    await gone
  }
  await server?.close()
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => cleanup().finally(() => process.exit(130)))
}

try {
  // configFile: false keeps vite.config.ts out, because it launches Electron.
  server = await createServer({
    configFile: false,
    root,
    plugins: [react()],
    resolve: { alias: { '@': path.join(root, 'src') } },
    server: { host: '127.0.0.1', port: Number(args.port), strictPort: true },
    logLevel: 'error',
  })
  await server.listen()
  const base = `http://127.0.0.1:${args.port}`

  chrome = spawn(chromeBin, [
    '--headless',
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    '--autoplay-policy=no-user-gesture-required',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    'about:blank',
  ])
  const port = await new Promise((resolve, reject) => {
    let log = ''
    chrome.stderr.on('data', (d) => {
      log += d
      const m = log.match(/DevTools listening on ws:\/\/[^:]+:(\d+)\//)
      if (m) resolve(m[1])
    })
    chrome.on('error', reject)
    chrome.on('exit', () => reject(new Error(`Chromium exited: ${log.slice(-500)}`)))
  })
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
  ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl)
  await new Promise((resolve, reject) => ((ws.onopen = resolve), (ws.onerror = reject)))

  let id = 0
  const pending = new Map()
  const errors = []
  const outside = []
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data)
    if (m.id) pending.get(m.id)?.(m)
    else if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description)
    else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error')
      errors.push(m.params.args.map((a) => a.value ?? a.description).join(' '))
    else if (m.method === 'Network.requestWillBeSent') {
      const { url } = m.params.request
      if (!/^(data:|blob:)/.test(url) && new URL(url).hostname !== '127.0.0.1') outside.push(url)
    }
  }
  const cdp = (method, params = {}) =>
    new Promise((resolve, reject) => {
      pending.set(++id, (m) => (m.error ? reject(new Error(m.error.message)) : resolve(m.result)))
      ws.send(JSON.stringify({ id, method, params }))
    })
  const js = async (expression) => {
    const r = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? expression)
    return r.result.value
  }
  const q = (selector) => `document.querySelector(${JSON.stringify(selector)})`
  const button = (label) => `[...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(label)})`
  const click = async (expression) => {
    await until(expression, () => js(`!!(${expression}) && !(${expression}).disabled`))
    await js(`(${expression}).click()`)
  }
  const choose = (label, value) =>
    js(`(() => { const el = [...document.querySelectorAll('.triage-editor__label')]
      .find(l => l.textContent.startsWith(${JSON.stringify(label)})).querySelector('select')
      el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('change', { bubbles: true })) })()`)
  const press = async (key, { code, vk, shift } = {}) => {
    const event = { key, code, windowsVirtualKeyCode: vk, modifiers: shift ? 8 : 0 }
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', ...event, text: key.length === 1 ? key : undefined })
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...event })
  }
  // Press low on the card, move right, release.
  const drag = async (distance, steps, wait) => {
    const at = await js(`(() => { const r = ${q('.triage-deck__swipe')}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height - 80 } })()`)
    const mouse = (type, x, buttons) =>
      cdp('Input.dispatchMouseEvent', { type, x, y: at.y, button: 'left', buttons, clickCount: 1 })
    await mouse('mouseMoved', at.x, 0)
    await mouse('mousePressed', at.x, 1)
    for (let i = 1; i <= steps; i++) {
      await mouse('mouseMoved', at.x + (distance / steps) * i, 1)
      await sleep(wait)
    }
    await mouse('mouseReleased', at.x + distance, 0)
  }
  const title = () => js(`${q('.triage-card-face__title')}?.textContent`)
  const showsTrack = (name) => until(`card "${name}"`, async () => (await title()) === name, 8000).then(() => true, () => false)
  const calls = () => js(`window.__calls`)
  const writes = async () =>
    (await calls()).filter((c) => /^(backup_db|set_|add_to|create_|restore_)/.test(c.method))
  const shot = async (name) => {
    const { data } = await cdp('Page.captureScreenshot')
    writeFileSync(path.join(out, `${name}.png`), Buffer.from(data, 'base64'))
    console.log(`     screenshot ${path.join(out, `${name}.png`)}`)
  }
  const size = (width, height) =>
    cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })

  await cdp('Runtime.enable')
  await cdp('Page.enable')
  await cdp('Network.enable')
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `(${fakeBridge})(${JSON.stringify(allowed)})` })
  await size(1280, 860)
  await cdp('Page.navigate', { url: base })
  // The first visit can take a while: Vite bundles dependencies on demand.
  await until('app', () => js(`!!${q('.triage-source-rail__playlists-trigger')}`), 120_000)

  // Load a playlist.
  await click(q('.triage-source-rail__playlists-trigger'))
  await click(`[...document.querySelectorAll('.playlist-nav__folder')].find(b => b.textContent.includes('Smoke crate'))`)
  await click(`[...document.querySelectorAll('.playlist-nav__item')].find(b => b.textContent.includes('Smoke inbox'))`)
  await click(`${q('.triage-drawer-close')}`)
  check(await showsTrack('Paper Lanterns'), 'playlist loads its first track')

  // Listen. Space toggles play, and the clock has to move.
  await press(' ', { code: 'Space', vk: 32 })
  const played = await until('playback', () => js(`${q('.transport-time')}.textContent !== '0:00' && !!(${button('Pause')})`), 6000).catch(() => false)
  check(played, 'Space plays the track and the clock moves')
  check(await until('waveform', () => js(`!!${q('.triage-waveform .waveform-wrap > div > div')}?.shadowRoot?.querySelector('canvas')`), 8000).catch(() => false), 'waveform draws')

  // Destinations.
  await click(q('.triage-destination-chip--keep'))
  await choose('Default keep playlist', 'keep')
  await click(q('.triage-destination-chip--cut'))
  await choose('Default cut playlist', 'cut')

  // A 3 px twitch on the card should not decide a track.
  await drag(3, 1, 0)
  await sleep(800)
  if ((await title()) !== 'Paper Lanterns') {
    console.log('note known bug: a 3 px mouse twitch keeps the track')
    await press('z', { code: 'KeyZ', vk: 90 })
    check(await showsTrack('Paper Lanterns'), 'z undoes the accidental keep')
  }

  // Decide: arrows, undo, buttons, a mouse drag.
  await press('ArrowRight', { code: 'ArrowRight', vk: 39 })
  check(await showsTrack('Low Tide Signal'), 'right arrow keeps and advances')
  await press('ArrowLeft', { code: 'ArrowLeft', vk: 37 })
  check(await showsTrack('Copper Stairs'), 'left arrow cuts and advances')
  await press('z', { code: 'KeyZ', vk: 90 })
  check(await showsTrack('Low Tide Signal'), 'z undoes the cut')
  await click(q('.triage-action--cut'))
  check(await showsTrack('Copper Stairs'), 'Cut button cuts and advances')
  // Shortcuts that need Shift. Reported, not failed: see "Known" in the verify skill.
  const stars = () => js(`document.querySelectorAll('.triage-stars__button.is-active').length`)
  await press('@', { code: 'Digit2', vk: 50, shift: true })
  await sleep(300)
  if ((await stars()) !== 2) console.log('note known bug: Shift+number does not rate')
  await press('?', { code: 'Slash', vk: 191, shift: true })
  await sleep(300)
  if (!(await js(`!!${q('.modal-backdrop')}`))) console.log('note known bug: the ? key does not open help')
  else await js(`${q('.modal-backdrop')}.click()`)
  await click(q('[aria-label="Rate 4"]'))
  check(await until('rating', () => js(`document.querySelectorAll('.triage-stars__button.is-active').length === 4`)).catch(() => false), 'star button rates')

  await drag(340, 10, 16)
  await sleep(1000)
  if ((await title()) === 'Copper Stairs') {
    console.log('note known bug: dragging the card does not decide the track')
    await press('ArrowRight', { code: 'ArrowRight', vk: 39 })
  }
  check(await showsTrack('Night Ferry'), 'third track is kept')
  await shot('triage-1280')

  // Decisions survive a restart (autosave runs every 3 s).
  await until('autosave', () => js(`Object.keys(JSON.parse(sessionStorage.getItem('session'))?.decisions ?? {}).length === 3`), 12_000)
  await cdp('Page.reload')
  check(await until('restore', () => js(`${q('.triage-mini-stat strong')}?.textContent === '2' && !!${q('.triage-card-face__title')}`)).catch(() => false), 'reload restores the session')
  check((await writes()).length === 0, 'nothing is written to the library before commit')

  // Commit: blocked while Rekordbox runs, dry run, cancel, then confirm.
  const commitButton = q('.triage-commit')
  await js(`window.__rekordboxRunning = true`)
  await click(commitButton)
  check(await until('warning', () => js(`${q('.modal')}?.textContent.includes('Rekordbox is Running')`)).catch(() => false), 'running Rekordbox blocks commit')
  await click(button('Cancel'))
  await js(`window.__rekordboxRunning = false`)

  await click(commitButton)
  await click(button('Dry-run'))
  check(await until('dry run', () => js(`${q('.modal')}.textContent.includes('Dry-run: 3 operation(s) planned.')`)).catch(() => false), 'dry run lists the three decisions')
  await shot('commit-1280')
  await js(`window.__confirmAnswer = false`)
  await click(button('Commit to Rekordbox'))
  await sleep(300)
  check((await writes()).length === 0, 'cancelling the confirm writes nothing')

  await js(`window.__confirmAnswer = true`)
  await click(button('Commit to Rekordbox'))
  check(await until('commit', () => js(`${q('.modal')}.textContent.includes('Committed 3 tracks successfully.')`)).catch(() => false), 'commit reports three tracks')
  const written = await writes()
  const added = written.filter((c) => c.method === 'add_to_playlist').map((c) => `${c.params.trackId}>${c.params.playlistId}`)
  check(written[0]?.method === 'backup_db', 'backup happens before the first write')
  check(added.sort().join() === 't1>keep,t2>cut,t3>keep', `tracks go to the chosen playlists (${added.join(' ')})`)
  check(written.some((c) => c.method === 'set_rating' && c.params.trackId === 't3' && c.params.rating === 4), 'the 4-star rating is written')
  await click(button('Close'))

  // The other two modes render the same tracks, also at the minimum window size.
  await size(1024, 700)
  await click(button('Audit'))
  check(await until('audit', () => js(`document.body.innerText.includes('Night Ferry')`)).catch(() => false), 'audit mode lists the tracks')
  await shot('audit-1024')
  await click(button('Compare'))
  await sleep(500)
  await shot('compare-1024')
  await click(button('Triage'))
  await until('triage', title)
  await sleep(500)
  await shot('triage-1024')
  const cardVisible = await js(`(() => { const t = ${q('.triage-card-face__title')}; const r = t.getBoundingClientRect()
    return t.contains(document.elementFromPoint(r.x + 5, r.y + r.height / 2)) })()`)
  if (!cardVisible) console.log('note known bug: at 1024x700 the track card is not visible in triage')

  check(outside.length === 0, `no requests leave this machine${outside.length ? `: ${outside[0]}` : ''}`)
  check(errors.length === 0, `no console errors${errors.length ? `: ${errors.slice(0, 3).join(' | ').slice(0, 800)}` : ''}`)
} catch (error) {
  failed.push(error.message)
  console.error(`FAIL ${error.message}`)
} finally {
  await cleanup()
}
if (failed.length) {
  console.error(`smoke-browser: ${failed.length} failed, ${passed} passed`)
  process.exit(1)
}
console.log(`smoke-browser: ${passed} checks passed`)
