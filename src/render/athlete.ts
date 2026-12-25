import * as THREE from 'three';
import type { Look } from '../sim/roster';
import type { PlayerBody, SwingKind } from '../sim/match';
import { SWING_LEAD } from '../sim/match';
import { aim, buildBody, type Body } from './body';

/**
 * An athlete posed entirely in code: a baked body on a small skeleton, two-bone
 * IK for limbs, a distance-driven run cycle, and keyed racket paths that always
 * pass through the exact point where the simulation meets the ball.
 *
 * Local space: +y up, -z is where the player faces, +x is the racket side.
 */

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const BACK = V(0, 0, 1);
const FRONT = V(0, 0, -1);
const RACKET_REACH = 0.5;

interface Key {
  /** Seconds relative to contact. */
  t: number;
  hand: [number, number, number];
  dir: [number, number, number];
  yaw: number;
  lean: number;
}

/** `null` marks the contact key, which is solved from the real ball position. */
type Path = { pre: Key[]; contactDir: [number, number, number]; contactYaw: number; post: Key[] };

const k = (t: number, hand: Key['hand'], dir: Key['dir'], yaw: number, lean = 0.08): Key => ({ t, hand, dir, yaw, lean });

const DRIVE_FH: Path = {
  pre: [k(-0.3, [0.6, 1.24, 0.28], [0.25, 0.8, 0.5], -1.15), k(-0.12, [0.66, 0.86, 0.26], [0.55, -0.1, 0.8], -0.95)],
  contactDir: [0.86, 0.12, -0.32],
  contactYaw: -0.1,
  post: [k(0.13, [-0.12, 1.42, -0.5], [-0.35, 0.75, -0.5], 0.55), k(0.27, [-0.4, 1.45, -0.12], [-0.45, 0.2, 0.85], 0.85)],
};
const DRIVE_BH: Path = {
  pre: [k(-0.3, [-0.52, 1.16, 0.2], [-0.25, 0.75, 0.55], 1.15), k(-0.12, [-0.58, 0.84, 0.2], [-0.5, -0.1, 0.8], 0.95)],
  contactDir: [-0.86, 0.12, -0.32],
  contactYaw: 0.1,
  post: [k(0.13, [0.14, 1.4, -0.5], [0.4, 0.75, -0.45], -0.45), k(0.27, [0.44, 1.5, -0.14], [0.45, 0.35, 0.8], -0.75)],
};
const PATHS: Record<SwingKind, Path> = {
  fh: DRIVE_FH,
  bh: DRIVE_BH,
  fhVolley: {
    pre: [k(-0.3, [0.45, 1.3, -0.2], [0.35, 0.9, 0.1], -0.55), k(-0.12, [0.5, 1.32, -0.12], [0.4, 0.88, 0.2], -0.5)],
    contactDir: [0.62, 0.72, -0.25],
    contactYaw: -0.2,
    post: [k(0.14, [0.2, 1.05, -0.58], [0.45, 0.7, -0.5], 0.05), k(0.27, [0.16, 1.05, -0.5], [0.2, 0.85, -0.4], 0)],
  },
  bhVolley: {
    pre: [k(-0.3, [-0.32, 1.3, -0.18], [-0.35, 0.9, 0.1], 0.7), k(-0.12, [-0.36, 1.32, -0.1], [-0.4, 0.88, 0.2], 0.65)],
    contactDir: [-0.62, 0.72, -0.25],
    contactYaw: 0.35,
    post: [k(0.14, [-0.1, 1.05, -0.56], [-0.45, 0.7, -0.5], 0.1), k(0.27, [0.0, 1.05, -0.5], [-0.2, 0.85, -0.4], 0)],
  },
  fhTouch: {
    pre: [k(-0.3, [0.55, 1.45, 0.12], [0.3, 0.85, 0.4], -0.95), k(-0.12, [0.6, 1.36, 0.08], [0.45, 0.75, 0.45], -0.8)],
    contactDir: [0.8, 0.35, -0.3],
    contactYaw: -0.25,
    post: [k(0.16, [0.24, 0.86, -0.58], [0.55, 0.45, -0.65], 0.1), k(0.3, [0.1, 0.98, -0.55], [0.3, 0.7, -0.6], 0.15)],
  },
  bhTouch: {
    pre: [k(-0.3, [-0.5, 1.45, 0.1], [-0.3, 0.85, 0.4], 1.0), k(-0.12, [-0.54, 1.36, 0.06], [-0.45, 0.75, 0.45], 0.85)],
    contactDir: [-0.8, 0.35, -0.3],
    contactYaw: 0.35,
    post: [k(0.16, [-0.05, 0.88, -0.58], [-0.5, 0.45, -0.65], 0), k(0.3, [0.05, 0.98, -0.55], [-0.2, 0.7, -0.6], -0.05)],
  },
  smash: {
    pre: [k(-0.3, [0.42, 1.62, 0.26], [0.1, 0.85, 0.45], -0.9, -0.1), k(-0.12, [0.4, 1.66, 0.24], [0.15, -0.6, 0.75], -0.7, -0.1)],
    contactDir: [0.1, 0.97, -0.18],
    contactYaw: 0,
    post: [k(0.13, [0.05, 1.2, -0.55], [-0.1, -0.2, -0.95], 0.4, 0.3), k(0.28, [-0.32, 0.8, -0.35], [-0.45, -0.75, -0.2], 0.6, 0.32)],
  },
  serve: {
    pre: [k(-0.3, [0.46, 1.52, 0.26], [0.08, 0.9, 0.35], -1.0, -0.16), k(-0.12, [0.4, 1.6, 0.26], [0.2, -0.7, 0.65], -0.75, -0.12)],
    contactDir: [0.1, 0.97, -0.15],
    contactYaw: 0,
    post: [k(0.13, [0.02, 1.15, -0.56], [-0.1, -0.25, -0.95], 0.45, 0.32), k(0.3, [-0.36, 0.72, -0.34], [-0.45, -0.8, -0.1], 0.65, 0.34)],
  },
};

const smooth = (x: number) => {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
};
const damp = (a: number, b: number, rate: number, dt: number) => a + (b - a) * (1 - Math.exp(-rate * dt));

/** Elbow or knee position for a two-bone chain, bending toward `pole`. */
function solveJoint(root: THREE.Vector3, end: THREE.Vector3, a: number, b: number, pole: THREE.Vector3): THREE.Vector3 {
  const d = V().subVectors(end, root);
  let len = d.length();
  const max = (a + b) * 0.999;
  if (len > max) {
    d.multiplyScalar(max / len);
    end.copy(root).add(d);
    len = max;
  }
  d.normalize();
  const x = (a * a - b * b + len * len) / (2 * len);
  const h = Math.sqrt(Math.max(0, a * a - x * x));
  const p = pole.clone().addScaledVector(d, -pole.dot(d)).normalize();
  return root.clone().addScaledVector(d, x).addScaledVector(p, h);
}

export type Mood = 'play' | 'pose' | 'won' | 'lost' | 'champion';

export interface AthleteFrame {
  body: PlayerBody;
  now: number;
  dt: number;
  ball: THREE.Vector3;
  serving: boolean;
  tossing: boolean;
  tossAt: number;
  mood: Mood;
  moodAge: number;
  /** True while waiting for the other player to strike. */
  alert: boolean;
}

export class Athlete {
  readonly group = new THREE.Group();
  readonly scale: number;
  private rig = new THREE.Group();
  private body: Body;
  private racket = new THREE.Group();
  /** Inverse resting orientation of each limb bone. */
  private rest: Record<string, THREE.Quaternion> = {};
  private len: { upper: number; fore: number; thigh: number; shin: number };
  private headTurn = new THREE.Euler(0, 0, 0, 'YXZ');
  private wrist: Record<'L' | 'R', THREE.Quaternion> = { L: new THREE.Quaternion(), R: new THREE.Quaternion() };
  private phase = 0;
  private cur = {
    hand: V(0.12, 1.05, -0.42),
    dir: V(-0.3, 0.8, -0.5).normalize(),
    off: V(-0.1, 1.1, -0.4),
    yaw: 0,
    lean: 0.1,
    crouch: 0.1,
    hipYaw: 0,
    run: 0,
    shift: 0,
    tail: 0,
    /** 1 with the palm behind the racket, -1 on the backhand side. */
    palm: 1,
    /** How firmly the other hand holds the racket. */
    both: 0,
  };
  private seenSwing: PlayerBody['swing'] = null;

  constructor(
    look: Look,
    private readonly facing: 1 | -1,
    leftHanded = false,
    /** Extra size for the distant player, who is small on a phone. */
    boost = 1,
  ) {
    this.scale = 1.18 * look.height * boost;
    this.body = buildBody(look);
    const r = this.body.rest;
    for (const S of ['L', 'R'] as const) {
      const span = (a: string, b: string) => r[b + S]!.clone().sub(r[a + S]!);
      this.rest['uarm' + S] = aim(span('uarm', 'farm'), BACK).invert();
      this.rest['farm' + S] = aim(span('farm', 'hand'), BACK).invert();
      this.rest['thigh' + S] = aim(span('thigh', 'shin'), FRONT).invert();
      this.rest['shin' + S] = aim(span('shin', 'foot'), FRONT).invert();
      this.rest['hand' + S] = aim(...this.handAxes(S)).invert();
    }
    const d = (a: string, b: string) => r[a]!.distanceTo(r[b]!);
    this.len = { upper: d('uarmR', 'farmR'), fore: d('farmR', 'handR'), thigh: d('thighR', 'shinR'), shin: d('shinR', 'footR') };
    this.rig.add(this.body.mesh);
    this.buildRacket(look.accent);
    this.rig.add(this.racket);

    this.rig.scale.setScalar(this.scale);
    if (leftHanded) this.rig.scale.x *= -1;
    this.group.add(this.rig);
    if (facing === -1) this.rig.rotation.y = Math.PI;
  }

  /** Where a racket handle lies across the resting palm, and which way the fingers point. */
  private handAxes(S: 'L' | 'R'): [THREE.Vector3, THREE.Vector3] {
    const r = this.body.rest;
    const fingers = r['index' + S]!.clone().add(r['pinky' + S]!).multiplyScalar(0.5).sub(r['hand' + S]!).normalize();
    const across = r['index' + S]!.clone().sub(r['pinky' + S]!).normalize();
    return [across.addScaledVector(fingers, 0.45).normalize(), fingers];
  }

  private buildRacket(color: string): void {
    const frame = new THREE.MeshStandardMaterial({ color, roughness: 0.28, metalness: 0.15 });
    const grip = new THREE.MeshStandardMaterial({ color: '#23242b', roughness: 0.9 });
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.019, 0.2, 10), grip);
    handle.position.y = 0.03;
    const throatGeo = new THREE.CylinderGeometry(0.009, 0.01, 0.2, 8);
    for (const s of [-1, 1]) {
      const th = new THREE.Mesh(throatGeo, frame);
      th.position.set(s * 0.036, 0.215, 0);
      th.rotation.z = -s * 0.36;
      this.racket.add(th);
    }
    const hoop = new THREE.Mesh(new THREE.TorusGeometry(0.125, 0.0115, 8, 36), frame);
    hoop.scale.y = 1.25;
    hoop.position.y = 0.455;
    const strings = new THREE.Mesh(new THREE.CircleGeometry(0.124, 28), stringMaterial());
    strings.scale.y = 1.25;
    strings.position.y = 0.455;
    for (const m of [handle, hoop, strings]) {
      m.castShadow = m !== strings;
      this.racket.add(m);
    }
  }

  setVisible(v: boolean): void {
    this.group.visible = v;
  }

  /** Convert a world point into this athlete's local space. */
  private toLocal(p: THREE.Vector3): THREE.Vector3 {
    const l = p.clone().sub(this.group.position);
    l.x /= this.rig.scale.x * this.facing;
    l.z /= this.scale * this.facing;
    l.y /= this.scale;
    return l;
  }

  update(f: AthleteFrame): void {
    const { body, dt } = f;
    const c = this.cur;
    this.group.position.set(body.x, 0, body.z);

    const lx = (body.vx * this.facing) / (this.rig.scale.x < 0 ? -1 : 1);
    const lz = body.vz * this.facing;
    const speed = Math.hypot(lx, lz);
    c.run = damp(c.run, Math.min(1, speed / 3), 10, dt);

    // ---- racket target
    const hand = V();
    const dir = V();
    let yaw = 0;
    let lean = 0.12;
    let rate = 14;
    let offhand: THREE.Vector3 | null = null;
    let armed = false;

    const swing = body.swing ?? this.seenSwing;
    if (body.swing) this.seenSwing = body.swing;
    const plan = body.plan;
    let path: Path | null = null;
    let tau = 0;
    let contact: THREE.Vector3 | null = null;
    let kind: SwingKind | null = null;

    if (swing && f.now - swing.t < 0.42 && f.now - swing.t > -0.5 && f.mood === 'play') {
      kind = swing.kind;
      path = PATHS[kind];
      tau = f.now - swing.t;
      contact = this.toLocal(V(...swing.pos));
    } else if (plan && f.mood === 'play' && plan.t - f.now < 0.95) {
      // Racket back early, then wait at the top of the backswing.
      kind = plan.kind;
      path = PATHS[kind];
      tau = Math.min(f.now - plan.t, -SWING_LEAD);
      contact = this.toLocal(V(...plan.ball));
      if (tau < -0.3) tau = -0.3;
    } else if (!body.swing) this.seenSwing = null;

    if (path && kind && contact) {
      armed = true;
      const cd = V(...path.contactDir).normalize();
      if (kind !== 'serve' && kind !== 'smash') {
        // Angle the racket toward balls above or below the waist.
        cd.y += THREE.MathUtils.clamp((contact.y - 1.0) * 0.9, -0.55, 0.8);
        cd.normalize();
      }
      const ch = contact.clone().addScaledVector(cd, -RACKET_REACH);
      const keys = [
        ...path.pre.map((q) => ({ t: q.t, hand: V(...q.hand), dir: V(...q.dir).normalize(), yaw: q.yaw, lean: q.lean })),
        { t: 0, hand: ch, dir: cd, yaw: path.contactYaw, lean: kind === 'serve' ? 0.1 : 0.14 },
        ...path.post.map((q) => ({ t: q.t, hand: V(...q.hand), dir: V(...q.dir).normalize(), yaw: q.yaw, lean: q.lean })),
      ];
      const last = keys[keys.length - 1]!;
      if (tau >= last.t) {
        hand.copy(last.hand);
        dir.copy(last.dir);
        yaw = last.yaw;
        lean = last.lean;
      } else {
        let i = 0;
        while (i < keys.length - 2 && tau > keys[i + 1]!.t) i++;
        const a = keys[i]!;
        const b = keys[i + 1]!;
        const u = THREE.MathUtils.clamp((tau - a.t) / (b.t - a.t), 0, 1);
        const p0 = keys[Math.max(0, i - 1)]!.hand;
        const p3 = keys[Math.min(keys.length - 1, i + 2)]!.hand;
        for (const ax of ['x', 'y', 'z'] as const) hand[ax] = catmull(p0[ax], a.hand[ax], b.hand[ax], p3[ax], u);
        dir.copy(a.dir).lerp(b.dir, u).normalize();
        yaw = a.yaw + (b.yaw - a.yaw) * u;
        lean = a.lean + (b.lean - a.lean) * u;
      }
      rate = tau > -SWING_LEAD * 0.9 ? 70 : 16;
      // Lunge the body toward balls the arm cannot cover.
      const want = THREE.MathUtils.clamp(contact.x - Math.sign(contact.x) * 0.95, -0.55, 0.55);
      c.shift = damp(c.shift, Math.abs(contact.x) > 0.95 && tau > -0.25 && tau < 0.2 ? want : 0, 14, dt);
      if ((kind === 'bh' || kind === 'bhVolley') && kind === 'bh') offhand = hand.clone().addScaledVector(dir, 0.09);
      else if (tau < -0.05) offhand = V(-0.36, 1.32, -0.42);
      if (kind === 'serve' || kind === 'smash') {
        const raise = smooth(1 - Math.max(0, tau + 0.16) / 0.16);
        offhand = V(-0.16, 1.0 + raise * 0.92, -0.32);
      }
    } else {
      c.shift = damp(c.shift, 0, 10, dt);
      hand.set(0.13, 1.02, -0.43);
      dir.set(-0.42, 0.72, -0.5).normalize();
      if (c.run > 0.25) {
        // Pump the arms while running.
        const p = Math.sin(this.phase);
        hand.set(0.3, 1.0 + 0.06 * p, -0.25 + 0.16 * p * c.run);
        dir.set(0.1, 0.75, -0.6).normalize();
        offhand = V(-0.32, 1.0 - 0.06 * p, -0.2 - 0.2 * p * c.run);
      } else offhand = hand.clone().addScaledVector(dir, 0.2);
    }

    if (f.serving && f.mood === 'play' && !armed) {
      hand.set(0.2, 0.98, -0.36);
      dir.set(-0.1, 0.35, -0.93).normalize();
      offhand = V(-0.24, 0.92, -0.34);
      yaw = -0.45;
    }
    if (f.tossing) {
      const u = smooth(f.tossAt / 0.34);
      offhand = V(-0.12, 0.95 + u * 1.0, -0.36);
      if (!armed || tau <= -0.3) {
        const w = smooth((f.tossAt - 0.1) / 0.45);
        hand.set(0.2 + 0.26 * w, 0.95 + 0.57 * w, -0.3 + 0.56 * w);
        dir.set(0.05, 0.3 + 0.6 * w, -0.9 + 1.25 * w).normalize();
        yaw = -0.45 - 0.55 * w;
        lean = -0.16 * w;
        rate = 18;
      }
    }

    let headPitch = 0;
    if (f.mood === 'pose') {
      // Portrait stance: racket out to the side so it never hides the face.
      hand.set(0.4, 1.0, -0.14);
      dir.set(0.5, 0.84, -0.1).normalize();
      offhand = V(-0.3, 0.97, 0.0);
      yaw = 0.12;
      lean = 0;
    }
    if (f.mood === 'won' || f.mood === 'champion') {
      const p = Math.sin(f.moodAge * (f.mood === 'champion' ? 7 : 11)) * Math.max(0, 1 - f.moodAge * (f.mood === 'champion' ? 0 : 0.6));
      if (f.mood === 'champion') {
        hand.set(0.36, 1.92 + 0.05 * p, -0.08);
        dir.set(0.15, 0.95, 0).normalize();
        offhand = V(-0.38, 1.9 - 0.05 * p, -0.08);
        headPitch = -0.25;
      } else {
        hand.set(0.3, 0.92, -0.2);
        dir.set(0.2, -0.2, -0.95).normalize();
        offhand = V(-0.3, 1.38 + 0.1 * p, -0.36);
      }
      lean = 0.02;
      rate = 10;
    } else if (f.mood === 'lost') {
      hand.set(0.34, 0.76, -0.1);
      dir.set(0.15, -0.65, -0.7).normalize();
      offhand = V(-0.3, 0.8, -0.05);
      lean = 0.16;
      headPitch = 0.42;
      rate = 6;
    }

    c.palm = damp(c.palm, armed && kind!.startsWith('bh') ? -1 : 1, 16, dt);
    c.both = damp(c.both, armed && kind === 'bh' && tau < 0.12 ? 1 : 0, 14, dt);

    // ---- blend toward the target pose
    const a = 1 - Math.exp(-rate * dt);
    c.hand.lerp(hand, a);
    c.dir.lerp(dir, a).normalize();
    c.off.lerp(offhand ?? V(-0.3, 1.05, -0.32), 1 - Math.exp(-Math.min(rate, 26) * dt));
    c.yaw = damp(c.yaw, yaw, Math.min(rate, 34), dt);
    c.lean = damp(c.lean, lean + c.run * 0.1 + c.crouch * 1.1, 12, dt);
    const crouch = f.mood !== 'play' ? 0.01 : armed ? 0.09 : f.serving ? 0.02 : f.alert ? 0.12 : 0.06;
    c.crouch = damp(c.crouch, crouch, 9, dt);

    // ---- hips and feet
    const idle = Math.sin(f.now * 7.5) * 0.014 * (f.alert ? 1 : 0.35) * (1 - c.run);
    const hop = f.mood === 'champion' ? Math.abs(Math.sin(f.moodAge * 6)) * 0.16 : 0;
    const airborne = kind === 'serve' && tau > -0.1 && tau < 0.16 ? Math.sin(((tau + 0.1) / 0.26) * Math.PI) * 0.1 : 0;
    const bob = Math.abs(Math.sin(this.phase)) * 0.035 * c.run;
    const hipY = this.body.rest['hips']!.y - 0.015 - c.crouch - c.run * 0.045 + idle + hop + airborne + bob;
    const wantHip = speed > 0.6 && !armed ? THREE.MathUtils.clamp(-lx * 0.22, -0.9, 0.9) : c.yaw * 0.45;
    c.hipYaw = damp(c.hipYaw, wantHip, 9, dt);
    const hips = V(c.shift, hipY, c.crouch * 0.55);
    const strideLen = 0.75 + speed * 0.23;
    this.phase += (speed * dt * Math.PI * 2) / (strideLen * 2 * this.scale) + (speed < 0.2 ? 0 : 0);

    const hipSide = V(Math.cos(c.hipYaw), 0, -Math.sin(c.hipYaw));
    const feet: THREE.Vector3[] = [];
    const vdir = speed > 0.05 ? V(lx / speed, 0, lz / speed) : V(0, 0, -1);
    [-1, 1].forEach((s, i) => {
      const ph = this.phase + (i ? Math.PI : 0);
      const stance = armed ? 0.27 : 0.2 - c.run * 0.09;
      const foot = hipSide.clone().multiplyScalar(s * stance);
      foot.x += c.shift * 0.35;
      if (armed) foot.z += -s * c.yaw * 0.16;
      foot.addScaledVector(vdir, Math.cos(ph) * strideLen * 0.36 * c.run);
      foot.y = Math.max(0, -Math.sin(ph)) * (0.14 + speed * 0.035) * c.run + hop + airborne;
      feet.push(foot);
    });

    // ---- spine: hips, waist and chest share the turn
    const { bones, rest } = this.body;
    const from = (origin: THREE.Vector3, q: THREE.Quaternion, a: string, b: string) => rest[b]!.clone().sub(rest[a]!).applyQuaternion(q).add(origin);
    const set = (n: string, p: THREE.Vector3, q: THREE.Quaternion) => {
      bones[n]!.position.copy(p);
      bones[n]!.quaternion.copy(q);
    };
    const qHips = new THREE.Quaternion().setFromEuler(new THREE.Euler(-c.lean * 0.3, c.hipYaw, 0, 'YXZ'));
    const qChest = new THREE.Quaternion().setFromEuler(new THREE.Euler(-c.lean, c.yaw, -c.shift * 0.5, 'YXZ'));
    const qSpine = qHips.clone().slerp(qChest, 0.5);
    const spine = from(hips, qHips, 'hips', 'spine');
    const chest = from(spine, qSpine, 'spine', 'chest');
    set('hips', hips, qHips);
    set('spine', spine, qSpine);
    set('chest', chest, qChest);

    // ---- head follows the ball
    const neck = from(chest, qChest, 'chest', 'neck');
    const look = this.toLocal(f.ball).sub(neck);
    look.y -= 0.2;
    const flat = Math.hypot(look.x, look.z);
    const yawTo = f.mood === 'play' ? THREE.MathUtils.clamp(Math.atan2(-look.x, -look.z), c.yaw * 0.6 - 1.15, c.yaw * 0.6 + 1.15) : 0;
    const pitchTo = f.mood === 'play' ? THREE.MathUtils.clamp(Math.atan2(look.y, Math.max(0.3, flat)), -0.5, 0.7) : -headPitch;
    this.headTurn.x = damp(this.headTurn.x, pitchTo, 12, dt);
    this.headTurn.y = damp(this.headTurn.y, yawTo, 12, dt);
    const qHead = new THREE.Quaternion().setFromEuler(this.headTurn);
    const qNeck = qChest.clone().slerp(qHead, 0.5);
    const head = from(neck, qNeck, 'neck', 'head');
    set('neck', neck, qNeck);
    set('head', head, qHead);
    c.tail = damp(c.tail, THREE.MathUtils.clamp(lz * -0.1 + Math.sin(this.phase * 2) * 0.22 * c.run - pitchTo * 0.5, -0.7, 0.7), 7, dt);
    const swish = new THREE.Quaternion().setFromEuler(new THREE.Euler(c.tail, 0, THREE.MathUtils.clamp(-lx * 0.1 + c.yaw * 0.15, -0.6, 0.6)));
    set('tail', from(head, qHead, 'head', 'tail'), qHead.clone().multiply(swish));

    // ---- arms and racket
    const out = V(Math.cos(c.yaw), 0, -Math.sin(c.yaw));
    const grip = this.arm('R', c.hand, c.dir, 1, chest, qChest, out);
    this.arm('L', c.off, c.dir, c.both, chest, qChest, out);
    const y = c.dir;
    const z = V(0, 0, -1).addScaledVector(y, y.z).normalize();
    if (z.lengthSq() < 0.01) z.set(0, 1, 0);
    this.racket.position.copy(grip);
    this.racket.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(V().crossVectors(y, z), y, z));

    // ---- legs
    ([-1, 1] as const).forEach((s, i) => {
      const S = s === -1 ? 'L' : 'R';
      const hip = from(hips, qHips, 'hips', 'thigh' + S);
      const lift = feet[i]!.y - hop - airborne;
      const toe = c.hipYaw - s * 0.1;
      const ankle = feet[i]!.clone();
      ankle.y += rest['foot' + S]!.y + lift * 0.25;
      const knee = solveJoint(hip, ankle, this.len.thigh, this.len.shin, V(-Math.sin(c.hipYaw) + s * 0.16, 0, -Math.cos(c.hipYaw)));
      const pole = V(-Math.sin(c.hipYaw) + s * 0.16, 0.0, -Math.cos(c.hipYaw));
      set('thigh' + S, hip, aim(knee.clone().sub(hip), pole).multiply(this.rest['thigh' + S]!));
      set('shin' + S, knee, aim(ankle.clone().sub(knee), pole).multiply(this.rest['shin' + S]!));
      set('foot' + S, ankle, new THREE.Quaternion().setFromEuler(new THREE.Euler(-lift * 2.8, toe, 0, 'YXZ')));
    });
  }

  /**
   * Solve one arm so its palm reaches `target`. `hold` blends the hand from relaxed
   * to wrapped round a handle pointing along `handle`. Returns where the palm ended up.
   */
  private arm(S: 'L' | 'R', target: THREE.Vector3, handle: THREE.Vector3, hold: number, chest: THREE.Vector3, qChest: THREE.Quaternion, out: THREE.Vector3): THREE.Vector3 {
    const { bones, rest } = this.body;
    const side = S === 'R' ? 1 : -1;
    const from = (origin: THREE.Vector3, q: THREE.Quaternion, a: string, b: string) => rest[b + S]!.clone().sub(rest[a + S]!).applyQuaternion(q).add(origin);
    // The collarbone lifts with a raised arm.
    const clav = rest['clav' + S]!.clone().sub(rest['chest']!).applyQuaternion(qChest).add(chest);
    const raise = THREE.MathUtils.clamp((target.y - clav.y) * 0.9 + 0.12, 0, 0.5);
    const across = THREE.MathUtils.clamp(-side * (target.x * out.x + target.z * out.z) * 0.6, -0.1, 0.35);
    const qClav = qChest.clone().multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, side * across, side * raise)));
    const shoulder = from(clav, qClav, 'clav', 'uarm');

    const palmAt = rest['grip' + S]!.clone().sub(rest['hand' + S]!);
    const wrist = target.clone().sub(palmAt.clone().applyQuaternion(this.wrist[S]));
    const pole = out.clone().multiplyScalar(side * 0.7).add(V(0, -0.75, 0.3));
    const elbow = solveJoint(shoulder, wrist, this.len.upper, this.len.fore, pole);
    const fore = wrist.clone().sub(elbow).normalize();
    const bend = elbow.clone().sub(shoulder.clone().add(wrist).multiplyScalar(0.5)).add(pole.multiplyScalar(0.03));
    const qUpper = aim(elbow.clone().sub(shoulder), bend).multiply(this.rest['uarm' + S]!);
    const qFore = aim(fore, bend).multiply(this.rest['farm' + S]!);

    let qHand = qFore.clone();
    if (hold > 0.01) {
      // Fingers carry on from the forearm; when the two line up, the palm decides the roll.
      const [axis, fingers] = this.handAxes(S);
      const palm = V().crossVectors(axis, fingers);
      const sign = palm.x * side < 0 ? 1 : -1; // Resting palms face the body.
      const facing = V(0, 0, -1).multiplyScalar(sign * (S === 'R' ? this.cur.palm : -this.cur.palm));
      const hint = fore.clone().addScaledVector(V().crossVectors(facing, handle), 0.55);
      qHand = qHand.slerp(aim(handle, hint).multiply(this.rest['hand' + S]!), hold);
    }
    this.wrist[S].copy(qHand);

    // Spread the wrist's roll along the forearm, as the two bones there do.
    const rel = qFore.clone().invert().multiply(qHand);
    const along = rest['hand' + S]!.clone().sub(rest['farm' + S]!).normalize();
    const d = along.dot(V(rel.x, rel.y, rel.z));
    const twist = new THREE.Quaternion(along.x * d, along.y * d, along.z * d, rel.w).normalize();
    if (twist.w < 0) twist.set(-twist.x, -twist.y, -twist.z, -twist.w);
    const qTwist = qFore.clone().multiply(new THREE.Quaternion().slerp(twist, 0.6));

    const set = (n: string, p: THREE.Vector3, q: THREE.Quaternion) => {
      bones[n + S]!.position.copy(p);
      bones[n + S]!.quaternion.copy(q);
    };
    set('clav', clav, qClav);
    set('uarm', shoulder, qUpper);
    set('farm', elbow, qFore);
    set('twist', from(elbow, qFore, 'farm', 'twist'), qTwist);
    set('hand', wrist, qHand);
    return palmAt.applyQuaternion(qHand).add(wrist);
  }

  dispose(): void {
    this.body.dispose();
    this.racket.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    this.group.removeFromParent();
  }
}

function catmull(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  // Reduced tension: full Catmull-Rom overshoots on the short, fast contact segment.
  const m1 = (p2 - p0) * 0.35;
  const m2 = (p3 - p1) * 0.35;
  return (2 * t3 - 3 * t2 + 1) * p1 + (t3 - 2 * t2 + t) * m1 + (-2 * t3 + 3 * t2) * p2 + (t3 - t2) * m2;
}

let strings: THREE.MeshBasicMaterial | null = null;
function stringMaterial(): THREE.MeshBasicMaterial {
  if (strings) return strings;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.strokeStyle = 'rgba(255,255,255,0.85)';
  g.lineWidth = 2.5;
  for (let i = 8; i < 128; i += 11) {
    g.beginPath();
    g.moveTo(i, 0);
    g.lineTo(i, 128);
    g.moveTo(0, i);
    g.lineTo(128, i);
    g.stroke();
  }
  strings = new THREE.MeshBasicMaterial({
    map: new THREE.CanvasTexture(c),
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  return strings;
}
