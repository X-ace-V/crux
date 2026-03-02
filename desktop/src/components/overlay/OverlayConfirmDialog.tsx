import { createPortal } from 'react-dom';

interface OverlayConfirmDialogProps {
  isOpen: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

const OverlayConfirmDialog = ({ isOpen, onConfirm, onCancel }: OverlayConfirmDialogProps) => {
  if (!isOpen) return null;

  return createPortal(
    <div className="fixed inset-0 z-[10001] flex items-center justify-center">
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/30" onClick={onCancel} />

      {/* Dialog */}
      <div className="
        relative z-10 overlay-animate-in
        backdrop-blur-2xl bg-white/15 dark:bg-[#1a1a1a]/80
        border border-white/20 dark:border-white/10
        shadow-2xl rounded-2xl px-6 py-5
        min-w-[260px] max-w-[320px]
        font-family-satoshi
      ">
        <p className="text-sm text-light-text-primary dark:text-white mb-4 text-center">
          Switch to desktop app?
        </p>
        <div className="flex items-center justify-center gap-3">
          <button
            onClick={onCancel}
            className="
              px-4 py-1.5 rounded-full text-sm cursor-pointer
              bg-white/10 dark:bg-white/5
              text-light-text-primary dark:text-white/80
              hover:bg-white/20 dark:hover:bg-white/10
              transition-colors
            "
          >
            Cancel
          </button>
          <button
            onClick={onConfirm}
            className="
              px-4 py-1.5 rounded-full text-sm cursor-pointer
              bg-white/25 dark:bg-white/15
              text-light-text-primary dark:text-white
              hover:bg-white/35 dark:hover:bg-white/25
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

export default OverlayConfirmDialog;
