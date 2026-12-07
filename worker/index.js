// The Worker: serves the static site, and the simulation's API under /api/.
// Watching a world (/api/) is open to everyone. Changing it, spending Claude credits, seeing secrets or the
// flight recorder (/admin/api/) needs an admin; the admin page is /admin/.
import { whoIs } from './admin.js';
import { World } from './world.js';

export { World };

const WORLD_NAME = 'first';

const reply = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });

/** A file to keep, sent as it is made. */
const download = (stream, name, type) =>
  new Response(stream, { headers: { 'content-type': type, 'cache-control': 'no-store', 'content-disposition': `attachment; filename="${name}"` } });
/** Now, for a file name: 2026-12-07-17-45-55. */
const stamp = () => new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');

/** Body of an admin POST. JSON only: a plain HTML form from another site can't send it, which blocks forged requests. */
async function bodyOf(request) {
  if (!(request.headers.get('content-type') ?? '').includes('application/json')) throw new Error('Send JSON.');
  const text = await request.text();
  return text ? JSON.parse(text) : {};
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '');

    // The admin page is the viewer page with admin controls; Cloudflare Access guards everything under /admin/.
    if (path === '/admin') return env.ASSETS.fetch(new Request(new URL('/sim/', url), request));
    if (!path.startsWith('/api/') && !path.startsWith('/admin/api/')) return env.ASSETS.fetch(request);

    // ctx.exports gives each staging Preview its own Durable Object storage, separate from the real site.
    const world = ctx.exports.World.getByName(WORLD_NAME);
    const route = `${request.method} ${path}`;

    try {
      // Open to everyone: watching.
      if (route === 'GET /api/world/live') return world.fetch(request);
      if (route === 'GET /api/world') return reply({ ...(await world.view({ admin: false })), me: { admin: false } });
      if (route === 'GET /api/world/timeline') return reply(await world.timeline({ after: url.searchParams.get('after') }));
      const hourN = path.match(/^\/(admin\/)?api\/world\/hours\/(\d+)$/);
      if (request.method === 'GET' && hourN && !hourN[1]) {
        const hour = await world.hour(hourN[2]);
        return hour ? reply(hour) : reply({ error: 'Not found' }, 404);
      }
      const pictureId = path.match(/^\/api\/world\/pictures\/(\d+)$/)?.[1];
      if (request.method === 'GET' && pictureId) {
        const picture = await world.picture(pictureId);
        if (!picture) return reply({ error: 'Not found' }, 404);
        // Ids are AUTOINCREMENT: never reused, even after a new world, so a picture never changes.
        return new Response(picture.bytes, { headers: { 'content-type': picture.mime, 'cache-control': 'public, max-age=31536000, immutable' } });
      }

      // Admins only: everything under /admin/api/.
      if (!path.startsWith('/admin/api/')) return reply({ error: 'Not found' }, 404);
      const me = await whoIs(request, env);
      if (route === 'GET /admin/api/me') return reply({ admin: me.admin, email: me.email, why: me.why });
      if (!me.admin) return reply({ error: `Admins only (${me.why}).` }, 403);
      // A world from a file: the one POST that isn't JSON. Its type is one a form on another site can't send
      // either, and the file goes on to the world as it arrives, never held whole here.
      if (route === 'POST /admin/api/world/import') {
        if ((request.headers.get('content-type') ?? '') !== 'application/zip') throw new Error('Send the whole-world file as application/zip.');
        return reply(await world.importWorld(request.body, me.email));
      }
      if (request.method === 'POST') await bodyOf(request.clone());

      const admin = {
        'GET /admin/api/world': async () => reply({ ...(await world.view({ admin: true })), me: { admin: true, email: me.email } }),
        'GET /admin/api/world/health': async () => reply(await world.health()),
        'GET /admin/api/world/timeline': async () => reply(await world.timeline({ admin: true, after: url.searchParams.get('after') })),
        // Downloads are streamed from the world: a long world's is too big to hold in one piece.
        'GET /admin/api/world/export': async () => download(await world.exportAll(), `${await world.fileStem()}-${stamp()}.json`, 'application/json; charset=utf-8'),
        'GET /admin/api/world/pack': async () => {
          const secrets = url.searchParams.get('view') === 'secrets';
          return download(await world.replayPack({ secrets }), `${await world.fileStem()}-replay${secrets ? '-with-secrets' : ''}-${stamp()}.zip`, 'application/zip');
        },
        'GET /admin/api/world/whole': async () => {
          const recorder = url.searchParams.get('recorder') === 'yes';
          return download(await world.wholeWorld({ recorder }), `${await world.fileStem()}-whole${recorder ? '-with-recorder' : ''}-${stamp()}.zip`, 'application/zip');
        },
        'POST /admin/api/world/seed': async () => reply(await world.start({ ...(await bodyOf(request)), by: me.email })),
        'POST /admin/api/world/pause': async () => reply(await world.pause()),
        'POST /admin/api/world/resume': async () => reply(await world.resume()),
        'POST /admin/api/world/tick': async () => reply(await world.tickNow()),
        'POST /admin/api/world/paint': async () => reply(await world.paintNow()),
        'POST /admin/api/world/repaint': async () => reply(await world.repaint()),
        'POST /admin/api/world/map': async () => reply(await world.drawMapNow()),
        'POST /admin/api/world/intervene': async () => reply(await world.intervene(await bodyOf(request), me.email)),
        'POST /admin/api/world/intervene/cancel': async () => reply(await world.cancelIntervention((await bodyOf(request)).id)),
        'POST /admin/api/world/speed': async () => reply(await world.setSpeed((await bodyOf(request)).tickMinutes)),
      }[route];
      if (hourN?.[1] && request.method === 'GET') {
        const hour = await world.hour(hourN[2], { admin: true });
        return hour ? reply(hour) : reply({ error: 'Not found' }, 404);
      }
      if (!admin) return reply({ error: 'Not found' }, 404);
      return await admin();
    } catch (error) {
      return reply({ error: String(error?.message ?? error) }, 400);
    }
  },
};
