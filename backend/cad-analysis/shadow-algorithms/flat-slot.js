/**
 * Flat-bottomed slot recognition shared by the axial keyway, the axial open slot,
 * the transverse slot and the inclined slot.
 *
 * Every slot is proved from shared edges: one planar floor, two opposed planar walls,
 * and one measured end per side. The kind is decided from the floor normal crossed with
 * a wall normal, not from any model name or face number.
 *
 * config.mode:
 *   "flat"        planar floor slots only (floor, opposed walls, measured ends)
 *   "cylindrical" coaxial cylindrical floor recesses open at both ends
 *   "combined"    both, as the legacy axial open slot recognizer does
 * config.kind: the feature kind this entry owns.
 */
function recognize(ctx, config) {
  const tol = 1e-5;
  const want = config.kind;
  const mode = config.mode || 'flat';
  const { direction: axis, origin } = ctx.mainAxis().value;

  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const delta = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const lengthOf = v => Math.sqrt(dot(v, v));
  const scale = (v, k) => [v[0] * k, v[1] * k, v[2] * k];
  const unit = v => {
    const size = lengthOf(v);
    return size > 0 ? scale(v, 1 / size) : [0, 0, 0];
  };
  const parallel = (a, b) => Math.abs(dot(a, b)) >= 1 - 1e-8;
  const transverse = (a, b) => Math.abs(dot(a, b)) <= tol;
  const station = point => dot(delta(point, origin), axis);
  const sorted = ids => [...ids].sort();

  const planes = new Set(ctx.faces('plane').map(row => row.id));
  const kindOf = id => ctx.face(id).kind;
  const normalOf = id => ctx.face(id).parameters.normal;
  const centerOf = id => ctx.face(id).centerMm;
  const adjacentOf = id => new Set(ctx.adjacentFaces(id));
  const cylinders = ctx.profileSegments().filter(row => row.type === '外圆段');

  // Shared LINE edges of a face group: one pass, no duplicate edge ids.
  function lineNeighbors(ids) {
    const group = new Set(ids);
    const others = new Set();
    for (const id of ids) {
      for (const edge of ctx.edges(id)) {
        if (edge.kind !== 'shared' || edge.curve !== 'line') continue;
        for (const face of edge.faceIds) if (!group.has(face)) others.add(face);
      }
    }
    return others;
  }

  // Boundary edges of a face group, with the faces outside the group.
  function boundary(ids) {
    const group = new Set(ids);
    const seen = new Set();
    const rows = [];
    for (const id of ids) {
      for (const edge of ctx.edges(id)) {
        if (seen.has(edge.id) || edge.kind === 'seam' || edge.kind === 'degenerate') continue;
        const others = edge.faceIds.filter(face => !group.has(face));
        if (!others.length && edge.kind !== 'boundary') continue;
        seen.add(edge.id);
        rows.push({ edge, others });
      }
    }
    return rows;
  }

  function lineAdjacentOf(id) {
    return new Set([...lineNeighbors([id])]);
  }

  function coplanarFloor(id) {
    const normal = normalOf(id);
    const base = centerOf(id);
    const floor = new Set([id]);
    const queue = [id];
    while (queue.length) {
      for (const neighbor of ctx.adjacentFaces(queue.pop())) {
        if (!planes.has(neighbor) || floor.has(neighbor)) continue;
        if (dot(normalOf(neighbor), normal) < 1 - 1e-8) continue;
        if (Math.abs(dot(delta(centerOf(neighbor), base), normal)) > tol) continue;
        floor.add(neighbor);
        queue.push(neighbor);
      }
    }
    return floor;
  }

  // One end of a slot: the shape evidence decides between a closed end and free space.
  function slotEnd(faceId, edge, direction, outward, floorNormal, width, walls, exterior) {
    if (exterior.has(faceId)) return 'open';
    const face = ctx.face(faceId);
    if (face.kind === 'plane' && walls.every(wall => adjacentOf(faceId).has(wall))) {
      const alignment = dot(normalOf(faceId), direction) * outward;
      if (alignment < -1 + 1e-8) return 'flat';
      if (alignment > 1 - 1e-8 && [...adjacentOf(faceId)].some(id => exterior.has(id))) return 'open';
    }
    if (face.kind === 'cylinder' && edge.curve === 'circle') {
      const measured = ctx.axisOf(faceId);
      const radius = ctx.radius(faceId);
      if (measured.status === 'KNOWN' && radius.status === 'KNOWN'
          && parallel(measured.value.direction, floorNormal)
          && Math.abs(2 * radius.value - width) <= tol) return 'round';
    }
    return null;
  }

  // A closed end must be supported by exactly one face, and a round end by matching arc evidence.
  function supportedEnd(entries, walls, width) {
    const kinds = new Set(entries.map(entry => entry.end));
    if (kinds.size !== 1) return false;
    const kind = [...kinds][0];
    const endFaces = new Set(entries.map(entry => entry.faceId));
    if (kind !== 'round') return kind === 'open' || endFaces.size === 1;
    if (!walls.every(wall => [...endFaces].some(face => adjacentOf(face).has(wall)))) return false;
    const centers = entries.map(entry => entry.edge.circleCenterMm);
    if (centers.some(center => !center)) return false;
    if (!centers.every(center => lengthOf(delta(center, centers[0])) <= tol)) return false;
    const total = entries.reduce((sum, entry) => sum + (entry.edge.lengthMm || 0), 0);
    return Math.abs(total - Math.PI * width / 2) <= tol;
  }

  // Coaxial cylindrical floor open at both axial ends.
  function cylindricalSlots() {
    const found = [];
    for (const floor of cylinders) {
      const start = floor.from_mm;
      const end = floor.to_mm;
      const radius = floor.radius_mm;
      const outer = cylinders.filter(row => row.radius_mm > radius + tol
        && row.from_mm <= start + tol && row.to_mm >= end - tol);
      if (!outer.length) continue;
      const pending = new Set(floor.faceIds);
      while (pending.size) {
        const seed = [...pending].sort()[0];
        const group = new Set([seed]);
        const queue = [seed];
        pending.delete(seed);
        while (queue.length) {
          const reached = lineNeighbors([queue.pop()]);
          for (const face of reached) if (pending.has(face)) { group.add(face); pending.delete(face); queue.push(face); }
        }
        const openings = {};
        for (const { edge, others } of boundary([...group])) {
          if (edge.curve !== 'circle' || others.length !== 1) continue;
          const faceId = others[0];
          if (kindOf(faceId) !== 'plane' || !edge.midPointMm) continue;
          const point = station(edge.midPointMm);
          const direction = dot(normalOf(faceId), axis);
          if (direction <= -1 + 1e-8 && Math.abs(point - start) <= tol) openings[0] = faceId;
          if (direction >= 1 - 1e-8 && Math.abs(point - end) <= tol) openings[1] = faceId;
        }
        if (Object.keys(openings).length !== 2) continue;
        const members = sorted(group);
        const center = members.map(centerOf).reduce((sum, row) => [sum[0] + row[0], sum[1] + row[1], sum[2] + row[2]]);
        const middle = scale(center, 1 / members.length);
        const walls = {};
        for (const { edge, others } of boundary(members)) {
          if (edge.curve !== 'line' || others.length !== 1 || !edge.endPointsMm) continue;
          const faceId = others[0];
          if (kindOf(faceId) !== 'plane') continue;
          const ends = edge.endPointsMm.map(station).sort((a, b) => a - b);
          if (Math.abs(ends[0] - start) > tol || Math.abs(ends[1] - end) > tol) continue;
          const span = delta(edge.endPointsMm[1], edge.endPointsMm[0]);
          if (Math.abs(dot(unit(span), axis)) < 1 - 1e-8) continue;
          if (Math.abs(dot(normalOf(faceId), axis)) > tol) continue;
          if (dot(normalOf(faceId), delta(middle, edge.midPointMm)) <= tol) continue;
          const lineAdjacent = lineAdjacentOf(faceId);
          const openingFaces = Object.values(openings);
          if (!openingFaces.every(id => lineAdjacent.has(id))) continue;
          walls[faceId] = edge.midPointMm;
        }
        const wallIds = Object.keys(walls).sort();
        if (wallIds.length !== 2) continue;
        const contacts = wallIds.map(wall => boundary([wall]).filter(row => {
          if (row.edge.curve !== 'line' || !row.edge.endPointsMm) return false;
          const ends = row.edge.endPointsMm.map(station).sort((a, b) => a - b);
          return Math.abs(ends[0] - start) <= tol && Math.abs(ends[1] - end) <= tol;
        }).map(row => ({ faceId: row.others[0], point: row.edge.midPointMm })));
        let mouth = null;
        for (const row of outer) {
          const surface = new Set(row.faceIds);
          const lips = contacts.map(points => points.filter(point => surface.has(point.faceId)));
          if (!lips.every(points => points.length === 1)) continue;
          if (mouth) { mouth = null; break; }
          mouth = { radius: row.radius_mm, width: lengthOf(delta(lips[0][0].point, lips[1][0].point)) };
        }
        if (!mouth) continue;
        found.push({ roles: { floor: members, walls: wallIds },
          parameters: { floorKind: 'cylinder', bottomDiameterMm: 2 * radius,
            referenceDiameterMm: 2 * mouth.radius,
            bottomWidthMm: lengthOf(delta(walls[wallIds[0]], walls[wallIds[1]])),
            mouthWidthMm: mouth.width, depthMm: mouth.radius - radius,
            lengthMm: end - start, startMm: start, endMm: end,
            openings: 2, endTypes: ['open', 'open'], direction: axis },
          kind: 'axial_open_slot' });
      }
    }
    return found;
  }

  // Planar floor slots. Cylinder faces already claimed as a cylindrical floor no longer
  // support the slot walls, which mirrors the parser's own profile adjustment.
  function flatSlots(excluded, supports) {
    const visited = new Set();
    const found = [];
    for (const floorId of planes) {
      if (visited.has(floorId)) continue;
      const normal = normalOf(floorId);
      if (!transverse(normal, axis)) continue;
      const floorIds = coplanarFloor(floorId);
      for (const id of floorIds) visited.add(id);
      if ([...floorIds].some(id => excluded.has(id))) continue;
      const members = sorted(floorIds);
      const center = members.map(centerOf).reduce((sum, row) => [sum[0] + row[0], sum[1] + row[1], sum[2] + row[2]]);
      const floorCenter = scale(center, 1 / members.length);
      const floorRadius = dot(delta(floorCenter, origin), normal);
      if (floorRadius <= tol) continue;
      const walls = [];
      for (const id of sorted(lineNeighbors(members))) {
        if (!planes.has(id)) continue;
        if (!transverse(normalOf(id), normal)) continue;
        walls.push(id);
      }
      const candidates = [];
      for (let i = 0; i < walls.length; i += 1) {
        for (let j = i + 1; j < walls.length; j += 1) {
          const left = walls[i];
          const right = walls[j];
          const leftNormal = normalOf(left);
          if (dot(leftNormal, normalOf(right)) > -1 + 1e-8) continue;
          const pair = [left, right];
          const sideContacts = pair.map(adjacentOf);
          const holders = supports.filter(row => sideContacts.every(contacts => row.faceIds.some(id => contacts.has(id))));
          if (holders.length !== 1) continue;
          const holder = holders[0];
          const depth = holder.radius_mm - floorRadius;
          const width = Math.abs(dot(delta(centerOf(left), centerOf(right)), leftNormal));
          if (Math.min(depth, width) <= tol) continue;
          let direction = unit(cross(normal, leftNormal));
          const axial = parallel(direction, axis);
          const sideways = transverse(direction, axis);
          const sign = axial ? dot(direction, axis) : direction.reduce((best, value) =>
            Math.abs(value) > Math.abs(best) ? value : best, 0);
          if (sign < 0) direction = scale(direction, -1);
          const project = point => dot(delta(point, origin), direction);
          const local = [];
          for (const id of members) {
            for (const edge of ctx.edges(id)) {
              if (!edge.midPointMm) continue;
              local.push(project(edge.midPointMm));
              if (edge.endPointsMm) for (const point of edge.endPointsMm) local.push(project(point));
            }
          }
          const exterior = new Set(holder.faceIds);
          const ends = [[], []];
          let unresolved = false;
          for (const { edge, others } of boundary(members)) {
            if (others.some(face => pair.includes(face))) continue;
            if (edge.kind !== 'shared' || others.length !== 1 || !edge.midPointMm) { unresolved = true; break; }
            const faceId = others[0];
            const outward = dot(delta(edge.midPointMm, floorCenter), direction) > 0 ? 1 : -1;
            const end = slotEnd(faceId, edge, direction, outward, normal, width, pair, exterior);
            if (!end) { unresolved = true; break; }
            ends[outward > 0 ? 1 : 0].push({ end, faceId, edge });
            local.push(project(edge.midPointMm));
          }
          if (unresolved || !ends.every(entries => supportedEnd(entries, pair, width))) continue;
          const endTypes = ends.map(entries => entries[0].end);
          const openings = endTypes.filter(end => end === 'open').length;
          const low = Math.min(...local);
          const high = Math.max(...local);
          const length = high - low;
          if (length <= width + tol) continue;
          const kind = axial ? (openings === 2 ? 'axial_open_slot' : 'keyway_candidate')
            : sideways ? 'transverse_slot' : 'inclined_slot';
          const endFaces = sorted(new Set(ends.flat()
            .filter(entry => entry.end !== 'open').map(entry => entry.faceId)));
          const roles = { floor: members, walls: pair };
          if (endFaces.length) roles.ends = endFaces;
          const parameters = { widthMm: width, depthMm: depth, lengthMm: length,
            endTypes, openings, direction };
          if (axial) {
            parameters.startMm = low;
            parameters.endMm = high;
          } else {
            parameters.angleDeg = sideways ? 90 : Math.acos(Math.min(1, Math.abs(dot(direction, axis)))) * 180 / Math.PI;
          }
          candidates.push({ kind, roles, parameters });
        }
      }
      if (candidates.length === 1 && candidates[0].kind === want) found.push(candidates[0]);
    }
    return found;
  }

  const cylindrical = cylindricalSlots();
  const claimed = new Set(cylindrical.flatMap(row => row.roles.floor));
  const supports = cylinders
    .map(row => ({ ...row, faceIds: row.faceIds.filter(id => !claimed.has(id)) }))
    .filter(row => row.faceIds.length);
  const roundFloors = new Set();
  for (const row of ctx.features('SHAFT_ROUND_KEYWAY')) {
    for (const id of row.faceRoles.floor || []) roundFloors.add(id);
  }
  const flat = mode === 'cylindrical' ? [] : flatSlots(roundFloors, supports);
  const pool = mode === 'flat' ? flat : [...flat, ...cylindrical];
  const rows = pool.filter(row => row.kind === want);
  return { candidates: rows.map(row => ({ faceRoles: row.roles, parameters: row.parameters })) };
}
