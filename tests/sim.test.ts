import { describe, expect, it } from 'vitest';
import { G, fly, nextEvent, posAt, predict, solveShot, velAt, type Leg } from '../src/sim/ballistics';
import { SURFACES, inCourt, inServiceBox, netHeight, serviceBoxSign, HALF_LENGTH, HALF_WIDTH } from '../src/sim/court';
import { Score } from '../src/sim/score';
import { Match, SWING_LEAD, type MatchOptions, type ShotType } from '../src/sim/match';
import { BASE_STATS, TOUR, FORMATS, tourFormat } from '../src/sim/roster';
import { playWithBot, SKILLS } from './bot';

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
  autoRun: false,
  footwork: 0.6,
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
          let t = 0;
          while (posAt(leg, t)[2] > 0) t += 1e-5;
          const p = posAt(leg, t);
          expect(p[1]).toBeGreaterThan(netHeight(p[0]) + 0.29);
        }
  });

  const peak = (leg: Leg, until: number) => {
    let y = 0;
    for (let t = leg.t0; t < until; t += 0.005) y = Math.max(y, posAt(leg, t)[1]);
    return y;
  };

  it('flies and bounces a rally drive like a real one, not a moonball', () => {
    expect(G).toBeCloseTo(9.81);
    for (const surface of Object.values(SURFACES)) {
      const leg = solveShot(0, { from: [0, 1, 12.5], target: [2, -8.5], speed: 23, top: 0.9, side: 0, clearance: 0.45 });
      const land = nextEvent(leg, surface)!;
      expect(land.t).toBeLessThan(1);
      const apex = peak(leg, land.t);
      expect(apex).toBeLessThan(2.1);
      // Comes up between the thigh and the shoulder, and clearly lower than it fell from.
      const hop = peak(land.next, nextEvent(land.next, surface)!.t);
      expect(hop).toBeGreaterThan(0.6);
      expect(hop).toBeLessThan(Math.min(1.5, apex * 0.8));
    }
  });

  it('loses speed to the air and falls more steeply than it rose', () => {
    const leg = solveShot(0, { from: [0, 1, 12.5], target: [0, -9], speed: 24, top: 0.9, side: 0, clearance: 0.4 });
    const v = velAt(leg, nextEvent(leg, SURFACES.hard)!.t);
    expect(Math.hypot(...v)).toBeLessThan(Math.hypot(...leg.v) * 0.8);
    expect(Math.atan2(-v[1], Math.abs(v[2]))).toBeGreaterThan(Math.atan2(leg.v[1], Math.abs(leg.v[2])) * 1.3);
  });

  it('dips topspin, floats slice, and bounces them differently', () => {
    const base = { from: [0, 1, 12.5] as [number, number, number], target: [0, -8] as [number, number], speed: 18, side: 0, clearance: 0.2 };
    const top = nextEvent(solveShot(0, { ...base, top: 0.9 }), SURFACES.hard)!;
    const slice = nextEvent(solveShot(0, { ...base, top: -0.65 }), SURFACES.hard)!;
    expect(top.impact).toBeGreaterThan(slice.impact * 1.3);
    expect(top.next.v[1]).toBeGreaterThan(slice.next.v[1] * 1.5);
    const flat = nextEvent(solveShot(0, { ...base, speed: 27, top: 0.25 }), SURFACES.hard)!;
    const hop = (l: Leg) => peak(l, nextEvent(l, SURFACES.hard)!.t);
    expect(hop(slice.next)).toBeLessThan(hop(flat.next));
  });

  it('stops a ball that is too low at the net', () => {
    const e = nextEvent(fly(0, [0, 0.6, 5], [0, 1, -20]), SURFACES.hard)!;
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
  it('finishes every format against every opponent without stalling', { timeout: 30000 }, () => {
    for (const stop of TOUR)
      for (const o of stop.opponents)
        for (const f of [...FORMATS.slice(0, 3).map((x) => x.format), tourFormat(2)]) {
          const { m, log } = playWithBot(
            options({ format: f, surface: SURFACES[stop.surface], players: [{ name: 'You', stats: BASE_STATS }, o] }),
            SKILLS.good,
            7,
          );
          expect(m.phase, `${o.id} ${f.games}`).toBe('over');
          expect(log.filter((e) => e.type === 'point')).toHaveLength(m.stats[0].points + m.stats[1].points);
        }
  });

  it('is deterministic for a seed', () => {
    const a = playWithBot(options(), SKILLS.casual, 42);
    const b = playWithBot(options(), SKILLS.casual, 42);
    expect(a.m.now).toBe(b.m.now);
    expect(a.log).toEqual(b.log);
  });

  it('charges a double fault after two misses and never before', () => {
    const { log } = playWithBot(options({ format: { games: 4, tiebreakTo: 7 } }), SKILLS.novice, 3);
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
      // Tap to toss when serving, then do nothing.
      if (m.phase === 'ready') {
        m.press('topspin');
        m.release();
      }
      m.step(1 / 120);
      log.push(...m.drainEvents());
    }
    const pts = log.filter((e) => e.type === 'point');
    expect(pts.length).toBeGreaterThan(3);
    expect(pts.filter((e) => e.type === 'point' && e.to === 0 && e.reason !== 'doubleFault')).toHaveLength(0);
  });

  /** Runs a rally feed up to the first human strike, acting through `play`. */
  const strike = (play: (m: Match) => void, over: Partial<MatchOptions> = {}) => {
    const m = new Match(options({ mode: 'rally', firstServer: 1, seed: 5, ...over }));
    while (m.now < 12) {
      play(m);
      m.step(1 / 120);
      const hit = m.drainEvents().find((e) => e.type === 'hit' && e.side === 0);
      if (hit?.type === 'hit') return { hit, m };
    }
    return { hit: null, m };
  };
  const hold = (shot: ShotType, stick: [number, number], when = 0) => (m: Match) => {
    const cue = m.cue;
    if (!cue || cue.swung) return;
    m.setStick(...stick);
    if (!m.winding) m.press(shot);
    else if (m.now >= cue.ideal + when) m.release();
  };

  it('grades a release on the ring as perfect and a held button as late', () => {
    expect(strike(hold('topspin', [0, 0])).hit).toMatchObject({ grade: 'perfect', shot: 'topspin' });
    expect(strike(hold('topspin', [0, 0], 9)).hit).toMatchObject({ grade: 'late' });
    expect(strike(hold('topspin', [0, 0], -0.4)).hit).toMatchObject({ grade: 'early' });
  });

  it('aims with the stick and gives each shot its own flight', () => {
    expect(strike(hold('topspin', [1, 0])).hit!.target[0]).toBeGreaterThan(2.5);
    expect(strike(hold('topspin', [-1, 0])).hit!.target[0]).toBeLessThan(-2.5);
    const of = (shot: ShotType) => strike(hold(shot, [0, 0])).hit!;
    expect(of('flat').speed).toBeGreaterThan(of('topspin').speed);
    expect(of('topspin').speed).toBeGreaterThan(of('slice').speed);
    expect(of('drop').target[1]).toBeGreaterThan(-4.5);
    expect(of('lob').target[1]).toBeLessThan(-8);
  });

  it('runs where the stick points and stops when it is let go', () => {
    const m = new Match(options({ firstServer: 1, seed: 5 }));
    for (let i = 0; i < 60; i++) m.step(1 / 120);
    const from = m.bodies[0].x;
    m.setStick(-1, 0);
    for (let i = 0; i < 60; i++) m.step(1 / 120);
    expect(m.bodies[0].x).toBeLessThan(from - 1.5);
    m.setStick(0, 0);
    for (let i = 0; i < 40; i++) m.step(1 / 120);
    const rest = m.bodies[0].x;
    for (let i = 0; i < 20; i++) m.step(1 / 120);
    expect(Math.abs(m.bodies[0].x - rest)).toBeLessThan(0.1);
  });

  it('runs to the ball by itself only when asked to', () => {
    const idle = (autoRun: boolean) => {
      const m = new Match(options({ mode: 'rally', firstServer: 1, seed: 5, autoRun, footwork: 0 }));
      m.bodies[0].x = m.bodies[0].tx = -4;
      while (!m.cue?.plan) m.step(1 / 120);
      m.bodies[0].x = -4;
      const goal = m.cue!.plan!.t;
      while (m.now < goal - 0.05 && m.cue?.plan) m.step(1 / 120);
      return m.bodies[0].x;
    };
    expect(idle(true)).toBeGreaterThan(-2.5);
    expect(idle(false)).toBeLessThan(-3.5);
  });

  it('only serves from behind the baseline, wherever the last point ended', () => {
    for (const side of [0, 1] as const) {
      for (const tap of [false, true]) {
        const m = new Match(options({ firstServer: side, seed: 3 }));
        // Stranded at the net, with the stick pushed forward and then let go.
        m.bodies[side].z = side === 0 ? 2 : -2;
        m.setStick(0, -1);
        let pressed = false;
        while (m.phase === 'ready' && m.now < 8) {
          if (m.now > 0.4) m.setStick(0, 0);
          if (side === 0 && m.now > 0.5 && !pressed) {
            m.press('flat');
            if (tap) m.release();
            pressed = true;
          }
          m.step(1 / 120);
        }
        expect(m.phase).toBe('toss');
        expect(Math.abs(m.bodies[side].z)).toBeGreaterThan(HALF_LENGTH);
        if (side === 0) expect(!!m.winding).toBe(!tap);
      }
    }
  });

  it('makes corners and bad timing risky, and the middle safe', () => {
    const outs = (stick: [number, number], when: number) => {
      let missed = 0;
      for (let seed = 1; seed <= 120; seed++) {
        const { target } = strike(hold('topspin', stick, when), { seed, forgiveness: 1.3 }).hit!;
        if (!inCourt(target[0], target[1], 1)) missed++;
      }
      return missed / 120;
    };
    expect(outs([0, 0], 0)).toBeLessThan(0.03);
    expect(outs([1, 0], 0)).toBeGreaterThan(0.05);
    expect(outs([1, 0], 0)).toBeLessThan(0.3);
    expect(outs([1, 0], 0.13)).toBeGreaterThan(outs([1, 0], 0) + 0.1);
  });

  it('drags an early forehand across the body and leaks a late one wide', () => {
    // Positive is toward the racket side of whichever stroke it was.
    const drift = (when: number) => {
      let x = 0;
      for (let seed = 1; seed <= 60; seed++) {
        const clean = strike(hold('topspin', [0, 0]), { seed }).hit!;
        const off = strike(hold('topspin', [0, 0], when), { seed }).hit!;
        x += ((off.target[0] - clean.target[0]) * (clean.kind.startsWith('fh') ? 1 : -1)) / 60;
      }
      return x;
    };
    expect(drift(-0.18)).toBeLessThan(-0.3);
    expect(drift(0.13)).toBeGreaterThan(0.2);
  });

  it('serves by hold-and-release or by tap, then tap', () => {
    for (const twoTaps of [false, true]) {
      const m = new Match(options({ firstServer: 0, seed: 3 }));
      while (m.now < 1) m.step(1 / 120);
      m.press('flat');
      expect(m.phase).toBe('toss');
      if (twoTaps) {
        m.step(1 / 120);
        m.release();
      }
      const { ideal } = m.cue!;
      while (m.now < ideal - 0.1) m.step(1 / 120);
      if (twoTaps) m.press('flat');
      while (m.now < ideal) m.step(1 / 120);
      m.release();
      for (let i = 0; i < 60; i++) m.step(1 / 120);
      expect(m.drainEvents().find((e) => e.type === 'hit')).toMatchObject({ serve: true, grade: 'perfect', shot: 'flat' });
    }
    expect(SWING_LEAD).toBeGreaterThan(0);
  });
});
