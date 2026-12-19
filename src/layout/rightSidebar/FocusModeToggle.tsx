import React from "react";
import { Check } from "lucide-react";

interface FocusModeToggleProps {
  focusMode: boolean;
  focusSessionWords: number;
  wordCount: number;
  onToggle: () => void;
}

export function FocusModeToggle({ focusMode, focusSessionWords, wordCount, onToggle }: FocusModeToggleProps) {
  return (
    <div
      style={{
        position: 'absolute',
        bottom: 20,
        left: 0,
        right: 0,
        padding: '0 16px',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'flex-end',
        gap: 6,
        zIndex: 10,
        fontFamily: 'var(--ds-font)',
      }}
    >
      <button
        onClick={onToggle}
        title={focusMode ? "Exit focus mode (Esc or ⌘⇧F)" : "Enter focus mode (⌘⇧F)"}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          background: 'none',
          border: 0,
          cursor: 'pointer',
          padding: 0,
          userSelect: 'none',
        }}
      >
        <span
          style={{
            fontSize: 'var(--ds-text-xs, 11px)',
            color: 'var(--ds-fg-meta)',
            fontWeight: 500,
            letterSpacing: 'var(--ds-tracking-label, 0.01em)',
          }}
        >
          focus mode
        </span>
        <span
          style={{
            width: 20,
            height: 20,
            borderRadius: 'var(--ds-radius-pill, 9999px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: focusMode ? 'var(--ds-success, #4a6b3a)' : 'var(--ds-surface-warm, #e8e6dc)',
            border: '1px solid var(--ds-border)',
            transition: 'background-color 0.2s ease, border-color 0.2s ease',
          }}
        >
          <Check
            style={{
              width: 12,
              height: 12,
              color: focusMode ? 'var(--ds-primary-contrast, #faf9f5)' : 'transparent',
              transition: 'color 0.2s ease',
            }}
          />
        </span>
      </button>

      {(focusMode || focusSessionWords > 0) && (
        <div style={{ fontSize: 'var(--ds-text-xs, 11px)', color: 'var(--ds-fg-meta)', fontWeight: 500 }}>
          {focusSessionWords.toLocaleString()} words in focus
        </div>
      )}

      <div style={{ fontSize: 'var(--ds-text-xs, 11px)', color: 'var(--ds-fg-meta)', fontWeight: 500 }}>
        {wordCount.toLocaleString()} words total
      </div>
    </div>
  );
}
