# 世界地形 v02（v01 + 進場走廊地形壓低）：由 Copernicus GLO-90 產生遊戲用高度圖、地表分類圖與配置資料
# 用法：blender -b --factory-startup -P build_world_v01.py -- <dem_dir> <out_dir>
# 規則：水平縮為真實 0.5 倍（城市、跑道、建築維持 1:1），垂直 0.8 倍；北台灣（桃園—台北—宜蘭—花蓮）
import bpy, numpy as np, json, sys, os, math
DEM, OUT = sys.argv[-2], sys.argv[-1]; os.makedirs(OUT, exist_ok=True)
H_SCALE, V_SCALE = 0.5, 0.8
REF_LON, REF_LAT = 121.2328, 25.0777       # 主機場（桃園機場位置）對應遊戲跑道中心 (0, 1380)
REF_X, REF_Z = 0.0, 1380.0
KM_LON = 111.320*math.cos(math.radians(24.6)); KM_LAT = 110.574
MX = KM_LON*1000*H_SCALE; MZ = KM_LAT*1000*H_SCALE     # 每度對應遊戲公尺
def to_game(lon, lat): return (REF_X+(lon-REF_LON)*MX, REF_Z+(REF_LAT-lat)*MZ)
def to_geo(x, z): return (REF_LON+(x-REF_X)/MX, REF_LAT-(z-REF_Z)/MZ)
SP=50.0; X0,X1=-11800.0,36200.0; Z0,Z1=-12000.0,66400.0
cols=int((X1-X0)/SP)+1; rows=int((Z1-Z0)/SP)+1
# ---- 讀 DEM（Blender 影像列 0 在南側） ----
tiles=[]
for lat in (23,24,25):
    im=bpy.data.images.load(os.path.join(DEM,f'Copernicus_DSM_COG_30_N{lat}_00_E121_00_DEM.tif')); im.colorspace_settings.name='Non-Color'
    w,h=im.size; a=np.empty(w*h*4,dtype=np.float32); im.pixels.foreach_get(a); tiles.append(a.reshape(h,w,4)[:,:,0].copy())
dem=np.vstack(tiles)    # 列 0 = 北緯 23.0，往上到 26.0
xs=X0+np.arange(cols)*SP; zs=Z0+np.arange(rows)*SP
X,Z=np.meshgrid(xs,zs)     # rows: 北→南（z 由小到大）
lon,lat=to_geo(X,Z)
r=(lat-23.0)*1200-0.5; c=(lon-121.0)*1200-0.5
r0=np.clip(np.floor(r).astype(int),0,dem.shape[0]-2); c0=np.clip(np.floor(c).astype(int),0,dem.shape[1]-2)
fr=np.clip(r-r0,0,1); fc=np.clip(c-c0,0,1)
e=(dem[r0,c0]*(1-fr)*(1-fc)+dem[r0+1,c0]*fr*(1-fc)+dem[r0,c0+1]*(1-fr)*fc+dem[r0+1,c0+1]*fr*fc)
def blur(a,k):
    p=np.pad(a,k,mode='edge'); s=p.cumsum(0).cumsum(1); s=np.pad(s,((1,0),(1,0)))
    n=2*k+1; return (s[n:,n:]-s[:-n,n:]-s[n:,:-n]+s[:-n,:-n])/(n*n)
land=(e>0.5).astype(np.float32)
# 去除海中雜訊與內陸 0 m 小洞：以 3x3 平滑後重新判定
land=(blur(land,1)>0.5).astype(np.float32)
h=e*V_SCALE
# 海床：離岸越遠越深（最深 -45 m）
lb=blur(land,24)
h=np.where(land>0.5,np.maximum(h,0.6),-3-42*(1-lb)**1.2)
# ---- 城市區：限低地，平滑掉 DSM 中的建物與樹冠 ----
# (名稱, 經度, 緯度, 半徑 km（真實）, 城市所在最高地面高度 m（真實）)
CITIES=[('台北盆地',121.530,25.050,9.0,60),('板橋新莊',121.450,25.020,5.0,60),('桃園',121.310,24.990,5.0,200),('中壢',121.220,24.960,4.0,230),
        ('基隆',121.740,25.130,2.5,60),('淡水',121.445,25.170,2.0,60),('宜蘭',121.750,24.750,3.0,30),('羅東',121.770,24.680,2.5,30),('花蓮',121.600,23.980,3.0,60)]
urban=np.zeros_like(h); low=blur(h,6)
for name,lo,la,rk,emax in CITIES:
    gx,gz=to_game(lo,la); d=np.hypot(X-gx,Z-gz)/(rk*1000*H_SCALE)
    urban=np.maximum(urban,np.clip(1.4-d,0,1)*(low<emax*V_SCALE))
urban=urban*(land>0.5)
hs=blur(h,4); h=np.where(urban>0,h*(1-urban)+np.minimum(hs,low+8)*urban,h)
# ---- 機場：主機場（現有跑道 x=0、z -120..2880、航向 360°）、松山、花蓮 ----
def airport(name, lon, lat, heading, length, width, elev):
    gx,gz=(REF_X,REF_Z) if name=='main' else to_game(lon,lat)
    return {'id':name,'x':round(gx,1),'z':round(gz,1),'heading_deg':heading,'length_m':length,'width_m':width,'elevation_m':elev}
AIR=[airport('main',REF_LON,REF_LAT,360.0,3000,45,8.0),
     airport('songshan',121.5525,25.0694,96.0,2605,60,6.0),
     airport('hualien',121.6178,24.0231,28.0,2750,45,14.0)]
apt=np.zeros_like(h)
for a in AIR:
    t=math.radians(a['heading_deg']); fx,fz=math.sin(t),-math.cos(t)          # 航向 → 遊戲座標（北 = -Z）
    dx=X-a['x']; dz=Z-a['z']; along=dx*fx+dz*fz; across=-dx*fz+dz*fx
    if a['id']=='main': along=Z-a['z']; across=X-a['x']      # 主機場沿用程式既有形狀
    ra=np.abs(along)-(a['length_m']/2+400); rc=np.abs(across)-(350 if a['id']!='main' else 250)
    dist=np.maximum(np.maximum(ra,rc),0)
    f=np.clip(1-dist/600,0,1); f=f*f*(3-2*f)
    h=h*(1-f)+a['elevation_m']*f; apt=np.maximum(apt,(np.maximum(ra,rc)<0).astype(np.float32))
    land=np.maximum(land,(f>0.5).astype(np.float32))
# ---- v02：進場走廊（使用者 2026-11-30 決定）----
# 只處理被縮製山地擋住的松山 28 跑道（自東側進場）。進場走廊自跑道頭外 60 m 起，內緣半寬 150 m、兩側各以 15% 向外擴張
# （走廊形狀參考 ICAO Annex 14 進場面，需驗證）。走廊內地形壓到「3° 下滑道下方 120 m」以下，但不低於 2% 進場面，
# 以保留越障餘裕又避免削出過深的峽谷；走廊外 600 m 平滑過渡，再往外維持原樣。
CARVE_ENDS = {('songshan', -1)}
GLIDE_MARGIN = 120.0
APPROACH_SLOPE, START, HALF0, DIVERGE, LENGTH, BLEND = 0.02, 60.0, 150.0, 0.15, 15000.0, 600.0
carved = {}
for a in AIR:
    for sgn in (1, -1):
        if (a['id'], sgn) not in CARVE_ENDS: continue
        t = math.radians(a['heading_deg']); fx, fz = math.sin(t) * sgn, -math.cos(t) * sgn   # 落地方向
        thx, thz = a['x'] - fx * a['length_m'] / 2, a['z'] - fz * a['length_m'] / 2
        dx, dz = X - thx, Z - thz
        back = -(dx * fx + dz * fz)                  # 跑道頭往外（進場方向後方）的距離
        side = np.abs(-dx * fz + dz * fx)
        d = back - START
        half = HALF0 + np.maximum(d, 0) * DIVERGE
        glide = a['elevation_m'] + 15.0 + np.maximum(back, 0) * math.tan(math.radians(3.0))
        surf = np.maximum(a['elevation_m'] + np.maximum(d, 0) * APPROACH_SLOPE, glide - GLIDE_MARGIN)
        inside = (d >= -START) & (d <= LENGTH)
        w = np.clip(1 - (side - half) / BLEND, 0, 1) * inside
        w = w * w * (3 - 2 * w)
        tgt = np.minimum(h, surf)
        before = h.copy()
        h = np.where((w > 0) & (land > 0.5), h * (1 - w) + tgt * w, h)
        carved[a['id'] + ('_fwd' if sgn > 0 else '_rev')] = round(float((before - h).max()), 1)
print('CARVED', carved)
# ---- 地表分類 ----
gzz,gxx=np.gradient(h,SP); slope=np.hypot(gxx,gzz)
LC=np.full(h.shape,4,np.uint8)                       # 4 森林
LC[(h<200)&(slope<0.05)]=2                            # 2 農田（稻田、魚塭）
LC[(land>0.5)&(lb<0.93)&(h<6)]=1                     # 1 海岸沙灘
LC[urban>0.35]=3                                     # 3 城市
LC[h>2300]=5                                         # 5 高山草原／岩壁
LC[apt>0]=7                                          # 7 機場
LC[land<0.5]=0                                       # 0 海
# ---- 輸出 ----
enc=np.clip(np.round((h+100.0)*10.0),0,65535).astype('<u2')
enc.tofile(os.path.join(OUT,'world_height_v02.bin')); LC.tofile(os.path.join(OUT,'world_landcover_v02.bin'))
LANDMARKS=[('taipei_101','台北101',121.5645,25.0340),('yangmingshan','陽明山（七星山）',121.5480,25.1720),('keelung_harbor','基隆港',121.7430,25.1330),
           ('tamsui_estuary','淡水河口',121.4100,25.1830),('xueshan_range','雪山山脈（棲蘭一帶）',121.5000,24.6000),('nanhu_dashan','南湖大山',121.4390,24.3610),
           ('taroko_gorge','太魯閣峽谷口',121.6200,24.1580),('qingshui_cliff','清水斷崖',121.6600,24.2300),('lanyang_plain','蘭陽平原',121.7500,24.7000),
           ('guishan_island','龜山島',121.9530,24.8430),('hualien_city','花蓮市區',121.6010,23.9770),('taoyuan_city','桃園市區',121.3010,24.9930)]
def gh(x,z):
    j=int(round((x-X0)/SP)); i=int(round((z-Z0)/SP))
    return float(h[min(max(i,0),rows-1),min(max(j,0),cols-1)])
lm=[]
for code,name,lo,la in LANDMARKS:
    x,z=to_game(lo,la); lm.append({'id':code,'name':name,'x':round(x,1),'z':round(z,1),'ground_m':round(gh(x,z),1),'lon':lo,'lat':la})
SOUND=[{'id':'airport_'+a['id'],'type':'airport','x':a['x'],'z':a['z'],'radius_m':1800} for a in AIR]
SOUND+=[{'id':'city_'+str(i),'type':'city','name':n,'x':round(to_game(lo,la)[0],1),'z':round(to_game(lo,la)[1],1),'radius_m':round(rk*1000*H_SCALE,0)} for i,(n,lo,la,rk,_) in enumerate(CITIES)]
meta={'version':'world_v02','generated':'2026-11-29',
 'grid':{'origin_x':X0,'origin_z':Z0,'spacing_m':SP,'cols':cols,'rows':rows,'row_order':'row 0 = 最北（z 最小），往南遞增；col 0 = 最西（x 最小）'},
 'height_encoding':{'file':'world_height_v02.bin','type':'uint16 little-endian','decode':'height_m = value / 10 - 100'},
 'landcover_encoding':{'file':'world_landcover_v02.bin','type':'uint8','classes':{'0':'海','1':'海岸沙灘','2':'農田（稻田、魚塭）','3':'城市','4':'森林','5':'高山草原與岩壁','7':'機場'}},
 'projection':{'type':'局部等距圓柱，主機場為參考點','ref_lon':REF_LON,'ref_lat':REF_LAT,'ref_game_x':REF_X,'ref_game_z':REF_Z,
   'horizontal_scale':H_SCALE,'vertical_scale':V_SCALE,'axes':'+X = 東、-Z = 北、+Y = 上；單位公尺',
   'note':'地理位置水平縮為 0.5 倍，但跑道、建築、飛機維持 1:1；高度 0.8 倍。為相對參照，非精確測繪。'},
 'airports':AIR,'landmarks':lm,'sound_zones':SOUND,
 'collider_naming':{'building':'Collider_Bldg_<資產代碼>_<編號>','landmark':'Collider_LM_<地標代碼>','airport':'Collider_APT_<機場代碼>_<物件>'},
 'source':{'dem':'Copernicus DEM GLO-90（ESA，Copernicus 計畫）','access':'https://registry.opendata.aws/copernicus-dem/','accessed':'2026-11-29',
   'attribution':'produced using Copernicus WorldDEM-90 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved'},
 'stats':{'height_min':float(h.min()),'height_max':float(h.max()),'land_ratio':float((land>0.5).mean()),'urban_cells':int((LC==3).sum())}}
json.dump(meta,open(os.path.join(OUT,'world_layout_v02.json'),'w'),ensure_ascii=False,indent=1)
# ---- 預覽圖：山影＋分類色 ----
pal={0:(0.20,0.42,0.62),1:(0.85,0.80,0.62),2:(0.55,0.70,0.35),3:(0.62,0.60,0.58),4:(0.22,0.42,0.22),5:(0.55,0.52,0.45),7:(0.15,0.15,0.15)}
rgb=np.zeros(h.shape+(3,),np.float32)
for k,v in pal.items(): rgb[LC==k]=v
nx=-gxx; nz=-gzz; ny=np.ones_like(h)*1.0; n=np.sqrt(nx*nx+ny*ny+nz*nz); L=np.array([-0.5,0.7,-0.5]); L/=np.linalg.norm(L)
shade=np.clip((nx*L[0]+ny*L[1]+nz*L[2])/n,0,1)*0.75+0.35
rgb=np.clip(rgb*shade[...,None],0,1)
img=bpy.data.images.new('preview',cols,rows,alpha=False); px=np.ones((rows,cols,4),np.float32); px[...,:3]=rgb[::-1]
img.pixels.foreach_set(px.ravel()); img.filepath_raw=os.path.join(OUT,'world_preview_v02.png'); img.file_format='PNG'; img.save()
print('DONE',json.dumps(meta['stats']),cols,rows)
