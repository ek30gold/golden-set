import { describe, expect, it } from 'vitest';
import { nextEvent, posAt, solveShot, predict } from '../src/sim/ballistics';
import { SURFACES, inCourt, inServiceBox, netHeight, serviceBoxSign, HALF_LENGTH, HALF_WIDTH } from '../src/sim/court';
import { Score } from '../src/sim/score';
import { Match, SWING_LEAD, EARLIEST, type MatchOptions } from '../src/sim/match';
import { BASE_STATS, TOUR, FORMATS, tourFormat } from '../src/sim/roster';
import { playWithBot } from './bot';

const options = (over: Partial<MatchOptions> = {}): MatchOptions => ({
  mode: 'match',
  surface: SURFACES.hard,
  format: { games: 2, tiebreakTo: 5 },
  players: [
    { name: 'You', stats: BASE_STATS },
    { name: TOUR[0]!.opponents[1]!.name, stats: TOUR[0]!.opponents[1]!.stats },
  ],
  human: [true, false],
  firstServer: 0,
  forgiveness: 1.3,
  autoRun: true,
  ...over,
});

describe('ballistics', () => {
  it('lands exactly on target and clears the net', () => {
    for (const speed of [9, 15, 22, 30, 40])
      for (const y of [0.4, 1, 2.8])
        for (const tx of [-3.5, 0, 3.5]) {
          const leg = solveShot(0, { from: [1, y, 12], target: [tx, -9], speed, top: 0.5, side: 0.6, clearance: 0.3 });
          const e = nextEvent(leg, SURFACES.hard)!;
          expect(e.type).toBe('bounce');
          expect(e.pos[0]).toBeCloseTo(tx, 3);
          expect(e.pos[2]).toBeCloseTo(-9, 3);
          const p = posAt(leg, -leg.p[2] / leg.v[2]);
          expect(p[1]).toBeGreaterThan(netHeight(p[0]) + 0.29);
        }
  });

  it('stops a ball that is too low at the net', () => {
    const e = nextEvent({ t0: 0, p: [0, 0.6, 5], v: [0, 1, -20], a: [0, -7.2, 0], top: 0 }, SURFACES.hard)!;
    expect(e.type).toBe('net');
    expect(Math.sign(e.next.p[2])).toBe(1);
  });

  it('always comes to rest', () => {
    const leg = solveShot(0, { from: [0, 1, 12], target: [2, -9], speed: 25, top: 0, side: 0, clearance: 0.3 });
    let cur = leg;
    let last = '';
    for (let i = 0; i < 60; i++) {
      const e = nextEvent(cur, SURFACES.clay);
      if (!e) break;
      last = e.type;
      cur = e.next;
    }
    expect(last).toBe('stop');
    expect(predict(leg, SURFACES.clay, 2).events.filter((e) => e.type === 'bounce')).toHaveLength(2);
  });
});

describe('court', () => {
  it('counts the lines as in and beyond them as out', () => {
    expect(inCourt(HALF_WIDTH, -HALF_LENGTH, 1)).toBe(true);
    expect(inCourt(HALF_WIDTH + 0.2, -5, 1)).toBe(false);
    expect(inCourt(0, -HALF_LENGTH - 0.2, 1)).toBe(false);
    expect(inCourt(0, 5, 1)).toBe(false);
  });
  it('sends serves to the diagonal box', () => {
    expect(serviceBoxSign(0, true)).toBe(-1);
    expect(serviceBoxSign(1, true)).toBe(1);
    expect(inServiceBox(-2, -5, 0, true)).toBe(true);
    expect(inServiceBox(2, -5, 0, true)).toBe(false);
    expect(inServiceBox(-2, -7, 0, true)).toBe(false);
  });
});

describe('scoring', () => {
  const win = (s: Score, side: 0 | 1, n: number) => {
    let r = {};
    for (let i = 0; i < n; i++) r = s.pointTo(side);
    return r;
  };
  it('plays deuce and advantage', () => {
    const s = new Score({ games: 6, tiebreakTo: 7 }, 0);
    win(s, 0, 3);
    win(s, 1, 3);
    expect(s.call(['A', 'B'])).toBe('Deuce');
    s.pointTo(1);
    expect(s.pointText()).toEqual(['40', 'AD']);
    s.pointTo(0);
    expect(s.pointText()).toEqual(['40', '40']);
    win(s, 0, 2);
    expect(s.games).toEqual([1, 0]);
    expect(s.server).toBe(1);
  });
  it('needs two clear games in a full set and breaks at six all', () => {
    const s = new Score({ games: 6, tiebreakTo: 7 }, 0);
    for (let i = 0; i < 5; i++) {
      win(s, 0, 4);
      win(s, 1, 4);
    }
    win(s, 0, 4);
    expect(s.winner).toBeNull();
    expect(win(s, 1, 4)).toMatchObject({ tiebreakStarted: true });
    win(s, 0, 6);
    win(s, 1, 6);
    s.pointTo(0);
    expect(s.winner).toBeNull();
    expect(s.pointTo(0)).toMatchObject({ match: 0 });
  });
  it('rotates tiebreak serve 1-2-2', () => {
    const s = new Score({ games: 0, tiebreakTo: 7 }, 0);
    const order = [];
    for (let i = 0; i < 6; i++) {
      order.push(s.server);
      s.pointTo((i % 2) as 0 | 1);
    }
    expect(order).toEqual([0, 1, 1, 0, 0, 1]);
  });
  it('spots break and match points', () => {
    const s = new Score({ games: 2, tiebreakTo: 5 }, 0);
    win(s, 1, 3);
    expect(s.isBreakPoint()).toBe(true);
    s.pointTo(1);
    win(s, 1, 3);
    expect(s.isMatchPoint(1)).toBe(true);
    expect(s.isMatchPoint(0)).toBe(false);
  });
});

describe('match', () => {
  it('finishes every format against every opponent without stalling', () => {
    for (const stop of TOUR)
      for (const o of stop.opponents)
        for (const f of [...FORMATS.slice(0, 3).map((x) => x.format), tourFormat(2)]) {
          const { m, log } = playWithBot(
            options({ format: f, surface: SURFACES[stop.surface], players: [{ name: 'You', stats: BASE_STATS }, o] }),
            0.07,
            7,
          );
          expect(m.phase, `${o.id} ${f.games}`).toBe('over');
          expect(log.filter((e) => e.type === 'point')).toHaveLength(m.stats[0].points + m.stats[1].points);
        }
  });

  it('is deterministic for a seed', () => {
    const a = playWithBot(options(), 0.08, 42);
    const b = playWithBot(options(), 0.08, 42);
    expect(a.m.now).toBe(b.m.now);
    expect(a.log).toEqual(b.log);
  });

  it('charges a double fault after two misses and never before', () => {
    const { log } = playWithBot(options({ format: { games: 4, tiebreakTo: 7 } }), 0.2, 3);
    let faults = 0;
    for (const e of log) {
      if (e.type === 'fault') faults++;
      if (e.type === 'point') {
        if (e.reason === 'doubleFault') expect(faults).toBe(1);
        faults = 0;
      }
    }
  });

  it('gives the point away when the human never swings', () => {
    const m = new Match(options({ firstServer: 1, seed: 5 }));
    const log = [];
    while (m.phase !== 'over' && m.now < 600) {
      m.press();
      m.step(1 / 120);
      log.push(...m.drainEvents());
    }
    const pts = log.filter((e) => e.type === 'point');
    expect(pts.length).toBeGreaterThan(3);
    expect(pts.filter((e) => e.type === 'point' && e.to === 0 && e.reason !== 'doubleFault')).toHaveLength(0);
  });

  it('ignores a wild early swipe instead of wasting the shot', () => {
    const m = new Match(options({ mode: 'rally', firstServer: 1, seed: 5 }));
    while (!m.cue?.plan) m.step(1 / 120);
    const cue = m.cue!;
    if (cue.plan!.t - m.now > EARLIEST) {
      m.swing({ at: m.now, angle: 0, power: 0.5, curve: 0, touch: false });
      expect(m.cue!.swung).toBe(false);
      expect(m.drainEvents().some((e) => e.type === 'tooEarly')).toBe(true);
    }
    while (m.now < m.cue!.ideal) m.step(1 / 120);
    m.swing({ at: m.now, angle: 0, power: 0.5, curve: 0, touch: false });
    for (let i = 0; i < 60; i++) m.step(1 / 120);
    const hit = m.drainEvents().find((e) => e.type === 'hit' && e.side === 0);
    expect(hit).toMatchObject({ grade: 'perfect' });
    expect(SWING_LEAD).toBeLessThan(EARLIEST);
  });

  it('works in manual movement mode', () => {
    const m = new Match(options({ mode: 'rally', autoRun: false, firstServer: 1, seed: 9 }));
    let hits = 0;
    while (m.now < 40) {
      const cue = m.cue;
      if (cue?.plan) {
        m.moveTo(cue.plan.ball[0] - 0.7, 12.4);
        if (m.now >= cue.ideal) m.swing({ at: m.now, angle: 0, power: 0.5, curve: 0, touch: false });
      }
      m.step(1 / 120);
      hits += m.drainEvents().filter((e) => e.type === 'hit' && e.side === 0).length;
    }
    expect(hits).toBeGreaterThan(5);
  });
});
