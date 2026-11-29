import { useEffect, useRef, useState, memo} from 'react';
import { getAvatarGif, isStationaryAvatar, getAvatarLayout } from '../../utils/avatarRegistry';
import type { AvatarName, AvatarState } from '../../utils/avatarRegistry';

const CONTAINER_HEIGHT = 70; // Reserved vertical space above the input bar — constant so layout doesn't jitter when swapping avatars.
const WALK_SPEED = 0.1; // Fraction of container width per second while typing.
const RUN_SPEED = 0.18; // Fraction of container width per second while working.

interface AvatarBuddyProps {
  avatarName: AvatarName;
  state: AvatarState;
}

const AvatarBuddy = ({ avatarName, state }: AvatarBuddyProps) => {
  const stationary = isStationaryAvatar(avatarName);
  const layout = getAvatarLayout(avatarName);

  // Preload every animation state for the selected avatar so state changes swap instantly.
  useEffect(() => {
    (['idle', 'typing', 'working'] as const).forEach((s) => {
      const src = getAvatarGif(avatarName, s);
      if (src) {
        const img = new Image();
        img.src = src;
      }
    });
  }, [avatarName]);

  // --- Movement logic (only for non-stationary avatars) ---
  const posRef = useRef(1);
  const dirRef = useRef<-1 | 1>(-1);
  const rafRef = useRef(0);

  const [pos, setPos] = useState(1);
  const [movingRight, setMovingRight] = useState(false);

  useEffect(() => {
    // Stationary avatars never move.
    if (stationary) return;

    if (state === 'idle') {
      cancelAnimationFrame(rafRef.current);
      return;
    }

    const speed = state === 'working' ? RUN_SPEED : WALK_SPEED;
    let last = performance.now();

    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;

      let p = posRef.current + dirRef.current * speed * dt;

      if (p <= 0) {
        p = 0;
        dirRef.current = 1;
      } else if (p >= 1) {
        p = 1;
        dirRef.current = -1;
      }

      posRef.current = p;
      setPos(p);
      setMovingRight(dirRef.current === 1);

      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafRef.current);
  }, [state, stationary]);

  const src = getAvatarGif(avatarName, state);
  if (!src) return null;

  // Stationary avatars are always pinned to the right end.
  const displayPos = stationary ? 1 : pos;

  return (
    <div className="relative w-full pointer-events-none" style={{ height: CONTAINER_HEIGHT }}>
      <img
        src={src}
        alt="avatar buddy"
        draggable={false}
        style={{
          position: 'absolute',
          bottom: layout.offsetY,
          left: `calc(${displayPos * 100}% - ${displayPos * layout.width}px)`,
          width: layout.width,
          height: layout.height,
          transform: stationary
            ? undefined
            : (movingRight !== !!layout.facesLeft ? 'scaleX(1)' : 'scaleX(-1)'),
          imageRendering: 'pixelated',
          transition: 'none',
        }}
      />
    </div>
  );
};

export default memo(AvatarBuddy);
