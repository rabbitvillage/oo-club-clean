// 教學影片用的瀏覽器（業主版-FR-025）：開一個沒有視窗的瀏覽器，一邊操作一邊把每一格畫面存成 JPG。
// 和 tools/browser.mjs 同一種寫法，差在：畫面存 JPG（PNG 太大，錄不到每秒 20 格以上）、每一格馬上寫進資料夾、
// 有「打字」「捲動」等給錄影用的動作。一律 --mute-audio：錄影時不出聲。
import { spawn } from 'node:child_process';
import { readdirSync, existsSync, writeFileSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

function findBrowser() {
  if (process.env.CHROME && existsSync(process.env.CHROME)) return process.env.CHROME;
  const cache = join(homedir(), 'Library/Caches/ms-playwright');
  const shells = readdirSync(cache).filter((d) => d.startsWith('chromium_headless_shell-'))
    .sort((a, b) => parseInt(b.split('-')[1], 10) - parseInt(a.split('-')[1], 10));
  for (const d of shells) for (const sub of readdirSync(join(cache, d))) {
    const bin = join(cache, d, sub, 'chrome-headless-shell');
    if (existsSync(bin)) return bin;
  }
  throw new Error('找不到無畫面版瀏覽器（CHROME 環境變數可以指定）');
}

export async function openRecorder({ width = 1280, height = 720, dpr = 1.5, init = '', mobile = false } = {}) {
  const port = 9800 + Math.floor(Math.random() * 400);
  const proc = spawn(findBrowser(), [`--remote-debugging-port=${port}`, '--hide-scrollbars', '--mute-audio', '--lang=zh-CN', `--window-size=${width},${height}`, 'about:blank'], { stdio: 'ignore' });
  // 錄到一半出錯、程式結束時，瀏覽器也要關（不然會一直留在背景）
  process.on('exit', () => { try { proc.kill('SIGKILL'); } catch { /* 已關 */ } });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let target;
  for (let i = 0; i < 60 && !target; i++) {
    try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page'); } catch { /* 還沒好 */ }
    if (!target) await sleep(150);
  }
  if (!target) { proc.kill('SIGKILL'); throw new Error('瀏覽器沒有啟動'); }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0;
  const pend = new Map(), errors = [];
  let rec = null; // { dir, list: [{ t, file }] }
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pend.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pend.has(d.id)) { const p = pend.get(d.id); pend.delete(d.id); d.error ? p.rej(new Error(d.error.message)) : p.res(d.result); }
    if (d.method === 'Page.screencastFrame') {
      send('Page.screencastFrameAck', { sessionId: d.params.sessionId }).catch(() => {});
      const t = d.params.metadata.timestamp;
      // 晚到、時間比上一格還早的格子不要：不然接起來的影片會被拉長，配樂的拍子就對不上（FR-025 第 8 節）
      if (rec && !rec.paused && !(rec.list.length && t <= rec.list.at(-1).t)) {
        const file = join(rec.dir, `f${String(rec.list.length).padStart(6, '0')}.jpg`);
        writeFileSync(file, Buffer.from(d.params.data, 'base64'));
        rec.list.push({ t, file });
      }
    }
    if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text);
  };
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile });
  if (mobile) await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  if (init) await send('Page.addScriptToEvaluateOnNewDocument', { source: init });

  const api = {
    sleep, errors, send,
    async goto(url, wait = 1200) { await send('Page.navigate', { url }); await sleep(wait); },
    async run(js) {
      const r = await send('Runtime.evaluate', { expression: `(async()=>{${js}\n})()`, awaitPromise: true, returnByValue: true, userGesture: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    },
    async click(x, y) {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
      await sleep(60);
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
    },
    async move(x, y) { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); },
    async wheel(x, y, dy) { await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY: dy }); },
    async drag(x1, y1, x2, y2, steps = 24) {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x1, y: y1 });
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x1, y: y1, button: 'left', buttons: 1, clickCount: 1 });
      for (let i = 1; i <= steps; i++) {
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x1 + ((x2 - x1) * i) / steps, y: y1 + ((y2 - y1) * i) / steps, button: 'left', buttons: 1 });
        await sleep(30);
      }
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x2, y: y2, button: 'left', buttons: 0, clickCount: 1 });
    },
    // 一個字一個字打進目前有焦點的欄位（中文也可以）
    async type(text, gap = 70) { for (const ch of text) { await send('Input.insertText', { text: ch }); await sleep(gap); } },
    async files(selector, paths) {
      const { root } = await send('DOM.getDocument', { depth: -1, pierce: true });
      const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector });
      if (!nodeId) throw new Error('找不到欄位：' + selector);
      await send('DOM.setFileInputFiles', { nodeId, files: paths });
    },
    async shot(path) { const s = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(path, Buffer.from(s.data, 'base64')); },
    // 開始錄：之後每一格都寫進 dir。等到第一格進來才回來：第一格就是影片的 0 秒
    async recStart(dir) {
      mkdirSync(dir, { recursive: true });
      rec = { dir, list: [], paused: false, pausedAt: 0, pausedSum: 0 };
      await send('Page.startScreencast', { format: 'jpeg', quality: 90, maxWidth: Math.round(width * dpr), maxHeight: Math.round(height * dpr), everyNthFrame: 1 });
      for (let i = 0; i < 25 && !rec.list.length; i++) await sleep(20);
      if (!rec.list.length) { // 畫面不動、瀏覽器沒送：自己截一張當第一格
        const s = await send('Page.captureScreenshot', { format: 'jpeg', quality: 90 });
        const file = join(rec.dir, 'f000000.jpg');
        writeFileSync(file, Buffer.from(s.data, 'base64'));
        rec.list.push({ t: Date.now() / 1000, file });
      }
    },
    recording() { return !!rec; },
    // 現在是接好的影片裡的第幾秒（暫停剪掉的時間不算；暫停中停在剪接點）。和 assemble.mjs 接片的算法一樣
    vnow() {
      if (!rec || !rec.list.length) return 0;
      return (rec.paused ? rec.pausedAt : Date.now() / 1000) - rec.list[0].t - rec.pausedSum;
    },
    // 暫停：之後的畫面不錄（換帳號之類的準備動作）。影片裡這一段直接剪掉
    pause() { if (rec && !rec.paused) { const t = Date.now() / 1000; rec.paused = true; rec.pausedAt = t; rec.list.push({ t, cut: true }); } },
    // 繼續：先截一張現在的畫面當第一格（畫面不動的話瀏覽器不會送新的一格）。
    // 這一張是 1920×1080，比瀏覽器即時送來的格子（1280×720）大；assemble.mjs 接片前會縮成一樣大，不然這一張會被吃掉
    async resume() {
      if (!rec || !rec.paused) return;
      const s = await send('Page.captureScreenshot', { format: 'jpeg', quality: 90 });
      const file = join(rec.dir, `f${String(rec.list.length).padStart(6, '0')}.jpg`);
      writeFileSync(file, Buffer.from(s.data, 'base64'));
      const t = Date.now() / 1000;
      rec.list.push({ t, file });
      rec.pausedSum += t - rec.pausedAt;
      rec.paused = false;
    },
    async recStop() { await send('Page.stopScreencast'); const r = rec; rec = null; return r.list; },
    close() { try { ws.close(); } catch { /* 已關 */ } proc.kill('SIGKILL'); },
  };
  return api;
}
