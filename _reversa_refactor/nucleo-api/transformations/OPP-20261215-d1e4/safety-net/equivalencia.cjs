const assert = require('node:assert/strict');
const { abrirD1 } = require('./tests/auxiliar/d1.cjs');
(async () => {
  const fins = []; const d1 = await abrirD1({ after: (f) => fins.push(f) });
  const s = d1.abrir();
  const mesa = (id, c = 4) => ({ id, capacidade: c, reservavel: true });
  await s.empresaCriar({ id: 'empresa_1', nome: 'A', agente: {}, ambientes: [{ nome: 'Salão', mesas: [mesa('S1'), mesa('S2', 6), mesa('S3')] }, { nome: 'Varanda', mesas: [mesa('V1', 2)] }, { nome: 'Vazio', mesas: [] }] });
  await s.empresaCriar({ id: 'empresa_2', nome: 'B', agente: {}, ambientes: [{ nome: 'Único', mesas: [mesa('U1')] }] });
  await s.empresaCriar({ id: 'empresa_3', nome: 'C', agente: {}, ambientes: [] });
  const semC = (e) => e && { ...e, conhecimento: [] };
  for (const id of ['empresa_1', 'empresa_2', 'empresa_3', 'nao_existe']) {
    const lenta = semC(await s.empresaObter(id, { incluirConhecimento: true }));
    const rapida = await s.empresaObter(id, { incluirConhecimento: false });
    assert.deepEqual(rapida, lenta ?? null, id);
  }
  const L = (await s.empresaListar({ incluirConhecimento: true })).map(semC);
  assert.deepEqual(await s.empresaListar({ incluirConhecimento: false }), L);
  assert.deepEqual(await s.empresaListar({ incluirConhecimento: false }).then((x) => x.map((e) => e.id)), ['empresa_1', 'empresa_2', 'empresa_3']);
  console.log('EQUIVALENTE: 4 empresas (3 com layouts distintos, 1 inexistente) e a lista, mesas na mesma ordem');
  for (const f of fins) await f();
})().catch((e) => { console.error('DIVERGE', e.message); process.exit(1); });
