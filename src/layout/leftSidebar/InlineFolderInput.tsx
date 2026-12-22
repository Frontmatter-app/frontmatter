import React, { useEffect, useRef, useState } from 'react';
import { Folder } from 'lucide-react';

interface InlineFolderInputProps {
  level: number;
  onCommit: (name: string) => void | Promise<void>;
  onCancel: () => void;
}

export function InlineFolderInput({ level, onCommit, onCancel }: InlineFolderInputProps) {
  const [value, setValue] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const committedRef = useRef(false);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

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

  const handleBlur = () => {
    handleCommit();
  };

  return (
    <div
      style={{ paddingLeft: `${level * 10 + 6}px` }}
      className="flex items-center gap-2 py-1 px-2 rounded-md theme-bg-subtle ring-1 theme-ring-focus my-0.5 transition"
    >
      <div className="w-3.5 h-3.5 flex-shrink-0" />
      <Folder className="w-4 h-4 theme-text-warning theme-fill-warning-soft flex-shrink-0" />
      <input
        ref={inputRef}
        type="text"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={handleKeyDown}
        onBlur={handleBlur}
        placeholder="Folder name"
        className="flex-1 min-w-0 bg-transparent text-xs theme-text outline-none border-none p-0 m-0 font-medium theme-placeholder"
      />
    </div>
  );
}
