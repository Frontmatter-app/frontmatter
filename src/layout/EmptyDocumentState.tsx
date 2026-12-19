import React from 'react';
import { DsButton } from '../design/components';

interface EmptyDocumentStateProps {
  hasDocuments: boolean;
  onCreate: () => void;
  onOpenRecent: () => void;
}

export function EmptyDocumentState({ hasDocuments, onCreate, onOpenRecent }: EmptyDocumentStateProps) {
  return (
    <div className="flex flex-col items-center justify-center w-full h-full gap-3 text-[var(--editor-text-color)]">
      <p className="text-sm opacity-70">
        {hasDocuments ? 'No document open.' : 'This folder has no documents yet.'}
      </p>
      <div className="flex gap-2">
        {hasDocuments && (
          <DsButton size="sm" onClick={onOpenRecent}>Open last document</DsButton>
        )}
        <DsButton size="sm" variant="primary" onClick={onCreate}>New document</DsButton>
      </div>
    </div>
  );
}
