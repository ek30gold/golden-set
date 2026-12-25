/**
 * Plays the built game in a real browser with real pointer events.
 * Usage: npm run build && npm run smoke [scenario ...]
 */
import { chromium } from 'playwright';
import { preview } from 'vite';

const server = await preview({ preview: { port: 0 }, logLevel: 'error' });
const base = server.resolvedUrls.local[0] + '?test&lite';
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });

const assert = (ok, message) => {
  if (!ok) throw new Error(message);
};

async function open(viewport, storage) {
  const context = await browser.newContext({ viewport, hasTouch: true, isMobile: true });
  if (storage !== undefined) await context.addInitScript((s) => sessionStorage.seeded || (localStorage.setItem('golden-set.profile', s), (sessionStorage.seeded = '1')), storage);
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  await page.goto(base);
  await page.waitForFunction(() => window.game, null, { timeout: 30000 });
  return { page, context, problems };
}

/** Watches the ring like a person would and flicks a finger across the canvas. */
const finger = () => {
  const canvas = document.querySelector('#court');
  const fire = (type, x, y) =>
    (type === 'pointerdown' ? canvas : window).dispatchEvent(new PointerEvent(type, { pointerId: 7, clientX: x, clientY: y, bubbles: true, pointerType: 'touch' }));
  window.plan = () => ({ dx: 0, dy: -150 });
  let busy = false;
  let key = '';
  setInterval(() => {
    const g = window.game;
    const m = g.match;
    if (busy || !g.inPlay || g.paused) return;
    const x = innerWidth / 2;
    const y = innerHeight * 0.75;
    if (m.phase === 'ready' && m.server === 0) {
      fire('pointerdown', x, y); // toss
      fire('pointerup', x, y);
      return;
    }
    const cue = m.cue;
    const id = m.phase + m.rally + m.score.points + m.score.games + m.secondServe;
    if (!cue || cue.swung || id === key || m.now < cue.ideal - 0.02) return;
    key = id;
    busy = true;
    const { dx, dy } = window.plan(m);
    fire('pointerdown', x, y);
    let i = 0;
    const t = setInterval(() => {
      i++;
      fire('pointermove', x + (dx * i) / 5, y + (dy * i) / 5);
      if (i < 5) return;
      clearInterval(t);
      fire('pointerup', x + dx, y + dy);
      busy = false;
    }, 16);
  }, 4);
};

const scenarios = {
  async lesson() {
    const { page, problems } = await open({ width: 393, height: 852 });
    await page.getByRole('button', { name: /Lesson/ }).tap();
    await page.evaluate(finger);
    await page.evaluate(() => {
      let n = 0;
      window.plan = () => {
        const step = window.game.coach.step;
        return step === 1 ? { dx: n++ % 2 ? 90 : -90, dy: -140 } : step === 2 ? { dx: 0, dy: 130 } : { dx: 0, dy: -150 };
      };
    });
    await page.getByRole('heading', { name: 'You are ready' }).waitFor({ timeout: 90000 });
    assert(await page.evaluate(() => JSON.parse(localStorage.getItem('golden-set.profile')).coached), 'lesson completion was not saved');
    return problems;
  },

  async tour() {
    const { page, problems } = await open({ width: 852, height: 393 });
    await page.getByRole('button', { name: /World Tour/ }).tap();
    await page.getByRole('button', { name: /Milo Park/ }).tap();
    await page.getByRole('button', { name: 'Play' }).tap();
    await page.evaluate(finger);
    await page.evaluate(() => {
      window.plan = (m) => ({ dx: m.bodies[1].x > 0 ? -70 : 70, dy: -150 });
      // Start near the end. Matches run in real time, and a few deuces would add minutes.
      window.game.match.score.games = [1, 0];
      window.game.match.score.points = [2, 0];
    });
    // Turning the phone mid-point must not disturb anything.
    await page.waitForTimeout(1500);
    await page.setViewportSize({ width: 393, height: 852 });
    await page.locator('.result').waitFor({ timeout: 100000 }).catch(async () => {
      const state = await page.evaluate(() => {
        const { phase, now, server, rally, score } = window.game.match;
        return JSON.stringify({ phase, now, server, rally, points: score.points, games: score.games });
      });
      throw new Error(`the match did not finish: ${state}`);
    });
    const text = await page.locator('.result').innerText();
    assert(/You beat Milo Park/.test(text), `expected to win, saw: ${text.slice(0, 60)}`);
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('golden-set.profile')).stars.milo);
    assert(saved >= 1, 'stars were not saved');
    await page.reload();
    await page.waitForFunction(() => window.game);
    await page.getByRole('button', { name: /World Tour/ }).tap();
    assert(await page.getByRole('button', { name: /Tess Avery/ }).isEnabled(), 'next rival did not unlock after reload');
    return problems;
  },

  async rally() {
    const { page, problems } = await open({ width: 820, height: 1180 });
    await page.getByRole('button', { name: /^Rally/ }).tap();
    await page.evaluate(finger);
    await page.waitForFunction(() => window.game.rally.score >= 40, null, { timeout: 60000 });
    // Pausing freezes the match; resuming carries on.
    await page.getByRole('button', { name: 'Pause' }).tap();
    const t0 = await page.evaluate(() => window.game.match.now);
    await page.waitForTimeout(400);
    assert((await page.evaluate(() => window.game.match.now)) === t0, 'the match kept running while paused');
    await page.getByRole('button', { name: 'Resume' }).tap();
    // Now stop hitting: three misses end the run and store the best score.
    await page.evaluate(() => (window.plan = () => ({ dx: 0, dy: 0 })));
    await page.getByRole('button', { name: 'Go again' }).waitFor({ timeout: 60000 });
    assert(await page.evaluate(() => JSON.parse(localStorage.getItem('golden-set.profile')).bestRally >= 40), 'best rally was not saved');
    return problems;
  },

  async damagedSave() {
    const bad = JSON.stringify({ stars: { milo: 99, nobody: 3 }, upgrades: 'x', kit: -4, settings: null, quick: { opponent: 400 } });
    for (const seed of ['{not json', bad, 'null']) {
      const { page, context, problems } = await open({ width: 393, height: 852 }, seed);
      await page.getByRole('button', { name: /World Tour/ }).waitFor();
      await page.getByRole('button', { name: /Quick match/ }).tap();
      await page.getByRole('button', { name: 'Play' }).tap();
      await page.locator('.board').waitFor();
      assert(problems.length === 0, problems.join('\n'));
      await context.close();
    }
    return [];
  },
};

const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(scenarios);
let failed = false;
await Promise.all(
  names.map(async (n) => {
    const t = Date.now();
    let error;
    try {
      error = (await scenarios[n]()).join('\n');
    } catch (e) {
      error = String(e.message ?? e);
    }
    failed ||= !!error;
    console.log(`${error ? 'FAIL' : 'ok  '} ${n} (${((Date.now() - t) / 1000).toFixed(0)}s)${error ? `\n     ${error}` : ''}`);
  }),
);
await browser.close();
await server.close();
process.exit(failed ? 1 : 0);
