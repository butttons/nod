import type { NormalizedDiff } from "./types";

/**
 * Normalize a unified diff string into structured metadata `{ file, added, removed, hunk }`.
 * If already structured, returns it as-is.
 */
export function parseDiffString(raw: string): NormalizedDiff {
  const lines = raw.split(/\r?\n/);
  let file = "";
  let added = 0;
  let removed = 0;

  for (const line of lines) {
    if (!file) {
      if (line.startsWith("+++ ")) {
        const candidate = line.slice(4).trim().split("\t")[0];
        if (candidate && candidate !== "/dev/null") {
          file = candidate.replace(/^b\//, "");
        }
      } else if (line.startsWith("diff --git ")) {
        const match = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
        if (match?.[2]) {
          file = match[2];
        }
      } else if (line.startsWith("--- ")) {
        const candidate = line.slice(4).trim().split("\t")[0];
        if (candidate && candidate !== "/dev/null") {
          file = candidate.replace(/^a\//, "");
        }
      }
    }

    if (line.startsWith("+") && !line.startsWith("+++")) {
      added += 1;
    } else if (line.startsWith("-") && !line.startsWith("---")) {
      removed += 1;
    }
  }

  return {
    file: file || "diff",
    added,
    removed,
    hunk: raw,
  };
}
