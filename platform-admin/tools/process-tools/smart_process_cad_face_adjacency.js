function main(params) {
  const { jobId, revision, faceIds, edges } = params || {};
  const id = value => typeof value === 'string' && /^[a-z0-9][a-z0-9:#_-]{0,127}$/i.test(value);
  const ids = values => Array.isArray(values) && values.length > 0 && values.length <= 30 && values.every(id);
  if (!id(jobId) || !Number.isSafeInteger(revision) || revision < 0 || !ids(faceIds)
    || !Array.isArray(edges) || edges.length > 500 || !edges.every(edge => edge && id(edge.id) && ids(edge.faceIds))) {
    return { success: false, error: 'INVALID_INPUT' };
  }
  const selected = new Map([...new Set(faceIds)].map(id => [id, { adjacentFaceIds: new Set(), edgeIds: new Set() }]));
  for (const edge of edges) {
    for (const faceId of edge.faceIds) {
      const result = selected.get(faceId);
      if (!result) continue;
      result.edgeIds.add(edge.id);
      for (const other of edge.faceIds) if (other !== faceId) result.adjacentFaceIds.add(other);
    }
  }
  const items = [], missingFaceIds = [];
  for (const [id, adjacency] of selected) {
    if (!adjacency.edgeIds.size) {
      missingFaceIds.push(id);
      continue;
    }
    const adjacentFaceIds = [...adjacency.adjacentFaceIds].slice(0, 30);
    const edgeIds = [...adjacency.edgeIds].slice(0, 30);
    const truncated = adjacentFaceIds.length < adjacency.adjacentFaceIds.size || edgeIds.length < adjacency.edgeIds.size;
    items.push({ id, adjacentFaceIds, edgeIds, ...(truncated && { truncated, adjacentFaceCount: adjacency.adjacentFaceIds.size, edgeCount: adjacency.edgeIds.size }) });
  }
  return { success: true, scope: 'provided_topology', jobId, revision, checkedEdgeCount: edges.length, items, missingFaceIds };
}
