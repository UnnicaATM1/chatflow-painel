'use strict';

// MIA: miaUltimaRecebida no nível do store, igual em memória e SQLite. Dados fictícios.
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { criarRepositorioMemoria } = require('../src/repositorio');
const { criarRepositorioSqlite } = require('../src/sqlite/repositorio');
const { plataformaWeb } = require('../src/plataforma');

async function preparar(modo, t) {
  const plat = plataformaWeb();
  let store;
  if (modo === 'memoria') store = criarRepositorioMemoria({ plat });
  else {
    const pasta = mkdtempSync(join(tmpdir(), 'chatflow-mia-ultima-'));
    store = criarRepositorioSqlite({ plat, caminho: join(pasta, 'a.sqlite') });
    t.after(async () => { try { await store.fechar?.(); } catch { /* já fechado */ } rmSync(pasta, { recursive: true, force: true }); });
  }
  const a = (await store.empresaCriar({ id: 'alfa', nome: 'Alfa', agente: 'ag-alfa', ambientes: [] })).id;
  const b = (await store.empresaCriar({ id: 'beta', nome: 'Beta', agente: 'ag-beta', ambientes: [] })).id;
  return { store, a, b };
}

const conversa = (id, extra = {}) => ({ id, canal: 'whatsapp', inicio: '2026-12-20T15:00:00Z', fim: null, dia: '2026-12-20', mensagens: 3,
  desfecho: 'concluiu', motivo: null, resumo: null, contatoHash: `h-${id}`, contatoFinal: '5678', termos: [], ...extra });

for (const modo of ['memoria', 'sqlite']) {
  test(`MIA última recebida (${modo}): empresa sem conversa devolve null`, async (t) => {
    const { store, a } = await preparar(modo, t);
    assert.equal(await store.miaUltimaRecebida(a), null);
  });

  test(`MIA última recebida (${modo}): devolve a maior data, sem olhar período nem canal`, async (t) => {
    const { store, a } = await preparar(modo, t);
    await store.miaIngerir(a, [conversa('c1', { dia: '2026-01-02', canal: 'whatsapp' })], '2026-12-22T10:00:00.000Z');
    await store.miaIngerir(a, [conversa('c2', { dia: '2026-12-20', canal: 'instagram' })], '2026-12-22T11:00:00.000Z');
    assert.equal(await store.miaUltimaRecebida(a), '2026-12-22T11:00:00.000Z');
  });

  test(`MIA última recebida (${modo}): reenviar o mesmo id avança a data`, async (t) => {
    const { store, a } = await preparar(modo, t);
    await store.miaIngerir(a, [conversa('c1')], '2026-12-22T10:00:00.000Z');
    await store.miaIngerir(a, [conversa('c1')], '2026-12-22T12:30:00.000Z');
    assert.equal(await store.miaUltimaRecebida(a), '2026-12-22T12:30:00.000Z');
  });

  test(`MIA última recebida (${modo}): outra empresa não interfere`, async (t) => {
    const { store, a, b } = await preparar(modo, t);
    await store.miaIngerir(a, [conversa('c1')], '2026-12-22T10:00:00.000Z');
    await store.miaIngerir(b, [conversa('c1')], '2026-12-23T09:00:00.000Z');
    assert.equal(await store.miaUltimaRecebida(a), '2026-12-22T10:00:00.000Z');
    assert.equal(await store.miaUltimaRecebida(b), '2026-12-23T09:00:00.000Z');
  });
}
