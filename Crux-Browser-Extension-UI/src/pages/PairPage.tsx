import { usePairing } from '../context/PairingContext';

export default function PairPage() {
  const { pair, isPairing, error } = usePairing();

  return (
    <div className="h-full flex flex-col bg-light-bg overflow-y-auto">
      <div className="flex-1 flex items-center justify-center px-6 pb-8">
        <div className="w-full max-w-md">
          <h1 className="text-3xl font-bold font-satoshi text-black mb-3">
            Connect to Crux
          </h1>
          <p className="text-sm text-black font-satoshi mb-6">
            The extension works with the Crux desktop app on this computer. With the app running, click Connect, then approve the prompt in the app.
          </p>

          <button
            type="button"
            onClick={() => { void pair(); }}
            disabled={isPairing}
            className="w-full py-3.5 rounded-xl bg-black text-white text-sm font-semibold font-satoshi cursor-pointer hover:opacity-90 transition-opacity disabled:opacity-50"
          >
            {isPairing ? 'Waiting for approval in the app...' : 'Connect'}
          </button>

          {error && (
            <p className="text-red-500 text-xs font-satoshi mt-3">{error}</p>
          )}

          {/* The extension is a companion to the desktop app, so a subset of
              new users land here without having Crux installed. */}
          <p className="text-xs text-black/60 font-satoshi mt-6 text-center">
            Don't have the desktop app?{' '}
            <a
              href="https://github.com/X-ace-V/crux/releases/latest"
              target="_blank"
              rel="noreferrer"
              className="underline hover:text-black cursor-pointer"
            >
              Download Crux
            </a>
          </p>
        </div>
      </div>
    </div>
  );
}
