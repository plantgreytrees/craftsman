#!/usr/bin/env node
// Ends the session's /auto marker when the run's unattended part ends (Phase C, ARCH-AUTO-10).
// {ended:false} (exit 0) means no marker; any other error exits non-zero with its message.
import { clearAutoMarker, isMain, readStdin, sidOf } from "./lib/core.mjs";

if (isMain(import.meta.url)) {
  try {
    const input = JSON.parse(await readStdin() || "{}");
    if (typeof input?.session_id !== "string" || !input.session_id.trim()) throw new Error("auto-end requires session_id");
    process.stdout.write(JSON.stringify({ ended: clearAutoMarker(sidOf(input)) }) + "\n");
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exit(1);
  }
}
