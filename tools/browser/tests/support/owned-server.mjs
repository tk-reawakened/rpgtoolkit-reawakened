// Owns one long-running staging CLI for a browser proof. The proof's worker holds this process's stdin: a worker torn down
// by a timeout or an interrupt never reaches its `finally`, but its pipe still closes. Then stop the server and collect the
// proof's private directory. An ordinary kill() stops only the server, so the proof can go on to inspect the archive.
//
//   node owned-server.mjs <private directory> <script> [args...]
import { spawn } from "node:child_process";
import { rmSync } from "node:fs";

const [, , directory, ...command] = process.argv;
const server = spawn(process.execPath, command, { stdio: ["pipe", "inherit", "inherit"] });
let abandoned = false;
function stop(orphaned) {
  abandoned ||= orphaned;
  server.kill();
}
// A line written just as the server exits is not an error worth failing over.
server.stdin.on("error", () => {});
process.stdin.pipe(server.stdin, { end: false });
process.stdin.on("end", () => stop(true));
process.stdin.on("error", () => stop(true));
for (const signal of ["SIGINT", "SIGHUP"]) process.on(signal, () => stop(true));
process.on("SIGTERM", () => stop(false));
server.on("close", (code) => {
  if (abandoned) rmSync(directory, { recursive: true, force: true });
  process.exit(code ?? 0);
});
