/**
 * Phase markers shared by the endurance profiles.
 *
 * Pure: parses what k6 logs (`LOADTEST_PHASE <name> <epoch-ms> <iso>`) into the
 * `phases.json` artifact. Used by `scripts/analysis/extract-phases.mjs` and by tests.
 */

export const PHASE_LINE = /LOADTEST_PHASE\s+([A-Za-z0-9._-]+)\s+(\d{10,16})\s+(\S+)/;

/**
 * @returns {{ count: number, windowMs: number|null, phases: Array<{name:string,atMs:number,at:string}>, gaps: Array<{from:string,to:string,ms:number}> }}
 */
export function parsePhaseMarkers(text) {
  const phases = [];

  for (const line of String(text ?? '').split(/\r?\n/)) {
    const match = PHASE_LINE.exec(line);
    if (!match) continue;
    const atMs = Number(match[2]);
    if (!Number.isFinite(atMs)) continue;
    phases.push({ name: match[1], atMs, at: new Date(atMs).toISOString() });
  }

  phases.sort((a, b) => a.atMs - b.atMs);

  const gaps = [];
  for (let index = 1; index < phases.length; index += 1) {
    gaps.push({
      from: phases[index - 1].name,
      to: phases[index].name,
      ms: phases[index].atMs - phases[index - 1].atMs,
    });
  }

  return {
    count: phases.length,
    windowMs: phases.length > 1 ? phases[phases.length - 1].atMs - phases[0].atMs : null,
    phases,
    gaps,
  };
}
