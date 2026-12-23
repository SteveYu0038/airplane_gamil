"""最小 GLB 輸出：網格、點（擺放資料）、材質與內嵌貼圖。建模座標（x 東、y 北、z 上）在此換成 glTF（x、z、−y）。"""
import io
import json
import struct

import numpy as np

F32, U32, U16, U8 = 5126, 5125, 5123, 5121


def gl(v):
    v = np.asarray(v, np.float32)
    return np.stack([v[..., 0], v[..., 2], -v[..., 1]], -1)


class Glb:
    def __init__(self, generator):
        self.j = dict(asset=dict(version='2.0', generator=generator), scene=0, scenes=[dict(nodes=[])], nodes=[], meshes=[], materials=[], textures=[], images=[],
                      samplers=[dict(magFilter=9729, minFilter=9987, wrapS=10497, wrapT=10497)], accessors=[], bufferViews=[], buffers=[{}])
        self.b = io.BytesIO()

    def _view(self, data, target=None):
        while self.b.tell() % 4:
            self.b.write(b'\0')
        v = dict(buffer=0, byteOffset=self.b.tell(), byteLength=len(data))
        if target:
            v['target'] = target
        self.b.write(data)
        self.j['bufferViews'].append(v)
        return len(self.j['bufferViews']) - 1

    def _acc(self, a, ctype, kind, target=34962, norm=False, bounds=False):
        a = np.ascontiguousarray(a)
        d = dict(bufferView=self._view(a.tobytes(), target), componentType=ctype, count=len(a), type=kind)
        if norm:
            d['normalized'] = True
        if bounds:
            d['min'], d['max'] = [float(x) for x in a.min(0)], [float(x) for x in a.max(0)]
        self.j['accessors'].append(d)
        return len(self.j['accessors']) - 1

    def texture(self, name, png):
        self.j['images'].append(dict(name=name, mimeType='image/png', bufferView=self._view(png)))
        self.j['textures'].append(dict(sampler=0, source=len(self.j['images']) - 1))
        return len(self.j['textures']) - 1

    def material(self, name, **kw):
        self.j['materials'].append(dict(name=name, **kw))
        return len(self.j['materials']) - 1

    def node(self, name, mesh=None, t=(0, 0, 0), extras=None):
        n = dict(name=name)
        if mesh is not None:
            n['mesh'] = mesh
        if any(t):
            n['translation'] = [float(x) for x in gl(np.array(t, float))]
        if extras:
            n['extras'] = extras
        self.j['nodes'].append(n)
        self.j['scenes'][0]['nodes'].append(len(self.j['nodes']) - 1)

    def mesh(self, name, v, n, t, c0=None, c1=None, uv=None, material=0):
        # 位置對齊到二的冪次格點（約為外形的 1/8192）：尾數多為 0，meshopt 壓縮率較高
        v = np.asarray(v, np.float64)
        step = 2.0 ** np.floor(np.log2(max(np.ptp(v, axis=0).max(), 1e-6) / 8192))
        v = np.round(v / step) * step
        at = dict(POSITION=self._acc(gl(v), F32, 'VEC3', bounds=True), NORMAL=self._acc(gl(n), F32, 'VEC3'))
        for key, c in (('COLOR_0', c0), ('COLOR_1', c1)):
            if c is not None:
                at[key] = self._acc((np.clip(c, 0, 1) * 255 + 0.5).astype(np.uint8), U8, 'VEC4', norm=True)
        if uv is not None:
            at['TEXCOORD_0'] = self._acc(np.asarray(uv, np.float32), F32, 'VEC2')
        small = len(v) < 65536
        idx = np.asarray(t).ravel().astype(np.uint16 if small else np.uint32)
        prim = dict(attributes=at, indices=self._acc(idx, U16 if small else U32, 'SCALAR', 34963), material=material)
        self.j['meshes'].append(dict(name=name, primitives=[prim]))
        return len(self.j['meshes']) - 1

    def points(self, name, pos, quat, scale, var, c0):
        """擺放資料：位置、旋轉四元數、縮放與亂數、烘焙受光"""
        q = np.asarray(quat, np.float32)
        q = np.stack([q[:, 0], q[:, 2], -q[:, 1], q[:, 3]], -1)
        at = dict(POSITION=self._acc(gl(pos), F32, 'VEC3', bounds=True), _ROT=self._acc(q, F32, 'VEC4'),
                  _SCALE=self._acc(np.stack([scale, var], -1).astype(np.float32), F32, 'VEC2'),
                  COLOR_0=self._acc((np.clip(c0, 0, 1) * 255 + 0.5).astype(np.uint8), U8, 'VEC4', norm=True))
        self.j['meshes'].append(dict(name=name, primitives=[dict(attributes=at, mode=0)]))
        return len(self.j['meshes']) - 1

    def save(self, path):
        while self.b.tell() % 4:
            self.b.write(b'\0')
        bin_ = self.b.getvalue()
        self.j['buffers'][0] = dict(byteLength=len(bin_))
        for k in ('textures', 'images', 'materials'):
            if not self.j[k]:
                del self.j[k]
        js = json.dumps(self.j, ensure_ascii=False, separators=(',', ':')).encode()
        js += b' ' * (-len(js) % 4)
        with open(path, 'wb') as f:
            f.write(struct.pack('<4sII', b'glTF', 2, 12 + 8 + len(js) + 8 + len(bin_)))
            f.write(struct.pack('<I4s', len(js), b'JSON') + js + struct.pack('<I4s', len(bin_), b'BIN\0') + bin_)
