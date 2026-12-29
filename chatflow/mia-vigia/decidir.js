function ler(v) { if (typeof v === 'string') { try { return JSON.parse(v); } catch (x) { return null; } } return v; }
let e = ler(estado);
if (!e || Array.isArray(e)) { e = {}; } // objeto vazio volta da variável como lista
const agora = Date.now();
const folga = Math.min(50000, (e.passo || 1) * 30000);
let acao = 'perguntar';
const lista = [];
if (e.despertarMs && agora < e.despertarMs - folga) { acao = 'parar'; }
else if (e.ocupadoMs && agora - e.ocupadoMs < 5 * 60000) { acao = 'dormir'; e.passo = 1; }
else if (e.proximaMs && e.proximaMs - agora > 45000) {
  acao = 'dormir';
  const m = Math.max(1, Math.ceil((e.proximaMs - agora - 45000) / 60000));
  e.passo = [60, 30, 20, 10, 5, 1].find(function (p) { return p <= m; });
  e.fila = e.fila || [];
  // O leitor morreu no meio de uma conversa: ela volta para a fila.
  if (e.atual && e.atual.u && (e.atual.k || 0) < 2) { e.atual.k = (e.atual.k || 0) + 1; e.fila.push(e.atual); }
  e.atual = null;
  // Mais de 800 contatos: a lista continua da página em que parou, antes de ler conversas.
  if (e.pag && !e.aposErro) { acao = 'ler'; e.passo = 1; e.ocupadoMs = agora; e.pgIni = e.pag; }
  // Sobrou fila da última leitura: continua agora, 3 conversas por minuto (o ChatFlow corta a execução em 30 blocos ou 80 pontos).
  else if (e.fila.length && !e.aposErro && !e.pausa) {
    acao = 'continuar'; e.passo = 1; e.ocupadoMs = agora;
    for (let i = 1; i <= Math.min(3, e.fila.length); i++) { lista.push(i); }
  }
}
if (acao !== 'parar' && acao !== 'perguntar') { e.despertarMs = agora + e.passo * 60000; }
return { acao: acao, passo: e.passo || 1, estado: e, lista: lista };
