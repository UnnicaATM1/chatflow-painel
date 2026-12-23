'use strict';

// MIA: busca de conversas na plataforma, ponta a ponta (TASK-028).
// POST /empresas/:id/mia/buscar chamado de verdade contra um servidor falso da plataforma (tests/auxiliar/plataforma-falsa.cjs),
// em memória e em SQLite. Escrito pelo contrato de docs/plano-mia-botao-buscar.md: enquanto a rota e o módulo não existem, fica vermelho.
// Tudo fictício: contatos, textos e chave de teste. Nenhuma rede externa, nenhum canal.
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync, readdirSync, readFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { criarContexto, tratar } = require('../src/nucleo');
const { criarRepositorioMemoria } = require('../src/repositorio');
const { criarRepositorioSqlite } = require('../src/sqlite/repositorio');
const { plataformaWeb } = require('../src/plataforma');
const { criarPlataformaFalsa, CHAVE_BOA } = require('./auxiliar/plataforma-falsa.cjs');

const SENHA = 'senha-forte-123';
const AGORA = Date.parse('2026-12-22T15:00:00Z'); // 12:00 em São Paulo (UTC-3)
const SEG = (iso) => Math.floor(Date.parse(iso) / 1000);
const INICIO_JANELA = SEG('2026-12-21T03:00:00Z'); // 00:00 de ontem (21/12) em São Paulo
const FRASE = 'quero uma pizza grande de calabresa zebrafinal'; // frase inteira nunca pode aparecer em resposta nem no banco
const FRASE2 = 'meu pedido atrasou muito horrivel zebrafinal';

const msg = (id, type, content, iso) => ({ id, type, msg_type: 'text', content, ts: SEG(iso) });
const cliente = (n, extra = {}) => ({ user_ns: `f1-user-${n}`, phone: `5511912340${String(n).padStart(3, '0')}`, last_interaction: '2026-12-22T14:00:00Z', ...extra });

async function montar(modo, t, { contatos = [], mensagens = {}, comChave = true } = {}) {
  const falsa = await criarPlataformaFalsa({ contatos, mensagens });
  t.after(() => falsa.fechar());
  // Relógio falso: a rota limita a busca (página 1) a uma por empresa a cada 2 minutos; o helper buscar() avança o relógio sozinho.
  let agora = AGORA;
  const plat = { ...plataformaWeb(), agora: () => agora };
  let store; let pasta = null;
  if (modo === 'memoria') store = criarRepositorioMemoria({ plat });
  else {
    pasta = mkdtempSync(join(tmpdir(), 'chatflow-busca-'));
    store = criarRepositorioSqlite({ plat, caminho: join(pasta, 'a.sqlite') });
    t.after(async () => { try { await store.fechar?.(); } catch { /* já fechado */ } rmSync(pasta, { recursive: true, force: true }); });
  }
  const tokens = { cliente: 'tcl', integracao: 'ti' };
  const base = criarContexto({ store, plat, tokens, adminSenha: 'admin-env', agora: () => agora });
  const corpos = []; // tudo o que a API respondeu, para procurar vazamento
  const chamarCom = (ctx) => async (metodo, caminho, { token, corpo } = {}) => {
    const bytes = corpo === undefined ? null : new TextEncoder().encode(JSON.stringify(corpo));
    const r = await tratar({ metodo, url: caminho, ip: '127.0.0.1', corpo: bytes, headers: token ? { authorization: `Bearer ${token}` } : {} }, ctx);
    corpos.push(JSON.stringify(r.corpo ?? null));
    return { status: r.status, corpo: r.corpo };
  };
  const su = { token: 'ti' };
  const prep = chamarCom(base);
  const e1 = (await prep('POST', '/empresas', { ...su, corpo: { nome: 'Alfa' } })).corpo.id;
  const e2 = (await prep('POST', '/empresas', { ...su, corpo: { nome: 'Beta' } })).corpo.id;
  const chaveIngestao = (await prep('POST', `/empresas/${e1}/api/chave`, su)).corpo.chave;
  const login = async (nome, papel, empresas) => {
    const email = `${nome.toLowerCase()}@x.com`;
    assert.equal((await prep('POST', '/usuarios', { ...su, corpo: { nome, email, papel, senha: SENHA, empresas } })).status, 201);
    return (await prep('POST', '/login', { corpo: { email, senha: SENHA } })).corpo.token;
  };
  const gestor = await login('Gina', 'gestor', [e1]);
  const equipe = await login('Eli', 'equipe', [e1]);
  assert.equal((await prep('PUT', `/empresas/${e1}/mia/acesso`, { ...su, corpo: { ativo: true } })).status, 200);
  assert.equal((await prep('PUT', `/empresas/${e2}/mia/acesso`, { ...su, corpo: { ativo: true } })).status, 200);
  // Contexto do app com o segredo: JSON { "<id da empresa>": "<chave>" } e o endereço base do servidor falso.
  // DÚVIDA DE CONTRATO 1: nomes das opções do criarContexto (aqui conversasChaves e conversasBase). Só esta linha muda se forem outros.
  const ctx = criarContexto({ store, plat, tokens, adminSenha: 'admin-env', agora: () => agora,
    conversasChaves: comChave ? JSON.stringify({ [e1]: CHAVE_BOA }) : '{}', conversasBase: falsa.base });
  const chamar = chamarCom(ctx);
  const buscar = (token, empresa, pagina = 1, { semAvanco = false } = {}) => {
    if (pagina === 1 && !semAvanco) agora += 121000; // passa do intervalo mínimo de 2 minutos entre inícios
    return chamar('POST', `/empresas/${empresa}/mia/buscar`, { token, corpo: { pagina } });
  };
  const avancar = (ms) => { agora += ms; };
  const listar = async (empresa, de = '2026-12-01', ate = '2026-12-22') => {
    const r = await chamar('GET', `/empresas/${empresa}/mia/conversas?de=${de}&ate=${ate}`, su);
    assert.equal(r.status, 200);
    return r.corpo.itens;
  };
  // GET mia/conversas devolve no máximo 50 itens por página: para contar tudo, use o campo total.
  const totalConversas = async (empresa, de = '2026-12-01', ate = '2026-12-22') => {
    const r = await chamar('GET', `/empresas/${empresa}/mia/conversas?de=${de}&ate=${ate}`, su);
    assert.equal(r.status, 200);
    return r.corpo.total;
  };
  return { falsa, store, pasta, chamar, buscar, avancar, listar, totalConversas, corpos, e1, e2, su, gestor, equipe, chaveIngestao };
}

const SEM_CHAVE = { erro: 'A busca de conversas ainda não está ligada nesta empresa.' };

for (const modo of ['memoria', 'sqlite']) {
  test(`busca ponta a ponta: buscar duas vezes não duplica e atualiza a mesma conversa (${modo})`, async (t) => {
    const a = await montar(modo, t, {
      contatos: [cliente(1), cliente(2)],
      mensagens: {
        'f1-user-1': [msg('m1', 'in', FRASE, '2026-12-21T15:00:00Z'), msg('m2', 'out', 'claro, já anotei', '2026-12-21T15:01:00Z'), msg('m3', 'in', 'pode ser', '2026-12-21T15:02:00Z')],
        'f1-user-2': [msg('m4', 'in', 'boa tarde', '2026-12-22T13:00:00Z')],
      },
    });
    const r1 = await a.buscar(a.su.token, a.e1);
    assert.equal(r1.status, 200, JSON.stringify(r1.corpo));
    assert.deepEqual({ pagina: r1.corpo.pagina, proxima: r1.corpo.proxima, contatos: r1.corpo.contatos, recebidas: r1.corpo.recebidas, criadas: r1.corpo.criadas, atualizadas: r1.corpo.atualizadas },
      { pagina: 1, proxima: null, contatos: 2, recebidas: 2, criadas: 2, atualizadas: 0 });
    const lista1 = await a.listar(a.e1);
    assert.deepEqual(lista1.map((c) => c.id).sort(), ['busca-f1-user-1-2026-12-21', 'busca-f1-user-2-2026-12-22']);
    const c1 = lista1.find((c) => c.id === 'busca-f1-user-1-2026-12-21');
    assert.equal(c1.mensagens, 3, 'mensagens = total do dia (cliente e robô)');
    assert.equal(c1.desfecho, 'em_andamento');
    assert.equal(c1.inicio, '2026-12-21T15:00:00.000Z');
    assert.equal(c1.fim, '2026-12-21T15:02:00.000Z');
    assert.ok(!c1.motivo && !c1.resumo, 'a busca não inventa motivo nem resumo');
    assert.match(c1.contato, /0001$/, 'contato mascarado com os 4 últimos dígitos do telefone');
    assert.ok(!JSON.stringify(c1).includes('5511912340001'), 'telefone inteiro nunca volta');
    // segunda busca: mesma coisa, sem duplicar; chega uma mensagem nova no mesmo dia e a conversa é atualizada
    a.falsa.estado.mensagens['f1-user-1'].push(msg('m5', 'in', 'obrigado', '2026-12-21T16:00:00Z'));
    const r2 = await a.buscar(a.su.token, a.e1);
    assert.equal(r2.status, 200);
    assert.deepEqual({ criadas: r2.corpo.criadas, atualizadas: r2.corpo.atualizadas }, { criadas: 0, atualizadas: 2 });
    const lista2 = await a.listar(a.e1);
    assert.equal(lista2.length, 2, 'nenhuma conversa duplicada');
    const c2 = lista2.find((c) => c.id === 'busca-f1-user-1-2026-12-21');
    assert.equal(c2.mensagens, 4);
    assert.equal(c2.fim, '2026-12-21T16:00:00.000Z');
    // a janela de leitura começa à 00:00 de ontem no fuso da empresa
    const leituras = a.falsa.estado.requisicoes.filter((q) => q.caminho === '/subscriber/chat-messages');
    assert.ok(leituras.length >= 2);
    for (const q of leituras) assert.equal(Number(q.consulta.start_time), INICIO_JANELA, 'start_time = 00:00 de ontem em São Paulo');
    // o Gestor também pode buscar
    assert.equal((await a.buscar(a.gestor, a.e1)).status, 200);
  });

  test(`busca ponta a ponta: outra empresa sem chave recebe 409 e não é afetada (${modo})`, async (t) => {
    const a = await montar(modo, t, { contatos: [cliente(1)], mensagens: { 'f1-user-1': [msg('m1', 'in', 'oi', '2026-12-21T15:00:00Z')] } });
    assert.equal((await a.buscar(a.su.token, a.e1)).status, 200);
    const antes = a.falsa.estado.requisicoes.length;
    const r = await a.buscar(a.su.token, a.e2);
    assert.equal(r.status, 409);
    assert.deepEqual(r.corpo, SEM_CHAVE);
    assert.equal(a.falsa.estado.requisicoes.length, antes, 'sem chave nem chega a chamar a plataforma');
    assert.equal((await a.listar(a.e2)).length, 0, 'a empresa sem chave continua sem conversas');
    assert.equal((await a.listar(a.e1)).length, 1, 'a empresa com chave não foi afetada');
    const estado1 = await a.chamar('GET', `/empresas/${a.e1}/mia/estado`, a.su);
    const estado2 = await a.chamar('GET', `/empresas/${a.e2}/mia/estado`, a.su);
    assert.equal(estado1.corpo.buscaLigada, true);
    assert.equal(estado2.corpo.buscaLigada, false);
  });

  test(`busca ponta a ponta: Equipe e chave de ingestão recebem 403; MIA desligada 404 (${modo})`, async (t) => {
    const a = await montar(modo, t, { contatos: [cliente(1)], mensagens: { 'f1-user-1': [msg('m1', 'in', 'oi', '2026-12-21T15:00:00Z')] } });
    assert.equal((await a.buscar(a.equipe, a.e1)).status, 403);
    assert.equal((await a.buscar(a.chaveIngestao, a.e1)).status, 403);
    assert.equal(a.falsa.estado.requisicoes.length, 0, 'quem não pode buscar não faz a plataforma ser chamada');
    assert.equal((await a.listar(a.e1)).length, 0);
    assert.equal((await a.chamar('PUT', `/empresas/${a.e1}/mia/acesso`, { ...a.su, corpo: { ativo: false } })).status, 200);
    assert.equal((await a.buscar(a.su.token, a.e1)).status, 404, 'MIA desligada: 404 como nas outras rotas');
  });

  test(`busca ponta a ponta: sem chave 409, chave recusada 502, limite 503, erro 502, redirecionamento sem seguir (${modo})`, async (t) => {
    const sem = await montar(modo, t, { comChave: false });
    const rSem = await sem.buscar(sem.su.token, sem.e1);
    assert.equal(rSem.status, 409);
    assert.deepEqual(rSem.corpo, SEM_CHAVE);
    assert.equal(sem.falsa.estado.requisicoes.length, 0);

    const a = await montar(modo, t, { contatos: [cliente(1)], mensagens: { 'f1-user-1': [msg('m1', 'in', 'oi', '2026-12-21T15:00:00Z')] } });
    a.falsa.estado.modo = 'chave_recusada';
    let r = await a.buscar(a.su.token, a.e1);
    assert.equal(r.status, 502);
    assert.deepEqual(r.corpo, { erro: 'O ChatFlow recusou a chave desta empresa.' });
    a.falsa.estado.modo = 'limite';
    r = await a.buscar(a.su.token, a.e1);
    assert.equal(r.status, 503);
    assert.deepEqual(r.corpo, { erro: 'Muitas buscas seguidas. Tente de novo em alguns minutos.' });
    a.falsa.estado.modo = 'erro';
    r = await a.buscar(a.su.token, a.e1);
    assert.equal(r.status, 502);
    assert.deepEqual(r.corpo, { erro: 'Não foi possível buscar as conversas agora.' });
    // redirecionamento: a chave se perderia no destino, então não pode ser seguido
    a.falsa.estado.modo = 'redirecionar';
    const antes = a.falsa.estado.requisicoes.length;
    r = await a.buscar(a.su.token, a.e1);
    assert.equal(r.status, 502);
    assert.deepEqual(r.corpo, { erro: 'Não foi possível buscar as conversas agora.' });
    assert.ok(a.falsa.estado.requisicoes.length > antes, 'chamou a plataforma');
    assert.ok(a.falsa.estado.requisicoes.every((q) => q.caminho === '/subscribers' || q.caminho === '/subscriber/chat-messages'), 'nunca foi a outro endereço');
    // nenhuma falha grava conversa
    assert.equal((await a.listar(a.e1)).length, 0);
    // e a plataforma voltando ao normal, a busca funciona de novo
    a.falsa.estado.modo = 'normal';
    assert.equal((await a.buscar(a.su.token, a.e1)).status, 200);
  });
}

test('busca ponta a ponta: plataforma lenta responde 502 em até 10 s (memoria)', { timeout: 20000 }, async (t) => {
  const a = await montar('memoria', t, { contatos: [cliente(1)] });
  a.falsa.estado.modo = 'lento';
  const t0 = Date.now();
  const r = await a.buscar(a.su.token, a.e1);
  const gasto = Date.now() - t0;
  assert.equal(r.status, 502);
  assert.deepEqual(r.corpo, { erro: 'Não foi possível buscar as conversas agora.' });
  assert.ok(gasto <= 10500, `demorou ${gasto} ms; o limite é 10 s`);
});

for (const modo of ['memoria', 'sqlite']) {
  test(`busca ponta a ponta: mais de 100 mensagens do mesmo contato completam a janela sem laço (${modo})`, async (t) => {
    const todas = [];
    for (let i = 0; i < 90; i++) todas.push(msg(`i${i}`, 'in', `mensagem numero ${i}`, new Date(Date.parse('2026-12-21T12:00:00Z') + i * 60000).toISOString()));
    for (let i = 0; i < 40; i++) todas.push(msg(`o${i}`, 'out', `resposta ${i}`, new Date(Date.parse('2026-12-21T12:00:30Z') + i * 60000).toISOString()));
    const a = await montar(modo, t, { contatos: [cliente(1)], mensagens: { 'f1-user-1': todas } });
    const r = await a.buscar(a.su.token, a.e1);
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    const lista = await a.listar(a.e1);
    assert.equal(lista.length, 1);
    assert.equal(lista[0].mensagens, 130, 'as 130 mensagens do dia foram contadas, mesmo a plataforma devolvendo 100 por vez');
    assert.equal(lista[0].inicio, '2026-12-21T12:00:00.000Z', 'a primeira mensagem do dia não ficou de fora');
    const leituras = a.falsa.estado.requisicoes.filter((q) => q.caminho === '/subscriber/chat-messages');
    assert.ok(leituras.length >= 2 && leituras.length <= 10, `leituras do contato: ${leituras.length} (continua até completar, mas sem laço)`);
  });

  test(`busca ponta a ponta: limite de 2 minutos entre inícios na mesma empresa (${modo})`, async (t) => {
    const contatos = Array.from({ length: 25 }, (_, i) => cliente(i + 1));
    const mensagens = Object.fromEntries(contatos.map((c, i) => [c.user_ns, [msg(`l${i}`, 'in', `pedido ${i}`, '2026-12-21T15:00:00Z')]]));
    const a = await montar(modo, t, { contatos, mensagens });
    const r1 = await a.buscar(a.su.token, a.e1, 1);
    assert.equal(r1.status, 200, JSON.stringify(r1.corpo));
    const chamadas = a.falsa.estado.requisicoes.length;
    a.avancar(60000); // 1 minuto depois: ainda dentro do intervalo
    const r2 = await a.buscar(a.su.token, a.e1, 1, { semAvanco: true });
    assert.equal(r2.status, 503, 'página 1 antes de 2 minutos responde 503');
    assert.equal(r2.corpo.erro, 'Esta empresa acabou de ser atualizada. Tente de novo em 2 minutos.');
    assert.equal(a.falsa.estado.requisicoes.length, chamadas, 'a busca recusada não chama a plataforma');
    // As páginas 2 a 10 da busca em andamento não são limitadas.
    const p2 = await a.buscar(a.su.token, a.e1, 2);
    assert.equal(p2.status, 200, JSON.stringify(p2.corpo));
    a.avancar(61000); // passou de 2 minutos desde o início
    assert.equal((await a.buscar(a.su.token, a.e1, 1, { semAvanco: true })).status, 200, 'depois de 2 minutos a busca volta');
  });

  test(`busca ponta a ponta: virada do dia no fuso da empresa (${modo})`, async (t) => {
    const a = await montar(modo, t, { contatos: [cliente(1)], mensagens: { 'f1-user-1': [
      msg('m1', 'in', 'boa noite', '2026-12-22T02:30:00Z'), // 21/12 23:30 em São Paulo
      msg('m2', 'in', 'bom dia', '2026-12-22T03:30:00Z'), //   22/12 00:30 em São Paulo
      msg('m3', 'out', 'olá', '2026-12-22T03:31:00Z'),
      msg('m0', 'in', 'antiga demais', '2026-12-20T20:00:00Z'), // 20/12, antes da janela
    ] } });
    assert.equal((await a.buscar(a.su.token, a.e1)).status, 200);
    const lista = await a.listar(a.e1);
    assert.deepEqual(lista.map((c) => c.id).sort(), ['busca-f1-user-1-2026-12-21', 'busca-f1-user-1-2026-12-22'], 'duas conversas, uma por dia do fuso da empresa (e nada de 20/12)');
    assert.equal(lista.find((c) => c.id.endsWith('12-21')).mensagens, 1);
    assert.equal(lista.find((c) => c.id.endsWith('12-22')).mensagens, 2);
    assert.equal(lista.find((c) => c.id.endsWith('12-21')).dia, '2026-12-21');
  });

  test(`busca ponta a ponta: comandos como #one são ignorados; dia só com robô não vira conversa (${modo})`, async (t) => {
    const a = await montar(modo, t, {
      contatos: [cliente(1), cliente(2), cliente(3)],
      mensagens: {
        'f1-user-1': [msg('a1', 'in', '#one', '2026-12-21T15:00:00Z'), msg('a2', 'in', '#park', '2026-12-21T15:01:00Z')], // só comandos
        'f1-user-2': [msg('b1', 'out', 'Olá! Posso ajudar?', '2026-12-21T15:00:00Z'), msg('b2', 'agent', 'atendente aqui', '2026-12-21T15:05:00Z')], // sem fala do cliente
        'f1-user-3': [msg('c1', 'in', '#one', '2026-12-21T15:00:00Z'), msg('c2', 'in', 'quero cardapio', '2026-12-21T15:02:00Z')],
      },
    });
    const r = await a.buscar(a.su.token, a.e1);
    assert.equal(r.status, 200);
    const lista = await a.listar(a.e1);
    assert.deepEqual(lista.map((c) => c.id), ['busca-f1-user-3-2026-12-21'], 'só quem falou de verdade vira conversa');
    const palavras = (await a.chamar('GET', `/empresas/${a.e1}/mia/palavras?de=2026-12-01&ate=2026-12-22`, a.su)).corpo.palavras.map((p) => p.termo);
    assert.ok(palavras.includes('cardapio'), 'a fala do cliente é contada');
    assert.ok(!palavras.includes('one') && !palavras.includes('park') && !palavras.includes('#one'), 'comando não vira palavra');
    assert.ok(!palavras.includes('atendente') && !palavras.includes('posso'), 'fala do robô e do atendente não é contada como palavra do cliente');
  });

  test(`busca ponta a ponta: a chave nunca aparece e só há GET com Authorization (${modo})`, async (t) => {
    const a = await montar(modo, t, { contatos: [cliente(1), cliente(2)], mensagens: { 'f1-user-1': [msg('m1', 'in', FRASE, '2026-12-21T15:00:00Z')], 'f1-user-2': [msg('m2', 'in', FRASE2, '2026-12-21T16:00:00Z')] } });
    const modos = ['normal', 'chave_recusada', 'limite', 'erro', 'redirecionar', 'normal'];
    for (const m of modos) { a.falsa.estado.modo = m; await a.buscar(a.su.token, a.e1); }
    await a.buscar(a.equipe, a.e1); await a.buscar(a.su.token, a.e2);
    await a.chamar('GET', `/empresas/${a.e1}/mia/estado`, a.su);
    await a.chamar('GET', `/empresas/${a.e1}/historico`, a.su); // trilha de auditoria, se existir
    for (const corpo of a.corpos) assert.ok(!corpo.includes(CHAVE_BOA), `a chave apareceu numa resposta: ${corpo.slice(0, 200)}`);
    const reqs = a.falsa.estado.requisicoes;
    assert.ok(reqs.length > 0);
    for (const q of reqs) {
      assert.equal(q.metodo, 'GET', 'só leitura na plataforma');
      assert.equal(q.authorization, `Bearer ${CHAVE_BOA}`, 'chave só no cabeçalho Authorization');
      assert.ok(!q.url.includes(CHAVE_BOA) && !Object.values(q.consulta).some((v) => String(v).includes(CHAVE_BOA)), 'chave nunca na URL');
      assert.ok(q.caminho === '/subscribers' || q.caminho === '/subscriber/chat-messages', `endereço inesperado: ${q.caminho}`);
    }
    assert.ok(reqs.some((q) => q.caminho === '/subscribers' && q.consulta.is_interacted_in_last_24h === 'yes' && Number(q.consulta.limit) <= 20));
    assert.ok(reqs.filter((q) => q.caminho === '/subscriber/chat-messages').every((q) => q.consulta.include_bot === '1' && Number(q.consulta.limit) <= 100));
    if (a.pasta) { // a chave também não foi gravada em disco
      await a.store.fechar?.();
      for (const f of readdirSync(a.pasta)) assert.ok(!readFileSync(join(a.pasta, f)).includes(CHAVE_BOA), `a chave foi parar no arquivo ${f}`);
    }
  });

  test(`busca ponta a ponta: no máximo 5 leituras ao mesmo tempo e teto de 10 páginas (${modo})`, async (t) => {
    const contatos = Array.from({ length: 25 }, (_, i) => cliente(i + 1));
    const mensagens = Object.fromEntries(contatos.map((c, i) => [c.user_ns, [msg(`x${i}`, 'in', `oi numero ${i}`, '2026-12-21T15:00:00Z')]]));
    const a = await montar(modo, t, { contatos, mensagens });
    a.falsa.estado.atrasoMs = 40;
    const r1 = await a.buscar(a.su.token, a.e1, 1);
    assert.equal(r1.status, 200, JSON.stringify(r1.corpo));
    assert.deepEqual({ pagina: r1.corpo.pagina, proxima: r1.corpo.proxima, contatos: r1.corpo.contatos }, { pagina: 1, proxima: 2, contatos: 20 }, 'até 20 contatos por página');
    const r2 = await a.buscar(a.su.token, a.e1, 2);
    assert.deepEqual({ pagina: r2.corpo.pagina, proxima: r2.corpo.proxima, contatos: r2.corpo.contatos }, { pagina: 2, proxima: null, contatos: 5 });
    assert.ok(a.falsa.estado.maxSimultaneas >= 1 && a.falsa.estado.maxSimultaneas <= 5, `leituras simultâneas: ${a.falsa.estado.maxSimultaneas}`);
    assert.equal((await a.listar(a.e1)).length, 25);
    // Revisão 1 do contrato: teto de 10 páginas por busca. Fora de 1 a 10, a rota recusa com 400 sem chamar a plataforma.
    const antes = a.falsa.estado.requisicoes.length;
    for (const ruim of [11, 0, -1, 1.5, 'x']) {
      const r = await a.buscar(a.su.token, a.e1, ruim);
      assert.equal(r.status, 400, `pagina ${JSON.stringify(ruim)}`);
    }
    assert.equal(a.falsa.estado.requisicoes.length, antes, 'página recusada não chama a plataforma');
  });

  test(`busca ponta a ponta: busca completa de 200 contatos faz no máximo 10 listagens e 200 históricos (${modo})`, { timeout: 60000 }, async (t) => {
    const contatos = Array.from({ length: 200 }, (_, i) => cliente(i + 1));
    const mensagens = Object.fromEntries(contatos.map((c, i) => [c.user_ns, [msg(`y${i}`, 'in', `pedido ${i}`, '2026-12-21T15:00:00Z')]]));
    const a = await montar(modo, t, { contatos, mensagens });
    let pagina = 1; let total = 0; let ultimaProxima;
    while (pagina && pagina <= 10) {
      const r = await a.buscar(a.su.token, a.e1, pagina);
      assert.equal(r.status, 200, JSON.stringify(r.corpo));
      total += r.corpo.contatos;
      ultimaProxima = r.corpo.proxima;
      pagina = r.corpo.proxima;
    }
    // Página 10 cheia (20 contatos): proxima é 11, para a tela poder avisar que ainda há mais conversas.
    assert.equal(ultimaProxima, 11, 'na página 10 cheia, proxima deve ser 11');
    assert.equal(total, 200, 'as 10 páginas cobrem os 200 contatos');
    const reqs = a.falsa.estado.requisicoes;
    const listagens = reqs.filter((q) => q.caminho === '/subscribers').length;
    const historicos = reqs.filter((q) => q.caminho === '/subscriber/chat-messages').length;
    assert.ok(listagens <= 10, `listagens: ${listagens}`);
    assert.ok(historicos <= 200, `históricos: ${historicos}`);
    assert.ok(reqs.length <= 210, `chamadas na busca inteira: ${reqs.length}`);
    assert.equal(await a.totalConversas(a.e1), 200, 'as 200 conversas foram gravadas (campo total; a página traz no máximo 50)');
    const r11 = await a.buscar(a.su.token, a.e1, 11);
    assert.equal(r11.status, 400, 'página 11 é recusada');
  });

  test(`busca ponta a ponta: o texto das mensagens não aparece em resposta nem no banco (${modo})`, async (t) => {
    const a = await montar(modo, t, { contatos: [cliente(1), cliente(2)], mensagens: {
      'f1-user-1': [msg('m1', 'in', FRASE, '2026-12-21T15:00:00Z'), msg('m2', 'out', 'resposta do robo zebrafinal-robo', '2026-12-21T15:01:00Z')],
      'f1-user-2': [msg('m3', 'in', FRASE2, '2026-12-21T16:00:00Z')],
    } });
    assert.equal((await a.buscar(a.su.token, a.e1)).status, 200);
    const consultas = [
      `/empresas/${a.e1}/mia/conversas?de=2026-12-01&ate=2026-12-22`, `/empresas/${a.e1}/mia/resumo?de=2026-12-01&ate=2026-12-22`,
      `/empresas/${a.e1}/mia/palavras?de=2026-12-01&ate=2026-12-22`, `/empresas/${a.e1}/mia/estado`, `/empresas/${a.e1}/historico`,
    ];
    for (const c of consultas) await a.chamar('GET', c, a.su);
    await a.chamar('GET', `/empresas/${a.e1}/mia/resumo?de=2026-12-01&ate=2026-12-22`, { token: a.equipe });
    const palavras = (await a.chamar('GET', consultas[2], a.su)).corpo.palavras.map((p) => p.termo);
    assert.ok(palavras.includes('calabresa'), 'as palavras do cliente são contadas');
    for (const corpo of a.corpos) {
      assert.ok(!corpo.includes(FRASE) && !corpo.includes(FRASE2), 'frase inteira numa resposta');
      assert.ok(!corpo.includes('zebrafinal-robo'), 'texto do robô numa resposta');
    }
    if (a.pasta) {
      await a.store.fechar?.();
      for (const f of readdirSync(a.pasta)) {
        const bytes = readFileSync(join(a.pasta, f));
        for (const s of [FRASE, FRASE2, 'quero uma pizza', 'zebrafinal-robo']) assert.ok(!bytes.includes(s), `o texto "${s}" foi gravado em ${f}`);
      }
    }
  });
}
