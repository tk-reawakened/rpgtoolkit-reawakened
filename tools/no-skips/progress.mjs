// Execution-ordered events identify work still active if a CI shard stalls.
// Completion events also carry the source location and duration used by the exception ledger.
export default async function* progress(source) {
  for await (const event of source) {
    if (event.type !== "test:dequeue" && event.type !== "test:complete") continue;
    const { file, line, name, details } = event.data;
    const completing = event.type === "test:complete";
    const record = {
      file: file ?? null,
      line: line ?? null,
      name,
      type: completing ? details?.type ?? null : null,
      duration_ms: completing && Number.isFinite(details?.duration_ms) ? details.duration_ms : null,
    };
    yield `test-progress ${completing ? "finish" : "start"} ${JSON.stringify(record)}\n`;
  }
}
