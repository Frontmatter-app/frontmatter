import React, { useState, useEffect, useMemo } from 'react';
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
import { Calendar, Clock, Flame, Activity } from 'lucide-react';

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
  displayNameOverride,
}: RecentActivityDashboardProps) {
  const uid = 'local';

  const [metrics, setMetrics] = useState<UserMetricsData>(() =>
    metricsOverride || loadLocalMetricsSync(uid)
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

  const [hoveredCell, setHoveredCell] = useState<{ date: string; count: number; x: number; y: number } | null>(null);

  const { gridCells, columns, monthLabels } = useHeatmapGrid(metrics);

  // Measured on the card, so the grid fills whatever room the modal gives it.
  // Before the first measurement lands, lay out at the widest cell rather than
  // the narrowest — a grid that starts cramped and snaps wider is a visible
  // jump, one that starts wide and settles is not.
  const [heatmapRef, heatmapWidth] = useElementWidth<HTMLDivElement>();
  const geometry = heatmapGeometry(heatmapWidth || 800, columns.length);
  const insights = useActivityInsights(metrics);
  const hourlyIntensity = useHourlyIntensity(metrics);

  // Sequential ramp: one hue, more-is-darker. Identity plays no part here —
  // a busier day is not a different kind of day.
  const getCellColor = (count: number) => {
    if (count === 0) return 'theme-bg-subtle border theme-border-soft';
    if (count < 3) return 'theme-heat-1 border theme-border-success-soft';
    if (count < 6) return 'theme-heat-2 border theme-border-success-soft';
    if (count < 10) return 'theme-heat-3 border theme-border-success';
    return 'theme-heat-4 border theme-border-success';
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
    <div className="flex flex-col gap-6 text-[var(--editor-text-color)] select-none">

      {/* HEADER */}
      <div className="flex items-center justify-between pb-3 border-b theme-border">
        <div>
          <h3 className="text-base font-bold flex items-center gap-2">
            <Activity className="w-5 h-5 theme-text-success" aria-hidden />
            {displayNameOverride ? `${displayNameOverride}'s writing activity` : 'My writing activity'}
          </h3>
          <p className="text-[11px] opacity-60">
            {displayNameOverride
              ? `Effort and output for ${displayNameOverride} over the last 24 weeks`
              : 'What you wrote, and the condition of what you wrote it into'}
          </p>
        </div>
        {insights.streak > 0 && (
          <div className="flex items-center gap-1.5 px-2.5 py-1 theme-bg-success-soft border theme-border-success-soft theme-text-success rounded-full text-[10px] font-bold">
            <Flame className="w-3 h-3" aria-hidden />
            {insights.streak} day streak
          </div>
        )}
      </div>

      {/* KPI ROW */}
      <StatsPanel
        metrics={metrics}
        timeTodayStr={timeTodayStr}
        weeklyTimeStr={formatDuration(weeklyWritingTimeSeconds)}
        wordsThisWeek={insights.wordsThisWeek}
        wordsLastWeek={insights.wordsLastWeek}
        focusSessionsThisWeek={focusSessionsThisWeek}
      />

      {/* CONSISTENCY HEATMAP */}
      <div className="p-4 theme-bg-subtle border theme-border rounded-2xl relative overflow-visible">
        <div className="flex items-baseline justify-between mb-3">
          <h4 className="text-xs font-bold flex items-center gap-1.5 opacity-80">
            <Calendar className="w-4 h-4 theme-text-success" aria-hidden />
            Writing days, last {HEATMAP_WEEKS} weeks
          </h4>
          <span className="text-[9px] opacity-55">
            {insights.activeDays} active days · longest run {insights.bestStreak}
          </span>
        </div>

        <div ref={heatmapRef} className="relative flex flex-col items-start overflow-x-auto py-2">
          {/*
            Absolutely positioned off the same pitch the grid below uses, so a
            label sits over the week it names. Laying this row out as its own
            flex track is what let the two drift apart in the first place.
          */}
          <div
            className="relative h-4 text-[9px] opacity-50 font-medium select-none flex-shrink-0"
            style={{ width: geometry.width }}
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
              className="flex flex-col text-[9px] opacity-50 font-mono w-5 justify-between pt-0.5 pr-1.5"
              style={{ height: 7 * geometry.pitch - geometry.gap }}
            >
              <span>Mon</span>
              <span>Wed</span>
              <span>Fri</span>
            </div>

            <div className="flex" style={{ gap: geometry.gap }}>
              {columns.map((col, colIdx) => (
                <div key={colIdx} className="flex flex-col" style={{ gap: geometry.gap }}>
                  {col.map((cell, rowIdx) => (
                    <div
                      key={rowIdx}
                      style={{ width: geometry.cellSize, height: geometry.cellSize }}
                      className={`rounded-[1.5px] transition-colors cursor-pointer ${getCellColor(cell.count)}`}
                      onMouseEnter={(e) => {
                        const rect = e.currentTarget.getBoundingClientRect();
                        setHoveredCell({
                          date: cell.dateStr,
                          count: cell.count,
                          x: rect.left + window.scrollX - 50,
                          y: rect.top + window.scrollY - 38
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

        <div className="flex justify-between items-center mt-3 text-[9px] opacity-50 font-medium pt-2 border-t theme-border-soft">
          {/* The last column runs to the end of the current week, so the range
              is reported up to today rather than to a Saturday still to come. */}
          <span>{gridCells[0]?.dateStr} to {todayStr}</span>
          <div className="flex items-center gap-1">
            <span>Less</span>
            <div className="w-2 h-2 rounded-[1px] theme-bg-subtle border theme-border" />
            <div className="w-2 h-2 rounded-[1px] theme-bg-success-soft" />
            <div className="w-2 h-2 rounded-[1px] theme-bg-success-mid" />
            <div className="w-2 h-2 rounded-[1px] theme-bg-success" />
            <div className="w-2 h-2 rounded-[1px] theme-bg-success" />
            <span>More</span>
          </div>
        </div>

        {hoveredCell && (
          <div
            className="fixed z-50 px-2.5 py-1.5 theme-bg-inverse theme-text-contrast rounded-lg text-[10px] font-bold shadow-md pointer-events-none flex flex-col items-center border theme-border"
            style={{ left: hoveredCell.x, top: hoveredCell.y }}
          >
            <span>{hoveredCell.count === 0 ? 'No writing' : `${hoveredCell.count} edit bursts`}</span>
            <span className="opacity-70 font-medium text-[8px]">{hoveredCell.date}</span>
          </div>
        )}
      </div>

      {/* WHEN THE WORK HAPPENS */}
      <div className="p-4 theme-bg-subtle border theme-border rounded-2xl">
        <div className="flex items-baseline justify-between mb-3.5">
          <h4 className="text-xs font-bold flex items-center gap-1.5 opacity-80">
            <Clock className="w-4 h-4 theme-text-success" aria-hidden />
            When you write, last 7 days
          </h4>
          {peakHour && <span className="text-[9px] opacity-55">Most writing around {peakHour}</span>}
        </div>

        <div className="flex items-end h-28 gap-1.5 px-2 pb-1 theme-bg-subtle rounded-xl border theme-border-soft">
          {hourlyIntensity.map(({ hour, pct, seconds }) => {
            const hour12 = hour % 12 === 0 ? 12 : hour % 12;
            return (
              <div
                key={hour}
                className="flex-1 flex flex-col items-center h-full justify-end group cursor-pointer"
                title={`${hour12}${hour < 12 ? 'am' : 'pm'} — ${formatDuration(seconds)}`}
              >
                <div
                  className={`w-full rounded-t-[4px] transition-all duration-300 ${
                    pct > 0
                      ? 'theme-bg-success theme-bg-success'
                      : 'theme-bg-warm '
                  }`}
                  style={{ height: `${Math.max(pct, 2)}%` }}
                />
              </div>
            );
          })}
        </div>

        <div className="flex justify-between px-2.5 mt-2 text-[9px] opacity-50 font-mono">
          <span>12 AM</span>
          <span>6 AM</span>
          <span>12 PM</span>
          <span>6 PM</span>
          <span>11 PM</span>
        </div>
      </div>
    </div>
  );
}
