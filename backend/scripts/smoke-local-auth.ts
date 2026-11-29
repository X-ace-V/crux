// scripts/smoke-local-auth.ts
// Smoke test for the local install-token auth + slug adoption rule:
//   npx tsx scripts/smoke-local-auth.ts
// Runs against throwaway temp dirs; never touches the real Crux data dir.

import fs from 'fs';
import os from 'os';
import path from 'path';

const tmp = (label: string) => fs.mkdtempSync(path.join(os.tmpdir(), `crux-smoke-${label}-`));
process.env.CRUX_DATA_DIR = tmp('data');
process.env.CRUX_LOCAL_TOKEN = 'a'.repeat(64);

let failed = 0;
const check = (name: string, cond: boolean) => {
  console.log(`${cond ? '✓' : '✗ FAIL'} ${name}`);
  if (!cond) failed++;
};

const makeUserDir = (dataDir: string, slug: string) => {
  fs.mkdirSync(path.join(dataDir, slug), { recursive: true });
  fs.writeFileSync(path.join(dataDir, slug, 'crux.db'), '');
};

const fakeReply = () => {
  const reply = { statusCode: 200, sent: false, code(c: number) { reply.statusCode = c; return reply; }, send() { reply.sent = true; return reply; } };
  return reply;
};

const run = async (headers: Record<string, string>, query: Record<string, string> = {}, method = 'GET') => {
  const { validateLocalToken } = await import('../auth/localTokenValidator.js');
  const req: any = { headers, query, method };
  const reply = fakeReply();
  await validateLocalToken(req, reply as any);
  return { status: reply.statusCode, user: req.authUser };
};

const main = async () => {
  const { resolveLocalSlug } = await import('../auth/localTokenValidator.js');

  // Slug adoption
  const none = tmp('none');
  fs.mkdirSync(path.join(none, '.system'));
  makeUserDir(none, '.hidden');
  check('no user folders -> local', resolveLocalSlug(none) === 'local');
  makeUserDir(none, 'someone');
  check('persisted choice is reused', resolveLocalSlug(none) === 'local');

  const one = tmp('one');
  makeUserDir(one, 'old-hosted-slug');
  fs.mkdirSync(path.join(one, 'not-a-user')); // no crux.db
  check('one user folder -> adopted', resolveLocalSlug(one) === 'old-hosted-slug');
  check('choice persisted to .local-slug', fs.readFileSync(path.join(one, '.local-slug'), 'utf8').trim() === 'old-hosted-slug');
  check('data folder not moved', fs.existsSync(path.join(one, 'old-hosted-slug', 'crux.db')));

  const many = tmp('many');
  makeUserDir(many, 'older');
  makeUserDir(many, 'newer');
  const past = new Date(Date.now() - 60_000);
  for (const p of ['older', 'older/crux.db']) fs.utimesSync(path.join(many, p), past, past);
  check('several user folders -> most recent', resolveLocalSlug(many) === 'newer');

  // Token check
  const token = 'a'.repeat(64);
  check('install token scrubbed from env', process.env.CRUX_LOCAL_TOKEN === undefined);
  const ok = await run({ authorization: `Bearer ${token}` });
  check('correct bearer -> identity', ok.status === 200 && ok.user?.slug === 'local' && ok.user?.device === 'desktop');
  check('correct ?token= on GET -> identity', (await run({}, { token })).status === 200);
  check('?token= on POST -> 401', (await run({}, { token }, 'POST')).status === 401);
  check('missing token -> 401', (await run({})).status === 401);
  check('wrong token (same length) -> 401', (await run({ authorization: `Bearer ${'b'.repeat(64)}` })).status === 401);
  check('different-length token -> 401', (await run({ authorization: 'Bearer short' })).status === 401);

  if (failed > 0) {
    console.error(`\n${failed} check(s) failed`);
    process.exit(1);
  }
  console.log('\nall local-auth checks passed');
};

void main();
