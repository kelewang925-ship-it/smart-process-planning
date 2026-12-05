const operations = ['粗车', '精车', '钻孔', '铰孔', '铣削', '磨削', '滚齿', '检验', '钳工'];
export const materialGradeKey = grade => typeof grade === 'string' ? grade.trim().toLowerCase() : '';

export const masterTables = {
  materials: { name: '材料库', prefix: 'MAT', fields: [
    ['grade', '材料牌号'], ['standard', '材料标准', 'optional'], ['category', '材料类别', 'optional'],
    ['supplyCondition', '供货状态', 'optional'], ['properties', '性能与适用说明', 'optional'],
    ['source', '资料依据', 'optional'], ['note', '备注', 'optional'],
  ] },
  blanks: { name: '毛坯库', prefix: 'BL', fields: [
    ['type', '毛坯类型', ['棒料', '锻件', '铸件', '板材', '型材']], ['grade', '材料牌号', 'material-grade'],
    ['spec', '规格'], ['weight', '单件重量 (kg)', 'number'], ['radialAllowance', '径向余量 (mm)', 'number'],
    ['faceAllowance', '端面余量 (mm)', 'number'], ['supply', '供应方式', ['外购', '自制', '客户提供']],
    ['supplier', '供应商', 'optional'], ['note', '备注', 'optional'],
  ] },
  'cutting-params': { name: '切削参数矩阵', prefix: 'CP', versioned: true, fields: [
    ['grade', '材料牌号', 'material-grade'], ['operation', '工序类型', operations], ['tool', '刀具材质', ['高速钢', '硬质合金', '涂层硬质合金', '陶瓷', 'CBN', '立方氮化硼', '金刚石', '高速钢麻花钻', '氧化铝砂轮', '刚玉砂轮']],
    ['hardness', '硬度范围'], ['vc', '切削速度 (m/min)', 'range'], ['feed', '每转进给 (mm/r)', 'range'],
    ['ap', '切削深度 (mm)', 'optional-range'], ['coolant', '冷却方式'], ['source', '数据来源'],
  ] },
  'time-quotas': { name: '工时定额', prefix: 'TQ', versioned: true, fields: [
    ['operation', '工序类型', operations], ['sizeBand', '尺寸档'], ['unitMinutes', '单件工时 (min)', 'number'],
    ['setupMinutes', '准终工时 (min)', 'number'], ['clampTimes', '装夹次数', 'integer'], ['standard', '定额来源'],
  ] },
  'feature-capabilities': { name: '特征与精度能力', prefix: 'FC', fields: [
    ['feature', '特征类型'], ['toleranceGrade', '可达精度等级'], ['roughness', '可达粗糙度'],
    ['methods', '推荐加工方法'], ['allowance', '典型单边余量'], ['limit', '限制条件', 'optional'],
  ] },
};

export const versionFields = [['version', '版本'], ['effectiveFrom', '生效日期'], ['effectiveTo', '失效日期', 'optional']];
export const masterFields = config => [...config.fields, ...(config.versioned ? versionFields : [])];

export function effectiveMasterStatus(row, day = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' })) {
  if (row.status === '停用' && !row.replacedBy) return '停用';
  if (row.effectiveTo && row.effectiveTo < day) return row.replacedBy ? '历史版本' : '已失效';
  if (row.effectiveFrom && row.effectiveFrom > day) return '待生效';
  return row.replacedBy ? '生效' : row.status;
}
