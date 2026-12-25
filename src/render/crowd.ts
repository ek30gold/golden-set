import * as THREE from 'three';
import { Rng } from '../sim/rng';
import { once } from './textures';

/**
 * Spectators are photographs of the real player models. Each is dressed, seated
 * and photographed (see art/players/stills.ts), then drawn as a flat card, so a
 * full stadium costs less than one more player.
 */

export const COLS = 8;
export const PEOPLE = 16;
/** Metres covered by one card. */
export const CARD = [1.02, 1.36] as const;

const sheet = once(() => {
  const t = new THREE.TextureLoader().load(`${import.meta.env.BASE_URL}players/crowd.webp`);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  t.premultiplyAlpha = true; // Undone in the shader, so edges do not darken as they shrink.
  return t;
});

export interface Seat {
  x: number;
  y: number;
  z: number;
  /** Which stand: 0 faces the camera, -1 and 1 are the sides, 2 has its back to us. */
  side: number;
}

export function buildCrowd(seats: Seat[], time: { value: number }, cheer: { value: number }): THREE.InstancedMesh {
  const geo = new THREE.PlaneGeometry(CARD[0], CARD[1]);
  geo.translate(0, CARD[1] / 2 - 0.02, 0);
  // Light the cards as if they were rounded and facing up a little.
  const n = geo.attributes.normal as THREE.BufferAttribute;
  for (let i = 0; i < 4; i++) n.setXYZ(i, (i % 2 ? 1 : -1) * 0.25, 0.6, 0.75);
  const mat = new THREE.MeshLambertMaterial({ map: sheet(), alphaTest: 0.5, side: THREE.DoubleSide });
  const cell = new THREE.InstancedBufferAttribute(new Float32Array(seats.length * 4), 4);
  const mesh = new THREE.InstancedMesh(geo, mat, seats.length);
  const rng = new Rng(88);
  const M = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const tint = new THREE.Color();
  seats.forEach((s, i) => {
    const who = Math.floor(rng.range(0, PEOPLE * 0.999));
    const turned = s.side === 1 || s.side === -1;
    const k = rng.range(1.04, 1.18);
    const angle = s.side === 2 ? Math.PI : turned ? -s.side * 0.55 : 0;
    M.compose(new THREE.Vector3(s.x + rng.range(-0.06, 0.06), s.y, s.z), q.setFromAxisAngle(up, angle), new THREE.Vector3(k, k, k));
    mesh.setMatrixAt(i, M);
    // Mirror in the picture, not the card, which would turn its lighting inside out.
    const flip = turned ? s.side === -1 : rng.chance(0.5);
    cell.setXYZW(i, who % COLS, Math.floor(who / COLS) + (turned ? 2 : 0), rng.next(), flip ? 1 : 0);
    mesh.setColorAt(i, tint.setHSL(rng.next(), 0.12, rng.range(0.8, 0.95)));
  });
  geo.setAttribute('cell', cell);
  mat.onBeforeCompile = (s) => {
    s.uniforms.uTime = time;
    s.uniforms.uCheer = cheer;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 cell;\nuniform float uTime,uCheer;')
      .replace(
        '#include <uv_vertex>',
        `#include <uv_vertex>
         float up = step(1.0 - uCheer * 0.95, cell.z + 0.001);
         float clap = up * step(0.35, fract(uTime * (0.9 + cell.z) + cell.z * 7.0));
         vMapUv = (vec2(cell.x, cell.y + clap * 4.0) + clamp(vec2(mix(uv.x, 1.0 - uv.x, cell.w), uv.y), 0.01, 0.99)) / vec2(${COLS}.0, 8.0);`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         transformed.y += abs(sin(uTime * 6.5 + cell.z * 40.0)) * uCheer * 0.14 * step(1.0 - uCheer * 0.95, cell.z);
         transformed.x += sin(uTime * 0.8 + cell.z * 60.0) * 0.02 * uv.y;`,
      );
    s.fragmentShader = s.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb /= max(sampledDiffuseColor.a, 0.02);');
  };
  mesh.frustumCulled = false;
  return mesh;
}
