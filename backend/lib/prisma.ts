import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { PrismaNeon } from "@prisma/adapter-neon";

// Fail fast when Neon is unreachable instead of letting a request hang on a
// dead connection — cap how long establishing a new connection may take.
// Appended only when absent, so an explicit value in DATABASE_URL still wins.
const CONNECT_TIMEOUT_SECONDS = 10;
const withConnectTimeout = (url: string, seconds: number): string => {
  if (!url || /[?&]connect_timeout=/.test(url)) return url;
  return url + (url.includes("?") ? "&" : "?") + `connect_timeout=${seconds}`;
};

const adapter = new PrismaNeon({
  connectionString: withConnectTimeout(process.env.DATABASE_URL ?? "", CONNECT_TIMEOUT_SECONDS),
});

export const prisma = new PrismaClient({ adapter });
