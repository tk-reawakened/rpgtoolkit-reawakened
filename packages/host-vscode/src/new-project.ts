import {
  STARTER_DEFINITIONS,
  createNewProject,
  suggestedMainFile,
  validateNewProject,
  type NewProjectProblem,
  type NewProjectSettings,
  type NewProjectStorage,
  type StarterDefinition,
  type WizardHistory,
} from "@tk-reawakened/editor-model";

/**
 * The new-project questions (T-04) for a host with no form of its own: one question after another, each answerable from the
 * keyboard, each cancellable. The model decides what is valid and writes the project; the host's input box, pick list and
 * folder dialog only show and ask, so VS Code and the browser make the same project from the same answers. Dismissing any
 * question, or the folder dialog, creates nothing.
 */
export interface NewProjectUi {
  /** Ask for a line of text; `undefined` when the user dismisses it. `validate` answers a problem to show, or `null`. */
  input(question: { readonly title: string; readonly prompt: string; readonly value: string; readonly validate: (value: string) => string | null }): Promise<string | undefined>;
  /**
   * Ask which of `items` to copy in; none is chosen at first, and `undefined` means the user dismissed it (an empty list is
   * an answer: a blank project). An item with `available: false` is listed with its `detail` reason; picking it is refused
   * by the model, not dropped.
   */
  pickMany(question: {
    readonly title: string;
    readonly items: readonly { readonly id: string; readonly label: string; readonly description: string; readonly detail: string; readonly available: boolean; readonly picked?: boolean; readonly selectable?: boolean }[];
    /** A line the picker shows above the list (for example why it is being asked again). */
    readonly message?: string;
  }): Promise<readonly string[] | undefined>;
}

/** A folder the person chose, as the file system the project is written to and as the host's own handle to it. */
export interface NewProjectDestination<Handle> {
  readonly storage: NewProjectStorage;
  readonly handle: Handle;
  /** The new project's own history, so the whole creation is one restorable group (ADR 0022 D12.10 item 6). */
  readonly history?: WizardHistory;
}

export interface NewProjectEnvironment<Handle> {
  readonly ui: NewProjectUi;
  /** Ask for the destination folder; `undefined` when the user dismisses the dialog. */
  readonly chooseDestination: () => Promise<NewProjectDestination<Handle> | undefined>;
  /** The starter items to offer and create; the catalogue by default. */
  readonly starters?: readonly StarterDefinition[];
}

export type NewProjectOutcome<Handle> =
  | { readonly ok: true; readonly handle: Handle; readonly mainPath: string; readonly written: readonly string[] }
  | { readonly ok: false; readonly reason: "cancelled" | "refused"; readonly message: string };

const cancelled: NewProjectOutcome<never> = { ok: false, reason: "cancelled", message: "No project was created." };

export async function runNewProject<Handle>(env: NewProjectEnvironment<Handle>): Promise<NewProjectOutcome<Handle>> {
  const starters = env.starters ?? STARTER_DEFINITIONS;
  const { ui } = env;
  const title = "New project";
  const message = (problems: readonly NewProjectProblem[], field: keyof NewProjectSettings): string | null => problems.find((problem) => problem.field === field)?.message ?? null;

  const gameName = await ui.input({ title, prompt: "Game name", value: "", validate: (value) => message(validateNewProject({ gameName: value, mainFile: "x.gam", starters: [] }, starters), "gameName") });
  if (gameName === undefined) return cancelled;
  const mainFile = await ui.input({
    title,
    prompt: "Main file name (kept in the Main folder)",
    value: suggestedMainFile(gameName),
    validate: (value) => message(validateNewProject({ gameName, mainFile: value, starters: [] }, starters), "mainFile"),
  });
  if (mainFile === undefined) return cancelled;
  const starterQuestion = (chosen: readonly string[], notice?: string) => ({
    title: `${title}: starter contents (nothing is copied unless you tick it)`,
    ...(notice === undefined ? {} : { message: notice }),
    items: starters.map((item) => {
      const conflict = item.unavailable === null && item.contribute !== null && !chosen.includes(item.id)
        ? starters.find((other) => chosen.includes(other.id) && (other.excludes?.includes(item.id) === true || item.excludes?.includes(other.id) === true))
        : undefined;
      const available = item.unavailable === null && item.contribute !== null && conflict === undefined;
      const reason = item.unavailable ?? (conflict === undefined ? null : `Not available together with ${conflict.label}; untick it first.`);
      return {
        id: item.id,
        label: item.label,
        description: available ? item.writes : "Not available",
        detail: available ? `${item.description} Provenance: ${item.provenance}` : reason ?? "No material is available.",
        available,
        picked: chosen.includes(item.id),
        selectable: conflict === undefined,
      };
    }),
  });
  let picked = await ui.pickMany(starterQuestion([]));
  if (picked === undefined) return cancelled;
  const chosen = picked;
  let settings: NewProjectSettings = { gameName, mainFile, starters: chosen };
  let problems = validateNewProject(settings, starters);
  if (problems.length > 0 && problems.every((problem) => problem.field === "starters")) {
    // Reopen the picker with the other answers kept and the conflicting choices disabled, so a combination is correctable
    // instead of losing everything the person typed (#4578). A second refusal is final.
    // Keep the choice that declares the exclusion (the Demo) and untick only what it replaces; the picker then shows the
    // dropped items as unavailable instead of silently carrying an impossible combination.
    const kept = chosen.filter((id) => !chosen.some((other) => other !== id && starters.find((starter) => starter.id === other)?.excludes?.includes(id)));
    picked = await ui.pickMany(starterQuestion(kept, `${problems[0]!.message} Choose again; your other choices are kept.`));
    if (picked === undefined) return cancelled;
    settings = { gameName, mainFile, starters: picked };
    problems = validateNewProject(settings, starters);
  }
  if (problems.length > 0) return { ok: false, reason: "refused", message: problems[0]!.message };
  const destination = await env.chooseDestination();
  if (destination === undefined) return cancelled;

  try {
    const created = await createNewProject(destination.storage, settings, starters, destination.history);
    if (!created.ok) return { ok: false, reason: "refused", message: created.message };
    return { ok: true, handle: destination.handle, mainPath: created.mainPath, written: created.written };
  } catch (error) {
    return { ok: false, reason: "refused", message: error instanceof Error ? error.message : String(error) };
  }
}
