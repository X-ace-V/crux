import { useEffect, useRef, useState } from 'react';
import { getAvatarGif } from '../../utils/avatarRegistry';
import type { AvatarName, AvatarState } from '../../utils/avatarRegistry';

const AVATAR_SIZE = 32;
const WALK_SPEED = 0.1;  // fraction of container width per second (typing)
const RUN_SPEED = 0.18;  // fraction of container width per second (working)

interface AvatarBuddyProps {
  avatarName: AvatarName;
  state: AvatarState;
}

const AvatarBuddy = ({ avatarName, state }: AvatarBuddyProps) => {
  // Preload all GIF states so transitions are instant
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

  // Position: 0 = left edge, 1 = right edge. Starts at right.
  const posRef = useRef(1);
  // Direction: -1 = heading left, 1 = heading right. Starts heading left.
  const dirRef = useRef<-1 | 1>(-1);
  const rafRef = useRef(0);

  const [pos, setPos] = useState(1);
  // Default GIF faces LEFT, so movingRight=false means no flip needed.
  const [movingRight, setMovingRight] = useState(false);

  useEffect(() => {
    if (state === 'idle') {
      // Stop animation, freeze in place
      cancelAnimationFrame(rafRef.current);
      return;
    }

    const speed = state === 'working' ? RUN_SPEED : WALK_SPEED;
    let last = performance.now();

    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;

      let p = posRef.current + dirRef.current * speed * dt;

      // Bounce off edges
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
          // At pos=0 → left:0; at pos=1 → left:100%-SIZE (right edge)
          left: `calc(${pos * 100}% - ${pos * AVATAR_SIZE}px)`,
          width: AVATAR_SIZE,
          height: AVATAR_SIZE,
          // Default GIF faces right; flip when moving left
          transform: movingRight ? 'scaleX(1)' : 'scaleX(-1)',
          imageRendering: 'pixelated',
          transition: 'none',
        }}
      />
    </div>
  );
};

export default AvatarBuddy;
