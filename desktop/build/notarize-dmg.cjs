// build/notarize-dmg.cjs
// electron-builder `afterAllArtifactBuild` hook.
//
// Why this exists: electron-builder signs + notarizes + staples the .app
// automatically (via `notarize: true`), but it does NOT notarize the .dmg
// wrapper. Apple requires the disk image itself to be notarized, or a user who
// downloads the DMG hits the Gatekeeper "Apple cannot check it for malicious
// software" wall. This hook closes that gap by signing, notarizing, and
// stapling every .dmg artifact.
//
// Re-signing + stapling changes the DMG bytes, so package.json sets
// dmg.writeUpdateInfo=false: no DMG blockmap, and latest-mac.yml lists only the
// zip (all electron-updater uses on macOS), so no published hash goes stale.
//
// Runs only on macOS, and only when Apple credentials are present — so local
// or unsigned builds (and the Windows job) skip it cleanly without failing.
//
// Required env (set in CI via secrets, or your shell locally):
//   APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD, APPLE_TEAM_ID

const { execFileSync } = require('child_process');

/** @param {{ artifactPaths: string[] }} context */
exports.default = async function notarizeDmg(context) {
  if (process.platform !== 'darwin') return;

  const dmgs = (context.artifactPaths || []).filter((p) => p.endsWith('.dmg'));
  if (dmgs.length === 0) return;

  const { APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD, APPLE_TEAM_ID } = process.env;
  if (!APPLE_ID || !APPLE_APP_SPECIFIC_PASSWORD || !APPLE_TEAM_ID) {
    console.log('[notarize-dmg] Apple credentials not set — skipping DMG notarization.');
    return;
  }

  // Find the "Developer ID Application" identity in the keychain (robust to the
  // exact name, which varies by account). electron-builder imported it from
  // CSC_LINK earlier in this same build.
  const identities = execFileSync('security', ['find-identity', '-v', '-p', 'codesigning'], {
    encoding: 'utf8',
  });
  const match = identities.match(/([0-9A-F]{40})\s+"Developer ID Application:[^"]*"/);
  if (!match) {
    throw new Error(
      '[notarize-dmg] No "Developer ID Application" identity found in the keychain — ' +
        'is CSC_LINK / CSC_KEY_PASSWORD set for the macOS job?'
    );
  }
  const identity = match[1];

  const run = (cmd, args) => {
    console.log(`[notarize-dmg] ${cmd} ${args.filter((a) => a !== APPLE_APP_SPECIFIC_PASSWORD).join(' ')}`);
    execFileSync(cmd, args, { stdio: 'inherit' });
  };

  for (const dmg of dmgs) {
    console.log(`[notarize-dmg] processing ${dmg}`);
    run('codesign', ['--force', '--timestamp', '--sign', identity, dmg]);
    run('xcrun', [
      'notarytool', 'submit', dmg,
      '--apple-id', APPLE_ID,
      '--team-id', APPLE_TEAM_ID,
      '--password', APPLE_APP_SPECIFIC_PASSWORD,
      '--wait',
    ]);
    run('xcrun', ['stapler', 'staple', dmg]);
    console.log(`[notarize-dmg] done: ${dmg}`);
  }
};
