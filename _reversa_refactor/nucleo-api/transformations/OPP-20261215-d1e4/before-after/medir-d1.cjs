'use strict';
// Conta as idas ao D1 (first/all/run/raw e batch) por operação. Uso: node medir-d1.cjs <raiz-do-projeto>
// OPP-s3ua, GET /eu em Miniflare, equipe com uma empresa:
// sessão global s1_    f54de07: 4 (3 first + 1 all)   depois: 1 all
// sessão de acesso a1_ f54de07: 4 (2 first + 2 all)   depois: 1 all
// OPP-r7wk, Miniflare, 30 confirmadas (29 anteriores), por GET:
//                           690ef91             depois
// mapa e disponibilidade    3 idas / 30 linhas  2 idas / 1 linha
// reservas (controle)       3 idas / 30 linhas  3 idas / 30 linhas
// Linhas devolvidas pela consulta de reservas, não linhas percorridas pelo banco.
const raiz = process.argv[2];
const { abrirD1 } = require(raiz + '/tests/auxiliar/d1.cjs');
const { criarStoreD1 } = require(raiz + '/src/d1/repositorio');
const { criarContexto, tratar } = require(raiz + '/src/nucleo');

const { minutosAbsolutos } = require(raiz + '/src/tempo');
let linhas = 0;
let idas = 0; const porTipo = {};
function contar(tipo) { idas++; porTipo[tipo] = (porTipo[tipo] || 0) + 1; }
function envolverDB(DB) {
  return new Proxy(DB, {
    get(alvo, p) {
      if (p === 'prepare') return (sql) => {
        const st = alvo.prepare(sql);
        const envolver = (s) => new Proxy(s, { get(a, q) {
          if (q === 'bind') return (...args) => envolver(a.bind(...args));
          if (['first', 'all', 'run', 'raw'].includes(q)) return async (...x) => {
            contar(q);
            const resultado = await a[q](...x);
            if (q === 'all' && /FROM reservas WHERE empresa_id/i.test(sql)) linhas += resultado.results.length;
            return resultado;
          };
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
  const workspaceId = 'ws_medicao';
  await semeador.workspaceCriar({ id: workspaceId, nome: 'Teste' });
  await semeador.empresaCriar({ id: E, workspaceId, nome: 'Cantina', agente: {}, ambientes: [{ nome: 'Salão', mesas: ['S1', 'S2', 'S3', 'S4'].map((id) => ({ id, capacidade: 4, reservavel: true })) }] });
  // 29 dias anteriores e uma reserva que cruza a janela das 20h.
  for (let i = 0; i < 30; i++) {
    const data = new Date(Date.UTC(2030, 0, 1 - i)).toISOString().slice(0, 10);
    const horario = '19:30';
    const inicio = minutosAbsolutos(data, horario);
    const r = await semeador.reservaCriar({ empresaId: E, chave: 'k' + i,
      candidatas: [{ mesaId: 'S1', ambiente: 'Salão' }],
      reserva: { data, horario, pessoas: 2, inicio, fim: inicio + 90 } });
    if (!r.criada) throw new Error('Falha ao criar reserva ' + i);
  }
  const DB = envolverDB(d1.DB);
  const store = criarStoreD1({ DB, BUCKET: d1.BUCKET });
  const ctx = criarContexto({ store, tokens: { cliente: 'teste' } });
  const chamar = (m, u) => tratar({ metodo: m, url: u, headers: { authorization: 'Bearer teste' }, corpo: null }, ctx);
  async function medir(nome, fn, reps = 15) {
    linhas = 0; idas = 0; for (const k in porTipo) delete porTipo[k];
    await fn(); const n = idas, reservasRetornadas = linhas; const det = { ...porTipo };
    const t0 = process.hrtime.bigint(); for (let i = 0; i < reps; i++) await fn(); const ms = Number(process.hrtime.bigint() - t0) / 1e6 / reps;
    console.log(JSON.stringify({ operacao: nome, idas: n, reservasRetornadas, detalhe: det, ms_medio_local: Number(ms.toFixed(2)) }));
  }
  const criadaEm = new Date().toISOString();
  const expiraEm = new Date(Date.now() + 3600000).toISOString();
  const dados = { nome: 'Teste', email: 'teste@example.invalid', papel: 'equipe', empresas: [E],
    senhaHash: 'a'.repeat(64), salt: 'b'.repeat(32), iteracoes: 100000 };
  const usuario = await semeador.usuarioCriar({ ...dados, criadoEm: criadaEm });
  const membro = await semeador.membroCriar(workspaceId, dados);
  for (const tipo of ['s1_', 'a1_']) {
    const token = tipo + store.plat.aleatorio(32);
    const tokenHash = await store.plat.sha256Hex(token);
    const sessao = { tokenHash, criadaEm, expiraEm };
    if (tipo === 's1_') await semeador.sessaoCriar({ ...sessao, usuarioId: usuario.id });
    else await semeador.acessoSessaoCriar(workspaceId, { ...sessao, membroId: membro.id, email: dados.email, papel: dados.papel });
    await medir('GET /eu ' + tipo, async () => {
      const r = await tratar({ metodo: 'GET', url: '/eu', headers: { authorization: 'Bearer ' + token }, corpo: null }, ctx);
      const eu = typeof r.corpo === 'string' ? JSON.parse(r.corpo) : r.corpo;
      if (r.status !== 200 || eu.empresas?.[0] !== E) throw new Error('sessão ' + tipo + ' ' + r.status);
    });
  }
  await medir('empresaObter(sem conhecimento)', () => store.empresaObter(E, { incluirConhecimento: false }));
  await medir('empresaListar(sem conhecimento)', () => store.empresaListar({ incluirConhecimento: false }));
  await medir('GET /empresas/:id/mapa', async () => { const r = await chamar('GET', `/empresas/${E}/mapa?data=2030-01-01&horario=20:00`); if (r.status !== 200) throw new Error('mapa ' + r.status); });
  await medir('GET /empresas/:id/agente', async () => { const r = await chamar('GET', `/empresas/${E}/agente`); if (r.status !== 200) throw new Error('agente ' + r.status); });
  await medir('GET /empresas/:id/disponibilidade', async () => { const r = await chamar('GET', `/empresas/${E}/disponibilidade?data=2030-01-01&horario=20:00&pessoas=2`); if (r.status !== 200) throw new Error('disp ' + r.status); });
  await medir('GET /empresas/:id/reservas', async () => { const r = await chamar('GET', `/empresas/${E}/reservas`); if (r.status !== 200) throw new Error('res ' + r.status); });
  for (const f of fins) await f();
})().catch((e) => { console.error(e); process.exit(1); });
