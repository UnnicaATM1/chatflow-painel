'use strict';

// MIA: a busca de conversas (src/mia-busca.js) executada DENTRO do motor da Cloudflare (miniflare/workerd), com a plataforma
// simulada por outboundService. O motor recusa `redirect: 'error'` (TypeError em new Request e em fetch), por isso o módulo
// usa `redirect: 'manual'`; estes testes impedem a volta do problema. Nada de rede real, nenhuma chave real.
//
// Fonte do módulo: a variável CHATFLOW_MIA_BUSCA_FONTE (caminho de um arquivo) ou, sem ela, ../src/mia-busca.js.
// Para rodar antes de o módulo chegar nesta branch: `git show d23d93f:src/mia-busca.js > <arquivo fora do repositório>`.
const test = require('node:test');
const assert = require('node:assert/strict');
const { existsSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const { Miniflare } = require('miniflare');

const FONTE = process.env.CHATFLOW_MIA_BUSCA_FONTE || join(__dirname, '..', 'src', 'mia-busca.js');
const FONTE_TEMPO = join(__dirname, '..', 'src', 'tempo.js');
const CHAVE = 'chave-falsa-miniflare-001';
const HOST = 'plataforma.falsa.test';
const BASE = `https://${HOST}/api`;
const AGORA = Date.parse('2026-12-22T15:00:00Z'); // 12:00 em São Paulo
const SEG = (iso) => Math.floor(Date.parse(iso) / 1000);

const WORKER = `
import { buscarPagina } from './mia-busca.js';
export default {
  async fetch(req) {
    const p = await req.json();
    try {
      // fetch global do próprio motor: tudo que sai passa pelo outboundService do teste
      const r = await buscarPagina({ ...p, buscar: (url, init) => fetch(url, init) });
      return Response.json({ ok: r });
    } catch (e) {
      return Response.json({ erro: { nome: e && e.name, codigo: e && e.codigo, mensagem: e && e.message, texto: String(e) } });
    }
  },
};`;

// Plataforma simulada: um contato, duas mensagens (cliente e robô). `modo`: normal | redirecionar.
function plataforma(modo, vistas) {
  return async (request) => {
    const url = new URL(request.url);
    vistas.push({ metodo: request.method, host: url.host, caminho: url.pathname, consulta: url.search, authorization: request.headers.get('authorization') });
    if (modo === 'redirecionar') return new Response(null, { status: 302, headers: { location: 'https://outro-destino.falso.test/roubo' } });
    if (url.pathname === '/api/subscribers') return Response.json({ data: [{ user_ns: 'f1-user-1', phone: '5511912340001', last_interaction: '2026-12-22T14:00:00Z' }] });
    if (url.pathname === '/api/subscriber/chat-messages') {
      return Response.json({ data: [
        { id: 2, type: 'out', msg_type: 'text', content: 'claro, já anotei', ts: SEG('2026-12-21T15:01:00Z') },
        { id: 1, type: 'in', msg_type: 'text', content: 'quero uma pizza grande', ts: SEG('2026-12-21T15:00:00Z') },
      ] });
    }
    return new Response('{}', { status: 404 });
  };
}

// Sobe o worker com o módulo dado (texto), roda uma busca e devolve { resposta, vistas }.
async function executar(t, fonteModulo, modo = 'normal') {
  const vistas = [];
  const runtime = new Miniflare({
    modules: [
      { type: 'ESModule', path: 'index.js', contents: WORKER },
      { type: 'ESModule', path: 'mia-busca.js', contents: fonteModulo },
      { type: 'ESModule', path: 'tempo.js', contents: readFileSync(FONTE_TEMPO, 'utf8') },
    ],
    compatibilityDate: '2025-01-01',
    outboundService: plataforma(modo, vistas),
  });
  let fim; const fechar = () => (fim ??= runtime.dispose());
  t.after(fechar);
  const r = await runtime.dispatchFetch('http://worker.local/', {
    method: 'POST',
    body: JSON.stringify({ chave: CHAVE, pagina: 1, agora: AGORA, fuso: 'America/Sao_Paulo', base: BASE }),
  });
  const resposta = await r.json();
  await fechar();
  return { resposta, vistas };
}

function fonteDoModulo() {
  assert.ok(existsSync(FONTE), `módulo não encontrado em ${FONTE}: aponte CHATFLOW_MIA_BUSCA_FONTE para uma cópia de src/mia-busca.js`);
  return readFileSync(FONTE, 'utf8');
}

// Verificações do caso A (resposta normal). Usadas também no caso D, que precisa FALHAR nelas.
function verificarNormal({ resposta, vistas }) {
  assert.equal(resposta.erro, undefined, 'a busca deveria funcionar dentro do motor: ' + JSON.stringify(resposta.erro));
  const { ok } = resposta;
  assert.equal(ok.contatos, 1);
  assert.equal(ok.proxima, null);
  assert.equal(ok.conversas.length, 1);
  const c = ok.conversas[0];
  assert.equal(c.id, 'busca-f1-user-1-2026-12-21');
  assert.equal(c.mensagens, 2, 'conta a fala do cliente e a do robô');
  assert.equal(c.contato, '5511912340001');
  assert.equal(c.desfecho, 'em_andamento');
  assert.deepEqual(c.textos, ['quero uma pizza grande'], 'só a fala do cliente vira texto');
  assert.ok(vistas.length >= 2, 'deveria ter chamado a lista de contatos e o histórico');
}

test('miniflare A: resposta normal (uma página de contatos e um histórico) devolve conversas', async (t) => {
  const r = await executar(t, fonteDoModulo());
  verificarNormal(r);
  assert.ok(!JSON.stringify(r.resposta).includes(CHAVE), 'a chave não pode voltar no resultado');
});

test('miniflare B: 302 com Location para outro endereço vira "indisponivel", sem seguir e sem a chave no erro', async (t) => {
  const { resposta, vistas } = await executar(t, fonteDoModulo(), 'redirecionar');
  assert.equal(resposta.ok, undefined, 'um redirecionamento não pode produzir resultado');
  assert.equal(resposta.erro.nome, 'ErroBusca');
  assert.equal(resposta.erro.codigo, 'indisponivel');
  assert.equal(resposta.erro.mensagem, 'Não foi possível buscar as conversas agora.');
  assert.ok(!JSON.stringify(resposta).includes(CHAVE), 'a chave não pode aparecer no erro');
  assert.ok(!JSON.stringify(resposta).includes('outro-destino'), 'o endereço do Location não pode aparecer no erro');
  assert.equal(vistas.length, 1, 'só o GET original: nada de seguir o redirecionamento nem de repetir');
  assert.equal(vistas[0].metodo, 'GET');
  assert.ok(vistas.every((v) => v.host === HOST), 'nenhuma requisição ao endereço do Location');
});

test('miniflare C: o Authorization chega só nas requisições à base esperada, só GET, nada de chave na URL', async (t) => {
  const { vistas } = await executar(t, fonteDoModulo());
  assert.ok(vistas.length >= 2);
  for (const v of vistas) {
    assert.equal(v.host, HOST, `requisição para outro endereço: ${v.host}`);
    assert.ok(v.caminho.startsWith('/api/'), `fora da base: ${v.caminho}`);
    assert.equal(v.metodo, 'GET');
    assert.equal(v.authorization, `Bearer ${CHAVE}`);
    assert.ok(!v.caminho.includes(CHAVE) && !v.consulta.includes(CHAVE), 'chave na URL');
  }
  assert.deepEqual([...new Set(vistas.map((v) => v.caminho))].sort(), ['/api/subscriber/chat-messages', '/api/subscribers']);
});

test('miniflare D (regressão): com redirect: "error" o motor recusa e o caso A falharia', async (t) => {
  const fonte = fonteDoModulo();
  assert.ok(/redirect: 'manual'/.test(fonte), "o módulo deveria usar redirect: 'manual'");
  const quebrada = fonte.replace(/redirect: 'manual'/g, "redirect: 'error'"); // cópia só em memória, nada no repositório
  assert.notEqual(quebrada, fonte);
  const r = await executar(t, quebrada);
  assert.equal(r.resposta.erro?.codigo, 'indisponivel', 'com redirect: "error" o motor derruba a chamada e o módulo responde indisponivel');
  assert.equal(r.vistas.length, 0, 'a chamada nem chega à plataforma: o motor lança TypeError antes');
  assert.throws(() => verificarNormal(r), /deveria funcionar dentro do motor/, 'o caso A precisa falhar com o módulo quebrado');
});
