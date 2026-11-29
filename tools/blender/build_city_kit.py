# 台灣城市建築套件 v01：共用一張 1024² 圖集（底色＋夜間窗光），所有元件單一材質
# 用法：blender -b --factory-startup -P build_city_kit_v01.py -- <out_blend> <out_glb> <tex_dir> <report_json>
# 座標：Blender +Z 上；元件原點在地面中心；正面（臨街）朝 -Y；1 單位 = 1 m
import bpy, bmesh, math, sys, os, json
import numpy as np
from mathutils import Vector, Matrix

OUT_BLEND, OUT_GLB, TEX, REP = sys.argv[-4], sys.argv[-3], sys.argv[-2], sys.argv[-1]
os.makedirs(TEX, exist_ok=True)
for o in list(bpy.data.objects): bpy.data.objects.remove(o)
col = bpy.data.collections.new('CityKit'); bpy.context.scene.collection.children.link(col)
rng = np.random.default_rng(2026)

# ---------------------------------------------------------------------------
# 圖集：8 × 8 格，每格 128 px；每格對應一種立面模組（1 層 × 1 開間）或材料
# ---------------------------------------------------------------------------
N, T = 8, 128
S = N * T
base = np.zeros((S, S, 3), np.float32)
emis = np.zeros((S, S, 3), np.float32)
yy, xx = np.mgrid[0:T, 0:T] / T          # 0..1（y 由上而下）
TILES = {}
def tile(name, r, c, fn):
    b, e = fn()
    base[r * T:(r + 1) * T, c * T:(c + 1) * T] = b
    emis[r * T:(r + 1) * T, c * T:(c + 1) * T] = e
    TILES[name] = (r, c)
def solid(rgb, noise=0.03):
    a = np.ones((T, T, 3), np.float32) * np.array(rgb, np.float32)
    return a + (rng.random((T, T, 1)).astype(np.float32) - 0.5) * noise
def tiles_wall(rgb):
    a = solid(rgb, 0.02); grout = ((xx * 16) % 1 < 0.08) | ((yy * 24) % 1 < 0.08)
    a[grout] *= 0.9; return a
def window(wall_rgb, grille=False, balcony=False, glass=(0.22, 0.28, 0.33)):
    a = tiles_wall(wall_rgb); e = np.zeros((T, T, 3), np.float32)
    win = (xx > 0.18) & (xx < 0.82) & (yy > 0.18) & (yy < 0.72)
    a[win] = glass; lit = rng.random() < 0.6
    if lit: e[win] = (1.0, 0.82, 0.55)
    frame = win & (((xx - 0.18) % 0.32 < 0.03) | (yy > 0.69))
    a[frame] = (0.75, 0.75, 0.72)
    if grille:  # 鐵窗：外凸格柵
        g = win & (((xx * 20) % 1 < 0.18) | ((yy * 10) % 1 < 0.16))
        a[g] = (0.35, 0.36, 0.38); e[g] = 0
    if balcony:  # 陽台欄杆與下緣
        rail = (yy > 0.72) & (yy < 0.9); a[rail] = np.array(wall_rgb) * 0.82
        a[(yy > 0.72) & (yy < 0.75)] = (0.5, 0.5, 0.5)
    a[yy > 0.92] = np.array(wall_rgb) * 0.7   # 樓板線
    return a, e
def plain(rgb): return tiles_wall(rgb), np.zeros((T, T, 3), np.float32)
def shopfront(wall_rgb):
    a = tiles_wall(wall_rgb); e = np.zeros((T, T, 3), np.float32)
    shutter = (xx > 0.06) & (xx < 0.94) & (yy > 0.3)
    a[shutter] = (0.55, 0.57, 0.6); a[shutter & ((yy * 30) % 1 < 0.25)] = (0.42, 0.44, 0.47)
    sign = (yy > 0.05) & (yy < 0.25) & (xx > 0.06) & (xx < 0.94)
    sc = rng.choice([(0.8, 0.15, 0.12), (0.1, 0.4, 0.75), (0.95, 0.75, 0.1), (0.15, 0.6, 0.3)])
    a[sign] = sc; e[sign] = np.array(sc) * 0.9          # 招牌（無文字）
    return a, e
def arcade(wall_rgb):
    a = tiles_wall(wall_rgb); e = np.zeros((T, T, 3), np.float32)
    opening = (xx > 0.12) & (xx < 0.88) & (yy > 0.25); a[opening] = (0.12, 0.12, 0.13)
    inner = opening & (yy > 0.45) & (xx > 0.2) & (xx < 0.8); a[inner] = (0.3, 0.27, 0.22); e[inner] = (0.9, 0.7, 0.45)
    return a, e
def curtain(tint):
    a = solid(tint, 0.02); e = np.zeros((T, T, 3), np.float32)
    m = ((xx * 4) % 1 < 0.05) | (yy % 1 > 0.9); a[m] = (0.7, 0.72, 0.74)
    pane = ~m; lit = rng.random((4,)) < 0.55; col_i = np.minimum((xx * 4).astype(int), 3)
    e[pane & lit[col_i]] = (0.9, 0.85, 0.7); return a, e
def corrugated(rgb):
    a = solid(rgb, 0.01) * (0.85 + 0.15 * np.sin(xx * math.pi * 24)[..., None]); return a, np.zeros((T, T, 3), np.float32)
def roof_tiles(rgb):
    a = solid(rgb, 0.04) * (0.8 + 0.2 * ((yy * 12) % 1)[..., None]); return a, np.zeros((T, T, 3), np.float32)
def track():
    a = solid((0.72, 0.28, 0.22), 0.03); lines = (yy * 8) % 1 < 0.05; a[lines] = (0.95, 0.95, 0.95); return a, np.zeros((T, T, 3), np.float32)
def ridge():
    a = solid((0.85, 0.3, 0.2), 0.05)
    for k, c in enumerate([(0.1, 0.55, 0.4), (0.95, 0.75, 0.15), (0.2, 0.4, 0.8)]):
        band = (yy > k / 3) & (yy < k / 3 + 0.12); a[band] = c
    return a, np.zeros((T, T, 3), np.float32)

BEIGE, WHITE, GRAY, PINK = (0.80, 0.73, 0.60), (0.88, 0.87, 0.84), (0.62, 0.62, 0.61), (0.82, 0.70, 0.68)
tile('beige_win', 0, 0, lambda: window(BEIGE)); tile('beige_grille', 0, 1, lambda: window(BEIGE, grille=True)); tile('beige_balc', 0, 2, lambda: window(BEIGE, balcony=True)); tile('beige_wall', 0, 3, lambda: plain(BEIGE))
tile('white_win', 1, 0, lambda: window(WHITE)); tile('white_grille', 1, 1, lambda: window(WHITE, grille=True)); tile('white_balc', 1, 2, lambda: window(WHITE, balcony=True)); tile('white_wall', 1, 3, lambda: plain(WHITE))
tile('gray_win', 2, 0, lambda: window(GRAY)); tile('gray_grille', 2, 1, lambda: window(GRAY, grille=True)); tile('shop', 2, 2, lambda: shopfront(GRAY)); tile('arcade', 2, 3, lambda: arcade(GRAY))
tile('pink_win', 0, 4, lambda: window(PINK, grille=True)); tile('pink_wall', 0, 5, lambda: plain(PINK))
tile('curtain_a', 3, 0, lambda: curtain((0.30, 0.42, 0.50))); tile('curtain_b', 3, 1, lambda: curtain((0.42, 0.48, 0.52))); tile('office_band', 3, 2, lambda: window((0.55, 0.56, 0.58), glass=(0.25, 0.32, 0.38)))
tile('metal_blue', 4, 0, lambda: corrugated((0.20, 0.42, 0.68))); tile('metal_green', 4, 1, lambda: corrugated((0.24, 0.55, 0.40))); tile('metal_red', 4, 2, lambda: corrugated((0.55, 0.28, 0.20)))
tile('roof_concrete', 4, 3, lambda: plain((0.55, 0.55, 0.53))); tile('tank', 4, 4, lambda: corrugated((0.82, 0.84, 0.86)))
tile('temple_wall', 5, 0, lambda: plain((0.62, 0.16, 0.12))); tile('temple_roof', 5, 1, lambda: roof_tiles((0.88, 0.48, 0.15))); tile('temple_ridge', 5, 2, ridge); tile('stone', 5, 3, lambda: plain((0.66, 0.64, 0.60)))
tile('track', 6, 0, track); tile('field', 6, 1, lambda: plain((0.30, 0.55, 0.26))); tile('school_win', 6, 2, lambda: window((0.92, 0.86, 0.70), balcony=True)); tile('school_wall', 6, 3, lambda: plain((0.92, 0.86, 0.70)))
def save(name, arr, noncolor=False):
    im = bpy.data.images.new(name, S, S, alpha=False)
    px = np.ones((S, S, 4), np.float32); px[..., :3] = np.clip(arr, 0, 1)
    im.pixels.foreach_set(np.ascontiguousarray(px[::-1]).ravel())
    im.filepath_raw = os.path.join(TEX, name + '.png'); im.file_format = 'PNG'; im.save(); return im
IB = save('T_City_Atlas_BaseColor', base); IE = save('T_City_Atlas_Emission', emis)
MAT = bpy.data.materials.new('M_City_Atlas'); MAT.use_nodes = True
nt = MAT.node_tree; b = nt.nodes['Principled BSDF']
tb = nt.nodes.new('ShaderNodeTexImage'); tb.image = IB; tb.interpolation = 'Closest'
te = nt.nodes.new('ShaderNodeTexImage'); te.image = IE; te.interpolation = 'Closest'
nt.links.new(tb.outputs['Color'], b.inputs['Base Color']); nt.links.new(te.outputs['Color'], b.inputs['Emission Color'])
b.inputs['Emission Strength'].default_value = 1.0; b.inputs['Roughness'].default_value = 0.75

def uv_rect(name):
    r, c = TILES[name]; pad = 2.0 / S
    u0, u1 = c / N + pad, (c + 1) / N - pad
    v1, v0 = 1 - r / N - pad, 1 - (r + 1) / N + pad   # 影像列 0 在上 → UV v 由下往上
    return u0, v0, u1, v1

# ---------------------------------------------------------------------------
# 幾何工具：每個立面依「樓層 × 開間」切成四邊形，每格對應一個圖集格
# ---------------------------------------------------------------------------
class Kit:
    def __init__(self): self.bm = bmesh.new(); self.uv = self.bm.loops.layers.uv.new('UVMap')
    def quad(self, p0, p1, p2, p3, tname):
        vs = [self.bm.verts.new(p) for p in (p0, p1, p2, p3)]
        f = self.bm.faces.new(vs); u0, v0, u1, v1 = uv_rect(tname)
        for l, uv in zip(f.loops, ((u0, v0), (u1, v0), (u1, v1), (u0, v1))): l[self.uv].uv = uv
        return f
    def facade(self, a, bpt, z0, floors, fh, bays, pick):
        """a→b 為牆面底邊（逆時針朝外），pick(floor, bay) 回傳圖集格名稱"""
        a, bpt = Vector(a), Vector(bpt)
        for fl in range(floors):
            for k in range(bays):
                p = a.lerp(bpt, k / bays); q = a.lerp(bpt, (k + 1) / bays)
                za, zb = z0 + fl * fh, z0 + (fl + 1) * fh
                self.quad((p.x, p.y, za), (q.x, q.y, za), (q.x, q.y, zb), (p.x, p.y, zb), pick(fl, k))
    def block(self, cx, cy, w, d, z0, floors, fh, pick, roof='roof_concrete', bay_w=3.4):
        x0, x1, y0, y1 = cx - w / 2, cx + w / 2, cy - d / 2, cy + d / 2
        for a, b2, length in (((x0, y0), (x1, y0), w), ((x1, y0), (x1, y1), d), ((x1, y1), (x0, y1), w), ((x0, y1), (x0, y0), d)):
            self.facade((*a, 0), (*b2, 0), z0, floors, fh, max(1, round(length / bay_w)), pick)
        zt = z0 + floors * fh
        self.quad((x0, y0, zt), (x1, y0, zt), (x1, y1, zt), (x0, y1, zt), roof)
        return zt
    def box(self, cx, cy, z0, w, d, h, side, top):
        x0, x1, y0, y1 = cx - w / 2, cx + w / 2, cy - d / 2, cy + d / 2; z1 = z0 + h
        for a, b2 in (((x0, y0), (x1, y0)), ((x1, y0), (x1, y1)), ((x1, y1), (x0, y1)), ((x0, y1), (x0, y0))):
            self.quad((*a, z0), (*b2, z0), (*b2, z1), (*a, z1), side)
        self.quad((x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1), top)
    def gable(self, cx, cy, z0, w, d, rise, roof, wall, swallow=0.0):
        """沿 X 方向的雙坡屋頂；swallow > 0 時兩端屋脊上翹成燕尾"""
        x0, x1, y0, y1 = cx - w / 2, cx + w / 2, cy - d / 2, cy + d / 2; zr = z0 + rise
        ov = 1.2
        self.quad((x0 - ov, y0 - ov, z0), (x1 + ov, y0 - ov, z0), (x1 + ov, cy, zr), (x0 - ov, cy, zr), roof)
        self.quad((x1 + ov, y1 + ov, z0), (x0 - ov, y1 + ov, z0), (x0 - ov, cy, zr), (x1 + ov, cy, zr), roof)
        for xe, s in ((x0, -1), (x1, 1)):
            v = [self.bm.verts.new(p) for p in ((xe, y0, z0), (xe, y1, z0), (xe, cy, zr))]
            if s < 0: v = [v[1], v[0], v[2]]
            f = self.bm.faces.new(v); uu = uv_rect(wall)
            for l, uv in zip(f.loops, ((uu[0], uu[1]), (uu[2], uu[1]), ((uu[0] + uu[2]) / 2, uu[3]))): l[self.uv].uv = uv
        # 屋脊與燕尾
        self.box(cx, cy, zr - 0.2, w + 2 * ov - 1.0, 0.7, 0.9, 'temple_ridge', 'temple_ridge')
        if swallow > 0:
            for xe in (x0 - ov, x1 + ov):
                sx = -1 if xe < cx else 1
                p = [self.bm.verts.new(q) for q in ((xe - sx * 1.2, cy - 0.35, zr + 0.4), (xe + sx * swallow, cy - 0.35, zr + 0.4 + swallow * 0.9),
                                                     (xe + sx * swallow, cy + 0.35, zr + 0.4 + swallow * 0.9), (xe - sx * 1.2, cy + 0.35, zr + 0.4))]
                f = self.bm.faces.new(p if sx > 0 else list(reversed(p))); uu = uv_rect('temple_ridge')
                for l, uv in zip(f.loops, ((uu[0], uu[1]), (uu[2], uu[1]), (uu[2], uu[3]), (uu[0], uu[3]))): l[self.uv].uv = uv
    def done(self, name):
        bmesh.ops.remove_doubles(self.bm, verts=self.bm.verts, dist=0.001)
        bmesh.ops.recalc_face_normals(self.bm, faces=self.bm.faces)
        me = bpy.data.meshes.new(name); self.bm.to_mesh(me); self.bm.free(); me.materials.append(MAT)
        o = bpy.data.objects.new(name, me); col.objects.link(o); return o

FH = 3.2
def rooftop(k, cx, cy, zt, w, d, metal, tank=True, shed=True):
    if shed:  # 頂樓鐵皮加蓋
        k.box(cx + w * 0.05, cy + d * 0.05, zt, w * 0.7, d * 0.65, 2.9, metal, metal)
    if tank:  # 水塔（不鏽鋼，置於加蓋或樓梯間上）
        k.box(cx - w * 0.28, cy - d * 0.25, zt + (2.9 if shed else 0), 2.4, 2.4, 2.6, 'tank', 'tank')

parts = {}
# 公寓：5 層，米色磁磚，鐵窗與陽台交錯，頂樓藍色鐵皮加蓋
k = Kit(); zt = k.block(0, 0, 16, 13, 0, 5, FH, lambda f, b: 'shop' if f == 0 else ('beige_grille' if (f + b) % 2 else 'beige_balc'))
rooftop(k, 0, 0, zt, 16, 13, 'metal_blue'); parts['TW_Apartment_5F_A'] = k.done('TW_Apartment_5F_A')
k = Kit(); zt = k.block(0, 0, 18, 14, 0, 6, FH, lambda f, b: 'white_grille' if b % 3 else 'white_balc')
rooftop(k, 0, 0, zt, 18, 14, 'metal_green'); parts['TW_Apartment_6F_B'] = k.done('TW_Apartment_6F_B')
k = Kit(); zt = k.block(0, 0, 15, 12, 0, 4, FH, lambda f, b: 'pink_win' if f else 'shop')
rooftop(k, 0, 0, zt, 15, 12, 'metal_red', tank=True); parts['TW_Apartment_4F_C'] = k.done('TW_Apartment_4F_C')
# 透天厝一排（4 戶、高度不一）
k = Kit()
for i, fl in enumerate((4, 3, 4, 5)):
    cx = -9 + i * 6; zt = k.block(cx, 0, 6, 14, 0, fl, FH, lambda f, b: 'shop' if f == 0 else ('gray_grille' if b % 2 else 'white_balc'), bay_w=3.0)
    k.box(cx, 3, zt, 3.0, 3.5, 2.8, 'white_wall', 'roof_concrete')         # 樓梯間
    if i % 2 == 0: k.box(cx - 1.2, -4, zt, 2.0, 2.0, 2.2, 'tank', 'tank')
parts['TW_Townhouse_Row'] = k.done('TW_Townhouse_Row')
# 騎樓街屋：一樓騎樓、二三樓住家
k = Kit(); w, d = 24, 14
zt = k.block(0, 0.0, w, d, 0, 1, 3.8, lambda f, b: 'arcade', bay_w=4.0)
zt = k.block(0, 0.0, w, d, zt, 3, FH, lambda f, b: 'gray_win' if b % 2 else 'gray_grille', bay_w=4.0)
rooftop(k, 0, 0, zt, w, d, 'metal_blue', tank=True); parts['TW_Arcade_Row'] = k.done('TW_Arcade_Row')
# 住宅大樓：20 層
k = Kit(); zt = k.block(0, 0, 30, 22, 0, 20, FH, lambda f, b: 'white_balc' if f % 2 else 'white_win', bay_w=3.8)
k.box(0, 0, zt, 10, 8, 4.5, 'white_wall', 'roof_concrete'); k.box(6, 3, zt, 3, 3, 3, 'tank', 'tank')
parts['TW_Residential_20F'] = k.done('TW_Residential_20F')
# 辦公大樓：28 層玻璃帷幕
k = Kit(); zt = k.block(0, 0, 32, 32, 0, 28, 3.8, lambda f, b: 'curtain_a' if f % 7 else 'office_band', bay_w=4.0)
k.box(0, 0, zt, 14, 14, 5, 'curtain_b', 'roof_concrete'); parts['TW_Office_28F'] = k.done('TW_Office_28F')
# 廟宇：前殿＋正殿，紅牆紅柱、橘色琉璃瓦、燕尾脊，前有廟埕
k = Kit()
k.box(0, -10, 0, 30, 40, 0.4, 'stone', 'stone')                               # 廟埕與台基
k.box(0, 0, 0.4, 22, 10, 6, 'temple_wall', 'temple_wall')                     # 前殿
k.gable(0, 0, 6.4, 22, 10, 4.0, 'temple_roof', 'temple_wall', swallow=2.2)
k.box(0, 14, 0.4, 26, 14, 7.5, 'temple_wall', 'temple_wall')                  # 正殿
k.gable(0, 14, 7.9, 26, 14, 5.0, 'temple_roof', 'temple_wall', swallow=2.8)
k.box(0, 14, 7.9 + 5.0 + 0.5, 6, 3, 2.0, 'temple_ridge', 'temple_ridge')      # 屋脊中央寶塔
for x in (-8, -3, 3, 8):
    k.box(x, -5.6, 0.4, 0.8, 0.8, 6, 'temple_wall', 'temple_wall')            # 簷柱
k.box(0, -18, 0.4, 2.2, 2.2, 1.6, 'stone', 'stone')                           # 香爐
parts['TW_Temple'] = k.done('TW_Temple')
# 校園：口字形 4 層校舍＋紅色 PU 跑道與草地
k = Kit()
for cx, cy, w, d in ((0, 40, 90, 14), (-38, 15, 14, 50), (38, 15, 14, 50)):
    zt = k.block(cx, cy, w, d, 0, 4, 3.4, lambda f, b: 'school_win' if b % 3 else 'school_wall', bay_w=4.0)
    k.box(cx, cy, zt, w, d, 0.5, 'metal_green', 'metal_red')
k.quad((-60, -95, 0.15), (60, -95, 0.15), (60, -5, 0.15), (-60, -5, 0.15), 'track')
k.quad((-48, -85, 0.2), (48, -85, 0.2), (48, -15, 0.2), (-48, -15, 0.2), 'field')
parts['TW_School'] = k.done('TW_School')

def tris(o): return sum(len(p.vertices) - 2 for p in o.data.polygons)
def dims(o):
    vs = [v.co for v in o.data.vertices]
    return [round(max(v[i] for v in vs) - min(v[i] for v in vs), 1) for i in range(3)]
rep = {'tris': {k2: tris(o) for k2, o in parts.items()}, 'dims': {k2: dims(o) for k2, o in parts.items()}}
x = 0
for o in parts.values(): o.location = (x, 0, 0); x += 160
bpy.ops.wm.save_as_mainfile(filepath=OUT_BLEND, compress=True)
for o in parts.values(): o.location = (0, 0, 0)
bpy.ops.export_scene.gltf(filepath=OUT_GLB, export_format='GLB', export_extras=True, export_apply=True,
                          export_image_format='WEBP', export_lights=False, export_cameras=False)
rep['glb_bytes'] = os.path.getsize(OUT_GLB)
json.dump(rep, open(REP, 'w'), ensure_ascii=False, indent=1)
print('REPORT', json.dumps(rep['tris']), rep['glb_bytes'])
