import { canonicalJson } from './manufacturingValues.js';

const locatedStatuses = new Set(['VERIFIED', 'HIGH_CONFIDENCE', 'MANUALLY_CONFIRMED']);
const geometryIds = ids => [...new Set(Array.isArray(ids) ? ids : [])].sort();

function byAnnotation(rows) {
  const result = new Map();
  for (const row of rows ?? []) {
    if (typeof row?.nativeId === 'string' && row.nativeId) {
      result.set(row.nativeId, result.has(row.nativeId) ? null : row);
    }
  }
  return result;
}

export function nativePmiFusionEvidence(fusion, geometry) {
  const associations = byAnnotation(fusion?.associations?.rows);
  const entities = byAnnotation(fusion?.semantic?.entities);
  const currentFaces = new Set((geometry ?? []).map(face => face.id));

  return (annotationId, nativeType) => {
    const association = associations.get(annotationId);
    const entity = entities.get(annotationId);
    if (!association || !entity || association.nativeType !== nativeType || entity.nativeType !== nativeType) return null;

    const confirmed = geometryIds(association.confirmedGeometryIds);
    const candidates = geometryIds(association.candidateGeometryIds);
    const candidateGeometryIds = candidates.filter(id => currentFaces.has(id));
    const conflictingAssociation = association.status === 'CONFLICT' || Boolean(association.conflict)
      || association.status !== entity.associationStatus
      || canonicalJson(confirmed) !== canonicalJson(geometryIds(entity.geometryFaces))
      || canonicalJson(candidates) !== canonicalJson(geometryIds(entity.candidateGeometryFaces))
      || confirmed.some(id => !currentFaces.has(id) || candidates.includes(id))
      || (confirmed.length > 0 && !locatedStatuses.has(association.status));
    const fusionConflict = conflictingAssociation || entity.semanticStatus === 'CONFLICT'
      || entity.issues?.some(issue => typeof issue === 'string' && issue.endsWith('_CONFLICT')) || false;
    const confirmedGeometryIds = fusionConflict ? [] : confirmed;
    const nativeSemanticEvidence = {
      type: entity.type, subType: entity.subType ?? null, status: entity.semanticStatus,
      value: entity.value ?? null, text: entity.text ?? null, unit: entity.unit ?? null, unitStatus: entity.unitStatus ?? null,
      datumLabel: entity.datumLabel ?? null, datums: entity.datums ?? [], tolerance: entity.tolerance ?? null,
      roughness: entity.roughness ?? null, dimensionType: entity.dimensionType ?? null,
      dimensionTypeStatus: entity.dimensionTypeStatus ?? null, dimensionHypotheses: entity.dimensionHypotheses ?? [],
      issues: entity.issues ?? [],
    };
    const associationReasons = association.reasons ?? [];
    const identity = { source: 'CATIA_FUSION', annotationId, manifestSha256: fusion.manifestSha256 ?? null };
    return {
      confirmedGeometryIds, candidateGeometryIds, fusionAssociationStatus: conflictingAssociation ? 'CONFLICT' : association.status,
      fusionConflict, nativeSemanticEvidence, associationReasons,
      evidence: [{
        ...identity, ref: 'pmi-associations.json', raw: {
          status: association.status, confirmedGeometryIds: confirmed, candidateGeometryIds: candidates, reasons: associationReasons,
        },
      }, { ...identity, ref: 'semantic-model.json', raw: nativeSemanticEvidence }],
    };
  };
}
