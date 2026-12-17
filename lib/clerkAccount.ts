import "server-only";

import { clerkClient } from "@clerk/nextjs/server";

const CLERK_MAX_ATTEMPTS = 3;
const CLERK_RETRY_DELAYS = [250, 600];

function isRetryableClerkError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return true;

  const status = "status" in error ? error.status : undefined;
  if (typeof status !== "number") return true;

  return status === 429 || status >= 500;
}

export async function getClerkUserWithRetry(userId: string) {
  if (!userId || typeof userId !== "string") {
    throw new Error("A valid Clerk user ID is required.");
  }

  const clerk = await clerkClient();
  let lastError: unknown;

  for (let attempt = 0; attempt < CLERK_MAX_ATTEMPTS; attempt++) {
    try {
      return await clerk.users.getUser(userId);
    } catch (error) {
      lastError = error;

      if (
        attempt === CLERK_MAX_ATTEMPTS - 1 ||
        !isRetryableClerkError(error)
      ) {
        break;
      }

      await new Promise((resolve) =>
        setTimeout(resolve, CLERK_RETRY_DELAYS[attempt]),
      );
    }
  }

  throw lastError;
}

export async function isClerkUserActive(userId: string): Promise<boolean> {
  const user = await getClerkUserWithRetry(userId);
  return !user.banned && !user.locked;
}
