import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../recovery/data-private/", import.meta.url));

// The older merged export predates the final migration. Use a single verified
// capture for the import and the additive backfill when a capture is available.
export function migrationSource(fallback) {
  const marker = path.join(root, "snapshots", "LATEST");
  if (!fs.existsSync(marker)) return fallback ? path.join(root, fallback) : null;
  const stamp = fs.readFileSync(marker, "utf8").trim();
  if (!/^[0-9TZ-]+$/.test(stamp)) throw new Error("Invalid snapshot reference");
  const dir = path.join(root, "snapshots", stamp);
  const meta = JSON.parse(fs.readFileSync(path.join(dir, "snapshot-meta.json"), "utf8"));
  const file = path.join(dir, "backup.json");
  const sha = crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  if (meta.endpoints.backup.status !== 200 || meta.files.find(x => x.file === "backup.json")?.sha256 !== sha)
    throw new Error("Migration snapshot verification failed");
  return file;
}
