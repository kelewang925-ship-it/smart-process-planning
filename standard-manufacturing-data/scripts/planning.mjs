// Reproducible P0 projection from pinned, read-only V2 drafts. Only planning-baselines is written.
// node standard-manufacturing-data/scripts/planning.mjs [--check] [--originals]
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { manufacturingPlanningFacts, validateManufacturingModel } from '../../frontend/src/api/cad/manufacturingModel.js';
import { validManufacturingValue } from '../../frontend/src/api/cad/manufacturingValues.js';
import { lookup, planningGeometry } from './planningGeometry.mjs';
import { planningRequirements } from './planningRequirements.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const parent = join(root, 'standard-manufacturing-data');
const out = join(parent, 'planning-baselines');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const bytes = file => readFileSync(file,'utf8').replace(/\r\n/g,'\n');
const encode = obj => JSON.stringify(obj,null,2)+'\n';
const commit = 'a34473493fdb77cfefbf98d4d1c83a327f60c340';
// Pin the Git blobs, not arbitrary uploaded files. Registration of a revision is an explicit code change.
const registered = {
  'A092-0003':'8cd19e05e339e61c66a47013e1992d87ad78bae6b03cdf0fe444d7203d0c26c1',
  'A095-0007':'79246dd1c4b157c2edcfeb265ccecd9ed4af8fc60c3e78e9d7ef0fbe15f8dcdd',
};

function preset(summary) {
  const [x,,z] = summary.sizeMm;
  const values = [
    ['blank', '棒料', '用于轴类毛坯输入联调，未核实供货形式。'],
    ['blankDimensionsMm', [Math.ceil(Math.max(x,z))+2,Math.ceil(summary.totalLengthMm)+10],
      '直径与长度取包络上整加 2、10 mm，用于规格字段测试，不是设计或工艺余量。'],
    ['batchSize', 1, '按单件重复测试。不代表实际生产计划。'],
  ];
  return values.map(([key,value,reason]) => ({ key,value,reason,scope:'仅限本样本制造分析与候选路线试运行',status:'TEST_ASSUMPTION' }));
}

function identity(model, requirements) {
  const { attributes:a, material:m, partTypeCandidate } = model.design;
  const r = requirements.find(item => item.id === m.requirementId);
  assert.equal(r?.kind,'material');
  assert.equal(r.normalizedValue.grade,m.grade);
  assert.equal(r.normalizedValue.standard,m.standard);
  assert.equal(model.part.partNumber,a.零组件代号);
  assert.equal(model.part.partName,a.零组件名称);
  if (a.材料牌号) assert.equal(m.grade,a.材料牌号);
  if (a.材料标准) assert.equal(m.standard,a.材料标准);
  return { ...model.part, partTypeCandidate, material:m.grade, materialStandard:m.standard, materialState:null,
    evidence:{ trust:'SOURCE_EXTRACTED', attributesRef:model.design.attributesRef, materialRef:m.evidenceRef, requirementId:r.id } };
}

function verifyRequirements(model, features, { requirements, datums, globalRequirements, review }) {
  assert.equal(review.length,model.requirements.length);
  const source = lookup(model.requirements), audited = lookup(review), active = lookup(requirements);
  const feature = lookup(features), face = lookup(model.geometry.faces);
  for (const raw of model.requirements) {
    const r = audited(raw.id);
    assert.equal(r.isPmi,raw.isPmi);
    assert.equal(r.accepted,requirements.some(t => t.id === r.id));
    assert(!(r.accepted && (r.conflict || raw.conflict)));
    if (r.normalizedValue) assert(validManufacturingValue(r.kind,r.normalizedValue), r.id);
  }
  for (const r of requirements) {
    const raw = source(r.id);
    assert(validManufacturingValue(r.kind,r.normalizedValue), r.id);
    assert(r.evidenceIds.length && r.evidenceIds.every(id => raw.evidence.some(e => id === e.id && e.jobId === model.source.jobId)));
    r.faceIds.forEach(face);
    r.featureIds.forEach(feature);
    assert(r.scope === 'part' || r.faceIds.length || r.featureIds.length);
  }
  for (const r of datums) {
    assert.equal(active(r.requirementId).kind,'datum');
    r.featureIds.forEach(feature);
    r.faceIds.forEach(face);
  }
  assert.deepEqual([...globalRequirements].sort(),requirements.filter(r => r.scope === 'part').map(r => r.id).sort());
}

export function project(id, { originals = false } = {}) {
  assert(Object.hasOwn(registered,id));
  const fileName = id+'.manufacturing.json', raw = bytes(join(parent,'samples',fileName));
  const sha256 = sha(raw);
  assert.equal(sha256,registered[id],'原始样本与参考提交不一致');
  const model = JSON.parse(raw);
  assert.equal(model.schemaVersion,2);
  assert.equal(model.standard.partId,id);
  assert.equal(model.standard.dataVersion,'1.2');
  assert.equal(model.standard.state,'draft');
  const { jobId, originalSha256, nativeOriginalSha256, stepSha256, fileName:originalFileName } = model.source;
  assert.equal(originalSha256,nativeOriginalSha256);
  assert.equal(originalSha256,model.assets.source.sha256);
  assert.equal(stepSha256,model.assets.step.sha256);
  if (originals) assert.equal(sha(readFileSync(join(root,'CATPart',originalFileName))),originalSha256);
  const { geometry:g, geometrySummary, validation, quality } = model;
  assert.deepEqual(validateManufacturingModel(structuredClone(model),g.faces.map(f => f.id),model.units.length,stepSha256,false),validation);
  const formal = manufacturingPlanningFacts(model);
  for (const key of ['features','requirements','relations','datums']) assert.equal(formal[key].length,0);
  assert(model.requirements.every(r => r.normalizedValue === null));
  const library = bytes(join(root,'frontend/src/api/data/feature-library.json'));
  const { features, relations, recesses, unassigned } = planningGeometry(model,JSON.parse(library));
  const projection = planningRequirements(model,features);
  verifyRequirements(model,features,projection);
  const { requirements, datums, globalRequirements, review, datumEvidence } = projection;
  const part = identity(model,requirements);
  for (const f of features) f.requirementIds = requirements.filter(r => r.featureIds.includes(f.id)).map(r => r.id);
  const assumptions = preset(geometrySummary);
  const roots = features.filter(f => f.machiningRoot).length;
  const pmi = review.filter(r => r.isPmi);
  assert.equal(pmi.length,model.design.pmiCounts.annotations);
  const counts = {
    faces:g.faces.length, edges:g.edges.length, totalFeatures:roots, roots, references:features.length-roots,
    totalRequirements:review.length, requirements:requirements.length, pmi:pmi.length,
    structuredPmi:pmi.filter(r => r.normalizedValue).length,
    linkedPmi:pmi.filter(r => r.accepted && (r.featureIds.length || r.faceIds.length)).length,
    datums:datums.length, relations:relations.length, verifiedFacts:roots+requirements.length+relations.length,
    assumptions:assumptions.length, conflicts:review.filter(r => r.conflict).length,
    unassignedFaces:unassigned.length, blockingIssues:validation.blockingIssues.length,
  };
  const unresolved = [
    ...formal.unresolved,
    ...[...quality.blockers,...quality.missing,...quality.warnings].map(code => ({ code,severity:'warning',ref:null })),
    ...review.filter(r => !r.accepted).map(r => ({ code:'REQUIREMENT_EXCLUDED',severity:'warning',ref:r.id, reasons:r.issues })),
  ];
  // Keep every partial reconstruction explicitly outside executable facts.
  const partialRequirements = review.filter(r => !r.accepted).map(r => ({
    id:r.id, kind:r.kind, recognizedFields:r.recognizedFields, issues:r.issues,
    evidenceIds:r.evidenceIds, trust:'UNRESOLVED', executable:false,
  }));
  return {
    schemaVersion:1, version:'1.0', developmentOnly:true,
    source:{ fileName, sha256, commit, schemaVersion:model.schemaVersion, dataVersion:model.standard.dataVersion,
      generatedAt:model.standard.generatedAt, jobId, originalFileName, originalSha256, stepSha256, featureLibrarySha256:sha(library) },
    part, facts:{ geometrySummary:{ ...geometrySummary,coordinateSystem:g.coordinateSystem }, features, requirements,
      relations, datums, globalRequirements, unresolved, datumEvidence, partialRequirements },
    assumptions, audit:{ counts, requirements:review, recesses, unassigned, dynamicExecutions:quality.dynamicExecutions,
      sourceValidation:validation, shadowOwnershipConflicts:quality.shadow.conflicts.length },
  };
}

function run(args) {
  assert(args.every(arg => ['--check','--originals'].includes(arg)), '未知选项');
  const check = args.includes('--check');
  const registry = [], outputs = [];
  for (const id of Object.keys(registered)) {
    const data = project(id,{ originals:args.includes('--originals') });
    const serialized = encode(data);
    outputs.push([id+'.planning.json',serialized]);
    registry.push({ id,sha256:sha(serialized) });
    console.log(id,JSON.stringify(data.audit.counts));
  }
  outputs.push(['registry.json',encode(registry)]);
  if (!check) mkdirSync(out,{recursive:true});
  for (const [name,content] of outputs) {
    const target = join(out,name);
    if (check) assert.equal(sha(bytes(target)),sha(content),'生成结果不一致 '+name);
    else writeFileSync(target,content,'utf8');
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run(process.argv.slice(2));
