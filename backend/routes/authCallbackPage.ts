// routes/authCallbackPage.ts
// Universal post-authorization landing page served at GET /auth/callback.
// Every OAuth flow (Discord, GitHub, Notion, Telegram, email-verify, ...)
// redirects here via authSuccessRedirect() / authErrorRedirect() so users
// see one consistent success/error screen regardless of provider.
//
// This is a backend-rendered HTML page (not the React AuthCallbackPage in
// the desktop bundle) so it's reachable on the public web at api.crux.org.in
// without a separate frontend deploy. The Electron renderer keeps its own
// AuthCallbackPage for in-app flows; the two pages MUST stay in behavioral
// sync — when you change one, change the other.
//
// Recognized query params:
//   status     = 'success' | 'error'                     (default: success)
//   message    = error subtitle when status=error
//   type       = 'email-verify' | 'signup-continue' | 'telegram-link' | omitted
//   token      = signup-continue completion token (browser→Electron handoff)
//   displayName, botUsername = telegram-link extras for tailored copy

import type { FastifyRequest, FastifyReply } from 'fastify';

const escapeHtml = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

interface CallbackParams {
  status: 'success' | 'error';
  message?: string;
  type?: 'email-verify' | 'signup-continue' | 'telegram-link' | 'telegram-deeplink' | string;
  token?: string;
  displayName?: string;
  botUsername?: string;
}

const resolveCopy = (p: CallbackParams): { heading: string; subtitle: string } => {
  const isSuccess = p.status === 'success';

  if (p.type === 'signup-continue') {
    return isSuccess
      ? { heading: 'Email Verified', subtitle: 'Opening the Crux app to finish your signup…' }
      : { heading: 'Verification Failed', subtitle: p.message || 'The verification link is invalid or expired. Please sign up again.' };
  }

  if (p.type === 'email-verify') {
    return isSuccess
      ? { heading: 'Email Verified', subtitle: 'Your email has been verified. You can return to the Crux app and sign in.' }
      : { heading: 'Verification Failed', subtitle: p.message || 'The verification link is invalid or expired. Please request a new one.' };
  }

  if (p.type === 'telegram-link') {
    if (isSuccess) {
      const name = p.displayName ? `"${p.displayName}"` : 'Your account';
      return {
        heading: 'Telegram Connected',
        subtitle: `${name} is now linked. Return to Telegram and start chatting.`,
      };
    }
    return { heading: 'Authorization Failed', subtitle: p.message || 'We couldn\'t link your Telegram account. Please try again from the bot.' };
  }

  if (p.type === 'telegram-deeplink') {
    return {
      heading: 'Continuing in Crux',
      subtitle: 'Opening your Crux desktop app to finish linking Telegram. You can close this tab once the app takes over.',
    };
  }

  return isSuccess
    ? { heading: 'Authorization Successful', subtitle: 'You can close this window and return to the Crux app.' }
    : { heading: 'Authorization Failed', subtitle: p.message || 'Something went wrong. Please try again.' };
};

const renderPage = (p: CallbackParams): string => {
  const { heading, subtitle } = resolveCopy(p);
  const isSuccess = p.status === 'success';

  // signup-continue success in a browser hands off to the Electron app via
  // the crux:// custom protocol so the user finishes set-password in-app.
  // Mirrors AuthCallbackPage.tsx's `buildDeepLink(token)` behavior.
  const signupHandoffScript = (p.type === 'signup-continue' && isSuccess && p.token)
    ? `setTimeout(function(){ window.location.href = 'crux://set-password?token=' + encodeURIComponent(${JSON.stringify(p.token)}); }, 600);`
    : '';

  // telegram-deeplink: user clicked a Telegram bot link in their browser, has
  // no Crux session cookie there, and needs to be handed off to the desktop
  // app where they ARE signed in. Fire crux://telegram-auth/<token> on load —
  // the React TelegramAuthPage in the Electron app picks it up and completes
  // the link via the local backend's authenticated session.
  const telegramDeeplinkScript = (p.type === 'telegram-deeplink' && p.token)
    ? `setTimeout(function(){ window.location.href = 'crux://telegram-auth/' + encodeURIComponent(${JSON.stringify(p.token)}); }, 400);`
    : '';

  // telegram-link success: optional Open-Telegram CTA when bot username known.
  const telegramCta = (p.type === 'telegram-link' && isSuccess && p.botUsername)
    ? `<a class="btn" href="https://t.me/${escapeHtml(p.botUsername)}">Open Telegram</a>`
    : '';

  // telegram-deeplink fallback: if the user doesn't have Crux installed, the
  // crux:// URL silently fails. Offer a quiet footnote-style download link so
  // the flow doesn't dead-end. Intentionally small — the heading + subtitle
  // are the focus; this is just a backstop for users without the app.
  const telegramDownloadCta = (p.type === 'telegram-deeplink')
    ? `<p class="footnote">Don't have Crux yet? <a href="https://crux.org.in">Download the app</a>.</p>`
    : '';

  // Auto-close timing — matches the React page. Browser tabs opened from a
  // bot link or OAuth popup are transient; the user's real session is the
  // Electron app, polling /link/me to detect connection. Errors stay open
  // so the message remains readable; deeplink stays open so the download
  // fallback is reachable if the OS protocol handler didn't fire.
  const autoCloseMs = isSuccess
    ? (p.type === 'telegram-link' ? 4000 : (p.type === 'telegram-deeplink' ? null : 1500))
    : null;
  const autoCloseScript = autoCloseMs
    ? `setTimeout(function(){ try { window.close(); } catch (e) {} }, ${autoCloseMs});`
    : '';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${escapeHtml(heading)} — Crux</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  *, *::before, *::after { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; height: 100%; }
  body {
    background: #FAF9F5;
    color: #1A1A1A;
    font-family: 'Satoshi', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
    -webkit-font-smoothing: antialiased;
    display: flex; flex-direction: column; min-height: 100vh;
  }
  .topbar { padding: 24px; }
  .logo { font-size: 22px; font-weight: 900; letter-spacing: -0.02em; color: #1A1A1A; }
  main { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 0 24px 80px; }
  h1 { font-size: 34px; font-weight: 900; color: #1A1A1A; margin: 0 0 8px; text-align: center; }
  p.sub { font-size: 15px; color: #6B6B6B; margin: 0; max-width: 460px; text-align: center; line-height: 1.5; }
  p.err { color: #B91C1C; }
  .btn { margin-top: 32px; padding: 12px 24px; border-radius: 12px; background: #1A1A1A; color: #fff; font-size: 14px; font-weight: 600; text-decoration: none; display: inline-block; }
  .btn:hover { opacity: 0.9; }
  .footnote { margin-top: 32px; font-size: 13px; color: #8A8A8A; }
  .footnote a { color: #1A1A1A; text-decoration: underline; }
</style>
</head>
<body>
  <div class="topbar"><span class="logo">Crux</span></div>
  <main>
    <h1>${escapeHtml(heading)}</h1>
    <p class="sub${isSuccess ? '' : ' err'}">${escapeHtml(subtitle)}</p>
    ${telegramCta}
    ${telegramDownloadCta}
  </main>
<script>
${signupHandoffScript}
${telegramDeeplinkScript}
${autoCloseScript}
</script>
</body>
</html>`;
};

export const authCallbackPageRoute = async (
  req: FastifyRequest,
  reply: FastifyReply,
): Promise<void> => {
  const q = (req.query as Record<string, string | undefined>) || {};
  const params: CallbackParams = {
    status: q.status === 'error' ? 'error' : 'success',
    message: q.message,
    type: q.type,
    token: q.token,
    displayName: q.displayName,
    botUsername: q.botUsername,
  };
  reply
    .header('Content-Type', 'text/html; charset=utf-8')
    .header('Cache-Control', 'no-store')
    .send(renderPage(params));
};
