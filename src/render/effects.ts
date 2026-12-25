import * as THREE from 'three';
import { HALF_LENGTH, HALF_WIDTH } from '../sim/court';
import type { Match, Hit } from '../sim/match';
import { WINDOW_PERFECT } from '../sim/match';
import type { VenueTheme } from './venue';
import { glowTexture } from './venue';

const TRAIL = 26;
const TRAIL_TIME = 0.17;
const PARTICLES = 260;
const ACCENT = new THREE.Color('#d9ff43');
const WHITE = new THREE.Color('#ffffff');
const HEAT = new THREE.Color('#ff7a2f');
/** Reads on clay, grass and blue courts alike. */
const RISK = new THREE.Color('#ff5ce1');

interface Particle {
  p: THREE.Vector3;
  v: THREE.Vector3;
  life: number;
  max: number;
  size: number;
  gravity: number;
  spin: number;
  drag: number;
}

/** Trail, timing ring, impact particles, ball marks and rally targets. */
export class Effects {
  private group = new THREE.Group();
  private trail: THREE.Mesh;
  private trailPts: { p: THREE.Vector3; t: number }[] = [];
  private trailColor = new THREE.Color('#ffffff');
  private trailGain = 0.4;
  private ring: THREE.Mesh;
  private ringGoal: THREE.Mesh;
  private ringMat: THREE.MeshBasicMaterial;
  private goalMat: THREE.MeshBasicMaterial;
  private mesh: THREE.InstancedMesh;
  private particles: Particle[] = [];
  private cursor = 0;
  private marks: THREE.Mesh[] = [];
  private markAt = 0;
  private target: THREE.Group;
  /** Where the lesson wants the player to stand. */
  goal: { x: number; z: number } | null = null;
  private spot: THREE.Mesh;
  private aim: THREE.Mesh;
  private aimEdge: THREE.MeshBasicMaterial;
  private landing: THREE.Mesh;
  private landingAge = 9;
  private flash: THREE.Sprite;
  private flashAge = 9;
  private theme: VenueTheme | null = null;
  private clock = 0;

  constructor(scene: THREE.Scene) {
    scene.add(this.group);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(TRAIL * 2 * 3), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(TRAIL * 2 * 4), 4));
    const idx: number[] = [];
    for (let i = 0; i < TRAIL - 1; i++) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    g.setIndex(idx);
    this.trail = new THREE.Mesh(
      g,
      new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, side: THREE.DoubleSide, depthWrite: false, fog: false }),
    );
    this.trail.frustumCulled = false;

    this.ringMat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, depthTest: false, depthWrite: false, fog: false, side: THREE.DoubleSide });
    this.goalMat = this.ringMat.clone();
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.94, 1, 56), this.ringMat);
    this.ringGoal = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 48), this.goalMat);
    this.ring.renderOrder = this.ringGoal.renderOrder = 20;

    const quad = new THREE.PlaneGeometry(1, 1);
    this.mesh = new THREE.InstancedMesh(quad, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, transparent: true, opacity: 0.95, fog: false }), PARTICLES);
    this.mesh.frustumCulled = false;
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < PARTICLES; i++) {
      this.particles.push({ p: new THREE.Vector3(), v: new THREE.Vector3(), life: 0, max: 1, size: 0, gravity: 0, spin: 0, drag: 0 });
      this.mesh.setMatrixAt(i, zero);
      this.mesh.setColorAt(i, WHITE);
    }

    const markGeo = new THREE.CircleGeometry(0.1, 14);
    for (let i = 0; i < 30; i++) {
      const m = new THREE.Mesh(markGeo, new THREE.MeshBasicMaterial({ color: '#000', transparent: true, opacity: 0, depthWrite: false }));
      m.rotation.x = -Math.PI / 2;
      m.position.y = 0.0115;
      this.marks.push(m);
      this.group.add(m);
    }

    this.target = new THREE.Group();
    for (const [r0, r1, o] of [[0.94, 1, 0.95], [0.6, 0.64, 0.7], [0, 0.6, 0.22]] as const) {
      const m = new THREE.Mesh(
        r0 === 0 ? new THREE.CircleGeometry(r1, 40) : new THREE.RingGeometry(r0, r1, 48),
        new THREE.MeshBasicMaterial({ color: '#d9ff43', transparent: true, opacity: o, depthWrite: false }),
      );
      m.rotation.x = -Math.PI / 2;
      this.target.add(m);
    }
    this.target.visible = false;
    this.landing = new THREE.Mesh(
      new THREE.RingGeometry(0.72, 1, 40),
      new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0, depthWrite: false }),
    );
    this.landing.rotation.x = -Math.PI / 2;
    this.landing.position.y = 0.016;
    const mark = (inner: number) => {
      const m = new THREE.Mesh(new THREE.RingGeometry(inner, 1, 40), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0, depthWrite: false }));
      m.rotation.x = -Math.PI / 2;
      m.position.y = 0.018;
      return m;
    };
    this.spot = mark(0.8);
    this.aim = mark(0.6);
    const edge = new THREE.Mesh(new THREE.RingGeometry(0.5, 1.12, 40), new THREE.MeshBasicMaterial({ color: '#10131f', transparent: true, opacity: 0, depthWrite: false }));
    edge.position.z = -0.002;
    edge.renderOrder = -1;
    this.aim.add(edge);
    this.aimEdge = edge.material;
    this.flash = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: glowTexture(), transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }),
    );
    this.group.add(this.trail, this.ring, this.ringGoal, this.mesh, this.target, this.landing, this.spot, this.aim, this.flash);
  }

  reset(theme: VenueTheme): void {
    this.theme = theme;
    for (const m of this.marks) (m.material as THREE.MeshBasicMaterial).opacity = 0;
    for (const p of this.particles) p.life = 0;
    this.trailPts = [];
  }

  onHit(h: Hit): void {
    const p = new THREE.Vector3(...h.pos);
    this.trailPts = [];
    const strong = h.grade === 'perfect';
    this.trailColor.copy(h.heat ? HEAT : strong ? ACCENT : WHITE);
    this.trailGain = h.heat ? 1 : strong ? 0.85 : h.grade === 'great' ? 0.55 : 0.36;
    if (h.side === 0 && h.grade) {
      this.flash.position.copy(p);
      (this.flash.material as THREE.SpriteMaterial).color.copy(this.trailColor);
      this.flashAge = strong || h.heat ? 0 : 0.12;
      this.landing.position.x = h.target[0];
      this.landing.position.z = h.target[1];
      this.landingAge = 0;
    }
    if (strong || h.heat) this.burst(p, h.heat ? HEAT : ACCENT, h.heat ? 26 : 14, 5, 0.09, 6);
  }

  onBounce(p: THREE.Vector3, impact: number, first: boolean): void {
    if (!this.theme) return;
    const c = new THREE.Color(this.theme.dust);
    if (impact > 2) this.burst(p, c, Math.min(12, Math.round(impact * 1.3)), 1.6, 0.075, 5, 0.6);
    if (first) {
      const m = this.marks[this.markAt++ % this.marks.length]!;
      m.position.x = p.x;
      m.position.z = p.z;
      m.scale.set(0.9, 1.5, 1);
      const mat = m.material as THREE.MeshBasicMaterial;
      mat.color.set(this.theme.id === 'costa' ? '#7c2f16' : '#0a0d20');
      mat.opacity = this.theme.marks;
    }
  }

  confetti(p: THREE.Vector3): void {
    const colors = ['#d9ff43', '#ffffff', '#ff8a5c', '#64ffd8', '#ffd23e', '#ff5d7a'];
    for (let i = 0; i < 170; i++) {
      this.emit(
        new THREE.Vector3(p.x + (Math.random() - 0.5) * 9, 4 + Math.random() * 4.5, p.z + (Math.random() - 0.5) * 7),
        new THREE.Vector3((Math.random() - 0.5) * 2, Math.random() * 1.4, (Math.random() - 0.5) * 2),
        new THREE.Color(colors[i % colors.length]),
        3 + Math.random() * 2.2,
        0.08 + Math.random() * 0.06,
        1.5,
        1.1,
      );
    }
  }

  private burst(p: THREE.Vector3, c: THREE.Color, n: number, speed: number, size: number, gravity: number, up = 1): void {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = new THREE.Vector3(Math.cos(a), Math.random() * 1.3 * up + 0.2, Math.sin(a)).multiplyScalar(speed * (0.35 + Math.random() * 0.65));
      this.emit(p.clone(), v, c, 0.3 + Math.random() * 0.3, size * (0.6 + Math.random() * 0.8), gravity, 1.8);
    }
  }

  private emit(p: THREE.Vector3, v: THREE.Vector3, c: THREE.Color, life: number, size: number, gravity: number, drag: number): void {
    const i = this.cursor++ % PARTICLES;
    Object.assign(this.particles[i]!, { p, v, life, max: life, size, gravity, spin: Math.random() * 6, drag });
    this.mesh.setColorAt(i, c);
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  update(match: Match, ball: THREE.Vector3, cam: THREE.Camera, dt: number, simDt: number, showCue: boolean, visible: boolean): void {
    this.clock += dt;
    this.updateTrail(match, ball, cam, visible);
    this.updateRing(match, ball, cam, showCue);

    const M = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const s = new THREE.Vector3();
    this.particles.forEach((p, i) => {
      if (p.life <= 0) {
        this.mesh.setMatrixAt(i, M.makeScale(0, 0, 0));
        return;
      }
      p.life -= simDt;
      p.v.y -= p.gravity * simDt;
      p.v.multiplyScalar(Math.exp(-p.drag * simDt));
      p.p.addScaledVector(p.v, simDt);
      if (p.p.y < 0.02) {
        p.p.y = 0.02;
        p.v.set(0, 0, 0);
      }
      const k = Math.min(1, (p.life / p.max) * 2.5) * p.size;
      e.set(p.spin + p.life * 7, p.spin * 2 + p.life * 5, p.spin);
      this.mesh.setMatrixAt(i, M.compose(p.p, q.setFromEuler(e), s.setScalar(Math.max(0, k))));
    });
    this.mesh.instanceMatrix.needsUpdate = true;

    this.target.visible = !!match.target && visible;
    if (match.target) {
      const pulse = 1 + Math.sin(this.clock * 4) * 0.045;
      this.target.position.set(match.target.x, 0.017, match.target.z);
      this.target.scale.setScalar(match.target.r * pulse);
    }

    this.updateMarkers(match, dt, showCue);
    this.landingAge += dt;
    const la = this.landingAge / 0.9;
    (this.landing.material as THREE.MeshBasicMaterial).opacity = la < 1 && visible ? 0.75 * (1 - la) : 0;
    this.landing.scale.setScalar(0.3 + Math.min(1, la * 2.4) * 0.38);
    this.flashAge += dt;
    const fa = this.flashAge / 0.22;
    (this.flash.material as THREE.SpriteMaterial).opacity = fa < 1 ? (1 - fa) * 0.95 : 0;
    this.flash.scale.setScalar(1 + fa * 2.6);
  }

  private updateTrail(match: Match, ball: THREE.Vector3, cam: THREE.Camera, visible: boolean): void {
    this.trail.visible = visible && match.phase !== 'ready';
    if (match.phase === 'ready' || match.phase === 'toss') this.trailPts = [];
    else {
      this.trailPts.unshift({ p: ball.clone(), t: match.now });
      // A length of time, not a count of frames, so it matches on every screen.
      while (this.trailPts.length > TRAIL || match.now - this.trailPts.at(-1)!.t > TRAIL_TIME) this.trailPts.pop();
    }
    const pos = this.trail.geometry.attributes.position as THREE.BufferAttribute;
    const col = this.trail.geometry.attributes.color as THREE.BufferAttribute;
    const side = new THREE.Vector3();
    const dir = new THREE.Vector3();
    const view = new THREE.Vector3();
    const n = this.trailPts.length;
    for (let i = 0; i < TRAIL; i++) {
      const a = this.trailPts[Math.min(i, Math.max(0, n - 1))]?.p ?? ball;
      const b = this.trailPts[Math.min(i + 1, Math.max(0, n - 1))]?.p ?? ball;
      dir.subVectors(b, a);
      view.subVectors(cam.position, a);
      side.crossVectors(dir, view);
      if (side.lengthSq() < 1e-8) side.set(1, 0, 0);
      const u = Math.min(1, i / Math.max(1, n - 1));
      side.normalize().multiplyScalar(0.07 * (1 - u) * (0.7 + this.trailGain * 0.5));
      pos.setXYZ(i * 2, a.x + side.x, a.y + side.y, a.z + side.z);
      pos.setXYZ(i * 2 + 1, a.x - side.x, a.y - side.y, a.z - side.z);
      const alpha = n > 1 ? (1 - u) ** 1.6 * this.trailGain : 0;
      for (const j of [0, 1]) col.setXYZW(i * 2 + j, this.trailColor.r, this.trailColor.g, this.trailColor.b, alpha);
    }
    pos.needsUpdate = col.needsUpdate = true;
  }

  /** Where to stand for the incoming ball, and where the shot being held will go. */
  private updateMarkers(match: Match, dt: number, show: boolean): void {
    const me = match.bodies[0];
    const plan = match.cue?.plan;
    const stand = this.goal ?? (plan ? { x: plan.standX, z: plan.standZ } : null);
    const spot = this.spot.material as THREE.MeshBasicMaterial;
    const away = stand ? Math.hypot(stand.x - me.x, stand.z - me.z) : 0;
    const spotOn = show && stand ? (this.goal ? 0.9 : Math.min(0.55, Math.max(0, away - 0.35) * 0.6)) : 0;
    spot.opacity += (spotOn - spot.opacity) * Math.min(1, dt * 14);
    if (stand) {
      this.spot.position.x = stand.x;
      this.spot.position.z = stand.z;
      this.spot.scale.setScalar(this.goal ? 0.6 + Math.sin(this.clock * 5) * 0.06 : 0.42);
    }
    const aim = match.aim;
    const mat = this.aim.material as THREE.MeshBasicMaterial;
    // The circle is where a clean strike tends to land. Pink: part of it is out.
    const spread = match.aimSpread;
    const serving = match.phase === 'toss';
    const risky = !!aim && !serving && (Math.abs(aim[0]) + spread > HALF_WIDTH + 0.05 || Math.abs(aim[1]) + spread * 1.9 > HALF_LENGTH);
    mat.color.copy(risky ? RISK : ACCENT);
    mat.opacity += ((show && aim ? 0.95 : 0) - mat.opacity) * Math.min(1, dt * 16);
    this.aimEdge.opacity = mat.opacity * 0.5;
    if (aim) {
      const k = mat.opacity < 0.1 ? 1 : 1 - Math.exp(-dt * 18);
      this.aim.position.x += (aim[0] - this.aim.position.x) * k;
      this.aim.position.z += (aim[1] - this.aim.position.z) * k;
    }
    this.aim.scale.setScalar(Math.max(0.32, spread));
  }

  /** The ring closes on the ball; let go as the two circles meet. */
  private updateRing(match: Match, ball: THREE.Vector3, cam: THREE.Camera, show: boolean): void {
    const cue = match.cue;
    const lead = cue ? cue.ideal - match.now : 0;
    const on = show && !!cue && !cue.swung && lead < 0.75 && lead > -0.16;
    this.ring.visible = this.ringGoal.visible = on;
    if (!on) return;
    const goal = 0.36;
    this.ring.position.copy(ball);
    this.ringGoal.position.copy(ball);
    this.ring.quaternion.copy(cam.quaternion);
    this.ringGoal.quaternion.copy(cam.quaternion);
    const k = Math.max(0, lead) / 0.75;
    this.ring.scale.setScalar(goal + k * 1.9);
    this.ringGoal.scale.setScalar(goal);
    const now = Math.abs(lead) < WINDOW_PERFECT * match.opts.forgiveness;
    const hot = match.heat >= 1 ? HEAT : ACCENT;
    this.ringMat.color.copy(now ? hot : WHITE);
    this.goalMat.color.copy(now ? hot : WHITE);
    this.ringMat.opacity = lead < 0 && !now ? 0.25 : Math.min(1, (0.75 - lead) * 5) * 0.95;
    this.goalMat.opacity = now ? 1 : 0.55;
  }
}
