/**
 * VAMO Content Studio — Cloudflare Worker.
 * Sirve la PWA (assets estáticos) y la API en el mismo origen.
 *
 * Seguridad:
 *  - Acceso solo con passkey (Face ID / Touch ID). Sin contraseñas.
 *  - El primer passkey se registra con un código de configuración (secreto SETUP_CODE),
 *    con límite de intentos. Después, solo un usuario autenticado puede sumar dispositivos.
 *  - Sesión en cookie HttpOnly + Secure + SameSite=Strict firmada con HMAC (clave en KV).
 *  - Los POST exigen Origin igual al propio sitio (anti-CSRF).
 *  - El token de GitHub (GH_TOKEN) vive solo como secreto del Worker. Nunca llega al navegador.
 */
import {
  generateRegistrationOptions, verifyRegistrationResponse,
  generateAuthenticationOptions, verifyAuthenticationResponse,
} from '@simplewebauthn/server';

const SESSION_DAYS = 30;
const AI_MODELS = [
  '@cf/google/gemma-4-26b-a4b-it',
  '@cf/zai-org/glm-4.7-flash',
  '@cf/meta/llama-3.1-8b-instruct-fast',
];
const MAX_JOBS = 100;
const MOCK_AI = '```json\n{"title":"Prueba local","ideas":[{"titulo":"Idea","angulo":"x","monetizacion":"y"}],"scenes":[{"headline":"Uno","text":"Primera escena de prueba."},{"headline":"Dos","text":"Segunda escena."}],"description":"desc","hashtags":["prueba","#local"]}\n```';

// ---------- utilidades ----------
const enc = new TextEncoder();
const b64u = {
  enc(bytes) { let s = ''; for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); },
  dec(str) { const s = atob(str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4)); return Uint8Array.from(s, c => c.charCodeAt(0)); },
};
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
});
const err = (status, message) => json({ error: message }, status);
const rand = (n = 16) => b64u.enc(crypto.getRandomValues(new Uint8Array(n)));

async function timingSafeEqual(a, b) {
  const ka = await crypto.subtle.digest('SHA-256', enc.encode(String(a)));
  const kb = await crypto.subtle.digest('SHA-256', enc.encode(String(b)));
  const x = new Uint8Array(ka), y = new Uint8Array(kb);
  let d = 0; for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}

function rp(req) {
  const url = new URL(req.url);
  return { id: url.hostname, origin: url.origin };
}

// ---------- sesión ----------
async function sessionKey(env) {
  let k = await env.KV.get('cfg:sessionKey');
  if (!k) { k = rand(32); await env.KV.put('cfg:sessionKey', k); }
  return crypto.subtle.importKey('raw', b64u.dec(k), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}
async function makeSession(env) {
  const payload = b64u.enc(enc.encode(JSON.stringify({ exp: Date.now() + SESSION_DAYS * 864e5, sid: rand(8) })));
  const sig = await crypto.subtle.sign('HMAC', await sessionKey(env), enc.encode(payload));
  return `${payload}.${b64u.enc(sig)}`;
}
async function readSession(req, env) {
  const m = (req.headers.get('cookie') || '').match(/(?:^|;\s*)vs=([^;]+)/);
  if (!m) return null;
  const [payload, sig] = m[1].split('.');
  if (!payload || !sig) return null;
  try {
    const ok = await crypto.subtle.verify('HMAC', await sessionKey(env), b64u.dec(sig), enc.encode(payload));
    if (!ok) return null;
    const data = JSON.parse(new TextDecoder().decode(b64u.dec(payload)));
    return data.exp > Date.now() ? data : null;
  } catch { return null; }
}
const cookie = (v, maxAge) => `vs=${v}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;

async function isAuthed(req, env) {
  const ci = req.headers.get('x-ci-key');
  if (ci && env.CI_KEY && env.CI_KEY.length >= 32 && await timingSafeEqual(ci, env.CI_KEY)) return true;
  return !!(await readSession(req, env));
}

// ---------- passkeys ----------
async function listCreds(env) {
  return (await env.KV.get('creds', 'json')) || [];
}
async function saveCreds(env, creds) { await env.KV.put('creds', JSON.stringify(creds)); }

async function putChallenge(env, purpose, challenge) {
  const id = rand(12);
  await env.KV.put(`chal:${id}`, JSON.stringify({ purpose, challenge }), { expirationTtl: 300 });
  return id;
}
async function takeChallenge(env, id, purpose) {
  if (!id || !/^[\w-]{10,40}$/.test(id)) return null;
  const v = await env.KV.get(`chal:${id}`, 'json');
  if (!v || v.purpose !== purpose) return null;
  await env.KV.delete(`chal:${id}`);
  return v.challenge;
}

async function setupAttemptsOk(req, env) {
  const ip = req.headers.get('cf-connecting-ip') || 'x';
  const key = `rl:setup:${ip}`;
  const n = parseInt(await env.KV.get(key) || '0', 10);
  if (n >= 5) return false;
  await env.KV.put(key, String(n + 1), { expirationTtl: 3600 });
  return true;
}

async function registerOptions(req, env, body) {
  const creds = await listCreds(env);
  const authed = await isAuthed(req, env);
  if (!authed) {
    if (creds.length > 0) return err(403, 'Ya hay un acceso configurado. Entrá con tu passkey para sumar otro dispositivo.');
    if (!env.SETUP_CODE) return err(503, 'Falta configurar el código de alta en el servidor.');
    if (!(await setupAttemptsOk(req, env))) return err(429, 'Demasiados intentos. Probá en una hora.');
    if (!(await timingSafeEqual(String(body.setupCode || '').trim(), env.SETUP_CODE.trim()))) return err(401, 'Código de configuración incorrecto.');
  }
  const { id: rpID } = rp(req);
  const options = await generateRegistrationOptions({
    rpName: 'VAMO Content Studio', rpID, userName: 'juan', userDisplayName: 'Juan',
    userID: enc.encode('vamo-owner'),
    attestationType: 'none',
    excludeCredentials: creds.map(c => ({ id: c.id, transports: c.transports })),
    authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' },
  });
  const challengeId = await putChallenge(env, 'reg', options.challenge);
  return json({ options, challengeId });
}

async function registerVerify(req, env, body) {
  const creds = await listCreds(env);
  const authed = await isAuthed(req, env);
  const challenge = await takeChallenge(env, body.challengeId, 'reg');
  if (!challenge) return err(400, 'El desafío venció. Probá de nuevo.');
  // Sin sesión, solo se permite el primer registro (el código ya se validó en options).
  if (!authed && creds.length > 0) return err(403, 'Registro cerrado.');
  const { id: rpID, origin } = rp(req);
  let v;
  try {
    v = await verifyRegistrationResponse({ response: body.response, expectedChallenge: challenge, expectedOrigin: origin, expectedRPID: rpID });
  } catch (e) { return err(400, 'No se pudo verificar el passkey: ' + e.message); }
  if (!v.verified) return err(400, 'Passkey no verificado.');
  const c = v.registrationInfo.credential;
  creds.push({ id: c.id, publicKey: b64u.enc(c.publicKey), counter: c.counter, transports: c.transports || [],
    name: String(body.name || 'Dispositivo').slice(0, 40), created: new Date().toISOString() });
  await saveCreds(env, creds);
  return json({ ok: true }, 200, { 'set-cookie': cookie(await makeSession(env), SESSION_DAYS * 86400) });
}

async function loginOptions(req, env) {
  const { id: rpID } = rp(req);
  const options = await generateAuthenticationOptions({ rpID, userVerification: 'preferred', allowCredentials: [] });
  const challengeId = await putChallenge(env, 'auth', options.challenge);
  return json({ options, challengeId });
}

async function loginVerify(req, env, body) {
  const challenge = await takeChallenge(env, body.challengeId, 'auth');
  if (!challenge) return err(400, 'El desafío venció. Probá de nuevo.');
  const creds = await listCreds(env);
  const cred = creds.find(c => c.id === body.response?.id);
  if (!cred) return err(401, 'Passkey desconocido.');
  const { id: rpID, origin } = rp(req);
  let v;
  try {
    v = await verifyAuthenticationResponse({
      response: body.response, expectedChallenge: challenge, expectedOrigin: origin, expectedRPID: rpID,
      credential: { id: cred.id, publicKey: b64u.dec(cred.publicKey), counter: cred.counter, transports: cred.transports },
    });
  } catch (e) { return err(401, 'No se pudo verificar: ' + e.message); }
  if (!v.verified) return err(401, 'Acceso denegado.');
  cred.counter = v.authenticationInfo.newCounter;
  cred.lastUsed = new Date().toISOString();
  await saveCreds(env, creds);
  return json({ ok: true }, 200, { 'set-cookie': cookie(await makeSession(env), SESSION_DAYS * 86400) });
}

// ---------- guion con Workers AI ----------
function extractJSON(text) {
  if (typeof text !== 'string') return text;
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const raw = fence ? fence[1] : text;
  const a = raw.indexOf('{'), b = raw.lastIndexOf('}');
  if (a < 0 || b < a) throw new Error('La IA no devolvió JSON');
  return JSON.parse(raw.slice(a, b + 1));
}
function aiText(out) {
  if (!out) return '';
  if (typeof out.response === 'string') return out.response;
  if (out.response && typeof out.response === 'object') return out.response;
  const c = out.choices?.[0]?.message?.content;
  if (Array.isArray(c)) return c.map(x => x.text || '').join('');
  if (c) return c;
  if (typeof out.output_text === 'string') return out.output_text;
  return typeof out === 'string' ? out : JSON.stringify(out);
}
async function askAI(env, system, user, maxTokens = 1400, accept = d => d) {
  if (env.AI_MOCK === '1') return { data: accept(extractJSON(MOCK_AI)), model: 'mock' }; // solo en pruebas locales
  if (!env.AI) throw new Error('Workers AI no está vinculado');
  const fails = [];
  for (const model of AI_MODELS) {
    let raw = '';
    try {
      const out = await env.AI.run(model, {
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
        max_tokens: maxTokens, temperature: 0.7,
      });
      raw = aiText(out);
      return { data: accept(extractJSON(raw)), model };
    } catch (e) {
      const snip = (typeof raw === 'string' ? raw : JSON.stringify(raw)).slice(0, 160).replace(/\s+/g, ' ');
      fails.push(`${model.split('/').pop()}: ${e.message}${snip ? ' [' + snip + ']' : ''}`);
    }
  }
  throw new Error('La IA no devolvió un guion usable. ' + fails.join(' | '));
}

const clean = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
export function validateScript(d) {
  if (!d || typeof d !== 'object') throw new Error('Guion inválido');
  if (d.script && typeof d.script === 'object') d = { ...d.script, ...d };
  const list = [d.scenes, d.escenas, d.Scenes, d.script?.scenes].find(Array.isArray) || [];
  const scenes = list.slice(0, 10).map(s => typeof s === 'string' ? { text: s } : (s || {})).map(s => ({
    headline: clean(s.headline ?? s.titular ?? s.title ?? s.titulo, 60),
    mark: clean(s.mark ?? s.marca, 6),
    text: clean(s.text ?? s.texto ?? s.narration ?? s.narracion ?? s['narración'] ?? s.voiceover ?? s.voz ?? s.script, 400),
  })).filter(s => s.text);
  const title = clean(d.title || d.titulo || d['título'] || d.topic, 100);
  if (!title) throw new Error('Falta el título');
  if (!scenes.length) throw new Error('El guion no tiene escenas');
  let tags = Array.isArray(d.hashtags) ? d.hashtags : String(d.hashtags || '').split(/\s+/);
  tags = tags.map(t => '#' + String(t).replace(/^#+/, '').replace(/[^\p{L}\p{N}_]/gu, '')).filter(t => t.length > 1).slice(0, 15);
  return {
    topic: clean(d.topic || title, 200), title, description: String(d.description || '').trim().slice(0, 2000),
    hashtags: tags, scenes, voice: 'em_alex', speed: 1.05, source: clean(d.source || 'manual', 80),
  };
}

const SYS = 'Sos guionista de videos cortos verticales (Reels, TikTok, YouTube Shorts) para público argentino. Escribís en español rioplatense con voseo, claro y concreto. No inventás estadísticas, estudios ni citas. Respondés SOLO con JSON válido, sin texto extra.';

async function genScript(env, body) {
  const topic = clean(body.topic, 200);
  if (topic.length < 3) throw new Error('Escribí una temática');
  const secs = [30, 45, 60].includes(+body.seconds) ? +body.seconds : 45;
  const n = secs <= 30 ? 4 : secs <= 45 ? 5 : 6;
  const tone = clean(body.tone || 'cercano y práctico', 40);
  const user = `Tema: "${topic}". Tono: ${tone}. Duración: ~${secs} segundos (unas ${Math.round(secs * 2.4)} palabras narradas en total).
Escribí ${n} escenas: la primera es un gancho fuerte; la última, un cierre que invite a guardar o seguir.
Formato exacto:
{"title":"título atractivo, máx 70 caracteres","scenes":[{"headline":"máx 4 palabras","mark":"número o palabra corta opcional","text":"1 a 3 oraciones narradas"}],"description":"2 o 3 oraciones para la publicación","hashtags":["#...", "... 5 a 8 hashtags"]}
Sin emojis.`;
  const { data, model } = await askAI(env, SYS, user, 2500, d => validateScript({ ...d, topic }));
  return { ...data, source: `Workers AI (${model.split('/').pop()})` };
}

async function genIdeas(env, body) {
  const topic = clean(body.topic, 200);
  if (topic.length < 3) throw new Error('Escribí una temática');
  const { data, model } = await askAI(env, SYS,
    `Tema: "${topic}". Proponé 5 ángulos distintos para videos cortos. Formato: {"ideas":[{"titulo":"...","angulo":"qué lo hace distinto","monetizacion":"cómo podría monetizarse"}]}`, 900,
    d => { if (!Array.isArray(d.ideas) || !d.ideas.length) throw new Error('sin ideas'); return d; });
  const ideas = (data.ideas || []).slice(0, 6).map(i => ({ titulo: clean(i.titulo, 100), angulo: clean(i.angulo, 200), monetizacion: clean(i.monetizacion, 160) })).filter(i => i.titulo);
  return { ideas, model };
}

// ---------- GitHub (motor de render) ----------
function gh(env, path, init = {}) {
  return fetch(`${env.GH_API || 'https://api.github.com'}/repos/${env.GH_REPO}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${env.GH_TOKEN}`, accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28', 'user-agent': 'vamo-content-studio', ...(init.headers || {}),
    },
  });
}
async function getJobs(env) { return (await env.KV.get('jobs', 'json')) || []; }
async function putJobs(env, jobs) { await env.KV.put('jobs', JSON.stringify(jobs.slice(0, MAX_JOBS))); }

async function startRender(env, body) {
  if (!env.GH_TOKEN) throw new Error('Falta el token del motor de render en el servidor');
  const script = validateScript(body.script);
  const id = new Date().toISOString().replace(/\D/g, '').slice(0, 14) + '-' + rand(3).toLowerCase().replace(/[^a-z0-9]/g, 'x');
  const r = await gh(env, '/actions/workflows/render.yml/dispatches', {
    method: 'POST', body: JSON.stringify({ ref: env.GH_REF || 'main', inputs: { job: id, script_json: JSON.stringify(script) } }),
  });
  if (r.status !== 204 && r.status !== 200) throw new Error(`GitHub rechazó el render (${r.status}): ${(await r.text()).slice(0, 200)}`);
  const job = { id, title: script.title, topic: script.topic, status: 'queued', created: new Date().toISOString(),
    description: script.description, hashtags: script.hashtags, source: script.source, views: 0, income: 0, published: '' };
  const jobs = await getJobs(env); jobs.unshift(job); await putJobs(env, jobs);
  return job;
}

async function refreshJob(env, job) {
  if (job.status === 'done' || job.status === 'failed') return false;
  const rel = await gh(env, `/releases/tags/job-${job.id}`);
  if (rel.status === 200) {
    const data = await rel.json();
    const find = n => data.assets.find(a => a.name === n);
    const v = find('video.mp4');
    if (v) {
      job.status = 'done'; job.video = v.browser_download_url; job.size = v.size;
      job.thumb = find('portada.jpg')?.browser_download_url || '';
      job.srt = find('subtitulos.srt')?.browser_download_url || '';
      job.done = new Date().toISOString();
      return true;
    }
  }
  const runs = await gh(env, `/actions/workflows/render.yml/runs?event=workflow_dispatch&per_page=30`);
  if (runs.ok) {
    const run = (await runs.json()).workflow_runs.find(x => x.display_title === `job ${job.id}`);
    if (run) {
      const st = run.status === 'completed' ? (run.conclusion === 'success' ? job.status : 'failed') : (run.status === 'in_progress' ? 'rendering' : 'queued');
      if (st !== job.status) { job.status = st; job.run = run.html_url; return true; }
    } else if (Date.now() - Date.parse(job.created) > 15 * 60e3) { job.status = 'failed'; job.error = 'No arrancó el render'; return true; }
  }
  return false;
}

async function listJobs(env, refresh) {
  const jobs = await getJobs(env);
  if (refresh) {
    let changed = false;
    for (const j of jobs.filter(x => x.status !== 'done' && x.status !== 'failed').slice(0, 5)) changed = (await refreshJob(env, j)) || changed;
    if (changed) await putJobs(env, jobs);
  }
  return jobs;
}

async function streamAsset(req, env, url, filename, download) {
  if (!url || !(url.startsWith('https://github.com/') || (env.GH_API && url.startsWith(env.GH_API)))) return err(404, 'No disponible');
  const h = {};
  const range = req.headers.get('range'); if (range) h.range = range;
  const up = await fetch(url, { headers: h, redirect: 'follow' });
  if (!up.ok && up.status !== 206) return err(502, 'No se pudo leer el archivo');
  const out = new Headers();
  for (const k of ['content-length', 'content-range', 'etag', 'last-modified']) { const v = up.headers.get(k); if (v) out.set(k, v); }
  out.set('accept-ranges', 'bytes');
  out.set('content-type', filename.endsWith('.mp4') ? 'video/mp4' : filename.endsWith('.jpg') ? 'image/jpeg' : 'text/plain; charset=utf-8');
  out.set('cache-control', 'private, max-age=86400');
  if (download) out.set('content-disposition', `attachment; filename="${filename}"`);
  return new Response(up.body, { status: up.status, headers: out });
}

// ---------- router ----------
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const p = url.pathname;
    if (!p.startsWith('/api/')) return env.ASSETS.fetch(req);

    // Anti-CSRF: todo lo que no es GET debe venir del propio origen.
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const origin = req.headers.get('origin');
      if (!req.headers.get('x-ci-key') && origin !== url.origin) return err(403, 'Origen no permitido');
    }
    let body = {};
    if (req.method === 'POST' || req.method === 'PATCH') {
      try { body = await req.json(); } catch { body = {}; }
    }

    try {
      if (p === '/api/health') {
        const out = { ok: true, app: 'vamo-content-studio', version: env.VERSION || 'dev' };
        if (url.searchParams.get('deep') && await isAuthed(req, env)) {
          out.kv = !!env.KV; out.ai = !!env.AI; out.ghToken = !!env.GH_TOKEN; out.setupCode = !!env.SETUP_CODE;
          if (env.GH_TOKEN) { const r = await gh(env, '/actions/workflows/render.yml'); out.ghWorkflow = r.status; }
          out.passkeys = (await listCreds(env)).length;
        }
        return json(out);
      }
      if (p === '/api/session') {
        const creds = await listCreds(env);
        return json({ authed: await isAuthed(req, env), configured: creds.length > 0 });
      }
      if (p === '/api/auth/register/options' && req.method === 'POST') return await registerOptions(req, env, body);
      if (p === '/api/auth/register/verify' && req.method === 'POST') return await registerVerify(req, env, body);
      if (p === '/api/auth/login/options' && req.method === 'POST') return await loginOptions(req, env);
      if (p === '/api/auth/login/verify' && req.method === 'POST') return await loginVerify(req, env, body);
      if (p === '/api/auth/logout' && req.method === 'POST') return json({ ok: true }, 200, { 'set-cookie': cookie('', 0) });

      // --- todo lo demás requiere sesión ---
      if (!(await isAuthed(req, env))) return err(401, 'Iniciá sesión');

      if (p === '/api/ideas' && req.method === 'POST') return json(await genIdeas(env, body));
      if (p === '/api/script' && req.method === 'POST') return json({ script: await genScript(env, body) });
      if (p === '/api/render' && req.method === 'POST') return json({ job: await startRender(env, body) });
      if (p === '/api/jobs' && req.method === 'GET') return json({ jobs: await listJobs(env, url.searchParams.get('refresh') === '1') });
      if (p === '/api/devices' && req.method === 'GET') return json({ devices: (await listCreds(env)).map(c => ({ name: c.name, created: c.created, lastUsed: c.lastUsed })) });

      const m = p.match(/^\/api\/jobs\/([\w-]{8,40})(\/(video|thumb|srt))?$/);
      if (m) {
        const jobs = await getJobs(env);
        const job = jobs.find(j => j.id === m[1]);
        if (!job) return err(404, 'No existe');
        if (!m[3] && req.method === 'GET') { if (await refreshJob(env, job)) await putJobs(env, jobs); return json({ job }); }
        if (!m[3] && req.method === 'PATCH') {
          if (body.views !== undefined) job.views = Math.max(0, Math.floor(+body.views || 0));
          if (body.income !== undefined) job.income = Math.max(0, Math.round((+body.income || 0) * 100) / 100);
          if (body.published !== undefined) job.published = String(body.published).startsWith('https://') ? String(body.published).slice(0, 300) : '';
          await putJobs(env, jobs); return json({ job });
        }
        if (!m[3] && req.method === 'DELETE') { await putJobs(env, jobs.filter(j => j.id !== job.id)); return json({ ok: true }); }
        // KV puede devolver una copia vieja por unos segundos: si falta el archivo, se consulta GitHub.
        if (job.status !== 'done' && await refreshJob(env, job)) await putJobs(env, jobs);
        const dl = url.searchParams.get('dl') === '1';
        const slug = job.title.normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-').toLowerCase().slice(0, 50) || 'video';
        if (m[3] === 'video') return streamAsset(req, env, job.video, `${slug}.mp4`, dl);
        if (m[3] === 'thumb') return streamAsset(req, env, job.thumb, `${slug}.jpg`, dl);
        if (m[3] === 'srt') return streamAsset(req, env, job.srt, `${slug}.srt`, true);
      }
      return err(404, 'Ruta desconocida');
    } catch (e) {
      return err(500, e.message || 'Error');
    }
  },
};
