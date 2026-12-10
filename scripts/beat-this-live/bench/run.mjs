// Opens the speed check in headless Chromium and prints what it measured.
//   node run.mjs <working folder> [model] [threads] [isolated] [steps]
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
const { chromium } = createRequire(import.meta.url)('playwright');
const [work, model = 'beat_this_live', threads = '1', isolated = '', steps = '3600'] = process.argv.slice(2);
const port = 4180 + Math.floor(Math.random() * 500);
const server = spawn('node', [new URL('./serve.mjs', import.meta.url).pathname, String(port), work, isolated], { stdio: 'ignore' });
await new Promise((done) => setTimeout(done, 500));
const browser = await chromium.launch();
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('page error', String(e)));
await page.goto(`http://localhost:${port}/bench/?model=${model}&threads=${threads}&steps=${steps}`);
await page.waitForFunction(() => window.result, null, { timeout: 600000 });
const r = await page.evaluate(() => window.result);
if (r.error) console.log('FAILED', r.error);
else {
  const line = (s) => `median ${s.median.toFixed(2)} ms, 95% under ${s.p95.toFixed(2)}, 99% under ${s.p99.toFixed(2)}, worst ${s.worst.toFixed(2)} ms, over 20 ms: ${s.over20} of ${s.steps}`;
  console.log(`${r.model} in Chromium (WebAssembly), ${r.threads} thread(s), cross-origin isolated: ${r.isolated}, cores: ${r.cores}; model loaded in ${r.loadMs.toFixed(0)} ms; largest difference from the whole pass ${r.worstDiff.toFixed(5)}`);
  console.log(`  whole step: ${line(r.whole)}`);
  console.log(`  of that, inside the model: ${line(r.run)}`);
}
await browser.close();
server.kill();
