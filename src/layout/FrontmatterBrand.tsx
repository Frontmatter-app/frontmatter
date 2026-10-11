import React from 'react';

/**
 * Minimal brand illustration: a sheet of paper carrying the "---" frontmatter
 * fences, a "#" heading mark and a few lines of text. Drawn in hairline strokes
 * with the kami design tokens (see design/tokens.css), so it follows light/dark.
 * Motion lives in index.css (fm-* classes) and is opacity/stroke only.
 */

const Sheet: React.FC<{ loading?: boolean }> = ({ loading }) => (
  <svg
    className={`fm-sheet${loading ? ' fm-sheet--loading' : ''}`}
    viewBox="0 0 160 200"
    width="160"
    height="200"
    fill="none"
    aria-hidden="true"
  >
    {/* paper with folded corner */}
    <path className="fm-paper" d="M16 8h98l30 30v154H16z" />
    <path className="fm-fold" d="M114 8v30h30" />
    {/* top fence */}
    <path className="fm-ink fm-d1" d="M32 56h12M52 56h12M72 56h12" />
    {/* hash mark */}
    <path className="fm-accent fm-d2" d="M40 82l-3 22M52 82l-3 22M33 90h24M32 97h24" />
    {/* heading line */}
    <path className="fm-ink fm-d2" d="M70 93h50" />
    {/* body lines */}
    <path className="fm-soft fm-d3" d="M32 124h96" />
    <path className="fm-soft fm-d4" d="M32 138h80" />
    <path className="fm-soft fm-d5" d="M32 152h88" />
    {/* bottom fence */}
    <path className="fm-ink fm-d6" d="M32 174h12M52 174h12M72 174h12" />
  </svg>
);

const Wordmark: React.FC = () => (
  <h1 className="fm-wordmark" aria-label="#Frontmatter">
    <span className="fm-wordmark__hash" aria-hidden="true">#</span>
    <span aria-hidden="true">Frontmatter</span>
  </h1>
);

export const FrontmatterEmptyState: React.FC = () => (
  <div className="fm-stage select-none pointer-events-none">
    <Sheet />
    <Wordmark />
    <p className="fm-hint">Open a file to start writing</p>
  </div>
);

export const FrontmatterLoading: React.FC = () => (
  <div className="fm-stage" role="status" aria-live="polite">
    <Sheet loading />
    <Wordmark />
    <p className="fm-hint">Opening your document…</p>
  </div>
);
