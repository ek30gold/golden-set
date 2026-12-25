import * as THREE from 'three';
import type { Look } from '../sim/roster';
import { canvas, once, strandNormals, weaveNormals } from './textures';

/** Loads the baked players (see art/players/bake.py) and dresses one to match a look. */

type Vec = [number, number, number];
interface Header {
  verts: number;
  tris: number;
  moves: number;
  bones: string[];
  faces: string[];
  parts: [name: string, start: number, count: number][];
  rest: Record<string, Vec>;
  faceScale: number;
}
interface Baked {
  head: Header;
  index: Uint16Array;
  moves: Uint16Array;
  position: Int16Array;
  facePositions: Int16Array;
  uv: Int16Array;
  normal: Int8Array;
  faceNormals: Int8Array;
  skinIndex: Uint8Array;
  skinWeight: Uint8Array;
  shade: Uint8Array;
}

const baked = new Map<'m' | 'f', Baked>();

export async function loadBodies(): Promise<void> {
  await Promise.all(
    (['m', 'f'] as const).map(async (sex) => {
      const r = await fetch(`${import.meta.env.BASE_URL}players/${sex}.bin`);
      if (!r.ok) throw new Error(`Could not load the players (${r.status})`);
      baked.set(sex, unpack(await r.arrayBuffer()));
    }),
  );
}

function unpack(buf: ArrayBuffer): Baked {
  const n = new DataView(buf).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n))) as Header;
  let at = 4 + n;
  const take = <T>(Type: { new (b: ArrayBuffer, o: number, l: number): T; BYTES_PER_ELEMENT: number }, length: number): T => {
    const a = new Type(buf, at, length);
    at += Math.ceil((length * Type.BYTES_PER_ELEMENT) / 4) * 4;
    return a;
  };
  const { verts, tris, moves } = head;
  const others = head.faces.length - 1;
  return {
    head,
    index: take(Uint16Array, tris * 3),
    moves: take(Uint16Array, moves),
    position: take(Int16Array, verts * 3),
    facePositions: take(Int16Array, moves * 3 * others),
    uv: take(Int16Array, verts * 2),
    normal: take(Int8Array, verts * 3),
    faceNormals: take(Int8Array, moves * 3 * others),
    skinIndex: take(Uint8Array, verts * 4),
    skinWeight: take(Uint8Array, verts * 4),
    shade: take(Uint8Array, verts * 3),
  };
}

const HAIR: Record<Look['hairStyle'], string[]> = {
  short: ['hair-short'],
  band: ['hair-short', 'headband'],
  cap: ['hair-close', 'cap'],
  pony: ['hair-tied', 'pony', 'tie'],
  bun: ['hair-tied', 'bun', 'tie'],
  curly: ['hair-curly'],
};

export interface Body {
  mesh: THREE.SkinnedMesh;
  bones: Record<string, THREE.Bone>;
  rest: Record<string, THREE.Vector3>;
  dispose(): void;
}

export function buildBody(look: Look): Body {
  const sex = look.skirt ? 'f' : 'm';
  const b = baked.get(sex);
  if (!b) throw new Error('Players are not loaded yet');
  const { head } = b;
  const face = Math.max(0, head.faces.indexOf(look.face ?? 'you'));

  const cloth = clothMaterial;
  const accent = cloth(look.accent);
  const skin = new THREE.MeshStandardMaterial({ map: faceTexture(look, sex), roughness: 0.58, vertexColors: true });
  const hair = new THREE.MeshStandardMaterial({ color: look.hair, roughness: 0.62, vertexColors: true, normalMap: strandNormals(), normalScale: new THREE.Vector2(0.9, 0.9) });
  const white = new THREE.MeshStandardMaterial({ color: '#f6f6f3', roughness: 0.7, vertexColors: true });
  const materials: Record<string, THREE.Material> = {
    skin,
    shirt: cloth(look.shirt),
    trim: accent,
    shorts: cloth(look.shorts),
    skirt: cloth(look.shorts),
    under: cloth(look.shorts),
    sock: cloth('#ffffff'),
    shoe: white,
    sole: new THREE.MeshStandardMaterial({ color: look.accent, roughness: 0.6, vertexColors: true }),
    lace: accent,
    wrist: accent,
    headband: accent,
    cap: accent,
    tie: accent,
    eye: new THREE.MeshStandardMaterial({ map: eyeTexture(), roughness: 0.12 }),
    lash: new THREE.MeshStandardMaterial({ color: '#1d1512', roughness: 0.9, side: THREE.DoubleSide }),
    hair,
    pony: hair,
    bun: hair,
  };

  const wanted = new Set(['skin', 'shirt', 'trim', 'shorts', 'skirt', 'under', 'sock', 'shoe', 'sole', 'lace', 'wrist', 'eye', 'lash', ...HAIR[look.hairStyle]]);
  // Merge parts that share a material, then keep only the vertices they use.
  const byMaterial = new Map<THREE.Material, [number, number][]>();
  for (const [name, start, count] of head.parts) {
    if (!wanted.has(name)) continue;
    const m = materials[name] ?? materials[name.split('-')[0]!]!;
    byMaterial.set(m, [...(byMaterial.get(m) ?? []), [start, count]]);
  }
  const geo = new THREE.BufferGeometry();
  const remap = new Int32Array(head.verts).fill(-1);
  const used: number[] = [];
  const index: number[] = [];
  const list: THREE.Material[] = [];
  for (const [m, ranges] of byMaterial) {
    const from = index.length;
    for (const [start, count] of ranges)
      for (let i = start; i < start + count; i++) {
        const v = b.index[i]!;
        if (remap[v]! < 0) remap[v] = used.push(v) - 1;
        index.push(remap[v]!);
      }
    geo.addGroup(from, index.length - from, list.push(m) - 1);
  }

  const P = Float32Array.from(b.position);
  const N = Float32Array.from(b.normal);
  if (face > 0) {
    const o = (face - 1) * head.moves * 3;
    b.moves.forEach((v, i) => {
      for (let k = 0; k < 3; k++) {
        P[v * 3 + k] = b.facePositions[o + i * 3 + k]!;
        N[v * 3 + k] = b.faceNormals[o + i * 3 + k]!;
      }
    });
  }
  const pick = (src: ArrayLike<number>, size: number, k: number) => {
    const out = new Float32Array(used.length * size);
    used.forEach((v, i) => {
      for (let j = 0; j < size; j++) out[i * size + j] = src[v * size + j]! * k;
    });
    return new THREE.BufferAttribute(out, size);
  };
  geo.setIndex(index);
  geo.setAttribute('position', pick(P, 3, 2 / 32767));
  geo.setAttribute('normal', pick(N, 3, 1 / 127));
  geo.setAttribute('uv', pick(b.uv, 2, 1 / 8192));
  geo.setAttribute('skinWeight', pick(b.skinWeight, 4, 1 / 255));
  const si = new Uint16Array(used.length * 4);
  used.forEach((v, i) => si.set(b.skinIndex.subarray(v * 4, v * 4 + 4), i * 4));
  geo.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));

  // Occlusion darkens every part; lips and cheeks tint the skin.
  const tone = new THREE.Color(look.skin);
  const lip = tone.clone().lerp(new THREE.Color('#a8323a'), sex === 'f' ? 0.5 : 0.28).multiplyScalar(0.86);
  const flush = tone.clone().lerp(tone.clone().multiply(new THREE.Color('#ff9a86')), 0.6);
  const deep = tone.clone().multiply(new THREE.Color('#d08468')); // Skin shadows run warm.
  const skinPart = head.parts.find(([n]) => n === 'skin')!;
  const isSkin = new Uint8Array(head.verts);
  for (let i = skinPart[1]; i < skinPart[1] + skinPart[2]; i++) isSkin[b.index[i]!] = 1;
  const color = new Float32Array(used.length * 3);
  const c = new THREE.Color();
  used.forEach((v, i) => {
    const ao = b.shade[v * 3]! / 255;
    if (isSkin[v]) {
      c.copy(tone).lerp(flush, b.shade[v * 3 + 2]! / 255).lerp(lip, b.shade[v * 3 + 1]! / 255);
      c.lerp(deep, (1 - ao) * 0.9).multiplyScalar(0.55 + 0.45 * ao);
    } else c.setScalar(0.35 + 0.65 * ao);
    c.toArray(color, i * 3);
  });
  geo.setAttribute('color', new THREE.BufferAttribute(color, 3));

  const mesh = new THREE.SkinnedMesh(geo, list);
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  const bones: Record<string, THREE.Bone> = {};
  const rest: Record<string, THREE.Vector3> = {};
  for (const [k, v] of Object.entries(head.rest)) rest[k] = new THREE.Vector3(...v);
  // Bones are placed directly in body space each frame, so there is no hierarchy.
  const all = head.bones.map((n) => {
    const bone = (bones[n] = new THREE.Bone());
    bone.position.copy(rest[n]!);
    return bone;
  });
  mesh.add(...all);
  mesh.bind(new THREE.Skeleton(all, all.map((_, i) => new THREE.Matrix4().makeTranslation(rest[head.bones[i]!]!.clone().negate()))), new THREE.Matrix4());
  return {
    mesh,
    bones,
    rest,
    dispose() {
      geo.dispose();
      mesh.skeleton.dispose();
      skin.map?.dispose();
      for (const m of new Set(Object.values(materials))) m.dispose();
    },
  };
}

function clothMaterial(color: string): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.86, vertexColors: true, normalMap: weaveNormals(), normalScale: new THREE.Vector2(0.55, 0.55), side: THREE.DoubleSide });
}

/** Brows, and stubble for some, drawn over the front of the face. White elsewhere. */
function faceTexture(look: Look, sex: 'm' | 'f'): THREE.Texture {
  const [c, g] = canvas(512);
  g.fillStyle = '#fff';
  g.fillRect(0, 0, 512, 512);
  const PX = 512 / 0.32;
  const at = (x: number, y: number): [number, number] => [256 + x * PX, 256 - y * PX];
  const tint = new THREE.Color(look.hair).lerp(new THREE.Color('#2a1a12'), 0.45).getStyle();
  g.strokeStyle = tint;
  g.lineCap = 'round';
  const thick = sex === 'f' ? 0.0042 : 0.0068;
  for (const s of [-1, 1])
    for (let i = 0; i < 90; i++) {
      const u = i / 89;
      const x = s * (0.0165 + u * 0.037);
      const y = 0.0225 + Math.sin(u * 2.3) * (sex === 'f' ? 0.0062 : 0.0042) - u * u * 0.006;
      const t = thick * Math.min(1, 0.55 + u * 2) * (1 - u * u * 0.75);
      g.globalAlpha = 0.34;
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(...at(x, y - t / 2));
      g.lineTo(...at(x + s * (0.0012 + u * 0.004), y + t / 2 - u * 0.002));
      g.stroke();
    }
  g.globalAlpha = 1;
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

const eyeTexture = once(() => {
  const [c, g] = canvas(128);
  g.fillStyle = '#f1ece6';
  g.fillRect(0, 0, 128, 128);
  const disc = (r: number, fill: string) => {
    g.fillStyle = fill;
    g.beginPath();
    g.arc(64, 64, r, 0, 7);
    g.fill();
  };
  disc(31, '#24150e');
  disc(28, '#6b4326');
  disc(14, '#0a0706');
  g.globalAlpha = 0.9;
  g.fillStyle = '#fff';
  g.beginPath();
  g.arc(74, 52, 5.5, 0, 7);
  g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
});

/** Rotation whose y axis runs along `y`, with z leaning toward `hint`. */
export function aim(y: THREE.Vector3, hint: THREE.Vector3): THREE.Quaternion {
  const up = y.clone().normalize();
  const z = hint.clone().addScaledVector(up, -hint.dot(up));
  if (z.lengthSq() < 1e-6) z.set(up.z, up.x, up.y).addScaledVector(up, -(up.z * up.x + up.x * up.y + up.y * up.z));
  z.normalize();
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(up, z), up, z));
}

/** Sit a body down with its seat at y = 0.42. `cheer` 1 throws the arms up; `seed` varies the pose. */
export function seat(b: Body, cheer: number, seed: number): void {
  const { bones, rest } = b;
  const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const wobble = (n: number) => Math.sin(seed * 12.9 + n * 7.7);
  const lean = new THREE.Quaternion().setFromEuler(new THREE.Euler(cheer ? 0.04 : -0.16 + wobble(1) * 0.12, wobble(2) * 0.18, wobble(3) * 0.05));
  const hips = V(0, 0.5, 0.05);
  const put = (n: string, p: THREE.Vector3, q: THREE.Quaternion) => {
    bones[n]!.position.copy(p);
    bones[n]!.quaternion.copy(q);
  };
  const up = (n: string) => rest[n]!.clone().sub(rest['hips']!).applyQuaternion(lean).add(hips);
  for (const n of ['hips', 'spine', 'chest', 'neck', 'clavL', 'clavR']) put(n, up(n), lean);
  const look = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.05 + wobble(4) * 0.1, wobble(5) * 0.35, wobble(6) * 0.08));
  put('head', up('head'), look);
  put('tail', rest['tail']!.clone().sub(rest['head']!).applyQuaternion(look).add(up('head')), look);
  for (const s of [-1, 1]) {
    const S = s < 0 ? 'L' : 'R';
    const chain = (names: string[], at: THREE.Vector3, dirs: THREE.Vector3[], pole: THREE.Vector3, restPole: THREE.Vector3, turn = 0) => {
      for (let i = 0; i < dirs.length; i++) {
        const span = rest[names[i + 1]! + S]!.clone().sub(rest[names[i]! + S]!);
        const q = aim(dirs[i]!, pole).multiply(aim(span, restPole).invert());
        if (turn) q.multiply(new THREE.Quaternion().setFromAxisAngle(span.clone().normalize(), turn));
        put(names[i]! + S, at, q);
        if (names[i] === 'farm') put('twist' + S, rest['twist' + S]!.clone().sub(rest['farm' + S]!).applyQuaternion(q).add(at), q);
        at = at.clone().addScaledVector(dirs[i]!.clone().normalize(), span.length());
        if (i === dirs.length - 1) put(names[i + 1]! + S, at, names[i + 1] === 'foot' ? new THREE.Quaternion() : q);
      }
    };
    chain(['thigh', 'shin', 'foot'], up('thigh' + S), [V(s * 0.16, 0.02, -1), V(0, -1, 0.05)], V(0, 1, -0.4), V(0, 0, -1));
    const w = wobble(8 + s);
    if (cheer) chain(['uarm', 'farm', 'hand'], up('uarm' + S), [V(s * (0.55 + w * 0.2), 0.75 + w * 0.2, -0.25), V(s * 0.05, 1, -0.15)], V(s, 0, 0.5), V(0, 0, 1));
    else chain(['uarm', 'farm', 'hand'], up('uarm' + S), [V(s * 0.28, -1, -0.12 - w * 0.1), V(-s * (0.35 + w * 0.2), -0.12 + w * 0.12, -1)], V(s * 0.5, -0.3, 0.8), V(0, 0, 1));
  }
}
