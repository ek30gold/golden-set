/**
 * Renders the pictures the game ships: rival portraits, and a sheet of seated
 * spectators photographed from the real player models. Run `npm run stills`
 * after changing the players or the roster.
 */
import * as THREE from 'three';
import { Athlete } from '../../src/render/athlete';
import { buildBody, loadBodies, seat } from '../../src/render/body';
import { CARD, COLS, PEOPLE } from '../../src/render/crowd';
import { Rng } from '../../src/sim/rng';
import { TOUR, type Look } from '../../src/sim/roster';

const CELL = [128, 172] as const;
const SKINS = ['#f3d0b4', '#eec09a', '#d9a078', '#b67a52', '#7a4a30', '#5a3626'];
const HAIRS = ['#17120f', '#2b1a14', '#4a2c1c', '#8c4a2b', '#c79a58', '#b9b4ac'];
const TOPS = ['#f4f4f0', '#e8e2d2', '#2b3a5c', '#c8443a', '#e7b23c', '#6fa7b8', '#7f8a5a', '#d98b6a', '#3d3f4a', '#a9c4dd', '#b87a9c', '#f0d9c0'];
const STYLES: Look['hairStyle'][] = ['short', 'cap', 'curly', 'pony', 'bun', 'short', 'pony', 'cap'];
const FACES = { m: ['you', 'milo', 'dante', 'luca', 'hugo', 'kaz', 'rafiq'], f: ['you', 'tess', 'ines', 'mara', 'amara', 'freya'] };


/** Rows: seated facing you, seated turned, cheering facing you, cheering turned. */
function crowdSheet(): string {
  const canvas = document.createElement('canvas');
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(COLS * CELL[0], 8 * CELL[1], false);
  renderer.autoClear = false;
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight('#ffffff', '#6d625c', 2.4));
  const key = new THREE.DirectionalLight('#ffffff', 1.5);
  key.position.set(1.5, 5, 3);
  scene.add(key);
  const cam = new THREE.OrthographicCamera(-CARD[0] / 2, CARD[0] / 2, CARD[1], 0, -5, 5);
  cam.rotation.x = -0.2;
  const rng = new Rng(404);
  for (let i = 0; i < PEOPLE; i++) {
    const skirt = i % 2 === 1;
    const top = rng.pick(TOPS);
    const body = buildBody({
      skin: SKINS[(i * 5) % SKINS.length]!,
      hair: rng.pick(HAIRS),
      hairStyle: STYLES[(i * 3) % STYLES.length]!,
      shirt: top,
      accent: rng.chance(0.5) ? top : rng.pick(TOPS),
      shorts: rng.pick(['#26304a', '#3b3d46', '#c9b592', '#5a6b86']),
      height: 1,
      skirt,
      face: rng.pick(FACES[skirt ? 'f' : 'm']),
    });
    scene.add(body.mesh);
    for (let k = 0; k < 4; k++) {
      seat(body, k >= 2 ? 1 : 0, i);
      body.mesh.rotation.y = Math.PI + (k % 2 ? 0.95 : 0);
      const row = k * 2 + Math.floor(i / COLS);
      renderer.setViewport((i % COLS) * CELL[0], row * CELL[1], CELL[0], CELL[1]);
      renderer.render(scene, cam);
    }
    body.mesh.removeFromParent();
    body.dispose();
  }
  return canvas.toDataURL('image/webp', 0.9);
}

function portraits(): Record<string, string> {
  const out: Record<string, string> = {};
  const canvas = document.createElement('canvas');
  const r = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
  r.setSize(224, 224, false);
  r.toneMapping = THREE.NeutralToneMapping;
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight('#ffffff', '#8890c0', 2.1));
  const key = new THREE.DirectionalLight('#fff4e0', 2.6);
  key.position.set(-2, 3, 4);
  scene.add(key);
  const cam = new THREE.PerspectiveCamera(19, 1, 0.1, 20);
  for (const { id, look } of TOUR.flatMap((s) => s.opponents)) {
    const a = new Athlete(look, -1);
    scene.add(a.group);
    const y = 1.6 * a.scale;
    cam.position.set(0.5, y + 0.06, 2.1);
    cam.lookAt(0, y - 0.04, 0);
    a.update({
      body: { x: 0, z: 0, vx: 0, vz: 0, tx: 0, tz: 0, holdUntil: 0, pace: 1, plan: null, swing: null },
      now: 0,
      dt: 1,
      ball: new THREE.Vector3(0.7, y, 4),
      serving: false,
      tossing: false,
      tossAt: 0,
      mood: 'pose',
      moodAge: 0,
      alert: false,
    });
    r.render(scene, cam);
    out[id] = canvas.toDataURL('image/webp', 0.9);
    a.dispose();
  }
  return out;
}

await loadBodies();
(window as unknown as Record<string, unknown>).stills = { crowd: crowdSheet(), ...portraits() };
