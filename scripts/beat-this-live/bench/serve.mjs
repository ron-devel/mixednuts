// A plain server for the speed check: the page (this folder), and from the working folder the exported model
// files (web/) and the runtime's files (node_modules/onnxruntime-web). No CDN is used.
//   node serve.mjs <port> <working folder> [isolated]
// With "isolated" it sends the headers a page needs before a browser lets it use several threads.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
const here = new URL('.', import.meta.url).pathname;
const work = process.argv[3];
const isolated = process.argv[4] === 'isolated';
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json' };
export const server = createServer(async (req, res) => {
  let path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (path.endsWith('/')) path += 'index.html';
  const file = path.startsWith('/ort/') ? join(work, 'node_modules/onnxruntime-web/dist', path.slice(5)) : path.startsWith('/web/') ? join(work, path) : join(here, path.replace(/^\/bench\//, '/'));
  try {
    const body = await readFile(file);
    const headers = { 'content-type': types[extname(path)] ?? 'application/octet-stream' };
    if (isolated) Object.assign(headers, { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' });
    res.writeHead(200, headers);
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end('not found');
  }
}).listen(Number(process.argv[2] ?? 4180));
