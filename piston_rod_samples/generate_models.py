# Python 3 + cadquery==2.8.0; run from any directory.
import cadquery as cq
import json, math
from pathlib import Path
ROOT=Path(__file__).resolve().parent
Z=(0,0,1); X=(1,0,0); Y=(0,1,0)
def cyl(r,h,p=(0,0,0),d=Z): return cq.Solid.makeCylinder(r,h,p,d)
def box(x,y,z,p): return cq.Solid.makeBox(x,y,z,p)
def cone(r1,r2,h,p,d=Z): return cq.Solid.makeCone(r1,r2,h,p,d)
def union(*s): return s[0].fuse(*s[1:]).clean()
def cut(s,*tools): return s.cut(*tools).clean()
def ring(r,inner,z,w): return cut(cyl(r,w,(0,0,z)),cyl(inner,w+2,(0,0,z-1)))
def f(id,type,**kw): return dict(id=id,type=type,**kw)
def probe(p,solid,description): return dict(point=p,expected_inside=solid,description=description)
models=[]
# 01: stepped shaft, annular groove, two wrench flats, end chamfer.
s=union(cyl(20,110),cyl(16,39,(0,0,110)),cone(16,15,1,(0,0,149)))
s=cut(s,ring(21,17,24,4),box(20,40,25,(12,-20,117)),box(20,40,25,(-32,-20,117)))
models.append(('P01_wrench_flats','带扁位活塞杆',s,[f('F01','external_cylinder',diameter=40,z_range=[0,110],interrupted_by=['F03']),f('F02','external_cylinder',diameter=32,z_range=[110,149],interrupted_by=['F04','F05']),f('F03','annular_groove',root_diameter=34,width=4,z_range=[24,28]),f('F04','milled_flat',plane='x=12',z_range=[117,142]),f('F05','milled_flat',plane='x=-12',z_range=[117,142]),f('F06','external_chamfer',nominal_radial=1,axial=1,z_range=[149,150])],[probe((14,0,125),False,'正侧扁位'),probe((-14,0,125),False,'负侧扁位'),probe((0,14,125),True,'扁位之间保留圆柱'),probe((18,0,26),False,'环槽'),probe((18,0,30),True,'环槽旁实体')]))
# 02: cross-drilled through hole, radial flat-bottom blind hole, axial blind hole.
s=union(cyl(20,125),cyl(16,35,(0,0,125)))
s=cut(s,cyl(4,50,(-25,0,60),X),cyl(3,13,(8,0,100),X),cyl(5,41,(0,0,120)))
models.append(('P02_radial_holes','径向孔活塞杆',s,[f('F01','external_cylinder',diameter=40,z_range=[0,125]),f('F02','external_cylinder',diameter=32,z_range=[125,160]),f('F03','radial_through_hole',diameter=8,axis=X,axis_point=[0,0,60],centerline_material_length=40),f('F04','radial_blind_hole',diameter=6,axis=[-1,0,0],entry_centerline=[20,0,100],bottom_plane='x=8',nominal_centerline_depth=12,bottom='flat'),f('F05','axial_blind_hole',diameter=10,axis=[0,0,-1],entry_center=[0,0,160],depth=40,bottom='flat')],[probe((0,0,60),False,'径向通孔'),probe((-18,0,60),False,'通孔另一端'),probe((12,0,100),False,'径向盲孔内'),probe((5,0,100),True,'盲孔底后'),probe((0,0,130),False,'轴向盲孔内'),probe((0,0,115),True,'轴向盲孔底后')]))
# 03: integral eye, blended outline by tangent circular cap to parallel sides.
# shaft top z=116, eye bridge starts z=106; circle centre z=144 and r=19; y thickness 20.
s=union(cyl(16,116),box(38,20,38,(-19,-10,106)),cyl(19,20,(0,-10,144),Y))
s=cut(s,cyl(8,24,(0,-12,144),Y))
models.append(('P03_integral_eye','整体单耳活塞杆',s,[f('F01','external_cylinder',diameter=32,z_range=[0,116],note='上端与耳片相交，外圆面不完整'),f('F02','integral_eye',width=38,thickness=20,outer_arc_radius=19,center=[0,0,144],note='圆弧外形与耳片侧边相切，根部未额外倒圆'),f('F03','eye_through_hole',diameter=16,axis=Y,axis_point=[0,0,144],depth=20),f('F04','planar_ear_faces',planes=['y=-10','y=10'])],[probe((0,0,144),False,'耳孔中心'),probe((12,0,144),True,'耳孔周围'),probe((0,0,158),True,'耳顶'),probe((0,0,110),True,'杆与耳连接'),probe((0,11,144),False,'耳厚外部')]))
# 04: integral fork, paired ears from a single block, open slot and coaxial holes.
s=union(cyl(18,120),box(40,36,40,(-20,-18,110)),cyl(20,36,(0,-18,150),Y))
s=cut(s,box(44,14,70,(-22,-7,128)),cyl(7,40,(0,-20,150),Y))
models.append(('P04_integral_clevis','整体叉耳活塞杆',s,[f('F01','external_cylinder',diameter=36,z_range=[0,120],note='上端与叉耳根部相交'),f('F02','open_fork_slot',width=14,bottom_z=128,center_plane='y=0',open_direction=Z,side_open_direction=X),f('F03','fork_ears',count=2,each_thickness=11,overall_width_y=36,outer_arc_radius=20),f('F04','coaxial_holes',count=2,diameter=14,axis=Y,axis_point=[0,0,150],individual_depth=11,ear_intervals_y=[[-18,-7],[7,18]])],[probe((10,0,150),False,'叉槽'),probe((10,-12,150),True,'左耳实体'),probe((10,12,150),True,'右耳实体'),probe((0,-12,150),False,'左耳孔'),probe((0,12,150),False,'右耳孔'),probe((0,0,125),True,'叉槽底后')]))
# 05: compound geometry with deep axial bore, intersecting oil port, separate cross-hole,
# round-ended keyway (cut by capsule), pair of wrench flats, annular groove and chamfer.
s=union(cyl(22,30),cyl(20,115,(0,0,30)),cyl(16,39,(0,0,145)),cone(16,15,1,(0,0,184)))
# keyway x from 15 to outside, capsule along z with end centers 40,60, width 8
key=union(box(12,8,20,(15,-4,40)),cyl(4,12,(15,0,40),X),cyl(4,12,(15,0,60),X))
s=cut(s,ring(23,18,15,5),key,cyl(3,50,(0,-25,80),Y),cyl(5,86,(0,0,100)),cyl(2.5,23,(0,0,153),X),box(40,15,15,(-20,12,165)),box(40,15,15,(-20,-27,165)))
models.append(('P05_compound','复合特征活塞杆',s,[f('F01','external_cylinder',diameters=[44,40,32],z_ranges=[[0,30],[30,145],[145,184]]),f('F02','annular_groove',root_diameter=36,width=5,z_range=[15,20]),f('F03','round_ended_keyway',width=8,overall_axial_length=28,z_range=[36,64],end_radius=4,bottom_plane='x=15',nominal_centerline_radial_depth=5),f('F04','radial_through_hole',diameter=6,axis=Y,axis_point=[0,0,80],centerline_material_length=40),f('F05','axial_blind_hole',diameter=10,depth=85,entry_center=[0,0,185],bottom_plane='z=100',axis=[0,0,-1],intersects=['F06']),f('F06','radial_oil_port',diameter=5,axis=[-1,0,0],axis_point=[0,0,153],intersects=['F05'],note='连通轴向深孔，非独立盲孔；孔口曲面导致实际边界长度变化'),f('F07','opposed_milled_flats',planes=['y=-12','y=12'],z_range=[165,180],across_flats=24),f('F08','external_chamfer',nominal_radial=1,axial=1,z_range=[184,185])],[probe((18,0,50),False,'键槽'),probe((13,0,50),True,'键槽底后'),probe((0,18,80),False,'独立横孔'),probe((0,0,140),False,'轴向深孔'),probe((0,0,95),True,'深孔底后'),probe((12,0,153),False,'油孔'),probe((-12,0,153),True,'油孔不贯穿另一端'),probe((0,14,170),False,'扁位')]))
report=[]
for slug,name,shape,features,probes in models:
    folder=ROOT/slug; folder.mkdir(exist_ok=True)
    assert shape.isValid() and len(shape.Solids())==1,slug
    path=folder/'model.step'; shape.exportStep(str(path))
    imported=cq.importers.importStep(str(path)).val()
    assert imported.isValid() and len(imported.Solids())==1,slug
    b=imported.BoundingBox(); v=imported.Volume(); diff=abs(v-shape.Volume())
    assert diff<1e-4, (slug,diff)
    checks=[]
    for p in probes:
        actual=imported.isInside(p['point']); assert actual==p['expected_inside'], (slug,p,actual)
        checks.append(dict(**p,actual_inside=actual,passed=True))
    data=dict(sample_id=slug,part_name=name,unit='mm',coordinate_system='right-handed; rod axis +Z',synthetic=True,material=None,tolerances=None,surface_roughness=None,features=features,notes=['Features are design-intent reference labels, not an exhaustive B-Rep face list.','Dimensions are nominal; curved entries may have varying edge-to-edge depths.','No PMI or thread specification is assigned; missing engineering requirements must remain unknown.'],geometry=dict(solid_count=1,face_count=len(imported.Faces()),edge_count=len(imported.Edges()),volume_mm3=v,bounds_mm=dict(x=[b.xmin,b.xmax],y=[b.ymin,b.ymax],z=[b.zmin,b.zmax])))
    (folder/'expected-features.json').write_text(json.dumps(data,ensure_ascii=False,indent=2),encoding='utf-8')
    report.append(dict(sample_id=slug,part_name=name,valid=True,step_round_trip=True,volume_delta_mm3=diff,**data['geometry'],probe_checks=checks))
    print(slug,'faces',len(imported.Faces()),'volume',round(v,3),'probes',len(checks))
(ROOT/'validation-report.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
