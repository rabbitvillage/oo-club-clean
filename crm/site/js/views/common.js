// 各頁共用的小塊：頁面大標題、區段標題、鍵值表、「載入更多」、可增減的欄位列
import { h, icon, busy, toast, errMsg, clear } from '../ui.js';
import { t } from '../i18n.js';

export function page(kids, { wide = false } = {}) {
  return h('div', { class: ['page', wide ? 'wide' : null] }, kids);
}

export function pageHead(title, { sub, actions } = {}) {
  return h('div', { class: 'page-head' },
    h('div', { class: 'titles' }, h('h1', { class: 'page-title' }, title), sub ? h('div', { class: 'page-sub' }, sub) : null),
    actions ? h('div', { class: 'page-actions' }, actions) : null);
}

export function sectionHead(title, { note, action } = {}) {
  return h('div', { class: 'section-head' },
    h('h2', { class: 'section-title' }, title),
    note ? h('span', { class: 'section-note' }, note) : null,
    action ? h('span', { class: 'spacer' }) : null, action || null);
}

export function kv(pairs) {
  return h('div', { class: 'kv' }, pairs.filter(Boolean).flatMap(([k, v]) => [
    h('div', { class: 'k' }, k),
    h('div', { class: 'v' }, v === null || v === undefined || v === '' ? '—' : v),
  ]));
}

export function ownerName(o) {
  return o && o.display_name ? o.display_name : t('common.unassigned');
}

// 「載入更多」：按下去轉圈，載完自己消失或留著
export function moreRow(load) {
  const btn = h('button', { type: 'button', class: 'btn' }, t('common.load_more'));
  const row = h('div', { class: 'more-row' }, btn);
  btn.addEventListener('click', async () => {
    busy(btn, true);
    try {
      const more = await load();
      if (!more) row.remove();
    } catch (err) {
      toast(errMsg(err), 'error');
    } finally { busy(btn, false); }
  });
  return row;
}

// 可增減的欄位列（手動新增的帳號、聯絡方式）
export function repeater({ make, min = 1, addLabel, initial = 1 }) {
  const list = h('div', { class: 'rep-list' });
  const rows = [];
  const add = () => {
    const r = make();
    const del = h('button', { type: 'button', class: 'icon-btn', 'aria-label': t('common.remove') }, icon('x'));
    const row = h('div', { class: 'rep-row' }, r.el, del);
    del.addEventListener('click', () => {
      if (rows.length <= min) return;
      rows.splice(rows.indexOf(entry), 1);
      row.remove();
      sync();
    });
    const entry = { row, get: r.get, del };
    rows.push(entry);
    list.append(row);
    sync();
    return r;
  };
  const sync = () => rows.forEach((e) => { e.del.disabled = rows.length <= min; e.del.style.visibility = rows.length <= min ? 'hidden' : ''; });
  for (let i = 0; i < initial; i++) add();
  const addBtn = h('button', { type: 'button', class: 'btn btn-sm rep-add' }, icon('plus'), addLabel);
  addBtn.addEventListener('click', () => {
    const r = add();
    const first = r.el.querySelector('input, select');
    first && first.focus();
  });
  const el = h('div', {}, list, addBtn);
  return { el, get: () => rows.map((e) => e.get()).filter(Boolean) };
}

// 記住名單頁的篩選（從詳情頁「返回」時回到同一份名單）
export function rememberList() {
  try { sessionStorage.setItem('crm.list_hash', location.hash); } catch { /* 無痕模式 */ }
}
export function listHref() {
  try { return sessionStorage.getItem('crm.list_hash') || '#/creators'; } catch { return '#/creators'; }
}

// 一列一列移除時的小動畫
export function leaveRow(el) {
  return new Promise((resolve) => {
    if (!el || !el.isConnected) { resolve(); return; }
    const hgt = el.offsetHeight;
    el.style.height = `${hgt}px`;
    el.classList.add('leaving');
    setTimeout(() => {
      el.style.transition = 'height 200ms ease, padding 200ms ease';
      el.style.height = '0px';
      el.style.paddingTop = '0px';
      el.style.paddingBottom = '0px';
      el.style.minHeight = '0px';
      el.style.overflow = 'hidden';
      setTimeout(() => { el.remove(); resolve(); }, 210);
    }, 200);
  });
}

export function replaceKids(el, kids) {
  clear(el);
  el.append(...[kids].flat().filter(Boolean));
  return el;
}
