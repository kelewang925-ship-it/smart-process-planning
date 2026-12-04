const isoMetric = { title: 'ISO 68-1 公制普通螺纹', url: 'https://www.iso.org/committee/45432/x/catalogue/' };
const unified = { title: 'ASME B1.1 统一制英寸螺纹', url: 'https://www.asme.org/codes-standards/find-codes-standards?designatorCategory=B1' };
const isoPipe = { title: 'ISO 7-1 管螺纹', url: 'https://www.iso.org/standard/20819.html' };
const northAmericanPipe = { title: 'ASME B1.20.1 美制管螺纹', url: 'https://www.asme.org/codes-standards/find-codes-standards/b1201-pipe-threads-general-purpose-inch' };

const threadSeries = [
  { key: 'metric', symbol: 'M', label: '公制普通', category: '紧固', source: isoMetric, sample: ['M12×1.25-6H', 'M12×1.25-6g'] },
  { key: 'unc', symbol: 'UNC', label: '统一制粗牙', category: '紧固', source: unified, sample: ['1/2-13 UNC-2B', '1/2-13 UNC-2A'] },
  { key: 'unf', symbol: 'UNF', label: '统一制细牙', category: '紧固', source: unified, sample: ['1/2-20 UNF-2B', '1/2-20 UNF-2A'] },
  { key: 'unef', symbol: 'UNEF', label: '统一制特细牙', category: '紧固', source: unified, sample: ['1-20 UNEF-2B-LH', '1-20 UNEF-2A-LH'] },
  { key: 'g', symbol: 'G', label: '非螺纹密封圆柱管', category: '管螺纹', source: {
    title: 'ISO 228-1 非螺纹密封管螺纹', url: 'https://committee.iso.org/standard/33777.html',
  }, sample: ['G 1/2', 'G 1/2 A'] },
  { key: 'rp', symbol: 'Rp', label: '螺纹密封圆柱管', category: '管螺纹', side: 'internal', source: isoPipe, sample: 'Rp 1/2' },
  { key: 'rc', symbol: 'Rc', label: '螺纹密封圆锥管', category: '管螺纹', side: 'internal', tapered: true, source: isoPipe, sample: 'Rc 1/2' },
  { key: 'r', symbol: 'R', label: '螺纹密封圆锥管', category: '管螺纹', side: 'external', tapered: true, source: isoPipe, sample: '外螺纹 R 1/2' },
  { key: 'npt', symbol: 'NPT', label: '美制圆锥管', category: '管螺纹', tapered: true, source: northAmericanPipe, sample: '1/2-14 NPT' },
  { key: 'nptf', symbol: 'NPTF', label: '美制干密封圆锥管', category: '管螺纹', tapered: true, source: {
    title: 'ASME B1.20.3 美制干密封管螺纹', url: 'https://www.asme.org/codes-standards/find-codes-standards/b1-20-3-dryseal-pipe-threads-inch',
  }, sample: '1/2-14 NPTF' },
  { key: 'trapezoidal', symbol: 'Tr', label: '公制梯形', category: '传动', source: {
    title: 'ISO 2901 公制梯形螺纹', url: 'https://www.iso.org/standard/68337.html',
  }, sample: 'Tr24×10(P5)-LH' },
];

function threadDefinition(series, side) {
  const internal = side === 'internal';
  const sideLabel = internal ? '内螺纹' : '外螺纹';
  const type = `${series.key}_${side}_thread`;
  const sample = Array.isArray(series.sample) ? series.sample[internal ? 0 : 1] : series.sample;
  const pipe = series.category === '管螺纹';
  const unifiedInch = ['unc', 'unf', 'unef'].includes(series.key);
  const outputs = [
    ['designation', '原始螺纹标注', ''],
    ['series', '螺纹系列', ''],
    ['form', '圆柱／圆锥', ''],
    ...(pipe || unifiedInch ? [['nominalSize', '公称规格', '']] : []),
    ...(!pipe ? [['nominalDiameterMm', '公称直径', 'mm']] : []),
    ['pitchMm', '螺距', 'mm'],
    ...(unifiedInch || ['npt', 'nptf'].includes(series.key) ? [['threadsPerInch', '每英寸牙数', '牙/英寸']] : []),
    ...(series.key === 'trapezoidal' ? [['leadMm', '导程', 'mm'], ['starts', '线数', '']] : []),
    ['handedness', '旋向', ''],
    ['grade', '公差等级', ''],
    ['lengthMm', '有效长度', 'mm'],
    ['pmiAnnotationIds', '关联 PMI', ''],
  ];
  return {
    code: 'SHAFT_' + type.toUpperCase(),
    type,
    name: `${series.label}${sideLabel}（${series.symbol}）`,
    family: `轴类螺纹 · ${series.category}`,
    description: `${series.symbol} 系列的${series.tapered ? '圆锥' : '圆柱'}${sideLabel}。`,
    basicInfo: [],
    roles: [{ key: 'thread', label: sideLabel + '段', kind: 'cylinder',
      ...(series.tapered ? { acceptedKinds: ['cylinder', 'cone'] } : {}),
      description: '螺纹标注精确关联的原始加工面', color: '#7c3aed' }],
    conditions: [{ title: '识别证据', description: '读取明确且精确绑定到同轴加工面的 STEP PMI 标注，并核对内外侧。' }],
    outputs: outputs.map(([key, label, unit]) => ({ key, label, unit, source: '关联的 STEP PMI' })),
    rule: {
      id: `shaft.${type}`, recognizer: 'shaft_threads.threads', evidence: 'pmi', status: 'automatic',
      predicates: ['螺纹系列、加工面及内外侧均有明确证据。'],
      exclusions: ['无精确关联或规格冲突的标注留待核对。'],
    },
    samples: '标注格式示例 ' + sample + '。',
    sources: [series.source],
  };
}

export const shaftThreadDefinitions = threadSeries.flatMap(series =>
  (series.side ? [series.side] : ['internal', 'external']).map(side => threadDefinition(series, side)));
