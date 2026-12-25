import React from 'react';
import { useTranslation } from 'react-i18next';

/**
 * Frontmatter brand mark: a rounded square carrying the Markdown "#" heading
 * mark. Uses kami design tokens (see design/tokens.css) so it follows light
 * and dark themes. Motion lives in index.css (fm-* classes).
 */
export const FrontmatterMark: React.FC<{ size?: number; loading?: boolean }> = ({
  size = 64,
  loading,
}) => (
  <svg
    className={`fm-mark${loading ? ' fm-mark--loading' : ''}`}
    viewBox="0 0 1024 1024"
    width={size}
    height={size}
    fill="none"
    aria-hidden="true"
  >
    <rect
      className="fm-mark__bg"
      x="0"
      y="0"
      width="1024"
      height="1024"
      rx="228"
      ry="228"
    />
    <g
      className="fm-mark__glyph"
      strokeWidth="88"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <line x1="436" y1="252" x2="366" y2="772" />
      <line x1="658" y1="252" x2="588" y2="772" />
      <line x1="256" y1="416" x2="780" y2="416" />
      <line x1="244" y1="608" x2="768" y2="608" />
    </g>
  </svg>
);

const Wordmark: React.FC = () => (
  <h1 className="fm-wordmark" aria-label="#Frontmatter">
    <span className="fm-wordmark__hash" aria-hidden="true">#</span>
    <span aria-hidden="true">Frontmatter</span>
  </h1>
);

export const FrontmatterEmptyState: React.FC = () => {
  const { t } = useTranslation();
  return (
    <div className="fm-stage select-none pointer-events-none">
      <FrontmatterMark size={72} />
      <Wordmark />
      <p className="fm-hint">{t('brand.openFileHint')}</p>
    </div>
  );
};

export const FrontmatterLoading: React.FC = () => {
  const { t } = useTranslation();
  return (
    <div className="fm-stage" role="status" aria-live="polite">
      <FrontmatterMark size={72} loading />
      <Wordmark />
      <p className="fm-hint">{t('brand.openingDocument')}</p>
    </div>
  );
};
