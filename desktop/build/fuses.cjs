// build/fuses.cjs
// electron-builder afterPack hook — flips Electron fuses on the packaged
// binary for tamper-protection:
//   - OnlyLoadAppFromAsar: the binary refuses to load app code from a loose
//     `app/` directory, so nobody can drop modified JS next to the asar.
//   - EnableEmbeddedAsarIntegrityValidation: the asar's header hash is
//     validated at boot; a modified asar refuses to run.
//   - NODE_OPTIONS env + --inspect CLI args are disabled (debugger/injection
//     hardening).
//   - RunAsNode stays ENABLED — backend-spawner.js relies on
//     ELECTRON_RUN_AS_NODE=1 to run the bytecoded backend bundle.
const path = require('path');
const { flipFuses, FuseVersion, FuseV1Options } = require('@electron/fuses');

module.exports = async function afterPack(context) {
  const { appOutDir, packager, electronPlatformName, arch } = context;
  const productFilename = packager.appInfo.productFilename;

  let executablePath;
  if (electronPlatformName === 'win32') {
    executablePath = path.join(appOutDir, `${productFilename}.exe`);
  } else if (electronPlatformName === 'darwin') {
    executablePath = path.join(appOutDir, `${productFilename}.app`, 'Contents', 'MacOS', productFilename);
  } else {
    console.log(`[fuses] skipping unsupported platform: ${electronPlatformName}`);
    return;
  }

  await flipFuses(executablePath, {
    version: FuseVersion.V1,
    // arch 3 === arm64 (electron-builder Arch enum); ad-hoc resign so the
    // flipped binary stays loadable before the real signing step runs.
    resetAdHocDarwinSignature: electronPlatformName === 'darwin' && arch === 3,
    [FuseV1Options.RunAsNode]: true, // REQUIRED by backend-spawner
    [FuseV1Options.OnlyLoadAppFromAsar]: true,
    [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
  });
  console.log(`[fuses] flipped on ${executablePath}`);
};
