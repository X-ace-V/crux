/**
 * Map raw backend tool names to natural-language labels for the desktop chat
 * + overlay status indicators. Only tools we explicitly own are mapped.
 * Anything not in the map renders as its raw name (no `Using tool` prefix).
 */

const NATURAL_TOOL_NAMES: Record<string, string> = {
  render_visualization: 'Generating visualization',
  generate_image: 'Generating image',
  analyze_media: 'Analyzing media',
  search_past_chats: 'Searching past conversations',
  recall_about_user: 'Recalling memory',
  recall_sessions: 'Reviewing past sessions',
  find_skills: 'Discovering skills',
  use_skill: 'Applying skill',
  web_search_images: 'Searching images',
};

export const getToolDisplayLabel = (rawName: string | undefined | null): string => {
  if (!rawName) return '';
  return NATURAL_TOOL_NAMES[rawName.toLowerCase()] ?? rawName;
};
