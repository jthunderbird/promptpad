// Merge log: every region that both this window and another side changed between two syncs, with what
// each side had and what the merge kept (block texts cut short). Kept in this browser only (the last 200
// entries; the key is outside the `promptpad.` prefix a host mirrors), and copied from Help when a merge
// looks wrong, so the exact case can be replayed.
import type { MergeResult } from './merge';

const KEY = 'ppmergelog';
const MAX = 200;
const win = Math.random().toString(36).slice(2, 7);

function read(): unknown[] {
  try { const a = JSON.parse(localStorage.getItem(KEY) ?? '[]'); return Array.isArray(a) ? a : []; } catch { return []; }
}

/** Record the regions of a merge that both sides changed. `from` is where the other side came from. */
export function logMerge(from: 'file' | 'github', res: MergeResult) {
  if (!res.notes.length) return;
  const e = { at: new Date().toISOString(), win, from, conflicts: res.conflicts, regions: res.notes };
  console.debug('promptpad merge', e);
  try {
    const all = read();
    all.push(e);
    localStorage.setItem(KEY, JSON.stringify(all.slice(-MAX)));
  } catch { /* storage full or blocked: the console still has it */ }
}

/** The log as text to paste into a bug report. */
export function mergeLogText(version: string): string {
  const all = read();
  return `promptpad ${version} merge log (${all.length} entries, this browser)\n` + JSON.stringify(all, null, 1);
}

export function clearMergeLog() {
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
}
