import { LocalApiError } from '../demoTransport.js';
import { activeMasterRows } from '../localMasterData.js';
import { materialGradeKey } from '../masterData.js';
import { developmentBinding } from './planningSources.js';

function roundBlankDimensions(type, spec) {
  if (type !== '棒料' || typeof spec !== 'string') return null;
  const match = /^\s*[⌀ØøΦφ]\s*(\d+(?:\.\d+)?)\s*(?:mm)?\s*[×xX*]\s*(\d+(?:\.\d+)?)\s*(?:mm)?\s*$/i.exec(spec);
  const dimensions = match?.slice(1).map(Number);
  return dimensions?.every(value => Number.isFinite(value) && value > 0) ? dimensions : null;
}

export function planningCatalog(db, archive) {
  return {
    archivedGrade: archive?.[developmentBinding]?.part.material ?? archive?.payload?.manufacturingModel?.part.material ?? null,
    materials: activeMasterRows(db.materials).map(({ id, grade, standard, category, supplyCondition, source }) =>
      ({ id, grade, standard, category, supplyCondition, source })),
    blanks: activeMasterRows(db.blanks).map(({ id, grade, type, spec, radialAllowance, faceAllowance }) =>
      ({ id, grade, type, spec, radialAllowance, faceAllowance, dimensionsMm: roundBlankDimensions(type, spec) })),
  };
}

export function resolvePlanningCatalog(db, archive, input = {}) {
  const { materialId, blankId, ...conditions } = input;
  if (!materialId && !blankId) return { conditions };
  const options = planningCatalog(db, archive);
  const invalid = message => new LocalApiError(422, 'INVALID_PLANNING_CATALOG', message);
  const material = materialId ? options.materials.find(row => row.id === materialId) : null;
  const blank = blankId ? options.blanks.find(row => row.id === blankId) : null;
  if (materialId && !material) throw invalid('所选材料已不可用，请重新选择。');
  if (blankId && !blank) throw invalid('所选毛坯已不可用，请重新选择。');
  const grade = options.archivedGrade ?? material?.grade ?? conditions.material;
  if ((material && materialGradeKey(material.grade) !== materialGradeKey(grade))
    || (blank && materialGradeKey(blank.grade) !== materialGradeKey(grade))
    || (material && conditions.material && materialGradeKey(conditions.material) !== materialGradeKey(grade))) {
    throw invalid('所选材料、毛坯或档案的材料牌号不一致，请核对后重新选择。');
  }
  if (material) {
    conditions.material = grade;
    conditions.materialEvidence ||= [`材料库 ${material.id}`, material.standard, material.source].filter(Boolean).join(' · ');
    conditions.materialCondition ||= material.supplyCondition;
  }
  if (blank) {
    if (conditions.blank && conditions.blank !== blank.type) throw invalid('毛坯类型与选中的库记录不一致。');
    conditions.blank = blank.type;
    conditions.blankSource ||= `毛坯库 ${blank.id} · ${blank.spec}`;
    conditions.blankDimensionsMm ??= blank.dimensionsMm;
  }
  return { conditions, material, blank };
}
