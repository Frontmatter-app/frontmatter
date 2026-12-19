import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SkeletonApp, EditorSkeleton, SkeletonLine, SkeletonCircle } from './SkeletonLoader';

describe('SkeletonLoader', () => {
  it('renders SkeletonApp with accessibility status role and app structure', () => {
    const { container } = render(<SkeletonApp />);
    const status = screen.getByRole('status', { name: 'Loading application...' });
    expect(status).toBeInTheDocument();
    expect(container.querySelector('.ds-skeleton-app')).toBeInTheDocument();
    expect(container.querySelector('.ds-skeleton-titlebar')).toBeInTheDocument();
    expect(container.querySelector('.ds-skeleton-sidebar--left')).toBeInTheDocument();
    expect(container.querySelector('.ds-skeleton-sidebar--right')).toBeInTheDocument();
    expect(container.querySelector('.ds-skeleton-editor')).toBeInTheDocument();
  });

  it('renders EditorSkeleton with accessibility role for document loading', () => {
    const { container } = render(<EditorSkeleton />);
    const editor = screen.getByRole('status', { name: 'Loading document...' });
    expect(editor).toBeInTheDocument();
    expect(container.querySelector('.ds-skeleton-canvas')).toBeInTheDocument();
  });

  it('renders basic SkeletonLine and SkeletonCircle with pulse animation', () => {
    const { container } = render(
      <div>
        <SkeletonLine width={120} height={20} />
        <SkeletonCircle size={32} />
      </div>
    );
    expect(container.querySelector('.ds-skeleton')).toHaveClass('ds-skeleton--pulse');
    expect(container.querySelector('.ds-skeleton--circle')).toBeInTheDocument();
  });
});
