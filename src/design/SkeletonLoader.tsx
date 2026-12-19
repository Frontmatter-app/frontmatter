import React from 'react';
import './system.css';

/**
 * Editorial Skeleton Loader
 *
 * Faithfully mirrors the Frontmatter application structure:
 *  - TitleBar with window controls, breadcrumb, and action placeholders
 *  - Left Sidebar with workspace tree placeholders
 *  - Center Column with editorial canvas and realistic paragraph line widths
 *  - Right Sidebar with stats, outline, and workflow placeholders
 *
 * Uses kami design tokens exclusively (--ds-surface, --ds-border, --ds-surface-warm).
 */

export interface SkeletonProps {
  className?: string;
  style?: React.CSSProperties;
}

export function SkeletonLine({
  width = '100%',
  height = 14,
  style,
  className = '',
}: {
  width?: string | number;
  height?: string | number;
  style?: React.CSSProperties;
  className?: string;
}) {
  return (
    <div
      className={`ds-skeleton ds-skeleton--pulse ${className}`.trim()}
      style={{
        width,
        height,
        ...style,
      }}
      aria-hidden="true"
    />
  );
}

export function SkeletonCircle({
  size = 24,
  style,
}: {
  size?: number;
  style?: React.CSSProperties;
}) {
  return (
    <div
      className="ds-skeleton ds-skeleton--circle ds-skeleton--pulse"
      style={{
        width: size,
        height: size,
        ...style,
      }}
      aria-hidden="true"
    />
  );
}

/**
 * Editor canvas skeleton loader for the center writing column.
 */
export function EditorSkeleton({ style }: { style?: React.CSSProperties }) {
  return (
    <div className="ds-skeleton-editor" style={style} role="status" aria-label="Loading document...">
      <div className="ds-skeleton-canvas">
        {/* Document Header / Stage Badge Placeholder */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
          <SkeletonLine width={80} height={20} style={{ borderRadius: 'var(--ds-radius-pill)' }} />
          <SkeletonLine width={100} height={14} />
        </div>

        {/* Large Heading */}
        <SkeletonLine width="68%" height={32} style={{ marginBottom: 16 }} />

        {/* Subtitle / Metadata */}
        <div style={{ display: 'flex', gap: 12, marginBottom: 28 }}>
          <SkeletonLine width={110} height={13} />
          <SkeletonLine width={80} height={13} />
        </div>

        {/* Paragraph 1 */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 24 }}>
          <SkeletonLine width="100%" height={15} />
          <SkeletonLine width="95%" height={15} />
          <SkeletonLine width="91%" height={15} />
          <SkeletonLine width="62%" height={15} />
        </div>

        {/* Paragraph 2 */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 28 }}>
          <SkeletonLine width="98%" height={15} />
          <SkeletonLine width="92%" height={15} />
          <SkeletonLine width="86%" height={15} />
          <SkeletonLine width="74%" height={15} />
          <SkeletonLine width="48%" height={15} />
        </div>

        {/* Subheading */}
        <SkeletonLine width="44%" height={24} style={{ marginTop: 8, marginBottom: 14 }} />

        {/* Paragraph 3 */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <SkeletonLine width="96%" height={15} />
          <SkeletonLine width="89%" height={15} />
          <SkeletonLine width="58%" height={15} />
        </div>
      </div>
    </div>
  );
}

/**
 * Full-app skeleton loader: TitleBar + Left Sidebar + Center Editor + Right Sidebar.
 * Displays on initial workspace load so the transition into the app is instant and seamless.
 */
export function SkeletonApp() {
  return (
    <div className="ds-skeleton-app" role="status" aria-label="Loading application...">
      {/* TitleBar */}
      <header className="ds-skeleton-titlebar">
        {/* macOS traffic light spacer / window buttons */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, width: 80 }}>
          <SkeletonCircle size={10} style={{ opacity: 0.5 }} />
          <SkeletonCircle size={10} style={{ opacity: 0.5 }} />
          <SkeletonCircle size={10} style={{ opacity: 0.5 }} />
        </div>

        {/* Document / Workspace Title Center */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <SkeletonLine width={140} height={14} style={{ borderRadius: 'var(--ds-radius-sm)' }} />
        </div>

        {/* Right actions */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <SkeletonCircle size={22} />
          <SkeletonCircle size={22} />
        </div>
      </header>

      {/* Main Workspace Body */}
      <div className="ds-skeleton-body">
        {/* Left Sidebar */}
        <aside className="ds-skeleton-sidebar ds-skeleton-sidebar--left" aria-hidden="true">
          {/* Header */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
            <SkeletonLine width={90} height={16} />
            <SkeletonCircle size={18} />
          </div>

          {/* Search / Nav */}
          <SkeletonLine width="100%" height={26} style={{ borderRadius: 'var(--ds-radius-md)', marginBottom: 8 }} />

          {/* File Tree Rows */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <SkeletonLine width={14} height={14} />
              <SkeletonLine width={70} height={13} />
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, paddingLeft: 12 }}>
              <SkeletonLine width={12} height={12} />
              <SkeletonLine width={85} height={13} />
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, paddingLeft: 12 }}>
              <SkeletonLine width={12} height={12} />
              <SkeletonLine width={65} height={13} />
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <SkeletonLine width={14} height={14} />
              <SkeletonLine width={80} height={13} />
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, paddingLeft: 12 }}>
              <SkeletonLine width={12} height={12} />
              <SkeletonLine width={105} height={13} style={{ opacity: 0.9 }} />
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, paddingLeft: 12 }}>
              <SkeletonLine width={12} height={12} />
              <SkeletonLine width={75} height={13} />
            </div>
          </div>
        </aside>

        {/* Center Writing Column */}
        <EditorSkeleton style={{ flex: 1 }} />

        {/* Right Sidebar */}
        <aside className="ds-skeleton-sidebar ds-skeleton-sidebar--right" aria-hidden="true">
          {/* Stage Switcher Pills */}
          <div style={{ display: 'flex', gap: 4, marginBottom: 12, justifyContent: 'flex-end' }}>
            <SkeletonLine width={44} height={20} style={{ borderRadius: 'var(--ds-radius-pill)' }} />
            <SkeletonLine width={44} height={20} style={{ borderRadius: 'var(--ds-radius-pill)' }} />
            <SkeletonLine width={44} height={20} style={{ borderRadius: 'var(--ds-radius-pill)' }} />
          </div>

          {/* Stats Card */}
          <div
            style={{
              padding: 12,
              borderRadius: 'var(--ds-radius-md)',
              border: '1px solid var(--ds-border)',
              background: 'var(--ds-surface)',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              marginBottom: 12,
            }}
          >
            <SkeletonLine width={60} height={12} />
            <SkeletonLine width={90} height={20} />
            <SkeletonLine width={75} height={11} />
          </div>

          {/* Outline section */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
            <SkeletonLine width={80} height={12} style={{ marginBottom: 4 }} />
            <SkeletonLine width={120} height={13} style={{ paddingLeft: 4 }} />
            <SkeletonLine width={95} height={13} style={{ paddingLeft: 12 }} />
            <SkeletonLine width={110} height={13} style={{ paddingLeft: 12 }} />
          </div>

          {/* Bottom focus toggle */}
          <div style={{ marginTop: 'auto', display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 8 }}>
            <SkeletonLine width={60} height={12} />
            <SkeletonCircle size={18} />
          </div>
        </aside>
      </div>
    </div>
  );
}
