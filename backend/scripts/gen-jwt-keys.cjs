// scripts/gen-jwt-keys.cjs
// Generates an RS256 keypair for the hosted↔local JWT bridge (auth/jwtKeys.ts).
// Keys are printed base64-encoded (of the PEM) — single-line, safe to paste
// into Render env vars and the build .env.
//
//   HOSTED (Render): set BOTH HOSTED_JWT_PRIVATE_KEY and HOSTED_JWT_PUBLIC_KEY
//   LOCAL build .env: set ONLY HOSTED_JWT_PUBLIC_KEY
//
// Rotating keys invalidates every existing JWT (users re-login once).
//
// Run:  node scripts/gen-jwt-keys.cjs

const crypto = require('crypto');

const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

const pub = Buffer.from(publicKey).toString('base64');
const priv = Buffer.from(privateKey).toString('base64');

console.log('# ── HOSTED backend (Render) — set BOTH ──');
console.log('HOSTED_JWT_PRIVATE_KEY=' + priv);
console.log('HOSTED_JWT_PUBLIC_KEY=' + pub);
console.log('');
console.log('# ── LOCAL build (.env) — set ONLY this ──');
console.log('HOSTED_JWT_PUBLIC_KEY=' + pub);
