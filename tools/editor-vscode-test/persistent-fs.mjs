import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, readdir, realpath, rename, rm, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { join, relative, resolve, sep } from "node:path";
import { StringDecoder } from "node:string_decoder";

/** A private test-only filesystem; the fixture remains outside the browser workbench. */
export async function startPersistentFs(directory, allowedOrigin, maxBodyBytes = 16 * 1024 * 1024) {
  const root = await realpath(directory);
  const token = randomBytes(32).toString("hex");
  const workspaceId = randomBytes(16).toString("hex");
  const workbench = new URL(allowedOrigin);
  const events = [];
  const backupEvents = [];
  const readEvents = [];
  const readOperationEvents = [];
  let readOperationId = 0;
  const nativeRestoreReadEvents = [];
  const writeEvents = [];
  const writeOperationEvents = [];
  const failedWriteEvents = [];
  const writeFailureDetails = [];
  let failedWritePrefix;
  let persistThenFailPath;
  let persistedWrite;
  let pausedRead;
  let pausedWrite;
  let pausedSave;
  let pausedReadResult;
  let removeNextWorkbenchBackup = false;
  // writeFile truncates and then writes in place, so a concurrent reader of the real file can see it empty or short
  // (#3484). Each in-place write and each proof observation through observe() run one at a time. Write gates wait
  // before this lock, so a paused write never blocks an observation.
  let diskTail = Promise.resolve();
  const exclusive = (operation) => {
    const run = diskTail.then(operation);
    diskTail = run.catch(() => undefined);
    return run;
  };
  const server = createServer(async (request, response) => {
    const origin = request.headers.origin;
    let allowed = origin === allowedOrigin;
    if (!allowed && typeof origin === "string") {
      try {
        const candidate = new URL(origin);
        allowed = candidate.protocol === workbench.protocol && candidate.port === workbench.port
          && /^v--[a-z0-9]+\.localhost$/.test(candidate.hostname);
      } catch { /* A malformed origin is denied. */ }
    }
    if (!allowed) {
      response.writeHead(403).end();
      return;
    }
    response.setHeader("Access-Control-Allow-Origin", origin);
    response.setHeader("Access-Control-Allow-Headers", "content-type");
    response.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    response.setHeader("Vary", "Origin");
    if (request.method === "OPTIONS") {
      response.writeHead(204).end();
      return;
    }
    if (request.method !== "POST" || request.url !== `/${token}`) {
      response.writeHead(403).end();
      return;
    }
    let writePath;
    let readOperation;
    try {
      const input = JSON.parse(await readRequestBody(request, maxBodyBytes));
      if (input.op === "writeFile") writePath = input.path;
      let result;
      let readResultGate;
      if (input.op === "trace") {
        if (!["open", "open-uri", "resolve", "edit", "active-tab", "save-request", "save", "save-uri", "revert", "backup-open", "backup-request", "backup-created", "backup-error", "backup-delete-start", "backup-delete-done", "backup-missing-proof", "backup-journal"].includes(input.kind) || typeof input.value !== "string") throw Object.assign(new Error("Invalid trace event"), { code: "EINVAL" });
        const event = { kind: input.kind, value: input.value };
        if (input.kind.startsWith("backup-")) backupEvents.push(event);
        else events.push(event);
        if ((input.kind === "save-request" || input.kind === "save") && pausedSave) {
          const gate = pausedSave;
          gate.reach();
          await gate.promise;
        }
        result = null;
      } else if (input.op === "consumeMissingWorkbenchBackup") {
        result = removeNextWorkbenchBackup;
        removeNextWorkbenchBackup = false;
      } else if (input.op === "armNativeRestoreRead") {
        if (typeof input.path !== "string" || pausedRead?.armed !== false || pausedRead.path !== input.path) {
          throw Object.assign(new Error("No matching native restore read gate is waiting"), { code: "EINVAL" });
        }
        pausedRead.armed = true;
        result = null;
      } else {
        let readGate;
        if (input.op === "readDirectory" || input.op === "readFile") {
          readOperation = { id: ++readOperationId, path: input.path, op: input.op };
          readOperationEvents.push({ ...readOperation, kind: "read-request" });
          const event = { kind: input.op, path: input.path };
          readEvents.push(event);
          if (input.op === "readFile" && pausedRead?.armed && pausedRead.path === input.path) {
            readGate = pausedRead;
            if (readGate.nativeRestore) nativeRestoreReadEvents.push(event);
          }
          if (input.op === "readFile" && pausedReadResult?.path === input.path) {
            readResultGate = pausedReadResult;
            pausedReadResult = undefined;
          }
        }
        if (readGate !== undefined) {
          readGate.reach();
          await readGate.promise;
        }
        if (input.op === "writeFile") {
          writeOperationEvents.push({ kind: "write-request", path: input.path });
          if (typeof input.path === "string" && failedWritePrefix !== undefined
            && (input.path === failedWritePrefix || input.path.startsWith(`${failedWritePrefix}/`))) {
            throw Object.assign(new Error("Injected recovery-history write failure"), { code: "EACCES" });
          }
        }
        const gate = input.op === "writeFile" && pausedWrite?.path === input.path ? pausedWrite : undefined;
        if (gate !== undefined) {
          writeEvents.push({ kind: "write-request", path: input.path });
          gate.reach();
          await gate.promise;
        }
        result = input.op === "writeFile" ? await exclusive(() => perform(root, input)) : await perform(root, input);
        if (readResultGate !== undefined) {
          readResultGate.reach();
          await readResultGate.promise;
        }
        if (readOperation !== undefined) readOperationEvents.push({ ...readOperation, kind: "read-complete" });
        if (input.op === "writeFile") writeOperationEvents.push({ kind: "write", path: input.path });
        if (gate !== undefined) writeEvents.push({ kind: "write", path: input.path });
        if (input.op === "writeFile" && input.path === persistThenFailPath) {
          persistedWrite = { path: input.path, bytes: Buffer.from(input.data, "base64") };
          persistThenFailPath = undefined;
          throw Object.assign(new Error("Injected refusal after target bytes were persisted"), { code: "EACCES" });
        }
      }
      response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ result }));
      readResultGate?.finish();
    } catch (error) {
      if (readOperation !== undefined) readOperationEvents.push({ ...readOperation, kind: "read-failed", message: error instanceof Error ? error.message : String(error) });
      if (typeof writePath === "string") {
        const failure = { kind: "write-failed", path: writePath };
        failedWriteEvents.push(failure);
        writeOperationEvents.push(failure);
        writeFailureDetails.push({ ...failure, code: error?.code ?? null, message: error instanceof Error ? error.message : String(error) });
      }
      if (response.headersSent) {
        response.destroy(error);
        return;
      }
      response.writeHead(400, { "Content-Type": "application/json" }).end(JSON.stringify({ error: error.code ?? "EINVAL", message: error.message }));
    }
  });
  await new Promise((resolveListen, reject) => server.listen(0, "127.0.0.1", resolveListen).once("error", reject));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Could not bind test filesystem bridge");
  return {
    authority: `${workspaceId}.${address.port}`,
    token,
    events: () => events.slice(),
    backupEvents: () => backupEvents.slice(),
    readEvents: () => readEvents.slice(),
    readOperationEvents: () => readOperationEvents.slice(),
    nativeRestoreReadEvents: () => nativeRestoreReadEvents.slice(),
    writeEvents: () => writeEvents.slice(),
    writeOperationEvents: () => writeOperationEvents.slice(),
    failedWriteEvents: () => failedWriteEvents.slice(),
    writeFailureDetails: () => writeFailureDetails.slice(),
    removeNextWorkbenchBackup: () => { removeNextWorkbenchBackup = true; },
    persistedWriteAttempt: (path) => persistedWrite?.path === path ? new Uint8Array(persistedWrite.bytes) : null,
    persistThenFailWriteAt: (path) => {
      if (failedWritePrefix !== undefined || persistThenFailPath !== undefined) throw new Error("A backing-write failure is already armed");
      if (typeof path !== "string" || !path.startsWith("/") || path === "/" || path.endsWith("/")
        || path.includes("//") || path.split("/").some((segment) => segment === "." || segment === "..")) {
        throw new Error("Persist-then-refuse requires a canonical absolute file path");
      }
      persistedWrite = undefined;
      persistThenFailPath = path;
    },
    /** Run a proof's own read of the real files between writes, never during one. */
    observe: (operation) => exclusive(operation),
    failWritesUnder: (pathPrefix) => {
      if (failedWritePrefix !== undefined) throw new Error("Recovery-history write failure is already armed");
      if (typeof pathPrefix !== "string" || !pathPrefix.startsWith("/") || pathPrefix.endsWith("/")
        || pathPrefix.includes("//") || pathPrefix.split("/").some((segment) => segment === "." || segment === "..")) {
        throw new Error("Recovery-history write failure requires a canonical absolute directory path");
      }
      failedWritePrefix = pathPrefix;
    },
    allowWrites: () => { failedWritePrefix = undefined; persistThenFailPath = undefined; },
    pauseSave: () => {
      if (pausedSave) throw new Error("A save is already paused");
      let release;
      let reach;
      const reached = new Promise((resolveReached) => { reach = resolveReached; });
      const promise = new Promise((resolveGate) => { release = resolveGate; });
      pausedSave = { promise, release, reach: () => reach() };
      return reached;
    },
    resumeSave: () => { pausedSave?.release(); pausedSave = undefined; },
    pauseReadResult: (path) => {
      if (pausedRead || pausedReadResult) throw new Error("A filesystem read is already paused");
      let release;
      let reach;
      let finish;
      const reached = new Promise((resolveReached) => { reach = resolveReached; });
      const completed = new Promise((resolveCompleted) => { finish = resolveCompleted; });
      const promise = new Promise((resolveGate) => { release = resolveGate; });
      const gate = { path, promise, release, reach: () => reach(), finish: () => finish() };
      pausedReadResult = gate;
      return { reached, completed, release: () => gate.release() };
    },
    pauseRead: (path) => {
      if (pausedRead) throw new Error("A filesystem read is already paused");
      let release;
      let reach;
      const reached = new Promise((resolveReached) => { reach = resolveReached; });
      const promise = new Promise((resolveGate) => { release = resolveGate; });
      pausedRead = { path, armed: true, promise, release, reach: () => reach() };
      return reached;
    },
    pauseNativeRestoreRead: (path) => {
      if (pausedRead) throw new Error("A filesystem read is already paused");
      let release;
      let reach;
      const reached = new Promise((resolveReached) => { reach = resolveReached; });
      const promise = new Promise((resolveGate) => { release = resolveGate; });
      pausedRead = { path, armed: false, nativeRestore: true, promise, release, reach: () => reach() };
      return reached;
    },
    resumeRead: () => {
      pausedRead?.release();
      pausedRead = undefined;
      pausedReadResult?.release();
      pausedReadResult = undefined;
    },
    pauseWrite: (path) => {
      if (pausedWrite) throw new Error("A backing write is already paused");
      let release;
      let reach;
      const reached = new Promise((resolveReached) => { reach = resolveReached; });
      const promise = new Promise((resolveGate) => { release = resolveGate; });
      pausedWrite = { path, promise, release, reach: () => reach() };
      return reached;
    },
    resumeWrite: () => { pausedWrite?.release(); pausedWrite = undefined; },
    close: () => new Promise((resolveClose, reject) => server.close((error) => error ? reject(error) : resolveClose())),
  };
}

export async function readRequestBody(request, maxBodyBytes) {
  let body = "";
  let size = 0;
  const decoder = new StringDecoder("utf8");
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBodyBytes) throw Object.assign(new Error("Request too large"), { code: "EFBIG" });
    body += decoder.write(chunk);
  }
  return body + decoder.end();
}

async function checkedPath(root, path, allowMissing = false) {
  if (typeof path !== "string" || !path.startsWith("/") || path.includes("\\") || path.includes("\0")) throw Object.assign(new Error("Invalid path"), { code: "EINVAL" });
  const segments = path === "/" ? [] : path.slice(1).split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) throw Object.assign(new Error("Invalid path segment"), { code: "EINVAL" });
  const target = resolve(root, ...segments);
  const within = relative(root, target);
  if (within === ".." || within.startsWith(`..${sep}`)) throw Object.assign(new Error("Path escapes workspace"), { code: "EACCES" });
  let current = root;
  for (let index = 0; index < segments.length; index += 1) {
    current = join(current, segments[index]);
    try {
      if ((await lstat(current)).isSymbolicLink()) throw Object.assign(new Error("Symlinks are not allowed"), { code: "EACCES" });
    } catch (error) {
      if (error.code !== "ENOENT" || !allowMissing || (allowMissing !== "parents" && index !== segments.length - 1)) throw error;
    }
  }
  return target;
}

async function perform(root, input) {
  if (!input || typeof input !== "object") throw Object.assign(new Error("Invalid request"), { code: "EINVAL" });
  const missing = input.op === "createDirectory" ? "parents" : ["writeFile", "rename"].includes(input.op);
  const target = await checkedPath(root, input.path, missing);
  switch (input.op) {
    case "stat": {
      const entry = await stat(target);
      return { type: entry.isDirectory() ? 2 : 1, ctime: entry.ctimeMs, mtime: entry.mtimeMs, size: entry.size };
    }
    case "readDirectory": {
      const entries = await readdir(target, { withFileTypes: true });
      return entries.filter((entry) => !entry.isSymbolicLink()).map((entry) => [entry.name, entry.isDirectory() ? 2 : 1]);
    }
    case "readFile": {
      const file = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW);
      try { return (await file.readFile()).toString("base64"); } finally { await file.close(); }
    }
    case "writeFile": {
      if (typeof input.data !== "string" || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(input.data)) throw Object.assign(new Error("Invalid bytes"), { code: "EINVAL" });
      if (!input.create && !input.overwrite) {
        await lstat(target);
        throw Object.assign(new Error("File exists"), { code: "EEXIST" });
      }
      let flags = constants.O_WRONLY | constants.O_NOFOLLOW;
      if (input.create) flags |= constants.O_CREAT;
      if (!input.overwrite) flags |= constants.O_EXCL;
      flags |= constants.O_TRUNC;
      const { file, created } = await openProofFile(target, flags, input.create, input.overwrite);
      try { await file.writeFile(Buffer.from(input.data, "base64")); } finally { await file.close(); }
      return { created };
    }
    case "createDirectory": await mkdir(target, { recursive: true }); return null;
    case "delete":
      if (target === root) throw Object.assign(new Error("Cannot delete workspace root"), { code: "EACCES" });
      await rm(target, { recursive: Boolean(input.recursive) }); return null;
    case "rename": {
      const destination = await checkedPath(root, input.destination, true);
      if (target === root || destination === root) throw Object.assign(new Error("Cannot rename workspace root"), { code: "EACCES" });
      if (!input.overwrite) {
        try { await lstat(destination); throw Object.assign(new Error("Destination exists"), { code: "EEXIST" }); }
        catch (error) { if (error.code !== "ENOENT") throw error; }
      }
      await rename(target, destination); return null;
    }
    default: throw Object.assign(new Error("Unknown operation"), { code: "EINVAL" });
  }
}

export async function openProofFile(target, flags, create, overwrite, openFile = open) {
  if (!create) return { file: await openFile(target, flags, 0o600), created: false };
  for (;;) {
    try {
      return { file: await openFile(target, flags | constants.O_EXCL, 0o600), created: true };
    } catch (error) {
      if (error.code !== "EEXIST" || !overwrite) throw error;
    }
    try {
      return { file: await openFile(target, flags & ~constants.O_CREAT, 0o600), created: false };
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
}
