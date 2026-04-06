import { useEffect, useRef, useState, memo} from 'react';
import { getAvatarGif } from '../../utils/avatarRegistry';
import type { AvatarName, AvatarState } from '../../utils/avatarRegistry';

const AVATAR_SIZE = 32;
const WALK_SPEED = 0.1; // Fraction of container width per second while typing.
const RUN_SPEED = 0.18; // Fraction of container width per second while working.

interface AvatarBuddyProps {
  avatarName: AvatarName;
  state: AvatarState;
}

const AvatarBuddy = ({ avatarName, state }: AvatarBuddyProps) => {
  // Preload every animation state for the selected avatar so state changes swap instantly.
  useEffect(() => {
    const states: AvatarState[] = ['idle', 'typing', 'working'];
    states.forEach((s) => {
      const src = getAvatarGif(avatarName, s);
      if (src) {
        const img = new Image();
        img.src = src;
      }
    });
  }, [avatarName]);

  // Track horizontal progress as a normalized 0-1 position across the container.
  const posRef = useRef(1);
  // -1 moves left, 1 moves right.
  const dirRef = useRef<-1 | 1>(-1);
  const rafRef = useRef(0);

  const [pos, setPos] = useState(1);
  // Source sprites face right, so leftward movement mirrors the image.
  const [movingRight, setMovingRight] = useState(false);

  useEffect(() => {
    if (state === 'idle') {
      // Idle avatars stay parked at their last position.
      cancelAnimationFrame(rafRef.current);
      return;
    }

    const speed = state === 'working' ? RUN_SPEED : WALK_SPEED;
    let last = performance.now();

    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;

      let p = posRef.current + dirRef.current * speed * dt;

      // Reverse direction at the container edges instead of teleporting.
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
  }, [state]);

  const src = getAvatarGif(avatarName, state);
  if (!src) return null;

  return (
    <div className="relative w-full pointer-events-none" style={{ height: AVATAR_SIZE }}>
      <img
        src={src}
        alt="avatar buddy"
        draggable={false}
        style={{
          position: 'absolute',
          bottom: 0,
          left: `calc(${pos * 100}% - ${pos * AVATAR_SIZE}px)`,
          width: AVATAR_SIZE,
          height: AVATAR_SIZE,
          transform: movingRight ? 'scaleX(1)' : 'scaleX(-1)',
          imageRendering: 'pixelated',
          transition: 'none',
        }}
      />
    </div>
  );
};

export default memo(AvatarBuddy);
