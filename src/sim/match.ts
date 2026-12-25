import {
  BALL_R,
  HALF_LENGTH,
  HALF_WIDTH,
  SERVICE_Z,
  inCourt,
  inServiceBox,
  other,
  serviceBoxSign,
  sgn,
  type Side,
  type Surface,
} from './court';
import { G, nextEvent, posAt, predict, solveShot, velAt, type BallEvent, type Leg, type Vec3 } from './ballistics';
import { Rng } from './rng';
import { Score, type MatchFormat, type PointResult } from './score';

/** All 0..1. */
export interface Stats {
  speed: number;
  power: number;
  control: number;
  serve: number;
  /** How eagerly the AI goes for the corners. */
  aggression: number;
  /** How often the AI comes forward. */
  net: number;
  /** Drop shots, lobs and slices. */
  touch: number;
}

export interface PlayerSpec {
  name: string;
  stats: Stats;
  leftHanded?: boolean;
}

export type SwingKind = 'fh' | 'bh' | 'fhVolley' | 'bhVolley' | 'fhTouch' | 'bhTouch' | 'smash' | 'serve';
export type Grade = 'perfect' | 'great' | 'good' | 'early' | 'late';
export type PointReason = 'ace' | 'winner' | 'out' | 'net' | 'doubleFault' | 'doubleBounce';

/** A finished swipe, already normalised by the input layer. */
export interface Swipe {
  /** Seconds, in match time, when the flick began. */
  at: number;
  /** Radians from straight up the screen; positive is right. */
  angle: number;
  /** 0..1 */
  power: number;
  /** -1..1 */
  curve: number;
  /** Downward swipe: drop shot, or a lob if the opponent is at the net. */
  touch: boolean;
}

export interface Plan {
  /** When the racket meets the ball. */
  t: number;
  ball: Vec3;
  standX: number;
  standZ: number;
  kind: SwingKind;
  reachable: boolean;
}

export interface Hit {
  type: 'hit';
  side: Side;
  t: number;
  pos: Vec3;
  kind: SwingKind;
  grade: Grade | null;
  /** Launch speed in m/s. */
  speed: number;
  heat: boolean;
  target: [number, number];
  serve: boolean;
}

export type MatchEvent =
  | Hit
  | { type: 'toss'; side: Side }
  | { type: 'bounce'; pos: Vec3; impact: number; first: boolean; in: boolean; live: boolean }
  | { type: 'net'; pos: Vec3; cord: boolean; impact: number }
  | { type: 'wall'; pos: Vec3; impact: number }
  | { type: 'whiff'; side: Side }
  | { type: 'tooEarly' }
  | { type: 'fault'; reason: 'net' | 'out' }
  | { type: 'let' }
  | { type: 'target'; pos: Vec3 }
  | { type: 'heatReady' }
  | { type: 'point'; to: Side; reason: PointReason; result: PointResult; rally: number }
  | { type: 'ready'; server: Side; second: boolean };

export interface PlayerBody {
  x: number;
  z: number;
  vx: number;
  vz: number;
  tx: number;
  tz: number;
  /** Feet are planted until this time: the split-step before reacting. */
  holdUntil: number;
  plan: Plan | null;
  /** The swing being shown: set once a swing is committed, kept after contact for the follow-through. */
  swing: { t: number; kind: SwingKind; pos: Vec3; power: number } | null;
}

export type Mode = 'match' | 'rally' | 'practice';
export type Phase = 'ready' | 'toss' | 'rally' | 'dead' | 'over';

export interface MatchOptions {
  mode: Mode;
  surface: Surface;
  format: MatchFormat;
  players: [PlayerSpec, PlayerSpec];
  /** Is each side played by a person? */
  human: [boolean, boolean];
  firstServer: Side;
  /** Widens (>1) or narrows the timing windows. */
  forgiveness: number;
  /** Run to the ball automatically. */
  autoRun: boolean;
  seed?: number;
}

export interface SideStats {
  aces: number;
  winners: number;
  errors: number;
  doubleFaults: number;
  perfects: number;
  points: number;
  topSpeed: number;
}

/** The flick should begin this long before contact; it is the arm's travel time. */
export const SWING_LEAD = 0.16;
/** Flicks earlier than this are ignored, so a stray swipe never wastes the shot. */
export const EARLIEST = 0.72;
const WINDOWS = { perfect: 0.055, great: 0.115, good: 0.2 };
/** Exported so the timing ring can glow at exactly the right moment. */
export const WINDOW_PERFECT = WINDOWS.perfect;
const REACH = 1.3;
const SERVE_CONTACT = 0.84;
const BASELINE_HOME = HALF_LENGTH + 0.75;
const DEAD_TIME = 1.9;

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const emptyStats = (): SideStats => ({
  aces: 0,
  winners: 0,
  errors: 0,
  doubleFaults: 0,
  perfects: 0,
  points: 0,
  topSpeed: 0,
});

export class Match {
  now = 0;
  phase: Phase = 'ready';
  score: Score;
  leg: Leg;
  bodies: [PlayerBody, PlayerBody];
  stats: [SideStats, SideStats] = [emptyStats(), emptyStats()];
  /** Shots struck in the current point. */
  rally = 0;
  longestRally = 0;
  /** Every ball the human has put back in play. */
  shots = 0;
  secondServe = false;
  /** 0..1; when full the next perfect strike is a heat shot. */
  heat = 0;
  /** Rally mode: bonus circle on the far side. */
  target: { x: number; z: number; r: number } | null = null;
  /** Rally mode: practice partner tempo, 0..1. */
  tempo = 0;
  drill: 'rally' | 'serve' = 'rally';
  readonly rng: Rng;

  private events: MatchEvent[] = [];
  private pending: BallEvent | null = null;
  private lastHitter: Side = 0;
  private bounces = 0;
  private serving = false;
  private cordTouched = false;
  private phaseAt = 0;
  private aiServeAt = 0;
  private swipe: Swipe | null = null;
  private home: { x: number; z: number } | null = null;
  private approach: [boolean, boolean] = [false, false];
  private incomingSpeed = 0;
  private moveFrom: [number, number] = [0, 0];

  constructor(readonly opts: MatchOptions) {
    this.rng = new Rng(opts.seed);
    this.score = new Score(opts.format, opts.firstServer);
    const body = (s: Side): PlayerBody => ({
      x: 0,
      z: sgn(s) * BASELINE_HOME,
      vx: 0,
      vz: 0,
      tx: 0,
      tz: sgn(s) * BASELINE_HOME,
      holdUntil: 0,
      plan: null,
      swing: null,
    });
    this.bodies = [body(0), body(1)];
    this.leg = { t0: 0, p: [0, 1, 0], v: [0, 0, 0], a: [0, 0, 0], top: 0 };
    this.setUpPoint();
    for (const b of this.bodies) {
      b.x = b.tx;
      b.z = b.tz;
    }
  }

  get server(): Side {
    if (this.opts.mode === 'match') return this.score.server;
    return this.opts.mode === 'practice' && this.drill === 'serve' ? 0 : 1;
  }

  get ball(): Vec3 {
    if (this.phase === 'ready') {
      // Held in the server's free hand.
      const s = this.server;
      const b = this.bodies[s];
      return [b.x - sgn(s) * this.handSign(s) * 0.28, 1.02, b.z - sgn(s) * 0.38];
    }
    return posAt(this.leg, this.now);
  }

  get ballVelocity(): Vec3 {
    return this.phase === 'ready' ? [0, 0, 0] : velAt(this.leg, this.now);
  }

  /** The next strike the human has to time, for the ring around the ball. */
  get cue(): { ideal: number; plan: Plan | null; swung: boolean } | null {
    if (!this.opts.human[0]) return null;
    if (this.phase === 'toss' && this.server === 0) {
      return { ideal: this.leg.t0 + SERVE_CONTACT - SWING_LEAD, plan: null, swung: this.swipe !== null };
    }
    const plan = this.bodies[0].plan;
    if (this.phase !== 'rally' || !plan) return null;
    return { ideal: plan.t - SWING_LEAD, plan, swung: this.swipe !== null };
  }

  drainEvents(): MatchEvent[] {
    const out = this.events;
    this.events = [];
    return out;
  }

  // ---------------------------------------------------------------- human input

  /** Touch down: starts the toss when it is the human's serve. */
  press(): void {
    if (this.phase === 'ready' && this.server === 0 && this.opts.human[0] && this.now - this.phaseAt > 0.35) {
      this.toss(0);
    }
  }

  swing(s: Swipe): void {
    if (this.swipe) return;
    if (this.phase === 'toss' && this.server === 0) {
      this.swipe = s;
      this.bodies[0].swing = this.serveSwing(0, Math.max(this.leg.t0 + SERVE_CONTACT, s.at + SWING_LEAD));
      return;
    }
    const plan = this.bodies[0].plan;
    if (this.phase !== 'rally' || this.lastHitter === 0 || !plan) return;
    if (plan.t - s.at > EARLIEST) {
      this.events.push({ type: 'tooEarly' });
      return;
    }
    this.swipe = s;
  }

  /** Tap to choose a court position. With auto-run on this sets where you recover to. */
  moveTo(x: number, z: number): void {
    if (this.phase !== 'rally') return;
    // Once the ball is on the racket the feet are set.
    const plan = this.bodies[0].plan;
    if (plan && (this.swipe || plan.t - this.now < 0.12)) return;
    const cz = clamp(z, 1.4, WALL_LIMIT);
    this.home = { x: clamp(x, -7, 7), z: cz };
    const b = this.bodies[0];
    if (!this.opts.autoRun || this.lastHitter === 0) {
      b.tx = this.home.x;
      b.tz = cz;
      if (this.lastHitter === 1) this.replan(0);
    } else if (cz < 7) {
      // Charging the net mid-exchange re-plans so the ball can be volleyed.
      this.replan(0, { x: this.home.x, z: cz });
    }
  }

  /** Skip the pause between points. */
  skip(): void {
    if (this.phase === 'dead' && this.now - this.phaseAt > 0.7) this.phaseAt = this.now - DEAD_TIME;
  }

  // ---------------------------------------------------------------- stepping

  step(dt: number): void {
    this.now += dt;
    for (const s of [0, 1] as const) this.move(s, dt);

    if (this.phase === 'ready') this.stepReady();
    else if (this.phase === 'toss') this.stepToss();
    else {
      this.stepBall();
      if (this.phase === 'rally') this.stepContacts();
      if (this.phase === 'dead' && this.now - this.phaseAt > DEAD_TIME) this.setUpPoint();
    }
  }

  private stepReady(): void {
    if (!this.opts.human[this.server] && this.now >= this.aiServeAt) {
      if (this.opts.mode === 'match') this.toss(this.server);
      else this.feed();
    }
  }

  private stepToss(): void {
    const s = this.server;
    const t = this.now - this.leg.t0;
    if (this.opts.human[s]) {
      if (this.swipe) {
        const at = Math.max(this.leg.t0 + SERVE_CONTACT, this.swipe.at + SWING_LEAD);
        if (this.now >= at) this.humanServe(this.swipe);
      } else if (t > SERVE_CONTACT + 0.3) {
        // No swing: catch it and start again.
        this.enterReady();
      }
    } else if (t >= SERVE_CONTACT) {
      this.aiServe(s);
    }
  }

  private stepBall(): void {
    for (let guard = 0; guard < 6 && this.pending && this.pending.t <= this.now; guard++) {
      const e = this.pending;
      this.leg = e.next;
      this.pending = nextEvent(this.leg, this.opts.surface);
      this.onBall(e);
    }
  }

  private setLeg(leg: Leg): void {
    this.leg = leg;
    this.pending = nextEvent(leg, this.opts.surface);
  }

  private onBall(e: BallEvent): void {
    const live = this.phase === 'rally';
    if (e.type === 'wall') {
      this.events.push({ type: 'wall', pos: e.pos, impact: e.impact });
      // Reaching the fence on the full is out without waiting for the bounce.
      if (live && this.bounces === 0) {
        if (this.serving) this.fault('out');
        else this.award(other(this.lastHitter), 'out');
      }
      return;
    }
    if (e.type === 'stop') {
      // A dead drop shot can roll to a halt without a second bounce.
      if (live) this.award(this.lastHitter, 'winner');
      return;
    }
    if (e.type === 'net' || e.type === 'cord') {
      this.events.push({ type: 'net', pos: e.pos, cord: e.type === 'cord', impact: e.impact });
      if (!live) return;
      if (e.type === 'cord') {
        this.cordTouched = true;
        this.replan(other(this.lastHitter));
      } else if (this.serving) this.fault('net');
      else this.award(other(this.lastHitter), 'net');
      return;
    }
    if (e.type !== 'bounce') return;

    const h = this.lastHitter;
    const first = this.bounces === 0;
    const [x, , z] = e.pos;
    const good = !first
      ? true
      : this.serving
        ? inServiceBox(x, z, h, this.score.deuceCourt)
        : inCourt(x, z, other(h));
    this.events.push({ type: 'bounce', pos: e.pos, impact: e.impact, first: live && first, in: good, live });
    if (!live) return;
    this.bounces++;

    if (first) {
      if (this.serving && good && this.cordTouched) {
        this.events.push({ type: 'let' });
        this.kill();
        return;
      }
      if (!good) {
        if (this.serving) this.fault('out');
        else this.award(other(h), 'out');
        return;
      }
      if (h === 0 && this.target && Math.hypot(x - this.target.x, z - this.target.z) < this.target.r) {
        this.events.push({ type: 'target', pos: e.pos });
        this.newTarget();
      }
      this.replan(other(h));
      return;
    }
    this.award(h, this.serving ? 'ace' : 'winner');
  }

  private stepContacts(): void {
    const s = other(this.lastHitter);
    const b = this.bodies[s];
    const plan = b.plan;
    if (!plan) return;

    if (!this.opts.human[s]) {
      if (plan.reachable && !b.swing && plan.t - this.now < SWING_LEAD) {
        b.swing = { t: plan.t, kind: plan.kind, pos: plan.ball, power: 0.6 };
      }
      if (this.now < plan.t) return;
      if (this.canReach(s)) this.aiStrike(s, plan);
      else this.missed(s);
      return;
    }

    if (this.swipe && !b.swing && this.canReachAt(s, plan)) {
      const t = Math.max(plan.t, this.swipe.at + SWING_LEAD * 0.7);
      b.swing = { t, kind: this.humanKind(plan, this.swipe), pos: plan.ball, power: this.swipe.power };
    }
    if (this.now < plan.t) return;
    if (this.swipe) {
      if (this.canReach(s)) this.humanStrike(this.swipe, plan);
      else this.missed(s);
    } else if (this.now > plan.t + 0.09) {
      this.missed(s);
    }
  }

  private missed(s: Side): void {
    this.bodies[s].plan = null;
    if (this.swipe && s === 0) this.events.push({ type: 'whiff', side: s });
    this.swipe = null;
  }

  // ---------------------------------------------------------------- footwork

  private topSpeed(s: Side): number {
    if (this.opts.mode !== 'match' && s === 1) return 9.5;
    return 2.55 + this.opts.players[s].stats.speed * 2.1;
  }

  /** Time spent reading the opponent's shot before moving. */
  private reaction(s: Side): number {
    if (this.opts.human[s]) return 0.12;
    if (this.opts.mode !== 'match') return 0.05;
    return 0.42 - this.opts.players[s].stats.speed * 0.26;
  }

  private move(s: Side, dt: number): void {
    const b = this.bodies[s];
    const dx = b.tx - b.x;
    const dz = b.tz - b.z;
    const d = Math.hypot(dx, dz);
    const max = this.phase === 'dead' || this.phase === 'ready' ? Math.min(this.topSpeed(s), 4.4) : this.topSpeed(s);
    // Ease in over the last stride so arrivals do not judder.
    const want = d < 0.02 || this.now < b.holdUntil ? 0 : Math.min(max, Math.sqrt(2 * 22 * d) * 0.8);
    const wx = d > 0 ? (dx / d) * want : 0;
    const wz = d > 0 ? (dz / d) * want : 0;
    const k = 1 - Math.exp(-dt * 14);
    b.vx += (wx - b.vx) * k;
    b.vz += (wz - b.vz) * k;
    b.x += b.vx * dt;
    b.z += b.vz * dt;
    const own = Math.max(0.9, b.z * sgn(s));
    b.z = own * sgn(s);
  }

  /** +1 when the racket hand is on the +x side for a player facing the net. */
  private handSign(s: Side): 1 | -1 {
    return this.opts.players[s].leftHanded ? -1 : 1;
  }

  /** World x sign of a player's forehand. */
  private fhSign(s: Side): 1 | -1 {
    return (sgn(s) * this.handSign(s)) as 1 | -1;
  }

  /** Decide where and when `s` will meet the ball. */
  private replan(s: Side, at?: { x: number; z: number }): void {
    const b = this.bodies[s];
    b.plan = null;
    if (this.phase !== 'rally' || this.lastHitter === s) return;
    const manual = this.opts.human[s] && !this.opts.autoRun;
    const { legs, events } = predict(this.leg, this.opts.surface, 2 - this.bounces);
    const sg = sgn(s);
    const speed = this.topSpeed(s);
    const from = at ?? { x: b.x, z: b.z };

    // A ball that is sailing out should be left alone.
    const firstBounce = events.find((e) => e.type === 'bounce');
    const landsIn =
      this.bounces > 0 ||
      !firstBounce ||
      (this.serving
        ? inServiceBox(firstBounce.pos[0], firstBounce.pos[2], this.lastHitter, this.score.deuceCourt)
        : inCourt(firstBounce.pos[0], firstBounce.pos[2], s));

    let best: Plan | null = null;
    let bestCost = Infinity;
    let bounced = this.bounces;
    for (let i = 0; i < legs.length; i++) {
      const leg = legs[i]!;
      const end = events[i]?.t ?? leg.t0 + 1.5;
      for (let t = Math.max(leg.t0, this.now) + 0.02; t < end; t += 1 / 60) {
        const p = posAt(leg, t);
        const own = p[2] * sg;
        if (own < 0.7 || p[1] < 0.28 || p[1] > 2.75) continue;
        const volley = bounced === 0;
        if (volley && (this.serving || !landsIn)) continue;

        if (manual) {
          // Strike plane sits just in front of wherever the player is standing.
          const plane = b.tz * sg - 0.45;
          if (own < plane) continue;
          const kind = this.kindFor(s, p, b.tx, volley);
          best = { t, ball: p, standX: b.tx, standZ: b.tz, kind, reachable: Math.abs(p[0] - b.tx) < REACH };
          bestCost = 0;
          break;
        }

        const kind = this.kindFor(s, p, from.x, volley);
        const isFh = kind.startsWith('fh');
        const off = kind === 'smash' ? 0.25 : 0.72;
        const standX = p[0] - (isFh || kind === 'smash' ? 1 : -1) * this.fhSign(s) * off;
        const standZ = p[2] + sg * 0.45;
        const dist = Math.hypot(standX - b.x, standZ - b.z);
        const need = dist / speed + 0.1 + Math.max(0, b.holdUntil - this.now);
        const slack = t - this.now - need;
        // Prefer waist-high balls, short trips, and time to set up.
        let cost = Math.abs(p[1] - 1.05) * 1.3 + Math.hypot(standX - from.x, standZ - from.z) * 0.22;
        if (volley) cost += from.z * sg < 7.5 ? -0.5 : 2.2;
        if (slack < 0) cost += 4 - slack * 14;
        else if (slack < 0.12) cost += 0.6;
        if (cost < bestCost) {
          bestCost = cost;
          // The arm covers the last metre or so even when the feet arrive late.
          const reachable = slack > -(REACH - off + 0.1) / speed;
          best = { t, ball: p, standX, standZ, kind, reachable };
        }
      }
      if (events[i]?.type === 'bounce') bounced++;
      if (bounced >= 2 || (manual && best)) break;
    }

    b.plan = best;
    if (best && !manual) {
      b.tx = best.standX;
      b.tz = best.standZ;
    }
  }

  private kindFor(s: Side, p: Vec3, px: number, volley: boolean): SwingKind {
    if (p[1] > 2.05 && Math.abs(p[2]) < 9) return 'smash';
    const rel = (p[0] - px) * this.fhSign(s);
    const fh = rel > -0.35;
    if (volley) return fh ? 'fhVolley' : 'bhVolley';
    return fh ? 'fh' : 'bh';
  }

  private canReachAt(s: Side, plan: Plan): boolean {
    const b = this.bodies[s];
    const dt = Math.max(0, plan.t - this.now);
    return Math.abs(plan.ball[0] - b.x) - dt * this.topSpeed(s) < REACH;
  }

  private canReach(s: Side): boolean {
    if (this.opts.mode !== 'match' && s === 1) return true;
    const b = this.bodies[s];
    const [x, y, z] = this.ball;
    return Math.abs(x - b.x) < REACH && Math.abs(z - b.z) < 1.9 && y < 2.9;
  }

  /** 0 when set up perfectly, 1 at full stretch. */
  private stretch(s: Side): number {
    const b = this.bodies[s];
    const [x] = this.ball;
    const reach = clamp((Math.abs(x - b.x) - 0.8) / (REACH - 0.8), 0, 1);
    const jammed = clamp((0.35 - Math.abs(x - b.x)) / 0.35, 0, 1) * 0.35;
    return Math.max(reach, jammed);
  }

  // ---------------------------------------------------------------- striking

  private strike(
    s: Side,
    shot: { target: [number, number]; speed: number; top: number; side: number; clearance: number },
    kind: SwingKind,
    opt: { quality: number; stretch: number; grade: Grade | null; heat?: boolean; serve?: boolean; sigma?: number },
  ): void {
    const from = this.ball;
    const control = this.opts.players[s].stats.control;
    // Long exchanges wear on accuracy, so no rally can go on for ever.
    const nerves = clamp((this.rally - 3) * 0.06, 0, 0.9);
    const wild = (1 - opt.quality) * (1.3 - control * 0.55) + opt.stretch * 0.5 + nerves * (1.1 - control * 0.6);
    const scale = (opt.sigma ?? 1) * (this.opts.mode !== 'match' && s === 1 ? 0 : 1);
    const target: [number, number] = [
      shot.target[0] + this.rng.gauss((0.1 + wild * 0.75) * scale),
      shot.target[1] + this.rng.gauss((0.16 + wild * 1.15) * scale),
    ];
    // A noisy target must still be over the net.
    if (target[1] * sgn(s) > -1.2) target[1] = -1.2 * sgn(s);
    const leg = solveShot(this.now, {
      from,
      target,
      speed: shot.speed * (1 - opt.stretch * 0.25),
      top: shot.top,
      side: shot.side,
      clearance: shot.clearance,
    });
    // Mis-hits dump into the net as well as spraying wide.
    leg.v[1] -= Math.abs(this.rng.gauss(wild * wild * 0.85 * scale));

    this.setLeg(leg);
    this.phase = 'rally';
    this.lastHitter = s;
    this.bounces = 0;
    this.cordTouched = false;
    this.serving = !!opt.serve;
    this.rally++;
    this.longestRally = Math.max(this.longestRally, this.rally);
    this.incomingSpeed = Math.hypot(leg.v[0], leg.v[2]);
    const speed = Math.hypot(...leg.v);
    const st = this.stats[s];
    st.topSpeed = Math.max(st.topSpeed, speed);

    const b = this.bodies[s];
    b.plan = null;
    b.swing = { t: this.now, kind, pos: from, power: clamp(shot.speed / 28, 0.3, 1) };
    if (s === 0) {
      this.swipe = null;
      this.shots++;
    }
    this.events.push({
      type: 'hit',
      side: s,
      t: this.now,
      pos: from,
      kind,
      grade: opt.grade,
      speed,
      heat: !!opt.heat,
      target,
      serve: !!opt.serve,
    });
    this.recover(s, target);
    const foe = this.bodies[other(s)];
    foe.swing = null;
    foe.holdUntil = this.now + this.reaction(other(s));
    this.replan(other(s));
  }

  /** After a shot, head back to cover the likely reply. */
  private recover(s: Side, target: [number, number]): void {
    const b = this.bodies[s];
    const sg = sgn(s);
    if (this.opts.human[s] && this.home) {
      b.tx = this.home.x;
      b.tz = this.home.z;
      return;
    }
    b.tx = clamp(target[0] * 0.22, -1.2, 1.2);
    b.tz = sg * (this.approach[s] ? 3.1 : BASELINE_HOME);
    if (this.approach[s]) b.tx = clamp(target[0] * 0.4, -1.8, 1.8);
  }

  private gradeOf(at: number, ideal: number): { grade: Grade; quality: number } {
    const err = at - ideal;
    const a = Math.abs(err) / this.opts.forgiveness;
    if (a < WINDOWS.perfect) return { grade: 'perfect', quality: 1 };
    if (a < WINDOWS.great) return { grade: 'great', quality: 0.86 };
    if (a < WINDOWS.good) return { grade: 'good', quality: 0.66 };
    return { grade: err < 0 ? 'early' : 'late', quality: clamp(0.5 - (a - WINDOWS.good) * 0.6, 0.2, 0.5) };
  }

  private humanKind(plan: Plan, sw: Swipe): SwingKind {
    if (plan.kind === 'smash') return 'smash';
    if (!sw.touch) return plan.kind;
    return plan.kind.startsWith('fh') ? 'fhTouch' : 'bhTouch';
  }

  private noteGrade(grade: Grade): boolean {
    if (grade === 'perfect') this.stats[0].perfects++;
    const wasReady = this.heat >= 1;
    if (wasReady && grade === 'perfect') {
      this.heat = 0;
      return true;
    }
    this.heat = Math.min(1, this.heat + (grade === 'perfect' ? 0.3 : grade === 'great' ? 0.14 : 0));
    if (!wasReady && this.heat >= 1) this.events.push({ type: 'heatReady' });
    return false;
  }

  private humanStrike(sw: Swipe, plan: Plan): void {
    const st = this.opts.players[0].stats;
    const { grade, quality } = this.gradeOf(sw.at, plan.t - SWING_LEAD);
    const stretch = this.stretch(0);
    const heat = this.noteGrade(grade) && !sw.touch;
    const kind = this.humanKind(plan, sw);
    const foe = this.bodies[1];
    const me = this.bodies[0];
    const [, y, z] = this.ball;

    if (sw.touch && kind !== 'smash') {
      const lob = Math.abs(foe.z) < 7;
      // Without a deliberate angle, touch shots go to the open side.
      const x = clamp(sw.angle * 4.2 + (Math.abs(sw.angle) < 0.12 ? -Math.sign(foe.x || 1) * 1.6 : 0), -3.4, 3.4);
      const shot = lob
        ? { target: [x, -10.4] as [number, number], speed: 9.5, top: 0.35, side: 0, clearance: 3.6 }
        : { target: [x, -2.7] as [number, number], speed: 10, top: -0.75, side: 0, clearance: 0.32 };
      this.strike(0, shot, kind, { quality, stretch, grade });
      return;
    }

    // Straight up the screen means straight ahead; the angle steers from there.
    const straight = me.x * 0.5;
    const x = clamp(straight + sw.angle * 6.6, -3.75, 3.75);
    const depth = 7.7 + sw.power * 2.5 * quality + (quality - 0.6);
    const smash = kind === 'smash';
    const volley = plan.kind.endsWith('Volley');
    let speed = (15.4 + sw.power * 7.2 + st.power * 3.4) * (0.72 + 0.28 * quality);
    if (smash) speed += 7;
    else if (volley) speed *= 0.92;
    if (heat) speed *= 1.28;
    this.approach[0] = false;
    this.strike(
      0,
      {
        target: [x, -clamp(depth, 5, 10.7)],
        speed,
        top: smash || volley ? 0 : 0.55 + (y < 0.7 ? 0.3 : 0),
        side: sw.curve * 0.9,
        clearance: smash ? 0.12 : z < 6 ? 0.2 : 0.38,
      },
      kind,
      { quality, stretch, grade, heat },
    );
  }

  private aiStrike(s: Side, plan: Plan): void {
    const st = this.opts.players[s].stats;
    if (this.opts.mode !== 'match') {
      this.partnerStrike(s, plan.kind);
      return;
    }
    const sg = sgn(s);
    const me = this.bodies[s];
    const foe = this.bodies[other(s)];
    const stretch = this.stretch(s);
    const pace = clamp((this.incomingSpeed - 15) / 18, 0, 1);
    const comfort = clamp(1 - stretch * 0.6 - pace * (0.7 - st.control * 0.5), 0.05, 1);
    const quality = clamp(0.36 + st.control * 0.5 + this.rng.gauss(0.13) - (1 - comfort) * 0.34, 0.08, 1);
    const own = Math.abs(me.z);
    const foeAtNet = Math.abs(foe.z) < 7;
    const open = foe.x > 0.25 ? -1 : foe.x < -0.25 ? 1 : this.rng.chance(0.5) ? 1 : -1;
    const smash = plan.kind === 'smash';
    const volley = plan.kind.endsWith('Volley');

    if (!smash && foeAtNet && this.rng.chance(0.2 + st.touch * 0.35)) {
      this.strike(
        s,
        { target: [open * 2.2, -sg * 10.3], speed: 9.5, top: 0.3, side: 0, clearance: 3.4 },
        plan.kind.startsWith('fh') ? 'fhTouch' : 'bhTouch',
        { quality, stretch, grade: null },
      );
      return;
    }
    if (!smash && own < 11 && Math.abs(foe.z) > 11 && comfort > 0.6 && this.rng.chance(st.touch * 0.22)) {
      this.strike(
        s,
        { target: [open * 2.4, -sg * 2.8], speed: 10, top: -0.7, side: 0, clearance: 0.35 },
        plan.kind.startsWith('fh') ? 'fhTouch' : 'bhTouch',
        { quality, stretch, grade: null },
      );
      return;
    }

    const attack = foeAtNet || smash || this.rng.chance(st.aggression * comfort + (own < 10 ? 0.2 : 0));
    const x = attack ? open * this.rng.range(2.1, 2.5 + st.aggression * 0.9) : this.rng.range(-2.1, 2.1);
    const depth = this.rng.range(7.4, 8.8 + st.control * 1.4);
    let speed = 14.2 + st.power * 7.5 + (attack ? 2.2 : 0) * comfort + this.rng.gauss(0.6);
    if (smash) speed += 6;
    if (volley) speed *= 0.95;
    this.approach[s] =
      this.approach[s] || (own < 9.5 && this.rng.chance(st.net)) || (attack && this.rng.chance(st.net * 0.3));
    this.strike(
      s,
      {
        target: [x, -sg * depth],
        speed: speed * (0.75 + 0.25 * comfort),
        top: smash || volley ? 0 : 0.5,
        side: 0,
        clearance: smash ? 0.12 : volley ? 0.25 : 0.42,
      },
      plan.kind,
      { quality, stretch, grade: null },
    );
  }

  /** The rally-mode partner: never misses, and asks a little more each time. */
  private partnerStrike(s: Side, kind: SwingKind): void {
    const k = this.tempo;
    const spread = 0.5 + k * 2.7;
    const foe = this.bodies[other(s)];
    const x = this.rng.chance(0.3 + k * 0.4) ? -Math.sign(foe.x || 1) * spread : this.rng.range(-spread, spread);
    this.strike(
      s,
      {
        target: [x, -sgn(s) * this.rng.range(7.2, 8.4 + k * 1.6)],
        speed: 13.5 + k * 11,
        top: 0.45,
        side: 0,
        clearance: 0.7 - k * 0.3,
      },
      kind,
      { quality: 1, stretch: 0, grade: null },
    );
  }

  private newTarget(): void {
    const r = 1.35 - this.tempo * 0.35;
    const last = this.target?.x ?? 0;
    this.target = { x: last > 0 ? this.rng.range(-3, -1.2) : this.rng.range(1.2, 3), z: -this.rng.range(6.5, 9.8), r };
  }

  // ---------------------------------------------------------------- serving

  private serveSwing(s: Side, t: number): PlayerBody['swing'] {
    const b = this.bodies[s];
    return { t, kind: 'serve', pos: [b.x + this.fhSign(s) * 0.12, 2.8, b.z - sgn(s) * 0.5], power: 1 };
  }

  private toss(s: Side): void {
    const b = this.bodies[s];
    const vy = Math.sqrt(2 * G * 1.35);
    this.leg = {
      t0: this.now,
      p: [b.x - this.fhSign(s) * 0.05, 1.65, b.z - sgn(s) * 0.45],
      v: [this.fhSign(s) * 0.18, vy, 0],
      a: [0, -G, 0],
      top: 0,
    };
    this.pending = null;
    this.swipe = null;
    this.phase = 'toss';
    if (!this.opts.human[s]) b.swing = this.serveSwing(s, this.now + SERVE_CONTACT);
    this.events.push({ type: 'toss', side: s });
  }

  private humanServe(sw: Swipe): void {
    const { grade, quality } = this.gradeOf(sw.at, this.leg.t0 + SERVE_CONTACT - SWING_LEAD);
    const st = this.opts.players[0].stats;
    const box = serviceBoxSign(0, this.score.deuceCourt);
    // A straight swipe aims at the middle of the box; angle moves it wide or down the T.
    const lateral = clamp(2.05 + sw.angle * box * 5.2, 0.35, 3.8);
    const second = this.secondServe;
    const heat = this.noteGrade(grade);
    let speed = (21 + sw.power * 8 + st.serve * 7) * (0.72 + 0.28 * quality) * (second ? 0.8 : 1);
    if (heat) speed *= 1.15;
    this.strike(
      0,
      {
        target: [box * lateral, -(5.0 + quality * 0.75)],
        speed,
        top: second ? 0.7 : 0.25,
        side: sw.curve * 0.7,
        clearance: second ? 0.4 : 0.2,
      },
      'serve',
      { quality, stretch: 0, grade, heat, serve: true, sigma: second ? 0.42 : 0.68 },
    );
  }

  private aiServe(s: Side): void {
    const st = this.opts.players[s].stats;
    const box = serviceBoxSign(s, this.score.deuceCourt);
    const second = this.secondServe;
    const quality = clamp(0.5 + st.control * 0.4 + this.rng.gauss(0.13), 0.2, 1);
    const wide = this.rng.chance(st.aggression);
    const lateral = wide ? this.rng.pick([0.7, 3.4]) : this.rng.range(1.2, 2.9);
    const speed = (17.5 + st.serve * 17 + this.rng.gauss(0.8)) * (second ? 0.78 : 1);
    this.approach[s] = !second && this.rng.chance(st.net * 0.45);
    this.strike(
      s,
      {
        target: [box * lateral, -sgn(s) * this.rng.range(4.9, 5.75)],
        speed,
        top: second ? 0.7 : 0.25,
        side: 0,
        clearance: second ? 0.45 : 0.22,
      },
      'serve',
      { quality, stretch: 0, grade: null, serve: true, sigma: second ? 0.42 : 0.78 },
    );
  }

  /** Rally and practice modes start with a gentle underarm feed. */
  private feed(): void {
    const b = this.bodies[1];
    this.phase = 'rally';
    this.leg = { t0: this.now, p: [b.x - 0.6, 0.95, b.z + 0.45], v: [0, 0, 0], a: [0, 0, 0], top: 0 };
    this.partnerStrike(1, 'fh');
    if (this.opts.mode === 'rally' && !this.target) this.newTarget();
  }

  private fault(reason: 'net' | 'out'): void {
    if (this.opts.mode !== 'match') {
      this.events.push({ type: 'fault', reason });
      this.kill();
      return;
    }
    if (this.secondServe) {
      this.award(other(this.server), 'doubleFault');
      return;
    }
    this.events.push({ type: 'fault', reason });
    this.secondServe = true;
    this.kill();
  }

  // ---------------------------------------------------------------- points

  private award(to: Side, reason: PointReason): void {
    const loser = other(to);
    if (reason === 'winner' && this.stats[to]) this.stats[to].winners++;
    if (reason === 'ace') this.stats[to].aces++;
    if (reason === 'out' || reason === 'net') this.stats[loser].errors++;
    if (reason === 'doubleFault') this.stats[loser].doubleFaults++;
    this.stats[to].points++;
    this.secondServe = false;
    const result = this.opts.mode === 'match' ? this.score.pointTo(to) : {};
    this.events.push({ type: 'point', to, reason, result, rally: this.rally });
    this.kill();
    if (result.match !== undefined) this.phase = 'over';
  }

  /** Stop play but let the ball run on. */
  private kill(): void {
    this.phase = 'dead';
    this.phaseAt = this.now;
    this.swipe = null;
    for (const b of this.bodies) {
      b.plan = null;
      b.tx = b.x + b.vx * 0.15;
      b.tz = b.z + b.vz * 0.15;
    }
  }

  /** End a rally or practice session. */
  finish(): void {
    this.phase = 'over';
    this.phaseAt = this.now;
  }

  setDrill(d: 'rally' | 'serve'): void {
    this.drill = d;
    this.setUpPoint();
  }

  private setUpPoint(): void {
    this.home = null;
    this.approach = [false, false];
    this.rally = 0;
    const s = this.server;
    const r = other(s);
    const sv = this.bodies[s];
    const rc = this.bodies[r];
    if (this.opts.mode !== 'match' && this.server === 1) {
      sv.tx = 0;
      sv.tz = -BASELINE_HOME;
      rc.tx = 0;
      rc.tz = BASELINE_HOME;
    } else {
      const deuce = this.score.deuceCourt;
      const box = serviceBoxSign(s, deuce);
      sv.tx = -box * 0.75;
      sv.tz = sgn(s) * (HALF_LENGTH + 0.3);
      rc.tx = box * 3.1;
      rc.tz = sgn(r) * (HALF_LENGTH + 1.1);
    }
    this.moveFrom = [sv.x, rc.x];
    this.enterReady();
  }

  private enterReady(): void {
    this.phase = 'ready';
    this.phaseAt = this.now;
    this.pending = null;
    this.swipe = null;
    for (const b of this.bodies) {
      b.swing = null;
      b.plan = null;
    }
    const walk = Math.abs(this.moveFrom[0] - this.bodies[this.server].tx) / 4;
    this.aiServeAt = this.now + (this.opts.mode === 'match' ? 1.15 + walk + this.rng.range(0, 0.4) : 0.9);
    this.events.push({ type: 'ready', server: this.server, second: this.secondServe });
  }
}

const WALL_LIMIT = 15.5;
/** Re-exported so callers sizing the court need only one import. */
export const COURT = { HALF_LENGTH, HALF_WIDTH, SERVICE_Z, BALL_R };
