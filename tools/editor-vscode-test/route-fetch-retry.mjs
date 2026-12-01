const transientFetchFailure = (error) => error?.code === "ECONNRESET"
  || /(?:ECONNRESET|socket hang up|connection reset)/i.test(String(error?.message ?? error));

/** Retry only transient local-server transport resets; other failures remain immediate and visible. */
export async function routeFetchWithRetry(route) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await route.fetch();
    } catch (error) {
      if (!transientFetchFailure(error) || attempt >= 2) throw error;
      await new Promise((resolve) => setTimeout(resolve, 50 * (attempt + 1)));
    }
  }
}
