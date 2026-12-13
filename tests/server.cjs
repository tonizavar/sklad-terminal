const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const classic = process.argv.includes('--classic');
const pagesPrefix = '/sklad-terminal';
const classicRef = '24b8c61';
const legacyFiles = classic
  ? Object.fromEntries(['index.html', 'sw.js'].map(file => [
      file, execFileSync('git', ['show', `${classicRef}:${file}`], { cwd: root, encoding: 'utf8' }),
    ]))
  : {};
const mime = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.woff2': 'font/woff2', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.webp': 'image/webp',
  '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8',
};
let deployment = 'reset';

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (classic && url.pathname === '/__test_deployment' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 80) return res.writeHead(400).end();
      }
      if (!/^[a-z0-9-]{1,60}$/.test(body)) return res.writeHead(400).end();
      deployment = body;
      return res.writeHead(204).end();
    }

    let name = decodeURIComponent(url.pathname);
    if (!classic && name.startsWith(pagesPrefix + '/')) name = name.slice(pagesPrefix.length);
    if (!name.startsWith('/')) return res.writeHead(404).end();
    const relative = name.slice(1) + (name.endsWith('/') ? 'index.html' : '');
    const file = path.resolve(root, relative);
    if (!file.startsWith(root + path.sep)) return res.writeHead(403).end();
    let body = legacyFiles[relative] ?? await fs.readFile(file);
    if (classic && deployment !== 'reset') {
      if (relative === 'sw.js') body = body.replace(/(const CACHE = '[^']+)(')/, `$1-${deployment}$2`);
      if (relative === 'index.html') body = body.replace('<html ', `<html data-test-deployment="${deployment}" `);
    }
    res.writeHead(200, { 'Cache-Control': 'no-store', 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' }).end(body);
  } catch (error) {
    res.writeHead(error.code === 'ENOENT' || error.code === 'EISDIR' ? 404 : 400).end();
  }
}).listen(Number(process.env.PLAYWRIGHT_PORT || 4173), '127.0.0.1');
