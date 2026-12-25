/**
 * Committing the open document to its repository.
 *
 * Sits alongside the staging controls, which are a different thing wearing
 * similar words: those run the `git` binary over the folder on disk, this
 * writes the live document through the provider's API against the revision it
 * was last known equal to. The two can disagree — a collaborator's edit reaches
 * this document without ever touching the working tree — so this section says
 * which file, on which branch, of which repository it is about to write, rather
 * than leaving the user to infer it from the panel above.
 *
 * Every reason a document cannot be committed gets its own sentence. "Commit"
 * quietly missing, or present and inert, is the outcome worth avoiding.
 */
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type * as Y from 'yjs';
import { DsButton, DsTextarea } from '../design/components';
import { automaticCommitMessage } from './commitPolicy';
import { UNBOUND_MESSAGES } from './documentBinding';
import { useDocumentCommit } from './useDocumentCommit';
import './commitDocument.css';

interface Props {
  workspacePath: string | null;
  documentId: string | null;
  filePath: string | null | undefined;
  ydoc: Y.Doc | null;
  /** False while the panel is collapsed, so nothing is polled unseen. */
  active: boolean;
}

export function CommitDocumentSection({ workspacePath, documentId, filePath, ydoc, active }: Props) {
  const { t } = useTranslation();
  const {
    readiness, binding, hasChanges, isCommitting, lastOutcome,
    commit, dismissOutcome, refresh, refreshChanges,
  } = useDocumentCommit({ workspacePath, documentId, filePath, ydoc, active });
  const [message, setMessage] = useState('');

  const target = binding?.status === 'bound' ? binding.target : null;
  // An empty box commits under the same name an automatic flush would use, so
  // the button never refuses to work over a message nobody wanted to write.
  const fallbackMessage = target ? automaticCommitMessage(target.path, 'empty') : '';

  // Nothing to say: a document with no file of its own, or a folder that is not
  // a repository, is already explained by the rest of the panel.
  if (
    binding?.status === 'unbound' &&
    (binding.reason === 'no-file' || binding.reason === 'no-repository')
  ) {
    return null;
  }

  const submit = async () => {
    await commit(message.trim() || fallbackMessage);
    setMessage('');
  };

  return (
    <section className="commit-doc">
      <h4 className="commit-doc__title">{t('forge.commitSection.title')}</h4>

      {readiness === 'resolving' && <p className="commit-doc__hint">{t('forge.commitSection.checkingRepository')}</p>}

      {readiness === 'disconnected' && (
        <p className="commit-doc__hint">
          {t('forge.commitSection.disconnected')}
        </p>
      )}

      {readiness === 'unsupported-provider' && (
        <p className="commit-doc__hint">
          {t('forge.commitSection.unsupportedProvider', {
            provider: binding?.status === 'bound' ? binding.forge.kind : t('forge.commitSection.thisProvider'),
          })}
        </p>
      )}

      {readiness === 'unbound' && binding?.status === 'unbound' && (
        <p className="commit-doc__hint">{t(`forge.commitSection.unbound.${binding.reason}`)}</p>
      )}

      {readiness === 'binding-failed' && (
        <div className="commit-doc__row">
          <p className="commit-doc__hint">
            {t('forge.commitSection.bindingFailed')}
          </p>
          <DsButton size="sm" variant="ghost" onClick={refresh}>
            {t('common.retry')}
          </DsButton>
        </div>
      )}

      {readiness === 'ready' && target && (
        <>
          <p className="commit-doc__target">
            <span className="commit-doc__repo">{target.repo}</span>
            <span className="commit-doc__separator">{t('forge.commitSection.onBranchSeparator')}</span>
            <span className="commit-doc__branch">{target.branch}</span>
          </p>
          <p className="commit-doc__path" title={target.path}>
            {target.path}
          </p>

          <p className="commit-doc__hint">
            {hasChanges
              ? t('forge.commitSection.differsFromCommitted')
              : t('forge.commitSection.upToDate')}
          </p>

          <DsTextarea
            className="commit-doc__message"
            rows={2}
            value={message}
            placeholder={fallbackMessage}
            disabled={isCommitting}
            onChange={(event) => setMessage(event.target.value)}
            // The change check is polled, so someone who types and reaches
            // straight for Commit would otherwise find it disabled for another
            // second. Touching the message box is the moment to be certain.
            onFocus={refreshChanges}
            aria-label={t('forge.commitSection.commitMessageAria')}
          />

          <DsButton
            size="sm"
            variant="primary"
            disabled={isCommitting || !hasChanges}
            onClick={submit}
          >
            {isCommitting ? t('forge.commitSection.committing') : t('forge.commitSection.commit')}
          </DsButton>
        </>
      )}

      {lastOutcome && <CommitOutcomeNotice outcome={lastOutcome} onDismiss={dismissOutcome} />}
    </section>
  );
}

function CommitOutcomeNotice({
  outcome,
  onDismiss,
}: {
  outcome: NonNullable<ReturnType<typeof useDocumentCommit>['lastOutcome']>;
  onDismiss: () => void;
}) {
  const { t } = useTranslation();
  if (outcome.status === 'unchanged') {
    return (
      <p className="commit-doc__notice" onClick={onDismiss}>
        {t('forge.commitSection.nothingToCommit')}
      </p>
    );
  }

  if (outcome.status === 'failed') {
    return (
      <p className="commit-doc__notice commit-doc__notice--error" onClick={onDismiss}>
        {outcome.error.message}
      </p>
    );
  }

  const shortSha = outcome.commit.sha.slice(0, 7);

  return (
    <div className="commit-doc__notice commit-doc__notice--success">
      <p>
        {t('forge.commitSection.committedAs')}{' '}
        <a href={outcome.commit.url} target="_blank" rel="noreferrer">
          {shortSha}
        </a>
        {outcome.status === 'reconciled' && t('forge.commitSection.afterMerging')}.
      </p>
      {outcome.status === 'reconciled' && outcome.rejected.length > 0 && (
        <p className="commit-doc__notice--warning">
          {outcome.rejected.length === 1
            ? t('forge.commitSection.rejectedOne')
            : t('forge.commitSection.rejectedMany', { count: outcome.rejected.length })}
        </p>
      )}
    </div>
  );
}
