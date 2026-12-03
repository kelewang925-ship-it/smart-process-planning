// @vitest-environment node
import { expect, test } from 'vitest';
import { getPmiSymbolLibrary, savePmiSymbol } from './pmiSymbolLibrary.js';

test('only allows calibrated symbols to be activated and protects the algorithm definition', () => {
  const settings = {};
  const user = { person: { id: 'admin' }, allowedActions: ['settings.read', 'settings.write'] };
  const initial = getPmiSymbolLibrary(settings, user);
  expect(initial.symbols.some(row => row.symbolId === 'GDT_CIRCULAR_RUNOUT')).toBe(true);
  const values = { expectedRevision: initial.revision, symbolId: 'DRAFT_TEST', name: '自定义', enabled: false };
  expect(() => savePmiSymbol(settings, user, null, { ...values, enabled: true, status: 'sample_calibrated' })).toThrow();
  const saved = savePmiSymbol(settings, user, null, values);
  expect(saved.symbols.find(row => row.symbolId === values.symbolId)).toMatchObject({ status: 'draft', enabled: false, geometry: 'draft' });
  expect(() => savePmiSymbol(settings, user, 'GDT_CIRCULAR_RUNOUT', { ...values, name: '圆跳动' })).toThrow();
  const calibrated = savePmiSymbol(settings, user, 'GDT_CIRCULAR_RUNOUT', {
    expectedRevision: saved.revision, name: '圆跳动', enabled: false, geometry: 'draft',
    shapeDescription: '覆盖库内字形', recognitionParameters: { minShaftCellRatio: 0 },
  });
  expect(calibrated.symbols.find(row => row.symbolId === 'GDT_CIRCULAR_RUNOUT')).toMatchObject({
    geometry: 'single_arrow', enabled: false, shapeDescription: expect.stringContaining('斜箭杆'),
    recognitionParameters: { minShaftCellRatio: 0.48 },
  });
  expect(() => savePmiSymbol(settings, { ...user, allowedActions: ['settings.read'] }, null, values)).toThrow();
});
