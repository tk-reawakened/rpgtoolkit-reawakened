import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";

/** Serialize catalog scans and pack replacement; remove only the lock created by this process. */
export function acquireContentLock(path, ops = { openSync, writeFileSync, closeSync, fstatSync, lstatSync, unlinkSync, readFileSync }) {
  let descriptor;
  let identity;
  try {
    descriptor = ops.openSync(path, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, 0o600);
    const stat = ops.fstatSync(descriptor, { bigint: true });
    identity = { dev: stat.dev, ino: stat.ino };
    ops.writeFileSync(descriptor, String(process.pid));
    ops.closeSync(descriptor);
    descriptor = undefined;
  } catch (error) {
    if (descriptor !== undefined) {
      try { ops.closeSync(descriptor); } catch { /* preserve initialization failure */ }
      try {
        const current = ops.lstatSync(path, { bigint: true });
        if (identity && current.dev === identity.dev && current.ino === identity.ino) ops.unlinkSync(path);
      } catch { /* initialization failure is primary; do not remove an unidentified path */ }
    }
    if (error?.code === "EEXIST") throw new Error(`content:generate is already running or left a lock at ${path}`);
    throw error;
  }
  return () => {
    try {
      const current = ops.lstatSync(path, { bigint: true });
      if (current.dev === identity.dev && current.ino === identity.ino && ops.readFileSync(path, "utf8") === String(process.pid)) ops.unlinkSync(path);
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
  };
}
