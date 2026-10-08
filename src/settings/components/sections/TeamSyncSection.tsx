/**
 * Team Collaboration & Sync Server settings panel.
 *
 * Built with the kami design system (CSS tokens, zero Tailwind).
 * Connects the desktop app to the real-time editing server and displays
 * the active collaborator identity and presence.
 */
import React, { useState } from 'react';
import { useAuth } from '../../../auth/AuthProvider';
import { AccountSignInPanel } from '../../../components/AccountSignInPanel';
import { getServerUrl, setServerUrl } from '../../../api/serverUrl';
import { DsButton } from '../../../design/components';
import { Radio, Server, ShieldCheck, UserCheck, Users } from 'lucide-react';
import './teamSync.css';

export function TeamSyncSection() {
  const { user, logout, authEvents, clearAuthEvents } = useAuth();
  const server = getServerUrl();
  const [isChangingServer, setIsChangingServer] = useState(false);

  const handleDisconnectServer = () => {
    setServerUrl(null);
    window.location.reload();
  };

  return (
    <div className="team-sync-section">
      <h2 className="team-sync-header">Team Collaboration</h2>

      {authEvents.length > 0 && (
        <div className="team-sync-events">
          {authEvents.map((event, index) => (
            <p key={index} className={`team-sync-event team-sync-event--${event.type}`}>
              {event.message}
            </p>
          ))}
          <div>
            <DsButton size="sm" variant="ghost" onClick={clearAuthEvents}>
              Dismiss
            </DsButton>
          </div>
        </div>
      )}

      {/* Server Status Card */}
      <div className="team-sync-card">
        <div className="team-sync-card__header">
          <h3 className="team-sync-card__title">
            <Server size={16} />
            Collaboration Server
          </h3>
          <span
            className={`team-sync-badge ${
              server ? 'team-sync-badge--connected' : 'team-sync-badge--offline'
            }`}
          >
            <span className="team-sync-dot" />
            {server ? 'Server Configured' : 'Standalone / Local Only'}
          </span>
        </div>

        <p className="team-sync-card__body">
          The collaboration server powers real-time multiplayer co-editing, live cursor
          presence, and review threads. It never holds your Git credentials—commits are made
          directly from your local machine.
        </p>

        {server && (
          <dl className="team-sync-details">
            <dt>Server Endpoint</dt>
            <dd>
              <code>{server}</code>
            </dd>
            <dt>Sync Protocol</dt>
            <dd>WebSocket / Yjs CRDT</dd>
          </dl>
        )}

        {server && (
          <div className="team-sync-actions">
            <DsButton
              size="sm"
              variant="default"
              onClick={() => setIsChangingServer((v) => !v)}
            >
              {isChangingServer ? 'Cancel' : 'Change Server'}
            </DsButton>
            <DsButton
              size="sm"
              variant="danger"
              onClick={handleDisconnectServer}
            >
              Disconnect Server
            </DsButton>
          </div>
        )}
      </div>

      {/* Collaborator Profile or Sign In */}
      {user ? (
        <div className="team-sync-card">
          <div className="team-sync-card__header">
            <h3 className="team-sync-card__title">
              <UserCheck size={16} />
              Collaborator Profile
            </h3>
            <span className="team-sync-badge team-sync-badge--connected">
              <span className="team-sync-dot" />
              Live Presence Active
            </span>
          </div>

          <div className="team-sync-profile">
            <div className="team-sync-avatar">
              {user.avatar_url ? (
                <img src={user.avatar_url} alt={user.display_name || user.email} />
              ) : (
                <span>{(user.display_name || user.email).charAt(0).toUpperCase()}</span>
              )}
            </div>
            <div className="team-sync-profile-info">
              <h4 className="team-sync-profile-name">
                {user.display_name || 'Anonymous Writer'}
              </h4>
              <p className="team-sync-profile-email">{user.email}</p>
            </div>
          </div>

          <p className="team-sync-card__body">
            This is how you appear to team members in live co-editing rooms and inline
            comment threads.
          </p>

          <div className="team-sync-actions">
            <DsButton size="sm" variant="default" onClick={() => void logout()}>
              Sign Out from Server
            </DsButton>
          </div>
        </div>
      ) : (
        (!server || isChangingServer) ? (
          <div className="team-sync-card">
            <AccountSignInPanel />
          </div>
        ) : (
          <div className="team-sync-card">
            <div className="team-sync-card__header">
              <h3 className="team-sync-card__title">
                <Users size={16} />
                Collaborator Sign-In
              </h3>
            </div>
            <AccountSignInPanel />
          </div>
        )
      )}

      <p className="team-sync-hint">
        <strong>Editorial Note:</strong> Real-time collaboration synchronizes live editing
        sessions and suggestions across writers. Your documents and version history remain
        safely stored in your Git repository.
      </p>
    </div>
  );
}
