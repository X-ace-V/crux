// utils/toolParser.ts

import { createLogger } from './logger.js';

const log = createLogger('TOOL_PARSER');

const tryParseJSON = (str: string): any => {
  try { return JSON.parse(str); } catch { return null; }
};

export type ToolStatus = 'pending' | 'running' | 'completed' | 'error' | string;
export type DisplayType = 'terminal' | 'file' | 'diff' | 'patch' | 'list' | 'search' | 'web' | 'todo' | 'mcp_app' | 'raw' | 'default';

export interface ParsedTool {
  tool: string;
  status: ToolStatus;
  displayType: DisplayType;
  data: Record<string, any>;
}

export const parseToolData = (
  toolName: string,
  input: any,
  output: any,
  status: ToolStatus,
  metadata: any
): ParsedTool => {
  const parsed: ParsedTool = {
    tool: toolName,
    status,
    displayType: 'default',
    data: {},
  };

  // Detect image generation tool responses
  if (toolName === 'generate_image') {
    const outputData = typeof output === 'string' ? tryParseJSON(output) : output;
    if (outputData) {
      parsed.displayType = 'mcp_app';
      parsed.data = {
        appType: 'image_gen',
        toolName: toolName,
        prompt: outputData.prompt || input?.prompt || '',
        aspectRatio: outputData.aspectRatio || input?.aspect_ratio || '1:1',
        // tempPath: image saved to temp file by the plugin (read by messageHandlers)
        tempPath: outputData.tempPath || '',
        mimeType: outputData.mimeType || 'image/png',
        imageId: '', // filled by messageHandlers after copying to user dir
        responseText: outputData.responseText || '',
        error: outputData.error || '',
        warning: outputData.warning || '',
        success: outputData.success ?? false,
        textContent: typeof output === 'string' ? output : '',
      };
      return parsed;
    }
  }

  // Detect Excalidraw MCP tool responses (elements JSON in input)
  if (toolName.includes('create_view') && input?.elements) {
    parsed.displayType = 'mcp_app';
    parsed.data = {
      appType: 'excalidraw',
      elements: typeof input.elements === 'string' ? input.elements : JSON.stringify(input.elements),
      toolName: toolName,
      textContent: typeof output === 'string' ? output : '',
    };
    return parsed;
  }

  // Detect Canva MCP tool responses
  if (toolName.includes('canva') || toolName.startsWith('generate-design') || toolName.startsWith('get-design')) {
    const outputData = typeof output === 'string' ? tryParseJSON(output) : output;
    if (outputData) {
      // Shape 1: generate-design → { job: { result: { generated_designs: [{ candidate_id, url, thumbnails }] } } }
      const candidates = outputData?.job?.result?.generated_designs;
      if (Array.isArray(candidates) && candidates.length > 0) {
        parsed.displayType = 'mcp_app';
        parsed.data = {
          appType: 'canva',
          toolName: toolName,
          // Pass all candidates so frontend can show multiple previews
          candidates: candidates.map((c: any) => ({
            candidateId: c.candidate_id || '',
            url: c.url || '',
            thumbnailUrl: c.thumbnails?.[0]?.url || '',
          })),
          // Also set top-level fields from first candidate for simple rendering
          designId: candidates[0].candidate_id || '',
          title: 'Canva',
          editUrl: candidates[0].url || '',
          viewUrl: candidates[0].url || '',
          thumbnailUrl: candidates[0].thumbnails?.[0]?.url || '',
          textContent: typeof output === 'string' ? output : '',
        };
        return parsed;
      }

      // Shape 2: get-design / create-design → { design: { id, urls: { edit_url, view_url }, thumbnail: { url } } }
      const design = outputData?.design || outputData;
      if (design && (design.urls || design.id || design.thumbnail)) {
        parsed.displayType = 'mcp_app';
        parsed.data = {
          appType: 'canva',
          toolName: toolName,
          designId: design.id || '',
          title: 'Canva',
          editUrl: design.urls?.edit_url || '',
          viewUrl: design.urls?.view_url || '',
          thumbnailUrl: design.thumbnail?.url || '',
          textContent: typeof output === 'string' ? output : '',
        };
        return parsed;
      }
    }
  }

  // Detect Stitch MCP tool responses (design images, screen code)
  // Tools: stitch_list_screens, stitch_generate_screen_from_text, stitch_get_screen, etc.
  if (toolName.includes('stitch') || toolName === 'build_site' || toolName === 'get_screen_code' || toolName === 'get_screen_image') {
    const outputData = typeof output === 'string' ? tryParseJSON(output) : output;
    if (outputData) {
      // Normalize screens from Stitch API — two known shapes:
      // Shape A (list_screens): { screens: [{ name, title, screenshot: { downloadUrl }, htmlCode: { downloadUrl } }] }
      // Shape B (generate_screen_from_text): { outputComponents: [{ design: { screens: [...] } }] }
      const rawScreens = outputData?.screens
        || outputData?.outputComponents?.[0]?.design?.screens;
      const normalizedScreens = Array.isArray(rawScreens) ? rawScreens.map((s: any) => ({
        id: s.id || s.name || '',
        name: s.title || s.name || '',
        imageUrl: s.screenshot?.downloadUrl || s.thumbnailScreenshot?.downloadUrl || '',
        codeUrl: s.htmlCode?.downloadUrl || '',
      })) : [];

      // Single screen response (get_screen, get_screen_image)
      const singleImage = outputData?.screenshot?.downloadUrl || outputData?.image_url || outputData?.url || outputData?.imageUrl || outputData?.image;
      const singleCode = outputData?.htmlCode?.downloadUrl || outputData?.code || outputData?.html || outputData?.css;

      // Also detect project list with thumbnails
      const rawProjects = outputData?.projects;
      const projectScreens = Array.isArray(rawProjects) ? rawProjects.filter((p: any) => p.thumbnailScreenshot?.downloadUrl).map((p: any) => ({
        id: p.name || '',
        name: p.title || '',
        imageUrl: p.thumbnailScreenshot?.downloadUrl || '',
        codeUrl: '',
      })) : [];

      // Single-screen response (stitch_get_screen): synthesize a screen entry
      const singleScreenEntry = (normalizedScreens.length === 0 && projectScreens.length === 0 && (singleImage || singleCode))
        ? [{
            id: outputData?.name || '',
            name: outputData?.title || '',
            imageUrl: singleImage || '',
            codeUrl: outputData?.htmlCode?.downloadUrl || '',
            width: outputData?.width || '',
            height: outputData?.height || '',
          }]
        : [];

      const allScreens = normalizedScreens.length > 0
        ? normalizedScreens
        : projectScreens.length > 0
          ? projectScreens
          : singleScreenEntry;
      const firstImageUrl = allScreens[0]?.imageUrl || singleImage || '';

      // Extract numeric project ID for "Open in Stitch" URL
      // Resource names look like "projects/3677573127824787033/screens/..."
      // Search multiple fields: screen id/name, raw screen name, outputData.name, outputData.project
      const candidateNames = [
        allScreens[0]?.id,
        outputData?.name,
        outputData?.project,
        outputData?.projectName,
        rawScreens?.[0]?.name,
        rawScreens?.[0]?.project,
        outputData?.outputComponents?.[0]?.design?.name,
        // Stringify entire output as last resort to find project ID pattern
      ].filter(Boolean);

      let projectId = '';
      for (const name of candidateNames) {
        const match = String(name).match(/projects\/(\d+)/);
        if (match) { projectId = match[1]; break; }
      }

      // Last resort: search the full raw output string for project ID
      if (!projectId && typeof output === 'string') {
        const rawMatch = output.match(/projects\/(\d+)/);
        if (rawMatch) projectId = rawMatch[1];
      }

      const projectUrl = projectId ? `https://stitch.withgoogle.com/projects/${projectId}` : '';
      log.debug(`Stitch projectId extraction: candidates=${JSON.stringify(candidateNames).substring(0, 300)}, projectId=${projectId || 'NONE'}`);

      if (firstImageUrl || allScreens.length > 0 || singleCode) {
        parsed.displayType = 'mcp_app';
        parsed.data = {
          appType: 'stitch',
          toolName: toolName,
          imageUrl: firstImageUrl,
          screens: allScreens,
          code: singleCode || '',
          projectUrl,
          projectId,
          title: 'Stitch',
          textContent: typeof output === 'string' ? output : '',
        };
        log.debug(`${toolName}: screens=${allScreens.length}, imageUrl=${firstImageUrl ? 'YES' : 'NO'}, codeUrl=${allScreens[0]?.codeUrl ? 'YES' : 'NO'}, code=${singleCode ? 'YES' : 'NO'}, projectId=${projectId || 'NONE'}`);
        return parsed;
      }
    }
  }

  // Detect render_visualization (Generative UI) tool
  if (toolName === 'render_visualization') {
    const outputData = typeof output === 'string' ? tryParseJSON(output) : output;
    if (outputData && outputData.success) {
      parsed.displayType = 'mcp_app';
      parsed.data = {
        appType: 'generative_ui',
        html: outputData.html || '',
        title: outputData.title || 'Visualization',
        description: outputData.description || '',
        markerId: outputData.marker_id || '',
        toolName: toolName,
        textContent: typeof output === 'string' ? output : '',
      };
      return parsed;
    }
  }

  // Detect Remotion MCP tool responses
  // remotion-mcp-app exposes one tool: `create_video` (may be prefixed as mcp__remotion__create_video)
  // Only match create_video or remotion_create_video — NOT rule/readme teaching tools
  const isRemotionMcpTool = toolName === 'create_video' || toolName === 'remotion_create_video'
    || toolName === 'mcp__remotion__create_video';
  const isRemotionCodeInWrite = (toolName === 'write' || toolName === 'edit') &&
    input?.content && typeof input.content === 'string' &&
    (input.content.includes('useCurrentFrame') || input.content.includes('from \'remotion\'') || input.content.includes('from "remotion"'));
  if (isRemotionMcpTool || isRemotionCodeInWrite) {
    const outputData = typeof output === 'string' ? tryParseJSON(output) : output;
    // For create_video tool, source code is in input.files (object of filename → code)
    // input.files may be a JSON string — parse it first
    // For write/edit tools, source code is in input.content
    const rawFiles = input?.files;
    const files = typeof rawFiles === 'string' ? (tryParseJSON(rawFiles) || {}) : (rawFiles || {});
    const sourceCode = input?.content || (typeof files === 'object' ? Object.values(files).join('\n\n') : '') || '';
    const filePath = input?.path || input?.filePath || Object.keys(files)[0] || '';
    const compositionId = input?.compositionId || input?.composition_id || 'MainComposition';
    // Detect errors in output (e.g. "Project error: files must be a valid JSON string")
    const hasOutputError = status === 'completed' && typeof output === 'string' && /\b(error|failed)\b/i.test(output);
    const renderStatus = hasOutputError ? 'error' : (outputData?.status || (status === 'completed' ? 'done' : 'pending'));
    const videoUrl = outputData?.videoUrl || outputData?.video_url || outputData?.outputUrl || '';
    const renderId = outputData?.renderId || outputData?.render_id || '';

    // Extract video metadata from tool input (remotion-mcp-app sends these as top-level params)
    let durationInFrames = Number(input?.durationInFrames || input?.duration_in_frames) || 0;
    const fps = Number(input?.fps) || 30;
    const width = Number(input?.width) || 1920;
    const height = Number(input?.height) || 1080;

    // Fallback: parse duration from output text (e.g. "600 frames (~20.0s)")
    if (!durationInFrames && typeof output === 'string') {
      const match = output.match(/(\d+)\s*frames/);
      if (match) durationInFrames = parseInt(match[1]);
    }

    parsed.displayType = 'mcp_app';
    parsed.data = {
      appType: 'remotion',
      toolName: toolName,
      sourceCode: sourceCode,
      files: (typeof files === 'object' && Object.keys(files).length > 0) ? files : undefined,
      filePath: filePath,
      compositionId: compositionId,
      renderStatus: renderStatus,
      videoUrl: videoUrl,
      renderId: renderId,
      durationInFrames: durationInFrames || 150,
      fps,
      width,
      height,
      bundleUrl: compositionId ? `/api/mcp/remotion-bundle/${encodeURIComponent(compositionId)}` : '',
      textContent: typeof output === 'string' ? output : '',
    };
    return parsed;
  }

  // Detect web_search_images tool responses (rich search with images)
  if (toolName === 'web_search_images') {
    const outputData = typeof output === 'string' ? tryParseJSON(output) : output;
    if (outputData && outputData.success) {
      parsed.displayType = 'mcp_app';
      parsed.data = {
        appType: 'web_search',
        query: outputData.query || input?.query || '',
        topic: outputData.topic || input?.topic || 'general',
        results: (outputData.results || []).map((r: any) => ({
          title: r.title || '',
          url: r.url || '',
          content: r.content || '',
          publishedDate: r.publishedDate || '',
          domain: r.domain || '',
          favicon: r.favicon || '',
        })),
        images: (outputData.images || []).map((img: any) => ({
          url: img.url || '',
          description: img.description || '',
        })),
        toolName,
        textContent: typeof output === 'string' ? output : '',
      };
      return parsed;
    }
  }

  switch (toolName) {
    case 'bash':
      parsed.displayType = 'terminal';
      parsed.data = {
        command: input?.command || input?.cmd || '',
        cwd: input?.cwd || '',
        stdout: output?.stdout || output?.output || (typeof output === 'string' ? output : ''),
        stderr: output?.stderr || '',
        exitCode: output?.exitCode ?? output?.code ?? null,
      };
      break;

    case 'read':
      parsed.displayType = 'file';
      parsed.data = {
        filePath: input?.path || input?.filePath || '',
        startLine: input?.startLine || null,
        endLine: input?.endLine || null,
        content: output?.content || (typeof output === 'string' ? output : ''),
      };
      break;

    case 'write':
      parsed.displayType = 'file';
      parsed.data = {
        filePath: input?.path || input?.filePath || '',
        content: input?.content || '',
        operation: 'created',
      };
      break;

    case 'edit':
      parsed.displayType = 'diff';
      parsed.data = {
        filePath: input?.filePath || input?.path || '',
        oldString: input?.oldString || input?.oldText || input?.old || '',
        newString: input?.newString || input?.newText || input?.new || '',
        diff: metadata?.diff || '',
        filediff: metadata?.filediff || null,
        additions: metadata?.filediff?.additions || 0,
        deletions: metadata?.filediff?.deletions || 0,
      };
      break;

    case 'patch':
      parsed.displayType = 'diff';
      parsed.data = {
        filePath: input?.path || input?.filePath || '',
        patch: input?.patch || input?.diff || '',
      };
      break;

    case 'glob':
      parsed.displayType = 'list';
      parsed.data = {
        pattern: input?.pattern || '',
        matches: Array.isArray(output) ? output : (output?.files || output?.matches || []),
      };
      break;

    case 'grep':
      parsed.displayType = 'search';
      parsed.data = {
        pattern: input?.pattern || '',
        path: input?.path || '',
        matches: Array.isArray(output) ? output : (output?.matches || []),
      };
      break;

    case 'list':
      parsed.displayType = 'list';
      parsed.data = {
        path: input?.path || '',
        entries: Array.isArray(output) ? output : (output?.entries || output?.files || []),
      };
      break;

    case 'webfetch':
      parsed.displayType = 'web';
      parsed.data = {
        url: input?.url || '',
        content: output?.content || output?.body || (typeof output === 'string' ? output : ''),
        status: output?.status || null,
      };
      break;

    case 'todowrite':
      parsed.displayType = 'todo';
      parsed.data = {
        todos: input?.todos || input?.items || [],
      };
      break;

    case 'todoread':
      parsed.displayType = 'todo';
      parsed.data = {
        todos: output?.todos || output?.items || (Array.isArray(output) ? output : []),
      };
      break;

    case 'web_search':
      parsed.displayType = 'web';
      parsed.data = {
        query: input?.query || '',
        maxResults: input?.max_results || 5,
        searchDepth: input?.search_depth || 'basic',
        topic: input?.topic || 'general',
        results: parseWebSearchResults(output),
        rawOutput: typeof output === 'string' ? output : '',
      };
      break;

    case 'analyze_image':
      parsed.displayType = 'raw';
      const analysisOutput = typeof output === 'string' ? output : JSON.stringify(output || '');
      parsed.data = {
        source: input?.source || '',
        prompt: input?.prompt || 'Analyze this image in detail',
        analysis: analysisOutput,
        error: analysisOutput.includes?.('Error:') ? analysisOutput : null,
      };
      break;

    case 'find_skills':
      parsed.displayType = 'list';
      parsed.data = {
        skillCount: parseSkillCount(output),
        skills: parseSkillsList(output),
        rawOutput: typeof output === 'string' ? output : '',
      };
      break;

    case 'use_skill':
      parsed.displayType = 'raw';
      const outputStr = typeof output === 'string' ? output : JSON.stringify(output || '');
      parsed.data = {
        skillName: input?.skill_name || '',
        content: outputStr,
        loaded: outputStr && !outputStr.includes('Skill not found'),
        error: outputStr.includes?.('not found') || outputStr.includes?.('Error:') ? outputStr : null,
      };
      break;


    default:
      parsed.displayType = 'raw';
      parsed.data = { input, output };
  }

  return parsed;
};

/**
 * Parse web search results from Tavily output
 */
const parseWebSearchResults = (output: any): any[] => {
  if (!output || typeof output !== 'string') return [];

  const results: any[] = [];
  const lines = output.split('\n');

  let currentResult: any = null;

  for (const line of lines) {
    // Match pattern: [1] Title
    const titleMatch = line.match(/^\[(\d+)\]\s+(.+)$/);
    if (titleMatch) {
      if (currentResult) results.push(currentResult);
      currentResult = {
        index: parseInt(titleMatch[1]),
        title: titleMatch[2].trim(),
        url: '',
        snippet: '',
      };
      continue;
    }

    // Match pattern: URL: https://...
    const urlMatch = line.match(/^\s*URL:\s+(.+)$/);
    if (urlMatch && currentResult) {
      currentResult.url = urlMatch[1].trim();
      continue;
    }

    // Snippet is the rest (not empty lines)
    if (currentResult && line.trim() && !line.includes('---') && !line.includes('Quick Answer')) {
      currentResult.snippet = line.trim();
    }
  }

  if (currentResult) results.push(currentResult);

  return results;
};

/**
 * Parse skill count from find_skills output
 */
const parseSkillCount = (output: any): number => {
  if (!output || typeof output !== 'string') return 0;

  const match = output.match(/Available Skills \((\d+)\)/);
  return match ? parseInt(match[1]) : 0;
};

/**
 * Parse skills list from find_skills output
 */
const parseSkillsList = (output: any): any[] => {
  if (!output || typeof output !== 'string') return [];

  const skills: any[] = [];
  const lines = output.split('\n');

  let currentSkill: any = null;

  for (const line of lines) {
    // Match pattern: 1. skill-name
    const skillMatch = line.match(/^(\d+)\.\s+(.+)$/);
    if (skillMatch) {
      if (currentSkill) skills.push(currentSkill);
      currentSkill = {
        index: parseInt(skillMatch[1]),
        name: skillMatch[2].trim(),
        description: '',
      };
      continue;
    }

    // Description is indented line after skill name
    if (currentSkill && line.trim() && !line.includes('Use the use_skill')) {
      currentSkill.description = line.trim();
    }
  }

  if (currentSkill) skills.push(currentSkill);

  return skills;
};
