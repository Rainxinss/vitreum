#!/usr/bin/env node
import assert from 'node:assert/strict';
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import {
  PHASES, TMP, VIEW, launchChromium, makeTempDir, readDemoTicks, startVite,
} from './capture_milestone.mjs';

const QA = join(TMP, 'qa');
const VIEWPORTS = [VIEW, { width: 1280, height: 720 }, { width: 844, height: 390 }];
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];

function options() {
  const { values } = parseArgs({
    options: {
      help: { type: 'boolean', short: 'h' },
      url: { type: 'string' },
      preview: { type: 'boolean' },
    },
  });
  if (values.help) {
    console.log('node scripts/verify.mjs [--url http://localhost:5173 | --preview]\n' +
      'Starts a local Vite dev server by default. --preview serves an existing production build.');
    return;
  }
  assert(!(values.url && values.preview), 'Use --url or --preview, not both');
  const url = values.url && new URL(values.url);
  assert(!url || ['http:', 'https:'].includes(url.protocol), 'Expected an HTTP(S) URL');
  return { url, preview: values.preview };
}

async function openGame(page, url) {
  const response = await page.goto(url.href, { waitUntil: 'domcontentloaded' });
  assert(response?.ok(), `HTTP ${response?.status()} at ${url}`);
  await page.waitForFunction(() => {
    const api = window.__VITREUM__;
    return ['setCaptureMode', 'setVisualPhase', 'getVisualPhase', 'loadLevel', 'stepFrame',
      'getSummary', 'getStateHash', 'getState'].every(method => typeof api?.[method] === 'function');
  }, null, { timeout: 15000 });
  await page.evaluate(async () => {
    await window.__VITREUM__.ready;
    await document.fonts.ready;
  });
}

async function runDemo(page, level, ticks) {
  return page.evaluate(async ({ level, ticks }) => {
    const api = window.__VITREUM__;
    await api.loadLevel(level, { autoDemo: true });
    const start = api.getSummary();
    const bossPhases = new Set();
    let wonTick;
    while (api.getState().tick < ticks) {
      const { tick, boss, status, winFrame } = api.getState();
      if (boss) bossPhases.add(boss.phase);
      const step = status === 'playing' && winFrame >= 0 ? 1 : Math.min(30, ticks - tick);
      api.stepFrame(step);
      const state = api.getState();
      if (state.tick !== tick + step) throw new Error(`L${level}: tick ${state.tick}, expected ${tick + step}`);
      if (state.status === 'won') wonTick ??= state.tick;
    }
    return { start, end: api.getSummary(), hash: api.getStateHash(), bossPhases: [...bossPhases], wonTick };
  }, { level, ticks });
}

async function checkDemo(page, level, ticks) {
  const first = await runDemo(page, level, ticks);
  const { start, end, hash, bossPhases, wonTick } = first;
  assert.equal(start.levelId, level, `L${level} loaded L${start.levelId}`);
  assert.equal(start.tick, 0, `L${level} did not start at tick zero`);
  assert.equal(end.levelId, level, `L${level} changed levels during the demo`);
  assert.equal(end.status, 'won', `L${level} at frame ${end.tick}, ${end.cutsUsed} cuts, winFrame ${end.winFrame}`);
  assert(Number.isInteger(end.winFrame) && end.winFrame >= 0 && end.winFrame < ticks - 60,
    `L${level}: winFrame ${end.winFrame} outside the ${ticks}-frame budget with a 60-frame victory hold`);
  assert(Number.isInteger(end.cutsUsed) && end.cutsUsed > 0 && end.cutsUsed <= end.cutBudget,
    `L${level}: invalid cut count ${end.cutsUsed}/${end.cutBudget}`);
  assert.match(hash, /\S/, `L${level}: empty state hash`);
  if (level === 6) assert.deepEqual(bossPhases, [1, 2, 3], 'Boss demo must visit all three phases');
  const replay = await runDemo(page, level, ticks);
  assert.equal(replay.hash, hash, `L${level}: replay hash changed`);
  assert.equal(replay.wonTick, wonTick, `L${level}: replay won at a different tick`);
  assert.deepEqual(replay.end, end, `L${level}: replay summary changed`);
  console.log(`L${level}: won at tick ${wonTick} (winFrame ${end.winFrame}), ${end.cutsUsed} cuts, hash ${hash}`);
}

async function checkCanvas(page, name) {
  const image = await page.locator('canvas#app').screenshot({ path: join(QA, `${name}.png`) });
  const sample = await page.evaluate(async data => {
    // Inspect compositor pixels: a WebGL backbuffer may already have been cleared.
    const png = new Blob([Uint8Array.from(atob(data), ch => ch.charCodeAt(0))], { type: 'image/png' });
    const bitmap = await createImageBitmap(png);
    const canvas = new OffscreenCanvas(96, 54);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    const values = [];
    for (let i = 0; i < pixels.length; i += 4) {
      values.push(Math.max(pixels[i], pixels[i + 1], pixels[i + 2]));
    }
    values.sort((a, b) => a - b);
    return { low: values[Math.floor(values.length * 0.01)], high: values[Math.floor(values.length * 0.99)] };
  }, image.toString('base64'));
  assert(sample.high > 24 && sample.high - sample.low > 12,
    `${name}: blank or black canvas (pixel percentiles ${sample.low}–${sample.high})`);
}

async function checkPhase(page, phase, ticks) {
  const transition = await page.evaluate(async phase => {
    const api = window.__VITREUM__;
    await api.loadLevel(1, { autoDemo: true });
    const before = api.getStateHash();
    await api.setVisualPhase(phase);
    const after = api.getStateHash();
    api.stepFrame();
    return { before, after, phase: api.getVisualPhase() };
  }, phase);
  assert.equal(transition.phase, phase);
  assert.equal(transition.after, transition.before, `${phase} transition changed the simulation`);
  await checkCanvas(page, `phase-${phase}-001`);
  await page.evaluate(() => window.__VITREUM__.stepFrame(139));
  await checkCanvas(page, `phase-${phase}-140`);
  return page.evaluate(remaining => {
    const api = window.__VITREUM__;
    api.stepFrame(remaining);
    return api.getStateHash();
  }, ticks - 140);
}

async function checkWaterLaw(page) {
  const result = await page.evaluate(async () => {
    const api = window.__VITREUM__;
    await api.loadLevel(1);
    // Weld the specified 4×4 fountain pane to the left of the flame curtain for a clear 375 px flight.
    api.runDemoScript(api.compileDemo([
      { at: 40, do: 'cut', from: [130, 80], to: [220, 170], dur: 26 },
      { at: 76, do: 'rotate', dir: -1 },
      { at: 84, do: 'carry', to: [250, 275], dur: 40 },
      { at: 126, do: 'place' },
    ]), { base: 'level' });
    api.stepFrame(132);
    const fountain = api.getState().entities.find(entity => entity.kind === 'spout');
    if (!fountain || fountain.dir !== 0 || Math.abs(fountain.x - 212.5) > 0.01 ||
        Math.abs(fountain.y - 287.5) > 0.01) {
      throw new Error('Law 1: rotated fountain was not welded at (212.5, 287.5)');
    }
    const exitX = 300;
    const speeds = [];
    const drops = [];
    const exits = new Map();
    const sample = () => new Map(api.getState().fluids.filter(p => p.source === fountain.id)
      .map(({ id, x, y, vx, vy }) => [id, { x, y, speed: Math.hypot(vx, vy) }]));
    let previous = sample();
    for (let tick = 132; tick < 360; tick += 4) {
      api.stepFrame(4);
      const current = sample();
      for (const [id, particle] of current) {
        const before = previous.get(id);
        if (!before || particle.x <= before.x) continue;
        const crosses = x => before.x <= x && particle.x > x;
        const at = (key, x) => before[key] + (particle[key] - before[key]) *
          (x - before.x) / (particle.x - before.x);
        if (crosses(exitX)) {
          exits.set(id, at('y', exitX));
          speeds.push(at('speed', exitX));
        }
        if (crosses(exitX + 375) && exits.has(id)) {
          drops.push(at('y', exitX + 375) - exits.get(id));
        }
      }
      previous = current;
    }
    const median = values => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
    return { speed: median(speeds), drop: median(drops), samples: drops.length };
  });
  assert(result.samples >= 5, `Law 1: only ${result.samples} water particles reached the measurement line`);
  assert(Math.abs(result.speed - 497) <= 15, `Law 1: exit speed ${result.speed} px/s, expected 497 ± 15`);
  assert(Math.abs(result.drop - 256) <= 20, `Law 1: drop ${result.drop} px, expected 256 ± 20`);
  console.log(`Law 1: ${result.speed.toFixed(1)} px/s exit, ${result.drop.toFixed(1)} px drop (${result.samples} particles)`);
}

async function checkLayout(page, rootSelector, name) {
  await page.screenshot({ path: join(QA, `${name}.png`), animations: 'disabled' });
  const issues = await page.evaluate(selector => {
    const root = document.querySelector(selector);
    const problems = [];
    const tolerance = 2;
    const bounds = root.getBoundingClientRect();
    const panel = root instanceof HTMLDialogElement;
    const verticalScroll = panel && ['auto', 'scroll'].includes(getComputedStyle(root).overflowY);
    const width = document.documentElement.clientWidth;
    const height = document.documentElement.clientHeight;
    const outside = (box, outer, vertical = true) =>
      box.left < outer.left - tolerance || box.right > outer.right + tolerance ||
      (vertical && (box.top < outer.top - tolerance || box.bottom > outer.bottom + tolerance));
    const viewport = { left: 0, top: 0, right: width, bottom: height };
    if (outside(bounds, viewport)) problems.push(`${selector} outside viewport`);
    if (document.documentElement.scrollWidth > width + tolerance ||
        document.documentElement.scrollHeight > height + tolerance) {
      problems.push('document overflows viewport');
    }
    if (panel && root.scrollWidth > root.clientWidth + tolerance) problems.push('dialog overflows horizontally');
    if (panel && !verticalScroll && root.scrollHeight > root.clientHeight + tolerance) {
      problems.push('dialog content is clipped vertically');
    }

    const elements = [...root.querySelectorAll([
      'button', 'input', 'output', 'legend', 'h1', 'h2', '[data-i18n]',
      '.hud-left', '.hud-right', '#control-strip', '.counter', '#stars', '.rose',
    ].join(','))].filter(element => element.checkVisibility({ visibilityProperty: true }));
    if (!elements.length) problems.push(`${selector} has no visible controls or labels`);
    const label = el => el.id || el.dataset.i18n || el.getAttribute('data-action') || el.tagName;
    const checkText = (el, rect) => {
      const text = document.createRange();
      for (const node of el.childNodes) {
        if (node.nodeType !== Node.TEXT_NODE || !node.textContent.trim()) continue;
        text.selectNode(node);
        if ([...text.getClientRects()].some(line => outside(line, rect))) {
          problems.push(`${label(el)} text overflows its bounds`);
        }
      }
    };
    const boxes = elements.map(el => ({ el, rect: el.getBoundingClientRect() }));
    for (const [index, { el, rect }] of boxes.entries()) {
      if (!rect.width || !rect.height) problems.push(`${label(el)} has zero size`);
      if (outside(rect, viewport, !verticalScroll) || (panel && outside(rect, bounds, !verticalScroll))) {
        problems.push(`${label(el)} is clipped`);
      }
      checkText(el, rect);
      for (let other = index + 1; other < boxes.length; other++) {
        const { el: peer, rect: b } = boxes[other];
        if (el.contains(peer) || peer.contains(el)) continue;
        const overlapX = Math.min(rect.right, b.right) - Math.max(rect.left, b.left);
        const overlapY = Math.min(rect.bottom, b.bottom) - Math.max(rect.top, b.top);
        if (overlapX > tolerance && overlapY > tolerance) problems.push(`${label(el)} overlaps ${label(peer)}`);
      }
    }
    return problems;
  }, rootSelector);
  assert.equal(issues.length, 0, `${name}: ${issues.join('; ')}`);
}

async function checkLanguage(page, button, lang, texts) {
  await page.locator(button).click();
  await page.waitForFunction(lang => document.documentElement.lang === lang, lang);
  for (const [selector, expected] of Object.entries(texts)) {
    assert.equal((await page.locator(selector).innerText()).trim(), expected, `${lang} ${selector}`);
  }
}

async function checkUi(page, viewport, report) {
  const size = `${viewport.width}x${viewport.height}`;
  const layout = (selector, state) => report(`${size} ${state}`, () => checkLayout(page, selector, `${size}-${state}`));
  await page.locator('#title-screen').waitFor({ state: 'visible' });
  await layout('#title-screen', 'title-en');
  await report(`${size} EN → TR → EN`, async () => {
    assert.equal(await page.locator('html').getAttribute('lang'), 'en');
    await checkLanguage(page, '#title-lang-btn', 'tr', {
      '#play-btn': 'Oyna', '#level-select-btn': 'Bölüm Seç',
    });
    await layout('#title-screen', 'title-tr');
    await checkLanguage(page, '#title-lang-btn', 'en', {
      '#play-btn': 'Play', '#level-select-btn': 'Level Select',
    });
  });

  await page.locator('#title-screen [data-action="settings"]').click();
  await layout('#settings', 'settings');
  await page.locator('#settings .back').click();
  for (let level = 1; level <= ROMAN.length; level++) {
    await report(`${size} load L${level}`, async () => {
      const menu = page.locator('#level-select');
      if (!await menu.isVisible()) {
        await page.locator('#level-select-btn:visible, #levels-btn:visible').click();
      }
      if (level === 1) await layout('#level-select', 'level-select');
      await menu.locator(`[data-level="${level}"]`).click();
      await page.waitForFunction(level => window.__VITREUM__.getSummary().levelId === level, level);
      await page.locator('#hud').waitFor({ state: 'visible' });
      assert.equal(await page.locator('#level-number').textContent(), ROMAN[level - 1]);
      await layout('#hud', `hud-l${level}-en`);
    });
  }
  await report(`${size} HUD language`, async () => {
    await checkLanguage(page, '#lang-btn', 'tr', { '#level-name': 'Atölye' });
    await layout('#hud', 'hud-l7-tr');
    await checkLanguage(page, '#lang-btn', 'en', { '#level-name': 'The Workshop' });
  });
  await page.locator('#pause-btn').click();
  await layout('#pause-menu', 'pause');
  await page.locator('#resume-btn').click();
}

async function verify(opts) {
  const tmp = await makeTempDir('verify-');
  const failures = [];
  const consoleErrors = [];
  const pageErrors = [];
  let browser, server;
  async function report(label, check) {
    try {
      const result = await check();
      console.log(`PASS ${label}`);
      return result;
    } catch (error) {
      failures.push(`${label}: ${error.message}`);
      console.error(`FAIL ${failures.at(-1)}`);
    }
  }
  async function testPage(viewport, mobile, check) {
    const context = await browser.newContext({
      viewport, deviceScaleFactor: 1, isMobile: mobile, hasTouch: mobile, reducedMotion: 'reduce',
    });
    context.on('console', message => {
      if (message.type() === 'error') consoleErrors.push(`${message.location().url} ${message.text()}`);
    });
    context.on('page', page => page.on('pageerror', error => pageErrors.push(error.message)));
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(8000);
      await openGame(page, opts.url);
      await check(page);
    } finally {
      await context.close();
    }
  }
  try {
    const budgets = await readDemoTicks();
    await mkdir(QA, { recursive: true });
    if (!opts.url) {
      server = await startVite(tmp, '127.0.0.1', 0, opts.preview);
      opts.url = new URL(`http://127.0.0.1:${server.httpServer.address().port}`);
    }
    browser = await launchChromium(tmp, true);
    console.log(`QA: ${opts.url.href}`);
    await report('automation API', () => testPage(VIEW, false, async page => {
      await page.evaluate(async () => {
        const api = window.__VITREUM__;
        await api.setCaptureMode(true);
        await api.setVisualPhase('final');
        await api.setHudVisible(false);
      });
      for (let level = 1; level <= 6; level++) {
        await report(`L${level} deterministic victory`, () => checkDemo(page, level, budgets[level - 1]));
      }
      await report('L7 Workshop', async () => {
        const summary = await page.evaluate(async () => {
          const api = window.__VITREUM__;
          await api.loadLevel(7);
          api.stepFrame();
          return api.getSummary();
        });
        assert.equal(summary.levelId, 7);
        assert.equal(summary.status, 'playing');
        await checkCanvas(page, 'workshop');
      });
      const hashes = new Map();
      for (const phase of PHASES) {
        await report(`${phase} transition and canvas`, async () => {
          const hash = await checkPhase(page, phase, budgets[0]);
          hashes.set(phase, hash);
        });
      }
      await report('phase-independent Level 1 state', () => {
        assert.equal(hashes.size, PHASES.length, 'A visual phase failed');
        assert.match(hashes.get('greybox'), /\S/);
        assert.equal(new Set(hashes.values()).size, 1, JSON.stringify(Object.fromEntries(hashes)));
      });
      await report('Law 1 fountain', () => checkWaterLaw(page));
    }));
    for (const [index, viewport] of VIEWPORTS.entries()) {
      const size = `${viewport.width}x${viewport.height}`;
      await report(`${size} live UI`, () => testPage(viewport, index === 2, page => checkUi(page, viewport, report)));
    }
    await report('0 console errors', () => assert.equal(consoleErrors.length, 0, consoleErrors.join('\n')));
    await report('0 pageerrors', () => assert.equal(pageErrors.length, 0, pageErrors.join('\n')));
    console.log(`Screenshots: ${QA}`);
    if (failures.length) throw new Error(`${failures.length} QA check(s) failed`);
  } finally {
    await Promise.allSettled([browser?.close(), server?.close()]);
    await rm(tmp, { recursive: true, force: true, maxRetries: 3 });
  }
}

try {
  const opts = options();
  if (opts) await verify(opts);
} catch (error) {
  console.error(`Verification failed: ${error.message}`);
  process.exitCode = 1;
}
