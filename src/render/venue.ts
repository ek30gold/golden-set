import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { HALF_DOUBLES, HALF_LENGTH, HALF_WIDTH, NET_CENTRE, NET_POST, SERVICE_Z, netHeight } from '../sim/court';
import type { VenueId } from '../sim/roster';
import { Rng } from '../sim/rng';
import { buildBody, seat, type Body } from './body';
import { buildCrowd, type Seat } from './crowd';
import { canvas, fbm, groundNormals, groundTexture, leafNormals, noise, waterNormals, type Ground } from './textures';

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
  /** Cloud cover and colour. */
  clouds: [number, string];
}

export const THEMES: Record<VenueId, VenueTheme> = {
  rooftop: {
    id: 'rooftop',
    ui: { court: '#2a5be0', deep: '#141a4a', line: '#ffffff' },
    court: '#3f6fc9',
    surround: '#33509c',
    lines: '#ffffff',
    wall: '#141a44',
    sky: ['#0b1140', '#43358f', '#ff9f78'],
    fog: ['#4a3a86', 45, 170],
    sun: { color: '#fff4e6', intensity: 3.5, pos: [-9, 20, 9] },
    ambient: { sky: '#d3d8ff', ground: '#7a6f96', intensity: 2.9 },
    crowd: ['#ff8a5c', '#ffd23e', '#f4f4f0', '#7fd6c2', '#8b7bff', '#ff5d7a', '#2b3a7a'],
    dust: '#9db5ff',
    marks: 0.1,
    clouds: [0.42, '#ff9f8a'],
  },
  costa: {
    id: 'costa',
    ui: { court: '#cf5a30', deep: '#5e1f1c', line: '#fff6ea' },
    court: '#b8613f',
    surround: '#a5532f',
    lines: '#fff8ee',
    wall: '#1f5a52',
    sky: ['#5f86c9', '#f3b98d', '#ffe2ae'],
    fog: ['#f6c79c', 60, 230],
    sun: { color: '#ffdcb0', intensity: 2.9, pos: [-15, 13, -7] },
    ambient: { sky: '#fff1e6', ground: '#c08a72', intensity: 1.6 },
    crowd: ['#ffffff', '#ffe9c9', '#ffd76a', '#ff9b6b', '#5fb0b7', '#e85d4a', '#f5c6b0'],
    dust: '#f0a277',
    marks: 0.4,
    clouds: [0.34, '#fff0dc'],
  },
  lawn: {
    id: 'lawn',
    ui: { court: '#3f8f45', deep: '#123b2a', line: '#ffffff' },
    court: '#669a45',
    surround: '#47793a',
    lines: '#ffffff',
    wall: '#14452f',
    sky: ['#4f9fe6', '#a9d8fb', '#f2faff'],
    fog: ['#d8efff', 60, 230],
    sun: { color: '#fff6e0', intensity: 3.2, pos: [11, 19, 6] },
    ambient: { sky: '#dff1ff', ground: '#4f8a45', intensity: 1.5 },
    crowd: ['#ffffff', '#f7f2e4', '#e9eef7', '#ffd8d8', '#cfe4ff', '#e6d8f5', '#24513b'],
    dust: '#a8d58a',
    marks: 0.14,
    clouds: [0.56, '#ffffff'],
  },
  aurora: {
    id: 'aurora',
    ui: { court: '#2a2f7d', deep: '#0b0f33', line: '#8dffe0' },
    court: '#4350ab',
    surround: '#2c3682',
    lines: '#a9ffe9',
    wall: '#0e1240',
    sky: ['#050a26', '#0f2350', '#2b6f86'],
    fog: ['#1d4a6a', 50, 190],
    sun: { color: '#eef8ff', intensity: 3.3, pos: [7, 21, 8] },
    ambient: { sky: '#c4eef4', ground: '#6a6aa8', intensity: 2.8 },
    crowd: ['#64ffd8', '#bfe9ff', '#8b7bff', '#ffffff', '#ff7bd0', '#2b3a7a', '#ffe14d'],
    dust: '#a9ffe9',
    marks: 0.08,
    clouds: [0, '#ffffff'],
  },
};

const FLOOR: Record<VenueId, Ground> = { rooftop: 'acrylic', costa: 'clay', lawn: 'grass', aurora: 'carpet' };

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
  private umpire: Body | null = null;
  private sea: THREE.Texture | null = null;
  /** The venue's own sky, blurred, as the light that fills the shadows. */
  readonly environment: THREE.Texture;
  private envTarget: THREE.WebGLRenderTarget;

  constructor(
    id: VenueId,
    eventName: string,
    renderer: THREE.WebGLRenderer,
  ) {
    const t = (this.theme = THEMES[id]);
    const sky = this.buildSky(t);
    const pmrem = new THREE.PMREMGenerator(renderer);
    const dome = new THREE.Scene().add(sky);
    this.envTarget = pmrem.fromScene(dome, 0.02, 1, 500);
    this.environment = this.envTarget.texture;
    pmrem.dispose();
    this.group.add(sky);
    this.group.add(new THREE.HemisphereLight(t.ambient.sky, t.ambient.ground, t.ambient.intensity * 0.62));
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

  private buildSky(t: VenueTheme): THREE.Mesh {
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
        cover: { value: t.clouds[0] },
        cloud: { value: new THREE.Color(t.clouds[1]) },
        sunDir: { value: new THREE.Vector3(...t.sun.pos).normalize() },
      },
      vertexShader: `varying vec3 d; void main(){ d = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `
        varying vec3 d; uniform vec3 a,b,c,cloud,sunDir; uniform float time,aurora,stars,cover;
        float h(vec2 p){ return fract(sin(dot(p,vec2(41.3,289.1)))*43758.5); }
        float n(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
          return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
        float f5(vec2 p){ float s=0.,k=.5; for(int i=0;i<5;i++){ s+=n(p)*k; p=p*2.03+7.1; k*=.5; } return s; }
        void main(){
          float y = max(d.y, 0.0);
          vec3 col = mix(c, b, smoothstep(0.0, 0.22, y));
          col = mix(col, a, smoothstep(0.15, 0.75, y));
          if (stars > 0.5) {
            vec2 g = vec2(atan(d.x,-d.z)*60., d.y*90.);
            float s = step(0.988, h(floor(g))) * smoothstep(.45,.0,length(fract(g)-.5));
            col += s * smoothstep(.12,.5,y) * .8;
          }
          if (cover > 0.0 && d.y > 0.0) {
            // Clouds on a flat ceiling, lit from the sun's side.
            vec2 p = d.xz / (d.y + .16) * 1.25 + vec2(time * .006, 3.);
            float warp = f5(p * 1.7) * .55;
            float q = f5(p + warp);
            float m = smoothstep(1. - cover * 1.02, 1.05 - cover * .62, q) * smoothstep(.0, .1, d.y);
            float shade = clamp((q - f5(p + sunDir.xz * .22 + warp)) * 3.2 + .62, 0., 1.);
            col = mix(col, mix(mix(col, cloud, .45), cloud, shade), m * .92);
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
    sky.renderOrder = 10; // After the solid scenery, so only visible sky is shaded.
    return sky;
  }

  private buildCourt(t: VenueTheme): void {
    const flat = (w: number, h: number, x: number, z: number, y: number) => {
      const g = new THREE.PlaneGeometry(w, h);
      g.rotateX(-Math.PI / 2);
      g.translate(x, y, z);
      return g;
    };
    const kind = FLOOR[t.id];
    const floor = new THREE.Mesh(
      flat(26, 38, 0, 0, 0),
      new THREE.MeshStandardMaterial({
        map: groundTexture(kind, t.court, t.surround, [HALF_DOUBLES, HALF_LENGTH]),
        normalMap: groundNormals(kind),
        normalScale: new THREE.Vector2(1, 1).multiplyScalar(kind === 'carpet' ? 0.35 : kind === 'acrylic' ? 0.55 : 0.9),
        roughness: { acrylic: 0.72, clay: 0.96, grass: 0.88, carpet: 0.34 }[kind],
        envMapIntensity: kind === 'carpet' ? 1.2 : 0.7,
      }),
    );
    floor.receiveShadow = true;
    this.group.add(floor);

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
        : lam(t.lines, { emissive: new THREE.Color(t.lines), emissiveIntensity: 0.06, roughness: 0.8 });
    const mesh = new THREE.Mesh(mergeGeometries(lines), mat);
    mesh.receiveShadow = true;
    this.group.add(mesh);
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
    const dark = lam('#262a40', { roughness: 0.35, metalness: 0.6 });
    const pale = lam('#f4f4f2', { roughness: 0.6 });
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
    this.umpire = buildBody({ skin: '#d9a078', hair: '#4a2c1c', hairStyle: 'cap', shirt: t.ui.deep, shorts: '#e9e4d8', accent: '#ffffff', height: 1, face: 'hugo' });
    seat(this.umpire, 0, 3);
    this.umpire.mesh.rotation.y = -Math.PI / 2;
    this.umpire.mesh.position.set(-0.1, 1.34, 0);
    this.umpire.mesh.scale.setScalar(1.12);
    g.add(this.umpire.mesh);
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
    const seats: Seat[] = [];
    const chairs: THREE.Matrix4[] = [];
    const steps: THREE.BufferGeometry[] = [];
    const D = 0.95;
    const R = 0.52;
    const PITCH = 0.64;
    const step = (w: number, h: number, d: number, x: number, z: number) => {
      const b = new THREE.BoxGeometry(w, h, d);
      const uv = b.attributes.uv as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * Math.max(w, d) * 0.5, uv.getY(i) * h * 0.5);
      b.translate(x, h / 2, z);
      steps.push(b);
    };
    const row = (from: number, to: number, side: number, at: (u: number) => [number, number], y: number) => {
      const turn = new THREE.Matrix4().makeRotationY(side === 2 ? Math.PI : (-side * Math.PI) / 2);
      for (let u = from; u < to; u += PITCH) {
        if (Math.abs(((u + 100) % 6.4) - 3.2) < 0.5) continue; // Aisles.
        const [x, z] = at(u);
        chairs.push(new THREE.Matrix4().makeTranslation(x, y, z).multiply(turn));
        if (rng.chance(opts.fill)) seats.push({ x, y, z, side });
      }
    };
    for (let r = 0; r < opts.rows; r++) {
      const h = 1.0 + r * R;
      if (opts.far) {
        const w = 22 + r * D * 2;
        step(w, h, D, 0, -18.6 - r * D);
        row(-w / 2 + 0.5, w / 2 - 0.3, 0, (u) => [u, -18.6 - r * D], h);
      }
      if (r < 3) {
        // Low seats behind the near player: seen in close-ups, below frame in play.
        step(24, h, D, 0, 18.6 + r * D);
        row(-11.4, 11.6, 2, (u) => [u, 18.6 + r * D], h);
      }
      if (opts.sides)
        for (const s of [-1, 1]) {
          step(D, h, 36, s * (11.6 + r * D), 0);
          row(-17.4, 17.4, s, (u) => [s * (11.6 + r * D), u], h);
        }
    }
    // A back wall and rail finish the top of each stand.
    const top = 1.0 + opts.rows * R + 0.55;
    const edge = opts.rows * D;
    if (opts.far) step(22 + edge * 2, top, 0.18, 0, -18.2 - edge);
    if (opts.sides) for (const s of [-1, 1]) step(0.18, top, 36 + edge, s * (11.2 + edge), -edge / 2);
    const st = new THREE.Mesh(mergeGeometries(steps), lam(opts.step, { normalMap: groundNormals('acrylic'), normalScale: new THREE.Vector2(0.5, 0.5) }));
    st.receiveShadow = true;
    this.group.add(st);

    const pan = new THREE.BoxGeometry(0.5, 0.05, 0.42);
    pan.translate(0, 0.4, 0.02);
    const back = new THREE.BoxGeometry(0.5, 0.42, 0.05);
    back.rotateX(-0.16);
    back.translate(0, 0.62, -0.24);
    const chair = new THREE.InstancedMesh(mergeGeometries([pan, back]), lam(t.wall, { roughness: 0.5 }), chairs.length);
    chairs.forEach((m, i) => chair.setMatrixAt(i, m));
    chair.frustumCulled = false;
    this.group.add(chair, buildCrowd(seats, this.time, this.cheer));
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
    this.stands({ rows: 5, far: true, sides: true, fill: 0.86, step: '#232b66' });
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
    this.stands({ rows: 5, far: true, sides: true, fill: 0.84, step: '#e6c9a4' });
    this.sea = waterNormals();
    const sea = new THREE.Mesh(new THREE.PlaneGeometry(640, 320), new THREE.MeshStandardMaterial({ color: '#1f6f94', roughness: 0.22, metalness: 0.1, normalMap: this.sea, normalScale: new THREE.Vector2(0.5, 0.5), envMapIntensity: 1.3 }));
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
      const g = new THREE.SphereGeometry(1, 72, 40);
      const p = g.attributes.position as THREE.BufferAttribute;
      const cols = new Float32Array(p.count * 3);
      const scrub = new THREE.Color('#54693a');
      const rock = new THREE.Color(c);
      const mix = new THREE.Color();
      for (let i = 0; i < p.count; i++) {
        const [px, py, pz] = [p.getX(i), p.getY(i), p.getZ(i)];
        const n = fbm(px * 5 + pz * 3 + 20, py * 6 + pz * 4 + 20, 4);
        const k = 0.9 + n * 0.22;
        p.setXYZ(i, px * k, py * k, pz * k);
        mix.copy(rock).lerp(scrub, THREE.MathUtils.smoothstep(n, 0.36, 0.56)).multiplyScalar(0.75 + n * 0.5).toArray(cols, i * 3);
      }
      g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, lam('#ffffff', { vertexColors: true }));
      m.scale.set(sx, sy, sz);
      m.position.set(x, -9, z);
      this.group.add(m);
    };
    hill(62, -84, 46, 40, 34, '#7d8a55');
    hill(112, -130, 60, 58, 40, '#a08a68');
    hill(-104, -150, 52, 26, 34, '#b79a7c');
    const facade = facadeTexture();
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
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, w), lam(rng.pick(walls), { map: facade }));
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
    this.stands({ rows: 6, far: true, sides: true, fill: 0.92, step: '#1f5a3d' });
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
  }

  private aurora(): void {
    this.stands({ rows: 6, far: true, sides: true, fill: 0.88, step: '#1a2068' });
    const rng = new Rng(12);
    this.range(100, 24, '#2a3d68', 3);
    this.range(150, 42, '#34557f', 11);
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

  /** A snowy mountain range curving round the horizon. */
  private range(dist: number, height: number, rock: string, seed: number): void {
    const A = 150;
    const R = 16;
    const g = new THREE.PlaneGeometry(1, 1, A, R);
    const p = g.attributes.position as THREE.BufferAttribute;
    const cols = new Float32Array(p.count * 3);
    const [cr, cs] = [new THREE.Color(rock), new THREE.Color('#dcefff')];
    const mix = new THREE.Color();
    for (let j = 0; j <= R; j++)
      for (let i = 0; i <= A; i++) {
        const a = -Math.PI * 1.04 + (i / A) * Math.PI * 1.08;
        const v = j / R;
        const x = i * 0.13 + seed * 9;
        const ridge = 1 - Math.abs(fbm(x, v * 1.4 + seed, 5) * 2 - 1);
        const peak = 0.35 + 0.65 * fbm(i * 0.05 + seed * 3, seed, 2);
        const h = Math.sin(Math.min(1, v * 1.02) * Math.PI) ** 1.1 * height * peak * (0.35 + ridge * 0.85);
        const d = dist + v * height * 2.2;
        const k = j * (A + 1) + i;
        p.setXYZ(k, Math.cos(a) * d, h - 7, Math.sin(a) * d);
        const snow = THREE.MathUtils.smoothstep(h / height + (noise(i * 0.9, j * 1.7) - 0.5) * 0.35, 0.16, 0.4) * (0.35 + 0.65 * THREE.MathUtils.smoothstep(ridge, 0.35, 0.75));
        mix.copy(cr).lerp(cs, snow).toArray(cols, k * 3);
      }
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    g.computeVertexNormals();
    this.group.add(new THREE.Mesh(g, lam('#ffffff', { vertexColors: true, side: THREE.DoubleSide })));
  }

  private trees(spots: readonly (readonly [number, number])[], kind: 'cypress' | 'round'): void {
    const rng = new Rng(3);
    const mesh = new THREE.InstancedMesh(foliage(kind), lam('#ffffff', { vertexColors: true, normalMap: leafNormals(), normalScale: new THREE.Vector2(1.4, 1.4) }), spots.length);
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
    if (this.sea) this.sea.offset.set(this.time.value * 0.012, this.time.value * 0.02);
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
    this.umpire?.mesh.removeFromParent();
    this.umpire?.dispose();
    this.envTarget.dispose();
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.Points || o instanceof THREE.InstancedMesh) {
        o.geometry.dispose();
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
          const map = (m as THREE.MeshStandardMaterial).map;
          if (map && map !== glow && !(m instanceof THREE.MeshLambertMaterial)) map.dispose(); // The crowd's atlas is shared.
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

/** Shuttered windows for the hillside houses. */
function facadeTexture(): THREE.Texture {
  const [c, g] = canvas(64);
  g.fillStyle = '#fff';
  g.fillRect(0, 0, 64, 64);
  for (const [x, y] of [[9, 10], [38, 10], [9, 38], [38, 38]] as const) {
    g.fillStyle = '#4d6a5c';
    g.fillRect(x - 3, y, 23, 16);
    g.fillStyle = '#39414c';
    g.fillRect(x + 3, y, 11, 16);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** One tree crown, lumpy like real foliage and darker toward the inside and underside. */
function foliage(kind: 'cypress' | 'round'): THREE.BufferGeometry {
  const rng = new Rng(kind === 'cypress' ? 6 : 8);
  const blobs: [number, number, number, number, number][] =
    kind === 'cypress'
      ? Array.from({ length: 11 }, (_, i) => [rng.range(-0.18, 0.18), -3.1 + i * 0.66, rng.range(-0.18, 0.18), 1.02 * Math.sin(0.55 + (i / 10) * 2.45) ** 0.8, 1.35])
      : Array.from({ length: 12 }, (_, i) => {
          const a = i * 2.4;
          const h = i / 11;
          const r = 2.5 * Math.sin(0.5 + h * 2.2);
          return [Math.cos(a) * r, -1.6 + h * 4.4, Math.sin(a) * r, rng.range(1.5, 2.2), 0.9];
        });
  const parts = blobs.map(([x, y, z, r, sy]) => {
    const g = new THREE.SphereGeometry(1, 14, 10);
    const p = g.attributes.position as THREE.BufferAttribute;
    const cols = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      const [px, py, pz] = [p.getX(i), p.getY(i), p.getZ(i)];
      const seam = i % 15 === 14 ? i - 14 : i; // Close the sphere where its edges meet.
      const k = r * (0.78 + noise(seam * 1.31 + x * 7, y * 5 + r) * 0.4);
      p.setXYZ(i, x + px * k, y + py * k * sy, z + pz * k);
      const light = 0.5 + 0.3 * py + 0.28 * noise(seam * 0.9, r * 9);
      cols.fill(light, i * 3, i * 3 + 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    g.computeVertexNormals();
    return g;
  });
  return mergeGeometries(parts);
}
