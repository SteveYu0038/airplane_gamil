# A320neo v12 第 2 步：將外觀網格依 UV 柵格化成 4096² 的世界座標／法線／物件編號圖
# 用法：python3 -I raster_uv.py <ext.npz> <輸出 r4096.npz> [解析度]
import numpy as np, sys
d=np.load(sys.argv[1]); S=int(sys.argv[3]) if len(sys.argv)>3 else 4096
P,UV,N,OID=d['P'],d['UV'],d['N'],d['OID']
pos=np.zeros((S,S,3),np.float32); nor=np.zeros((S,S,3),np.float32); oid=np.full((S,S),-1,np.int16); cnt=np.zeros((S,S),np.uint8)
for t in range(len(P)):
    uv=UV[t]*S-0.5  # 像素中心
    x0=int(max(0,np.floor(uv[:,0].min()))); x1=int(min(S-1,np.ceil(uv[:,0].max())))
    y0=int(max(0,np.floor(uv[:,1].min()))); y1=int(min(S-1,np.ceil(uv[:,1].max())))
    if x1<x0 or y1<y0: continue
    xs,ys=np.meshgrid(np.arange(x0,x1+1),np.arange(y0,y1+1))
    (ax,ay),(bx,by),(cx,cy)=uv
    den=(by-cy)*(ax-cx)+(cx-bx)*(ay-cy)
    if abs(den)<1e-9: continue
    w0=((by-cy)*(xs-cx)+(cx-bx)*(ys-cy))/den; w1=((cy-ay)*(xs-cx)+(ax-cx)*(ys-cy))/den; w2=1-w0-w1
    e=-0.02/ max(1.0,abs(den))**0.5
    m=(w0>=e)&(w1>=e)&(w2>=e)
    if not m.any(): continue
    yy,xx=ys[m],xs[m]
    p=w0[m,None]*P[t,0]+w1[m,None]*P[t,1]+w2[m,None]*P[t,2]
    pos[yy,xx]=p; nor[yy,xx]=N[t]; oid[yy,xx]=OID[t]; cnt[yy,xx]=np.minimum(cnt[yy,xx]+1,255)
np.savez_compressed(sys.argv[2],pos=pos,nor=nor,oid=oid,cnt=cnt,names=d['names'])
print('covered',(oid>=0).mean(),'overlap>1',(cnt>1).mean())
