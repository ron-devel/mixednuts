// `npm run dev:fake`: the site on localhost:8787 with the fake Claude (scripts/fake-claude.mjs) standing in for
// the real one, so a "Claude" world can be seeded and run locally with no key and no cost.
import { spawn } from 'node:child_process';
import { startFakeClaude } from './fake-claude.mjs';

const fake = await startFakeClaude({ port: Number(process.env.FAKE_CLAUDE_PORT ?? 8788) });
console.log(`Fake Claude on ${fake.url}`);
const wrangler = spawn(
  'npx',
  ['wrangler', 'dev', '--var', 'DEV_ADMIN_EMAIL:dev@localhost', '--var', `ANTHROPIC_BASE_URL:${fake.url}`, '--var', 'ANTHROPIC_API_KEY:fake', ...process.argv.slice(2)],
  { stdio: 'inherit' },
);
wrangler.on('exit', async (code) => {
  await fake.close();
  process.exit(code ?? 0);
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => wrangler.kill(signal));
