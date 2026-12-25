import type { Stats } from './match';
import type { MatchFormat } from './score';
import type { Surface } from './court';

export type VenueId = 'rooftop' | 'costa' | 'lawn' | 'aurora';

export interface Look {
  skin: string;
  hair: string;
  hairStyle: 'short' | 'bun' | 'pony' | 'curly' | 'cap' | 'band';
  shirt: string;
  shorts: string;
  accent: string;
  /** Overall height multiplier. */
  height: number;
  skirt?: boolean;
  /** Which baked face to wear. Defaults to the player's own. */
  face?: string;
}

export interface Opponent {
  id: string;
  name: string;
  from: string;
  /** One line on how they play, shown before the match. */
  style: string;
  /** What to do about it. */
  tip: string;
  stats: Stats;
  look: Look;
  leftHanded?: boolean;
}

export interface TourStop {
  venue: VenueId;
  event: string;
  place: string;
  surface: Surface['id'];
  opponents: Opponent[];
}

const st = (
  speed: number,
  power: number,
  control: number,
  serve: number,
  aggression: number,
  net: number,
  touch: number,
): Stats => ({ speed, power, control, serve, aggression, net, touch });

export const TOUR: TourStop[] = [
  {
    venue: 'rooftop',
    event: 'Rooftop Open',
    place: 'New York',
    surface: 'hard',
    opponents: [
      {
        id: 'milo',
        name: 'Milo Park',
        from: 'Queens',
        style: 'Friendly hitter. Keeps it in the middle.',
        tip: 'Aim for the corners. Milo is slow to turn.',
        stats: st(0.08, 0.08, 0.12, 0.05, 0.1, 0, 0),
        look: { face: 'milo', skin: '#e8b98f', hair: '#2a2024', hairStyle: 'cap', shirt: '#ff8a5c', shorts: '#23304d', accent: '#ffffff', height: 0.98 },
      },
      {
        id: 'tess',
        name: 'Tess Avery',
        from: 'Boston',
        style: 'Steady from the back. Rarely gives you a free point.',
        tip: 'Drop shots drag Tess out of the comfort zone.',
        stats: st(0.24, 0.16, 0.34, 0.16, 0.2, 0.02, 0.1),
        look: { face: 'tess', skin: '#f0c7a4', hair: '#8c4a2b', hairStyle: 'pony', shirt: '#7fd6c2', shorts: '#ffffff', accent: '#1d3b53', height: 0.97, skirt: true },
      },
      {
        id: 'dante',
        name: 'Dante Cole',
        from: 'Harlem',
        style: 'Big serve, bigger grin. Goes for broke.',
        tip: 'Get the return back deep. Dante misses when rushed.',
        stats: st(0.32, 0.55, 0.34, 0.62, 0.55, 0.12, 0.1),
        look: { face: 'dante', skin: '#7a4a30', hair: '#17110f', hairStyle: 'band', shirt: '#f4f4f0', shorts: '#141a2e', accent: '#ffd23e', height: 1.06 },
      },
    ],
  },
  {
    venue: 'costa',
    event: 'Costa Classic',
    place: 'Amalfi',
    surface: 'clay',
    opponents: [
      {
        id: 'ines',
        name: 'Inés Robles',
        from: 'Valencia',
        style: 'Clay-court runner. Gets everything back.',
        tip: 'Wrong-foot her. Hit behind the run.',
        stats: st(0.5, 0.32, 0.48, 0.3, 0.38, 0.02, 0.2),
        look: { face: 'ines', skin: '#d9a078', hair: '#2b1a14', hairStyle: 'bun', shirt: '#ffd76a', shorts: '#7b2d3a', accent: '#ffffff', height: 0.97, skirt: true },
      },
      {
        id: 'luca',
        name: 'Luca Ferri',
        from: 'Sorrento',
        style: 'All hands. Drops, lobs, and a wink.',
        tip: 'Stay alert and cover the short ball.',
        stats: st(0.48, 0.4, 0.5, 0.38, 0.5, 0.2, 0.85),
        look: { face: 'luca', skin: '#dfa982', hair: '#1c1512', hairStyle: 'curly', shirt: '#2f6f8f', shorts: '#f4efe4', accent: '#ff7a4d', height: 1.0 },
        leftHanded: true,
      },
      {
        id: 'mara',
        name: 'Mara Voss',
        from: 'Hamburg',
        style: 'Heavy hitter. Pins you to the fence.',
        tip: 'Slice low to break her rhythm.',
        stats: st(0.5, 0.62, 0.5, 0.52, 0.58, 0.05, 0.2),
        look: { face: 'mara', skin: '#f3d0b4', hair: '#e2c074', hairStyle: 'pony', shirt: '#1f2433', shorts: '#1f2433', accent: '#ff4d5e', height: 1.04, skirt: true },
      },
    ],
  },
  {
    venue: 'lawn',
    event: 'The Lawns',
    place: 'Surrey',
    surface: 'grass',
    opponents: [
      {
        id: 'hugo',
        name: 'Hugo Penrose',
        from: 'Bath',
        style: 'Serve and volley, like it is 1985.',
        tip: 'Lob when he charges the net.',
        stats: st(0.43, 0.5, 0.5, 0.68, 0.55, 0.9, 0.4),
        look: { face: 'hugo', skin: '#f2c9ab', hair: '#a5642f', hairStyle: 'short', shirt: '#ffffff', shorts: '#ffffff', accent: '#2f6b46', height: 1.04 },
      },
      {
        id: 'amara',
        name: 'Amara Osei',
        from: 'Accra',
        style: 'Reads the game two shots ahead.',
        tip: 'Vary your pace. Patterns get punished.',
        stats: st(0.56, 0.58, 0.56, 0.58, 0.62, 0.25, 0.5),
        look: { face: 'amara', skin: '#5f3a28', hair: '#14100f', hairStyle: 'bun', shirt: '#ffffff', shorts: '#ffffff', accent: '#8e5bd0', height: 1.0, skirt: true },
      },
      {
        id: 'kaz',
        name: 'Kaz Ishida',
        from: 'Osaka',
        style: 'Flat, fast and on the line.',
        tip: 'Perfect timing is the only way to live with it.',
        stats: st(0.54, 0.7, 0.56, 0.68, 0.68, 0.25, 0.3),
        look: { face: 'kaz', skin: '#edc39c', hair: '#15151a', hairStyle: 'band', shirt: '#ffffff', shorts: '#ffffff', accent: '#e23b4e', height: 0.99 },
      },
    ],
  },
  {
    venue: 'aurora',
    event: 'Aurora Finals',
    place: 'Tromsø',
    surface: 'carpet',
    opponents: [
      {
        id: 'freya',
        name: 'Freya Lund',
        from: 'Bergen',
        style: 'Ice cold. No weak side.',
        tip: 'Earn a heat shot, then spend it on the open court.',
        stats: st(0.6, 0.68, 0.61, 0.68, 0.66, 0.25, 0.5),
        look: { face: 'freya', skin: '#f6d9c4', hair: '#efe6cf', hairStyle: 'pony', shirt: '#bfe9ff', shorts: '#18244a', accent: '#64ffd8', height: 1.03, skirt: true },
      },
      {
        id: 'rafiq',
        name: 'Rafiq Haddad',
        from: 'Marrakesh',
        style: 'Left-handed, endless legs, vicious angles.',
        tip: 'Take the ball early. Never let him set up.',
        stats: st(0.67, 0.66, 0.62, 0.62, 0.7, 0.2, 0.55),
        look: { face: 'rafiq', skin: '#b67a52', hair: '#1b1310', hairStyle: 'curly', shirt: '#ff5b3a', shorts: '#201a3a', accent: '#ffe14d', height: 1.02 },
        leftHanded: true,
      },
      {
        id: 'vega',
        name: 'Vega',
        from: 'Unknown',
        style: 'Forty-one matches. No defeats.',
        tip: 'There is no tip.',
        stats: st(0.65, 0.75, 0.65, 0.8, 0.7, 0.3, 0.6),
        look: { face: 'vega', skin: '#c98f6b', hair: '#0f0f16', hairStyle: 'short', shirt: '#0e0f1a', shorts: '#0e0f1a', accent: '#d9ff43', height: 1.06 },
      },
    ],
  },
];

export const FORMATS: { id: string; label: string; note: string; format: MatchFormat }[] = [
  { id: 'tb', label: 'Tiebreak', note: 'First to 7', format: { games: 0, tiebreakTo: 7 } },
  { id: 's2', label: 'Sprint', note: 'First to 2 games', format: { games: 2, tiebreakTo: 5 } },
  { id: 's4', label: 'Short set', note: 'First to 4 games', format: { games: 4, tiebreakTo: 7 } },
  { id: 's6', label: 'Full set', note: 'First to 6 games', format: { games: 6, tiebreakTo: 7 } },
];

/** Early rounds are sprints; each event's final is a little longer. */
export function tourFormat(round: number): MatchFormat {
  return round === 2 ? { games: 3, tiebreakTo: 7 } : { games: 2, tiebreakTo: 5 };
}

export const BASE_STATS: Stats = {
  speed: 0.4,
  power: 0.2,
  control: 0.35,
  serve: 0.2,
  aggression: 0,
  net: 0,
  touch: 0,
};

/** Timing windows tighten as the tour goes on. */
export function tourForgiveness(stop: number, round: number): number {
  return 1.45 - (stop * 3 + round) * 0.04;
}
