# A320neo v12 第 1 步：匯出外觀網格（材質 M_Airbus_Exterior）的三角形世界座標、UV、面法線
# 用法：python -I dump_uv_mesh.py <v11 .blend> <輸出 ext.npz>（bpy 5.3）
import bpy, sys, numpy as np
bpy.ops.wm.open_mainfile(filepath=sys.argv[-2])
names=[]
P=[];UV=[];N=[];OID=[]
for o in bpy.data.objects:
    if o.type!='MESH' or not o.data.materials or o.data.materials[0] is None or o.data.materials[0].name!='M_Airbus_Exterior': continue
    me=o.data; me.calc_loop_triangles()
    uvl=me.uv_layers.active.data
    mw=o.matrix_world; nm=mw.to_3x3().inverted().transposed()
    co=np.array([(mw@v.co)[:] for v in me.vertices],dtype=np.float32)
    lt=me.loop_triangles
    vi=np.array([t.vertices[:] for t in lt]); li=np.array([t.loops[:] for t in lt])
    uv=np.array([d.uv[:] for d in uvl],dtype=np.float32)
    P.append(co[vi]); UV.append(uv[li]); 
    nn=np.array([(nm@t.normal).normalized()[:] for t in lt],dtype=np.float32); N.append(nn)
    OID.append(np.full(len(lt),len(names))); names.append(o.name)
    bb=co.min(0),co.max(0); print(o.name,len(lt),np.round(bb[0],2),np.round(bb[1],2))
np.savez(sys.argv[-1],P=np.concatenate(P),UV=np.concatenate(UV),N=np.concatenate(N),OID=np.concatenate(OID),names=np.array(names))
