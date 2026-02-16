// utils/oauthCallback.ts

/**
 * Generate HTML page for OAuth callback
 */
export const generateCallbackHTML = (
  success: boolean,
  message: string,
  username?: string,
  service: string = 'github'
): string => {
  return `
<!DOCTYPE html>
<html>
<head>
  <title>${success ? 'Connected!' : 'Connection Failed'}</title>
  <style>
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      display: flex;
      justify-content: center;
      align-items: center;
      min-height: 100vh;
      margin: 0;
      background: ${success ? '#f0fdf4' : '#fef2f2'};
    }
    .container {
      text-align: center;
      padding: 40px;
      background: white;
      border-radius: 16px;
      box-shadow: 0 4px 20px rgba(0,0,0,0.1);
    }
    .icon {
      font-size: 48px;
      margin-bottom: 16px;
    }
    h1 {
      color: ${success ? '#16a34a' : '#dc2626'};
      margin: 0 0 8px 0;
    }
    p {
      color: #666;
      margin: 0;
    }
    .username {
      font-weight: 600;
      color: #333;
    }
    .close-hint {
      margin-top: 24px;
      font-size: 14px;
      color: #999;
    }
  </style>
</head>
<body>
  <div class="container">
    <div class="icon">${success ? '✅' : '❌'}</div>
    <h1>${success ? 'Connected!' : 'Connection Failed'}</h1>
    <p>${message}${username ? ` as <span class="username">@${username}</span>` : ''}</p>
    <p class="close-hint">You can close this window now.</p>
  </div>
  <script>
    // Notify opener window and close
    if (window.opener) {
      window.opener.postMessage({
        type: 'oauth-callback',
        success: ${success},
        service: '${service}'
      }, '*');
      setTimeout(() => window.close(), 2000);
    }
  </script>
</body>
</html>
  `;
};
