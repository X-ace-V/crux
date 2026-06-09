/**
 * Email channel connect modal — BYOK mailbox.
 *
 * Two steps:
 *   1. Mailbox credentials (agent address + app-password) and the owner's own
 *      address (the only sender allowed to talk to the agent). IMAP/SMTP hosts
 *      are auto-detected from the agent address domain; an Advanced section
 *      lets the user override host/port for custom providers.
 *   2. The backend emails a one-time code from the mailbox to the owner; the
 *      user enters it here to finish connecting and start the IMAP listener.
 */

import { useState, useEffect, useRef, memo } from "react";
import EmailIcon from "../../assets/email-channel.svg";
import { channelsApi } from "../../api/channelsClient";
import { extractErrorMessage } from "../../utils/errors";

interface EmailConnectModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConnected: () => void;
}

type Step = "form" | "code" | "done";

// Best-effort IMAP/SMTP defaults from the mailbox domain. Editable under
// Advanced for anything we don't recognize.
const detectHosts = (address: string): { imapHost: string; smtpHost: string; smtpPort: number } => {
  const domain = (address.split("@")[1] || "").toLowerCase();
  const map: Record<string, { imapHost: string; smtpHost: string; smtpPort: number }> = {
    "gmail.com": { imapHost: "imap.gmail.com", smtpHost: "smtp.gmail.com", smtpPort: 465 },
    "googlemail.com": { imapHost: "imap.gmail.com", smtpHost: "smtp.gmail.com", smtpPort: 465 },
    "outlook.com": { imapHost: "outlook.office365.com", smtpHost: "smtp.office365.com", smtpPort: 587 },
    "hotmail.com": { imapHost: "outlook.office365.com", smtpHost: "smtp.office365.com", smtpPort: 587 },
    "live.com": { imapHost: "outlook.office365.com", smtpHost: "smtp.office365.com", smtpPort: 587 },
    "yahoo.com": { imapHost: "imap.mail.yahoo.com", smtpHost: "smtp.mail.yahoo.com", smtpPort: 465 },
    "icloud.com": { imapHost: "imap.mail.me.com", smtpHost: "smtp.mail.me.com", smtpPort: 587 },
    "me.com": { imapHost: "imap.mail.me.com", smtpHost: "smtp.mail.me.com", smtpPort: 587 },
  };
  if (map[domain]) return map[domain];
  return { imapHost: domain ? `imap.${domain}` : "", smtpHost: domain ? `smtp.${domain}` : "", smtpPort: 465 };
};

const EmailConnectModal = ({ isOpen, onClose, onConnected }: EmailConnectModalProps) => {
  const [step, setStep] = useState<Step>("form");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [agentAddress, setAgentAddress] = useState("");
  const [ownerAddress, setOwnerAddress] = useState("");
  const [password, setPassword] = useState("");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [imapHost, setImapHost] = useState("");
  const [imapPort, setImapPort] = useState(993);
  const [smtpHost, setSmtpHost] = useState("");
  const [smtpPort, setSmtpPort] = useState(465);
  const [hostsTouched, setHostsTouched] = useState(false);
  const [code, setCode] = useState("");

  const onConnectedRef = useRef(onConnected);
  const onCloseRef = useRef(onClose);
  useEffect(() => { onConnectedRef.current = onConnected; }, [onConnected]);
  useEffect(() => { onCloseRef.current = onClose; }, [onClose]);

  // Reset to a clean form each time the modal opens.
  useEffect(() => {
    if (isOpen) {
      setStep("form"); setBusy(false); setError(null);
      setAgentAddress(""); setOwnerAddress(""); setPassword("");
      setShowAdvanced(false); setHostsTouched(false);
      setImapHost(""); setImapPort(993); setSmtpHost(""); setSmtpPort(465);
      setCode("");
    }
  }, [isOpen]);

  // Keep hosts in sync with the agent address until the user edits them.
  useEffect(() => {
    if (hostsTouched) return;
    const d = detectHosts(agentAddress);
    setImapHost(d.imapHost); setSmtpHost(d.smtpHost); setSmtpPort(d.smtpPort);
  }, [agentAddress, hostsTouched]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => { if (e.key === "Escape" && isOpen) onCloseRef.current(); };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isOpen]);

  if (!isOpen) return null;

  const submitConnect = async () => {
    setError(null);
    if (!agentAddress || !ownerAddress || !password || !imapHost || !smtpHost) {
      setError("Fill in the agent email, your email, the app-password, and (under Advanced) the IMAP/SMTP hosts.");
      return;
    }
    setBusy(true);
    try {
      await channelsApi.post("/channels/email/connect", {
        agentAddress, ownerAddress, password, imapHost, imapPort, smtpHost, smtpPort,
      });
      setStep("code");
    } catch (err) {
      setError(extractErrorMessage(err, "Could not connect to the mailbox. Check the credentials and hosts."));
    } finally {
      setBusy(false);
    }
  };

  const submitVerify = async () => {
    setError(null);
    if (!code.trim()) { setError("Enter the code we emailed you."); return; }
    setBusy(true);
    try {
      await channelsApi.post("/channels/email/verify", { code: code.trim() });
      setStep("done");
      onConnectedRef.current();
    } catch (err) {
      setError(extractErrorMessage(err, "That code didn't work. Check it and try again."));
    } finally {
      setBusy(false);
    }
  };

  const inputClass =
    "w-full px-3 py-2 rounded-lg text-sm font-family-satoshi bg-white dark:bg-[#2a2a2a] border border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-primary dark:text-white outline-none focus:border-[#999] dark:focus:border-[#777] transition-colors";
  const labelClass = "block text-xs font-medium text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi mb-1";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center" onClick={onClose}>
      <div className="absolute inset-0 bg-black/60" />
      <div
        className="glass-surface relative w-full max-w-md mx-4 rounded-2xl bg-light-bg dark:bg-dark-input border border-light-sidebar-stroke dark:border-dark-sidebar-stroke p-6 shadow-2xl max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 mb-5">
          <img src={EmailIcon} alt="Email" className="w-7 h-7" />
          <div>
            <h2 className="text-lg font-semibold text-light-text-primary dark:text-white font-family-satoshi">
              Connect Email
            </h2>
            <p className="text-xs text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi">
              {step === "code" ? "Enter the code we emailed you" : "Give your agent its own mailbox"}
            </p>
          </div>
        </div>

        {step === "form" && (
          <div className="space-y-3">
            <div>
              <label className={labelClass}>Agent email address</label>
              <input className={inputClass} type="email" placeholder="my-agent@gmail.com" value={agentAddress}
                onChange={(e) => setAgentAddress(e.target.value.trim())} autoFocus />
              <p className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary mt-1 font-family-satoshi">
                A dedicated mailbox for the agent. Use an app-password (not your login password) if your provider requires one.
              </p>
            </div>
            <div>
              <label className={labelClass}>App-password</label>
              <input className={inputClass} type="password" placeholder="mailbox app-password" value={password}
                onChange={(e) => setPassword(e.target.value)} />
            </div>
            <div>
              <label className={labelClass}>Your email address</label>
              <input className={inputClass} type="email" placeholder="you@example.com" value={ownerAddress}
                onChange={(e) => setOwnerAddress(e.target.value.trim())} />
              <p className="text-[11px] text-light-text-secondary dark:text-dark-text-secondary mt-1 font-family-satoshi">
                The only address allowed to talk to the agent. We'll email a code here to confirm it's you.
              </p>
            </div>

            <button type="button" onClick={() => setShowAdvanced((v) => !v)}
              className="text-xs font-medium font-family-satoshi cursor-pointer text-light-text-secondary dark:text-dark-text-secondary hover:text-light-text-primary dark:hover:text-white transition-colors">
              {showAdvanced ? "Hide" : "Advanced"} (IMAP/SMTP servers)
            </button>

            {showAdvanced && (
              <div className="grid grid-cols-2 gap-3 pt-1">
                <div>
                  <label className={labelClass}>IMAP host</label>
                  <input className={inputClass} value={imapHost}
                    onChange={(e) => { setHostsTouched(true); setImapHost(e.target.value.trim()); }} />
                </div>
                <div>
                  <label className={labelClass}>IMAP port</label>
                  <input className={inputClass} type="number" value={imapPort}
                    onChange={(e) => { setHostsTouched(true); setImapPort(Number(e.target.value) || 993); }} />
                </div>
                <div>
                  <label className={labelClass}>SMTP host</label>
                  <input className={inputClass} value={smtpHost}
                    onChange={(e) => { setHostsTouched(true); setSmtpHost(e.target.value.trim()); }} />
                </div>
                <div>
                  <label className={labelClass}>SMTP port</label>
                  <input className={inputClass} type="number" value={smtpPort}
                    onChange={(e) => { setHostsTouched(true); setSmtpPort(Number(e.target.value) || 465); }} />
                </div>
              </div>
            )}
          </div>
        )}

        {step === "code" && (
          <div className="space-y-3">
            <p className="text-sm text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi">
              We sent a 6-digit code from <strong>{agentAddress}</strong> to <strong>{ownerAddress}</strong>. Enter it below to finish connecting.
            </p>
            <input className={`${inputClass} tracking-[0.4em] text-center text-lg`} inputMode="numeric" maxLength={6}
              placeholder="000000" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} autoFocus />
          </div>
        )}

        {step === "done" && (
          <div className="py-6 flex flex-col items-center justify-center gap-3">
            <div className="w-16 h-16 rounded-full flex items-center justify-center bg-green-500/10">
              <svg className="w-9 h-9 text-green-600 dark:text-green-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
              </svg>
            </div>
            <p className="text-sm font-medium font-family-satoshi text-green-600 dark:text-green-400">Connected!</p>
            <p className="text-xs text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi text-center">
              Email <strong>{agentAddress}</strong> from <strong>{ownerAddress}</strong> to give the agent a task. Reply on a thread to continue that chat.
            </p>
          </div>
        )}

        {error && (
          <p className="mt-3 text-xs text-red-600 dark:text-red-400 font-family-satoshi">{error}</p>
        )}

        <div className="flex justify-end gap-2 mt-5">
          <button onClick={onClose}
            className="px-5 py-2.5 rounded-xl text-sm font-medium border border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-primary dark:text-white hover:bg-gray-50 dark:hover:bg-[#2a2a2a] cursor-pointer transition-colors font-family-satoshi">
            {step === "done" ? "Done" : "Cancel"}
          </button>
          {step === "form" && (
            <button onClick={submitConnect} disabled={busy}
              className="px-5 py-2.5 rounded-xl text-sm font-medium bg-black text-white dark:bg-white dark:text-black cursor-pointer transition-opacity hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed font-family-satoshi">
              {busy ? "Checking..." : "Send code"}
            </button>
          )}
          {step === "code" && (
            <button onClick={submitVerify} disabled={busy}
              className="px-5 py-2.5 rounded-xl text-sm font-medium bg-black text-white dark:bg-white dark:text-black cursor-pointer transition-opacity hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed font-family-satoshi">
              {busy ? "Verifying..." : "Verify & connect"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export default memo(EmailConnectModal);
