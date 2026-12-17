// Nuestro Bolsillo: mensajero de avisos. Lo ejecuta GitHub Actions cada ~10 minutos.
import webpush from 'web-push';
import { fileURLToPath } from 'node:url';

const PROJECT = 'nuestro-bomsillo';
const API_KEY = 'AIzaSyDuEyA9UasvArZBFyTmnqdZ-1GbMSRM7qU';
const VAPID_PUBLIC = 'BCYtDpxSO9G9vV-2iy9Ggi01vzQKeno4UXfxNeA3aPDl_wm9t14zcJeYXkQU0y9Z1HLezh8DtfxGHRRLd5XEjWY';
const BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;
const DAY = 864e5;

const money = (n) => { const v = Math.round(Number(n) || 0); return (v < 0 ? '-$' : '$') + Math.abs(v).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.'); };
const dec = (v) => {
  if (v == null) return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('timestampValue' in v) return Date.parse(v.timestampValue);
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(dec);
  if ('mapValue' in v) return decMap(v.mapValue.fields || {});
  return null;
};
const decMap = (f) => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, dec(v)]));
const bogota = (d) => Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(d).map((p) => [p.type, p.value]));
const dayOf = (ms) => { const x = bogota(new Date(ms)); return `${x.year}-${x.month}-${x.day}`; };
const dUTC = (s) => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };

function occs(b, y, m) {
  const d1 = Math.min(Math.max(Number(b.dueDay) || 1, 1), b.freq === 'quincenal' ? 15 : 31);
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return (b.freq === 'quincenal' ? [d1, d1 + 15] : [d1]).map((d) => Date.UTC(y, m, Math.min(d, last)));
}
function firstOcc(b, from, inclusive) {
  const f = new Date(from);
  for (let i = 0; i < 30; i++) {
    const dt = new Date(Date.UTC(f.getUTCFullYear(), f.getUTCMonth() + i, 1));
    for (const o of occs(b, dt.getUTCFullYear(), dt.getUTCMonth())) if (inclusive ? o >= from : o > from) return o;
  }
  return from;
}
const dueOf = (b) => (b.paidUntil ? firstOcc(b, dUTC(b.paidUntil), false) : firstOcc(b, dUTC(dayOf(b.createdAt || Date.now())), true));

export async function run(o = {}) {
  const env = o.env || process.env, F = o.fetch || fetch, log = o.log || console.log;
  const code = (env.COUPLE_CODE || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  if (code.length < 12) throw new Error('Falta el secreto COUPLE_CODE (el código de pareja de la app).');
  const root = `${BASE}/couples/${code}`;
  const q = (u) => `${u}${u.includes('?') ? '&' : '?'}key=${API_KEY}`;
  async function list(col) {
    const out = []; let tok = '';
    do {
      const r = await F(q(`${root}/${col}?pageSize=300${tok ? '&pageToken=' + tok : ''}`));
      if (r.status === 404) return out;
      if (!r.ok) throw new Error(`Firestore (${col}): ${r.status} ${(await r.text()).slice(0, 160)}`);
      const j = await r.json();
      (j.documents || []).forEach((d) => out.push({ id: d.name.split('/').pop(), ...decMap(d.fields || {}) }));
      tok = j.nextPageToken || '';
    } while (tok);
    return out;
  }
  async function getDoc(path) {
    const r = await F(q(`${root}/${path}`));
    if (r.status === 404) return {};
    if (!r.ok) throw new Error(`Firestore (${path}): ${r.status}`);
    return decMap((await r.json()).fields || {});
  }
  async function patch(path, obj) {
    const fields = {};
    for (const [k, v] of Object.entries(obj)) fields[k] = typeof v === 'number' ? { integerValue: String(Math.round(v)) } : { stringValue: String(v) };
    const mask = Object.keys(obj).map((k) => `updateMask.fieldPaths=${k}`).join('&');
    const r = await F(q(`${root}/${path}?${mask}`), { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fields }) });
    if (!r.ok) throw new Error(`No pude guardar el estado: ${r.status}`);
  }
  const delDevice = (id) => F(q(`${root}/devices/${id}`), { method: 'DELETE' }).catch(() => {});

  let send = o.send;
  if (!send) {
    if (!env.VAPID_PRIVATE) throw new Error('Falta el secreto VAPID_PRIVATE.');
    webpush.setVapidDetails('mailto:avisos@nuestro-bolsillo.app', VAPID_PUBLIC, env.VAPID_PRIVATE.trim());
    send = (sub, payload) => webpush.sendNotification(sub, JSON.stringify(payload), { TTL: 86400 });
  }
  async function push(dev, payload) {
    try { await send({ endpoint: dev.endpoint, keys: dev.keys }, payload); log(`enviado a ${dev.me}: ${payload.title}`); }
    catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) { await delDevice(dev.id); log(`dispositivo ${dev.me} ya no existe, se quitó`); }
      else log(`error enviando a ${dev.me}: ${e.statusCode || e.message}`);
    }
  }

  const now = o.now || new Date(), P = bogota(now), today = `${P.year}-${P.month}-${P.day}`, hour = Number(P.hour);
  const [devices, bills, incomes, expenses, pending, settings, state] = await Promise.all([
    list('devices'), list('bills'), list('incomes'), list('expenses'), list('pending'), getDoc('meta/settings'), getDoc('meta/notify')]);
  const names = { c: 'Cristian', j: 'Jessica', ...(settings.names || {}) };
  const devs = devices.filter((d) => d.endpoint && d.keys);
  log(`hora Bogotá ${today} ${hour}h · dispositivos ${devs.length} · pagos ${bills.length}`);

  if (env.PRUEBA === 'true') {
    for (const d of devs) await push(d, { title: 'Prueba de avisos', body: `Hola ${names[d.me] || ''}, los avisos de Nuestro Bolsillo funcionan.`, tag: 'prueba', url: './' });
    return;
  }
  if (!devs.length) { log('Nadie ha activado avisos todavía.'); return; }

  const upd = {};

  // 1) Movimientos nuevos de la pareja
  const all = [...incomes.map((x) => ({ k: 'i', ...x })), ...expenses.map((x) => ({ k: 'e', ...x }))];
  const maxTs = all.reduce((m, x) => Math.max(m, x.createdAt || 0), 0);
  if (state.lastMoveTs == null) upd.lastMoveTs = maxTs || now.getTime();
  else {
    const fresh = all.filter((x) => (x.createdAt || 0) > state.lastMoveTs).sort((a, b) => a.createdAt - b.createdAt);
    let sent = 0;
    for (const x of fresh) {
      const actor = x.k === 'i' ? x.person : x.by;
      if (!actor || sent >= 4) continue;
      let title, body;
      if (x.k === 'i') { title = `${names[actor]} registró un ingreso`; body = `+${money(x.amount)} · ${x.method || ''}`; }
      else if (x.category === 'Pagos fijos') { title = `${names[actor]} marcó un pago`; body = `${x.note || 'Pago fijo'} · ${money(x.amount)}`; }
      else { title = `${names[actor]} anotó un gasto`; body = `-${money(x.amount)} · ${x.note || x.category || ''}`; }
      for (const d of devs.filter((d) => d.me !== actor)) await push(d, { title, body, tag: `mov-${x.id}`, url: './' });
      sent++;
    }
    if (fresh.length) upd.lastMoveTs = Math.max(...fresh.map((x) => x.createdAt));
  }

  // 2) Recordatorios de pagos (mañana 8:00 y tarde 18:00, hora de Colombia)
  let slot = null;
  if (hour >= 18) {
    if (state.lastMorning !== today && state.lastEvening !== today) { slot = 'morning'; upd.lastMorning = today; upd.lastEvening = today; }
    else if (state.lastEvening !== today) { slot = 'evening'; upd.lastEvening = today; }
  } else if (hour >= 8 && state.lastMorning !== today) { slot = 'morning'; upd.lastMorning = today; }

  if (slot) {
    const t0 = dUTC(today);
    const items = bills.map((b) => ({ b, n: Math.round((dueOf(b) - t0) / DAY) }));
    for (const d of devs) {
      const me = d.me;
      const mine = (b) => b.owner === 'a' || !b.owner || b.owner === me;
      const both = (b) => b.owner === 'a' || !b.owner;
      const who = (b) => (both(b) ? 'Los dos' : names[b.owner]);
      const late = items.filter((x) => x.n < 0).sort((a, b) => a.n - b.n);
      const hoy = items.filter((x) => x.n === 0);
      const man = slot === 'morning' ? items.filter((x) => x.n === 1) : [];
      const lines = [];
      for (const { b, n } of late) {
        const k = -n, dias = k === 1 ? 'día' : 'días', ico = k >= 7 ? '🚨' : '⚠️';
        lines.push(mine(b) ? `${ico} ${both(b) ? 'Llevan' : 'Llevas'} ${k} ${dias} de retraso con ${b.name} (${money(b.amount)})` : `${ico} ${who(b)} lleva ${k} ${dias} de retraso con ${b.name}`);
      }
      for (const { b } of hoy) lines.push(mine(b) ? `Hoy ${both(b) ? 'tienen' : 'tienes'} que pagar ${b.name} (${money(b.amount)})` : `Hoy ${who(b)} tiene que pagar ${b.name} (${money(b.amount)})`);
      for (const { b } of man) lines.push(mine(b) ? `Mañana vence ${b.name} (${money(b.amount)})` : `Mañana ${who(b)} debe pagar ${b.name}`);
      const porApartar = pending.filter((p) => !p.done && p.by === me).reduce((s, p) => s + (Number(p.amount) || 0), 0);
      if (porApartar > 0) lines.push(`Tienes ${money(porApartar)} por apartar`);
      if (!lines.length) continue;
      const title = late.length ? '⚠️ Pagos atrasados' : hoy.length ? 'Hoy toca pagar' : man.length ? 'Pago de mañana' : 'Falta apartar plata';
      await push(d, { title, body: lines.slice(0, 5).join('\n'), tag: `${slot}-${today}`, url: './' });
    }
  }

  if (Object.keys(upd).length) await patch('meta/notify', upd);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  run().catch((e) => { console.error('ERROR:', e.message); process.exit(1); });
}
