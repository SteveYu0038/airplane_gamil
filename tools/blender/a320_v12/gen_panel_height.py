# A320neo 外觀 v12 細節貼圖：面板線、鉚釘列、檢修口（程序化，依 UV 柵格化的世界座標）
# 第 3 步。用法：python3 -I gen_panel_height.py <r4096.npz> <v11 貼圖資料夾> <輸出資料夾>（輸出 height.npz；需 scipy、Pillow）
# 數值為依一般窄體客機結構比例推估的視覺設計，非 Airbus 官方圖面（需驗證）。
import numpy as np, sys, os
from PIL import Image
from scipy import ndimage as ndi
R=np.load(sys.argv[1]); SRC=sys.argv[2]; OUT=sys.argv[3]; os.makedirs(OUT,exist_ok=True)
pos,nor,oid=R['pos'],R['nor'],R['oid']; names=list(R['names']); S=oid.shape[0]
idx={n:i for i,n in enumerate(names)}
def ids(*pref): return [i for n,i in idx.items() if any(n.startswith(p) for p in pref)]
def mask(*pref): return np.isin(oid,ids(*pref))
x,y,z=pos[...,0],pos[...,1],pos[...,2]; ax_=np.abs(x)
H=np.zeros((S,S),np.float32)      # 高度（公尺，負值＝凹槽）
G=np.zeros((S,S),np.float32)      # 凹槽量（0～1），供 AO 與髒污

# 每個貼圖像素對應的實際尺寸（公尺）
dpx=np.linalg.norm(np.diff(pos,axis=1,append=pos[:,-1:]),axis=-1)
dpy=np.linalg.norm(np.diff(pos,axis=0,append=pos[-1:]),axis=-1)
tex=np.clip(np.minimum(dpx,dpy),0.003,0.05)
tex=ndi.median_filter(np.where(oid>=0,tex,0.01),5)

def groove(m,dist,depth=0.0009,width=0.0032):
    w=np.maximum(width,tex*0.75)
    g=np.exp(-(dist/w)**2)*m
    H[:]=np.where(m,np.minimum(H,-depth*g),H); G[:]=np.maximum(G,g)
def lines_dist(c,pitch,off=0.0):
    t=(c-off)/pitch; return np.abs(t-np.round(t))*pitch
def rivets(m,along,across_dist,pitch=0.035,r=0.0035,depth=0.00025,row_off=0.012):
    # 沿線兩側一列鉚釘（小凹點），只畫在貼圖解析度足夠處
    ok=m&(tex<0.013)
    d1=np.abs(across_dist-row_off); t=along/pitch; da=np.abs(t-np.round(t))*pitch
    rr=np.sqrt(d1**2+da**2); w=np.maximum(r,tex*0.6)
    g=np.exp(-(rr/w)**2)*ok
    H[:]=np.where(ok,H-depth*g,H)

# ---------------- 機身 ----------------
fm=mask('Airbus_Fuselage'); zc=3.71
th=np.arctan2(x,z-zc)            # 0＝正上方
arc=np.abs(th)*1.98              # 自頂部量起的周長
# 環向對接線：前段較密（機鼻蒙皮），其餘約每 2.7 m（推估）
stations=np.array([15.9,14.2,12.4,10.0,7.3,4.6,1.9,-0.8,-3.5,-6.2,-8.9,-11.6,-13.9,-15.6])
dst=np.min(np.abs(y[...,None]-stations[None,None,:]),axis=-1)
groove(fm,dst)
# 縱向搭接線（周長位置，推估：窗帶上下、頂部兩側、腹部兩側）
for a in (0.55,1.62,2.55,3.55,4.6):
    groove(fm&(y<16.4)&(y>-16.6),np.abs(arc-a),depth=0.0006)
# 隔框鉚釘列（約 0.533 m 間距）與縱向桁條鉚釘
fr=lines_dist(y,0.533,0.1)
rivets(fm&(y<15.5)&(y>-15.0),arc,fr,row_off=0.0)
st=lines_dist(arc,0.19)
rivets(fm&(y<15.5)&(y>-15.0),y,st,pitch=0.04,row_off=0.0,depth=0.00015)

# 塗裝底圖上的細線（艙門、貨艙門、檢修口外框）轉成凹槽：黑頂帽轉換只取細線
base=np.asarray(Image.open(os.path.join(SRC,'T_Airbus_Ext_BaseColor.png')).convert('L'),np.float32)[::-1]/255
bh=ndi.grey_closing(base,size=(7,7))-base
liv=mask('Airbus_Fuselage','Airbus_Vertical_Tail','Airbus_Belly_Fairing')
thin=np.clip((bh-0.08)/0.25,0,1)*liv
H[:]=np.minimum(H,-0.0010*thin); G[:]=np.maximum(G,thin)

# ---------------- 翼面類（主翼、水平尾、垂直尾、襟副翼、縫翼、擾流板） ----------------
def wing_like(pref,span_axis,rib=0.55,spars=(0.15,0.62),access=False):
    m=mask(*pref)
    if not m.any(): return
    s=ax_ if span_axis=='x' else z
    # 翼端／翼根封面（法線沿展向）不畫
    m=m&(np.abs(nor[...,0] if span_axis=='x' else nor[...,2])<0.6)
    yy=y; sm=s[m]; ym=yy[m]
    nb=64; edges=np.linspace(sm.min(),sm.max()+1e-6,nb+1)
    b=np.clip(np.digitize(sm,edges)-1,0,nb-1)
    le=np.full(nb,np.nan); te=np.full(nb,np.nan)
    for i in range(nb):
        k=b==i
        if k.any(): le[i]=ym[k].max(); te[i]=ym[k].min()
    ok=~np.isnan(le); c=0.5*(edges[1:]+edges[:-1])
    LE=np.interp(s,c[ok],le[ok]); TE=np.interp(s,c[ok],te[ok])
    chord=np.maximum(LE-TE,0.05); f=(LE-yy)/chord
    s0=s[m].min()+0.5*rib
    groove(m,lines_dist(s,rib,s0),depth=0.0010)
    rivets(m,f*chord,lines_dist(s,rib,s0),row_off=0.0)
    for sp in spars:
        dd=np.abs(f-sp)*chord; groove(m,dd,depth=0.0010); rivets(m,s,dd,row_off=0.012)
        rivets(m,s,dd,row_off=-0.012)
    if access:
        # 下翼面油箱檢修口（橢圓，約 0.45×0.25 m，隔一個肋間一個，推估）
        low=m&(nor[...,2]<-0.3)&(f>0.2)&(f<0.6)
        bay=np.floor((s-s[m].min())/rib); cen=(bay+0.5)*rib+s[m].min()
        ex=(s-cen)/0.22; ey=(f-0.4)*chord/0.13; r=np.sqrt(ex**2+ey**2)
        sel=low&(bay%2==0)&(bay>0)
        groove(sel,np.abs(r-1)*0.13,depth=0.0010)
        sc=np.arctan2(ey,ex); rivets(sel,sc*0.18,(r-1)*0.13,pitch=0.03,row_off=-0.015)
wing_like(['Airbus_Wing_'],'x',access=True)
wing_like(['Airbus_Stabilizer_'],'x',rib=0.5,spars=(0.15,0.65))
wing_like(['Airbus_Vertical_Tail'],'z',rib=0.5,spars=(0.15,0.65))
for p in ['Airbus_Flap_','Airbus_Aileron_','Airbus_Spoiler_','Airbus_Elevator_','Airbus_Slat_','Airbus_Rudder']:
    wing_like([p],'z' if p=='Airbus_Rudder' else 'x',rib=0.45,spars=(0.5,))
wing_like(['Airbus_Sharklet_'],'z',rib=0.6,spars=(0.2,0.7))

# ---------------- 發動機短艙與吊架 ----------------
for side in ('L','R'):
    m=mask('Airbus_EngineNacelle_'+side,'Airbus_EngineIntakeLip_'+side)
    if not m.any(): continue
    cx=np.median(x[m]); cz=np.median(z[m]); ang=np.arctan2(x-cx,z-cz); rad=np.hypot(x-cx,z-cz)
    # 進氣唇口／風扇罩／反推力罩的分界（推估位置，依短艙長度比例）
    ymin,ymax=y[m].min(),y[m].max(); L=ymax-ymin
    for fr_ in (0.86,0.58,0.30):
        groove(m,np.abs(y-(ymin+fr_*L)),depth=0.0010,width=0.0035)
    # 頂部鉸鏈線與底部閂鎖線
    for a0 in (0.0,np.pi):
        dd=np.abs(np.angle(np.exp(1j*(ang-a0))))*rad
        groove(m&(y<ymin+0.86*L),dd,depth=0.0012)
    # 底部閂鎖（小矩形凹槽）
    lat=m&(np.abs(np.angle(np.exp(1j*(ang-np.pi))))*rad<0.06)
    lt=lines_dist(y,0.28,ymin)
    groove(lat&(y>ymin+0.6*L)&(y<ymin+0.84*L),lt,depth=0.0008)
    pm=mask('Airbus_EnginePylon_'+side)
    groove(pm,lines_dist(y,0.6),depth=0.0009); rivets(pm,z,lines_dist(y,0.6),row_off=0.0)

# ---------------- 腹部整流罩、襟翼滑軌整流罩 ----------------
bm=mask('Airbus_Belly_Fairing')
groove(bm,np.minimum(lines_dist(y,0.9),lines_dist(ax_,0.8)),depth=0.0010)
rivets(bm,ax_,lines_dist(y,0.9),row_off=0.0)
ffm=mask('Airbus_FlapFairings_')
groove(ffm,lines_dist(y,0.7),depth=0.0009)

np.savez_compressed(os.path.join(OUT,'height.npz'),H=H,G=G,tex=tex)
print('groove px',(G>0.3).sum())
