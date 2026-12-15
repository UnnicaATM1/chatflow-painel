'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { abrirD1 } = require('./auxiliar/d1.cjs');
const { criarStoreD1 } = require('../src/d1/repositorio');
const { criarContexto, tratar } = require('../src/nucleo');
const { minutosAbsolutos } = require('../src/tempo');

// Mesma unidade de medir-d1.cjs (OPP-20261215-d1e4): um batch é uma ida,
// independentemente do número de instruções. prepare e bind são locais.
function instrumentar(db, chamadas) {
  function envolver(alvo) {
    return new Proxy(alvo, {
      get(obj, chave) {
        const valor = obj[chave];
        if (typeof valor !== 'function') return valor;
        if (chave === 'prepare' || chave === 'bind') {
          return (...args) => envolver(valor.apply(obj, args));
        }
        if (['batch', 'first', 'all', 'run', 'raw', 'exec'].includes(chave)) {
          return (...args) => {
            chamadas.push(chave);
            return valor.apply(obj, args);
          };
        }
        return valor.bind(obj);
      },
    });
  }
  return envolver(db);
}

test('D1: orçamento de idas para empresa e mapa com reservas', async (t) => {
  const d1 = await abrirD1(t);
  const base = d1.abrir();
  const id = 'empresa_1';
  const mesas = ['S1', 'S2', 'S3', 'S4'].map((id) => ({ id, capacidade: 4, reservavel: true }));
  await base.empresaCriar({ id, nome: 'Cantina', agente: {}, ambientes: [{ nome: 'Salão', mesas }] });
  // Só a primeira das 30 reservas cruza a janela do mapa.
  for (let i = 0; i < 30; i++) {
    const data = new Date(Date.UTC(2030, 0, 1 - i)).toISOString().slice(0, 10);
    const horario = '19:30';
    const inicio = minutosAbsolutos(data, horario);
    const resultado = await base.reservaCriar({
      empresaId: id, chave: 'k' + i, candidatas: [{ mesaId: 'S1', ambiente: 'Salão' }],
      reserva: { data, horario, pessoas: 2, inicio, fim: inicio + 90 },
    });
    assert.ok(resultado.criada);
  }

  function medir() {
    const chamadas = [];
    const store = criarStoreD1({ DB: instrumentar(d1.DB, chamadas), BUCKET: d1.BUCKET });
    return { store, chamadas };
  }

  await t.test('empresaObter sem conhecimento exige uma ida', async (t) => {
    const { store, chamadas } = medir();
    const empresa = await store.empresaObter(id, { incluirConhecimento: false });
    t.diagnostic('empresaObter: ' + chamadas.length + ' (' + chamadas.join(', ') + ')');
    assert.equal(empresa.id, id);
    assert.equal(chamadas.length, 1);
  });

  await t.test('GET mapa faz no máximo três idas', async (t) => {
    const { store, chamadas } = medir();
    const ctx = criarContexto({ store, tokens: { cliente: 'teste' } });
    const resposta = await tratar({
      metodo: 'GET', url: '/empresas/' + id + '/mapa?data=2030-01-01&horario=20:00',
      headers: { authorization: 'Bearer teste' }, corpo: null,
    }, ctx);
    t.diagnostic('GET mapa: ' + chamadas.length + ' (' + chamadas.join(', ') + ')');
    assert.equal(resposta.status, 200);
    const mapa = typeof resposta.corpo === 'string' ? JSON.parse(resposta.corpo) : resposta.corpo;
    assert.deepEqual(mapa[0].mesas.filter((m) => m.reserva).map((m) => m.id), ['S1']);
    assert.ok(chamadas.length > 0 && chamadas.length <= 3, 'idas ao D1: ' + chamadas.length);
  });
});
