import type { Source } from '../../../types/chat';

export interface Citation {
  index: number;
  url: string;
  title: string;
  domain: string;
  description?: string;
}

export interface ParagraphWithSources {
  text: string;
  citations: Citation[];
}

export interface ParsedContent {
  paragraphs: ParagraphWithSources[];
  allCitations: Citation[];
}

const extractCitationMap = (content: string, richSources?: Source[]): Map<number, Citation> => {
  const citationMap = new Map<number, Citation>();
  
  // Match citation definitions at the end: [1](url)
  const citationDefRegex = /\[(\d+)\]\((https?:\/\/[^\s)]+)\)/g;
  let match;
  
  while ((match = citationDefRegex.exec(content)) !== null) {
    const index = parseInt(match[1], 10);
    const url = match[2];
    
    // Try to find rich source data (index is 1-based, array is 0-based)
    const richSource = richSources?.find(source => {
      if (!source.url) return false;
      const normalize = (u: string) => u.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '').toLowerCase();
      return normalize(source.url) === normalize(url);
    });
    
    // Extract domain
    let domain = url;
    try {
      domain = new URL(url).hostname.replace('www.', '');
    } catch {}
    
    if (richSource) {
      citationMap.set(index, {
        index,
        url: richSource.url || url,
        title: richSource.title || domain,
        domain,
        description: richSource.description
      });
    } else {
      citationMap.set(index, {
        index,
        url,
        title: domain,
        domain
      });
    }
  }
  
  return citationMap;
};

/**
 * Removes the citation block from the end of content, (the list of [n](url) definitions)
 * Also removes any inline citation links that appear during streaming
 */
const removeCitationBlock = (content: string): string => {
  const lines = content.split('\n');
  const filteredLines = lines.filter(line => {
    const trimmed = line.trim();
    // Remove lines that are just citation definitions
    if (/^\[\d+\]\(https?:\/\/[^\s)]*\)?$/.test(trimmed)) {
      return false;
    }
    return true;
  });
  
  let result = filteredLines.join('\n');

  result = result.replace(/\[\d+\]\(https?:\/\/[^\s)]*\)?/g, '');
  
  // Clean up any trailing whitespace or newlines
  result = result.trim();
  
  return result;
};

// Extracts citation numbers from a paragraph, Handles: [1], [2, 5], [1, 2, 3]
const extractCitationNumbers = (text: string): number[] => {
  const numbers: number[] = [];
  
  const citationRefRegex = /\[(\d+(?:\s*,\s*\d+)*)\]/g;
  let match;
  
  while ((match = citationRefRegex.exec(text)) !== null) {
    const nums = match[1].split(',').map(n => parseInt(n.trim(), 10));
    numbers.push(...nums);
  }
  
  return [...new Set(numbers)];
};

// Removes inline citation references from text, [1], [2, 5] etc. are removed
const removeInlineCitations = (text: string): string => {
  return text
    .replace(/\s*\[(\d+(?:\s*,\s*\d+)*)\]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
};

export const parseCitations = (content: string, richSources?: Source[]): ParsedContent => {
  // Extract citation map from end
  const citationMap = extractCitationMap(content, richSources);
  
  // Remove citation block from content
  const contentWithoutBlock = removeCitationBlock(content);
  
  // Split into paragraphs
  const rawParagraphs = contentWithoutBlock
    .split(/\n\n+/)
    .map(p => p.trim())
    .filter(p => p.length > 0);
  
  // Process each paragraph
  const paragraphs: ParagraphWithSources[] = rawParagraphs.map(para => {
    // Extract which citations this paragraph uses
    const citationNumbers = extractCitationNumbers(para);
    
    // Get citation objects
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
  
  // Collect all citations
  const allCitations = Array.from(citationMap.values());
  
  return {
    paragraphs,
    allCitations
  };
};

export const getFaviconUrl = (url: string): string => {
  return `https://www.google.com/s2/favicons?domain_url=${encodeURIComponent(url)}&sz=32`;
};