// 教學影片疊在畫面上的東西（業主版-FR-025）：簡體中文字幕、看得到的滑鼠游標、點擊的波紋、重點框。
// 只在錄影用的瀏覽器裡、每一頁載入時先執行（Page.addScriptToEvaluateOnNewDocument），不改網站的任何檔案。
// 全部 pointer-events: none，不會擋到真正的點擊；換頁時字幕與游標位置記在 sessionStorage，新的一頁接著顯示。
(() => {
  if (window.__tut) return;
  // file:// 與 data: 的頁面沒有 sessionStorage（會丟錯），換成只在這一頁有效的替身
  let S;
  try { S = sessionStorage; S.getItem('x'); } catch { const m = {}; S = { getItem: (k) => m[k] ?? null, setItem: (k, v) => (m[k] = String(v)), removeItem: (k) => delete m[k] }; }
  const css = `
  #tut-cap{position:fixed;left:0;right:0;margin:0 auto;width:fit-content;bottom:34px;z-index:2147483646;pointer-events:none;
    max-width:min(1060px,88vw);padding:12px 26px 13px;border-radius:16px;background:rgba(12,12,14,.82);
    -webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px);box-shadow:0 10px 40px rgba(0,0,0,.35),inset 0 0 0 1px rgba(255,255,255,.08);
    color:#fff;font:500 23px/1.5 "PingFang SC","Hiragino Sans GB","Heiti SC",sans-serif;letter-spacing:.02em;text-align:center;
    transition:opacity .35s ease, transform .35s ease;view-transition-name:tut-cap}
  #tut-cap.off{opacity:0;transform:translateY(8px)}
  #tut-cap b{color:#ffb15c;font-weight:600}
  #tut-cap small{display:block;font-size:16px;color:rgba(255,255,255,.62);margin-top:2px;font-weight:400}
  #tut-cur{position:fixed;left:0;top:0;width:26px;height:26px;z-index:2147483647;pointer-events:none;
    transform:translate(var(--x,640px),var(--y,400px));transition:transform var(--d,.7s) cubic-bezier(.45,.05,.2,1);view-transition-name:tut-cur}
  #tut-cur svg{width:26px;height:26px;filter:drop-shadow(0 2px 4px rgba(0,0,0,.45))}
  .tut-ring{position:fixed;z-index:2147483645;pointer-events:none;width:46px;height:46px;margin:-23px 0 0 -23px;border-radius:50%;
    border:3px solid #ffb15c;animation:tut-ring .6s ease-out forwards}
  @keyframes tut-ring{from{transform:scale(.3);opacity:1}to{transform:scale(1.25);opacity:0}}
  #tut-box{position:fixed;z-index:2147483644;pointer-events:none;border:3px solid #ffb15c;border-radius:14px;
    box-shadow:0 0 0 9999px rgba(0,0,0,.28);opacity:0;transition:opacity .35s ease, left .5s ease, top .5s ease, width .5s ease, height .5s ease}
  #tut-box.on{opacity:1}
  `;
  const ARROW = '<svg viewBox="0 0 26 26"><path d="M4 2.5v19.2l5.1-4.6 3.3 7.4 3.4-1.5-3.3-7.3 6.9-.4z" fill="#fff" stroke="#111" stroke-width="1.4" stroke-linejoin="round"/></svg>';
  function mount() {
    if (document.getElementById('tut-cap')) return;
    const st = document.createElement('style'); st.textContent = css; document.documentElement.appendChild(st);
    const cap = document.createElement('div'); cap.id = 'tut-cap'; cap.className = 'off';
    const cur = document.createElement('div'); cur.id = 'tut-cur'; cur.innerHTML = ARROW;
    const box = document.createElement('div'); box.id = 'tut-box';
    document.documentElement.append(cap, box, cur);
    const said = S.getItem('tut-cap');
    if (said) { cap.innerHTML = said; cap.classList.remove('off'); }
    const x = S.getItem('tut-x'), y = S.getItem('tut-y');
    if (x) { cur.style.setProperty('--d', '0s'); cur.style.setProperty('--x', x + 'px'); cur.style.setProperty('--y', y + 'px'); }
    if (S.getItem('tut-hide') === '1') cur.style.opacity = '0';
  }
  if (document.documentElement) mount();
  document.addEventListener('DOMContentLoaded', mount);
  window.__tut = {
    say(html) {
      mount();
      const cap = document.getElementById('tut-cap');
      if (!html) { cap.classList.add('off'); S.removeItem('tut-cap'); return; }
      S.setItem('tut-cap', html);
      cap.innerHTML = html; cap.classList.remove('off');
    },
    // 游標滑到 (x, y)，ms 毫秒到位
    to(x, y, ms = 700) {
      mount();
      const cur = document.getElementById('tut-cur');
      cur.style.setProperty('--d', ms / 1000 + 's');
      cur.style.setProperty('--x', x + 'px'); cur.style.setProperty('--y', y + 'px');
      S.setItem('tut-x', x); S.setItem('tut-y', y);
    },
    ring(x, y) { const r = document.createElement('div'); r.className = 'tut-ring'; r.style.left = x + 'px'; r.style.top = y + 'px'; document.documentElement.appendChild(r); setTimeout(() => r.remove(), 700); },
    cursor(show) { mount(); document.getElementById('tut-cur').style.opacity = show ? '1' : '0'; S.setItem('tut-hide', show ? '0' : '1'); },
    box(r) {
      mount();
      const b = document.getElementById('tut-box');
      if (!r) { b.classList.remove('on'); return; }
      const p = 8;
      Object.assign(b.style, { left: r.x - p + 'px', top: r.y - p + 'px', width: r.w + 2 * p + 'px', height: r.h + 2 * p + 'px' });
      b.classList.add('on');
    },
  };
})();
