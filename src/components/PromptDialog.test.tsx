import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PromptDialog, showNativePrompt } from './PromptDialog';

/**
 * Opens the dialog, and flushes the render that opening it causes.
 *
 * **This is what the flake was.** `showNativePrompt` reaches a module-level
 * setter and sets React state from outside React, so without `act` the update
 * is *scheduled* rather than applied — React 19 posts it as a task — and the
 * dialog is not in the DOM when the next line runs. Every query then had to be
 * a `findBy*`, polling until the scheduler got round to it.
 *
 * Under a suite that runs sixty-odd files across parallel workers, that task
 * can be delayed past any timeout you care to pick, which is why raising the
 * timeout to five seconds moved the odds and never removed them. Flushing
 * removes the race instead of widening the window: the dialog is present before
 * the assertion, so the queries below are synchronous and there is nothing left
 * to lose. Two earlier diagnoses were wrong — it was not the singleton
 * registration, and it was not simply the 1s default.
 */
function openPrompt(
  title: string,
  description: string,
  defaultValue?: string,
  confirmLabel?: string,
): Promise<string | null> {
  let answer!: Promise<string | null>;
  act(() => {
    answer = showNativePrompt(title, description, defaultValue, confirmLabel);
  });
  return answer;
}

describe('PromptDialog', () => {
  it('renders nothing until asked', () => {
    render(<PromptDialog />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('resolves with the entered value', async () => {
    render(<PromptDialog />);
    const answer = openPrompt('New Folder', 'Enter folder name');

    fireEvent.change(screen.getByLabelText('Enter folder name'), {
      target: { value: 'chapters' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    await expect(answer).resolves.toBe('chapters');
  });

  it('trims surrounding whitespace', async () => {
    render(<PromptDialog />);
    const answer = openPrompt('New Folder', 'Enter folder name');

    fireEvent.change(screen.getByLabelText('Enter folder name'), {
      target: { value: '  notes  ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    await expect(answer).resolves.toBe('notes');
  });

  it('resolves null when cancelled', async () => {
    render(<PromptDialog />);
    const answer = openPrompt('New Folder', 'Enter folder name');

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    await expect(answer).resolves.toBeNull();
  });

  it('resolves null on Escape', async () => {
    render(<PromptDialog />);
    const answer = openPrompt('New Folder', 'Enter folder name');

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });

    await expect(answer).resolves.toBeNull();
  });

  it('cannot be confirmed while empty', () => {
    render(<PromptDialog />);
    openPrompt('New Folder', 'Enter folder name');

    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
  });

  it('starts from the supplied default', () => {
    render(<PromptDialog />);
    openPrompt('Clone Repository', 'Repository URL', 'https://');

    // Applied in an effect once the dialog opens, so it needed a `waitFor`
    // before. `act` runs effects and the state updates they cause, which is the
    // other half of what the helper above buys.
    expect(screen.getByLabelText('Repository URL')).toHaveValue('https://');
  });

  it('uses a custom confirm label when given', () => {
    render(<PromptDialog />);
    openPrompt('Clone Repository', 'Repository URL', '', 'Clone');

    expect(screen.getByRole('button', { name: 'Clone' })).toBeInTheDocument();
  });

  it('closes after answering', async () => {
    render(<PromptDialog />);
    const answer = openPrompt('New Folder', 'Enter folder name');

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await answer;

    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('resolves null instead of throwing when no dialog is mounted', async () => {
    // No `act` here on purpose: nothing is mounted, so there is no state to
    // flush — this is the branch that returns before touching the setter.
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(showNativePrompt('Orphan', 'No dialog')).resolves.toBeNull();
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});
