/**
 * `@tk-reawakened/script-tools` - the shared RPGCode tooling library of epic 10
 * (docs/spec/engine/rpgcode-tooling.md).
 *
 * One `analyse()` entry produces the TOOL-3 diagnostic model over the core
 * parser; `projectHelp()` and `helpFor()` project the command documentation for
 * hover, call tips and the documentation site. The package is pure: no Node API,
 * no DOM, no I/O - every input is a string or a value the caller passes in.
 */

export { analyse } from "./analyse.ts";
export type { Analysis, AnalyseOptions } from "./analyse.ts";
export { applyEdits, convertTk2, legacyFixes, legacyPrefixLines, sameInPlaceBehavior, sameLowering, sigilFixes, tk2ConversionRefusal, tk2UnsupportedFragments } from "./fixes.ts";
export type { LegacyFix, LegacyOptions, LegacyReview, Tk2Outcome, UnsupportedFragment } from "./fixes.ts";
export { programBlocks, type ProgramBlock } from "./program-blocks.ts";
export { classifyProgram, programBookmarks, publicCommandNames, PROGRAM_TOKEN_MODIFIERS, PROGRAM_TOKEN_TYPES } from "./program-text.ts";
export type { ClassifyOptions, ProgramBookmark, ProgramToken, ProgramTokenModifier, ProgramTokenType } from "./program-text.ts";
export { canonicalNames, formatChanged, formatCheck, formatSource } from "./format.ts";
export type { FormatCheck, FormatDialect, FormatFile, FormatJobs, FormatOptions, FormatResult, FormatSkipReason } from "./format.ts";
export { SCRIPT_TRANSFORMS, transformSource } from "./transform.ts";
export type { ScriptTransformId, ScriptTransformRefusal, ScriptTransformRequest, ScriptTransformResult, ScriptTransformStep } from "./transform.ts";
export { lint, readLintConfig, RULES } from "./lint.ts";
export { indexLintProject, isLintHookAssetPath, lintProjectRoot } from "./lint-project.ts";
export type { LintConfig, LintIgnore, LintResult, LintSeverity, LintSummary, LintOptions, RuleDefinition, RuleId, Unassessed, UnassessedReason } from "./lint.ts";
export { rangeOf, sliceRange } from "./diagnostics.ts";
export type { Diagnostic, Position, Range, Severity, TextEdit } from "./diagnostics.ts";
export { helpFor, projectHelp } from "./help.ts";
export type { HelpEntry } from "./help.ts";
export { buildIndex, INDEX_SCHEMA } from "./index-document.ts";
export type {
  IndexCall,
  IndexClass,
  IndexDocument,
  IndexFunction,
  IndexInclude,
  IndexLabel,
  IndexListener,
  IndexMember,
  IndexMethod,
  IndexOptions,
  IndexPos,
  IndexProgram,
  IndexProgramInput,
  IndexReference,
  IndexStartup,
} from "./index-document.ts";
