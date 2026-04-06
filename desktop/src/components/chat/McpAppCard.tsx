import { memo } from 'react';
import type { McpAppData } from '../../types/chat';
import { ExcalidrawCard, CanvaCard, StitchCard, RemotionCard, GenerativeUICard, WebSearchCard, ImageGenCard } from './interactive-ui-cards';

interface McpAppCardProps {
  app: McpAppData;
}

/** Return true when the app carries enough data to render a meaningful card. */
function hasVisualContent(app: McpAppData): boolean {
  switch (app.appType) {
    case 'image_gen':
      return !!(app.imageUrl || app.imageId || app.toolStatus === 'running');
    case 'web_search':
      return !!((app.results && app.results.length > 0) || (app.images && app.images.length > 0));
    case 'generative_ui':
      return !!(app.html);
    case 'canva':
      return !!(app.thumbnailUrl || (app.candidates && app.candidates.length > 0));
    case 'stitch':
      return !!(app.imageUrl || (app.screens && app.screens.length > 0) || app.code);
    case 'remotion':
      return !!(app.sourceCode || app.bundleUrl || app.videoUrl || (app.files && Object.keys(app.files).length > 0));
    default: {
      // Excalidraw / unknown — need parseable elements
      try {
        const parsed = JSON.parse(app.elements);
        return Array.isArray(parsed) && parsed.length > 0;
      } catch {
        return false;
      }
    }
  }
}

const McpAppCard = ({ app }: McpAppCardProps) => {
  if (!hasVisualContent(app)) return null;

  if (app.appType === 'image_gen') return <ImageGenCard app={app} />;
  if (app.appType === 'web_search') return <WebSearchCard app={app} />;
  if (app.appType === 'generative_ui') return <GenerativeUICard app={app} />;
  if (app.appType === 'canva') return <CanvaCard app={app} />;
  if (app.appType === 'stitch') return <StitchCard app={app} />;
  if (app.appType === 'remotion') return <RemotionCard app={app} />;
  return <ExcalidrawCard app={app} />;
};

export default memo(McpAppCard);
