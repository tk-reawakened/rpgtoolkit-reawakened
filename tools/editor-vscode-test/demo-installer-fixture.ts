import { BUNDLED_CATALOG, STARTER_DEFINITIONS, packStarter, type ContentCatalog, type StarterDefinition } from "@tk-reawakened/editor-model";

// Exercise the installer and game independently of the release gate; this is not an art approval.
export const DEMO_INSTALLER_FIXTURE = STARTER_DEFINITIONS.map((item) => item.id === "basic-demo"
  ? packStarter(BUNDLED_CATALOG, "basic-demo-opening", { id: "basic-demo", excludes: ["start-program", "start-board", "start-character"] })
  : item);

/** Assemble the two packs for game-runtime proofs, not as an offer to creators. */
export function demoFixtureWithTitle(catalog: ContentCatalog): readonly StarterDefinition[] {
  const demo = DEMO_INSTALLER_FIXTURE.find((item) => item.id === "basic-demo")!;
  const title = packStarter(catalog, "basic-demo-title", { id: "title", excludes: [], main: { startupPrg: "title.prg" } });
  if (demo.contribute === null || title.contribute === null) throw new Error("The test packs must be available.");
  const combined: StarterDefinition = {
    ...demo,
    verify: async () => (await demo.verify?.()) ?? (await title.verify?.()) ?? null,
    contribute: () => {
      const base = demo.contribute!();
      const extra = title.contribute!();
      return { files: [...base.files, ...extra.files], deferred: [...(base.deferred ?? []), ...(extra.deferred ?? [])], main: { ...base.main, ...extra.main } };
    },
  };
  return DEMO_INSTALLER_FIXTURE.map((item) => item.id === "basic-demo" ? combined : item);
}
