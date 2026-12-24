#!/usr/bin/env python3
"""第六輪補修二十五：鐵路整理。

用法：python -I tools/world/build_railway_v01.py <rail_segments.parquet> <infrastructure.parquet> <roads v06 資料夾> <輸出 public/world> [軌道取樣.npz]
   rail_segments.parquet 需要的欄位：subtype, class, geometry, rail_flags, names（Overture transportation/segment）
   infrastructure.parquet 需要的欄位：class, geometry, source_tags（Overture base/infrastructure，取車站位置）

輸入 roads/v06（build_roads_v06.py 的輸出；repo 只保留最新版，檔案在 git 歷史 5065ffb 的 public/world/roads/v06），只替換其中的鐵路線與鐵路橋墩，道路與水系的位元組原樣保留，輸出 roads/v07：
   1. 刪除尚未興建的規劃路線（來源類別為 unknown）。
   2. 依原始圖資的節點把線段接成連續軌道，隧道與未鋪設處標成隱藏。
   3. 相鄰的兩條軌道併成一條雙線（中心線），兩條軌道固定在中心線兩側。
      地理水平比例 0.5、列車為實際大小：雙線間距 4～4.5 m 在遊戲中只剩 2 m 多，兩條路基會重疊。
   4. 車站與調車場的其他軌道以雙線為準向外展開 1.8 倍（約為實際橫斷面），仍太近的不收錄。
   5. 輸出列車路線 roads/v07/trains.json：每條實體軌道依序經過哪些線、在哪一側、隱藏多長、停靠站位置。
行車側：台鐵、高鐵靠左，捷運與輕軌靠右。
第五個參數另存軌道的取樣點（原位置、整理後位置、路線里程），供 build_stations_v01.py 配置月台。
"""
import collections
import glob
import json
import math
import os
import struct
import sys

import numpy as np
import pyarrow.parquet as pq
import shapely
from scipy.ndimage import gaussian_filter1d
from scipy.spatial import cKDTree

SEG, INFRA, SRC, OUT = sys.argv[1:5]
DST = os.path.join(OUT, 'roads', 'v07')

# ---- 投影（與 build_roads_v06.py 相同） ----
MX = 111.320 * math.cos(math.radians(24.6)) * 1000 * 0.5
MZ = 110.574 * 1000 * 0.5


def project(c):
    return np.column_stack(((c[:, 0] - 121.2328) * MX, 1380 + (25.0777 - c[:, 1]) * MZ))


# ---- 類別（與 roadTiles.ts 的 RoadKind 一致） ----
RAIL, LIGHT, RAIL2, LIGHT2, HSR2, WIRED, HSR1, PLAIN2 = 10, 11, 12, 13, 14, 15, 16, 17
# 中運量捷運與未電氣化的支線（車型依路線名稱決定，需驗證）
MEDIUM = ('文湖', '環狀', '三鶯', '臺中捷運')
DIESEL = ('集集', '平溪', '內灣')
METRO = {'subway', 'light_rail', 'monorail', 'tram'}
PLANNED = {'unknown', 'funicular'}
DROP = {'is_under_construction', 'is_abandoned', 'is_disused'}
NOT_WIRED = ('平溪線', '深澳線', '內灣線', '集集線', '舊山線', '花蓮臨港線', '臺中港線', '蘇澳港線')
STEP = 5.0
OFFSET = {'h': 2.25, 's': 2.0, 'n': 1.6, 'm': 1.9}      # 雙線時軌道離中心線（m）
PAIR_M = 9.0          # 同一對軌道的最大間距（遊戲公尺；中間可能是島式月台）
SPLIT_M = 4.2         # 間距超過此值時分成兩條單線
SPREAD = 0.8          # 其他軌道向外展開的比例（1.8 倍）
MIN_GAP_M = 3.6       # 兩條軌道的最小間距
TURNOUT = 14          # 併入處保留的點數（70 m）


def runs(mask):
    """布林陣列中為 True 的區段 [(起, 迄)]（不含迄）"""
    m = np.flatnonzero(np.diff(np.r_[0, np.asarray(mask, np.int8), 0]))
    return list(zip(m[::2], m[1::2]))


def fill(mask, gap, least):
    """補滿短空隙、去除短區段"""
    m = np.array(mask, bool)
    for a, b in runs(~m):
        if a > 0 and b < len(m) and b - a <= gap:
            m[a:b] = True
    for a, b in runs(m):
        if b - a < least:
            m[a:b] = False
    return m


def unit(v):
    return v / np.maximum(np.hypot(*v.T), 1e-6)[:, None]


# ---- 讀取 v06 分塊 ----
MAN = json.load(open(os.path.join(SRC, 'manifest.json'), encoding='utf-8'))
OX, OZ, TS, U = MAN['origin_x'], MAN['origin_z'], MAN['tile_size_m'], MAN['unit_m']


class Tile:
    def __init__(self, key):
        ix, iz = map(int, key.split('_'))
        self.key = key
        self.cx, self.cz = OX + (ix + .5) * TS, OZ + (iz + .5) * TS
        b = open(os.path.join(SRC, f'r_{key}.bin'), 'rb').read()
        assert b[:4] == b'RD02'
        nl, self.npoly, npier = struct.unpack_from('<III', b, 4)
        o = 16
        self.keep, self.rail = [], []
        for _ in range(nl):
            k, e, n = struct.unpack_from('<BBH', b, o)
            s = o
            o += 4
            p = np.frombuffer(b, '<i2', n * 2, o).reshape(-1, 2) * U + (self.cx, self.cz)
            o += n * 4
            y = None
            if k & 128:
                y = np.frombuffer(b, '<i2', n, o) * .1
                o += n * 2 + (2 if n % 2 else 0)
            if (k & 127) in (RAIL, LIGHT):
                self.rail.append((k & 127, e, p, y))
            else:
                self.keep.append(b[s:o])
        self.piers = [b[o + 12 * i:o + 12 * i + 12] for i in range(npier)]
        self.rest = b[o + 12 * npier:]
        self.lines, self.new_piers = [], []


tiles = {k: Tile(k) for k in MAN['tiles']}

# ---- 原始圖資：接成連續軌道 ----
seg = []
planned = 0.0
for r in pq.read_table(SEG, filters=[('subtype', '=', 'rail')]).to_pylist():
    flags = r['rail_flags'] or []
    if any(set(f['values'] or []) & DROP and not f['between'] for f in flags) or r['class'] is None:
        continue
    c = shapely.get_coordinates(shapely.from_wkb(r['geometry']))
    p = project(c)
    if r['class'] in PLANNED:
        planned += np.hypot(*np.diff(p, axis=0).T).sum() / 1000
        continue
    seg.append({'ends': (tuple(c[0]), tuple(c[-1])), 'p': p, 'c': r['class'], 'n': (r['names'] or {}).get('primary') or ''})
print('線段', len(seg), '規劃中路線（不收錄）km', round(planned, 1))

node = collections.defaultdict(list)
for i, s in enumerate(seg):
    node[s['ends'][0]].append(2 * i)
    node[s['ends'][1]].append(2 * i + 1)


def heading(i):
    p = seg[i // 2]['p']
    p = p if i % 2 == 0 else p[::-1]
    d = np.r_[0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]
    t = min(d[-1], 20)
    v = np.array([np.interp(t, d, p[:, 0]), np.interp(t, d, p[:, 1])]) - p[0]
    return v / (np.hypot(*v) or 1)


def family(c, n=''):
    return 'm' if c in METRO else 'n' if c == 'narrow_gauge' else 'h' if '高速鐵路' in n else 's'


def train_of(f, name):
    """行駛的車型代碼（src/scene/rail/trainSchedule.ts 的 ROUTE_TRAINS）"""
    if f == 'm':
        return 't' if '輕軌' in name else 'l' if any(k in name for k in MEDIUM) else 'm'
    return 'd' if any(k in name for k in DIESEL) else f


link = {}
for ends in node.values():
    if len(ends) < 2:
        continue
    H = [heading(i) for i in ends]
    cand = []
    for a in range(len(ends)):
        for b in range(a + 1, len(ends)):
            A, B = seg[ends[a] // 2], seg[ends[b] // 2]
            if A is B or family(A['c']) != family(B['c']):
                continue
            cs = -float(H[a] @ H[b])
            if cs > .9:
                cand.append((cs + .01 * (A['n'] == B['n'] != ''), ends[a], ends[b]))
    for _, a, b in sorted(cand, reverse=True):
        if a not in link and b not in link:
            link[a], link[b] = b, a
chains, done = [], set()
for i in range(len(seg)):
    if i in done:
        continue
    e, seen = 2 * i, {i}
    while e in link and link[e] // 2 not in seen:
        o = link[e]
        seen.add(o // 2)
        e = o ^ 1
    seq, vis = [], set()
    while e is not None and e // 2 not in vis:
        vis.add(e // 2)
        seq.append((e // 2, e % 2 == 1))
        e = link.get(e ^ 1)
    done |= vis
    chains.append(seq)

# ---- 沿軌道每 5 m 取樣，由分塊的線查出是否鋪設、是否為橋與橋面高度 ----
SP, SA = [], []
ground_ends = []
for t in tiles.values():
    for k, e, p, y in t.rail:
        d = np.r_[0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]
        s = np.arange(0, d[-1] + .01, 1.5)
        j = np.clip(np.searchsorted(d, s, 'right') - 1, 0, len(d) - 2)
        SP.append(np.column_stack((np.interp(s, d, p[:, 0]), np.interp(s, d, p[:, 1]))))
        SA.append(np.column_stack((unit(p[j + 1] - p[j]), np.full(len(s), y is not None), np.zeros(len(s)) if y is None else np.interp(s, d, y))))
        ground_ends += [p[i] for i, bit in ((0, 1), (-1, 2)) if e & bit]
SP, SA = np.vstack(SP), np.vstack(SA)
near_line, near_end = cKDTree(SP), cKDTree(np.array(ground_ends))
tracks = []
for seq in chains:
    p = np.vstack([seg[i]['p'][::-1] if b else seg[i]['p'] for i, b in seq])
    p = p[np.r_[True, np.hypot(*np.diff(p, axis=0).T) > 1e-3]]
    if len(p) < 2:
        continue
    d = np.r_[0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]
    n = max(2, int(round(d[-1] / STEP)) + 1)
    s = np.linspace(0, d[-1], n)
    q = np.column_stack((np.interp(s, d, p[:, 0]), np.interp(s, d, p[:, 1])))
    v = unit(np.gradient(q, axis=0))
    dd, jj = near_line.query(q, k=12, distance_upper_bound=2.6)
    ok = np.isfinite(dd)
    jj = np.where(ok, jj, 0)
    cost = np.where(ok & (np.abs((SA[jj][:, :, :2] * v[:, None]).sum(2)) > .9), dd, 9)
    J = jj[np.arange(n), cost.argmin(1)]
    vis = fill(cost.min(1) < 9, 2, 2)
    size = [np.hypot(*np.diff(seg[i]['p'], axis=0).T).sum() for i, _ in seq]
    which = np.clip(np.searchsorted(np.cumsum([0, *size]), s, 'right') - 1, 0, len(seq) - 1)
    names = collections.Counter()
    for (i, _), l in zip(seq, size):
        names[seg[i]['n']] += l
    br = vis & (SA[J, 2] > 0)
    tracks.append({'q': q, 'v': v, 'vis': vis, 'br': br, 'y': np.where(br, SA[J, 3], np.nan), 'names': np.array([seg[i]['n'] for i, _ in seq], dtype=object)[which], 'f': family(seg[seq[0][0]]['c'], max(names, key=names.get)), 'len': d[-1]})
tracks.sort(key=lambda t: -t['len'])
off = np.cumsum([0] + [len(t['q']) for t in tracks])
Q, V = np.vstack([t['q'] for t in tracks]), np.vstack([t['v'] for t in tracks])
VIS = np.concatenate([t['vis'] for t in tracks])
TID = np.repeat(np.arange(len(tracks)), np.diff(off))
FAM = np.repeat([ord(t['f']) for t in tracks], np.diff(off))
names = np.concatenate([t['names'] for t in tracks])
blank = np.flatnonzero(names == '')
named = np.flatnonzero(names != '')
d, j = cKDTree(Q[named]).query(Q[blank], distance_upper_bound=120)
names[blank[np.isfinite(d)]] = names[named[j[np.isfinite(d)]]]
wired = ~np.isin(names, NOT_WIRED)
print('軌道', len(tracks), '取樣點', len(Q), '鋪設 km', round(VIS.sum() * STEP / 1000, 1))

# ---- 雙線配對 ----
tree = cKDTree(Q)
free = np.ones(len(Q), bool)
center = Q.copy()                       # 路基中心線
offset = np.zeros(len(Q))               # 軌道在中心線右側（沿自己的取樣方向）的距離
role = np.zeros(len(Q), np.int8)        # 0 單線、1 雙線的主線（輸出）、2 雙線的另一條（併入主線）、3／4 分開行駛的主、副線
mate = np.full(len(Q), -1)              # 副線對應的主線取樣點
rank = TID.copy()
anchor = np.zeros(len(Q), bool)
Y = np.concatenate([t['y'] for t in tracks])
for i, t in enumerate(tracks):
    a, b = off[i], off[i + 1]
    if b - a < 16:
        continue
    me = np.arange(a, b)
    dd, jj = tree.query(Q[me], k=24, distance_upper_bound=PAIR_M)
    ok = np.isfinite(dd)
    jj = np.where(ok, jj, 0)
    w = Q[jj] - Q[me][:, None]
    lat = V[me][:, None, 0] * w[:, :, 1] - V[me][:, None, 1] * w[:, :, 0]
    ok &= (TID[jj] != i) & free[jj] & VIS[jj] & (FAM[jj] == FAM[a]) & (np.abs((V[jj] * V[me][:, None]).sum(2)) > .96) & (np.abs((w * V[me][:, None]).sum(2)) < 4) & (np.abs(lat) > .4)
    open_ = free[me] & VIS[me]
    # 涵蓋較長且間距較小者優先
    score = collections.Counter()
    for x, y in zip(TID[jj][ok], np.abs(lat)[ok]):
        score[x] += 1 / (1 + max(0, y - 2.5))
    for other, _ in score.most_common():
        hit = ok & (TID[jj] == other)
        has = hit.any(1) & open_
        if has.sum() < 16:
            continue
        pick = np.where(hit, np.abs(lat), 99).argmin(1)
        l0 = np.where(has, lat[np.arange(b - a), pick], np.nan)
        j0 = np.where(has, jj[np.arange(b - a), pick], -1)
        for sg in (1, -1):
            m = fill(has & (l0 * sg > 0), 10, 16) & open_
            for u, w_ in runs(fill(m, 0, 16)):
                x = np.arange(u, w_)
                good = np.isfinite(l0[x]) & (l0[x] * sg > 0)
                if good.sum() < 8:
                    continue
                gap = gaussian_filter1d(np.interp(x, x[good], np.abs(l0[x][good])), 5, mode='nearest')
                js = np.round(np.interp(x, x[good], j0[x][good])).astype(int)
                n_ = np.column_stack((-V[a + x][:, 1], V[a + x][:, 0])) * sg      # 指向另一條軌道
                base = OFFSET[t['f']]
                wide = fill(gap > SPLIT_M, 10, 12)
                o = np.where(wide, base + np.maximum(0, .9 * gap - 2.7), base)
                o = np.maximum(gaussian_filter1d(o, 4, mode='nearest'), base)
                wide = o > base + .35
                c = Q[a + x] + n_ * (gap / 2)[:, None]
                c = np.where(np.minimum(x - u, w_ - 1 - x)[:, None] > 3, gaussian_filter1d(c, 4, axis=0, mode='nearest'), c)
                center[a + x] = c
                offset[a + x] = -sg * o
                role[a + x] = np.where(wide, 3, 1)
                lo, hi = js.min(), js.max() + 1
                js2 = np.arange(lo, hi)
                back = np.interp(js2, *(lambda k: (js[k], (a + x)[k]))(np.argsort(js, kind='stable')))
                own = np.round(back).astype(int)
                role[js2] = np.where(role[own] == 3, 4, 2)
                mate[js2] = own
                same = np.sign((V[js2] * V[own]).sum(1))
                center[js2] = center[own]
                offset[js2] = -offset[own] * same
                free[js2] = False
                free[a + x] = False
                open_[x] = False
                anchor[a + x] = True
                both = np.isfinite(Y[a + x]) & np.isfinite(Y[js])
                Y[(a + x)[both]] = (Y[(a + x)[both]] + Y[js[both]]) / 2
km = lambda m: round(float(m.sum()) * STEP / 1000, 1)
print('雙線 km', km(role == 1), '分開行駛', km(role == 3), '單線', km((role == 0) & VIS))

# ---- 其他軌道向外展開：以較長軌道的雙線中心為準 ----
shift = np.zeros_like(Q)
anchors = np.flatnonzero(anchor)
at = cKDTree(center[anchors])
move = np.flatnonzero(((role == 0) | (role == 1) | (role == 3)) & VIS)
dd, jj = at.query(center[move], k=30, distance_upper_bound=24)
ok = np.isfinite(dd)
aj = anchors[np.where(ok, jj, 0)]
ok &= (TID[aj] < TID[move][:, None]) & (np.abs((V[aj] * V[move][:, None]).sum(2)) > .9)
# 同一處有多條可用時取最長的一條，才會整組一致
key = np.where(ok, TID[aj] * 100.0 + dd * 1.0, np.inf)
best = key.argmin(1)
has = np.isfinite(key.min(1))
row = np.arange(len(move))
aa = aj[row, best]
w = center[move] - center[aa]
lat = V[aa][:, 0] * w[:, 1] - V[aa][:, 1] * w[:, 0]
D = np.abs(lat)
amt = np.where(D <= 10, SPREAD * D, SPREAD * 10 * (1 - np.clip((D - 10) / 14, 0, 1) ** 2 * (3 - 2 * np.clip((D - 10) / 14, 0, 1))))
nv = np.column_stack((-V[aa][:, 1], V[aa][:, 0]))
shift[move] = np.where(has[:, None], nv * (np.sign(lat) * amt)[:, None], 0)
for i in range(len(tracks)):
    a, b = off[i], off[i + 1]
    if b - a > 8:
        shift[a:b] = gaussian_filter1d(shift[a:b], 5, axis=0, mode='nearest')
partner = mate >= 0
shift[partner] = shift[mate[partner]]
center += shift
VC = np.vstack([unit(np.gradient(center[a:b], axis=0)) if b - a > 1 else V[a:b] for a, b in zip(off[:-1], off[1:])])
same = np.sign((VC * V).sum(1))
VC *= np.where(same == 0, 1, same)[:, None]
real = center + np.column_stack((-VC[:, 1], VC[:, 0])) * offset[:, None]      # 軌道的實際位置

# 雙線併成單線處：單線的開頭約 60 m 由雙線中自己那一側漸漸移到原位置，軌道與列車才不會橫向跳開
MERGE = 12
for a, b in zip(off[:-1], off[1:]):
    for u, w_ in runs(role[a:b] == 0):
        n = min(MERGE, w_ - u)
        k = np.arange(n)
        ease = .5 + .5 * np.cos(np.pi * k / n)
        shift = np.zeros(w_ - u)
        if u > 0:
            shift[:n] += offset[a + u - 1] * ease
        if w_ < b - a:
            shift[::-1][:n] += offset[a + w_] * ease
        x = np.arange(a + u, a + w_)
        real[x] += np.column_stack((-VC[x, 1], VC[x, 0])) * shift[:, None]

# ---- 仍太近的軌道不收錄（由長到短），併入處留一小段作為道岔 ----
shown = VIS.copy()
other = center - np.column_stack((-VC[:, 1], VC[:, 0])) * offset[:, None]     # 雙線中的另一條


class Accepted:
    """已收錄軌道的取樣點：大樹加上最近新增的小樹"""

    def __init__(self):
        self.big, self.new, self.trees = [], [], []

    def add(self, p, v):
        self.new.append((p, v))
        if sum(len(q) for q, _ in self.new) > 6000:
            self.big += self.new
            self.new = []
        self.trees = [self.trees[0] if self.trees and self.new else self.tree(self.big), self.tree(self.new)]

    @staticmethod
    def tree(items):
        if not items:
            return None
        p, v = np.vstack([q for q, _ in items]), np.vstack([w for _, w in items])
        return cKDTree(p), v

    def close(self, p, v):
        hit = np.zeros(len(p), bool)
        for t in self.trees:
            if t is not None:
                dd, jj = t[0].query(p, k=6, distance_upper_bound=MIN_GAP_M)
                ok = np.isfinite(dd)
                hit |= (ok & (np.abs((t[1][np.where(ok, jj, 0)] * v[:, None]).sum(2)) > .9)).any(1)
        return hit


accepted = Accepted()
for i, t in enumerate(tracks):
    a, b = off[i], off[i + 1]
    mine = VIS[a:b] & np.isin(role[a:b], (0, 1, 3))
    own = np.flatnonzero(mine) + a
    two = role[own] > 0
    if len(own) and accepted.trees:
        close = np.zeros(b - a, bool)
        hit = accepted.close(real[own], VC[own])
        if two.any():
            hit[two] |= accepted.close(other[own[two]], VC[own[two]])
        close[own - a] = hit
        close = fill(close, 6, 1)
        far = mine & ~close
        for u, w_ in runs(close):
            left = u > 0 and far[max(0, u - 12):u].sum() >= 10
            right = w_ < b - a and far[w_:w_ + 12].sum() >= 10
            lo, hi = u + (TURNOUT if left else 0), w_ - (TURNOUT if right else 0)
            if lo < hi:
                shown[a + lo:a + hi] = False
    # 太短的零星段
    for u, w_ in runs(shown[a:b] & mine):
        linked = (u > 0 and shown[a + u - 1]) or (w_ < b - a and shown[a + w_])
        if w_ - u < (4 if linked else 12):
            shown[a + u:a + w_] = False
    m = np.flatnonzero(shown[a:b] & mine) + a
    if len(m):
        accepted.add(real[m], VC[m])
        m = m[role[m] > 0]
        if len(m):
            accepted.add(other[m], VC[m])
shown[partner] &= shown[mate[partner]]
print('收錄 km（以軌道計）', km(shown), '不收錄', km(VIS & ~shown))

# ---- 輸出線 ----


def simplify(p, y, tol=.4, tol_y=.12):
    keep = np.zeros(len(p), bool)
    keep[[0, -1]] = True
    stack = [(0, len(p) - 1)]
    while stack:
        a, b = stack.pop()
        if b - a < 2:
            continue
        v = p[b] - p[a]
        q = p[a + 1:b] - p[a]
        n2 = v @ v
        f = np.clip(q @ v / n2, 0, 1) if n2 > 0 else np.zeros(len(q))
        e = np.hypot(*(q - f[:, None] * v).T) / tol
        if y is not None:
            e = np.maximum(e, np.abs(y[a + 1:b] - y[a] - f * (y[b] - y[a])) / tol_y)
        k = int(e.argmax())
        if e[k] > 1:
            keep[a + 1 + k] = True
            stack += [(a, a + 1 + k), (a + 1 + k, b)]
    return np.flatnonzero(keep)


def kind_of(i, r):
    f = chr(FAM[i])
    if f == 'h':
        return HSR2 if r == 1 else HSR1
    if f == 'm':
        return LIGHT2 if r == 1 else LIGHT
    if f == 'n':
        return PLAIN2 if r == 1 else RAIL
    return (RAIL2 if wired[i] else PLAIN2) if r == 1 else (WIRED if wired[i] else RAIL)


def key_at(x, z):
    return f'{int(math.floor((x - OX) / TS))}_{int(math.floor((z - OZ) / TS))}'


where = np.full(len(Q), -1)             # 每個主線取樣點屬於哪一條輸出線
emitted = []                            # (分塊, 線編號, 長度, 第一個取樣點, 取樣點數)
pair = np.isin(role, (1, 3))
total = collections.Counter()
for i, t in enumerate(tracks):
    a, b = off[i], off[i + 1]
    out = shown[a:b] & (role[a:b] != 2)
    br = fill(t['br'], 3, 3)
    kinds = np.array([kind_of(x, 1 if role[x] == 1 else 0) for x in range(a, b)])
    # 電氣化與否以多數決，避免站內反覆切換
    pos = np.where((role[a:b] == 1)[:, None], center[a:b], real[a:b])
    y = Y[a:b].copy()
    for u, w_ in runs(br):
        g = np.isfinite(y[u:w_])
        if not g.any():
            br[u:w_] = False
            continue
        yy = np.interp(np.arange(u, w_), np.flatnonzero(g) + u, y[u:w_][g])
        sm = gaussian_filter1d(yy, 3, mode='nearest')
        edge = np.minimum(np.arange(w_ - u), np.arange(w_ - u)[::-1])
        y[u:w_] = np.where(edge < 6, yy + (sm - yy) * edge / 6, sm)
    keys = np.array([key_at(*p) for p in pos], dtype=object)
    for u, w_ in runs(out):
        # 由雙線分出的單線：往回多取一點，與雙線的端點相接
        if u > 0 and shown[a + u - 1] and role[a + u - 1] == 2:
            u -= 1
        if w_ < b - a and shown[a + w_] and role[a + w_] == 2:
            w_ += 1
        cut = [u]
        for x in range(u + 1, w_):
            if kinds[x] != kinds[x - 1] or br[x] != br[x - 1] or keys[x] != keys[x - 1]:
                cut.append(x)
        cut.append(w_)
        for ci, (c0, c1) in enumerate(zip(cut[:-1], cut[1:])):
            # 與下一段共用端點（種類不同而位置跳開時各自結束）
            e1 = c1
            if c1 < w_ and np.hypot(*(pos[c1] - pos[c1 - 1])) < STEP * 1.6:
                e1 = c1 + 1
            if e1 - c0 < 2 or keys[c0] not in tiles:
                continue
            x = np.arange(c0, e1)
            # 端點依本段的位置（雙線為中心線、單線為軌道），單線才會對準雙線中的那一條軌道
            P = (center if role[a + c0] == 1 else real)[a + c0:a + e1]
            yy = None
            if br[c0]:
                yy = y[x].copy()
                bad = ~np.isfinite(yy)
                if bad.any():
                    yy[bad] = np.interp(x[bad], x[~bad], yy[~bad])
            keep = simplify(P, yy)
            ends = 0
            if yy is not None:
                for bit, k in ((1, 0), (2, -1)):
                    if near_end.query(P[k], distance_upper_bound=14)[0] < 14 and not (br[x[k] - 1] if k == 0 and x[0] > 0 else br[x[-1] + 1] if k == -1 and x[-1] + 1 < len(br) else False):
                        ends |= bit
            T = tiles[keys[c0]]
            where[a + c0:a + c1] = len(emitted)
            emitted.append((keys[c0], len(T.keep) + len(T.lines), float(np.hypot(*np.diff(P[keep], axis=0).T).sum()), a + c0, e1 - c0))
            T.lines.append((int(kinds[c0]), ends, P[keep], None if yy is None else yy[keep]))
            total[(int(kinds[c0]), bool(br[c0]))] += emitted[-1][2] / 1000
print('輸出線', len(emitted), {f'{k}{"橋" if b else ""}': round(v, 1) for (k, b), v in sorted(total.items())})

# ---- 橋墩：沿用原位置，隨中心線平移；雙線只留主線的 ----
vis_idx = np.flatnonzero(VIS & np.concatenate([t['br'] for t in tracks]))
pt = cKDTree(Q[vis_idx])
n_old = n_new = 0
for T in tiles.values():
    for raw in T.piers:
        x, z, dx, dz, yy, k, _, _ = struct.unpack('<hhbbhBBH', raw)
        if k not in (RAIL, LIGHT):
            T.new_piers.append(raw)
            continue
        n_old += 1
        p = np.array([T.cx + x * U, T.cz + z * U])
        dd, jj = pt.query(p, k=6, distance_upper_bound=3)
        jj = [vis_idx[j] for d, j in zip(dd, jj) if np.isfinite(d) and abs(V[vis_idx[j]] @ (dx / 127, dz / 127)) > .9]
        if not jj or role[jj[0]] == 2 or where[jj[0]] < 0:
            continue
        j = jj[0]
        q = (center[j] if role[j] == 1 else real[j]) + V[j] * ((p - Q[j]) @ V[j])
        if key_at(*q) != T.key:
            q = p
        h = Y[j] if np.isfinite(Y[j]) else yy * .1
        T.new_piers.append(struct.pack('<hhbbhBBH', int(round((q[0] - T.cx) / U)), int(round((q[1] - T.cz) / U)), int(round(VC[j][0] * 127)), int(round(VC[j][1] * 127)), int(round(h * 10)), kind_of(j, int(role[j] == 1)), 0, 0))
        n_new += 1
print('鐵路橋墩', n_old, '→', n_new)

# ---- 寫出分塊 ----
if os.path.isdir(DST):
    for f in glob.glob(os.path.join(DST, '*')):
        os.remove(f)
os.makedirs(DST, exist_ok=True)
for T in tiles.values():
    n = len(T.keep) + len(T.lines)
    buf = [b'RD02', struct.pack('<III', n, T.npoly, len(T.new_piers)), *T.keep]
    for k, e, p, y in T.lines:
        c = np.clip(np.round((p - (T.cx, T.cz)) / U), -32768, 32767).astype('<i2')
        buf.append(struct.pack('<BBH', k | (128 if y is not None else 0), e, len(c)))
        buf.append(c.tobytes())
        if y is not None:
            buf.append(np.round(y * 10).astype('<i2').tobytes())
            if len(c) % 2:
                buf.append(b'\0\0')
    buf += T.new_piers
    buf.append(T.rest)
    open(os.path.join(DST, f'r_{T.key}.bin'), 'wb').write(b''.join(buf))
MAN['version'] = 3
json.dump(MAN, open(os.path.join(DST, 'manifest.json'), 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))

# ---- 列車路線 ----
stops = collections.defaultdict(list)
for r in pq.read_table(INFRA, columns=['class', 'geometry', 'source_tags'], filters=[('class', 'in', ['railway_station', 'subway_station'])]).to_pylist():
    g = shapely.from_wkb(r['geometry']).centroid
    f = 'm' if r['class'] == 'subway_station' else 'h' if '高速鐵路' in dict(r['source_tags'] or []).get('operator', '') else 's'
    stops[f].append(project(np.array([[g.x, g.y]]))[0])
RID, RS = np.full(len(Q), -1), np.full(len(Q), np.nan)     # 取樣點所屬的列車路線與里程
LEAST_KM = {'h': 20, 's': 5, 'm': 3}    # 太短的軌道（支線、調車線）不行駛列車
tile_id = {k: i for i, k in enumerate(MAN['tiles'])}
routes = []
for i, t in enumerate(tracks):
    a, b = off[i], off[i + 1]
    run = shown[a:b]
    if run.sum() * STEP / 1000 < LEAST_KM.get(t['f'], 1e9):
        continue
    idx = np.arange(a, b)
    # 併入雙線的一側借用主線那條的線；分開行駛的兩條單線各用自己的
    own = np.where((where[idx] < 0) & (mate[idx] >= 0), mate[idx], idx)
    line = np.where(run, where[own], -1)
    # 靠左行駛＝對向軌道在右側；offset 為軌道在中心線右側的距離，為負時中心線在右側
    o = offset[idx][role[idx] > 0]
    left = t['f'] in 'hs'
    back = len(o) > 0 and (np.sign(o).sum() > 0) == left
    legs, gap, s = [], 0.0, 0.0
    S = np.zeros(len(idx))
    order = np.arange(len(idx))[::-1 if back else 1]
    groups = np.split(order, np.flatnonzero(np.diff(line[order])) + 1)

    def joined(p, q):
        """相鄰兩組的線在同一條主線上首尾相接（共用端點）"""
        if line[p[0]] < 0 or line[q[0]] < 0 or abs(int(own[p[-1]]) - int(own[q[0]])) > 6:
            return False
        (_, _, _, f1, n1), (_, _, _, f2, n2) = emitted[line[p[0]]], emitted[line[q[0]]]
        return f1 + n1 - 1 == f2 or f2 + n2 - 1 == f1

    for gi, grp in enumerate(groups):
        l = line[grp[0]]
        if l < 0:
            S[grp] = s + gap + STEP * np.arange(len(grp))
            gap += STEP * len(grp)
            continue
        key, li, ln, first, cnt = emitted[l]
        e = (own[grp] - first).astype(float)
        rev = e[0] > e[-1] if len(grp) > 1 else (V[idx[grp[0]]] @ V[own[grp[0]]]) * (-1 if back else 1) < 0
        e = cnt - 1 - e if rev else e
        # 每個取樣點涵蓋前後各半步；與前後的線首尾相接時延伸到端點
        from_prev = gi > 0 and joined(groups[gi - 1], grp)
        to_next = gi + 1 < len(groups) and joined(grp, groups[gi + 1])
        lo = 0.0 if from_prev else max(0.0, e[0] - .5)
        hi = cnt - 1.0 if to_next else min(cnt - 1.0, e[-1] + .5)
        unit_m = ln / (cnt - 1)
        gap += 0.0 if from_prev else (.5 - (e[0] - lo)) * STEP
        two = role[own[grp[0]]] == 1
        # 軌道在行進方向的哪一側：由自己的取樣方向換算
        side = 0 if not two else int(np.sign(offset[idx[grp[0]]])) * (-1 if back else 1)
        legs.append([tile_id[key], li, int(rev) + 2 * (side + 1), round((hi - lo) * unit_m * 10), round(gap * 10), round(lo * unit_m * 10)])
        s += gap
        S[grp] = s + np.clip(e - lo, 0, hi - lo) * unit_m
        s += (hi - lo) * unit_m
        gap = 0.0 if to_next else (.5 - (hi - e[-1])) * STEP
    s += gap
    near = cKDTree(real[a:b])
    RID[a:b], RS[a:b] = len(routes), np.where(run, S, np.nan)
    st = []
    for p in stops[t['f']]:
        d, x = near.query(p)
        if d < (60 if t['f'] == 'h' else 40) and run[x]:
            st.append(min(S[x], s))
    st = sorted(st)
    st = [int(v) for k, v in enumerate(st) if k == 0 or v - st[k - 1] > 250]
    routes.append({'t': train_of(t['f'], collections.Counter(t['names']).most_common(1)[0][0]), 'len': round(s, 1), 'legs': [v for leg in legs for v in leg], 'stops': st})
    print(t['f'], collections.Counter(t['names']).most_common(1)[0][0], round(s / 1000, 1), 'km，鋪設', round(run.sum() * STEP / 1000, 1), '線', len(legs), '停靠', len(st), '反向' if back else '')
json.dump({'version': 1, 'tiles': MAN['tiles'], 'routes': routes, 'source': MAN['source'], 'license': MAN['license']}, open(os.path.join(DST, 'trains.json'), 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
print('路線', len(routes), 'trains.json KiB', round(os.path.getsize(os.path.join(DST, 'trains.json')) / 1024, 1))
if len(sys.argv) > 5:
    br = np.concatenate([t['br'] for t in tracks])
    np.savez_compressed(sys.argv[5], q=Q, v=V, real=real, vc=VC, shown=shown, tid=TID, fam=FAM, bridge=br, y=Y, route=RID, s=RS, name=names.astype(str), wired=wired)
