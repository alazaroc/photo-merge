import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";

/** Set of known file hashes to detect duplicates */
const hashStore = new Set<string>();

/** Compute SHA-256 hash of a file */
export async function fileHash(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex")));
    stream.on("error", reject);
  });
}

export interface DuplicateCheck {
  isDuplicate: boolean;
  hash: string;
}

/**
 * Check if a file is a duplicate and return its hash either way.
 * Registers the hash if it's new (so the caller can record it, e.g. in the
 * resume manifest, once the file is confirmed saved).
 */
export async function checkDuplicate(
  filePath: string,
): Promise<DuplicateCheck> {
  const hash = await fileHash(filePath);
  const isDup = hashStore.has(hash);
  if (!isDup) hashStore.add(hash);
  return { isDuplicate: isDup, hash };
}

/** Reset the hash store (useful for testing or multiple runs) */
export function resetHashStore(): void {
  hashStore.clear();
}

/** Seed the hash store with hashes already known from a previous run's manifest */
export function seedHashStore(hashes: string[]): void {
  for (const h of hashes) hashStore.add(h);
}
