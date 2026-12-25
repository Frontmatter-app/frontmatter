import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FileText, Folder } from 'lucide-react';
import { getFileIcon } from './fileIcons';

interface InlineNodeInputProps {
  kind: 'file' | 'folder';
  level: number;
  initialValue?: string;
  placeholder?: string;
  onCommit: (name: string) => void | Promise<void>;
  onCancel: () => void;
}

/**
 * Inline text input used inside the explorer tree for creating or renaming
 * files and folders without popping a modal dialog.
 */
export function InlineNodeInput({
  kind,
  level,
  initialValue = '',
  placeholder,
  onCommit,
  onCancel,
}: InlineNodeInputProps) {
  const { t } = useTranslation();
  const [value, setValue] = useState(initialValue);
  const inputRef = useRef<HTMLInputElement>(null);
  const committedRef = useRef(false);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    if (initialValue && kind === 'file') {
      const dot = initialValue.lastIndexOf('.');
      if (dot > 0) {
        input.setSelectionRange(0, dot);
        return;
      }
    }
    input.select();
  }, [initialValue, kind]);

  const handleCommit = () => {
    if (committedRef.current) return;
    const trimmed = value.trim();
    if (trimmed) {
      committedRef.current = true;
      void onCommit(trimmed);
    } else {
      onCancel();
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      handleCommit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      committedRef.current = true;
      onCancel();
    }
  };

  const icon = kind === 'folder'
    ? <Folder className="w-4 h-4 theme-text-warning theme-fill-warning-soft flex-shrink-0" />
    : (value.trim() ? getFileIcon(value.trim()) : <FileText className="w-4 h-4 flex-shrink-0 theme-text-meta" />);

  return (
    <div
      style={{ paddingLeft: `${level * 10 + 6}px` }}
      className="flex items-center gap-2 py-1 px-2 rounded-md theme-bg-subtle ring-1 theme-ring-focus my-0.5 transition"
    >
      <div className="w-3.5 h-3.5 flex-shrink-0" />
      <div className="relative flex-shrink-0">{icon}</div>
      <input
        ref={inputRef}
        type="text"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={handleKeyDown}
        onBlur={handleCommit}
        placeholder={placeholder ?? (kind === 'folder' ? t('explorer.folderNamePlaceholder') : t('explorer.fileNamePlaceholder'))}
        className="flex-1 min-w-0 bg-transparent text-xs theme-text outline-none border-none p-0 m-0 font-medium theme-placeholder"
      />
    </div>
  );
}

export function InlineFolderInput(props: Omit<InlineNodeInputProps, 'kind'>) {
  return <InlineNodeInput {...props} kind="folder" />;
}
