'use strict';

// MIA (feature 008): rotas /empresas/:id/mia/* e contrato de banco, igual em memória, SQLite e D1.
// Tudo fictício: contatos e textos de teste, nenhuma chave real.
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { criarContexto, tratar } = require('../src/nucleo');
const { criarRepositorioMemoria } = require('../src/repositorio');
const { criarRepositorioSqlite } = require('../src/sqlite/repositorio');
const { plataformaWeb } = require('../src/plataforma');
const { abrirD1 } = require('./auxiliar/d1.cjs');

const SENHA = 'senha-forte-123';

const marca = require('node:crypto').randomUUID(); // marcador descartável da plataforma simulada

async function preparar(modo, t) {
  const relogio = { agora: Date.parse('2026-12-22T15:00:00Z') };
  const plat = { ...plataformaWeb(), agora: () => relogio.agora };
  let store;
  if (modo === 'd1') store = (await abrirD1(t)).abrir({ plat });
  else if (modo === 'memoria') store = criarRepositorioMemoria({ plat });
  else {
    const pasta = mkdtempSync(join(tmpdir(), 'chatflow-mia-'));
    store = criarRepositorioSqlite({ plat, caminho: join(pasta, 'a.sqlite') });
    t.after(async () => { try { await store.fechar?.(); } catch { /* já fechado */ } rmSync(pasta, { recursive: true, force: true }); });
  }
  const opcoes = { store, plat, tokens: { cliente: 'tcl', integracao: 'ti' }, adminSenha: 'admin-env' };
  let ctx = criarContexto(opcoes);
  const configurarBusca = (conversasChaves, conversasBuscar) => {
    ctx = criarContexto({ ...opcoes, conversasChaves, conversasBuscar, conversasBase: 'https://teste.invalid/api' });
  };
  const chamar = async (metodo, caminho, { token, corpo } = {}) => {
    const bytes = corpo === undefined ? null : new TextEncoder().encode(JSON.stringify(corpo));
    const r = await tratar({ metodo, url: caminho, ip: '127.0.0.1', corpo: bytes, headers: token ? { authorization: `Bearer ${token}` } : {} }, ctx);
    assert.ok(!JSON.stringify(r).includes(marca), 'resposta expôs a chave da plataforma');
    return { status: r.status, corpo: r.corpo };
  };
  const su = { token: 'ti' };
  const e1 = (await chamar('POST', '/empresas', { ...su, corpo: { nome: 'Alfa' } })).corpo.id;
  const e2 = (await chamar('POST', '/empresas', { ...su, corpo: { nome: 'Beta' } })).corpo.id;
  const chaveE1 = (await chamar('POST', `/empresas/${e1}/api/chave`, su)).corpo.chave;
  const login = async (nome, papel, empresas) => {
    const email = `${nome.toLowerCase()}@x.com`;
    assert.equal((await chamar('POST', '/usuarios', { ...su, corpo: { nome, email, papel, senha: SENHA, empresas } })).status, 201);
    return (await chamar('POST', '/login', { corpo: { email, senha: SENHA } })).corpo.token;
  };
  const gestor = await login('Gina', 'gestor', [e1]);
  const equipe = await login('Eli', 'equipe', [e1]);
  const ligar = (e, corpo = { ativo: true }) => chamar('PUT', `/empresas/${e}/mia/acesso`, { ...su, corpo });
  const enviar = (e, conversas, token = su.token) => chamar('POST', `/empresas/${e}/mia/conversas`, { token, corpo: { conversas } });
  return { chamar, login, configurarBusca, relogio, store, e1, e2, su, chaveE1, gestor, equipe, ligar, enviar };
}

const conv = (id, extra = {}) => ({ id, canal: 'whatsapp', inicio: '2026-12-20T15:00:00Z', mensagens: 5, desfecho: 'concluiu', contato: '+55 11 91234-0001', ...extra });
const AMOSTRA = () => [
  conv('a1', { termos: [{ termo: 'pizza', n: 3 }, { termo: 'pagamento', n: 1 }] }),
  conv('a2', { contato: '+55 11 91234-0002', canal: 'instagram', desfecho: 'desistiu', motivo: 'Preço', mensagens: 3, termos: [{ termo: 'pizza', n: 1 }, { termo: 'preço', n: 2 }] }),
  conv('a3', { contato: '+55 11 91234-0001', desfecho: 'reclamou', motivo: 'Demora', resumo: 'Pedido atrasou', inicio: '2026-12-21T12:00:00Z', mensagens: 8 }),
  conv('a4', { contato: '+55 11 91234-0003', desfecho: 'desistiu', motivo: 'preço', inicio: '2026-12-21T13:00:00Z', mensagens: 2 }),
  conv('a5', { contato: '+55 11 91234-0004', desfecho: 'em_andamento', mensagens: 1 }),
];

for (const modo of ['memoria', 'sqlite', 'd1']) {
  test(`MIA: busca exige módulo ativo, permissão, página válida e chave da empresa (${modo})`, async (t) => {
    const { e1, e2, gestor, equipe, chaveE1, ligar, chamar, configurarBusca } = await preparar(modo, t);
    let chamadas = 0;
    const buscar = async () => { chamadas++; throw new Error('chamada inesperada'); };
    const estado = (id) => chamar('GET', `/empresas/${id}/mia/estado`, { token: gestor });
    const pedir = (token, pagina = 1) => chamar('POST', `/empresas/${e1}/mia/buscar`, { token, corpo: { pagina } });
    configurarBusca(JSON.stringify({ [e1]: marca }), buscar);
    assert.equal((await pedir(gestor)).status, 404);
    await ligar(e1);
    assert.equal((await estado(e1)).corpo.buscaLigada, true);
    for (const token of [equipe, chaveE1]) assert.equal((await pedir(token)).status, 403);
    for (const pagina of [0, -1, 11, 1.5, '1', null, true]) assert.equal((await pedir(gestor, pagina)).status, 400);
    for (const json of [null, JSON.stringify({ [e2]: marca }), '{']) {
      configurarBusca(json, buscar);
      assert.equal((await estado(e1)).corpo.buscaLigada, false);
      assert.deepEqual(await pedir(gestor), { status: 409, corpo: { erro: 'A busca de conversas ainda não está ligada nesta empresa.' } });
    }
    assert.equal(chamadas, 0);
  });

  test(`MIA: ADM e Gestor buscam sem duplicar nem afetar outra empresa (${modo})`, async (t) => {
    const { e1, e2, gestor, login, ligar, chamar, configurarBusca, relogio } = await preparar(modo, t);
    const adm = await login('Ana', 'adm', []);
    await ligar(e1);
    await ligar(e2);
    const paginas = [];
    configurarBusca(JSON.stringify({ [e1]: marca }), async (url) => {
      const u = new URL(url);
      if (u.pathname.endsWith('/subscribers')) {
        const pagina = Number(u.searchParams.get('page'));
        paginas.push(pagina);
        return Response.json({ data: pagina === 1 ? [{ user_ns: 'contato1' }] : [] });
      }
      return Response.json({ data: [{ id: 1, ts: Date.parse('2026-12-22T14:00:00Z') / 1000, type: 'in', content: 'cardápio' }] });
    });
    const pedir = (token, pagina) => chamar('POST', `/empresas/${e1}/mia/buscar`, { token, corpo: { pagina } });
    const resumo = async (id) => (await chamar('GET', `/empresas/${id}/mia/resumo`, { token: adm })).corpo;
    const antes = await resumo(e2);
    const base = { pagina: 1, proxima: null, contatos: 1, recebidas: 1 };
    assert.deepEqual(await pedir(adm, 1), { status: 200, corpo: { ...base, criadas: 1, atualizadas: 0 } });
    relogio.agora += 2 * 60 * 1000;
    assert.deepEqual(await pedir(gestor, 1), { status: 200, corpo: { ...base, criadas: 0, atualizadas: 1 } });
    assert.deepEqual(await pedir(gestor, 10), { status: 200, corpo: { pagina: 10, proxima: null, contatos: 0, recebidas: 0, criadas: 0, atualizadas: 0 } });
    assert.deepEqual(paginas, [1, 1, 10]);
    assert.equal((await resumo(e1)).funil.total, 1);
    assert.deepEqual(await resumo(e2), antes);
  });

  test(`MIA: página 10 cheia sinaliza a próxima, mas a rota bloqueia a página 11 (${modo})`, async (t) => {
    const { e1, gestor, ligar, chamar, configurarBusca } = await preparar(modo, t);
    await ligar(e1);
    const contatos = Array.from({ length: 20 }, (_, i) => ({ user_ns: `contato${i + 181}` }));
    let chamadas = 0;
    configurarBusca(JSON.stringify({ [e1]: marca }), async (url) => {
      chamadas++;
      const u = new URL(url);
      const decima = u.pathname.endsWith('/subscribers') && u.searchParams.get('page') === '10';
      return Response.json({ data: decima ? contatos : [] });
    });
    const pedir = (pagina) => chamar('POST', `/empresas/${e1}/mia/buscar`, { token: gestor, corpo: { pagina } });
    const decima = await pedir(10);
    assert.equal(decima.status, 200);
    assert.equal(decima.corpo.pagina, 10);
    assert.equal(decima.corpo.contatos, 20);
    const antes = chamadas;
    assert.equal((await pedir(11)).status, 400);
    assert.equal(chamadas, antes, 'a página 11 não pode consultar a plataforma');
    assert.equal(decima.corpo.proxima, 11, 'a tela precisa avisar que há mais contatos');
  });

  test(`MIA: nova busca da mesma empresa só depois de 2 minutos do último início (${modo})`, async (t) => {
    const { e1, e2, su, gestor, ligar, chamar, configurarBusca, relogio } = await preparar(modo, t);
    await ligar(e1);
    await ligar(e2);
    let chamadas = 0; let falhar = false;
    configurarBusca(JSON.stringify({ [e1]: marca, [e2]: marca }), async () => { chamadas++; return falhar ? new Response(null, { status: 500 }) : Response.json({ data: [] }); });
    const pedir = async (e, token, pagina = 1) => (await chamar('POST', `/empresas/${e}/mia/buscar`, { token, corpo: { pagina } }));
    const recusa = { status: 503, corpo: { erro: 'Esta empresa acabou de ser atualizada. Tente de novo em 2 minutos.' } };
    assert.equal((await pedir(e1, gestor)).status, 200);
    assert.deepEqual(await pedir(e1, su.token), recusa, 'vale para a empresa, não para a pessoa');
    assert.equal(chamadas, 1, 'a recusa não consulta a plataforma');
    assert.equal((await pedir(e2, su.token)).status, 200, 'outra empresa não é afetada');
    for (const pagina of [2, 10]) assert.equal((await pedir(e1, gestor, pagina)).status, 200, 'as páginas seguintes não entram no limite');
    relogio.agora += 2 * 60 * 1000 - 1;
    assert.deepEqual(await pedir(e1, gestor), recusa);
    relogio.agora += 1;
    falhar = true;
    assert.equal((await pedir(e1, gestor)).status, 502, 'liberada em 2 minutos; a recusa não reinicia a contagem');
    falhar = false;
    assert.deepEqual(await pedir(e1, gestor), recusa, 'busca que falhou também conta como início');
  });

  test(`MIA: falhas da plataforma viram mensagens públicas sem a chave (${modo})`, async (t) => {
    const { e1, gestor, ligar, chamar, configurarBusca } = await preparar(modo, t);
    await ligar(e1);
    for (const [origem, status, erro] of [
      [401, 502, 'O ChatFlow recusou a chave desta empresa.'],
      [429, 503, 'Muitas buscas seguidas. Tente de novo em alguns minutos.'],
      [500, 502, 'Não foi possível buscar as conversas agora.'],
      [null, 502, 'Não foi possível buscar as conversas agora.'],
    ]) {
      configurarBusca(JSON.stringify({ [e1]: marca }), async () => {
        if (!origem) throw new Error(marca);
        return new Response(marca, { status: origem });
      });
      const r = await chamar('POST', `/empresas/${e1}/mia/buscar`, { token: gestor, corpo: { pagina: 1 } });
      assert.deepEqual(r, { status, corpo: { erro } });
    }
  });

  test(`MIA: parâmetros, quem lê e quem salva, ids estáveis, 409 e auditoria (${modo})`, async (t) => {
    const { chamar, e1, e2, su, gestor, equipe, chaveE1, ligar } = await preparar(modo, t);
    const rota = (e, r = 'parametros') => `/empresas/${e}/mia/${r}`;
    const ler = (token, e = e1) => chamar('GET', rota(e), { token });
    const salvar = (parametros, token = gestor, e = e1) => chamar('PUT', rota(e), { token, corpo: { parametros } });
    assert.equal((await ler(gestor)).status, 404, 'MIA desligada');
    await ligar(e1); await ligar(e2);
    const vazia = (await ler(gestor)).corpo;
    assert.deepEqual({ ...vazia, versao: typeof vazia.versao }, { parametros: [], instrucao: '', versao: 'string' });

    const p1 = { nome: 'Área externa', pergunta: 'Pediu mesa na área externa?', tipo: 'sim_nao' };
    const p2 = { nome: 'Lugar', pergunta: 'Qual lugar preferiu?', tipo: 'opcoes', opcoes: ['Salão', 'Balcão'], ativo: false };
    const criado = await salvar([p1, p2]);
    assert.equal(criado.status, 200);
    assert.deepEqual(criado.corpo.parametros, [{ id: 'p1', ...p1, opcoes: [], ativo: true }, { id: 'p2', ...p2 }]);
    assert.deepEqual((await ler(su.token)).corpo, criado.corpo, 'o GET devolve o mesmo corpo do PUT');
    const doFluxo = await ler(chaveE1);
    assert.equal(doFluxo.status, 200);
    assert.deepEqual(doFluxo.corpo, { parametros: [criado.corpo.parametros[0]], instrucao: criado.corpo.instrucao }, 'a chave recebe só os ativos');
    assert.match(doFluxo.corpo.instrucao, /^- p1: Pediu mesa/m);
    assert.ok(!doFluxo.corpo.instrucao.includes('p2'));

    assert.equal((await ler(equipe)).status, 403);
    for (const token of [equipe, chaveE1]) assert.equal((await salvar([], token)).status, 403);
    assert.equal((await chamar('GET', rota(e1, 'respostas'), { token: chaveE1 })).status, 403);
    assert.equal((await ler(chaveE1, e2)).status, 403, 'a chave só vale na própria empresa');

    const eventos = async () => (await chamar('GET', `/empresas/${e1}/historico`, su)).corpo.filter((e) => e.acao === 'mia_parametros_alterados');
    assert.equal((await eventos()).length, 1);
    assert.equal((await salvar(criado.corpo.parametros)).status, 200);
    assert.equal((await eventos()).length, 1, 'salvar sem mudança não audita');
    const [evento] = await eventos();
    assert.deepEqual([evento.entidade, evento.entidadeId], ['mia', 'parametros']);
    const nomes = (l) => (l?.parametros ?? l ?? []).map((p) => p.nome);
    assert.deepEqual([nomes(evento.antes), nomes(evento.depois)], [[], ['Área externa', 'Lugar']], 'a auditoria guarda a lista antes e depois');
    for (const lista of [[{ id: 'p9', ...p1 }], [{ ...p1, nome: ' ' }], [criado.corpo.parametros[0], criado.corpo.parametros[0]], Array(11).fill(p1), 'x']) {
      const r = await salvar(lista);
      assert.equal(r.status, 400);
      assert.equal(typeof r.corpo.erro, 'string');
    }
    assert.deepEqual((await ler(gestor)).corpo, criado.corpo, 'recusado não grava nada');

    // Duas pessoas editando: a lista velha não passa por cima da nova.
    const comVersao = (versao) => chamar('PUT', rota(e1), { token: gestor, corpo: { parametros: criado.corpo.parametros, versao } });
    assert.deepEqual(await comVersao(vazia.versao), { status: 409, corpo: { erro: 'As perguntas foram alteradas por outra pessoa. Recarregue antes de salvar.' } });
    assert.deepEqual((await ler(gestor)).corpo, criado.corpo, 'versão velha não grava nada');
    assert.equal((await comVersao(criado.corpo.versao)).status, 200);

    const semP2 = await salvar([criado.corpo.parametros[0], p2]);
    assert.deepEqual(semP2.corpo.parametros.map((p) => p.id), ['p1', 'p3'], 'id excluído não volta');
    assert.equal((await chamar('POST', rota(e1, 'conversas'), { token: chaveE1, corpo: { conversas: [conv('r1', { respostas: { p1: 'sim' } })] } })).status, 200);
    assert.notEqual(semP2.corpo.versao, criado.corpo.versao);
    const [a, b] = semP2.corpo.parametros;
    assert.deepEqual(await salvar([{ ...a, tipo: 'texto' }, b]), { status: 409, corpo: { erro: 'Este item já tem respostas. Crie outro no lugar.' } });
    assert.equal((await salvar([b, { ...a, nome: 'Fora', pergunta: 'Quis ficar fora?', ativo: false }])).status, 200, 'nome, pergunta, ativo e ordem são livres');
    const respostas = (await chamar('GET', rota(e1, 'respostas'), { token: gestor })).corpo.parametros;
    assert.deepEqual(respostas.map((p) => [p.id, p.respondidas]), [['p1', 1]], 'desligado aparece quando tem respostas; desligado sem respostas, não');
    assert.deepEqual((await ler(su.token, e2)).corpo.parametros, [], 'outra empresa não é afetada');
  });

  test(`MIA: respostas da IA nunca derrubam a conversa e a Equipe não vê texto livre (${modo})`, async (t) => {
    const { chamar, e1, su, gestor, equipe, chaveE1, ligar, enviar } = await preparar(modo, t);
    await ligar(e1);
    const nova = (tipo, extra = {}) => ({ nome: tipo, pergunta: `Pergunta ${tipo}?`, tipo, ...extra });
    await chamar('PUT', `/empresas/${e1}/mia/parametros`, { ...su, corpo: { parametros: [nova('sim_nao'), nova('opcoes', { opcoes: ['Salão', 'Balcão'] }), nova('texto')] } });
    const resumo = async (token = gestor) => (await chamar('GET', `/empresas/${e1}/mia/respostas`, { token })).corpo.parametros;
    const r = await enviar(e1, [
      conv('c1', { respostas: '```json\n{"p1":"Não","p2":"balcao","p3":"Queria rodízio"}\n```' }),
      conv('c2', { respostas: { p1: true, p2: 'varanda', p3: 'meu zap é 11 98765-4321', p9: 'x' } }),
      conv('c3', { respostas: '{"p1":' }),
      conv('c4'),
    ], chaveE1);
    assert.deepEqual(r, { status: 200, corpo: { recebidas: 4, criadas: 4, atualizadas: 0, respostasIgnoradas: 4 } });
    const [simNao, opcoes, texto] = await resumo();
    assert.deepEqual({ ...simNao, valores: [...simNao.valores].sort((x, y) => (x.valor < y.valor ? -1 : 1)) },
      { id: 'p1', nome: 'sim_nao', tipo: 'sim_nao', respondidas: 2, valores: [{ valor: 'nao', n: 1 }, { valor: 'sim', n: 1 }] });
    assert.deepEqual(opcoes, { id: 'p2', nome: 'opcoes', tipo: 'opcoes', respondidas: 1, valores: [{ valor: 'Balcão', n: 1 }] });
    assert.deepEqual(texto, { id: 'p3', nome: 'texto', tipo: 'texto', respondidas: 1, ultimas: [{ valor: 'Queria rodízio', dia: '2026-12-20' }] });
    const daEquipe = await resumo(equipe);
    assert.deepEqual(daEquipe[2], { id: 'p3', nome: 'texto', tipo: 'texto', respondidas: 1 });
    assert.ok(!JSON.stringify(daEquipe).includes('rodízio'));

    // Sem o campo, o retorno é o de sempre e as respostas ficam; ilegível não apaga; objeto substitui todas.
    assert.deepEqual((await enviar(e1, [conv('c1')])).corpo, { recebidas: 1, criadas: 0, atualizadas: 1 });
    assert.equal((await enviar(e1, [conv('c1', { respostas: 'não sei' })])).corpo.respostasIgnoradas, 1);
    assert.equal((await enviar(e1, [conv('c1', { respostas: null })])).corpo.respostasIgnoradas, 0);
    assert.equal((await resumo())[2].respondidas, 1);
    assert.equal((await enviar(e1, [conv('c1', { respostas: { p1: 'sim' } })])).corpo.respostasIgnoradas, 0);
    const depois = await resumo();
    assert.deepEqual(depois[0].valores, [{ valor: 'sim', n: 2 }]);
    assert.deepEqual([depois[1].respondidas, depois[2].respondidas], [0, 0]);
    await enviar(e1, [conv('c5', { canal: 'instagram', desfecho: 'desistiu', respostas: { p1: 'não' } })]);
    const filtrado = async (q) => (await chamar('GET', `/empresas/${e1}/mia/respostas?${q}`, { token: gestor })).corpo.parametros[0].valores;
    assert.deepEqual(await filtrado('canal=instagram'), [{ valor: 'nao', n: 1 }]);
    assert.deepEqual(await filtrado('desfecho=desistiu'), [{ valor: 'nao', n: 1 }]);
    assert.deepEqual(await filtrado('de=2026-12-01&ate=2026-12-02'), []);
    assert.equal((await chamar('GET', `/empresas/${e1}/mia/respostas?de=x`, { token: gestor })).status, 400);
  });

  test(`MIA: sem o módulo ligado tudo responde 404, exceto o estado (${modo})`, async (t) => {
    const { chamar, e1, su, ligar } = await preparar(modo, t);
    const estado = await chamar('GET', `/empresas/${e1}/mia/estado`, su);
    assert.equal(estado.status, 200);
    assert.deepEqual({ ativo: estado.corpo.ativo, retencaoDias: estado.corpo.retencaoDias }, { ativo: false, retencaoDias: 180 });
    for (const [m, c] of [['GET', 'resumo'], ['GET', 'palavras'], ['GET', 'conversas'], ['GET', 'acoes'], ['POST', 'conversas']]) {
      const r = await chamar(m, `/empresas/${e1}/mia/${c}`, { ...su, ...(m === 'POST' ? { corpo: { conversas: [conv('x')] } } : {}) });
      assert.equal(r.status, 404, `${m} ${c}`);
      assert.equal(r.corpo.erro, 'módulo não habilitado');
    }
    assert.equal((await ligar(e1)).status, 200);
    assert.equal((await chamar('GET', `/empresas/${e1}/mia/resumo`, su)).status, 200);
  });

  test(`MIA: só o ADM liga e desliga; desligar mantém os dados (${modo})`, async (t) => {
    const { chamar, e1, su, gestor, equipe, ligar, enviar } = await preparar(modo, t);
    assert.equal((await chamar('PUT', `/empresas/${e1}/mia/acesso`, { token: gestor, corpo: { ativo: true } })).status, 403);
    assert.equal((await chamar('PUT', `/empresas/${e1}/mia/acesso`, { token: equipe, corpo: { ativo: true } })).status, 403);
    assert.equal((await ligar(e1, { ativo: 'sim' })).status, 400);
    assert.equal((await ligar(e1, { ativo: true, retencaoDias: 5 })).status, 400);
    const ligada = await ligar(e1, { ativo: true, retencaoDias: 90 });
    assert.deepEqual({ ativo: ligada.corpo.ativo, retencaoDias: ligada.corpo.retencaoDias }, { ativo: true, retencaoDias: 90 });
    assert.equal((await enviar(e1, [conv('a1')])).status, 200);
    assert.equal((await ligar(e1, { ativo: false })).status, 200);
    assert.equal((await chamar('GET', `/empresas/${e1}/mia/resumo`, su)).status, 404);
    await ligar(e1, { ativo: true });
    assert.equal((await chamar('GET', `/empresas/${e1}/mia/resumo`, su)).corpo.funil.total, 1);
    const historico = (await chamar('GET', `/empresas/${e1}/historico`, su)).corpo;
    assert.deepEqual(historico.filter((e) => e.entidade === 'mia').map((e) => e.acao).sort(), ['mia_desligada', 'mia_ligada', 'mia_ligada']);
  });

  test(`MIA: ingestão é idempotente, tudo ou nada e não guarda o contato nem o texto (${modo})`, async (t) => {
    const { chamar, e1, su, ligar, enviar, store } = await preparar(modo, t);
    await ligar(e1);
    const r1 = await enviar(e1, AMOSTRA());
    assert.deepEqual(r1.corpo, { recebidas: 5, criadas: 5, atualizadas: 0 });
    const r2 = await enviar(e1, [conv('a1', { termos: [{ termo: 'pizza', n: 7 }] }), conv('novo', { contato: '55 11 98888-7777' })]);
    assert.deepEqual(r2.corpo, { recebidas: 2, criadas: 1, atualizadas: 1 });
    const ruim = await enviar(e1, [conv('b1'), conv('b2', { canal: 'fax' })]);
    assert.equal(ruim.status, 400);
    assert.match(ruim.corpo.erro, /conversas\[1\]/);
    const resumo = (await chamar('GET', `/empresas/${e1}/mia/resumo`, su)).corpo;
    assert.equal(resumo.funil.total, 6, 'o lote inválido não gravou b1');
    const palavras = (await chamar('GET', `/empresas/${e1}/mia/palavras`, su)).corpo.palavras;
    assert.deepEqual(palavras.find((p) => p.termo === 'pizza'), { termo: 'pizza', total: 8 }, 'reenvio de a1 substituiu os termos antigos (7) e somou a2 (1)');
    const lista = (await chamar('GET', `/empresas/${e1}/mia/conversas`, su)).corpo;
    const bruto = JSON.stringify(lista) + JSON.stringify(resumo);
    assert.doesNotMatch(bruto, /91234|98888|55 11/, 'nenhum telefone inteiro sai pela API');
    assert.ok(lista.itens.every((c) => /^…\d{4}$/.test(c.contato)));
    if (modo !== 'memoria') {
      const dump = JSON.stringify(await store.miaConversasListar(e1, { de: '2026-01-01', ate: '2026-12-31' }, { limite: 100 }));
      assert.doesNotMatch(dump, /5511912340001|91234/);
    }
  });

  test(`MIA: funil, canais, usuários, motivos e período no fuso da empresa (${modo})`, async (t) => {
    const { chamar, e1, su, ligar, enviar } = await preparar(modo, t);
    await ligar(e1);
    await enviar(e1, AMOSTRA());
    const r = (await chamar('GET', `/empresas/${e1}/mia/resumo?de=2026-12-20&ate=2026-12-22`, su)).corpo;
    assert.deepEqual(r.funil, { total: 5, concluiu: 1, desistiu: 2, reclamou: 1, emAndamento: 1 });
    assert.deepEqual(r.taxas, { concluiu: 20, desistiu: 40, reclamou: 20, emAndamento: 20 });
    assert.deepEqual(r.canais, [{ canal: 'whatsapp', total: 4 }, { canal: 'instagram', total: 1 }]);
    assert.equal(r.usuarios.distintos, 4);
    assert.equal(r.usuarios.novos, 4);
    assert.deepEqual(r.usuarios.ranking[0], { contato: '…0001', conversas: 2, mensagens: 13 });
    assert.deepEqual(r.serie.map((d) => d.dia), ['2026-12-20', '2026-12-21', '2026-12-22']);
    assert.deepEqual(r.serie.map((d) => d.conversas), [3, 2, 0]);
    const zap = (await chamar('GET', `/empresas/${e1}/mia/resumo?canal=instagram`, su)).corpo;
    assert.equal(zap.funil.total, 1);
    const motivos = (await chamar('GET', `/empresas/${e1}/mia/motivos?tipo=desistiu`, su)).corpo.motivos;
    assert.deepEqual(motivos, [{ motivo: 'Preço', total: 2 }], 'Preço e preço contam juntos');
    assert.deepEqual((await chamar('GET', `/empresas/${e1}/mia/motivos?tipo=reclamou`, su)).corpo.motivos, [{ motivo: 'Demora', total: 1 }]);
    assert.equal((await chamar('GET', `/empresas/${e1}/mia/motivos?tipo=outro`, su)).status, 400);
    assert.equal((await chamar('GET', `/empresas/${e1}/mia/resumo?de=2026-12-22&ate=2026-12-01`, su)).status, 400);
    const so = (await chamar('GET', `/empresas/${e1}/mia/conversas?desfecho=desistiu&motivo=PREÇO`, su)).corpo;
    assert.equal(so.total, 2);
    assert.deepEqual(so.itens.map((c) => c.id).sort(), ['a2', 'a4']);
    // Novos x recorrentes: quem já tinha conversa antes do período não é novo.
    await enviar(e1, [conv('antigo', { contato: '+55 11 91234-0001', inicio: '2026-12-01T12:00:00Z', dia: undefined })]);
    const rec = (await chamar('GET', `/empresas/${e1}/mia/resumo?de=2026-12-20&ate=2026-12-22`, su)).corpo.usuarios;
    assert.deepEqual({ distintos: rec.distintos, novos: rec.novos, recorrentes: rec.recorrentes }, { distintos: 4, novos: 3, recorrentes: 1 });
  });

  test(`MIA: camadas, isolamento entre empresas e chave de ingestão (${modo})`, async (t) => {
    const { chamar, e1, e2, su, gestor, equipe, chaveE1, ligar, enviar } = await preparar(modo, t);
    await ligar(e1);
    await ligar(e2);
    await enviar(e1, AMOSTRA());
    await enviar(e2, [conv('so-da-beta')]);
    // Equipe: números e rankings, nunca conversas nem ações.
    assert.equal((await chamar('GET', `/empresas/${e1}/mia/resumo`, { token: equipe })).status, 200);
    assert.equal((await chamar('GET', `/empresas/${e1}/mia/palavras`, { token: equipe })).status, 200);
    assert.equal((await chamar('GET', `/empresas/${e1}/mia/conversas`, { token: equipe })).status, 403);
    assert.equal((await chamar('GET', `/empresas/${e1}/mia/acoes`, { token: equipe })).status, 403);
    assert.equal((await chamar('POST', `/empresas/${e1}/mia/contatos/apagar`, { token: equipe, corpo: { contato: '1' } })).status, 403);
    assert.equal((await chamar('GET', `/empresas/${e1}/mia/conversas`, { token: gestor })).status, 200);
    // Usuário só enxerga as empresas liberadas para ele.
    assert.equal((await chamar('GET', `/empresas/${e2}/mia/resumo`, { token: gestor })).status, 403);
    // A chave da empresa só envia e só para a própria empresa.
    assert.equal((await enviar(e1, [conv('via-chave')], chaveE1)).status, 200);
    assert.equal((await chamar('GET', `/empresas/${e1}/mia/resumo`, { token: chaveE1 })).status, 403);
    assert.equal((await enviar(e2, [conv('invasao')], chaveE1)).status, 403);
    assert.equal((await chamar('GET', `/empresas/${e2}/mia/resumo`, su)).corpo.funil.total, 1);
    assert.equal((await chamar('GET', `/empresas/${e1}/mia/resumo`)).status, 401);
  });

  test(`MIA: ações de melhoria, apagar contato e exclusão da empresa (${modo})`, async (t) => {
    const { chamar, e1, su, gestor, equipe, ligar, enviar, store } = await preparar(modo, t);
    await ligar(e1);
    await enviar(e1, AMOSTRA());
    const a = await chamar('POST', `/empresas/${e1}/mia/acoes`, { token: gestor, corpo: { descricao: 'Avisar o prazo no início', motivo: 'Demora', responsavel: 'Gina' } });
    assert.equal(a.status, 201);
    assert.equal(a.corpo.status, 'aberta');
    assert.equal((await chamar('POST', `/empresas/${e1}/mia/acoes`, { token: gestor, corpo: { descricao: '' } })).status, 400);
    assert.equal((await chamar('PATCH', `/empresas/${e1}/mia/acoes/inexistente`, { token: gestor, corpo: { status: 'feita' } })).status, 404);
    const feita = await chamar('PATCH', `/empresas/${e1}/mia/acoes/${a.corpo.id}`, { token: gestor, corpo: { status: 'feita' } });
    assert.equal(feita.corpo.status, 'feita');
    assert.ok(feita.corpo.concluidaEm);
    assert.deepEqual((await chamar('GET', `/empresas/${e1}/mia/resumo`, { token: equipe })).corpo.acoes, { abertas: 0, feitas: 1 });
    const reaberta = await chamar('PATCH', `/empresas/${e1}/mia/acoes/${a.corpo.id}`, { token: gestor, corpo: { status: 'aberta' } });
    assert.equal(reaberta.corpo.concluidaEm, null);
    // Direito de exclusão: apaga todas as conversas do contato, e só dele.
    const ap = await chamar('POST', `/empresas/${e1}/mia/contatos/apagar`, { token: gestor, corpo: { contato: '(11) 91234-0001', } });
    assert.equal(ap.status, 200);
    assert.equal(ap.corpo.apagadas, 0, 'sem o +55 é outro número');
    const ap2 = await chamar('POST', `/empresas/${e1}/mia/contatos/apagar`, { token: gestor, corpo: { contato: '5511912340001' } });
    assert.equal(ap2.corpo.apagadas, 2, 'a1 e a3 são do mesmo contato, mesmo escrito de outro jeito');
    assert.equal((await chamar('GET', `/empresas/${e1}/mia/resumo`, su)).corpo.funil.total, 3);
    const hist = (await chamar('GET', `/empresas/${e1}/historico`, su)).corpo.filter((e) => e.entidade === 'mia');
    assert.ok(hist.some((e) => e.acao === 'contato_apagado'));
    assert.doesNotMatch(JSON.stringify(hist), /5511912340001|91234-0001/, 'o histórico guarda só o final do contato');
    // Ao excluir a empresa, a MIA some junto (mesmo efeito do ON DELETE CASCADE).
    await store.empresaExcluir(e1, { empresaId: e1, entidade: 'empresa', entidadeId: e1, acao: 'excluida', papel: 'adm', antes: {}, depois: null });
    assert.equal(await store.miaAcessoObter(e1), null);
    assert.equal((await store.miaConversasListar(e1, { de: '2026-01-01', ate: '2026-12-31' })).total, 0);
    assert.deepEqual(await store.miaAcaoListar(e1), []);
  });

  test(`MIA: retenção apaga o vencido na próxima ingestão (${modo})`, async (t) => {
    const { chamar, e1, su, ligar, enviar } = await preparar(modo, t);
    await ligar(e1, { ativo: true, retencaoDias: 30 });
    const antiga = conv('velha', { inicio: '2026-10-01T12:00:00Z' });
    assert.equal((await enviar(e1, [antiga, conv('nova')])).status, 200);
    const total = async () => (await chamar('GET', `/empresas/${e1}/mia/resumo?de=2026-09-01&ate=2026-12-22`, su)).corpo.funil.total;
    assert.equal(await total(), 1, 'a conversa de outubro passa de 30 dias e já foi apagada');
  });

  test(`MIA: resumo traz ultimaRecebidaEm (null sem conversa, avança no reenvio, ignora período e canal, Equipe vê) (${modo})`, async (t) => {
    const { chamar, relogio, e1, e2, su, equipe, ligar, enviar } = await preparar(modo, t);
    await ligar(e1); await ligar(e2);
    const ler = async (caminho = '', token = su.token) => (await chamar('GET', `/empresas/${e1}/mia/resumo${caminho}`, { token })).corpo;
    const vazio = await ler();
    assert.equal(vazio.ultimaRecebidaEm, null, 'sem conversa a data é null');
    assert.ok('ultimaRecebidaEm' in vazio);
    assert.equal((await enviar(e1, [conv('u1')])).status, 200);
    const primeira = (await ler()).ultimaRecebidaEm;
    assert.equal(typeof primeira, 'string');
    assert.ok(!Number.isNaN(Date.parse(primeira)));
    relogio.agora += 60 * 60 * 1000;
    assert.equal((await enviar(e1, [conv('u1')])).status, 200);
    const segunda = (await ler()).ultimaRecebidaEm;
    assert.ok(Date.parse(segunda) > Date.parse(primeira), 'reenviar o mesmo id avança a data');
    assert.equal((await ler('?de=2020-01-01&ate=2020-01-02')).ultimaRecebidaEm, segunda, 'período sem conversas não muda a data');
    assert.equal((await ler('?canal=instagram')).ultimaRecebidaEm, segunda, 'canal sem conversas não muda a data');
    assert.equal((await ler('', equipe)).ultimaRecebidaEm, segunda, 'a Equipe também recebe o campo');
    const outra = (await chamar('GET', `/empresas/${e2}/mia/resumo`, su)).corpo;
    assert.equal(outra.ultimaRecebidaEm, null, 'outra empresa não interfere');
    const { ultimaRecebidaEm, ...resto } = await ler();
    assert.ok(['periodo', 'funil', 'taxas', 'canais', 'usuarios', 'serie', 'acoes'].every((k) => k in resto), 'campos atuais continuam');
  });

  test(`MIA: rotas atuais seguem iguais (empresa e lista sem campo novo) (${modo})`, async (t) => {
    const { chamar, e1, su, ligar } = await preparar(modo, t);
    const antes = JSON.stringify((await chamar('GET', `/empresas/${e1}`, su)).corpo) + JSON.stringify((await chamar('GET', '/empresas', su)).corpo);
    await ligar(e1);
    const depois = JSON.stringify((await chamar('GET', `/empresas/${e1}`, su)).corpo) + JSON.stringify((await chamar('GET', '/empresas', su)).corpo);
    assert.equal(depois, antes);
    assert.doesNotMatch(depois, /mia/i);
  });
}
