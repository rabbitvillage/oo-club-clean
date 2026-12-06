// 共用的畫面元件：建元素、提示、sheet（表單面板）、選單、分段選擇、開關、空狀態……
// 全部用 addEventListener 綁事件（不寫行內程式），符合後端的內容安全政策（CSP）
import { icon } from './icons.js';
import { t, has, fmtRelative, fmtDateTime } from './i18n.js';
import { ApiError } from './api.js';

const PROPS = new Set(['value', 'checked', 'disabled', 'selected', 'indeterminate', 'tabIndex', 'multiple', 'readOnly']);

export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') el.className = Array.isArray(v) ? v.filter(Boolean).join(' ') : v;
      else if (k === 'style' && typeof v === 'object') { for (const [sk, sv] of Object.entries(v)) { if (sk.startsWith('--')) el.style.setProperty(sk, sv); else el.style[sk] = sv; } }
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k === 'html') el.innerHTML = v; // 只放自己的圖示字串
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (PROPS.has(k)) el[k] = v;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  append(el, kids);
  return el;
}

export function append(el, kids) {
  for (const k of kids.flat(Infinity)) {
    if (k === undefined || k === null || k === false || k === true) continue;
    el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  }
  return el;
}

export function clear(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
  return el;
}

export { icon };

export const isPhone = () => window.matchMedia('(max-width: 759px)').matches;
export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function debounce(fn, ms) {
  let id;
  const d = (...args) => { clearTimeout(id); id = setTimeout(() => fn(...args), ms); };
  d.cancel = () => clearTimeout(id);
  return d;
}

// 錯誤轉成給人看的一句話：先查字典（繁／簡），查不到才用後端的 message
export function errMsg(err) {
  if (err instanceof ApiError) {
    if (err.status === 429 || err.code === 'rate_limited') return t('err.rate_limited', { s: err.body.retry_after ?? '…' });
    if (err.code === 'locked') return t('err.locked', { s: err.body.retry_after ?? '…' });
    if (has(`err.${err.code}`)) return t(`err.${err.code}`);
    if (err.body.message) return err.body.message;
    return t('err.generic', { status: err.status });
  }
  if (err && err.message) return err.message;
  return t('err.generic', { status: '?' });
}

// ===== 提示（toast） =====
let toastHost;
export function toast(msg, kind = 'info') {
  if (!toastHost) {
    toastHost = h('div', { class: 'toast-host', 'aria-live': 'polite' });
    document.body.append(toastHost);
  }
  const ic = kind === 'success' ? 'checkCircle' : kind === 'error' ? 'xCircle' : kind === 'warn' ? 'alert' : 'info';
  const el = h('div', { class: ['toast', kind], role: kind === 'error' ? 'alert' : 'status' }, icon(ic), h('span', {}, msg));
  toastHost.append(el);
  requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('in')));
  const life = kind === 'error' ? 5200 : 3000;
  setTimeout(() => {
    el.classList.remove('in');
    el.classList.add('out');
    setTimeout(() => el.remove(), 260);
  }, life);
}

// ===== sheet：電腦是置中的面板、手機是從下方滑上來的面板（可往下拉關掉） =====
const openSheets = [];
export function openSheet({ title, body, footer, size = 'md', anchor, onClose, dismissible = true, className } = {}) {
  const closeBtn = dismissible ? h('button', { type: 'button', class: 'icon-btn sheet-close', 'aria-label': t('common.close') }, icon('x')) : null;
  const head = title ? h('header', { class: 'sheet-head' }, h('h2', {}, title), closeBtn) : null;
  const bodyEl = h('div', { class: 'sheet-body' }, body);
  const footEl = footer ? h('footer', { class: 'sheet-foot' }, footer) : null;
  const grabber = h('div', { class: 'sheet-grabber', 'aria-hidden': 'true' });
  const panel = h('div', { class: ['sheet', `sheet-${size}`, className], role: 'dialog', 'aria-modal': 'true', 'aria-label': title || t('common.dialog'), tabIndex: -1 }, grabber, head, bodyEl, footEl);
  const scrim = h('div', { class: 'sheet-scrim' });
  const root = h('div', { class: 'sheet-root' }, scrim, panel);
  const prevFocus = document.activeElement;
  document.body.append(root);
  document.documentElement.style.overflow = 'hidden';

  // 從按下的按鈕那裡長出來（電腦版）
  if (anchor && anchor.getBoundingClientRect && !isPhone()) {
    const a = anchor.getBoundingClientRect();
    const p = panel.getBoundingClientRect();
    if (a.width || a.height) panel.style.transformOrigin = `${a.left + a.width / 2 - p.left}px ${a.top + a.height / 2 - p.top}px`;
  }
  requestAnimationFrame(() => requestAnimationFrame(() => root.classList.add('open')));

  let closed = false;
  const api = { root, panel, body: bodyEl, foot: footEl, close, closed: () => closed };
  openSheets.push(api);

  function close(result) {
    if (closed) return;
    closed = true;
    const i = openSheets.indexOf(api);
    if (i >= 0) openSheets.splice(i, 1);
    root.classList.remove('open');
    root.classList.add('closing');
    panel.style.transform = '';
    const done = () => {
      root.remove();
      if (!openSheets.length) document.documentElement.style.overflow = '';
      if (prevFocus && prevFocus.focus && document.contains(prevFocus)) prevFocus.focus({ preventScroll: true });
    };
    setTimeout(done, reducedMotion() ? 200 : 320);
    document.removeEventListener('keydown', onKey, true);
    onClose && onClose(result);
  }

  function onKey(e) {
    if (e.key === 'Escape' && dismissible && openSheets[openSheets.length - 1] === api) {
      e.preventDefault();
      close(null);
    }
  }
  document.addEventListener('keydown', onKey, true);
  if (closeBtn) closeBtn.addEventListener('click', () => close(null));
  if (dismissible) scrim.addEventListener('click', () => close(null));

  // 手機：拉著把手或標題往下拖，放開時看速度決定關掉或彈回
  if (dismissible) {
    const handles = [grabber, head].filter(Boolean);
    handles.forEach((hd) => hd.addEventListener('pointerdown', (e) => {
      if (!isPhone() || e.target.closest('button')) return;
      const startY = e.clientY;
      let last = [{ y: startY, t: performance.now() }];
      let dy = 0;
      hd.setPointerCapture(e.pointerId);
      panel.classList.add('dragging');
      const move = (ev) => {
        dy = ev.clientY - startY;
        // 往上拉有阻力（橡皮筋），往下 1:1 跟著手指
        const shown = dy < 0 ? -rubber(-dy, panel.offsetHeight) : dy;
        panel.style.transform = `translateY(${shown}px)`;
        last.push({ y: ev.clientY, t: performance.now() });
        if (last.length > 6) last.shift();
      };
      const up = () => {
        hd.removeEventListener('pointermove', move);
        hd.removeEventListener('pointerup', up);
        hd.removeEventListener('pointercancel', up);
        panel.classList.remove('dragging');
        const a = last[0], b = last[last.length - 1];
        const v = b.t > a.t ? ((b.y - a.y) / (b.t - a.t)) * 1000 : 0; // 每秒幾像素
        const projected = dy + project(v);
        if (projected > panel.offsetHeight * 0.4 || v > 900) close(null);
        else panel.style.transform = '';
      };
      hd.addEventListener('pointermove', move);
      hd.addEventListener('pointerup', up);
      hd.addEventListener('pointercancel', up);
    }));
  }

  // 第一個輸入欄位自動取得焦點（手機不自動跳鍵盤）
  setTimeout(() => {
    if (closed) return;
    const first = !isPhone() && panel.querySelector('input:not([type=hidden]):not([type=checkbox]):not([disabled]), textarea, select');
    (first || panel).focus({ preventScroll: true });
  }, 60);

  return api;
}

function rubber(over, dim, c = 0.55) {
  return (over * dim * c) / (dim + c * over);
}
// 蘋果的動量投射：放開時的速度推算會停在哪裡
export function project(v, rate = 0.998) {
  return ((v / 1000) * rate) / (1 - rate);
}

export function closeAllSheets() {
  [...openSheets].forEach((s) => s.close(null));
}

// 有沒有開著的表單或確認窗（首頁背景更新時，開著就先不重畫）
export function anySheetOpen() {
  return openSheets.length > 0;
}

// ===== 確認 =====
export function confirmSheet({ title, message, confirmLabel, destructive = false, anchor, cancelLabel } = {}) {
  return new Promise((resolve) => {
    const ok = h('button', { type: 'button', class: ['btn', destructive ? 'btn-destructive' : 'btn-primary'] }, confirmLabel || t('common.confirm'));
    const cancel = h('button', { type: 'button', class: 'btn btn-plain' }, cancelLabel || t('common.cancel'));
    const s = openSheet({
      title, size: 'sm', anchor,
      body: typeof message === 'string' ? h('p', { class: 'pre' }, message) : message,
      footer: [cancel, ok],
      onClose: (r) => resolve(r === true),
    });
    ok.addEventListener('click', () => s.close(true));
    cancel.addEventListener('click', () => s.close(false));
  });
}

// ===== 表單 sheet：欄位清單 → 驗證 → onSubmit（丟錯就顯示在面板裡，不關掉） =====
let uid = 0;
export function formSheet({ title, intro, fields, submitLabel, destructive = false, anchor, onSubmit, size, cancelLabel, footerLeft } = {}) {
  return new Promise((resolve) => {
    const formId = `f${++uid}`;
    const form = h('form', { class: 'form', id: formId, novalidate: true });
    const ctl = {};
    for (const f of fields) {
      const row = buildField(f);
      ctl[f.name || `_${uid++}`] = row;
      form.append(row.el);
    }
    const errorBox = h('div', { class: 'form-error', role: 'alert', hidden: true });
    form.append(errorBox);
    const submit = h('button', { type: 'submit', form: formId, class: ['btn', destructive ? 'btn-destructive' : 'btn-primary'] }, submitLabel || t('common.save'));
    const cancel = h('button', { type: 'button', class: 'btn btn-plain' }, cancelLabel || t('common.cancel'));
    const s = openSheet({
      title, anchor, size,
      body: [intro ? (typeof intro === 'string' ? h('p', { class: 'muted', style: { marginBottom: '14px' } }, intro) : intro) : null, form],
      footer: [footerLeft ? h('div', { class: 'left' }, footerLeft) : null, cancel, submit],
      onClose: (r) => resolve(r === undefined ? null : r),
    });
    cancel.addEventListener('click', () => s.close(null));
    const values = () => {
      const out = {};
      for (const [name, row] of Object.entries(ctl)) if (!name.startsWith('_')) out[name] = row.get();
      return out;
    };
    // 欄位之間的連動（例如「其他」才要填名稱）
    const sync = () => {
      const v = values();
      for (const [, row] of Object.entries(ctl)) if (row.field.showIf) row.el.hidden = !row.field.showIf(v);
    };
    form.addEventListener('input', sync);
    form.addEventListener('change', sync);
    sync();
    const showError = (msg, extra) => {
      clear(errorBox);
      errorBox.append(msg);
      if (extra) errorBox.append(extra);
      errorBox.hidden = false;
    };
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      errorBox.hidden = true;
      const v = values();
      let bad = null;
      for (const [name, row] of Object.entries(ctl)) {
        if (name.startsWith('_') || row.el.hidden) continue;
        const msg = validateField(row.field, v[name], v);
        row.setError(msg);
        if (msg && !bad) bad = row;
      }
      if (bad) { bad.focus(); return; }
      submit.classList.add('busy');
      submit.disabled = true;
      try {
        const r = onSubmit ? await onSubmit(v, { showError, field: (n) => ctl[n] }) : v;
        if (r === false) return; // onSubmit 自己處理了錯誤
        s.close(r === undefined ? v : r);
      } catch (err) {
        if (err instanceof ApiError && err.body.field && ctl[err.body.field]) ctl[err.body.field].setError(errMsg(err));
        showError(errMsg(err), err instanceof ApiError ? errorExtra(err) : null);
      } finally {
        submit.classList.remove('busy');
        submit.disabled = false;
      }
    });
  });
}

// 守衛沒過、寄前檢查沒過：把沒過的項目列出來
function errorExtra(err) {
  const list = err.body.guards || err.body.items;
  if (!Array.isArray(list)) return null;
  const bad = list.filter((g) => g && g.ok === false);
  if (!bad.length) return null;
  const prefix = err.body.guards ? 'guardfail.' : 'check.';
  return h('ul', {}, bad.map((g) => h('li', {}, has(prefix + g.name) ? t(prefix + g.name) : g.name)));
}

function validateField(f, val, all) {
  if (f.required) {
    if (f.type === 'checkbox' || f.type === 'switch') { if (!val) return t('err.required_check'); }
    else if (val === null || val === undefined || (typeof val === 'string' && !val.trim()) || (Array.isArray(val) && !val.length)) return t('err.required');
  }
  if (f.minLength && typeof val === 'string' && val.length && val.length < f.minLength) return t('err.min_length', { n: f.minLength });
  if (f.type === 'email' && val && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val)) return t('err.email_format');
  if (f.validate) return f.validate(val, all) || null;
  return null;
}

let fieldUid = 0;
export function buildField(f) {
  const id = `fld${++fieldUid}`;
  const errEl = h('div', { class: 'err', hidden: true });
  let input;
  let get;
  let focus = () => input && input.focus && input.focus();
  const label = f.label ? h('label', { for: id }, f.label, f.required && f.type !== 'checkbox' ? h('span', { class: 'req', 'aria-hidden': 'true' }, '*') : null) : null;
  const hint = f.hint ? h('div', { class: 'hint' }, f.hint) : null;
  switch (f.type) {
    case 'textarea':
      input = h('textarea', { id, class: 'textarea', rows: f.rows || 4, placeholder: f.placeholder || '', value: f.value ?? '', maxlength: f.maxLength });
      get = () => input.value;
      break;
    case 'select': {
      input = h('select', { id, class: 'select' });
      if (!f.noEmpty) input.append(h('option', { value: '' }, f.placeholder || t('common.choose')));
      for (const o of f.options || []) input.append(h('option', { value: o.value, selected: String(o.value) === String(f.value ?? '') }, o.label));
      get = () => input.value;
      break;
    }
    case 'segmented': {
      let cur = f.value ?? (f.options[0] && f.options[0].value);
      input = segmented(f.options, cur, (v) => { cur = v; input.dispatchEvent(new Event('change', { bubbles: true })); f.onChange && f.onChange(v); }, { block: true });
      get = () => cur;
      focus = () => input.querySelector('button') && input.querySelector('button').focus();
      break;
    }
    case 'checkbox': {
      const cb = h('input', { type: 'checkbox', id, checked: !!f.value });
      input = h('label', { class: 'check', for: id }, cb, h('span', {}, f.checkLabel || f.label));
      get = () => cb.checked;
      focus = () => cb.focus();
      return wrap(h('div', { class: 'field' }, input, hint, errEl));
    }
    case 'switch': {
      const sw = switchEl(!!f.value);
      input = h('div', { class: 'row-flex' }, h('span', { class: 'grow' }, f.label), sw);
      get = () => sw.checked;
      focus = () => sw.input.focus();
      return wrap(h('div', { class: 'field' }, input, hint, errEl));
    }
    case 'datetime': {
      input = h('input', { id, class: 'input', type: 'datetime-local', value: f.value ? toLocalInput(f.value) : '' });
      get = () => (input.value ? new Date(input.value).getTime() : null);
      break;
    }
    case 'static':
      return wrap(h('div', { class: 'field' }, label ? h('div', { class: 'field-label' }, f.label) : null, f.content, hint));
    case 'custom':
      input = f.el;
      get = f.get;
      if (f.focus) focus = f.focus;
      break;
    default:
      input = h('input', {
        id, class: ['input', f.className], type: f.type || 'text', value: f.value ?? '', placeholder: f.placeholder || '',
        autocomplete: f.autocomplete || 'off', inputmode: f.inputmode, maxlength: f.maxLength, min: f.min, max: f.max, step: f.step,
        spellcheck: f.spellcheck === undefined ? undefined : String(f.spellcheck),
      });
      get = () => (f.type === 'number' ? (input.value === '' ? null : Number(input.value)) : input.value.trim());
  }
  return wrap(h('div', { class: 'field' }, label, input, hint, errEl));

  function wrap(el) {
    return {
      el, field: f, get, focus,
      setError(msg) {
        el.classList.toggle('invalid', !!msg);
        errEl.hidden = !msg;
        errEl.textContent = msg || '';
        if (msg && !errEl.parentNode) el.append(errEl);
      },
    };
  }
}

export function toLocalInput(ms) {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

// ===== 分段選擇（滑塊會滑到選到的那格） =====
export function segmented(options, value, onChange, { block = false, size, label } = {}) {
  const el = h('div', { class: ['segmented', block ? 'block' : null, size], role: 'tablist', 'aria-label': label });
  const thumb = h('div', { class: 'segmented-thumb', 'aria-hidden': 'true' });
  el.append(thumb);
  let cur = value;
  const btns = options.map((o) => h('button', {
    type: 'button', role: 'tab', class: 'segmented-item', 'aria-selected': String(o.value === cur),
    onclick: () => select(o.value, true),
  }, o.label));
  el.append(...btns);
  function place() {
    const i = options.findIndex((o) => o.value === cur);
    const b = btns[i];
    if (!b || !b.offsetWidth) { thumb.style.opacity = i < 0 ? '0' : ''; return; }
    thumb.style.opacity = '';
    thumb.style.width = `${b.offsetWidth}px`;
    thumb.style.transform = `translateX(${b.offsetLeft}px)`;
  }
  function select(v, user) {
    if (v === cur) return;
    cur = v;
    btns.forEach((b, i) => b.setAttribute('aria-selected', String(options[i].value === v)));
    place();
    if (user && onChange) onChange(v);
  }
  const ro = new ResizeObserver(() => {
    place();
    if (!el.classList.contains('ready')) requestAnimationFrame(() => el.classList.add('ready'));
  });
  ro.observe(el);
  el.setValue = (v) => select(v, false);
  el.getValue = () => cur;
  return el;
}

// ===== 開關 =====
export function switchEl(checked, onChange, label) {
  const input = h('input', { type: 'checkbox', role: 'switch', checked: !!checked, 'aria-label': label });
  const el = h('label', { class: 'switch' }, input, h('span', { class: 'track' }, h('span', { class: 'knob' })));
  input.addEventListener('change', () => onChange && onChange(input.checked));
  Object.defineProperty(el, 'checked', { get: () => input.checked, set: (v) => { input.checked = !!v; } });
  el.input = input;
  return el;
}

// ===== 選單：電腦從按鈕旁邊長出來；手機改成下方的動作面板 =====
export function menu(anchor, items) {
  const visible = items.filter(Boolean);
  if (isPhone()) {
    const list = h('div', { class: 'action-list' });
    const s = openSheet({ body: list, size: 'sm' });
    for (const it of visible) {
      if (it.sep) continue;
      list.append(h('button', {
        type: 'button', class: 'action-opt', 'aria-disabled': it.disabled ? 'true' : undefined,
        style: it.danger ? { color: 'var(--red)' } : undefined,
        onclick: () => { if (it.disabled) return; s.close(null); it.onClick && it.onClick(); },
      }, h('div', { class: 'grow' }, h('div', {}, it.label), it.hint ? h('div', { class: 'why' }, it.hint) : null), it.icon ? icon(it.icon) : null));
    }
    list.append(h('button', { type: 'button', class: 'btn btn-plain btn-lg btn-block', onclick: () => s.close(null) }, t('common.cancel')));
    return;
  }
  const m = h('div', { class: 'menu', role: 'menu' });
  const root = h('div', { class: 'menu-root' }, m);
  for (const it of visible) {
    if (it.sep) { m.append(h('div', { class: 'menu-sep' })); continue; }
    m.append(h('button', {
      type: 'button', role: 'menuitem', class: ['menu-item', it.danger ? 'danger' : null], disabled: !!it.disabled,
      style: it.disabled ? { opacity: '0.45', cursor: 'default' } : undefined,
      onclick: () => { close(); it.onClick && it.onClick(); },
    }, h('span', { class: 'grow' }, it.label, it.hint ? h('div', { class: 'tiny muted' }, it.hint) : null), it.icon ? icon(it.icon) : null));
  }
  document.body.append(root);
  const a = anchor.getBoundingClientRect();
  const mw = Math.max(m.offsetWidth, 220);
  const mh = m.offsetHeight;
  let left = Math.min(Math.max(8, a.right - mw), window.innerWidth - mw - 8);
  let top = a.bottom + 6;
  let originY = 'top';
  if (top + mh > window.innerHeight - 8) { top = Math.max(8, a.top - mh - 6); originY = 'bottom'; }
  m.style.left = `${left}px`;
  m.style.top = `${top}px`;
  m.style.transformOrigin = `${a.left + a.width / 2 - left}px ${originY === 'top' ? '0' : '100%'}`;
  requestAnimationFrame(() => requestAnimationFrame(() => root.classList.add('open')));
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  root.addEventListener('pointerdown', (e) => { if (e.target === root) close(); });
  document.addEventListener('keydown', onKey, true);
  window.addEventListener('resize', close, { once: true });
  const first = m.querySelector('button:not([disabled])');
  first && first.focus({ preventScroll: true });
  function close() {
    document.removeEventListener('keydown', onKey, true);
    root.classList.remove('open');
    setTimeout(() => root.remove(), 180);
  }
}

// ===== 小元件 =====
export function emptyState({ icon: ic = 'tray', title, text, action } = {}) {
  return h('div', { class: 'empty' }, icon(ic), title ? h('b', {}, title) : null, text ? h('p', {}, text) : null, action || null);
}

export function errorState(err, retry) {
  // 找不到、沒權限：再試一次也一樣，改成回上一頁
  const gone = err && ['not_found', 'forbidden', 'role_not_allowed'].includes(err.code);
  const action = gone
    ? h('button', { type: 'button', class: 'btn', onclick: () => (history.length > 1 ? history.back() : (location.hash = '#/')) }, icon('chevronLeft'), t('common.back'))
    : retry ? h('button', { type: 'button', class: 'btn', onclick: retry }, icon('refresh'), t('common.retry')) : null;
  return h('div', { class: 'err-state' },
    icon(gone ? 'info' : 'alert'),
    h('b', {}, gone ? errMsg(err) : t('common.load_failed')),
    gone ? null : h('p', { class: 'muted' }, errMsg(err)),
    action);
}

export function loadingBlock() {
  return h('div', { class: 'center-pad' }, h('div', { class: 'spinner', role: 'progressbar', 'aria-label': t('common.loading') }));
}

export function skeletonRows(n = 5, height = 46) {
  return h('div', { class: 'group' }, Array.from({ length: n }, (_, i) => h('div', { class: 'lrow' },
    h('div', { class: 'skel', style: { width: '36px', height: '36px', borderRadius: '50%' } }),
    h('div', { class: 'body' }, h('div', { class: 'skel', style: { height: '12px', width: `${50 + ((i * 17) % 35)}%`, marginBottom: '7px' } }), h('div', { class: 'skel', style: { height: '10px', width: `${30 + ((i * 11) % 30)}%` } })),
  )), h('div', { style: { height: `${Math.max(0, height - 46)}px` } }));
}

export function rel(ms, cls) {
  return h('time', { class: cls, title: fmtDateTime(ms), datetime: ms ? new Date(ms).toISOString() : undefined }, fmtRelative(ms));
}

const AVATAR_COLORS = ['blue', 'indigo', 'purple', 'pink', 'orange', 'teal', 'green', 'brown'];
export function avatar(name, seed, size) {
  const s = String(name || '?').trim().replace(/^@/, '');
  const first = [...s][0] || '?';
  const latin = /^[A-Za-z0-9]/.test(s);
  const text = latin ? s.slice(0, 2).toUpperCase() : first;
  let n = 0;
  for (const ch of String(seed ?? s)) n = (n * 31 + ch.charCodeAt(0)) >>> 0;
  return h('span', { class: ['avatar', size, `c-${AVATAR_COLORS[n % AVATAR_COLORS.length]}`], 'aria-hidden': 'true' }, text);
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = h('textarea', { style: { position: 'fixed', opacity: '0', top: '0' } });
    ta.value = text;
    document.body.append(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    return ok;
  }
}

export function busy(btn, on) {
  if (!btn) return;
  btn.classList.toggle('busy', !!on);
  btn.disabled = !!on;
}

// 數字讓它從 0 長到目標（減少動態時直接顯示）
export function countUp(el, to) {
  if (reducedMotion() || !Number.isFinite(to) || to === 0) { el.textContent = String(to ?? 0); return; }
  const start = performance.now();
  const dur = 600;
  const step = (now) => {
    const p = Math.min(1, (now - start) / dur);
    const e = 1 - Math.pow(1 - p, 3);
    el.textContent = String(Math.round(to * e));
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

// 清單一筆一筆淡入（只動 opacity 與 transform）
export function stagger(nodes, base = 0) {
  if (reducedMotion()) return;
  [...nodes].forEach((n, i) => {
    if (!(n instanceof HTMLElement)) return;
    n.animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], {
      duration: 320, delay: base + Math.min(i, 12) * 22, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'backwards',
    });
  });
}

// 下載一個文字檔（例如匯入報告 JSON）
export function downloadText(filename, text, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = h('a', { href: url, download: filename, style: { display: 'none' } });
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1000);
}
