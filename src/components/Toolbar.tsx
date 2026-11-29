import React from 'react';
import {
  Download,
  Eye,
  ImagePlus,
  Moon,
  PanelLeft,
  PanelRight,
  Redo2,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Undo2,
} from 'lucide-react';
import type { CanvasViewMode, LoadedPhoto } from '../types/redaction';

interface ToolbarProps {
  photo: LoadedPhoto | null;
  regionCount: number;
  zoomMode: 'fit' | 'actual';
  onZoomModeChange: (mode: 'fit' | 'actual') => void;
  viewMode: CanvasViewMode;
  onViewModeChange: (mode: CanvasViewMode) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onOpenPhoto: () => void;
  onExport: () => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  leftOpen: boolean;
  rightOpen: boolean;
  onToggleLeft: () => void;
  onToggleRight: () => void;
}

export const Toolbar: React.FC<ToolbarProps> = ({
  photo,
  regionCount,
  zoomMode,
  onZoomModeChange,
  viewMode,
  onViewModeChange,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onOpenPhoto,
  onExport,
  theme,
  onToggleTheme,
  leftOpen,
  rightOpen,
  onToggleLeft,
  onToggleRight,
}) => {
  return (
    <header className="toolbar">
      <div className="toolbar-left">
        <button
          type="button"
          className={`btn btn-ghost btn-icon ${leftOpen ? 'btn-panel-active' : ''}`}
          onClick={onToggleLeft}
          title={leftOpen ? 'Hide Regions sidebar' : 'Show Regions sidebar'}
          aria-label="Toggle Regions sidebar"
        >
          <PanelLeft size={15} />
        </button>

        <div className="app-brand hide-mobile">
          <img
            src="./favicon.svg"
            alt=""
            className="brand-favicon"
            width={22}
            height={22}
            aria-hidden="true"
          />
          <div className="brand-meta">
            <span className="brand-title">{photo ? photo.name : 'Redactor'}</span>
            <span className="brand-subtitle tabular">
              {photo
                ? `${photo.width} × ${photo.height} · ${regionCount} ${regionCount === 1 ? 'region' : 'regions'}`
                : 'Local photo blur & redaction'}
            </span>
          </div>
        </div>
      </div>

      <div className="toolbar-center">
        {!photo ? (
          <span className="mobile-center-title">Redactor</span>
        ) : (
          <>
            <div className="segmented" role="group" aria-label="Preview mode">
              <button
                type="button"
                className={`segmented-btn ${viewMode === 'edit' ? 'active' : ''}`}
                onClick={() => onViewModeChange('edit')}
                title="Show draggable region boxes (E)"
              >
                <SlidersHorizontal size={11.5} />
                <span className="hide-xs">Edit</span>
              </button>
              <button
                type="button"
                className={`segmented-btn ${viewMode === 'final' ? 'active' : ''}`}
                onClick={() => onViewModeChange('final')}
                title="Preview clean final photo with no boxes (P)"
              >
                <Sparkles size={11.5} />
                <span className="hide-xs">Final</span>
              </button>
              <button
                type="button"
                className={`segmented-btn ${viewMode === 'original' ? 'active' : ''}`}
                onClick={() => onViewModeChange('original')}
                title="View unredacted original (or hold Space)"
              >
                <Eye size={11.5} />
                <span className="hide-xs">Original</span>
              </button>
            </div>

            <div className="segmented hide-mobile" role="group" aria-label="Zoom">
              <button
                type="button"
                className={`segmented-btn ${zoomMode === 'fit' ? 'active' : ''}`}
                onClick={() => onZoomModeChange('fit')}
              >
                Fit
              </button>
              <button
                type="button"
                className={`segmented-btn ${zoomMode === 'actual' ? 'active' : ''}`}
                onClick={() => onZoomModeChange('actual')}
              >
                100%
              </button>
            </div>

            <div className="hide-mobile" style={{ display: 'flex', gap: 4 }}>
              <button
                type="button"
                className="btn btn-icon"
                onClick={onUndo}
                disabled={!canUndo}
                title="Undo (⌘Z)"
              >
                <Undo2 size={13} />
              </button>
              <button
                type="button"
                className="btn btn-icon"
                onClick={onRedo}
                disabled={!canRedo}
                title="Redo (⇧⌘Z)"
              >
                <Redo2 size={13} />
              </button>
            </div>
          </>
        )}
      </div>

      <div className="toolbar-right">
        <button
          type="button"
          className="btn btn-ghost btn-icon hide-mobile"
          onClick={onToggleTheme}
          title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
        >
          {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
        </button>

        <button
          type="button"
          className="btn"
          onClick={onOpenPhoto}
          title={photo ? 'Replace Photo' : 'Open Photo'}
        >
          <ImagePlus size={13} />
          <span className="hide-mobile">{photo ? 'Replace Photo' : 'Open Photo'}</span>
        </button>

        <button
          type="button"
          className="btn btn-primary"
          onClick={onExport}
          disabled={!photo}
          title="Export"
        >
          <Download size={13} />
          <span className="hide-xs">Export</span>
        </button>

        <button
          type="button"
          className={`btn btn-ghost btn-icon ${rightOpen ? 'btn-panel-active' : ''}`}
          onClick={onToggleRight}
          title={rightOpen ? 'Hide Style inspector' : 'Show Style inspector'}
          aria-label="Toggle Style inspector"
        >
          <PanelRight size={15} />
        </button>
      </div>
    </header>
  );
};
