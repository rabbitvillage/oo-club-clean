// 入口：載入外框與各頁，開始換頁
import { boot } from './app.js';

boot().catch((err) => {
  const el = document.getElementById('app');
  if (!el) return;
  el.className = 'app';
  el.textContent = '';
  const box = document.createElement('div');
  box.className = 'err-state';
  box.textContent = `載入失敗：${err && err.message ? err.message : err}`;
  el.append(box);
});
