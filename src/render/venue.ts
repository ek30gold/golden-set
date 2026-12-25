import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { HALF_DOUBLES, HALF_LENGTH, HALF_WIDTH, NET_CENTRE, NET_POST, SERVICE_Z, netHeight } from '../sim/court';
import type { VenueId } from '../sim/roster';
import { Rng } from '../sim/rng';

export interface VenueTheme {
  id: VenueId;
  /** Used by menus so the UI belongs to the court behind it. */
  ui: { court: string; deep: string; line: string };
  court: string;
  surround: string;
  lines: string;
  wall: string;
  sky: [string, string, string];
  fog: [string, number, number];
  sun: { color: string; intensity: number; pos: [number, number, number] };
  ambient: { sky: string; ground: string; intensity: number };
  crowd: string[];
  dust: string;
  marks: number;
}

export const THEMES: Record<VenueId, VenueTheme> = {
  rooftop: {
    id: 'rooftop',
    ui: { court: '#2a5be0', deep: '#141a4a', line: '#ffffff' },
    court: '#2f62e6',
    surround: '#1c2f86',
    lines: '#ffffff',
    wall: '#141a44',
    sky: ['#0b1140', '#43358f', '#ff9f78'],
    fog: ['#4a3a86', 45, 170],
    sun: { color: '#fff1dc', intensity: 2.5, pos: [-9, 20, 9] },
    ambient: { sky: '#8fa4ff', ground: '#3b2f6e', intensity: 1.5 },
    crowd: ['#ff8a5c', '#ffd23e', '#f4f4f0', '#7fd6c2', '#8b7bff', '#ff5d7a', '#2b3a7a'],
    dust: '#9db5ff',
    marks: 0.1,
  },
  costa: {
    id: 'costa',
    ui: { court: '#cf5a30', deep: '#5e1f1c', line: '#fff6ea' },
    court: '#d2683c',
    surround: '#b9522d',
    lines: '#fff8ee',
    wall: '#1f5a52',
    sky: ['#5f86c9', '#f3b98d', '#ffe2ae'],
    fog: ['#f6c79c', 60, 230],
    sun: { color: '#ffd6a0', intensity: 3.4, pos: [-15, 13, -7] },
    ambient: { sky: '#fff1e6', ground: '#c08a72', intensity: 1.6 },
    crowd: ['#ffffff', '#ffe9c9', '#ffd76a', '#ff9b6b', '#5fb0b7', '#e85d4a', '#f5c6b0'],
    dust: '#f0a277',
    marks: 0.4,
  },
  lawn: {
    id: 'lawn',
    ui: { court: '#3f8f45', deep: '#123b2a', line: '#ffffff' },
    court: '#62ad4b',
    surround: '#3f8a41',
    lines: '#ffffff',
    wall: '#14452f',
    sky: ['#4f9fe6', '#a9d8fb', '#f2faff'],
    fog: ['#d8efff', 60, 230],
    sun: { color: '#fff6e0', intensity: 3.2, pos: [11, 19, 6] },
    ambient: { sky: '#dff1ff', ground: '#4f8a45', intensity: 1.5 },
    crowd: ['#ffffff', '#f7f2e4', '#e9eef7', '#ffd8d8', '#cfe4ff', '#e6d8f5', '#24513b'],
    dust: '#a8d58a',
    marks: 0.14,
  },
  aurora: {
    id: 'aurora',
    ui: { court: '#2a2f7d', deep: '#0b0f33', line: '#8dffe0' },
    court: '#2d3490',
    surround: '#171b57',
    lines: '#a9ffe9',
    wall: '#0e1240',
    sky: ['#050a26', '#0f2350', '#2b6f86'],
    fog: ['#1d4a6a', 50, 190],
    sun: { color: '#dff4ff', intensity: 2.3, pos: [7, 21, 8] },
    ambient: { sky: '#7fd9e8', ground: '#2a2170', intensity: 1.55 },
    crowd: ['#64ffd8', '#bfe9ff', '#8b7bff', '#ffffff', '#ff7bd0', '#2b3a7a', '#ffe14d'],
    dust: '#a9ffe9',
    marks: 0.08,
  },
};

const lam = (color: string, extra: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness: 0.95, metalness: 0, ...extra });

export class Venue {
  readonly group = new THREE.Group();
  readonly sun: THREE.DirectionalLight;
  readonly theme: VenueTheme;
  private time = { value: 0 };
  private cheer = { value: 0 };
  private cheerTarget = 0;
  private net!: THREE.Mesh;
  private netShake = 0;
  private netAt = 0;
  private netBase!: Float32Array;
  private snow: THREE.Points | null = null;

  constructor(id: VenueId, eventName: string) {
    const t = (this.theme = THEMES[id]);
    this.buildSky(t);
    this.group.add(new THREE.HemisphereLight(t.ambient.sky, t.ambient.ground, t.ambient.intensity));
    this.sun = new THREE.DirectionalLight(t.sun.color, t.sun.intensity);
    this.sun.position.set(...t.sun.pos);
    this.sun.castShadow = true;
    const cam = this.sun.shadow.camera;
    cam.left = -15;
    cam.right = 15;
    cam.top = 19;
    cam.bottom = -19;
    cam.near = 1;
    cam.far = 60;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.03;
    this.sun.shadow.radius = 3;
    this.group.add(this.sun, this.sun.target);

    this.buildCourt(t);
    this.buildNet();
    this.buildWalls(t, eventName);
    this.buildFurniture(t);
    if (id === 'rooftop') this.rooftop();
    if (id === 'costa') this.costa();
    if (id === 'lawn') this.lawn();
    if (id === 'aurora') this.aurora();
  }

  // ------------------------------------------------------------------ shared

  private buildSky(t: VenueTheme): void {
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        a: { value: new THREE.Color(t.sky[0]) },
        b: { value: new THREE.Color(t.sky[1]) },
        c: { value: new THREE.Color(t.sky[2]) },
        time: this.time,
        aurora: { value: t.id === 'aurora' ? 1 : 0 },
        stars: { value: t.id === 'aurora' || t.id === 'rooftop' ? 1 : 0 },
      },
      vertexShader: `varying vec3 d; void main(){ d = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `
        varying vec3 d; uniform vec3 a,b,c; uniform float time,aurora,stars;
        float h(vec2 p){ return fract(sin(dot(p,vec2(41.3,289.1)))*43758.5); }
        float n(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
          return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
        void main(){
          float y = max(d.y, 0.0);
          vec3 col = mix(c, b, smoothstep(0.0, 0.22, y));
          col = mix(col, a, smoothstep(0.15, 0.75, y));
          if (stars > 0.5) {
            vec2 g = vec2(atan(d.x,-d.z)*60., d.y*90.);
            float s = step(0.988, h(floor(g))) * smoothstep(.45,.0,length(fract(g)-.5));
            col += s * smoothstep(.12,.5,y) * .8;
          }
          if (aurora > 0.5) {
            float x = atan(d.x,-d.z);
            for (int i=0;i<3;i++){
              float fi=float(i);
              float w = n(vec2(x*2.6+fi*7.+time*.05, time*.07+fi))*0.13 + .015 + fi*.075;
              float band = smoothstep(w-.02,w+.01,d.y)*exp(-(d.y-w)*(9.-fi*1.5));
              float rays = .55+.45*n(vec2(x*26.+fi*30.+time*.25, 1.));
              vec3 tint = mix(vec3(.15,1.,.68), vec3(.6,.3,1.), clamp((d.y-w)*4.+fi*.18,0.,1.));
              col += tint*band*rays*.62;
            }
          }
          gl_FragColor = vec4(col,1.0);
          #include <colorspace_fragment>
        }`,
    });
    const sky = new THREE.Mesh(new THREE.SphereGeometry(320, 32, 24), mat);
    sky.renderOrder = -10;
    this.group.add(sky);
  }

  private buildCourt(t: VenueTheme): void {
    const flat = (w: number, h: number, x: number, z: number, y: number) => {
      const g = new THREE.PlaneGeometry(w, h);
      g.rotateX(-Math.PI / 2);
      g.translate(x, y, z);
      return g;
    };
    const surround = new THREE.Mesh(flat(26, 38, 0, 0, 0), lam(t.surround, { map: this.grain(t, 26, 38, false) }));
    surround.receiveShadow = true;
    const inner = new THREE.Mesh(
      flat(HALF_DOUBLES * 2, HALF_LENGTH * 2, 0, 0, 0.004),
      lam(t.court, { map: this.grain(t, 11, 24, t.id === 'lawn'), roughness: t.id === 'aurora' ? 0.35 : 0.92 }),
    );
    inner.receiveShadow = true;
    this.group.add(surround, inner);

    const w = 0.07;
    const y = 0.009;
    const L = HALF_LENGTH * 2;
    const lines = [
      flat(w, L, HALF_WIDTH, 0, y),
      flat(w, L, -HALF_WIDTH, 0, y),
      flat(w, L, HALF_DOUBLES, 0, y),
      flat(w, L, -HALF_DOUBLES, 0, y),
      flat(HALF_DOUBLES * 2 + w, 0.11, 0, HALF_LENGTH, y),
      flat(HALF_DOUBLES * 2 + w, 0.11, 0, -HALF_LENGTH, y),
      flat(HALF_WIDTH * 2, w, 0, SERVICE_Z, y),
      flat(HALF_WIDTH * 2, w, 0, -SERVICE_Z, y),
      flat(w, SERVICE_Z * 2, 0, 0, y),
      flat(w, 0.25, 0, HALF_LENGTH - 0.15, y),
      flat(w, 0.25, 0, -HALF_LENGTH + 0.15, y),
    ];
    const mat =
      t.id === 'aurora'
        ? new THREE.MeshBasicMaterial({ color: t.lines })
        : lam(t.lines, { emissive: new THREE.Color(t.lines), emissiveIntensity: 0.18 });
    const mesh = new THREE.Mesh(mergeGeometries(lines), mat);
    mesh.receiveShadow = true;
    this.group.add(mesh);
  }

  /** Fine texture so large flat colours do not look like plastic. */
  private grain(t: VenueTheme, w: number, h: number, stripes: boolean): THREE.Texture {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 512;
    const g = c.getContext('2d')!;
    const rng = new Rng(9);
    g.fillStyle = '#f3f3f3';
    g.fillRect(0, 0, 256, 512);
    if (stripes) {
      for (let i = 0; i < 12; i++) {
        g.fillStyle = i % 2 ? '#ffffff' : '#d9e4d2';
        g.fillRect(0, (i * 512) / 12, 256, 512 / 12 + 1);
      }
      // Worn patches behind each baseline, as on any lawn by the second week.
      for (const y of [26, 486]) {
        const r = g.createRadialGradient(128, y, 4, 128, y, 66);
        r.addColorStop(0, 'rgba(255,226,160,0.55)');
        r.addColorStop(1, 'rgba(255,226,160,0)');
        g.fillStyle = r;
        g.fillRect(0, y - 40, 256, 80);
      }
    }
    const n = t.id === 'costa' ? 9000 : 6500;
    for (let i = 0; i < n; i++) {
      const v = rng.range(0, 1);
      g.fillStyle = v > 0.5 ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.055)';
      g.fillRect(rng.range(0, 256), rng.range(0, 512), rng.range(0.6, 2), rng.range(0.6, 2));
    }
    if (t.id === 'costa') {
      g.strokeStyle = 'rgba(255,255,255,0.10)';
      for (let i = 0; i < 46; i++) {
        g.lineWidth = rng.range(1, 3);
        const x = rng.range(-20, 276);
        const y = rng.range(0, 512);
        g.beginPath();
        g.moveTo(x, y);
        g.quadraticCurveTo(x + 20, y + rng.range(-9, 9), x + rng.range(30, 70), y + rng.range(-8, 8));
        g.stroke();
      }
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    if (!stripes) {
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(w / 13, h / 26);
    }
    return tex;
  }

  private buildNet(): void {
    const W = HALF_DOUBLES + 0.91;
    const cols = 48;
    const geo = new THREE.PlaneGeometry(W * 2, 1, cols, 6);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      pos.setY(i, (pos.getY(i) + 0.5) * (netHeight(x) - 0.02));
    }
    this.netBase = new Float32Array(pos.array);
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d')!;
    g.strokeStyle = 'rgba(16,18,30,0.95)';
    g.lineWidth = 7;
    g.strokeRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(140, 11);
    tex.anisotropy = 8;
    this.net = new THREE.Mesh(
      geo,
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.DoubleSide, opacity: 0.8, depthWrite: false }),
    );
    this.group.add(this.net);

    // The white tape sags from the posts to the centre strap.
    const tape: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 16; i++) {
      const x0 = -W + (i / 16) * W * 2;
      const x1 = x0 + (W * 2) / 16;
      const y0 = netHeight(x0);
      const y1 = netHeight(x1);
      const b = new THREE.BoxGeometry(Math.hypot(x1 - x0, y1 - y0) + 0.01, 0.075, 0.035);
      b.rotateZ(Math.atan2(y1 - y0, x1 - x0));
      b.translate((x0 + x1) / 2, (y0 + y1) / 2 - 0.03, 0);
      tape.push(b);
    }
    const strap = new THREE.BoxGeometry(0.06, NET_CENTRE - 0.03, 0.03);
    strap.translate(0, (NET_CENTRE - 0.03) / 2, 0);
    tape.push(strap);
    const tm = new THREE.Mesh(mergeGeometries(tape), lam('#ffffff', { emissive: new THREE.Color('#ffffff'), emissiveIntensity: 0.15 }));
    tm.castShadow = true;
    const posts: THREE.BufferGeometry[] = [];
    for (const s of [-1, 1]) {
      const p = new THREE.CylinderGeometry(0.05, 0.05, NET_POST + 0.02, 12);
      p.translate(s * W, NET_POST / 2, 0);
      posts.push(p);
    }
    const pm = new THREE.Mesh(mergeGeometries(posts), lam('#23263a', { roughness: 0.5 }));
    pm.castShadow = true;
    this.group.add(tm, pm);
  }

  private buildWalls(t: VenueTheme, eventName: string): void {
    const c = document.createElement('canvas');
    c.width = 1024;
    c.height = 64;
    const g = c.getContext('2d')!;
    g.fillStyle = t.wall;
    g.fillRect(0, 0, 1024, 64);
    g.fillStyle = 'rgba(255,255,255,0.86)';
    g.font = '800 34px "Archivo Variable", sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(eventName.toUpperCase(), 256, 34);
    g.fillStyle = '#d9ff43';
    g.fillText('GOLDEN SET', 768, 34);
    const make = (repeat: number) => {
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.wrapS = THREE.RepeatWrapping;
      tex.repeat.x = repeat;
      tex.anisotropy = 8;
      return new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9 });
    };
    const H = 1.15;
    const wall = (w: number, x: number, z: number, ry: number, rep: number) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, H), make(rep));
      m.position.set(x, H / 2, z);
      m.rotation.y = ry;
      const top = new THREE.Mesh(new THREE.BoxGeometry(w, 0.07, 0.14), lam('#ffffff'));
      top.position.set(x, H + 0.03, z);
      top.rotation.y = ry;
      this.group.add(m, top);
    };
    wall(22, 0, -18, 0, 1);
    wall(36, -11, 0, Math.PI / 2, 2);
    wall(36, 11, 0, -Math.PI / 2, 2);
    wall(22, 0, 18, Math.PI, 1);
    // Ground beyond the court, so no camera angle can see past the edge of the world.
    const apron = new THREE.Mesh(new THREE.PlaneGeometry(90, 90), lam(new THREE.Color(t.surround).multiplyScalar(0.55).getStyle()));
    apron.rotation.x = -Math.PI / 2;
    apron.position.y = -0.05;
    this.group.add(apron);
  }

  private buildFurniture(t: VenueTheme): void {
    const dark = lam('#262a40', { roughness: 0.6 });
    const pale = lam('#ffffff');
    // Umpire's chair.
    const g = new THREE.Group();
    const box = (w: number, h: number, d: number, x: number, y: number, z: number, m: THREE.Material) => {
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
      b.position.set(x, y, z);
      b.castShadow = true;
      g.add(b);
    };
    for (const [x, z] of [[-0.36, -0.36], [0.36, -0.36], [-0.36, 0.36], [0.36, 0.36]] as const) box(0.05, 1.7, 0.05, x, 0.85, z, dark);
    box(0.84, 0.07, 0.84, 0, 1.72, 0, pale);
    box(0.07, 0.75, 0.8, -0.38, 2.1, 0, pale);
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.42, 6, 14), lam(t.ui.deep));
    body.position.set(-0.08, 2.15, 0);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.15, 16, 12), lam('#e2ae85'));
    head.position.set(-0.05, 2.68, 0);
    const hat = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.28, 0.035, 20), pale);
    hat.position.set(-0.05, 2.79, 0);
    for (const m of [body, head, hat]) {
      m.castShadow = true;
      g.add(m);
    }
    g.position.set(-8.1, 0, 0);
    this.group.add(g);
    // Player benches either side of the chair.
    for (const z of [-3, 3]) {
      const seat = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.09, 1.9), pale);
      seat.position.set(-8.6, 0.48, z);
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.44, 1.6), dark);
      leg.position.set(-8.6, 0.22, z);
      const bag = new THREE.Mesh(new THREE.CapsuleGeometry(0.16, 0.6, 6, 12), lam(z < 0 ? '#ff5d5d' : '#d9ff43'));
      bag.rotation.x = Math.PI / 2;
      bag.position.set(-8.55, 0.68, z + 0.25);
      for (const m of [seat, leg, bag]) {
        m.castShadow = true;
        this.group.add(m);
      }
    }
  }

  /** Tiered stands with an instanced crowd that bounces when it cheers. */
  private stands(opts: { rows: number; far: boolean; sides: boolean; fill: number; step: string }): void {
    const t = this.theme;
    const rng = new Rng(77);
    const seats: { x: number; y: number; z: number }[] = [];
    const steps: THREE.BufferGeometry[] = [];
    const D = 0.95;
    const R = 0.52;
    for (let r = 0; r < opts.rows; r++) {
      const h = 1.0 + r * R;
      if (opts.far) {
        const w = 22 + r * D * 2;
        const b = new THREE.BoxGeometry(w, h, D);
        b.translate(0, h / 2, -18.6 - r * D);
        steps.push(b);
        for (let x = -w / 2 + 0.6; x < w / 2 - 0.4; x += 0.72) if (rng.chance(opts.fill)) seats.push({ x, y: h, z: -18.6 - r * D });
      }
      if (r < 2) {
        // Low seats behind the near player: seen in close-ups, below frame in play.
        const b = new THREE.BoxGeometry(24, h, D);
        b.translate(0, h / 2, 18.6 + r * D);
        steps.push(b);
        for (let x = -11.4; x < 11.6; x += 0.72) if (rng.chance(opts.fill)) seats.push({ x, y: h, z: 18.6 + r * D });
      }
      if (opts.sides) {
        for (const s of [-1, 1]) {
          const len = 36;
          const b = new THREE.BoxGeometry(D, h, len);
          b.translate(s * (11.6 + r * D), h / 2, 0);
          steps.push(b);
          for (let z = -17.4; z < 17.4; z += 0.72) if (rng.chance(opts.fill)) seats.push({ x: s * (11.6 + r * D), y: h, z });
        }
      }
    }
    const st = new THREE.Mesh(mergeGeometries(steps), lam(opts.step));
    this.group.add(st);

    const body = new THREE.CapsuleGeometry(0.19, 0.3, 4, 8);
    body.translate(0, 0.42, 0);
    const mat = lam('#ffffff');
    const headGeo = new THREE.SphereGeometry(0.135, 8, 7);
    headGeo.translate(0, 0.94, 0);
    const headMat = lam('#ffffff');
    for (const m of [mat, headMat]) {
      m.onBeforeCompile = (s) => {
        s.uniforms.uTime = this.time;
        s.uniforms.uCheer = this.cheer;
        s.vertexShader = s.vertexShader
          .replace('#include <common>', '#include <common>\nuniform float uTime,uCheer;')
          .replace(
            '#include <begin_vertex>',
            `#include <begin_vertex>
             float ph = instanceMatrix[3].x*1.7 + instanceMatrix[3].z*2.3;
             transformed.y += abs(sin(uTime*7.0 + ph))*uCheer*0.32 + sin(uTime*1.3+ph)*0.012;
             transformed.x += sin(uTime*0.9 + ph)*0.03*transformed.y;`,
          );
      };
    }
    const bodies = new THREE.InstancedMesh(body, mat, seats.length);
    const heads = new THREE.InstancedMesh(headGeo, headMat, seats.length);
    const M = new THREE.Matrix4();
    const col = new THREE.Color();
    const skins = ['#f3d0b4', '#e2ae85', '#c98f6b', '#8a5638', '#5f3a28'];
    seats.forEach((s, i) => {
      const k = rng.range(0.92, 1.08);
      M.makeScale(k, k, k).setPosition(s.x + rng.range(-0.08, 0.08), s.y, s.z);
      bodies.setMatrixAt(i, M);
      heads.setMatrixAt(i, M);
      bodies.setColorAt(i, col.set(rng.pick(t.crowd)));
      heads.setColorAt(i, col.set(rng.pick(skins)));
    });
    this.group.add(bodies, heads);
  }

  private lightTowers(height: number, color: string): void {
    const pole = lam('#20243f', { roughness: 0.5 });
    const lamp = new THREE.MeshBasicMaterial({ color, fog: false });
    const glow = new THREE.SpriteMaterial({ map: glowTexture(), color, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
    for (const [x, z] of [[-13.6, -20.5], [13.6, -20.5], [-16.5, -3], [16.5, -3]] as const) {
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.17, height, 10), pole);
      p.position.set(x, height / 2, z);
      const head = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.95, 0.2), lamp);
      head.position.set(x, height, z);
      head.lookAt(0, 0, 0);
      const s = new THREE.Sprite(glow);
      s.position.set(x * 0.985, height, z * 0.985);
      s.scale.setScalar(6.5);
      this.group.add(p, head, s);
    }
  }

  // ------------------------------------------------------------------ places

  private rooftop(): void {
    this.stands({ rows: 3, far: true, sides: true, fill: 0.82, step: '#232b66' });
    this.lightTowers(8.5, '#fff3dc');
    const rng = new Rng(2024);
    // Skyline: a few shared window textures over many instanced-by-merge blocks.
    const layers: [number, number, number, string, number][] = [
      [62, 26, 13, '#1a1c52', 34],
      [88, 34, 24, '#2a2768', 30],
      [122, 40, 38, '#443a86', 26],
    ];
    for (const [dist, count, hMax, tint, win] of layers) {
      const boxes: THREE.BufferGeometry[] = [];
      for (let i = 0; i < count; i++) {
        const a = -Math.PI * 0.95 + (i / (count - 1)) * Math.PI * 0.9;
        const w = rng.range(4.5, 9.5);
        const h = rng.range(hMax * 0.45, hMax) + 6;
        const g = new THREE.BoxGeometry(w, h, w);
        const uv = g.attributes.uv as THREE.BufferAttribute;
        for (let j = 0; j < uv.count; j++) uv.setXY(j, uv.getX(j) * (w / 8), uv.getY(j) * (h / 16));
        g.rotateY(rng.range(-0.3, 0.3));
        g.translate(Math.cos(a) * dist + rng.range(-3, 3), h / 2 - 16, Math.sin(a) * dist);
        boxes.push(g);
        if (rng.chance(0.24)) {
          const sp = new THREE.CylinderGeometry(0.05, 0.4, rng.range(4, 9), 6);
          sp.translate(Math.cos(a) * dist, h - 13, Math.sin(a) * dist);
          (sp.attributes.uv as THREE.BufferAttribute).array.fill(0);
          boxes.push(sp);
        }
      }
      const tex = windowTexture(win);
      this.group.add(
        new THREE.Mesh(
          mergeGeometries(boxes),
          new THREE.MeshBasicMaterial({ color: tint, map: null, fog: true }),
        ),
        new THREE.Mesh(
          mergeGeometries(boxes),
          new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, fog: true }),
        ),
      );
    }
    // Water towers: the one thing every New York roof has.
    for (const [x, z, s] of [[-19, -27, 1.35], [21, -31, 1.7], [-27, -12, 1.2]] as const) {
      const g = new THREE.Group();
      const wood = lam('#a5694a');
      const tank = new THREE.Mesh(new THREE.CylinderGeometry(1.7, 1.8, 3.2, 18), wood);
      tank.position.y = 5.2;
      const roof = new THREE.Mesh(new THREE.ConeGeometry(2.0, 1.3, 18), lam('#4a3260'));
      roof.position.y = 7.45;
      g.add(tank, roof);
      for (const y of [4.2, 5.3, 6.3]) {
        const hoop = new THREE.Mesh(new THREE.TorusGeometry(1.77, 0.045, 6, 24), lam('#2b2040'));
        hoop.rotation.x = Math.PI / 2;
        hoop.position.y = y;
        g.add(hoop);
      }
      for (let i = 0; i < 4; i++) {
        const l = new THREE.Mesh(new THREE.BoxGeometry(0.16, 5, 0.16), lam('#2b2040'));
        l.position.set(i % 2 ? 1.15 : -1.15, 1.6, i < 2 ? 1.15 : -1.15);
        g.add(l);
      }
      g.scale.setScalar(s);
      g.position.set(x, 0, z);
      this.group.add(g);
    }
    // Festoon lights strung along the back.
    const pts: number[] = [];
    for (let k = 0; k < 4; k++)
      for (let i = 0; i <= 12; i++) {
        const u = i / 12;
        pts.push(-15 + (k + u) * 7.5, 5.4 - Math.sin(u * Math.PI) * 1.1, -22.4);
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    this.group.add(
      new THREE.Points(g, new THREE.PointsMaterial({ map: glowTexture(), color: '#ffcf8a', size: 0.85, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false })),
    );
  }

  private costa(): void {
    this.stands({ rows: 4, far: true, sides: true, fill: 0.78, step: '#e6c9a4' });
    const sea = new THREE.Mesh(new THREE.PlaneGeometry(640, 320), new THREE.MeshBasicMaterial({ color: '#4f93b4', fog: true }));
    sea.rotation.x = -Math.PI / 2;
    sea.position.set(0, -9, -190);
    this.group.add(sea);
    const disc = new THREE.Mesh(new THREE.CircleGeometry(11, 48), new THREE.MeshBasicMaterial({ color: '#fffdf0', fog: false, toneMapped: false, transparent: true }));
    disc.renderOrder = 1; // Over its own glow, which would tint it.
    disc.position.set(-34, 17, -250);
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: '#ffd9a0', opacity: 0.6, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
    halo.position.set(-34 * 0.88, 17 * 0.88, -250 * 0.88);
    halo.scale.setScalar(80);
    this.group.add(disc, halo);

    const rng = new Rng(31);
    // Headland stacked with houses, stepping down to the water.
    const hill = (x: number, z: number, sx: number, sy: number, sz: number, c: string) => {
      const m = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 3), lam(c, { flatShading: true }));
      m.scale.set(sx, sy, sz);
      m.position.set(x, -9, z);
      this.group.add(m);
    };
    hill(62, -84, 46, 40, 34, '#7d8a55');
    hill(112, -130, 60, 58, 40, '#a08a68');
    hill(-104, -150, 52, 26, 34, '#b79a7c');
    const walls = ['#fff4e4', '#ffd9b8', '#ffc2a0', '#ffe9b0', '#f7a98a'];
    for (let i = 0; i < 62; i++) {
      const u = rng.next();
      const v = rng.next();
      const a = Math.PI * (0.62 + u * 0.72);
      const up = 0.12 + v * 0.62;
      const r = Math.cos(up * 1.2);
      const x = 62 + Math.cos(a) * r * 46;
      const z = -84 + Math.abs(Math.sin(a)) * r * 34;
      const y = -9 + Math.sin(up * 1.2) * 40;
      const w = rng.range(2.6, 4.6);
      const h = rng.range(3, 5.6);
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, w), lam(rng.pick(walls)));
      b.position.set(x, y + h * 0.3, z);
      b.rotation.y = rng.range(-0.3, 0.3);
      const roof = new THREE.Mesh(new THREE.ConeGeometry(w * 0.8, 1.2, 4), lam('#c9603c'));
      roof.position.set(x, y + h * 0.8 + 0.6, z);
      roof.rotation.y = b.rotation.y + Math.PI / 4;
      this.group.add(b, roof);
    }
    this.trees([[-17, -25], [-13.5, -27], [-21, -22], [-20, -8], [-20.5, -2], [18, -26], [21, -24], [20.5, -9], [-19.5, 5], [20.5, 3]], 'cypress');
    // Sails.
    for (const [x, z, s] of [[-34, -120, 1.5], [-8, -150, 1.3], [14, -118, 1.1]] as const) {
      const tri = new THREE.Shape();
      tri.moveTo(0, 0);
      tri.lineTo(0, 6);
      tri.lineTo(3, 0);
      const m = new THREE.Mesh(new THREE.ShapeGeometry(tri), new THREE.MeshBasicMaterial({ color: '#fff8ea', side: THREE.DoubleSide }));
      m.position.set(x, -8.6, z);
      m.scale.setScalar(s);
      this.group.add(m);
    }
  }

  private lawn(): void {
    this.stands({ rows: 5, far: true, sides: true, fill: 0.9, step: '#1f5a3d' });
    const ground = new THREE.Mesh(new THREE.CircleGeometry(260, 40), lam('#5d9f4c'));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.3;
    this.group.add(ground);
    // Clubhouse with ivy-green roof behind the stand.
    const club = new THREE.Group();
    const cream = lam('#f7f1e2', { emissive: new THREE.Color('#8f8672'), emissiveIntensity: 0.55 });
    const roofM = lam('#2f5a49', { flatShading: true });
    const add = (w: number, h: number, d: number, x: number, y: number, z: number, m: THREE.Material) => {
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
      b.position.set(x, y, z);
      club.add(b);
    };
    add(30, 7, 8, 0, 3.5, 0, cream);
    add(8, 11, 9, 0, 5.5, 0, cream);
    for (const [x, w, y] of [[-10, 13, 8], [10, 13, 8], [0, 9, 12.6]] as const) {
      const r = new THREE.Mesh(new THREE.ConeGeometry(w * 0.72, 3.2, 4), roofM);
      r.rotation.y = Math.PI / 4;
      r.scale.z = 0.8;
      r.position.set(x, y + 0.5, 0);
      club.add(r);
    }
    for (let i = 0; i < 9; i++) if (i !== 4) add(1.4, 2.6, 0.2, -12.8 + i * 3.2, 4.6, 4.05, lam('#48617a', { roughness: 0.3 }));
    const clock = new THREE.Mesh(new THREE.CircleGeometry(1.3, 28), lam('#ffffff'));
    clock.position.set(0, 8.6, 4.56);
    club.add(clock);
    add(0.12, 0.95, 0.06, 0, 8.95, 4.62, lam('#1c2230'));
    add(0.7, 0.12, 0.06, 0.3, 8.6, 4.62, lam('#1c2230'));
    club.position.set(4, 0, -44);
    this.group.add(club);
    const rng = new Rng(5);
    const spots: [number, number][] = [];
    for (let i = 0; i < 44; i++) {
      const a = Math.PI * (1.02 + (i / 43) * 0.96);
      const d = rng.range(50, 78);
      const x = Math.cos(a) * d;
      const z = Math.sin(a) * d;
      if (Math.abs(x - 4) > 19 || z < -60) spots.push([x, z]);
    }
    this.trees(spots, 'round');
    for (let i = 0; i < 9; i++) {
      const cl = new THREE.Group();
      const m = new THREE.MeshBasicMaterial({ color: '#ffffff', fog: false, transparent: true, opacity: 0.93 });
      for (let j = 0; j < 5; j++) {
        const p = new THREE.Mesh(new THREE.SphereGeometry(rng.range(4, 8), 14, 10), m);
        p.position.set(j * 6 - 12, rng.range(-1, 1.6), rng.range(-2, 2));
        p.scale.y = 0.55;
        cl.add(p);
      }
      cl.position.set(-150 + i * 38, rng.range(44, 84), -200 + rng.range(-20, 20));
      this.group.add(cl);
    }
  }

  private aurora(): void {
    this.stands({ rows: 4, far: true, sides: true, fill: 0.85, step: '#1a2068' });
    const rng = new Rng(12);
    // Faceted peaks, snow above a noise-free line so they stay graphic.
    for (const [dist, n, hMax, rock, snow] of [
      [105, 15, 17, '#27407c', '#bfe6f5'],
      [150, 13, 29, '#2f5a8c', '#8fc4dc'],
    ] as const) {
      for (let i = 0; i < n; i++) {
        const a = -Math.PI * 0.98 + (i / (n - 1)) * Math.PI * 0.96;
        const h = rng.range(hMax * 0.5, hMax);
        const r = h * rng.range(1.0, 1.5);
        const g = new THREE.ConeGeometry(r, h, 7, 5).toNonIndexed();
        const p = g.attributes.position as THREE.BufferAttribute;
        const cols = new Float32Array(p.count * 3);
        const cr = new THREE.Color(rock);
        const cs = new THREE.Color(snow);
        for (let f = 0; f < p.count; f += 3) {
          const y = (p.getY(f) + p.getY(f + 1) + p.getY(f + 2)) / 3 / h + 0.5;
          const cc = y + ((f / 3) % 3) * 0.05 > 0.5 ? cs : cr;
          for (let j = 0; j < 3; j++) cc.toArray(cols, (f + j) * 3);
        }
        g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
        g.computeVertexNormals();
        const m = new THREE.Mesh(g, lam('#ffffff', { vertexColors: true, flatShading: true }));
        m.position.set(Math.cos(a) * dist, h / 2 - 7, Math.sin(a) * dist);
        m.rotation.y = rng.range(0, 6);
        this.group.add(m);
      }
    }
    const ground = new THREE.Mesh(new THREE.CircleGeometry(220, 40), lam('#7fb3d6'));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -6;
    this.group.add(ground);
    // Glass arches over the arena.
    const tube = new THREE.MeshBasicMaterial({ color: '#8dffe0', transparent: true, opacity: 0.75 });
    for (const z of [-24, -17, -10]) {
      const arch = new THREE.Mesh(new THREE.TorusGeometry(17.5, 0.09, 8, 60, Math.PI), tube);
      arch.position.set(0, 0, z);
      arch.scale.y = 0.5;
      this.group.add(arch);
    }
    const n = 420;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = rng.range(-28, 28);
      pos[i * 3 + 1] = rng.range(0, 18);
      pos[i * 3 + 2] = rng.range(-36, 16);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.snow = new THREE.Points(g, new THREE.PointsMaterial({ map: glowTexture(), color: '#ffffff', size: 0.17, transparent: true, opacity: 0.8, depthWrite: false }));
    this.group.add(this.snow);
  }

  private trees(spots: readonly (readonly [number, number])[], kind: 'cypress' | 'round'): void {
    const rng = new Rng(3);
    const crown = kind === 'cypress' ? new THREE.ConeGeometry(1, 7, 9) : new THREE.IcosahedronGeometry(3.4, 2);
    const mesh = new THREE.InstancedMesh(crown, lam('#ffffff', { flatShading: kind === 'round' }), spots.length);
    const trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.22, 0.32, 4, 7), lam('#6b4a36'), spots.length);
    const M = new THREE.Matrix4();
    const c = new THREE.Color();
    const shades = kind === 'cypress' ? ['#2f5b41', '#28513b', '#3a6a48'] : ['#3d8a45', '#4e9b4a', '#2f7a43', '#68ab50'];
    spots.forEach(([x, z], i) => {
      const s = rng.range(0.85, 1.35);
      M.makeScale(s, s * rng.range(0.95, 1.25), s).setPosition(x, kind === 'cypress' ? 4 * s : 5 * s, z);
      mesh.setMatrixAt(i, M);
      mesh.setColorAt(i, c.set(rng.pick(shades)));
      M.makeScale(s, s, s).setPosition(x, 1.2 * s, z);
      trunk.setMatrixAt(i, M);
    });
    this.group.add(mesh, trunk);
  }

  // ------------------------------------------------------------------ live

  /** Crowd excitement, 0..1. Decays by itself. */
  excite(v: number): void {
    this.cheerTarget = Math.max(this.cheerTarget, v);
  }

  hitNet(x: number, power: number): void {
    this.netShake = Math.min(1, power / 20);
    this.netAt = x;
  }

  update(dt: number): void {
    this.time.value += dt;
    this.cheerTarget *= Math.exp(-dt * 0.75);
    this.cheer.value += (this.cheerTarget - this.cheer.value) * (1 - Math.exp(-dt * 7));
    if (this.netShake > 0.004) {
      this.netShake *= Math.exp(-dt * 3.2);
      const p = this.net.geometry.attributes.position as THREE.BufferAttribute;
      const t = this.time.value;
      for (let i = 0; i < p.count; i++) {
        const x = this.netBase[i * 3]!;
        const y = this.netBase[i * 3 + 1]!;
        const d = Math.abs(x - this.netAt);
        const amp = Math.exp(-d * 0.8) * this.netShake * 0.38 * Math.sin(Math.min(1, y) * Math.PI * 0.85);
        p.setZ(i, amp * Math.cos(t * 22 - d * 3));
      }
      p.needsUpdate = true;
    }
    if (this.snow) {
      const p = this.snow.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) {
        let y = p.getY(i) - dt * (0.7 + (i % 5) * 0.12);
        if (y < 0) y += 18;
        p.setY(i, y);
        p.setX(i, p.getX(i) + Math.sin(this.time.value * 0.7 + i) * dt * 0.25);
      }
      p.needsUpdate = true;
    }
  }

  dispose(): void {
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.Points || o instanceof THREE.InstancedMesh) {
        o.geometry.dispose();
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
          const map = (m as THREE.MeshStandardMaterial).map;
          if (map && map !== glow) map.dispose();
          m.dispose();
        }
      }
    });
    this.sun.shadow.map?.dispose();
    this.group.removeFromParent();
  }
}

let glow: THREE.Texture | null = null;
export function glowTexture(): THREE.Texture {
  if (glow) return glow;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  r.addColorStop(0, 'rgba(255,255,255,1)');
  r.addColorStop(0.25, 'rgba(255,255,255,0.55)');
  r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r;
  g.fillRect(0, 0, 128, 128);
  glow = new THREE.CanvasTexture(c);
  return glow;
}

function windowTexture(litPercent: number): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const g = c.getContext('2d')!;
  const rng = new Rng(litPercent * 7);
  const warm = ['#ffd58a', '#ffe6b8', '#ffb86b', '#a9c4ff'];
  for (let y = 0; y < 16; y++)
    for (let x = 0; x < 8; x++) {
      if (!rng.chance(litPercent / 100)) continue;
      g.globalAlpha = rng.range(0.35, 1);
      g.fillStyle = rng.pick(warm);
      g.fillRect(x * 16 + 4, y * 16 + 4, 8, 8);
    }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
