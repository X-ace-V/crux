import { useMemo } from 'react';

interface CatAvatarProps {
  state: 'idle' | 'watching' | 'password' | 'success' | 'fail';
  lookAt?: number;
}

const CatAvatar = ({ state, lookAt = 50 }: CatAvatarProps) => {
  const pupilOffset = useMemo(() => ((lookAt - 50) / 50) * 2.5, [lookAt]);

  const showOpenEyes = state === 'idle' || state === 'watching';
  const showSleepingEyes = state === 'password';
  const showHappyEyes = state === 'success';
  const showSadEyes = state === 'fail';

  return (
    <div className="w-24 h-24 rounded-full bg-[#FAF9F5] border border-[#e8e8e4] flex items-center justify-center overflow-hidden">
      <svg viewBox="4 -1 56 38" xmlns="http://www.w3.org/2000/svg" className="w-28 h-28">

        {/* === EAR INNER PINK === */}
        <path d="m16.1667 3 3.1666 9.5-2.1111 7.3889c-1.5573-1.191-3.0052-12.9896-1.0555-16.8889z" fill="#ff90d9"/>
        <path d="m47.8333 3-3.1666 9.5 2.1111 7.3889c1.5573-1.191 3.0052-12.9896 1.0555-16.8889z" fill="#ff90d9"/>

        {/* === HEAD + EARS MAIN SHAPE === */}
        <path d="m44.6667 12.5 3.1666-9.5c-2.1469.0133-5.4333 2.61-7.7326 5.3932a17.6993 17.6993 0 0 0-16.2014 0c-2.2993-2.7832-5.5857-5.3799-7.7326-5.3932l3.1666 9.5c-2.1111 3.1667-4.2222 9.7951-6.3333 12.5 0 0 6.3333 11 19 11s19-11 19-11c-2.1111-2.7049-4.2222-9.3333-6.3333-12.5z" fill="#313b45"/>

        {/* === EAR STRIPES === */}
        <path d="m23.8993 10.0164a19.3952 19.3952 0 0 1 16.2014 0c2.048-2.2391 4.8741-4.3334 6.9856-4.7754l.747-2.241c-2.1469.0133-5.4333 2.61-7.7326 5.3932a17.6993 17.6993 0 0 0-16.2014 0c-2.2993-2.7832-5.5857-5.3799-7.7326-5.3932l.747 2.241c2.1115.442 4.9376 2.5363 6.9856 4.7754z" fill="#576570"/>

        {/* === OPEN EYES (idle, watching) === */}
        <g style={{ opacity: showOpenEyes ? 1 : 0, transition: 'opacity 0.25s ease' }}>
          <path d="m34.6522 23.4965a4.5 4.5 0 0 0 8.6934-2.3294z" fill="#ffde1e"/>
          <path d="m29.3478 23.4965a4.5 4.5 0 1 1-8.6934-2.3294z" fill="#ffde1e"/>
          <g style={{
            transform: `translateX(${state === 'watching' ? pupilOffset : 0}px)`,
            transition: 'transform 0.15s ease-out',
          }}>
            <path d="m40.4478 21.9436a1.8049 1.8049 0 0 1-.9313 2.32c-.8.2144-1.6806-.4767-1.9665-1.5436" fill="#313b45"/>
            <path d="m23.5522 21.9436a1.8049 1.8049 0 0 0 .9313 2.32c.8.2145 1.6806-.4767 1.9665-1.5436" fill="#313b45"/>
          </g>
        </g>

        {/* === SLEEPING EYES (password) === */}
        <g style={{ opacity: showSleepingEyes ? 1 : 0, transition: 'opacity 0.25s ease' }}>
          <path d="M21 23 Q25 19.5 29 23" stroke="#ffde1e" strokeWidth="2.2" fill="none" strokeLinecap="round"/>
          <path d="M35 23 Q39 19.5 43 23" stroke="#ffde1e" strokeWidth="2.2" fill="none" strokeLinecap="round"/>
        </g>

        {/* === HAPPY EYES (success) — ^_^ === */}
        <g style={{ opacity: showHappyEyes ? 1 : 0, transition: 'opacity 0.25s ease' }}>
          <path d="M20.5 24 Q25 17 29.5 24 Q25 20.5 20.5 24 Z" fill="#ffde1e"/>
          <path d="M34.5 24 Q39 17 43.5 24 Q39 20.5 34.5 24 Z" fill="#ffde1e"/>
        </g>

        {/* === SAD EYES (fail) — ∪_∪ === */}
        <g style={{ opacity: showSadEyes ? 1 : 0, transition: 'opacity 0.25s ease' }}>
          <path d="M20.5 21 Q25 28 29.5 21 Q25 24.5 20.5 21 Z" fill="#ffde1e"/>
          <path d="M34.5 21 Q39 28 43.5 21 Q39 24.5 34.5 21 Z" fill="#ffde1e"/>
        </g>

        {/* === NOSE === */}
        <path d="m30 29.0027c0 1.1045 2 2 2 2s2-.8955 2-2-.8954-1-2-1-2-.1046-2 1z" fill="#ff90d9"/>

        {/* === CHEEK BLUSH === */}
        <ellipse cx="21" cy="28" rx="2.5" ry="1.2" fill="#ff90d9" opacity="0.25"/>
        <ellipse cx="43" cy="28" rx="2.5" ry="1.2" fill="#ff90d9" opacity="0.25"/>

        {/* === NORMAL MOUTH === */}
        <g style={{ opacity: (state !== 'success' && state !== 'fail') ? 1 : 0, transition: 'opacity 0.2s ease' }}>
          <path d="M30.8 32 Q32 33.2 33.2 32" stroke="#576570" strokeWidth="0.5" fill="none" strokeLinecap="round"/>
        </g>

        {/* === HAPPY MOUTH === */}
        <g style={{ opacity: state === 'success' ? 1 : 0, transition: 'opacity 0.2s ease' }}>
          <path d="M28.5 31 Q32 37 35.5 31 Z" fill="#ff90d9"/>
        </g>

        {/* === SAD MOUTH === */}
        <g style={{ opacity: state === 'fail' ? 1 : 0, transition: 'opacity 0.2s ease' }}>
          <path d="M29.5 34 Q32 29 34.5 34 Z" fill="#ff90d9"/>
        </g>

        {/* === WHISKERS === */}
        <g stroke="#576570" strokeWidth="0.35" opacity="0.4">
          <line x1="17" y1="28" x2="27" y2="29"/>
          <line x1="16" y1="30" x2="27" y2="30"/>
          <line x1="17" y1="32" x2="27" y2="31"/>
          <line x1="47" y1="28" x2="37" y2="29"/>
          <line x1="48" y1="30" x2="37" y2="30"/>
          <line x1="47" y1="32" x2="37" y2="31"/>
        </g>

      </svg>
    </div>
  );
};

export default CatAvatar;
