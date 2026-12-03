const families = {
  T: '轴类回转外部', H: '轴类孔及内表面', M: '轴类非回转局部', C: '轴类组合',
};

function referenceDefinition({ specificationCode, priority, type, name, geometry, exclusions, roles, outputs, sample }) {
  return {
    code: 'SHAFT_' + type.toUpperCase(),
    type,
    name,
    family: families[specificationCode[0]],
    description: geometry,
    basicInfo: [
      { key: 'specificationCode', title: '规范编码', unit: '', value: specificationCode },
      { key: 'specificationPriority', title: '规范优先级', unit: '', value: priority },
    ],
    roles: roles.map(([key, kind, label, optional = false, acceptedKinds]) => ({
      key, label, kind, description: label, optional, ...(acceptedKinds ? { acceptedKinds } : {}),
    })),
    conditions: [
      { title: '几何与正向条件', description: geometry },
      { title: '排除与待确认项', description: exclusions },
    ],
    outputs: outputs.map(([key, label, unit = 'mm', source = '对应几何、边界及拓扑证据']) => ({
      key, label, source, unit,
    })),
    samples: ['《轴类零件加工特征分类与识别规则规范 V1.0》统一加工特征总表 ' + specificationCode + '。', sample].filter(Boolean).join(' '),
  };
}

// 下列规范条目对应系统已有定义，沿用原编码。
// T01/02/03/05: SHAFT_EXTERNAL_CYLINDER, SHAFT_SHOULDER_FACE, SHAFT_FACE, SHAFT_RING_GROOVE.
// T07/08: SHAFT_CHAMFER 与 SHAFT_EDGE_CHAMFER, SHAFT_EDGE_FILLET.
// H02/03/04/06/10: SHAFT_AXIAL_BLIND_HOLE, SHAFT_RADIAL_HOLE, SHAFT_RADIAL_BLIND_HOLE,
// SHAFT_STEPPED_AXIAL_BORE, SHAFT_INTERSECTING_OIL_HOLES.
// M01/02/03/04/05: SHAFT_FLAT, PISTON_ROD_OPPOSED_WRENCH_FLATS, SHAFT_ROUND_KEYWAY,
// SHAFT_INTEGRAL_EYE, SHAFT_FORK_EARS.
// C05/06: PISTON_ROD_SINGLE_EYE_END, PISTON_ROD_CLEVIS_END.
const shaftCatalogDefinitions = [
  referenceDefinition({
    specificationCode: 'T04', priority: 'P0', type: 'external_cone', name: '外圆锥面',
    geometry: '与A同轴的外圆锥面或分割面；大/小端轮廓可测。',
    exclusions: '局部边缘倒角优先 T07；长短阈值不能单独决定类别。',
    roles: [['surface', 'cone', '外锥面']],
    outputs: [['diametersMm', '大小端直径'], ['lengthMm', '轴向长度'], ['halfAngleDeg', '半锥角', '°'], ['taper', '锥度', '']],
    sample: '762.stp 有两个同轴外锥段，分别为 Ø16 至 Ø8、长 16 mm，以及 Ø16 至 Ø13、长 15 mm。',
  }),
  referenceDefinition({
    specificationCode: 'T06', priority: 'P1', type: 'undercut_candidate', name: '退刀槽/越程槽候选',
    geometry: '轴肩附近的局部径向凹陷，含平面、圆柱面、圆环面或组合。',
    exclusions: '仅据几何不能确定功能；与 T05/T14 为别名或父子解释，避免重复计数。',
    roles: [['recess', 'other', '局部凹部'], ['shoulder', 'plane', '邻近轴肩']],
    outputs: [['widthMm', '槽宽'], ['depthMm', '槽深'], ['radiusMm', '过渡半径'], ['shoulderDistanceMm', '至轴肩距离'], ['functionStatus', '用途确认状态', '', '图纸、PMI 或人工确认记录']],
  }),
  referenceDefinition({
    specificationCode: 'H01', priority: 'P0', type: 'axial_through_hole', name: '轴向通孔',
    geometry: '轴线平行A的内圆柱壁，两个外部开口经内部空腔连通。',
    exclusions: '相交孔截断不等于通孔；同轴/偏心分属性；台阶孔为父级。',
    roles: [['bore', 'cylinder', '内圆柱孔壁']],
    outputs: [['diameterMm', '孔径'], ['axis', '孔轴方向', ''], ['openings', '外部开口数', '处', '外开口边界和空腔连通证据'], ['lengthMm', '孔长'], ['offsetMm', '孔轴偏心距']],
  }),
  referenceDefinition({
    specificationCode: 'H05', priority: 'P1', type: 'inclined_hole', name: '斜孔',
    geometry: '内圆柱孔轴与A既不平行也不垂直。',
    exclusions: '近阈值标待确认；通/盲/连通另存属性。',
    roles: [['bore', 'cylinder', '内圆柱孔壁'], ['floor', 'plane', '闭合平底（盲孔）', true]],
    outputs: [['diameterMm', '孔径'], ['axisAngleDeg', '与主轴夹角', '°'], ['axis', '孔轴方向', ''], ['openings', '外部开口数', '处', '外开口边界和空腔连通证据'], ['depthMm', '孔壁轴向跨度'], ['termination', '贯通状态', '', '外开口边界和空腔连通证据']],
  }),
  referenceDefinition({
    specificationCode: 'H07', priority: 'P1', type: 'countersunk_hole', name: '沉头孔',
    geometry: '内孔壁 + 孔口扩大的同轴内圆锥面。',
    exclusions: '小倒角与沉头语义有歧义；依据尺寸、PMI区分。',
    roles: [['bore', 'cylinder', '内圆柱孔壁'], ['entry', 'cone', '沉头锥面']],
    outputs: [['diameterMm', '主孔直径'], ['entryDiameterMm', '沉头大径'], ['coneAngleDeg', '沉头锥角', '°'], ['depthMm', '沉头深度']],
    sample: '28.stp 的 Ø6.8 孔具有大径 Ø8.05、轴向深 0.625 mm、锥角 90° 的入口锥面。孔轴距系统识别的主轴 0.439 mm。按图纸区分孔口倒角与沉头用途。',
  }),
  referenceDefinition({
    specificationCode: 'H08', priority: 'P1', type: 'internal_annular_groove', name: '内环槽',
    geometry: '内孔局部增径圆柱面 + 两侧环形壁，内部轴向局部凹陷。',
    exclusions: '与通端台阶孔区分；非整周内槽另存。',
    roles: [['bottom', 'cylinder', '内环槽槽底'], ['walls', 'plane', '两侧环形槽壁']],
    outputs: [['bottomDiameterMm', '槽底直径'], ['widthMm', '槽宽'], ['depthMm', '槽深'], ['stationMm', '轴向位置']],
  }),
  referenceDefinition({
    specificationCode: 'H09', priority: 'P1', type: 'internal_tapered_hole', name: '内锥孔',
    geometry: '内圆锥面及相邻边界，形成独立锥形内腔。',
    exclusions: '孔口沉头、盲孔钻尖分别处理。',
    roles: [['bore', 'cone', '锥孔内表面']],
    outputs: [['diametersMm', '大小端直径'], ['taper', '锥度', ''], ['halfAngleDeg', '半锥角', '°'], ['depthMm', '孔深']],
  }),
  referenceDefinition({
    specificationCode: 'H11', priority: 'P2', type: 'internal_thread', name: '内螺纹孔',
    geometry: '明确螺纹 PMI/设计属性，或可测螺旋牙型几何。',
    exclusions: '简化光孔不能推断螺距、旋向或等级；仅候选时不自动确认。',
    roles: [['thread', 'other', '内螺纹段']],
    outputs: [['nominalDiameterMm', '公称直径', 'mm', '经验证的牙型几何、图纸或 PMI'], ['pitchMm', '螺距', 'mm', '经验证的牙型几何、图纸或 PMI'], ['handedness', '旋向', '', '经验证的牙型几何、图纸或 PMI'], ['lengthMm', '有效长度', 'mm', '经验证的牙型几何、图纸或 PMI'], ['grade', '螺纹等级', '', '经验证的牙型几何、图纸或 PMI'], ['evidence', '证据来源', '', '经验证的牙型几何、图纸或 PMI']],
  }),
  referenceDefinition({
    specificationCode: 'H12', priority: 'P1', type: 'center_hole_candidate', name: '中心孔候选',
    geometry: '位于轴端、同轴的圆柱/锥面组合。',
    exclusions: '普通轴向盲孔可能同形；用途需标注或人工。',
    roles: [['bore', 'cylinder', '同轴内圆柱'], ['seat', 'cone', '锥形座面']],
    outputs: [['parentFeatureId', '所属盲孔', '', '关联的轴向锥底盲孔'], ['diametersMm', '大小端直径'],
      ['angleDeg', '锥面角度', '°'], ['depthMm', '孔深'], ['candidateType', '定位用途状态', '', '图纸、PMI 或人工确认记录']],
    sample: '232.stp 的两端都有与主轴同轴的 Ø4 圆柱孔和 Ø8.5 扩径孔口，孔口锥角 60°。按图纸核对是否用于顶尖定位。',
  }),
  referenceDefinition({
    specificationCode: 'M03', priority: 'P0', type: 'keyway_candidate', name: '轴向键槽候选',
    geometry: '轴外圆上的平底双壁槽，至少一端封闭。支持方端、圆方混合和单端开口。',
    exclusions: '槽形可测。键槽用途按图纸或人工确认。双圆端优先使用既有圆端键槽。',
    roles: [['walls', 'plane', '相对槽壁'], ['floor', 'plane', '槽底'], ['ends', 'plane', '封闭端壁', true, ['plane', 'cylinder']]],
    outputs: [['widthMm', '槽宽'], ['depthMm', '径向槽深'], ['lengthMm', '槽长'], ['startMm', '轴向起点'],
      ['endMm', '轴向终点'], ['openings', '开口端数', ''], ['endTypes', '两端形态', '']],
  }),
  referenceDefinition({
    specificationCode: 'M06', priority: 'P0', type: 'axial_open_slot', name: '轴向开口槽',
    geometry: '平底和双侧壁沿主轴延伸，至少一端有外部开放边界。',
    exclusions: '启用轴向键槽候选时，单端开口且另一端封闭的槽优先归入该候选。',
    roles: [['walls', 'plane', '相对槽壁'], ['floor', 'plane', '槽底'], ['ends', 'plane', '封闭端壁', true, ['plane', 'cylinder']]],
    outputs: [['widthMm', '槽宽'], ['depthMm', '槽深'], ['lengthMm', '槽长'], ['openings', '开口端', '', '外开口边界和空腔连通证据'],
      ['startMm', '轴向起点'], ['endMm', '轴向终点'], ['endTypes', '两端形态', ''], ['direction', '槽方向', '']],
  }),
  referenceDefinition({
    specificationCode: 'M07', priority: 'P1', type: 'transverse_slot', name: '横向槽',
    geometry: '轴外圆上的平底双壁槽，延伸方向垂直主轴，支持开口端和可核验的封闭端壁。',
    exclusions: '按槽轴长度大于槽宽判定长槽。斜槽和缺少平行侧壁的形态需核对。',
    roles: [['walls', 'plane', '槽壁'], ['floor', 'plane', '槽底'], ['ends', 'plane', '封闭端壁', true, ['plane', 'cylinder']]],
    outputs: [['widthMm', '槽宽'], ['depthMm', '槽深'], ['lengthMm', '槽长'], ['angleDeg', '方向角', '°'],
      ['openings', '开口端数', ''], ['endTypes', '两端形态', '']],
  }),
  referenceDefinition({
    specificationCode: 'M08', priority: 'P1', type: 'rectangular_pocket', name: '矩形型腔',
    geometry: '近矩形的闭合侧壁轮廓 + 底面，可含角部圆角。',
    exclusions: '无底贯通腔用 M18；开放边界用槽。',
    roles: [['walls', 'plane', '矩形腔壁'], ['floor', 'other', '腔底'], ['corners', 'cylinder', '角部圆角', true]],
    outputs: [['lengthMm', '腔长'], ['widthMm', '腔宽'], ['depthMm', '腔深'], ['cornerRadiusMm', '角部半径'], ['openingDirection', '开口方向', '']],
  }),
  referenceDefinition({
    specificationCode: 'M09', priority: 'P1', type: 'circular_pocket', name: '圆形型腔',
    geometry: '内圆柱侧壁 + 底面，形成圆形凹腔。',
    exclusions: '与盲孔几何同形；不能仅凭径深比确定钻/铣，保存候选类型。',
    roles: [['wall', 'cylinder', '内圆柱侧壁'], ['floor', 'other', '腔底']],
    outputs: [['diameterMm', '腔径'], ['depthMm', '腔深'], ['floorType', '底面形状', ''], ['openingDirection', '开口方向', '']],
  }),
  referenceDefinition({
    specificationCode: 'M10', priority: 'P1', type: 'polygonal_wrench_seat', name: '多边形扳手位',
    geometry: '多个绕A分布、相互连接的外平面，形成多边形横截面。',
    exclusions: '不假设规则六边形；两面用 M02；扳手用途需确认。',
    roles: [['flats', 'plane', '绕轴相接的外平面']],
    outputs: [['sideCount', '边数', '项'], ['acrossFlatsMm', '对边距'], ['acrossCornersMm', '对角距'], ['lengthMm', '轴向长度'], ['orientation', '周向方位', '']],
  }),
  referenceDefinition({
    specificationCode: 'M11', priority: 'P1', type: 'irregular_outer_profile', name: '异形外轮廓',
    geometry: '连续非回转外表面集合，边界构成局部外轮廓。',
    exclusions: '不吞并已识别耳、扁位或槽；只作为候选区域。',
    roles: [['surfaces', 'other', '连续非回转外表面']],
    outputs: [['profile', '局部外轮廓', ''], ['boundingBoxMm', '包围盒'], ['direction', '轮廓方向', ''], ['faceIds', '面标识', '', '原始 CAD 几何面标识']],
  }),
  referenceDefinition({
    specificationCode: 'M12', priority: 'P2', type: 'spline_candidate', name: '花键候选',
    geometry: '围绕A周期分布的齿面/齿槽，节距及轴向延伸相似。',
    exclusions: '与齿轮、滚花区别依赖齿形和标注；齿制不能猜测。',
    roles: [['teeth', 'other', '周期齿面'], ['grooves', 'other', '周期齿槽']],
    outputs: [['toothCount', '齿数', '项'], ['diametersMm', '内外径'], ['spacingDeg', '周向节距', '°'], ['lengthMm', '轴向齿长'], ['toothProfile', '候选齿形', '']],
  }),
  referenceDefinition({
    specificationCode: 'M13', priority: 'P2', type: 'tooth_grooves', name: '齿形槽',
    geometry: '多个重复槽底及侧壁，沿圆周或轴向规律分布。',
    exclusions: '作为单槽或阵列子特征；不重复计算 M12。',
    roles: [['bottoms', 'other', '重复槽底'], ['walls', 'other', '重复槽壁']],
    outputs: [['count', '槽数', '项'], ['widthMm', '槽宽'], ['depthMm', '槽深'], ['spacingMm', '轴向节距'], ['spacingDeg', '周向节距', '°'], ['distribution', '分布方式', '']],
  }),
  referenceDefinition({
    specificationCode: 'M14', priority: 'P1', type: 'local_boss', name: '局部凸台',
    geometry: '相对参考外轮廓突出区域，由顶面、侧壁与根部连接组成。',
    exclusions: '只说明成品形态，不能断言由切削形成；无参考面则候选。',
    roles: [['top', 'plane', '凸台顶面'], ['walls', 'plane', '凸台侧壁'], ['root', 'cylinder', '根部参考外圆']],
    outputs: [['heightMm', '凸台高度'], ['sizeMm', '凸台宽度及轴向长度'], ['root', '根部共享边', ''], ['positionMm', '轴向起止位置']],
    sample: '601.stp 在 Ø40 轴身外有轴向凸肋，宽 10 mm、长 70 mm，顶面距轴线 25 mm，沿顶面法向高出参考外圆 5 mm。',
  }),
  referenceDefinition({
    specificationCode: 'M15', priority: 'P2', type: 'freeform_region', name: '自由曲面区域',
    geometry: '邻接且连续的未归类自由曲面集合。',
    exclusions: '先尝试解析被表示为样条的解析曲面；不是自动工艺结论。',
    roles: [['surfaces', 'other', '连续自由曲面']],
    outputs: [['faceIds', '面集合', '', '原始 CAD 几何面标识'], ['curvatureRange', '曲率范围', '1/mm'], ['boundary', '区域边界', ''], ['reviewReason', '待确认原因', '', '面分类与连续性核对结果']],
  }),
  referenceDefinition({
    specificationCode: 'C01', priority: 'P0', type: 'stepped_shaft', name: '阶梯轴',
    geometry: '至少两段异径外圆及轴肩，引用端面。',
    exclusions: '不新增重复基础面；非同轴段可另建偏心轴候选。',
    roles: [['journals', 'cylinder', '异径同轴外圆'], ['shoulders', 'plane', '台阶肩面'], ['ends', 'plane', '端面']],
    outputs: [['childFeatureIds', '子特征标识', '', '参与组合或分组的子特征记录'], ['axialProfile', '轴向轮廓', '']],
  }),
  referenceDefinition({
    specificationCode: 'C02', priority: 'P0', type: 'hollow_shaft', name: '空心轴',
    geometry: '外圆基体 + 轴向贯通孔。',
    exclusions: '盲孔不等于空心贯通轴。',
    roles: [['body', 'cylinder', '外圆基体'], ['bore', 'cylinder', '轴向贯通孔壁']],
    outputs: [['childFeatureIds', '子特征标识', '', '参与组合或分组的子特征记录'], ['wallThicknessRangeMm', '壁厚范围']],
  }),
  referenceDefinition({
    specificationCode: 'C03', priority: 'P0', type: 'keyed_shaft', name: '带键槽轴',
    geometry: '外圆 + M03 候选/已确认键槽。',
    exclusions: '未确认键用途时组合也标候选。',
    roles: [['body', 'cylinder', '外圆基体'], ['keyways', 'other', '键槽子特征']],
    outputs: [['childFeatureIds', '子特征标识', '', '参与组合或分组的子特征记录'], ['count', '槽数', '项'], ['orientations', '槽方位', '']],
    sample: '605.stp 的轴向圆端槽宽 32 mm、全长 86 mm，圆端半径 16 mm。按图纸核对键连接用途。',
  }),
  referenceDefinition({
    specificationCode: 'C04', priority: 'P0', type: 'shaft_with_flats', name: '带扁位轴',
    geometry: '外圆 + M01/M02。',
    exclusions: '不重复生成两侧单扁位加工任务。',
    roles: [['body', 'cylinder', '外圆基体'], ['flats', 'plane', '单侧或双侧扁位']],
    outputs: [['childFeatureIds', '子特征标识', '', '绑定的外圆及扁位识别结果'], ['flatCount', '扁位面数', '处'], ['acrossFlatsMm', '对边距（适用时）']],
    sample: '310.stp 的同轴外圆包含一组相对扁位，两面间距 12 mm。601.stp 的轴向凸肋作为排除对照。',
  }),
  referenceDefinition({
    specificationCode: 'C07', priority: 'P1', type: 'intersecting_oil_passages_candidate', name: '交叉油道轴候选',
    geometry: '轴向孔 + 径向/斜孔 + H10 空腔连通。',
    exclusions: '无油路标注不能确认介质及用途。',
    roles: [['axialBore', 'cylinder', '轴向孔壁'], ['crossBores', 'cylinder', '径向或斜孔孔壁']],
    outputs: [['childFeatureIds', '子孔标识', '', '参与组合或分组的子特征记录'], ['connectivity', '连通图', '', '子孔实际空腔交汇证据'], ['functionEvidence', '油道用途证据', '', '图纸、PMI 或人工确认记录']],
  }),
  referenceDefinition({
    specificationCode: 'C08', priority: 'P2', type: 'threaded_piston_rod_candidate', name: '带螺纹活塞杆候选',
    geometry: '阶梯轴 + H11或T09 + 可选倒角、退刀槽。',
    exclusions: '只有光柱不成立；螺纹与活塞杆用途需证据。',
    roles: [['body', 'other', '阶梯轴基体'], ['thread', 'other', '内螺纹或外螺纹段'], ['transitions', 'other', '倒角或退刀槽', true]],
    outputs: [['childFeatureIds', '子特征标识', '', '参与组合或分组的子特征记录'], ['threadParameters', '螺纹参数引用', '', '已验证的内螺纹或外螺纹子特征']],
  }),
  referenceDefinition({
    specificationCode: 'T09', priority: 'P2', type: 'external_thread', name: '外螺纹',
    geometry: '外圆表面关联明确螺纹标注或螺旋牙型。',
    exclusions: '不依据圆柱直径猜测螺纹；无标注时仅几何候选。',
    roles: [['thread', 'other', '外螺纹段']],
    outputs: [['nominalDiameterMm', '公称直径', 'mm', '经验证的牙型几何、图纸或 PMI'], ['pitchMm', '螺距', 'mm', '经验证的牙型几何、图纸或 PMI'], ['handedness', '旋向', '', '经验证的牙型几何、图纸或 PMI'], ['grade', '螺纹等级', '', '经验证的牙型几何、图纸或 PMI'], ['lengthMm', '有效长度', 'mm', '经验证的牙型几何、图纸或 PMI']],
  }),
  referenceDefinition({
    specificationCode: 'T10', priority: 'P1', type: 'ball_end', name: '球面/球头',
    geometry: '外球面或可验证的球面拟合，与杆体连接。',
    exclusions: '大半径圆角不能仅凭半径当球头；记录球面覆盖。',
    roles: [['surface', 'sphere', '外球面'], ['neck', 'cylinder', '连接颈部', true]],
    outputs: [['radiusMm', '球半径'], ['centerMm', '球心坐标'], ['angularRangeDeg', '角覆盖范围', '°'], ['neckDiameterMm', '颈部直径']],
    sample: '619.stp 的同轴外球冠半径为 150 mm，连接颈部直径为 Ø60。',
  }),
  referenceDefinition({
    specificationCode: 'T11', priority: 'P2', type: 'crowned_profile', name: '外圆弧轮廓/冠形面',
    geometry: '轴截面为凸/凹曲线且绕A回转的连续外曲面。',
    exclusions: '区分局部圆角与球面；不能确认回转性则 M15。',
    roles: [['surface', 'other', '回转外曲面']],
    outputs: [['generatrix', '母线曲线', ''], ['curvature', '曲率', '1/mm'], ['axialRangeMm', '轴向范围']],
  }),
  referenceDefinition({
    specificationCode: 'T12', priority: 'P1', type: 'eccentric_journal', name: '偏心外圆/轴颈',
    geometry: '外圆柱轴平行A且轴距明显大于同轴阈值，形成独立轴段。',
    exclusions: '排除横向凸台、耳部圆柱和数值噪声；配合功能待确认。',
    roles: [['surface', 'cylinder', '偏心外圆柱段']],
    outputs: [['diameterMm', '外径'], ['offsetMm', '偏心距'], ['offsetDirection', '偏心方向', ''], ['lengthMm', '轴向长度'], ['axis', '外圆轴线', '']],
  }),
  referenceDefinition({
    specificationCode: 'T13', priority: 'P1', type: 'open_annular_recess', name: '单侧开放环形凹部',
    geometry: '同轴较小径外圆段，仅一侧槽壁，另一侧通到外端或已知开口。',
    exclusions: '与普通减径轴段可能同形；须保留歧义、不硬分类。',
    roles: [['bottom', 'cylinder', '减径圆柱面'], ['wall', 'plane', '槽壁']],
    outputs: [['widthMm', '凹部宽度'], ['depthMm', '凹部深度'], ['openEnd', '开放端', '', '外开口边界和空腔连通证据'], ['referenceDiameterMm', '参考外径']],
  }),
  referenceDefinition({
    specificationCode: 'T14', priority: 'P1', type: 'round_bottom_annular_groove', name: '圆弧底环槽',
    geometry: '圆环面/回转圆弧底，轴向轮廓局部凹陷，可有两侧壁。',
    exclusions: '区别轴肩圆角；归入环槽族，T05为平底子型。',
    roles: [['bottom', 'torus', '圆弧槽底'], ['walls', 'plane', '槽壁', true]],
    outputs: [['widthMm', '槽宽'], ['maximumDepthMm', '最大深度'], ['radiusMm', '槽底圆弧半径'], ['stationMm', '轴向位置']],
    sample: '258.stp 有两道圆弧底环槽，其中一道槽底半径 1 mm、槽宽 2 mm、最大深度 1 mm。',
  }),
  referenceDefinition({
    specificationCode: 'H13', priority: 'P1', type: 'offset_transverse_hole', name: '偏置横孔',
    geometry: '内孔轴垂直A但不穿过A。',
    exclusions: '近同轴距阈值标不确定；贯通性单独判。',
    roles: [['bore', 'cylinder', '横孔内圆柱壁'], ['floor', 'plane', '闭合平底（盲孔）', true]],
    outputs: [['diameterMm', '孔径'], ['offsetMm', '孔轴偏置距'], ['axis', '孔轴方向', ''], ['openings', '外部开口数', '处', '外开口边界和空腔连通证据'], ['depthMm', '孔壁轴向跨度']],
  }),
  referenceDefinition({
    specificationCode: 'H14', priority: 'P1', type: 'counterbored_hole', name: '平底沉孔/柱形沉孔',
    geometry: '小孔入口处同轴扩径的短圆柱段 + 环形底肩。',
    exclusions: '作为 H06 子型；无依据不确定螺钉安装用途。',
    roles: [['bore', 'cylinder', '主孔孔壁'], ['counterbore', 'cylinder', '孔口扩径壁'], ['shoulder', 'plane', '环形底肩']],
    outputs: [['diameterMm', '主孔直径'], ['counterboreDiameterMm', '沉孔直径'], ['counterboreDepthMm', '沉孔深度'], ['shoulderStationMm', '底肩位置']],
    sample: '258.stp 的 Ø26 主孔经环形平底肩连接 Ø30 的孔口扩径段，扩径段深 20 mm。',
  }),
  referenceDefinition({
    specificationCode: 'H15', priority: 'P1', type: 'internal_shoulder_or_floor', name: '内部台肩/孔底',
    geometry: '内圆柱邻接环形台肩或平/锥/球底，作为孔子特征。',
    exclusions: '不误作外端面；区分封闭底与环形肩。',
    roles: [['bore', 'cylinder', '相邻孔壁'], ['shoulder', 'plane', '环形台肩', true],
      ['flatFloor', 'plane', '平底', true], ['conicalFloor', 'cone', '锥底', true]],
    outputs: [['parentFeatureId', '所属孔特征', '', '关联的盲孔或平底沉孔'], ['floorType', '肩面或孔底类型', ''],
      ['stationMm', '孔轴方向位置'], ['areaMm2', '面积', 'mm²'], ['angleDeg', '锥底顶角', '°']],
    sample: '258.stp 的 Ø26 主孔与 Ø30 扩径段间有环形底肩。310.stp 的两个锥面分片共同形成一个 120° 锥底。',
  }),
  referenceDefinition({
    specificationCode: 'H16', priority: 'P2', type: 'non_circular_hole', name: '非圆孔',
    geometry: '封闭非圆形内轮廓侧壁，可通或盲，含长圆、方孔等。',
    exclusions: '与槽/型腔按开口边界区分；归属不确定时保留候选。',
    roles: [['walls', 'other', '非圆轮廓侧壁'], ['floor', 'other', '盲孔孔底', true]],
    outputs: [['profile', '闭合轮廓', ''], ['widthMm', '孔宽'], ['lengthMm', '轮廓长度'], ['depthMm', '孔深'], ['openings', '开口', '', '外开口边界和空腔连通证据'], ['axis', '孔轴方向', '']],
  }),
  referenceDefinition({
    specificationCode: 'H17', priority: 'P1', type: 'hole_pattern', name: '孔阵列/孔组',
    geometry: '两个以上独立孔，存在可验证的线性/圆周/镜像分布。',
    exclusions: '不将拆分面误作多个孔；不假设同时加工。',
    roles: [['holes', 'other', '独立子孔']],
    outputs: [['childFeatureIds', '子孔标识', '', '参与组合或分组的子特征记录'], ['count', '孔数', '项'], ['spacingMm', '线性节距'], ['spacingDeg', '圆周分布角', '°'], ['datum', '分布基准', '']],
  }),
  referenceDefinition({
    specificationCode: 'M16', priority: 'P1', type: 'inclined_slot', name: '斜向槽',
    geometry: '槽壁与槽底构成明确槽，主方向与A非平行非垂直。',
    exclusions: '复杂弯曲槽另用 M17；阈值附近候选。',
    roles: [['walls', 'other', '槽壁'], ['floor', 'other', '槽底']],
    outputs: [['angleDeg', '槽方向角', '°'], ['widthMm', '槽宽'], ['lengthMm', '槽长'], ['depthMm', '槽深']],
  }),
  referenceDefinition({
    specificationCode: 'M17', priority: 'P2', type: 'curved_or_helical_slot', name: '曲线/螺旋槽',
    geometry: '沿曲线或螺旋轨迹连续的槽底与侧壁。',
    exclusions: '不将螺旋槽直接认作螺纹；螺旋参数须验证。',
    roles: [['walls', 'other', '曲线槽侧壁'], ['floor', 'other', '曲线槽底']],
    outputs: [['path', '槽轨迹', ''], ['widthMm', '槽宽'], ['depthMm', '槽深'], ['pitchMm', '螺距（适用时）'], ['turnCount', '圈数', '圈']],
  }),
  referenceDefinition({
    specificationCode: 'M18', priority: 'P1', type: 'through_pocket_or_window', name: '贯通型腔/窗口',
    geometry: '闭合侧壁轮廓，无封闭底，两个外开口真实连通。',
    exclusions: '与圆孔/非圆孔同形时保留分类候选；叉槽是开放边界。',
    roles: [['walls', 'other', '闭合贯通侧壁']],
    outputs: [['profile', '窗口轮廓', ''], ['sizeMm', '窗口尺寸'], ['openings', '两处外部开口', '', '外开口边界和空腔连通证据'], ['direction', '贯通方向', '']],
  }),
  referenceDefinition({
    specificationCode: 'M19', priority: 'P1', type: 'local_stepped_flat', name: '局部台阶平面/阶梯槽',
    geometry: '相邻高低平面 + 高度连接壁，形成非回转台阶。',
    exclusions: '不把回转轴肩当此类；是否为加工去料需毛坯证据。',
    roles: [['levels', 'plane', '相邻高低平面'], ['wall', 'other', '高度连接壁']],
    outputs: [['heightMm', '高差'], ['widthMm', '台阶宽度'], ['lengthMm', '台阶长度'], ['direction', '台阶方向', ''], ['boundary', '台阶边界', '']],
  }),
  referenceDefinition({
    specificationCode: 'M20', priority: 'P1', type: 'local_inclined_flat', name: '非回转局部斜面',
    geometry: '相对主轴与参考外圆的局部斜平面或斜向截切区域。',
    exclusions: '边缘窄倒角优先 T07；区分局部斜面与孔底。',
    roles: [['flat', 'plane', '局部斜平面'], ['reference', 'cylinder', '参考外圆']],
    outputs: [['angleDeg', '斜面角度', '°'], ['extentMm', '斜面范围'], ['referenceFaceId', '参考面', '', '原始 CAD 几何面标识'], ['depthMm', '切入深度']],
  }),
  referenceDefinition({
    specificationCode: 'C09', priority: 'P1', type: 'compound_shaft', name: '多特征复合轴',
    geometry: '轴基体 + 至少两类非回转或内孔特征（如扁位、键槽、交叉孔）。',
    exclusions: '只是零件级分组，不等于一次工序；与其它 C 类可并存但不重复统计。',
    roles: [['body', 'other', '轴类基体'], ['features', 'other', '孔或非回转子特征']],
    outputs: [['childFeatureIds', '子特征标识', '', '参与组合或分组的子特征记录'], ['categories', '类别集合', '', '已核对的子特征类别和关系'], ['relationships', '子特征关系图', '', '已核对的子特征类别和关系']],
  }),
];

// 每条自动识别条目都要登记：规则标识、实现位置、证据类型与结论强度。
// 这些元数据随定义一起下发，特征库页面据此说明"这条特征靠什么算出来"。
const automaticRules = {
  external_cone: ['shaft_catalog.external_cones', 'shared_edge', '识别两端沿完整同轴圆边直接或经相切圆角连接外圆的同轴外锥面，要求轴向长度大于半径变化，并排除已判定的倒角。'],
  axial_through_hole: ['shaft_catalog.simple_shaft_holes', 'shared_edge', '识别直接连接轴两端平面的完整内圆柱通孔，包括同轴和偏心孔。需贯穿整个轴向跨度。'],
  inclined_hole: ['shaft_catalog.simple_shaft_holes', 'shared_edge', '支持独立圆柱通孔和平底盲孔。相交孔及接近平行或垂直的过渡角度保留给人工核对。'],
  internal_annular_groove: ['shaft_catalog.internal_annular_grooves', 'shared_edge', '识别同轴增径槽底、两道完整环形槽壁及两侧等径小孔。'],
  hollow_shaft: ['shaft_catalog.hollow_shaft', 'composite', '支持已识别轴向通孔与单个直筒外圆组成的直筒轴。壁厚范围按半径差和孔轴偏心距计算。'],
  ball_end: ['shaft_catalog.ball_ends', 'solid_side', '识别以完整圆边连接轴端颈部的同轴外球冠，校验球冠面积与实体侧。'],
  eccentric_journal: ['shaft_catalog.eccentric_journals', 'shared_edge', '识别两端具备完整径向平面边界、与主体圆柱轴向区间独立并经肩面相接的平行偏心外圆。'],
  round_bottom_annular_groove: ['shaft_catalog.round_bottom_annular_grooves', 'solid_side', '识别槽底直接连接两侧外圆、具有完整圆形边界且通过凹向与实体侧验证的圆环面槽。'],
  offset_transverse_hole: ['shaft_catalog.simple_shaft_holes', 'shared_edge', '支持可验证外部开口的偏置垂直圆柱通孔和平底盲孔。孔轴偏置须大于 0.01 mm。'],
  counterbored_hole: ['shaft_catalog.counterbored_holes', 'shared_edge', '识别直接从轴端平面开口的短扩径圆柱段及完整环形底肩，沉孔深度不大于其直径且小于主孔段长度。'],
  axial_conical_blind_hole: ['shaft_catalog.axial_conical_blind_holes', 'shared_edge', '识别同轴锥底盲孔，锥面分片须合并成单一孔底。'],
  stepped_shaft: ['shaft_catalog.stepped_shaft', 'composite', '依赖已启用并命中的外圆、轴肩和端面定义。识别异径外圆由圆边及径向肩面直接相接的轴类组合。'],
  shaft_with_flats: ['shaft_catalog.shaft_with_flats', 'composite', '将与已识别轴身外圆共用直边的平面扁位组成零件级特征。存在已识别双扁位时优先引用成对结果。'],
  internal_shoulder_or_floor: ['shaft_catalog.internal_shoulders_and_floors', 'composite', '从已识别的轴向平底盲孔、轴向锥底盲孔和平底沉孔提取对应孔底或环形肩面。'],
  center_hole_candidate: ['shaft_catalog.center_hole_candidates', 'composite', '从已识别的轴向锥底盲孔中筛选带 60° 同轴扩径锥形孔口的样件，定位用途留待图纸核对。'],
  local_boss: ['shaft_catalog.local_bosses', 'shared_edge', '识别高出同轴参考外圆的矩形顶面。四道平面侧壁与参考外圆相接，输出凸高、宽和轴向长度。'],
  keyway_candidate: ['shaft_slots.flat_slots', 'shared_edge', '两平行侧壁与同一外圆相接，验证槽底和两端边界，输出方端、圆端、开口及尺寸。'],
  axial_open_slot: ['shaft_slots.flat_slots', 'shared_edge', '验证轴向平底、平行侧壁及一个或两个开口端。'],
  transverse_slot: ['shaft_slots.flat_slots', 'shared_edge', '验证横向平底、平行侧壁和两端边界，输出槽宽、深度、长度及开口端数。'],
  local_inclined_flat: ['shaft_outer_profiles.inclined_flats', 'shared_edge', '平面法向与主轴夹角落在 5°–81°，与已识别外圆共享边，且按法向计算已切入材料。'],
  local_stepped_flat: ['shaft_outer_profiles.stepped_flats', 'shared_edge', '两块平行平面高度不同，由一道与两者都垂直的连接壁相接，输出高差、宽度和长度。'],
  polygonal_wrench_seat: ['shaft_outer_profiles.polygonal_seats', 'shared_edge', '至少三个绕轴等距外平面以直边首尾相接成闭合环，输出边数、对边距与对角距。'],
  freeform_region: ['shaft_outer_profiles.freeform_regions', 'residual', '按共享边把未被任何解析规则认领的自由曲面（样条/球面/其他）连成区域，用途留待确认。'],
  irregular_outer_profile: ['shaft_outer_profiles.irregular_profiles', 'residual', '把未被扁位、槽、型腔或其他专门规则认领的纵向平面组连成外轮廓候选区域。'],
  inclined_slot: ['shaft_slots.flat_slots', 'shared_edge', '槽底与相对侧壁构成槽，槽方向与主轴既不平行也不垂直，按斜向槽候选输出方向角。'],
  keyed_shaft: ['shaft_combinations.keyed_shaft', 'composite', '轴身外圆与已识别的键槽或键槽候选同件出现，引用子特征并保留槽数与方位。'],
  intersecting_oil_passages_candidate: ['shaft_combinations.intersecting_oil_passages', 'composite', '轴向深孔与径向孔的孔腔在连通图里存在交点，保留连通证据，介质用途待确认。'],
  threaded_piston_rod_candidate: ['shaft_combinations.threaded_piston_rod', 'composite', '阶梯轴与 PMI 精确关联的螺纹段同件出现，附带可选倒角或退刀槽。'],
  compound_shaft: ['shaft_combinations.compound_shaft', 'composite', '同一轴上出现两类以上非回转或内孔特征，仅做零件级分组，不重复计算子特征。'],
  hole_pattern: ['shaft_combinations.hole_patterns', 'composite', '三个以上同径独立孔沿轴向等距排列，节距由孔中心位置校验。'],
};

const automaticCoverage = new Map(Object.entries(automaticRules).map(([type, [, , description]]) => [type, description]));

const parentCodes = {
  undercut_candidate: 'SHAFT_RING_GROOVE',
  open_annular_recess: 'SHAFT_RING_GROOVE',
  keyway_candidate: 'SHAFT_AXIAL_OPEN_SLOT',
};

export const shaftAutomaticDefinitions = shaftCatalogDefinitions.filter(row => automaticCoverage.has(row.type))
  .map(({ basicInfo: specification, ...row }) => {
    const [recognizer, evidence, description] = automaticRules[row.type];
    return {
      ...row,
      basicInfo: [],
      specification,
      conditions: [...row.conditions, { title: '当前自动识别范围', description }],
      samples: row.samples + ' 已验证参数化 STEP 样件及排除对照。',
      rule: {
        id: `shaft.${row.type}`, recognizer, evidence, status: 'automatic',
        predicates: [description],
        exclusions: [row.conditions[1]?.description].filter(Boolean),
      },
      ...(parentCodes[row.type] ? { parentCode: parentCodes[row.type] } : {}),
    };
  });

export const shaftReferenceDefinitions = shaftCatalogDefinitions.filter(row => !automaticCoverage.has(row.type))
  .map(row => (parentCodes[row.type] ? { ...row, parentCode: parentCodes[row.type] } : row));
