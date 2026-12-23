'use strict';

// TASK-037 — plano 5a9069f e revisões 7705f97 e 697a98f, sem consultar a implementação.
// DÚVIDAS
// - Não há ordem definida para valores nem regra para categorias sem ocorrências.
//   Comparamos contagens positivas por valor e o conjunto das dez mais recentes.
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { criarContexto, tratar } = require('../src/nucleo');
const { criarRepositorioMemoria } = require('../src/repositorio');
const { criarRepositorioSqlite } = require('../src/sqlite/repositorio');
const { plataformaWeb } = require('../src/plataforma');

const parametro = (extra = {}) => ({
  nome: 'Varanda', pergunta: 'Pediu varanda?', tipo: 'sim_nao', opcoes: [], ativo: true, ...extra,
});
const lista = () => parametro({ nome: 'Bebida', pergunta: 'Qual bebida?', tipo: 'opcoes', opcoes: ['Água', 'Café'] });
const texto = () => parametro({ nome: 'Ideia', pergunta: 'Qual a sugestão?', tipo: 'texto' });
const conv = (id, respostas, extra = {}) => ({
  id, canal: 'whatsapp', inicio: '2026-12-20T15:00:00Z', mensagens: 3,
  desfecho: 'concluiu', contato: '5511912340001', respostas, ...extra,
});

async function montar(modo, t) {
  let agora = Date.parse('2026-12-22T15:00:00Z');
  const plat = { ...plataformaWeb(), agora: () => agora };
  let store, arquivo;
  if (modo === 'memoria') store = criarRepositorioMemoria({ plat });
  else {
    const pasta = mkdtempSync(join(tmpdir(), 'mia-parametros-'));
    arquivo = join(pasta, 'teste.sqlite');
    store = criarRepositorioSqlite({ plat, caminho: arquivo });
    t.after(async () => {
      try { await store.fechar?.(); } finally { rmSync(pasta, { recursive: true, force: true }); }
    });
  }
  const adm = 'integracao-teste';
  const opcoes = { store, plat, agora: plat.agora, adminSenha: 'admin-env',
    tokens: { cliente: 'cliente-teste', integracao: adm } };
  const ctx = criarContexto(opcoes);
  async function api(metodo, url, corpo, token = adm) {
    return tratar({ metodo, url, ip: '127.0.0.1', headers: token ? { authorization: 'Bearer ' + token } : {},
      corpo: corpo === undefined ? null : new TextEncoder().encode(JSON.stringify(corpo)) }, ctx);
  }
  async function ok(...args) {
    const r = await api(...args);
    assert.ok(r.status >= 200 && r.status < 300, args[0] + ' ' + args[1] + ' retornou ' + r.status);
    return r.corpo;
  }
  async function empresa(nome) {
    const { id } = await ok('POST', '/empresas', { nome });
    const raiz = '/empresas/' + id;
    const mia = raiz + '/mia/';
    await ok('PUT', mia + 'acesso', { ativo: true, retencaoDias: 30 });
    return {
      id, raiz, mia,
      put: (parametros, token, versao) => api('PUT', mia + 'parametros', { parametros, versao }, token),
      async salvar(parametros, token, versao) {
        const r = await this.put(parametros, token, versao);
        assert.equal(r.status, 200, 'PUT ' + mia + 'parametros');
        assert.ok(Array.isArray(r.corpo.parametros));
        assert.equal(typeof r.corpo.instrucao, 'string');
        assert.ok(r.corpo.versao != null && r.corpo.versao !== '', 'PUT sem versão');
        assert.deepEqual(r.corpo, await this.ler(), 'PUT deve retornar o mesmo corpo do GET administrativo');
        return r.corpo;
      },
      ler: token => ok('GET', mia + 'parametros', undefined, token),
      enviar: (conversas, token) => ok('POST', mia + 'conversas', { conversas }, token),
      respostas: async (filtro = 'de=2026-12-01&ate=2026-12-22', token) => {
        const r = await ok('GET', mia + 'respostas?' + filtro, undefined, token);
        assert.ok(Array.isArray(r.parametros));
        return r.parametros;
      },
      historico: () => ok('GET', raiz + '/historico'),
      chave: async () => {
        const { chave } = await ok('POST', raiz + '/api/chave');
        assert.ok(chave?.startsWith('k1_'));
        return chave;
      },
    };
  }
  async function login(papel, empresas) {
    const email = papel + '@example.invalid';
    const senha = require('node:crypto').randomUUID();
    await ok('POST', '/usuarios', { nome: 'Teste ' + papel, papel, empresas, email, senha });
    const { token } = await ok('POST', '/login', { email, senha });
    assert.ok(token);
    return token;
  }
  return { opcoes, a: await empresa('Alfa'), empresa, login, api, ok, store, arquivo,
    dias: n => { agora += n * 86400000; } };
}

async function invalido(a, itens, motivo) {
  const antes = await a.ler();
  const r = await a.put(itens);
  assert.equal(r.status, 400, motivo);
  assert.equal(typeof r.corpo.erro, 'string');
  assert.ok(r.corpo.erro.trim());
  assert.deepEqual(await a.ler(), antes, motivo);
}

function contagens(p, esperado) {
  assert.equal(p.respondidas, Object.values(esperado).reduce((s, n) => s + n, 0));
  const pares = p.valores.filter(v => v.n !== 0).map(v => [v.valor, v.n]);
  assert.deepEqual(pares.sort(), Object.entries(esperado).sort());
}

// O segundo arquivo importa somente a montagem, sem registrar a bateria duas vezes.
module.exports = { montar, parametro, lista, texto, conv, contagens };
if (require.main === module) for (const modo of ['memoria', 'sqlite']) {
  const caso = (nome, executar) => test('MIA contrato | ' + nome + ' (' + modo + ')', async t => executar(await montar(modo, t)));

  caso('lista completa, ids estáveis, exclusão total sem reciclar ids', async ({ a, login }) => {
    const adm = await login('adm', []);
    assert.deepEqual((await a.ler(adm)).parametros, []);
    await a.salvar([parametro(), lista()], adm);
    const { parametros } = await a.ler(adm);
    assert.deepEqual(parametros, [parametro({ id: 'p1' }), { ...lista(), id: 'p2' }]);
    await a.salvar([]);
    assert.deepEqual((await a.ler()).parametros, []);
    await a.salvar([texto()]);
    assert.deepEqual((await a.ler()).parametros.map(p => p.id), ['p3']);
    for (const id of ['p1', 'p999']) await invalido(a, [parametro({ id })], id);
  });

  caso('auditoria traz as duas listas e não registra PUT idêntico', async ({ a }) => {
    const eventos = async () => (await a.historico()).filter(e => e.entidade === 'mia' &&
      e.entidadeId === 'parametros' && e.acao === 'mia_parametros_alterados');
    const inicial = (await eventos()).length;
    const { parametros } = await a.salvar([parametro()]);
    const novo = await a.salvar([{ ...parametros[0], nome: 'Área aberta' }, lista()]);
    const registros = await eventos();
    assert.equal(registros.length, inicial + 2);
    const evento = registros.find(e => (e.depois?.parametros ?? e.depois)?.length === 2);
    assert.ok(evento);
    assert.deepEqual(evento.antes?.parametros ?? evento.antes, parametros);
    assert.deepEqual(evento.depois?.parametros ?? evento.depois, novo.parametros);
    const quantidade = (await a.historico()).length;
    assert.deepEqual(await a.salvar(novo.parametros), novo);
    assert.equal((await a.historico()).length, quantidade);
  });

  caso('ADM e Gestor editam a mesma versão e a gravação antiga não sobrescreve a nova', async ({ a, login }) => {
    const adm = await login('adm', []);
    const gestor = await login('gestor', [a.id]);
    const inicial = await a.salvar([parametro(), lista()], adm);
    const copia = await a.ler(gestor);
    assert.deepEqual(copia, inicial);
    const [p, q] = inicial.parametros;
    const salvo = await a.salvar([{ ...p, nome: 'Jardim' }, q], adm, inicial.versao);
    assert.notEqual(salvo.versao, inicial.versao);
    const conflito = await a.put([q, p], gestor, copia.versao);
    assert.equal(conflito.status, 409);
    assert.equal(conflito.corpo.erro, 'As perguntas foram alteradas por outra pessoa. Recarregue antes de salvar.');
    assert.deepEqual(await a.ler(adm), salvo);
    const inativo = await a.salvar([{ ...salvo.parametros[0], ativo: false }, q], gestor, salvo.versao);
    assert.notEqual(inativo.versao, salvo.versao);
    const editado = await a.salvar([{ ...inativo.parametros[0], nome: 'Jardim B' }, q], gestor, inativo.versao);
    assert.notEqual(editado.versao, inativo.versao, 'até os inativos entram na versão');
    const ordem = await a.salvar([...editado.parametros].reverse(), adm, editado.versao);
    assert.notEqual(ordem.versao, editado.versao);
    assert.deepEqual(await a.salvar(ordem.parametros, gestor, ordem.versao), ordem);
  });

  caso('normaliza pontas antes de medir nome, pergunta e opções', async ({ a }) => {
    const valor = { ...lista(), nome: 'N'.repeat(40), pergunta: 'P'.repeat(300), opcoes: ['A'.repeat(40), 'B'] };
    const envolver = s => '  \n' + s + '\r\n  ';
    const salvo = await a.salvar([{ ...valor, nome: envolver(valor.nome), pergunta: envolver(valor.pergunta),
      opcoes: valor.opcoes.map(envolver) }]);
    assert.deepEqual(salvo.parametros, [{ ...valor, id: 'p1' }]);
  });

  caso('aceita limites inclusivos de nome, pergunta, quantidade e opções', async ({ a }) => {
    const itens = [parametro({ nome: 'A', pergunta: '?' }),
      parametro({ nome: 'B'.repeat(40), pergunta: 'C'.repeat(300) }), lista(),
      { ...lista(), nome: 'Dez', opcoes: Array.from({ length: 10 }, (_, i) => String(i).repeat(40)) },
      ...Array.from({ length: 6 }, (_, i) => parametro({ nome: 'Item ' + i }))];
    await a.salvar(itens);
    assert.deepEqual((await a.ler()).parametros, itens.map((p, i) => ({ ...p, id: 'p' + (i + 1) })));
  });

  caso('rejeita limites inválidos sem substituir a configuração anterior', async ({ a }) => {
    await a.salvar([parametro()]);
    const [atual] = (await a.ler()).parametros;
    const invalidos = [
      ['id repetido', [atual, { ...atual, nome: 'Outra' }]],
      ['nome vazio', [parametro({ nome: '' })]], ['nome 41', [parametro({ nome: 'a'.repeat(41) })]],
      ['pergunta vazia', [parametro({ pergunta: '' })]], ['pergunta 301', [parametro({ pergunta: 'a'.repeat(301) })]],
      ['tipo inválido', [parametro({ tipo: 'numero' })]],
      ['11 itens', Array.from({ length: 11 }, (_, i) => parametro({ nome: 'Pergunta ' + i }))],
      ...[[], ['A'], ['Café', 'CAFÉ'], ['A', 'b'.repeat(41)], Array.from({ length: 11 }, (_, i) => 'V' + i)]
        .map(opcoes => ['opções ' + JSON.stringify(opcoes), [{ ...lista(), opcoes }]]),
    ];
    for (const [nome, itens] of invalidos) await invalido(a, itens, nome);
    const salvo = await a.salvar([atual, texto()]);
    assert.equal(salvo.parametros[1].id, 'p2', 'PUT inválido não consome a sequência');
  });

  caso('respostas travam tipo e opções, mas permitem editar e reordenar', async ({ a }) => {
    await a.salvar([parametro(), lista()]);
    const [p, q] = (await a.ler()).parametros;
    await a.enviar([conv('c1', { p1: true, p2: 'agua' })]);
    for (const itens of [[{ ...p, tipo: 'texto' }, q], [p, { ...q, opcoes: ['Água', 'Suco'] }]]) {
      const r = await a.put(itens);
      assert.equal(r.status, 409);
      assert.equal(r.corpo.erro, 'Este item já tem respostas. Crie outro no lugar.');
      assert.deepEqual((await a.ler()).parametros, [p, q]);
    }
    const novos = [q, { ...p, nome: 'Jardim', pergunta: 'Pediu jardim?', ativo: false }];
    await a.salvar(novos);
    assert.deepEqual((await a.ler()).parametros, novos);
    const inativo = (await a.respostas()).find(x => x.id === p.id);
    assert.equal(inativo.nome, 'Jardim');
    contagens(inativo, { sim: 1 });
  });

  caso('objeto, JSON puro e cercado, booleanos, acentos e grafia das opções', async ({ a }) => {
    await a.salvar([parametro(), lista()]);
    const r = await a.enviar([
      conv('a', { p1: true, p2: 'AGUA' }), conv('b', JSON.stringify({ p1: 'NÃO', p2: 'cafe' })),
      conv('c', '```json\n{"p1":false,"p2":"ÁGUA"}\n```'), conv('d', '```\n{"p1":"SIM","p2":"CAFE"}\n```'),
      conv('e', { p1: 'nao' }),
    ], await a.chave());
    assert.equal(r.criadas, 5);
    assert.equal(r.respostasIgnoradas, 0);
    const ps = await a.respostas();
    contagens(ps.find(p => p.id === 'p1'), { sim: 2, nao: 3 });
    contagens(ps.find(p => p.id === 'p2'), { 'Água': 2, 'Café': 2 });
  });

  caso('JSON quebrado e respostas inválidas preservam a conversa e os pares válidos', async ({ a, ok }) => {
    await a.salvar([parametro(), lista(), texto(), parametro({ nome: 'Antigo', ativo: false })]);
    const entradas = ['{quebrado', { p999: 'sim', p1: true }, { p4: true, p1: true },
      { p1: 'talvez', p2: 'agua' }, { p2: 'leite', p1: true }];
    for (const [i, respostas] of entradas.entries()) {
      const r = await a.enviar([conv('c' + i, respostas)]);
      assert.equal(r.criadas, 1);
      assert.equal(r.respostasIgnoradas, 1, 'entrada ' + i);
    }
    assert.equal((await ok('GET', a.mia + 'conversas')).total, entradas.length);
    const ps = await a.respostas();
    contagens(ps.find(p => p.id === 'p1'), { sim: 3 });
    contagens(ps.find(p => p.id === 'p2'), { 'Água': 1 });
    assert.equal(ps.find(p => p.id === 'p3').respondidas, 0);
    assert.equal(ps.find(p => p.id === 'p4')?.respondidas ?? 0, 0);
  });

  caso('texto converte número finito, filtra dados pessoais e rejeita os demais tipos', async ({ a, ok }) => {
    await a.salvar([parametro(), lista(), texto()]);
    const aceita = await a.enviar([conv('numero', { p3: 123, p1: true })]);
    assert.equal(aceita.criadas, 1);
    assert.equal(aceita.respostasIgnoradas, 0);

    const rejeitados = [12345678, true, {}, [], null];
    for (const [i, valor] of rejeitados.entries()) {
      const r = await a.enviar([conv('invalida' + i, { p3: valor })]);
      assert.equal(r.criadas, 1);
      assert.equal(r.respostasIgnoradas, 1, 'texto inválido: ' + JSON.stringify(valor));
    }
    assert.equal((await ok('GET', a.mia + 'conversas')).total, 1 + rejeitados.length);
    const ps = await a.respostas();
    contagens(ps.find(p => p.id === 'p1'), { sim: 1 });
    const sugestao = ps.find(p => p.id === 'p3');
    assert.equal(sugestao.respondidas, 1);
    assert.deepEqual(sugestao.ultimas.map(u => u.valor), ['123']);
  });

  caso('reenviar sem respostas preserva, com respostas substitui inclusive por objeto vazio', async ({ a }) => {
    await a.salvar([parametro(), lista()]);
    await a.enviar([conv('a', { p1: true, p2: 'cafe' })]);
    const semCampo = await a.enviar([conv('a', undefined, { mensagens: 8 })]);
    assert.deepEqual(semCampo, { recebidas: 1, criadas: 0, atualizadas: 1 });
    let ps = await a.respostas();
    contagens(ps.find(p => p.id === 'p1'), { sim: 1 });
    contagens(ps.find(p => p.id === 'p2'), { 'Café': 1 });
    await a.enviar([conv('a', { p1: false })]);
    ps = await a.respostas();
    contagens(ps.find(p => p.id === 'p1'), { nao: 1 });
    assert.equal(ps.find(p => p.id === 'p2').respondidas, 0);
    await a.enviar([conv('a', {})]);
    assert.ok((await a.respostas()).every(p => p.respondidas === 0));
  });

  caso('nulo, texto vazio e JSON ilegível não apagam respostas anteriores', async ({ a }) => {
    await a.salvar([parametro()]);
    const lote = await a.enviar([conv('b'), conv('a', { p1: true })]);
    assert.equal(lote.respostasIgnoradas, 0);
    for (const valor of [null, '', '{quebrado']) {
      const r = await a.enviar([conv('a', valor)]);
      assert.equal(r.atualizadas, 1);
      assert.ok(Number.isInteger(r.respostasIgnoradas));
      if (valor === '{quebrado') assert.equal(r.respostasIgnoradas, 1);
      contagens((await a.respostas())[0], { sim: 1 });
    }
  });

  caso('JSON da IA com aspas, quebra de linha e cerca de código preserva a conversa', async ({ a, ok }) => {
    await a.salvar([texto()]);
    const conteudo = JSON.stringify({ p1: 'Pediu "varanda"\ncom sombra' }, null, 2);
    const r = await a.enviar([conv('ia', '```json\n' + conteudo + '\n```')], await a.chave());
    assert.equal(r.criadas, 1);
    assert.equal(r.respostasIgnoradas, 0);
    assert.equal((await ok('GET', a.mia + 'conversas')).total, 1);
    assert.equal((await a.respostas())[0].respondidas, 1);
  });

  caso('busca direta não expõe respostasIgnoradas', async ({ a, opcoes }) => {
    const ctx = criarContexto({ ...opcoes, conversasBase: 'https://teste.invalid/api',
      conversasChaves: JSON.stringify({ [a.id]: require('node:crypto').randomUUID() }),
      conversasBuscar: async () => Response.json({ data: [] }) });
    const r = await tratar({ metodo: 'POST', url: a.mia + 'buscar', ip: '127.0.0.1',
      headers: { authorization: 'Bearer ' + opcoes.tokens.integracao },
      corpo: new TextEncoder().encode(JSON.stringify({ pagina: 1 })) }, ctx);
    assert.equal(r.status, 200);
    assert.ok(!Object.hasOwn(r.corpo, 'respostasIgnoradas'));
  });

  caso('agregado respeita datas, canal e desfecho isolados e combinados', async ({ a }) => {
    await a.salvar([parametro()]);
    await a.enviar([
      conv('a', { p1: true }),
      conv('b', { p1: false }, { canal: 'instagram', desfecho: 'desistiu' }),
      conv('c', { p1: false }, { inicio: '2026-12-21T15:00:00Z' }),
    ]);
    for (const [periodo, esperado] of [
      ['de=2026-12-20&ate=2026-12-21', { sim: 1, nao: 2 }],
      ['de=2026-12-21&ate=2026-12-21', { nao: 1 }],
      ['de=2026-12-20&ate=2026-12-20', { sim: 1, nao: 1 }],
      ['de=2026-12-20&ate=2026-12-21&canal=whatsapp', { sim: 1, nao: 1 }],
      ['de=2026-12-20&ate=2026-12-21&desfecho=desistiu', { nao: 1 }],
      ['de=2026-12-20&ate=2026-12-20&canal=whatsapp&desfecho=concluiu', { sim: 1 }],
    ]) contagens((await a.respostas(periodo))[0], esperado);
  });
}
