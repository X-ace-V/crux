// channels/pairingStore.ts
// JSON-backed user authentication/pairing store for messaging channels

import path from 'path';
import { CRUX_DATA_DIR } from '../config.js';

// Pairing store is at Crux root level (maps channel users → Crux accounts, shared)
const PAIRING_STORE_PATH = path.join(CRUX_DATA_DIR, 'pairing-store.json');
import { safeReadJSON, safeWriteJSON } from '../services/storage/storage.js';
import type {
  ChannelType,
  ChannelUser,
  DMPolicy,
  PairingStoreData,
  UserStatus,
} from './types.js';

const DEFAULT_STORE: PairingStoreData = {
  dmPolicy: (process.env.CHANNELS_DM_POLICY as DMPolicy) || 'pairing',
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
// DM Policy
// ---------------------------------------------------------------------------

export const getDMPolicy = (): DMPolicy => {
  const store = loadPairingStore();
  return store.dmPolicy;
};

export const setDMPolicy = (policy: DMPolicy): void => {
  const store = loadPairingStore();
  store.dmPolicy = policy;
  savePairingStore(store);
};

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

export const getPendingUsers = (): ChannelUser[] => {
  return getAllUsers().filter((u) => u.status === 'pending');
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
      pairingCode: null,
      pairingCodeExpiry: null,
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
// Pairing code
// ---------------------------------------------------------------------------

/**
 * Generate a 6-digit pairing code with 10-minute expiry.
 * Returns the code string.
 */
export const createPairingCode = (
  channelType: ChannelType,
  channelUserId: string,
  displayName: string,
): string => {
  const { store, user } = ensureUser(channelType, channelUserId, displayName);

  const code = String(Math.floor(100000 + Math.random() * 900000)); // 6-digit
  user.pairingCode = code;
  user.pairingCodeExpiry = Date.now() + 10 * 60 * 1000; // 10 minutes
  user.status = 'pending';

  savePairingStore(store);
  return code;
};

/**
 * Approve a user by matching their pairing code.
 * Returns the user if found & code valid, null otherwise.
 */
export const approveByCode = (code: string): ChannelUser | null => {
  const store = loadPairingStore();

  for (const user of Object.values(store.users)) {
    if (
      user.pairingCode === code &&
      user.pairingCodeExpiry &&
      user.pairingCodeExpiry > Date.now()
    ) {
      user.status = 'approved';
      user.pairingCode = null;
      user.pairingCodeExpiry = null;
      savePairingStore(store);
      return user;
    }
  }

  return null;
};

// ---------------------------------------------------------------------------
// Block / Unblock
// ---------------------------------------------------------------------------

export const blockUser = (
  channelType: ChannelType,
  channelUserId: string,
): boolean => {
  const store = loadPairingStore();
  const key = userKey(channelType, channelUserId);
  const user = store.users[key];
  if (!user) return false;

  user.status = 'blocked';
  user.cruxSessionId = null;
  savePairingStore(store);
  return true;
};

export const setUserStatus = (
  channelType: ChannelType,
  channelUserId: string,
  status: UserStatus,
): boolean => {
  const store = loadPairingStore();
  const key = userKey(channelType, channelUserId);
  const user = store.users[key];
  if (!user) return false;

  user.status = status;
  savePairingStore(store);
  return true;
};

// ---------------------------------------------------------------------------
// Session binding
// ---------------------------------------------------------------------------

/**
 * Link a Crux session ID to a channel user
 */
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

/**
 * Reverse lookup: find user by their bound session ID
 */
export const getUserBySessionId = (sessionId: string): ChannelUser | null => {
  const store = loadPairingStore();
  for (const user of Object.values(store.users)) {
    if (user.cruxSessionId === sessionId) return user;
  }
  return null;
};
