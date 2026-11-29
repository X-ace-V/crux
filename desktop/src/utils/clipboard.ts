// Clipboard write that works in every Crux runtime, including packaged builds.
// Packaged Electron loads the renderer over file://, a NON-secure context where
// `navigator.clipboard` is undefined — so a naive writeText fails silently and
// Copy buttons appear broken. Order matters: native Electron bridge first (most
// reliable), then the Web API (dev/secure context), then the legacy execCommand.

const copyViaElectron = async (text: string): Promise<boolean> => {
  const copyText = window.electronAPI?.copyText;
  if (!copyText) return false;
  try {
    return await copyText(text);
  } catch {
    return false;
  }
};

const copyViaWebApi = async (text: string): Promise<boolean> => {
  if (!navigator.clipboard?.writeText) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
};

// Legacy fallback for non-secure contexts without the Electron bridge. Uses a
// detached, off-screen textarea so the page selection/scroll is left untouched.
const copyViaExecCommand = (text: string): boolean => {
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
};

export const copyToClipboard = async (text: string): Promise<boolean> => {
  return (
    (await copyViaElectron(text)) ||
    (await copyViaWebApi(text)) ||
    copyViaExecCommand(text)
  );
};
