'use strict';
// Conta as idas ao D1 (first/all/run/raw e batch) por operação. Uso: node medir-d1.cjs <raiz-do-projeto>
const raiz = process.argv[2];
const { abrirD1 } = require(raiz + '/tests/auxiliar/d1.cjs');
const { criarStoreD1 } = require(raiz + '/src/d1/repositorio');
const { criarContexto, tratar } = require(raiz + '/src/nucleo');

let idas = 0; const porTipo = {};
function contar(tipo) { idas++; porTipo[tipo] = (porTipo[tipo] || 0) + 1; }
function envolverDB(DB) {
  return new Proxy(DB, {
    get(alvo, p) {
      if (p === 'prepare') return (sql) => {
        const st = alvo.prepare(sql);
        const envolver = (s) => new Proxy(s, { get(a, q) {
          if (q === 'bind') return (...args) => envolver(a.bind(...args));
          if (['first', 'all', 'run', 'raw'].includes(q)) return (...x) => { contar(q); return a[q](...x); };
          const v = a[q]; return typeof v === 'function' ? v.bind(a) : v;
        } });
        return envolver(st);
      };
      if (p === 'batch') return (...x) => { contar('batch'); return alvo.batch(...x); };
      const v = alvo[p]; return typeof v === 'function' ? v.bind(alvo) : v;
    },
  });
}
(async () => {
  const fins = []; const t = { after: (f) => fins.push(f) };
  const d1 = await abrirD1(t);
  const E = 'empresa_1';
  const semeador = d1.abrir();
  await semeador.empresaCriar({ id: E, nome: 'Cantina', agente: {}, ambientes: [{ nome: 'Salão', mesas: ['S1', 'S2', 'S3', 'S4'].map((id) => ({ id, capacidade: 4, reservavel: true })) }] });
  for (let i = 0; i < 30; i++) await semeador.reservaCriar({ empresaId: E, chave: 'k' + i, candidatas: [], reserva: undefined }).catch(() => {});
  const DB = envolverDB(d1.DB);
  const store = criarStoreD1({ DB, BUCKET: d1.BUCKET });
  const ctx = criarContexto({ store, tokens: { cliente: 'teste' } });
  const chamar = (m, u) => tratar({ metodo: m, url: u, headers: { authorization: 'Bearer teste' }, corpo: null }, ctx);
  async function medir(nome, fn, reps = 15) {
    idas = 0; for (const k in porTipo) delete porTipo[k];
    await fn(); const n = idas; const det = { ...porTipo };
    const t0 = process.hrtime.bigint(); for (let i = 0; i < reps; i++) await fn(); const ms = Number(process.hrtime.bigint() - t0) / 1e6 / reps;
    console.log(JSON.stringify({ operacao: nome, idas: n, detalhe: det, ms_medio_local: Number(ms.toFixed(2)) }));
  }
  await medir('empresaObter(sem conhecimento)', () => store.empresaObter(E, { incluirConhecimento: false }));
  await medir('empresaListar(sem conhecimento)', () => store.empresaListar({ incluirConhecimento: false }));
  await medir('GET /empresas/:id/mapa', async () => { const r = await chamar('GET', `/empresas/${E}/mapa?data=2030-01-01&horario=20:00`); if (r.status !== 200) throw new Error('mapa ' + r.status); });
  await medir('GET /empresas/:id/agente', async () => { const r = await chamar('GET', `/empresas/${E}/agente`); if (r.status !== 200) throw new Error('agente ' + r.status); });
  await medir('GET /empresas/:id/disponibilidade', async () => { const r = await chamar('GET', `/empresas/${E}/disponibilidade?data=2030-01-01&horario=20:00&pessoas=2`); if (r.status !== 200) throw new Error('disp ' + r.status); });
  await medir('GET /empresas/:id/reservas', async () => { const r = await chamar('GET', `/empresas/${E}/reservas`); if (r.status !== 200) throw new Error('res ' + r.status); });
  for (const f of fins) await f();
})().catch((e) => { console.error(e); process.exit(1); });
