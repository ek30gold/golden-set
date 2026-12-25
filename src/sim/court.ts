/** Court geometry in metres. x runs across the court, z along it, y is up. The net is at z = 0. */
export const HALF_LENGTH = 11.885;
export const HALF_WIDTH = 4.115;
export const HALF_DOUBLES = 5.485;
export const SERVICE_Z = 6.4;
export const NET_CENTRE = 0.914;
export const NET_POST = 1.07;
export const NET_HALF_SPAN = 6.4;
export const BALL_R = 0.033;
/** Where the back fence stops the ball. */
export const WALL_Z = 17.6;

/** Side 0 is the near player (+z half); side 1 is the far player (-z half). */
export type Side = 0 | 1;
export const other = (s: Side): Side => (s === 0 ? 1 : 0);
/** Sign of z on a side's own half. */
export const sgn = (s: Side): 1 | -1 => (s === 0 ? 1 : -1);

export function netHeight(x: number): number {
  const k = Math.min(1, Math.abs(x) / NET_HALF_SPAN);
  return NET_CENTRE + (NET_POST - NET_CENTRE) * k;
}

export interface Surface {
  id: 'hard' | 'clay' | 'grass' | 'carpet';
  label: string;
  /** Vertical restitution. Rally balls skid in at an angle and rebound a little livelier than a dropped one. */
  bounce: number;
  /** Grip on the ball: more slows it down and turns it over into topspin. */
  friction: number;
}

export const SURFACES: Record<Surface['id'], Surface> = {
  hard: { id: 'hard', label: 'Hard', bounce: 0.8, friction: 0.6 },
  clay: { id: 'clay', label: 'Clay', bounce: 0.86, friction: 0.8 },
  grass: { id: 'grass', label: 'Grass', bounce: 0.71, friction: 0.42 },
  carpet: { id: 'carpet', label: 'Glass', bounce: 0.76, friction: 0.48 },
};

/** Is a landing point inside the singles court on side `s`? Lines count as in. */
export function inCourt(x: number, z: number, s: Side): boolean {
  const own = z * sgn(s);
  return own >= 0 && own <= HALF_LENGTH + BALL_R && Math.abs(x) <= HALF_WIDTH + BALL_R;
}

/**
 * The x sign of the service box a server must hit. The deuce court is to the
 * server's right, and the serve crosses to the diagonally opposite box.
 */
export function serviceBoxSign(server: Side, deuce: boolean): 1 | -1 {
  const serverRight = sgn(server);
  return (deuce ? -serverRight : serverRight) as 1 | -1;
}

export function inServiceBox(x: number, z: number, server: Side, deuce: boolean): boolean {
  const depth = -z * sgn(server);
  const lateral = x * serviceBoxSign(server, deuce);
  return (
    depth >= 0 && depth <= SERVICE_Z + BALL_R && lateral >= -BALL_R && lateral <= HALF_WIDTH + BALL_R
  );
}
