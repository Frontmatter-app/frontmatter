import React from 'react';
import { useTranslation } from 'react-i18next';
import { FolderOpen, GitBranch, FilePlus } from 'lucide-react';
import { DsButton } from '../design/components';

interface WelcomeScreenProps {
  onOpenFolder: () => void;
  onClone: () => void;
  onNewSpace: () => void;
}

export function WelcomeScreen({ onOpenFolder, onClone, onNewSpace }: WelcomeScreenProps) {
  const { t } = useTranslation();
  return (
    <div className="flex-1 flex items-center justify-center bg-[var(--editor-bg-color)] text-[var(--editor-text-color)]">
      <div className="max-w-md w-full px-8 py-10 flex flex-col gap-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t('common.appName')}</h1>
          <p className="mt-2 text-sm opacity-70 leading-relaxed">
            {t('welcome.description')}
          </p>
        </div>
        <div className="flex flex-col gap-2">
          <DsButton variant="primary" onClick={onOpenFolder}>
            <FolderOpen className="w-4 h-4" />
            {t('welcome.openFolder')}
          </DsButton>
          <DsButton onClick={onClone}>
            <GitBranch className="w-4 h-4" />
            {t('welcome.cloneFromGitHub')}
          </DsButton>
          <DsButton variant="ghost" onClick={onNewSpace}>
            <FilePlus className="w-4 h-4" />
            {t('welcome.newSpace')}
          </DsButton>
        </div>
      </div>
    </div>
  );
}
