import React from 'react';
import { X } from 'lucide-react';

interface ToastProps {
  message: string | null;
  onDismiss: () => void;
}

export const Toast: React.FC<ToastProps> = ({ message, onDismiss }) => {
  if (!message) return null;
  return (
    <div className="toast-container" role="status" aria-live="polite">
      <div className="toast-pill">
        <span>{message}</span>
        <button type="button" className="row-icon-btn" onClick={onDismiss} aria-label="Dismiss">
          <X size={13} />
        </button>
      </div>
    </div>
  );
};
