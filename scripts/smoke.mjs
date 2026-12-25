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

/**
 * Two thumbs: one drags the stick toward the ball, the other holds a shot and
 * lets go as the ring closes. Everything goes through real pointer events.
 */
const thumbs = () => {
  const fire = (type, id, x, y) =>
    (type === 'pointerdown' ? document.elementFromPoint(x, y) : window).dispatchEvent(new PointerEvent(type, { pointerId: id, clientX: x, clientY: y, bubbles: true, pointerType: 'touch' }));
  const centre = (sel) => {
    const r = document.querySelector(sel).getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2];
  };
  window.plan = () => ({ shot: 'topspin', aim: 0 });
  window.goal = () => null;
  let stick = null;
  let shot = null;
  const push = (dx, dz) => {
    const on = Math.hypot(dx, dz) > 0.05;
    if (on && !stick) {
      stick = centre('.stick');
      fire('pointerdown', 1, ...stick);
    }
    if (stick) fire('pointermove', 1, stick[0] + dx * 60, stick[1] + dz * 60);
    if (!on && stick) {
      fire('pointerup', 1, ...stick);
      stick = null;
    }
  };
  setInterval(() => {
    const g = window.game;
    const m = g.match;
    if (!g.inPlay || g.paused) return void (stick = shot = null);
    const me = m.bodies[0];
    const go = (x, z) => {
      const d = Math.hypot(x - me.x, z - me.z);
      push(d > 0.4 ? (x - me.x) / d : 0, d > 0.4 ? (z - me.z) / d : 0);
      return d;
    };
    const goal = window.goal();
    if (goal) return void go(goal.x, goal.z);
    if (shot && !m.winding && m.phase === 'ready') {
      fire('pointerup', 2, ...shot); // The point ended with the button still down.
      shot = null;
    }
    if (m.phase === 'ready' && m.server === 0 && !shot) {
      push(0, 0);
      shot = centre('.shot.topspin');
      fire('pointerdown', 2, ...shot);
      return;
    }
    const cue = m.cue;
    const plan = window.plan(m);
    if (!plan) return void push(0, 0);
    if (!cue) {
      if (m.phase === 'dead' && shot) {
        fire('pointerup', 2, ...shot);
        shot = null;
      }
      return void push(0, 0);
    }
    if (shot) {
      push(plan.aim, 0);
      if (m.now >= cue.ideal - 0.02) {
        fire('pointerup', 2, ...shot);
        shot = null;
      }
    } else if (!cue.swung && cue.plan && (go(cue.plan.standX, cue.plan.standZ) < 0.6 || cue.ideal - m.now < 0.35)) {
      // Swipe from the middle for some shots, press the button for the rest.
      const swipe = plan.swipe;
      shot = centre(`.shot.${swipe ? 'topspin' : plan.shot}`);
      fire('pointerdown', 2, ...shot);
      if (swipe) fire('pointermove', 2, shot[0] + swipe[0] * 40, shot[1] + swipe[1] * 40);
    }
  }, 4);
};

const scenarios = {
  async lesson() {
    const { page, problems } = await open({ width: 393, height: 852 });
    await page.getByRole('button', { name: /Lesson/ }).tap();
    await page.evaluate(thumbs);
    await page.evaluate(() => {
      let n = 0;
      const wanted = [{ shot: 'lob', swipe: [0, -1] }, { shot: 'slice' }, { shot: 'drop', swipe: [0, 1] }, { shot: 'flat' }];
      window.goal = () => window.game.coach.step === 0 && window.game.stage.effects.goal;
      window.plan = () => {
        const { step, shots } = window.game.coach;
        if (step === 2) return { shot: 'topspin', aim: Math.floor(n++ / 400) % 2 ? 1 : -1 };
        if (step === 3) return { ...wanted.find((w) => !shots.has(w.shot)), aim: 0 };
        return { shot: 'topspin', aim: 0 };
      };
    });
    // Played in real time, and shared build machines are about half as fast as a laptop.
    const started = Date.now();
    for (let step = 1; step <= 5; step++) {
      await page.waitForFunction((n) => window.game.coach.step >= n || document.querySelector('#screen')?.innerText.includes('You are ready'), step, { timeout: 60000 }).catch(() => {
        throw new Error(`the lesson got stuck on step ${step} of 5`);
      });
      if (process.env.STEPS) console.log(`     lesson step ${step} done at ${((Date.now() - started) / 1000).toFixed(0)}s`);
    }
    await page.getByRole('heading', { name: 'You are ready' }).waitFor({ timeout: 10000 });
    assert(await page.evaluate(() => JSON.parse(localStorage.getItem('golden-set.profile')).coached), 'lesson completion was not saved');
    return problems;
  },

  async tour() {
    const { page, problems } = await open({ width: 852, height: 393 });
    await page.getByRole('button', { name: /World Tour/ }).tap();
    await page.getByRole('button', { name: /Milo Park/ }).tap();
    await page.getByRole('button', { name: 'Play' }).tap();
    await page.evaluate(thumbs);
    await page.evaluate(() => {
      window.plan = (m) => ({ shot: m.rally % 3 ? 'topspin' : 'flat', aim: m.bodies[1].x > 0 ? -0.8 : 0.8 });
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
    await page.evaluate(thumbs);
    await page.waitForFunction(() => window.game.rally.score >= 40, null, { timeout: 60000 });
    // Pausing freezes the match; resuming carries on.
    await page.getByRole('button', { name: 'Pause' }).tap();
    const t0 = await page.evaluate(() => window.game.match.now);
    await page.waitForTimeout(400);
    assert((await page.evaluate(() => window.game.match.now)) === t0, 'the match kept running while paused');
    await page.getByRole('button', { name: 'Resume' }).tap();
    // Now stand still: three misses end the run and store the best score.
    await page.evaluate(() => (window.plan = () => null));
    await page.getByRole('button', { name: 'Go again' }).waitFor({ timeout: 60000 });
    assert(await page.evaluate(() => JSON.parse(localStorage.getItem('golden-set.profile')).bestRally >= 40), 'best rally was not saved');
    return problems;
  },

  async damagedSave() {
    const bad = JSON.stringify({ stars: { milo: 99, nobody: 3 }, upgrades: 'x', kit: -4, settings: { runForMe: 'yes' }, quick: { opponent: 400 } });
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
