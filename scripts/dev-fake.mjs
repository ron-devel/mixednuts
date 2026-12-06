// `npm run dev:fake`: the site on localhost:8787 with the fake Claude (scripts/fake-claude.mjs) and the fake Venice
// (scripts/fake-venice.mjs) standing in for the real ones, so a "Claude" world with pictures can be run locally
// with no keys and no cost.
import { spawn } from 'node:child_process';
import { startFakeClaude } from './fake-claude.mjs';
import { startFakeVenice } from './fake-venice.mjs';

const fake = await startFakeClaude({ port: Number(process.env.FAKE_CLAUDE_PORT ?? 8788) });
// FAKE_VENICE_DECLINE=word: the fake Venice declines any picture whose prompt has that word (to try refusals).
const decline = process.env.FAKE_VENICE_DECLINE;
const venice = await startFakeVenice({
  port: Number(process.env.FAKE_VENICE_PORT ?? 8789),
  respond: (r) => (decline && r.prompt.includes(decline) ? { error: 400, message: 'Fake refusal' } : null),
});
console.log(`Fake Claude on ${fake.url}, fake Venice on ${venice.url}`);
const wrangler = spawn(
  'npx',
  ['wrangler', 'dev', '--var', 'DEV_ADMIN_EMAIL:dev@localhost', '--var', `ANTHROPIC_BASE_URL:${fake.url}`, '--var', 'ANTHROPIC_API_KEY:fake',
    '--var', `VENICE_BASE_URL:${venice.url}`, '--var', 'VENICE_API_KEY:fake', ...process.argv.slice(2)],
  { stdio: 'inherit' },
);
wrangler.on('exit', async (code) => {
  await Promise.all([fake.close(), venice.close()]);
  process.exit(code ?? 0);
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => wrangler.kill(signal));
