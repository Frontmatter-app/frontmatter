/**
 * Creating a repository to write in together.
 *
 * A collaborative space *is* a repository — there is nothing else to create.
 * That is why this asks so little: a name, who owns it, and whether it is
 * private. Everything a shared document needs afterwards comes from the
 * repository itself, and the people are invited through the provider.
 *
 * The repository is created populated. An empty one has no default branch, so
 * there would be no ref to read, no branch to commit against, and nothing to
 * seed a room from — a state that lasts only until the first push but that
 * every screen downstream would have to carry a case for.
 */
import React, { useEffect, useState } from 'react';
import { DsButton, DsField, DsInput, DsSelect, DsModal, DsToggle } from '../design/components';
import { forgeFor } from './useForgeConnection';
import type { ForgeOrganization, Repo } from './types';
import './newRepo.css';

interface Props {
  open: boolean;
  onClose: () => void;
  /** Handed the created repository, so the caller can clone or open it. */
  onCreated: (repo: Repo) => void;
}

/**
 * Providers accept letters, digits, hyphens, underscores and dots.
 *
 * Checked here rather than left to the API because the failure is otherwise a
 * 422 with a validation message written for an API client, arriving after the
 * user has filled in the whole form.
 */
const VALID_NAME = /^[A-Za-z0-9._-]+$/;

export function NewRepoModal({ open, onClose, onCreated }: Props) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [owner, setOwner] = useState('');
  const [isPrivate, setIsPrivate] = useState(true);
  const [organizations, setOrganizations] = useState<ForgeOrganization[]>([]);
  const [ownLogin, setOwnLogin] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;

    setName('');
    setDescription('');
    setOwner('');
    setIsPrivate(true);
    setError(null);

    void (async () => {
      const forge = forgeFor('github');
      // Neither is fatal: without them the modal still creates a repository
      // under the signed-in account, which is the common case anyway.
      const [account, orgs] = await Promise.all([
        forge.getAccount().catch(() => null),
        forge.listOrganizations().catch(() => [] as ForgeOrganization[]),
      ]);
      if (cancelled) return;
      setOwnLogin(account?.login ?? null);
      setOrganizations(orgs);
    })();

    return () => {
      cancelled = true;
    };
  }, [open]);

  const trimmed = name.trim();
  const nameError =
    trimmed.length === 0 || VALID_NAME.test(trimmed)
      ? null
      : 'Use letters, digits, hyphens, underscores and dots only.';

  const submit = async () => {
    if (!trimmed || nameError) return;

    setIsCreating(true);
    setError(null);
    try {
      const repo = await forgeFor('github').createRepo({
        name: trimmed,
        description: description.trim() || null,
        private: isPrivate,
        owner: owner || null,
      });
      onCreated(repo);
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not create the repository.');
    } finally {
      setIsCreating(false);
    }
  };

  return (
    <DsModal
      open={open}
      onClose={onClose}
      title="New collaborative space"
      subtitle="A repository everyone you invite can write in together."
      footer={
        <>
          <DsButton variant="ghost" onClick={onClose} disabled={isCreating}>
            Cancel
          </DsButton>
          <DsButton
            variant="primary"
            onClick={() => void submit()}
            disabled={isCreating || !trimmed || nameError !== null}
          >
            {isCreating ? 'Creating…' : 'Create'}
          </DsButton>
        </>
      }
    >
      <div className="new-repo">
        <DsField label="Name" error={nameError ?? undefined}>
          {(fieldProps) => (
            <DsInput
              {...fieldProps}
              value={name}
              placeholder="handbook"
              disabled={isCreating}
              autoFocus
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  void submit();
                }
              }}
            />
          )}
        </DsField>

        {organizations.length > 0 && (
          <DsField
            label="Owner"
            hint="A repository cannot be moved later without breaking every clone."
          >
            {(fieldProps) => (
              <DsSelect
                {...fieldProps}
                value={owner}
                disabled={isCreating}
                onChange={(event) => setOwner(event.target.value)}
              >
                <option value="">{ownLogin ?? 'My account'}</option>
                {organizations.map((organization) => (
                  <option key={organization.login} value={organization.login}>
                    {organization.login}
                  </option>
                ))}
              </DsSelect>
            )}
          </DsField>
        )}

        <DsField label="Description" hint="Optional.">
          {(fieldProps) => (
            <DsInput
              {...fieldProps}
              value={description}
              placeholder="What this space is for"
              disabled={isCreating}
              onChange={(event) => setDescription(event.target.value)}
            />
          )}
        </DsField>

        <div className="new-repo__toggle">
          <DsToggle
            checked={isPrivate}
            onChange={setIsPrivate}
            disabled={isCreating}
            label="Private repository"
          />
          <div>
            <p className="new-repo__toggle-label">Private</p>
            <p className="new-repo__toggle-hint">
              Only you and the people you invite can see it. Default, because a space made for a
              few named people is rarely meant for everyone.
            </p>
          </div>
        </div>

        {error && <p className="new-repo__error">{error}</p>}
      </div>
    </DsModal>
  );
}
