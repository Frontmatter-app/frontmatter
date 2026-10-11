import React, { useEffect } from 'react';
import { DsModal } from '../design/components';
import { RecentActivityDashboard } from '../settings/metrics/RecentActivityDashboard';
import { useDocHealth } from '../settings/metrics/useDocHealth';

export interface ActivityMonitorModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenDocument?: (id: string) => void;
}

export function ActivityMonitorModal({
  isOpen,
  onClose,
  onOpenDocument,
}: ActivityMonitorModalProps) {
  const health = useDocHealth(isOpen);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  return (
    <DsModal
      open={isOpen}
      onClose={onClose}
      title="Activity Monitor"
      subtitle="Writing cadence, productivity metrics, and documentation health."
      wide
    >
      <div className="py-2">
        <RecentActivityDashboard
          showDocHealth
          docHealth={health}
          onOpenDocument={(id) => {
            onClose();
            onOpenDocument?.(id);
          }}
        />
      </div>
    </DsModal>
  );
}
