// types/routes.ts
// Shared type definitions for the routes layer

// ── MCP Types ──

// Fastify route param shape for all /:id MCP endpoints
export interface MCPParams {
  id: string;
}

// ── Upload Types ──

export interface UploadedImage {
  id: string;
  filename: string;
  originalName: string;
  mimeType: string;
  path: string;
  size: number;
  isImage: boolean;
  isVideo: boolean;
  isAudio: boolean;
  sandboxFilePath?: string | null;
}

// ── Chat Types ──

export interface ChatImage {
  id: string;        // Upload ID from /api/upload/image
  name?: string;     // Optional display name
}
