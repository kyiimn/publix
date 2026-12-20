/**
 * Normalize and validate a POSIX-style relative path to prevent traversal,
 * absolute paths, drive letters/URI schemes (`:`), backslashes, null bytes,
 * and empty/`.`.
 *
 * @param rawPath - Untrusted relative path string.
 * @param label - Context label included in error messages.
 * @returns Normalized relative POSIX path (guaranteed non-empty, no leading `/`, no `..`).
 * @throws Error when the path is unsafe or empty.
 */
export const resolveSafeRelativePath = (
  rawPath: string,
  label = "relative path",
): string => {
  if (rawPath.includes("\0")) {
    throw new Error(`Unsafe ${label} (null byte): ${rawPath}`);
  }
  if (rawPath.includes("\\")) {
    throw new Error(`Unsafe ${label} (backslash): ${rawPath}`);
  }
  if (rawPath.includes(":")) {
    throw new Error(`Unsafe ${label} (colon/scheme): ${rawPath}`);
  }
  if (rawPath.startsWith("/")) {
    throw new Error(`Unsafe ${label} (absolute path): ${rawPath}`);
  }
  if (rawPath.endsWith("/")) {
    throw new Error(`Unsafe ${label} (trailing slash): ${rawPath}`);
  }

  const parts = rawPath.split("/");
  const resolved: string[] = [];
  for (const part of parts) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      throw new Error(`Unsafe ${label} (traversal): ${rawPath}`);
    }
    resolved.push(part);
  }

  if (resolved.length === 0) {
    throw new Error(`Unsafe ${label} (empty path): ${rawPath}`);
  }

  return resolved.join("/");
};
