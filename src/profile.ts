import { loadText, saveText } from './platform/native';
import { BASE_STATS, TOUR, type Look } from './sim/roster';
import type { Stats } from './sim/match';

const KEY = 'golden-set.profile';

export const UPGRADES = ['speed', 'power', 'control', 'serve'] as const;
export type Upgrade = (typeof UPGRADES)[number];
export const MAX_LEVEL = 8;
const PER_LEVEL = 0.07;

export type Assist = 'relaxed' | 'standard' | 'pro';

export interface Profile {
  version: 1;
  stars: Record<string, number>;
  upgrades: Record<Upgrade, number>;
  kit: number;
  skin: number;
  hair: number;
  hairStyle: number;
  skirt: boolean;
  leftHanded: boolean;
  bestRally: number;
  coached: boolean;
  settings: { sound: boolean; music: boolean; haptics: boolean; runForMe: boolean; swapSides: boolean; assist: Assist };
  quick: { opponent: number; venue: number; format: number };
}

export const KITS: { name: string; shirt: string; shorts: string; accent: string; stars: number }[] = [
  { name: 'Chalk', shirt: '#ffffff', shorts: '#1b2440', accent: '#d9ff43', stars: 0 },
  { name: 'Coral', shirt: '#ff6f61', shorts: '#ffffff', accent: '#ffffff', stars: 0 },
  { name: 'Marine', shirt: '#1b2f6b', shorts: '#1b2f6b', accent: '#ffcf5a', stars: 3 },
  { name: 'Mint', shirt: '#8fe3c4', shorts: '#15433a', accent: '#ffffff', stars: 6 },
  { name: 'Terra', shirt: '#c9552f', shorts: '#fff1dd', accent: '#fff1dd', stars: 10 },
  { name: 'Violet', shirt: '#7b5cff', shorts: '#1a1440', accent: '#ff9be0', stars: 15 },
  { name: 'Ink', shirt: '#12131c', shorts: '#12131c', accent: '#d9ff43', stars: 21 },
  { name: 'Gold', shirt: '#f2c14b', shorts: '#fffaf0', accent: '#12131c', stars: 30 },
];
export const SKINS = ['#f6d9c4', '#eec09a', '#d9a078', '#b67a52', '#7a4a30', '#5a3626'];
export const HAIRS = ['#17120f', '#4a2c1c', '#8c4a2b', '#d9b36a', '#e9e2d2', '#ff7bb0', '#3d6bff'];
export const HAIR_STYLES: Look['hairStyle'][] = ['short', 'band', 'cap', 'pony', 'bun', 'curly'];

const fresh = (): Profile => ({
  version: 1,
  stars: {},
  upgrades: { speed: 0, power: 0, control: 0, serve: 0 },
  kit: 0,
  skin: 1,
  hair: 1,
  hairStyle: 1,
  skirt: false,
  leftHanded: false,
  bestRally: 0,
  coached: false,
  settings: { sound: true, music: true, haptics: true, runForMe: false, swapSides: false, assist: 'standard' },
  quick: { opponent: 0, venue: 0, format: 1 },
});

export const profile: Profile = fresh();

const int = (v: unknown, max: number, fallback: number) =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= max ? v : fallback;
const bool = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback);

/** Accept only well-formed values, so an old or damaged save can never break the game. */
export function merge(raw: unknown): Profile {
  const p = fresh();
  if (typeof raw !== 'object' || raw === null) return p;
  const r = raw as Record<string, any>;
  for (const o of TOUR.flatMap((s) => s.opponents)) {
    const n = int(r.stars?.[o.id], 3, 0);
    if (n) p.stars[o.id] = n;
  }
  for (const u of UPGRADES) p.upgrades[u] = int(r.upgrades?.[u], MAX_LEVEL, 0);
  p.kit = int(r.kit, KITS.length - 1, p.kit);
  p.skin = int(r.skin, SKINS.length - 1, p.skin);
  p.hair = int(r.hair, HAIRS.length - 1, p.hair);
  p.hairStyle = int(r.hairStyle, HAIR_STYLES.length - 1, p.hairStyle);
  p.skirt = bool(r.skirt, p.skirt);
  p.leftHanded = bool(r.leftHanded, p.leftHanded);
  p.bestRally = int(r.bestRally, 1e9, 0);
  p.coached = bool(r.coached, false);
  for (const key of ['sound', 'music', 'haptics', 'runForMe', 'swapSides'] as const) p.settings[key] = bool(r.settings?.[key], p.settings[key]);
  if (['relaxed', 'standard', 'pro'].includes(r.settings?.assist)) p.settings.assist = r.settings.assist;
  p.quick.opponent = int(r.quick?.opponent, 11, 0);
  p.quick.venue = int(r.quick?.venue, 3, 0);
  p.quick.format = int(r.quick?.format, 3, 1);
  return p;
}

export async function loadProfile(): Promise<void> {
  const text = await loadText(KEY);
  if (!text) return;
  try {
    Object.assign(profile, merge(JSON.parse(text)));
  } catch (e) {
    console.warn('Saved progress was unreadable; starting fresh', e);
  }
}

export const saveProfile = () => saveText(KEY, JSON.stringify(profile));

export function resetProfile(): void {
  const { settings } = profile;
  Object.assign(profile, fresh(), { settings });
  saveProfile();
}

export const totalStars = () => Object.values(profile.stars).reduce((a, b) => a + b, 0);
export const spentStars = () => UPGRADES.reduce((a, u) => a + profile.upgrades[u], 0);
export const freeStars = () => totalStars() - spentStars();

export function myStats(): Stats {
  const s = { ...BASE_STATS };
  for (const u of UPGRADES) s[u] = Math.min(1, s[u] + profile.upgrades[u] * PER_LEVEL);
  return s;
}

export function myLook(): Look {
  const k = KITS[profile.kit]!;
  return {
    skin: SKINS[profile.skin]!,
    hair: HAIRS[profile.hair]!,
    hairStyle: HAIR_STYLES[profile.hairStyle]!,
    shirt: k.shirt,
    shorts: k.shorts,
    accent: k.accent,
    height: 1.02,
    skirt: profile.skirt,
  };
}

const ORDER = TOUR.flatMap((s) => s.opponents.map((o) => o.id));
/** Opponents unlock one at a time, in tour order. */
export function unlocked(id: string): boolean {
  const i = ORDER.indexOf(id);
  return i <= 0 || (profile.stars[ORDER[i - 1]!] ?? 0) > 0;
}
/** The next match on the tour, or null once everyone has been beaten. */
export const nextOpponent = () => ORDER.find((id) => !profile.stars[id]) ?? null;

/** How much the feet help once you are near the ball. */
export const footworkHelp = () => ({ relaxed: 1, standard: 0.6, pro: 0.15 })[profile.settings.assist];
export const assistFactor = () => ({ relaxed: 1.3, standard: 1, pro: 0.75 })[profile.settings.assist];
