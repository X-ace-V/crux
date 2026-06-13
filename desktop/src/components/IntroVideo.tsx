/** Full-screen one-time intro video, shown only on the first-ever app launch.
 *  Calls onFinish when the video ends, on Skip, or on any playback error — so
 *  a missing/corrupt asset can never trap the user on a black screen. The
 *  caller persists the "seen" flag, so this component never renders again. */

import { useEffect, useRef, useState } from 'react';
import introVideo from '../assets/one-time-video/intro-video.mp4';

const IntroVideo = ({ onFinish }: { onFinish: () => void }) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  // Guard so onFinish fires exactly once even if `ended` and a late `error`
  // both arrive (or the user mashes Skip).
  const [done, setDone] = useState(false);

  const finish = () => {
    if (done) return;
    setDone(true);
    onFinish();
  };

  // Autoplay policies allow muted playback without a user gesture; we start
  // muted and unmute once playback actually begins so there's no silent fail.
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    const play = el.play();
    if (play && typeof play.then === 'function') {
      play.then(() => { el.muted = false; }).catch(() => {
        // Autoplay blocked entirely — don't strand the user; move on.
        finish();
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black">
      <video
        ref={videoRef}
        src={introVideo}
        className="w-full h-full object-cover"
        playsInline
        autoPlay
        onEnded={finish}
        onError={finish}
      />
      <button
        onClick={finish}
        className="absolute bottom-6 right-6 px-4 py-2 rounded-lg text-sm font-medium font-family-satoshi text-white/90 bg-white/10 hover:bg-white/20 backdrop-blur-sm transition-colors cursor-pointer"
      >
        Skip
      </button>
    </div>
  );
};

export default IntroVideo;
