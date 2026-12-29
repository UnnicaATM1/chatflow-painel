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
// Fila cheia na leitura anterior: segue só com quem vem depois do último que entrou, por hora e código.
const cur = Array.isArray(e.cur) ? e.cur : null;
const ordem = function (a, b) { return (a.t || 0) - (b.t || 0) || (a.u < b.u ? -1 : a.u > b.u ? 1 : 0); };
(r.l || []).forEach(function (s) {
  if (s.u === eu || (quem !== 'todos' && s.u !== quem)) { return; }
  const t = Date.parse(s.t.replace(' ', 'T') + 'Z') - (e.fusoMs || 0) || 0;
  if (t && t < limite) { return; }
  const ja = e.fila.find(function (f) { return f.u === s.u; });
  if (ja) { ja.d = Math.min(ja.d, e.desde); return; }
  if (cur && t && ordem({ t: t, u: s.u }, { t: cur[0], u: cur[1] }) <= 0) { return; }
  e.fila.push({ u: s.u, p: s.p, c: s.c, d: e.desde, k: 0, t: t, n: 1 });
});
e.fila = e.fila.filter(function (f) { return quem === 'todos' || f.u === quem; });
// A variável guarda 20 mil caracteres: até 140 contatos. Quem já estava fica; dos novos (n), entram os mais antigos.
const velhos = e.fila.filter(function (f) { return !f.n; });
let novos = e.fila.filter(function (f) { return f.n; }).sort(ordem);
const vagas = Math.max(0, 140 - velhos.length);
if (novos.length > vagas) { e.sobrou = true; novos = novos.slice(0, vagas); }
e.fila = velhos.concat(novos);
// O ChatFlow corta a execução em 30 blocos ou 80 pontos: 8 páginas por vez. As outras continuam em 1 minuto.
const vezes = pg - (e.pgIni || 1) + 1;
const mais = n >= 100 && vezes < 8;
e.pag = n >= 100 && !mais && pg < 100 ? pg + 1 : 0;
if (n >= 100 && !mais && !e.pag) { e.listaOk = false; e.erro = 'mais de 10 mil contatos'; }
const fechou = !mais && !e.pag;
if (fechou) {
  if (e.sobrou) {
    // Lista recusada no meio: não dá para saber quem faltou, então não anda.
    if (n >= 0 && novos.length) { const u = novos[novos.length - 1]; e.cur = [u.t, u.u]; }
    e.listaOk = false; e.erro = e.erro || 'fila cheia';
  } else if (e.listaOk) { e.cur = null; }
  e.sobrou = false;
  e.fila.forEach(function (f) { delete f.n; });
  // Quem já falhou (s) vai para o fim, para não travar os outros.
  e.fila.sort(function (a, b) { return (a.s === undefined ? 0 : 1) - (b.s === undefined ? 0 : 1) || ordem(a, b); });
}
// Quanto mais páginas, menos conversas agora. O resto continua em 1 minuto.
const cabem = fechou ? Math.max(0, 3 - vezes) : 0;
const lista = [];
for (let i = 1; i <= Math.min(cabem, e.fila.length); i++) { lista.push(i); }
return { acao: mais ? 'mais' : (lista.length ? 'percorrer' : 'fim'), pagina: pg + 1, estado: e, lista: lista, corpo: { rodada: String(e.rodada || ''), ok: fechou && e.listaOk === true } };
