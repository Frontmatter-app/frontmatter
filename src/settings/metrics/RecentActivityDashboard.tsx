import React, { useState, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { loadLocalMetrics, loadLocalMetricsSync, UserMetricsData } from './metricsSync';
import {
  useHeatmapGrid,
  useActivityInsights,
  useHourlyIntensity,
  heatmapGeometry,
  HEATMAP_WEEKS,
  GRID_LEFT_OFFSET,
} from './metricsCalculation';
import { useElementWidth } from '../../lib/useElementWidth';
import { StatsPanel } from './StatsPanel';
import { dayKey, shiftDayKey } from './metricsDates';
import { Flame } from 'lucide-react';

interface RecentActivityDashboardProps {
  metricsOverride?: UserMetricsData;
  displayNameOverride?: string;
}

function formatDuration(seconds: number): string {
  if (seconds <= 0) return '0m';
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.round((seconds % 3600) / 60);
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

export function RecentActivityDashboard({
  metricsOverride,
}: RecentActivityDashboardProps) {
  const { t } = useTranslation();
  const uid = 'local';

  const [metrics, setMetrics] = useState<UserMetricsData>(() =>
    metricsOverride || loadLocalMetricsSync(uid),
  );

  useEffect(() => {
    if (metricsOverride) {
      setMetrics(metricsOverride);
      return;
    }
    let active = true;
    loadLocalMetrics(uid).then((data) => {
      if (active) setMetrics(data);
    });
    return () => { active = false; };
  }, [uid, metricsOverride]);

  const [hoveredCell, setHoveredCell] = useState<{
    date: string;
    count: number;
    x: number;
    y: number;
  } | null>(null);

  const { gridCells, columns, monthLabels } = useHeatmapGrid(metrics);

  const [heatmapRef, heatmapWidth] = useElementWidth<HTMLDivElement>();
  const geometry = heatmapGeometry(heatmapWidth || 800, columns.length);
  const insights = useActivityInsights(metrics);
  const hourlyIntensity = useHourlyIntensity(metrics);

  const getCellClass = (count: number) => {
    if (count === 0) return 'theme-bg-subtle border theme-border-soft';
    if (count < 3) return 'theme-heat-1';
    if (count < 6) return 'theme-heat-2';
    if (count < 10) return 'theme-heat-3';
    return 'theme-heat-4';
  };

  const todayStr = dayKey();
  const timeTodayStr = formatDuration(metrics.writingTime[todayStr] || 0);

  const weeklyWritingTimeSeconds = useMemo(() => {
    let sum = 0;
    for (let i = 0; i < 7; i++) sum += metrics.writingTime[shiftDayKey(todayStr, -i)] || 0;
    return sum;
  }, [metrics.writingTime, todayStr]);

  const focusSessionsThisWeek = useMemo(() => {
    const daily = metrics.focusSessionsDaily || {};
    let sum = 0;
    for (let i = 0; i < 7; i++) sum += daily[shiftDayKey(todayStr, -i)]?.totalCount || 0;
    return sum;
  }, [metrics.focusSessionsDaily, todayStr]);

  const peakHour = useMemo(() => {
    const best = [...hourlyIntensity].sort((a, b) => b.seconds - a.seconds)[0];
    if (!best || best.seconds === 0) return null;
    const hour12 = best.hour % 12 === 0 ? 12 : best.hour % 12;
    return `${hour12}${best.hour < 12 ? 'am' : 'pm'}`;
  }, [hourlyIntensity]);

  return (
    <div className="flex flex-col gap-4 select-none" style={{ color: 'var(--ds-fg)' }}>
      <StatsPanel
        metrics={metrics}
        timeTodayStr={timeTodayStr}
        weeklyTimeStr={formatDuration(weeklyWritingTimeSeconds)}
        wordsThisWeek={insights.wordsThisWeek}
        wordsLastWeek={insights.wordsLastWeek}
        focusSessionsThisWeek={focusSessionsThisWeek}
      />

      <div
        className="p-4 rounded-xl relative"
        style={{
          backgroundColor: 'var(--ds-surface-sunken)',
          boxShadow: 'var(--ds-ring)',
        }}
      >
        <div className="flex items-center justify-between gap-3 mb-3">
          <div className="flex items-center gap-2.5">
            <h4 className="text-xs font-medium uppercase tracking-wider" style={{ color: 'var(--ds-fg-meta)' }}>
              {t('activityMonitor.lastWeeks', { count: HEATMAP_WEEKS })}
            </h4>
            {insights.streak > 0 && (
              <span
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium"
                style={{
                  backgroundColor: 'var(--ds-tint-strong)',
                  color: 'var(--ds-primary)',
                }}
              >
                <Flame className="w-3 h-3" aria-hidden />
                {t('activityMonitor.streak', { count: insights.streak })}
              </span>
            )}
          </div>
          <span className="text-[11px] tabular-nums" style={{ color: 'var(--ds-fg-muted)' }}>
            {t('activityMonitor.activeDaysSummary', { days: insights.activeDays, streak: insights.bestStreak })}
          </span>
        </div>

        <div ref={heatmapRef} className="relative flex flex-col items-start overflow-x-auto py-1">
          <div
            className="relative h-4 text-[10px] select-none flex-shrink-0"
            style={{ width: geometry.width, color: 'var(--ds-fg-meta)' }}
            aria-hidden
          >
            {monthLabels.map(({ index, label }) => (
              <span
                key={`${label}-${index}`}
                className="absolute top-0 whitespace-nowrap"
                style={{ left: GRID_LEFT_OFFSET + index * geometry.pitch }}
              >
                {label}
              </span>
            ))}
          </div>

          <div className="flex items-start gap-1">
            <div
              className="flex flex-col text-[10px] justify-between pt-0.5 pr-1.5"
              style={{
                width: '24px',
                height: 7 * geometry.pitch - geometry.gap,
                color: 'var(--ds-fg-meta)',
              }}
            >
              <span>{t('activityMonitor.days.mon')}</span>
              <span>{t('activityMonitor.days.wed')}</span>
              <span>{t('activityMonitor.days.fri')}</span>
            </div>

            <div className="flex" style={{ gap: geometry.gap }}>
              {columns.map((col, colIdx) => (
                <div key={colIdx} className="flex flex-col" style={{ gap: geometry.gap }}>
                  {col.map((cell, rowIdx) => (
                    <div
                      key={rowIdx}
                      style={{
                        width: geometry.cellSize,
                        height: geometry.cellSize,
                        borderRadius: '2px',
                        cursor: 'default',
                      }}
                      className={`transition-opacity hover:opacity-80 ${getCellClass(cell.count)}`}
                      onMouseEnter={(e) => {
                        const rect = e.currentTarget.getBoundingClientRect();
                        const x = Math.min(
                          Math.max(rect.left + rect.width / 2, 72),
                          window.innerWidth - 72,
                        );
                        setHoveredCell({
                          date: cell.dateStr,
                          count: cell.count,
                          x,
                          y: rect.top - 8,
                        });
                      }}
                      onMouseLeave={() => setHoveredCell(null)}
                    />
                  ))}
                </div>
              ))}
            </div>
          </div>
        </div>

        <div
          className="flex justify-between items-center mt-3 text-[10px] pt-2.5 border-t"
          style={{ borderColor: 'var(--ds-border-soft)', color: 'var(--ds-fg-meta)' }}
        >
          <span className="tabular-nums">{gridCells[0]?.dateStr} — {todayStr}</span>
          <div className="flex items-center gap-1">
            <span>{t('activityMonitor.less')}</span>
            <div className="w-2.5 h-2.5 theme-bg-subtle border theme-border-soft" style={{ borderRadius: '2px' }} />
            <div className="w-2.5 h-2.5 theme-heat-1" style={{ borderRadius: '2px' }} />
            <div className="w-2.5 h-2.5 theme-heat-2" style={{ borderRadius: '2px' }} />
            <div className="w-2.5 h-2.5 theme-heat-3" style={{ borderRadius: '2px' }} />
            <div className="w-2.5 h-2.5 theme-heat-4" style={{ borderRadius: '2px' }} />
            <span>{t('activityMonitor.more')}</span>
          </div>
        </div>

        {hoveredCell && (
          <div
            className="fixed px-2.5 py-1.5 rounded-lg text-[11px] font-medium pointer-events-none flex flex-col items-center whitespace-nowrap"
            style={{
              left: hoveredCell.x,
              top: hoveredCell.y,
              zIndex: 300,
              transform: 'translate(-50%, -100%)',
              backgroundColor: 'var(--ds-fg)',
              color: 'var(--ds-surface)',
              boxShadow: 'var(--ds-shadow-raised)',
            }}
          >
            <span>{hoveredCell.count === 0 ? t('activityMonitor.noActivity') : t('activityMonitor.editBursts', { count: hoveredCell.count })}</span>
            <span className="opacity-70 text-[10px] tabular-nums">{hoveredCell.date}</span>
          </div>
        )}
      </div>

      <div
        className="p-4 rounded-xl"
        style={{
          backgroundColor: 'var(--ds-surface-sunken)',
          boxShadow: 'var(--ds-ring)',
        }}
      >
        <div className="flex items-baseline justify-between mb-3">
          <h4 className="text-xs font-medium uppercase tracking-wider m-0" style={{ color: 'var(--ds-fg-meta)' }}>
            {t('activityMonitor.timeOfDay')}
          </h4>
          {peakHour && (
            <span className="text-[11px]" style={{ color: 'var(--ds-fg-muted)' }}>
              {t('activityMonitor.peakHour', { hour: peakHour })}
            </span>
          )}
        </div>

        <div className="flex items-end gap-1 px-1 pb-1" style={{ height: '96px' }}>
          {hourlyIntensity.map(({ hour, pct, seconds }) => {
            const hour12 = hour % 12 === 0 ? 12 : hour % 12;
            const active = pct > 0;
            return (
              <div
                key={hour}
                className="flex-1 flex flex-col items-center h-full justify-end"
                title={`${hour12}${hour < 12 ? 'am' : 'pm'} — ${formatDuration(seconds)}`}
              >
                <div
                  className="w-full transition-all duration-200"
                  style={{
                    height: active ? `${Math.max(pct, 6)}%` : '2px',
                    backgroundColor: active ? 'var(--ds-primary)' : 'var(--ds-border)',
                    borderTopLeftRadius: '3px',
                    borderTopRightRadius: '3px',
                    opacity: active ? 0.85 : 0.6,
                  }}
                />
              </div>
            );
          })}
        </div>

        <div
          className="flex justify-between px-1 mt-2 text-[10px] tabular-nums border-t pt-2"
          style={{ borderColor: 'var(--ds-border-soft)', color: 'var(--ds-fg-meta)' }}
        >
          <span>12a</span>
          <span>6a</span>
          <span>12p</span>
          <span>6p</span>
          <span>11p</span>
        </div>
      </div>
    </div>
  );
}
