# 機場套件 v02（松山、花蓮共用）：航廈大／小、空橋、塔台、棚廠（高精細版）
# 用法：blender -b --factory-startup -P build_airport_kit.py -- <out_blend> <out_glb> <tex_dir>
#       或 python3 build_airport_kit.py <out_blend> <out_glb> <tex_dir>（pip 安裝 bpy 模組）
# 座標：Blender +Z 上；各元件原點在地面中心；航廈與空橋的「空側」（停機坪側）朝 -X；1 單位 = 1 m
#
# 對外介面（與 v01 相同，遊戲端 src/scene/secondaryAirports.ts 不需修改）：
#   APT_Terminal_L（長 300 m，松山）、APT_Terminal_S（長 160 m，花蓮）、APT_JetBridge、APT_Tower、APT_Hangar
#   航廈深 60 m（x = -30..30）；空橋旋轉台在航廈本地 x = -31，向 -X 伸出約 31 m；
#   空橋位置由遊戲端依航廈長度等分（L：6 座、S：3 座），本檔在相同位置做登機門接口。
#   夜間窗光：帶 emissiveMap 的材質（M_APT_Glass）由遊戲端依時段開關。
# 外觀為通用現代航廈，非特定機場的實測配置；各尺寸為推估值（需驗證）。機場專屬配置留待第二輪。
import bpy, bmesh, math, sys, os, json
import numpy as np
from mathutils import Vector, Matrix

OUT_BLEND, OUT_GLB, TEX = sys.argv[-3], sys.argv[-2], sys.argv[-1]
os.makedirs(TEX, exist_ok=True)
for o in list(bpy.data.objects): bpy.data.objects.remove(o)
for c in list(bpy.data.collections): bpy.data.collections.remove(c)
for m in list(bpy.data.materials): bpy.data.materials.remove(m)
for im in list(bpy.data.images): bpy.data.images.remove(im)
col = bpy.data.collections.new('AirportKit'); bpy.context.scene.collection.children.link(col)
rep = {}
rng = np.random.default_rng(2026)

# ---------------------------------------------------------------------------
# 貼圖（numpy 直接輸出烘焙結果；陣列列 0 = UV v=0）
# ---------------------------------------------------------------------------
def save(name, arr, noncolor=False):
    h, w = arr.shape[:2]
    if arr.shape[2] == 3: arr = np.concatenate([arr, np.ones((h, w, 1), np.float32)], axis=2)
    im = bpy.data.images.new(name, w, h, alpha=False)
    if noncolor: im.colorspace_settings.name = 'Non-Color'
    im.pixels.foreach_set(np.ascontiguousarray(np.clip(arr, 0, 1), dtype=np.float32).ravel())
    im.filepath_raw = os.path.join(TEX, name + '.png'); im.file_format = 'PNG'; im.save()
    im.filepath = '//' + os.path.relpath(os.path.join(TEX, name + '.png'), os.path.dirname(os.path.abspath(OUT_BLEND)))
    return im

def normal_from_height(hgt, strength):
    dy, dx = np.gradient(hgt)
    n = np.dstack([-dx * strength, -dy * strength, np.ones_like(hgt)])
    n /= np.linalg.norm(n, axis=2, keepdims=True)
    return (n * 0.5 + 0.5).astype(np.float32)

def grid(R, su, sv):
    c = (np.arange(R) + 0.5) / R
    U, V = np.meshgrid(c * su, c * sv); return U, V

GU, GV = 12.0, 9.0                                   # 帷幕一格：4 跨（3 m）× 2 層（4.5 m）
def glass_maps(R=512):
    U, V = grid(R, GU, GV)
    fu = (U % 3.0) / 3.0; fz = (V % 4.5) / 4.5
    bi = (U // 3.0).astype(int); fi = (V // 4.5).astype(int)
    mull = (fu < 0.03) | (fu > 0.97)
    tran = (fz < 0.05) | (np.abs(fz - 0.55) < 0.015)
    pr = rng.random((2, 4))[fi, bi]
    col = np.zeros((R, R, 3), np.float32)
    grad = 0.8 + 0.35 * fz
    col[:] = np.array([0.24, 0.36, 0.44], np.float32) * (grad * (0.92 + 0.16 * pr))[..., None]
    col[tran] = [0.58, 0.61, 0.64]; col[mull] = [0.62, 0.65, 0.68]
    hgt = np.zeros((R, R), np.float32); hgt[tran] = 0.6; hgt[mull] = 1.0
    orm = np.zeros((R, R, 3), np.float32)
    orm[..., 0] = 1.0; orm[..., 1] = np.where(mull | tran, 0.35, 0.06); orm[..., 2] = np.where(mull | tran, 0.85, 0.5)
    emi = np.zeros((R, R, 3), np.float32)
    lit = rng.random((2, 4)) < 0.85
    emi[lit[fi, bi] & ~mull & ~tran] = [1.0, 0.88, 0.66]
    return col, orm, normal_from_height(hgt, 3.0), emi

def metal_maps(R=512):
    """立邊鎖縫金屬屋面：0.5 m 一條肋，一格 8 m"""
    U, V = grid(R, 8.0, 8.0)
    rib = np.exp(-((U % 0.5) - 0.25) ** 2 / 0.0006)
    noise = rng.random((R, R)).astype(np.float32) * 0.03
    col = np.zeros((R, R, 3), np.float32); col[:] = [0.74, 0.76, 0.78]; col += (noise - 0.015)[..., None]
    col *= (0.95 + 0.08 * rib)[..., None]
    return col, normal_from_height(rib.astype(np.float32), 6.0)

def concrete_maps(R=512):
    """清水模／石材外牆：1.2 × 0.6 m 模板分割，一格 6 m"""
    U, V = grid(R, 6.0, 6.0)
    n = rng.random((R // 8, R // 8)).astype(np.float32)
    n = np.kron(n, np.ones((8, 8), np.float32)) * 0.04 + rng.random((R, R)).astype(np.float32) * 0.03
    col = np.zeros((R, R, 3), np.float32); col[:] = [0.78, 0.77, 0.74]; col += n[..., None] - 0.035
    joint = ((U % 1.2) < 0.02) | ((V % 0.6) < 0.015)
    col[joint] *= 0.8
    tie = (np.abs((U % 0.6) - 0.3) < 0.025) & (np.abs((V % 0.6) - 0.3) < 0.025)
    col[tie] *= 0.75
    hgt = np.where(joint, -1.0, 0.0).astype(np.float32)
    return col, normal_from_height(hgt, 1.5)

def bridge_maps(R=256):
    """空橋鋁板外殼：橫向 0.15 m 浪板，一格 4 m"""
    U, V = grid(R, 4.0, 4.0)
    cor = 0.5 + 0.5 * np.sin(V / 0.15 * 2 * math.pi)
    col = np.zeros((R, R, 3), np.float32); col[:] = [0.80, 0.81, 0.82]; col *= (0.94 + 0.06 * cor)[..., None]
    return col, normal_from_height(cor.astype(np.float32), 1.2)

gc, go, gn, ge = glass_maps(); mc, mn = metal_maps(); cc, cn = concrete_maps(); bc, bn = bridge_maps()
I = {'gc': save('T_APT_Glass_BaseColor', gc), 'go': save('T_APT_Glass_ORM', go, True), 'gn': save('T_APT_Glass_Normal', gn, True),
     'ge': save('T_APT_Glass_Emission', ge), 'mc': save('T_APT_Roof_BaseColor', mc), 'mn': save('T_APT_Roof_Normal', mn, True),
     'cc': save('T_APT_Concrete_BaseColor', cc), 'cn': save('T_APT_Concrete_Normal', cn, True),
     'bc': save('T_APT_Bridge_BaseColor', bc), 'bn': save('T_APT_Bridge_Normal', bn, True)}

def mat(name, rgb=(1, 1, 1), metal=0.0, rough=0.5, base=None, orm=None, nrm=None, emi=None, emit_rgb=None, emit_k=1.0):
    m = bpy.data.materials.new(name); m.use_nodes = True
    nt = m.node_tree; b = nt.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*rgb, 1); b.inputs['Metallic'].default_value = metal; b.inputs['Roughness'].default_value = rough
    def tex(img):
        t = nt.nodes.new('ShaderNodeTexImage'); t.image = img; return t
    if base: nt.links.new(tex(base).outputs['Color'], b.inputs['Base Color'])
    if orm:
        sp = nt.nodes.new('ShaderNodeSeparateColor'); nt.links.new(tex(orm).outputs['Color'], sp.inputs['Color'])
        nt.links.new(sp.outputs['Green'], b.inputs['Roughness']); nt.links.new(sp.outputs['Blue'], b.inputs['Metallic'])
    if nrm:
        nm = nt.nodes.new('ShaderNodeNormalMap'); nt.links.new(tex(nrm).outputs['Color'], nm.inputs['Color'])
        nt.links.new(nm.outputs['Normal'], b.inputs['Normal'])
    if emi:
        nt.links.new(tex(emi).outputs['Color'], b.inputs['Emission Color']); b.inputs['Emission Strength'].default_value = 1.0
    if emit_rgb:
        b.inputs['Emission Color'].default_value = (*emit_rgb, 1); b.inputs['Emission Strength'].default_value = emit_k
    return m
MATS = [mat('M_APT_Glass', base=I['gc'], orm=I['go'], nrm=I['gn'], emi=I['ge']),            # 0
        mat('M_APT_Concrete', rough=0.85, base=I['cc'], nrm=I['cn']),                         # 1
        mat('M_APT_Roof', metal=0.7, rough=0.35, base=I['mc'], nrm=I['mn']),                   # 2
        mat('M_APT_Steel', (0.42, 0.45, 0.48), 0.6, 0.45),                                     # 3
        mat('M_APT_Accent', (0.12, 0.33, 0.60), 0.2, 0.45),                                    # 4
        mat('M_APT_Dark', (0.10, 0.11, 0.12), 0.2, 0.6),                                       # 5
        mat('M_APT_Rubber', (0.04, 0.04, 0.04), 0.0, 0.9),                                     # 6
        mat('M_APT_Warning', (0.95, 0.68, 0.08), 0.0, 0.55),                                   # 7
        mat('M_APT_Bridge', metal=0.6, rough=0.4, base=I['bc'], nrm=I['bn']),                  # 8
        mat('M_APT_Beacon', (0.1, 0.9, 0.3), 0.0, 0.4, emit_rgb=(0.1, 1.0, 0.35), emit_k=2.0),  # 9
        mat('M_APT_Obstruction', (1.0, 0.1, 0.05), 0.0, 0.5, emit_rgb=(1.0, 0.08, 0.03), emit_k=3.0)]  # 10
GLASS, CONC, ROOF, STEEL, ACCENT, DARK, RUBBER, WARN, BRIDGE, BEACON, OBST = range(11)
UVS = {GLASS: (GU, GV), CONC: (6.0, 6.0), ROOF: (8.0, 8.0), BRIDGE: (4.0, 4.0)}  # 每材質的世界尺寸 UV 比例

# ---------------------------------------------------------------------------
# 幾何工具：所有零件寫進同一 bmesh；盒狀面依面法線做三向投影 UV（公尺 → 貼圖格）
# ---------------------------------------------------------------------------
class MB:
    def __init__(self):
        self.bm = bmesh.new(); self.uv = self.bm.loops.layers.uv.new('UVMap')
    def tri_uv(self, faces):
        for f in faces:
            su, sv = UVS.get(f.material_index, (4.0, 4.0))
            n = f.normal
            for l in f.loops:
                p = l.vert.co
                if abs(n.z) > 0.7: uv = (p.x / su, p.y / sv)
                elif abs(n.x) > abs(n.y): uv = (p.y / su, p.z / sv)
                else: uv = (p.x / su, p.z / sv)
                l[self.uv].uv = uv
    def box(self, c, s, mi, rotz=0.0, roty=0.0):
        r = bmesh.ops.create_cube(self.bm, size=1.0); vs = r['verts']
        bmesh.ops.transform(self.bm, matrix=Matrix.Translation(c) @ Matrix.Rotation(rotz, 4, 'Z') @ Matrix.Rotation(roty, 4, 'Y') @ Matrix.Diagonal((*s, 1)), verts=vs)
        fs = list({f for v in vs for f in v.link_faces})
        for f in fs: f.material_index = mi; f.normal_update()
        self.tri_uv(fs); return fs
    def cyl(self, c, r1, r2, h, seg, mi, rotx=0.0, roty=0.0, cap=True):
        r = bmesh.ops.create_cone(self.bm, cap_ends=cap, segments=seg, radius1=r1, radius2=r2, depth=h)
        bmesh.ops.transform(self.bm, matrix=Matrix.Translation(c) @ Matrix.Rotation(rotx, 4, 'X') @ Matrix.Rotation(roty, 4, 'Y'), verts=r['verts'])
        fs = list({f for v in r['verts'] for f in v.link_faces})
        for f in fs: f.material_index = mi; f.normal_update()
        self.tri_uv(fs); return fs
    def quad(self, pts, mi):
        f = self.bm.faces.new([self.bm.verts.new(p) for p in pts]); f.material_index = mi; f.normal_update()
        self.tri_uv([f]); return f
    def obj(self, name):
        self.bm.normal_update()
        me = bpy.data.meshes.new(name); self.bm.to_mesh(me); self.bm.free()
        for m in MATS: me.materials.append(m)
        o = bpy.data.objects.new(name, me); col.objects.link(o); prune(o); return o

def prune(o):
    used = sorted({p.material_index for p in o.data.polygons})
    remap = {old: new for new, old in enumerate(used)}
    mats = [o.data.materials[i] for i in used]
    idx = [remap[p.material_index] for p in o.data.polygons]
    o.data.materials.clear()                         # clear() 會把索引歸零，需事後重設
    for m in mats: o.data.materials.append(m)
    o.data.polygons.foreach_set('material_index', idx)

def arch_shell(mb, x0, x1, y0, y1, z0, rise, segs, mi, thick=0.9, axis='y', under=None):
    """沿 axis 方向擠出的拱形殼（上、下、兩端封邊）；x0..x1 為拱的跨度"""
    prof = [(x0 + (x1 - x0) * k / segs, z0 + rise * math.sin(math.pi * k / segs)) for k in range(segs + 1)]
    def V(a, y, z): return mb.bm.verts.new((a, y, z) if axis == 'y' else (y, a, z))
    t0 = [V(a, y0, z) for a, z in prof]; t1 = [V(a, y1, z) for a, z in prof]
    b0 = [V(a, y0, z - thick) for a, z in prof]; b1 = [V(a, y1, z - thick) for a, z in prof]
    fs = []
    flip = axis != 'y'
    def F(vs, m):
        f = mb.bm.faces.new(list(reversed(vs)) if flip else vs); f.material_index = m; f.normal_update(); fs.append(f)
    for k in range(segs):
        F((t0[k], t0[k + 1], t1[k + 1], t1[k]), mi)
        F((b0[k + 1], b0[k], b1[k], b1[k + 1]), under if under is not None else mi)
        F((b0[k], b0[k + 1], t0[k + 1], t0[k]), STEEL)
        F((t1[k], t1[k + 1], b1[k + 1], b1[k]), STEEL)
    F((b0[0], t0[0], t1[0], b1[0]), STEEL); F((t0[-1], b0[-1], b1[-1], t1[-1]), STEEL)
    mb.tri_uv(fs)

# ---------------------------------------------------------------------------
# 航廈：一樓空側作業層、二樓出境大廳帷幕、外露鋼柱、波浪屋頂（含天窗與挑簷）、
#       陸側車道雨遮、登機門接口、屋頂設備與女兒牆
# ---------------------------------------------------------------------------
def terminal(name, L, gates):
    mb = MB(); D = 60.0
    # 一樓（0–7 m）：混凝土量體，空側開口與行李門
    mb.box((0, 0, 3.5), (D, L, 7.0), CONC)
    mb.box((-D / 2 - 0.15, 0, 3.2), (0.3, L - 8, 4.2), GLASS)                 # 空側一樓玻璃帶
    for y in np.arange(-L / 2 + 10, L / 2 - 9, 20):
        mb.box((-D / 2 - 0.25, y, 2.2), (0.3, 6.0, 4.2), DARK)                # 行李／地勤門
        mb.box((-D / 2 - 0.35, y, 4.55), (0.4, 6.6, 0.4), WARN)
    # 二樓（7–19 m）：出境大廳，兩側全高帷幕
    mb.box((1.5, 0, 13.0), (D - 7, L - 4, 12.0), CONC)
    mb.box((-D / 2 + 3.4, 0, 13.0), (0.3, L - 6, 11.6), GLASS)               # 空側帷幕
    mb.box((D / 2 - 0.3, 0, 13.0), (0.3, L - 6, 11.6), GLASS)                # 陸側帷幕
    for sx in (-1, 1):
        mb.box((1.5, sx * (L / 2 - 1.8), 13.0), (D - 10, 0.3, 11.6), GLASS)   # 兩端山牆帷幕（外移避免與量體共面）
    # 外露鋼柱與帷幕直向鰭片（每 9 m）
    for y in np.arange(-L / 2 + 4.5, L / 2 - 4, 9.0):
        mb.box((-D / 2 + 3.0, y, 13.0), (0.6, 0.35, 12.0), STEEL)
        mb.box((D / 2 + 0.15, y, 13.0), (0.6, 0.35, 12.0), STEEL)
    # 波浪屋頂：沿 Y 方向起伏的雙曲拱（拱跨 = 深度 + 兩側挑簷）
    OV = 7.0; z0 = 19.4
    arch_shell(mb, -D / 2 - OV, D / 2 + OV, -L / 2 - 5, L / 2 + 5, z0, 6.0, 18, ROOF, thick=1.1, under=STEEL)
    # 兩端山牆：大廳頂（19 m）至拱頂下緣以高窗封閉
    for yy, up in ((-L / 2 + 1.8, False), (L / 2 - 1.8, True)):
        xa, xb = -D / 2 + 3.4, D / 2 - 0.3; n = 12
        pts = [(xa + (xb - xa) * k / n, yy, z0 - 1.1 + 6.0 * math.sin(math.pi * (xa + (xb - xa) * k / n + D / 2 + OV) / (D + 2 * OV))) for k in range(n + 1)]
        poly = [(xb, yy, 19.0)] + pts[::-1] + [(xa, yy, 19.0)]
        mb.quad(poly[::-1] if up else poly, GLASS)
    # 屋脊天窗帶
    mb.box((0, 0, z0 + 6.25), (6.0, L - 20, 0.5), GLASS)
    # 挑簷下的屋頂桁架（簡化為鋼梁）
    for y in np.arange(-L / 2, L / 2 + 1, 12.0):
        mb.box((-D / 2 - OV / 2, y, z0 + 0.2), (OV, 0.4, 0.6), STEEL)
        mb.box((D / 2 + OV / 2, y, z0 + 0.2), (OV, 0.4, 0.6), STEEL)
    # 屋頂設備（冷卻水塔、空調箱）與檢修走道
    for y in np.arange(-L / 2 + 25, L / 2 - 24, 50.0):
        mb.box((6, y, z0 + 6.6), (9, 7, 2.2), STEEL)
        mb.cyl((6, y - 2, z0 + 8.0), 1.4, 1.4, 0.8, 10, DARK)
        mb.cyl((6, y + 2, z0 + 8.0), 1.4, 1.4, 0.8, 10, DARK)
    # 陸側：出境車道雨遮（長 L-20、外挑 16 m）與柱、入口門斗、識別帶
    mb.box((D / 2 + 9.0, 0, 6.6), (18, L - 20, 0.8), CONC)                    # 出境高架車道橋面
    mb.box((D / 2 + 17.8, 0, 7.5), (0.4, L - 20, 1.0), CONC)                  # 護欄
    for y in np.arange(-L / 2 + 14, L / 2 - 13, 27.0):
        mb.box((D / 2 + 9.0, y, 3.1), (2.0, 2.0, 6.2), CONC)                  # 橋墩
    mb.box((D / 2 + 9.0, 0, 11.6), (18, L - 20, 0.7), ROOF)
    mb.box((D / 2 + 17.9, 0, 11.1), (0.3, L - 20, 1.4), ACCENT)
    for y in np.arange(-L / 2 + 14, L / 2 - 13, 18.0):
        mb.cyl((D / 2 + 15.5, y, 9.1), 0.45, 0.45, 4.6, 10, STEEL)
    for y in np.arange(-L / 2 + 30, L / 2 - 29, 40.0):
        mb.box((D / 2 + 1.6, y, 9.8), (3.2, 10, 5.6), GLASS)                  # 入口門斗
        mb.box((D / 2 + 1.6, y, 12.9), (3.6, 10.6, 0.5), STEEL)
    mb.box((D / 2 + 0.2, 0, 7.6), (0.5, L - 10, 1.1), ACCENT)                 # 二樓樓板識別帶
    mb.box((D / 2 + 3.0, 0, 3.0), (6, L - 30, 0.4), CONC)                     # 一樓入境車道人行道
    # 空側識別帶與登機門接口（與遊戲端空橋位置相同：L/(gates+1) 等分）
    mb.box((-D / 2 - 0.4, 0, 7.4), (0.6, L, 0.8), ACCENT)
    for g in range(gates):
        y = -L / 2 + L / (gates + 1) * (g + 1)
        mb.box((-D / 2 + 1.4, y, 6.4), (2.8, 5.0, 4.0), STEEL)                # 登機門門框
        mb.box((-D / 2 - 0.05, y, 6.4), (0.3, 3.6, 3.2), DARK)
        mb.box((-D / 2 - 0.2, y, 8.9), (0.4, 1.4, 1.0), ACCENT)               # 門號牌
    o = mb.obj(name); return o

# ---------------------------------------------------------------------------
# 空橋：旋轉台與立柱、兩節伸縮通道（向機門下傾）、機艙門頭與遮篷、驅動輪架、服務梯
# ---------------------------------------------------------------------------
def jetbridge(name):
    mb = MB()
    mb.cyl((0, 0, 3.0), 1.1, 1.1, 6.0, 12, CONC)                               # 旋轉台立柱
    mb.box((0, 0, 6.4), (5.6, 5.6, 3.6), BRIDGE)                               # 旋轉台
    mb.box((0, 0, 8.35), (6.0, 6.0, 0.3), STEEL)
    mb.box((-0.5, 0, 6.6), (5.8, 4.4, 1.0), GLASS)
    zA, zB = 6.4, 4.9                                                          # 通道中心高：旋轉台 → 機門（A320 門檻約 3.4 m，需驗證）
    def tunnel(x0, x1, za, zb, w, h, mi):
        L = x0 - x1; ang = math.atan2(za - zb, L)
        c = ((x0 + x1) / 2, 0, (za + zb) / 2)
        mb.box(c, (math.hypot(L, za - zb), w, h), mi, roty=-ang)
        mb.box((c[0], 0, c[2] + 0.15), (math.hypot(L, za - zb) - 0.6, w + 0.06, 0.7), GLASS, roty=-ang)  # 側窗帶
        mb.box((c[0], 0, c[2] + h / 2 + 0.06), (math.hypot(L, za - zb), w - 0.4, 0.12), STEEL, roty=-ang)  # 頂板
        return ang
    xA0, xA1, xB1 = -2.8, -15.5, -27.0
    zmid = zA + (zB - zA) * (xA0 - xA1) / (xA0 - xB1)
    tunnel(xA0, xA1 - 0.6, zA, zmid, 3.9, 3.5, BRIDGE)                          # A 節（外）
    tunnel(xA1 + 0.6, xB1, zmid + 0.02, zB, 3.5, 3.1, BRIDGE)                   # B 節（內，伸縮）
    # 機艙門頭（可旋轉艙室）、遮篷（伸縮帆布）與緩衝條
    mb.box((-29.2, 0, zB), (4.4, 4.8, 3.6), BRIDGE)
    mb.box((-29.6, 0, zB + 0.4), (3.0, 4.9, 1.0), GLASS)
    mb.box((-31.6, 0, zB + 0.1), (0.8, 3.6, 3.1), DARK)                        # 遮篷
    mb.box((-32.05, 0, zB - 1.55), (0.25, 3.4, 0.25), RUBBER)                  # 緩衝條
    mb.box((-29.2, 0, zB + 1.95), (4.6, 5.0, 0.3), STEEL)
    # 驅動柱（雙柱）與輪架
    xd = -21.0
    for sy in (-1.25, 1.25):
        mb.box((xd, sy, (zB + zmid) / 2 - 2.6), (0.55, 0.55, (zB + zmid) / 2 - 1.6), STEEL)
    mb.box((xd, 0, 1.2), (1.6, 3.4, 0.9), WARN)                                # 輪架橫梁
    for sy in (-1.3, 1.3):
        mb.cyl((xd, sy, 0.55), 0.55, 0.55, 0.5, 12, RUBBER, rotx=math.pi / 2)
    mb.box((xd + 0.9, 0, 1.0), (0.8, 1.2, 1.2), DARK)                          # 操作箱
    # 服務梯：機艙門頭外側往下（8 階）
    for k in range(8):
        h = zB - 1.6 - k * (zB - 1.6) / 8
        mb.box((-27.0 + k * 0.35, 3.0 + 0.6, h), (0.35, 1.0, 0.12), STEEL)
    mb.box((-27.0, 3.0 + 0.6, zB - 1.4), (1.6, 1.2, 0.12), STEEL)
    return mb.obj(name)

# ---------------------------------------------------------------------------
# 塔台：基座辦公棟、肋條塔身（含垂直窗縫）、外傾八角玻璃塔頂（窗框柱）、環形走道與欄杆、
#       屋頂天線與雷達罩、旋轉信標與障礙燈
# ---------------------------------------------------------------------------
def tower(name, H=52.0):
    mb = MB(); seg = 8
    mb.box((12, 0, 5.0), (18, 16, 10), CONC)                                   # 基座辦公棟
    mb.box((3.05, 0, 5.5), (0.1, 12, 6), GLASS)
    mb.box((12, -8.05, 5.5), (16, 0.1, 6), GLASS); mb.box((12, 8.05, 5.5), (16, 0.1, 6), GLASS)
    mb.box((12, 0, 10.3), (18.6, 16.6, 0.6), STEEL)
    mb.cyl((0, 0, 1.0), 8.0, 8.0, 2.0, seg, CONC)
    mb.cyl((0, 0, H / 2), 4.2, 4.2, H, 16, CONC)                               # 塔身
    for k in range(8):
        a = k * math.pi / 4
        mb.box((math.cos(a) * 4.45, math.sin(a) * 4.45, H / 2), (0.8, 0.8, H - 4), STEEL, rotz=a)  # 肋條
    for k in range(4):
        a = math.pi / 8 + k * math.pi / 2
        mb.box((math.cos(a) * 4.12, math.sin(a) * 4.12, H / 2 + 2), (0.25, 0.9, H - 12), GLASS, rotz=a)  # 梯間窗縫
    mb.cyl((0, 0, H + 0.8), 8.0, 7.0, 1.6, seg, CONC)                          # 塔頂下層（設備層）
    mb.cyl((0, 0, H + 2.6), 8.6, 8.6, 2.0, seg, CONC)
    mb.cyl((0, 0, H + 3.7), 9.2, 9.2, 0.25, seg, STEEL)                       # 環形走道
    rr = 9.1
    for k in range(seg):                                                        # 欄杆
        a0 = 2 * math.pi * k / seg + math.pi / seg; a1 = a0 + 2 * math.pi / seg
        p0 = Vector((math.cos(a0) * rr, math.sin(a0) * rr)); p1 = Vector((math.cos(a1) * rr, math.sin(a1) * rr))
        c = (p0 + p1) / 2; ang = math.atan2(p1.y - p0.y, p1.x - p0.x)
        mb.box((c.x, c.y, H + 4.35), ((p1 - p0).length, 0.06, 1.1), STEEL, rotz=ang)
    zc0, zc1 = H + 3.8, H + 8.6                                                 # 外傾玻璃管制室
    mb.cyl(((0, 0, (zc0 + zc1) / 2)), 7.6, 9.0, zc1 - zc0, seg, GLASS)
    for k in range(seg):                                                        # 窗框柱（外傾 15°，需驗證）
        a = 2 * math.pi * k / seg + math.pi / seg
        r = 8.35 / math.cos(math.pi / seg)
        mb.box((math.cos(a) * r, math.sin(a) * r, (zc0 + zc1) / 2), (0.22, 0.22, (zc1 - zc0) * 1.04), STEEL, rotz=a, roty=0.0)
    mb.cyl((0, 0, zc1 + 0.4), 9.8, 9.3, 0.8, seg, STEEL)                       # 屋簷
    mb.cyl((0, 0, zc1 + 1.3), 6.0, 5.0, 1.0, seg, CONC)
    mb.box((0, 0, zc1 + 4.6), (0.25, 0.25, 6.0), STEEL)                        # 天線桅杆
    mb.box((2.5, 2.0, zc1 + 3.2), (0.18, 0.18, 3.2), STEEL)
    mb.box((-2.6, -1.8, zc1 + 2.9), (0.18, 0.18, 2.4), STEEL)
    mb.cyl((-3.0, 2.4, zc1 + 2.2), 0.9, 0.9, 0.6, 12, STEEL)                   # 雷達罩基座
    mb.cyl((-3.0, 2.4, zc1 + 3.0), 0.9, 0.1, 1.0, 12, CONC)
    mb.cyl((0, 0, zc1 + 7.8), 0.6, 0.6, 0.8, 8, BEACON)                        # 旋轉信標
    mb.cyl((0, 0, zc1 + 8.5), 0.25, 0.25, 0.4, 8, OBST)                        # 障礙燈
    return mb.obj(name)

# ---------------------------------------------------------------------------
# 棚廠：拱頂（含肋條）、前方分扇大門與軌道、後牆、側邊附屬辦公（帶窗）
# ---------------------------------------------------------------------------
def hangar(name, W=70.0, Dp=60.0):
    mb = MB(); rise = 18.0; z0 = 14.0
    arch_shell(mb, -W / 2, W / 2, -Dp / 2, Dp / 2, z0, rise, 16, ROOF, thick=0.8, axis='y', under=STEEL)
    # 牆：前後山牆（拱下）與兩側牆
    def gable(y, mi, up_to=None):
        segs = 16; prof = [(-W / 2 + W * k / segs, z0 + rise * math.sin(math.pi * k / segs) - 0.8) for k in range(segs + 1)]
        base = [mb.bm.verts.new((x, y, z0 - 0.8 if up_to is None else up_to)) for x, _ in prof]
        top = [mb.bm.verts.new((x, y, z)) for x, z in prof]
        fs = []
        for k in range(segs):
            f = mb.bm.faces.new((base[k], base[k + 1], top[k + 1], top[k]) if y < 0 else (top[k], top[k + 1], base[k + 1], base[k]))
            f.material_index = mi; f.normal_update(); fs.append(f)
        mb.tri_uv(fs)
    gable(-Dp / 2 + 0.3, ROOF); gable(Dp / 2 - 0.3, ROOF)
    mb.box((0, Dp / 2 - 0.3, (z0 - 0.8) / 2), (W, 0.6, z0 - 0.8), CONC)       # 後牆
    for sx in (-1, 1):
        mb.box((sx * (W / 2 - 0.3), 0, (z0 - 0.8) / 2), (0.6, Dp, z0 - 0.8), CONC)
    # 前方大門：8 扇門片，交錯前後以表現軌道分層
    leaf = W / 8
    for k in range(8):
        x = -W / 2 + leaf * (k + 0.5)
        mb.box((x, -Dp / 2 - (0.35 if k % 2 else 0.0), (z0 - 0.8) / 2), (leaf - 0.1, 0.3, z0 - 0.8), DARK)
        mb.box((x, -Dp / 2 - (0.35 if k % 2 else 0.0) - 0.2, 5.5), (leaf - 0.6, 0.1, 1.2), GLASS)  # 門片採光帶
    mb.box((0, -Dp / 2 - 0.2, z0 - 0.5), (W + 1, 1.2, 0.6), WARN)              # 門楣（黃黑警示）
    mb.box((0, -Dp / 2 - 1.2, 0.05), (W + 4, 2.0, 0.1), STEEL)                 # 門軌
    # 拱頂肋條
    for y in np.arange(-Dp / 2 + 6, Dp / 2 - 5, 12.0):
        segs = 16
        for k in range(segs):
            a0, a1 = math.pi * k / segs, math.pi * (k + 1) / segs
            p0 = Vector((-W / 2 + W * k / segs, z0 + rise * math.sin(a0) + 0.25))
            p1 = Vector((-W / 2 + W * (k + 1) / segs, z0 + rise * math.sin(a1) + 0.25))
            c = (p0 + p1) / 2; ang = math.atan2(p1.y - p0.y, p1.x - p0.x)
            mb.box((c.x, y, c.y), ((p1 - p0).length, 0.6, 0.5), STEEL, roty=-ang)
    # 側邊附屬辦公（兩層、帶窗）
    mb.box((W / 2 + 6.5, 0, 4.5), (13, Dp * 0.7, 9), CONC)
    mb.box((W / 2 + 13.05, 0, 2.6), (0.1, Dp * 0.7 - 4, 2.0), GLASS)
    mb.box((W / 2 + 13.05, 0, 6.6), (0.1, Dp * 0.7 - 4, 2.0), GLASS)
    mb.box((W / 2 + 6.5, 0, 9.2), (13.6, Dp * 0.7 + 0.6, 0.4), STEEL)
    return mb.obj(name)

parts = {'APT_Terminal_L': terminal('APT_Terminal_L', 300, 6), 'APT_Terminal_S': terminal('APT_Terminal_S', 160, 3),
         'APT_JetBridge': jetbridge('APT_JetBridge'), 'APT_Tower': tower('APT_Tower'), 'APT_Hangar': hangar('APT_Hangar')}
for o in parts.values():
    for p in o.data.polygons: p.use_smooth = False
x = 0
for k, o in parts.items():
    o.location = (x, 0, 0); x += 400
    o['kit_note'] = '原點在地面中心；航廈與空橋的空側朝 -X'
    o['version'] = 'v02'
def tris(o): return sum(len(p.vertices) - 2 for p in o.data.polygons)
rep['tris'] = {k: tris(o) for k, o in parts.items()}
rep['materials'] = {k: len(o.data.materials) for k, o in parts.items()}
bpy.ops.wm.save_as_mainfile(filepath=OUT_BLEND, compress=True)
for o in parts.values(): o.location = (0, 0, 0)
bpy.ops.export_scene.gltf(filepath=OUT_GLB, export_format='GLB', export_extras=True, export_apply=True,
                          export_image_format='WEBP', export_lights=False, export_cameras=False)
rep['glb_bytes'] = os.path.getsize(OUT_GLB)
print('REPORT', json.dumps(rep, ensure_ascii=False))
