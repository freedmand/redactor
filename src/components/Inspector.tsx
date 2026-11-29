import React from 'react';
import { Copy, Pipette, Trash2, Wand2 } from 'lucide-react';
import type { RedactionRegion, RegionEffect, RegionShape } from '../types/redaction';

interface InspectorProps {
  selectedRegions: RedactionRegion[];
  allRegions: RedactionRegion[];
  defaultEffect: RegionEffect;
  hasPhoto: boolean;
  onUpdateEffect: (patch: Partial<RegionEffect>, commitHistory?: boolean) => void;
  onScrubChange: (scrubbing: boolean) => void;
  onRenameRegion: (id: string, label: string) => void;
  onDuplicateSelected: () => void;
  onDeleteSelected: () => void;
  onApplyToAll: () => void;
  onMatchBackground: () => void;
}

const SWATCHES = [
  { label: 'Black', color: '#000000' },
  { label: 'Charcoal', color: '#3a3a3f' },
  { label: 'White', color: '#f5f5f7' },
  { label: 'Frosted Gray', color: '#8e8e93' },
  { label: 'Navy', color: '#1c2b4a' },
];

export const Inspector: React.FC<InspectorProps> = ({
  selectedRegions,
  allRegions,
  defaultEffect,
  hasPhoto,
  onUpdateEffect,
  onScrubChange,
  onRenameRegion,
  onDuplicateSelected,
  onDeleteSelected,
  onApplyToAll,
  onMatchBackground,
}) => {
  const isSingle = selectedRegions.length === 1;
  const isMulti = selectedRegions.length > 1;
  const editingAll = selectedRegions.length === 0 && allRegions.length > 0;

  const effect: RegionEffect =
    selectedRegions.length > 0
      ? selectedRegions[0].effect
      : editingAll
        ? allRegions[0].effect
        : defaultEffect;

  const setShape = (shape: RegionShape) => onUpdateEffect({ shape }, true);

  return (
    <aside className="inspector">
      <div className="inspector-header">
        <div className="inspector-title-row">
          {isSingle ? (
            <input
              type="text"
              className="inspector-name-input"
              value={selectedRegions[0].label}
              onChange={(e) => onRenameRegion(selectedRegions[0].id, e.target.value)}
              aria-label="Region name"
            />
          ) : (
            <span style={{ fontSize: 13.5, fontWeight: 600 }}>
              {isMulti
                ? `${selectedRegions.length} Regions Selected`
                : editingAll
                  ? `All ${allRegions.length} ${allRegions.length === 1 ? 'Region' : 'Regions'}`
                  : 'Default Redaction Style'}
            </span>
          )}

          {selectedRegions.length > 0 && (
            <div style={{ display: 'flex', gap: 4 }}>
              <button
                type="button"
                className="btn btn-icon btn-sm"
                title="Duplicate (⌘D)"
                onClick={onDuplicateSelected}
              >
                <Copy size={12} />
              </button>
              <button
                type="button"
                className="btn btn-icon btn-sm btn-danger-ghost"
                title="Delete (⌫)"
                onClick={onDeleteSelected}
              >
                <Trash2 size={12} />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Blur Group */}
      <div className="inspector-group">
        <div className="group-header">
          <span className="group-title">Blur</span>
          <button
            type="button"
            role="switch"
            aria-checked={effect.blurEnabled}
            className={`switch ${effect.blurEnabled ? 'on' : ''}`}
            onClick={() =>
              onUpdateEffect(
                {
                  blurEnabled: !effect.blurEnabled,
                  blurStrength: !effect.blurEnabled && effect.blurStrength === 0 ? 62 : effect.blurStrength,
                },
                true
              )
            }
          />
        </div>

        <div className="control-row">
          <div className="control-label-row">
            <span>Strength</span>
            <span className="control-value tabular">{effect.blurStrength}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            value={effect.blurStrength}
            disabled={!effect.blurEnabled}
            className="slider"
            onPointerDown={() => onScrubChange(true)}
            onChange={(e) => onUpdateEffect({ blurStrength: Number(e.target.value) }, false)}
            onPointerUp={() => {
              onScrubChange(false);
              onUpdateEffect({}, true);
            }}
            onPointerCancel={() => onScrubChange(false)}
          />
        </div>
      </div>

      {/* Color Cover Group */}
      <div className="inspector-group">
        <div className="group-header">
          <span className="group-title">Color Cover</span>
          <button
            type="button"
            role="switch"
            aria-checked={effect.coverEnabled}
            className={`switch ${effect.coverEnabled ? 'on' : ''}`}
            onClick={() =>
              onUpdateEffect(
                {
                  coverEnabled: !effect.coverEnabled,
                  coverOpacity: !effect.coverEnabled && effect.coverOpacity === 0 ? 90 : effect.coverOpacity,
                },
                true
              )
            }
          />
        </div>

        <div className="control-row" style={{ opacity: effect.coverEnabled ? 1 : 0.45 }}>
          <div className="control-label-row">
            <span>Color</span>
            <span className="control-value mono" style={{ fontSize: 11 }}>
              {effect.coverColor.toUpperCase()}
            </span>
          </div>
          <div className="swatch-row">
            {SWATCHES.map((s) => (
              <button
                key={s.color}
                type="button"
                title={s.label}
                disabled={!effect.coverEnabled}
                className={`swatch ${
                  effect.coverColor.toLowerCase() === s.color.toLowerCase() ? 'active' : ''
                }`}
                style={{ background: s.color }}
                onClick={() => onUpdateEffect({ coverColor: s.color }, true)}
              />
            ))}

            <label className="color-input-wrap" title="Custom color">
              <input
                type="color"
                value={effect.coverColor}
                disabled={!effect.coverEnabled}
                onChange={(e) => onUpdateEffect({ coverColor: e.target.value }, false)}
                onBlur={() => onUpdateEffect({}, true)}
              />
            </label>

            {hasPhoto && (selectedRegions.length > 0 || editingAll) && (
              <button
                type="button"
                className="btn btn-sm"
                disabled={!effect.coverEnabled}
                onClick={onMatchBackground}
                title="Sample average color around the region border"
              >
                <Pipette size={11.5} />
                Match
              </button>
            )}
          </div>
        </div>

        <div className="control-row">
          <div className="control-label-row">
            <span>Opacity</span>
            <span className="control-value tabular">{effect.coverOpacity}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            value={effect.coverOpacity}
            disabled={!effect.coverEnabled}
            className="slider"
            onPointerDown={() => onScrubChange(true)}
            onChange={(e) => onUpdateEffect({ coverOpacity: Number(e.target.value) }, false)}
            onPointerUp={() => {
              onScrubChange(false);
              onUpdateEffect({}, true);
            }}
            onPointerCancel={() => onScrubChange(false)}
          />
        </div>
      </div>

      {/* Shape & Edges Group (non-jargon terms: Padding & Soft Edges) */}
      <div className="inspector-group">
        <div className="group-header">
          <span className="group-title">Shape &amp; Edges</span>
        </div>

        <div className="segmented" style={{ width: '100%' }}>
          {(['rect', 'rounded', 'oval'] as RegionShape[]).map((s) => (
            <button
              key={s}
              type="button"
              style={{ flex: 1 }}
              className={`segmented-btn ${effect.shape === s ? 'active' : ''}`}
              onClick={() => setShape(s)}
            >
              {s === 'rect' ? 'Box' : s === 'rounded' ? 'Rounded' : 'Oval'}
            </button>
          ))}
        </div>

        <div className="control-row">
          <div className="control-label-row">
            <span>Padding</span>
            <span className="control-value tabular">
              {effect.padding > 0 ? `+${effect.padding}%` : `${effect.padding}%`}
            </span>
          </div>
          <input
            type="range"
            min={-20}
            max={50}
            value={effect.padding}
            className="slider"
            onPointerDown={() => onScrubChange(true)}
            onChange={(e) => onUpdateEffect({ padding: Number(e.target.value) }, false)}
            onPointerUp={() => {
              onScrubChange(false);
              onUpdateEffect({}, true);
            }}
            onPointerCancel={() => onScrubChange(false)}
          />
          <span className="inspector-hint">Expands or tightens coverage past the box edges.</span>
        </div>

        <div className="control-row">
          <div className="control-label-row">
            <span>Soft Edges</span>
            <span className="control-value tabular">{effect.softEdges}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            value={effect.softEdges}
            className="slider"
            onPointerDown={() => onScrubChange(true)}
            onChange={(e) => onUpdateEffect({ softEdges: Number(e.target.value) }, false)}
            onPointerUp={() => {
              onScrubChange(false);
              onUpdateEffect({}, true);
            }}
            onPointerCancel={() => onScrubChange(false)}
          />
          <span className="inspector-hint">Smoothly blends the edge into the photo.</span>
        </div>
      </div>

      {selectedRegions.length > 0 && allRegions.length > 1 && (
        <div className="inspector-group" style={{ borderBottom: 'none' }}>
          <button type="button" className="btn" onClick={onApplyToAll}>
            <Wand2 size={12.5} />
            Apply Style to All {allRegions.length} Regions
          </button>
        </div>
      )}
    </aside>
  );
};
