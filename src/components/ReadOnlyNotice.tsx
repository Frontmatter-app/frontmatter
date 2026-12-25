/**
 * Why this document will not accept typing.
 */
import React from 'react';
import { useTranslation } from 'react-i18next';
import { Lock } from 'lucide-react';
import './readOnlyNotice.css';

export type ReadOnlyReason = 'permissions';

export function readOnlyReasonFor(input: {
  canWrite: boolean;
  roomAccess?: unknown;
}): ReadOnlyReason | null {
  if (!input.canWrite) return 'permissions';
  return null;
}

export function ReadOnlyNotice({ reason }: { reason: ReadOnlyReason | null }) {
  const { t } = useTranslation();
  if (!reason) return null;

  return (
    <div className="read-only-notice" role="status">
      <Lock className="read-only-notice__icon" aria-hidden />
      <span>{t(`readOnly.${reason}`)}</span>
    </div>
  );
}
