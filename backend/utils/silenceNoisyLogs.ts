// utils/silenceNoisyLogs.ts
// Baileys' `libsignal` dependency logs its Signal double-ratchet SessionEntry
// on every encryption-session open/close/migrate (session_record.js etc.) via
// raw console.info/console.warn — flooding remote-channel logs on every
// WhatsApp message AND dumping private key material (privKey, rootKey) into the
// output. It's routine ratchet lifecycle, not error-worthy.
//
// We filter ONLY those exact lines by message prefix. Everything else passes
// through untouched, and console.error is never touched — so real libsignal
// failures (decrypt errors, V1 migration errors) still surface.

const LIBSIGNAL_NOISE_PREFIXES = [
  'Closing session:',
  'Opening session:',
  'Migrating session to:',
  'Removing old closed session:',
  'Session already closed',
  'Session already open',
  'Closing open session in favor of incoming prekey bundle',
  'Decrypted message with closed session.',
];

const isLibsignalNoise = (args: unknown[]): boolean => {
  const first = args[0];
  return typeof first === 'string' && LIBSIGNAL_NOISE_PREFIXES.some((prefix) => first.startsWith(prefix));
};

const filterConsoleMethod = (method: 'info' | 'warn'): void => {
  const original = console[method].bind(console);
  console[method] = (...args: unknown[]): void => {
    if (isLibsignalNoise(args)) return;
    original(...args);
  };
};

filterConsoleMethod('info');
filterConsoleMethod('warn');
