function ler(v) { if (typeof v === 'string') { try { return JSON.parse(v); } catch (x) { return null; } } return v; }
let e = ler(estado);
if (!e || Array.isArray(e)) { e = {}; } // objeto vazio volta da variável como lista
const r = ler(resposta) || { n: -1, l: [] };
const pg = parseInt(pagina, 10) || 1;
const quem = String(permitido || '').trim();
e.fila = Array.isArray(e.fila) ? e.fila : [];
const n = typeof r.n === 'number' ? r.n : -1;
if (n < 0) { e.listaOk = false; e.erro = 'lista de contatos recusada'; }
const limite = e.desde * 1000 - 5 * 60000;
(r.l || []).forEach(function (s) {
  if (s.u === eu || (quem !== 'todos' && s.u !== quem)) { return; }
  const t = Date.parse(s.t.replace(' ', 'T') + 'Z') - (e.fusoMs || 0);
  if (t && t < limite) { return; }
  const ja = e.fila.find(function (f) { return f.u === s.u; });
  if (ja) { ja.d = Math.min(ja.d, e.desde); } else { e.fila.push({ u: s.u, p: s.p, c: s.c, d: e.desde, k: 0, t: t || 0 }); }
});
e.fila = e.fila.filter(function (f) { return quem === 'todos' || f.u === quem; });
const mais = n >= 100 && pg < 8;
if (n >= 100 && pg >= 8) { e.listaOk = false; e.erro = 'mais de 800 contatos'; }
if (!mais) { e.fila.sort(function (a, b) { return (a.t || 0) - (b.t || 0); }); }
// A variável guarda 20 mil caracteres: até 140 contatos. A próxima rodada continua do primeiro que ficou de fora.
if (e.fila.length > 140) {
  e.fila.sort(function (a, b) { return (a.t || 0) - (b.t || 0); });
  e.corte = Math.min(e.corte || Infinity, Math.floor(e.fila[140].t / 1000) || e.desde);
  e.fila = e.fila.slice(0, 140);
}
if (!mais && e.corte) { e.desde = e.corte; e.corte = 0; e.listaOk = false; e.erro = 'fila cheia'; }
// O ChatFlow corta a execução em 30 blocos ou 80 pontos: quanto mais páginas, menos conversas agora. O resto continua em 1 minuto.
const cabem = Math.max(0, 3 - pg);
const lista = [];
for (let i = 1; i <= Math.min(cabem, e.fila.length); i++) { lista.push(i); }
return { acao: mais ? 'mais' : (lista.length ? 'percorrer' : 'fim'), pagina: pg + 1, estado: e, lista: lista, corpo: { rodada: String(e.rodada || ''), ok: e.listaOk === true } };
