import { createElement } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { ManufacturingTable } from './ManufacturingReview';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test('enables bulk confirmation only when authorised and there are pending features', () => {
  const computedStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation(element => computedStyle(element));
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {} }));
  const onReview = vi.fn();
  const feature = { id: 'feature-1', scope: 'part', status: 'pending' };
  const table = props => createElement(ManufacturingTable, { features: [feature], onReview, ...props });
  const { rerender } = render(table({ canConfirmAll: false }));
  const button = () => screen.getByRole('button', { name: '全部确认' });
  expect(button().disabled).toBe(true);
  rerender(table({ canConfirmAll: true }));
  expect(button().disabled).toBe(false);
  fireEvent.click(button());
  expect(onReview).toHaveBeenCalledWith('confirmAllManufacturing');
  rerender(table({ canConfirmAll: true, features: [{ ...feature, status: 'confirmed' }] }));
  expect(button().disabled).toBe(true);
});
