// channels/pairingStore.ts
// JSON-backed user store for messaging channels

import path from 'path';
import { CRUX_DATA_DIR } from '../config.js';

// Pairing store is at Crux root level (maps channel users → Crux accounts, shared)
const PAIRING_STORE_PATH = path.join(CRUX_DATA_DIR, 'pairing-store.json');
import { safeReadJSON, safeWriteJSON } from '../services/storage/storage.js';
import type {
  ChannelType,
  ChannelUser,
  PairingStoreData,
} from './types.js';

const DEFAULT_STORE: PairingStoreData = {
  users: {},
};

const userKey = (channelType: ChannelType, channelUserId: string): string =>
  `${channelType}:${channelUserId}`;

// ---------------------------------------------------------------------------
// Load / Save
// ---------------------------------------------------------------------------

export const loadPairingStore = (): PairingStoreData =>
  safeReadJSON<PairingStoreData>(PAIRING_STORE_PATH, DEFAULT_STORE);

export const savePairingStore = (data: PairingStoreData): void =>
  safeWriteJSON(PAIRING_STORE_PATH, data);

// ---------------------------------------------------------------------------
// User lookups
// ---------------------------------------------------------------------------

export const getUser = (
  channelType: ChannelType,
  channelUserId: string,
): ChannelUser | null => {
  const store = loadPairingStore();
  return store.users[userKey(channelType, channelUserId)] ?? null;
};

export const getAllUsers = (): ChannelUser[] => {
  const store = loadPairingStore();
  return Object.values(store.users);
};

// ---------------------------------------------------------------------------
// User creation / update helpers
// ---------------------------------------------------------------------------

const ensureUser = (
  channelType: ChannelType,
  channelUserId: string,
  displayName: string,
): { store: PairingStoreData; user: ChannelUser; key: string } => {
  const store = loadPairingStore();
  const key = userKey(channelType, channelUserId);
  let user = store.users[key];

  if (!user) {
    user = {
      channelType,
      channelUserId,
      displayName,
      status: 'pending',
      cruxSessionId: null,
      cruxUserId: null,
      createdAt: Date.now(),
      lastMessageAt: Date.now(),
    };
    store.users[key] = user;
  } else {
    user.displayName = displayName;
    user.lastMessageAt = Date.now();
  }

  return { store, user, key };
};

export const ensureApprovedUser = (
  channelType: ChannelType,
  channelUserId: string,
  displayName: string,
  cruxUserId: string | null,
): ChannelUser => {
  const { store, user } = ensureUser(channelType, channelUserId, displayName);
  user.status = 'approved';
  if (cruxUserId) user.cruxUserId = cruxUserId;
  savePairingStore(store);
  return user;
};

// ---------------------------------------------------------------------------
// Session binding
// ---------------------------------------------------------------------------

export const bindSession = (
  channelType: ChannelType,
  channelUserId: string,
  cruxSessionId: string,
): void => {
  const store = loadPairingStore();
  const key = userKey(channelType, channelUserId);
  const user = store.users[key];
  if (user) {
    user.cruxSessionId = cruxSessionId;
    savePairingStore(store);
  }
};

export const getUserBySessionId = (sessionId: string): ChannelUser | null => {
  const store = loadPairingStore();
  for (const user of Object.values(store.users)) {
    if (user.cruxSessionId === sessionId) return user;
  }
  return null;
};
