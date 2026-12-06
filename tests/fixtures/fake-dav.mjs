// 假的 PikPak（WebDAV 伺服器）：只接受 127.0.0.1，給不連真的 PikPak 的檢查用（業主版-FR-001）。
// 寫法和 tests/r2-api.mjs 裡那一份相同（那一份留在原處：它的「檢查的檢查」只複製固定的幾個檔案）。
//   files：{ '位置': 內容 }。資料夾的內容是 null，位置以 / 結尾；檔案的內容是 Uint8Array
//   回傳 { origin, net, close }。net.down = true 時假裝 PikPak 連不上（一律回 503）
import http from 'node:http';

export async function startFakeDav(files) {
  const esc = (p) => p.split('/').map(encodeURIComponent).join('/');
  const net = { down: false };
  const server = http.createServer((req, res) => {
    if (net.down) { res.writeHead(503).end(); return; }
    const path = decodeURIComponent(req.url);
    if (req.method === 'PROPFIND') {
      if (!(path in files) || files[path]) { res.writeHead(404).end(); return; }
      const kids = Object.keys(files).filter((p) => p !== path && p.startsWith(path) && !p.slice(path.length).replace(/\/$/, '').includes('/'));
      const item = (p) => `<d:response><d:href>${esc(p)}</d:href><d:propstat><d:prop>${files[p] ? `<d:resourcetype/><d:getcontentlength>${files[p].length}</d:getcontentlength>` : '<d:resourcetype><d:collection/></d:resourcetype>'}<d:getlastmodified>Mon, 16 Nov 2026 00:00:00 GMT</d:getlastmodified></d:prop></d:propstat></d:response>`;
      res.writeHead(207, { 'content-type': 'application/xml' }).end(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">${[path, ...kids].map(item).join('')}</d:multistatus>`);
      return;
    }
    const body = files[path];
    if (!body) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-length': body.length }).end(req.method === 'HEAD' ? undefined : Buffer.from(body));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { origin: 'http://127.0.0.1:' + server.address().port, net, close: () => new Promise((r) => server.close(r)) };
}
