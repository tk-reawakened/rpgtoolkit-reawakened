import { expect, type Page } from "@playwright/test";

type HeldWrite = { reached: boolean; release(): void };

export interface WriteHold {
  /** Waits for the page to try to commit the held write. Fails within the expect timeout if it never does. */
  reached(): Promise<void>;
  /** Lets the held write commit. */
  release(): Promise<void>;
}

/**
 * Holds the commit of the page's next write to a file called `fileName`, so a proof can look at the disk while a save
 * or a creation is still pending. The page's own writable is used; only its `close` waits.
 */
export async function holdNextWrite(page: Page, fileName: string): Promise<WriteHold> {
  await page.evaluate((name) => {
    let release = (): void => {};
    const released = new Promise<void>((resolve) => { release = resolve; });
    const held: HeldWrite = { reached: false, release };
    const create = FileSystemFileHandle.prototype.createWritable;
    FileSystemFileHandle.prototype.createWritable = async function (this: FileSystemFileHandle, options?: FileSystemCreateWritableOptions) {
      const writable = await create.call(this, options);
      if (this.name !== name) return writable;
      FileSystemFileHandle.prototype.createWritable = create;
      const close = writable.close.bind(writable);
      writable.close = async () => {
        held.reached = true;
        await released;
        await close();
      };
      return writable;
    };
    (window as Window & { __tkrHeldWrite?: HeldWrite }).__tkrHeldWrite = held;
  }, fileName);
  return {
    async reached() {
      await expect.poll(
        () => page.evaluate(() => (window as Window & { __tkrHeldWrite?: HeldWrite }).__tkrHeldWrite!.reached),
        { message: `the page never tried to write ${fileName}` },
      ).toBe(true);
    },
    async release() {
      await page.evaluate(() => (window as Window & { __tkrHeldWrite?: HeldWrite }).__tkrHeldWrite!.release());
    },
  };
}
