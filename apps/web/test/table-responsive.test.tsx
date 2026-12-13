import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Table } from '../src/components/ui/Table';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('responsive Table', () => {
  it('renders rows as labelled cards on phone widths', () => {
    vi.stubGlobal('matchMedia', (media: string) => ({
      matches: media.includes('max-width: 767px'),
      media,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    render(
      <Table
        caption="Orders"
        columns={[
          { key: 'id', header: 'Order', cell: (row: { id: string }) => row.id },
          { key: 'status', header: 'Status', cell: (row: { status: string }) => row.status },
        ]}
        rows={[{ id: 'FP-1', status: 'Paid' }]}
        rowKey={(row) => row.id}
      />,
    );

    const cards = screen.getByRole('list', { name: 'Orders' });
    expect(cards.textContent).toContain('FP-1');
    expect(cards.textContent).toContain('Paid');
    expect(screen.queryByRole('table')).toBeNull();
  });
});
