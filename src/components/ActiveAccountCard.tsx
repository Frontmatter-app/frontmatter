import React from 'react';
import { useTranslation } from 'react-i18next';
import { AccountAvatar } from './AccountAvatar';
import { User } from '../types';

interface ActiveAccountCardProps {
  user: User;
  planLabel: string;
}

export function ActiveAccountCard({ user, planLabel }: ActiveAccountCardProps) {
  const { t } = useTranslation();
  return (
    <div className="account__identity">
      <AccountAvatar name={user.display_name} photoURL={user.avatar_url} size="lg" />
      <div className="account__identity-text">
        <div className="account__identity-name">
          <span>{user.display_name}</span>
          <span className="account__badge">{planLabel}</span>
        </div>
        <p className="account__identity-email">{user.email || t('account.noEmail')}</p>
      </div>
    </div>
  );
}
