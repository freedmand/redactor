import React from 'react';
import { Eye, EyeOff, PlusSquare, Sparkles, Trash2 } from 'lucide-react';
import { QUICK_DETECT_PROMPTS } from '../lib/models';
import type { RedactionRegion } from '../types/redaction';

interface SidebarProps {
  hasPhoto: boolean;
  isBusy: boolean;
  regions: RedactionRegion[];
  selectedIds: Set<string>;
  drawMode: boolean;
  onToggleDrawMode: () => void;
  onQuickDetect: (prompt: string) => void;
  onSelectRegion: (id: string, additive: boolean) => void;
  onToggleVisible: (id: string) => void;
  onDeleteRegion: (id: string) => void;
  onClearAll: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  hasPhoto,
  isBusy,
  regions,
  selectedIds,
  drawMode,
  onToggleDrawMode,
  onQuickDetect,
  onSelectRegion,
  onToggleVisible,
  onDeleteRegion,
  onClearAll,
}) => {
  return (
    <aside className="sidebar">
      <div className="sidebar-section">
        <div className="section-header">
          <span className="section-title">Quick Detect</span>
          <Sparkles size={12} style={{ color: 'var(--text-tertiary)' }} />
        </div>
        <div className="chip-grid">
          {QUICK_DETECT_PROMPTS.map((item) => (
            <button
              key={item.label}
              type="button"
              className="chip"
              disabled={!hasPhoto || isBusy}
              onClick={() => onQuickDetect(item.prompt)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      <div className="sidebar-section grow">
        <div className="section-header">
          <span className="section-title">Regions</span>
          {regions.length > 0 && <span className="count-pill tabular">{regions.length}</span>}
        </div>

        <div className="region-list">
          {regions.length === 0 ? (
            <div className="sidebar-empty">
              {hasPhoto
                ? 'Describe what to hide below, tap a quick chip, or draw a box directly on the photo.'
                : 'Open a photo to detect or draw redaction regions.'}
            </div>
          ) : (
            regions.map((region) => {
              const isSelected = selectedIds.has(region.id);
              const modeParts: string[] = [];
              if (region.effect.blurEnabled) modeParts.push('Blur');
              if (region.effect.coverEnabled) modeParts.push('Cover');
              const modeSummary = modeParts.length > 0 ? modeParts.join(' + ') : 'None';

              return (
                <div
                  key={region.id}
                  className={`region-row ${isSelected ? 'selected' : ''} ${
                    !region.visible ? 'hidden-region' : ''
                  }`}
                  onClick={(e) => onSelectRegion(region.id, e.shiftKey || e.metaKey || e.ctrlKey)}
                >
                  <button
                    type="button"
                    className="row-icon-btn"
                    title={region.visible ? 'Hide region' : 'Show region'}
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleVisible(region.id);
                    }}
                  >
                    {region.visible ? <Eye size={13} /> : <EyeOff size={13} />}
                  </button>

                  <div className="region-row-main">
                    <span className="region-row-label">{region.label}</span>
                    <span className="region-row-sub tabular">
                      {modeSummary}
                      {typeof region.confidence === 'number'
                        ? ` · ${Math.round(region.confidence * 100)}%`
                        : ''}
                    </span>
                  </div>

                  <span className={`region-badge ${region.source === 'ai' ? 'ai' : ''}`}>
                    {region.source === 'ai' ? 'AI' : 'Draw'}
                  </span>

                  <button
                    type="button"
                    className="row-icon-btn"
                    title="Remove region"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteRegion(region.id);
                    }}
                  >
                    <Trash2 size={12.5} />
                  </button>
                </div>
              );
            })
          )}
        </div>

        <div className="sidebar-footer-actions">
          <button
            type="button"
            className={`btn btn-sm ${drawMode ? 'btn-active' : ''}`}
            style={{ flex: 1 }}
            disabled={!hasPhoto}
            onClick={onToggleDrawMode}
          >
            <PlusSquare size={12.5} />
            {drawMode ? 'Drawing…' : 'Draw Region'}
          </button>

          {regions.length > 0 && (
            <button
              type="button"
              className="btn btn-sm btn-danger-ghost"
              onClick={onClearAll}
              title="Remove all regions"
            >
              Clear
            </button>
          )}
        </div>
      </div>
    </aside>
  );
};
