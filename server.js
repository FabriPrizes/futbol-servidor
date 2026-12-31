const http = require('http');
const { WebSocketServer } = require('ws');
const web = http.createServer((q, r) => r.end('Servidor Potrero activo'));
const wss = new WebSocketServer({ server: web, maxPayload: 64 * 1024 });
const REPO = 'FabriPrizes/potrero-actualizaciones';
let minima = '0';
const vieja = v => minima.localeCompare(v, undefined, { numeric: true }) > 0;
async function revisarVersion() {
  try {
    const r = await (await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { 'User-Agent': 'potrero' } })).json();
    if (!r.assets?.some(a => a.name === 'latest.yml')) return;
    minima = r.tag_name.replace(/^v/, '');
    for (const c of wss.clients) if (vieja(c.version)) c.close(4000);
  } catch {}
}
revisarVersion(); setInterval(revisarVersion, 5 * 60000);

const usuarios = new Map();
let cola = [];
const enviar = (c, o) => c?.readyState === 1 && c.send(JSON.stringify(o));
const info = c => ({ id: c.id, nick: c.nick, color: c.color, aspecto: c.aspecto });
const avisarGrupo = g => g.forEach(c => enviar(c, { t: 'grupo', m: g.size > 1 ? [...g].map(info) : [] }));
function dejarGrupo(c) {
  const g = c.grupo; if (!g) return;
  cola = cola.filter(u => !u.includes(c));
  g.delete(c); c.grupo = null; enviar(c, { t: 'grupo', m: [] }); avisarGrupo(g);
}
function dejarSala(c) {
  const s = c.sala; if (!s) return;
  c.sala = null; s.delete(c);
  for (const o of s) { o.sala = null; enviar(o, { t: 'fin' }); }
  s.clear();
}
function iniciar(unidades, modo, n = 4) {
  const eq = [[], []];
  for (const u of unidades) {
    const i = eq[0].length <= eq[1].length ? 0 : 1;
    if (eq[i].length + u.length <= 4) eq[i].push(...u); else if (eq[1 - i].length + u.length <= 4) eq[1 - i].push(...u); else cola.push(u);
  }
  const todos = eq.flat(), sala = new Set(todos);
  const jugadores = eq.flatMap((e, i) => e.map(c => ({ ...info(c), eq: i })));
  for (const c of todos) { dejarSala(c); c.sala = sala; enviar(c, { t: 'partido', modo, n, host: todos[0].id, jugadores }); }
}
setInterval(() => { if (cola.length > 1) { const u = cola; cola = []; iniciar(u, 'clasificatoria'); } }, 8000);

wss.on('connection', (ws, pedido) => {
  ws.version = new URL(pedido.url, 'http://x').searchParams.get('v') || '0';
  ws.on('error', () => {});
  if (vieja(ws.version)) return ws.close(4000);
  ws.vivo = true; ws.invitaciones = new Set();
  ws.on('pong', () => ws.vivo = true);
  ws.on('message', datos => {
    let m; try { m = JSON.parse(datos); } catch { return; }
    if (!m) return;
    if (m.t === 'hola') {
      ws.id = String(m.id).slice(0, 12); ws.nick = String(m.nick).slice(0, 14) || 'Pibe'; ws.color = String(m.color).slice(0, 7); ws.aspecto = m.aspecto;
      return usuarios.set(ws.id, ws);
    }
    if (!ws.id) return;
    if (m.t === 'ping') return enviar(ws, m);
    const otro = usuarios.get(m.a);
    if (m.t === 'juego') ws.sala?.forEach(c => c !== ws && enviar(c, { t: 'juego', d: m.d, de: ws.id }));
    else if (m.t === 'fin') dejarSala(ws);
    else if (m.t === 'estado' && Array.isArray(m.ids)) enviar(ws, { t: 'estado', on: m.ids.map(i => usuarios.get(i)).filter(Boolean).map(info) });
    else if (m.t === 'solicitud') {
      const a = String(m.a).toLowerCase(), d = [...usuarios.values()].find(c => c !== ws && (c.id.toLowerCase() === a || c.nick.toLowerCase() === a));
      enviar(d, { t: 'solicitud', de: info(ws) });
      enviar(ws, { t: 'aviso', msg: d ? 'Solicitud enviada' : 'Ese jugador no está conectado' });
    } else if (m.t === 'aceptar') enviar(otro, { t: 'amigo', de: info(ws) });
    else if (m.t === 'borrar') enviar(otro, { t: 'borrado', de: info(ws) });
    else if (m.t === 'invitar' && otro) { otro.invitaciones.add(ws.id); enviar(otro, { t: 'invitacion', de: info(ws) }); }
    else if (m.t === 'unir' && otro && ws.invitaciones.delete(m.a)) {
      if (otro.grupo && otro.grupo === ws.grupo) return;
      dejarGrupo(ws);
      const g = otro.grupo ||= new Set([otro]);
      if (g.size < 4) { g.add(ws); ws.grupo = g; }
      avisarGrupo(g);
    } else if (m.t === 'salirGrupo') dejarGrupo(ws);
    else if (m.t === 'buscar') {
      const u = ws.grupo?.size > 1 ? [...ws.grupo] : [ws];
      cola = cola.filter(x => !x.some(c => u.includes(c)));
      if (m.modo === 'rapido') iniciar([u], 'rapido', Math.max(u.length, [3, 4, 5].includes(m.n) ? m.n : 4)); else cola.push(u);
    } else if (m.t === 'cancelar') cola = cola.filter(u => !u.includes(ws));
  });
  ws.on('close', () => {
    dejarSala(ws); dejarGrupo(ws);
    cola = cola.filter(u => !u.includes(ws));
    if (usuarios.get(ws.id) === ws) usuarios.delete(ws.id);
  });
});
setInterval(() => { for (const c of wss.clients) { if (!c.vivo) c.terminate(); else { c.vivo = false; c.ping(); } } }, 30000);
web.listen(process.env.PORT || 3000, () => console.log('Servidor listo'));
