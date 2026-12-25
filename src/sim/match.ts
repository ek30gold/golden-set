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
import { G, fly, nextEvent, posAt, predict, rest, solveShot, velAt, type BallEvent, type Leg, type Vec3 } from './ballistics';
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

export type ShotType = 'topspin' | 'flat' | 'slice' | 'lob' | 'drop';

/** A shot the human has released, waiting for the ball to arrive. */
interface Release {
  /** Match time the button was let go. */
  at: number;
  shot: ShotType;
  /** 0..1: how long it was held. */
  charge: number;
  /** Where the stick pointed: x right, z toward the camera, each -1..1. */
  aim: [number, number];
  /** Never let go: the game swung on the player's behalf. */
  auto: boolean;
}

/** Typical miss: metres sideways and in depth, and m/s of lost lift. */
interface Spread {
  x: number;
  z: number;
  dip: number;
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
  shot: ShotType;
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
  /** Share of top speed to use, 0..1. */
  pace: number;
  /** Feet are planted until this time: the split-step before reacting. */
  holdUntil: number;
  plan: Plan | null;
  /** The swing being shown: set once a swing is committed, kept after contact for the follow-through. */
  swing: { t: number; kind: SwingKind; pos: Vec3; power: number } | null;
}

export type Mode = 'match' | 'rally' | 'practice';
/** Practice: `move` leaves the ball out of it. */
export type Drill = 'move' | 'rally' | 'serve';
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
  /** Run to the ball whenever the stick is idle. */
  autoRun: boolean;
  /** Help with the last steps once close to the ball, 0 (none) to 1. */
  footwork: number;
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

/** Let go this long before contact; it is the arm's travel time. */
export const SWING_LEAD = 0.16;
/** Holding a shot this long gives full power. */
export const FULL_CHARGE = 0.55;
/** A button let go this soon after the toss only threw the ball up. */
const TOSS_TAP = 0.36;
const WINDOWS = { perfect: 0.05, great: 0.1, good: 0.16 };
/** Exported so the timing ring can glow at exactly the right moment. */
export const WINDOW_PERFECT = WINDOWS.perfect;
const REACH = 1.3;
/** Full stick aims here, a ball's width or so inside the sideline. */
const AIM_EDGE = 3.85;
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
  drill: Drill = 'rally';
  readonly rng: Rng;

  private events: MatchEvent[] = [];
  private pending: BallEvent | null = null;
  private lastHitter: Side = 0;
  private bounces = 0;
  private serving = false;
  private cordTouched = false;
  private phaseAt = 0;
  private aiServeAt = 0;
  private queued: Release | null = null;
  private held: { shot: ShotType; since: number } | null = null;
  /** Pressed to serve before reaching the line, and whether the button is still down. */
  private early: ShotType | null = null;
  private earlyHeld = false;
  private stick: [number, number] = [0, 0];
  private replanAt = 0;
  private pushing = false;
  /** The human has already swung at, or been passed by, this ball. */
  private beaten = false;
  private approach: [boolean, boolean] = [false, false];
  private incomingSpeed = 0;
  /** When the ball was last hit. */
  private struckAt = 0;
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
      pace: 1,
      holdUntil: 0,
      plan: null,
      swing: null,
    });
    this.bodies = [body(0), body(1)];
    this.leg = rest(0, [0, 1, 0]);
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
    return this.ballAt(0);
  }

  /** The ball a fraction of a step from now, so it can be drawn between steps. */
  ballAt(ahead: number): Vec3 {
    if (this.phase === 'ready') {
      // Held in the server's free hand.
      const s = this.server;
      const b = this.bodies[s];
      return [b.x - sgn(s) * this.handSign(s) * 0.28, 1.02, b.z - sgn(s) * 0.38];
    }
    const t = this.now + ahead;
    return posAt(this.pending && this.pending.t < t ? this.pending.next : this.leg, t);
  }

  get ballVelocity(): Vec3 {
    return this.phase === 'ready' ? [0, 0, 0] : velAt(this.leg, this.now);
  }

  /** The next strike the human has to time, for the ring around the ball. */
  get cue(): { ideal: number; plan: Plan | null; swung: boolean } | null {
    if (!this.opts.human[0]) return null;
    if (this.phase === 'toss' && this.server === 0) {
      return { ideal: this.leg.t0 + SERVE_CONTACT - SWING_LEAD, plan: null, swung: this.queued !== null };
    }
    const plan = this.bodies[0].plan;
    if (this.phase !== 'rally' || !plan) return null;
    return { ideal: plan.t - SWING_LEAD, plan, swung: this.queued !== null };
  }

  /** The shot being wound up, for the on-screen controls. */
  get winding(): { shot: ShotType; charge: number } | null {
    return this.held && { shot: this.held.shot, charge: this.chargeAt(this.now) };
  }

  /** Where the human's shot would land if struck cleanly right now. */
  get aim(): [number, number] | null {
    const q = this.queued;
    const shot = q?.shot ?? this.held?.shot;
    if (!shot || !this.opts.human[0]) return null;
    if (this.phase === 'toss' && this.server === 0) return this.serveTarget(q?.aim ?? this.stick);
    if (this.phase !== 'rally' || this.lastHitter === 0) return null;
    return this.shotTarget(shot, q?.aim ?? this.stick);
  }

  drainEvents(): MatchEvent[] {
    const out = this.events;
    this.events = [];
    return out;
  }

  // ---------------------------------------------------------------- human input

  /** Joystick position: x right, z toward the camera. */
  setStick(x: number, z: number): void {
    this.stick = [x, z];
  }

  /** A shot button goes down. On your serve this also throws the ball up. */
  press(shot: ShotType): void {
    if (!this.opts.human[0]) return;
    if (this.phase === 'dead') return this.skip();
    if (this.phase === 'ready' && this.server === 0) {
      if (this.now - this.phaseAt < 0.35) return;
      // Still walking back to the line: the ball goes up on arrival.
      if (!this.inPlace()) {
        this.early = shot;
        this.earlyHeld = true;
        return;
      }
      this.toss(0);
    }
    if (!this.queued) this.held = { shot, since: this.now };
  }

  /** Slide to a different shot without letting go. */
  change(shot: ShotType): void {
    if (this.early) this.early = shot;
    if (this.held) this.held.shot = shot;
  }

  /** The button comes up at match time `at`: swing. */
  release(at = this.now): void {
    this.earlyHeld = false;
    const h = this.held;
    if (!h) return;
    if (this.phase === 'toss' && this.server === 0 && at - this.leg.t0 < TOSS_TAP) {
      this.held = null; // Tapped to toss; the next press is the swing.
      return;
    }
    this.queue(at, false);
  }

  /** Forget a held button, for example when the game is paused. */
  letGo(): void {
    this.held = this.early = null;
    this.stick = [0, 0];
  }

  private queue(at: number, auto: boolean): void {
    const h = this.held!;
    const charge = this.chargeAt(at);
    this.held = null;
    if (this.phase === 'toss' && this.server === 0) {
      this.queued = { at, shot: h.shot, charge, aim: [...this.stick], auto };
      this.bodies[0].swing = this.serveSwing(0, this.serveContact(at));
    } else if (this.phase === 'rally' && this.lastHitter === 1 && this.bodies[0].plan) {
      this.queued = { at, shot: h.shot, charge, aim: [...this.stick], auto };
    }
  }

  private chargeAt(t: number): number {
    if (!this.held) return 0;
    // Winding up only counts from when the ball is on its way.
    const from = Math.max(this.held.since, this.struckAt);
    return clamp((t - from) / FULL_CHARGE, 0, 1);
  }

  private serveContact(at: number): number {
    const best = this.leg.t0 + SERVE_CONTACT;
    return clamp(at + SWING_LEAD, best, best + 0.12);
  }

  /** Skip the pause between points. */
  skip(): void {
    if (this.phase === 'dead' && this.now - this.phaseAt > 0.7) this.phaseAt = this.now - DEAD_TIME;
  }

  // ---------------------------------------------------------------- stepping

  step(dt: number): void {
    this.now += dt;
    if (this.opts.human[0]) this.steer(dt);
    for (const s of [0, 1] as const) this.move(s, dt);

    if (this.phase === 'ready') this.stepReady();
    else if (this.phase === 'toss') this.stepToss();
    else {
      this.stepBall();
      if (this.phase === 'rally') this.stepContacts();
      if (this.phase === 'dead') {
        if (this.now - this.phaseAt > DEAD_TIME) this.setUpPoint();
        else if (this.now - this.phaseAt > 0.8) this.takeStations();
      }
    }
  }

  /** Is the server behind the line, and the receiver back to meet it? */
  private inPlace(): boolean {
    if (this.opts.mode !== 'match' && this.server === 1) return true;
    const there = (b: PlayerBody) => Math.abs(b.z - b.tz) < 0.12 && Math.abs(b.x - b.tx) < 0.6;
    const r = other(this.server);
    // A person may stand wherever they like to receive, but cannot hold up play.
    return there(this.bodies[this.server]) && (there(this.bodies[r]) || (this.opts.human[r] && this.now - this.phaseAt > 2.5));
  }

  private stepReady(): void {
    if (this.early && this.inPlace()) {
      const shot = this.early;
      this.toss(0);
      if (this.earlyHeld) this.held = { shot, since: this.now };
      return;
    }
    if (!this.opts.human[this.server] && this.now >= this.aiServeAt && this.inPlace()) {
      if (this.opts.mode === 'match') this.toss(this.server);
      else if (this.drill !== 'move') this.feed();
    }
  }

  private stepToss(): void {
    const s = this.server;
    const t = this.now - this.leg.t0;
    if (this.opts.human[s]) {
      if (this.held && t > SERVE_CONTACT - SWING_LEAD + 0.22) this.queue(this.now, true);
      if (this.queued) {
        if (this.now >= this.serveContact(this.queued.at)) this.humanServe(this.queued);
      } else if (t > SERVE_CONTACT + 0.22) {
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

    // Still holding as the ball arrives: swing anyway, late, rather than let it pass.
    if (this.held && this.now >= plan.t) this.queue(this.now, true);
    const q = this.queued;
    if (q && !b.swing && plan.t - this.now < SWING_LEAD * 1.5 && this.canReachAt(s, plan)) {
      b.swing = { t: Math.max(plan.t, this.now), kind: this.humanKind(plan, q.shot), pos: plan.ball, power: 0.45 + q.charge * 0.55 };
    }
    if (this.now < plan.t) return;
    if (q) {
      if (this.canReach(s)) this.humanStrike(q, plan);
      else this.missed(s);
    } else if (this.now > plan.t + 0.09) {
      this.missed(s);
    }
  }

  private missed(s: Side): void {
    this.bodies[s].plan = null;
    if (s === 1) return;
    if (this.queued) this.events.push({ type: 'whiff', side: s });
    this.queued = this.held = null;
    this.beaten = true;
  }

  // ---------------------------------------------------------------- footwork

  private topSpeed(s: Side): number {
    if (this.opts.mode !== 'match' && s === 1) return 11;
    const { speed } = this.opts.players[s].stats;
    return this.opts.human[s] ? 5.3 + speed * 2.3 : 3.7 + speed * 2.5;
  }

  /** Turn the joystick into footwork. */
  private steer(dt: number): void {
    const b = this.bodies[0];
    const [x, z] = this.stick;
    const push = Math.min(1, Math.hypot(x, z));
    if (this.phase === 'dead' || this.phase === 'over') return;
    b.pace = 1;
    if (this.server === 0 && (this.phase === 'ready' || this.phase === 'toss')) {
      // Along the baseline only, on the correct side of the centre mark.
      if (this.phase === 'ready' && push > 0) {
        const side = -serviceBoxSign(0, this.score.deuceCourt);
        b.tx = side * clamp((b.tx + x * 2.6 * dt) * side, 0.25, HALF_WIDTH - 0.2);
      }
      this.pushing = false;
      return;
    }
    if (this.pushing && push === 0) {
      // Stop where the stick was let go.
      b.tx = b.x;
      b.tz = b.z;
    }
    this.pushing = push > 0;

    const defending = this.phase === 'rally' && this.lastHitter === 1;
    if (defending && !this.beaten && !this.held && !this.queued && this.now >= this.replanAt) {
      this.replanAt = this.now + 1 / 30;
      this.replan(0);
    }
    const plan = defending ? b.plan : null;
    if (plan && (this.held || this.queued)) {
      // Feet are committed: glide into position while the stick aims.
      b.tx = plan.standX;
      b.tz = plan.standZ;
      b.pace = 0.5 + this.opts.footwork * 0.4;
    } else if (push > 0) {
      b.tx = clamp(b.x + (x / push) * 1.8, -8, 8);
      b.tz = clamp(b.z + (z / push) * 1.8, 1.3, WALL_LIMIT);
      b.pace = push;
    } else if (plan) {
      const d = Math.hypot(plan.standX - b.x, plan.standZ - b.z);
      const help = this.opts.autoRun ? Infinity : this.opts.footwork * 1.7;
      b.tx = d < help ? plan.standX : b.x;
      b.tz = d < help ? plan.standZ : b.z;
      b.pace = this.opts.autoRun ? 1 : 0.7;
    } else if (this.phase === 'rally') {
      b.pace = 0.6; // Drift back to cover the court.
    }
  }

  /** Time spent reading the opponent's shot before moving. */
  private reaction(s: Side): number {
    if (this.opts.human[s]) return 0;
    if (this.opts.mode !== 'match') return 0.05;
    // A serve is harder to read than a rally ball.
    return 0.42 - this.opts.players[s].stats.speed * 0.26 + (this.serving ? 0.14 : 0);
  }

  private move(s: Side, dt: number): void {
    const b = this.bodies[s];
    const dx = b.tx - b.x;
    const dz = b.tz - b.z;
    const d = Math.hypot(dx, dz);
    const max = this.phase === 'dead' || this.phase === 'ready' ? Math.min(this.topSpeed(s), 5.6) : this.topSpeed(s) * b.pace;
    // Ease in over the last stride so arrivals do not judder.
    const want = d < 0.02 || this.now < b.holdUntil ? 0 : Math.min(max, Math.sqrt(2 * 22 * d) * 0.8);
    const wx = d > 0 ? (dx / d) * want : 0;
    const wz = d > 0 ? (dz / d) * want : 0;
    const k = 1 - Math.exp(-dt * 12);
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
  private replan(s: Side): void {
    const b = this.bodies[s];
    b.plan = null;
    if (this.phase !== 'rally' || this.lastHitter === s) return;
    const { legs, events } = predict(this.leg, this.opts.surface, 2 - this.bounces);
    const sg = sgn(s);
    const speed = this.topSpeed(s);
    const from = { x: b.x, z: b.z };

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
      if (bounced >= 2) break;
    }

    b.plan = best;
    if (best && !this.opts.human[s]) {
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
    opt: { shot: ShotType; quality: number; stretch: number; grade: Grade | null; heat?: boolean; serve?: boolean; sigma?: number; spread?: Spread },
  ): void {
    const from = this.ball;
    const control = this.opts.players[s].stats.control;
    // Long exchanges wear on accuracy, so no rally can go on for ever.
    const nerves = clamp((this.rally - 2) * 0.12, 0, 1.2);
    const wild = (1 - opt.quality) * (1.3 - control * 0.55) + opt.stretch * 0.5 + nerves * (1.1 - control * 0.6);
    const scale = (opt.sigma ?? 1) * (this.opts.mode !== 'match' && s === 1 ? 0 : 1);
    const spread = opt.spread ?? { x: (0.1 + wild * 0.75) * scale, z: (0.16 + wild * 1.15) * scale, dip: wild * wild * 0.85 * scale };
    const target: [number, number] = [shot.target[0] + this.rng.gauss(spread.x), shot.target[1] + this.rng.gauss(spread.z)];
    // A noisy target must still be over the net.
    if (target[1] * sgn(s) > -1.2) target[1] = -1.2 * sgn(s);
    const { v, top, side } = solveShot(this.now, {
      from,
      target,
      speed: shot.speed * (1 - opt.stretch * 0.25),
      top: shot.top,
      side: shot.side,
      clearance: shot.clearance,
    });
    // Mis-hits dump into the net as well as spraying wide.
    v[1] -= Math.abs(this.rng.gauss(spread.dip));
    const leg = fly(this.now, from, v, top, side);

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
    this.struckAt = this.now;
    this.beaten = false;
    if (s === 0) {
      this.queued = null;
      this.shots++;
    }
    this.events.push({
      type: 'hit',
      side: s,
      t: this.now,
      pos: from,
      kind,
      grade: opt.grade,
      shot: opt.shot,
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
    if (this.opts.human[s]) this.approach[s] = Math.abs(b.z) < 7.5;
    b.tx = clamp(target[0] * 0.22, -1.2, 1.2);
    b.tz = sg * (this.approach[s] ? 3.1 : BASELINE_HOME);
    if (this.approach[s]) b.tx = clamp(target[0] * 0.4, -1.8, 1.8);
  }

  private gradeOf(q: Release, ideal: number): { grade: Grade; quality: number } {
    if (q.auto) return { grade: 'late', quality: 0.25 };
    const err = q.at - ideal;
    const a = Math.abs(err) / this.opts.forgiveness;
    if (a < WINDOWS.perfect) return { grade: 'perfect', quality: 1 };
    if (a < WINDOWS.great) return { grade: 'great', quality: 0.86 };
    if (a < WINDOWS.good) return { grade: 'good', quality: 0.66 };
    return { grade: err < 0 ? 'early' : 'late', quality: clamp(0.5 - (a - WINDOWS.good) * 2, 0.2, 0.5) };
  }

  private humanKind(plan: Plan, shot: ShotType): SwingKind {
    if (plan.kind === 'smash' && shot !== 'drop' && shot !== 'lob') return 'smash';
    if (shot === 'topspin' || shot === 'flat') return plan.kind;
    return plan.kind.startsWith('bh') ? 'bhTouch' : 'fhTouch';
  }

  /** Fill the heat meter. True when this strike spends it. */
  private noteGrade(grade: Grade, canSpend: boolean): boolean {
    if (grade === 'perfect') this.stats[0].perfects++;
    const wasReady = this.heat >= 1;
    if (wasReady && canSpend && grade === 'perfect') {
      this.heat = 0;
      return true;
    }
    this.heat = Math.min(1, this.heat + (grade === 'perfect' ? 0.3 : grade === 'great' ? 0.14 : 0));
    if (!wasReady && this.heat >= 1) this.events.push({ type: 'heatReady' });
    return false;
  }

  /** Where a shot is meant to land, before any error. */
  private shotTarget(shot: ShotType, [ax, az]: [number, number]): [number, number] {
    // With the stick at rest the ball goes back toward the middle.
    // The stick reaches all the way to the lines. How close to go is the player's call.
    const x = clamp(this.bodies[0].x * 0.2 * (1 - Math.abs(ax)) + ax * AIM_EDGE, -AIM_EDGE, AIM_EDGE);
    if (shot === 'drop') return [x * 0.92, -2.7 + clamp(az, -1, 0) * 0.8];
    if (shot === 'lob') return [x * 0.85, -10.2 + az * 0.9];
    // Pushing up goes deep; pulling back shortens the angle.
    return [x, -clamp(8.8 - az * (az < 0 ? 2.3 : 3.2), 5.6, 11.1)];
  }

  /** How far a shot of this quality tends to stray. */
  private spreadOf(shot: ShotType, quality: number, stretch: number, charge: number): Spread {
    const miss = 1 - quality;
    const nerves = clamp((this.rally - 4) * 0.08, 0, 0.7);
    const care = 1.2 - this.opts.players[0].stats.control * 0.5;
    const k = { topspin: 1, flat: 1.2, slice: 0.85, lob: 0.9, drop: 0.8 }[shot] * (0.88 + charge * 0.24) * care;
    return {
      x: (0.26 + miss * 1.4 + stretch * 0.5 + nerves * 0.2) * k,
      z: (0.45 + miss * 2.4 + stretch * 0.8 + nerves * 0.35) * k,
      dip: (0.1 + miss * 1.9 + stretch * 0.4 + nerves * 0.2) * k,
    };
  }

  /** Radius of the circle most clean strikes land in, for the aim marker. */
  get aimSpread(): number {
    const shot = this.queued?.shot ?? this.held?.shot ?? 'topspin';
    if (this.phase === 'toss') return this.serveSpread(shot, 0.95).x * 1.5;
    return this.spreadOf(shot, 0.95, 0, this.queued?.charge ?? this.chargeAt(this.now)).x * 1.5;
  }

  private humanStrike(q: Release, plan: Plan): void {
    const st = this.opts.players[0].stats;
    const { grade, quality } = this.gradeOf(q, plan.t - SWING_LEAD);
    const stretch = this.stretch(0);
    const kind = this.humanKind(plan, q.shot);
    const drive = q.shot === 'topspin' || q.shot === 'flat';
    const heat = this.noteGrade(grade, drive);
    const [, y, z] = this.ball;
    const target = this.shotTarget(q.shot, q.aim);
    // Swing early and the ball is dragged across the body; late and it leaks the other way.
    const err = (q.at - (plan.t - SWING_LEAD)) / this.opts.forgiveness;
    const off = Math.sign(err) * clamp(Math.abs(err) - WINDOWS.perfect, 0, 0.2);
    target[0] += off * 6 * this.fhSign(0) * (plan.kind.startsWith('bh') ? -1 : 1);
    const base = { target, side: 0 };
    const opt = { shot: q.shot, quality, stretch, grade, heat, spread: this.spreadOf(q.shot, quality, stretch, q.charge) };

    if (q.shot === 'lob') {
      const clearance = Math.abs(this.bodies[1].z) < 7 ? 3.6 : 2.9;
      this.strike(0, { ...base, speed: 12.5, top: 0.4, clearance }, kind, opt);
      return;
    }
    if (q.shot === 'drop') {
      this.strike(0, { ...base, speed: 11.5, top: -0.7, clearance: 0.28 }, kind, opt);
      return;
    }

    const force = 0.3 + q.charge * 0.7;
    const smash = kind === 'smash';
    const volley = plan.kind.endsWith('Volley');
    if (q.shot === 'slice' && !smash) {
      // Floats through, then skids and stays low.
      const speed = (16.5 + force * 2.5 + st.power * 2) * (0.8 + 0.2 * quality);
      this.strike(0, { ...base, speed, top: -0.65, clearance: 0.22 }, kind, opt);
      return;
    }
    const flat = q.shot === 'flat';
    let speed = (flat ? 22 + force * 10 : 18.5 + force * 8) + st.power * 5;
    speed *= 0.68 + 0.32 * quality;
    if (smash) speed += 7;
    else if (volley) speed *= 0.88;
    if (heat) speed *= 1.22;
    this.strike(
      0,
      {
        ...base,
        speed,
        top: smash || volley ? 0.1 : flat ? 0.25 : 0.9,
        clearance: smash ? 0.12 : z < 6 || y > 1.5 ? 0.18 : flat ? 0.16 : 0.45,
      },
      kind,
      opt,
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
    const pace = clamp((this.incomingSpeed - 25) / 20, 0, 1);
    // Balls at the ankles or above the shoulder are awkward for anyone.
    const height = plan.ball[1];
    const awkward = clamp((0.62 - height) * 1.1, 0, 0.35) + clamp((height - 1.55) * 0.5, 0, 0.25);
    const comfort = clamp(1 - stretch * 0.6 - pace * (0.7 - st.control * 0.5) - awkward * (1.1 - st.control), 0.05, 1);
    const quality = clamp(0.32 + st.control * 0.5 + this.rng.gauss(0.13) - (1 - comfort) * 0.34, 0.08, 1);
    const own = Math.abs(me.z);
    const foeAtNet = Math.abs(foe.z) < 7;
    const open = foe.x > 0.25 ? -1 : foe.x < -0.25 ? 1 : this.rng.chance(0.5) ? 1 : -1;
    const smash = plan.kind === 'smash';
    const volley = plan.kind.endsWith('Volley');

    if (!smash && foeAtNet && this.rng.chance(0.2 + st.touch * 0.35)) {
      this.strike(
        s,
        { target: [open * 2.2, -sg * 10.2], speed: 12, top: 0.4, side: 0, clearance: 3.3 },
        plan.kind.startsWith('fh') ? 'fhTouch' : 'bhTouch',
        { shot: 'lob', quality, stretch, grade: null },
      );
      return;
    }
    if (!smash && own < 11 && Math.abs(foe.z) > 11 && comfort > 0.6 && this.rng.chance(st.touch * 0.22)) {
      this.strike(
        s,
        { target: [open * 2.4, -sg * 2.8], speed: 11.5, top: -0.7, side: 0, clearance: 0.32 },
        plan.kind.startsWith('fh') ? 'fhTouch' : 'bhTouch',
        { shot: 'drop', quality, stretch, grade: null },
      );
      return;
    }

    const attack = foeAtNet || smash || this.rng.chance(st.aggression * comfort + (own < 10 ? 0.2 : 0));
    const x = attack ? open * this.rng.range(2.1, 2.5 + st.aggression * 0.9) : this.rng.range(-2.1, 2.1);
    const depth = this.rng.range(7.4, 8.8 + st.control * 1.4);
    const drive = !smash && !volley;
    const slice = drive && this.rng.chance(stretch * 0.55 + (height < 0.6 ? 0.2 : 0) + st.touch * 0.14);
    const flat = !slice && attack && this.rng.chance(0.25 + st.aggression * 0.5);
    let speed = 20 + st.power * 6 + (flat ? 4 : 0) * comfort + this.rng.gauss(0.6);
    if (slice) speed = 16 + st.power * 2.5;
    if (smash) speed += 6;
    if (volley) speed *= 0.88;
    this.approach[s] =
      this.approach[s] || (own < 9.5 && this.rng.chance(st.net)) || (attack && this.rng.chance(st.net * 0.3));
    this.strike(
      s,
      {
        target: [x, -sg * depth],
        speed: speed * (0.82 + 0.18 * comfort),
        top: slice ? -0.6 : !drive ? 0.1 : flat ? 0.3 : 0.85,
        side: 0,
        clearance: smash ? 0.12 : volley ? 0.2 : slice ? 0.25 : flat ? 0.22 : 0.5,
      },
      slice ? (plan.kind.startsWith('bh') ? 'bhTouch' : 'fhTouch') : plan.kind,
      { shot: slice ? 'slice' : flat ? 'flat' : 'topspin', quality, stretch, grade: null },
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
        speed: 18 + k * 8,
        top: 0.75,
        side: 0,
        clearance: 0.75 - k * 0.3,
      },
      kind,
      { shot: 'topspin', quality: 1, stretch: 0, grade: null },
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
    const vy = Math.sqrt(2 * G * 1.5);
    this.leg = fly(this.now, [b.x - this.fhSign(s) * 0.05, 1.65, b.z - sgn(s) * 0.45], [this.fhSign(s) * 0.18, vy, 0]);
    this.pending = null;
    this.queued = this.early = null;
    this.phase = 'toss';
    this.struckAt = this.now;
    if (!this.opts.human[s]) b.swing = this.serveSwing(s, this.now + SERVE_CONTACT);
    this.events.push({ type: 'toss', side: s });
  }

  private serveTarget([ax, az]: [number, number]): [number, number] {
    const box = serviceBoxSign(0, this.score.deuceCourt);
    // The stick moves the aim between the T and the sideline.
    return [box * clamp(2.05 + ax * box * 1.85, 0.2, 3.9), -(5.4 - az * (az < 0 ? 0.6 : 1.4))];
  }

  private serveSpread(shot: ShotType, quality: number): Spread {
    const miss = 1 - quality;
    const k = (shot === 'flat' ? 1 : shot === 'topspin' || shot === 'lob' ? 0.6 : 0.75) * (1.2 - this.opts.players[0].stats.control * 0.4);
    return { x: (0.2 + miss * 0.9) * k, z: (0.42 + miss * 1.5) * k, dip: (0.25 + miss * 1.6) * k };
  }

  private humanServe(q: Release): void {
    const { grade, quality } = this.gradeOf(q, this.leg.t0 + SERVE_CONTACT - SWING_LEAD);
    const st = this.opts.players[0].stats;
    const heat = this.noteGrade(grade, true);
    const flat = q.shot === 'flat';
    const slice = q.shot === 'slice' || q.shot === 'drop';
    // Flat is fastest and riskiest; slice bends away; topspin kicks up and is the safe one.
    let speed = (31 + st.serve * 9) * (flat ? 1.12 : slice ? 0.9 : 0.86) * (0.74 + 0.26 * quality);
    if (heat) speed *= 1.12;
    this.strike(
      0,
      {
        target: this.serveTarget(q.aim),
        speed,
        top: flat ? 0.15 : slice ? 0.1 : 0.9,
        side: slice ? this.fhSign(0) * -0.75 : 0,
        clearance: flat ? 0.12 : slice ? 0.2 : 0.35,
      },
      'serve',
      { shot: q.shot, quality, stretch: 0, grade, heat, serve: true, spread: this.serveSpread(q.shot, quality) },
    );
  }

  private aiServe(s: Side): void {
    const st = this.opts.players[s].stats;
    const box = serviceBoxSign(s, this.score.deuceCourt);
    const second = this.secondServe;
    const quality = clamp(0.5 + st.control * 0.4 + this.rng.gauss(0.13), 0.2, 1);
    const wide = this.rng.chance(st.aggression);
    const lateral = wide ? this.rng.pick([0.7, 3.4]) : this.rng.range(1.2, 2.9);
    const speed = (23 + st.serve * 17 + this.rng.gauss(0.8)) * (second ? 0.8 : 1);
    this.approach[s] = !second && this.rng.chance(st.net * 0.45);
    this.strike(
      s,
      {
        target: [box * lateral, -sgn(s) * this.rng.range(4.9, 5.75)],
        speed,
        top: second ? 0.9 : 0.25,
        side: 0,
        clearance: second ? 0.4 : 0.16,
      },
      'serve',
      { shot: second ? 'topspin' : 'flat', quality, stretch: 0, grade: null, serve: true, sigma: second ? 0.42 : 0.78 },
    );
  }

  /** Rally and practice modes start with a gentle underarm feed. */
  private feed(): void {
    const b = this.bodies[1];
    this.phase = 'rally';
    this.leg = rest(this.now, [b.x - 0.6, 0.95, b.z + 0.45]);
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
    this.queued = this.held = null;
    for (const b of this.bodies) {
      b.pace = 1;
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

  setDrill(d: Drill): void {
    this.drill = d;
    this.setUpPoint();
  }

  private setUpPoint(): void {
    this.approach = [false, false];
    this.rally = 0;
    this.takeStations();
    this.moveFrom = [this.bodies[this.server].x, this.bodies[other(this.server)].x];
    this.enterReady();
  }

  /** Send both players to where the next point starts. */
  private takeStations(): void {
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
  }

  private enterReady(): void {
    this.phase = 'ready';
    this.phaseAt = this.now;
    this.pending = null;
    this.queued = this.held = this.early = null;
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
