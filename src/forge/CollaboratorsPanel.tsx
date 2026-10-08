/**
 * Who is on this document, and — if you administer it — who else could be.
 *
 * The repository's collaborator list *is* the roster. There is no membership
 * anywhere else to keep in step with it, and no invitation of ours to track:
 * inviting somebody asks the provider to send its own invitation, and accepting
 * it makes them a collaborator of the repository. That is the whole model.
 *
 * Three states, in the order somebody actually wants them: who is **editing
 * now**, who **has access**, who has been **invited**. Every failure gets its
 * own sentence — particularly the organisation-SSO one, which is the difference
 * between "forbidden" and a link that fixes it in two clicks.
 */
import React, { useState } from 'react';
import { DsButton, DsField, DsInput, DsMenu, DsMenuItem, DsSelect } from '../design/components';
import { invoke } from '../filesystem/tauriCommands';
import { useRoomStore } from '../collab/roomStore';
import { UNBOUND_MESSAGES } from './documentBinding';
import { removalBlocker, type RosterEntry, type RosterState } from './roster';
import { useCollaborators } from './useCollaborators';
import {
  ForgeRateLimitError,
  ForgeSsoError,
  ForgeUserNotFoundError,
  type ForgeUser,
  type RepoPermission,
} from './types';
import './collaborators.css';

interface Props {
  workspacePath: string | null;
  documentId: string | null;
  filePath: string | null | undefined;
  /** False while the panel is collapsed, so nothing is fetched unseen. */
  active: boolean;
}

const SECTION_TITLES: Record<RosterState, string> = {
  editing: 'Editing now',
  access: 'Has access',
  invited: 'Invited',
};

const PERMISSION_LABELS: Record<RepoPermission, string> = {
  read: 'Can read',
  write: 'Can edit',
  admin: 'Administers',
};

/** What went wrong, in a sentence, plus anything the person can do about it. */
interface Notice {
  tone: 'info' | 'error';
  text: string;
  action?: { label: string; url: string };
}

export function CollaboratorsPanel({ workspacePath, documentId, filePath, active }: Props) {
  const { readiness, binding, repo, roster, canManage, error, invite, remove, searchUsers } =
    useCollaborators({ workspacePath, documentId, filePath, active });

  const [query, setQuery] = useState('');
  const [permission, setPermission] = useState<RepoPermission>('write');
  const [suggestions, setSuggestions] = useState<ForgeUser[]>([]);
  const [isInviting, setIsInviting] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

  // Whether the server confirmed anybody's access or took every claim on
  // trust. Said plainly, because the badges below mean different things in the
  // two cases: with no verifier, "access unverified" is the normal state of a
  // peer the roster has not caught up with, and not evidence of anything.
  const isUnverifiedRoom = useRoomStore(
    (state) => documentId != null && state.rooms[documentId]?.verification === 'unverified',
  );

  // A document with no file, or a folder that is not a repository, is already
  // explained by the rest of the panel. Nothing to add.
  if (
    binding?.status === 'unbound' &&
    (binding.reason === 'no-file' || binding.reason === 'no-repository')
  ) {
    return null;
  }

  const runSearch = async (value: string) => {
    setQuery(value);
    const trimmed = value.trim();
    if (trimmed.length < 2) {
      setSuggestions([]);
      return;
    }
    const found = await searchUsers(trimmed, { limit: 6 });
    // Discard a result that arrived after the field moved on.
    setQuery((current) => {
      if (current.trim() === trimmed) setSuggestions(found);
      return current;
    });
  };

  const submitInvite = async () => {
    const login = query.trim().replace(/^@/, '');
    if (!login) return;

    setIsInviting(true);
    setNotice(null);
    try {
      const outcome = await invite(login, permission);
      setQuery('');
      setSuggestions([]);
      setNotice(
        outcome.status === 'invited'
          ? { tone: 'info', text: `Invited ${login}. They appear here once they accept.` }
          : { tone: 'info', text: `${login} can already reach this repository.` },
      );
    } catch (cause) {
      setNotice(describeInviteFailure(cause, login));
    } finally {
      setIsInviting(false);
    }
  };

  const submitRemoval = async (entry: RosterEntry) => {
    setBusyKey(entry.key);
    setNotice(null);
    try {
      await remove(entry);
      setNotice({
        tone: 'info',
        text:
          entry.state === 'invited'
            ? `Withdrew the invitation to ${entry.displayName}.`
            : `Removed ${entry.displayName}. They lose the live session within seconds.`,
      });
    } catch (cause) {
      setNotice({
        tone: 'error',
        text: cause instanceof Error ? cause.message : 'Could not change that.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const sections = (Object.keys(SECTION_TITLES) as RosterState[])
    .map((state) => ({ state, entries: roster.filter((entry) => entry.state === state) }))
    .filter((section) => section.entries.length > 0);

  return (
    <section className="collaborators">
      <h4 className="collaborators__title">People</h4>

      {readiness === 'resolving' && <p className="collaborators__hint">Checking the repository…</p>}

      {readiness === 'disconnected' && (
        <p className="collaborators__hint">
          Connect a git provider under Settings → Version Control to see who else is here.
        </p>
      )}

      {readiness === 'unsupported-provider' && (
        <p className="collaborators__hint">
          {binding?.status === 'bound' ? binding.forge.kind : 'This provider'} cannot manage
          collaborators yet. GitHub is the only provider with an adapter so far.
        </p>
      )}

      {readiness === 'unbound' && binding?.status === 'unbound' && (
        <p className="collaborators__hint">{UNBOUND_MESSAGES[binding.reason]}</p>
      )}

      {readiness === 'failed' && (
        <p className="collaborators__hint collaborators__hint--error">
          {error ?? 'Could not read the collaborators.'}
        </p>
      )}

      {readiness === 'ready' && repo && (
        <>
          <p className="collaborators__repo" title={repo.fullName}>
            {repo.fullName}
          </p>

          {isUnverifiedRoom && (
            <p className="collaborators__hint">
              This server cannot check access against {repo.fullName}, so it trusts what each
              person's app reports. Everyone here is who they say they are, unverified.
            </p>
          )}

          {sections.length === 0 ? (
            <p className="collaborators__hint">Nobody else has access to this repository yet.</p>
          ) : (
            sections.map((section) => (
              <div key={section.state} className="collaborators__group">
                <h5 className="collaborators__group-title">{SECTION_TITLES[section.state]}</h5>
                <ul className="collaborators__list">
                  {section.entries.map((entry) => (
                    <PersonRow
                      key={entry.key}
                      entry={entry}
                      roster={roster}
                      canManage={canManage}
                      busy={busyKey === entry.key}
                      onRemove={() => void submitRemoval(entry)}
                    />
                  ))}
                </ul>
              </div>
            ))
          )}

          {canManage ? (
            <div className="collaborators__invite">
              <DsField
                label="Invite by username"
                hint="They receive an invitation from GitHub and appear here once they accept."
              >
                {(fieldProps) => (
                  <DsInput
                    {...fieldProps}
                    value={query}
                    placeholder="username"
                    disabled={isInviting}
                    autoComplete="off"
                    onChange={(event) => void runSearch(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        void submitInvite();
                      }
                      if (event.key === 'Escape') setSuggestions([]);
                    }}
                  />
                )}
              </DsField>

              {suggestions.length > 0 && (
                <DsMenu className="collaborators__suggestions">
                  {suggestions.map((user) => (
                    <DsMenuItem
                      key={user.id}
                      onClick={() => {
                        setQuery(user.login);
                        setSuggestions([]);
                      }}
                    >
                      {user.login}
                      {user.name && <span className="collaborators__meta"> · {user.name}</span>}
                    </DsMenuItem>
                  ))}
                </DsMenu>
              )}

              <div className="collaborators__invite-row">
                <DsSelect
                  aria-label="Permission for the invitation"
                  value={permission}
                  disabled={isInviting}
                  onChange={(event) => setPermission(event.target.value as RepoPermission)}
                >
                  <option value="read">Can read</option>
                  <option value="write">Can edit</option>
                  <option value="admin">Administers</option>
                </DsSelect>
                <DsButton
                  size="sm"
                  variant="primary"
                  disabled={isInviting || query.trim().length === 0}
                  onClick={() => void submitInvite()}
                >
                  {isInviting ? 'Inviting…' : 'Invite'}
                </DsButton>
              </div>
            </div>
          ) : (
            // Said rather than left blank: an empty space where the invite
            // field would be reads as a bug, not as an answer.
            <p className="collaborators__hint">
              Only an administrator of {repo.fullName} can invite or remove people.
            </p>
          )}

          {notice && (
            <div
              className={`collaborators__notice ${
                notice.tone === 'error' ? 'collaborators__notice--error' : ''
              }`.trim()}
            >
              <p onClick={() => setNotice(null)}>{notice.text}</p>
              {notice.action && (
                <DsButton
                  size="sm"
                  variant="ghost"
                  onClick={() => void invoke('open_browser_url', { url: notice.action!.url })}
                >
                  {notice.action.label}
                </DsButton>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}

function PersonRow({
  entry,
  roster,
  canManage,
  busy,
  onRemove,
}: {
  entry: RosterEntry;
  roster: RosterEntry[];
  canManage: boolean;
  busy: boolean;
  onRemove: () => void;
}) {
  const blocker = removalBlocker(entry, roster);

  return (
    <li className="collaborators__person">
      <span
        className="collaborators__dot"
        style={entry.color ? { background: entry.color } : undefined}
        aria-hidden="true"
      />

      <span className="collaborators__name">
        {entry.displayName}
        {entry.isSelf && <span className="collaborators__meta"> (you)</span>}
      </span>

      {entry.unverified ? (
        // The visible symptom of a claim the server has not confirmed. Shown
        // rather than hidden: a peer in the room who is not on the repository's
        // list is either an acceptance we have not read yet or somebody who
        // should not be here, and only a person can tell which.
        <span
          className="collaborators__badge collaborators__badge--warn"
          title="In the room, but not on this repository's collaborator list."
        >
          Access unverified
        </span>
      ) : (
        entry.permission && (
          <span className="collaborators__badge">{PERMISSION_LABELS[entry.permission]}</span>
        )
      )}

      {canManage && !entry.unverified && (
        <DsButton
          size="sm"
          variant="ghost"
          disabled={busy || blocker !== null}
          title={blocker ?? undefined}
          onClick={onRemove}
        >
          {busy ? '…' : entry.state === 'invited' ? 'Withdraw' : 'Remove'}
        </DsButton>
      )}
    </li>
  );
}

/**
 * Turns a failed invitation into something the person can act on.
 *
 * The SSO case is the one that earns its own branch: it arrives as a 403, which
 * every other path reports as "forbidden", and the true answer is a link that
 * resolves it without involving an administrator at all.
 */
function describeInviteFailure(cause: unknown, login: string): Notice {
  if (cause instanceof ForgeUserNotFoundError) {
    return { tone: 'error', text: `There is no GitHub account called "${login}". Check the spelling.` };
  }

  if (cause instanceof ForgeSsoError) {
    return {
      tone: 'error',
      text: cause.organization
        ? `${cause.organization} requires single sign-on, and this connection has not been authorised for it.`
        : 'That organisation requires single sign-on, which this connection has not been authorised for.',
      action: cause.authorizeUrl ? { label: 'Authorise', url: cause.authorizeUrl } : undefined,
    };
  }

  if (cause instanceof ForgeRateLimitError) {
    return { tone: 'error', text: cause.message };
  }

  return {
    tone: 'error',
    text: cause instanceof Error ? cause.message : `Could not invite ${login}.`,
  };
}
