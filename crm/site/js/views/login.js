// 登入（密碼 → 兩步驟驗證碼）、第一位管理員設定、接受邀請、開兩步驟（掃 QR code）
import { h, icon, clear, buildField, busy, errMsg, segmented, copyText, toast, isPhone } from '../ui.js';
import { t, getLocale, setLocale } from '../i18n.js';
import { api, ApiError } from '../api.js';
import { afterLogin } from '../app.js';

function shell(ctx, title) {
  ctx.setTitle(title);
  const card = h('div', { class: 'auth-card' });
  return { root: h('div', { class: 'auth' }, card), card };
}

function head(ic, title, lead) {
  return [
    h('div', { class: 'auth-mark' }, icon(ic)),
    h('h1', {}, title),
    lead ? h('p', { class: 'lead-text' }, lead) : null,
  ];
}

function langSwitch() {
  return h('div', { class: 'lang-switch' }, segmented([{ value: 'zh-Hant', label: '繁體中文' }, { value: 'zh-Hans', label: '简体中文' }], getLocale(), (v) => setLocale(v), { label: t('me.language') }));
}

// 一個步驟就是一張卡片的內容：換步驟時新內容淡入
function step(card, kids) {
  clear(card);
  card.append(h('div', { class: 'auth-step' }, kids));
  const first = !isPhone() && card.querySelector('input:not([type=hidden])');
  if (first) setTimeout(() => first.focus(), 30);
}

function form(fields, submitLabel, onSubmit, extra) {
  const rows = fields.map((f) => buildField(f));
  const errBox = h('div', { class: 'form-error', role: 'alert', hidden: true });
  const btn = h('button', { type: 'submit', class: 'btn btn-primary btn-lg btn-block' }, submitLabel);
  const el = h('form', { class: 'form', novalidate: true }, rows.map((r) => r.el), errBox, btn, extra || null);
  const values = () => Object.fromEntries(rows.filter((r) => r.field.name).map((r) => [r.field.name, r.get()]));
  const showError = (msg) => { errBox.textContent = msg; errBox.hidden = false; };
  let running = false;
  const submit = async () => {
    if (running) return;
    errBox.hidden = true;
    const v = values();
    let bad = null;
    for (const r of rows) {
      const f = r.field;
      let msg = null;
      const val = v[f.name];
      if (f.required && (!val || (typeof val === 'string' && !val.trim()))) msg = t('err.required');
      else if (f.minLength && val && val.length < f.minLength) msg = t('err.min_length', { n: f.minLength });
      else if (f.type === 'email' && val && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val)) msg = t('err.email_format');
      else if (f.validate) msg = f.validate(val, v);
      r.setError(msg);
      if (msg && !bad) bad = r;
    }
    if (bad) { bad.focus(); return; }
    running = true;
    busy(btn, true);
    try {
      await onSubmit(v, { showError, rows });
    } catch (err) {
      showError(errMsg(err));
    } finally {
      running = false;
      busy(btn, false);
    }
  };
  el.addEventListener('submit', (e) => { e.preventDefault(); submit(); });
  return { el, submit, showError, rows };
}

// 六位數驗證碼欄位：只收數字，打滿六位自動送出
function codeField(name = 'code') {
  return {
    name, label: t('login.code'), required: true, className: 'code-input', inputmode: 'numeric', autocomplete: 'one-time-code', maxLength: 6,
    placeholder: '000000',
    validate: (v) => (/^\d{6}$/.test(v || '') ? null : t('login.code_format')),
  };
}
function autoSubmitCode(f) {
  const input = f.el.querySelector('.code-input');
  if (!input) return;
  input.addEventListener('input', () => {
    const digits = input.value.replace(/\D/g, '').slice(0, 6);
    if (digits !== input.value) input.value = digits;
    if (digits.length === 6) f.submit();
  });
}

// ===== 登入 =====
export async function renderLogin(ctx) {
  const { root, card } = shell(ctx, t('login.title'));
  passwordStep();
  return root;

  function passwordStep() {
    const f = form([
      { name: 'email', type: 'email', label: t('login.email'), required: true, autocomplete: 'username', inputmode: 'email', spellcheck: false },
      { name: 'password', type: 'password', label: t('login.password'), required: true, autocomplete: 'current-password' },
    ], t('login.next'), async (v, { showError }) => {
      try {
        const r = await api.post('/api/auth/login', { email: v.email, password: v.password }, { quiet401: true });
        if (r && r.next === 'enroll' && r.enroll) enrollStep(card, r.enroll, { onBack: passwordStep });
        else totpStep(v.email);
      } catch (err) {
        if (err instanceof ApiError && err.code === 'bad_credentials') {
          showError(t('err.bad_credentials'));
          const pw = card.querySelector('input[type=password]');
          if (pw) { pw.value = ''; pw.focus(); }
          return;
        }
        throw err;
      }
    });
    step(card, [...head('users', t('login.title'), t('login.lead')), f.el, langSwitch()]);
  }

  function totpStep(email) {
    const f = form([codeField()], t('login.verify'), async (v, { showError }) => {
      try {
        await api.post('/api/auth/totp', { code: v.code }, { quiet401: true });
        await afterLogin();
      } catch (err) {
        if (err instanceof ApiError && (err.code === 'bad_totp' || err.status === 401)) {
          const input = card.querySelector('.code-input');
          showError(err.code === 'bad_totp' ? t('err.bad_totp') : errMsg(err));
          if (input) { input.value = ''; input.focus(); }
          if (err.code === 'auth_required') passwordStep();
          return;
        }
        throw err;
      }
    }, h('div', { class: 'auth-foot' }, h('button', { type: 'button', class: 'link-btn', onclick: () => passwordStep() }, t('login.use_other'))));
    autoSubmitCode(f);
    step(card, [...head('lock', t('login.totp_title'), t('login.totp_lead', { email })), f.el]);
  }
}

// ===== 開兩步驟：掃 QR code 或手動輸入密鑰，再輸入一組驗證碼 =====
export function enrollStep(card, enroll, { onBack } = {}) {
  const qr = enroll.qr_svg ? h('div', { class: 'qr' }, h('img', { src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(enroll.qr_svg)}`, alt: t('enroll.qr_alt'), width: 176, height: 176 })) : null;
  const secret = String(enroll.secret || '').replace(/(.{4})/g, '$1 ').trim();
  const copyBtn = h('button', { type: 'button', class: 'icon-btn accent', 'aria-label': t('common.copy') }, icon('copy'));
  copyBtn.addEventListener('click', async () => {
    const ok = await copyText(enroll.secret || '');
    toast(ok ? t('common.copied') : t('common.copy_failed'), ok ? 'success' : 'error');
  });
  const f = form([codeField()], t('enroll.submit'), async (v, { showError }) => {
    try {
      await api.post('/api/auth/enroll', { code: v.code }, { quiet401: true });
      toast(t('enroll.done'), 'success');
      await afterLogin();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'bad_totp') {
        showError(t('err.bad_totp'));
        const input = card.querySelector('.code-input');
        if (input) { input.value = ''; input.focus(); }
        return;
      }
      throw err;
    }
  }, onBack ? h('div', { class: 'auth-foot' }, h('button', { type: 'button', class: 'link-btn', onclick: onBack }, t('common.back'))) : null);
  autoSubmitCode(f);
  step(card, [
    ...head('shield', t('enroll.title'), t('enroll.lead')),
    h('ol', { class: 'steps' }, h('li', {}, t('enroll.step1')), h('li', {}, t('enroll.step2')), h('li', {}, t('enroll.step3'))),
    qr,
    enroll.otpauth_uri && isPhone() ? h('p', { style: { textAlign: 'center', margin: '10px 0 0' } }, h('a', { href: enroll.otpauth_uri }, t('enroll.open_app'))) : null,
    h('div', { class: 'field', style: { margin: '14px 0 16px' } }, h('div', { class: 'field-label' }, t('enroll.secret')), h('div', { class: 'secret-box' }, h('span', {}, secret), copyBtn)),
    f.el,
  ]);
}

function passwordFields(extraFirst = []) {
  return [
    ...extraFirst,
    { name: 'password', type: 'password', label: t('setup.password'), required: true, minLength: 12, autocomplete: 'new-password', hint: t('setup.password_hint') },
    { name: 'confirm', type: 'password', label: t('setup.confirm'), required: true, autocomplete: 'new-password', validate: (v, all) => (v !== all.password ? t('setup.mismatch') : null) },
  ];
}

function badLink(card, err) {
  step(card, [
    ...head('alert', t('setup.bad_link_title'), err instanceof ApiError && (err.code === 'invalid_token' || err.status === 404) ? t('err.invalid_token') : errMsg(err)),
    h('a', { class: 'btn btn-lg btn-block', href: '#/login' }, t('setup.go_login')),
  ]);
}

// ===== 第一位管理員 =====
export async function renderSetup(ctx) {
  const { root, card } = shell(ctx, t('setup.title'));
  const token = ctx.params.token;
  try {
    await api.get(`/api/auth/setup/${encodeURIComponent(token)}`, { quiet401: true });
  } catch (err) {
    badLink(card, err);
    return root;
  }
  const f = form(passwordFields([
    { name: 'email', type: 'email', label: t('login.email'), required: true, autocomplete: 'username', spellcheck: false },
    { name: 'display_name', label: t('setup.display_name'), required: true, maxLength: 40, autocomplete: 'name' },
  ]), t('setup.submit'), async (v) => {
    const r = await api.post('/api/auth/setup', { token, email: v.email, display_name: v.display_name, password: v.password }, { quiet401: true });
    enrollStep(card, r.enroll);
  });
  step(card, [...head('sparkle', t('setup.title'), t('setup.lead')), f.el, langSwitch()]);
  return root;
}

// ===== 接受邀請 =====
export async function renderInvite(ctx) {
  const { root, card } = shell(ctx, t('invite.title'));
  const token = ctx.params.token;
  let info;
  try {
    info = await api.get(`/api/auth/invite/${encodeURIComponent(token)}`, { quiet401: true });
  } catch (err) {
    badLink(card, err);
    return root;
  }
  const f = form(passwordFields([
    { name: 'display_name', label: t('setup.display_name'), required: true, value: info.display_name || '', maxLength: 40, autocomplete: 'name' },
  ]), t('invite.submit'), async (v) => {
    const body = { token, password: v.password };
    if (v.display_name && v.display_name !== info.display_name) body.display_name = v.display_name;
    const r = await api.post('/api/auth/invite', body, { quiet401: true });
    enrollStep(card, r.enroll);
  });
  step(card, [
    ...head('personplus', t('invite.title'), t('invite.lead', { role: t(`role.${info.role}`) })),
    h('div', { class: 'field', style: { marginBottom: '12px' } }, h('div', { class: 'field-label' }, t('login.email')), h('div', { class: 'secret-box', style: { fontFamily: 'inherit' } }, h('span', {}, info.email))),
    f.el,
    langSwitch(),
  ]);
  return root;
}
