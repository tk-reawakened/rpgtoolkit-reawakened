/**
 * The brace blocks of a program (docs/spec/engine/rpgcode-tooling.md#tool-15-folds): what the editor folds and pins
 * while scrolling, and what gives a function its whole extent. It reads the text alone, so it answers for a program
 * that does not compile; braces inside comments and strings are skipped as the colouring classifies them.
 */

import { classifyProgram, type ClassifyOptions } from "./program-text.ts";

export type ProgramBlock = {
  /** 0-based first line: the `{` line, or the header line above a `{` that starts its own line. */
  readonly startLine: number;
  /** 0-based last line: the `}` line, or the line before a `}` that starts its own line. */
  readonly endLine: number;
  /** 0-based position of the opening `{`. */
  readonly open: { readonly line: number; readonly character: number };
  /** 0-based position of the closing `}`. */
  readonly close: { readonly line: number; readonly character: number };
};

const firstText = (text: string): number => text.search(/\S/);

/** Every block of `source` whose last line comes after its first, ordered by first line and then outer first. */
export function programBlocks(source: string, options: ClassifyOptions = {}): readonly ProgramBlock[] {
  const lines = source.split("\n").map((line) => (line.endsWith("\r") ? line.slice(0, -1) : line));
  // Blank out comments and strings, so their braces are not code.
  const masked = lines.map((line) => line.split(""));
  for (const token of classifyProgram(source, options)) {
    if (token.type !== "comment" && token.type !== "string") continue;
    const row = masked[token.line];
    if (row === undefined) continue;
    for (let at = token.start; at < token.start + token.length && at < row.length; at += 1) row[at] = " ";
  }
  const code = masked.map((row) => row.join(""));

  const blocks: ProgramBlock[] = [];
  const open: { line: number; character: number }[] = [];
  for (let line = 0; line < code.length; line += 1) {
    const text = code[line]!;
    for (let character = 0; character < text.length; character += 1) {
      const ch = text[character];
      if (ch === "{") {
        open.push({ line, character });
      } else if (ch === "}") {
        const start = open.pop();
        if (start === undefined) continue;
        let startLine = start.line;
        if (firstText(code[start.line]!) === start.character) {
          for (let earlier = start.line - 1; earlier >= 0; earlier -= 1) {
            if (/\S/.test(lines[earlier]!)) {
              startLine = earlier;
              break;
            }
          }
        }
        const endLine = firstText(text) === character ? line - 1 : line;
        if (endLine > startLine) blocks.push({ startLine, endLine, open: start, close: { line, character } });
      }
    }
  }
  return blocks.sort((left, right) =>
    left.startLine - right.startLine
    || left.open.line - right.open.line
    || left.open.character - right.open.character);
}
