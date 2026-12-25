/**
 * Connect a git provider.
 *
 * Built from the design-system primitives rather than raw elements, so the
 * controls are actually controls — a previous version used bare `<button>`
 * tags, which render as plain text against this stylesheet and were easy to
 * miss entirely.
 *
 * The device code is the whole interface: it is shown large, monospaced and
 * selectable, because the user has to read it off one screen and type it into
 * another.
 */
import React from 'react';
import { useTranslation } from 'react-i18next';
import { DsButton } from '../design/components';
import { useForgeConnection } from './useForgeConnection';
import type { ForgeKind } from './types';
import './connectForge.css';

const LABELS: Record<ForgeKind, string> = {
  github: 'GitHub',
  gitlab: 'GitLab',
  gitea: 'Gitea',
};

export function ConnectForgePanel({ kind = 'github' as ForgeKind }) {
  const { t } = useTranslation();
  const { status, account, grant, error, secondsLeft, connect, cancel, disconnect } =
    useForgeConnection(kind);
  const label = LABELS[kind];

  if (status === 'checking') {
    return <p className="forge-panel__hint">{t('forge.connectPanel.checkingConnection')}</p>;
  }

  if (status === 'awaitingUser' && grant) {
    const minutes = secondsLeft !== null ? Math.floor(secondsLeft / 60) : 0;
    const seconds = secondsLeft !== null ? secondsLeft % 60 : 0;
    const timeStr = `${minutes}:${String(seconds).padStart(2, '0')}`;

    return (
      <div className="forge-panel">
        <h4 className="forge-panel__title">{t('forge.connectPanel.finishConnecting', { provider: label })}</h4>
        <p className="forge-panel__hint">
          {t('forge.connectPanel.enterCodePrefix')}{' '}
          <a href={grant.verificationUri} target="_blank" rel="noreferrer">
            {grant.verificationUri.replace(/^https?:\/\//, '')}
          </a>
          {t('forge.connectPanel.enterCodeSuffix')}
        </p>

        <output className="forge-panel__code" aria-live="polite">
          {grant.userCode}
        </output>

        <p className="forge-panel__hint">
          {secondsLeft !== null && secondsLeft > 0
            ? t('forge.connectPanel.waitingExpires', { time: timeStr })
            : t('forge.connectPanel.waiting')}
        </p>

        <div className="forge-panel__actions">
          <DsButton variant="ghost" size="sm" onClick={cancel}>
            {t('common.cancel')}
          </DsButton>
        </div>
      </div>
    );
  }

  if (status === 'connected' && account) {
    return (
      <div className="forge-panel">
        <h4 className="forge-panel__title">{label}</h4>

        <div className="forge-panel__account">
          {account.avatarUrl && (
            <img className="forge-panel__avatar" src={account.avatarUrl} alt="" />
          )}
          <div className="forge-panel__identity">
            <span className="forge-panel__name">{account.name || account.login}</span>
            <span className="forge-panel__login">@{account.login}</span>
          </div>
        </div>

        <span className="forge-panel__status">
          <span className="forge-panel__dot" aria-hidden="true" />
          {t('forge.connectPanel.connected')}
        </span>

        <div className="forge-panel__actions">
          <DsButton variant="danger" size="sm" onClick={() => void disconnect()}>
            {t('forge.connectPanel.disconnect')}
          </DsButton>
        </div>
      </div>
    );
  }

  return (
    <div className="forge-panel">
      <h4 className="forge-panel__title">{label}</h4>
      {error && <p className="forge-panel__error">{error}</p>}
      <p className="forge-panel__hint">
        {t('forge.connectPanel.connectHint', { provider: label })}
      </p>
      <div className="forge-panel__actions">
        <DsButton variant="primary" size="sm" onClick={() => void connect()} disabled={status === 'connecting'}>
          {status === 'connecting' ? t('forge.connectPanel.starting') : t('forge.connectPanel.connectProvider', { provider: label })}
        </DsButton>
      </div>
    </div>
  );
}
