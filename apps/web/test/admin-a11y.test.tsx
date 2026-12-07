import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

const request = vi.hoisted(() => vi.fn());
vi.mock('../src/api', () => ({ api: { request } }));

import { installFocusFirstInvalid } from '../src/lib/focusFirstInvalid';
import RoleForm from '../src/pages/admin/roles/RoleForm';
import { renderAs } from './helpers';

/** Code review 2026-11-30: L-18 (admin tap targets on phones) and L-19 (admin form errors reachable by focus). */
describe('L-18: admin controls on phones', () => {
  it('buttons, fields and the language switch get the 44px touch target below 768px only', () => {
    const css = readFileSync(resolve(__dirname, '../src/components/admin/admin.css'), 'utf8');
    const phone = /@media \(max-width: 767px\) \{([\s\S]*?)\n\}/.exec(css)?.[1] ?? '';
    for (const selector of [
      '.adm-btn',
      '.adm-field input',
      '.adm-field select',
      '.adm-field textarea',
      '.ds-lang-toggle label',
    ])
      expect(phone).toContain(selector);
    expect(phone).toContain('min-height: var(--ds-touch-target)');
    // Desktop keeps its compact size.
    expect(/\.adm-btn \{[^}]*min-height: 2\.25rem/.test(css)).toBe(true);
  });
});

describe('L-19: a refused role save is focused for keyboard users', () => {
  let uninstall: () => void = () => undefined;
  afterEach(() => uninstall());

  it('marks the form error so focusFirstInvalid moves focus to it', async () => {
    uninstall = installFocusFirstInvalid();
    request.mockImplementation(async (method: string) => {
      if (method === 'POST') throw new Error('A role with this key already exists');
      return {};
    });
    renderAs(
      <Routes>
        <Route path="/admin/roles/new" element={<RoleForm />} />
      </Routes>,
      { permissions: ['roles.manage', 'roles.read'], route: '/admin/roles/new' },
    );
    fireEvent.change(screen.getByLabelText(/Key/), { target: { value: 'field_officer' } });
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: 'Field officer' } });
    await userEvent.click(screen.getByRole('button', { name: /Create/ }));
    const alert = await screen.findByRole('alert');
    expect(alert.hasAttribute('data-form-error')).toBe(true);
    await waitFor(() => expect(document.activeElement).toBe(alert));
  });
});
