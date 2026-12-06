import { shaftAutomaticDefinitions, shaftReferenceDefinitions } from './shaftReferenceDefinitions.js';
import { shaftThreadDefinitions } from './shaftThreadDefinitions.js';

const length = (key, title, value) => ({ key, title, unit: 'mm', value, min: 0.000001, optional: value === null });
const measurement = (key, label, source, unit = 'mm') => ({ key, label, source, unit });
// 阈值初值取样件几何的合理区间，先挡住明显异常（单位错误、退化面），
// 再按复核结果收窄；null 表示不设限，会让库只有字段没有标定值。
const radialHoleInputs = () => [
  length('minimumDiameterMm', '最小孔径', 0.5),
  length('maximumDiameterMm', '最大孔径', 500),
  { key: 'maximumAngleDeviationDeg', title: '垂直角度容差', unit: '°', value: 5, min: 0, max: 45 },
];
const radialDirectionConditions = [
  { title: '方向', description: '孔轴经过零件主轴，实际夹角在垂直容差内。' },
  { title: '孔径', description: '实际孔径满足已设置的上下限。', range: ['minimumDiameterMm', 'maximumDiameterMm'] },
];
const radialPositionOutputs = [
  measurement('axisAngleDeg', '孔轴与主轴夹角', '两轴方向的锐角', '°'),
  measurement('stationMm', '轴向位置', '孔中心在零件主轴上的投影'),
  measurement('axis', '孔轴方向', '孔壁圆柱的轴向量', ''),
];
const holeDepthInputs = () => [length('minimumDepthMm', '最小孔深', 0.2), length('maximumDepthMm', '最大孔深', 1000)];
const axisPosition = measurement('stationMm', '轴向位置', '该面在轴类主轮廓上的位置');
const diameterRange = { title: '外径', description: '实际外径满足已设置的上下限。', range: ['minimumDiameterMm', 'maximumDiameterMm'] };
const diameterInputs = () => [length('minimumDiameterMm', '最小外径', 1), length('maximumDiameterMm', '最大外径', 3000)];
const surfaceRole = (label, kind, description) => ({ key: 'surface', label, kind, description, color: '#7c3aed' });
const blindHoleRoles = [
  { key: 'bore', label: '孔壁', kind: 'cylinder', description: '盲孔的内圆柱面，可由多个分片组成', color: '#7c3aed' },
  { key: 'floor', label: '孔底', kind: 'plane', description: '与孔壁共用完整圆边、封闭孔轴的平面', color: '#057f74' },
];
const role = (key, label, kind, description, color = '#7c3aed') => ({ key, label, kind, description, color });
const earRoles = [
  role('outerArc', '外圆弧', 'cylinder', '与耳孔同轴的外轮廓圆弧'),
  role('cheeks', '耳侧平面', 'plane', '与外圆弧及耳孔相接的侧面', '#057f74'),
  { ...role('sides', '侧边与根部', 'plane', '通过共享直边连接耳侧平面的轮廓或根部'), optional: true },
];
const axialLimits = [measurement('startMm', '轴向起点', '特征沿主轴的起点'),
  measurement('endMm', '轴向终点', '特征沿主轴的终点')];
const earOutputs = [measurement('outerDiameterMm', '外圆弧直径', '同轴外圆弧的直径'),
  measurement('thicknessMm', '耳厚', '单耳两侧平面之间的距离'), axisPosition];
const sharedBoundary = description => [{ title: '共享边界', description }];
const pistonRodFamily = '非回转体活塞杆';
const parkerRodEnds = { title: 'Parker 0900P-6 活塞杆端部尺寸图', url: 'https://www.wilson-company.com/images/document/Pneumatic%20Cylinders/Pneumatic%20Actuator%20Products-Cylinders.pdf#page=61' };

export const ringCode = 'SHAFT_RING_GROOVE';
export const featureDefinitions = [
  {
    code: ringCode, type: 'ring_groove', name: '外圆环槽', family: '轴类',
    description: '槽底和两侧较大的外圆通过完整同轴圆边连接径向槽壁，连接处可经过相切圆角。',
    roles: [
      { key: 'bottom', label: '槽底', kind: 'cylinder', description: '与主轴同轴的完整外圆柱面', color: '#7c3aed' },
      { key: 'leftWall', label: '左槽壁', kind: 'plane', description: '左侧径向平面', color: '#057f74' },
      { key: 'rightWall', label: '右槽壁', kind: 'plane', description: '右侧径向平面', color: '#bd5708' },
      { key: 'transition', label: '过渡圆角', kind: 'torus', description: '连接槽壁的相切圆角面', optional: true, color: '#2563eb' },
    ],
    basicInfo: [length('minimumWidthMm', '最小槽宽', 0.2), length('minimumDepthMm', '最小槽深', 0.1),
      length('maximumBottomLengthMm', '最大槽底长度', null)],
    conditions: [
      { title: '槽底', description: '槽底为完整的同轴外圆柱面。' },
      { title: '连接', description: '沿完整同轴圆边直接或跨相切圆角连接径向槽壁，槽壁外侧连接较大的外圆。' },
      { title: '尺寸', description: '槽宽与两侧槽深须达到下限，槽底圆柱段长度须在设置的上限内。' },
    ],
    outputs: [
      measurement('widthMm', '槽宽', '两侧槽壁的轴向距离'),
      measurement('bottomLengthMm', '槽底长度', '槽底圆柱段的轴向长度'),
      measurement('bottomDiameterMm', '槽底直径', '槽底圆柱直径'),
      measurement('leftDepthMm', '左槽深', '左侧外圆半径减去槽底半径'),
      measurement('rightDepthMm', '右槽深', '右侧外圆半径减去槽底半径'),
      measurement('startMm', '轴向起点', '左槽壁相对主轮廓起点的位置'),
      measurement('endMm', '轴向终点', '右槽壁相对主轮廓起点的位置'),
    ],
    samples: 'D002_1-3001B 验证直接连接的环槽，A092-0003 验证带圆角过渡的环槽。',
  },
  {
    code: 'SHAFT_RADIAL_HOLE', type: 'radial_through_hole', name: '径向通孔', family: '轴类',
    description: '从已确认贯通的圆柱孔中，识别孔轴经过零件主轴且方向接近垂直的孔。开口由贯通性判定校验。',
    roles: [{ key: 'bore', label: '孔壁', kind: 'cylinder', description: '贯通孔的内圆柱面，可由多个分片组成', color: '#7c3aed' }],
    basicInfo: radialHoleInputs(),
    conditions: [
      { title: '贯通性', description: '孔壁为现有几何判定识别出的通孔，具有两个开口。' },
      ...radialDirectionConditions,
    ],
    outputs: [
      measurement('diameterMm', '孔径', '孔壁圆柱直径'),
      ...radialPositionOutputs,
    ],
    samples: 'P02_radial_holes 验证 Ø8 径向通孔和同件盲孔。',
  },
  {
    code: 'SHAFT_RADIAL_BLIND_HOLE', type: 'radial_blind_hole', name: '径向盲孔', family: '轴类',
    description: '识别孔轴经过零件主轴、方向接近垂直且具有封闭平底的盲孔。',
    roles: blindHoleRoles,
    basicInfo: [...radialHoleInputs(), ...holeDepthInputs()],
    conditions: [
      { title: '封底', description: '孔壁一端开口，另一端沿同轴圆边与垂直于孔轴的平底相接。' },
      ...radialDirectionConditions,
      { title: '孔深', description: '孔口至平底的轴向深度满足已设置的上下限。', range: ['minimumDepthMm', 'maximumDepthMm'] },
    ],
    outputs: [
      measurement('diameterMm', '孔径', '孔壁圆柱直径'),
      measurement('depthMm', '孔深', '沿孔轴从孔口最外侧至平底的距离'),
      ...radialPositionOutputs,
    ],
    samples: 'P02_radial_holes 验证 Ø6 × 12 mm 径向平底盲孔，同件 Ø8 通孔及 Ø10 轴向盲孔为对照。',
  },
  {
    code: 'SHAFT_EXTERNAL_CYLINDER', type: 'shaft_external_surface', name: '外圆', family: '轴类',
    description: '来自轴类主轮廓的同轴外圆段，保留外圆上的开孔。与局部凸台相接的外圆单独分类。',
    roles: [surfaceRole('外圆柱面', 'cylinder', '同一外圆段对应的圆柱面')],
    basicInfo: [...diameterInputs(), length('minimumLengthMm', '最小轴向长度', 0.5)],
    conditions: [
      { title: '同轴外圆', description: '来自与零件主轴同轴的外圆段。已归入环槽或圆角对扁台阶的面随相应组合审核。' },
      diameterRange,
      { title: '长度', description: '外圆段长度满足已设置的下限。' },
    ],
    outputs: [
      measurement('diameterMm', '外径', '外圆直径'), measurement('lengthMm', '轴向长度', '外圆段轴向跨度'),
      measurement('startMm', '轴向起点', '外圆段起点'), measurement('endMm', '轴向终点', '外圆段终点'),
    ],
    samples: 'P02_radial_holes 验证 Ø40 × 125 mm 和 Ø32 × 35 mm 两段外圆。',
  },
  {
    code: 'SHAFT_BOSS_INTERRUPTED_CYLINDER', type: 'boss_interrupted_cylinder', name: '带凸台外圆', family: '轴类',
    description: '被高出参考圆柱的局部凸台打断的外圆，需结合凸台核对加工路径。',
    roles: [surfaceRole('受凸台打断的圆柱面', 'cylinder', '沿共享边连接局部凸台根部的参考外圆')],
    basicInfo: [...diameterInputs(), length('minimumLengthMm', '最小轴向长度', 0.5)],
    conditions: [...sharedBoundary('同轴圆柱面沿共享边连接已验证的局部凸台。'), diameterRange,
      { title: '长度', description: '圆柱面的轴向跨度满足已设置的下限。' }],
    outputs: [measurement('diameterMm', '参考直径', '圆柱面的几何直径'),
      measurement('lengthMm', '轴向跨度', '圆柱面沿主轴的跨度'), ...axialLimits],
    samples: '29.stp 两段 Ø15.875 圆柱面分别与局部凸台相接。',
  },
  {
    code: 'SHAFT_FACE', type: 'shaft_end_face', name: '端面', family: '轴类',
    description: '识别轴类主轮廓两端的平面，包括被槽口分隔的环形端面及轴向槽形成的非圆闭合端面。',
    roles: [surfaceRole('端平面', 'plane', '同一端面的一个或多个共面几何面'),
      { ...role('rounds', '端面圆角', 'torus', '端平面到外圆路径上的同轴圆角', '#057f74'), optional: true },
      { ...role('cones', '端部锥面', 'cone', '端平面到外圆路径上的同轴锥面', '#bd5708'), optional: true }],
    basicInfo: diameterInputs(),
    conditions: [{ title: '端部', description: '完整端面直接或经同轴过渡面连接外圆。开放槽分隔的环形端面各片应共面并连接槽壁。非圆闭合端面需位于轴向极端，外边界由外圆、槽底和槽壁共同闭合。' }, diameterRange],
    outputs: [measurement('diameterMm', '端面外包直径', '端面外缘相对轴线的最大直径'), axisPosition,
      measurement('outline', '轮廓形态', 'STEP 端面外边界', ''),
      measurement('areaMm2', '端面面积', '同一端面的各分片实际面积之和', 'mm²')],
    samples: 'P02 验证完整端面，A066Z-107 验证跨圆角及锥面的端面，A095-0007 验证槽口分隔的环形端面。',
  },
  {
    code: 'SHAFT_SHOULDER_FACE', type: 'shaft_shoulder_face', name: '台阶肩面', family: '轴类',
    description: '识别连接两段不同直径同轴外圆的径向平面。',
    roles: [surfaceRole('肩平面', 'plane', '与台阶两侧外圆直接或经圆角相接的径向平面'),
      { ...role('rounds', '肩面圆角', 'torus', '连接肩面和外圆的同轴圆环面', '#057f74'), optional: true }],
    basicInfo: [length('minimumRadialWidthMm', '最小径向宽度', 0.2)],
    conditions: [
      { title: '台阶连接', description: '通过完整圆边直接连接两侧同轴外圆，或沿共享边跨过圆角连接。环槽槽壁归入环槽。' },
      { title: '宽度', description: '肩面径向宽度满足已设置的下限。' },
    ],
    outputs: [
      measurement('radialWidthMm', '径向宽度', '台阶两侧外圆半径之差'), axisPosition,
      measurement('outerDiameterMm', '外边界直径', '较大外圆直径'),
      measurement('innerDiameterMm', '内边界直径', '较小外圆直径'),
      measurement('areaMm2', '肩面面积', '肩平面实际面积', 'mm²'),
    ],
    samples: 'P02_radial_holes 验证轴向 125 mm、径向宽度 4 mm 的台阶肩面。',
  },
  {
    code: 'SHAFT_AXIAL_BLIND_HOLE', type: 'axial_blind_hole', name: '轴向盲孔', family: '轴类',
    description: '识别从零件端面开口、孔轴与主轴同轴且具有封闭平底的盲孔。',
    roles: blindHoleRoles,
    basicInfo: [...radialHoleInputs().slice(0, 2), ...holeDepthInputs()],
    conditions: [
      { title: '同轴和端部开口', description: '圆柱孔壁与主轴同轴，孔口位于零件端面。' },
      { title: '封底', description: '孔壁另一端沿完整圆边连接垂直于孔轴的平底。' },
      { title: '孔径', description: '实际孔径满足已设置的上下限。', range: ['minimumDiameterMm', 'maximumDiameterMm'] },
      { title: '孔深', description: '实际孔深满足已设置的上下限。', range: ['minimumDepthMm', 'maximumDepthMm'] },
    ],
    outputs: [
      measurement('diameterMm', '孔径', '孔壁圆柱直径'), measurement('depthMm', '孔深', '孔口到平底的轴向距离'),
      measurement('entryStationMm', '孔口轴向位置', '孔口相对轴类主轮廓起点的位置'),
      measurement('floorStationMm', '孔底轴向位置', '平底相对轴类主轮廓起点的位置'),
      measurement('axis', '孔轴方向', '孔壁圆柱的轴向量', ''),
    ],
    samples: 'P02_radial_holes 验证 Ø10 × 40 mm 轴向平底盲孔。',
  },
  {
    code: 'SHAFT_AXIAL_CONICAL_BLIND_HOLE', type: 'axial_conical_blind_hole', name: '轴向锥底盲孔', family: '轴类',
    description: '从轴端面开口，沿同轴圆柱孔壁延伸至闭合内锥底，孔口可带扩径锥面。',
    roles: [blindHoleRoles[0], role('tip', '锥底', 'cone', '在轴内闭合为锥尖的内锥面，可由多个分片组成', '#057f74'),
      { ...role('entry', '孔口锥面', 'cone', '连接轴端面与圆柱孔壁的同轴扩径内锥面', '#bd5708'), optional: true }],
    basicInfo: [...radialHoleInputs().slice(0, 2), ...holeDepthInputs()],
    conditions: [
      { title: '端部开口', description: '圆柱孔壁与主轴同轴，其入口经完整圆边直接或通过扩径内锥面接到轴端面。' },
      { title: '闭合内锥底', description: '孔壁另一端经完整圆边连接收尖的内锥底。孔壁及锥底边界不得与侧孔或其他内腔连通。' },
      { title: '孔径', description: '实际孔径满足已设置的上下限。', range: ['minimumDiameterMm', 'maximumDiameterMm'] },
      { title: '孔深', description: '孔口至锥尖的总深满足已设置的上下限。', range: ['minimumDepthMm', 'maximumDepthMm'] },
    ],
    outputs: [
      measurement('diameterMm', '孔径', '内圆柱直径'),
      measurement('cylinderDepthMm', '圆柱段深度', '内圆柱孔壁两端之间的轴向距离'),
      measurement('depthMm', '总深度', '端面孔口至锥尖的轴向距离'),
      measurement('tipDepthMm', '锥底深度', '锥底大端至锥尖的轴向距离'),
      measurement('tipAngleDeg', '锥底顶角', '内锥面半锥角的两倍', '°'),
      measurement('entryDiameterMm', '孔口直径', '孔口扩径锥面与轴端面相接处的直径'),
      measurement('entryDepthMm', '孔口锥面深度', '孔口锥面沿主轴的长度'),
      measurement('entryAngleDeg', '孔口锥角', '孔口锥面半锥角的两倍', '°'),
      measurement('entryStationMm', '孔口轴向位置', '端面孔口沿主轴的位置'),
      measurement('tipStationMm', '锥尖轴向位置', '锥尖沿主轴的位置'),
      measurement('axis', '孔轴方向', '内圆柱的轴向量', ''),
    ],
    samples: '27.stp 的孔径为 Ø6.8，圆柱段深 30 mm，锥底顶角 118°。310.stp 的两个锥面分片组成 120° 锥底。111.stp 的孔口为 Ø3.8、锥角 90°、深 0.25 mm。232.stp 的两端各有一处 Ø8.5、锥角 60° 的孔口。',
  },
  {
    code: 'SHAFT_FLAT', type: 'shaft_milled_flat', name: '扁位平面', family: '轴类',
    description: '识别轴外圆上沿主轴方向延伸、且两端有边界的切削平面。',
    roles: [role('flat', '扁位平面', 'plane', '平行于主轴并切入外圆的平面'),
      role('boundaries', '轴向边界面', 'plane', '两端与扁位及外圆相接的径向平面', '#057f74')],
    basicInfo: [], conditions: sharedBoundary('扁位平面与同一外圆及两端边界面共享边，边界顶点须位于参考外圆包络以内或其边界上。'),
    outputs: [
      measurement('lengthMm', '轴向长度', '两个轴向边界之间的距离'),
      measurement('depthMm', '径向切深', '外圆半径减去主轴到扁位平面的距离'),
      measurement('acrossFlatsMm', '对边距', '同位置的两块相对扁位平面之间的距离'),
      ...axialLimits,
    ],
    samples: 'P01 验证两处长 25 mm 的扁位，P05 验证两处长 15 mm 的扁位，对边距均为 24 mm。601.stp 的凸肋侧壁用于排除对照。',
  },
  {
    code: 'SHAFT_CHAMFER', type: 'shaft_end_chamfer', name: '端部倒角', family: '轴类',
    description: '识别主轮廓端部、连接外圆与端平面的同轴圆锥过渡。',
    roles: [role('transition', '倒角锥面', 'cone', '与外圆和端平面分别相接的圆锥面')],
    basicInfo: [], conditions: sharedBoundary('圆锥面属于轴类主轮廓，并连到主轮廓端部。'),
    outputs: [measurement('radialWidthMm', '径向宽度', '倒角两端半径差'),
      measurement('axialSpanMm', '轴向宽度', '倒角两端轴向距离'),
      measurement('angleDeg', '倒角角度', '圆锥半角', '°'), ...axialLimits],
    samples: 'P01、P05 均含轴向宽 1 mm 的 45° 端部倒角。',
  },
  {
    code: 'SHAFT_INTEGRAL_EYE', type: 'integral_eye', name: '整体单耳', family: '轴类',
    description: '在轴端识别由同轴弧形外轮廓、侧面及根部组成的单耳。',
    roles: earRoles, basicInfo: [],
    conditions: sharedBoundary('外圆弧和耳孔同轴，且共享同一对耳侧平面。'),
    outputs: earOutputs, samples: 'P03 验证 Ø38 外圆弧、20 mm 耳厚的整体单耳。',
  },
  {
    code: 'SHAFT_EYE_HOLE', type: 'eye_through_hole', name: '单耳通孔', family: '轴类',
    description: '识别贯穿整体单耳两侧平面的同轴通孔。',
    roles: [role('bore', '孔壁', 'cylinder', '与单耳两侧平面分别相接的内圆柱面')], basicInfo: [],
    conditions: sharedBoundary('孔壁和外圆弧同轴，孔轴与两侧平面垂直。'),
    outputs: [measurement('diameterMm', '孔径', '内圆柱面直径'), measurement('depthMm', '孔长', '两耳侧平面之间的距离'), axisPosition],
    samples: 'P03 验证 Ø16 × 20 mm 单耳通孔。',
  },
  {
    code: 'SHAFT_FORK_EARS', type: 'fork_ears', name: '整体叉耳', family: '轴类',
    description: '识别由两处同轴并相互分离的耳部组成的整体叉耳。',
    roles: earRoles, basicInfo: [],
    conditions: sharedBoundary('两处耳部同轴、等径，内侧通过可定位的开口叉槽分开。'),
    outputs: [measurement('overallWidthMm', '整体宽度', '沿耳孔轴测得的外侧距离'), ...earOutputs],
    samples: 'P04 验证整体宽 36 mm、单耳厚 11 mm 的叉耳。',
  },
  {
    code: 'SHAFT_FORK_SLOT', type: 'fork_slot', name: '开口叉槽', family: '轴类',
    description: '识别位于两叉耳之间、沿主轴方向开口的槽。',
    roles: [role('walls', '槽壁', 'plane', '两叉耳相向的内侧平面'),
      role('floor', '槽底', 'plane', '与两侧内壁共享直边的径向平面', '#057f74')],
    basicInfo: [], conditions: sharedBoundary('两个内侧平面都与同一个轴向封底平面共享直边。'),
    outputs: [measurement('widthMm', '槽宽', '两内侧平面之间的距离'), measurement('stationMm', '槽底轴向位置', '槽底相对轴类主轮廓起点的位置')],
    samples: 'P04 验证槽宽 14 mm、槽底轴向位置 128 mm。',
  },
  {
    code: 'SHAFT_FORK_HOLES', type: 'fork_coaxial_holes', name: '叉耳同轴孔', family: '轴类',
    description: '把被开口叉槽分开的两个等径通孔识别为一组同轴孔。',
    roles: [role('firstBore', '第一耳孔壁', 'cylinder', '沿孔轴排序的第一段通孔壁'),
      role('secondBore', '第二耳孔壁', 'cylinder', '沿孔轴排序的第二段通孔壁', '#057f74')],
    basicInfo: [], conditions: sharedBoundary('两个通孔分别贯穿各自的叉耳，并且同轴、等径。'),
    outputs: [measurement('diameterMm', '孔径', '两孔相同的内径'),
      measurement('firstDepthMm', '第一耳孔长', '第一段内圆柱面轴向跨度'),
      measurement('secondDepthMm', '第二耳孔长', '第二段内圆柱面轴向跨度'),
      measurement('gapMm', '两孔间距', '两段孔壁之间的开口间距'), axisPosition],
    samples: 'P04 验证一组 Ø14 同轴孔，每段长 11 mm。',
  },
  {
    code: 'SHAFT_ROUND_KEYWAY', type: 'round_ended_keyway', name: '圆端键槽', family: '轴类',
    description: '识别平底、两条平行侧壁与一对同径圆端围成的轴向键槽。',
    roles: [role('floor', '槽底', 'plane', '与双侧壁和两圆端相接的平底'),
      role('walls', '直槽壁', 'plane', '与两个圆端相接的平行侧壁', '#057f74'),
      role('roundEnds', '圆端面', 'cylinder', '位于键槽两端的半圆柱面', '#bd5708')],
    basicInfo: [], conditions: sharedBoundary('两圆端沿主轴排列、半径相同且直径等于槽宽，平底及两侧壁均与圆端相接。'),
    outputs: [
      measurement('widthMm', '槽宽', '两平行侧壁之间的距离'),
      measurement('lengthMm', '总长', '两圆端圆心距加槽宽'),
      measurement('depthMm', '径向槽深', '外圆半径减去主轴到槽底的距离'),
      measurement('radiusMm', '圆端半径', '圆端圆柱半径'), ...axialLimits,
    ],
    samples: 'P05 验证宽 8 mm、长 28 mm、深 5 mm 的圆端键槽。',
    sources: [{ title: 'CN207864287U 防转键槽（圆端几何取自 P05）', url: 'https://patents.google.com/patent/CN207864287U/en' }],
  },
  {
    code: 'SHAFT_INTERSECTING_OIL_HOLES', type: 'intersecting_oil_holes', name: '相交油孔与轴向深孔', family: '轴类',
    description: '把贯入轴向深孔的径向油孔及深孔孔底作为一个连通组合。',
    roles: [role('deepBore', '轴向深孔孔壁', 'cylinder', '与主轴同轴并从端部开口的深孔孔壁'),
      role('oilPort', '径向油孔孔壁', 'cylinder', '从外圆开口并通过共享曲边连通深孔的孔壁', '#057f74'),
      role('floor', '深孔平底', 'plane', '封闭轴向深孔末端的平面', '#bd5708')],
    basicInfo: [], conditions: sharedBoundary('两个内圆柱面互相垂直并共享相交边，径向孔连到外圆，轴向孔有单独的封闭平底。'),
    outputs: [
      measurement('diameterMm', '轴向孔径', '轴向深孔内径'),
      measurement('portDiameterMm', '油孔直径', '径向油孔内径'),
      measurement('depthMm', '轴向孔深', '轴向孔口到平底的距离'),
      measurement('stationMm', '油孔轴向位置', '油孔中心在主轴上的投影'),
      measurement('entryStationMm', '深孔孔口轴向位置', '深孔孔口相对主轮廓起点的位置'),
      measurement('floorStationMm', '深孔孔底轴向位置', '深孔平底相对主轮廓起点的位置'),
    ],
    samples: 'P05 验证 Ø5 油孔与 Ø10 × 85 mm 轴向深孔的连通组合。',
    sources: [{ title: 'US3552429A 杆内轴向通道与径向通道连通（平底取自 P05）', url: 'https://patents.google.com/patent/US3552429A/en' }],
  },
  {
    code: 'SHAFT_STEPPED_AXIAL_BORE', type: 'stepped_axial_bore', name: '轴向多段内孔', family: '轴类',
    description: '按实际共享圆边合并相连的同轴内圆段及过渡，支持孔轴平行于主轴的偏心阶梯通孔。',
    roles: [
      role('bore', '内圆柱面', 'cylinder', '通过过渡面连通的各段同轴内圆'),
      { ...role('steps', '内孔台阶', 'plane', '位于相邻内圆之间的环形肩面', '#057f74'), optional: true },
      { ...role('rounds', '内孔圆角', 'torus', '连接各内圆段的圆环过渡', '#2563eb'), optional: true },
      { ...role('cones', '内孔锥面', 'cone', '孔口或相邻内圆段之间的圆锥过渡', '#bd5708'), optional: true },
    ],
    basicInfo: [], conditions: sharedBoundary('至少两个同轴内圆段，通过共享的同轴圆边或圆弧分片连通。'),
    outputs: [
      measurement('segmentCount', '内圆段数', '按轴向排序的圆柱段数', '段'),
      measurement('minimumDiameterMm', '最小内径', '各内圆段直径最小值'),
      measurement('maximumDiameterMm', '最大内径', '各内圆段直径最大值'),
      measurement('diametersMm', '各段内径', '从主轴起点方向排序的内圆直径'), ...axialLimits,
      measurement('lengthMm', '贯通长度', '两个外部开口之间的轴向距离'),
      measurement('offsetMm', '孔轴偏心距', '孔轴与零件主轴的距离'),
      measurement('openings', '外部开口数', '贯通空腔连接的完整开口', '处'),
    ],
    samples: 'A092-0003 和 A095-0007 验证内孔过渡。D002/1-3001B 验证 Ø5.188 和 Ø3 组成的偏心阶梯通孔。',
  },
  {
    code: 'SHAFT_CONICAL_BORE_WITH_PORT', type: 'conical_bore_with_port', name: '锥底轴向孔与连通侧孔', family: '轴类',
    description: '识别从端部开口、具有锥形孔底，且与侧孔共享相交边的轴向孔组。',
    roles: [
      role('bore', '轴向孔壁', 'cylinder', '与零件主轴同轴的内圆柱面'),
      role('port', '侧孔孔壁', 'cylinder', '从外圆开口并与轴向孔共享边', '#057f74'),
      role('tip', '锥底', 'cone', '与轴向孔壁共享圆边并收至主轴的钻尖锥面', '#bd5708'),
      role('entry', '孔口倒角', 'cone', '轴端开口和轴向孔壁之间的圆锥过渡', '#2563eb'),
      { ...role('portEntry', '侧孔口过渡', 'bspline', '侧孔壁与零件外圆之间的过渡面', '#64748b'), optional: true },
    ],
    basicInfo: [], conditions: sharedBoundary('孔口、孔壁与锥底沿轴向连接，侧孔与轴向孔壁直接共享相交边。'),
    outputs: [
      measurement('diameterMm', '轴向孔径', '同轴内圆柱直径'),
      measurement('portDiameterMm', '侧孔直径', '侧孔内圆柱直径'),
      measurement('cylinderDepthMm', '圆柱段长度', '轴向圆柱段跨度'),
      measurement('depthMm', '含锥底总深度', '从端部孔口至锥尖的轴向距离'),
      measurement('stationMm', '侧孔轴向位置', '侧孔中心投影到主轴的位置'),
      measurement('tipStationMm', '锥尖轴向位置', '锥尖在轴类主轮廓上的位置'),
    ],
    samples: 'A095-0007 验证 Ø4.134 轴向孔与 Ø2.459 侧孔连通。',
  },
  {
    code: 'SHAFT_ROUNDED_FLATS_BAND', type: 'rounded_opposed_flats_band', name: '圆角对扁台阶', family: '轴类',
    description: '识别同一轴向台阶内的一对相对扁位及其边角过渡。',
    roles: [
      role('flats', '对扁平面', 'plane', '位于台阶两侧的相对平面'),
      role('shoulders', '轴向肩面', 'plane', '限制两侧扁位轴向范围的同一对平面', '#057f74'),
      role('arcs', '外圆弧', 'cylinder', '对扁台阶上保留的同轴外圆面', '#bd5708'),
      role('edgeRounds', '边圆角面', 'cylinder', '沿扁位直边延伸的等半径圆柱过渡', '#2563eb'),
      role('corners', '球形转角面', 'sphere', '连接相邻边圆角的球面分片', '#64748b'),
      role('axialRounds', '轴向圆角面', 'torus', '连接外圆弧与肩面的圆环过渡', '#9a3412'),
    ],
    basicInfo: [], conditions: sharedBoundary('对扁同处一个台阶，边圆角、球形转角、轴向过渡与两侧肩面的共享边可追溯。'),
    outputs: [
      measurement('acrossFlatsMm', '对边距', '两个相对平面之间的距离'),
      measurement('lengthMm', '轴向宽度', '两个轴向肩面的距离'),
      measurement('radiusMm', '边圆角半径', '扁位周缘圆柱过渡半径'),
      measurement('diameterMm', '实际外圆弧直径', '保留外圆弧的直径'), ...axialLimits,
    ],
    samples: 'A095-0007 验证轴向 51–54 mm 的对扁台阶。',
  },
  {
    code: 'SHAFT_EDGE_FILLET', type: 'shaft_edge_fillet', name: '独立过渡圆角', family: '轴类',
    description: '将已由 STEP 解析曲面和相切支撑证明的圆角列入加工审核，包括圆环面、圆柱面和球面转角。',
    roles: [{ ...role('transition', '过渡圆角面', 'torus', '与相邻支撑面相切的圆角面，可含多个分片'),
      acceptedKinds: ['torus', 'cylinder', 'sphere'] }],
    basicInfo: [], conditions: sharedBoundary('圆柱圆角两侧沿共享直边相切，球面转角接到至少两处同半径圆角。已归入所属特征的圆角随其审核。'),
    outputs: [measurement('radiusMm', '圆角半径', '解析圆环面的次半径，或圆柱面、球面的半径'),
      measurement('surfaceKind', '过渡面类型', 'STEP 解析曲面类型', '')],
    samples: 'A092-0003、A095-0007 验证 R0.3 圆柱圆角，E008-4211-121 验证多种圆柱圆角半径。',
  },
  {
    code: 'SHAFT_EDGE_CHAMFER', type: 'shaft_edge_chamfer', name: '独立过渡倒角', family: '轴类',
    description: '将同时连接端平面和圆柱支撑面的独立锥面列入加工审核。',
    roles: [role('transition', '过渡锥面', 'cone', '通过不同圆边分别连接平面和圆柱面的锥面')],
    basicInfo: [], conditions: sharedBoundary('锥面与支撑平面、圆柱面共享不同的圆边。已归入组合特征的倒角随组合审核。'),
    outputs: [measurement('radialWidthMm', '径向宽度', '圆锥段两端半径差'),
      measurement('axialSpanMm', '轴向宽度', '圆锥段轴向投影长度'),
      measurement('angleDeg', '倒角角度', '圆锥半角', '°')],
    samples: 'A092、A095 验证零件上的多处 30°、45° 过渡。',
  },
  {
    code: 'SHAFT_TRANSVERSE_BORE_PAIR', type: 'transverse_coaxial_bores', name: '横向同轴孔组', family: '轴类',
    description: '识别两处独立支承上的等径、同轴横向通孔，并保留各孔口倒角。',
    roles: [
      role('firstBore', '第一段孔壁', 'cylinder', '沿孔轴排序的第一段内圆柱面'),
      role('secondBore', '第二段孔壁', 'cylinder', '沿孔轴排序的第二段内圆柱面', '#057f74'),
      role('chamfers', '孔口倒角', 'cone', '四个孔口与支承平面相接的锥面分片', '#bd5708'),
    ],
    basicInfo: [], conditions: sharedBoundary('两个通孔轴线重合、孔径相等，且各自两端通过完整倒角圆边连接支承平面。'),
    outputs: [measurement('diameterMm', '孔径', '两段内圆共同直径'),
      measurement('firstDepthMm', '第一段圆柱长', '第一段内圆柱面的轴向跨度'),
      measurement('secondDepthMm', '第二段圆柱长', '第二段内圆柱面的轴向跨度'),
      measurement('gapMm', '支承间距', '两段通孔相对的支承平面间距'), axisPosition],
    samples: 'E008-4211-121 验证两处 Ø30 通孔与四个孔口倒角。',
  },
  {
    code: 'SHAFT_ROUNDED_RADIAL_SLOT', type: 'rounded_radial_slot', name: '径向圆角开口槽', family: '轴类',
    description: '识别跨接零件内外圆的开口槽，槽底与两侧壁之间为圆柱形圆角，内外边缘可带环面圆角。',
    roles: [
      role('floor', '槽底', 'plane', '垂直于主轴的共同槽底'),
      role('walls', '两侧槽壁', 'plane', '相对且平行的侧壁', '#057f74'),
      role('rounds', '槽底圆角', 'cylinder', '连接槽底与两侧槽壁的两段圆柱过渡', '#bd5708'),
      { ...role('rimRounds', '内外缘圆角', 'torus', '槽底通过它们分别连接内圆与外圆', '#8b5e3c'), optional: true },
    ],
    basicInfo: [], conditions: sharedBoundary('两段等半径的平行圆柱圆角连接同一槽底及相向槽壁，槽面组直接或经同轴环面圆角连接内外圆。'),
    outputs: [
      measurement('widthMm', '槽宽', '两侧平面之间的距离'), measurement('radiusMm', '槽底圆角半径', '圆柱过渡面的半径'),
      measurement('stationMm', '槽底轴向位置', '槽底相对轴类主轮廓起点的位置'),
    ],
    samples: 'A119Z-0009 验证直接连通型，A092-0003 验证槽底经环面圆角连通内外圆的形式。',
  },
  {
    code: 'SHAFT_RECESSED_RADIAL_WINDOW', type: 'recessed_radial_window', name: '带径向贯通窗口的复合凹槽', family: '轴类',
    description: '识别外圆凹槽和延伸至轴向内孔的径向窗口，每处窗口及其相接凹槽归为一项。',
    roles: [
      role('recess', '外侧凹槽', 'plane', '接外圆的凹槽平面和窗口两侧的共面凹槽底'),
      role('window', '贯通窗口壁', 'plane', '由凹槽伸向轴向内孔的侧壁及端壁', '#057f74'),
      role('rounds', '过渡圆角', 'cylinder', '凹槽与窗口轮廓内的圆柱过渡面', '#bd5708'),
    ],
    basicInfo: [], conditions: sharedBoundary('独立面组分别连接同轴内外圆，窗口两向有相对的平面，且沿窗口中部的径向截线可由外圆到达内孔。'),
    outputs: [
      measurement('widthMm', '窗口周向宽度', '窗口周向两侧平面间距'),
      measurement('heightMm', '窗口轴向宽度', '窗口轴向两侧平面间距'),
      measurement('recessDepthMm', '外侧凹槽深度', '外圆半径与凹槽底平面到主轴的径向距离之差'),
      axisPosition,
      measurement('patternCount', '等分数量', '同一轴向位置且等尺寸的完整等角度阵列实例数', '项'),
      measurement('patternSpacingDeg', '阵列角间距', '同一完整等角度阵列的相邻实例夹角', '°'),
    ],
    samples: 'A119Z-0009 验证 6 处沿圆周等分的复合凹槽。',
  },
  {
    code: 'PISTON_ROD_OPPOSED_WRENCH_FLATS', type: 'opposed_wrench_flats', name: '双扁扳手位', family: pistonRodFamily,
    description: '把杆体同一外圆段上相对的两个扳手扁位作为一组，统一核对对边距和有效长度。',
    basicInfo: [], roles: [
      role('flats', '相对扁位', 'plane', '沿主轴延伸且法向相反的两块切削平面'),
      role('boundaries', '轴向边界', 'plane', '连接扁位两端与原外圆的径向平面', '#057f74'),
    ],
    conditions: sharedBoundary('两扁位接在同一外圆段上，轴向起止一致，两个平面的外法向相反。'),
    outputs: [measurement('acrossFlatsMm', '对边距', '两相对扁位平面的法向距离'),
      measurement('lengthMm', '扁位长度', '共同轴向终点减起点'), ...axialLimits],
    samples: 'P01 为对边 24 mm、长度 25 mm。P05 为对边 24 mm、长度 15 mm。', sources: [parkerRodEnds],
  },
  {
    code: 'PISTON_ROD_SINGLE_EYE_END', type: 'single_eye_end', name: '整体单耳与销通孔', family: pistonRodFamily,
    description: '将整体单耳的轮廓、耳侧平面与横向销通孔归为一个杆端组合。',
    basicInfo: [], roles: [...earRoles, role('bore', '销孔壁', 'cylinder', '贯穿两个耳侧平面的内圆柱面', '#bd5708')],
    conditions: sharedBoundary('杆端单耳的销孔与外圆弧同轴，孔壁及外圆弧各自连到同一对耳侧平面。'),
    outputs: [...earOutputs, measurement('boreDiameterMm', '销孔直径', '内圆柱孔壁直径')],
    samples: 'P03 为外圆弧 Ø38、耳厚 20 mm、销孔 Ø16。',
    sources: [{ title: 'CN224592468U 一体式活塞杆的环形耳部', url: 'https://patents.google.com/patent/CN224592468U/zh' }],
  },
  {
    code: 'PISTON_ROD_CLEVIS_END', type: 'clevis_end', name: '整体叉耳、叉槽与同轴销孔', family: pistonRodFamily,
    description: '将杆端双耳、分隔两耳的开口槽和两段销孔归为一个叉耳组合。',
    basicInfo: [], roles: [
      earRoles[0], role('cheeks', '叉耳外侧面', 'plane', '位于两个叉耳外侧的平面', '#057f74'), earRoles[2],
      role('slotWalls', '叉槽内壁', 'plane', '两个叉耳相向的内侧面', '#2563eb'),
      role('slotFloor', '叉槽底面', 'plane', '连接两内壁的径向平面', '#8b5e3c'),
      role('bores', '两段销孔壁', 'cylinder', '分别贯穿两耳的等径同轴孔壁', '#bd5708'),
    ],
    conditions: sharedBoundary('两耳的销孔同轴等径，分别贯穿各耳，两耳之间有开口槽且两内壁共享同一槽底。'),
    outputs: [measurement('overallWidthMm', '叉耳总宽', '沿销孔轴测量两耳最外侧平面之间的距离'),
      measurement('slotWidthMm', '叉槽宽度', '两内壁之间沿销孔轴的距离'),
      measurement('boreDiameterMm', '销孔直径', '两段同轴孔壁的几何直径'),
      measurement('slotFloorStationMm', '槽底轴向位置', '槽底相对轴类主轮廓起点的位置'), axisPosition],
    samples: 'P04 为叉耳总宽 36 mm、槽宽 14 mm、双耳各有一段 Ø14 销孔。',
    sources: [{ title: 'Festo 杆端叉接头目录（可拆叉头的几何参考，整体式由 P04 验证）', url: 'https://ftp.festo.com/public/pneumatic/SOFTWARE_SERVICE/Documentation/2020/US/PISTON-ROD-ATTACHMENTS_ENUS.PDF#page=2' }],
  },
  ...shaftAutomaticDefinitions,
  ...shaftThreadDefinitions,
];

export const referenceFeatureDefinitions = [
  {
    code: 'PISTON_ROD_THREADED_END_WITH_FLATS', type: 'threaded_end_with_flats', name: '杆端螺纹与扳手扁位', family: pistonRodFamily,
    description: '同一杆端的螺纹连接段和扳手扁位。Parker 目录包含外螺纹和内螺纹两种杆端形式。',
    basicInfo: [], roles: [
      role('thread', '内或外螺纹段', 'other', '由图纸或 PMI 确定螺纹类型及有效长度'),
      role('flats', '扳手扁位', 'plane', '杆端供扳手定位的切削平面', '#057f74'),
    ],
    conditions: [{ title: '同一杆端', description: '核对扁位和螺纹属于同一杆端，并按图纸确认轴向位置和螺纹规格。' }],
    outputs: [measurement('threadDesignation', '螺纹标注', '零件图或 PMI', ''),
      measurement('threadLengthMm', '有效螺纹长度', '零件图或 PMI 的有效长度尺寸'),
      measurement('acrossFlatsMm', '对边距', '图纸对边尺寸或两扁位平面的法向距离')],
    samples: 'Parker 目录杆端样式 4、8 和 9 可供图纸核对。', sources: [parkerRodEnds],
  },
  {
    code: 'PISTON_ROD_THREADED_END_WITH_LOCK_SLOT', type: 'threaded_end_with_lock_slot', name: '端部外螺纹与横向防松凹沟', family: pistonRodFamily,
    description: '用于螺纹连接耳环的杆端，局部横向凹沟与防松销的平面定位配合。',
    basicInfo: [], roles: [
      role('thread', '外螺纹段', 'other', '按图纸或 PMI 核对与耳环配合的外螺纹'),
      role('grooveFloor', '横向凹沟平底', 'plane', '杆端外表面局部凹沟内用于周向锁定的平面', '#057f74'),
    ],
    conditions: [{ title: '同一工件', description: '确认凹沟位于同一活塞杆的外端，并按装配图核对与销平面的锁定位置。耳环上的销孔属于配合件。' }],
    outputs: [measurement('threadDesignation', '外螺纹标注', '零件图或 PMI', ''),
      measurement('grooveStationMm', '凹沟轴向位置', '按图纸规定的端面或肩面基准测量'),
      measurement('grooveDepthMm', '凹沟深度', '按图纸规定的杆端外轮廓基准测量')],
    samples: '以 CN219119553U 的权利要求和附图核对，待补本地 STEP 样件。',
    sources: [{ title: 'CN219119553U 液压油缸活塞杆与耳环连接防松动结构', url: 'https://patents.google.com/patent/CN219119553U/en' }],
  },
  ...shaftReferenceDefinitions,
];

export function featureSchema(feature) {
  const saved = feature?.definition;
  if (feature?.featureKind === 'MANUFACTURING' && typeof saved?.code === 'string'
      && typeof saved.name === 'string' && Array.isArray(saved.roles) && Array.isArray(saved.outputs)) {
    return { ...saved, type: feature.type,
      roles: saved.roles.map(role => ({ ...role, label: role.label ?? role.key, optional: role.minCount === 0 })),
      outputs: saved.outputs.map(output => ({ ...output, label: output.label ?? output.key })) };
  }
  const registered = featureDefinitions.find(definition => definition.type === feature?.type || definition.code === saved?.code);
  return registered && {
    ...registered,
    roles: Array.isArray(saved?.roles) ? saved.roles : registered.roles,
    outputs: Array.isArray(saved?.outputs) ? saved.outputs : registered.outputs,
  };
}
