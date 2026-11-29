// scripts/setAdminPassword.ts
// CLI for creating or resetting the analytics-dashboard admin password.
//   npm run admin:set-password
//
// Reads ANALYTICS_DATABASE_URL from the environment (or your .env files via
// the standard env loader). Prompts twice for the new password, bcrypt-hashes
// it with cost factor 12, and upserts the single `admins` row.
//
// Use this for both first-time setup and "I forgot the password" recovery.

import '../config/env.js';
import readline from 'readline';
import { Writable } from 'stream';
import bcrypt from 'bcryptjs';
import { initAnalytics } from '../services/analytics/client.js';
import { upsertAdminPasswordHash } from '../services/analytics/adminStore.js';
import { backendSecret } from '../config/env.js';

const BCRYPT_COST = 12;
const MIN_PASSWORD_LENGTH = 8;

const promptHidden = (question: string): Promise<string> => {
  // Mute stdout while the user types so the password doesn't echo. The
  // `muted` flag is flipped by readline's `keypress` events on \n, but the
  // simplest cross-platform approach is to swallow chunks while collecting.
  let muted = false;
  const mutableStdout = new Writable({
    write(chunk, _encoding, callback) {
      if (!muted) process.stdout.write(chunk);
      callback();
    },
  });

  const rl = readline.createInterface({
    input: process.stdin,
    output: mutableStdout,
    terminal: true,
  });

  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
    muted = true;
  });
};

const main = async (): Promise<void> => {
  if (!backendSecret('ANALYTICS_DATABASE_URL')) {
    console.error('ANALYTICS_DATABASE_URL is not set. Export it and re-run.');
    process.exit(1);
  }

  await initAnalytics();

  const first = await promptHidden('New admin password: ');
  if (first.length < MIN_PASSWORD_LENGTH) {
    console.error(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
    process.exit(1);
  }

  const second = await promptHidden('Confirm password: ');
  if (first !== second) {
    console.error('Passwords do not match.');
    process.exit(1);
  }

  const hash = await bcrypt.hash(first, BCRYPT_COST);
  await upsertAdminPasswordHash(hash);

  console.log('Admin password set. Use it at /admin/login.');
  process.exit(0);
};

main().catch((err) => {
  console.error('Failed to set admin password:', err);
  process.exit(1);
});
