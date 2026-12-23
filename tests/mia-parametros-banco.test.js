'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, readFileSync, readdirSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { criarRepositorioMemoria } = require('../src/repositorio');
const { criarRepositorioSqlite } = require('../src/sqlite/repositorio');
const { plataformaWeb } = require('../src/plataforma');
const { abrirD1 } = require('./auxiliar/d1.cjs');

const { criarStoreD1 } = require('../src/d1/repositorio');

const agora = '2026-12-23T15:00:00.000Z';
const periodo = { de: '2026-12-20', ate: '2026-12-23' };
const empresa = (id) => ({ id, nome: id, agente: 'ag-' + id, ambientes: [] });
const item = (nome, tipo = 'sim_nao', opcoes = []) => ({ nome, pergunta: nome + '?', tipo, opcoes, ativo: true });
const mesa = item('Mesa externa');
const turno = item('Turno', 'opcoes', ['Noite', 'Tarde', 'Manhã']);
const texto = item('Sugestão', 'texto');
const conversa = (id, respostas, inicio = agora, extra = {}) => ({
  id, respostas, inicio, dia: inicio.slice(0, 10), canal: 'whatsapp', fim: null, mensagens: 3,
  desfecho: 'concluiu', motivo: null, resumo: null, contatoHash: 'h-' + id, contatoFinal: '1234', termos: [], ...extra,
});

async function preparar(modo, t) {
  const plat = plataformaWeb();
  let store, contar;
  const sql = `SELECT (SELECT COUNT(*) FROM mia_parametros) AS parametros,
    (SELECT COUNT(*) FROM mia_parametros_seq) AS sequencias, (SELECT COUNT(*) FROM mia_respostas) AS respostas`;
  if (modo === 'd1') {
    const d1 = await abrirD1(t);
    store = d1.abrir({ plat });
    contar = () => d1.DB.prepare(sql).first();
  } else if (modo === 'sqlite') {
    const pasta = mkdtempSync(join(tmpdir(), 'mia-parametros-'));
    const caminho = join(pasta, 'teste.sqlite');
    t.after(async () => {
      try { await store?.fechar(); } finally { rmSync(pasta, { recursive: true, force: true }); }
    });
    store = criarRepositorioSqlite({ plat, caminho });
    contar = () => {
      const db = new DatabaseSync(caminho, { readOnly: true });
      try { return { ...db.prepare(sql).get() }; } finally { db.close(); }
    };
  } else store = criarRepositorioMemoria({ plat });
  const { id: a } = await store.empresaCriar(empresa('alfa'));
  const salvar = async (lista) => {
    const r = await store.miaParametrosSalvar(a, lista, agora);
    assert.equal(r.ok, true, r.motivo);
    assert.deepEqual(await store.miaParametrosListar(a), r.parametros);
    return r.parametros;
  };
  return { store, a, contar, salvar, enviar: (...lote) => store.miaIngerir(a, lote, agora),
    resumo: (filtro = {}, opcoes) => store.miaRespostasResumo(a, { ...periodo, ...filtro }, opcoes) };
}

for (const modo of ['memoria', 'sqlite', 'd1']) {
  test(`MIA (${modo}): a sequência sobrevive à exclusão do último parâmetro e da lista inteira`, async (t) => {
    const { salvar } = await preparar(modo, t);
    const lista = await salvar([mesa, turno]);
    assert.deepEqual(lista, [{ ...mesa, id: 'p1', temRespostas: false }, { ...turno, id: 'p2', temRespostas: false }]);
    await salvar([lista[0]]);
    assert.deepEqual((await salvar([texto, lista[0]])).map((p) => p.id), ['p3', 'p1']);
    assert.deepEqual(await salvar([]), []);
    assert.equal((await salvar([mesa]))[0].id, 'p4');
  });

  test(`MIA (${modo}): valida a lista inteira antes de alterar parâmetros, respostas ou sequência`, async (t) => {
    const { store, a, salvar, enviar, resumo } = await preparar(modo, t);
    const [p1, p2] = await salvar([mesa, turno]);
    await enviar(conversa('a', { p1: 'sim', p2: 'Noite' }));
    const antes = await store.miaParametrosListar(a);
    assert.deepEqual(antes.map((p) => p.temRespostas), [true, true]);
    const respostas = await resumo();
    const rejeitar = async (lista, motivo, id) => {
      const r = await store.miaParametrosSalvar(a, lista, agora);
      assert.equal(r.ok, false);
      assert.equal(r.motivo, motivo);
      if (id) assert.equal(r.id, id);
      assert.deepEqual(await store.miaParametrosListar(a), antes);
      assert.deepEqual(await resumo(), respostas);
    };
    await rejeitar([texto, { ...p1, tipo: 'texto' }], 'tem_respostas', 'p1');
    await rejeitar([{ ...p1, ativo: false }, { ...p2, opcoes: ['Dia', 'Noite'] }], 'tem_respostas', 'p2');
    await rejeitar([texto, { ...p2, id: 'p99' }], 'id_desconhecido', 'p99');
    await rejeitar(Array.from({ length: 11 }, (_, i) => item('Item ' + i)), 'limite');
    const editado = { ...p2, nome: 'Horário', pergunta: 'Qual turno?', ativo: false };
    assert.deepEqual(await salvar([editado, p1, texto]), [
      { ...editado, temRespostas: true }, { ...p1, temRespostas: true }, { ...texto, id: 'p3', temRespostas: false },
    ]);
    assert.deepEqual((await resumo()).map((p) => [p.id, p.respondidas]), [['p2', 1], ['p1', 1], ['p3', 0]]);
  });

  test(`MIA (${modo}): reenvio sem respostas preserva, objeto substitui, vazio limpa e id estranho não entra`, async (t) => {
    const { salvar, enviar, resumo, contar, store, a } = await preparar(modo, t);
    await salvar([mesa, turno]);
    await enviar(conversa('a', { p1: 'sim', p2: 'Tarde', p99: 'ignorar' }));
    if (contar) assert.equal((await contar()).respostas, 2);
    const antes = await resumo();
    assert.deepEqual(antes.map((p) => p.respondidas), [1, 1]);
    await enviar(conversa('a', undefined, agora, { mensagens: 8 }));
    assert.deepEqual(await resumo(), antes);
    await enviar(conversa('a', { p1: 'nao' }));
    assert.deepEqual((await resumo()).map((p) => p.valores), [[{ valor: 'nao', n: 1 }], []]);
    await enviar(conversa('a', {}));
    assert.deepEqual((await resumo()).map((p) => p.respondidas), [0, 0]);
    assert.deepEqual((await store.miaParametrosListar(a)).map((p) => p.temRespostas), [false, false]);
    if (contar) assert.equal((await contar()).respostas, 0);
  });

  test(`MIA (${modo}): resumo ordenado, filtros inclusivos, inativos e desempate das últimas por id`, async (t) => {
    const { salvar, enviar, resumo } = await preparar(modo, t);
    const [p1, p2, p3] = await salvar([mesa, turno, texto]);
    await enviar(
      conversa('z', { p1: 'nao', p2: 'Tarde', p3: 'antiga' }, '2026-12-20T22:00:00Z', { canal: 'instagram' }),
      conversa('y', { p1: 'sim', p2: 'Manhã', p3: 'cedo' }, '2026-12-23T08:00:00Z', { desfecho: 'desistiu' }),
      conversa('a', { p1: 'sim', p2: 'Noite', p3: 'primeira' }),
      conversa('b', { p1: 'sim', p2: 'Noite', p3: 'segunda' }),
      conversa('fora', { p1: 'nao', p2: 'Tarde', p3: 'fora' }, '2026-12-19T12:00:00Z'),
    );
    await salvar([p1, p2, { ...p3, ativo: false }]);
    const ultimas = [
      { valor: 'segunda', dia: '2026-12-23' }, { valor: 'primeira', dia: '2026-12-23' },
      { valor: 'cedo', dia: '2026-12-23' }, { valor: 'antiga', dia: '2026-12-20' },
    ];
    assert.deepEqual(await resumo(), [
      { id: 'p1', nome: mesa.nome, tipo: 'sim_nao', ativo: true, respondidas: 4,
        valores: [{ valor: 'sim', n: 3 }, { valor: 'nao', n: 1 }] },
      { id: 'p2', nome: turno.nome, tipo: 'opcoes', ativo: true, respondidas: 4,
        valores: [{ valor: 'Noite', n: 2 }, { valor: 'Manhã', n: 1 }, { valor: 'Tarde', n: 1 }] },
      { id: 'p3', nome: texto.nome, tipo: 'texto', ativo: false, respondidas: 4, ultimas },
    ]);
    const limitado = (await resumo({}, { ultimas: 2 }))[2];
    assert.equal(limitado.respondidas, 4);
    assert.deepEqual(limitado.ultimas, ultimas.slice(0, 2));
    assert.deepEqual((await resumo({ canal: 'instagram' }))[2].ultimas, ultimas.slice(3));
    assert.deepEqual((await resumo({ canal: 'whatsapp', desfecho: 'concluiu' })).map((p) => p.respondidas), [2, 2, 2]);
    assert.deepEqual((await resumo({ de: '2026-12-21', ate: '2026-12-22' })).map((p) => p.id), ['p1', 'p2']);
  });

  test(`MIA (${modo}): retenção e exclusão de contato eliminam apenas as respostas correspondentes`, async (t) => {
    const { store, a, salvar, enviar, resumo, contar } = await preparar(modo, t);
    await salvar([mesa, turno]);
    await enviar(conversa('antiga', { p1: 'sim' }, '2026-12-20T12:00:00Z'),
      conversa('recente', { p2: 'Tarde' }), conversa('outra', { p2: 'Noite' }));
    assert.equal(await store.miaRetencaoAplicar(a, '2026-12-21', 100, agora), 1);
    assert.deepEqual((await resumo()).map((p) => p.respondidas), [0, 2]);
    assert.deepEqual((await store.miaParametrosListar(a)).map((p) => p.temRespostas), [false, true]);
    if (contar) assert.equal((await contar()).respostas, 2);
    assert.equal(await store.miaContatoApagar(a, 'h-recente', agora), 1);
    assert.deepEqual((await resumo())[1].valores, [{ valor: 'Noite', n: 1 }]);
    if (contar) assert.equal((await contar()).respostas, 1);
  });

  test(`MIA (${modo}): excluir parâmetro preserva a conversa e isola a outra empresa com os mesmos ids`, async (t) => {
    const { store, a, salvar, enviar, resumo, contar } = await preparar(modo, t);
    const { id: b } = await store.empresaCriar(empresa('beta'));
    const [, p2] = await salvar([mesa, turno]);
    const outro = await store.miaParametrosSalvar(b, [mesa], agora);
    assert.equal(outro.parametros[0].id, 'p1');
    await enviar(conversa('a', { p1: 'sim', p2: 'Noite' }));
    await store.miaIngerir(b, [conversa('a', { p1: 'nao' })], agora);
    assert.deepEqual((await resumo())[0].valores, [{ valor: 'sim', n: 1 }]);
    if (contar) assert.equal((await contar()).respostas, 3);
    await salvar([p2]);
    if (contar) assert.equal((await contar()).respostas, 2);
    assert.equal((await store.miaConversasListar(a, periodo)).total, 1);
    assert.deepEqual((await resumo()).map((p) => p.valores), [[{ valor: 'Noite', n: 1 }]]);
    assert.deepEqual((await store.miaRespostasResumo(b, periodo))[0].valores, [{ valor: 'nao', n: 1 }]);
  });

  test(`MIA (${modo}): excluir a empresa elimina parâmetros, sequência e respostas`, async (t) => {
    const { store, a, salvar, enviar, resumo, contar } = await preparar(modo, t);
    await salvar([mesa]);
    await enviar(conversa('a', { p1: 'sim' }));
    assert.equal((await resumo())[0].respondidas, 1);
    if (contar) assert.deepEqual(await contar(), { parametros: 1, sequencias: 1, respostas: 1 });
    await store.empresaExcluir(a, { empresaId: a, entidade: 'empresa', entidadeId: a, acao: 'excluir' });
    if (contar) assert.deepEqual(await contar(), { parametros: 0, sequencias: 0, respostas: 0 });
    assert.deepEqual(await store.miaParametrosListar(a), []);
    assert.deepEqual(await resumo(), []);
  });
}

test('MIA (d1): salvar e resumir dez parâmetros usam até quatro chamadas cada', async (t) => {
  const { DB, BUCKET } = await abrirD1(t);
  let chamadas = 0;
  // Conta execuções, não prepare/bind. O lote chega ao Miniflare com as instruções originais.
  function observar(stmt) {
    return {
      stmt,
      bind: (...args) => observar(stmt.bind(...args)),
      first: (...args) => { chamadas++; return stmt.first(...args); },
      all: () => { chamadas++; return stmt.all(); },
      run: () => { chamadas++; return stmt.run(); },
    };
  }
  const db = {
    prepare: (sql) => observar(DB.prepare(sql)),
    batch: (lista) => { chamadas++; return DB.batch(lista.map((p) => p.stmt)); },
  };
  const plat = plataformaWeb();
  const { id } = await criarStoreD1({ DB, BUCKET }, { plat }).empresaCriar(empresa('alfa'));
  const store = criarStoreD1({ DB: db, BUCKET }, { plat });
  const lista = Array.from({ length: 10 }, (_, i) => item('Questão ' + i, i % 2 ? 'texto' : 'sim_nao'));
  const r = await store.miaParametrosSalvar(id, lista, agora);
  assert.equal(r.parametros.length, 10);
  t.diagnostic('Chamadas D1 para salvar: ' + chamadas);
  assert.ok(chamadas > 0 && chamadas <= 4);
  const respostas = Object.fromEntries(r.parametros.map((p) => [p.id, p.tipo === 'texto' ? 'curto' : 'sim']));
  await store.miaIngerir(id, [conversa('a', respostas)], agora);
  chamadas = 0;
  const resumo = await store.miaRespostasResumo(id, periodo);
  t.diagnostic('Chamadas D1 para resumir: ' + chamadas);
  assert.ok(chamadas > 0 && chamadas <= 4);
  assert.deepEqual(resumo.map((p) => p.respondidas), Array(10).fill(1));
});

test('MIA (sqlite): 0012 preserva os dados existentes após 0001 a 0011', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const pasta = join(__dirname, '../db/migrations');
  const aplicar = (nome) => db.exec(readFileSync(join(pasta, nome), 'utf8'));
  const anteriores = readdirSync(pasta).filter((nome) => /^00(0[1-9]|1[01])_.*\.sql$/.test(nome)).sort();
  assert.equal(anteriores.length, 11);
  anteriores.forEach(aplicar);
  db.exec(`
    INSERT INTO empresas (id, nome, agente, modulos) VALUES ('a', 'Alfa', 'ag', '{}');
    INSERT INTO mia_acesso (empresa_id, ativo, salt) VALUES ('a', 1, 'ficticio');
    INSERT INTO mia_conversas (empresa_id, conversa_id, canal, inicio, dia, mensagens, desfecho, contato_hash, atualizada_em)
    VALUES ('a', 'c1', 'whatsapp', '2026-12-22T12:00:00Z', '2026-12-22', 3, 'concluiu', 'h1', '2026-12-22T12:10:00Z'),
           ('a', 'c2', 'instagram', '2026-12-22T13:00:00Z', '2026-12-22', 1, 'em_andamento', 'h2', '2026-12-22T13:10:00Z');
    INSERT INTO mia_apagados VALUES ('a', 'h3', '2026-12-21T12:00:00Z');
    INSERT INTO mia_termos VALUES ('a', 'c1', 'reserva', 2);
    INSERT INTO mia_acoes (id, empresa_id, descricao, criada_em) VALUES ('x', 'a', 'Revisar', '2026-12-22T14:00:00Z');
  `);
  const dados = () => ['mia_acesso', 'mia_conversas', 'mia_termos', 'mia_acoes', 'mia_apagados']
    .map((tabela) => db.prepare(`SELECT * FROM ${tabela} ORDER BY rowid`).all());
  const antes = dados();
  aplicar('0012_mia_parametros.sql');
  for (const tabela of ['mia_parametros', 'mia_parametros_seq', 'mia_respostas']) {
    assert.deepEqual(db.prepare(`SELECT * FROM ${tabela}`).all(), []);
  }
  assert.deepEqual(dados(), antes);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});
