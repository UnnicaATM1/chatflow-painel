'use strict';
// Ensaio LOCAL da subida da produção (TASK-043): D1 em memória (Miniflare), dados inventados, nada remoto, nenhuma chave real.
// Uso: node scripts/ensaio-subida-producao.cjs <pasta do código 0.3.1> [pasta do código novo = esta]
// Fases: 1) banco em 0010 com o código 0.3.1 e dados inventados; 2) aplica 0011 a 0013 do código novo;
// 3) confere contagens e chaves intactas; 4) o código 0.3.1 continua funcionando com o banco em 0013 (volta atrás);
// 5) o código novo usa as tabelas novas; 6) exclusão de empresa com cascata nas tabelas novas.
const assert = require('node:assert/strict');
const { readFileSync, readdirSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { createHash } = require('node:crypto');
const antiga = resolve(process.argv[2] || '');
const nova = resolve(process.argv[3] || join(__dirname, '..'));
const { Miniflare } = require(join(nova, 'node_modules/miniflare'));
const carregar = (raiz) => ({ store: require(join(raiz, 'src/d1/repositorio')), nucleo: require(join(raiz, 'src/nucleo')), plat: require(join(raiz, 'src/plataforma')) });

function instrucoes(sql) {
  const comandos = []; let linhas = [];
  for (const linha of sql.split(/\r?\n/)) {
    if (!linha.trim() || linha.trimStart().startsWith('--')) continue;
    linhas.push(linha);
    if (linhas[0].startsWith('CREATE TRIGGER') ? linha === 'END;' : linha.trimEnd().endsWith(';')) { comandos.push(linhas.join('\n')); linhas = []; }
  }
  return comandos;
}
const migrar = async (DB, raiz, de, ate) => {
  const pasta = join(raiz, 'src/d1/migrations');
  for (const arquivo of readdirSync(pasta).sort()) {
    const n = Number(arquivo.slice(0, 4));
    if (n < de || n > ate) continue;
    await DB.batch(instrucoes(readFileSync(join(pasta, arquivo), 'utf8')).map((c) => DB.prepare(c)));
    console.log(`  aplicada ${arquivo}`);
  }
};
const TABELAS = ['empresas', 'reservas', 'historico', 'conhecimento', 'membros', 'sessoes', 'mia_acesso', 'mia_conversas', 'mia_acoes'];
const contar = async (DB) => {
  const r = {};
  for (const t of TABELAS) r[t] = (await DB.prepare(`SELECT COUNT(*) AS n FROM ${t}`).first()).n;
  return r;
};
const resumo = async (DB, tabela, colunas) => createHash('sha256')
  .update(JSON.stringify((await DB.prepare(`SELECT ${colunas} FROM ${tabela} ORDER BY 1, 2`).all()).results)).digest('hex').slice(0, 16);
const ok = (msg) => console.log(`  OK  ${msg}`);

(async () => {
  const runtime = new Miniflare({ modules: true, script: 'export default { fetch() { return new Response(null); } };', compatibilityDate: '2025-01-01',
    d1Databases: { DB: 'chatflow' }, r2Buckets: { BUCKET: 'chatflow-anexos' } });
  try {
    const { DB, BUCKET } = await runtime.getBindings();
    const velho = carregar(antiga), novo = carregar(nova);
    console.log('FASE 1: banco em 0010 (código 0.3.1) com dados inventados');
    await migrar(DB, antiga, 1, 10);
    const v = velho.store.criarStoreD1({ DB, BUCKET });
    const empresas = ['ensaio_a', 'ensaio_b'].map((id, i) => ({ id, nome: `Empresa de ensaio ${i + 1}`, agente: {},
      ambientes: [{ nome: 'Salão', mesas: ['S1', 'S2'].map((m) => ({ id: m, capacidade: 4, reservavel: true })) }] }));
    for (const e of empresas) await v.empresaCriar(e);
    const ctx = velho.nucleo.criarContexto({ store: v, tokens: { cliente: 'ensaio-sintetico' } });
    const chamar = (c) => (metodo, url, corpo, chave) => velho.nucleo.tratar({ metodo, url,
      headers: { authorization: 'Bearer ensaio-sintetico', ...(chave ? { 'idempotency-key': chave } : {}) },
      corpo: corpo === undefined ? null : new TextEncoder().encode(JSON.stringify(corpo)) }, c);
    const api = chamar(ctx);
    for (const e of empresas) for (const [i, m] of ['S1', 'S2'].entries()) {
      const r = await api('POST', `/empresas/${e.id}/reservas`, { mesaId: m, pessoas: 2, data: '2030-01-0' + (i + 1), horario: '20:00' }, `${e.id}-${m}`);
      assert.equal(r.status, 201, JSON.stringify(r.corpo));
    }
    await v.miaAcessoDefinir('ensaio_a', { ativo: true, retencaoDias: 40, salt: 'sal-ensaio', em: '2026-12-20T10:00:00.000Z', por: 'ensaio' });
    const conv = (id, dia) => ({ id, canal: 'whatsapp', inicio: `${dia}T15:00:00.000Z`, fim: null, dia, mensagens: 4, desfecho: 'concluiu', motivo: null,
      resumo: null, contatoHash: 'h-' + id, contatoFinal: '1234', termos: [] });
    await v.miaIngerir('ensaio_a', [conv('c1', '2026-12-21'), conv('c2', '2026-12-22'), conv('c3', '2026-12-22')], '2026-12-23T12:00:00.000Z');
    await v.miaAcaoCriar('ensaio_a', { id: 'a1', motivo: null, descricao: 'ação de ensaio', responsavel: null, criadaEm: '2026-12-23T12:00:00.000Z' });
    const antes = await contar(DB);
    const impressoes = { empresas: await resumo(DB, 'empresas', 'id, nome, chave, workspace_id'), reservas: await resumo(DB, 'reservas', '*'),
      mia_conversas: await resumo(DB, 'mia_conversas', 'empresa_id, conversa_id, dia, desfecho'), mia_acesso: await resumo(DB, 'mia_acesso', '*') };
    console.log('  contagens antes:', JSON.stringify(antes));
    assert.ok(antes.empresas === 2 && antes.reservas === 4 && antes.mia_conversas === 3);

    console.log('FASE 2: aplica 0011 a 0013 (código novo)');
    await migrar(DB, nova, 11, 13);
    const tabelasNovas = (await DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('mia_apagados','mia_parametros','mia_parametros_seq','mia_respostas','mia_vigia') ORDER BY name").all()).results.map((l) => l.name);
    assert.deepEqual(tabelasNovas, ['mia_apagados', 'mia_parametros', 'mia_parametros_seq', 'mia_respostas', 'mia_vigia']);

    console.log('FASE 3: contagens e chaves intactas');
    assert.deepEqual(await contar(DB), antes); ok('contagens iguais às de antes');
    for (const [t, cols] of [['empresas', 'id, nome, chave, workspace_id'], ['reservas', '*'], ['mia_conversas', 'empresa_id, conversa_id, dia, desfecho'], ['mia_acesso', '*']])
      assert.equal(await resumo(DB, t, cols), impressoes[t]);
    ok('impressão digital das tabelas antigas (inclui chave das empresas e sal da MIA) idêntica');
    for (const t of ['mia_apagados', 'mia_parametros', 'mia_parametros_seq', 'mia_respostas', 'mia_vigia']) assert.equal((await DB.prepare(`SELECT COUNT(*) AS n FROM ${t}`).first()).n, 0);
    ok('tabelas novas vazias');

    console.log('FASE 4: volta atrás: código 0.3.1 com o banco em 0013');
    const v2 = velho.store.criarStoreD1({ DB, BUCKET });
    const api2 = chamar(velho.nucleo.criarContexto({ store: v2, tokens: { cliente: 'ensaio-sintetico' } }));
    assert.equal((await api2('GET', '/empresas/ensaio_a/reservas')).status, 200);
    const nova1 = await api2('POST', '/empresas/ensaio_b/reservas', { mesaId: 'S1', pessoas: 3, data: '2030-02-01', horario: '19:00' }, 'volta-1');
    assert.equal(nova1.status, 201); ok('lista e cria reserva');
    assert.equal((await api2('DELETE', `/empresas/ensaio_b/reservas/${nova1.corpo.reservaId}`)).status, 200); ok('cancela reserva');
    assert.equal((await v2.miaIngerir('ensaio_a', [conv('c4', '2026-12-23')], '2026-12-23T13:00:00.000Z')).criadas, 1); ok('MIA grava conversa nova');
    assert.equal((await v2.miaFunil('ensaio_a', { de: '2026-12-20', ate: '2026-12-23' })).total, 4); ok('MIA lê o funil');
    assert.equal((await v2.miaRetencaoAplicar('ensaio_a', '2026-12-01', 100)) !== undefined, true); ok('MIA aplica retenção');
    const emp = await v2.empresaObter('ensaio_a');
    assert.equal(emp.id, 'ensaio_a'); await v2.historicoListar('ensaio_a'); ok('empresa e histórico lidos');
    await v2.empresaExcluir('ensaio_b', { empresaId: 'ensaio_b', entidade: 'empresa', entidadeId: 'ensaio_b', acao: 'excluir' });
    assert.equal(await v2.empresaObter('ensaio_b'), null); ok('exclui empresa (cascata com as tabelas novas presentes)');

    console.log('FASE 5: código novo usa as tabelas novas');
    const n = novo.store.criarStoreD1({ DB, BUCKET });
    const c = { ativo: true, inicio: '16:00', fim: '02:00', dias: [1, 2, 3, 4, 5], intervaloMin: 20 };
    const salvo = await n.miaVigiaSalvar('ensaio_a', c);
    assert.equal(await n.miaVigiaReservar('ensaio_a', { controle: salvo.controle, proximaEm: '2026-12-23T19:20:00.000Z', rodada: 'r1', rodadaAte: '2026-12-23T19:00:00.000Z' }), true);
    assert.equal(await n.miaVigiaConcluir('ensaio_a', { rodada: 'r1', ok: true, em: '2026-12-23T19:01:00.000Z' }), true);
    const ps = await n.miaParametrosSalvar('ensaio_a', [{ nome: 'Mesa externa', pergunta: 'Pediu mesa externa?', tipo: 'sim_nao', opcoes: [], ativo: true }], '2026-12-23T12:00:00.000Z');
    assert.equal(ps.ok, true);
    await n.miaIngerir('ensaio_a', [{ ...conv('c5', '2026-12-23'), respostas: { p1: 'sim' } }], '2026-12-23T14:00:00.000Z');
    assert.equal((await n.miaRespostasResumo('ensaio_a', { de: '2026-12-20', ate: '2026-12-23' }))[0].respondidas, 1);
    await n.miaContatoApagar('ensaio_a', 'h-c5', '2026-12-23T15:00:00.000Z');
    assert.equal((await DB.prepare('SELECT COUNT(*) AS n FROM mia_apagados').first()).n, 1); ok('vigia, parâmetros, respostas e contato apagado gravam');

    console.log('FASE 6: volta atrás com as tabelas novas CHEIAS');
    const v3 = velho.store.criarStoreD1({ DB, BUCKET });
    assert.equal((await v3.miaFunil('ensaio_a', { de: '2026-12-20', ate: '2026-12-23' })).total >= 3, true);
    assert.equal((await v3.miaRetencaoAplicar('ensaio_a', '2026-12-21', 100)) !== undefined, true);
    await v3.empresaExcluir('ensaio_a', { empresaId: 'ensaio_a', entidade: 'empresa', entidadeId: 'ensaio_a', acao: 'excluir' });
    for (const t of ['mia_vigia', 'mia_parametros', 'mia_parametros_seq', 'mia_respostas', 'mia_apagados', 'mia_conversas']) assert.equal((await DB.prepare(`SELECT COUNT(*) AS n FROM ${t}`).first()).n, 0, t);
    ok('código 0.3.1 lê, aplica retenção e exclui empresa; cascata limpa tudo, sem sobra');
    console.log('ENSAIO COMPLETO: tudo conferido');
  } finally { await runtime.dispose(); }
})().catch((e) => { console.error('FALHOU:', e); process.exitCode = 1; });
