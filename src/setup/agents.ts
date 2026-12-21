import { lstatSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { hashContent } from "./fs";

// SHA-256 of the last shipped MEMORY_SECTION (v0.5.1). Never remove user edits.
const retiredSectionHash = "e9667097e01ab33a2874a0156d08dde96038d144799e9abcbc4a75d45f88f219";

export async function removeRetiredMemoryInstructions(targetRoot: string, dryRun: boolean): Promise<void> {
  const file = path.join(targetRoot, "AGENTS.md");
  if (!lstatSync(file, { throwIfNoEntry: false })?.isFile()) return;
  const content = await readFile(file, "utf8");
  const start = content.indexOf("<!-- agent-harness-memory -->");
  if (start < 0) return;
  const marker = "<!-- /agent-harness-memory -->";
  const end = content.indexOf(marker, start);
  if (end < 0) return;
  const after = end + marker.length;
  if (hashContent(content.slice(start, after).replaceAll("\r\n", "\n")) !== retiredSectionHash) return;

  if (!dryRun) await writeFile(file, content.slice(0, start) + content.slice(after));
  console.log(`${dryRun ? "Would remove" : "Removed"} retired memory instructions from AGENTS.md`);
}
