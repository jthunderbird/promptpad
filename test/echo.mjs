// Two promptpad windows sharing one workspace file, as several panes of swarmroom on one host do. One window
// types a new paragraph for a while; the other sits idle with an empty block in its tab (a new line it never
// typed into). The idle window must not keep the half-typed stages it read along the way: on 2026-12-03 eight
// stages of one paragraph piled up this way. Run: node test/echo.mjs <chromium> (with `vite preview` on 4173).
import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: process.env.CHROMIUM || process.argv[2] || undefined, args: ['--no-sandbox'] });
const store = { text: '', n: 0 };
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
async function mk() {
  const ctx = await b.newContext({ viewport: { width: 1100, height: 800 } });
  await ctx.exposeFunction('__fsRead', () => ({ text: store.text, mtime: store.n, size: store.text.length }));
  await ctx.exposeFunction('__fsWrite', (t) => { store.text = t; store.n++; });
  await ctx.addInitScript(() => {
    const mk = () => ({ name: 'shared.ppad', async getFile() { const r = await window.__fsRead(); return { lastModified: r.mtime, size: r.size, text: async () => r.text }; },
      async createWritable() { let buf = ''; return { async write(t) { buf += t; }, async close() { await window.__fsWrite(buf); } }; } });
    window.showSaveFilePicker = async () => mk();
    window.showOpenFilePicker = async () => [mk()];
  });
  const p = await ctx.newPage();
  await p.goto('http://localhost:4173/'); await p.waitForSelector('.block');
  return p;
}
const menu = async (p, m, item) => { await p.click(`#menubar .menu:nth-child(${m}) > button`); await p.click(`#menubar li[data-label="${item}"]`); };
const paras = (p) => p.evaluate(() => window.__pp.editor.tab.blocks.map((x) => x.text).filter((t) => t.startsWith('- echo')));

const typer = await mk(); const idle = await mk();
await menu(typer, 1, 'Save workspace as…'); await typer.waitForTimeout(500);
await menu(idle, 1, 'Open workspace…'); await idle.waitForTimeout(500);
// the idle window gets an empty block at the end of its tab
await idle.evaluate(() => { const e = window.__pp.editor; e.applyKeys([...e.tab.blocks.map((x) => (x.copied ? '1' : '0') + '0|' + x.text), '00|']); });
// the typing window starts a new paragraph at the end and types it in bursts with pauses (autosaves between)
await typer.evaluate(() => { const e = window.__pp.editor; e.applyKeys([...e.tab.blocks.map((x) => (x.copied ? '1' : '0') + '0|' + x.text), '00|- echo']); });
await typer.locator('.block .host').last().click(); await typer.keyboard.press('Control+End');
const words = 'test of a paragraph typed in bursts while another window idles with an empty line it never filled in at the end of the tab'.split(' ');
for (let i = 0; i < words.length; i += 3) { await typer.keyboard.type(' ' + words.slice(i, i + 3).join(' '), { delay: 15 }); await typer.waitForTimeout(2600); }
await typer.waitForTimeout(7000);
const t = await paras(typer), d = await paras(idle);
console.log('typer:', JSON.stringify(t)); console.log('idle :', JSON.stringify(d));
ok(t.length === 1 && t[0].endsWith('end of the tab'), 'typing window has the paragraph once, whole');
ok(d.length === 1 && d[0].endsWith('end of the tab'), 'idle window has the paragraph once, whole');
ok(store.text.split('- echo').length - 1 === 1, 'the shared file has the paragraph once');
await b.close();
process.exit(fails ? 1 : 0);
