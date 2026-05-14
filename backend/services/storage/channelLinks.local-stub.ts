// services/storage/channelLinks.local-stub.ts
// Local-bundle replacement for channelLinks.ts. The real module talks to
// Postgres via Prisma — that's the master record of "which Discord/TG/WA
// user is linked to which Crux user", and lookups must happen on hosted.
//
// On local we never need this: the channels bridge already validates the
// link on hosted before forwarding messages, and channelRouter's local
// entry point (handleBridgedMessage) skips the auth strategies entirely.
// Any accidental access is a routing bug — throw loudly so it surfaces.
//
// Swapped in at build time by esbuild.local.cjs's onResolve plugin.

const trap = (op: string): never => {
  throw new Error(
    `channelLinks access in local bundle (${op}) - channelLinks is hosted-only. ` +
    `On local the bridge consumer feeds pre-validated messages directly into ` +
    `handleBridgedMessage; this lookup should never run.`,
  );
};

// Surfaces of the real module that have call sites reachable from non-hosted
// code paths. Each one throws on call so the offending call site is obvious.
// If a new export is added to the real channelLinks.ts and a non-hosted file
// imports it, add it here too — better to fail-loud than silently no-op.
export const getLinkedTelegramUser = (_telegramUserId: string) => trap('getLinkedTelegramUser');
export const getLinkedDiscordUser = (_discordUserId: string) => trap('getLinkedDiscordUser');
export const getLinkedDiscordByCruxUser = (_cruxUserId: string) => trap('getLinkedDiscordByCruxUser');
export const getLinkedTelegramByCruxUser = (_cruxUserId: string) => trap('getLinkedTelegramByCruxUser');
export const unlinkTelegramByCruxUser = (_cruxUserId: string) => trap('unlinkTelegramByCruxUser');
export const unlinkTelegramByTelegramUser = (_telegramUserId: string) => trap('unlinkTelegramByTelegramUser');
export const unlinkWhatsAppByCruxUser = (_cruxUserId: string) => trap('unlinkWhatsAppByCruxUser');
export const unlinkDiscordByCruxUser = (_cruxUserId: string) => trap('unlinkDiscordByCruxUser');
export const unlinkDiscordByDiscordUser = (_discordUserId: string) => trap('unlinkDiscordByDiscordUser');
export const createTelegramLink = (_userId: string, _email: string | null) => trap('createTelegramLink');
export const getTelegramLinkByToken = (_token: string) => trap('getTelegramLinkByToken');
export const completeTelegramLink = (_token: string, _telegramUserId: string, _displayName: string) => trap('completeTelegramLink');
export const completeTelegramAuthToken = (_token: string, _telegramUserId: string, _userId: string, _email: string | null) => trap('completeTelegramAuthToken');
export const createTelegramAuthToken = (_telegramUserId: string, _displayName: string) => trap('createTelegramAuthToken');
export const createDiscordLink = (_userId: string) => trap('createDiscordLink');
export const completeDiscordLink = (_linkToken: string, _discordUserId: string, _displayName: string) => trap('completeDiscordLink');
