import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import './promptDialog.css';

interface PromptState {
  title: string;
  description: string;
  defaultValue?: string;
  confirmLabel?: string;
  resolve: (value: string | null) => void;
}

type PlatformOS = 'mac' | 'windows' | 'linux';

function detectPlatform(): PlatformOS {
  if (typeof navigator === 'undefined') return 'mac';
  const ua = `${navigator.platform} ${navigator.userAgent}`.toLowerCase();
  if (ua.includes('mac') || ua.includes('iphone') || ua.includes('ipad')) return 'mac';
  if (ua.includes('win')) return 'windows';
  return 'linux';
}

const PLATFORM = detectPlatform();

let setPromptState: ((state: PromptState | null) => void) | null = null;

/**
 * Asks the user for a single line of text.
 *
 * Resolves to `null` when cancelled — and also when no dialog is mounted, so a
 * caller cannot hang or throw.
 */
export function showNativePrompt(
  title: string,
  description: string,
  defaultValue?: string,
  confirmLabel?: string,
): Promise<string | null> {
  if (!setPromptState) {
    console.error('[prompt] no PromptDialog is mounted; resolving as cancelled');
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    setPromptState?.({ title, description, defaultValue, confirmLabel, resolve });
  });
}

export function PromptDialog() {
  const { t } = useTranslation();
  const [state, setState] = useState<PromptState | null>(null);
  const [value, setValue] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const messageId = useId();

  useEffect(() => {
    setPromptState = setState;
    return () => {
      setPromptState = null;
    };
  }, []);

  const close = useCallback(
    (result: string | null) => {
      state?.resolve(result);
      setState(null);
    },
    [state],
  );

  const submit = useCallback(() => close(value.trim() || null), [close, value]);

  useEffect(() => {
    if (!state) return;
    restoreFocusRef.current = document.activeElement as HTMLElement | null;
    setValue(state.defaultValue ?? '');

    const frame = requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close(null);
        return;
      }
      if (event.key !== 'Tab' || !panelRef.current) return;

      const focusable = panelRef.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled])',
      );
      if (focusable.length === 0) return;

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('keydown', onKeyDown);
      restoreFocusRef.current?.focus?.();
    };
  }, [state, close]);

  if (!state) return null;

  return (
    <div
      className="fm-prompt-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close(null);
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={state.description ? messageId : undefined}
        data-os={PLATFORM}
        className="fm-prompt"
        tabIndex={-1}
      >
        <div className="fm-prompt__header">
          <div>
            <h2 id={titleId} className="fm-prompt__title">
              {state.title}
            </h2>
            {state.description && (
              <p id={messageId} className="fm-prompt__message">
                {state.description}
              </p>
            )}
          </div>
          {PLATFORM === 'windows' && (
            <button
              type="button"
              className="fm-prompt__close"
              aria-label={t('common.close')}
              onClick={() => close(null)}
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>

        <form
          className="fm-prompt__form"
          onSubmit={(event) => {
            event.preventDefault();
            if (value.trim()) submit();
          }}
        >
          <div className="fm-prompt__body">
            <input
              ref={inputRef}
              type="text"
              className="fm-prompt__input"
              aria-label={state.description || state.title}
              value={value}
              onChange={(event) => setValue(event.target.value)}
              autoComplete="off"
              spellCheck={false}
            />
          </div>

          <div className="fm-prompt__actions">
            <button
              type="button"
              className="fm-prompt__btn fm-prompt__btn--cancel"
              onClick={() => close(null)}
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              className="fm-prompt__btn fm-prompt__btn--primary"
              disabled={!value.trim()}
            >
              {state.confirmLabel ?? t('common.continue')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
