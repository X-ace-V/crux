import { useState, useEffect, useRef, useCallback } from "react";
import { QRCodeSVG } from "qrcode.react";
import WhatsAppIcon from "../../assets/whatsapp.svg";

const API_URL = "http://localhost:3000/api";
const POLL_INTERVAL = 2000;

const apiFetch = (url: string) => fetch(url, { credentials: "include" });

interface WhatsAppQRModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConnected: () => void;
}

type ConnectionStatus = "loading" | "waiting_for_scan" | "connected" | "disabled" | "error";

const WhatsAppQRModal = ({ isOpen, onClose, onConnected }: WhatsAppQRModalProps) => {
  const [qrData, setQrData] = useState<string | null>(null);
  const [status, setStatus] = useState<ConnectionStatus>("loading");
  const [error, setError] = useState<string | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const mountedRef = useRef(true);

  const fetchQR = useCallback(async () => {
    if (!mountedRef.current) return;
    try {
      const res = await apiFetch(`${API_URL}/channels/whatsapp/qr`);

      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        console.error("[WhatsAppQR] API error:", res.status, body);
        setStatus("error");
        setError(body.error || `Server returned ${res.status}`);
        return;
      }

      const data = await res.json();
      console.log("[WhatsAppQR] Response:", data);

      if (data.status === "connected") {
        setStatus("connected");
        setQrData(null);
        onConnected();
        return;
      }
      if (data.status === "disabled") {
        setStatus("disabled");
        setError("WhatsApp is not enabled. Set WHATSAPP_ENABLED=true in your backend environment.");
        return;
      }
      if (data.qr) {
        setQrData(data.qr);
        setStatus("waiting_for_scan");
      } else if (status === "loading") {
        // First fetch, QR not ready yet
        setStatus("waiting_for_scan");
      }
    } catch (err) {
      console.error("[WhatsAppQR] Fetch error:", err);
      setStatus("error");
      setError("Failed to connect to backend. Is the server running?");
    }
  }, [onConnected, status]);

  // Fetch + poll
  useEffect(() => {
    if (!isOpen) return;

    mountedRef.current = true;
    setStatus("loading");
    setError(null);
    setQrData(null);

    // Ensure WhatsApp adapter is running, then fetch QR
    const doFetch = async () => {
      try {
        let res = await apiFetch(`${API_URL}/channels/whatsapp/qr`);

        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          console.error("[WhatsAppQR] API error:", res.status, body);
          setStatus("error");
          setError(body.error || `Server returned ${res.status}`);
          return;
        }

        let data = await res.json();
        console.log("[WhatsAppQR] Initial response:", data);

        // If adapter is not running, start it and retry
        if (data.status === "disabled") {
          const connectRes = await fetch(`${API_URL}/channels/whatsapp/connect`, {
            method: "POST",
            credentials: "include",
          });
          if (!connectRes.ok) {
            const body = await connectRes.json().catch(() => ({}));
            setStatus("error");
            setError(body.error || "Failed to start WhatsApp. Check backend logs.");
            return;
          }
          // Re-fetch QR after adapter started
          res = await apiFetch(`${API_URL}/channels/whatsapp/qr`);
          if (!res.ok) {
            setStatus("error");
            setError("Failed to get QR code after starting WhatsApp.");
            return;
          }
          data = await res.json();
        }

        if (data.status === "connected") {
          setStatus("connected");
          setQrData(null);
          onConnected();
          return;
        }
        if (data.qr) {
          setQrData(data.qr);
          setStatus("waiting_for_scan");
        } else {
          setStatus("waiting_for_scan");
        }
      } catch (err) {
        console.error("[WhatsAppQR] Fetch error:", err);
        setStatus("error");
        setError("Failed to connect to backend. Is the server running?");
      }
    };

    doFetch();

    // Poll for QR updates (QR refreshes periodically, and we need to detect connection)
    pollRef.current = setInterval(async () => {
      if (!mountedRef.current) return;
      try {
        const res = await apiFetch(`${API_URL}/channels/whatsapp/qr`);
        if (!res.ok) return;
        const data = await res.json();

        if (data.status === "connected") {
          setStatus("connected");
          setQrData(null);
          onConnected();
          return;
        }
        if (data.qr) {
          setQrData(data.qr);
          setStatus("waiting_for_scan");
        }
      } catch {
        // ignore poll errors
      }
    }, POLL_INTERVAL);

    return () => {
      mountedRef.current = false;
      if (pollRef.current) {
        clearInterval(pollRef.current);
        pollRef.current = null;
      }
    };
  }, [isOpen, onConnected]);

  // Stop polling once connected/errored/disabled
  useEffect(() => {
    if (status === "connected" || status === "error" || status === "disabled") {
      if (pollRef.current) {
        clearInterval(pollRef.current);
        pollRef.current = null;
      }
    }
  }, [status]);

  // Close on Escape
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isOpen) onClose();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center"
      onClick={onClose}
    >
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/60" />

      {/* Modal */}
      <div
        className="relative w-full max-w-sm mx-4 rounded-2xl bg-light-bg dark:bg-dark-input border border-light-sidebar-stroke dark:border-dark-sidebar-stroke p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center gap-3 mb-5">
          <img src={WhatsAppIcon} alt="WhatsApp" className="w-7 h-7" />
          <div>
            <h2 className="text-lg font-semibold text-light-text-primary dark:text-white font-family-satoshi">
              Connect WhatsApp
            </h2>
            <p className="text-xs text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi">
              Scan the QR code with your WhatsApp app
            </p>
          </div>
        </div>

        {/* Content */}
        <div className="flex flex-col items-center">

          {/* Loading */}
          {status === "loading" && (
            <div className="w-52 h-52 rounded-xl bg-white dark:bg-[#2a2a2a] flex items-center justify-center">
              <div className="w-8 h-8 border-2 border-light-text-secondary/30 border-t-[#25D366] rounded-full animate-spin" />
            </div>
          )}

          {/* QR Code */}
          {status === "waiting_for_scan" && qrData && (
            <div className="p-4 rounded-xl bg-white">
              <QRCodeSVG
                value={qrData}
                size={200}
                level="M"
                bgColor="#ffffff"
                fgColor="#000000"
              />
            </div>
          )}

          {/* Waiting but no QR yet */}
          {status === "waiting_for_scan" && !qrData && (
            <div className="w-52 h-52 rounded-xl bg-white dark:bg-[#2a2a2a] flex flex-col items-center justify-center gap-3">
              <div className="w-8 h-8 border-2 border-light-text-secondary/30 border-t-[#25D366] rounded-full animate-spin" />
              <p className="text-xs text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi">
                Generating QR code...
              </p>
            </div>
          )}

          {/* Connected */}
          {status === "connected" && (
            <div className="w-52 h-52 rounded-xl bg-[#25D366]/10 flex flex-col items-center justify-center gap-3">
              <svg className="w-12 h-12 text-[#25D366]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
              </svg>
              <p className="text-sm font-medium text-[#25D366] font-family-satoshi">
                Connected!
              </p>
            </div>
          )}

          {/* Error / Disabled */}
          {(status === "error" || status === "disabled") && (
            <div className="w-full py-8 rounded-xl bg-red-50 dark:bg-red-900/10 flex flex-col items-center justify-center gap-3 px-4">
              <svg className="w-10 h-10 text-red-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4.5c-.77-.833-2.694-.833-3.464 0L3.34 16.5c-.77.833.192 2.5 1.732 2.5z" />
              </svg>
              <p className="text-xs text-red-600 dark:text-red-400 font-family-satoshi text-center">
                {error}
              </p>
            </div>
          )}

          {/* Instructions */}
          {status === "waiting_for_scan" && (
            <div className="mt-4 space-y-1.5">
              <p className="text-xs text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi text-center">
                1. Open WhatsApp on your phone
              </p>
              <p className="text-xs text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi text-center">
                2. Go to Settings → Linked Devices
              </p>
              <p className="text-xs text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi text-center">
                3. Tap "Link a Device" and scan this code
              </p>
            </div>
          )}
        </div>

        {/* Close button */}
        <div className="flex justify-end mt-5">
          <button
            onClick={onClose}
            className="px-5 py-2.5 rounded-xl text-sm font-medium border border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-primary dark:text-white hover:bg-gray-50 dark:hover:bg-[#2a2a2a] cursor-pointer transition-colors font-family-satoshi"
          >
            {status === "connected" ? "Done" : "Cancel"}
          </button>
        </div>
      </div>
    </div>
  );
};

export default WhatsAppQRModal;
