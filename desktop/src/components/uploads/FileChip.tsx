/**
 * Square file thumbnail chip — renders a type-specific preview
 * (text, PDF first-page, video frame, audio icon, or generic doc icon).
 */

import { useMemo, useState, useEffect, useRef, memo} from 'react';
import type { Attachment } from '../../types/chat';
import AudioIcon from '../../assets/audio.svg';
import PdfIcon from '../../assets/pdf-in.svg';
import DocsIcon from '../../assets/docs-in.svg';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

interface FileChipProps {
  attachment: Attachment;
  onRemove?: (id: string) => void;
}

const TEXT_EXTS = new Set([
  'txt', 'md', 'json', 'csv', 'xml', 'html', 'css', 'js', 'ts', 'tsx', 'jsx',
  'py', 'java', 'c', 'cpp', 'rs', 'go', 'rb', 'php', 'sh', 'yaml', 'yml', 'toml',
]);
const VIDEO_EXTS = new Set(['mp4', 'webm', 'mov', 'mpeg', 'avi']);
const AUDIO_EXTS = new Set(['mp3', 'wav']);

/** Read first N chars from a File object */
const readFilePreview = (file: File, maxChars = 400): Promise<string> =>
  new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve((reader.result as string).slice(0, maxChars));
    reader.onerror = () => resolve('');
    reader.readAsText(file.slice(0, maxChars));
  });

/** Renders the first ~20 lines of a text file as a tiny monospace preview. */
const DocPreview = ({ attachment }: { attachment: Attachment }) => {
  const [preview, setPreview] = useState<string>('');

  useEffect(() => {
    if (attachment.file) {
      readFilePreview(attachment.file).then(setPreview);
    }
  }, [attachment.file]);

  const lines = preview
    ? preview.split('\n').slice(0, 20)
    : Array.from({ length: 8 }, () => '');

  return (
    <div className="w-full h-full rounded-lg bg-gray-100 dark:bg-[#2a2a30] shadow-sm flex flex-col overflow-hidden p-1.5">
      <div className="flex-1 overflow-hidden">
        {lines.map((line, i) => (
          <div
            key={i}
            className="text-[4px] leading-[5.5px] text-gray-800 dark:text-gray-300 whitespace-pre overflow-hidden font-mono"
          >
            {line || '\u00A0'}
          </div>
        ))}
      </div>
    </div>
  );
};

/** Renders the first page of a PDF onto a small canvas via pdfjs-dist. */
const PdfPreview = ({ attachment }: { attachment: Attachment }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [rendered, setRendered] = useState(false);

  useEffect(() => {
    let cancelled = false;

    const render = async () => {
      try {
        const pdfjsLib = await import('pdfjs-dist');
        pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

        let data: ArrayBuffer;
        if (attachment.file) {
          data = await attachment.file.arrayBuffer();
        } else if (attachment.url) {
          const res = await fetch(attachment.url, { credentials: 'include' });
          data = await res.arrayBuffer();
        } else return;

        const pdf = await pdfjsLib.getDocument({ data }).promise;
        const page = await pdf.getPage(1);
        const viewport = page.getViewport({ scale: 0.3 });
        const canvas = canvasRef.current;
        if (!canvas || cancelled) return;

        canvas.width = viewport.width;
        canvas.height = viewport.height;
        const ctx = canvas.getContext('2d')!;
        await page.render({ canvas, canvasContext: ctx, viewport }).promise;
        if (!cancelled) setRendered(true);
      } catch {
        // PDF render failed — show fallback
      }
    };

    render();
    return () => { cancelled = true; };
  }, [attachment.file, attachment.url]);

  return (
    <div className="w-full h-full rounded-lg bg-gray-100 dark:bg-[#2a2a30] shadow-sm flex items-center justify-center overflow-hidden">
      <canvas
        ref={canvasRef}
        className={`max-w-full max-h-full object-contain ${rendered ? '' : 'hidden'}`}
      />
      {!rendered && (
        <img src={PdfIcon} alt="PDF" className="w-8 h-8" />
      )}
    </div>
  );
};

/** Video thumbnail — seeks to 0.5s for a better frame than the often-black first frame. */
const VideoPreview = ({ attachment }: { attachment: Attachment }) => {
  const src = useMemo(() => {
    if (attachment.file) return URL.createObjectURL(attachment.file);
    return attachment.url || '';
  }, [attachment.file, attachment.url]);

  return (
    <div className="w-full h-full rounded-lg bg-black/80 overflow-hidden">
      <video
        src={src}
        muted
        preload="metadata"
        className="w-full h-full object-cover"
        onLoadedData={(e) => {
          (e.target as HTMLVideoElement).currentTime = 0.5;
        }}
      />
    </div>
  );
};

/** Static audio icon on a yellow background. */
const AudioPreview = () => (
  <div className="w-full h-full rounded-lg flex items-center justify-center" style={{ backgroundColor: '#ffad1f' }}>
    <img src={AudioIcon} alt="Audio" className="w-8 h-8" />
  </div>
);

const FileChip = ({ attachment, onRemove }: FileChipProps) => {
  const displayName = attachment.file?.name || attachment.name || attachment.id;
  const ext = useMemo(() => (displayName.split('.').pop() || '').toLowerCase(), [displayName]);

  const isVideo = VIDEO_EXTS.has(ext);
  const isAudio = AUDIO_EXTS.has(ext);
  const isPdf = ext === 'pdf';
  const isText = TEXT_EXTS.has(ext);

  let content: React.ReactNode;
  if (isVideo) {
    content = <VideoPreview attachment={attachment} />;
  } else if (isAudio) {
    content = <AudioPreview />;
  } else if (isPdf) {
    content = <PdfPreview attachment={attachment} />;
  } else if (isText) {
    content = <DocPreview attachment={attachment} />;
  } else {
    content = (
      <div className="w-full h-full rounded-lg bg-gray-100 dark:bg-[#2a2a30] shadow-sm flex items-center justify-center">
        <img src={DocsIcon} alt={ext} className="w-8 h-8" />
      </div>
    );
  }

  return (
    <div className="relative group w-full h-full" title={displayName}>
      {content}
      {onRemove && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            onRemove(attachment.id);
          }}
          className="
            absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-black text-white
            flex items-center justify-center text-[10px] opacity-0 group-hover:opacity-100
            transition-opacity cursor-pointer
          "
        >
          ✕
        </button>
      )}
    </div>
  );
};

export default memo(FileChip);
