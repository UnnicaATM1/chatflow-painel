'use strict';

// TASK-032: o mesmo contrato de exclusão para as duas origens de ingestão da MIA.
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

const pedido = '2026-12-22T13:00:00.000Z';
const busca = '2026-12-22T15:00:00.000Z';
const anterior = '2026-12-22T12:00:00.000Z';
const posterior = '2026-12-22T14:00:00.000Z';
const empresa = (id) => ({ id, nome: id, agente: 'ag-' + id, ambientes: [] });
const conversa = (id, inicio = anterior, contatoHash = 'h1') => ({
  id, inicio, contatoHash, canal: 'whatsapp', dia: inicio.slice(0, 10), fim: null, mensagens: 3,
  desfecho: 'concluiu', motivo: null, resumo: null, contatoFinal: '1234', termos: [],
});

async function preparar(modo, t) {
  const plat = plataformaWeb();
  let store, pedidos;
  const sql = 'SELECT contato_hash, apagado_em FROM mia_apagados ORDER BY contato_hash';
  if (modo === 'd1') {
    const d1 = await abrirD1(t);
    store = d1.abrir({ plat });
    pedidos = async () => (await d1.DB.prepare(sql).all()).results;
  } else if (modo === 'sqlite') {
    const pasta = mkdtempSync(join(tmpdir(), 'mia-apagados-'));
    const caminho = join(pasta, 'teste.sqlite');
    t.after(async () => {
      try { await store?.fechar(); } finally { rmSync(pasta, { recursive: true, force: true }); }
    });
    store = criarRepositorioSqlite({ plat, caminho });
    pedidos = () => {
      const db = new DatabaseSync(caminho, { readOnly: true });
      try { return db.prepare(sql).all().map((r) => ({ ...r })); } finally { db.close(); }
    };
  } else {
    store = criarRepositorioMemoria({ plat });
  }
  const { id: a } = await store.empresaCriar(empresa('alfa'));
  return { store, a, pedidos };
}

async function ids(store, empresaId) {
  const lista = await store.miaConversasListar(empresaId, { de: '2026-01-01', ate: '2026-12-31' });
  return lista.itens.map((c) => c.id).sort();
}

for (const modo of ['memoria', 'sqlite', 'd1']) {
  test(`MIA (${modo}): a busca não recupera a conversa apagada nem a conta no lote misto`, async (t) => {
    const { store, a } = await preparar(modo, t);
    const antiga = conversa('antiga');
    const outra = conversa('outra', anterior, 'h2');
    await store.miaIngerir(a, [antiga, outra], anterior);
    assert.equal(await store.miaContatoApagar(a, 'h1', pedido), 1);
    assert.deepEqual(await ids(store, a), ['outra']);
    const lote = [{ ...antiga, fim: posterior, mensagens: 8 }, outra, conversa('nova', posterior)];
    assert.deepEqual(await store.miaIngerir(a, lote, busca), { criadas: 1, atualizadas: 1 });
    assert.deepEqual(await ids(store, a), ['nova', 'outra']);
  });

  test(`MIA (${modo}): sem conversa, o pedido bloqueia até o instante exato, inclusive com fuso`, async (t) => {
    const { store, a } = await preparar(modo, t);
    assert.equal(await store.miaContatoApagar(a, 'h1', pedido), 0);
    const lote = [
      conversa('antes', '2026-12-22T14:59:59+02:00'),
      conversa('igual', '2026-12-22T10:00:00-03:00'),
      conversa('depois', '2026-12-22T10:00:00.001-03:00'),
    ];
    assert.deepEqual(await store.miaIngerir(a, lote, busca), { criadas: 1, atualizadas: 0 });
    assert.deepEqual(await ids(store, a), ['depois']);
  });

  test(`MIA (${modo}): repetir a exclusão avança o instante do pedido`, async (t) => {
    const { store, a, pedidos } = await preparar(modo, t);
    await store.miaContatoApagar(a, 'h1', pedido);
    const lote = [conversa('intervalo', posterior)];
    assert.deepEqual(await store.miaIngerir(a, lote, posterior), { criadas: 1, atualizadas: 0 });
    assert.equal(await store.miaContatoApagar(a, 'h1', busca), 1);
    if (pedidos) assert.deepEqual(await pedidos(), [{ contato_hash: 'h1', apagado_em: busca }]);
    assert.deepEqual(await store.miaIngerir(a, lote, busca), { criadas: 0, atualizadas: 0 });
    assert.deepEqual(await ids(store, a), []);
  });

  test(`MIA (${modo}): o mesmo contato em outra empresa continua acessível e atualizável`, async (t) => {
    const { store, a } = await preparar(modo, t);
    const { id: b } = await store.empresaCriar(empresa('beta'));
    const lote = [conversa('comum')];
    await store.miaIngerir(b, lote, anterior);
    await store.miaContatoApagar(a, 'h1', pedido);
    assert.deepEqual(await store.miaIngerir(a, lote, busca), { criadas: 0, atualizadas: 0 });
    assert.deepEqual(await store.miaIngerir(b, lote, busca), { criadas: 0, atualizadas: 1 });
    assert.deepEqual(await ids(store, b), ['comum']);
  });

  test(`MIA (${modo}): excluir a empresa elimina os pedidos de exclusão`, async (t) => {
    const { store, a, pedidos } = await preparar(modo, t);
    await store.miaContatoApagar(a, 'h1', pedido);
    const lote = [conversa('antiga')];
    assert.deepEqual(await store.miaIngerir(a, lote, busca), { criadas: 0, atualizadas: 0 });
    if (pedidos) assert.equal((await pedidos()).length, 1);
    await store.empresaExcluir(a, { empresaId: a, entidade: 'empresa', entidadeId: a, acao: 'excluir' });
    if (pedidos) assert.deepEqual(await pedidos(), []);
    else {
      assert.equal((await store.empresaCriar(empresa(a))).id, a);
      assert.deepEqual(await store.miaIngerir(a, lote, busca), { criadas: 1, atualizadas: 0 });
    }
  });

  test(`MIA (${modo}): retenção remove pedidos de 41 dias e preserva os de 40 e 39`, async (t) => {
    const { store, a, pedidos } = await preparar(modo, t);
    const lote = [];
    for (const dias of [39, 40, 41]) {
      const em = new Date(Date.parse(busca) - dias * 86400000).toISOString();
      await store.miaContatoApagar(a, 'h' + dias, em);
      lote.push(conversa('c' + dias, '2026-11-01T12:00:00Z', 'h' + dias));
    }
    await store.miaRetencaoAplicar(a, '2026-07-01', 100, busca);
    if (pedidos) assert.deepEqual((await pedidos()).map((r) => r.contato_hash), ['h39', 'h40']);
    assert.deepEqual(await store.miaIngerir(a, lote, busca), { criadas: 1, atualizadas: 0 });
    assert.deepEqual(await ids(store, a), ['c41']);
  });
}

test('MIA (sqlite): 0011 preserva os dados existentes após 0001 a 0010', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const pasta = join(__dirname, '../db/migrations');
  const aplicar = (nome) => db.exec(readFileSync(join(pasta, nome), 'utf8'));
  const anteriores = readdirSync(pasta).filter((nome) => /^00(0[1-9]|10)_.*\.sql$/.test(nome)).sort();
  assert.equal(anteriores.length, 10);
  anteriores.forEach(aplicar);
  db.exec(`
    INSERT INTO empresas (id, nome, agente, modulos) VALUES ('a', 'Alfa', 'ag', '{}');
    INSERT INTO mia_acesso (empresa_id, ativo, salt) VALUES ('a', 1, 'ficticio');
    INSERT INTO mia_conversas (empresa_id, conversa_id, canal, inicio, dia, mensagens, desfecho, contato_hash, atualizada_em)
    VALUES ('a', 'c1', 'whatsapp', '2026-12-22T12:00:00Z', '2026-12-22', 3, 'concluiu', 'h1', '2026-12-22T12:10:00Z'),
           ('a', 'c2', 'instagram', '2026-12-22T13:00:00Z', '2026-12-22', 1, 'em_andamento', 'h2', '2026-12-22T13:10:00Z');
    INSERT INTO mia_termos VALUES ('a', 'c1', 'reserva', 2);
    INSERT INTO mia_acoes (id, empresa_id, descricao, criada_em) VALUES ('x', 'a', 'Revisar', '2026-12-22T14:00:00Z');
  `);
  const dados = () => ['mia_acesso', 'mia_conversas', 'mia_termos', 'mia_acoes']
    .map((tabela) => db.prepare(`SELECT * FROM ${tabela} ORDER BY rowid`).all());
  const antes = dados();
  aplicar('0011_mia_apagados.sql');
  assert.deepEqual(db.prepare('SELECT * FROM mia_apagados').all(), []);
  assert.deepEqual(dados(), antes);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});
