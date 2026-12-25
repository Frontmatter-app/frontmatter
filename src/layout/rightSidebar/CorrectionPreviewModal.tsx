import React, { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Wand2, X } from "lucide-react";
import { correctionEdits, type CorrectionEdit } from "../../review/correctDocument";
import { reviewActionClass } from "./reviewCards";

interface CorrectionPreviewModalProps {
  open: boolean;
  source: string;
  defaultSmartPunctuation: boolean;
  defaultTrackChanges: boolean;
  ignoredWords: ReadonlySet<string>;
  language?: string;
  onClose: () => void;
  onApply: (edits: CorrectionEdit[], options: { trackChanges: boolean }) => void;
}

const RULE_LABEL_KEYS: Record<string, 'correctionPreview.rules.typo' | 'correctionPreview.rules.capitalize' | 'correctionPreview.rules.pronounI' | 'correctionPreview.rules.doubleSpace' | 'correctionPreview.rules.ellipsis' | 'correctionPreview.rules.emDash' | 'correctionPreview.rules.enDash' | 'correctionPreview.rules.doubleQuote' | 'correctionPreview.rules.singleQuote'> = {
  typo: "correctionPreview.rules.typo",
  capitalize: "correctionPreview.rules.capitalize",
  "pronoun-i": "correctionPreview.rules.pronounI",
  "double-space": "correctionPreview.rules.doubleSpace",
  ellipsis: "correctionPreview.rules.ellipsis",
  "em-dash": "correctionPreview.rules.emDash",
  "en-dash": "correctionPreview.rules.enDash",
  "double-quote": "correctionPreview.rules.doubleQuote",
  "single-quote": "correctionPreview.rules.singleQuote",
};

function contextSnippet(source: string, from: number, to: number): { before: string; after: string } {
  const beforeStart = Math.max(0, from - 18);
  const afterEnd = Math.min(source.length, to + 18);
  const before = (beforeStart > 0 ? "…" : "") + source.slice(beforeStart, from).replace(/\n/g, " ");
  const after = source.slice(to, afterEnd).replace(/\n/g, " ") + (afterEnd < source.length ? "…" : "");
  return { before, after };
}

export function CorrectionPreviewModal({
  open,
  source,
  defaultSmartPunctuation,
  defaultTrackChanges,
  ignoredWords,
  language,
  onClose,
  onApply,
}: CorrectionPreviewModalProps) {
  const { t } = useTranslation();
  const [includeSmartPunct, setIncludeSmartPunct] = useState(defaultSmartPunctuation);
  const [trackAsSuggestions, setTrackAsSuggestions] = useState(defaultTrackChanges);
  const [excluded, setExcluded] = useState<Set<number>>(new Set());

  useEffect(() => {
    if (!open) return;
    setIncludeSmartPunct(defaultSmartPunctuation);
    setTrackAsSuggestions(defaultTrackChanges);
    setExcluded(new Set());
  }, [open, defaultSmartPunctuation, defaultTrackChanges]);

  const edits = useMemo(() => {
    if (!open) return [];
    return correctionEdits(source, {
      corrections: true,
      smartPunctuation: includeSmartPunct,
      ignoredWords,
      language,
    });
  }, [open, source, includeSmartPunct, ignoredWords, language]);

  useEffect(() => {
    setExcluded(new Set());
  }, [includeSmartPunct]);

  if (!open) return null;

  const selectedEdits = edits.filter((_, idx) => !excluded.has(idx));

  const toggleIndex = (idx: number) => {
    setExcluded((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  const toggleAll = () => {
    if (selectedEdits.length === edits.length) {
      setExcluded(new Set(edits.map((_, idx) => idx)));
    } else {
      setExcluded(new Set());
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center theme-scrim p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg max-h-[80vh] flex flex-col rounded-xl border theme-border bg-[var(--editor-bg-color)] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b theme-border-soft">
          <div className="flex items-center gap-2">
            <Wand2 className="w-4 h-4 text-[var(--editor-text-color)] opacity-80" />
            <h3 className="text-sm font-semibold text-[var(--editor-text-color)]">
              {t('correctionPreview.title', { selected: selectedEdits.length, total: edits.length })}
            </h3>
          </div>
          <button
            type="button"
            title={t('common.close')}
            onClick={onClose}
            className="p-1 rounded theme-hover-bg-subtle text-[var(--editor-text-color)] opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-4 px-4 py-2.5 border-b theme-border-soft bg-[var(--editor-secondary-bg)] text-[11px] text-[var(--editor-text-color)]">
          <label className="flex items-center gap-1.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeSmartPunct}
              onChange={(e) => setIncludeSmartPunct(e.target.checked)}
              className="theme-accent-primary"
            />
            {t('correctionPreview.smartPunctuation')}
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={trackAsSuggestions}
              onChange={(e) => setTrackAsSuggestions(e.target.checked)}
              className="theme-accent-primary"
            />
            {t('correctionPreview.trackAsSuggestions')}
          </label>
          {edits.length > 0 && (
            <button
              type="button"
              onClick={toggleAll}
              className="ml-auto text-[10px] font-semibold opacity-75 hover:opacity-100 cursor-pointer"
            >
              {selectedEdits.length === edits.length ? t('correctionPreview.clearAll') : t('correctionPreview.selectAll')}
            </button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-3 flex flex-col gap-1.5">
          {edits.length === 0 ? (
            <div className="py-10 text-center text-xs theme-text-meta">
              {t('correctionPreview.noCorrectionsFound')}
            </div>
          ) : (
            edits.map((edit, idx) => {
              const checked = !excluded.has(idx);
              const { before, after } = contextSnippet(source, edit.from, edit.to);
              return (
                <label
                  key={`${edit.from}:${edit.to}:${edit.rule}`}
                  className="flex items-start gap-2.5 px-2.5 py-2 rounded-md border theme-border-soft bg-[var(--editor-secondary-bg)] theme-hover-border cursor-pointer text-[11px] text-[var(--editor-text-color)]"
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleIndex(idx)}
                    className="mt-0.5 theme-accent-primary"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-0.5">
                      <span className="text-[9px] font-bold uppercase tracking-wider opacity-60">
                        {RULE_LABEL_KEYS[edit.rule] ? t(RULE_LABEL_KEYS[edit.rule]) : edit.rule}
                      </span>
                    </div>
                    <div className="font-mono text-[11px] break-words">
                      <span className="opacity-50">{before}</span>
                      <span className="line-through theme-text-danger theme-bg-danger-soft px-0.5 rounded">
                        {edit.original === "  " ? "··" : edit.original}
                      </span>
                      <span className="mx-1 opacity-50">&rarr;</span>
                      <span className="theme-text-success theme-bg-success-soft px-0.5 rounded">
                        {edit.insert === " " ? "·" : edit.insert}
                      </span>
                      <span className="opacity-50">{after}</span>
                    </div>
                  </div>
                </label>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-end gap-2 px-4 py-3 border-t theme-border-soft">
          <button type="button" onClick={onClose} className={reviewActionClass}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            disabled={selectedEdits.length === 0}
            onClick={() => onApply(selectedEdits, { trackChanges: trackAsSuggestions })}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-md theme-bg-primary theme-hover-bg-primary disabled:opacity-40 disabled:cursor-not-allowed theme-text-contrast text-[11px] font-semibold cursor-pointer transition-colors"
          >
            <Check className="w-3.5 h-3.5" />
            {t('correctionPreview.applyCount', { count: selectedEdits.length })}
          </button>
        </div>
      </div>
    </div>
  );
}
