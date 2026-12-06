// Retry one CDP evaluation that timed out, in bounded slices with backoff.
//
// The owner rule for virtual-device and browser proofs requires asynchronous
// CDP calls under host load to use bounded retry slices rather than one
// monolithic timeout (AGENTS.md, "Prevent test and host overload"). Only a
// request-bound timeout is retried; a real evaluation error still aborts.

/** The default is four attempts: 1.5 s each plus 100/200/400 ms backoff. */
export async function evaluateWithRetry(evaluate, expression, options = {}, {
  attempts = 4,
  baseDelayMs = 100,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  isTimeout = (error) => error instanceof Error && /did not answer within \d+ ms/.test(error.message),
} = {}) {
  const count = Math.max(1, Math.trunc(attempts));
  let lastError;
  for (let attempt = 0; attempt < count; attempt += 1) {
    try {
      return await evaluate(expression, options);
    } catch (error) {
      lastError = error;
      if (!isTimeout(error) || attempt + 1 >= count) throw error;
      await sleep(baseDelayMs * 2 ** attempt);
    }
  }
  throw lastError;
}
