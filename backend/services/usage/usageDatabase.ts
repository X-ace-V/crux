// services/usage/usageDatabase.ts
// Standalone JSON file storage for usage analytics (like projectRegistry, custom MCPs)

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = path.join(__dirname, '..', '..', 'data');
const USAGE_FILE = path.join(DATA_DIR, 'usage.json');

// ============================================
// Types
// ============================================

export interface TokenBreakdown {
  total: number;
  input: number;
  output: number;
  reasoning: number;
  cache: { read: number; write: number };
}

export interface UsageRecord {
  id: string;
  sessionId: string;
  messageId: string;
  model: string;
  provider: string;
  cost: number;
  tokens: TokenBreakdown;
  timestamp: string;
}

interface UsageData {
  records: UsageRecord[];
}

// ============================================
// File I/O
// ============================================

const ensureDataDir = (): void => {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
};

const loadUsageData = (): UsageData => {
  ensureDataDir();
  if (!fs.existsSync(USAGE_FILE)) {
    return { records: [] };
  }
  try {
    const data = fs.readFileSync(USAGE_FILE, 'utf-8');
    return JSON.parse(data);
  } catch (err) {
    console.error('[UsageDB] Failed to load usage data:', err);
    return { records: [] };
  }
};

const saveUsageData = (data: UsageData): void => {
  ensureDataDir();
  try {
    fs.writeFileSync(USAGE_FILE, JSON.stringify(data, null, 2));
  } catch (err) {
    console.error('[UsageDB] Failed to save usage data:', err);
  }
};

// ============================================
// CRUD Operations
// ============================================

export const addUsageRecord = (record: UsageRecord): void => {
  const data = loadUsageData();
  data.records.push(record);
  saveUsageData(data);
  console.log(`[UsageDB] Recorded usage: model=${record.model}, cost=${record.cost}, tokens=${record.tokens.total}`);
};

export const getAllUsageRecords = (): UsageRecord[] => {
  const data = loadUsageData();
  return data.records;
};

export const getUsageRecordsBySession = (sessionId: string): UsageRecord[] => {
  const data = loadUsageData();
  return data.records.filter((r) => r.sessionId === sessionId);
};

export const getUsageRecordsByModel = (model: string): UsageRecord[] => {
  const data = loadUsageData();
  return data.records.filter((r) => r.model === model);
};

export const clearUsageRecords = (): void => {
  saveUsageData({ records: [] });
  console.log('[UsageDB] All usage records cleared');
};
