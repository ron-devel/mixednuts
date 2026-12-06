// Who may change a world or spend Claude credits. Cloudflare Access puts the login in front of the site,
// and this checks Access's signed token itself: Workers with static files don't receive ctx.access, and a
// forgotten address (workers.dev, a preview URL) must not let anyone in. Configured with secrets, never in
// the repository:
//   ACCESS_TEAM_DOMAIN  the Zero Trust team domain, e.g. "myteam.cloudflareaccess.com"
//   ACCESS_AUD          the Access application's audience tag
//   ADMIN_EMAILS        approved emails, separated by commas
// For `npm run dev` only, DEV_ADMIN_EMAIL makes requests to localhost count as that admin.
import { createRemoteJWKSet, jwtVerify } from 'jose';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** The approved emails from the comma-separated setting, lower case. */
export const emailsFrom = (list) =>
  new Set(
    String(list ?? '')
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
  );

/** "myteam", "myteam.cloudflareaccess.com" or "https://myteam.cloudflareaccess.com/" → the issuer URL. */
export function issuerOf(team) {
  const host = String(team ?? '')
    .trim()
    .replace(/^https?:\/\//, '')
    .replace(/\/+$/, '');
  if (!host) return '';
  return `https://${host.includes('.') ? host : `${host}.cloudflareaccess.com`}`;
}

const keySets = new Map();
const keysFor = (issuer) => {
  if (!keySets.has(issuer)) keySets.set(issuer, createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`)));
  return keySets.get(issuer);
};

/** Checks an Access token: signed by the team, for this application, not expired. Gives its email, or ''. */
async function verifiedEmail(token, issuer, audience) {
  const { payload } = await jwtVerify(token, keysFor(issuer), { issuer, audience });
  return String(payload.email ?? '').toLowerCase();
}

/**
 * Who is asking: `{ admin, email, why }`. `verify` can be replaced in tests.
 * Admin only when the token is valid AND the email is approved; anything missing means no.
 */
export async function whoIs(request, env, verify = verifiedEmail) {
  const url = new URL(request.url);
  if (env.DEV_ADMIN_EMAIL && LOCAL_HOSTS.has(url.hostname)) {
    return { admin: true, email: env.DEV_ADMIN_EMAIL, why: 'local development' };
  }
  const token = request.headers.get('Cf-Access-Jwt-Assertion');
  if (!token) return { admin: false, email: '', why: 'not signed in' };
  const issuer = issuerOf(env.ACCESS_TEAM_DOMAIN);
  const approved = emailsFrom(env.ADMIN_EMAILS);
  const missing = [!issuer && 'ACCESS_TEAM_DOMAIN', !env.ACCESS_AUD && 'ACCESS_AUD', approved.size === 0 && 'ADMIN_EMAILS'].filter(Boolean);
  if (missing.length) return { admin: false, email: '', why: `login not configured: ${missing.join(', ')} not set` };
  let email;
  try {
    email = await verify(token, issuer, env.ACCESS_AUD);
  } catch {
    return { admin: false, email: '', why: 'login not valid' };
  }
  if (!email || !approved.has(email)) return { admin: false, email, why: 'not an approved email' };
  return { admin: true, email, why: 'signed in' };
}
