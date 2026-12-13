import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { HorizontalScroller } from '../src/components/layout/HorizontalScroller';

describe('HorizontalScroller', () => {
  it('centers the active item when the active key changes', () => {
    const scrollIntoView = vi.fn();
    const { rerender } = render(
      <HorizontalScroller label="Sections">
        <button type="button" aria-pressed="false">
          One
        </button>
        <button type="button" aria-pressed="true">
          Two
        </button>
      </HorizontalScroller>,
    );
    const active = screen.getByRole('button', { name: 'Two' });
    active.scrollIntoView = scrollIntoView;

    rerender(
      <HorizontalScroller label="Sections" activeKey="two">
        <button type="button" aria-pressed="false">
          One
        </button>
        <button type="button" aria-pressed="true">
          Two
        </button>
      </HorizontalScroller>,
    );

    expect(scrollIntoView).toHaveBeenCalledWith({
      inline: 'center',
      block: 'nearest',
      behavior: 'smooth',
    });
  });
});
