import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/styles.css', ['styles.css', 'text/css']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/firebase-config.js', ['firebase-config.js', 'text/javascript']],
  ['/firebase-sync.js', ['firebase-sync.js', 'text/javascript']],
  ['/cloud-sync.js', ['cloud-sync.js', 'text/javascript']],
]);
const port = Number(process.env.PORT ?? 3000);

createServer(async (request, response) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }

  const pathname = request.url.split('?')[0];
  const asset = assets.get(pathname);
  if (!asset) {
    response.writeHead(404).end('Page not found');
    return;
  }

  const [file, type] = asset;
  try {
    const body = await readFile(new URL(file, import.meta.url));
    response.writeHead(200, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-cache' });
    response.end(request.method === 'HEAD' ? undefined : body);
  } catch (error) {
    console.error(error);
    response.writeHead(500).end('Unable to load page');
  }
}).listen(port, '0.0.0.0', () => {
  console.log('Taskflow listening on port ' + port);
});
