import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { project } from './planning.mjs';
import { planningGeometry } from './planningGeometry.mjs';

const file = path => new URL('../' + path, import.meta.url);
const read = path => JSON.parse(readFileSync(file(path),'utf8'));
const hash = value => createHash('sha256').update(value).digest('hex');
const library = read('../frontend/src/api/data/feature-library.json');
const registry = read('planning-baselines/registry.json');
const expected = {
  'A092-0003':[22,6,17,15,11,31,89,0,67],
  'A095-0007':[19,4,17,9,7,27,97,2,58],
};
assert.deepEqual(registry.map(r => r.id),Object.keys(expected));

for (const { id,sha256 } of registry) {
  const sample = 'samples/'+id+'.manufacturing.json';
  test(id+' 原稿只读、可重复生成、无人工确认与测试条件混入', () => {
    const before = hash(readFileSync(file(sample)));
    const data = project(id);
    const target = 'planning-baselines/'+id+'.planning.json';
    assert.equal(hash(readFileSync(file(target),'utf8').replace(/\r\n/g,'\n')),sha256);
    assert.deepEqual(JSON.parse(JSON.stringify(data)),read(target));
    assert.equal(hash(readFileSync(file(sample))),before);
    const { roots,references,requirements,structuredPmi,linkedPmi,relations,unassignedFaces,conflicts,blockingIssues } = data.audit.counts;
    assert.deepEqual([roots,references,requirements,structuredPmi,linkedPmi,relations,unassignedFaces,conflicts,blockingIssues],expected[id]);
    assert(data.assumptions.every(row => row.status === 'TEST_ASSUMPTION' && row.scope && row.reason));
    assert.equal(data.assumptions.length,3);
    assert(!JSON.stringify(data.facts).includes('TEST_ASSUMPTION'));
    assert(!JSON.stringify(data.facts).includes('"confirmed"'));
    assert.equal(data.part.materialState,null);
    assert(!('density' in data.part));
    assert(data.facts.partialRequirements.every(r => !r.executable && !data.facts.requirements.some(t => t.id === r.id)));
    assert.deepEqual(data.facts.datums,[]);
    assert(data.facts.datumEvidence.some(r => r.label === 'A' && !r.usableForSetup));
    const original = read(sample);
    assert.deepEqual(data.audit.sourceValidation,original.validation);
    const replay = data.facts.features.filter(t => t.method === 'PYTHON_LIBRARY_REPLAY');
    assert.equal(replay.length,9);
    assert(replay.every(t => !t.evidence.sourceFeatureId && t.evidence.replayFeatureId && t.issues.includes('OFFLINE_REPLAY_ONLY')));
    const rootsOnly = data.facts.features.filter(t => t.machiningRoot);
    const assigned = rootsOnly.flatMap(t => t.faceIds);
    assert.equal(assigned.length,new Set(assigned).size);
    assert.deepEqual([...assigned,...data.audit.unassigned.map(f => f.id)].sort(),original.geometry.faces.map(f => f.id).sort());
    for (const f of data.facts.features.filter(t => !t.machiningRoot)) {
      const parent = rootsOnly.find(t => t.id === f.parentFeatureId);
      assert(parent && parent.childFeatureIds.includes(f.id) && f.faceIds.every(x => parent.faceIds.includes(x)));
    }
    assert(data.audit.recesses.every(r => r.reason && r.contextFeatureIds.every(x => rootsOnly.some(t => t.id === x))));
    for (const r of data.facts.requirements) for (const x of r.featureIds) {
      assert(rootsOnly.find(t => t.id === x).requirementIds.includes(r.id));
    }
  });

  test(id+' 拒绝参数偏移、角色争用、断链、关系或特征库编码不符', () => {
    const verify = change => {
      const draft = read(sample);
      change(draft);
      assert.throws(() => planningGeometry(draft,library), assert.AssertionError);
    };
    verify(m => { m.features.find(t => t.type === 'ring_groove').parameters.bottomDiameterMm += 0.1; });
    verify(m => { m.features.find(t => t.type === 'shaft_external_surface').parameters.lengthMm += 0.1; });
    verify(m => { m.features[0].faceIds.push(m.features[1].faceIds[0]); });
    verify(m => { m.geometry.edges[0].faceIds.reverse().pop(); });
    verify(m => { m.features.find(t => t.childFeatureIds.length).childFeatureIds.pop(); });
    verify(m => { m.features[0].code = 'UNREGISTERED'; });
    verify(m => { m.relations.find(t => t.kind === 'coaxial').axis = [1,0,0]; });
    verify(m => { m.relations.find(t => t.kind === 'adjacent').edgeIds.pop(); });
    verify(m => { m.quality.unassignedFaceIds.pop(); });
  });
}
