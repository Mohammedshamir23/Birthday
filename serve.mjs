#!/usr/bin/env node
/**
 * Local static server with HTTP Range support for HTML5 video.
 * Automatically rescans /videos and updates manifest.json:
 *   1. On server startup (before listening)
 *   2. Every time the page (/, /index.html) or /manifest.json is requested
 *
 * Never renames, edits, compresses, moves, or deletes any video file.
 */

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { printSyncReport, syncManifest } from './refresh-manifest.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.wav': 'audio/wav',
  '.aac': 'audio/aac',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.ogv': 'video/ogg',
  '.ogg': 'video/ogg',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.3gp': 'video/3gpp',
  '.3g2': 'video/3gpp2',
  '.wmv': 'video/x-ms-wmv',
  '.flv': 'video/x-flv',
  '.f4v': 'video/x-f4v',
  '.ts': 'video/mp2t',
  '.mts': 'video/mp2t',
  '.m2ts': 'video/mp2t',
  '.mpg': 'video/mpeg',
  '.mpeg': 'video/mpeg',
  '.vob': 'video/mpeg',
  '.asf': 'video/x-ms-asf',
  '.divx': 'video/x-msvideo',
  '.rm': 'application/vnd.rn-realmedia',
  '.rmvb': 'application/vnd.rn-realmedia-vbr',
};

function parseArgs(argv) {
  const args = { port: Number(process.env.PORT) || 4173, root: __dirname, host: '127.0.0.1' };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--port' && argv[i + 1]) args.port = Number(argv[++i]);
    if (argv[i] === '--root' && argv[i + 1]) args.root = path.resolve(argv[++i]);
    if (argv[i] === '--host' && argv[i + 1]) args.host = argv[++i];
  }
  return args;
}

const { port, root, host } = parseArgs(process.argv.slice(2));
const videosDir = path.join(root, 'videos');
const manifestPath = path.join(root, 'manifest.json');

let lastWarningSignature = '';
let lastReport = null;

function rescanVideos({ forceLog = false } = {}) {
  try {
    const report = syncManifest({
      dir: videosDir,
      manifestPath,
      base: root,
    });
    lastReport = report;

    const sig = JSON.stringify({
      formatWarnings: report.formatWarnings,
      missing: report.missingOnDisk.map((m) => `${m.order}:${m.file}`),
    });

    if (forceLog) {
      printSyncReport(report, { compact: false });
      lastWarningSignature = sig;
    } else if (report.added.length > 0 || sig !== lastWarningSignature) {
      printSyncReport(report, { compact: true });
      lastWarningSignature = sig;
    }

    return report;
  } catch (err) {
    console.error('Error while rescanning /videos:', err.message);
    return lastReport;
  }
}

// Initial scan BEFORE server starts accepting requests
rescanVideos({ forceLog: true });

const server = http.createServer((req, res) => {
  const method = req.method || 'GET';
  if (method !== 'GET' && method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method Not Allowed');
    return;
  }

  let pathname;
  try {
    const parsed = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    pathname = decodeURIComponent(parsed.pathname);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad Request');
    return;
  }

  if (pathname === '/') pathname = '/index.html';

  // Rescan /videos every time the page is opened/refreshed or manifest is fetched
  if (pathname === '/index.html' || pathname === '/manifest.json' || pathname === '/api/status') {
    const report = rescanVideos({ forceLog: false });
    if (pathname === '/api/status') {
      const payload = JSON.stringify(
        report || { totalCount: 0, added: [], formatWarnings: [], missingOnDisk: [] },
        null,
        2
      );
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      if (method === 'HEAD') res.end();
      else res.end(payload);
      return;
    }
  }

  const safePath = path.normalize(pathname).replace(/^(\.\.[/\\])+/, '');
  const fullPath = path.resolve(root, `.${path.sep}${safePath}`);

  if (!fullPath.startsWith(root)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  fs.stat(fullPath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      if (method === 'HEAD') res.end();
      else res.end('Not Found');
      return;
    }

    const ext = path.extname(fullPath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const isManifest = path.basename(fullPath).toLowerCase() === 'manifest.json';

    const commonHeaders = {
      'Content-Type': contentType,
      'Accept-Ranges': 'bytes',
      'Cache-Control': isManifest ? 'no-store' : 'no-cache',
    };

    const rangeHeader = req.headers.range;
    if (rangeHeader && /^bytes=/i.test(rangeHeader)) {
      const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
      if (!match) {
        res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
        res.end();
        return;
      }

      let start = match[1] ? Number(match[1]) : 0;
      let end = match[2] ? Number(match[2]) : stat.size - 1;

      if (!match[1] && match[2]) {
        start = Math.max(0, stat.size - Number(match[2]));
        end = stat.size - 1;
      }

      if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= stat.size) {
        res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
        res.end();
        return;
      }

      end = Math.min(end, stat.size - 1);
      res.writeHead(206, {
        ...commonHeaders,
        'Content-Range': `bytes ${start}-${end}/${stat.size}`,
        'Content-Length': end - start + 1,
      });

      if (method === 'HEAD') {
        res.end();
        return;
      }

      fs.createReadStream(fullPath, { start, end }).pipe(res);
      return;
    }

    res.writeHead(200, {
      ...commonHeaders,
      'Content-Length': stat.size,
    });

    if (method === 'HEAD') {
      res.end();
      return;
    }

    fs.createReadStream(fullPath).pipe(res);
  });
});

server.listen(port, host, () => {
  console.log(`\nBirthday wishes site running at http://${host}:${port}`);
  console.log(`Serving files from: ${root}`);
  console.log('Auto-rescanning /videos on every page load and refresh.');
});
