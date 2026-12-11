const issueMessages = {
  INVALID_SOURCE: '模型来源不完整。请从原解析作业重新核对并保存档案。',
  GEOMETRY_UNIT_UNKNOWN: '模型单位尚未确认。请与原图核对。',
  INVALID_GEOMETRY_UNIT: '模型单位不符合当前工艺输入要求。请核对原模型单位后重新解析。',
  SOURCE_ASSETS_INCOMPLETE: '模型或原始文件缺少部分归档文件。请核对解析产物。',
  SOURCE_HASH_MISMATCH: '当前模型与归档的源文件不一致。请重新核对原始作业。',
  NO_CONFIRMED_FEATURES: '没有已确认的加工特征。请先在原解析作业确认加工特征。',
  DUPLICATE_ID: '档案中存在重复的几何面、加工特征或制造要求编号。请检查解析结果。',
  DUPLICATE_CANDIDATE_ID: '制造标注存在重复的识别候选。请核对识别结果。',
  FEATURE_CYCLE: '加工特征的父子关系成环。请检查特征归属。',
  INVALID_FEATURE_REFERENCE: '加工特征关联的几何面或子特征无效。请在原解析作业重新关联。',
  FEATURE_PENDING: '仍有加工特征待确认。请在原解析作业逐项核对。',
  FEATURE_SHADOW_CONFLICT: '加工特征存在尚未复核的影子识别冲突。请在原解析作业核对两路证据。',
  FEATURE_CHILD_SHADOW_CONFLICT: '组合特征引用了仍有未复核识别冲突的子特征。',
  INVALID_REQUIREMENT_REFERENCE: '制造要求引用了无效的几何面或加工特征。请重新指定作用范围。',
  REQUIREMENT_CONFLICT: '制造要求有冲突。请对照原图核对标注，确认正确的值和作用范围。',
  REVIEW_EVIDENCE_CHANGED: '用于核对的原始证据已发生变化。请重新核对相关标注。',
  REVIEWED_NOT_APPLICABLE: '工艺员已核对并将此项标记为不适用。',
  MISSING_NOT_APPLICABLE_REASON: '标为不适用的制造要求缺少核对依据。请补充原因。',
  REQUIREMENT_PENDING: '必核制造要求还未确认。请对照原图完成核对并保存。',
  REQUIREMENT_UNMAPPED: '制造要求的作用范围尚未确认。请核对它关联的几何面或加工特征。',
  REQUIREMENT_UNSTRUCTURED: '制造标注仍有字段待补。请补齐数值、单位或适用的公差字段。',
  INVALID_REQUIREMENT_VALUE: '制造要求的数值、单位或公差字段无效。请与原图核对。',
  DATUM_REFERENCE_UNRESOLVED: '基准关联尚未确认。请先核对基准代号及对应的基准要素。',
  INVALID_IGNORED_FACE: '忽略的几何面无效或缺少原因。请核对该几何面并填写依据。',
  REVIEWED_IGNORED_FACE: '工艺员已核对并记录忽略该几何面的依据。',
  MATERIAL_CONFLICT: '档案中有互相冲突的材料记录。请核对图纸或材料证明。',
  MATERIAL_UNKNOWN: '材料牌号尚未确认。请填写材料牌号和依据。',
  UNCOVERED_FACES: '仍有几何面未关联加工特征。请检查是否需要补充加工特征。',
  LOW_FACE_COVERAGE: '加工特征覆盖率不足。请核对未覆盖的几何面和对应特征。',
  SOURCE_COMPLETENESS_UNKNOWN: '源文件的完整性尚未确认。请与原始图纸或归档资料核对。',
  PACKAGE_REQUIREMENT_COUNT_MISMATCH: '解析获得的制造要求数量与归档清单不一致。请核对缺失的标注。',
  PMI_COMPLETENESS_UNKNOWN: 'STEP 制造标注的读取完整性尚未确认。请与原图核对。',
  LEGACY_REVIEW_REQUIRED: '此历史档案需要在原解析作业中复核并保存新版。',
  CATALOG_UNVERIFIED: '知识、规则或资源台账缺少有效的冻结记录。请核对当前任务的三库数据。',
  BLANK_UNKNOWN: '毛坯类型尚未填写。请在制造信息中补录毛坯及其依据。',
  PRODUCTION_BATCH_UNKNOWN: '生产批量尚未填写。请在制造信息中补录本批实际数量。',
  RELEASE_CONFIGURATION_REQUIRED: '正式发布目标及审批验证服务尚未配置。请联系系统维护人员。',
  FORMAL_REPORT_REQUIRED: '当前版本的工艺报告仍有待处理的校验项。请查看综合校验并完成核对。',
  GEOMETRY_VALIDATION_REQUIRED: '部分工序尚未生成当前版本的 STEP 实体或工序图。请完成模型计算。',
  RESOURCE_CONFIRMATION_REQUIRED: '部分工序缺少经能力核验的设备、刀具、夹具或量具。请核对资源选择。',
  COMPOUND_FRAME_REQUIRES_REVIEW: '复合公差框需按原图逐行核对。',
  SOURCE_SYMBOL_CONFLICT: '源标注与识别出的公差符号不一致。请以原图为依据核对。',
  TYPE_SYMBOL_UNRESOLVED: '未能明确识别公差符号。请按原图选择公差类型。',
  VALUE_UNRESOLVED: '公差数值未读出。请从原图录入。',
  VALUE_READINGS_CONFLICT: '识别出的公差数值不一致。请对照原图确认。',
  DATUM_UNRESOLVED: '基准代号未读出。请从原图录入。',
  DATUM_READINGS_CONFLICT: '识别出的基准代号不一致。请对照原图确认。',
  FRAME_DIRECTION_OR_TYPE_UNRESOLVED: '公差框方向或公差类型未能确定。请旋转原图核对。',
  MODIFIER_LETTER_UNRESOLVED: '未能识别公差修饰符号。请核对原图。',
  MODIFIERS_UNVERIFIED: '公差修饰符号还需按原图核对。',
  STANDARD_NOT_CONFIRMED: '标注采用的标准尚未确认。请查看原图或技术文件。',
  UNIT_NOT_CONFIRMED: '公差单位尚未确认。请按原图核对。',
  DATUM_LABEL_CONFLICT: '识别出的基准字母不一致。请对照原图确认。',
  DATUM_LABEL_UNRESOLVED: '未能读出基准字母。请对照原图确认。',
  SURFACE_TEXTURE_INTERPRETATION_UNCONFIRMED: '请按原图核对粗糙度参数、单位和适用标准。',
};

const internalCode = /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g;
const chineseText = /[\u3400-\u9fff]/;

export function issueText(issue, fallback = '操作未完成，请核对当前信息后重试。') {
  if (issue?.code === 'REQUIREMENT_PENDING' && issue.severity === 'warning') {
    return '仍有制造要求待确认。请对照原图核对。';
  }
  const rawMessage = typeof issue === 'string' ? issue : issue?.message;
  const message = typeof rawMessage === 'string' ? rawMessage.trim() : '';
  if (message && Object.hasOwn(issueMessages, message)) return issueMessages[message];
  if (message && chineseText.test(message)) {
    return message.replace(internalCode, code => Object.hasOwn(issueMessages, code) ? issueMessages[code] : '待核校验项');
  }
  const code = typeof issue === 'string' ? issue : issue?.code;
  return Object.hasOwn(issueMessages, code) ? issueMessages[code] : fallback;
}
