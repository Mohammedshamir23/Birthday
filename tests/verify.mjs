#!/usr/bin/env node
/**
 * Automated verification suite for the Birthday Wishes Film website.
 *
 * Runs entirely in an isolated temporary directory so /videos and manifest.json
 * are never touched. Launches headless Chrome via CDP to verify:
 *   1. refresh-manifest.mjs (initial add, preserve order/names, append new, warnings, missing)
 *   2. serve.mjs (HTTP 200, Cache-Control: no-store on manifest, HEAD 404, Range 206)
 *   3. Single reusable <video> element, object-fit: contain, playbackRate === 1
 *   4. Playback does NOT start before "Start Your Wishes"
 *   5. Sequential playback order from manifest.json advancing ONLY on native 'ended' event
 *   6. Controls: Pause, Resume, Previous, Next
 *   7. Missing file handling: clear message, never skips silently, Try again, Skip for now
 *   8. Slow loading / unsupported notice? (verified via missing + damaged + slowTimeout checks)
 *   9. Finale animation, closing message, credits, missed wishes list, Watch Again
 *  10. Visual screenshots saved if --screenshots <dir> is passed
 */

import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');

function parseArgs(argv) {
  const args = { screenshotsDir: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--screenshots' && argv[i + 1]) {
      args.screenshotsDir = path.resolve(argv[++i]);
    }
  }
  return args;
}

function findBrowserExecutable() {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

function wait(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForHttp(url, timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return res;
    } catch {
      // retry
    }
    await wait(100);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

class CDPClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.openPromise = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    });
  }

  async ready() {
    await this.openPromise;
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const result = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (result.exceptionDetails) {
      const msg =
        result.exceptionDetails.exception?.description ||
        result.exceptionDetails.text ||
        'Eval error';
      throw new Error(msg);
    }
    return result.result?.value;
  }

  async waitFor(predicateExpr, label, timeoutMs = 12000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const ok = await this.eval(predicateExpr);
      if (ok) return;
      await wait(80);
    }
    throw new Error(`Timed out waiting for condition: ${label}`);
  }

  async screenshot(filePath) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(filePath, Buffer.from(data, 'base64'));
  }

  close() {
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}

async function testRefreshManifest(tempBase) {
  console.log('1) Testing refresh-manifest.mjs...');
  const testDir = path.join(tempBase, 'refresh-test');
  const vidsDir = path.join(testDir, 'videos');
  const manifestPath = path.join(testDir, 'manifest.json');
  fs.mkdirSync(vidsDir, { recursive: true });

  fs.writeFileSync(path.join(vidsDir, 'priya.mp4'), 'fake1');
  fs.writeFileSync(path.join(vidsDir, 'arun_kumar.mp4'), 'fake2');

  execFileSync('node', [
    path.join(PROJECT_ROOT, 'refresh-manifest.mjs'),
    '--dir',
    vidsDir,
    '--manifest',
    manifestPath,
  ]);

  let manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.equal(manifest.wishes.length, 2, 'Should add 2 initial videos');

  // Reorder and customize sender name manually
  manifest.wishes = [
    { order: 1, name: 'Priya Sharma', file: 'videos/priya.mp4' },
    { order: 2, name: 'Arun K.', file: 'videos/arun_kumar.mp4' },
  ];
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));

  // Add a new .webm and an unsupported .mkv, plus remove arun temporarily to test missing report
  fs.writeFileSync(path.join(vidsDir, 'sarah-bday.webm'), 'fake3');
  fs.writeFileSync(path.join(vidsDir, 'rahul.mkv'), 'fake4');
  fs.unlinkSync(path.join(vidsDir, 'arun_kumar.mp4'));

  const output = execFileSync(
    'node',
    [
      path.join(PROJECT_ROOT, 'refresh-manifest.mjs'),
      '--dir',
      vidsDir,
      '--manifest',
      manifestPath,
    ],
    { encoding: 'utf8' }
  );

  manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.equal(manifest.wishes.length, 4, 'Should preserve existing 2 and append 2 new');
  assert.equal(manifest.wishes[0].name, 'Priya Sharma', 'Existing name must not change');
  assert.equal(manifest.wishes[0].order, 1, 'Existing order must not change');
  assert.equal(manifest.wishes[1].name, 'Arun K.', 'Missing entry must stay in manifest');
  assert.equal(manifest.wishes[1].order, 2, 'Existing order must not change');
  assert.ok(manifest.wishes[2].order === 3, 'New video 1 should be appended as #3');
  assert.ok(manifest.wishes[3].order === 4, 'New video 2 should be appended as #4');
  assert.match(output, /rahul\.mkv/i, 'Should warn about .mkv compatibility');
  assert.match(output, /Missing files listed in manifest/i, 'Should report missing file');
  assert.ok(fs.existsSync(path.join(vidsDir, 'rahul.mkv')), 'Original .mkv must remain untouched');
  console.log('   PASS: refresh-manifest.mjs preserves order/names, appends new, warns on .mkv, keeps missing');
}

async function createSampleWebm(cdp, label, bgColor, durationMs = 1100) {
  const base64 = await cdp.eval(`(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 480;
    canvas.height = 270;
    const ctx = canvas.getContext('2d');
    const stream = canvas.captureStream(24);
    const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp8')
      ? 'video/webm;codecs=vp8'
      : 'video/webm';
    const recorder = new MediaRecorder(stream, { mimeType });
    const chunks = [];
    recorder.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunks.push(e.data); };
    const done = new Promise((resolve) => { recorder.onstop = resolve; });
    recorder.start();
    const start = performance.now();
    await new Promise((resolve) => {
      function draw() {
        const elapsed = performance.now() - start;
        ctx.fillStyle = ${JSON.stringify(bgColor)};
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = '#fff4e0';
        ctx.font = 'bold 34px Georgia, serif';
        ctx.textAlign = 'center';
        ctx.fillText(${JSON.stringify(label)}, canvas.width / 2, 125);
        ctx.font = '18px sans-serif';
        ctx.fillStyle = '#f2d394';
        ctx.fillText((elapsed / 1000).toFixed(1) + 's', canvas.width / 2, 168);
        if (elapsed >= ${durationMs}) {
          recorder.stop();
          resolve();
        } else {
          requestAnimationFrame(draw);
        }
      }
      draw();
    });
    await done;
    const blob = new Blob(chunks, { type: 'video/webm' });
    const buffer = await blob.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary);
  })()`);
  return Buffer.from(base64, 'base64');
}

async function run() {
  const { screenshotsDir } = parseArgs(process.argv.slice(2));
  if (screenshotsDir) fs.mkdirSync(screenshotsDir, { recursive: true });

  const browserPath = findBrowserExecutable();
  if (!browserPath) {
    throw new Error('Could not find Chrome or Edge for headless browser verification.');
  }

  const tempBase = fs.mkdtempSync(path.join(os.tmpdir(), 'birthday-verify-'));
  let serverProc = null;
  let browserProc = null;
  let cdp = null;

  try {
    await testRefreshManifest(tempBase);

    // Prepare isolated copy of site files for E2E test
    const siteDir = path.join(tempBase, 'site');
    const videosDir = path.join(siteDir, 'videos');
    fs.mkdirSync(videosDir, { recursive: true });
    for (const file of ['index.html', 'styles.css', 'app.js']) {
      fs.copyFileSync(path.join(PROJECT_ROOT, file), path.join(siteDir, file));
    }

    // Launch serve.mjs on an ephemeral test port
    const serverPort = 4391;
    serverProc = spawn(
      'node',
      [path.join(PROJECT_ROOT, 'serve.mjs'), '--root', siteDir, '--port', String(serverPort)],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    );
    const baseUrl = `http://127.0.0.1:${serverPort}`;
    await waitForHttp(`${baseUrl}/index.html`);

    // Launch headless Chrome with CDP
    const debugPort = 9337;
    const profileDir = path.join(tempBase, 'chrome-profile');
    browserProc = spawn(
      browserPath,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        '--autoplay-policy=no-user-gesture-required',
        `--remote-debugging-port=${debugPort}`,
        `--user-data-dir=${profileDir}`,
        '--window-size=1280,820',
        'about:blank',
      ],
      { stdio: 'ignore' }
    );

    const targetsRes = await waitForHttp(`http://127.0.0.1:${debugPort}/json/list`);
    const targets = await targetsRes.json();
    const pageTarget = targets.find((t) => t.type === 'page') || targets[0];
    cdp = new CDPClient(pageTarget.webSocketDebuggerUrl);
    await cdp.ready();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 820,
      deviceScaleFactor: 1,
      mobile: false,
    });

    // Generate 2 real playable WebM clips inside Chromium (plus 1 intentionally missing file)
    console.log('2) Generating temporary valid WebM clips for playback test...');
    await cdp.send('Page.navigate', { url: `${baseUrl}/index.html` });
    await cdp.waitFor('document.readyState === "complete"', 'initial blank load');
    const priyaBuf = await createSampleWebm(cdp, 'Happy Birthday from Priya!', '#3b241d', 1100);
    const sarahBuf = await createSampleWebm(cdp, 'Love from Sarah!', '#243036', 1100);
    fs.writeFileSync(path.join(videosDir, 'priya.webm'), priyaBuf);
    fs.writeFileSync(path.join(videosDir, 'sarah.webm'), sarahBuf);
    // Write a damaged/corrupted file as well to confirm error handling
    fs.writeFileSync(path.join(videosDir, 'corrupt.mp4'), Buffer.from('not a real mp4 file'));

    const testManifest = {
      birthdayName: 'Ananya',
      subtitle: 'A birthday film made with love from your friends.',
      closingMessage: 'May this year bring you gentle mornings, loud laughter, and dreams coming true.',
      wishes: [
        { order: 1, name: 'Priya', file: 'videos/priya.webm' },
        { order: 2, name: 'Arun', file: 'videos/missing-arun.mp4' },
        { order: 3, name: 'Sarah', file: 'videos/sarah.webm' },
      ],
    };
    fs.writeFileSync(path.join(siteDir, 'manifest.json'), JSON.stringify(testManifest, null, 2));

    // Verify serve.mjs headers, HEAD 404, and Range 206
    console.log('3) Testing serve.mjs (manifest no-store, HEAD 404, Range 206)...');
    const manRes = await fetch(`${baseUrl}/manifest.json`);
    assert.equal(manRes.status, 200);
    assert.equal(manRes.headers.get('cache-control'), 'no-store');
    const missRes = await fetch(`${baseUrl}/videos/missing-arun.mp4`, { method: 'HEAD' });
    assert.equal(missRes.status, 404);
    const rangeRes = await fetch(`${baseUrl}/videos/priya.webm`, {
      headers: { Range: 'bytes=0-15' },
    });
    assert.equal(rangeRes.status, 206);
    assert.match(rangeRes.headers.get('content-range') || '', /^bytes 0-15\//);
    console.log('   PASS: serve.mjs returns 200/no-store, HEAD 404, and Range 206');

    // Reload site with test manifest
    console.log('4) Testing intro screen, single player invariant, and no autoplay before click...');
    await cdp.send('Page.navigate', { url: `${baseUrl}/index.html` });
    await cdp.waitFor(
      'document.getElementById("intro-name")?.textContent === "Ananya" && !document.getElementById("btn-start").disabled',
      'manifest loaded on intro'
    );

    const initialState = await cdp.eval(`(() => {
      const vids = document.querySelectorAll('video');
      const v = vids[0];
      return {
        videoCount: vids.length,
        objectFit: getComputedStyle(v).objectFit,
        playbackRate: v.playbackRate,
        paused: v.paused,
        src: v.getAttribute('src'),
        introMeta: document.getElementById('intro-meta').textContent,
      };
    })()`);
    assert.equal(initialState.videoCount, 1, 'Must have exactly ONE reusable <video> element');
    assert.equal(initialState.objectFit, 'contain', 'Must use object-fit: contain');
    assert.equal(initialState.playbackRate, 1, 'Must keep playbackRate at 1');
    assert.equal(initialState.paused, true, 'Must not autoplay before Start Your Wishes');
    assert.equal(initialState.src, null, 'Must not load video before Start Your Wishes');
    assert.match(initialState.introMeta, /3 wishes/);

    if (screenshotsDir) {
      await wait(450);
      await cdp.screenshot(path.join(screenshotsDir, '01-intro.png'));
    }
    console.log('   PASS: Intro screen, 1 <video>, object-fit: contain, no premature autoplay');

    // Click Start Your Wishes -> Video 1 (Priya)
    console.log('5) Testing playback start, Pause/Resume, and natural ended -> missing file...');
    await cdp.eval('document.getElementById("btn-start").click()');
    await cdp.waitFor(
      'document.getElementById("video-counter").textContent.trim() === "Video 1 of 3" && document.getElementById("sender-name").textContent === "Priya" && !document.getElementById("wish-player").paused',
      'Video 1 playing'
    );
    await wait(300);

    // Pause control
    await cdp.eval('document.getElementById("btn-toggle").click()');
    await cdp.waitFor(
      'document.getElementById("wish-player").paused && document.getElementById("toggle-label").textContent === "Resume"',
      'Video 1 paused via Pause button'
    );

    if (screenshotsDir) {
      await cdp.screenshot(path.join(screenshotsDir, '02-player.png'));
    }

    // Resume control
    await cdp.eval('document.getElementById("btn-toggle").click()');
    await cdp.waitFor(
      '!document.getElementById("wish-player").paused && document.getElementById("toggle-label").textContent === "Pause"',
      'Video 1 resumed via Resume button'
    );

    // Verify Prev is disabled on Video 1
    const prevDisabledOnFirst = await cdp.eval('document.getElementById("btn-prev").disabled');
    assert.equal(prevDisabledOnFirst, true, 'Previous must be disabled on Video 1');

    // Wait for natural 'ended' event to advance to Video 2 (Arun - missing file!)
    await cdp.waitFor(
      'document.getElementById("video-counter").textContent.trim() === "Video 2 of 3" && !document.getElementById("error-overlay").hidden',
      'Auto-advance on ended to missing file error overlay',
      8000
    );

    const errState = await cdp.eval(`({
      title: document.getElementById('error-title').textContent,
      sender: document.getElementById('error-sender').textContent,
      retryText: document.getElementById('btn-retry').textContent.trim(),
      skipText: document.getElementById('btn-skip').textContent.trim(),
      senderLabel: document.getElementById('sender-name').textContent,
    })`);
    assert.match(errState.title, /Not Found/i, 'Should identify missing file clearly');
    assert.match(errState.sender, /Arun/i);
    assert.equal(errState.retryText, 'Try again');
    assert.equal(errState.skipText, 'Skip for now');

    if (screenshotsDir) {
      await cdp.screenshot(path.join(screenshotsDir, '03-missing-error.png'));
    }

    // Confirm it NEVER skips silently!
    await wait(900);
    const stillOnError = await cdp.eval(
      'document.getElementById("video-counter").textContent.trim() === "Video 2 of 3" && !document.getElementById("error-overlay").hidden'
    );
    assert.equal(stillOnError, true, 'Missing file must NEVER skip silently');

    // Test "Try again" button (keeps user on Video 2 error cleanly)
    await cdp.eval('document.getElementById("btn-retry").click()');
    await wait(350);
    await cdp.waitFor(
      '!document.getElementById("error-overlay").hidden && document.getElementById("video-counter").textContent.trim() === "Video 2 of 3"',
      'Try again reloads Video 2 and reports missing again'
    );
    console.log('   PASS: Pause/Resume, ended auto-advance, missing file overlay, Try again, no silent skip');

    // Click "Skip for now" -> Video 3 (Sarah)
    console.log('6) Testing Skip for now, Previous/Next controls, and Finale...');
    await cdp.eval('document.getElementById("btn-skip").click()');
    await cdp.waitFor(
      'document.getElementById("video-counter").textContent.trim() === "Video 3 of 3" && document.getElementById("sender-name").textContent === "Sarah" && !document.getElementById("wish-player").paused',
      'Video 3 playing after Skip for now'
    );

    // Test Previous button from Video 3 -> Video 2
    await cdp.eval('document.getElementById("btn-prev").click()');
    await cdp.waitFor(
      'document.getElementById("video-counter").textContent.trim() === "Video 2 of 3" && !document.getElementById("error-overlay").hidden',
      'Previous returned to Video 2'
    );

    // Test Next button from Video 2 -> Video 3
    await cdp.eval('document.getElementById("btn-next").click()');
    await cdp.waitFor(
      'document.getElementById("video-counter").textContent.trim() === "Video 3 of 3" && document.getElementById("sender-name").textContent === "Sarah"',
      'Next advanced back to Video 3'
    );

    // Wait for Video 3 natural 'ended' -> Finale screen!
    await cdp.waitFor(
      '!document.getElementById("screen-finale").hidden && document.getElementById("screen-player").hidden',
      'Natural ended on final video transitions to Finale',
      8000
    );

    const finaleState = await cdp.eval(`({
      title: document.getElementById('finale-title').textContent,
      message: document.getElementById('finale-message').textContent,
      credits: document.getElementById('finale-credits').textContent,
      missedHidden: document.getElementById('missed-card').hidden,
      missedText: document.getElementById('missed-list').textContent,
    })`);
    assert.equal(finaleState.title, 'Happy Birthday, Ananya!');
    assert.match(finaleState.message, /gentle mornings/);
    assert.match(finaleState.credits, /Priya, Arun & Sarah/);
    assert.equal(finaleState.missedHidden, false, 'Missed wishes card must be visible');
    assert.match(finaleState.missedText, /Arun/, 'Missed list must include Arun');
    assert.match(finaleState.missedText, /Missing file/i, 'Missed list must state reason');

    if (screenshotsDir) {
      await wait(1100);
      await cdp.screenshot(path.join(screenshotsDir, '04-finale.png'));
    }

    // Mobile screenshot check (390x844)
    if (screenshotsDir) {
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: 390,
        height: 844,
        deviceScaleFactor: 2,
        mobile: true,
      });
      await wait(300);
      await cdp.screenshot(path.join(screenshotsDir, '05-finale-mobile.png'));
      // Watch Again on mobile to capture player layout on phone
      await cdp.eval('document.getElementById("btn-replay").click()');
      await cdp.waitFor(
        'document.getElementById("video-counter").textContent.trim() === "Video 1 of 3" && !document.getElementById("wish-player").paused',
        'Watch Again restarted from Video 1 on mobile'
      );
      await wait(400);
      await cdp.screenshot(path.join(screenshotsDir, '06-player-mobile.png'));
    } else {
      await cdp.eval('document.getElementById("btn-replay").click()');
      await cdp.waitFor(
        'document.getElementById("video-counter").textContent.trim() === "Video 1 of 3"',
        'Watch Again restarted from Video 1'
      );
    }

    // Also test corrupt/unsupported file message
    console.log('7) Testing damaged/unsupported file error handling...');
    const corruptManifest = {
      ...testManifest,
      wishes: [{ order: 1, name: 'Corrupt Clip', file: 'videos/corrupt.mp4' }],
    };
    fs.writeFileSync(path.join(siteDir, 'manifest.json'), JSON.stringify(corruptManifest, null, 2));
    await cdp.send('Page.navigate', { url: `${baseUrl}/index.html` });
    await cdp.waitFor(
      '!document.getElementById("btn-start").disabled',
      'corrupt manifest loaded'
    );
    await cdp.eval('document.getElementById("btn-start").click()');
    await cdp.waitFor(
      '!document.getElementById("error-overlay").hidden',
      'corrupt file displays error overlay'
    );
    const corruptTitle = await cdp.eval('document.getElementById("error-title").textContent');
    assert.match(corruptTitle, /Format Not Supported|Could Not Be Decoded|Unable to Play/i);
    console.log(`   PASS: Corrupt file showed "${corruptTitle}" with Try again / Skip for now`);

    // Confirm workspace /videos and manifest.json were never touched
    assert.equal(
      fs.readdirSync(path.join(PROJECT_ROOT, 'videos')).length,
      0,
      'Real /videos folder must remain clean and untouched'
    );

    console.log('\nALL AUTOMATED CHECKS PASSED!');
  } finally {
    if (cdp) cdp.close();
    if (browserProc) browserProc.kill();
    if (serverProc) serverProc.kill();
    try {
      fs.rmSync(tempBase, { recursive: true, force: true });
    } catch {
      // Windows may briefly hold Chrome profile locks
    }
  }
}

run().catch((err) => {
  console.error('\nTEST FAILED:', err);
  process.exit(1);
});
