import React, { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { DsModal } from '../design/components';
import { RecentActivityDashboard } from '../settings/metrics/RecentActivityDashboard';

export interface ActivityMonitorModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenDocument?: (id: string) => void;
}

export function ActivityMonitorModal({
  isOpen,
  onClose,
}: ActivityMonitorModalProps) {
  const { t } = useTranslation();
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
      title={t('activityMonitor.title')}
      wide
    >
      <div className="pt-2 pb-2">
        <RecentActivityDashboard />
      </div>
    </DsModal>
  );
}
