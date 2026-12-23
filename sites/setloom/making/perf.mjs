// node making/perf.mjs <address with ?inspect> [slowdown] [width]x[height]@[ratio]
// What the page costs in Chrome: while it loads, while nothing happens, while somebody scrolls through it, and while the song plays.
// The browser has no window and no sound. A slowdown of 4 makes the processor about as fast as an ordinary phone's.
import {spawn} from 'node:child_process'; import {mkdtempSync} from 'node:fs'; import {tmpdir} from 'node:os'; import {join} from 'node:path';
// WEAK=1 paints with the processor instead of the graphics card, which shows how much work a picture really is.
const [address, slowdown = 1, size = '1440x900@2'] = process.argv.slice(2), [wh, ratio = 1] = size.split('@'), [width, height] = wh.split('x').map(Number), wait = ms => new Promise(r => setTimeout(r, ms));
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', '--use-mock-keychain', '--password-store=basic', '--mute-audio', '--no-first-run', '--disable-extensions', '--hide-scrollbars', ...(process.env.WEAK ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : ['--use-angle=metal']), '--autoplay-policy=no-user-gesture-required', '--remote-debugging-port=0', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'perf-'))}`, 'about:blank']);
const end = code => { chrome.kill('SIGKILL'); process.exit(code); }; setTimeout(() => { console.log('timeout'); end(1); }, 58000);
const port = await new Promise(d => { let s = ''; chrome.stderr.on('data', x => { s += x; const m = s.match(/ws:\/\/127\.0\.0\.1:(\d+)/); if (m) d(m[1]); }); });
const t = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, {method: 'PUT'})).json(), ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
let id = 0; const open = new Map(); ws.onmessage = e => { const m = JSON.parse(e.data); open.get(m.id)?.(m); }; const call = (method, params = {}) => new Promise(r => { open.set(++id, r); ws.send(JSON.stringify({id, method, params})); });
const run = async x => { const r = await call('Runtime.evaluate', {expression: x, returnByValue: true, awaitPromise: true, userGesture: true}); if (r.result.exceptionDetails) console.log('!', r.result.exceptionDetails.exception?.description?.slice(0, 200)); return r.result.result?.value; };
const costs = async () => Object.fromEntries((await call('Performance.getMetrics')).result.metrics.map(m => [m.name, m.value]));
await call('Page.enable'); await call('Runtime.enable'); await call('Performance.enable'); await call('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor: +ratio, mobile: width < 600}); await call('Emulation.setCPUThrottlingRate', {rate: +slowdown});
await call('Page.addScriptToEvaluateOnNewDocument', {source: 'globalThis.long = []; new PerformanceObserver(l => l.getEntries().forEach(e => long.push([Math.round(e.startTime), Math.round(e.duration)]))).observe({type: "longtask", buffered: true}); globalThis.pictures = 0; { const p = WebGL2RenderingContext.prototype, old = p.clear; p.clear = function (...x) { pictures++; return old.apply(this, x); }; }'});
await call('Page.navigate', {url: address}); await wait(1800 + 900 * slowdown);
const load = await run('JSON.stringify({long, fcp: Math.round(performance.getEntriesByName("first-contentful-paint")[0]?.startTime || 0)})').then(JSON.parse);
console.log(`${size}, slowed down ${slowdown}x`);
console.log(`loading    words after ${load.fcp} ms, tasks over 50 ms: ${load.long.map(([at, n]) => `${n} ms at ${at}`).join(', ') || 'none'}, blocked for ${load.long.reduce((n, [, d]) => n + d - 50, 0)} ms`);
async function phase(name, begin, ms, finish = '0') {
  await run(begin); await wait(60); const a = await costs(), n = await run('pictures'), t0 = performance.now(); await wait(ms); const b = await costs(), m = await run('pictures'), s = (performance.now() - t0) / 1000; await run(finish);
  const per = k => ((b[k] - a[k]) * 1000 / s).toFixed(1); console.log(`${name.padEnd(10)} ${((m - n) / s).toFixed(1)} pictures a second. Out of every second the main thread works ${per('TaskDuration')} ms: scripts ${per('ScriptDuration')}, styles ${per('RecalcStyleDuration')}, layout ${per('LayoutDuration')}`);
}
if (!process.env.WEAK) { await wait(2500); await phase('idle', '0', 2500);
} await wait(process.env.WEAK ? 3000 : 0); await run('globalThis.roll = (from, to, ms) => { const t0 = performance.now(); (function go(t) { const k = Math.min(1, (t - t0) / ms); scrollTo({top: from + (to - from) * Math.max(0, k), behavior: "instant"}); if (k < 1) requestAnimationFrame(go); })(t0); }, 0');
await phase('scrolling', 'roll(0, document.documentElement.scrollHeight, 6000), 0', 6000); console.log('resolution', await run('(page.view.slower || 1).toFixed(2)')); if (process.env.WEAK) { await run('page.view.slower = 1, 0'); } else {
await run('scrollTo({top: document.querySelector("#song").offsetTop, behavior: "instant"}), page.start(30), 0'); await wait(2600); await phase('playing', '0', 3000);
await run('page.start(232), 0'); await wait(3600); await run('scrollTo({top: document.querySelector("#booth").offsetTop + 150, behavior: "instant"}), 0'); await wait(500); await phase('the pads', '0', 3000);
await run('scrollTo({top: document.querySelector("#show").offsetTop + 300, behavior: "instant"}), 0'); await wait(2200); await phase('the Show', '0', 2500, 'page.stop(), 0');
}
// How long one picture takes from beginning to end, with the graphics card made to finish it.
const cards = await run(`(async () => { const c = document.querySelector('#loom'), gl = c.getContext('webgl2'), pixel = new Uint8Array(4), out = []; for (const [name, sel, add] of [['name', '#top', 0], ['cloth', '#song', 400], ['lens', '#answer', 160], ['1843', '#lovelace', 330], ['tools', '#tools', 100], ['end', '#last-note', 500]]) { scrollTo({top: document.querySelector(sel).offsetTop + add, behavior: 'instant'}); await new Promise(r => setTimeout(r, 350)); const js = [], all = []; let t = performance.now() + 5e4; for (let i = 0; i < (${process.env.WEAK ? 5 : 40}); i++) { gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel); const a = performance.now(); page.frame(t += 16.7); const b = performance.now(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel); js.push(b - a); all.push(performance.now() - a); } const mid = x => x.sort((a, b) => a - b)[x.length >> 1].toFixed(2); out.push(name + ' ' + mid(js) + ' + ' + (mid(all) - mid(js)).toFixed(2)); } return out.join(', '); })()`);
console.log('one picture, script + graphics in ms:', cards); end(0);
