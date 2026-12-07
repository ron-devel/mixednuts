// What leaves in a download carries no email address: the flight recorder says who started a world or sent
// something as a god, and that is the admin's login. In the files it becomes "an admin".

const LOCAL = /[A-Za-z0-9._%+-]/;
const DOMAIN = /[A-Za-z0-9.-]/;

/**
 * The text with every email address replaced. It walks from each "@" outwards rather than using one pattern over
 * the whole text, so megabytes of prompts cost one pass.
 */
export function scrubEmails(text, instead = 'an admin') {
  let at = text.indexOf('@');
  if (at < 0) return text;
  let out = '';
  let done = 0;
  while (at >= 0) {
    let start = at;
    while (start > done && at - start < 64 && LOCAL.test(text[start - 1])) start--;
    let end = at + 1;
    while (end < text.length && end - at < 255 && DOMAIN.test(text[end])) end++;
    // A sentence's full stop after the address is not part of it.
    while (end > at + 1 && /[.-]/.test(text[end - 1])) end--;
    const domain = text.slice(at + 1, end);
    if (start < at && (domain === 'localhost' || /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(domain))) {
      out += text.slice(done, start) + instead;
      done = end;
    }
    at = text.indexOf('@', Math.max(end, at + 1));
  }
  return out + text.slice(done);
}
