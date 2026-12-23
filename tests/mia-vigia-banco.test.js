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
const config = { ativo: true, inicio: '16:00', fim: '02:00', dias: [1, 2, 3, 4, 5], intervaloMin: 30 };

async function preparar(modo, t) {
  const plat = plataformaWeb();
  let store, contar;
  const sql = 'SELECT COUNT(*) AS n FROM mia_vigia';
  if (modo === 'd1') {
    const d1 = await abrirD1(t);
    store = d1.abrir({ plat });
    contar = () => d1.DB.prepare(sql).first();
  } else if (modo === 'sqlite') {
    const pasta = mkdtempSync(join(tmpdir(), 'mia-vigia-'));
    const caminho = join(pasta, 'teste.sqlite');
    t.after(async () => { try { await store?.fechar(); } finally { rmSync(pasta, { recursive: true, force: true }); } });
    store = criarRepositorioSqlite({ plat, caminho });
    contar = () => {
      const db = new DatabaseSync(caminho, { readOnly: true });
      try { return { ...db.prepare(sql).get() }; } finally { db.close(); }
    };
  } else store = criarRepositorioMemoria({ plat });
  const { id: a } = await store.empresaCriar({ id: 'alfa', nome: 'alfa', agente: 'ag-alfa', ambientes: [] });
  const { id: b } = await store.empresaCriar({ id: 'beta', nome: 'beta', agente: 'ag-beta', ambientes: [] });
  return { store, a, b, contar };
}

const ate1 = '2026-12-23T19:30:00.000Z';
const padrao = { ativo: false, inicio: '16:00', fim: '02:00', dias: [1, 2, 3, 4, 5, 6, 7], intervaloMin: 20 };

for (const modo of ['memoria', 'sqlite', 'd1']) {
  test(`vigia (${modo}): sem registro é null; salvar cria, soma o controle, zera só proximaEm e preserva a rodada`, async (t) => {
    const { store, a, b } = await preparar(modo, t);
    assert.equal(await store.miaVigiaObter(a), null);
    const criada = await store.miaVigiaSalvar(a, config);
    assert.deepEqual(criada, { ...config, controle: 1, proximaEm: null, rodada: null, rodadaAte: null, lidoAte: null, ultimaOkEm: null });
    assert.equal(await store.miaVigiaObter(b), null);

    assert.equal(await store.miaVigiaReservar(a, { controle: 1, proximaEm: ate1, rodada: 'r1', rodadaAte: ate1 }), true);
    assert.equal(await store.miaVigiaConcluir(a, { rodada: 'r1', ok: true, em: agora }), true);
    const depois = await store.miaVigiaSalvar(a, { ...config, ativo: false, dias: [6, 7] });
    assert.deepEqual(depois, { ativo: false, inicio: '16:00', fim: '02:00', dias: [6, 7], intervaloMin: 30, controle: 3, proximaEm: null,
      rodada: 'r1', rodadaAte: ate1, lidoAte: ate1, ultimaOkEm: agora });
    assert.deepEqual(await store.miaVigiaObter(a), depois);
  });

  test(`vigia (${modo}): reservar é condicional ao controle, só uma chamada simultânea ganha`, async (t) => {
    const { store, a } = await preparar(modo, t);
    await store.miaVigiaSalvar(a, config);
    const tentativa = (rodada) => store.miaVigiaReservar(a, { controle: 1, proximaEm: '2026-12-23T18:30:00.000Z', rodada, rodadaAte: '2026-12-23T18:00:00.000Z' });
    const r = await Promise.all([tentativa('r1'), tentativa('r2'), tentativa('r3')]);
    assert.equal(r.filter(Boolean).length, 1);
    const v = await store.miaVigiaObter(a);
    assert.equal(v.rodada, ['r1', 'r2', 'r3'][r.indexOf(true)]);
    assert.equal(v.controle, 2);
    assert.equal(v.proximaEm, '2026-12-23T18:30:00.000Z');
    assert.equal(v.rodadaAte, '2026-12-23T18:00:00.000Z');
    // Mesmo com proximaEm igual à guardada, o controle velho perde; o atual ganha.
    assert.equal(await store.miaVigiaReservar(a, { controle: 1, proximaEm: '2026-12-23T18:30:00.000Z', rodada: 'r9', rodadaAte: 'q' }), false);
    assert.equal((await store.miaVigiaObter(a)).rodada, v.rodada);
    assert.equal(await store.miaVigiaReservar(a, { controle: 2, proximaEm: '2026-12-23T18:30:00.000Z', rodada: 'r4', rodadaAte: 'ate4' }), true);
    assert.equal((await store.miaVigiaObter(a)).rodada, 'r4');
    assert.equal((await store.miaVigiaObter(a)).controle, 3);
  });

  test(`vigia (${modo}): salvar entre a leitura e a reserva derruba a reserva`, async (t) => {
    const { store, a } = await preparar(modo, t);
    const { controle } = await store.miaVigiaSalvar(a, config);
    await store.miaVigiaSalvar(a, { ...config, intervaloMin: 60 });
    assert.equal(await store.miaVigiaReservar(a, { controle, proximaEm: 'p', rodada: 'r1', rodadaAte: 'ate' }), false);
    assert.equal((await store.miaVigiaObter(a)).rodada, null);
  });

  test(`vigia (${modo}): controle 0 cria com o padrão; só uma criação simultânea ganha`, async (t) => {
    const { store, a } = await preparar(modo, t);
    const r = await Promise.all([1, 2, 3].map((n) => store.miaVigiaReservar(a, { controle: 0, proximaEm: 'p' + n, rodada: 'r' + n, rodadaAte: 'ate' + n })));
    assert.equal(r.filter(Boolean).length, 1);
    const n = r.indexOf(true) + 1;
    assert.deepEqual(await store.miaVigiaObter(a), { ...padrao, controle: 1, proximaEm: 'p' + n, rodada: 'r' + n, rodadaAte: 'ate' + n, lidoAte: null, ultimaOkEm: null });
    assert.equal(await store.miaVigiaReservar(a, { controle: 0, proximaEm: 'x', rodada: 'rx', rodadaAte: 'y' }), false);
  });

  test(`vigia (${modo}): rodada null grava só proximaEm e mantém rodada e rodadaAte`, async (t) => {
    const { store, a, b } = await preparar(modo, t);
    await store.miaVigiaSalvar(a, config);
    assert.equal(await store.miaVigiaReservar(a, { controle: 1, proximaEm: 'p1', rodada: 'r1', rodadaAte: 'ate1' }), true);
    assert.equal(await store.miaVigiaReservar(a, { controle: 2, proximaEm: 'p2', rodada: null, rodadaAte: null }), true);
    const v = await store.miaVigiaObter(a);
    assert.deepEqual([v.proximaEm, v.rodada, v.rodadaAte, v.controle], ['p2', 'r1', 'ate1', 3]);
    // Criação sem rodada (fora do horário) também funciona.
    assert.equal(await store.miaVigiaReservar(b, { controle: 0, proximaEm: 'pb', rodada: null, rodadaAte: null }), true);
    assert.deepEqual(await store.miaVigiaObter(b), { ...padrao, controle: 1, proximaEm: 'pb', rodada: null, rodadaAte: null, lidoAte: null, ultimaOkEm: null });
  });

  test(`vigia (${modo}): concluir vale só para a rodada atual; repetir é inofensivo; ok false não muda nada`, async (t) => {
    const { store, a, b } = await preparar(modo, t);
    assert.equal(await store.miaVigiaConcluir(a, { rodada: 'r1', ok: true, em: agora }), false, 'sem registro');
    await store.miaVigiaSalvar(a, config);
    await store.miaVigiaSalvar(b, config);
    assert.equal(await store.miaVigiaConcluir(a, { rodada: null, ok: true, em: agora }), false);
    assert.equal(await store.miaVigiaConcluir(a, { rodada: 'r1', ok: true, em: agora }), false, 'sem rodada aberta');
    await store.miaVigiaReservar(a, { controle: 1, proximaEm: 'p1', rodada: 'r1', rodadaAte: 'ate1' });
    await store.miaVigiaReservar(b, { controle: 1, proximaEm: 'p1', rodada: 'rb', rodadaAte: 'ate-b' });
    assert.equal(await store.miaVigiaConcluir(a, { rodada: 'velha', ok: true, em: agora }), false);
    assert.equal(await store.miaVigiaConcluir(a, { rodada: 'rb', ok: true, em: agora }), false, 'rodada de outra empresa');
    assert.equal((await store.miaVigiaObter(a)).lidoAte, null);

    assert.equal(await store.miaVigiaConcluir(a, { rodada: 'r1', ok: false, em: agora }), true);
    let v = await store.miaVigiaObter(a);
    assert.deepEqual([v.lidoAte, v.ultimaOkEm, v.rodada, v.rodadaAte], [null, null, 'r1', 'ate1']);

    assert.equal(await store.miaVigiaConcluir(a, { rodada: 'r1', ok: true, em: agora }), true);
    const feito = await store.miaVigiaObter(a);
    assert.deepEqual([feito.lidoAte, feito.ultimaOkEm, feito.rodada, feito.controle], ['ate1', agora, 'r1', 2]);
    assert.equal(await store.miaVigiaConcluir(a, { rodada: 'r1', ok: true, em: '2026-12-23T17:00:00.000Z' }), true, 'repetir o fim');
    assert.deepEqual(await store.miaVigiaObter(a), feito);

    // Rodada substituída: o fim dela perde e o lidoAte não mexe.
    await store.miaVigiaReservar(a, { controle: 2, proximaEm: 'p2', rodada: 'r2', rodadaAte: 'ate2' });
    assert.equal(await store.miaVigiaConcluir(a, { rodada: 'r1', ok: true, em: '2026-12-23T16:00:00.000Z' }), false);
    v = await store.miaVigiaObter(a);
    assert.deepEqual([v.lidoAte, v.ultimaOkEm], ['ate1', agora]);
    assert.equal((await store.miaVigiaObter(b)).lidoAte, null);
  });

  test(`vigia (${modo}): excluir a empresa apaga o registro`, async (t) => {
    const { store, a, contar } = await preparar(modo, t);
    await store.miaVigiaSalvar(a, config);
    if (contar) assert.equal((await contar()).n, 1);
    await store.empresaExcluir(a, { empresaId: a, entidade: 'empresa', entidadeId: a, acao: 'excluir' });
    if (contar) assert.equal((await contar()).n, 0);
    assert.equal(await store.miaVigiaObter(a), null);
  });
}
