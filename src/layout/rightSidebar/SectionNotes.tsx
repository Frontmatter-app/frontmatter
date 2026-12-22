import React from "react";

interface SectionNotesProps {
  activeHeading: string | null;
  outline: Array<{ level: number; title: string; notes: string }>;
}

export function SectionNotes({ activeHeading, outline }: SectionNotesProps) {
  const parseHeadingLine = (h: string): { level: number; title: string } => {
    const m = h.trim().match(/^(#{1,6})\s+(.*)$/);
    if (m) return { level: m[1].length, title: m[2].trim().toLowerCase() };
    return { level: 0, title: h.trim().toLowerCase() };
  };

  const parsed = activeHeading ? parseHeadingLine(activeHeading) : null;
  const matchedSection = parsed && parsed.level > 0
    ? outline.find(
        (sec) =>
          sec.level === parsed.level &&
          sec.title.trim().toLowerCase() === parsed.title
      )
    : null;
  const matchedNotes = matchedSection?.notes.trim();

  if (!matchedSection || !matchedNotes) {
    return null;
  }

  return (
    <div className="flex flex-col gap-2 animate-in fade-in duration-200">
      <div
        className="p-3 rounded-lg shadow-sm flex flex-col gap-2"
        style={{
          backgroundColor: 'var(--editor-warning-bg)',
          border: '1px solid color-mix(in srgb, var(--editor-warning) 30%, transparent)',
        }}
      >
        <div className="text-xs font-semibold" style={{ color: 'var(--editor-text-color)' }}>
          {matchedSection.title}
        </div>
        <div
          className="text-[11px] opacity-75 whitespace-pre-wrap leading-relaxed pt-2"
          style={{
            color: 'var(--editor-text-color)',
            borderTop: '1px solid color-mix(in srgb, var(--editor-warning) 20%, transparent)',
          }}
        >
          {matchedNotes}
        </div>
      </div>
    </div>
  );
}
