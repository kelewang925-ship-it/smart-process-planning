import { createElement } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import RecordForm, { fieldDef } from './RecordForm';

beforeEach(() => vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {} })));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test('submits previously saved numeric fields without requiring them to be retyped', async () => {
  const onSave = vi.fn();
  render(createElement(RecordForm, {
    definition: [
      fieldDef('规格', 'spec'),
      fieldDef('单件重量 (kg)', 'weight', { numericType: 'number' }),
      fieldDef('径向余量 (mm)', 'radialAllowance', { numericType: 'number' }),
      fieldDef('端面余量 (mm)', 'faceAllowance', { numericType: 'number' }),
    ],
    initialValues: { spec: 'φ45 × 120', weight: 1.42, radialAllowance: 2.5, faceAllowance: 0 },
    onSave,
  }));
  expect(screen.getByRole('spinbutton', { name: '单件重量 (kg)' }).value).toBe('1.42');
  fireEvent.change(screen.getByRole('textbox', { name: '规格' }), { target: { value: 'φ80 × 700' } });
  fireEvent.click(screen.getByRole('button', { name: /^保\s*存$/ }));
  await waitFor(() => expect(onSave).toHaveBeenCalledWith({
    spec: 'φ80 × 700', weight: 1.42, radialAllowance: 2.5, faceAllowance: 0,
  }), { timeout: 5000 });
});

test('explains invalid quantity input without using a default type error', async () => {
  const onSave = vi.fn();
  render(createElement(RecordForm, {
    definition: [fieldDef('装夹次数', 'clampTimes', { numericType: 'integer' })],
    initialValues: { clampTimes: 1.5 },
    onSave,
  }));
  fireEvent.click(screen.getByRole('button', { name: /^保\s*存$/ }));
  expect(await screen.findByText('装夹次数须填写大于或等于 0 的整数。', {}, { timeout: 5000 })).toBeTruthy();
  expect(onSave).not.toHaveBeenCalled();
});
