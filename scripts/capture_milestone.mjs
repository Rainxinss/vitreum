#!/usr/bin/env node
import { spawn, execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs, promisify } from 'node:util';

export const ROOT = fileURLToPath(new URL('../', import.meta.url));
export const TMP = join(ROOT, 'tmp');
export const VIEW = { width: 1920, height: 1080 };
export const PHASES = ['greybox', 'mechanics', 'shaders', 'final'];
const FPS = 60;
const THUMBNAIL_FRAME = 140;
const PRESETS = {
  M1: { phase: 'greybox',   levels: [1],       file: 'M1_greybox.mp4' },
  M2: { phase: 'mechanics', levels: [2, 3, 4], file: 'M2_mechanics.mp4' },
  M3: { phase: 'shaders',   levels: [1, 5],    file: 'M3_shaders_vfx.mp4' },
  M4: { phase: 'final',     levels: [4, 1],    file: 'M4_audio_feel.mp4' },
  M5: { phase: 'final',     levels: [6],       file: 'M5_final_boss_showcase.mp4' },
};

export async function readDemoTicks() {
  const spec = await readFile(join(ROOT, 'DESIGN_SPEC.md'), 'utf8');
  const table = spec.split('### 4.0 Ortak kurallar')[1]?.split('### 4.1')[0];
  const budgets = [...(table ?? '').matchAll(/^\| (?:I|II|III|IV|V|VI|VII) · [^|\r\n]+\|[^|\r\n]+\|[^|\r\n]+\|[^|\r\n]+\| (\d+) \|\r?$/gm)]
    .map(([, ticks]) => positive(ticks, 'demoTicks'));
  if (budgets.length !== 7) throw new Error('Expected seven demoTicks in DESIGN_SPEC.md §4.0');
  const { LEVELS } = await import('../src/sim/levels.ts');
  if (LEVELS.length !== budgets.length || LEVELS.some(({ id, demoTicks }, index) =>
    id !== index + 1 || demoTicks !== budgets[index])) {
    throw new Error('LevelDef.demoTicks must match DESIGN_SPEC.md §4.0');
  }
  return LEVELS.map(level => level.demoTicks);
}

export async function makeTempDir(prefix) {
  Object.assign(process.env, { TEMP: TMP, TMP: TMP, TMPDIR: TMP });
  await mkdir(TMP, { recursive: true });
  return mkdtemp(join(TMP, prefix));
}

export async function startVite(tmp, host, port, usePreview = false) {
  const { createServer, preview } = await import('vite');
  const config = {
    root: ROOT, cacheDir: join(tmp, 'vite'), configLoader: 'native', logLevel: 'warn',
  };
  const binding = { host, port, strictPort: true };
  if (usePreview) return preview({ ...config, preview: binding });
  const server = await createServer({
    ...config,
    server: { ...binding, hmr: false, watch: null },
  });
  try {
    await server.listen();
    return server;
  } catch (error) {
    await server.close();
    throw error;
  }
}

export async function launchChromium(tmp, software) {
  const { chromium } = await import('playwright');
  return chromium.launch({
    headless: true, handleSIGINT: false, handleSIGTERM: false,
    env: { ...process.env, TEMP: TMP, TMP: TMP, TMPDIR: TMP },
    args: ['--use-gl=angle', '--enable-webgl', '--ignore-gpu-blocklist',
      '--disable-crash-reporter', '--disable-gpu-shader-disk-cache',
      `--disk-cache-dir=${join(tmp, 'chromium-cache')}`,
      ...(software ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : ['--use-angle=d3d11'])],
  });
}

function positive(value, flag) {
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new Error(`--${flag} requires a positive integer`);
  }
  return Number(value);
}

async function options() {
  const { values: v } = parseArgs({
    options: {
      help: { type: 'boolean', short: 'h' },
      'list-presets': { type: 'boolean' },
      scenario: { type: 'string' },
      url: { type: 'string' },
      out: { type: 'string' },
      level: { type: 'string' },
      phase: { type: 'string' },
      frames: { type: 'string' },
      demo: { type: 'string', default: 'auto' },
      'hide-hud': { type: 'string', default: 'false' },
      'dev-server': { type: 'boolean' },
      'screenshot-pair': { type: 'boolean' },
      fast: { type: 'boolean' },
      swiftshader: { type: 'boolean' },
    },
  });
  if (v.help) {
    console.log(`node scripts/capture_milestone.mjs [--url http://localhost:5173] [--dev-server]
  [--level 1 --phase ${PHASES.join('|')} | --scenario M1|M2|M3|M4|M5|ALL]
  [--frames 480] [--demo auto|off] [--hide-hud true|false] [--out clip.mp4]
  [--screenshot-pair (can be used on its own)]
  [--fast (JPEG 95 instead of PNG)] [--swiftshader (software WebGL)]
  --list-presets
Presets use each level's demoTicks and mux offline audio. ALL starts one Vite server.
--frames overrides the budget for a custom single-level capture. Events in
<out>.audio.json use zero-based frames on the combined timeline.
--screenshot-pair saves clean Level 1 PNGs to youtube/ at tick ${THUMBNAIL_FRAME}.`);
    return;
  }
  const demoTicks = await readDemoTicks();
  if (v['list-presets']) {
    for (const [id, { phase, levels, file }] of Object.entries(PRESETS)) {
      const budgets = levels.map(level => demoTicks[level - 1]);
      console.log(`${id}  ${phase.padEnd(10)}  ${levels.join(' -> ')}  (${budgets.join(' + ')} frames)  ${file}`);
    }
    return;
  }
  const id = v.scenario?.toUpperCase();
  const all = id === 'ALL';
  if (id !== undefined && !all && !Object.hasOwn(PRESETS, id)) throw new Error('Unknown scenario; see --list-presets');
  if (id && (v.level !== undefined || v.phase !== undefined)) {
    throw new Error('Use --scenario or --level/--phase, not both');
  }
  if (id && v.frames !== undefined) throw new Error('--frames is only supported for a custom level capture');
  if (all && v.out !== undefined) throw new Error('--out is only supported for a single MP4');
  if (v.phase !== undefined && !PHASES.includes(v.phase)) throw new Error(`Expected --phase ${PHASES.join('|')}`);
  if (!['auto', 'off', 'false', 'none'].includes(v.demo)) throw new Error('Expected --demo auto|off');
  if (id && v.demo !== 'auto') throw new Error('Milestone presets require --demo auto');
  if (!['true', 'false'].includes(v['hide-hud'])) throw new Error('Expected --hide-hud true|false');
  const url = new URL(v.url ?? 'http://localhost:5173');
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Expected an HTTP(S) URL');

  const pair = v['screenshot-pair'];
  const pairOnly = pair && !id && [v.level, v.phase, v.out, v.frames].every(value => value === undefined);
  const dev = all || v['dev-server'] || (pairOnly && !v.url);
  const autoPort = !v.url && !v['dev-server'] && (all || pairOnly);
  if (dev && (url.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) {
    throw new Error('An internal Vite server requires a local HTTP URL');
  }
  const jobs = [];
  const phase = v.phase ?? 'final';
  const level = positive(v.level ?? '1', 'level');
  if (level > demoTicks.length) throw new Error('--level must be between 1 and 7');
  const custom = { phase, levels: [level], file: `L${level}_${phase}.mp4` };
  const presets = all ? Object.keys(PRESETS) : pairOnly ? [] : [id];
  for (const preset of presets) {
    const { phase, levels, file } = PRESETS[preset] ?? custom;
    const out = resolve(ROOT, v.out ?? join('milestones', file));
    const inside = relative(ROOT, out);
    if (inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)) {
      throw new Error(`--out must be inside ${ROOT}`);
    }
    if (extname(out).toLowerCase() !== '.mp4') throw new Error('--out must end in .mp4');
    let frames = 0;
    const shots = levels.map(level => {
      const count = preset ? demoTicks[level - 1] : positive(v.frames ?? '480', 'frames');
      const shot = { level, phase, frames: count, startFrame: frames };
      frames += count;
      return shot;
    });
    jobs.push({ preset, out, shots, frames });
  }
  return {
    url, jobs, pair, autoDemo: v.demo === 'auto', hideHud: v['hide-hud'] === 'true',
    fast: v.fast, dev, autoPort, software: v.swiftshader,
  };
}

function encoder(path, fast) {
  const child = spawn('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
    '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', fast ? 'mjpeg' : 'png', '-i', 'pipe:0',
    '-an', '-c:v', 'libx264', '-profile:v', 'high', '-pix_fmt', 'yuv420p',
    '-b:v', '12M', '-maxrate', '14M', '-bufsize', '24M', '-movflags', '+faststart', path,
  ], { cwd: ROOT, stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true });
  let failure;
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', text => { stderr = (stderr + text).slice(-4096); });
  const fail = error => { failure ??= error; };
  child.on('error', fail);
  child.stdin.on('error', fail);
  const done = new Promise(resolve => child.once('close', (code, signal) => {
    if (code !== 0) fail(new Error(`FFmpeg exited with ${signal ?? code}`));
    resolve();
  }));
  function check() {
    if (failure) throw new Error(`${failure.message}\n${stderr}`.trim());
  }
  return {
    async write(buffer) {
      check();
      if (!child.stdin.write(buffer)) {
        // A failed pipe may close without ever draining.
        const abort = new AbortController();
        const onClose = () => abort.abort();
        child.stdin.once('close', onClose);
        try {
          await once(child.stdin, 'drain', { signal: abort.signal });
        } catch (err) {
          fail(err);
          check();
        } finally {
          child.stdin.off('close', onClose);
        }
      }
    },
    async finish() {
      child.stdin.end();
      await done;
      check();
    },
    async stop() {
      child.stdin.destroy();
      if (child.exitCode === null && child.signalCode === null) child.kill();
      await done;
    },
  };
}

async function verify(path, expected) {
  if (!(await stat(path)).size) throw new Error('Empty video');
  const { stdout } = await promisify(execFile)('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0', '-count_frames',
    '-show_entries', 'stream=width,height,avg_frame_rate,nb_read_frames', '-of', 'json', path,
  ], { cwd: ROOT, windowsHide: true });
  const stream = JSON.parse(stdout).streams[0];
  const [num, den] = (stream?.avg_frame_rate ?? '').split('/').map(Number);
  if (!(den > 0 && num === FPS * den && Number(stream.nb_read_frames) === expected &&
        stream.width === VIEW.width && stream.height === VIEW.height)) {
    throw new Error(`Expected 1080p60, ${expected} frames. ffprobe: ${stdout}`);
  }
}

async function withShot(browser, opts, shot, record) {
  // Fresh storage and input state keep the comparison shots on the same timeline.
  const page = await browser.newPage({
    viewport: VIEW, deviceScaleFactor: 1,
    reducedMotion: opts.aligned ? 'reduce' : 'no-preference',
  });
  let pageError;
  page.on('pageerror', err => { pageError ??= err; });
  const checkPage = () => { if (pageError) throw pageError; };
  try {
    const response = await page.goto(opts.url.href, { waitUntil: 'domcontentloaded' });
    if (!response?.ok()) throw new Error(`HTTP ${response?.status()} at ${opts.url}`);
    await page.waitForFunction(() => {
      const api = window.__VITREUM__;
      return ['setCaptureMode', 'setVisualPhase', 'loadLevel', 'stepFrame', 'getRecordedAudioEvents']
        .every(key => typeof api?.[key] === 'function');
    }, null, { timeout: 45000 });
    await page.evaluate(async ({ level, phase, autoDemo, hideHud }) => {
      const api = window.__VITREUM__;
      await api.ready;
      await api.setCaptureMode(true);
      await api.setVisualPhase(phase);
      if (api.getVisualPhase && api.getVisualPhase() !== phase) {
        throw new Error(`Build does not support the ${phase} visual phase`);
      }
      await api.loadLevel(level, { autoDemo });
      if (api.setHudVisible) await api.setHudVisible(!hideHud);
      else if (api.setHideHud) await api.setHideHud(hideHud);
      else if (hideHud) {
        const style = document.createElement('style');
        style.textContent = '#hud, .hud, [data-hud], #game-hud { visibility:hidden !important }';
        document.head.append(style);
      }
      await document.fonts.ready;
    }, { ...shot, autoDemo: opts.autoDemo, hideHud: opts.hideHud });
    checkPage();
    const result = await record(page, checkPage);
    checkPage();
    return result;
  } catch (err) {
    throw pageError ?? err;
  } finally {
    await page.close();
  }
}

async function recordShot(browser, opts, job, shot, pipe) {
  const aligned = shot.level === 1 && (job.preset === 'M1' || job.preset === 'M3');
  return withShot(browser, { ...opts, aligned }, shot, async (page, checkPage) => {
    const image = opts.fast ? { type: 'jpeg', quality: 95 } : { type: 'png' };
    for (let i = 0; i < shot.frames; i++) {
      if (job.preset === 'M4' && shot.level === 1 && i === 104) {
        await page.evaluate(() => {
          const api = window.__VITREUM__;
          // Shatter a spare piece of floor while the demo's welded fountain fills the chalice.
          api.runDemoScript(api.compileDemo([
            { at: 118, do: 'cut', from: [253, 603], to: [347, 647], dur: 18 },
            { at: 146, do: 'carry', to: [350, 395], dur: 20 },
            { at: 170, do: 'shatter' },
          ]), { base: 'level' });
        });
      }
      await page.evaluate(() => window.__VITREUM__.stepFrame());
      await pipe.write(await page.screenshot(image));
      checkPage();
      if ((i + 1) % FPS === 0 || i + 1 === shot.frames) {
        console.log(`${job.preset ?? 'Capture'} L${shot.level} ${shot.phase}: ${shot.startFrame + i + 1}/${job.frames}`);
      }
    }
    const events = await page.evaluate(() => window.__VITREUM__.getRecordedAudioEvents());
    if (!Array.isArray(events)) throw new Error('getRecordedAudioEvents() must return an array');
    for (const event of events) {
      if (!Number.isInteger(event?.frame) || event.frame < 0 || event.frame >= shot.frames ||
          typeof event.type !== 'string') {
        throw new Error(`Invalid audio event for level ${shot.level}: ${JSON.stringify(event)}`);
      }
    }
    return events;
  });
}

async function offlineEvents(events) {
  if (!events.some(event => event.type === 'loops' || 'x' in event)) return events;
  const { SoundEngine } = await import('../src/audio/soundEngine.ts');
  const sound = new SoundEngine(true);
  try {
    for (const event of events) {
      // SimState audio uses semitones; the offline voices use a frequency ratio.
      sound.onAudio(event.type === 'loops' ? event : { ...event, pitch: 2 ** (event.pitch / 12) });
    }
    return sound.getRecordedAudioEvents();
  } finally {
    sound.dispose();
  }
}

async function captureVideo(browser, tmp, opts, job, signal) {
  const video = join(tmp, `${job.preset ?? 'clip'}.mp4`);
  const json = `${video}.audio.json`;
  const pipe = encoder(video, opts.fast);
  try {
    const events = [];
    for (const shot of job.shots) {
      const recorded = await recordShot(browser, opts, job, shot, pipe);
      for (const event of await offlineEvents(recorded)) {
        events.push({ ...event, frame: shot.startFrame + event.frame });
      }
    }
    await pipe.finish();
    await verify(video, job.frames);
    await writeFile(json, JSON.stringify({
      fps: FPS, frames: job.frames, shots: job.shots, events,
    }, null, 2) + '\n');

    let output = video;
    if (job.preset) {
      output = join(tmp, `${job.preset}_muxed.mp4`);
      const { stdout } = await promisify(execFile)('python', [
        '-B', join(ROOT, 'scripts', 'render_offline_audio.py'), json,
        '--mux', video, '--wav', join(tmp, `${job.preset}.wav`), '--out', output,
      ], { cwd: ROOT, signal, windowsHide: true });
      console.log(stdout.trim());
    }
    signal.throwIfAborted();
    await mkdir(dirname(job.out), { recursive: true });
    await rename(output, job.out);
    await rename(json, `${job.out}.audio.json`);
    console.log(`Verified ${job.frames} frames at ${FPS} fps: ${job.out}\n${events.length} events: ${job.out}.audio.json`);
  } finally {
    await pipe.stop();
  }
}

async function screenshotPair(browser, tmp, opts) {
  const dir = join(ROOT, 'youtube');
  const thumbnails = [['greybox', 'thumb_before.png'], ['final', 'thumb_after.png']];
  for (const [phase, name] of thumbnails) {
    await withShot(browser, { ...opts, autoDemo: true, hideHud: true, aligned: true },
      { level: 1, phase }, async page => {
        await page.evaluate(frame => window.__VITREUM__.stepFrame(frame), THUMBNAIL_FRAME);
        await page.screenshot({ path: join(tmp, name) });
      });
  }
  await mkdir(dir, { recursive: true });
  for (const [, name] of thumbnails) {
    await rename(join(tmp, name), join(dir, name));
    console.log(`L1 tick ${THUMBNAIL_FRAME}: ${join(dir, name)}`);
  }
}

async function capture(opts) {
  const tmp = await makeTempDir('capture-');
  const controller = new AbortController();
  let server, browser;
  const cancel = signal => {
    controller.abort(new Error(`Capture interrupted: ${signal}`));
    void browser?.close().catch(() => {});
  };
  process.on('SIGINT', cancel);
  process.on('SIGTERM', cancel);
  try {
    if (opts.dev) {
      const host = opts.autoPort ? '127.0.0.1' : opts.url.hostname.replace(/^\[|\]$/g, '');
      const port = opts.autoPort ? 0 : Number(opts.url.port || 80);
      server = await startVite(tmp, host, port);
      if (opts.autoPort) opts.url = new URL(`http://${host}:${server.httpServer.address().port}`);
    }
    browser = await launchChromium(tmp, opts.software);
    for (const job of opts.jobs) {
      controller.signal.throwIfAborted();
      await captureVideo(browser, tmp, opts, job, controller.signal);
    }
    controller.signal.throwIfAborted();
    if (opts.pair) await screenshotPair(browser, tmp, opts);
  } catch (error) {
    throw controller.signal.reason ?? error;
  } finally {
    process.off('SIGINT', cancel);
    process.off('SIGTERM', cancel);
    await Promise.allSettled([browser?.close(), server?.close()]);
    await rm(tmp, { recursive: true, force: true, maxRetries: 3 });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const opts = await options();
    if (opts) await capture(opts);
  } catch (err) {
    console.error(`Capture failed: ${err.message}`);
    process.exitCode = 1;
  }
}
