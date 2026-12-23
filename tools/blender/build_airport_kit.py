# 機場套件 v06（主機場、松山、花蓮、金門、高雄、澎湖共用）：航廈大／小、空橋、塔台、棚廠（v02 通用元件）＋依實際配置的機場場站（v03）
# 用法：blender -b --factory-startup -P build_airport_kit.py -- <out_blend> <out_glb> <tex_dir>
#       或 python3 build_airport_kit.py <out_blend> <out_glb> <tex_dir>（pip 安裝 bpy 模組）
# 座標：Blender +Z 上；各元件原點在地面中心；航廈與空橋的「空側」（停機坪側）朝 -X；1 單位 = 1 m
#
# 對外介面（與 v01 相同，遊戲端 src/scene/secondaryAirports.ts 不需修改）：
#   APT_Terminal_L（長 300 m，松山）、APT_Terminal_S（長 160 m，花蓮）、APT_JetBridge、APT_Tower、APT_Hangar
#   航廈深 60 m（x = -30..30）；空橋旋轉台在航廈本地 x = -31，向 -X 伸出約 31 m；
#   空橋位置由遊戲端依航廈長度等分（L：6 座、S：3 座），本檔在相同位置做登機門接口。
#   夜間窗光：帶 emissiveMap 的材質（M_APT_Glass）由遊戲端依時段開關。
# 第二輪新增（只增不改）：APT_Site_songshan、APT_Site_hualien，依 OpenStreetMap 實際配置建模
#   （資料 tools/blender/data/airport_layout_osm.json，© OpenStreetMap contributors，ODbL 1.0）。
#   座標＝跑道座標：原點為跑道中點，Blender +X＝航向右側（cross），+Y＝航向（along）；
#   匯出 glTF 後即為 Airport_<id> 群組的本地座標（+X 右側、−Z 航向），遊戲端放在 (0, 0, 0)。
#   樓高、立面、空橋數與位置、塔台位置、地勤配置為依地圖形狀推估（需驗證）。
# v04 新增（只增不改）：APT_Site_kinmen（金門尚義），配置為推估值（tools/blender/data/airport_layout_kinmen_est.json），需驗證。
# v05 新增（只增不改）：APT_Site_kaohsiung、APT_Site_penghu，依 OSM 實際配置（tools/blender/data/airport_layout_south_osm.json，ODbL 1.0）。
# v06 新增（只增不改）：APT_Site_main（主機場，桃園國際機場 05L/23R 側實際配置）與停放客機 APT_acft_N／APT_acft_W，
#   程式在 airport_main_site.py、資料在 tools/blender/data/airport_layout_main_osm.json（ODbL 1.0）；需另裝 shapely。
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
    def raw(self, name):
        """輸出未修剪材質的網格資料（材質槽與 MATS 一致），供合併進另一個 MB"""
        self.bm.normal_update()
        me = bpy.data.meshes.new(name); self.bm.to_mesh(me); self.bm.free()
        for m in MATS: me.materials.append(m)
        return me
    def merge(self, me, xf):
        """把 raw() 網格套用變換後併入本 MB（材質索引與 UV 圖層沿用）"""
        me.transform(xf); self.bm.from_mesh(me); bpy.data.meshes.remove(me)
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
def hangar(name, W=70.0, Dp=60.0, z0=14.0, rise=18.0, rib_step=12.0, raw=False):
    mb = MB()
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
    for y in np.arange(-Dp / 2 + 6, Dp / 2 - 5, rib_step):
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
    return mb.raw(name) if raw else mb.obj(name)

parts = {'APT_Terminal_L': terminal('APT_Terminal_L', 300, 6), 'APT_Terminal_S': terminal('APT_Terminal_S', 160, 3),
         'APT_JetBridge': jetbridge('APT_JetBridge'), 'APT_Tower': tower('APT_Tower'), 'APT_Hangar': hangar('APT_Hangar')}
for o in parts.values():
    for p in o.data.polygons: p.use_smooth = False
x = 0
for k, o in parts.items():
    o.location = (x, 0, 0); x += 400
    o['kit_note'] = '原點在地面中心；航廈與空橋的空側朝 -X'
    o['version'] = 'v02'
# ===========================================================================
# 第二輪：依實際配置的機場場站（APT_Site_songshan／APT_Site_hualien）
# 資料：tools/blender/data/airport_layout_osm.json（OSM，跑道座標；點 = [cross, along] = Blender (x, y)）
# ===========================================================================
LAY = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'data', 'airport_layout_osm.json'), encoding='utf-8'))
# v04（2026-12-12）：金門場站為推估配置（非 OSM），另存一檔以區分資料可信度
LAY.update({k: v for k, v in json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'data', 'airport_layout_kinmen_est.json'), encoding='utf-8')).items() if not k.startswith('_')})

def apron_maps(R=512):
    """停機坪混凝土版：5 m 分割縫、粗粒雜訊、零星油漬，一格 20 m"""
    U, V = grid(R, 20.0, 20.0)
    n = rng.random((R // 16, R // 16)).astype(np.float32)
    n = np.kron(n, np.ones((16, 16), np.float32)) * 0.05 + rng.random((R, R)).astype(np.float32) * 0.035
    col = np.zeros((R, R, 3), np.float32); col[:] = [0.60, 0.60, 0.58]; col += n[..., None] - 0.04
    pu, pv = (U // 5.0).astype(int), (V // 5.0).astype(int)
    tone = rng.random((4, 4)).astype(np.float32)[pv % 4, pu % 4] * 0.03      # 每塊版色差
    col += tone[..., None] - 0.015
    for _ in range(5):                                                        # 油漬（淡、不規則）
        cx, cy, r = rng.random() * 20, rng.random() * 20, 0.3 + rng.random() * 0.6
        d = ((U - cx) ** 2 + 2.2 * (V - cy) ** 2) / r ** 2
        col *= (1 - 0.10 * np.exp(-d))[..., None]
    joint = ((U % 5.0) < 0.05) | ((V % 5.0) < 0.05)
    col[joint] *= 0.62
    hgt = np.where(joint, -1.0, 0.0).astype(np.float32)
    return col, normal_from_height(hgt, 1.2)

ac, an = apron_maps()
flood = np.ones((4, 4, 3), np.float32) * np.array([1.0, 0.92, 0.78], np.float32)
I.update({'ac': save('T_APT_Apron_BaseColor', ac), 'an': save('T_APT_Apron_Normal', an, True),
          'fe': save('T_APT_Flood_Emission', flood)})
MATS.extend([mat('M_APT_Apron', rough=0.9, base=I['ac'], nrm=I['an']),                    # 11
             mat('M_APT_PaintWhite', (0.86, 0.86, 0.83), 0.0, 0.6),                        # 12
             mat('M_APT_PaintRed', (0.72, 0.08, 0.06), 0.0, 0.6),                          # 13
             mat('M_APT_Floodlight', (0.85, 0.85, 0.8), 0.0, 0.3, emi=I['fe']),            # 14（夜間由遊戲端開啟）
             mat('M_APT_GSE', (0.88, 0.88, 0.85), 0.1, 0.5)])                              # 15
APRON, PWHITE, PRED, FLOOD, GSEW = range(11, 16)
UVS[APRON] = (20.0, 20.0)

def clean(P):
    """去除重複／封閉點，並確保逆時針（由上往下看）"""
    Q = []
    for p in P:
        if not Q or math.hypot(p[0] - Q[-1][0], p[1] - Q[-1][1]) > 0.3: Q.append(tuple(p))
    if math.hypot(Q[0][0] - Q[-1][0], Q[0][1] - Q[-1][1]) < 0.3: Q.pop()
    area = sum(Q[i][0] * Q[(i + 1) % len(Q)][1] - Q[(i + 1) % len(Q)][0] * Q[i][1] for i in range(len(Q)))
    return Q if area > 0 else Q[::-1]

def inside(P, x, y):
    c = False; n = len(P)
    for i in range(n):
        (x1, y1), (x2, y2) = P[i], P[(i + 1) % n]
        if (y1 > y) != (y2 > y) and x < x1 + (y - y1) * (x2 - x1) / (y2 - y1): c = not c
    return c

def flat_poly(mb, P, z, mi):
    vs = [mb.bm.verts.new((x, y, z)) for x, y in P]
    f = mb.bm.faces.new(vs); f.material_index = mi; f.normal_update(); mb.tri_uv([f]); return f

def building(mb, P, bands, roof_z, land_side, fin_step=9.0, canopy=True, rng_b=None):
    """依平面多邊形擠出建物：立面分層（bands：(z0, z1, 材質)）、平屋頂、女兒牆、帷幕直向鰭片、
    屋頂設備；land_side = 陸側方向（+1 為 +X），朝陸側的長邊加出境車道雨遮與入口門斗"""
    P = clean(P); n = len(P); fs = []
    gz = [(a, b) for a, b, m in bands if m == GLASS]
    g0, g1 = (min(a for a, _ in gz), max(b for _, b in gz)) if gz else (0, 0)
    for i in range(n):
        (ax, ay), (bx, by) = P[i], P[(i + 1) % n]
        L = math.hypot(bx - ax, by - ay); ux, uy = (bx - ax) / L, (by - ay) / L; nx, ny = uy, -ux
        for z0, z1, m in bands:
            v = [mb.bm.verts.new(q) for q in ((ax, ay, z0), (bx, by, z0), (bx, by, z1), (ax, ay, z1))]
            f = mb.bm.faces.new(v); f.material_index = m; f.normal_update(); fs.append(f)
        ang = math.atan2(uy, ux)
        if L > 6 and gz:
            for t in np.arange(fin_step / 2, L - 1.5, fin_step):
                mb.box((ax + ux * t + nx * 0.22, ay + uy * t + ny * 0.22, (g0 + g1) / 2), (0.35, 0.45, g1 - g0), STEEL, rotz=ang)
        if canopy and L > 30 and nx * land_side > 0.85:                        # 陸側雨遮與門斗
            cx, cy = (ax + bx) / 2, (ay + by) / 2
            mb.box((cx + nx * 8, cy + ny * 8, 6.4), (L - 8, 15, 0.7), ROOF, rotz=ang)
            mb.box((cx + nx * 15.4, cy + ny * 15.4, 6.0), (L - 8, 0.3, 1.2), ACCENT, rotz=ang)
            for t in np.arange(8, L - 7, 16.0):
                mb.cyl((ax + ux * t + nx * 14, ay + uy * t + ny * 14, 3.0), 0.4, 0.4, 6.0, 8, STEEL)
            for t in np.arange(20, L - 19, 36.0):
                mb.box((ax + ux * t + nx * 1.6, ay + uy * t + ny * 1.6, 2.6), (10, 3.2, 5.2), GLASS, rotz=ang)
                mb.box((ax + ux * t + nx * 1.6, ay + uy * t + ny * 1.6, 5.4), (10.6, 3.6, 0.4), STEEL, rotz=ang)
    mb.tri_uv(fs)
    flat_poly(mb, P, roof_z, ROOF)
    # 屋頂設備：在多邊形內隨機擺放冷卻水塔與空調箱
    xs = [p[0] for p in P]; ys = [p[1] for p in P]
    area = abs(sum(P[i][0] * P[(i + 1) % n][1] - P[(i + 1) % n][0] * P[i][1] for i in range(n))) / 2
    k = 0
    if max(xs) - min(xs) <= 12.0 or max(ys) - min(ys) <= 12.0: return          # 太窄的建物不放屋頂設備（v06）
    for _ in range(400):
        if k >= max(2, int(area / 2200)): break
        x, y = rng.uniform(min(xs) + 6, max(xs) - 6), rng.uniform(min(ys) + 6, max(ys) - 6)
        if all(inside(P, x + dx, y + dy) for dx in (-6, 6) for dy in (-6, 6)):
            mb.box((x, y, roof_z + 1.1), (7, 5, 2.2), STEEL)
            mb.cyl((x, y - 1.2, roof_z + 2.5), 1.1, 1.1, 0.6, 8, DARK)
            k += 1

def fixed_link(mb, base, tip, z=6.4):
    """航廈至空橋旋轉台的固定連通道（玻璃側窗、鋼構頂板、端點支柱）"""
    (bx, by), (tx, ty) = base, tip
    L = math.hypot(tx - bx, ty - by); ang = math.atan2(ty - by, tx - bx)
    c = ((bx + tx) / 2, (by + ty) / 2)
    mb.box((c[0], c[1], z), (L, 4.2, 3.4), BRIDGE, rotz=ang)
    mb.box((c[0], c[1], z + 0.2), (L - 0.4, 4.3, 1.1), GLASS, rotz=ang)
    mb.box((c[0], c[1], z + 1.8), (L, 4.6, 0.25), STEEL, rotz=ang)
    for t in (0.35, 0.75):
        mb.cyl((bx + (tx - bx) * t, by + (ty - by) * t, (z - 1.7) / 2), 0.45, 0.45, z - 1.7, 8, CONC)

def line(mb, pts, w, mi, z=0.14):
    """地面標線：折線轉為細長平面（每段獨立）"""
    fs = []
    for (ax, ay), (bx, by) in zip(pts[:-1], pts[1:]):
        L = math.hypot(bx - ax, by - ay)
        if L < 1e-3: continue
        nx, ny = -(by - ay) / L * w / 2, (bx - ax) / L * w / 2
        v = [mb.bm.verts.new(q) for q in ((ax - nx, ay - ny, z), (bx - nx, by - ny, z), (bx + nx, by + ny, z), (ax + nx, ay + ny, z))]
        f = mb.bm.faces.new(v); f.material_index = mi; f.normal_update(); fs.append(f)
    mb.tri_uv(fs)

def arc(cx, cy, r, a0, a1, n=8):
    return [(cx + r * math.cos(a0 + (a1 - a0) * k / n), cy + r * math.sin(a0 + (a1 - a0) * k / n)) for k in range(n + 1)]

def stand(mb, nose_x, c_y, d, x_tl):
    """機位標線：導入線（含兩側圓弧銜接滑行線）、停止線、機位安全區紅線框
    nose_x：機鼻停止位置；c_y：機位中心線；d：朝跑道方向（+1／−1）；x_tl：滑行線位置"""
    r = 16.0
    line(mb, [(nose_x - d * 2, c_y), (x_tl, c_y)], 0.3, WARN)
    for sy in (-1, 1):                                                          # 圓弧銜接（90°）
        a0 = -sy * math.pi / 2
        a1 = 0.0 if d > 0 else (-math.pi if sy > 0 else math.pi)
        line(mb, arc(x_tl - d * r, c_y + sy * r, r, a0, a1), 0.3, WARN)
    line(mb, [(nose_x, c_y - 3.5), (nose_x, c_y + 3.5)], 0.5, PWHITE)          # 停止線
    line(mb, [(nose_x + d * 3, c_y - 2.0), (nose_x + d * 3, c_y + 2.0)], 0.5, PWHITE)
    x0, x1 = nose_x - d * 4, nose_x + d * 44                                    # 安全區（機長 37.6 m、翼展 35.8 m）
    for yy in (c_y - 20, c_y + 20):
        line(mb, [(x0, yy), (x1, yy)], 0.2, PRED)
    line(mb, [(x0, c_y - 20), (x0, c_y + 20)], 0.2, PRED)

def place_v(mb, kind, x, y, f=1):
    """地勤車輛（簡化，車身沿 X 軸）：f = +1 車頭朝 +X，−1 朝 −X"""
    def B(lx, ly, z, sx, sy, sz, mi, roty=0.0):
        mb.box((x + f * lx, y + ly, z), (sx, sy, sz), mi, roty=f * roty)
    def W(lx, ly, r=0.45, w=0.35):
        mb.cyl((x + f * lx, y + ly, r), r, r, w, 6, RUBBER, rotx=math.pi / 2)
    if kind == 'tug':                                                           # 推機車
        B(0, 0, 0.8, 5.8, 2.6, 0.9, WARN); B(-1.6, 0, 1.8, 1.6, 2.2, 1.1, DARK); B(-1.6, 0, 2.4, 1.8, 2.4, 0.12, WARN)
        for lx in (-1.9, 1.9):
            for ly in (-1.25, 1.25): W(lx, ly, 0.5, 0.45)
    elif kind == 'cart':                                                        # 行李拖車（3 節）
        for k in range(3):
            o = -k * 3.6
            B(o, 0, 0.55, 3.0, 1.6, 0.15, STEEL); B(o, 0, 1.95, 3.0, 1.7, 0.08, GSEW)
            B(o, 0.82, 1.25, 3.0, 0.05, 1.3, DARK); B(o, -0.82, 1.25, 3.0, 0.05, 1.3, DARK)
            B(o + 1.75, 0, 0.45, 0.6, 0.12, 0.1, STEEL)
            for lx in (-1.1, 1.1):
                for ly in (-0.7, 0.7): W(o + lx, ly, 0.22, 0.2)
        B(3.6, 0, 0.8, 2.4, 1.5, 1.0, ACCENT); B(3.2, 0, 1.6, 0.9, 1.3, 0.6, DARK)   # 拖車頭
        for lx in (2.9, 4.3):
            for ly in (-0.7, 0.7): W(lx, ly, 0.3, 0.25)
    elif kind == 'belt':                                                        # 行李輸送帶車
        B(0, 0, 0.75, 7.0, 2.0, 0.6, GSEW); B(-2.6, 0, 1.6, 1.4, 1.8, 1.2, DARK)
        B(0.8, 0, 2.2, 8.0, 0.9, 0.25, DARK, roty=-0.33); B(0.8, 0.5, 2.45, 8.0, 0.08, 0.4, WARN, roty=-0.33)
        B(0.8, -0.5, 2.45, 8.0, 0.08, 0.4, WARN, roty=-0.33)
        for lx in (-2.4, 2.4):
            for ly in (-0.95, 0.95): W(lx, ly, 0.4, 0.3)
    elif kind == 'catering':                                                    # 餐勤車（剪式升降）
        B(0, 0, 0.8, 8.0, 2.4, 0.6, GSEW); B(-3.2, 0, 1.9, 1.6, 2.4, 1.6, GSEW); B(-3.95, 0, 2.2, 0.05, 2.0, 0.8, DARK)
        B(0.9, 0, 4.4, 6.0, 2.5, 2.6, GSEW); B(0.9, 0, 5.4, 6.05, 2.55, 0.4, ACCENT)
        B(0.9, 0, 2.3, 4.2, 0.12, 2.6, STEEL, roty=0.55); B(0.9, 0, 2.3, 4.2, 0.12, 2.6, STEEL, roty=-0.55)
        for lx in (-3.0, 2.6):
            for ly in (-1.1, 1.1): W(lx, ly, 0.5, 0.35)
    elif kind == 'stairs':                                                      # 登機梯車
        B(0, 0, 0.75, 7.0, 2.2, 0.6, GSEW); B(-2.8, 0, 1.7, 1.4, 2.0, 1.2, DARK)
        B(0.9, 0, 2.6, 7.2, 1.6, 0.35, STEEL, roty=-0.5); B(0.9, 0.82, 3.3, 7.2, 0.06, 1.0, GSEW, roty=-0.5)
        B(0.9, -0.82, 3.3, 7.2, 0.06, 1.0, GSEW, roty=-0.5); B(4.4, 0, 4.1, 1.6, 1.8, 0.2, STEEL)
        for lx in (-2.4, 2.4):
            for ly in (-1.0, 1.0): W(lx, ly, 0.42, 0.3)
    elif kind == 'fuel':                                                        # 加油車
        B(-3.6, 0, 1.5, 1.8, 2.4, 1.8, GSEW); B(-4.45, 0, 1.9, 0.05, 2.0, 0.7, DARK); B(0.5, 0, 0.8, 8.5, 2.2, 0.4, DARK)
        mb.cyl((x + f * 0.8, y, 2.15), 1.2, 1.2, 6.6, 10, GSEW, roty=math.pi / 2)
        for lx in (-3.4, 1.6, 3.0):
            for ly in (-1.05, 1.05): W(lx, ly, 0.5, 0.4)

def flood_mast(mb, x, y, H=25.0):
    mb.box((x, y, 0.4), (1.6, 1.6, 0.8), CONC)
    mb.cyl((x, y, H / 2), 0.38, 0.26, H, 8, STEEL)
    mb.box((x, y, H + 0.2), (3.6, 1.0, 0.25), STEEL)
    for k in (-1.2, 0, 1.2):
        mb.box((x + k, y, H - 0.25), (1.0, 0.7, 0.5), FLOOD)

def rect_fit(P):
    """最小面積外接矩形：回傳中心、軸向角度、兩邊長"""
    best = None
    for i in range(len(P)):
        (ax, ay), (bx, by) = P[i], P[(i + 1) % len(P)]
        a = math.atan2(by - ay, bx - ax); c, s = math.cos(a), math.sin(a)
        us = [x * c + y * s for x, y in P]; vs = [-x * s + y * c for x, y in P]
        area = (max(us) - min(us)) * (max(vs) - min(vs))
        if best is None or area < best[0]:
            mu, mv = (max(us) + min(us)) / 2, (max(vs) + min(vs)) / 2
            best = (area, (mu * c - mv * s, mu * s + mv * c), a, max(us) - min(us), max(vs) - min(vs))
    return best[1:]

def fitted_hangar(mb, P, door_dir):
    """依 OSM 棚廠輪廓放置棚廠：大門朝 door_dir（跑道側），尺寸取最小外接矩形（高度推估，需驗證）"""
    (cx, cy), a, l1, l2 = rect_fit(clean(P))
    u1 = (math.cos(a), math.sin(a)); u2 = (-math.sin(a), math.cos(a))
    d1 = u1 if abs(u1[0] * door_dir) >= abs(u2[0] * door_dir) else u2       # 深度方向（最接近朝跑道）
    W, Dp = (l2, l1) if d1 is u1 else (l1, l2)
    d = d1 if d1[0] * door_dir > 0 else (-d1[0], -d1[1])                     # 指向跑道的單位向量
    phi = math.atan2(d[0], -d[1])                                             # 本地 −Y（大門）轉到 d
    Wb = max(20.0, W - 13.0)                                                  # 扣除側邊附屬辦公（13 m）
    me = hangar('tmp', Wb, Dp, z0=min(14.0, 6.0 + Wb * 0.12), rise=Wb * 0.24, rib_step=12.0 if Wb > 50 else 24.0, raw=True)
    mb.merge(me, Matrix.Translation((cx, cy, 0)) @ Matrix.Rotation(phi, 4, 'Z') @ Matrix.Translation((-6.5, 0, 0)))

def site(apt):
    D = LAY[apt]
    root = bpy.data.objects.new(f'APT_Site_{apt}', None); col.objects.link(root)
    root['version'] = 'v04' if apt == 'kinmen' else 'v03'
    root['source'] = '推估配置（OurAirports 跑道座標＋公開描述，需驗證）' if apt == 'kinmen' else '© OpenStreetMap contributors（ODbL 1.0）'
    root['kit_note'] = '原點＝跑道中點；+X＝航向右側；+Y＝航向（glTF −Z）；遊戲端放在 Airport_<id> 群組 (0,0,0)'
    objs = {}
    def add(o, loc=(0, 0, 0), rot=0.0):
        o.location = loc; o.rotation_euler = (0, 0, rot); o.parent = root; o['version'] = 'v04' if apt == 'kinmen' else 'v03'; objs[o.name] = o; return o
    mk = MB(); gse = MB(); lights = MB()
    if apt == 'songshan':
        d = -1                                                                 # 航廈在 +X，空側朝 −X
        BANDS_T1 = [(0, 1.0, CONC), (1.0, 5.2, GLASS), (5.2, 5.8, ACCENT), (5.8, 7.6, CONC), (7.6, 14.0, GLASS), (14.0, 15.4, CONC), (15.4, 19.0, GLASS), (19.0, 21.2, CONC)]
        t = MB(); building(t, D['T1_main'], BANDS_T1, 20.0, +1)
        building(t, D['observation_deck'], [(0, 1.0, CONC), (1.0, 9.0, GLASS), (9.0, 11.0, CONC), (11.0, 12.4, GLASS)], 11.0, +1, canopy=False)
        for k, (base, tip) in D['fingers'].items(): fixed_link(t, base, tip)
        add(t.obj('Collider_APT_songshan_T1'))
        t2 = MB(); building(t2, D['T2'], [(0, 1.0, CONC), (1.0, 5.0, GLASS), (5.0, 5.6, ACCENT), (5.6, 7.4, CONC), (7.4, 13.2, GLASS), (13.2, 16.6, CONC)], 15.4, +1)
        add(t2.obj('Collider_APT_songshan_T2'))
        # 空橋：固定連通道端點設旋轉台，通道伸向跑道側
        for k, (base, tip) in sorted(D['fingers'].items()):
            add(jetbridge(f'APT_songshan_JetBridge_{k}'), (tip[0] - 2.8, tip[1], 0), 0.0)
        tw = D['tower_est'][0]; add(tower('Collider_APT_songshan_Tower'), (tw[0], tw[1], 0), 0.0)
        hg = MB()
        for key in ('hangar_1', 'hangar_2', 'hangar_3', 'hangar_4', 'hangar_business', 'hangar_mil_1', 'hangar_mil_2', 'hangar_mil_3', 'hangar_fokker', 'hangar_west'):
            fitted_hangar(hg, D[key], -1)
        add(hg.obj('Collider_APT_songshan_Hangars'))
        # 鋪面：3 號（近跑道）、1 號（航廈前）、直升機坪，及連到既有平行滑行道的聯絡道
        flat_poly(mk, clean(D['apron3']), 0.08, APRON); flat_poly(mk, clean(D['apron1']), 0.10, APRON)
        flat_poly(mk, clean(D['heli_apron']), 0.08, APRON)
        for y in (20.0, 250.0, 450.0):
            flat_poly(mk, [(130, y - 13), (215, y - 13), (215, y + 13), (130, y + 13)], 0.07, APRON)
        x_tl = 452.0                                                           # 航廈前滑行線（推估）
        line(mk, [(x_tl, -285), (x_tl, 360)], 0.3, WARN)
        line(mk, [(392, -280), (392, 360)], 0.3, WARN)                          # 1／3 號坪間滑行線
        line(mk, [(380, -288), (380, 362)], 0.25, PWHITE)                       # 坪區邊線
        for k, (base, tip) in sorted(D['fingers'].items()):
            rx = tip[0] - 2.8; nose = rx - 26.5; cy = tip[1] - 2.5
            stand(mk, nose, cy, d, x_tl)
            line(mk, [(rx - 34, tip[1] - 3), (rx - 34, tip[1] + 6)], 0.2, PRED)   # 空橋作業範圍
            place_v(gse, 'tug', nose - d * 6, cy, d)
            place_v(gse, 'catering', nose + d * 9, cy + d * 6.0, -d)
            place_v(gse, 'belt', nose + d * 26, cy + d * 4.0, -d)
            place_v(gse, 'cart', nose + d * 27, cy + d * 10.5, -d)
        for g in ('11', '12', '13', '14'):                                       # 遠端機位（登機梯）
            gx, gy = D['gates'][g]; nose = gx - 30
            stand(mk, nose, gy, d, x_tl)
            place_v(gse, 'stairs', nose + d * 6, gy - d * 4.0, -d)
            place_v(gse, 'cart', nose + d * 26, gy + d * 9.5, -d)
        for y in np.arange(-270, 350, 90.0): flood_mast(lights, 386.0, float(y))
    elif apt == 'kinmen':
        # 金門尚義：航廈、塔台、停機坪在跑道北側（−X），與空軍共用停機坪；遠端機位以登機梯上下機
        # （是否有空橋、機位數、樓高均需驗證）。平行滑行道由遊戲端依 taxiway_offset_m 繪製。
        d = +1                                                                 # 空側朝 +X（跑道）
        t = MB()
        building(t, D['terminal'], [(0, 1.0, CONC), (1.0, 5.4, GLASS), (5.4, 6.0, ACCENT), (6.0, 7.8, CONC), (7.8, 13.0, GLASS), (13.0, 15.6, CONC)], 14.6, -1)
        building(t, D['terminal_wing'], [(0, 1.0, CONC), (1.0, 4.6, GLASS), (4.6, 8.4, CONC)], 7.6, -1, canopy=False)
        face = max(p[0] for p in D['terminal'])
        for yy in (40.0, 110.0, 180.0):                                        # 空側候機室出口雨遮（步行至遠端機位）
            t.box((face + 6.0, yy, 4.2), (12.0, 10.0, 0.4), ROOF)
            for sy in (-4.5, 4.5): t.cyl((face + 11.5, yy + sy, 2.0), 0.25, 0.25, 4.0, 8, STEEL)
        add(t.obj('Collider_APT_kinmen_Terminal'))
        tw = D['tower_est'][0]; add(tower('Collider_APT_kinmen_Tower', H=30.0), (tw[0], tw[1], 0), math.pi)
        fs = MB(); building(fs, D['fire_station'], [(0, 1.0, CONC), (1.0, 5.5, DARK), (5.5, 8.5, CONC)], 8.0, +1, canopy=False)
        add(fs.obj('Collider_APT_kinmen_FireStation'))
        hg = MB(); fitted_hangar(hg, D['hangar_mil'], +1)
        for y in D['shelters_along']:                                          # 空軍機堡（強化掩體，尺寸推估）
            me = hangar('tmp', 24.0, 34.0, z0=1.5, rise=9.0, rib_step=34.0, raw=True)
            hg.merge(me, Matrix.Translation((-380.0, y, 0)) @ Matrix.Rotation(math.pi / 2, 4, 'Z') @ Matrix.Translation((-6.5, 0, 0)))
        add(hg.obj('Collider_APT_kinmen_Hangars'))
        flat_poly(mk, clean(D['apron_civil']), 0.10, APRON); flat_poly(mk, clean(D['apron_mil']), 0.09, APRON)
        x_tl = -255.0                                                          # 停機坪滑行線（推估）
        line(mk, [(x_tl, -1170), (x_tl, 410)], 0.3, WARN)
        line(mk, [(-404, -55), (-404, 415)], 0.25, PWHITE)
        for gy in D['remote_stands_along']:
            nose = face + 20.0
            stand(mk, nose, gy, d, x_tl)
            place_v(gse, 'stairs', nose + d * 6, gy - d * 4.0, -d)
            if int(gy) % 2 == 0: place_v(gse, 'cart', nose + d * 26, gy + d * 9.5, -d)
            else: place_v(gse, 'belt', nose + d * 24, gy + d * 4.0, -d)
        place_v(gse, 'fuel', face + 70, 395.0, -d); place_v(gse, 'tug', face + 40, -40.0, d)
        for y in np.arange(-40, 420, 90.0): flood_mast(lights, -400.0, float(y))
    else:
        d = +1                                                                 # 航廈在 −X，空側朝 +X
        t = MB()
        building(t, D['terminal'], [(0, 1.0, CONC), (1.0, 5.6, GLASS), (5.6, 6.2, ACCENT), (6.2, 8.0, CONC), (8.0, 15.0, GLASS), (15.0, 18.2, CONC)], 17.0, -1)
        rx, ry = D['rotunda'][0]                                               # 圓形大廳（推估為玻璃圓廳）
        t.cyl((rx, ry, 11.0), 9.0, 9.0, 22.0, 16, GLASS)
        t.cyl((rx, ry, 22.8), 9.6, 4.0, 3.6, 16, ROOF)
        t.cyl((rx, ry, 25.0), 1.2, 1.2, 1.4, 8, STEEL)
        face = max(p[0] for p in D['terminal'])
        gates_y = (35.0, 85.0, 135.0)                                          # 空橋位置（需驗證）
        for gy in gates_y: fixed_link(t, (face - 2.0, gy), (face + 6.0, gy))
        add(t.obj('Collider_APT_hualien_Terminal'))
        cg = MB(); building(cg, D['cargo'], [(0, 1.0, CONC), (1.0, 3.0, DARK), (3.0, 7.0, CONC), (7.0, 9.0, GLASS), (9.0, 10.6, CONC)], 9.8, -1, canopy=False)
        add(cg.obj('Collider_APT_hualien_Cargo'))
        for k, gy in enumerate(gates_y, 1):
            add(jetbridge(f'APT_hualien_JetBridge_{k}'), (face + 8.8, gy, 0), math.pi)
        tw = D['tower_est'][0]; add(tower('Collider_APT_hualien_Tower'), (tw[0], tw[1], 0), math.pi)
        ap = clean(D['apron_civil']); flat_poly(mk, ap, 0.10, APRON)
        for y in (-140.0, 190.0):                                              # 聯絡道（接跑道）
            flat_poly(mk, [(-205, y - 12), (-24, y - 12), (-24, y + 12), (-205, y + 12)], 0.07, APRON)
        x_tl = face + 8.8 + 95
        line(mk, [(x_tl, -150), (x_tl, 200)], 0.3, WARN)
        for gy in gates_y:
            rx_ = face + 8.8; nose = rx_ + 26.5; cy = gy + 2.5
            stand(mk, nose, cy, d, x_tl)
            line(mk, [(rx_ + 34, gy + 3), (rx_ + 34, gy - 6)], 0.2, PRED)
            place_v(gse, 'tug', nose - d * 6, cy, d)
            place_v(gse, 'belt', nose + d * 26, cy + d * 4.0, -d)
            place_v(gse, 'cart', nose + d * 27, cy + d * 10.5, -d)
        for gy in (-60.0, -115.0):                                             # 遠端機位
            nose = face + 22; stand(mk, nose, gy, d, x_tl)
            place_v(gse, 'stairs', nose + d * 6, gy - d * 4.0, -d)
            place_v(gse, 'fuel', nose + d * 16, gy + d * 13.0, -d)
        for y in np.arange(-140, 200, 75.0): flood_mast(lights, -200.0, float(y))
    add(mk.obj(f'APT_{apt}_ApronMarkings')); add(gse.obj(f'APT_{apt}_GSE')); add(lights.obj(f'APT_{apt}_ApronLights'))
    for o in objs.values():
        if o.type == 'MESH':
            for p in o.data.polygons: p.use_smooth = False
    return root, objs


# ===========================================================================
# v05（第三輪 V8）：高雄小港、澎湖馬公依 OSM 實際配置的場站（APT_Site_kaohsiung／APT_Site_penghu）
# 資料：tools/blender/data/airport_layout_south_osm.json（Overture Maps 取得之 OSM 圖徵，ODbL 1.0；
#       由 tools/blender/data/make_airport_layout_south.py 產生）。點 = [cross, along] = Blender (x, y)。
# 兩座機場的航廈都在跑道航向右側（+X），空側朝 −X。樓高、立面、空橋判定、塔台（高雄）位置為推估，需驗證。
# ===========================================================================
SOUTH = {k: v for k, v in json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'data', 'airport_layout_south_osm.json'), encoding='utf-8')).items() if not k.startswith('_')}
# 高雄塔台：OSM 未標示，暫放在兩座航廈之間的陸側（推估，需驗證）
SOUTH_TOWER_EST = {'kaohsiung': (860.0, -735.0)}

def poly_area(P):
    return abs(sum(P[i][0] * P[(i + 1) % len(P)][1] - P[(i + 1) % len(P)][0] * P[i][1] for i in range(len(P)))) / 2

def nearest_on_poly(P, x, y):
    """多邊形邊界上離 (x, y) 最近的點與距離"""
    best = None
    for i in range(len(P)):
        (ax, ay), (bx, by) = P[i], P[(i + 1) % len(P)]
        dx, dy = bx - ax, by - ay; L2 = dx * dx + dy * dy
        t = 0.0 if L2 < 1e-9 else max(0.0, min(1.0, ((x - ax) * dx + (y - ay) * dy) / L2))
        px, py = ax + dx * t, ay + dy * t; dd = math.hypot(x - px, y - py)
        if best is None or dd < best[2]: best = (px, py, dd)
    return best

def stand_v(mb, nx_, ny_, vx, vy, lead=60.0):
    """任意方向的機位標線：(nx_, ny_) 機鼻停止點，(vx, vy) 機尾方向（朝滑行線）單位向量"""
    px, py = -vy, vx
    line(mb, [(nx_ + vx * 2, ny_ + vy * 2), (nx_ + vx * lead, ny_ + vy * lead)], 0.3, WARN)
    line(mb, [(nx_ - px * 3.5, ny_ - py * 3.5), (nx_ + px * 3.5, ny_ + py * 3.5)], 0.5, PWHITE)
    x0, y0 = nx_ - vx * 4, ny_ - vy * 4; x1, y1 = nx_ + vx * 44, ny_ + vy * 44
    for s_ in (-20, 20):
        line(mb, [(x0 + px * s_, y0 + py * s_), (x1 + px * s_, y1 + py * s_)], 0.2, PRED)
    line(mb, [(x0 - px * 20, y0 - py * 20), (x0 + px * 20, y0 + py * 20)], 0.2, PRED)

BANDS_TERM = [(0, 1.0, CONC), (1.0, 5.4, GLASS), (5.4, 6.0, ACCENT), (6.0, 7.8, CONC), (7.8, 14.2, GLASS), (14.2, 15.8, CONC)]

def site_osm(apt):
    D = SOUTH[apt]
    root = bpy.data.objects.new(f'APT_Site_{apt}', None); col.objects.link(root)
    root['version'] = 'v05'
    root['source'] = '© OpenStreetMap contributors（ODbL 1.0），經 Overture Maps 2026-12-16.0 取得'
    root['kit_note'] = '原點＝跑道中點；+X＝航向右側；+Y＝航向（glTF −Z）；遊戲端放在 Airport_<id> 群組 (0,0,0)'
    objs = {}
    def add(o, loc=(0, 0, 0), rot=0.0):
        o.location = loc; o.rotation_euler = (0, 0, rot); o.parent = root; o['version'] = 'v05'; objs[o.name] = o; return o
    mk = MB(); gse = MB(); lights = MB(); t = MB(); oth = MB(); hg = MB()
    terms = []
    for b in D['buildings']:
        P = clean(b['poly'])
        if len(P) < 3: continue
        nm = b['name'] or ''; cls = b['class'] or ''
        if '航廈' in nm or '航空站' in nm:
            fl = b['floors'] or 3
            roof = max(15.8, fl * 5.2)
            bands = BANDS_TERM + ([(15.8, roof, GLASS)] if roof > 17 else [])
            building(t, P, bands + [(roof, roof + 1.6, CONC)], roof + 1.6, +1)
            terms.append(P)
        elif cls == 'hangar' or '棚廠' in nm:
            fitted_hangar(hg, P, -1)
        else:
            # 其他場站建物：依 OSM 樓層或用途推估高度（需驗證）
            h = (b['floors'] * 3.6) if b['floors'] else {'parking': 14.0, 'fire_station': 8.0, 'commercial': 12.0, 'transportation': 12.0, 'service': 10.0}.get(cls, 8.0)
            if '塔台' in nm: h = 9.0
            bands = [(0, 1.0, CONC), (1.0, h - 1.2, DARK if cls == 'parking' else CONC), (h - 1.2, h, ACCENT)]
            if h >= 8 and cls != 'parking':
                bands = [(0, 1.0, CONC), (1.0, h * 0.45, GLASS), (h * 0.45, h * 0.55, CONC), (h * 0.55, h - 1.2, GLASS), (h - 1.2, h, CONC)]
            building(oth, P, bands, h, +1, canopy=False, fin_step=12.0)
            if '塔台' in nm:
                xs = [p[0] for p in P]; ys = [p[1] for p in P]
                add(tower(f'Collider_APT_{apt}_Tower', H=36.0), ((min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2, 0), math.pi)
    if apt in SOUTH_TOWER_EST:
        add(tower(f'Collider_APT_{apt}_Tower', H=48.0), (*SOUTH_TOWER_EST[apt], 0), math.pi)
    add(oth.obj(f'Collider_APT_{apt}_Buildings'))
    if hg.bm.faces: add(hg.obj(f'Collider_APT_{apt}_Hangars'))
    # 鋪面：停機坪、直升機坪；滑行道（平行滑行道由遊戲端繪製）為 23 m 寬鋪面＋黃色中心線
    for a in D['aprons']:
        P = clean(a['poly'])
        if len(P) >= 3: flat_poly(mk, P, 0.08 if a['name'] == 'helipad' else 0.10, APRON)
    for tw in D['taxiways']:
        if tw.get('parallel') or tw['kind'] != 'taxiway': continue
        line(mk, tw['line'], 23.0, APRON, z=0.07)
        line(mk, tw['line'], 0.3, WARN)
    # 機位：離航廈邊緣 70 m 內的機門設空橋（固定連通道＋旋轉台），其餘為遠端機位（登機梯）
    nb = 0
    for k, (gx, gy) in enumerate(D['gates']):
        near = min((nearest_on_poly(P, gx, gy) for P in terms), key=lambda q: q[2]) if terms else None
        if near and near[2] < 70.0 and near[2] > 0.5:
            vx, vy = (gx - near[0]) / near[2], (gy - near[1]) / near[2]
            bx, by = near[0] + vx * 2.0, near[1] + vy * 2.0
            rx, ry = near[0] + vx * 14.0, near[1] + vy * 14.0
            fixed_link(t, (bx, by), (rx - vx * 2.8, ry - vy * 2.8))
            nb += 1
            add(jetbridge(f'APT_{apt}_JetBridge_{nb}'), (rx, ry, 0), math.atan2(-vy, -vx))
            nose = (rx + vx * 26.5, ry + vy * 26.5)
            stand_v(mk, nose[0], nose[1], vx, vy)
            if abs(vx) > 0.7:
                f_ = 1 if vx > 0 else -1
                place_v(gse, 'belt', nose[0] + vx * 26, nose[1] + 4.0, -f_)
                place_v(gse, 'cart', nose[0] + vx * 27, nose[1] + 10.5, -f_)
        else:
            vx, vy = -1.0, 0.0                                                 # 遠端機位：機鼻朝陸側（+X）
            stand_v(mk, gx, gy, vx, vy)
            place_v(gse, 'stairs', gx - 6, gy - 4.0, 1)
            if k % 2 == 0: place_v(gse, 'cart', gx - 26, gy + 9.5, 1)
            else: place_v(gse, 'fuel', gx - 18, gy + 13.0, 1)
    add(t.obj(f'Collider_APT_{apt}_Terminals'))
    # 照明桿：沿各停機坪邊緣約每 90 m 一支（推估）
    nm_ = 0
    for a in D['aprons']:
        if a['name'] == 'helipad': continue
        P = clean(a['poly']); acc = 0.0
        for i in range(len(P)):
            (ax, ay), (bx, by) = P[i], P[(i + 1) % len(P)]
            L = math.hypot(bx - ax, by - ay); s_ = 90.0 - acc
            while s_ < L and nm_ < 60:
                flood_mast(lights, ax + (bx - ax) * s_ / L, ay + (by - ay) * s_ / L); nm_ += 1; s_ += 90.0
            acc = (acc + L) % 90.0
    add(mk.obj(f'APT_{apt}_ApronMarkings')); add(gse.obj(f'APT_{apt}_GSE')); add(lights.obj(f'APT_{apt}_ApronLights'))
    for o in objs.values():
        if o.type == 'MESH':
            for p in o.data.polygons: p.use_smooth = False
    return root, objs

sites = {k: site(k) for k in ('songshan', 'hualien', 'kinmen')}
sites.update({k: site_osm(k) for k in ('kaohsiung', 'penghu')})
# v06：主機場場站與停放客機（放在最後，不影響既有場站的亂數序列）
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import airport_main_site
main_root, main_objs, acft, rep['main_info'] = airport_main_site.build(globals())
sites['main'] = (main_root, main_objs)

def tris(o): return sum(len(p.vertices) - 2 for p in o.data.polygons)
rep['tris'] = {k: tris(o) for k, o in parts.items()}
rep['tris'].update({o.name: tris(o) for o in acft.values()})
rep['materials'] = {k: len(o.data.materials) for k, o in parts.items()}
for k, (root, objs) in sites.items():
    rep[f'site_{k}'] = {n: (tris(o), len(o.data.materials)) for n, o in objs.items()}
    rep[f'site_{k}_total'] = {'tris': sum(v[0] for v in rep[f'site_{k}'].values()), 'draw_calls': sum(v[1] for v in rep[f'site_{k}'].values())}
sites['songshan'][0].location = (0, 4000, 0); sites['hualien'][0].location = (0, 8000, 0); sites['kinmen'][0].location = (0, 12000, 0)   # .blend 內分開擺放
sites['kaohsiung'][0].location = (0, 16000, 0); sites['penghu'][0].location = (0, 20000, 0)
sites['main'][0].location = (0, 24000, 0); acft['N'].location = (2000, 0, 0); acft['W'].location = (2100, 0, 0)
bpy.ops.wm.save_as_mainfile(filepath=OUT_BLEND, compress=True)
for o in parts.values(): o.location = (0, 0, 0)
for root, _ in sites.values(): root.location = (0, 0, 0)
for o in acft.values(): o.location = (0, 0, 0)
bpy.ops.export_scene.gltf(filepath=OUT_GLB, export_format='GLB', export_extras=True, export_apply=True,
                          export_image_format='WEBP', export_lights=False, export_cameras=False)
rep['glb_bytes'] = os.path.getsize(OUT_GLB)
print('REPORT', json.dumps(rep, ensure_ascii=False))
