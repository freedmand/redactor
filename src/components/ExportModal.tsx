import React, { useState } from 'react';
import { Check, ClipboardCopy, Download, ShieldAlert, ShieldCheck, X } from 'lucide-react';
import { injectJpegExif } from '../lib/exif';
import { exportRedactedImage } from '../lib/renderer';
import type { LoadedPhoto, RedactionRegion } from '../types/redaction';

interface ExportModalProps {
  photo: LoadedPhoto;
  regions: RedactionRegion[];
  onClose: () => void;
  onSuccess: (message: string) => void;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  photo,
  regions,
  onClose,
  onSuccess,
}) => {
  const [format, setFormat] = useState<'image/png' | 'image/jpeg'>('image/png');
  const [quality, setQuality] = useState(92);
  const [stripExif, setStripExif] = useState(true);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const hasExif = Boolean(photo.exifSegments && photo.exifSegments.length > 0);
  const baseName = photo.name.replace(/\.[^.]+$/, '') || 'photo';
  const ext = format === 'image/png' ? 'png' : 'jpg';

  const handleDownload = async () => {
    setBusy(true);
    try {
      let blob = await exportRedactedImage(photo.bitmap, regions, format, quality / 100);
      if (!stripExif && format === 'image/jpeg' && photo.exifSegments?.length) {
        blob = await injectJpegExif(blob, photo.exifSegments);
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${baseName}-redacted.${ext}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      const exifStatus = stripExif
        ? 'EXIF removed'
        : format === 'image/jpeg' && hasExif
          ? 'EXIF preserved'
          : 'saved';
      onSuccess(`Saved ${baseName}-redacted.${ext} (${photo.width}×${photo.height} · ${exifStatus})`);
      onClose();
    } catch (err) {
      onSuccess(`Export failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = async () => {
    setBusy(true);
    try {
      const blob = await exportRedactedImage(photo.bitmap, regions, 'image/png', 1);
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      setCopied(true);
      onSuccess('Copied redacted photo to clipboard');
      setTimeout(() => setCopied(false), 1800);
    } catch {
      onSuccess('Clipboard copy is not supported in this browser — use Download instead.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span className="modal-title">Export Redacted Photo</span>
          <button type="button" className="row-icon-btn" onClick={onClose} aria-label="Close">
            <X size={15} />
          </button>
        </div>

        <div className="modal-body">
          <div className="control-row">
            <span className="control-label-row">Format</span>
            <div className="segmented" style={{ width: '100%' }}>
              <button
                type="button"
                style={{ flex: 1 }}
                className={`segmented-btn ${format === 'image/png' ? 'active' : ''}`}
                onClick={() => setFormat('image/png')}
              >
                PNG (Lossless)
              </button>
              <button
                type="button"
                style={{ flex: 1 }}
                className={`segmented-btn ${format === 'image/jpeg' ? 'active' : ''}`}
                onClick={() => setFormat('image/jpeg')}
              >
                JPEG (Smaller)
              </button>
            </div>
          </div>

          {format === 'image/jpeg' && (
            <div className="control-row">
              <div className="control-label-row">
                <span>Quality</span>
                <span className="control-value tabular">{quality}%</span>
              </div>
              <input
                type="range"
                min={60}
                max={100}
                value={quality}
                className="slider"
                onChange={(e) => setQuality(Number(e.target.value))}
              />
            </div>
          )}

          <label className="exif-checkbox-row">
            <input
              type="checkbox"
              checked={stripExif}
              onChange={(e) => setStripExif(e.target.checked)}
            />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <span style={{ fontWeight: 500, color: 'var(--text-primary)' }}>
                Remove EXIF &amp; location metadata
              </span>
              <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                {stripExif
                  ? 'Camera info, timestamps, and GPS coordinates will be stripped.'
                  : hasExif
                    ? format === 'image/jpeg'
                      ? 'Original JPEG EXIF metadata will be preserved in the exported file.'
                      : 'Switch format to JPEG to keep original EXIF metadata (PNG does not store JPEG EXIF).'
                    : 'No EXIF metadata was found in the source image.'}
              </span>
            </div>
          </label>

          <div className="privacy-note">
            {stripExif ? (
              <ShieldCheck size={16} style={{ color: 'var(--success)', flexShrink: 0 }} />
            ) : (
              <ShieldAlert size={16} style={{ color: 'var(--warning)', flexShrink: 0 }} />
            )}
            <span className="tabular">
              Full resolution ({photo.width} × {photo.height}). Rendered 100% locally.
            </span>
          </div>
        </div>

        <div className="modal-footer">
          <button type="button" className="btn" onClick={handleCopy} disabled={busy}>
            {copied ? <Check size={13} /> : <ClipboardCopy size={13} />}
            {copied ? 'Copied' : 'Copy Image'}
          </button>
          <button type="button" className="btn btn-primary" onClick={handleDownload} disabled={busy}>
            <Download size={13} />
            {busy ? 'Rendering…' : `Save .${ext.toUpperCase()}`}
          </button>
        </div>
      </div>
    </div>
  );
};
