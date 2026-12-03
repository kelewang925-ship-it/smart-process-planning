import { shaftAutomaticDefinitions, shaftReferenceDefinitions } from './cad/shaftReferenceDefinitions.js';

const knowledge = [
  '加工特征知识', '加工方法知识', '材料加工知识', '加工经济精度', '表面质量知识', '毛坯选择知识',
  '加工余量知识', '定位基准知识', '装夹知识', '热处理知识', '表面处理知识', '刀具知识',
  '检验知识', '工艺标准', '典型工艺案例', '加工风险知识', '工艺术语知识', '工艺参数知识',
];
const rules = [
  '零件分类规则', '毛坯选择规则', '加工方法选择规则', '加工阶段划分规则', '加工精度规则',
  '表面粗糙度规则', '基准选择规则', '装夹方式规则', '工序顺序规则', '特征关联规则',
  '工序合并规则', '工序拆分规则', '热处理规则', '表面处理规则', '加工余量规则', '资源匹配规则', '检验规则', '工艺完整性规则',
];
const knowledgeDescriptions = [
  '各类加工特征的制造特点', '车削、铣削、钻削、磨削、镗削等加工方法', '材料加工性能及注意事项', '加工方法可经济达到的精度范围',
  '加工方法与表面粗糙度的关系', '棒料、锻件、铸件等的适用场景', '粗加工、半精加工和精加工余量', '粗基准、精基准与定位原则',
  '卡盘、顶尖、中心架及专用夹具等的装夹知识', '调质、淬火、回火、去应力等热处理知识', '镀铬、发黑、喷涂等表面处理知识',
  '刀具类型、材料及适用范围', '尺寸、形位公差和粗糙度检验', '国家标准、行业标准及厂内规范', '轴类和活塞杆类历史工艺',
  '变形、振动、薄壁和深孔等加工风险', '厂内术语、工序名称和加工方法编码', '切削速度、进给量等参数参考数据',
];
const ruleDescriptions = [
  '判断轴类零件及其子类', '根据材料、结构及批量选择毛坯', '根据特征及制造要求选择加工方法', '划分粗加工、半精加工和精加工阶段',
  '根据尺寸和公差筛选加工方法', '根据粗糙度筛选加工方法', '确定加工定位基准', '确定定位及装夹方式',
  '基准先行、先粗后精等工序顺序约束', '处理同轴孔、交叉孔及关联表面', '按装夹、设备及加工方向合并工序', '按精度、热处理及装夹变化拆分工序',
  '热处理与机械加工的顺序关系', '表面处理前后的加工及检验', '分配各阶段加工余量', '校验加工方法与设备、刀具及工装夹具的能力和兼容性',
  '确定检验项目、时机、方法及量具适用性', '检查工序遗漏、顺序冲突与制造要求覆盖情况',
];
export const availabilityLabels = { available: '可用', unavailable: '停用', maintenance: '维护中', retired: '报废', unknown: '待核' };
export const reviewLabels = { draft: '草稿', pending: '待审核', approved: '已审核', rejected: '已退回' };
export const recordLevelLabels = { asset: '单台／单件', model: '型号／规格', stock: '库存规格' };
const featureCodes = new Map([
  ...[...shaftAutomaticDefinitions, ...shaftReferenceDefinitions].map(row => [
    (row.specification ?? row.basicInfo).find(field => field.key === 'specificationCode')?.value, row.code,
  ]).filter(([code]) => code),
  ['T01', 'SHAFT_EXTERNAL_CYLINDER'], ['T02', 'SHAFT_SHOULDER_FACE'], ['T03', 'SHAFT_FACE'], ['T05', 'SHAFT_RING_GROOVE'],
  ['T08', 'SHAFT_EDGE_FILLET'], ['H02', 'SHAFT_AXIAL_BLIND_HOLE'], ['H03', 'SHAFT_RADIAL_HOLE'], ['H04', 'SHAFT_RADIAL_BLIND_HOLE'],
  ['H06', 'SHAFT_STEPPED_AXIAL_BORE'], ['H10', 'SHAFT_INTERSECTING_OIL_HOLES'], ['M01', 'SHAFT_FLAT'],
  ['M02', 'PISTON_ROD_OPPOSED_WRENCH_FLATS'], ['M03', 'SHAFT_ROUND_KEYWAY'], ['M04', 'SHAFT_INTEGRAL_EYE'],
  ['M05', 'SHAFT_FORK_EARS'], ['C05', 'PISTON_ROD_SINGLE_EYE_END'], ['C06', 'PISTON_ROD_CLEVIS_END'],
]);
export const featureCode = code => featureCodes.get(code) ?? code;
export const actionTypes = ['ADD_METHOD_CANDIDATE', 'EXCLUDE_METHOD', 'ADD_OPERATION', 'ADD_PRECEDENCE',
  'MERGE_OPERATION', 'SPLIT_OPERATION', 'REQUIRE_INSPECTION', 'REQUIRE_CAPABILITY_CHECK', 'REQUIRE_CONFIRMATION', 'BLOCK_PLANNING'];

const text = (key, label) => ({ key, label, type: 'text' });
const number = (key, label, unit, constraints = {}) => ({ key, label, type: 'number', unit, min: 0, ...constraints });
const range = (key, label, unit) => ({ ...number(key, label, unit), type: 'range' });
const codes = (key, label) => ({ key, label, type: 'codes' });
const list = selections => selections.map(([key, label]) => text(key, label));
const supported = [codes('supportedMethodCodes', '加工方法编码'), codes('supportedFeatureCodes', '加工特征编码'), codes('supportedMaterialCodes', '材料编码')];
const resourceFields = {
  EQ: [...supported, text('machiningDirections', '加工方向'), number('axisCount', '轴数', '轴', { integer: true }),
    number('maxSwingDiameterMm', '最大回转直径', 'mm'), number('maxMachiningDiameterMm', '实际最大加工直径', 'mm'),
    number('maxMachiningLengthMm', '最大工件长度', 'mm'), number('maxWorkpieceWeightKg', '最大工件重量', 'kg'),
    range('spindleSpeedRpm', '主轴转速', 'r/min'), number('declaredMaxPowerKw', '标称最大功率', 'kW'),
    { key: 'powerType', label: '标称功率类型', type: 'enum', options: ['主轴额定', '主轴峰值', '整机额定', '整机峰值'] },
    number('ratedSpindlePowerKw', '额定主轴功率', 'kW'), range('torqueNm', '扭矩', 'N·m'), range('feedMmPerMin', '进给', 'mm/min'),
    number('declaredPositionAccuracyMm', '标称定位精度', 'mm'), number('declaredRepeatPositionAccuracyMm', '标称重复定位精度', 'mm'),
    { key: 'declaredRoughness', label: '标称粗糙度声明', type: 'object' },
    ...list([['spindleInterface', '主轴／刀柄接口'], ['fixtureInterface', '夹具接口'], ['coolant', '冷却方式']])],
  CT: [...supported, ...list([['bodyModel', '刀体型号'], ['insertModel', '刀片型号'], ['toolMaterial', '刀具材料'], ['coating', '涂层'], ['shankInterface', '刀柄接口'], ['threadSpecification', '螺纹规格'], ['hardnessRange', '适用硬度'], ['coolant', '冷却要求'], ['wearStatus', '寿命／磨损状态'], ['cuttingParameterRef', '切削参数主数据引用']]),
    ...[['diameterMm', '直径'], ['effectiveLengthMm', '有效刃长'], ['overallLengthMm', '总长'], ['noseRadiusMm', '刀尖圆弧半径'], ['maxHoleDepthMm', '适用最大孔深'], ['maxOverhangMm', '悬伸上限']].map(([key, label]) => number(key, label, 'mm')),
    number('maxSpeedRpm', '转速上限', 'r/min'), number('stockQuantity', '库存数量', '件', { integer: true })],
  FX: [range('clampDiameterMm', '夹持直径', 'mm'), range('workpieceLengthMm', '工件长度', 'mm'), range('workpieceWeightKg', '工件重量', 'kg'),
    number('clampingStrokeMm', '夹紧行程', 'mm'), number('clampingForceN', '夹紧力', 'N'), number('repeatPositionAccuracyMm', '重复定位精度', 'mm'), number('maxSpeedRpm', '允许转速', 'r/min'),
    { key: 'fixtureClass', label: '夹具用途', type: 'enum', options: ['通用', '专用', '组合'] },
    ...list([['positioningMethod', '定位方式'], ['positioningElements', '定位元件'], ['clampingMethod', '夹紧方式'], ['degreesOfFreedom', '限制自由度'], ['supportLocations', '支承位置'], ['interfaceCode', '装配接口'], ['mountingMethod', '连接方式'], ['accessDirections', '可达方向'], ['interferenceLimits', '干涉限制'], ['drawingRef', '图纸及版本']]),
    codes('supportedPartCodes', '适用零件／零件族编码'), codes('supportedFeatureCodes', '适用特征编码')],
  MG: [codes('measurandCodes', '测量对象编码'), codes('inspectionItemCodes', '检验项目编码'), codes('supportedFeatureCodes', '适用特征编码'),
    range('rangeMm', '测量范围', 'mm'), number('resolutionMm', '分辨力', 'mm'), number('maxPermissibleErrorMm', '最大允许误差', 'mm'), number('uncertaintyMm', '测量不确定度', 'mm'),
    ...list([['probeSpecification', '测头规格'], ['measurementDirections', '测量方向'], ['standardRef', '适用标准'], ['environmentLimits', '环境限制'], ['calibrationCertificate', '校准证书编号']]),
    { key: 'calibrationStatus', label: '校准状态', type: 'enum', options: ['valid', 'expired', 'unknown'] },
    { key: 'calibrationDueDate', label: '校准有效期', type: 'date' }],
};
const machineTable = [text('tableSizeMm', '工作台尺寸（mm）'), text('axisTravelMm', '各轴行程（mm）')];
const resourceTypes = {
  EQ: [['LATHE', '普通车床'], ['CNC-LATHE', '数控车床'], ['MILL', '铣床', machineTable], ['MACHINING-CENTER', '加工中心', machineTable],
    ['DRILL', '钻床'], ['BORING', '镗床'], ['GRINDER', '磨床'], ['EDM', '线切割／电火花'],
    ['HEAT-TREATMENT', '热处理设备', [text('chamberSizeMm', '有效炉膛尺寸（mm）'), range('temperatureC', '温度', '°C'), text('atmosphere', '气氛')]],
    ['SURFACE-TREATMENT', '表面处理设备'], ['AUXILIARY', '辅助设备']],
  CT: [['TURNING', '车刀'], ['MILLING', '铣刀'], ['DRILL', '钻头'], ['BORING', '镗刀'], ['REAMER', '铰刀'],
    ['TAP', '丝锥'], ['THREADING', '螺纹刀'], ['GRINDING', '砂轮／磨具'], ['HOLDER', '刀柄'], ['INSERT', '刀片'], ['ACCESSORY', '刀具附件']],
  FX: [['CHUCK', '卡盘'], ['SOFT-JAW', '软爪'], ['CENTER', '顶尖'], ['STEADY-REST', '中心架'], ['FOLLOW-REST', '跟刀架'],
    ['VISE', '虎钳'], ['V-BLOCK', 'V 形块'], ['LOCATING', '定位夹紧元件'], ['TOOLING', '专用工装'], ['FIXTURE', '专用夹具'], ['MODULAR', '组合夹具']],
  MG: [['CALIPER', '游标／数显卡尺'], ['MICROMETER', '外径千分尺'], ['BORE-GAUGE', '内径量具'], ['INDICATOR', '百分表／千分表'],
    ['PLUG', '塞规'], ['RING', '环规'], ['THREAD', '螺纹量规'], ['ROUGHNESS', '粗糙度仪', [range('roughnessRangeUm', '粗糙度测量范围', 'μm')]], ['CMM', '三坐标测量机'], ['SPECIAL', '专用量具']],
};
const base = (catalog, code, name, sortOrder, parentCode = null, fieldDefinitions = []) => ({
  catalog, code, name, parentCode, fieldDefinitions, sortOrder, description: '', enabled: true, schemaVersion: 1, reviewStatus: 'approved',
});
const numbered = (area, prefix, names, descriptions) => names.map((name, index) => ({
  ...base(area, `${prefix}${String(index + 1).padStart(2, '0')}`, name, index + 1), description: descriptions[index],
}));
const resourceDescriptions = { EQ: '执行加工、处理及辅助作业', CT: '完成材料去除及加工', FX: '工件定位、支承、夹紧及工序辅助', MG: '测量尺寸、形位公差和表面质量' };
export const defaultCatalogCategories = {
  knowledge: numbered('knowledge', 'K', knowledge, knowledgeDescriptions),
  rules: numbered('rules', 'R', rules, ruleDescriptions),
  resources: Object.entries({ EQ: '设备', CT: '刀具', FX: '工装夹具', MG: '量具' }).flatMap(([code, name], index) => [
    { ...base('resources', code, name, index + 1, null, resourceFields[code]), description: resourceDescriptions[code] },
    ...resourceTypes[code].map(([suffix, label, fields], position) => base('resources', `${code}-${suffix}`, label, position + 1, code, fields)),
  ]),
};

export function resourceTemplate(categories, categoryCode, typeCode, schemaVersion) {
  const parent = categories.find(item => item.code === categoryCode && !item.parentCode);
  const type = categories.find(item => item.code === typeCode && item.parentCode === categoryCode);
  const version = type && schemaVersion && schemaVersion !== type.schemaVersion
    ? type.versions?.find(item => item.schemaVersion === schemaVersion) ?? type : type;
  return [...(parent?.fieldDefinitions ?? []), ...(version?.fieldDefinitions ?? [])];
}

export function incompatibleResourceFields(previous, next) {
  return previous.filter(field => !next.some(item => item.key === field.key && item.type === field.type && item.unit === field.unit))
    .map(field => field.key);
}

export const knowledgeTableByCategory = {
  K01: '特征分析', K02: '工艺路线', K03: '特征分析', K04: '检验与质量', K05: '检验与质量', K06: '工艺路线',
  K07: '工艺路线', K08: '工艺路线', K09: '资源选用', K10: '工艺路线', K11: '工艺路线', K12: '资源选用',
  K13: '检验与质量', K14: '场景要求', K15: '工艺路线', K16: '工艺路线', K17: '场景要求', K18: '工艺路线',
};
