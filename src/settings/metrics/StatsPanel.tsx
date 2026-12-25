import React from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowUp, Minus } from 'lucide-react';
import { UserMetricsData } from './metricsTypes';

interface StatTileProps {
  label: string;
  value: string;
  delta?: { value: number; unit: string; period: string; upIsGood: boolean };
  meta?: string;
}

function formatCompact(value: number): string {
  if (Math.abs(value) >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (Math.abs(value) >= 10_000) return `${Math.round(value / 1000)}K`;
  if (Math.abs(value) >= 1_000) return `${(value / 1000).toFixed(1)}K`;
  return String(Math.round(value));
}

function StatTile({ label, value, delta, meta }: StatTileProps) {
  const direction = !delta || delta.value === 0 ? 'flat' : delta.value > 0 ? 'up' : 'down';
  const isGood = direction === 'flat' ? null : (direction === 'up') === delta!.upIsGood;

  const deltaColor =
    isGood === null
      ? 'var(--ds-fg-meta)'
      : isGood
        ? 'var(--ds-success)'
        : 'var(--ds-danger)';

  const DeltaIcon = direction === 'up' ? ArrowUp : direction === 'down' ? ArrowDown : Minus;

  return (
    <div
      className="px-4 py-3 rounded-xl flex flex-col gap-1"
      style={{
        backgroundColor: 'var(--ds-surface-sunken)',
        boxShadow: 'var(--ds-ring)',
      }}
    >
      <span
        className="text-[11px] font-medium uppercase tracking-wider"
        style={{ color: 'var(--ds-fg-meta)' }}
      >
        {label}
      </span>
      <div
        className="text-2xl font-medium leading-tight tabular-nums"
        style={{ color: 'var(--ds-fg)' }}
      >
        {value}
      </div>
      <div
        className="text-[11px] flex items-center gap-1"
        style={{ color: 'var(--ds-fg-muted)', minHeight: '16px' }}
      >
        {delta ? (
          <>
            <DeltaIcon className="w-3 h-3 flex-shrink-0" style={{ color: deltaColor }} aria-hidden />
            <span className="font-medium tabular-nums" style={{ color: deltaColor }}>
              {direction === 'flat'
                ? '0'
                : `${delta.value > 0 ? '+' : '−'}${formatCompact(Math.abs(delta.value))}${delta.unit}`}
            </span>
            <span>{delta.period}</span>
          </>
        ) : (
          <span>{meta || '—'}</span>
        )}
      </div>
    </div>
  );
}

interface StatsPanelProps {
  metrics: UserMetricsData;
  timeTodayStr: string;
  weeklyTimeStr: string;
  wordsThisWeek: number;
  wordsLastWeek: number;
  focusSessionsThisWeek: number;
}

export function StatsPanel({
  metrics,
  timeTodayStr,
  weeklyTimeStr,
  wordsThisWeek,
  wordsLastWeek,
  focusSessionsThisWeek,
}: StatsPanelProps) {
  const { t } = useTranslation();
  const hasSpeedSample = metrics.typingSpeed.sampleCount > 0;

  return (
    <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
      <StatTile
        label={t('activityMonitor.words')}
        value={formatCompact(wordsThisWeek)}
        delta={
          wordsLastWeek > 0
            ? {
                value: wordsThisWeek - wordsLastWeek,
                unit: '',
                period: t('activityMonitor.vsLastWeek'),
                upIsGood: true,
              }
            : undefined
        }
        meta={t('activityMonitor.last7Days')}
      />

      <StatTile
        label={t('activityMonitor.timeToday')}
        value={timeTodayStr}
        meta={t('activityMonitor.thisWeek', { time: weeklyTimeStr })}
      />

      <StatTile
        label={t('activityMonitor.focusSessions')}
        value={String(focusSessionsThisWeek)}
        meta={
          metrics.focusSessions.totalCount > 0
            ? t('activityMonitor.focusMeta', { avg: metrics.focusSessions.avgDurationMin, total: metrics.focusSessions.totalCount })
            : t('activityMonitor.last7Days')
        }
      />

      <StatTile
        label={t('activityMonitor.speed')}
        value={hasSpeedSample ? t('activityMonitor.wpm', { count: metrics.typingSpeed.avgWpm }) : '—'}
        meta={
          hasSpeedSample
            ? t('activityMonitor.peakWpm', { count: metrics.typingSpeed.peakWpm })
            : t('activityMonitor.noSamplesYet')
        }
      />
    </div>
  );
}
