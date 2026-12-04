const paths = {
  line: 'M5 16H27',
  parallelogram: 'M5 22L11 10H27L21 22Z',
  single_ring: 'M24 16a8 8 0 1 0-16 0a8 8 0 1 0 16 0',
  ring_with_parallel_lines: 'M22 16a6 6 0 1 0-12 0a6 6 0 1 0 12 0M5 25L11 7M21 25L27 7',
  arc: 'M5 21a11 11 0 0 1 22 0',
  arc_with_baseline: 'M5 22a11 11 0 0 1 22 0ZM5 22H27',
  parallel_lines: 'M7 25L15 7M17 25L25 7',
  perpendicular_lines: 'M5 25H27M16 25V7',
  angular_lines: 'M6 24H27M6 24L23 9',
  ring_cross: 'M24 16a8 8 0 1 0-16 0a8 8 0 1 0 16 0M16 4V28M4 16H28',
  nested_rings: 'M26 16a10 10 0 1 0-20 0a10 10 0 1 0 20 0M21 16a5 5 0 1 0-10 0a5 5 0 1 0 10 0',
  three_parallel_lines: 'M9 10H23M4 16H28M9 22H23',
  single_arrow: 'M10 26L22 6L15 11M22 6L21 14',
  double_arrow: 'M5 26L17 6L10 11M17 6L16 14M15 26L27 6L20 11M27 6L26 14',
  slashed_ring: 'M23 16a7 7 0 1 0-14 0a7 7 0 1 0 14 0M9 27L23 5',
  radius_letter: 'M10 25V7H17a5 5 0 0 1 0 10H10M17 17L23 25',
  datum_frame: 'M7 7H25V25H7ZM12 21L16 11L20 21M14 17H18',
  circled_letter: 'M27 16a11 11 0 1 0-22 0a11 11 0 1 0 22 0M10 22V10L16 18L22 10V22',
  texture_check: 'M6 17L11 25L23 6',
  texture_bar: 'M6 17L11 25L23 6M6 17H16',
  texture_circle: 'M5 17L11 25L23 6M16 14a3 3 0 1 0-6 0a3 3 0 1 0 6 0',
};

export default function PmiSymbolShape({ symbol, size = 28 }) {
  const path = Object.hasOwn(paths, symbol.geometry) ? paths[symbol.geometry] : null;
  return path ? <svg role="img" aria-label={`${symbol.name}形状示意`} width={size} height={size} viewBox="0 0 32 32">
    <path d={path} fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" />
  </svg> : <span className="muted">未配置</span>;
}
