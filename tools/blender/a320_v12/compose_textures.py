# 由高度圖合成 v12 法線／ORM／底色貼圖（與 v11 原貼圖疊加）
# 第 4 步。用法：python3 -I compose_textures.py <r4096.npz> <height.npz> <v11 貼圖資料夾> <輸出資料夾>
# 輸出 T_Airbus_Ext_{Normal,ORM,BaseColor}_v12.png；法線為 OpenGL 方向（綠＝UV v 向上），與 glTF 相同
import numpy as np, sys, os
from PIL import Image
from scipy import ndimage as ndi
R=np.load(sys.argv[1]); D=np.load(sys.argv[2]); SRC=sys.argv[3]; OUT=sys.argv[4]
pos,oid=R['pos'],R['oid']; H,G,tex=D['H'],D['G'],D['tex']; S=H.shape[0]
valid=oid>=0
def nb(a,dy,dx): return np.roll(np.roll(a,-dy,0),-dx,1)
def grad(axis):
    dy,dx=(0,1) if axis=='u' else (1,0)
    hp,hm=nb(H,dy,dx),nb(H,-dy,-dx); pp,pm=nb(pos,dy,dx),nb(pos,-dy,-dx); op,om=nb(oid,dy,dx),nb(oid,-dy,-dx)
    sp=np.linalg.norm(pp-pos,axis=-1); sm=np.linalg.norm(pos-pm,axis=-1)
    okp=(op==oid)&(sp<4*tex)&(sp>1e-5); okm=(om==oid)&(sm<4*tex)&(sm>1e-5)
    g=np.zeros_like(H)
    both=okp&okm; g[both]=((hp-hm)/(sp+sm))[both]
    only=okp&~okm; g[only]=((hp-H)/sp)[only]
    only=okm&~okp; g[only]=((H-hm)/sm)[only]
    return g*valid
gu,gv=grad('u'),grad('v')
k=1.0
n=np.stack([-gu*k,-gv*k,np.ones_like(H)],-1); n/=np.linalg.norm(n,axis=-1,keepdims=True)
# 原法線圖（Blender 方向：列 0＝v 最下）
on=np.asarray(Image.open(os.path.join(SRC,'T_Airbus_Ext_Normal.png')).convert('RGB'),np.float32)[::-1]/127.5-1
# 疊加（UDN）
c=np.stack([on[...,0]+n[...,0],on[...,1]+n[...,1],on[...,2]],-1); c/=np.linalg.norm(c,axis=-1,keepdims=True)
c=np.where(valid[...,None],c,on)
def save(a,name):  # a：Blender 方向 float 0..1 或 uint8
    Image.fromarray(a[::-1]).save(os.path.join(OUT,name))
save(np.clip((c+1)*127.5+0.5,0,255).astype(np.uint8),'T_Airbus_Ext_Normal_v12.png')
# ORM：R＝遮蔽（凹槽變暗），G＝粗糙度（凹槽略粗），B＝金屬度不變
orm=np.asarray(Image.open(os.path.join(SRC,'T_Airbus_Ext_ORM.png')).convert('RGB'),np.float32)[::-1]
Gs=ndi.gaussian_filter(G,1.0)
orm[...,0]*=1-0.30*Gs; orm[...,1]=np.minimum(255,orm[...,1]+30*Gs)
save(np.clip(orm+0.5,0,255).astype(np.uint8),'T_Airbus_Ext_ORM_v12.png')
bc=np.asarray(Image.open(os.path.join(SRC,'T_Airbus_Ext_BaseColor.png')).convert('RGB'),np.float32)[::-1]
bc*=(1-0.07*Gs)[...,None]
save(np.clip(bc+0.5,0,255).astype(np.uint8),'T_Airbus_Ext_BaseColor_v12.png')
hv=np.clip(0.5+H/0.0025,0,1); save((hv*255).astype(np.uint8),'height_preview.png')
print('done')
