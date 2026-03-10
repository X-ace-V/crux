import type { McpAppData } from '../../types/chat';
import { ExcalidrawCard, CanvaCard, StitchCard, RemotionCard, FramerCard } from './interactive-ui-cards';

interface McpAppCardProps {
  app: McpAppData;
}

const McpAppCard = ({ app }: McpAppCardProps) => {
  if (app.appType === 'canva') return <CanvaCard app={app} />;
  if (app.appType === 'stitch') return <StitchCard app={app} />;
  if (app.appType === 'remotion') return <RemotionCard app={app} />;
  if (app.appType === 'framer') return <FramerCard app={app} />;
  return <ExcalidrawCard app={app} />;
};

export default McpAppCard;
