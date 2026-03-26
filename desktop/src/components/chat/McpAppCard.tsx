import type { McpAppData } from '../../types/chat';
import { ExcalidrawCard, CanvaCard, StitchCard, RemotionCard, GenerativeUICard, WebSearchCard, ImageGenCard } from './interactive-ui-cards';

interface McpAppCardProps {
  app: McpAppData;
}

const McpAppCard = ({ app }: McpAppCardProps) => {
  if (app.appType === 'image_gen') return <ImageGenCard app={app} />;
  if (app.appType === 'web_search') return <WebSearchCard app={app} />;
  if (app.appType === 'generative_ui') return <GenerativeUICard app={app} />;
  if (app.appType === 'canva') return <CanvaCard app={app} />;
  if (app.appType === 'stitch') return <StitchCard app={app} />;
  if (app.appType === 'remotion') return <RemotionCard app={app} />;
  return <ExcalidrawCard app={app} />;
};

export default McpAppCard;
