import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { HorizontalScroller } from '../src/components/layout/HorizontalScroller';

const rect = (left: number, width: number) =>
  ({ left, width, top: 0, height: 40, right: left + width, bottom: 40, x: left, y: 0 }) as DOMRect;

describe('HorizontalScroller', () => {
  it('centers the active item by scrolling the row only, never the page', () => {
    const row = (active: string) => (
      <HorizontalScroller label="Sections" activeKey={active}>
        <button type="button" aria-pressed={active === 'one'}>
          One
        </button>
        <button type="button" aria-pressed={active === 'two'}>
          Two
        </button>
      </HorizontalScroller>
    );
    const { rerender } = render(row('one'));
    const viewport = screen.getByRole('region', { name: 'Sections' });
    const two = screen.getByRole('button', { name: 'Two' });
    const scrollBy = vi.fn();
    const scrollIntoView = vi.fn();
    viewport.scrollBy = scrollBy;
    viewport.getBoundingClientRect = () => rect(0, 300);
    two.getBoundingClientRect = () => rect(400, 100);
    two.scrollIntoView = scrollIntoView;

    rerender(row('two'));

    // Item center 450, row center 150: the row scrolls 300 px to the right.
    expect(scrollBy).toHaveBeenCalledWith({ left: 300, behavior: 'smooth' });
    // scrollIntoView would also scroll the page to a row below the fold.
    expect(scrollIntoView).not.toHaveBeenCalled();
  });
});
