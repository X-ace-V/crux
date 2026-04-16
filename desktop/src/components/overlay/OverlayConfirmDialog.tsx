import { memo } from 'react';
import { createPortal } from 'react-dom';

interface OverlayConfirmDialogProps {
  isOpen: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

const OverlayConfirmDialog = ({ isOpen, onConfirm, onCancel }: OverlayConfirmDialogProps) => {
  if (!isOpen) return null;

  return createPortal(
    <div className="fixed inset-0 z-10001 flex items-center justify-center pointer-events-auto" data-overlay-interactive>
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/30" onClick={onCancel} />

      {/* Dialog */}
      <div className="
        relative z-10 overlay-animate-in
        bg-neutral-900/95 backdrop-blur-3xl backdrop-saturate-150
        border border-white/20
        shadow-2xl rounded-2xl px-6 py-5
        min-w-65 max-w-[320px]
        font-family-satoshi
      ">
        <p className="text-sm text-white mb-4 text-center">
          Switch to desktop app?
        </p>
        <div className="flex items-center justify-center gap-3">
          <button
            onClick={onCancel}
            className="
              px-4 py-1.5 rounded-full text-sm cursor-pointer
              bg-white/10
              text-white/80
              hover:bg-white/20
              transition-colors
            "
          >
            Cancel
          </button>
          <button
            onClick={onConfirm}
            className="
              px-4 py-1.5 rounded-full text-sm cursor-pointer
              bg-white/25
              text-white
              hover:bg-white/35
              transition-colors font-medium
            "
          >
            Yes
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default memo(OverlayConfirmDialog);
