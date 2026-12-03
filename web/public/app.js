// VAMO Content Studio — PWA (sin dependencias externas)
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const state = { script: null, job: null, poll: null, blobs: {} };

// ---------- API ----------
async function api(path, opts = {}) {
  const r = await fetch(path, {
    method: opts.method || 'GET', credentials: 'same-origin',
    headers: opts.body ? { 'content-type': 'application/json' } : {},
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  let data = {}; try { data = await r.json(); } catch {}
  if (r.status === 401 && !path.startsWith('/api/auth')) { showLogin(); throw new Error(data.error || 'Sesión vencida'); }
  if (!r.ok) throw new Error(data.error || `Error ${r.status}`);
  return data;
}
const say = (id, msg, bad) => { const e = $(id); e.textContent = msg || ''; e.classList.toggle('err', !!bad); };

// ---------- WebAuthn (navegador) ----------
const b64u = {
  toBuf: s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0)).buffer,
  fromBuf: b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
};
function credToJSON(c) {
  const r = c.response, out = { id: c.id, rawId: b64u.fromBuf(c.rawId), type: c.type, clientExtensionResults: c.getClientExtensionResults ? c.getClientExtensionResults() : {}, authenticatorAttachment: c.authenticatorAttachment || undefined, response: { clientDataJSON: b64u.fromBuf(r.clientDataJSON) } };
  if (r.attestationObject) { out.response.attestationObject = b64u.fromBuf(r.attestationObject); out.response.transports = r.getTransports ? r.getTransports() : []; }
  if (r.authenticatorData) { out.response.authenticatorData = b64u.fromBuf(r.authenticatorData); out.response.signature = b64u.fromBuf(r.signature); out.response.userHandle = r.userHandle ? b64u.fromBuf(r.userHandle) : undefined; }
  return out;
}
async function registerPasskey(setupCode, name) {
  const { options: o, challengeId } = await api('/api/auth/register/options', { method: 'POST', body: { setupCode } });
  const pk = { ...o, challenge: b64u.toBuf(o.challenge), user: { ...o.user, id: b64u.toBuf(o.user.id) },
    excludeCredentials: (o.excludeCredentials || []).map(c => ({ ...c, id: b64u.toBuf(c.id) })) };
  const cred = await navigator.credentials.create({ publicKey: pk });
  return api('/api/auth/register/verify', { method: 'POST', body: { challengeId, name, response: credToJSON(cred) } });
}
async function loginPasskey() {
  const { options: o, challengeId } = await api('/api/auth/login/options', { method: 'POST', body: {} });
  const pk = { ...o, challenge: b64u.toBuf(o.challenge), allowCredentials: (o.allowCredentials || []).map(c => ({ ...c, id: b64u.toBuf(c.id) })) };
  const cred = await navigator.credentials.get({ publicKey: pk });
  return api('/api/auth/login/verify', { method: 'POST', body: { challengeId, response: credToJSON(cred) } });
}

// ---------- navegación ----------
function show(view) {
  $$('.view').forEach(v => v.hidden = v.id !== view);
  $$('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.v === view));
  scrollTo(0, 0);
  if (view === 'vVideos') loadVideos(true);
  if (view === 'vPanel') loadPanel();
}
$$('#tabs button').forEach(b => b.onclick = () => show(b.dataset.v));
async function showLogin() {
  $('#tabs').hidden = true; $('#bLogout').hidden = true; show('vLogin');
  try { const s = await api('/api/session'); $('#loginBox').hidden = !s.configured; $('#setupBox').hidden = s.configured; }
  catch { $('#loginBox').hidden = false; }
}
function showApp() { $('#tabs').hidden = false; $('#bLogout').hidden = false; show('vCrear'); resumeJob(); }

$('#bLogin').onclick = async () => {
  say('#sLogin', 'Esperando Face ID…');
  try { await loginPasskey(); say('#sLogin', ''); showApp(); }
  catch (e) { say('#sLogin', e.name === 'NotAllowedError' ? 'Cancelado.' : e.message, true); }
};
$('#bSetup').onclick = async () => {
  const code = $('#setupCode').value.trim();
  if (!code) return say('#sLogin', 'Ingresá el código de configuración.', true);
  say('#sLogin', 'Creando passkey…');
  try { await registerPasskey(code, $('#devName').value.trim()); say('#sLogin', ''); showApp(); }
  catch (e) { say('#sLogin', e.name === 'NotAllowedError' ? 'Cancelado.' : e.message, true); }
};
$('#bLogout').onclick = async () => { await api('/api/auth/logout', { method: 'POST', body: {} }).catch(() => {}); showLogin(); };

// ---------- guion ----------
$('#topic').value = localStorage.getItem('topic') || '';
$('#topic').oninput = () => { try { localStorage.setItem('topic', $('#topic').value); } catch {} };
$('#bIdeas').onclick = async () => {
  const topic = $('#topic').value.trim(); if (topic.length < 3) return say('#s1', 'Escribí una temática.', true);
  say('#s1', 'Pensando ángulos…'); $('#ideas').replaceChildren();
  try {
    const { ideas } = await api('/api/ideas', { method: 'POST', body: { topic } });
    ideas.forEach(i => $('#ideas').append(el('button', { onclick: () => { $('#topic').value = `${i.titulo}. ${i.angulo}`; writeScript(); } }, el('b', { textContent: i.titulo }), el('span', { textContent: `${i.angulo} · ${i.monetizacion}` }))));
    say('#s1', 'Tocá un ángulo para escribir el guion.');
  } catch (e) { say('#s1', e.message, true); }
};
$('#bScript').onclick = () => writeScript();
async function writeScript() {
  const topic = $('#topic').value.trim(); if (topic.length < 3) return say('#s1', 'Escribí una temática.', true);
  $('#bScript').disabled = true; say('#s1', 'Escribiendo guion con IA… (10–30 s)');
  try {
    const { script } = await api('/api/script', { method: 'POST', body: { topic, tone: $('#tone').value, seconds: +$('#secs').value } });
    loadScript(script); say('#s1', '');
  } catch (e) { say('#s1', e.message, true); }
  $('#bScript').disabled = false;
}
function loadScript(s) {
  state.script = s;
  $('#srcNote').textContent = `Guion: ${s.source}. Revisalo antes de generar.`;
  $('#title').value = s.title; $('#desc').value = s.description; $('#tags').value = s.hashtags.join(' ');
  drawScenes(); $('#edit').hidden = false; $('#edit').scrollIntoView({ behavior: 'smooth' });
  try { localStorage.setItem('draft', JSON.stringify(s)); } catch {}
}
function drawScenes() {
  const box = $('#scenes'); box.replaceChildren();
  state.script.scenes.forEach((sc, i) => {
    const h = el('input', { value: sc.headline, placeholder: 'Titular (máx 4 palabras)', oninput: () => sc.headline = h.value });
    const t = el('textarea', { value: sc.text, rows: 3, oninput: () => sc.text = t.value });
    const del = el('button', { className: 'ghost small', textContent: 'Quitar', onclick: () => { state.script.scenes.splice(i, 1); drawScenes(); } });
    h.setAttribute('aria-label', `Titular escena ${i + 1}`); t.setAttribute('aria-label', `Texto escena ${i + 1}`);
    box.append(el('div', { className: 'scene' }, el('label', { textContent: `Escena ${i + 1}` }), h, t, el('div', { className: 'row' }, del)));
  });
}
$('#bAdd').onclick = () => { state.script.scenes.push({ headline: '', mark: '', text: '' }); drawScenes(); };
function currentScript() {
  const s = state.script;
  return { ...s, title: $('#title').value.trim(), description: $('#desc').value.trim(), hashtags: $('#tags').value.split(/\s+/).filter(Boolean), scenes: s.scenes.filter(x => x.text.trim()) };
}

// ---------- render ----------
$('#bRender').onclick = async () => {
  const s = currentScript(); if (!s.scenes.length) return say('#s2', 'El guion no tiene escenas.', true);
  $('#bRender').disabled = true; say('#s2', 'Enviando al motor de render…');
  try {
    const { job } = await api('/api/render', { method: 'POST', body: { script: s } });
    say('#s2', ''); watchJob(job);
  } catch (e) { say('#s2', e.message, true); }
  $('#bRender').disabled = false;
};
function setSteps(status) {
  const order = ['queued', 'rendering', 'done'];
  const idx = order.indexOf(status);
  $$('#steps div').forEach((d, i) => { d.classList.toggle('on', i === idx && status !== 'done'); d.classList.toggle('ok', i < idx || status === 'done'); });
}
function watchJob(job) {
  state.job = job; try { localStorage.setItem('job', job.id); } catch {}
  $('#progress').hidden = false; $('#result').replaceChildren(); setSteps(job.status);
  $('#pMsg').textContent = 'Tarda unos 2 minutos. Podés cerrar la app: el video queda en Videos.';
  $('#progress').scrollIntoView({ behavior: 'smooth' });
  clearInterval(state.poll);
  const started = Date.now();
  state.poll = setInterval(async () => {
    try {
      const { job: j } = await api(`/api/jobs/${job.id}`);
      setSteps(j.status);
      if (j.status === 'done') { clearInterval(state.poll); $('#pMsg').textContent = 'Video listo.'; renderResult(j, $('#result')); try { localStorage.removeItem('job'); } catch {} }
      else if (j.status === 'failed') { clearInterval(state.poll); $('#pMsg').textContent = 'El render falló. Probá generar de nuevo; si se repite, avisá al comité.'; }
      else $('#pMsg').textContent = `Trabajando… ${Math.round((Date.now() - started) / 1000)} s`;
    } catch (e) { $('#pMsg').textContent = e.message; }
  }, 6000);
}
async function resumeJob() {
  let id = null; try { id = localStorage.getItem('job'); } catch {}
  if (!id) return;
  try { const { job } = await api(`/api/jobs/${id}`); if (job.status !== 'done' && job.status !== 'failed') watchJob(job); } catch {}
}

function copyRow(text) {
  const box = el('div', { textContent: text });
  const b = el('button', { className: 'ghost small', textContent: 'Copiar', onclick: async () => { try { await navigator.clipboard.writeText(text); b.textContent = 'Copiado'; } catch { b.textContent = 'Mantené apretado'; } } });
  return el('div', { className: 'copy' }, box, b);
}
function renderResult(j, box) {
  const src = `/api/jobs/${j.id}/video`;
  const v = el('video', { src, controls: true, playsInline: true, preload: 'metadata', poster: `/api/jobs/${j.id}/thumb` });
  const dl = el('a', { href: `${src}?dl=1`, textContent: 'Descargar MP4' });
  const share = el('button', { className: 'ghost', textContent: 'Guardar en Fotos', disabled: true });
  box.replaceChildren(v, el('div', { className: 'actions' }, dl, share),
    el('h3', { textContent: 'Para publicar', style: 'margin-top:14px' }), copyRow(j.title), copyRow(`${j.description}\n\n${(j.hashtags || []).join(' ')}`),
    el('p', { className: 'note', textContent: `${(j.size / 1e6 || 0).toFixed(1)} MB · 1080×1920 · nada se publica solo.` }));
  if (navigator.canShare) {
    fetch(src).then(r => r.blob()).then(blob => {
      const file = new File([blob], `${j.title.slice(0, 40)}.mp4`, { type: 'video/mp4' });
      if (!navigator.canShare({ files: [file] })) { share.hidden = true; return; }
      share.disabled = false;
      share.onclick = () => navigator.share({ files: [file], title: j.title }).catch(() => {});
    }).catch(() => { share.hidden = true; });
  } else share.hidden = true;
}

// ---------- videos ----------
$('#bReload').onclick = () => loadVideos(true);
const STATUS = { queued: 'En cola', rendering: 'Generando', done: 'Listo', failed: 'Falló' };
async function loadVideos(refresh) {
  const box = $('#list');
  try {
    const { jobs } = await api(`/api/jobs${refresh ? '?refresh=1' : ''}`);
    state.jobs = jobs;
    if (!jobs.length) return box.replaceChildren(el('p', { className: 'muted', textContent: 'Todavía no generaste videos. Empezá en Crear.' }));
    box.replaceChildren(...jobs.map(j => {
      const img = j.status === 'done' ? el('img', { src: `/api/jobs/${j.id}/thumb`, alt: '', loading: 'lazy' }) : el('div', { className: 'ph' });
      const info = el('div', {}, el('span', { className: `pill ${j.status}`, textContent: STATUS[j.status] || j.status }),
        el('h3', { textContent: j.title, style: 'margin:6px 0 4px' }),
        el('p', { className: 'muted', textContent: new Date(j.created).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' }) }));
      const card = el('div', { className: 'card' }, el('div', { className: 'vid' }, img, info));
      if (j.status === 'done') {
        const more = el('div');
        info.append(el('div', { className: 'actions' },
          el('button', { className: 'ghost', textContent: 'Ver', onclick: () => renderResult(j, more) }),
          el('a', { href: `/api/jobs/${j.id}/video?dl=1`, textContent: 'Descargar' })));
        const views = el('input', { type: 'number', inputMode: 'numeric', min: 0, value: j.views || 0 });
        const income = el('input', { type: 'number', inputMode: 'decimal', min: 0, step: '0.01', value: j.income || 0 });
        const link = el('input', { type: 'url', placeholder: 'https://… (link publicado)', value: j.published || '' });
        const save = () => api(`/api/jobs/${j.id}`, { method: 'PATCH', body: { views: views.value, income: income.value, published: link.value } }).catch(() => {});
        [views, income, link].forEach(i => i.onchange = save);
        card.append(more, el('div', { className: 'row' }, el('div', {}, el('label', { textContent: 'Vistas' }), views), el('div', {}, el('label', { textContent: 'Ingresos USD' }), income)), el('label', { textContent: 'Publicado en' }), link);
      }
      return card;
    }));
  } catch (e) { box.replaceChildren(el('p', { className: 'status err', textContent: e.message })); }
}

// ---------- panel ----------
async function loadPanel() {
  let jobs = state.jobs; if (!jobs) { try { jobs = (await api('/api/jobs')).jobs; } catch { jobs = []; } }
  const done = jobs.filter(j => j.status === 'done');
  const k = [['Videos generados', done.length], ['Publicados', jobs.filter(j => j.published).length],
    ['Vistas', jobs.reduce((a, j) => a + (+j.views || 0), 0).toLocaleString('es-AR')], ['Ingresos', 'USD ' + jobs.reduce((a, j) => a + (+j.income || 0), 0).toFixed(2)]];
  $('#kpis').replaceChildren(...k.map(([a, b]) => el('div', { className: 'kpi' }, el('span', { className: 'muted', textContent: a }), el('b', { textContent: String(b) }))));
  try {
    const { devices } = await api('/api/devices');
    $('#devices').replaceChildren(...devices.map(d => el('div', { textContent: `${d.name} · alta ${new Date(d.created).toLocaleDateString('es-AR')}` })));
  } catch {}
}
$('#bAddDevice').onclick = async () => {
  const ua = navigator.userAgent;
  const name = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'PC Windows' : 'Otro dispositivo';
  try { await registerPasskey('', name); loadPanel(); }
  catch (e) { $('#devices').append(el('p', { className: 'status err', textContent: e.name === 'NotAllowedError' ? 'Cancelado.' : e.message })); }
};

// ---------- arranque ----------
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
(async () => {
  try {
    const s = await api('/api/session');
    if (s.authed) showApp(); else showLogin();
    const d = localStorage.getItem('draft'); if (d && s.authed) { const sc = JSON.parse(d); if (sc && sc.scenes) { state.script = sc; $('#title').value = sc.title; $('#desc').value = sc.description; $('#tags').value = (sc.hashtags || []).join(' '); $('#srcNote').textContent = 'Borrador guardado en este dispositivo.'; drawScenes(); $('#edit').hidden = false; } }
  } catch { showLogin(); }
})();
