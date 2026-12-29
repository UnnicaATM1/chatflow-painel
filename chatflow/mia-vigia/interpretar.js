function ler(v) { if (typeof v === 'string') { try { return JSON.parse(v); } catch (x) { return null; } } return v; }
let e = ler(estado);
if (!e || Array.isArray(e)) { e = {}; } // objeto vazio volta da variável como lista
const r = ler(resposta) || {};
const agora = Date.now();
let acao = 'dormir';
e.erro = '';
const prox = Date.parse(r.proximaEm || '');
if (r.reagendar === true && prox) {
  e.aposErro = false;
  e.proximaMs = prox;
  e.recusaMs = 0;
  const fuso = Date.parse(String(r.proximaLocal).replace(' ', 'T') + 'Z') - Math.floor(prox / 1000) * 1000;
  e.fusoMs = isFinite(fuso) ? fuso : (e.fusoMs || -3 * 3600000);
  if (r.executar === true) {
    acao = 'ler';
    e.rodada = r.rodada; e.desde = (e.listaOk === false || e.pag) && e.desde > agora / 1000 - 86400 ? Math.min(e.desde, r.desdeUnix) : r.desdeUnix;
    e.ocupadoMs = agora; e.listaOk = true; e.feitos = 0; e.falhas = 0; e.seguidas = 0; e.pausa = false;
    e.fila = Array.isArray(e.fila) ? e.fila : [];
    e.pag = 0; e.pgIni = 1; e.sobrou = false; e.fila.forEach(function (f) { delete f.n; });
    if (e.atual && e.atual.u && (e.atual.k || 0) < 2) { e.atual.k = (e.atual.k || 0) + 1; e.fila.push(e.atual); }
    e.atual = null;
  }
} else if (r.reagendar === false && (!e.aposErro || (e.recusaMs && agora - e.recusaMs > 9 * 86400000))) {
  // Depois de um erro a recusa pode ser a própria vez, reservada numa resposta que se perdeu. A maior espera possível é de 8 dias.
  acao = 'parar';
} else {
  if (r.reagendar !== false) { e.erro = 'sem resposta do painel'; e.recusaMs = 0; }
  else { e.recusaMs = e.recusaMs || agora; }
  e.aposErro = true;
  e.proximaMs = agora + 20 * 60000;
}
const m = Math.max(1, Math.ceil((e.proximaMs - agora - 45000) / 60000));
// Vai ler: acorda em 1 minuto para continuar a fila. Marcado antes da leitura, para a cadeia nunca se perder.
e.passo = acao === 'ler' ? 1 : [60, 30, 20, 10, 5, 1].find(function (p) { return p <= m; });
const perguntas = r.executar === true ? { t: String(r.instrucao || 'nenhuma').slice(0, 12000) } : ler(antes) || { t: 'nenhuma' };
if (acao !== 'parar') { e.despertarMs = agora + e.passo * 60000; }
return { acao: acao, passo: e.passo, estado: e, pagina: 1, instrucao: perguntas };
