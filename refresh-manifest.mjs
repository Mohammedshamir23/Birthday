#!/usr/bin/env node
/**
 * Scans /videos (strictly read-only) and appends any newly added video files
 * to the end of manifest.json WITHOUT modifying existing order, names, or paths.
 *
 * Exports syncManifest() so serve.mjs can automatically rescan on startup and
 * whenever a page is opened or refreshed.
 *
 * Never renames, edits, compresses, moves, deletes, or converts files in /videos.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Include every common and uncommon video container format found in /videos.
export const VIDEO_EXTENSIONS = new Set([
  '.mp4',
  '.m4v',
  '.webm',
  '.ogv',
  '.ogg',
  '.mov',
  '.mkv',
  '.avi',
  '.3gp',
  '.3g2',
  '.wmv',
  '.flv',
  '.f4v',
  '.ts',
  '.mts',
  '.m2ts',
  '.mpg',
  '.mpeg',
  '.vob',
  '.asf',
  '.divx',
  '.rm',
  '.rmvb',
]);

// Containers that frequently fail to play directly in browsers.
const LIKELY_UNSUPPORTED_EXTENSIONS = new Set([
  '.mkv',
  '.avi',
  '.3gp',
  '.3g2',
  '.wmv',
  '.flv',
  '.f4v',
  '.ts',
  '.mts',
  '.m2ts',
  '.mpg',
  '.mpeg',
  '.vob',
  '.asf',
  '.divx',
  '.rm',
  '.rmvb',
]);

// MP4-family containers that can hold HEVC/H.265 codecs unsupported in some browsers.
const MP4_FAMILY_EXTENSIONS = new Set(['.mp4', '.m4v', '.mov']);

function normalizePosix(p) {
  return p.split(path.sep).join('/').replace(/^\.\//, '');
}

function deriveSenderName(filename) {
  const base = path.basename(filename, path.extname(filename));
  const cleaned = base
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return 'Friend';
  return cleaned
    .split(' ')
    .map((word) => (word.length > 0 ? word[0].toUpperCase() + word.slice(1) : ''))
    .join(' ');
}

function listVideoFiles(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
    return [];
  }

  const results = [];
  function walk(current) {
    const entries = fs.readdirSync(current, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (VIDEO_EXTENSIONS.has(ext)) {
          results.push(fullPath);
        }
      }
    }
  }
  walk(dirPath);
  return results.sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
  );
}

/**
 * Lightweight read-only container inspection to detect HEVC/H.265 (hvc1/hev1)
 * or Dolby audio (ac-3/ec-3) inside MP4/MOV/M4V files that may not play in all browsers.
 */
function inspectMp4Compatibility(fullPath) {
  let fd;
  try {
    fd = fs.openSync(fullPath, 'r');
    const size = fs.fstatSync(fd).size;
    if (size === 0) {
      return 'Empty file (0 bytes) — cannot play in browsers.';
    }
    const headLen = Math.min(size, 4 * 1024 * 1024);
    const head = Buffer.alloc(headLen);
    fs.readSync(fd, head, 0, headLen, 0);

    const tailLen = size > headLen ? Math.min(size - headLen, 512 * 1024) : 0;
    let combined;
    if (tailLen > 0) {
      const tail = Buffer.alloc(tailLen);
      fs.readSync(fd, tail, 0, tailLen, size - tailLen);
      combined = Buffer.concat([head, tail]).toString('latin1');
    } else {
      combined = head.toString('latin1');
    }

    const issues = [];
    if (combined.includes('hvc1') || combined.includes('hev1')) {
      issues.push('HEVC/H.265 video codec (may not play in some browsers without OS codec support)');
    }
    if (combined.includes('ac-3') || combined.includes('ec-3')) {
      issues.push('Dolby AC-3/E-AC-3 audio (may be silent or unsupported in some browsers)');
    }
    if (issues.length > 0) {
      return issues.join('; ');
    }
    return null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {}
    }
  }
}

function getCompatibilityWarning(fullPath, rel) {
  const ext = path.extname(fullPath).toLowerCase();
  if (LIKELY_UNSUPPORTED_EXTENSIONS.has(ext)) {
    return `${rel} (${ext}): Many browsers cannot play this container format directly. Original left untouched — confirm before creating a converted copy.`;
  }

  if (MP4_FAMILY_EXTENSIONS.has(ext)) {
    const mp4Issue = inspectMp4Compatibility(fullPath);
    if (mp4Issue) {
      return `${rel}: ${mp4Issue}. Original left untouched — confirm before creating a converted copy.`;
    }
    if (ext === '.mov') {
      return `${rel} (.mov): QuickTime .mov files may not play in all browsers depending on codec. Original left untouched.`;
    }
  }

  return null;
}

function loadManifest(manifestPath) {
  if (!fs.existsSync(manifestPath)) {
    return {
      birthdayName: 'Kanimozhi',
      subtitle: 'A birthday film made with love for you.',
      closingMessage: '[MESSAGE]',
      wishes: [],
    };
  }

  const raw = fs.readFileSync(manifestPath, 'utf8');
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object') {
    throw new Error(`Invalid manifest JSON in ${manifestPath}`);
  }
  if (!Array.isArray(parsed.wishes)) {
    parsed.wishes = [];
  }
  return parsed;
}

export function syncManifest({
  dir = path.join(__dirname, 'videos'),
  manifestPath = path.join(__dirname, 'manifest.json'),
  base = path.dirname(manifestPath),
} = {}) {
  const manifestExisted = fs.existsSync(manifestPath);
  const manifest = loadManifest(manifestPath);

  const existingFiles = new Set();
  const convertedOriginals = new Set();
  for (const w of manifest.wishes) {
    if (w.file) {
      existingFiles.add(normalizePosix(String(w.file)).toLowerCase());
    }
    if (w.originalFile) {
      const origKey = normalizePosix(String(w.originalFile)).toLowerCase();
      existingFiles.add(origKey);
      convertedOriginals.add(origKey);
    }
  }

  let maxOrder = 0;
  for (const w of manifest.wishes) {
    const num = Number(w.order);
    if (Number.isFinite(num) && num > maxOrder) {
      maxOrder = num;
    }
  }
  if (manifest.wishes.length > 0 && maxOrder < manifest.wishes.length) {
    maxOrder = manifest.wishes.length;
  }

  const diskFiles = listVideoFiles(dir);
  const diskSet = new Set();
  const added = [];
  const formatWarnings = [];

  for (const fullPath of diskFiles) {
    const rel = normalizePosix(path.relative(base, fullPath));
    const key = rel.toLowerCase();
    diskSet.add(key);

    if (!convertedOriginals.has(key)) {
      const warning = getCompatibilityWarning(fullPath, rel);
      if (warning) formatWarnings.push(warning);
    }

    if (existingFiles.has(key)) {
      continue;
    }

    maxOrder += 1;
    const entry = {
      order: maxOrder,
      name: deriveSenderName(path.basename(fullPath)),
      file: rel,
    };
    manifest.wishes.push(entry);
    existingFiles.add(key);
    added.push(entry);
  }

  // Detect any manifest entries whose files are currently missing (NEVER delete them!).
  const missingOnDisk = [];
  for (const w of manifest.wishes) {
    const key = normalizePosix(String(w.file || '')).toLowerCase();
    const resolved = path.resolve(base, String(w.file || ''));
    if (!fs.existsSync(resolved) && !diskSet.has(key)) {
      missingOnDisk.push(w);
    }
  }

  // Only write manifest.json when creating it or appending new videos.
  if (!manifestExisted || added.length > 0) {
    const tmpPath = `${manifestPath}.tmp`;
    fs.writeFileSync(tmpPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    fs.renameSync(tmpPath, manifestPath);
  }

  return {
    manifestPath,
    totalCount: manifest.wishes.length,
    preservedCount: manifest.wishes.length - added.length,
    added,
    formatWarnings,
    missingOnDisk,
  };
}

export function printSyncReport(report, { compact = false } = {}) {
  if (!compact || report.added.length > 0) {
    console.log(`Manifest synced: ${report.manifestPath}`);
    console.log(
      `Total wishes: ${report.totalCount} (existing preserved: ${report.preservedCount}, newly added: ${report.added.length})`
    );
    for (const item of report.added) {
      console.log(`  + #${item.order} ${item.name} -> ${item.file}`);
    }
  }

  if (report.formatWarnings.length > 0) {
    console.log('\nBrowser compatibility notice (no files were modified or converted):');
    for (const warning of report.formatWarnings) {
      console.log(`  ! ${warning}`);
    }
  }

  if (report.missingOnDisk.length > 0) {
    console.log('\nMissing files listed in manifest (kept in their place in the order):');
    for (const item of report.missingOnDisk) {
      console.log(`  ! #${item.order} ${item.name} -> ${item.file}`);
    }
  }
}

function parseCliArgs(argv) {
  const args = {
    dir: path.join(__dirname, 'videos'),
    manifestPath: path.join(__dirname, 'manifest.json'),
    base: __dirname,
  };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--dir' && argv[i + 1]) {
      args.dir = path.resolve(argv[++i]);
    } else if (token === '--manifest' && argv[i + 1]) {
      args.manifestPath = path.resolve(argv[++i]);
      args.base = path.dirname(args.manifestPath);
    }
  }
  return args;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);
if (isMain) {
  const args = parseCliArgs(process.argv.slice(2));
  const report = syncManifest(args);
  printSyncReport(report, { compact: false });
}
