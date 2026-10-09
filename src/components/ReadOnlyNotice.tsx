/**
 * Why this document will not accept typing.
 */
import React from 'react';
import { Lock } from 'lucide-react';
import './readOnlyNotice.css';

export type ReadOnlyReason = 'permissions';

const MESSAGES: Record<ReadOnlyReason, string> = {
  permissions: "Read-only — your group doesn't have write access to this document.",
};

export function readOnlyReasonFor(input: {
  canWrite: boolean;
  roomAccess?: unknown;
}): ReadOnlyReason | null {
  if (!input.canWrite) return 'permissions';
  return null;
}

export function ReadOnlyNotice({ reason }: { reason: ReadOnlyReason | null }) {
  if (!reason) return null;

  return (
    <div className="read-only-notice" role="status">
      <Lock className="read-only-notice__icon" aria-hidden />
      <span>{MESSAGES[reason]}</span>
    </div>
  );
}
