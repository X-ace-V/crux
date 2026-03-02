interface AnchorRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

interface MenuSize {
  width: number;
  height: number;
}

interface MenuPosition {
  top: number;
  left: number;
}

const VIEWPORT_PADDING = 8;

/**
 * Calculate viewport-aware menu position relative to an anchor element.
 * Prefers placing above the anchor; flips below if insufficient space.
 * Horizontally aligns to anchor start; shifts left if overflowing.
 */
export function getOverlayMenuPosition(
  anchor: AnchorRect,
  menu: MenuSize,
  gap: number = 8
): MenuPosition {
  // Vertical: prefer above
  let top = anchor.top - menu.height - gap;
  if (top < VIEWPORT_PADDING) {
    // Flip below
    top = anchor.top + anchor.height + gap;
  }
  // Clamp to viewport
  top = Math.max(VIEWPORT_PADDING, Math.min(top, window.innerHeight - menu.height - VIEWPORT_PADDING));

  // Horizontal: align to anchor left
  let left = anchor.left;
  if (left + menu.width > window.innerWidth - VIEWPORT_PADDING) {
    left = window.innerWidth - menu.width - VIEWPORT_PADDING;
  }
  left = Math.max(VIEWPORT_PADDING, left);

  return { top, left };
}
