'use strict';

// Etapa F (TASK-005): scripts/d1-para-postgres.mjs. D1 real (Miniflare) -> Postgres real (PGlite). Nada de rede.
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { abrirD1 } = require('./auxiliar/d1.cjs');
const { abrirPostgres } = require('./auxiliar/postgres.cjs');
const { plataformaWeb } = require('../src/plataforma');

const AGORA = Date.parse('2026-11-21T15:00:00Z');
const plat = { ...plataformaWeb(), agora: () => AGORA };
const cred = { senhaHash: 'a'.repeat(64), salt: 'b'.repeat(32), iteracoes: 100000 };
const reserva = (inicio) => ({ data: '2026-11-25', horario: '20:00', pessoas: 2, inicio, fim: inicio + 90, nomeCliente: 'Ana', contato: '4599', observacao: 'janela' });
const pedido = (empresaId, chave, inicio, mesaId = 'S1') => ({ empresaId, chave, candidatas: [{ mesaId, ambiente: 'Salão' }], reserva: reserva(inicio) });
const layout = () => [{ nome: 'Salão', mesas: [{ id: 'S1', capacidade: 4, reservavel: true, descricao: 'perto da janela' }, { id: 'S2', capacidade: 2, reservavel: false }] },
  { nome: 'Varanda', mesas: [{ id: 'V1', capacidade: 6, reservavel: true }] }];

async function semear(d1) {
  const store = d1.abrir({ plat });
  await store.workspaceCriar({ id: 'org_1', nome: 'Organização 1' });
  await store.empresaCriar({ id: 'empresa_1', nome: 'Alfa', agente: { nome: 'Agente A', z: 1, a: 2 }, ambientes: layout(), workspaceId: 'org_1' });
  await store.empresaCriar({ id: 'empresa_2', nome: 'Beta', agente: { nome: 'Agente B' }, ambientes: layout(), workspaceId: 'org_1' });
  await store.empresaCriar({ id: 'empresa_3', nome: 'Gama', agente: {}, ambientes: [] });
  await store.empresaCriar({ id: 'empresa_4', nome: 'Legado', agente: {}, ambientes: [] }); // sem workspace
  await store.empresaFormatosDefinir('empresa_1', { data: 'aaaa-mm-dd', hora: '12h' });
  await store.chaveDefinir('empresa_1', { hash: 'h'.repeat(64), criadaEm: 'x' });
  const r1 = await store.reservaCriar(pedido('empresa_1', 'k1', 1000));
  const r2 = await store.reservaCriar(pedido('empresa_1', 'k2', 2000));
  await store.reservaCriar(pedido('empresa_2', 'k1', 1000));
  await store.reservaCancelar('empresa_1', r2.reserva.id);
  await store.reservaExcluir('empresa_1', r2.reserva.id); // o código fica registrado em reservas_codigos
  const criada = await store.historicoAcrescentar({ empresaId: 'empresa_1', entidade: 'reserva', entidadeId: r1.reserva.id, acao: 'criada', usuarioNome: 'Ana', operador: 'Ana' });
  await store.historicoAcrescentar({ empresaId: 'empresa_1', entidade: 'reserva', entidadeId: r1.reserva.id, acao: 'desfeita', refSeq: criada.seq });
  await store.empresaExcluir('empresa_3', { empresaId: 'empresa_3', entidade: 'empresa', entidadeId: 'empresa_3', acao: 'excluida' });
  await store.conhecimentoCriar('empresa_1', { titulo: 'Menu', texto: 'x' }, 10);
  await store.conhecimentoCriar('empresa_1', { titulo: 'Doc', arquivo: { nome: 'a.txt', tipo: 'text/plain', base64: Buffer.from('anexo').toString('base64') } }, 10);
  await store.tentativasAdminGravar({ n: 2, ate: 12345 });
  await store.usuarioCriar({ nome: 'Rita', email: 'rita@x.com', papel: 'gestor', empresas: ['empresa_1', 'empresa_2'], criadoEm: '2026-11-25T10:00:00.000Z', ...cred });
  await store.usuarioCriar({ nome: 'Eva', email: 'Eva@x.com', papel: 'equipe', empresas: ['empresa_2'], criadoEm: '2026-11-25T10:00:00.000Z', ...cred });
  const root = await store.usuarioCriar({ nome: 'Root', email: 'root@x.com', papel: 'adm', empresas: [], criadoEm: '2026-11-25T10:00:00.000Z', ...cred });
  await store.usuarioCriar({ nome: 'Zed', email: 'zed@x.com', papel: 'adm', empresas: ['empresa_1'], criadoEm: '2026-11-25T10:00:00.000Z', ...cred });
  await store.usuarioCriar({ nome: 'Leo', email: 'leo@x.com', papel: 'equipe', empresas: ['empresa_4'], criadoEm: '2026-11-25T10:00:00.000Z', ...cred });
  // Modelo novo (TASK-009): vale mais que o usuário antigo de mesmo e-mail (Eva).
  await store.membroCriar('org_1', { email: 'ana@example.invalid', nome: 'Ana', papel: 'gestor', empresas: ['empresa_1'], ...cred });
  await store.membroCriar('org_1', { email: 'eva@x.com', nome: 'Eva Nova', papel: 'equipe', empresas: ['empresa_1'], ...cred });
  await store.usuarioAtualizar(root.id, { ativo: false });
  await store.sessaoCriar({ tokenHash: 's'.repeat(64), usuarioId: root.id, criadaEm: '2026-11-25T10:00:00.000Z', expiraEm: '2026-11-26T10:00:00.000Z' });
  return store;
}

async function tudo(db) {
  const { exportarD1 } = await import('../scripts/d1-para-postgres.mjs');
  return exportarD1(async (sql) => (await d1db(db).prepare(sql).all()).results);
}
const d1db = (d1) => d1.DB;
const contagens = async (executor) => {
  const db = await executor.db();
  const r = {};
  for (const t of ['workspaces', 'empresas', 'ambientes', 'mesas', 'reservas', 'reservas_codigos', 'idempotencia', 'conhecimento', 'historico', 'tentativas_admin', 'membros', 'membro_empresas', 'adm_emails', 'sessoes']) {
    r[t] = (await db.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n;
  }
  return r;
};

test('roundtrip D1 -> Postgres: dry-run não grava; gravar confere as contagens; rodar de novo não duplica', async (t) => {
  const d1 = await abrirD1(t);
  const storeD1 = await semear(d1);
  const origem = await tudo(d1);
  const pg = await abrirPostgres(t, { plat });
  const pasta = mkdtempSync(join(tmpdir(), 'chatflow-mig-'));
  t.after(() => rmSync(pasta, { recursive: true, force: true }));
  const { migrar } = await import('../scripts/d1-para-postgres.mjs');

  // dry-run (padrão): relatório completo, nada gravado, nenhum backup
  const seco = await migrar({ origem, executor: pg.executor, backupDir: pasta, agora: AGORA });
  assert.equal(seco.modo, 'dry-run');
  assert.equal(seco.backup, null);
  assert.ok(seco.tabelas.every((x) => x.origem === x.destino), JSON.stringify(seco.tabelas));
  assert.ok(seco.tabelas.find((x) => x.tabela === 'reservas').inseridas > 0);
  assert.deepEqual(Object.values(await contagens(pg.executor)).reduce((a, b) => a + b, 0), 0, 'dry-run não deixa nada');

  // gravar
  const gravado = await migrar({ origem, executor: pg.executor, gravar: true, backupDir: pasta, agora: AGORA });
  assert.equal(gravado.modo, 'gravado');
  assert.ok(gravado.tabelas.every((x) => x.origem === x.destino && x.inseridas === x.origem));
  const por = Object.fromEntries(gravado.tabelas.map((x) => [x.tabela, x.origem]));
  assert.deepEqual(por, { workspaces: 1, empresas: 3, ambientes: 4, mesas: 6, reservas: 2, reservas_codigos: 3, idempotencia: 3, conhecimento: 2,
    historico: 3, tentativas_admin: 1, membros: 4, membro_empresas: 4, adm_emails: 2 });
  assert.ok(gravado.avisos.some((a) => /anexo/.test(a)) && gravado.avisos.some((a) => /adm sem empresa/.test(a)) && gravado.avisos.some((a) => /sessões/.test(a)));
  assert.ok(gravado.avisos.some((a) => /sem workspace/.test(a)), 'usuário de empresa sem workspace não migra');
  assert.ok(statSync(gravado.backup.arquivo).isFile());
  const depois = await contagens(pg.executor);
  assert.equal(depois.sessoes, 0, 'sessões não migram');

  // idempotência: segunda rodada não insere nada, mesmas contagens
  const outra = await migrar({ origem, executor: pg.executor, gravar: true, backupDir: pasta, agora: AGORA + 1000 });
  assert.ok(outra.tabelas.every((x) => x.inseridas === 0 && x.origem === x.destino), JSON.stringify(outra.tabelas));
  assert.deepEqual(await contagens(pg.executor), depois);
  const backup2 = JSON.parse(readFileSync(outra.backup.arquivo, 'utf8'));
  assert.equal(backup2.reservas.length, 2, 'o backup tem o estado do destino antes da segunda rodada');

  // o repositório Postgres lê o mesmo que o D1 leu (empresas, reservas, histórico, na mesma ordem e com as mesmas chaves)
  const pgStore = pg.abrir();
  const instante = '2026-11-21T12:00:00-03:00';
  assert.equal(origem.reservas.find((r) => r.empresa_id === 'empresa_1').criada_em, instante);
  assert.equal((await pgStore.reservaListar('empresa_1'))[0].criadaEm, instante);
  const semAnexo = (e) => ({ ...e, conhecimento: [] });
  for (const id of ['empresa_1', 'empresa_2']) {
    assert.equal(JSON.stringify(semAnexo(await pgStore.empresaObter(id, { incluirConhecimento: false }))), JSON.stringify(semAnexo(await storeD1.empresaObter(id, { incluirConhecimento: false }))));
    assert.equal(JSON.stringify(await pgStore.reservaListar(id)), JSON.stringify(await storeD1.reservaListar(id)));
    assert.equal(JSON.stringify(await pgStore.historicoListar(id)), JSON.stringify(await storeD1.historicoListar(id)));
  }
  assert.equal(await pgStore.empresaPorChaveHash('h'.repeat(64)), 'empresa_1');
  assert.deepEqual((await pgStore.empresaListar({ incluirConhecimento: false })).map((e) => e.id), ['empresa_1', 'empresa_2', 'empresa_4']);
  assert.deepEqual((await pgStore.empresaListarDoWorkspace('org_1', { incluirConhecimento: false })).map((e) => e.id), ['empresa_1', 'empresa_2']);
  assert.equal((await pgStore.empresaObter('empresa_4', { incluirConhecimento: false })).workspaceId, null);
  assert.equal((await pgStore.historicoExcluidas()).length, 1);
  assert.deepEqual(await pgStore.tentativasAdminObter(), { n: 2, ate: 12345 });
  assert.equal(await pgStore.historicoDesfeito('empresa_1', 1), true);

  // membros novos e usuários antigos -> membros do workspace: camada nova, senha preservada, e-mail em minúsculas, empresas permitidas
  const db = await pg.executor.db();
  const membros = (await db.query('SELECT id, workspace_id, email, nome, camada, senha_hash, senha_salt, senha_iteracoes FROM membros ORDER BY workspace_id, email')).rows;
  assert.deepEqual(membros.map((m) => [m.workspace_id, m.email, m.camada]), [['org_1', 'ana@example.invalid', 'gestor'], ['org_1', 'eva@x.com', 'equipe'],
    ['org_1', 'rita@x.com', 'gestor'], ['org_1', 'zed@x.com', 'adm']]);
  assert.equal(membros.find((m) => m.email === 'eva@x.com').nome, 'Eva Nova', 'o membro do modelo novo vence o usuário antigo');
  assert.ok(membros.every((m) => m.senha_hash === cred.senhaHash && m.senha_salt === cred.salt && m.senha_iteracoes === cred.iteracoes));
  assert.deepEqual((await db.query('SELECT email FROM adm_emails ORDER BY email')).rows.map((r) => r.email), ['root@x.com', 'zed@x.com']);
  const permitidas = (await pgStore.membroListar('org_1')).map((m) => [m.email, m.empresas]);
  assert.deepEqual(permitidas.sort(), [['ana@example.invalid', ['empresa_1']], ['eva@x.com', ['empresa_1']], ['rita@x.com', ['empresa_1', 'empresa_2']], ['zed@x.com', []]]);

  // continuidade: o código emitido e apagado não volta, e o histórico segue a numeração
  await assert.rejects(() => db.query("INSERT INTO reservas_codigos (empresa_id, codigo) SELECT empresa_id, codigo FROM reservas_codigos LIMIT 1"), { code: '23505' });
  const novo = await pgStore.historicoAcrescentar({ empresaId: 'empresa_1', entidade: 'reserva', acao: 'x' });
  assert.equal(novo.seq, 4);
  assert.equal((await pgStore.reservaCriar({ ...pedido('empresa_2', 'k9', 5000, 'V1'), candidatas: [{ mesaId: 'V1', ambiente: 'Varanda' }] })).criada, true);
});

test('divergência de contagem: nada é gravado e o erro diz qual tabela', async (t) => {
  const d1 = await abrirD1(t);
  await semear(d1);
  const origem = await tudo(d1);
  const pg = await abrirPostgres(t, { plat });
  const db = await pg.executor.db();
  // Destino com um membro a mais numa workspace migrada: a conferência recusa.
  await db.query("INSERT INTO workspaces (id, nome) VALUES ('org_1', 'Organização 1')");
  await db.query(`INSERT INTO membros (id, workspace_id, email, nome, camada) VALUES ('intruso', 'org_1', 'i@x.com', 'I', 'equipe')`);
  const { migrar } = await import('../scripts/d1-para-postgres.mjs');
  const pasta = mkdtempSync(join(tmpdir(), 'chatflow-mig-'));
  t.after(() => rmSync(pasta, { recursive: true, force: true }));
  await assert.rejects(() => migrar({ origem, executor: pg.executor, gravar: true, backupDir: pasta }), /contagens divergem \(nada foi gravado\).*membros/);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM reservas')).rows[0].n, 0, 'a transação foi desfeita');
  assert.equal((await db.query('SELECT count(*)::int AS n FROM membros')).rows[0].n, 1);
});

test('origem em arquivo: JSON e SQL (export do wrangler) dão o mesmo resultado; a URL nunca vem por argumento', async (t) => {
  const d1 = await abrirD1(t);
  await semear(d1);
  const origem = await tudo(d1);
  const pasta = mkdtempSync(join(tmpdir(), 'chatflow-mig-'));
  t.after(() => rmSync(pasta, { recursive: true, force: true }));
  const { lerOrigemArquivo } = await import('../scripts/d1-para-postgres.mjs');
  writeFileSync(join(pasta, 'export.json'), JSON.stringify(origem));
  assert.deepEqual(await lerOrigemArquivo(join(pasta, 'export.json')), origem);
  // SQL no formato do `wrangler d1 export`: esquema e dados num SQLite em memória
  const { DatabaseSync } = require('node:sqlite');
  const sqlite = new DatabaseSync(':memory:');
  const { readdirSync } = require('node:fs');
  for (const f of readdirSync(join(__dirname, '../src/d1/migrations')).sort()) sqlite.exec(readFileSync(join(__dirname, '../src/d1/migrations', f), 'utf8'));
  const colunas = (tabela) => Object.keys(origem[tabela][0] || {});
  const linhas = [];
  for (const tabela of Object.keys(origem)) {
    for (const l of origem[tabela]) {
      const cols = Object.keys(l);
      linhas.push(`INSERT OR IGNORE INTO ${tabela} (${cols.join(',')}) VALUES (${cols.map((c) => (l[c] === null ? 'NULL' : typeof l[c] === 'number' ? l[c] : `'${String(l[c]).replace(/'/g, "''")}'`)).join(',')});`);
    }
  }
  assert.ok(colunas('empresas').length > 0);
  const sql = ['PRAGMA defer_foreign_keys=TRUE;', ...readdirSync(join(__dirname, '../src/d1/migrations')).sort().map((f) => readFileSync(join(__dirname, '../src/d1/migrations', f), 'utf8')), ...linhas].join('\n');
  writeFileSync(join(pasta, 'export.sql'), sql);
  const doSql = await lerOrigemArquivo(join(pasta, 'export.sql'));
  for (const tabela of Object.keys(origem)) assert.equal(doSql[tabela].length, origem[tabela].length, tabela);
  assert.deepEqual(doSql.reservas.map((r) => r.codigo), origem.reservas.map((r) => r.codigo));

  const { spawnSync } = require('node:child_process');
  const r = spawnSync(process.execPath, [join(__dirname, '../scripts/d1-para-postgres.mjs'), '--origem', join(pasta, 'export.json'), '--url', 'postgres://x:y@h/db'],
    { encoding: 'utf8', env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot } });
  assert.equal(r.status, 2);
  assert.ok(!/postgres:\/\//.test(r.stdout + r.stderr), 'a URL não aparece na saída');
  const semUrl = spawnSync(process.execPath, [join(__dirname, '../scripts/d1-para-postgres.mjs'), '--origem', join(pasta, 'export.json')],
    { encoding: 'utf8', env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot } });
  assert.equal(semUrl.status, 1);
  assert.match(semUrl.stderr, /CHATFLOW_POSTGRES_URL não está definida/);
});
