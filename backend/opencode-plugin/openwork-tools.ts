// opencode-plugin/openwork-tools.ts
import type { Plugin } from '@opencode-ai/plugin';
import { tavily } from '@tavily/core';
import { z } from 'zod';
import { loadAllSkills, loadSkill } from '../services/skills.js';
import { browserTools } from './browser-tools.js';

export const OpenWorkToolsPlugin: Plugin = async () => {
  const tavilyKey = process.env.TAVILY_API_KEY;
  const geminiKey = process.env.GEMINI_API_KEY;

  if (!tavilyKey) {
    console.warn('[OPENWORK PLUGIN] TAVILY_API_KEY not set - web_search tool disabled');
  }

  if (!geminiKey) {
    console.warn('[OPENWORK PLUGIN] GEMINI_API_KEY not set - analyze_image tool disabled');
  }

  const tvly = tavilyKey ? tavily({ apiKey: tavilyKey }) : null;

  return {
    tool: {
      // Browser automation tools
      ...browserTools,

      // Web Search Tool
      web_search: {
        description: `Search the web for current information, news, documentation, or answers to questions.
Returns relevant URLs with titles and snippets.
After getting results, use the built-in webfetch tool to retrieve full content from specific URLs if needed.`,
        args: {
          query: z.string().describe('The search query'),
          max_results: z
            .number()
            .min(1)
            .max(10)
            .optional()
            .describe('Maximum number of results (1-10, default: 5)'),
          search_depth: z
            .enum(['basic', 'advanced'])
            .optional()
            .describe('Search depth - use "advanced" for complex queries'),
          topic: z
            .enum(['general', 'news'])
            .optional()
            .describe('Topic filter - use "news" for recent events'),
        },
        async execute(args: {
          query: string;
          max_results?: number;
          search_depth?: 'basic' | 'advanced';
          topic?: 'general' | 'news';
        }) {
          if (!tvly) {
            return 'Error: TAVILY_API_KEY not set - web search unavailable';
          }

          try {
            const results = await tvly.search(args.query, {
              maxResults: args.max_results || 5,
              searchDepth: args.search_depth || 'basic',
              topic: args.topic || 'general',
              includeAnswer: true,
            });

            if (!results.results || results.results.length === 0) {
              return `No results found for: "${args.query}"`;
            }

            const formatted = results.results
              .map(
                (r, i) =>
                  `[${i + 1}] ${r.title}\n    URL: ${r.url}\n    ${r.content || 'No snippet available'}`
              )
              .join('\n\n');

            let output = '';

            if (results.answer) {
              output += `Quick Answer: ${results.answer}\n\n`;
            }

            output += `Search Results:\n${formatted}`;
            output += `\n\n---\nTip: Use the webfetch tool with any URL above to get full page content.`;

            return output;
          } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            console.error('[WEB_SEARCH] Error:', message);
            return `Search failed: ${message}`;
          }
        },
      },

      // Image Analysis Tool
      analyze_image: {
        description: `Analyze an image from a FILE PATH or WEB URL only.

IMPORTANT: Do NOT use this tool if an image was attached/uploaded directly in the user's message!
Images attached to messages are already visible to you - just describe them directly without calling this tool.

Only use this tool when:
- User references a local file path (e.g., "./screenshot.png", "/home/user/image.jpg")
- User provides a web URL (e.g., "https://example.com/image.png")
- User asks you to analyze an image that exists in the project directory

Do NOT use this tool when:
- An image was uploaded/attached with the user's message (you can see it directly)
- You're asked about an image that's already in the conversation context`,
        args: {
          source: z
            .string()
            .describe('Image source: file path OR web URL only (NOT for inline/attached images)'),
          prompt: z
            .string()
            .optional()
            .describe('Specific question about the image (default: general analysis)'),
        },
        async execute(args: { source: string; prompt?: string }, context: { directory?: string; worktree?: string }) {
          const { source, prompt } = args;

          if (!source || source.trim() === '') {
            return 'Error: Image source is required';
          }

          if (!geminiKey) {
            return 'Error: GEMINI_API_KEY not set';
          }

          // Reject hallucinated/internal URLs
          if (source.includes('gemini.google.com/api/') || 
              source.includes('generativelanguage.googleapis.com') ||
              source.includes('googleusercontent.com')) {
            return 'Error: This appears to be an internal/temporary URL. If an image was attached to the message, please analyze it directly without using this tool - you can already see it.';
          }

          try {
            let imageData: string;
            let mimeType = 'image/png';

            // Detect source type and convert to base64
            if (source.startsWith('http://') || source.startsWith('https://')) {
              // URL - fetch and convert
              const res = await fetch(source);
              if (!res.ok) {
                return `Error: Failed to fetch image (${res.status} ${res.statusText}). If the image was attached to your message, I can see it directly - please just ask about the image without using this tool.`;
              }

              const contentType = res.headers.get('content-type') || '';
              if (!contentType.includes('image/')) {
                return `Error: URL does not point to an image (got: ${contentType})`;
              }

              mimeType = contentType.split(';')[0];
              const buffer = await res.arrayBuffer();
              imageData = Buffer.from(buffer).toString('base64');

            } else if (
              source.startsWith('/') ||
              source.startsWith('./') ||
              source.startsWith('../') ||
              source.match(/^[a-zA-Z]:\\/) ||
              source.match(/\.(png|jpg|jpeg|gif|webp|bmp|svg)$/i)
            ) {
              // File path - read and convert
              const fs = await import('fs/promises');
              const path = await import('path');

              // Resolve relative paths using context.directory if available
              let filePath = source;
              if (!path.isAbsolute(source) && context?.directory) {
                filePath = path.resolve(context.directory, source);
              }

              // Check if file exists
              try {
                await fs.access(filePath);
              } catch {
                return `Error: File not found: ${filePath}`;
              }

              // Detect mime type from extension
              const ext = path.extname(filePath).toLowerCase();
              const mimeTypes: Record<string, string> = {
                '.png': 'image/png',
                '.jpg': 'image/jpeg',
                '.jpeg': 'image/jpeg',
                '.gif': 'image/gif',
                '.webp': 'image/webp',
                '.bmp': 'image/bmp',
                '.svg': 'image/svg+xml',
              };
              mimeType = mimeTypes[ext] || 'image/png';

              const fileBuffer = await fs.readFile(filePath);
              imageData = fileBuffer.toString('base64');

            } else if (source.length > 200 && /^[A-Za-z0-9+/=]+$/.test(source.replace(/\s/g, ''))) {
              // Looks like base64 - use directly
              imageData = source.replace(/\s/g, '');

            } else if (source.startsWith('data:image/')) {
              // Data URL - extract base64
              const matches = source.match(/^data:(image\/\w+);base64,(.+)$/);
              if (!matches) {
                return 'Error: Invalid data URL format';
              }
              mimeType = matches[1];
              imageData = matches[2];

            } else {
              return `Error: Could not determine source type. Provide a file path or URL. If the image was attached to the message, you can already see it - describe it directly without using this tool.`;
            }

            // Analyze with Gemini
            const analysisPrompt = prompt || 'Analyze this image in detail. Describe what you see, including any text, UI elements, diagrams, or notable features.';

            const res = await fetch(
              `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${geminiKey}`,
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  contents: [{
                    parts: [
                      { inline_data: { mime_type: mimeType, data: imageData } },
                      { text: analysisPrompt }
                    ]
                  }]
                })
              }
            );

            if (!res.ok) {
              const error = await res.text();
              return `Error: Gemini API failed (${res.status}): ${error}`;
            }

            const data = await res.json();
            const text = data.candidates?.[0]?.content?.parts?.[0]?.text;

            return text || 'No analysis generated';
          } catch (error) {
            const msg = error instanceof Error ? error.message : 'Unknown error';
            console.error('[ANALYZE_IMAGE] Error:', msg);
            return `Analysis failed: ${msg}`;
          }
        },
      },

      // Find Skills Tool
      find_skills: {
        description: `List all available skills with their names and descriptions.
Use this tool when you need to see what specialized skills are available.
After finding a skill, use the use_skill tool to load its full instructions.`,
        args: {},
        async execute() {
          try {
            const skills = loadAllSkills();
            
            if (skills.length === 0) {
              return 'No skills available.';
            }

            const skillsList = skills
              .map((s, i) => `${i + 1}. ${s.name}\n   ${s.description}`)
              .join('\n\n');

            return `Available Skills (${skills.length}):\n\n${skillsList}\n\nUse the use_skill tool with a skill name to load its full instructions.`;
          } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            console.error('[FIND_SKILLS] Error:', message);
            return `Failed to load skills: ${message}`;
          }
        },
      },

      // Use Skill Tool
      use_skill: {
        description: `Load the full instructions and content for a specific skill.
Call this tool when you need detailed guidance for a task that matches a skill's purpose.
First use find_skills to see available skills, then use this tool with the skill name.`,
        args: {
          skill_name: z
            .string()
            .describe('The exact name of the skill to load (from find_skills)'),
        },
        async execute(args: { skill_name: string }) {
          const { skill_name } = args;

          if (!skill_name || skill_name.trim() === '') {
            return 'Error: skill_name is required. Use find_skills to see available skills.';
          }

          try {
            const skill = loadSkill(skill_name);

            if (!skill) {
              return `Skill not found: "${skill_name}"\n\nUse find_skills to see available skills.`;
            }

            return `# Skill: ${skill.name}\n\n${skill.content}\n\n---\nYou have now loaded the "${skill.name}" skill. Follow the instructions above to complete the task.`;
          } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            console.error('[USE_SKILL] Error:', message);
            return `Failed to load skill "${skill_name}": ${message}`;
          }
        },
      },
    },
  };
};

export default OpenWorkToolsPlugin;