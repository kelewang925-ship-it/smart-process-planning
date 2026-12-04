function main(params) {
  const { jobId, revision, annotationId, recognitionMethod, evidenceRefs, kind, normalizedValue } = params || {};
  const id = value => typeof value === 'string' && /^[a-z0-9][a-z0-9:#_-]{0,127}$/i.test(value);
  const text = value => typeof value === 'string' && value.trim().length > 0;
  const object = value => Boolean(value && typeof value === 'object' && !Array.isArray(value));
  const methods = ['STEP_NATIVE', 'CATIA_FOLDER', 'SOURCE_TEXT', 'VECTOR_MATCH', 'OCR', 'VISION_ASSIST', 'MANUAL'];
  if (!id(jobId) || !Number.isSafeInteger(revision) || revision < 0 || !id(annotationId) || !text(kind)
    || !methods.includes(recognitionMethod) || !Array.isArray(evidenceRefs) || !evidenceRefs.length
    || evidenceRefs.length > 20 || !evidenceRefs.every(ref => text(ref) && ref.length <= 240)
    || !object(normalizedValue) || Object.keys(normalizedValue).length > 40) {
    return { success: false, error: 'INVALID_INPUT' };
  }

  // Keep these four candidate shapes aligned with manufacturingValues.js.
  const number = Number.isFinite;
  const dimensionalUnit = unit => ['mm', 'deg'].includes(unit);
  const datumRefs = values => Array.isArray(values) && values.every(ref => text(ref?.datumAnnotationId ?? ref?.id ?? ref?.label));
  const ordered = (value, low, high) => [value[low], value[high]].every(item => item == null || number(item))
    && (value[low] == null || value[high] == null || value[low] <= value[high]);
  const validators = {
    dimensional_size: value => text(value.dimensionType) && dimensionalUnit(value.unit)
      && (value.nominalValue == null || number(value.nominalValue))
      && (number(value.nominalValue) || (number(value.lowerLimit) && number(value.upperLimit)))
      && ordered(value, 'lowerDeviation', 'upperDeviation') && ordered(value, 'lowerLimit', 'upperLimit')
      && (value.quantity == null || (Number.isSafeInteger(value.quantity) && value.quantity > 0))
      && (value.fitDesignation == null ? !value.hasFitDesignation : text(value.fitDesignation)),
    geometric_tolerance: value => text(value.toleranceType) && value.toleranceType !== 'None'
      && number(value.value) && value.value >= 0 && dimensionalUnit(value.unit) && datumRefs(value.datumReferences)
      && (value.frames == null || (Array.isArray(value.frames) && value.frames.length > 0
        && value.frames.every(frame => frame && number(frame.value) && frame.value >= 0
          && dimensionalUnit(frame.unit ?? value.unit) && datumRefs(frame.datumReferences ?? [])))),
    surface_roughness: value => ['Ra', 'Rz', 'Rq', 'Rt', 'Rmax'].includes(value.parameter)
      && number(value.value) && value.value >= 0 && value.unit === 'um',
    datum: value => text(value.label) && text(value.datumType) && Array.isArray(value.targets),
  };
  const validate = Object.prototype.hasOwnProperty.call(validators, kind) ? validators[kind] : null;
  const issues = !validate ? ['UNSUPPORTED_KIND'] : validate(normalizedValue) ? [] : ['INVALID_NORMALIZED_VALUE'];
  return { success: true, scope: 'provided_candidate', jobId, revision, annotationId, kind, recognitionMethod,
    evidenceRefs: [...new Set(evidenceRefs)], valid: !issues.length, issues, requiresReview: true,
    reviewReasons: ['SOURCE_TEXT', 'VECTOR_MATCH', 'OCR', 'VISION_ASSIST'].includes(recognitionMethod)
      ? ['RECOGNITION_CANDIDATE'] : [] };
}
