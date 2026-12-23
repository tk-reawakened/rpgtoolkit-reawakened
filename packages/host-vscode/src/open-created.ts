/**
 * Open a file that New has just written. The file stays when that fails, so say that it was saved: a bare failure would
 * read as if nothing had been made, and trying again would make a second file.
 */
export async function openCreated(path: string, open: () => PromiseLike<unknown>, tell: (message: string) => unknown): Promise<void> {
  try {
    await open();
  } catch (error) {
    tell(`${path} saved · Not opened: ${error instanceof Error ? error.message : String(error)}`);
  }
}
