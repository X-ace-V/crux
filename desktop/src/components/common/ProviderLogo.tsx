/** Provider logo badge: a neutral tile (matching the custom-connector rows)
 *  holding the real brand logo when one exists, else the shared McpIdenticon.
 *  Brand logos sit on a white chip so dark/monochrome marks stay visible in both
 *  themes; if a remote logo fails to load it falls back to the identicon. */

import { useState } from "react";
import McpIdenticon from "./McpIdenticon";

interface ProviderLogoProps {
  /** Stable identity — seeds the identicon and labels the image. */
  name: string;
  /** Real brand asset (bundled SVG or remote URL); falls back to an identicon. */
  src?: string;
  /** Pixel size of the square badge (default 40). */
  size?: number;
  /** The src already adapts to the theme (a bundled dark/light pair), so use a
   *  theme-coloured tile instead of forcing a white chip — otherwise a white
   *  dark-theme glyph would vanish on a white background. */
  adaptiveLogo?: boolean;
  /** Extra classes for the badge (e.g. shrink-0). */
  className?: string;
}

const ProviderLogo = ({ name, src, size = 40, adaptiveLogo = false, className = "" }: ProviderLogoProps) => {
  const [failed, setFailed] = useState(false);
  const showLogo = !!src && !failed;
  // Single-colour remote logos need a white chip to stay visible; identicons and
  // theme-adaptive bundled logos sit on the theme tile.
  const themeTile = !showLogo || adaptiveLogo;
  return (
    <div
      className={`rounded-lg overflow-hidden flex items-center justify-center shrink-0 shadow-[0_1px_4px_rgba(0,0,0,0.10)] dark:shadow-none ${themeTile ? "bg-white dark:bg-[#1e1e1e]" : "bg-white"} ${className}`}
      style={{ width: size, height: size }}
    >
      {showLogo ? (
        <img
          src={src}
          alt={name}
          loading="lazy"
          onError={() => setFailed(true)}
          style={{ width: size * 0.6, height: size * 0.6, objectFit: "contain" }}
        />
      ) : (
        <McpIdenticon seed={name} size={size} padding={0.2} className="w-full h-full" />
      )}
    </div>
  );
};

export default ProviderLogo;
