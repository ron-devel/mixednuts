// The Worker: serves the static site, and the simulation's API under /api/.
// Reading a world is open to everyone; anything that changes it or may spend Claude credits needs an admin.
import { whoIs } from './admin.js';
import { World } from './world.js';

export { World };

const WORLD_NAME = 'first';

const reply = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });

/** Body of an admin POST. JSON only: a plain HTML form from another site can't send it, which blocks forged requests. */
async function bodyOf(request) {
  if (!(request.headers.get('content-type') ?? '').includes('application/json')) throw new Error('Send JSON.');
  const text = await request.text();
  return text ? JSON.parse(text) : {};
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);

    // ctx.exports gives each staging Preview its own Durable Object storage, separate from the real site.
    const world = ctx.exports.World.getByName(WORLD_NAME);
    const route = `${request.method} ${url.pathname.replace(/\/+$/, '')}`;

    try {
      if (route === 'GET /api/world/live') return world.fetch(request);

      const me = await whoIs(request, env);
      if (route === 'GET /api/me') return reply({ admin: me.admin, email: me.email, why: me.why });
      if (route === 'GET /api/world') return reply({ ...(await world.view({ admin: me.admin })), me: { admin: me.admin, email: me.email } });

      const admin = {
        'GET /api/world/export': async () => {
          const data = await world.exportAll();
          const name = `mixednuts-world-${data.meta.seedNumber ?? 'unknown'}-${data.exportedAt.slice(0, 19).replace(/[:T]/g, '-')}.json`;
          return reply(data, 200, { 'content-disposition': `attachment; filename="${name}"` });
        },
        'POST /api/world/seed': async () => reply(await world.start({ ...(await bodyOf(request)), by: me.email })),
        'POST /api/world/pause': async () => reply(await world.pause()),
        'POST /api/world/resume': async () => reply(await world.resume()),
        'POST /api/world/tick': async () => reply(await world.tickNow()),
        'POST /api/world/speed': async () => reply(await world.setSpeed((await bodyOf(request)).tickMinutes)),
      }[route];
      if (!admin) return reply({ error: 'Not found' }, 404);
      if (!me.admin) return reply({ error: `Admins only (${me.why}).` }, 403);
      if (request.method === 'POST') await bodyOf(request.clone());
      return await admin();
    } catch (error) {
      return reply({ error: String(error?.message ?? error) }, 400);
    }
  },
};
