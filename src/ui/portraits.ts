import * as THREE from 'three';
import { Athlete } from '../render/athlete';
import type { Look } from '../sim/roster';

/** Renders head-and-shoulders stills of each player once, then frees the GPU context. */
export function renderPortraits(looks: Map<string, Look>): Map<string, string> {
  const out = new Map<string, string>();
  const canvas = document.createElement('canvas');
  const r = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
  r.setSize(168, 168, false);
  r.toneMapping = THREE.NeutralToneMapping;
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight('#ffffff', '#8890c0', 2.1));
  const key = new THREE.DirectionalLight('#fff4e0', 2.6);
  key.position.set(-2, 3, 4);
  scene.add(key);
  const cam = new THREE.PerspectiveCamera(20, 1, 0.1, 20);
  for (const [id, look] of looks) {
    const a = new Athlete(look, -1);
    scene.add(a.group);
    const y = 1.53 * a.scale;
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
    out.set(id, canvas.toDataURL('image/png'));
    a.dispose();
  }
  r.dispose();
  r.forceContextLoss();
  return out;
}
