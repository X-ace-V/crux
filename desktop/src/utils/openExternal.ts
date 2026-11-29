/**
 * Open a URL in the user's native browser.
 * Falls back to window.open in non-Electron environments.
 */
export const openExternalUrl = (url: string) => {
  if (window.electronAPI?.openExternalUrl) {
    window.electronAPI.openExternalUrl(url);
  } else {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
};
