import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { validManufacturingValue } from '../../frontend/src/api/cad/manufacturingValues.js';
import { planningRequirements } from './planningRequirements.mjs';

const read = path => readFileSync(new URL(path, import.meta.url));
const sample = part => JSON.parse(read('../samples/' + part + '.manufacturing.json'));

for (const [part, count, normalized, normalizedPmi, projectedPmi] of [
  ['A092-0003', 50, 21, 15, 11],
  ['A095-0007', 42, 20, 9, 7],
]) {
  test(part + ' 逐项追溯、结构值、适用范围和原始审核隔离', () => {
    const model = sample(part);
    const { review, requirements, datums, datumEvidence, globalRequirements } = planningRequirements(model);
    assert.deepEqual(model, sample(part));
    assert.equal(review.length, count);
    assert.equal(review.filter(r => r.normalizedValue).length, normalized);
    assert.equal(review.filter(r => r.normalizedValue && r.isPmi).length, normalizedPmi);
    assert.equal(review.filter(r => r.accepted && r.isPmi).length, projectedPmi);
    assert.equal(requirements.length, 17);
    assert.deepEqual(review.map(r => r.id), model.requirements.map(r => r.id));
    assert.deepEqual(datums, []);
    assert(datumEvidence.some(d => d.label === 'A' && !d.usableForSetup));
    assert(review.some(r => r.recognizedFields.hardnessScale === 'HRC' && !r.accepted));
    for (const [index, r] of review.entries()) {
      assert.deepEqual(r.evidenceIds, model.requirements[index].evidence.map(e => e.id));
      assert.equal(r.accepted, requirements.some(f => f.id === r.id));
      if (!r.accepted) assert(r.issues.length > 0);
      if (r.conflict || r.sourceIssues.includes('NATIVE_TPS_FAILURE')) assert(!r.accepted);
      if (r.kind.includes('roughness')) assert(!r.normalizedValue);
    }
    for (const r of requirements) {
      assert(validManufacturingValue(r.kind, r.normalizedValue));
      assert.equal(globalRequirements.includes(r.id), r.scope === 'part');
      for (const fid of r.featureIds) {
        const root = model.features.find(f => f.id === fid);
        assert(root.status !== 'geometry_reference' && root.faceIds.some(id => r.faceIds.includes(id)));
      }
      if (r.kind === 'dimensional_size') {
        assert(r.featureIds.length > 0 && r.faceIds.length > 0);
        assert(!Object.keys(r.normalizedValue).some(key => /Deviation|Limit/.test(key)));
        assert.equal(r.normalizedValue.unitStatus, 'INFERRED_BY_PART_PARAMETERS');
      }
    }
  });

  // This extra source replay needs a retained local S5 capture. The normal suite uses samples only.
  if (process.env.P0_VERIFY_NATIVE === '1') test(part + ' 原生证据重放', () => {
    const { source, requirements } = sample(part);
    assert.match(source.evidenceRoot, /^backend\/target\/s5\/cat6c\/backend\/target\/cad-analysis\/[a-f\d]{64}\/[a-f\d-]{36}$/);
    assert(source.evidenceRoot.endsWith('/' + source.jobId));
    const bytes = read('../../' + source.evidenceRoot + '/native-model.json');
    assert.equal(createHash('sha256').update(bytes).digest('hex'), source.nativeSha256);
    const native = JSON.parse(bytes);
    assert.equal(native.pmi.annotations.length, requirements.filter(r => r.isPmi).length);
    for (const r of requirements) {
      const pointers = r.evidence.map(e => e.ref).filter(ref => ref.startsWith('native-model.json#/'));
      const parameters = pointers.filter(ref => ref.includes('/parameters/'))
        .map(ref => native.designData.parameters.parameters[ref.split('/').at(-1)]);
      if (r.isPmi) {
        const pointer = pointers.find(ref => ref.includes('/pmi/annotations/'));
        const annotation = native.pmi.annotations[pointer.split('/').at(-1)];
        assert.equal(annotation.id, r.nativeId);
        assert.equal(annotation.type, r.nativeType);
        assert.equal(annotation.tpsStatus, r.tpsStatus);
        assert.deepEqual(annotation.fields, r.rawFields);
        assert.deepEqual(annotation.geometryRefs, r.geometryRefs);
      } else if (r.kind === 'thread') {
        assert.deepEqual(Object.fromEntries(parameters.map(p => [p.name.split('\\').at(-1), p.value])), r.rawFields);
      } else assert(parameters.some(p => p.name === r.parameterName && p.value === r.rawText), r.id);
    }
  });
}

test('A092 同径、同距和未定位的形位公差不自动分配，基准顺序可追溯', () => {
  const { datumEvidence, review } = planningRequirements(sample('A092-0003'));
  const reference = datumEvidence.find(d => d.datumReferences)?.datumReferences[0];
  assert.equal(reference.order, 1);
  assert.equal(reference.datumAnnotationId, datumEvidence.find(d => d.label === 'A').id);
  assert(review.filter(r => [15, 40, 50, 53.8].includes(r.recognizedFields.nominalValue)).every(r => !r.accepted));
  assert(review.filter(r => r.kind === 'geometric_tolerance').every(r => !r.accepted));
  const width = review.find(r => r.normalizedValue?.nominalValue === 4.2);
  const diameter = review.find(r => r.normalizedValue?.nominalValue === 44.5);
  assert(width.accepted && diameter.accepted);
  assert.deepEqual(width.featureIds, diameter.featureIds);
  assert.equal(width.normalizedValue.dimensionType, 'linear');
  assert.equal(diameter.normalizedValue.dimensionType, 'diameter');
});

test('A095 原始冲突与螺纹生效信息分离，不按圆柱跨度生成有效牙长', () => {
  const model = sample('A095-0007');
  const { review, requirements } = planningRequirements(model);
  const [limit, thread] = review.filter(r => r.conflict);
  assert(limit.sourceIssues.includes('LIMIT_REPRESENTATION_CONFLICT'));
  assert.deepEqual(limit.recognizedFields.rawLimits, { lower: -0.034, upper: -0.016 });
  assert.deepEqual(limit.recognizedFields.parameterLimits, { lower: -0.1, upper: 0.1 });
  assert(thread.sourceIssues.includes('THREAD_DEPTH_EXCEEDS_CYLINDER_EXTENT_CONFLICT'));
  assert.equal(thread.recognizedFields.designDepth, 10);
  assert(thread.checks.some(s => s.includes('2.538574 mm')));
  assert(!thread.normalizedValue && !limit.normalizedValue);
  const design = requirements.filter(r => r.kind === 'thread').map(r => r.normalizedValue);
  assert.deepEqual(design.map(v => v.designation), ['M5', 'M12']);
  assert(design.every(v => v.length === null && v.activationStatus === 'UNRESOLVED'));
  for (const id of [limit.id, thread.id]) {
    const changed = structuredClone(model);
    changed.requirements.find(r => r.id === id).conflict = false;
    assert.throws(() => planningRequirements(changed), { name: 'AssertionError' });
  }
});

test('候选值、来源、核准状态、几何或材料证据变化时拒绝沿用投影', () => {
  for (const change of [
    m => { m.requirements[2].candidates[0].recognizedFields.nominalValue = 5; },
    m => { m.requirements[2].evidence[0].jobId += '-other'; },
    m => { m.requirements[2].confirmationStatus = 'confirmed'; },
    m => { m.requirements[2].candidateFaceIds[0] = 'missing'; },
    m => { m.design.material.grade = 'test'; },
  ]) {
    const model = sample('A092-0003');
    change(model);
    assert.throws(() => planningRequirements(model), { name: 'AssertionError' });
  }
});
