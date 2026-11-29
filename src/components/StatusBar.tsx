import React from 'react';
import { CheckCircle2, Loader2 } from 'lucide-react';
import { ACTIVE_MODEL_INFO } from '../lib/models';
import type { ModelStatus } from '../types/redaction';

interface StatusBarProps {
  status: ModelStatus;
  regionCount: number;
}

export const StatusBar: React.FC<StatusBarProps> = ({ status, regionCount }) => {
  const isDownloading = status.phase === 'downloading' || status.phase === 'initializing';
  const isDetecting = status.phase === 'detecting';
  const pct = Math.round(Math.max(0, Math.min(1, status.progress)) * 100);

  return (
    <footer className="statusbar-wrap">
      {isDownloading && (
        <div className="statusbar-active-job">
          <Loader2 size={13} className="spin" style={{ color: 'var(--accent)', flexShrink: 0 }} />
          <strong style={{ color: 'var(--text-primary)', whiteSpace: 'nowrap' }}>
            {status.stageLabel}
          </strong>
          <div className="statusbar-progress-track">
            <div className="statusbar-progress-fill" style={{ width: `${Math.max(4, pct)}%` }} />
          </div>
          <span className="tabular" style={{ fontWeight: 600, color: 'var(--accent)' }}>
            {pct}%
          </span>
          <span
            style={{
              color: 'var(--text-secondary)',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              flex: 1,
            }}
          >
            {status.detailLabel}
          </span>
        </div>
      )}

      <div className="statusbar">
        <div className="statusbar-left">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--text-primary)', fontWeight: 500 }}>
            <span
              className={`status-dot ${
                status.phase === 'ready'
                  ? 'ready'
                  : isDownloading || isDetecting
                    ? 'busy'
                    : status.phase === 'error'
                      ? 'error'
                      : ''
              }`}
            />
            {ACTIVE_MODEL_INFO.name}
          </span>

          <span style={{ color: 'var(--text-tertiary)' }}>·</span>
          <span className="tabular">
            {regionCount} {regionCount === 1 ? 'region' : 'regions'}
          </span>
          <span className="hide-mobile" style={{ color: 'var(--text-tertiary)' }}>·</span>
          <span className="hide-mobile">100% local · Zero uploads</span>
          <span style={{ color: 'var(--text-tertiary)' }}>·</span>
          <a
            href="https://github.com/freedmand/redactor"
            target="_blank"
            rel="noopener noreferrer"
            className="statusbar-link"
          >
            GitHub
          </a>
        </div>

        <div className="statusbar-right">
          {status.phase === 'error' ? (
            <span style={{ color: 'var(--danger)', fontWeight: 500 }}>
              {status.stageLabel}
            </span>
          ) : isDownloading ? (
            <span className="tabular" style={{ color: 'var(--accent)', fontWeight: 500 }}>
              Loading model {pct}%
            </span>
          ) : isDetecting ? (
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                color: 'var(--accent)',
                fontWeight: 500,
              }}
            >
              <Loader2 size={11.5} className="spin" />
              {status.stageLabel}
            </span>
          ) : status.phase === 'ready' ? (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <CheckCircle2 size={12.5} style={{ color: 'var(--success)' }} />
              Ready ({status.device.toUpperCase()})
            </span>
          ) : (
            <span>Initializing local model…</span>
          )}
        </div>
      </div>
    </footer>
  );
};
