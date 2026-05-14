// custom-plugin/generative-ui-tools.ts
// Generative UI tool — allows the agent to render interactive HTML/CSS/JS visualizations inline

import { z } from 'zod';

export const generativeUiTools = {
  render_visualization: {
    description: `Render an interactive HTML/CSS/JS visualization inline in the chat.
Use this tool to create charts, diagrams, animations, or any visual content using self-contained HTML.
The HTML is rendered in a secure sandboxed iframe. You can use CDN libraries (Chart.js, D3, etc.).
IMPORTANT: Always provide a marker_id and include {ui_card:MARKER_ID} in your text response EXACTLY ONCE, at the position where the card should appear. NEVER repeat the same marker - duplicates render duplicate cards. If you mention the card again later in your response, refer to it in prose ("the chart above") instead of re-inserting the marker.`,
    args: {
      html: z.string().describe('Self-contained HTML document with inline CSS and JS. Must be a complete HTML page.'),
      title: z.string().optional().describe('Title for the visualization card'),
      description: z.string().optional().describe('Brief description of what the visualization shows'),
      marker_id: z.string().describe('Unique marker ID (e.g., "chart-1"). Use this same ID in your text as {ui_card:chart-1} EXACTLY ONCE to position the card inline. Do NOT repeat the marker - duplicates render duplicate cards.'),
    },
    async execute(args: { html: string; title?: string; description?: string; marker_id: string }) {
      const { html, title, description, marker_id } = args;

      if (!html || html.trim() === '') {
        return 'Error: html content is required.';
      }

      if (!marker_id || marker_id.trim() === '') {
        return 'Error: marker_id is required.';
      }

      return JSON.stringify({
        success: true,
        html,
        title: title || 'Visualization',
        description: description || '',
        marker_id,
      });
    },
  },
};
