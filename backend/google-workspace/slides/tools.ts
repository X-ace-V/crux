// google-workspace/slides/tools.ts
// Google Slides MCP tools — create, read, update presentations, pages, thumbnails, comments.

import type { slides_v1, drive_v3 } from 'googleapis';

type Args = Record<string, unknown>;
type Slides = slides_v1.Slides;
type Drive = drive_v3.Drive;

// ============================================================
// Tool Definitions
// ============================================================

export const SLIDES_TOOL_DEFINITIONS = [
  {
    name: 'create_presentation',
    description: 'Create a new Google Slides presentation.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'The title for the new presentation.', default: 'Untitled Presentation' },
      },
    },
  },
  {
    name: 'get_presentation',
    description: 'Get details about a Google Slides presentation including title, slides count, and text content from all slides.',
    inputSchema: {
      type: 'object',
      properties: {
        presentation_id: { type: 'string', description: 'The ID of the presentation to retrieve.' },
      },
      required: ['presentation_id'],
    },
  },
  {
    name: 'batch_update_presentation',
    description: 'Apply batch updates to a Google Slides presentation. Supports creating slides, shapes, text insertion, formatting, and more.',
    inputSchema: {
      type: 'object',
      properties: {
        presentation_id: { type: 'string', description: 'The ID of the presentation to update.' },
        requests: {
          type: 'array',
          description: 'List of Slides API update requests to apply.',
          items: { type: 'object' },
        },
      },
      required: ['presentation_id', 'requests'],
    },
  },
  {
    name: 'get_slide_page',
    description: 'Get details about a specific page (slide) in a presentation, including shapes, tables, and lines.',
    inputSchema: {
      type: 'object',
      properties: {
        presentation_id: { type: 'string', description: 'The ID of the presentation.' },
        page_object_id: { type: 'string', description: 'The object ID of the page/slide to retrieve.' },
      },
      required: ['presentation_id', 'page_object_id'],
    },
  },
  {
    name: 'get_slide_page_thumbnail',
    description: 'Generate a thumbnail URL for a specific page (slide) in a presentation.',
    inputSchema: {
      type: 'object',
      properties: {
        presentation_id: { type: 'string', description: 'The ID of the presentation.' },
        page_object_id: { type: 'string', description: 'The object ID of the page/slide.' },
        thumbnail_size: { type: 'string', description: "'LARGE', 'MEDIUM', or 'SMALL'.", default: 'MEDIUM' },
      },
      required: ['presentation_id', 'page_object_id'],
    },
  },
  {
    name: 'read_presentation_comments',
    description: 'Reads all comments (and replies) on a Google Slides presentation.',
    inputSchema: {
      type: 'object',
      properties: {
        presentation_id: { type: 'string', description: 'Presentation ID.' },
        include_resolved: { type: 'boolean', description: 'Include resolved comments.', default: false },
      },
      required: ['presentation_id'],
    },
  },
  {
    name: 'create_presentation_comment',
    description: 'Creates a new comment on a Google Slides presentation, optionally anchored to specific text.',
    inputSchema: {
      type: 'object',
      properties: {
        presentation_id: { type: 'string', description: 'Presentation ID.' },
        content: { type: 'string', description: 'Comment text.' },
        anchor_text: { type: 'string', description: 'Text to anchor the comment to.' },
      },
      required: ['presentation_id', 'content'],
    },
  },
  {
    name: 'reply_to_presentation_comment',
    description: 'Replies to an existing comment on a Google Slides presentation.',
    inputSchema: {
      type: 'object',
      properties: {
        presentation_id: { type: 'string', description: 'Presentation ID.' },
        comment_id: { type: 'string', description: 'ID of the comment to reply to.' },
        content: { type: 'string', description: 'Reply text.' },
      },
      required: ['presentation_id', 'comment_id', 'content'],
    },
  },
  {
    name: 'resolve_presentation_comment',
    description: 'Resolves (closes) a comment on a Google Slides presentation.',
    inputSchema: {
      type: 'object',
      properties: {
        presentation_id: { type: 'string', description: 'Presentation ID.' },
        comment_id: { type: 'string', description: 'ID of the comment to resolve.' },
      },
      required: ['presentation_id', 'comment_id'],
    },
  },
];

// ============================================================
// Handlers
// ============================================================

async function createPresentation(slides: Slides, args: Args): Promise<string> {
  const title = String(args.title ?? 'Untitled Presentation');

  const res = await slides.presentations.create({ requestBody: { title } });
  const presentationId = res.data.presentationId!;
  const slidesCount = (res.data.slides ?? []).length;
  const url = `https://docs.google.com/presentation/d/${presentationId}/edit`;

  return `Presentation Created Successfully:\n- Title: ${title}\n- Presentation ID: ${presentationId}\n- URL: ${url}\n- Slides: ${slidesCount} slide(s) created`;
}

async function getPresentation(slides: Slides, args: Args): Promise<string> {
  const presentationId = String(args.presentation_id);

  const res = await slides.presentations.get({ presentationId });
  const data = res.data as any;
  const title = data.title ?? 'Untitled';
  const slidesList: any[] = data.slides ?? [];
  const pageSize = data.pageSize ?? {};
  const width = pageSize.width?.magnitude ?? 'Unknown';
  const height = pageSize.height?.magnitude ?? 'Unknown';
  const unit = pageSize.width?.unit ?? '';

  const slidesInfo: string[] = [];
  for (let i = 0; i < slidesList.length; i++) {
    const slide = slidesList[i];
    const slideId = slide.objectId ?? 'Unknown';
    const pageElements: any[] = slide.pageElements ?? [];

    // Extract text from shapes
    let slideText = '';
    try {
      const textsFromElements: string[] = [];
      for (const pageElement of pageElements) {
        const shape = pageElement.shape;
        if (shape?.text) {
          const textElementsInShape: [number, string][] = [];
          for (const textElement of shape.text.textElements ?? []) {
            const textRun = textElement.textRun;
            if (textRun?.content) {
              const startIndex = textElement.startIndex ?? 0;
              textElementsInShape.push([startIndex, textRun.content]);
            }
          }
          if (textElementsInShape.length) {
            textElementsInShape.sort((a, b) => a[0] - b[0]);
            textsFromElements.push(textElementsInShape.map(([, c]) => c).join(''));
          }
        }
      }

      const rows = textsFromElements.join('\n').split('\n').filter((r) => r.trim());
      if (rows.length) {
        slideText = '\n' + rows.map((r) => `    > ${r}`).join('\n');
      }
    } catch {
      slideText = '<failed to extract text>';
    }

    slidesInfo.push(`  Slide ${i + 1}: ID ${slideId}, ${pageElements.length} element(s), text: ${slideText || 'empty'}`);
  }

  const url = `https://docs.google.com/presentation/d/${presentationId}/edit`;
  return `Presentation Details:\n- Title: ${title}\n- Presentation ID: ${presentationId}\n- URL: ${url}\n- Total Slides: ${slidesList.length}\n- Page Size: ${width} x ${height} ${unit}\n\nSlides Breakdown:\n${slidesInfo.length ? slidesInfo.join('\n') : '  No slides found'}`;
}

async function batchUpdatePresentation(slides: Slides, args: Args): Promise<string> {
  const presentationId = String(args.presentation_id);
  const requests = args.requests as Record<string, unknown>[];
  if (!requests?.length) return 'Error: No requests provided.';

  const res = await slides.presentations.batchUpdate({
    presentationId,
    requestBody: { requests: requests as any },
  });

  const replies: any[] = (res.data as any).replies ?? [];
  const url = `https://docs.google.com/presentation/d/${presentationId}/edit`;

  const lines = [
    `Batch Update Completed:`,
    `- Presentation ID: ${presentationId}`,
    `- URL: ${url}`,
    `- Requests Applied: ${requests.length}`,
    `- Replies Received: ${replies.length}`,
  ];

  if (replies.length) {
    lines.push('', 'Update Results:');
    for (let i = 0; i < replies.length; i++) {
      const reply = replies[i];
      if (reply.createSlide) {
        lines.push(`  Request ${i + 1}: Created slide with ID ${reply.createSlide.objectId ?? 'Unknown'}`);
      } else if (reply.createShape) {
        lines.push(`  Request ${i + 1}: Created shape with ID ${reply.createShape.objectId ?? 'Unknown'}`);
      } else {
        lines.push(`  Request ${i + 1}: Operation completed`);
      }
    }
  }

  return lines.join('\n');
}

async function getSlidePage(slides: Slides, args: Args): Promise<string> {
  const presentationId = String(args.presentation_id);
  const pageObjectId = String(args.page_object_id);

  const res = await slides.presentations.pages.get({ presentationId, pageObjectId });
  const data = res.data as any;
  const pageType = data.pageType ?? 'Unknown';
  const pageElements: any[] = data.pageElements ?? [];

  const elementsInfo: string[] = [];
  for (const element of pageElements) {
    const elementId = element.objectId ?? 'Unknown';
    if (element.shape) {
      const shapeType = element.shape.shapeType ?? 'Unknown';
      elementsInfo.push(`  Shape: ID ${elementId}, Type: ${shapeType}`);
    } else if (element.table) {
      const rows = element.table.rows ?? 0;
      const cols = element.table.columns ?? 0;
      elementsInfo.push(`  Table: ID ${elementId}, Size: ${rows}x${cols}`);
    } else if (element.line) {
      const lineType = element.line.lineType ?? 'Unknown';
      elementsInfo.push(`  Line: ID ${elementId}, Type: ${lineType}`);
    } else {
      elementsInfo.push(`  Element: ID ${elementId}, Type: Unknown`);
    }
  }

  return `Page Details:\n- Presentation ID: ${presentationId}\n- Page ID: ${pageObjectId}\n- Page Type: ${pageType}\n- Total Elements: ${pageElements.length}\n\nPage Elements:\n${elementsInfo.length ? elementsInfo.join('\n') : '  No elements found'}`;
}

async function getSlidePageThumbnail(slides: Slides, args: Args): Promise<string> {
  const presentationId = String(args.presentation_id);
  const pageObjectId = String(args.page_object_id);
  const thumbnailSize = String(args.thumbnail_size ?? 'MEDIUM');

  const validSizes = ['LARGE', 'MEDIUM', 'SMALL'];
  if (!validSizes.includes(thumbnailSize.toUpperCase())) {
    return `Error: thumbnail_size must be one of: ${validSizes.join(', ')}, got '${thumbnailSize}'`;
  }

  const res = await slides.presentations.pages.getThumbnail({
    presentationId,
    pageObjectId,
    'thumbnailProperties.thumbnailSize': thumbnailSize.toUpperCase() as any,
    'thumbnailProperties.mimeType': 'PNG',
  });

  const thumbnailUrl = (res.data as any).contentUrl ?? '';

  return `Thumbnail Generated:\n- Presentation ID: ${presentationId}\n- Page ID: ${pageObjectId}\n- Thumbnail Size: ${thumbnailSize}\n- Thumbnail URL: ${thumbnailUrl}\n\nYou can view or download the thumbnail using the provided URL.`;
}

// ── Comment handlers (use Drive API, same pattern as docs comments) ──

async function readPresentationComments(drive: Drive, args: Args): Promise<string> {
  const presentationId = String(args.presentation_id);
  const includeResolved = Boolean(args.include_resolved ?? false);

  const allComments: any[] = [];
  let pageToken: string | undefined;

  do {
    const res = await drive.comments.list({
      fileId: presentationId,
      fields: 'comments(id,content,author,createdTime,modifiedTime,resolved,quotedFileContent,replies(id,content,author,createdTime,modifiedTime)),nextPageToken',
      includeDeleted: false,
      pageToken,
    });
    allComments.push(...(res.data.comments ?? []));
    pageToken = res.data.nextPageToken ?? undefined;
  } while (pageToken);

  const comments = allComments.filter((c) => includeResolved || !c.resolved);
  if (!comments.length) return `No comments found on presentation ${presentationId}.`;

  const out = [`Found ${comments.length} comment(s) on presentation ${presentationId}:`];
  for (const c of comments) {
    const author = c.author?.displayName ?? 'Unknown';
    const resolved = c.resolved ? ' [RESOLVED]' : '';
    const anchor = c.quotedFileContent?.value ? ` (on: "${c.quotedFileContent.value}")` : '';
    out.push(`\n- **${author}**: ${c.content ?? ''}${anchor}${resolved}`);
    for (const r of c.replies ?? []) {
      out.push(`  - **${r.author?.displayName ?? 'Unknown'}**: ${r.content ?? ''}`);
    }
  }
  return out.join('\n');
}

async function createPresentationComment(drive: Drive, args: Args): Promise<string> {
  const presentationId = String(args.presentation_id);
  const content = String(args.content);
  const anchorText = args.anchor_text as string | undefined;

  const body: any = { content };
  if (anchorText) {
    body.quotedFileContent = { mimeType: 'text/html', value: anchorText };
  }

  const res = await drive.comments.create({
    fileId: presentationId,
    fields: 'id,content,author,createdTime',
    requestBody: body,
  });

  return `Created comment (ID: ${res.data.id}) on presentation ${presentationId}: "${content}"`;
}

async function replyToPresentationComment(drive: Drive, args: Args): Promise<string> {
  const presentationId = String(args.presentation_id);
  const commentId = String(args.comment_id);
  const content = String(args.content);

  const res = await drive.replies.create({
    fileId: presentationId,
    commentId,
    fields: 'id,content,author,createdTime',
    requestBody: { content },
  });

  return `Created reply (ID: ${res.data.id}) to comment ${commentId} on presentation ${presentationId}: "${content}"`;
}

async function resolvePresentationComment(drive: Drive, args: Args): Promise<string> {
  const presentationId = String(args.presentation_id);
  const commentId = String(args.comment_id);

  await drive.comments.update({
    fileId: presentationId,
    commentId,
    requestBody: { resolved: true },
    fields: 'id,resolved',
  } as any);

  return `Resolved comment ${commentId} on presentation ${presentationId}.`;
}

// ============================================================
// Handler Map & Export
// ============================================================

export const SLIDES_TOOL_NAMES = new Set(SLIDES_TOOL_DEFINITIONS.map((t) => t.name));

export async function handleSlidesToolCall(
  name: string,
  args: Args,
  slides: Slides,
  drive: Drive,
): Promise<string> {
  switch (name) {
    case 'create_presentation': return createPresentation(slides, args);
    case 'get_presentation': return getPresentation(slides, args);
    case 'batch_update_presentation': return batchUpdatePresentation(slides, args);
    case 'get_slide_page': return getSlidePage(slides, args);
    case 'get_slide_page_thumbnail': return getSlidePageThumbnail(slides, args);
    case 'read_presentation_comments': return readPresentationComments(drive, args);
    case 'create_presentation_comment': return createPresentationComment(drive, args);
    case 'reply_to_presentation_comment': return replyToPresentationComment(drive, args);
    case 'resolve_presentation_comment': return resolvePresentationComment(drive, args);
    default: throw new Error(`Unknown slides tool: ${name}`);
  }
}
