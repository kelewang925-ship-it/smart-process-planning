// Independent checks on the two +Y shaft exports. No CAD parser or review state is invoked.
// Source decimals are rounded to six places. This epsilon is NOT a design tolerance.
import assert from 'node:assert/strict';

const close = (v, computed) => {
  if (Array.isArray(computed)) {
    assert.equal(v?.length, computed.length);
    computed.forEach((n, i) => close(v[i], n));
  } else assert(Number.isFinite(v) && Math.abs(v - computed) < 1e-5, v + ' ≠ ' + computed);
};
const same = (a, b) => assert.deepEqual([...a].sort(), [...b].sort());
const sum = a => a.reduce((s, n) => s + n, 0);
const span = (rows, axis = 1) => [Math.min(...rows.map(f => f.boundsMm[axis])), Math.max(...rows.map(f => f.boundsMm[axis + 3]))];
const dot = (a, b) => sum(a.map((v, i) => v * b[i]));
const crowns = edges => {
  const lengths = edges.filter(e => e.curve === 'circle').map(e => e.lengthMm).sort((a, b) => a - b);
  assert.equal(lengths.length, 4);
  close([lengths[0], lengths[2]], [lengths[1], lengths[3]]);
  return [0, 2].map(i => (lengths[i] + lengths[i + 1]) / Math.PI);
};
function spacing([a, b]) {
  close(a.surface.normal, b.surface.normal.map(x => -x));
  return Math.abs(dot(a.surface.normal, a.centerMm.map((v, i) => v - b.centerMm[i])));
}

export function lookup(rows) {
  const map = new Map(rows.map(r => [r.id, r]));
  assert.equal(map.size, rows.length, '标识重复');
  return id => {
    assert(id && map.has(id), '标识不存在 ' + id);
    return map.get(id);
  };
}

function topology(model) {
  const { faces, edges } = model.geometry, summary = model.geometrySummary;
  const face = lookup(faces), edge = lookup(edges);
  assert.equal(summary.faceCount, faces.length);
  assert.equal(summary.edgeCount, edges.length);
  assert.equal(model.units.length, 'mm');
  assert.equal(model.units.angle, 'deg');
  close(summary.mainAxis, [0,1,0]);
  close(model.geometry.coordinateSystem.axialDirection, summary.mainAxis);
  const dimensions = [0,1,2].map(i => span(faces, i));
  close(summary.sizeMm, dimensions.map(([a,b]) => b-a));
  close(summary.boundsMm, [0,1].flatMap(i => dimensions.map(r => r[i])));
  close(summary.totalLengthMm, summary.sizeMm[1]);
  for (const e of edges) {
    assert.equal(new Set(e.faceIds).size, 2);
    assert.equal(e.faceIds.length, 2);
    assert(e.lengthMm > 0 && e.faceIds.every(id => face(id).edgeIds.includes(e.id)));
  }
  for (const f of faces) {
    assert(f.areaMm2 > 0 && f.edgeIds.length && new Set(f.edgeIds).size === f.edgeIds.length);
    const neighbors = new Set();
    for (const e of f.edgeIds.map(edge)) {
      assert(e.faceIds.includes(f.id));
      neighbors.add(e.faceIds.find(id => id !== f.id));
    }
    same(f.adjacentFaceIds, neighbors);
  }
  return { face, edge };
}

// Machining parameters are cross-checked against surfaces, edge lengths and connectivity.
// The sampled topology does not prove manufacturing intent.
function checkFeature(f, { face, edge, feature, model }) {
  const { parameters: p, faceIds: ids, faceRoles: roles, type } = f;
  const role = k => roles[k].map(face);
  const rows = ids.map(face);
  const perimeter = [...new Set(rows.flatMap(t => t.edgeIds))].map(edge);
  const boundary = perimeter.filter(e => e.faceIds.some(id => !ids.includes(id)));
  const internal = perimeter.filter(e => e.faceIds.every(id => ids.includes(id)));
  const connected = new Set([ids[0]]);
  for (const id of connected) for (const n of face(id).adjacentFaceIds) if (ids.includes(n)) connected.add(n);
  assert(type === 'shaft_end_face' || connected.size === ids.length, '面组不连通 ' + f.id);
  close(f.location.boundsMm, [0,1,2].map(i => span(rows, i)));
  close(f.location.axialRangeMm, span(rows));
  const [start, end] = span(rows);
  const checks = { internalEdges: internal.length, axialRangeMm: [start, end] };
  const verify = values => {
    for (const [k, value] of Object.entries(values)) {
      close(p[k], value);
      checks[k] = p[k];
    }
  };
  if (['shaft_external_surface', 'bore_segment', 'port_segment'].includes(type)) {
    const external = type === 'shaft_external_surface', axis = type === 'port_segment' ? 0 : 1;
    const [a,b] = span(rows, axis), diameterMm = 2 * rows[0].surface.radiusMm;
    rows.forEach(({ kind, surface: s }) => {
      assert.equal(kind, 'cylinder');
      assert.equal(s.side, external ? 'external' : 'internal');
      close([s.diameterMm, 2*s.radiusMm], [diameterMm, diameterMm]);
      close(Math.abs(s.axisDir[axis]), 1);
      close(Math.abs(dot(p.axis, s.axisDir)), 1);
      if (!external) p.axisPointMm.forEach((x, i) => { if (i !== axis) close(x, s.axisPoint[i]); });
    });
    if (axis === 1) {
      close(Math.max(...internal.filter(e => e.curve === 'line').map(e => e.lengthMm)), b-a);
      verify({ radialRangeMm: [diameterMm/2, diameterMm/2] });
    }
    const ratio = sum(rows.map(t => t.areaMm2)) / (Math.PI * diameterMm * (b-a));
    assert(ratio > 0 && ratio < 1.00001);
    verify(external ? { diameterMm, startMm:a, endMm:b, lengthMm:b-a, cylinderAreaRatio:ratio }
      : { diameterMm, axialSpanMm:b-a, axisCoordinateRangeMm:[a,b] });
  } else if (type === 'shaft_shoulder_face' || type === 'shaft_end_face') {
    const planes = role('surface'), y = planes[0].centerMm[1];
    for (const t of planes) {
      close(t.centerMm[1], y);
      close(t.surface.normal, p.normal);
    }
    verify({ stationMm:y, areaMm2:sum(planes.map(t => t.areaMm2)) });
    if (type === 'shaft_shoulder_face') {
      const [a,b] = crowns(boundary), [inner,outer] = crowns(planes[0].edgeIds.map(edge));
      verify({ innerDiameterMm:a, outerDiameterMm:b, radialWidthMm:(b-a)/2, planarWidthMm:(outer-inner)/2 });
      close((outer-inner)/2, 2*p.areaMm2/(Math.PI*(outer+inner)));
    } else {
      assert([0,model.geometrySummary.totalLengthMm].includes(y));
      const radii = boundary.filter(e => e.curve === 'circle').map(e => {
        const { surface: s, kind } = face(e.faceIds.find(id => !ids.includes(id)));
        if (Math.abs(s.axisDir?.[1]) !== 1) return 0;
        if (kind === 'torus') return s.radiusMm;
        return kind === 'cone' ? Math.abs(y - s.apexMm[1]) * Math.tan(s.semiAngleDeg * Math.PI/180) : 0;
      });
      verify({ diameterMm:2*Math.max(...radii) });
    }
  } else if (type === 'external_cone') {
    const [a,b] = crowns(boundary), lengthMm = end-start;
    const s = rows[0].surface;
    const [startDiameterMm, endDiameterMm] = s.axisDir[1] > 0 ? [a,b] : [b,a];
    verify({ lengthMm, diametersMm:[b,a], startDiameterMm, endDiameterMm, taper:(b-a)/lengthMm, halfAngleDeg:s.semiAngleDeg });
    rows.forEach(t => close((b-a)/2, lengthMm * Math.tan(t.surface.semiAngleDeg * Math.PI/180)));
  } else if (type === 'ring_groove') {
    const [left, right] = [role('leftWall')[0], role('rightWall')[0]];
    const [a,b] = span(role('bottom'));
    const [diameter, opposite] = crowns(internal.filter(e => e.faceIds.some(id => roles.bottom.includes(id))));
    const [d0,d1] = crowns(boundary);
    close(diameter, opposite);
    close(d0, d1);
    close(sum(role('bottom').map(t => t.areaMm2))/(Math.PI * (b-a)), diameter);
    verify({ startMm:left.centerMm[1], endMm:right.centerMm[1], widthMm:spacing([left,right]),
      bottomLengthMm:b-a, bottomDiameterMm:diameter, leftDepthMm:(d0-diameter)/2,
      rightDepthMm:(d1-diameter)/2, radialRangeMm:[diameter/2,d0/2] });
  } else if (type === 'rounded_radial_slot') {
    const [floor] = role('floor'), [x,y,z] = floor.centerMm;
    verify({ widthMm:spacing(role('walls')), floorCenterMm:floor.centerMm, stationMm:y,
      azimuthDeg:(Math.atan2(z,x)*180/Math.PI+360)%360, normal:floor.surface.normal });
    for (const t of [...role('rounds'),...role('rimRounds')]) {
      assert(t.adjacentFaceIds.includes(floor.id));
      if (t.kind === 'cylinder') assert.equal(t.adjacentFaceIds.filter(id => roles.walls.includes(id)).length, 1);
      verify({ radiusMm:t.surface.minorRadiusMm ?? t.surface.radiusMm });
    }
  } else if (type === 'rounded_opposed_flats_band') {
    const [lo,hi] = span(role('flats'));
    verify({ acrossFlatsMm:spacing(role('flats')), flatRangeMm:[lo,hi], flatLengthMm:hi-lo,
      lengthMm:end-start, startMm:start, endMm:end });
    close([lo-start,end-hi], [p.radiusMm,p.radiusMm]);
    for (const t of role('arcs')) verify({ diameterMm:t.surface.diameterMm });
    for (const t of ['corners','edgeRounds','axialRounds'].flatMap(role)) {
      verify({ radiusMm:t.surface.minorRadiusMm ?? t.surface.radiusMm });
    }
  } else if (['stepped_axial_bore','conical_bore_with_port'].includes(type)) {
    const segments = f.childFeatureIds.map(feature);
    const axial = segments.filter(s => s.type === 'bore_segment').sort((a,b) => a.location.axialRangeMm[0]-b.location.axialRangeMm[0]);
    same(axial.flatMap(s => s.faceIds), roles.bore);
    const diametersMm = axial.map(s => face(s.faceIds[0]).surface.diameterMm);
    const [a,b] = span(role('bore'));
    const stepped = type === 'stepped_axial_bore';
    if (stepped) {
      verify({ segmentCount:axial.length, diametersMm, minimumDiameterMm:Math.min(...diametersMm),
        maximumDiameterMm:Math.max(...diametersMm), cylinderRangeMm:[a,b], startMm:a, endMm:b });
    } else {
      same(segments.filter(s => s.type === 'port_segment').flatMap(s => s.faceIds), roles.port);
      const s = role('port')[0].surface;
      verify({ diameterMm:diametersMm[0], portDiameterMm:s.diameterMm, stationMm:s.axisPoint[1],
        entryStationMm:start, cylinderDepthMm:b-a, depthMm:p.tipStationMm-start });
    }
    const intervals = model.geometry.axisSection.materialIntervalsMm;
    assert.equal(p.axialTermination, intervals.length ? 'closed_cone' : 'through');
    checks.axialTermination = p.axialTermination;
    if (intervals.length) {
      const tip = intervals[0][stepped ? 1 : 0];
      verify({ tipStationMm:tip });
      for (const t of role(stepped ? 'cones' : 'tip')) {
        assert(t.adjacentFaceIds.every(id => ids.includes(id)));
        close(t.surface.apexMm, [0,tip,0]);
        close(Math.abs((stepped ? a : b)-tip)*Math.tan(t.surface.semiAngleDeg*Math.PI/180), diametersMm[0]/2);
        if (stepped) verify({ tipHalfAngleDeg:t.surface.semiAngleDeg });
      }
    }
  } else assert.fail('尚无独立复算方法 ' + type);
  return checks;
}

function checkRelations({ model, feature, face, owner }) {
  const pairs = new Map(), result = [];
  for (const e of model.geometry.edges) {
    const [a,b] = e.faceIds.map(id => owner.get(id));
    if (!a || !b || a === b) continue;
    const key = [a,b].sort().join('|');
    if (!pairs.has(key)) pairs.set(key, []);
    pairs.get(key).push(e.id);
  }
  const add = r => result.push({ ...r, trust:'GEOMETRY_VERIFIED' });
  for (const r of model.relations) {
    const nodes = r.featureIds.map(feature);
    const [a,b] = nodes;
    assert(nodes.length >= 2 && new Set(nodes).size === nodes.length);
    if (r.kind === 'adjacent') {
      const key = [...r.featureIds].sort().join('|');
      same(r.edgeIds, pairs.get(key));
      pairs.delete(key);
    } else if (r.kind === 'contains') {
      assert.equal(b.parentFeatureId, a.id);
      assert(a.childFeatureIds.includes(b.id));
    } else if (r.kind === 'coaxial') {
      close(r.axis, [0,1,0]);
      close(r.originMm, [0,0,0]);
      for (const n of nodes) for (const t of n.faceIds.map(face)) {
        close(Math.abs(dot(t.surface.axisDir, r.axis)), 1);
        close([t.surface.axisPoint[0],t.surface.axisPoint[2]], [0,0]);
      }
    } else if (r.kind === 'intersection') {
      const links = model.geometry.edges.filter(e => [a,b].every(t => e.faceIds.some(id => t.faceIds.includes(id))));
      assert(links.length && a.parentFeatureId && a.parentFeatureId === b.parentFeatureId);
      same(r.edgeIds, links.map(e => e.id));
      assert(nodes.every(n => n.faceIds.every(id => face(id).surface.side === 'internal')));
      add({ id:'connected:'+r.id, kind:'connected', featureIds:r.featureIds, edgeIds:r.edgeIds,
        evidenceRef:r.evidenceRef, basis:'intersecting_internal_cylinders_shared_opening' });
    } else if (r.kind === 'circular_pattern') {
      close(r.axis, [0,1,0]);
      close(r.pitchDeg, 360 / nodes.length);
      assert.equal(nodes.length, 4);
      const floors = nodes.map(n => face(n.faceRoles.floor[0]));
      nodes.forEach(({ parameters:p }, i) => {
        close(p.azimuthDeg, r.anglesDeg[i]);
        close(p.azimuthDeg, i*r.pitchDeg);
        close([p.widthMm,p.radiusMm,p.stationMm], [a.parameters.widthMm,a.parameters.radiusMm,a.parameters.stationMm]);
        close(floors[i].surface.normal, floors[0].surface.normal);
        close(Math.abs(floors[i].surface.normal[1]), 1);
      });
      add({ id:'coplanar:'+r.id, kind:'coplanar', featureIds:r.featureIds, faceIds:floors.map(t => t.id),
        evidenceRef:r.evidenceRef, basis:'floor_plane_normals_and_y', stationMm:a.parameters.stationMm });
      for (const i of [0,1]) {
        const [x,y,z] = floors[i].centerMm;
        close(floors[i+2].centerMm, [-x,y,-z]);
        add({ id:'symmetry:'+i+':'+r.id, kind:'rotational_symmetry', angleDeg:180, axis:r.axis,
          featureIds:[nodes[i].id,nodes[i+2].id], faceIds:[floors[i].id,floors[i+2].id],
          evidenceRef:r.evidenceRef, basis:'floor_centres_width_radius_only' });
      }
    } else assert.fail('关系未核验 ' + r.kind);
    add(r);
  }
  assert.equal(pairs.size, 0, '缺少特征邻接关系');
  same(result.filter(r => r.kind === 'contains').map(r => r.featureIds[1]),
    model.features.filter(f => f.parentFeatureId).map(f => f.id));
  lookup(result);
  return result;
}

function disposition({ model, face, owner, feature }, library) {
  const { geometry:g, quality:q } = model;
  const threshold = library.SHAFT_RING_GROOVE.basicInfo.find(p => p.key === 'maximumBottomLengthMm').value;
  const recesses = g.annularRecesses.map(({ id, side, parameters:p, faceIds, faceRoles:r, contextFeatureIds, supportFaceIds, interpretation }) => {
    same(faceIds, Object.values(r).flat());
    const [a,b] = span(r.bottom.map(face));
    close(p.bottomLengthMm, b-a);
    close(p.widthMm, spacing([face(r.leftWall[0]),face(r.rightWall[0])]));
    close([p.startMm,p.endMm], [face(r.leftWall[0]).centerMm[1],face(r.rightWall[0]).centerMm[1]]);
    for (const t of r.bottom.map(face)) {
      assert.equal(t.surface.side, side);
      close(p.bottomDiameterMm, t.surface.diameterMm);
    }
    for (const t of supportFaceIds.map(face)) close(p.flankDiameterMm, t.surface.diameterMm);
    close(p.depthMm, Math.abs(p.flankDiameterMm-p.bottomDiameterMm)/2);
    same(contextFeatureIds, new Set(faceIds.map(i => owner.get(i))));
    const hosts = contextFeatureIds.map(feature);
    let reason;
    if (interpretation === 'matched') {
      assert.equal(hosts[0].code, 'SHAFT_RING_GROOVE');
      same(faceIds, hosts[0].faceIds);
      reason = '两壁与槽底均归入同一外环槽，仅加工一次。';
    } else if (interpretation === 'nested') {
      assert(side === 'internal' && hosts.length === 1 && hosts[0].type === 'stepped_axial_bore');
      reason = '为阶梯孔内局部扩径，内环槽功能待核，无独立加工根。';
    } else {
      assert(side === 'external' && interpretation === 'alternative' && p.bottomLengthMm > threshold);
      reason = '直槽底超过特征库上限 ' + threshold + ' mm，保留外圆与两肩，功能待核。';
    }
    return { id, side, parameters:p, faceIds, contextFeatureIds, interpretation, reason };
  });
  const transitions = g.transitionGroups.flatMap(t => t.faceIds.map(id => [id,t]));
  same(transitions.map(([id]) => id), q.transitionFaceIds);
  const byFace = new Map(transitions);
  same([...owner.keys(),...q.transitionFaceIds,...q.residualFaceIds], g.faces.map(t => t.id));
  same(q.unassignedFaceIds, [...q.transitionFaceIds,...q.residualFaceIds]);
  const unassigned = q.unassignedFaceIds.map(id => {
    const f = face(id), transition = byFace.get(id);
    const adjacentFeatureIds = [...new Set(f.adjacentFaceIds.map(x => owner.get(x)).filter(Boolean))];
    const micro = model.coverage.microFaceIds.includes(id);
    let reason, classification;
    if (transition) {
      assert.equal(transition.status, 'geometry_reference');
      classification = 'transition';
      reason = transition.name + '，共享边说明邻接，归属待核。';
    } else if (f.kind === 'bspline') {
      classification = micro ? 'micro_fragment' : 'unclassified';
      reason = '自由曲面，缺少独立功能依据，不仅按面积并入邻项。';
    } else {
      classification = 'unclassified';
      assert(f.kind === 'cone' && f.surface.side === 'internal' && adjacentFeatureIds.some(x => feature(x).type === 'shaft_end_face'));
      reason = '与端面邻接的内锥片，半角 ' + f.surface.semiAngleDeg + '°，裁剪后未闭合，孔口倒角归属待核。';
    }
    return { id, kind:f.kind, areaMm2:f.areaMm2, micro, classification, transitionId:transition?.id ?? null, adjacentFeatureIds, reason };
  });
  return { recesses, unassigned };
}

export function planningGeometry(model, library) {
  const { face, edge } = topology(model);
  const feature = lookup(model.features), owner = new Map();
  const ctx = { model, face, edge, feature, owner };
  const features = model.features.map(f => {
    const { id, name, code, type, faceIds, faceRoles, parameters, childFeatureIds, parentFeatureId,
      semanticRole, evidence, method, origin, issues } = f;
    const machiningRoot = !parentFeatureId;
    assert(faceIds.length && new Set(faceIds).size === faceIds.length);
    same(Object.values(faceRoles).flat(), faceIds);
    assert.equal(evidence.jobId, model.source.jobId);
    same(childFeatureIds, model.features.filter(t => t.parentFeatureId === id).map(t => t.id));
    if (machiningRoot) {
      assert(['primary','compound'].includes(semanticRole) && f.status === 'pending' && !f.review);
      const definition = library[code];
      assert(definition?.code === code && definition.type === type && id.startsWith(code+':'), id);
      for (const role of definition.roles) {
        const ids = faceRoles[role.key] ?? [];
        assert((role.optional || ids.length) && ids.every(x => face(x).kind === role.kind), id+' '+role.key);
      }
      for (const x of faceIds) {
        assert(!owner.has(x), '加工根认领冲突 ' + x);
        owner.set(x,id);
      }
    } else {
      const parent = feature(parentFeatureId);
      assert(!parent.parentFeatureId && parent.semanticRole === 'compound' && semanticRole === 'segment');
      assert(f.status === 'geometry_reference' && faceIds.every(x => parent.faceIds.includes(x)));
    }
    const checks = checkFeature(f,ctx);
    return { id, name, code, type, faceIds, faceRoles, parameters, machiningRoot, semanticRole, childFeatureIds,
      parentFeatureId, origin, method, evidence, issues, trust:'GEOMETRY_VERIFIED', checks };
  });
  return { features, relations:checkRelations(ctx), ...disposition(ctx, library) };
}
