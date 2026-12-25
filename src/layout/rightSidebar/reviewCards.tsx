import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, X } from "lucide-react";
import { cn } from "../../lib/utils";
import type { Suggestion } from "../../yjs/suggestions";
import * as Y from "yjs";

export function ReplyInput({ onSend }: { onSend: (text: string) => void }) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (text.trim()) { onSend(text.trim()); setText(""); } }} className="mt-2 flex gap-1">
      <input type="text" value={text} onChange={(e) => setText(e.target.value)} placeholder={t('revise.replyPlaceholder')}
        className="flex-1 text-[11px] theme-bg-subtle border theme-border rounded px-2.5 py-1 outline-none text-[var(--editor-text-color)] theme-placeholder" />
      <button type="submit" title={t('revise.addReplyTooltip')}
        className="text-[11px] theme-bg-primary theme-hover-bg-primary theme-text-contrast font-semibold px-2.5 py-1 rounded-md cursor-pointer transition-colors">{t('revise.replyButton')}</button>
    </form>
  );
}

export const reviewActionClass = "flex items-center justify-center gap-1 px-2 py-1 rounded-md border theme-border-soft  bg-[var(--editor-bg-color)] text-[10px] font-semibold text-[var(--editor-text-color)] opacity-75 hover:opacity-100 theme-hover-border  cursor-pointer transition";
export const reviewPillClass = "text-[9px] font-bold uppercase tracking-wider text-[var(--editor-text-color)] opacity-70";
/**
 * The card for one review item, lifted off the stack when it is the active one.
 *
 * Scrolling a card into view is not the same as saying which one it is: the
 * card the editor jumped to arrived in the middle of a column of cards that
 * looked exactly like it, distinguished by a background tint and a 1px shadow.
 *
 * So the active card is picked up off the page instead — tilted three degrees,
 * scaled a little, and given a shadow deep enough to read as height. The tilt
 * is the part that carries at a glance, because nothing else in the column is
 * off-square; the shadow and the scale say which direction it moved. Three
 * degrees is as far as it can go and stay legible: the column is narrow and
 * scrolls, so a steeper angle would push the corners past the edge and over
 * the cards either side.
 *
 * `relative z-10` puts it above its neighbours so the shadow falls on them
 * rather than under them, and the transition covers transform and shadow so it
 * lifts rather than snaps — except under `prefers-reduced-motion`, where it
 * simply arrives already lifted.
 */
export const reviewCardClass = (active = false, accent = "theme-border ") =>
  cn(
    "p-3 rounded-lg border flex flex-col gap-2 cursor-pointer bg-[var(--editor-secondary-bg)]",
    "transition-[background-color,border-color,box-shadow] duration-150 ease-out motion-reduce:transition-none",
    active
      ? cn(
          "bg-[var(--editor-bg-color)] theme-ring-border shadow-sm",
          accent,
        )
      : cn(accent, "hover:bg-[var(--editor-bg-color)] theme-hover-border "),
  );

interface SuggestionCardProps {
  key?: React.Key;
  suggestion: Suggestion;
  active?: boolean;
  cardRef?: (el: HTMLDivElement | null) => void;
  onCardClick: (item: { start_pos: Y.RelativePosition; end_pos: Y.RelativePosition }) => void;
  onAcceptSuggestion: (sug: Suggestion) => void;
  onRejectSuggestion: (sug: Suggestion) => void;
  onAddSuggestionReply: (sugId: string, text: string) => void;
}

export function SuggestionCard({ suggestion: sug, active = false, cardRef, onCardClick, onAcceptSuggestion, onRejectSuggestion, onAddSuggestionReply }: SuggestionCardProps) {
  const { t } = useTranslation();
  return (
    <div ref={cardRef} onClick={() => onCardClick(sug)} className={reviewCardClass(active, "theme-border-primary")}>
      <div className="flex justify-between items-center">
        <div className="flex items-center gap-1.5">
          <span className={cn(reviewPillClass, "theme-text-primary ")}>{t('revise.suggestionBadge')}</span>
          <span className="text-[9px] theme-text-meta font-medium">{sug.author_id}</span>
        </div>
        <span className="text-[9px] theme-text-meta">
          {new Date(sug.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
        </span>
      </div>
      <div className="text-xs text-[var(--editor-text-color)] leading-relaxed">
        {sug.type === 'delete'
          ? <span>{t('revise.suggestDeleting')} <span className="line-through theme-text-danger font-mono text-[11px]">&ldquo;{sug.text}&rdquo;</span></span>
          : <span>{t('revise.suggestInserting')} <span className="theme-text-success font-mono text-[11px]">&ldquo;{sug.text}&rdquo;</span></span>}
      </div>
      <div className="flex gap-2 mt-1">
        <button title={t('revise.accept')} onClick={(e) => { e.stopPropagation(); onAcceptSuggestion(sug); }} className={reviewActionClass}><Check className="w-3 h-3" /> {t('revise.accept')}</button>
        <button title={t('revise.reject')} onClick={(e) => { e.stopPropagation(); onRejectSuggestion(sug); }} className={reviewActionClass}><X className="w-3 h-3" /> {t('revise.reject')}</button>
      </div>
      {sug.replies && sug.replies.length > 0 && (
        <div className="mt-2 pl-3 border-l-2 theme-border-primary-soft flex flex-col gap-2">
          {sug.replies.map((r) => (
            <div key={r.id} className="text-[11px] leading-relaxed">
              <span className="font-semibold text-[var(--editor-text-color)] opacity-95">{r.author_id}: </span>
              <span className="text-[var(--editor-text-color)] opacity-75">{r.text}</span>
              <span className="block text-[9px] theme-text-meta mt-0.5">{new Date(r.created_at).toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})}</span>
            </div>
          ))}
        </div>
      )}
      <div onClick={(e) => e.stopPropagation()}><ReplyInput onSend={(text) => onAddSuggestionReply(sug.id, text)} /></div>
    </div>
  );
}
