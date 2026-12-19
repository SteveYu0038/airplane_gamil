#!/usr/bin/env python3
"""Q4 地表寫實色彩：由 ESA WorldCover 2021 Sentinel-2 中位數合成影像（10 m，RGB）產生地形色彩貼圖。

用法：
  python3 -I tools/world/build_satellite_v01.py <public/world> [預覽資料夾]

需要：rasterio（GDAL）與 Pillow（含 WebP）。資料直接從公開 S3 桶以 HTTP 範圍讀取（COG 金字塔），
不需事先下載整個圖塊；網路需能連到 esa-worldcover-s2.s3.eu-central-1.amazonaws.com。

輸出（public/world/）：
  sat/v01/overview.webp      台灣本島分塊網格全範圍總覽（遠景網格與近景尚未載入時使用）
  sat/v01/t_<ix>_<iz>.webp   每個 10 km 分塊一張 1024²（約 9.8 m／像素遊戲距離）
  sat/v01/region_<id>.webp   金門、澎湖區域（區域內 1:1）
  world_layout_v07.json      由 v06 複製，加上 terrain.satellite 區段（世界資料升版，不原地修改）

資料授權：CC BY 4.0（GeoTIFF 中繼資料 license 欄位；網站條款需驗證）。
署名：ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium
"""
import json
import math
import os
import sys

import numpy as np
from PIL import Image

os.environ.setdefault('GDAL_DISABLE_READDIR_ON_OPEN', 'EMPTY_DIR')
os.environ.setdefault('GDAL_HTTP_MULTIRANGE', 'YES')
os.environ.setdefault('GDAL_HTTP_MERGE_CONSECUTIVE_RANGES', 'YES')
ca = os.path.expanduser('~/.ccr/ca-bundle.crt')
if os.path.exists(ca):
    os.environ.setdefault('CURL_CA_BUNDLE', ca)

import rasterio  # noqa: E402
from rasterio.enums import Resampling  # noqa: E402
from rasterio.windows import from_bounds  # noqa: E402

BUCKET = 'https://esa-worldcover-s2.s3.eu-central-1.amazonaws.com/rgbnir/2021'
ATTRIBUTION = 'ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium'

# 台灣本島投影（與 build_world_v03.py 相同）
H_SCALE = 0.5
REF_LON, REF_LAT = 121.2328, 25.0777
REF_X, REF_Z = 0.0, 1380.0
MX = 111.320 * math.cos(math.radians(24.6)) * 1000 * H_SCALE
MZ = 110.574 * 1000 * H_SCALE

TILE_PX = 1024
OVERVIEW_M_PER_PX = 100.0
REGION_M_PER_PX = 25.0
WEBP_QUALITY = 82

# 色調：L2A 反射率（×10000）→ sRGB。以中央山脈森林中位數（R 295、G 468、B 267）對到遊戲原本森林配色
# （約 sRGB 0.17／0.33／0.17）推得黑點；白點 3000 讓城市與裸地不過曝（遊戲另有光照與色調映射）。
BLACK = np.array([126.0, 20.0, 97.0], dtype=np.float32)  # R, G, B
WHITE = 3000.0
GAMMA = 1 / 1.6
SATURATION = 1.05

_ds_cache = {}


def dataset(lat_i, lon_i):
    key = (lat_i, lon_i)
    if key in _ds_cache:
        return _ds_cache[key]
    folder = 'N%02d' % lat_i
    name = 'ESA_WorldCover_10m_2021_v200_N%02dE%03d_S2RGBNIR.tif' % (lat_i, lon_i)
    try:
        ds = rasterio.open(f'/vsicurl/{BUCKET}/{folder}/{name}')
    except rasterio.errors.RasterioIOError:
        ds = None  # 全海面圖塊不存在
    _ds_cache[key] = ds
    return ds


def read_geo(lon0, lon1, lat0, lat1, w, h):
    """讀取經緯度方框（西、東、南、北）為 h×w×3 反射率；無資料處為 0。"""
    out = np.zeros((3, h, w), dtype=np.float32)
    for lat_i in range(math.floor(lat0), math.floor(lat1 - 1e-9) + 1):
        for lon_i in range(math.floor(lon0), math.floor(lon1 - 1e-9) + 1):
            ds = dataset(lat_i, lon_i)
            if ds is None:
                continue
            a0, a1 = max(lon0, lon_i), min(lon1, lon_i + 1)
            b0, b1 = max(lat0, lat_i), min(lat1, lat_i + 1)
            if a1 <= a0 or b1 <= b0:
                continue
            # 目標像素範圍
            x0 = round((a0 - lon0) / (lon1 - lon0) * w)
            x1 = round((a1 - lon0) / (lon1 - lon0) * w)
            y0 = round((lat1 - b1) / (lat1 - lat0) * h)
            y1 = round((lat1 - b0) / (lat1 - lat0) * h)
            if x1 <= x0 or y1 <= y0:
                continue
            # 以對齊後的像素邊界回推經緯度，避免圖塊接縫半像素位移
            ga0 = lon0 + x0 / w * (lon1 - lon0)
            ga1 = lon0 + x1 / w * (lon1 - lon0)
            gb1 = lat1 - y0 / h * (lat1 - lat0)
            gb0 = lat1 - y1 / h * (lat1 - lat0)
            win = from_bounds(ga0, gb0, ga1, gb1, ds.transform)
            part = ds.read([1, 2, 3], window=win, out_shape=(3, y1 - y0, x1 - x0), resampling=Resampling.average, boundless=True, fill_value=0)
            out[:, y0:y1, x0:x1] = part
    return out.transpose(1, 2, 0)


def tone(refl):
    valid = refl.max(axis=2) > 0
    v = np.clip((refl - BLACK) / (WHITE - BLACK), 0, 1) ** GAMMA
    lum = v @ np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)
    v = np.clip(lum[..., None] + (v - lum[..., None]) * SATURATION, 0, 1)
    img = (v * 255 + 0.5).astype(np.uint8)
    # 無資料（海面外緣）填成近海色，避免黑邊；遊戲中海面另有海洋網格與程序化著色
    img[~valid] = (38, 70, 84)
    return img, float(valid.mean())


def save(img, path):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    Image.fromarray(img).save(path, 'WEBP', quality=WEBP_QUALITY, method=6)
    return os.path.getsize(path)


def main_geo_box(x0, z0, x1, z1):
    lon0 = REF_LON + (x0 - REF_X) / MX
    lon1 = REF_LON + (x1 - REF_X) / MX
    lat1 = REF_LAT - (z0 - REF_Z) / MZ
    lat0 = REF_LAT - (z1 - REF_Z) / MZ
    return lon0, lon1, lat0, lat1


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        sys.exit(1)
    world = sys.argv[1]
    preview = sys.argv[2] if len(sys.argv) > 2 else None
    layout = json.load(open(os.path.join(world, 'world_layout_v06.json'), encoding='utf-8'))
    tiles = layout['terrain']['tiles']
    out_dir = os.path.join(world, 'sat', 'v01')
    stats = {'tiles': 0, 'tile_bytes': 0}

    # 1. 總覽
    gx0, gz0 = tiles['origin_x'], tiles['origin_z']
    gx1 = gx0 + tiles['tile_cols'] * tiles['tile_size_m']
    gz1 = gz0 + tiles['tile_rows'] * tiles['tile_size_m']
    ow = round((gx1 - gx0) / OVERVIEW_M_PER_PX)
    oh = round((gz1 - gz0) / OVERVIEW_M_PER_PX)
    img, _ = tone(read_geo(*main_geo_box(gx0, gz0, gx1, gz1), ow, oh))
    stats['overview_bytes'] = save(img, os.path.join(out_dir, 'overview.webp'))
    if preview:
        os.makedirs(preview, exist_ok=True)
        Image.fromarray(img).resize((ow // 2, oh // 2), Image.LANCZOS).save(os.path.join(preview, 'overview.jpg'), quality=85)
    print('overview', ow, oh, stats['overview_bytes'])

    # 2. 分塊（只輸出有地表資料的分塊）
    size = tiles['tile_size_m']
    sat_tiles = []
    for key in tiles['available']:
        ix, iz = map(int, key.split('_'))
        x0, z0 = gx0 + ix * size, gz0 + iz * size
        img, valid = tone(read_geo(*main_geo_box(x0, z0, x0 + size, z0 + size), TILE_PX, TILE_PX))
        if valid < 0.002:
            continue
        b = save(img, os.path.join(out_dir, f't_{key}.webp'))
        sat_tiles.append(key)
        stats['tiles'] += 1
        stats['tile_bytes'] += b
        print('tile', key, b)

    # 3. 區域（金門、澎湖：區域內 1:1）
    regions_out = []
    for reg in layout['regions']:
        if reg['id'] not in ('kinmen', 'penghu'):
            continue
        g, p = reg['grid'], reg['projection']
        rx = 111.320 * math.cos(math.radians(p['anchor_lat'])) * 1000 * p['horizontal_scale']
        rz = 110.574 * 1000 * p['horizontal_scale']
        x0, z0 = g['origin_x'], g['origin_z']
        x1 = x0 + (g['cols'] - 1) * g['spacing_m']
        z1 = z0 + (g['rows'] - 1) * g['spacing_m']
        lon0 = p['anchor_lon'] + (x0 - p['anchor_game_x']) / rx
        lon1 = p['anchor_lon'] + (x1 - p['anchor_game_x']) / rx
        lat1 = p['anchor_lat'] - (z0 - p['anchor_game_z']) / rz
        lat0 = p['anchor_lat'] - (z1 - p['anchor_game_z']) / rz
        w = round((x1 - x0) / REGION_M_PER_PX)
        h = round((z1 - z0) / REGION_M_PER_PX)
        img, _ = tone(read_geo(lon0, lon1, lat0, lat1, w, h))
        name = f'region_{reg["id"]}.webp'
        b = save(img, os.path.join(out_dir, name))
        if preview:
            Image.fromarray(img).resize((w // 2, h // 2), Image.LANCZOS).save(os.path.join(preview, f'region_{reg["id"]}.jpg'), quality=85)
        regions_out.append({'id': reg['id'], 'file': name, 'min_x': x0, 'min_z': z0, 'max_x': x1, 'max_z': z1})
        stats[f'region_{reg["id"]}_bytes'] = b
        print('region', reg['id'], w, h, b)

    # 4. world_layout_v07
    layout['version'] = 'world_layout_v07'
    layout['terrain']['satellite'] = {
        'path': 'sat/v01/',
        'overview': {'file': 'overview.webp', 'min_x': gx0, 'min_z': gz0, 'max_x': gx1, 'max_z': gz1},
        'tile_px': TILE_PX,
        'tiles': sat_tiles,
        'regions': regions_out,
        'layout': '影像列 0 = 北、欄 0 = 西；像素面積對齊範圍外框（uv = (x − min_x) / 寬, (z − min_z) / 高）',
        'source': 'ESA WorldCover 2021 Sentinel-2 median L2A RGBNIR composite V2.0.0（RGB 波段 B04/B03/B02），10 m',
        'license': 'CC BY 4.0（GeoTIFF 中繼資料；需驗證）',
        'attribution': ATTRIBUTION,
        'note': '色調經黑點、白點、伽瑪與飽和度調整，並依遊戲投影重新取樣，屬修改後資料',
    }
    layout['source']['q4'] = 'Q4 地表色彩：' + ATTRIBUTION + '（CC BY 4.0，需驗證）；tools/world/build_satellite_v01.py'
    with open(os.path.join(world, 'world_layout_v07.json'), 'w', encoding='utf-8') as f:
        json.dump(layout, f, ensure_ascii=False, indent=1)
    print('STATS', json.dumps(stats))


if __name__ == '__main__':
    main()
