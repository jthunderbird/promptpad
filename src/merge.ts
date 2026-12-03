// Three-way merge of workspaces, so several promptpad instances can edit one file
// (for example on a network share) and pick up each other's changes.
//
//   base   = what this instance last read from or wrote to the file
//   local  = what this instance has now
//   remote = what is in the file now
//
// Tabs are matched by their stable uid, blocks by exact content. Where both sides changed the
// same blocks, the remote version wins and the local blocks are kept after it: text is never lost.
import { type Workspace, splitBlocks } from './model';

// `folded` is per-device view state: it is accepted for compatibility but never part of a block's identity.
export const keyOf = (text: string, copied: boolean, _folded = false) => (copied ? '1' : '0') + '0|' + text;
export const decodeKey = (k: string) => ({ copied: k[0] === '1', folded: false, text: k.slice(3) });

export interface SnapTab { uid: string; name: string; keys: string[] }
export interface Snap {
  tabs: SnapTab[];
  copyFormat: string;
  toggles: Record<string, boolean>;
}

/** Comparable view of a workspace. Blocks with blank lines inside count as the blocks they will split into. */
export function snapOf(ws: Workspace): Snap {
  return {
    tabs: ws.tabs.map((t) => {
      const keys: string[] = [];
      for (const b of t.blocks) {
        if (b.text.trim() === '') { keys.push(keyOf('', false, false)); continue; }
        const parts = splitBlocks(b.text);
        if (parts.length === 1 && parts[0].text === b.text) keys.push(keyOf(b.text, b.copied, b.folded));
        else parts.forEach((p, i) => keys.push(keyOf(p.text, i === 0 && b.copied, i === 0 && b.folded)));
      }
      return { uid: t.uid, name: t.name, keys };
    }),
    copyFormat: ws.copyFormat,
    toggles: { ...ws.toggles },
  };
}

/** Same as snapOf but without empty placeholder blocks: what a file round trip produces. */
export function fileSnap(ws: Workspace): Snap {
  const s = snapOf(ws);
  for (const t of s.tabs) t.keys = t.keys.filter((k) => k !== keyOf('', false, false));
  return s;
}

const eqArr = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** For each base item, the index of its match in x (longest common subsequence), or -1. */
function lcsMap(base: string[], x: string[]): Int32Array {
  const m = new Int32Array(base.length).fill(-1);
  let pre = 0;
  while (pre < base.length && pre < x.length && base[pre] === x[pre]) { m[pre] = pre; pre++; }
  let sb = base.length;
  let sx = x.length;
  while (sb > pre && sx > pre && base[sb - 1] === x[sx - 1]) { sb--; sx--; m[sb] = sx; }
  const n = sb - pre;
  const k = sx - pre;
  if (!n || !k) return m;
  const w = k + 1;
  const dp = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = k - 1; j >= 0; j--) {
      dp[i * w + j] = base[pre + i] === x[pre + j] ? dp[(i + 1) * w + j + 1] + 1 : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1]);
    }
  }
  let i = 0;
  let j = 0;
  while (i < n && j < k) {
    if (base[pre + i] === x[pre + j]) { m[pre + i] = pre + j; i++; j++; }
    else if (dp[(i + 1) * w + j] >= dp[i * w + j + 1]) i++;
    else j++;
  }
  return m;
}

const words = (t: string) => t.split(/\s+/).filter(Boolean);

/** Whether `short` is an earlier stage of typing `long`: every word of it appears in `long`, in order,
 *  each one whole or cut short (a word that was still being typed). Text added anywhere (at the end,
 *  in the middle, or as new paragraphs) keeps that true, so keeping `long` alone loses none of `short`. */
export function stageOf(short: string, long: string): boolean {
  if (short.trim().length <= 3 || short === long) return false;
  const s = words(short), l = words(long);
  let j = 0;
  for (const w of s) {
    while (j < l.length && !l[j].startsWith(w)) j++;
    if (j === l.length) return false;
    j++;
  }
  return true;
}

const EMPTY_KEY = keyOf('', false, false);
const textOf = (k: string) => k.slice(3);

/** Whether block `x` is an out-of-date copy of a block in `others`: the same text without the copied mark
 *  the other has, or an earlier stage of typing it. A paragraph pushed half typed (by another window, or a
 *  sync whose answer was lost) is then superseded, not kept next to the finished one. */
function stale(x: string, others: string[]): boolean {
  const t = textOf(x);
  if (!t.trim()) return false;
  return others.some((y) => y !== x && (textOf(y) === t ? x[0] === '0' && y[0] === '1' : stageOf(t, textOf(y))));
}

const sub = (a: string[], b: string[]) => a.every((x) => b.includes(x));

/** One changed region on both sides. Out-of-date copies are dropped first, block by block. Then, if one
 *  side holds all of the other, that side is the result; otherwise the remote blocks come first and the
 *  local ones that differ follow (text is never lost). */
function both(B: string[], A: string[], R: string[]): { out: string[]; conflict: boolean } {
  const A1 = A.filter((x) => !stale(x, R));
  const R1 = R.filter((x) => !stale(x, A));
  if (sub(R1, A1)) return { out: A1, conflict: false };
  if (sub(A1, R1)) return { out: R1, conflict: false };
  const out = [...R1];
  for (const x of A1) if (!out.includes(x)) out.push(x);
  return { out, conflict: B.length > 0 };
}

export interface Merge3 { out: string[]; conflicts: number; notes: MergeNote[] }
/** A region both sides changed (block texts cut short): what the merge log records. */
export interface MergeNote { base: string[]; local: string[]; remote: string[]; out: string[]; conflict: boolean }

const brief = (ks: string[]) => ks.map((k) => (k[0] === '1' ? '[copied] ' : '') + (textOf(k).length > 90 ? textOf(k).slice(0, 60) + ' … ' + textOf(k).slice(-25) : textOf(k)));

/** diff3-style merge of block lists. `a` = local, `b` = remote. Empty placeholder blocks are local editor
 *  state (a new line not typed in yet) and never in a file: they do not count as a local change, and stay
 *  where they were. */
export function merge3(base: string[], a: string[], b: string[]): Merge3 {
  const ma = lcsMap(base, a);
  const mb = lcsMap(base, b);
  const anchors: [number, number, number][] = [];
  for (let i = 0; i < base.length; i++) if (ma[i] >= 0 && mb[i] >= 0) anchors.push([i, ma[i], mb[i]]);
  anchors.push([base.length, a.length, b.length]);
  const out: string[] = [];
  const notes: MergeNote[] = [];
  let conflicts = 0;
  let pi = -1;
  let pa = -1;
  let pb = -1;
  for (const [i, ai, bi] of anchors) {
    const B = base.slice(pi + 1, i).filter((x) => x !== EMPTY_KEY);
    const Araw = a.slice(pa + 1, ai);
    const A = Araw.filter((x) => x !== EMPTY_KEY);
    const empties = Araw.length - A.length;
    const R = b.slice(pb + 1, bi).filter((x) => x !== EMPTY_KEY);
    if (eqArr(A, B)) out.push(...R);
    else if (eqArr(R, B) || eqArr(A, R)) out.push(...A);
    else {
      const m = both(B, A, R);
      out.push(...m.out);
      if (m.conflict) conflicts++;
      notes.push({ base: brief(B), local: brief(A), remote: brief(R), out: brief(m.out), conflict: m.conflict });
    }
    for (let e = 0; e < empties; e++) out.push(EMPTY_KEY);
    if (i < base.length) out.push(base[i]);
    pi = i; pa = ai; pb = bi;
  }
  return { out, conflicts, notes };
}

const pick3 = <T>(b: T, l: T, r: T): T => (JSON.stringify(l) === JSON.stringify(b) ? r : l);

export interface MergeResult extends Snap { conflicts: number; notes: (MergeNote & { tab: string })[] }

export function mergeSnaps(base: Snap, local: Snap, remote: Snap): MergeResult {
  const bm = new Map(base.tabs.map((t) => [t.uid, t]));
  const lm = new Map(local.tabs.map((t) => [t.uid, t]));
  const rm = new Map(remote.tabs.map((t) => [t.uid, t]));
  const solid = (ks: string[]) => ks.filter((k) => k !== EMPTY_KEY);
  const same = (x: SnapTab, y: SnapTab) => x.name === y.name && eqArr(solid(x.keys), solid(y.keys));

  const remoteOrder = remote.tabs.map((t) => t.uid).filter((u) => bm.has(u));
  const baseOrderKept = base.tabs.map((t) => t.uid).filter((u) => rm.has(u));
  const remoteReordered = !eqArr(remoteOrder, baseOrderKept);
  const primary = remoteReordered ? remote.tabs : local.tabs;
  const secondary = remoteReordered ? local.tabs : remote.tabs;

  const order: string[] = [];
  for (const t of [...primary, ...secondary]) if (!order.includes(t.uid)) order.push(t.uid);

  let conflicts = 0;
  const notes: MergeResult['notes'] = [];
  const tabs: SnapTab[] = [];
  for (const uid of order) {
    const b = bm.get(uid);
    const l = lm.get(uid);
    const r = rm.get(uid);
    if (b && l && r) {
      const m = merge3(b.keys, l.keys, r.keys);
      conflicts += m.conflicts;
      for (const n of m.notes) notes.push({ tab: pick3(b.name, l.name, r.name), ...n });
      tabs.push({ uid, name: pick3(b.name, l.name, r.name), keys: m.out });
    } else if (b && l && !r) {
      if (!same(b, l)) tabs.push(l); // deleted remotely but edited here: keep
    } else if (b && r && !l) {
      if (!same(b, r)) tabs.push(r); // deleted here but edited remotely: keep
    } else if (l) tabs.push(l);
    else if (r) tabs.push(r);
  }
  const toggles: Record<string, boolean> = {};
  for (const k of new Set([...Object.keys(base.toggles), ...Object.keys(local.toggles), ...Object.keys(remote.toggles)])) {
    toggles[k] = pick3(base.toggles[k], local.toggles[k], remote.toggles[k]);
  }
  return { tabs, copyFormat: pick3(base.copyFormat, local.copyFormat, remote.copyFormat), toggles, conflicts, notes };
}

/** Comparable string for a snapshot (tab order, names, blocks, settings). */
export const snapString = (s: Snap) => JSON.stringify([s.tabs, s.copyFormat, s.toggles]);
