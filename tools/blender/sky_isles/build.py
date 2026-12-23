"""浮光群島建置：產生全部造型、擺放、烘焙並輸出 GLB。

用法：python build.py <輸出資料夾> [--fast]
輸出 sky_isles_raw.glb（未壓縮）；之後以 tools/assets/optimize/optimize.mjs 壓縮成 public/models/sky_isles.glb。
"""
import io
import json
import os
import sys
import time
from multiprocessing import Pool

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
LAYOUT = json.load(open(os.path.join(HERE, '../../../src/sim/skyIslesLayout.json'), encoding='utf-8'))
FAST = '--fast' in sys.argv


def polar(deg, d):
    a = np.radians(deg)
    return np.array([np.sin(a) * d, np.cos(a) * d])


# 各島尖塔：方位、離島心距離（×r）、塔高
SPIRES = dict(Hero=[(286, 0.80, 200), (346, 0.80, 150), (112, 0.76, 175)], Crown=[(60, 0.35, 190), (110, 0.55, 130)], Needle=[(215, 0.55, 165)],
              Garden=[(120, 0.55, 130)], Terrace=[(250, 0.55, 140)], Dawn=[(20, 0.45, 160)], SatA=[(20, 0.25, 95)], SatB=[(330, 0.25, 105)], Mirror=[(330, 0.55, 110)])
ARCHES = dict(Hero=[(262, 0.55, 1.0, 40), (165, 0.55, 0.9, 120), (15, 0.62, 1.1, 75)], Mirror=[(60, 0.5, 0.9, 20), (250, 0.6, 0.8, 100)], Garden=[(30, 0.4, 0.8, 60)],
              Dawn=[(270, 0.5, 0.9, 10)], Terrace=[(140, 0.5, 0.8, 90)], SatC=[(90, 0.2, 0.6, 30)], Mote6=[(0, 0.1, 0.55, 80)])
# 小樹：每島棵數
TREES = dict(Hero=1150, Terrace=230, Mirror=260, Needle=170, Garden=330, Crown=200, Dawn=250, SatA=60, SatB=60, SatC=50, Mote1=34, Mote2=30, Mote3=30, Mote4=34, Mote5=28, Mote6=36)


def isle_job(spec):
    import isles
    spec = dict(spec)
    r = spec['r']
    if FAST:
        spec['cell'] *= 1.5
    pl = []
    if spec['id'] == LAYOUT['sanctuary']['isle']:
        c = polar(LAYOUT['sanctuary']['angle'], LAYOUT['sanctuary']['q'] * r)
        pl.append(dict(x=c[0], y=c[1], r=104, z=0.055 * r))
    if spec['id'] == LAYOUT['tree']['isle']:
        pl.append(dict(x=LAYOUT['tree']['x'], y=-LAYOUT['tree']['z'], r=85, z=0.075 * r))
    for b, q, h in SPIRES.get(spec['id'], []):
        c = polar(b, q * r)
        pl.append(dict(x=c[0], y=c[1], r=h * 0.19, z=0.035 * r))
    for b, q, s, _ in ARCHES.get(spec['id'], []):
        c = polar(b, q * r)
        pl.append(dict(x=c[0], y=c[1], r=48 * s, z=0.03 * r))
    spec['plates'] = pl
    o = isles.build(spec)
    # 高度場以網格取樣傳回（函式無法跨行程）
    g = np.linspace(-r * 1.4, r * 1.4, 220)
    X, Y = np.meshgrid(g, g, indexing='ij')
    o['grid'] = (g, o.pop('height')(X.ravel(), Y.ravel()).reshape(X.shape))
    return o


def sampler(o):
    from scipy.ndimage import map_coordinates
    g, H = o['grid']
    s = (len(g) - 1) / (g[-1] - g[0])

    def height(x, y):
        return map_coordinates(H, [(np.atleast_1d(x) - g[0]) * s, (np.atleast_1d(y) - g[0]) * s], order=1, mode='nearest')
    return height


def qz(yaw):
    yaw = np.asarray(yaw, float)
    return np.stack([0 * yaw, 0 * yaw, np.sin(yaw / 2), np.cos(yaw / 2)], -1)


def qmul(a, b):
    ax, ay, az, aw = a.T
    bx, by, bz, bw = b.T
    return np.stack([aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz], -1)


def qfrom_z(n):
    """把 +z 轉到 n 的四元數"""
    n = n / np.linalg.norm(n, axis=1, keepdims=True)
    q = np.stack([-n[:, 1], n[:, 0], 0 * n[:, 0], 1 + n[:, 2]], -1)
    bad = q[:, 3] < 1e-4
    q[bad] = [1, 0, 0, 0]
    return q / np.linalg.norm(q, axis=1, keepdims=True)


def main():
    import bake
    import props
    import textures
    import tree
    import whale
    from glb import Glb
    from noise import fbm, smooth
    out = next((a for a in sys.argv[1:] if not a.startswith('--')), '.')
    t0 = time.time()

    def log(*a):
        print(f'[{time.time() - t0:5.1f}s]', *a, flush=True)
    rays, srays = (10, 2) if FAST else (44, 6)
    with Pool(3) as pool:
        jobs = [pool.apply_async(isle_job, (s,)) for s in LAYOUT['isles']]
        jt = pool.apply_async(textures.leaves) if not FAST or not os.path.exists(out + '/sky_leaves.png') else None
        jd = pool.apply_async(textures.detail) if not FAST or not os.path.exists(out + '/sky_detail.png') else None
        jw = pool.apply_async(whale.build)
        S = {s['id']: j.get() for s, j in zip(LAYOUT['isles'], jobs)}
        if jt:
            jt.get().save(out + '/sky_leaves.png')
        if jd:
            jd.get().save(out + '/sky_detail.png')
        W = jw.get()
    log('浮空島、貼圖、天鯨完成')
    org = {s['id']: np.array([s['x'], -s['z'], s['alt']], float) for s in LAYOUT['isles']}
    H = {k: sampler(o) for k, o in S.items()}

    g = Glb('浮光群島 tools/blender/sky_isles')
    td = g.texture('sky_detail', open(out + '/sky_detail.png', 'rb').read())
    tl = g.texture('sky_leaves', open(out + '/sky_leaves.png', 'rb').read())
    M = dict(rock=g.material('SKY_Rock', pbrMetallicRoughness=dict(metallicFactor=0, roughnessFactor=0.9)),
             detail=g.material('SKY_Detail', pbrMetallicRoughness=dict(metallicRoughnessTexture=dict(index=td), metallicFactor=0)),
             leaf=g.material('SKY_Leaf', pbrMetallicRoughness=dict(baseColorTexture=dict(index=tl), metallicFactor=0), alphaMode='MASK', alphaCutoff=0.4, doubleSided=True))
    for k in ('Wood', 'Stone', 'Crystal', 'Whale', 'Wing'):
        M[k.lower()] = g.material('SKY_' + k, pbrMetallicRoughness=dict(metallicFactor=0, roughnessFactor=0.8))

    # ── 天穹古樹 ──
    T = LAYOUT['tree']
    hh = H[T['isle']]
    tb = np.array([T['x'], -T['z'], float(hh(T['x'], -T['z'])[0])])
    wood, leaf, vines, cc, cr = tree.world_tree(T['height'], lambda x, y: hh(np.atleast_1d(x) + tb[0], np.atleast_1d(y) + tb[1]) - tb[2])
    log('古樹', [len(w[2]) for w in wood], [len(l[3]) for l in leaf])

    # ── 聖殿、石橋 ──
    sc = LAYOUT['sanctuary']
    sp = polar(sc['angle'], sc['q'] * S[sc['isle']]['spec']['r'])
    sb = np.array([*sp, float(hh(*sp)[0]) - 1.5])
    sanct = [props.sanctuary(i) for i in range(3)]
    bridges = []
    for b in LAYOUT['bridges']:
        a, c = org[b['from']], org[b['to']]
        d = (c - a)[:2]
        L = np.hypot(*d)
        d = d / L

        def rim(o, h, dr, r):
            s = np.arange(0.35 * r, 1.4 * r, 1.0)
            z = h(dr[0] * s, dr[1] * s)
            k = np.nonzero(z < -0.4 * r)[0]
            e = s[k[0]] if len(k) else s[-1]
            e = e - 16
            return o + [dr[0] * e, dr[1] * e, float(h(dr[0] * e, dr[1] * e)[0]) + 1.0]
        p0 = rim(a, H[b['from']], d, S[b['from']]['spec']['r'])
        p1 = rim(c, H[b['to']], -d, S[b['to']]['spec']['r'])
        bridges.append((b, p0, [props.bridge((0, 0, 0), p1 - p0, i) for i in range(3)]))
        log('石橋', b['to'], '長', round(float(np.hypot(*(p1 - p0)[:2]))))

    inst = {k: dict(p=[], q=[], s=[], v=[], c=[]) for k in ('Spire', 'Arch', 'CrystalA', 'CrystalB', 'RockA', 'RockB', 'TreeBlossom', 'TreeRound', 'TreeCypress')}

    def put(kind, p, q, s, v, c):
        for k, x in zip('pqsvc', (p, q, s, v, c)):
            inst[kind][k].append(np.asarray(x, np.float32))
    proto = dict(spire=[props.spire(i) for i in range(3)], arch=[props.arch(i) for i in range(3)])

    # ── 各島：烘焙＋擺放 ──
    for iid, o in S.items():
        spec, rng = o['spec'], np.random.default_rng(o['spec']['seed'] + 5000)
        r, h, O = spec['r'], H[iid], org[iid]
        v0, n0, t0_ = o['lods'][0]
        parts = [(v0, t0_)]
        hero = iid == T['isle']
        keep = []
        if hero:
            parts += [(wood[1][0] + tb, wood[1][2]), (sanct[1][0] + sb, sanct[1][2])]
            keep += [(tb[0], tb[1], 62), (sb[0], sb[1], 112)]
        for b, p0, m in bridges:
            if b['from'] == iid:
                parts.append((m[1][0] + p0 - O, m[1][2]))
        for bdeg, q, ht in SPIRES.get(iid, []):
            c = polar(bdeg, q * r)
            z = float(h(*c)[0])
            yaw = rng.uniform(0, 6.28)
            s = ht / 150
            R = props.rot('z', yaw)
            parts.append((proto['spire'][1][0] * s @ R.T + [*c, z], proto['spire'][1][2]))
            keep.append((*c, ht * 0.2))
            put('Spire', [[*c, z - 1] + O], qz([yaw]), [s], [rng.random()], [[1, 1, 1, 1]])
        for bdeg, q, s, yaw in ARCHES.get(iid, []):
            c = polar(bdeg, q * r)
            z = float(h(*c)[0])
            yaw = np.radians(yaw)
            parts.append((proto['arch'][1][0] * s @ props.rot('z', yaw).T + [*c, z], proto['arch'][1][2]))
            keep.append((*c, 40 * s))
            put('Arch', [[*c, z] + O], qz([yaw]), [s], [rng.random()], [[1, 1, 1, 1]])
        sc_ = bake.Scene(parts)
        if hero:
            sc_.canopy(cc + tb, cr, 1 / 130)
        lk = o.get('lake')
        k = min(1.0, (r / 300) ** 0.5)
        ex = {}
        if lk:
            ex = dict(lake=[round(lk['x'], 1), round(lk['z'], 2), round(-lk['y'], 1), round(lk['r'], 1)],
                      falls=[[round(f['x'], 1), round(f['z'], 2), round(-f['y'], 1), round(f['dx'], 4), round(-f['dy'], 4), f['width'], round(f['run'], 1)] for f in o['falls']])
        for li, (v, n, t) in enumerate(o['lods']):
            c0 = sc_.bake(v, n, 1.6 * k, rays if li < 2 else rays // 2, sun_rays=srays)
            # 草：朝上、靠近島面；崖頂邊緣隨機垂落
            nz = n[:, 2] + 0.16 * fbm(v[:, 0] / (30 * k), v[:, 1] / (30 * k), v[:, 2] / (30 * k), spec['seed'], 2)
            zt = h(v[:, 0], v[:, 1])
            near = np.exp(-np.maximum(0, zt - v[:, 2]) / (0.05 * r))
            drape = 0.55 * near * smooth(-0.35, 0.25, fbm(v[:, 0] / (45 * k), v[:, 1] / (45 * k), 3.0, spec['seed'] + 8, 2))
            c1 = np.zeros((len(v), 4), np.float32)
            c1[:, 0] = np.clip(smooth(0.52, 0.80, nz) + drape * smooth(-0.35, 0.3, n[:, 2]), 0, 1)
            if lk:
                d = np.hypot(v[:, 0] - lk['x'], v[:, 1] - lk['y'])
                shore = np.clip(1 - (v[:, 2] - lk['z'] - 0.5) / (5 * k), 0, 1) * (d < lk['r'] * 1.5) * (n[:, 2] > 0.3)
                c1[:, 0] *= 1 - shore
                wet = shore * 0.7
                for f in o['falls']:
                    al = (v[:, 0] - f['x']) * f['dx'] + (v[:, 1] - f['y']) * f['dy']
                    ac = np.abs((v[:, 0] - f['x']) * f['dy'] - (v[:, 1] - f['y']) * f['dx'])
                    wet = np.maximum(wet, np.exp(-(ac / (f['width'] * 0.8)) ** 2) * smooth(-70 * k, 0, al) * (v[:, 2] < lk['z'] + 4))
                c1[:, 1] = wet
            c1[:, 2] = np.clip(-(v[:, 2] - zt) / (0.8 * spec['depth']), 0, 1)
            c1[:, 3] = np.clip(0.5 + 0.6 * fbm(v[:, 0] / (0.35 * r), v[:, 1] / (0.35 * r), v[:, 2] / (0.35 * r), spec['seed'] + 70, 3), 0, 1)
            g.node(f'SKY_{iid}_LOD{li}', g.mesh(f'SKY_{iid}_LOD{li}', v, n, t, c0, c1, material=M['rock']), O, ex if li == 0 else None)

        # 小樹
        want = TREES[iid] // (3 if FAST else 1)
        p2 = rng.uniform(-1.15 * r, 1.15 * r, (want * 14, 2))
        e = 3.0 * k
        z = h(p2[:, 0], p2[:, 1])
        gx = (h(p2[:, 0] + e, p2[:, 1]) - h(p2[:, 0] - e, p2[:, 1])) / (2 * e)
        gy = (h(p2[:, 0], p2[:, 1] + e) - h(p2[:, 0], p2[:, 1] - e)) / (2 * e)
        ok = (z > -0.12 * r) & (np.hypot(gx, gy) < 0.62) & (h(p2[:, 0] * 1.05, p2[:, 1] * 1.05) > -0.2 * r)
        if lk:
            ok &= z > lk['z'] + 1.6
            for f in o['falls']:
                al = (p2[:, 0] - lk['x']) * f['dx'] + (p2[:, 1] - lk['y']) * f['dy']
                ac = np.abs((p2[:, 0] - f['x']) * f['dy'] - (p2[:, 1] - f['y']) * f['dx'])
                ok &= ~((al > 0) & (ac < f['width'] * 0.75))
        for x, y, rr in keep:
            ok &= np.hypot(p2[:, 0] - x, p2[:, 1] - y) > rr
        den = fbm(p2[:, 0] / 120, p2[:, 1] / 120, 0.0, spec['seed'] + 21, 3)
        ok &= rng.random(len(p2)) < np.clip(0.35 + 1.5 * den, 0.04, 1)
        idx = np.nonzero(ok)[0][:want]
        p2, z = p2[idx], z[idx]
        fl = fbm(p2[:, 0] / 150, p2[:, 1] / 150, 5.0, spec['seed'] + 22, 2) + (0.22 if iid in ('Garden', 'Mirror') else 0)
        if lk:
            fl += 0.25 * np.exp(-((np.hypot(p2[:, 0] - lk['x'], p2[:, 1] - lk['y']) / lk['r'] - 1.2) / 0.4) ** 2)
        edge = np.hypot(p2[:, 0], p2[:, 1]) / r
        kind = np.where(fl > 0.13, 0, np.where((edge > 0.72) & (rng.random(len(p2)) < 0.6) | (fl < -0.33), 2, 1))
        ht = np.array([19, 21, 27])[kind] * rng.uniform(0.65, 1.3, len(p2)) * (0.72 + 0.28 * k)
        P = np.stack([p2[:, 0], p2[:, 1], z - 0.4], -1)
        c0 = sc_.bake(P + np.stack([0 * ht, 0 * ht, ht * 0.75], -1), np.tile([0, 0, 1.0], (len(P), 1)), 0.5, rays, 0.08, srays)
        for kk, nm in enumerate(('TreeBlossom', 'TreeRound', 'TreeCypress')):
            m = kind == kk
            if m.any():
                put(nm, P[m] + O, qz(rng.uniform(0, 6.28, m.sum())), ht[m], rng.random(m.sum()), c0[m])

        # 水晶：島底為主，島面散布小簇
        vv, nn, tt = o['lods'][1]
        fc, fn = vv[tt].mean(1), nn[tt].mean(1)
        fn /= np.linalg.norm(fn, axis=1, keepdims=True)
        for under, cnt, smin_, smax in ((True, 52 if hero else 12 if r > 200 else 5, 14, 42), (False, 26 if hero else 6 if r > 200 else 2, 6, 15)):
            zt = h(fc[:, 0], fc[:, 1])
            sel = (fn[:, 2] < 0.05) & (fc[:, 2] < zt - 0.22 * r) if under else (fn[:, 2] > 0.45) & (fc[:, 2] > zt - 4) & (np.hypot(fc[:, 0], fc[:, 1]) > 0.3 * r)
            if lk and not under:
                sel &= fc[:, 2] > lk['z'] + 1
            for x, y, rr in keep:
                if not under:
                    sel &= np.hypot(fc[:, 0] - x, fc[:, 1] - y) > rr
            cand = np.nonzero(sel)[0]
            if not len(cand):
                continue
            pick = rng.choice(cand, min(cnt, len(cand)), replace=False)
            nrm = fn[pick] + ([0, 0, -0.5] if under else [0, 0, 0.8]) + rng.normal(0, 0.15, (len(pick), 3))
            s = rng.uniform(smin_, smax, len(pick)) * (0.5 + 0.5 * k) * (1.25 if hero else 1)
            pp = fc[pick] - fn[pick] * 0.05 * s[:, None]
            c0 = sc_.bake(fc[pick] + fn[pick] * s[:, None] * 0.5, fn[pick], 0.5, rays, 0.08, srays)
            nm = 'CrystalA' if iid in ('Hero', 'Needle', 'SatA', 'SatC', 'Dawn', 'Mote3', 'Mote1') else 'CrystalB'
            put(nm, pp + O, qmul(qfrom_z(nrm), qz(rng.uniform(0, 6.28, len(pick)))), s, rng.random(len(pick)), c0)

        # 漂浮碎岩
        nr = 90 if hero else 26 if r > 200 else 9
        a = rng.uniform(0, 6.283, nr)
        d = r * (1.08 + 0.75 * rng.random(nr) ** 1.6)
        zz = -spec['depth'] * rng.uniform(-0.10, 0.75, nr)
        d = np.where(zz < -0.25 * spec['depth'], d * (1 - 0.42 * np.clip(-zz / spec['depth'], 0, 1)), d)
        s = (3 + 17 * rng.random(nr) ** 2.6) * (0.6 + 0.4 * k)
        P = np.stack([np.sin(a) * d, np.cos(a) * d, zz], -1)
        c0 = sc_.bake(P, np.tile([0, 0, 1.0], (nr, 1)), 1.0, rays, 0.08, srays)
        c0[:, 0] = np.maximum(c0[:, 0], 0.35)
        m = rng.random(nr) < 0.5
        q = qmul(qfrom_z(rng.normal(0, 0.16, (nr, 3)) + [0, 0, 1]), qz(a * 7))
        put('RockA', P[m] + O, q[m], s[m], rng.random(m.sum()), c0[m])
        put('RockB', P[~m] + O, q[~m], s[~m], rng.random((~m).sum()), c0[~m])

        if hero:
            for li, (v, n, t) in enumerate(wood):
                c0 = sc_.bake(v + tb, n, 1.2, rays, sun_rays=srays)
                zr = v[:, 2] / T['height']
                c1 = np.stack([np.clip(n[:, 2] * 1.4 - 0.15, 0, 1) * smooth(0.5, 0.05, zr), 0 * zr, smooth(0.02, 0.35, zr) * smooth(0.75, 0.35, zr), zr], -1)
                g.node(f'SKY_Tree_LOD{li}', g.mesh(f'SKY_Tree_LOD{li}', v, n, t, c0, c1, material=M['wood']), O + tb)
            for li, (v, n, uv, t, ci) in enumerate(leaf):
                c = v.reshape(-1, 4, 3).mean(1)
                nn = n.reshape(-1, 4, 3).mean(1)
                nn /= np.linalg.norm(nn, axis=1, keepdims=True)
                b = sc_.bake(c + tb, nn, 9.0, rays // 2, 0.10, srays)
                c0 = np.repeat(b, 4, 0)
                c0[:, 0] = np.clip(c0[:, 0] * 1.25 + 0.05, 0, 1)
                rnd = np.repeat(np.random.default_rng(3).random(len(c)), 4)
                c1 = np.stack([rnd, np.repeat(np.clip((c[:, 2] / T['height'] - 0.45) / 0.55, 0, 1), 4), np.repeat(np.linalg.norm((c - cc.mean(0)) / [1, 1, 0.6], axis=1) / (0.45 * T['height']), 4), 0 * rnd], -1)
                g.node(f'SKY_TreeLeaf_LOD{li}', g.mesh(f'SKY_TreeLeaf_LOD{li}', v, n, t, c0, c1, uv, M['leaf']), O + tb)
            v, n, uv, t = vines
            c0 = sc_.bake(v + tb, n, 9.0, rays // 2, 0.10, srays)
            c1 = np.stack([0.5 + 0 * v[:, 0], np.tile([0, 0, 1, 1], len(v) // 4), 0 * v[:, 0], np.tile([0, 0, 1, 1], len(v) // 4)], -1)
            g.node('SKY_TreeVine_LOD0', g.mesh('SKY_TreeVine_LOD0', v, n, t, c0, c1, uv, M['leaf']), O + tb)
            for li, (v, n, t, m) in enumerate(sanct):
                c0 = bake_self(bake, [(v + sb, t), parts[0], parts[1]], v + sb, n, t, 0.4, rays, srays, (cc + tb, cr, 1 / 130))
                g.node(f'SKY_Sanctuary_LOD{li}', g.mesh(f'SKY_Sanctuary_LOD{li}', v, n, t, c0, m, material=M['stone']), O + sb)
            for bi, (b, p0, ms) in enumerate(bridges):
                for li, (v, n, t, m) in enumerate(ms):
                    c0 = bake_self(bake, [(v + p0 - O, t), parts[0]], v + p0 - O, n, t, 0.4, rays, srays)
                    g.node(f'SKY_Bridge{"AB"[bi]}_LOD{li}', g.mesh(f'SKY_Bridge{"AB"[bi]}_LOD{li}', v, n, t, c0, m, material=M['stone']), p0)
        log(iid, [len(l[2]) for l in o['lods']], '樹', len(p2), json.dumps(ex))

    # ── 單體原型：只烘焙自身環境遮蔽；日照方向性由遊戲端計算 ──
    def proto_node(name, lods, mat, eps, sun=False):
        for li, (v, n, t, m) in enumerate(lods):
            c0 = bake_self(bake, [(v, t)], v, n, t, eps, rays, srays)
            if not sun:
                c0[:, 1:] = 1
            g.node(f'SKY_{name}_LOD{li}', g.mesh(f'SKY_{name}_LOD{li}', v, n, t, c0, m, material=M[mat]))
    proto_node('Gate', [props.gate(lod=i) for i in range(3)], 'stone', 0.4)
    proto_node('GateOrbit', [props.orbit(lod=i) for i in range(3)], 'stone', 0.4)
    proto_node('Ring', [props.ring(lod=i) for i in range(3)], 'stone', 0.3)
    proto_node('Spire', proto['spire'], 'stone', 0.3)
    proto_node('Arch', proto['arch'], 'stone', 0.3)
    proto_node('CrystalA', [props.crystals(3, i) for i in range(3)], 'crystal', 0.01)
    proto_node('CrystalB', [props.crystals(14, i) for i in range(3)], 'crystal', 0.01)
    proto_node('RockA', [props.rock(3, i) for i in range(3)], 'rock', 0.02)
    proto_node('RockB', [props.rock(9, i) for i in range(3)], 'rock', 0.02)
    proto_node('Whale', W, 'whale', 0.5)
    v, n, t, m = props.light_wing()
    # 細節貼圖由著色器以世界座標取樣，沒有任何網格需要 UV；另放一個不顯示的小三角形攜帶貼圖
    g.node('SKY_Detail', g.mesh('SKY_Detail', np.array([[0, 0, 0], [0.1, 0, 0], [0, 0.1, 0]], float), np.tile([0., 0., 1.], (3, 1)), np.array([[0, 1, 2]]),
                                uv=np.array([[0, 0], [1, 0], [0, 1]], float), material=M['detail']))
    g.node('SKY_Wing', g.mesh('SKY_Wing', v, n, t, np.ones((len(v), 4)), m, material=M['wing']))
    for nm, kind, seed in (('TreeBlossom', 'blossom', 5), ('TreeRound', 'round', 8), ('TreeCypress', 'cypress', 4)):
        wd, lv, cen, rad = tree.small_tree(kind, seed)
        for li in range(2):
            v, n, t = wd[li]
            c0 = np.ones((len(v), 4), np.float32)
            c0[:, 0] = np.clip(1.1 - v[:, 2] * 1.0, 0.45, 1)
            c1 = np.stack([0 * v[:, 0], 0 * v[:, 0], 0 * v[:, 0], v[:, 2]], -1)
            g.node(f'SKY_{nm}Wood_LOD{li}', g.mesh(f'SKY_{nm}Wood_LOD{li}', v, n, t, c0, c1, material=M['wood']))
            v, n, uv, t, ci = lv[li]
            c0 = np.ones((len(v), 4), np.float32)
            rel = np.linalg.norm(v - cen.mean(0), axis=1) / max(np.linalg.norm(cen - cen.mean(0), axis=1).max() + rad.mean(), 1e-6)
            c0[:, 0] = np.clip(0.35 + 0.75 * rel * np.clip(0.7 + n[:, 2] * 0.4, 0, 1), 0, 1)
            rnd = np.repeat(np.random.default_rng(seed).random(len(v) // 4), 4)
            c1 = np.stack([rnd, np.clip(v[:, 2], 0, 1), rel, 0 * rnd], -1)
            g.node(f'SKY_{nm}Leaf_LOD{li}', g.mesh(f'SKY_{nm}Leaf_LOD{li}', v, n, t, c0, c1, uv, M['leaf']))
    for nm, d in inst.items():
        a = {k: np.concatenate(v) for k, v in d.items()}
        g.node(f'SKY_Place_{nm}', g.points(f'SKY_Place_{nm}', a['p'], a['q'], a['s'], a['v'], a['c']))
        log('擺放', nm, len(a['p']))
    g.save(out + '/sky_isles_raw.glb')
    log('輸出', os.path.getsize(out + '/sky_isles_raw.glb') / 1048576, 'MiB')


def bake_self(bake, parts, v, n, t, eps, rays, srays, canopy=None):
    """組合件的頂點常埋在相鄰構件內（柱頭、簷口），直接取樣會把整片牆拉黑；
    改在各三角面內靠近頂點處取樣，忽略被埋住的樣本後平均回頂點"""
    s = bake.Scene(parts)
    if canopy:
        s.canopy(*canopy)
    t = np.asarray(t).astype(np.int64)
    P, N = v[t], n[t]
    P = P * 0.62 + P.mean(1, keepdims=True) * 0.38
    c = s.bake(P.reshape(-1, 3), N.reshape(-1, 3), eps, max(12, rays // 2), sun_rays=max(2, srays // 2))
    w = np.where(c[:, 0] > 0.03, 1.0, 1e-4)
    k = t.ravel()
    out = np.zeros((len(v), 4), np.float32)
    ws = np.bincount(k, w, len(v))
    for i in range(4):
        out[:, i] = np.bincount(k, w * c[:, i], len(v)) / np.maximum(ws, 1e-9)
    return out


if __name__ == '__main__':
    main()
