import { expect, test } from 'vitest';
import { issueText } from './issueText.js';

test('explains manufacturing blockers in Chinese and keeps actionable messages', () => {
  expect(issueText('REQUIREMENT_CONFLICT')).toContain('制造要求有冲突');
  expect(issueText('REQUIREMENT_PENDING')).toContain('必核制造要求还未确认');
  expect(issueText('DATUM_REFERENCE_UNRESOLVED')).toContain('基准关联尚未确认');
  expect(issueText({ code: 'INVALID_ROUTE', message: '请在第 2 道工序补充加工方法。' }))
    .toBe('请在第 2 道工序补充加工方法。');
});

test('gives a readable fallback when the server returns an unknown code or technical error', () => {
  expect(issueText('UNRECOGNIZED_VENDOR_ERROR')).not.toContain('UNRECOGNIZED_VENDOR_ERROR');
  expect(issueText(new Error('Unexpected token at position 9'))).toContain('请');
  expect(issueText('校验未通过：REQUIREMENT_PENDING')).not.toContain('REQUIREMENT_PENDING');
});
