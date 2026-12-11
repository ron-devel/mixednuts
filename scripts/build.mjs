// Builds the site: copies src/ to dist/ and writes dist/build.js with the version and the stage.
// Cloudflare runs this (`npm run build`) and serves dist/ (see wrangler.jsonc).
import { execSync } from 'node:child_process';
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { stageOf, versionOf } from './stage.mjs';

const env = (...names) => names.map((n) => process.env[n]).find((v) => v) ?? '';
const git = (args, timeout = 10_000) => {
  try {
    return execSync(`git ${args}`, { stdio: ['ignore', 'pipe', 'ignore'], timeout }).toString().trim();
  } catch {
    return '';
  }
};

// The version number is how many commits lead up to this one. Build servers often fetch only the last
// commit: there the rest is fetched first, and if that fails there is no number rather than a wrong one.
const shallow = () => git('rev-parse --is-shallow-repository') !== 'false';
if (shallow() && env('CI', 'WORKERS_CI', 'CF_PAGES')) git('fetch --unshallow --quiet', 60_000);
const number = shallow() ? 0 : Number(git('rev-list --count HEAD')) || 0;
const sha = (env('WORKERS_CI_COMMIT_SHA', 'CF_PAGES_COMMIT_SHA', 'GITHUB_SHA') || git('rev-parse HEAD')).slice(0, 7);
const branch = env('WORKERS_CI_BRANCH', 'CF_PAGES_BRANCH', 'GITHUB_REF_NAME') || git('rev-parse --abbrev-ref HEAD');
// The commit's day, so building the same commit again gives the same version; else today.
const date = (git('log -1 --format=%cI') || new Date().toISOString()).slice(0, 10);
const stage = stageOf(branch, process.env.STAGE);
const build = { number, sha, date, branch, stage, version: versionOf({ number, date, sha }) };

rmSync('dist', { recursive: true, force: true });
cpSync('src', 'dist', { recursive: true });
// three.js for the world's 3D scene, served from our own site (no CDN): the core and the orbit controls.
mkdirSync('dist/vendor/three/addons/controls', { recursive: true });
for (const file of ['three.module.js', 'three.core.js']) cpSync(`node_modules/three/build/${file}`, `dist/vendor/three/${file}`);
cpSync('node_modules/three/examples/jsm/controls/OrbitControls.js', 'dist/vendor/three/addons/controls/OrbitControls.js');
cpSync('node_modules/three/LICENSE', 'dist/vendor/three/LICENSE');
// onnxruntime-web runs the beat model of Riffs in the browser, from our own site: only the three files it
// loads for plain WebAssembly (the package's other builds are bigger than Cloudflare takes for one file).
mkdirSync('dist/vendor/ort', { recursive: true });
for (const file of ['ort.wasm.min.mjs', 'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']) cpSync(`node_modules/onnxruntime-web/dist/${file}`, `dist/vendor/ort/${file}`);
// The package has no licence file of its own (its files say MIT, Microsoft): the text is kept here.
cpSync('scripts/onnxruntime-web.LICENSE', 'dist/vendor/ort/LICENSE');
writeFileSync('dist/build.js', `window.BUILD = ${JSON.stringify(build)};\n`);
console.log(`Built dist/: ${build.version || 'version not known'}, branch ${branch || 'not known'}, ${stage || 'real site'}`);
