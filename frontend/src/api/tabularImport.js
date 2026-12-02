export function rowsFromTable([header, ...records]) {
  if (!header?.length || new Set(header).size !== header.length || header.some(key => typeof key !== 'string' || !key)) {
    throw new Error('首行须填写唯一的字段名，可下载模板');
  }
  return records.flatMap((values, index) => {
    if (values.slice(header.length).some(value => value != null && value !== '')) throw new Error(`第 ${index + 2} 行列数超出表头`);
    return values.some(value => value != null && value !== '')
      ? [Object.fromEntries(header.map((key, column) => [key, values[column] ?? '']))] : [];
  });
}

export function parseCSV(text) {
  const rows = [];
  let row = [];
  const field = /("(?:[^"]|"")*"|[^",\r\n]*)(,|\r\n|\n|\r|$)/gy;
  while (field.lastIndex < text.length) {
    const match = field.exec(text);
    if (!match) throw new Error('CSV 格式有误，请检查引号与列数');
    const [, value, delimiter] = match;
    row.push(value.startsWith('"') ? value.slice(1, -1).replaceAll('""', '"') : value.trim());
    if (delimiter !== ',') { rows.push(row); row = []; }
  }
  if (row.length) rows.push([...row, '']);
  return rowsFromTable(rows.filter(values => values.some(Boolean)));
}
