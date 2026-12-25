"""Bakes the tennis players from MakeHuman's CC0 base mesh.

Run once when the players change; the game only ships the two .bin files.

  pip install numpy bpy
  python -I art/players/bake.py <makehuman checkout>/makehuman/data public/players

Everything is in metres, facing -z with the racket side at +x, feet on y = 0.
"""
import json, math, pathlib, struct, sys
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

DATA, OUT = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
BONES = ['hips', 'spine', 'chest', 'neck', 'head', 'clavL', 'clavR', 'uarmL', 'uarmR', 'farmL', 'farmR', 'twistL', 'twistR',
         'handL', 'handR', 'thighL', 'thighR', 'shinL', 'shinR', 'footL', 'footR', 'tail']
B = {n: i for i, n in enumerate(BONES)}

# Each rival gets a face: a blend of the three base heads plus a few features.
FACES = {
    'm': {
        'you': dict(mix=(.6, .2, .2), head_oval=.4, chin_prominent_incr=.3),
        'milo': dict(mix=(.1, .9, 0), head_round=.7, nose_volume_incr=.3, head_fat_incr=.25),
        'dante': dict(mix=(.1, 0, .9), head_square=.4, chin_width_incr=.4, chin_jaw_drop_incr=.3),
        'luca': dict(mix=(1, 0, 0), head_oval=.6, nose_hump_incr=.45, nose_scale_vert_incr=.3),
        'hugo': dict(mix=(1, 0, 0), head_rectangular=.7, nose_point_up=.3, chin_height_incr=.4),
        'kaz': dict(mix=(0, 1, 0), head_triangular=.4, chin_triangle=.4, head_fat_decr=.4),
        'rafiq': dict(mix=(.65, 0, .35), head_diamond=.4, nose_hump_incr=.3, chin_prominent_incr=.4, head_fat_decr=.3),
        'vega': dict(mix=(.5, .3, .2), head_diamond=.5, chin_width_incr=.3, chin_prominent_incr=.5, head_fat_decr=.5),
    },
    'f': {
        'you': dict(mix=(.6, .2, .2), head_oval=.5),
        'tess': dict(mix=(1, 0, 0), head_round=.4, nose_point_up=.4),
        'ines': dict(mix=(.8, 0, .2), head_oval=.6, chin_prominent_incr=.2),
        'mara': dict(mix=(1, 0, 0), head_rectangular=.35, chin_height_incr=.3, head_fat_decr=.3),
        'amara': dict(mix=(0, 0, 1), head_oval=.5, head_fat_decr=.2),
        'freya': dict(mix=(.9, .1, 0), head_diamond=.4, chin_triangle=.3, head_fat_decr=.35),
    },
}


def load_obj():
    v, groups, g = [], {}, None
    for line in open(DATA / '3dobjs/base.obj'):
        p = line.split()
        if not p:
            continue
        if p[0] == 'v':
            v.append([float(x) for x in p[1:4]])
        elif p[0] == 'g':
            g = p[1]
        elif p[0] == 'f':
            f = [int(x.split('/')[0]) - 1 for x in p[1:]]
            groups.setdefault(g, []).extend([[f[0], f[i], f[i + 1]] for i in range(1, len(f) - 1)])
    return np.array(v), {k: np.array(t) for k, t in groups.items()}


BASE, GROUPS = load_obj()
RIG = json.load(open(DATA / 'rigs/default.mhskel'))
MHW = json.load(open(DATA / 'rigs/default_weights.mhw'))['weights']


def target(name):
    d = np.zeros_like(BASE)
    for line in open(DATA / 'targets' / f'{name}.target'):
        if line[0] != '#' and line.strip():
            i, x, y, z = line.split()
            d[int(i)] = float(x), float(y), float(z)
    return d


def mine(bone):
    """Which of our few bones carries a MakeHuman bone."""
    n, _, s = bone.partition('.')
    for pre, b in (('clavicle', 'clav'), ('shoulder', 'clav'), ('upperarm', 'uarm'), ('lowerarm01', 'farm'), ('lowerarm02', 'twist'), ('wrist', 'hand'),
                   ('finger', 'hand'), ('metacarpal', 'hand'), ('upperleg', 'thigh'), ('lowerleg', 'shin'), ('foot', 'foot'), ('toe', 'foot')):
        if n.startswith(pre):
            return b + s
    if n.startswith(('root', 'pelvis', 'spine05')):
        return 'hips'
    if n.startswith(('spine04', 'spine03')):
        return 'spine'
    if n.startswith(('spine', 'breast')):
        return 'chest'
    return 'neck' if n.startswith('neck') else 'head'


W0 = np.zeros((len(BASE), len(BONES)))
FINE = {}
for bone, pairs in MHW.items():
    i = np.array([p[0] for p in pairs], int)
    w = np.array([p[1] for p in pairs], float)
    W0[i, B[mine(bone)]] += w
    FINE[bone] = (i, w)
W0 /= np.maximum(W0.sum(1, keepdims=True), 1e-9)


def joint(V, bone, end='head'):
    return V[RIG['joints'][f'{bone}____{end}']].mean(0)


def rot(axis, a):
    x, y, z = axis / np.linalg.norm(axis)
    c, s, C = math.cos(a), math.sin(a), 1 - math.cos(a)
    return np.array([[c + x * x * C, x * y * C - z * s, x * z * C + y * s], [y * x * C + z * s, c + y * y * C, y * z * C - x * s], [z * x * C - y * s, z * y * C + x * s, c + z * z * C]])


def curl(V, side, angles, thumb):
    """Close the hand: a fist round the racket, or a relaxed curve."""
    s = 1 if side == 'L' else -1
    wrist = joint(V, f'wrist.{side}')
    idx, pinky = joint(V, f'finger2-1.{side}'), joint(V, f'finger5-1.{side}')
    palm = np.cross(idx - wrist, pinky - wrist)
    palm /= np.linalg.norm(palm)
    if palm @ np.array([-s, -.3, 0]) < 0:
        palm = -palm
    for f in range(1, 6):
        heads = [joint(V, f'finger{f}-{k}.{side}') for k in (1, 2, 3)]
        tip = joint(V, f'finger{f}-3.{side}', 'tail')
        for k in range(3):
            along = (heads[k + 1] if k < 2 else tip) - heads[k]
            along /= np.linalg.norm(along)
            to = palm if f > 1 else (palm * .55 + (pinky - idx) / np.linalg.norm(pinky - idx) * .8)
            axis = np.cross(along, to)
            a = angles[k] if f > 1 else thumb[k]
            w = np.zeros(len(V))
            for j in range(k, 3):
                i, ww = FINE[f'finger{f}-{j + 1}.{side}']
                w[i] += ww
            R = rot(axis, a)
            for i in np.nonzero(w > .001)[0]:
                V[i] = heads[k] + (rot(axis, a * min(1, w[i])) @ (V[i] - heads[k]))
            for j in range(k + 1, 3):
                heads[j] = heads[k] + R @ (heads[j] - heads[k])
            tip = heads[k] + R @ (tip - heads[k])


class Mesh:
    """Triangles with positions for every face variant at once: P is (faces, verts, 3)."""

    def __init__(s, P, T, W, uv=None, col=None):
        s.P, s.T, s.W = P, np.asarray(T, int).reshape(-1, 3), W
        s.uv = np.zeros((P.shape[1], 2)) if uv is None else uv
        s.col = np.zeros((P.shape[1], 3)) if col is None else col

    def tidy(s):
        used, inv = np.unique(s.T, return_inverse=True)
        return Mesh(s.P[:, used], inv.reshape(-1, 3), s.W[used], s.uv[used], s.col[used])

    def keep(s, mask):
        return Mesh(s.P, s.T[mask], s.W, s.uv, s.col).tidy()

    def _add(s, a, b, t):
        """Append points between a and b; returns their indices."""
        n = s.P.shape[1]
        L = lambda X: X[a] * (1 - t[:, None]) + X[b] * t[:, None]
        s.P = np.concatenate([s.P, s.P[:, a] * (1 - t[None, :, None]) + s.P[:, b] * t[None, :, None]], 1)
        s.W, s.uv, s.col = (np.concatenate([X, L(X)]) for X in (s.W, s.uv, s.col))
        return np.arange(n, n + len(a))

    def clip(s, f):
        """Keep the side where f > 0, cutting triangles cleanly along f = 0. Returns (inside, outside)."""
        m = Mesh(s.P, s.T, s.W, s.uv, s.col)
        f = np.where(np.abs(f) < 1e-7, 1e-7, f)
        pos = f > 0
        n = pos[m.T].sum(1)
        ins, out = [m.T[n == 3]], [m.T[n == 0]]
        edge = {}
        ea, eb = [], []

        def cut(a, b):
            k = (min(a, b), max(a, b))
            if k not in edge:
                edge[k] = m.P.shape[1] + len(ea)
                ea.append(k[0]), eb.append(k[1])
            return edge[k]
        for tri in m.T[(n == 1) | (n == 2)]:
            lone = pos[tri].sum() == 1
            i = [j for j in range(3) if pos[tri[j]] == lone][0]
            a, b, c = tri[i], tri[(i + 1) % 3], tri[(i + 2) % 3]
            ab, ac = cut(a, b), cut(a, c)
            one, two = [[a, ab, ac]], [[ab, b, c], [ab, c, ac]]
            ins.append(np.array(one if lone else two)), out.append(np.array(two if lone else one))
        if ea:
            a, b = np.array(ea), np.array(eb)
            m._add(a, b, f[a] / (f[a] - f[b]))
        mk = lambda t: Mesh(m.P, np.concatenate(t), m.W, m.uv, m.col).tidy()
        return mk(ins), mk(out)

    def subdivide(s):
        e = np.sort(np.concatenate([s.T[:, [0, 1]], s.T[:, [1, 2]], s.T[:, [2, 0]]]), 1)
        u, inv = np.unique(e, axis=0, return_inverse=True)
        inv = inv.reshape(-1)
        m = Mesh(s.P, s.T, s.W, s.uv, s.col)
        mid = m._add(u[:, 0], u[:, 1], np.full(len(u), .5))
        n = len(s.T)
        x, y, z = mid[inv[:n]], mid[inv[n:2 * n]], mid[inv[2 * n:]]
        a, b, c = s.T.T
        m.T = np.concatenate([np.stack(t, 1) for t in ((a, x, z), (x, b, y), (z, y, c), (x, y, z))])
        return m

    def normals(s):
        N = np.zeros_like(s.P)
        a, b, c = (s.P[:, s.T[:, i]] for i in range(3))
        n = np.cross(b - a, c - a)
        for k in range(len(N)):
            for i in range(3):
                np.add.at(N[k], s.T[:, i], n[k])
        return N / np.maximum(np.linalg.norm(N, axis=2, keepdims=True), 1e-12)

    def boundary(s):
        e = np.concatenate([s.T[:, [0, 1]], s.T[:, [1, 2]], s.T[:, [2, 0]]])
        k = np.sort(e, 1)
        _, inv, cnt = np.unique(k, axis=0, return_inverse=True, return_counts=True)
        return e[cnt[inv.reshape(-1)] == 1]

    def smooth(s, times, lam=.5, pin=True, only=None):
        e = np.unique(np.sort(np.concatenate([s.T[:, [0, 1]], s.T[:, [1, 2]], s.T[:, [2, 0]]]), 1), axis=0)
        n = s.P.shape[1]
        amt = np.ones(n) * lam if only is None else only * lam
        rim = s.boundary()
        edge = np.unique(rim)
        if pin and len(edge):  # Open edges relax along themselves, so hems stay put but lose their jaggedness.
            inner = np.ones(n, bool)
            inner[edge] = False
            e = e[inner[e].any(1)]
            into = np.concatenate([e[inner[e[:, 0]]], e[inner[e[:, 1]]][:, ::-1], rim, rim[:, ::-1]])
            amt = np.where(inner, amt, .5)
        else:
            into = np.concatenate([e, e[:, ::-1]])
        deg = np.maximum(np.bincount(into[:, 0], minlength=n), 1)[None, :, None]
        for _ in range(times):
            A = np.zeros_like(s.P)
            for k in range(len(A)):
                np.add.at(A[k], into[:, 0], s.P[k, into[:, 1]])
            s.P = s.P + (A / deg - s.P) * amt[None, :, None]
        return s

    def push(s, d):
        s.P = s.P + s.normals() * np.asarray(d)[None, :, None] if np.ndim(d) == 1 else s.P + s.normals() * d
        return s

    def rim(s, depth):
        """Turn open edges inward so hems have thickness."""
        N = s.normals()
        e = s.boundary()
        v = np.unique(e)
        at = {x: s.P.shape[1] + i for i, x in enumerate(v)}
        s.P = np.concatenate([s.P, s.P[:, v] - N[:, v] * depth], 1)
        s.W, s.uv, s.col = (np.concatenate([X, X[v]]) for X in (s.W, s.uv, s.col))
        s.T = np.concatenate([s.T, [[b, a, at[a]] for a, b in e], [[b, at[a], at[b]] for a, b in e]])
        return s

    def wrap_uv(s, centre, axis_uv):
        """Cylinder mapping, duplicating vertices along the seam."""
        p = s.P[0] - centre
        u = np.arctan2(p[:, 0], -p[:, 2]) / (2 * np.pi) + .5
        s.uv = np.stack([u, axis_uv], 1)
        U = u[s.T]
        bad = U.max(1) - U.min(1) > .5
        for ti in np.nonzero(bad)[0]:
            for j in range(3):
                i = s.T[ti, j]
                if s.uv[i, 0] < .5:
                    s.T[ti, j] = s.P.shape[1]
                    s.P = np.concatenate([s.P, s.P[:, i:i + 1]], 1)
                    s.W, s.uv, s.col = (np.concatenate([X, X[i:i + 1]]) for X in (s.W, s.uv, s.col))
                    s.uv[-1, 0] += 1
        return s


def join(ms):
    ms = [m for m in ms if len(m.T)]
    off = np.cumsum([0] + [m.P.shape[1] for m in ms])
    return Mesh(np.concatenate([m.P for m in ms], 1), np.concatenate([m.T + o for m, o in zip(ms, off)]), np.concatenate([m.W for m in ms]), np.concatenate([m.uv for m in ms]), np.concatenate([m.col for m in ms]))


def grid(P, closed=True, flip=False):
    """Triangles for a (rows, cols) lattice."""
    r, c = P
    t = []
    for i in range(r - 1):
        for j in range(c if closed else c - 1):
            a, b = i * c + j, i * c + (j + 1) % c
            q = [[a, b, a + c], [b, b + c, a + c]]
            t += [x[::-1] for x in q] if flip else q
    return t


def rigid(n, bone):
    w = np.zeros((n, len(BONES)))
    w[:, B[bone]] = 1
    return w


ss = lambda a, b, x: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))


def bake(sex):
    word = 'male' if sex == 'm' else 'female'
    macro = lambda r: target(f'macrodetails/{r}-{word}-young')
    races = [macro(r) for r in ('caucasian', 'asian', 'african')]
    fit = .6 if sex == 'm' else .45
    body = BASE + sum(races) / 3
    body += target(f'macrodetails/universal-{word}-young-averagemuscle-averageweight') * (1 - fit) + target(f'macrodetails/universal-{word}-young-maxmuscle-averageweight') * fit
    head = W0[:, B['head']] + W0[:, B['neck']] * .25
    for side in 'lr':
        body += target(f'eyes/{side}-eye-scale-incr') * .7
    body += target('mouth/mouth-angles-up') * .7
    alls = []
    for face in FACES[sex].values():
        d = sum(w * (r - sum(races) / 3) for w, r in zip(face['mix'], races))
        for k, w in face.items():
            if k != 'mix':
                folder = k.split('_')[0]
                d = d + w * target(f"{folder}/{k.replace('_', '-')}")
        alls.append(body + d * head[:, None])
    for V in alls:
        curl(V, 'R', (1.0, 1.25, .7), (.35, .5, .5))
        curl(V, 'L', (.35, .5, .3), (.1, .15, .15))
    V = np.stack(alls)
    # Line every face up on the first one's eyes and crown, so bands, caps and hair fit them all.
    ids = np.unique(GROUPS['body'])
    at = lambda v: (joint(v, 'eye.L') + joint(v, 'eye.R')) / 2
    e0, t0 = at(V[0]), V[0, ids, 1].max()
    for v in V[1:]:
        e = at(v)
        moved = (v - e) * [1, (t0 - e0[1]) / (v[ids, 1].max() - e[1]), 1] + e0
        v += (moved - v) * np.clip(W0[:, B['head']] + W0[:, B['neck']] * .4, 0, 1)[:, None]
    skin_ids = np.unique(GROUPS['body'])
    lo, hi = V[0, skin_ids, 1].min(), V[0, skin_ids, 1].max()
    size = (1.75 if sex == 'm' else 1.71) / (hi - lo)
    V = (V - [0, lo, 0]) * size
    V[:, :, [0, 2]] *= -1  # MakeHuman faces +z.
    # A touch larger in the head and hands, the way sports animation draws people.
    J = lambda b, e='head': joint(V[0], b, e)
    for b, k in (('head', 1.12), ('handL', 1.06), ('handR', 1.06)):
        at = J('neck03') if b == 'head' else J('wrist.' + b[-1])
        V = at + (V - at) * (1 + (k - 1) * W0[:, B[b]])[None, :, None]
    part = lambda name: Mesh(V, GROUPS[name], W0).tidy()
    arm = lambda S: (J(f'upperarm01.{S}'), J(f'lowerarm01.{S}'))
    along = lambda m, a, b: ((m.P[0] - a) @ (b - a)) / ((b - a) @ (b - a))
    hipy = J('upperleg01.L')[1]
    necky = J('neck01')[1]
    X = lambda m: m.P[0, :, 0]
    Y = lambda m: m.P[0, :, 1]
    Z = lambda m: m.P[0, :, 2]
    aw = lambda m, S: m.W[:, [B['uarm' + S], B['farm' + S], B['twist' + S], B['hand' + S]]].sum(1)
    parts = {}

    # ---------------------------------------------------------------- shirt
    tights = part('helper-tights')
    armless = tights.W[:, [B[x] for x in ('handL', 'handR', 'twistL', 'twistR')]].sum(1)
    trunk = tights
    cut_t = .56 if sex == 'm' else .36
    def sleeve(m, t, on=.04):
        f = np.ones(m.P.shape[1])
        for S in 'LR':
            a, b = arm(S)
            f = np.where(aw(m, S) > on, np.minimum(f, t - along(m, a, b)), f)
        return f
    trunk, _ = trunk.clip(Y(trunk) - (hipy - (.035 if sex == 'm' else -.06)))
    trunk, _ = trunk.clip(sleeve(trunk, cut_t))
    neckline = necky + .028
    front = lambda m: ss(.0, -.09, Z(m)) * (.055 if sex == 'm' else .066)
    trunk, _ = trunk.clip(neckline - front(trunk) - Y(trunk) + np.abs(X(trunk)) * .25)
    trunk = trunk.subdivide()
    drape = ss(necky - .02, necky - .3, Y(trunk))
    trunk.smooth(10 if sex == 'm' else 4, only=.25 + .75 * drape * (1 if sex == 'm' else ss(hipy + .1, hipy + .2, Y(trunk))))
    inner = 1 - ss(.0, .5, np.max([np.where(aw(trunk, S) > .04, along(trunk, *arm(S)), 0) for S in 'LR'], 0))
    loose = (.01 + .013 * drape + .008 * (1 - inner)) if sex == 'm' else (.006 + .008 * drape * ss(hipy + .1, hipy + .2, Y(trunk)) - .004 * ss(hipy + .2, hipy + .1, Y(trunk)))
    trunk.push(loose)
    # Soft folds: gathered at the waist, pulled from the shoulders.
    y, a = Y(trunk), np.arctan2(X(trunk), -Z(trunk))
    fold = np.sin(a * 7 + y * 9) * np.sin(y * 31 + a * 2) * .0032 * ss(necky - .16, hipy + .05, y) + np.sin((y + np.abs(X(trunk)) * 1.1) * 70) * .0011
    trunk.push(fold * (1 if sex == 'm' else .5)).smooth(1)
    band = necky - (.2 if sex == 'm' else .215)
    trunk.rim(.012)
    trunk.wrap_uv(np.zeros(3), Y(trunk))
    s1, rest = trunk.clip(np.where(np.maximum(aw(trunk, 'L'), aw(trunk, 'R')) > .5, 1, Y(trunk) - band))
    stripe, s2 = rest.clip(Y(rest) - (band - .045))
    trims = []
    s1, cuff = s1.clip(sleeve(s1, cut_t - (.11 if sex == 'm' else .06), .5))
    trims.append(cuff)
    s1, collar = s1.clip(neckline - .014 - front(s1) - Y(s1) + np.abs(X(s1)) * .25)
    trims.append(collar)
    parts['shirt'] = join([s1, s2])
    parts['trim'] = join([stripe] + trims)

    # ---------------------------------------------------------------- shorts and skirt
    leg = lambda m: np.max([np.where(m.W[:, B['thigh' + S]] + m.W[:, B['shin' + S]] > .04, along(m, J(f'upperleg01.{S}'), J(f'lowerleg01.{S}')), -1) for S in 'LR'], 0)
    waist = hipy + (.07 if sex == 'm' else .1)
    low, _ = tights.clip(waist - Y(tights))
    low, _ = low.clip(Y(low) - J('lowerleg01.L')[1])
    low, _ = low.clip(np.where(np.maximum(aw(low, 'L'), aw(low, 'R')) > .3, -1, 1))
    if sex == 'm':
        sh, _ = low.clip(.5 - leg(low))
        sh = sh.subdivide()
        sh.smooth(8)
        t = np.clip(leg(sh), 0, 1)
        # Hang outward from each leg rather than hugging it.
        for S in 'LR':
            a, b = J(f'upperleg01.{S}'), J(f'lowerleg01.{S}')
            on = (X(sh) < 0) == (a[0] < 0)
            tt = along(sh, a, b)[:, None]
            r = sh.P[0] - (a + (b - a) * tt)
            r[:, 1] = 0
            r /= np.maximum(np.linalg.norm(r, axis=1, keepdims=True), 1e-6)
            side = np.where(r[:, 0] * np.sign(a[0]) < 0, .45, 1)  # Less on the inner thigh.
            sh.P = sh.P + (r * ((.004 + .03 * ss(.0, .5, t)) * side * on)[:, None])[None]
        sh.push(.008)
        a = np.arctan2(X(sh) - np.sign(X(sh)) * .09, -Z(sh))
        sh.push(np.sin(a * 6) * .004 * ss(.1, .5, t)).smooth(1)
        sh.rim(.012)
        sh.wrap_uv(np.zeros(3), Y(sh))
        parts['shorts'], hem = sh.clip(.462 - leg(sh))
        parts['trim'] = join([parts['trim'], hem])
        cover = .4
    else:
        un, _ = low.clip(.24 - leg(low))
        un.smooth(2).push(.003)
        un.rim(.004)
        sk = part('helper-skirt')
        sk, _ = sk.clip(Y(sk) - (hipy - .2))
        sk, _ = sk.clip(waist - .01 - Y(sk))
        sk = sk.subdivide().subdivide()
        sk.smooth(3)
        y, a = Y(sk), np.arctan2(X(sk), -Z(sk))
        drop = ss(waist - .05, hipy - .2, y)
        out = np.stack([X(sk), 0 * y, Z(sk)], 1)
        out /= np.linalg.norm(out, axis=1, keepdims=True)
        saw = np.abs(((a / (2 * np.pi) * 22) % 1) - .5) * 2
        sk.P = sk.P + (out * (.021 + drop * (.02 + .02 * saw))[:, None])[None]
        # Ride with the hips more than the legs, so it swings rather than clings.
        legs = sk.W[:, [B[x] for x in ('thighL', 'thighR', 'shinL', 'shinR')]]
        sk.W[:, [B[x] for x in ('thighL', 'thighR', 'shinL', 'shinR')]] = legs * .85
        sk.W[:, B['hips']] += legs.sum(1) * .15
        sk.rim(.016)
        sk.wrap_uv(np.zeros(3), Y(sk))
        parts['skirt'], hem = sk.clip(Y(sk) - (hipy - .182))
        parts['trim'] = join([parts['trim'], hem])
        parts['under'] = un
        cover = .15

    # ---------------------------------------------------------------- socks, shoes, wristband
    socks = []
    for S in 'LR':
        a, b = J(f'lowerleg01.{S}'), J(f'foot.{S}')
        m, _ = tights.clip(np.where(tights.W[:, B['shin' + S]] + tights.W[:, B['foot' + S]] > .5, along(tights, a, b) - .7, -1))
        m, _ = m.clip(Y(m) - (b[1] - .012))
        m.smooth(3).push(.005)
        m.rim(.005)
        m.wrap_uv(b, Y(m))
        socks.append(m)
    parts['sock'] = join(socks)
    shoes, soles, laces = [], [], []
    for S in 'LR':
        foot = Mesh(V, GROUPS['body'], W0)
        ids = np.nonzero(W0[:13380, B['foot' + S]] > .6)[0]
        pts = V[0, ids]
        ank = J(f'foot.{S}')
        d = J(f'toe2-1.{S}') - ank
        d[1] = 0
        d /= np.linalg.norm(d)
        side = np.array([-d[2], 0, d[0]])
        s = (pts - ank) @ d
        s0, s1 = s.min() - .012, s.max() + .012
        L = s1 - s0
        q = (pts - ank) @ side
        # Cross-sections from heel to toe, each a flat-bottomed oval that clears the real foot.
        n, c = 22, 20
        u = (1 - np.cos(np.linspace(0, np.pi, n))) / 2
        near = [np.abs(s - s0 - L * k) < .02 for k in u]
        half = np.array([(q[m].max() - q[m].min()) / 2 for m in near])
        mid = np.array([(q[m].max() + q[m].min()) / 2 for m in near])
        top = np.array([min(pts[m, 1].max(), ank[1] + .022) for m in near])
        for _ in range(3):
            half, mid, top = (np.convolve(np.pad(z, 1, 'edge'), [.25, .5, .25], 'valid') for z in (half, mid, top))
        end = np.sqrt(np.clip(1 - np.abs(u * 2 - 1) ** 5, 0, 1))
        half = (half + .006) * np.maximum(end, .12)
        top = .02 + (np.maximum(top, .045) + .009 - .02) * np.maximum(end, .3) ** .8
        spring = .014 * ss(.7, 1, u) + .004 * ss(.12, 0, u)
        def loft(y0, y1, grow, pw):
            P = []
            for i in range(n):
                for j in range(c):
                    th = 2 * np.pi * j / c
                    x, y = np.sign(np.cos(th)) * abs(np.cos(th)) ** pw, np.sign(np.sin(th)) * abs(np.sin(th)) ** pw
                    lo_, hi_ = y0 + spring[i], y1(i) + spring[i]
                    w = half[i] + grow
                    lean = 1 - .3 * max(0, y) * (hi_ > .05)
                    P.append(ank * [1, 0, 1] + d * (s0 + L * u[i]) + side * (mid[i] + x * w * lean) + np.array([0, (lo_ + hi_) / 2 + y * (hi_ - lo_) / 2, 0]))
            P = np.array(P)
            m = Mesh(np.repeat(P[None], len(V), 0), grid((n, c), flip=True) + [[0, j, j + 1] for j in range(1, c - 1)] + [[(n - 1) * c, (n - 1) * c + j + 1, (n - 1) * c + j] for j in range(1, c - 1)], rigid(n * c, 'foot' + S))
            m.uv = np.stack([np.repeat(u, c), np.tile(np.arange(c) / c, n)], 1)
            return m
        shoes.append(loft(.012, lambda i: top[i], 0, .8))
        soles.append(loft(0, lambda i: .024, .005, .45))
        for k in np.linspace(.4, .6, 4):
            h = np.interp(k, u, top) + .003
            w = np.interp(k, u, half) * .62
            cs = ank * [1, 0, 1] + d * (s0 + L * k) + side * np.interp(k, u, mid)
            P = []
            for x in np.linspace(-1, 1, 7):
                for dy, dz in ((0, -.004), (.004, 0), (0, .004), (-.006, 0)):
                    P.append(cs + side * x * w + d * dz + np.array([0, h - .016 * x * x + dy, 0]))
            P = np.array(P)
            laces.append(Mesh(np.repeat(P[None], len(V), 0), grid((7, 4)), rigid(28, 'foot' + S)))
    parts['shoe'] = join(shoes)
    parts['sole'] = join(soles)
    parts['lace'] = join(laces)
    skin = part('body')
    a, b = J('lowerarm01.R'), J('wrist.R')
    wb = skin.keep(np.all((aw(skin, 'R') > .9)[skin.T], 1))
    t = along(wb, a, b)
    wb, _ = wb.clip(np.where(wb.W[:, B['handR']] > .8, -1, t - .68))
    wb, _ = wb.clip(.9 - along(wb, a, b))
    wb.smooth(4).push(.005)
    wb.rim(.007)
    parts['wrist'] = wb

    # ---------------------------------------------------------------- head
    eyeL, eyeR = J('eye.L'), J('eye.R')
    eye = (eyeL + eyeR) / 2
    top_y = V[0, skin_ids, 1].max()
    H = top_y - eye[1]
    ear = np.zeros(len(BASE), bool)
    for S in 'lr':
        d = np.abs(target(f'ears/{S}-ear-wing-incr')).sum(1)
        ear |= d > d.max() * .1
    ears = V[0, ear]
    earz, eary = ears[:, 2].mean(), ears[:, 1].max()
    lips = np.abs(target('mouth/mouth-upperlip-volume-incr')).sum(1) + np.abs(target('mouth/mouth-lowerlip-volume-incr')).sum(1)
    lips = np.clip(lips / np.percentile(lips[lips > .003], 60), 0, 1)
    cheeks = np.abs(target('cheek/l-cheek-volume-incr')).sum(1) + np.abs(target('cheek/r-cheek-volume-incr')).sum(1)
    cheeks = np.clip(cheeks / cheeks.max(), 0, 1) ** 1.5 * .6
    full = Mesh(V, GROUPS['body'], W0, None, np.stack([np.zeros(len(BASE)), lips, cheeks], 1))
    full.uv = np.stack([V[0][:, 0] - eye[0], V[0][:, 1] - eye[1]], 1) / .32 + .5
    centre = np.array([0, eye[1] + H * .1, (V[0, skin_ids][V[0, skin_ids, 1] > eye[1]][:, 2].min() + V[0, skin_ids][V[0, skin_ids, 1] > eye[1]][:, 2].max()) / 2])
    sk = full.tidy()
    # Drop skin nobody can see: under the shirt, shorts and shoes.
    y = Y(sk)
    lg = leg(sk)
    armpos = np.max([np.where(aw(sk, S) > .3, along(sk, *arm(S)), -1) for S in 'LR'], 0)
    hem = hipy + (.03 if sex == 'm' else .02)
    under_shirt = (y < neckline - front(sk) - .045) & (y > hem) & (armpos < cut_t - .13)
    under_shirt &= np.maximum(aw(sk, 'L'), aw(sk, 'R')) < .9
    under_low = (y <= hem + .062) & (y > hipy - .6) & (lg < cover) & (np.maximum(aw(sk, 'L'), aw(sk, 'R')) < .3)
    in_shoe = y < .075
    gone = under_shirt | under_low | in_shoe
    parts['skin'] = sk.keep(~np.all(gone[sk.T], 1))

    eyes = []
    for g, e in (('helper-l-eye', eyeL), ('helper-r-eye', eyeR)):
        m = part(g).subdivide()
        c = m.P.mean(1, keepdims=True)
        r = np.linalg.norm(m.P - c, axis=2, keepdims=True)
        m.P = c + (m.P - c) / r * r.max(1, keepdims=True)
        m.uv = (m.P[0][:, :2] - c[0, 0, :2]) / r.max() / 2 + .5
        m = m.keep((m.P[0, :, 2] < c[0, 0, 2] + .002)[m.T].all(1))
        eyes.append(m)
    parts['eye'] = join(eyes)
    parts['lash'] = join([part(f'helper-{s}-eyelashes-2') for s in 'lr'])

    skull = full.keep(~ear[full.T].any(1) & (W0[:, B['head']] > .5)[full.T].all(1))
    skull = skull.keep((Y(skull) > eye[1] - H * .75)[skull.T].all(1))
    skull = skull.keep((skull.normals()[0] * (skull.P[0] - centre)).sum(1)[skull.T].min(1) > 0)
    skull = skull.subdivide()
    ang = lambda m: np.abs(np.arctan2(X(m) - centre[0], -(Z(m) - centre[2])))  # 0 at the face, pi at the back.
    line = lambda m: np.interp(ang(m), [0, .5, .85, 1.15, 1.45, 1.75, 2.1, np.pi], [eye[1] + H * .62, eye[1] + H * .6, eye[1] + H * .5, eye[1] + H * .1, eye[1] - H * .1, eary, eary - H * .55, eary - H * .75])
    rng = np.random.default_rng(4)

    def hair(thick, depth, name, bumps=None, pole=(0, .9, .35)):
        m = Mesh(skull.P, skull.T, skull.W)
        over = Y(m) - line(m)
        m = m.keep((over > -.02)[m.T].any(1))
        over = Y(m) - line(m)
        d = (m.P[0] - centre) / H
        t = ss(-.002, depth, over) * thick(d) - .0025
        if bumps is not None:
            t = t + bumps(m.P[0]) * ss(.0, depth, over)
        m.push(t)
        m.smooth(2 if bumps is None else 0)
        q = np.array(pole, float)
        q /= np.linalg.norm(q)
        e1 = np.array([1., 0, 0])
        e2 = np.cross(q, e1)
        r = (m.P[0] - centre) / np.linalg.norm(m.P[0] - centre, axis=1, keepdims=True)
        # Strands fan out from the pole: the crown, or wherever the hair is tied.
        m.P0 = m.P
        keepP = m.P
        m.P = np.stack([r @ e1, np.arccos(np.clip(r @ q, -1, 1)), -(r @ e2)], 1)[None]
        polar = Mesh(np.repeat(m.P, len(V), 0), m.T, m.W)
        n0 = polar.P.shape[1]
        polar.wrap_uv(np.zeros(3), Y(polar))
        extra = [int(np.argmin(np.abs(polar.P[0, :n0] - polar.P[0, i]).sum(1))) for i in range(n0, polar.P.shape[1])]
        src = np.concatenate([np.arange(n0), np.array(extra, int)])
        out = Mesh(keepP[:, src], polar.T, m.W[src], polar.uv)
        parts['hair-' + name] = out
        return out

    # Short: tight sides, volume lifted at the front.
    hair(lambda d: .006 + .02 * ss(.35, .95, d[:, 1]) + .014 * ss(.35, .9, d[:, 1]) * ss(.1, -.6, d[:, 2]), .016, 'short',
         lambda p: .003 * np.sin(p[:, 0] * 210 + np.sin(p[:, 2] * 60) * 1.5))
    hair(lambda d: .009 + .006 * ss(.2, .9, d[:, 1]), .012, 'tied', lambda p: .0012 * np.sin(np.arctan2(p[:, 0], p[:, 1] - eye[1] - .04) * 34), pole=(0, .35, .94))
    knots = rng.normal(size=(150, 3))
    knots /= np.linalg.norm(knots, axis=1, keepdims=True)
    def curls(p):
        d = (p - centre) / np.linalg.norm(p - centre, axis=1, keepdims=True)
        near = np.sort(np.linalg.norm(d[:, None] - knots[None], axis=2), 1)[:, 0]
        return .014 * np.sqrt(np.clip(1 - (near / .2) ** 2, 0, 1))
    hair(lambda d: .016 + .014 * ss(.1, .9, d[:, 1]), .02, 'curly', curls)
    hair(lambda d: .005 + 0 * d[:, 1], .008, 'close')

    def lattice(P, bone, closed=True, flip=False, uv=None):
        r, c = P.shape[1:3]
        m = Mesh(P.reshape(len(V), r * c, 3), grid((r, c), closed, flip), rigid(r * c, bone))
        m.uv = np.stack([np.tile(np.arange(c) / c, r), np.repeat(np.arange(r) / r, c)], 1) if uv is None else uv
        return m

    headp = V[:, skin_ids][:, (W0[skin_ids, B['head']] > .6) & ~ear[skin_ids]]
    th = np.linspace(0, 2 * np.pi, 40, endpoint=False)

    def around(k, y0, tilt, pad):
        """Head radius at each angle on a tilted plane."""
        p = headp[k] - centre
        yy = p[:, 1] - (y0 + tilt * p[:, 2])
        a = np.arctan2(p[:, 0], -p[:, 2])
        r = np.hypot(p[:, 0], p[:, 2])
        out = np.array([r[(np.abs(yy) < .016) & (np.abs((a - t + np.pi) % (2 * np.pi) - np.pi) < .22)].max(initial=.05) for t in th])
        for _ in range(3):
            out = (np.roll(out, 1) + out * 2 + np.roll(out, -1)) / 4
        return out + pad

    ring = lambda r, y0, tilt: np.stack([r * np.sin(th), centre[1] + y0 + tilt * (-r * np.cos(th)), centre[2] - r * np.cos(th)], 1)
    rows = []
    by = eye[1] + H * .5 - centre[1]
    for k in range(len(V)):
        r = around(k, by, -.12, .009)
        rows.append([ring(r - .008, by - .017, -.12), ring(r, by - .015, -.12), ring(r + .002, by, -.12), ring(r, by + .015, -.12), ring(r - .008, by + .017, -.12)])
    parts['headband'] = lattice(np.array(rows), 'head')
    rows = []
    cy = eye[1] + H * .46 - centre[1]
    for k in range(len(V)):
        r = around(k, cy, -.1, .012)
        up = headp[k][:, 1].max() + .022 - centre[1] - cy
        R = [ring(r - .01, cy, -.1)]
        for i in range(9):
            f = i / 8 * np.pi / 2
            R.append(ring(np.maximum(r * np.cos(f) ** .62, .002), cy + up * np.sin(f), -.1 * np.cos(f)))
        rows.append(R)
    cap = lattice(np.array(rows), 'head')
    brim = []
    for k in range(len(V)):
        r = around(k, cy, -.1, .012)
        a = np.linspace(-1.15, 1.15, 15)
        rr = np.interp(a % (2 * np.pi), np.append(th, 2 * np.pi), np.append(r, r[0]))
        R = []
        for e, dy in ((0, .002), (.5, .003), (1, 0), (1, -.004), (.5, -.002), (0, -.003)):
            reach = rr + e * .072 * np.cos(a / 1.15 * np.pi / 2) ** .55
            R.append(np.stack([reach * np.sin(a) * (1 - .05 * e), centre[1] + cy + .1 * rr * np.cos(a) + dy - e * .016 - .012 * (np.sin(a)) ** 2 * 1, centre[2] - reach * np.cos(a)], 1))
        brim.append(R)
    parts['cap'] = join([cap, lattice(np.array(brim), 'head', closed=False, flip=True)])

    back = headp[0][np.argmax((headp[0] - centre) @ np.array([0, .55, .83]))]
    knot = back + np.array([0, .01, .018])
    ph = np.linspace(0, np.pi, 13)
    rows = [[knot + (.043 + .003 * math.sin(3 * p_ + 5 * t)) * np.array([math.sin(p_) * math.cos(t), math.sin(p_) * math.sin(t) * .95, .8 * math.cos(p_)]) for t in np.linspace(0, 2 * np.pi, 20, endpoint=False)] for p_ in ph]
    parts['bun'] = lattice(np.repeat(np.array(rows)[None], len(V), 0), 'head', flip=True)
    curve, rad = [], []
    for i in range(14):
        f = i / 13
        curve.append(knot + np.array([0, .012 * math.sin(f * 3.1) - .235 * f ** 1.35, .012 + .085 * math.sin(f * 1.9)]))
        rad.append(np.interp(f, [0, .12, .35, .7, 1], [.013, .023, .029, .021, .003]))
    rows = []
    for i in range(14):
        tan = curve[min(i + 1, 13)] - curve[max(i - 1, 0)]
        tan /= np.linalg.norm(tan)
        e1 = np.array([1., 0, 0])
        e2 = np.cross(tan, e1)
        rows.append([curve[i] + rad[i] * (1 + .1 * math.sin(6 * t + i * .3)) * (e1 * math.cos(t) + e2 * .8 * math.sin(t)) for t in np.linspace(0, 2 * np.pi, 20, endpoint=False)])
    parts['pony'] = lattice(np.repeat(np.array(rows)[None], len(V), 0), 'tail')
    tie = [[knot + np.array([.017 * math.cos(t), .017 * math.sin(t), .006 + z]) * [1, 1, 1] for t in np.linspace(0, 2 * np.pi, 14, endpoint=False)] for z in (-.007, 0, .007)]
    parts['tie'] = lattice(np.repeat(np.array(tie)[None], len(V), 0), 'head', flip=True)

    # ---------------------------------------------------------------- soft shading where parts meet
    solid = ['skin', 'shirt', 'trim', 'shorts', 'skirt', 'under', 'sock', 'shoe', 'sole', 'wrist']
    occ = join([parts[p] for p in solid if p in parts])
    trees = {}
    def tree(extra):
        if extra not in trees:
            o = join([occ, parts[extra]]) if extra else occ
            trees[extra] = BVHTree.FromPolygons(o.P[0].tolist(), o.T.tolist())
        return trees[extra]
    fib = [(math.sqrt(1 - z * z) * math.cos(i * 2.39996), math.sqrt(1 - z * z) * math.sin(i * 2.39996), z) for i in range(20) for z in [1 - (i + .5) / 20]]
    for name, m in parts.items():
        tr = tree(name if name.startswith('hair') or name in ('bun',) else None)
        N = m.normals()[0]
        for i in range(len(N)):
            nn = Vector(N[i])
            if nn.length < .5:
                m.col[i, 0] = 1
                continue
            q = Vector((0, 0, 1)).rotation_difference(nn)
            o = Vector(m.P[0, i]) + nn * .003
            hit = 0
            for f in fib:
                h = tr.ray_cast(o, q @ Vector(f), .22)
                if h[0] is not None:
                    hit += 1 - h[3] / .22
            m.col[i, 0] = max(.25, 1 - hit / 20 * 1.25)

    # ---------------------------------------------------------------- write
    order = list(parts)
    al = join([parts[p] for p in order])
    N = np.concatenate([parts[p].normals() for p in order], 1)
    # Cut pieces share one surface, so give matching points matching normals.
    cloth = [i for i, p in enumerate(order) if p in ('shirt', 'trim', 'shorts', 'skirt')]
    off = np.cumsum([0] + [parts[p].P.shape[1] for p in order])
    ids = np.concatenate([np.arange(off[i], off[i + 1]) for i in cloth])
    for group in (ids, np.concatenate([np.arange(off[i], off[i + 1]) for i, p in enumerate(order) if p.startswith('hair')])):
        belong = np.zeros(len(group)) if group is ids else np.searchsorted(off, group, 'right')
        key = np.column_stack([np.round(al.P[0, group] * 1e5), belong])
        _, inv = np.unique(key, axis=0, return_inverse=True)
        inv = inv.reshape(-1)
        for k in range(len(N)):
            S = np.zeros((inv.max() + 1, 3))
            np.add.at(S, inv, N[k, group])
            N[k, group] = S[inv]
    N /= np.maximum(np.linalg.norm(N, axis=2, keepdims=True), 1e-9)
    moves = np.nonzero(np.abs(al.P - al.P[:1]).max((0, 2)) > 2e-4)[0]
    si = np.argsort(-al.W, 1)[:, :4]
    sw = np.take_along_axis(al.W, si, 1)
    sw = np.round(sw / sw.sum(1, keepdims=True) * 255).astype(int)
    sw[:, 0] += 255 - sw.sum(1)
    tri, start, info = al.T, 0, []
    for p in order:
        n = len(parts[p].T) * 3
        info.append([p, start, n])
        start += n
    rest = {
        'hips': (J('upperleg01.L') + J('upperleg01.R')) / 2, 'spine': J('spine04'), 'chest': J('spine02'), 'neck': J('neck01'), 'head': J('head'),
        'tail': knot + [0, 0, .01], 'eyes': eye,
    }
    for S in 'LR':
        rest |= {'clav' + S: J(f'clavicle.{S}'), 'uarm' + S: J(f'upperarm01.{S}'), 'farm' + S: J(f'lowerarm01.{S}'), 'twist' + S: J(f'lowerarm02.{S}'), 'hand' + S: J(f'wrist.{S}'),
                 'thigh' + S: J(f'upperleg01.{S}'), 'shin' + S: J(f'lowerleg01.{S}'), 'foot' + S: J(f'foot.{S}'), 'toe' + S: J(f'toe2-1.{S}'),
                 'index' + S: J(f'finger2-1.{S}'), 'pinky' + S: J(f'finger5-1.{S}')}
        tip = J(f'finger3-3.{S}')
        rest['grip' + S] = (rest['index' + S] + rest['pinky' + S]) / 2 * .5 + tip * .5
    head_info = dict(verts=al.P.shape[1], tris=len(tri), moves=len(moves), bones=BONES, faces=list(FACES[sex]), parts=info, rest={k: [round(float(x), 5) for x in v] for k, v in rest.items()}, faceScale=.32)
    q = lambda P: np.round(np.clip(P / 2, -1, 1) * 32767).astype('<i2').tobytes()
    qn = lambda P: np.round(P * 127).astype('i1').tobytes()
    blobs = [tri.astype('<u2').tobytes(), moves.astype('<u2').tobytes(), q(al.P[0]), b''.join(q(al.P[k][moves]) for k in range(1, len(V))), np.round(al.uv * 8192).clip(-32768, 32767).astype('<i2').tobytes(),
             qn(N[0]), b''.join(qn(N[k][moves]) for k in range(1, len(V))), si.astype('u1').tobytes(), sw.astype('u1').tobytes(), np.round(al.col.clip(0, 1) * 255).astype('u1').tobytes()]
    j = json.dumps(head_info, separators=(',', ':')).encode()
    j += b' ' * (-len(j) % 4)
    OUT.mkdir(parents=True, exist_ok=True)
    data = struct.pack('<I', len(j)) + j + b''.join(b + b'\0' * (-len(b) % 4) for b in blobs)
    (OUT / f'{sex}.bin').write_bytes(data)
    print(sex, 'verts', al.P.shape[1], 'tris', len(tri), 'bytes', len(data), {p: len(parts[p].T) for p in order})
    assert al.P.shape[1] < 65536


for s in (sys.argv[3] if len(sys.argv) > 3 else 'mf'):
    bake(s)
