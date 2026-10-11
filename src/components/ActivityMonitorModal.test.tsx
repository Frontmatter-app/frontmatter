import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ActivityMonitorModal } from './ActivityMonitorModal';

// Mock the WorkspaceProvider hook
vi.mock('../workspace/WorkspaceProvider', () => ({
  useWorkspace: () => ({
    documents: [],
    currentDocumentId: null,
    openDocument: vi.fn(),
  }),
}));

describe('ActivityMonitorModal', () => {
  it('renders nothing while closed', () => {
    render(<ActivityMonitorModal isOpen={false} onClose={vi.fn()} />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('renders the dialog when open', () => {
    render(<ActivityMonitorModal isOpen={true} onClose={vi.fn()} />);
    expect(screen.getByRole('dialog')).toHaveAccessibleName('Activity Monitor');
    expect(screen.getByText('Writing cadence, productivity metrics, and documentation health.')).toBeInTheDocument();
  });
});
