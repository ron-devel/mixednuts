// Shows which build this is: the version at the foot, and on anything but the real site
// a stage word in the title and heading and an orange icon, so the two are never mistaken.
const build = window.BUILD ?? {};
const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
const stage = build.stage || (local ? 'Local' : '');

document.querySelector('.version').textContent = build.version || '';
document.querySelector('.version').title = build.branch ? `Built from ${build.branch}` : '';

if (stage) {
  document.title = `mixednuts ${stage}`;
  document.documentElement.dataset.stage = stage;
  const badge = document.querySelector('.stage');
  badge.textContent = stage;
  badge.hidden = false;
  document.querySelector('link[rel="icon"]').href = '/favicon-staging.svg';
}
