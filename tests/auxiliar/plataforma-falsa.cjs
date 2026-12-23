'use strict';

// Servidor falso da plataforma de conversas (TASK-028).
// Imita só os dois endereços de leitura usados pela busca da MIA:
//   GET /subscribers?is_interacted_in_last_24h=yes&limit=N&page=N
//   GET /subscriber/chat-messages?user_ns=...&include_bot=1&start_time=<unix>&limit=N
// Tudo fictício: contatos e textos de teste, nenhuma chave real.
// Registra cada requisição para o teste conferir: só GET, chave só no cabeçalho, nada de chave na URL.
const http = require('node:http');

const CHAVE_BOA = 'chave-falsa-de-teste-001';

// contatos: [{ user_ns, phone?, last_interaction? }]
// mensagens: { [user_ns]: [{ id, type: 'in'|'out'|'agent', msg_type?, content, ts }] }
function criarPlataformaFalsa({ contatos = [], mensagens = {}, chave = CHAVE_BOA } = {}) {
  const estado = {
    contatos, mensagens, chave,
    modo: 'normal', // normal | chave_recusada | limite | lento | erro | redirecionar
    requisicoes: [],
    emAndamento: 0,
    maxSimultaneas: 0,
    atrasoMs: 0,
  };

  const servidor = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    estado.requisicoes.push({
      metodo: req.method,
      caminho: url.pathname,
      consulta: Object.fromEntries(url.searchParams),
      url: req.url,
      authorization: req.headers.authorization || null,
    });
    estado.emAndamento += 1;
    estado.maxSimultaneas = Math.max(estado.maxSimultaneas, estado.emAndamento);
    const fim = () => { estado.emAndamento -= 1; };
    const responder = (status, corpo, cab = {}) => {
      res.writeHead(status, { 'content-type': 'application/json', ...cab });
      res.end(JSON.stringify(corpo));
      fim();
    };
    const corre = () => {
      if (estado.modo === 'redirecionar') return responder(302, {}, { location: 'http://127.0.0.1:1/outro-lugar' });
      if (estado.modo === 'lento') { setTimeout(() => { try { responder(200, { data: [] }); } catch { /* cliente desistiu */ } }, 60000).unref(); return undefined; }
      if (estado.modo === 'erro') return responder(500, { erro: 'falha interna fingida' });
      if (estado.modo === 'limite') return responder(429, { message: 'Too Many Requests' }, { 'retry-after': '30' });
      if (req.headers.authorization !== `Bearer ${estado.chave}` || estado.modo === 'chave_recusada') return responder(401, { message: 'Unauthenticated.' });
      if (req.method !== 'GET') return responder(405, { message: 'só GET' });

      if (url.pathname === '/subscribers') {
        const limit = Math.min(Number(url.searchParams.get('limit')) || 20, 100);
        const page = Math.max(Number(url.searchParams.get('page')) || 1, 1);
        const lista = estado.contatos.slice((page - 1) * limit, page * limit);
        return responder(200, { data: lista });
      }
      if (url.pathname === '/subscriber/chat-messages') {
        const ns = url.searchParams.get('user_ns');
        const ini = Number(url.searchParams.get('start_time')) || 0;
        const fimT = Number(url.searchParams.get('end_time')) || Infinity;
        const limit = Math.min(Number(url.searchParams.get('limit')) || 100, 100);
        const bot = url.searchParams.get('include_bot') === '1';
        // Ordem não documentada pela plataforma: o falso devolve do mais novo para o mais antigo,
        // o caso mais incômodo. O módulo tem de funcionar em qualquer ordem.
        const todas = (estado.mensagens[ns] || [])
          .filter((m) => m.ts >= ini && m.ts <= fimT && (bot || m.type === 'in'))
          .sort((a, b) => b.ts - a.ts);
        return responder(200, { data: todas.slice(0, limit) });
      }
      return responder(404, { message: 'não existe' });
    };
    if (estado.atrasoMs) setTimeout(corre, estado.atrasoMs); else corre();
  });

  return new Promise((resolver, rejeitar) => {
    servidor.once('error', rejeitar);
    servidor.listen(0, '127.0.0.1', () => {
      const { port } = servidor.address();
      resolver({
        estado,
        base: `http://127.0.0.1:${port}`,
        chave: CHAVE_BOA,
        fechar: () => new Promise((ok) => { servidor.closeAllConnections?.(); servidor.close(() => ok()); }),
      });
    });
  });
}

module.exports = { criarPlataformaFalsa, CHAVE_BOA };
