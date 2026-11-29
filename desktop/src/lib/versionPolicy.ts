/** Client for the hosted GET /api/version-policy endpoint (public, no auth). */

export interface VersionPolicy {
  minimumVersion: string | null;
  latestVersion: string | null;
}

export const fetchVersionPolicy = async (hostedUrl: string): Promise<VersionPolicy | null> => {
  try {
    const res = await fetch(`${hostedUrl}/api/version-policy`, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const data = await res.json();
    return {
      minimumVersion: typeof data?.minimumVersion === 'string' ? data.minimumVersion : null,
      latestVersion: typeof data?.latestVersion === 'string' ? data.latestVersion : null,
    };
  } catch {
    return null;
  }
};

/** True when current < minimum, comparing dotted segments numerically (non-numeric = 0). */
export const isVersionBelow = (current: string, minimum: string): boolean => {
  const a = current.split('.');
  const b = minimum.split('.');
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const ai = parseInt(a[i], 10) || 0;
    const bi = parseInt(b[i], 10) || 0;
    if (ai !== bi) return ai < bi;
  }
  return false;
};
