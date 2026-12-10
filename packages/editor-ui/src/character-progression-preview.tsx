import {
  projectCharacterProgression,
  type CharacterAuthoringFields,
  type CharacterProgressionField,
  type CharacterProgressionRow,
} from "@tk-reawakened/editor-model";

/**
 * The Progression section's bounded growth preview (story 29.5, #2966;
 * docs/design/character-progression-preview.md). It reads the open character and never runs a project script.
 */

const FIELD_LABELS: Readonly<Record<CharacterProgressionField, string>> = {
  startingLevel: "Starting level",
  firstLevelExp: "Experience for first level-up",
  experienceIncrease: "Experience increase per level",
  maxLevel: "Maximum level",
  levelUpType: "Level-up type",
  "levelIncreases.hp": "HP increase per level",
  "levelIncreases.dp": "DP increase per level",
  "levelIncreases.fp": "FP increase per level",
  "levelIncreases.smp": "SMP increase per level",
  "startingStats.maxHp": "Maximum health (max HP)",
  "startingStats.dp": "Defence (DP)",
  "startingStats.fp": "Fighting power (FP)",
  "startingStats.maxSmp": "Maximum special-move power (max SMP)",
};

const CHART_WIDTH = 320;
const CHART_HEIGHT = 120;
const CHART_PADDING = 12;

function chartGeometry(rows: readonly CharacterProgressionRow[]): {
  readonly points: string;
  readonly dots: readonly { readonly level: number; readonly x: number; readonly y: number }[];
  readonly max: number;
} {
  const max = Math.max(...rows.map((row) => row.totalExperience), 1);
  const step = rows.length > 1 ? (CHART_WIDTH - CHART_PADDING * 2) / (rows.length - 1) : 0;
  const dots = rows.map((row, index) => ({
    level: row.level,
    x: Math.round((rows.length > 1 ? CHART_PADDING + index * step : CHART_WIDTH / 2) * 100) / 100,
    y: Math.round((CHART_HEIGHT - CHART_PADDING - (row.totalExperience / max) * (CHART_HEIGHT - CHART_PADDING * 2)) * 100) / 100,
  }));
  return { points: dots.map((dot) => `${dot.x},${dot.y}`).join(" "), dots, max };
}

function rangeSentence(rows: readonly CharacterProgressionRow[], cappedByMaximum: boolean): string {
  const first = rows[0]?.level ?? 0;
  const last = rows[rows.length - 1]?.level ?? 0;
  const span = `levels ${first} to ${last}`;
  return cappedByMaximum
    ? `Showing ${span}, ending at the configured maximum level.`
    : `Showing the next ${rows.length} ${rows.length === 1 ? "level" : "levels"} (${span}). Higher levels are not previewed.`;
}

export function CharacterProgressionPreview({ character }: { readonly character: CharacterAuthoringFields }) {
  const projection = projectCharacterProgression({
    startingLevel: character.stats.level,
    firstLevelExp: character.firstLevelExp,
    experienceIncrease: character.experienceIncrease,
    maxLevel: character.maxLevel,
    levelUpType: character.levelUpType,
    levelIncreases: character.levelIncreases,
    startingStats: {
      maxHp: character.stats.maxHp,
      dp: character.stats.dp,
      fp: character.stats.fp,
      maxSmp: character.stats.maxSmp,
    },
  });
  const heading = <h3>Level preview</h3>;
  if (projection.kind === "invalid") {
    return <div class="tkr-character-progression-preview">
      {heading}
      <p class="tkr-character-error" role="alert">{FIELD_LABELS[projection.field]}: {projection.message} The preview is unavailable until this is corrected.</p>
    </div>;
  }
  if (projection.kind === "disabled") {
    return <div class="tkr-character-progression-preview">
      {heading}
      <p role="status">{projection.message}</p>
    </div>;
  }
  const range = rangeSentence(projection.rows, projection.cappedByMaximum);
  const view = projection.rows[0]?.level ?? 0;
  const end = projection.rows[projection.rows.length - 1]?.level ?? 0;
  const geometry = chartGeometry(projection.rows);
  return <section class="tkr-character-progression-preview" aria-label="Level progression preview">
    {heading}
    <p class="tkr-character-section-help">{range} The preview uses this character's starting values and the configured default growth.</p>
    <figure class="tkr-character-progression-chart">
      <svg viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`} role="img" aria-label={`Chart of the total experience needed to reach levels ${view} to ${end}.`}>
        <line x1={CHART_PADDING} y1={CHART_HEIGHT - CHART_PADDING} x2={CHART_WIDTH - CHART_PADDING} y2={CHART_HEIGHT - CHART_PADDING} stroke="currentColor" stroke-opacity="0.4" />
        <polyline fill="none" stroke="currentColor" stroke-width="2" points={geometry.points} />
        {geometry.dots.map((dot) => <circle key={dot.level} cx={dot.x} cy={dot.y} r="2.5" fill="currentColor" />)}
        <text x={CHART_PADDING} y={CHART_PADDING - 3}>{geometry.max} experience</text>
        <text x={CHART_PADDING} y={CHART_HEIGHT - 2}>{view}</text>
        <text x={CHART_WIDTH - CHART_PADDING} y={CHART_HEIGHT - 2} text-anchor="end">{end}</text>
      </svg>
      <figcaption>Total experience needed to reach each level.</figcaption>
    </figure>
    <table aria-label="Level progression preview table">
      <caption>{range}</caption>
      <thead><tr>
        <th scope="col">Level</th>
        <th scope="col">Total experience to reach</th>
        <th scope="col">Experience for the next level</th>
        <th scope="col">Max HP</th>
        <th scope="col">DP</th>
        <th scope="col">FP</th>
        <th scope="col">Max SMP</th>
      </tr></thead>
      <tbody>{projection.rows.map((row) => <tr key={row.level}>
        <th scope="row">{row.level}</th>
        <td>{row.totalExperience}</td>
        <td>{row.nextLevelExperience ?? "—"}</td>
        <td>{row.maxHp}</td>
        <td>{row.dp}</td>
        <td>{row.fp}</td>
        <td>{row.maxSmp}</td>
      </tr>)}</tbody>
    </table>
    <p class="tkr-character-section-help">Current HP and current SMP are not refilled when a level is gained; only their maximums grow.</p>
    {character.levelUpProgram.trim() !== "" && <p class="tkr-character-note">This preview shows only the configured default growth. The level-up program "{character.levelUpProgram}" may change these results when it runs; the editor does not run it.</p>}
  </section>;
}
