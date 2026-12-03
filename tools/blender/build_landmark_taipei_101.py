# 台北101 v02：以腳本建模（高精細版，造型依公開資料推算，標「需驗證」者為推估值）
# 用法：blender -b --factory-startup -P build_landmark_taipei_101.py -- <out_blend> <out_glb> <tex_dir>
#       或 python3 build_landmark_taipei_101.py <out_blend> <out_glb> <tex_dir>（pip 安裝 bpy 模組）
# 座標：Blender +Z 上、+Y 北；原點在塔基中心地面；1 單位 = 1 m
#
# 對外介面（與 v01 相同，遊戲端 src/scene/taiwanCities.ts 不需修改）：
#   LM_101_LOD0（近景）、LM_101_LOD1（2.5 km 以外）、Collider_LM_taipei_101（不繪製）、根節點 Landmark_taipei_101
#   夜間窗光：帶 emissiveMap 的材質（M_101_Glass、M_101_Podium）由遊戲端依時段開關
#
# 公開資料（Wikipedia／CTBUH）：建築高度 508 m、屋頂約 448–449 m、最高使用樓層約 438 m、地上 101 層；
#   主塔 8 節、每節 8 層、底窄頂寬；藍綠色雙層玻璃帷幕；雙階梯式轉角；塔身與基座交接處每面一枚古錢幣圓盤；
#   如意造型遍布塔身（每個至少 8 m 高）；裙樓為 6 層零售商場、屋頂呈弧形。
# 推估值（需驗證）：樓層高 4.25 m、基座寬 66→50 m、模組寬 44→52 m（外傾約 6.7°）、頂部各段寬度、
#   古錢幣直徑 13 m、轉角如意位置、裙樓平面 150×105 m 與方位（塔東側）。
import bpy, bmesh, math, sys, os, json
import numpy as np
from mathutils import Vector, Matrix

OUT_BLEND, OUT_GLB, TEX = sys.argv[-3], sys.argv[-2], sys.argv[-1]
os.makedirs(TEX, exist_ok=True)
for o in list(bpy.data.objects): bpy.data.objects.remove(o)
for c in list(bpy.data.collections): bpy.data.collections.remove(c)
for m in list(bpy.data.materials): bpy.data.materials.remove(m)
for im in list(bpy.data.images): bpy.data.images.remove(im)
col = bpy.data.collections.new('Landmark_taipei_101'); bpy.context.scene.collection.children.link(col)
rep = {}
rng = np.random.default_rng(101)

# ---------------------------------------------------------------------------
# 尺寸（公尺）
# ---------------------------------------------------------------------------
FH = 4.25                      # 樓層高（需驗證）
Z_BASE_TOP = 24 * FH           # 基座 1–24 樓 → 102 m
Z_MOD0 = 26 * FH               # 25–26 樓為過渡帶（古錢幣）→ 110.5 m
MOD_H = 8 * FH                 # 每節 8 層 → 34 m
Z_MOD_END = Z_MOD0 + 8 * MOD_H # 90 樓頂 → 382.5 m（89 樓室內觀景台公開值約 383 m）
Z_ROOF = 448.0
Z_TIP = 508.0
TILE_U, TILE_V = 24.0, MOD_H   # 帷幕貼圖一格 = 16 跨（1.5 m）× 8 層

# ---------------------------------------------------------------------------
# 貼圖產生（numpy 直接輸出烘焙結果；陣列列 0 = UV v=0）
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

def glass_maps(R=1024):
    """帷幕玻璃：16 跨 × 8 層；直向窗框 0.12 m、樓板窗間牆 0.9 m"""
    v = (np.arange(R) + 0.5) / R; u = (np.arange(R) + 0.5) / R
    U, V = np.meshgrid(u * TILE_U, v * TILE_V)          # 公尺
    bay = 1.5
    fu = (U % bay) / bay; fz = (V % FH) / FH
    bay_i = (U // bay).astype(int); fl_i = (V // FH).astype(int)
    mull = (fu < 0.05) | (fu > 0.97)
    spand = fz < 0.9 / FH
    trans = np.abs(fz - 0.62) < 0.012                   # 橫向分割
    pane_rand = rng.random((8, 16))
    pr = pane_rand[fl_i, bay_i]
    col = np.zeros((R, R, 3), np.float32)
    base = np.array([0.15, 0.34, 0.34], np.float32)
    grad = 0.78 + 0.42 * np.clip((fz - 0.21) / 0.79, 0, 1)          # 天空反射：每片上亮下暗
    col[:] = base * (grad * (0.9 + 0.2 * pr))[..., None]
    col[spand] = [0.10, 0.19, 0.20]
    col[trans] = [0.40, 0.46, 0.46]
    col[mull] = [0.52, 0.58, 0.58]
    hgt = np.zeros((R, R), np.float32)
    hgt[spand] = 0.4; hgt[trans] = 0.6; hgt[mull] = 1.0
    nrm = normal_from_height(hgt, 2.5)
    orm = np.zeros((R, R, 3), np.float32)
    edge = ((fu < 0.09) | (fu > 0.93)) & ~mull
    orm[..., 0] = np.where(edge, 0.75, 1.0)
    orm[..., 1] = np.where(mull, 0.35, np.where(spand, 0.25, 0.07))
    orm[..., 2] = np.where(mull, 0.85, np.where(spand, 0.4, 0.55))
    # 夜間窗光：以 2 跨 × 1 層為單位隨機亮燈，暖白／冷白兩種色溫
    cells = rng.random((8, 8)); temp = rng.random((8, 8)); lvl = 0.35 + 0.45 * rng.random((8, 8))
    ci = np.minimum(bay_i // 2, 7)
    on = (cells[fl_i, ci] < 0.45) & ~mull & ~spand & ~trans
    warm = np.array([1.0, 0.80, 0.52], np.float32); cool = np.array([0.82, 0.90, 1.0], np.float32)
    emi = np.zeros((R, R, 3), np.float32)
    tc = np.where((temp[fl_i, ci] < 0.7)[..., None], warm, cool) * lvl[fl_i, ci][..., None]
    emi[on] = tc[on]
    emi[spand] = [0.02, 0.03, 0.03]
    return col, orm, nrm, emi

def podium_maps(R=512):
    """裙樓：石材外牆 + 每層水平帶狀玻璃（12 m × 5.5 m 一格）"""
    v = (np.arange(R) + 0.5) / R; u = (np.arange(R) + 0.5) / R
    U, V = np.meshgrid(u * 12.0, v * 5.5)
    win = (V > 1.6) & (V < 4.6)
    mull = (U % 2.0) < 0.1
    noise = rng.random((R, R)).astype(np.float32) * 0.04
    col = np.zeros((R, R, 3), np.float32); col[:] = 0.66; col[..., 2] = 0.64
    col += noise[..., None]
    col[win] = [0.14, 0.24, 0.26]; col[win & mull] = [0.5, 0.52, 0.52]
    joint = ((U % 3.0) < 0.03) | ((V % 1.1) < 0.02)
    col[joint & ~win] *= 0.82
    emi = np.zeros((R, R, 3), np.float32)
    emi[win & ~mull] = [1.0, 0.85, 0.62]
    emi[win & ~mull & ((U // 2.0).astype(int) % 5 == 0)] = [0.9, 0.95, 1.0]
    return col, emi

gc, go, gn, ge = glass_maps()
IMG = {'gc': save('T_101_Glass_BaseColor', gc), 'go': save('T_101_Glass_ORM', go, True),
       'gn': save('T_101_Glass_Normal', gn, True), 'ge': save('T_101_Glass_Emission', ge)}
pc, pe = podium_maps()
IMG['pc'] = save('T_101_Podium_BaseColor', pc); IMG['pe'] = save('T_101_Podium_Emission', pe)

# ---------------------------------------------------------------------------
# 材質（glTF PBR：ORM 經 Separate Color，G=粗糙度、B=金屬度）
# ---------------------------------------------------------------------------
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
M_GLASS = mat('M_101_Glass', base=IMG['gc'], orm=IMG['go'], nrm=IMG['gn'], emi=IMG['ge'])
M_FRAME = mat('M_101_Frame', (0.56, 0.63, 0.62), 0.8, 0.35)
M_GOLD = mat('M_101_Ornament', (0.80, 0.68, 0.40), 0.9, 0.3)
M_SPIRE = mat('M_101_Spire', (0.80, 0.82, 0.84), 0.9, 0.28)
M_PODIUM = mat('M_101_Podium', rough=0.6, base=IMG['pc'], emi=IMG['pe'])
M_LIGHT = mat('M_101_ObstructionLight', (1.0, 0.1, 0.05), 0.0, 0.5, emit_rgb=(1.0, 0.08, 0.03), emit_k=3.0)
MATS = [M_GLASS, M_FRAME, M_GOLD, M_SPIRE, M_PODIUM, M_LIGHT]
GLASS, FRAME, GOLD, SPIRE, PODIUM, LIGHT = range(6)

# ---------------------------------------------------------------------------
# 斷面：正方形，四角雙階梯式內縮（每角 6 點，共 24 點，逆時針）
# ---------------------------------------------------------------------------
def profile(w, notched=True, n1=0.06, n2=0.12):
    h = w / 2
    if not notched:
        return [(h, -h), (h, h), (-h, h), (-h, -h)]
    a, b = n1 * w, n2 * w
    q = [(h, -h + b), (h, h - b), (h - a, h - b), (h - a, h - a), (h - b, h - a), (h - b, h)]
    pts = []
    for k in range(4):
        c, s = math.cos(k * math.pi / 2), math.sin(k * math.pi / 2)
        for x, y in q: pts.append((x * c - y * s, x * s + y * c))
    return pts

class MB:
    """單一網格累積器：所有零件寫進同一個 bmesh，最後一次轉成物件（每材質 1 次繪製呼叫）"""
    def __init__(self):
        self.bm = bmesh.new(); self.uv = self.bm.loops.layers.uv.new('UVMap')
    def face(self, vs, mi, uvs=None):
        f = self.bm.faces.new(vs); f.material_index = mi
        if uvs:
            for l, t in zip(f.loops, uvs): l[self.uv].uv = t
        return f
    def ring(self, pts, z):
        return [self.bm.verts.new((x, y, z)) for x, y in pts]
    def side(self, a, b, mi, z0=Z_MOD0):
        """兩圈之間的側面；UV 依周長展開與高度"""
        n = len(a); s0 = 0.0
        for i in range(n):
            j = (i + 1) % n
            seg = (a[j].co.xy - a[i].co.xy).length
            uvs = [(s0 / TILE_U, (a[i].co.z - z0) / TILE_V), ((s0 + seg) / TILE_U, (a[j].co.z - z0) / TILE_V),
                   ((s0 + seg) / TILE_U, (b[j].co.z - z0) / TILE_V), (s0 / TILE_U, (b[i].co.z - z0) / TILE_V)]
            self.face((a[i], a[j], b[j], b[i]), mi, uvs); s0 += seg
    def annulus(self, inner, outer, mi, up=True):
        n = len(inner)
        for i in range(n):
            j = (i + 1) % n
            q = (outer[i], outer[j], inner[j], inner[i])
            self.face(q if up else tuple(reversed(q)), mi)
    def cap(self, r, mi, up=True):
        self.face(r if up else list(reversed(r)), mi)
    def obj(self, name):
        self.bm.normal_update()
        me = bpy.data.meshes.new(name); self.bm.to_mesh(me); self.bm.free()
        for m in MATS: me.materials.append(m)
        o = bpy.data.objects.new(name, me); col.objects.link(o)
        return o

def loft(mb, rings, mi, notched=True, cap_top=None, cap_bot=None):
    """rings: [(z, w), ...]；回傳 (底圈, 頂圈)"""
    rs = [mb.ring(profile(w, notched), z) for z, w in rings]
    for a, b in zip(rs, rs[1:]): mb.side(a, b, mi)
    if cap_top is not None: mb.cap(rs[-1], cap_top, True)
    if cap_bot is not None: mb.cap(rs[0], cap_bot, False)
    return rs[0], rs[-1]

def ledge(mb, z, w, out=0.5, t=0.35, mi=FRAME, notched=True):
    """每層樓板外凸的水平窗台帶（含上下面）"""
    i0 = mb.ring(profile(w, notched), z); o0 = mb.ring(profile(w + 2 * out, notched), z)
    o1 = mb.ring(profile(w + 2 * out, notched), z + t); i1 = mb.ring(profile(w, notched), z + t)
    mb.annulus(i0, o0, mi, up=False); mb.side(o0, o1, mi); mb.annulus(i1, o1, mi, up=True)

def lerp(a, b, t): return a + (b - a) * t

def box(mb, c, s, mi, rotz=0.0):
    r = bmesh.ops.create_cube(mb.bm, size=1.0)
    bmesh.ops.transform(mb.bm, matrix=Matrix.Translation(c) @ Matrix.Rotation(rotz, 4, 'Z') @ Matrix.Diagonal((*s, 1)), verts=r['verts'])
    for f in {f for v in r['verts'] for f in v.link_faces}: f.material_index = mi

def cylinder(mb, c, r1, r2, h, seg, mi):
    r = bmesh.ops.create_cone(mb.bm, cap_ends=True, segments=seg, radius1=r1, radius2=r2, depth=h)
    bmesh.ops.translate(mb.bm, vec=Vector(c), verts=r['verts'])
    for f in {f for v in r['verts'] for f in v.link_faces}: f.material_index = mi

def extrude_poly(mb, pts2d, depth, xf, mi):
    """2D 多邊形（逆時針）沿局部 Z 擠出 depth，xf 為 4×4 放置矩陣"""
    front = [mb.bm.verts.new(xf @ Vector((x, y, depth / 2))) for x, y in pts2d]
    back = [mb.bm.verts.new(xf @ Vector((x, y, -depth / 2))) for x, y in pts2d]
    mb.face(front, mi); mb.face(list(reversed(back)), mi)
    n = len(pts2d)
    for i in range(n):
        j = (i + 1) % n
        mb.face((back[i], back[j], front[j], front[i]), mi)

# 如意雲紋：一條由下往上再向外捲曲的帶狀輪廓（高約 8 m）
def ruyi_outline(height=8.0, width=1.1):
    cl = [(0.0, 0.0), (0.15, 1.6), (0.2, 3.2), (0.0, 4.6)]
    cx, cy, r = 1.55, 5.4, 1.75
    for k in range(13):
        a = math.radians(200 - k * 26)                  # 由左側往上、向外、往下捲
        rr = r * (1 - 0.035 * k)
        cl.append((cx + rr * math.cos(a), cy + rr * math.sin(a)))
    cl = np.array(cl); s = height / (cl[:, 1].max() + width / 2); cl *= s
    nrm = []
    for i in range(len(cl)):
        t = cl[min(i + 1, len(cl) - 1)] - cl[max(i - 1, 0)]; t /= np.linalg.norm(t)
        nrm.append((-t[1], t[0]))
    nrm = np.array(nrm)
    half = np.linspace(width / 2, width / 4, len(cl))[:, None]
    left = cl + nrm * half; right = cl - nrm * half
    return [tuple(p) for p in right] + [tuple(p) for p in left[::-1]]
RUYI = ruyi_outline()

def coin(mb, center, normal_dir, R=6.5, hole=2.0, depth=1.0, seg=32, mi=GOLD):
    """古錢幣：圓盤 + 方孔"""
    zax = Vector(normal_dir).normalized(); xax = Vector((0, 0, 1)).cross(zax).normalized(); yax = zax.cross(xax)
    xf = Matrix((xax, yax, zax)).transposed().to_4x4(); xf.translation = Vector(center)
    outer, inner = [], []
    for k in range(seg):
        a = 2 * math.pi * k / seg
        outer.append((R * math.cos(a), R * math.sin(a)))
        c, s = math.cos(a), math.sin(a); m = max(abs(c), abs(s))
        inner.append((hole * c / m, hole * s / m))
    for zz, up in ((depth / 2, True), (-depth / 2, False)):
        o = [mb.bm.verts.new(xf @ Vector((x, y, zz))) for x, y in outer]
        i = [mb.bm.verts.new(xf @ Vector((x, y, zz))) for x, y in inner]
        for k in range(seg):
            j = (k + 1) % seg
            q = (o[k], o[j], i[j], i[k]); mb.face(q if up else tuple(reversed(q)), mi)
        if up: of, inf = o, i
        else: ob, inb = o, i
    for k in range(seg):
        j = (k + 1) % seg
        mb.face((ob[k], ob[j], of[j], of[k]), mi)          # 外緣
        mb.face((inf[k], inf[j], inb[j], inb[k]), mi)      # 方孔內壁
    # 內外兩道凸緣（錢幣外郭）
    rim_o = [mb.bm.verts.new(xf @ Vector((0.86 * R * math.cos(2 * math.pi * k / seg), 0.86 * R * math.sin(2 * math.pi * k / seg), depth / 2 + 0.25))) for k in range(seg)]
    rim_i = [mb.bm.verts.new(xf @ Vector((0.80 * R * math.cos(2 * math.pi * k / seg), 0.80 * R * math.sin(2 * math.pi * k / seg), depth / 2 + 0.25))) for k in range(seg)]
    for k in range(seg):
        j = (k + 1) % seg
        mb.face((rim_o[k], rim_o[j], rim_i[j], rim_i[k]), mi)

# ---------------------------------------------------------------------------
# LOD0
# ---------------------------------------------------------------------------
mb = MB()
# 基座（1–24 樓）：66 m 向上收至 50 m（需驗證），每層窗台帶
BW0, BW1 = 66.0, 50.0
bw = lambda z: lerp(BW0, BW1, z / Z_BASE_TOP)
loft(mb, [(0, BW0), (Z_BASE_TOP, BW1)], GLASS)
for f in range(1, 24):
    z = f * FH; ledge(mb, z - 0.2, bw(z), out=0.35, t=0.3)
# 過渡帶（25–26 樓）：外凸平台 + 內縮量體 + 每面古錢幣
ledge(mb, Z_BASE_TOP, BW1, out=1.2, t=1.0)
loft(mb, [(Z_BASE_TOP + 1.0, 48.0), (Z_MOD0 - 0.8, 48.0)], FRAME)
ledge(mb, Z_MOD0 - 0.8, 46.0, out=1.0, t=0.8)
for k in range(4):
    a = k * math.pi / 2; d = 24.6
    coin(mb, (math.cos(a) * d, math.sin(a) * d, (Z_BASE_TOP + Z_MOD0) / 2 + 0.2), (math.cos(a), math.sin(a), 0))
# 8 節寶塔式模組（27–90 樓）：每節 8 層、44 → 52 m 外傾（約 6.7°，需驗證）
MW0, MW1 = 44.0, 52.0
corner_ornaments = 0
for i in range(8):
    z0 = Z_MOD0 + i * MOD_H; z1 = z0 + MOD_H
    mw = lambda z: lerp(MW0, MW1, (z - z0) / MOD_H)
    loft(mb, [(z0, MW0), (z1 - 1.4, mw(z1 - 1.4))], GLASS)
    for f in range(1, 8):
        z = z0 + f * FH; ledge(mb, z - 0.2, mw(z), out=0.35, t=0.3)
    # 節頂簷帶：外挑 1.2 m、厚 1.4 m，頂面收回下一節底寬
    top_w = mw(z1 - 1.4)
    r0 = mb.ring(profile(top_w), z1 - 1.4); r1 = mb.ring(profile(top_w + 2.4), z1 - 1.4)
    r2 = mb.ring(profile(top_w + 2.4), z1); r3 = mb.ring(profile(MW0 if i < 7 else 42.0), z1)
    mb.annulus(r0, r1, FRAME, up=False); mb.side(r1, r2, FRAME); mb.annulus(r3, r2, FRAME, up=True)
    # 四角如意（每節 4 個，平面朝向對角線，需驗證）
    for k in range(4):
        a = math.pi / 4 + k * math.pi / 2
        rad = (top_w / 2 - 0.06 * top_w) * math.sqrt(2)          # 雙階轉角的中間階點
        radial = Vector((math.cos(a), math.sin(a), 0))
        tang = Vector((-math.sin(a), math.cos(a), 0))
        xf = Matrix((radial, Vector((0, 0, 1)), tang)).transposed().to_4x4()
        xf.translation = Vector((radial.x * rad, radial.y * rad, z1 - 9.2))
        extrude_poly(mb, RUYI, 0.9, xf, GOLD); corner_ornaments += 1

# 頂部（91–101 樓）：觀景台平台、兩段收分量體、屋頂機房，屋頂 448 m
z = Z_MOD_END
loft(mb, [(z, 42.0), (z + 9.0, 40.0)], GLASS)                     # 91 樓室外觀景台下
ledge(mb, z + 9.0, 40.0, out=1.6, t=0.6)                           # 91 樓觀景平台
for k in range(4):                                                  # 平台欄杆（簡化為薄板）
    a = k * math.pi / 2; c, s = round(math.cos(a)), round(math.sin(a))
    box(mb, (c * 21.4, s * 21.4, z + 10.2), (0.12 if c else 38, 38 if c else 0.12, 1.1), FRAME)
z += 9.6
loft(mb, [(z, 36.0), (z + 26.0, 31.0)], GLASS); z += 26.0          # 92–97 樓（通訊樓層）
ledge(mb, z, 31.0, out=1.0, t=0.8); z += 0.8
loft(mb, [(z, 27.0), (z + 18.0, 23.0)], GLASS); z += 18.0          # 98–100 樓
ledge(mb, z, 23.0, out=0.8, t=0.8); z += 0.8
loft(mb, [(z, 18.0), (Z_ROOF - 3.0, 16.0)], FRAME, notched=False)  # 101 樓
loft(mb, [(Z_ROOF - 3.0, 19.0), (Z_ROOF, 19.0)], FRAME, notched=False, cap_top=FRAME)
rep['top_z_before_roof'] = z
# 尖塔 448 → 508 m：四段收分 + 環 + 避雷針；航空障礙燈
spire = [(Z_ROOF, 470, 3.0, 2.6), (470, 488, 2.2, 1.8), (488, 502, 1.4, 1.0), (502, Z_TIP - 1.0, 0.7, 0.25)]
for za, zb, r1, r2 in spire:
    cylinder(mb, (0, 0, (za + zb) / 2), r1, r2, zb - za, 16, SPIRE)
    cylinder(mb, (0, 0, zb), r2 + 0.6, r2 + 0.6, 0.6, 16, SPIRE)
for zz in (452, 460):
    cylinder(mb, (0, 0, zz), 4.0, 4.0, 1.2, 16, FRAME)
cylinder(mb, (0, 0, Z_TIP - 0.5), 0.12, 0.05, 1.0, 6, SPIRE)
for zz in (Z_TIP - 1.2, 488.6, 470.6):
    cylinder(mb, (0, 0, zz), 0.5 if zz > 500 else 0.35, 0.5 if zz > 500 else 0.35, 0.5, 8, LIGHT)
for k in range(4):                                                  # 屋頂四角障礙燈
    a = math.pi / 4 + k * math.pi / 2
    cylinder(mb, (math.cos(a) * 12.5, math.sin(a) * 12.5, Z_ROOF + 0.4), 0.35, 0.35, 0.6, 8, LIGHT)

# 裙樓（購物中心，6 層，塔東側；平面與方位需驗證）：主體 + 弧形屋頂 + 入口玻璃中庭 + 屋頂如意
PX0, PX1, PY = 20.0, 170.0, 52.5
PH = 6 * 5.5
# 主體四面（UV 依 12 m × 5.5 m 分格）
corners = [(PX0, -PY), (PX1, -PY), (PX1, PY), (PX0, PY)]
bot = [mb.bm.verts.new((x, y, 0)) for x, y in corners]; top = [mb.bm.verts.new((x, y, PH)) for x, y in corners]
s0 = 0.0
for i in range(4):
    j = (i + 1) % 4; seg = (Vector(corners[j]) - Vector(corners[i])).length
    mb.face((bot[i], bot[j], top[j], top[i]), PODIUM,
            [(s0 / 12, 0), ((s0 + seg) / 12, 0), ((s0 + seg) / 12, PH / 5.5), (s0 / 12, PH / 5.5)]); s0 += seg
# 弧形屋頂：沿 X 方向的拱（拱高 9 m），兩端山牆
segs = 16; rise = 9.0
arc = [(-PY + 2 * PY * k / segs, PH + rise * math.sin(math.pi * k / segs)) for k in range(segs + 1)]
w_ = [mb.bm.verts.new((PX0, y, zz)) for y, zz in arc]; e_ = [mb.bm.verts.new((PX1, y, zz)) for y, zz in arc]
for k in range(segs):
    mb.face((w_[k], w_[k + 1], e_[k + 1], e_[k]), FRAME)
mb.face(list(reversed(w_)), PODIUM); mb.face(e_, PODIUM)
for k in range(1, 12):                                              # 屋頂肋條
    x = PX0 + (PX1 - PX0) * k / 12
    box(mb, (x, 0, PH + rise + 0.3), (0.8, 2 * PY * 0.35, 0.6), SPIRE)
# 入口玻璃中庭（北側與塔交接處）
box(mb, (46, -PY - 4, 12), (36, 8, 24), GLASS)
box(mb, (46, -PY - 9, 24.4), (40, 18, 0.8), FRAME)
# 屋頂巨型如意（公開資料：購物中心屋頂有巨大如意造型；尺寸需驗證）
xf = Matrix.Rotation(math.pi / 2, 4, 'X'); xf = Matrix.Translation((112, 0, PH + rise - 1.5)) @ Matrix.Rotation(-math.pi / 2, 4, 'Z') @ xf @ Matrix.Diagonal((2.2, 2.2, 1, 1))
extrude_poly(mb, RUYI, 2.0, xf, GOLD)
# 塔基與廣場：低矮雨遮、地面層入口
for k in (1, 2, 3):                                                 # 東側接裙樓，不設雨遮
    a = k * math.pi / 2 + math.pi
    c, s = round(math.cos(a)), round(math.sin(a))
    box(mb, (c * 36, s * 36, 7.5), (8 if c else 28, 28 if c else 8, 0.8), FRAME)
lod0 = mb.obj('LM_101_LOD0')

# ---------------------------------------------------------------------------
# LOD1（遠景）：保留鋸齒斷面、節簷與尖塔，不含窗台帶與裝飾
# ---------------------------------------------------------------------------
mb1 = MB()
loft(mb1, [(0, BW0), (Z_BASE_TOP, BW1)], GLASS)
loft(mb1, [(Z_BASE_TOP, 48.0), (Z_MOD0, 48.0)], FRAME)
for i in range(8):
    z0 = Z_MOD0 + i * MOD_H
    loft(mb1, [(z0, MW0), (z0 + MOD_H - 1.4, MW1 - 0.33)], GLASS)
    loft(mb1, [(z0 + MOD_H - 1.4, MW1 + 2.0), (z0 + MOD_H, MW1 + 2.0)], FRAME, cap_bot=FRAME, cap_top=FRAME)
loft(mb1, [(Z_MOD_END, 42.0), (Z_MOD_END + 35.6, 31.0)], GLASS)
loft(mb1, [(Z_MOD_END + 35.6, 27.0), (Z_ROOF, 17.0)], GLASS, cap_top=FRAME)
cylinder(mb1, (0, 0, (Z_ROOF + Z_TIP) / 2), 2.8, 0.3, Z_TIP - Z_ROOF, 6, SPIRE)
cylinder(mb1, (0, 0, Z_TIP - 1.2), 0.6, 0.6, 0.6, 6, LIGHT)
for x, y, sx, sy, sz in ((95, 0, 150, 105, PH + 6),):
    box(mb1, (x, y, sz / 2), (sx, sy, sz), PODIUM)
lod1 = mb1.obj('LM_101_LOD1')

# 碰撞體（不繪製）
mbc = MB()
loft(mbc, [(0, BW0), (Z_ROOF, 40.0)], FRAME, notched=False, cap_top=FRAME, cap_bot=FRAME)
coll = mbc.obj('Collider_LM_taipei_101'); coll['collider'] = True; coll.hide_render = True

for o in (lod0, lod1):
    bpy.context.view_layer.objects.active = o; o.select_set(True)
    for p in o.data.polygons: p.use_smooth = False
# 移除未使用的材質槽（減少匯出的空材質）
def prune(o):
    used = sorted({p.material_index for p in o.data.polygons})
    remap = {old: new for new, old in enumerate(used)}
    mats = [o.data.materials[i] for i in used]
    idx = [remap[p.material_index] for p in o.data.polygons]
    o.data.materials.clear()                       # clear() 會把索引歸零，需事後重設
    for m in mats: o.data.materials.append(m)
    o.data.polygons.foreach_set('material_index', idx)
for o in (lod0, lod1, coll): prune(o)

root = bpy.data.objects.new('Landmark_taipei_101', None); col.objects.link(root)
for o in (lod0, lod1, coll): o.parent = root
root['lod_distances_m'] = [0, 2500]
root['version'] = 'v02'
root['note'] = '台北101 v02；LOD0 近景、LOD1 遠景（>2.5 km）；Collider 不繪製；尺寸為公開資料推估，需驗證'
def tris(o): return sum(len(p.vertices) - 2 for p in o.data.polygons)
rep['tris'] = {'LOD0': tris(lod0), 'LOD1': tris(lod1), 'collider': tris(coll)}
rep['materials'] = {'LOD0': len(lod0.data.materials), 'LOD1': len(lod1.data.materials)}
rep['corner_ornaments'] = corner_ornaments
rep['height'] = max(v.co.z for v in lod0.data.vertices)
bpy.ops.wm.save_as_mainfile(filepath=OUT_BLEND, compress=True)
bpy.ops.object.select_all(action='DESELECT')
bpy.ops.export_scene.gltf(filepath=OUT_GLB, export_format='GLB', export_extras=True, export_apply=True,
                          export_image_format='WEBP', export_lights=False, export_cameras=False)
rep['glb_bytes'] = os.path.getsize(OUT_GLB)
print('REPORT', json.dumps(rep, ensure_ascii=False))
