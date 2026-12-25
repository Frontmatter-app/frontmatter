import React from 'react';
import { useTranslation } from 'react-i18next';
import { DsButton } from '../design/components';

interface EmptyDocumentStateProps {
  hasDocuments: boolean;
  onCreate: () => void;
  onOpenRecent: () => void;
}

export function EmptyDocumentState({ hasDocuments, onCreate, onOpenRecent }: EmptyDocumentStateProps) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col items-center justify-center w-full h-full gap-3 text-[var(--editor-text-color)]">
      <p className="text-sm opacity-70">
        {hasDocuments ? t('emptyState.noDocumentOpen') : t('emptyState.noDocumentsYet')}
      </p>
      <div className="flex gap-2">
        {hasDocuments && (
          <DsButton size="sm" onClick={onOpenRecent}>{t('emptyState.openLastDocument')}</DsButton>
        )}
        <DsButton size="sm" variant="primary" onClick={onCreate}>{t('emptyState.newDocument')}</DsButton>
      </div>
    </div>
  );
}
