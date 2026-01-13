export interface Citation {
  index: number;
  url: string;
  title: string;
}

export interface ParagraphWithSources {
  text: string;
  citations: Citation[];
}

export interface ParsedContent {
  paragraphs: ParagraphWithSources[];
  allCitations: Citation[];
}

/**
 * Extracts the citation map from the end of the content
 * Format: [1](https://example.com)
 */
const extractCitationMap = (content: string): Map<number, Citation> => {
  const citationMap = new Map<number, Citation>();
  
  // Match citation definitions at the end: [1](url)
  const citationDefRegex = /\[(\d+)\]\((https?:\/\/[^\s)]+)\)/g;
  let match;
  
  while ((match = citationDefRegex.exec(content)) !== null) {
    const index = parseInt(match[1], 10);
    const url = match[2];
    
    // Extract domain as title
    try {
      const domain = new URL(url).hostname.replace('www.', '');
      citationMap.set(index, { index, url, title: domain });
    } catch {
      citationMap.set(index, { index, url, title: url });
    }
  }
  
  return citationMap;
};

/**
 * Removes the citation block from the end of content
 * (the list of [1](url) definitions)
 */
const removeCitationBlock = (content: string): string => {
  // Find where citation definitions start (consecutive lines of [n](url))
  const lines = content.split('\n');
  let cutoffIndex = lines.length;
  
  // Walk backwards to find where citations block starts
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (line === '') continue;
    
    // Check if line is a citation definition
    if (/^\[\d+\]\(https?:\/\/[^\s)]+\)$/.test(line)) {
      cutoffIndex = i;
    } else {
      break;
    }
  }
  
  return lines.slice(0, cutoffIndex).join('\n').trim();
};

/**
 * Extracts citation numbers from a paragraph
 * Handles: [1], [2, 5], [1, 2, 3]
 */
const extractCitationNumbers = (text: string): number[] => {
  const numbers: number[] = [];
  
  // Match [1] or [1, 2] or [1, 2, 3] patterns
  const citationRefRegex = /\[(\d+(?:\s*,\s*\d+)*)\]/g;
  let match;
  
  while ((match = citationRefRegex.exec(text)) !== null) {
    const nums = match[1].split(',').map(n => parseInt(n.trim(), 10));
    numbers.push(...nums);
  }
  
  // Return unique numbers
  return [...new Set(numbers)];
};

/**
 * Removes inline citation references from text
 * [1], [2, 5] etc. are removed
 */
const removeInlineCitations = (text: string): string => {
  // Remove citation references like [1] or [1, 2]
  return text
    .replace(/\s*\[(\d+(?:\s*,\s*\d+)*)\]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
};

/**
 * Main parser function
 * Takes raw agent content and returns parsed structure
 */
export const parseCitations = (content: string): ParsedContent => {
  // 1. Extract citation map from end
  const citationMap = extractCitationMap(content);
  
  // 2. Remove citation block from content
  const contentWithoutBlock = removeCitationBlock(content);
  
  // 3. Split into paragraphs (by double newline or single newline with content)
  const rawParagraphs = contentWithoutBlock
    .split(/\n\n+/)
    .map(p => p.trim())
    .filter(p => p.length > 0);
  
  // 4. Process each paragraph
  const paragraphs: ParagraphWithSources[] = rawParagraphs.map(para => {
    // Extract which citations this paragraph uses
    const citationNumbers = extractCitationNumbers(para);
    
    // Get citation objects (max 3 for display)
    const citations = citationNumbers
      .map(num => citationMap.get(num))
      .filter((c): c is Citation => c !== undefined);
    
    // Remove inline citations from text
    const cleanText = removeInlineCitations(para);
    
    return {
      text: cleanText,
      citations
    };
  });
  
  // 5. Collect all citations
  const allCitations = Array.from(citationMap.values());
  
  return {
    paragraphs,
    allCitations
  };
};

export const getFaviconUrl = (url: string): string => {
  return `https://www.google.com/s2/favicons?domain_url=${encodeURIComponent(url)}&sz=32`;
};