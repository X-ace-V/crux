import { memo } from 'react';
/** Full-screen overlay shown while dragging files over the chat area. */

import DragAndDropIcon from '../../assets/Drag-And-Drop.svg';

interface DropOverlayProps {
  visible: boolean;
}

const DropOverlay = ({ visible }: DropOverlayProps) => {
  if (!visible) return null;

  return (
    <div className="fixed inset-0 z-100 flex flex-col items-center justify-center bg-black/60 backdrop-blur-md pointer-events-none">
      <img src={DragAndDropIcon} alt="Drop files" className="w-48 h-48 mb-4 opacity-90" />
      <p className="text-white text-lg font-medium font-family-satoshi">
        Drop files here to add to chat
      </p>
    </div>
  );
};

export default memo(DropOverlay);
