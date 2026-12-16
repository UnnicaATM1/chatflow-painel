'use strict';

// Migração 0008 (TASK-009) com dados antigos: SQLite (db/migrations) e Postgres/PGlite (db/postgres/migrations).
// Parte do esquema da 0007, grava dados no modelo antigo (empresa = workspace), aplica a 0008 e confere o que ficou.
// Só endereços x@example.invalid e hashes inventados.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, readdirSync } = require('node:fs');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { criarRepositorioSqlite } = require('../src/sqlite/repositorio');
const { plataformaWeb } = require('../src/plataforma');

const AGORA = '2026-11-21T15:00:00.000Z';
const plat = { ...plataformaWeb(), agora: () => Date.parse(AGORA) };

const raiz = join(__dirname, '..');
const lerPasta = (pasta, ate) => readdirSync(join(raiz, pasta)).filter((f) => f.endsWith('.sql')).sort()
  .filter((f) => (ate === undefined ? true : f.slice(0, 4) <= ate)).map((f) => [f, readFileSync(join(raiz, pasta, f), 'utf8')]);
const hash = 'a'.repeat(64);

test('as migrações 0008 do SQLite e do D1 são idênticas', () => {
  assert.equal(readFileSync(join(raiz, 'db/migrations/0008_workspaces.sql'), 'utf8'), readFileSync(join(raiz, 'src/d1/migrations/0008_workspaces.sql'), 'utf8'));
});

test('SQLite: a 0008 preserva dados antigos, cria workspaces, liga membros às empresas e remove o legado sem saída', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  for (const [, sql] of lerPasta('db/migrations', '0007')) db.exec(sql);
  const empresa = (id, nome, nicochat) => db.prepare(`INSERT INTO empresas (id, nome, nome_normalizado, agente, modulos, nicochat_workspace_id) VALUES (?, ?, ?, '{}', '{}', ?)`)
    .run(id, nome, nome.toLowerCase(), nicochat);
  empresa('e1', 'Alfa', '119255');
  empresa('e2', 'Beta', '777');
  empresa('e3', 'Legado', null);
  db.prepare("INSERT INTO ambientes (empresa_id, nome, nome_normalizado) VALUES ('e1', 'Salão', 'salão')").run();
  const membro = (id, empresaId, email, papel, senha) => db.prepare(`INSERT INTO membros (id, empresa_id, email, nome, papel, senha_hash, salt, iteracoes, criado_em)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, '2026-11-20T10:00:00.000Z')`).run(id, empresaId, email, id, papel, senha ? hash : null, senha ? 'b'.repeat(32) : null, senha ? 1000 : null);
  membro('m1', 'e1', 'gestor@example.invalid', 'gestor', true);
  membro('m2', 'e1', 'adm@example.invalid', 'adm', true);
  membro('m3', 'e2', 'convidado@example.invalid', 'equipe', false);
  membro('m4', 'e3', 'legado@example.invalid', 'equipe', true);
  const token = (id, membroId, empresaId, h) => db.prepare(`INSERT INTO tokens_senha (id, empresa_id, membro_id, tipo, token_hash, criado_em, expira_em)
    VALUES (?, ?, ?, 'convite', ?, '2026-11-20T10:00:00.000Z', '2026-11-27T10:00:00.000Z')`).run(id, empresaId, membroId, h);
  token('t1', 'm3', 'e2', 'th1');
  token('t4', 'm4', 'e3', 'th4');
  const sessao = (h, empresaId, membroId, papel) => db.prepare(`INSERT INTO sessoes_acesso (token_hash, empresa_id, membro_id, email, papel, criada_em, expira_em)
    VALUES (?, ?, ?, 'x@example.invalid', ?, '2026-11-20T10:00:00.000Z', '2026-11-27T10:00:00.000Z')`).run(h, empresaId, membroId, papel);
  sessao('sh1', 'e1', 'm1', 'gestor');
  sessao('sh4', 'e3', 'm4', 'equipe');
  db.prepare("INSERT INTO tentativas_login (empresa_id, email, n, ate) VALUES ('e1', 'gestor@example.invalid', 3, 99)").run();
  db.prepare("INSERT INTO tentativas_login (empresa_id, email, n, ate) VALUES ('e3', 'legado@example.invalid', 1, 99)").run();

  db.exec(readFileSync(join(raiz, 'db/migrations/0008_workspaces.sql'), 'utf8'));

  const todas = (sql, ...p) => db.prepare(sql).all(...p).map((l) => ({ ...l }));
  assert.deepEqual(todas('SELECT id, nome FROM workspaces ORDER BY id'), [{ id: '119255', nome: '119255' }, { id: '777', nome: '777' }]);
  assert.deepEqual(todas('SELECT id, workspace_id, nicochat_workspace_id AS n FROM empresas ORDER BY id'),
    [{ id: 'e1', workspace_id: '119255', n: '119255' }, { id: 'e2', workspace_id: '777', n: '777' }, { id: 'e3', workspace_id: null, n: null }]);
  assert.equal(db.prepare('SELECT count(*) AS n FROM ambientes').get().n, 1, 'dados de negócio intactos');
  assert.deepEqual(todas('SELECT id, workspace_id, email, papel, senha_hash IS NOT NULL AS tem FROM membros ORDER BY id'), [
    { id: 'm1', workspace_id: '119255', email: 'gestor@example.invalid', papel: 'gestor', tem: 1 },
    { id: 'm2', workspace_id: '119255', email: 'adm@example.invalid', papel: 'adm', tem: 1 },
    { id: 'm3', workspace_id: '777', email: 'convidado@example.invalid', papel: 'equipe', tem: 0 }]);
  assert.deepEqual(todas('SELECT membro_id, empresa_id FROM membro_empresas ORDER BY membro_id'), [{ membro_id: 'm1', empresa_id: 'e1' }, { membro_id: 'm3', empresa_id: 'e2' }],
    'gestor e equipe veem a empresa de origem; o adm não tem linhas');
  assert.deepEqual(todas('SELECT id, workspace_id FROM tokens_senha'), [{ id: 't1', workspace_id: '777' }]);
  assert.deepEqual(todas('SELECT token_hash, workspace_id FROM sessoes_acesso'), [{ token_hash: 'sh1', workspace_id: '119255' }]);
  assert.deepEqual(todas('SELECT workspace_id, email, n FROM tentativas_login'), [{ workspace_id: '119255', email: 'gestor@example.invalid', n: 3 }]);
  assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name LIKE 'mig\\_%' ESCAPE '\\'").get().n, 0, 'sem tabelas temporárias');
  assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);

  // a FK composta recusa permissão para empresa de outro workspace
  assert.throws(() => db.prepare("INSERT INTO membro_empresas (workspace_id, membro_id, empresa_id) VALUES ('119255', 'm1', 'e2')").run(), /FOREIGN KEY/);
  // mover a empresa com permissões penduradas é recusado pela FK; sem elas, várias empresas no mesmo workspace são permitidas
  assert.throws(() => db.prepare("UPDATE empresas SET workspace_id = '119255' WHERE id = 'e2'").run(), /FOREIGN KEY/);
  db.prepare("DELETE FROM membro_empresas WHERE empresa_id = 'e2'").run();
  db.prepare("UPDATE empresas SET nicochat_workspace_id = '119255', workspace_id = '119255' WHERE id = 'e2'").run();
  assert.equal(db.prepare("SELECT count(*) AS n FROM empresas WHERE workspace_id = '119255'").get().n, 2);
  db.close();
});

test('SQLite: membro, sessão, convite e tentativas antigos continuam válidos depois da 0008 (pelo repositório)', async (t) => {
  const pasta = mkdtempSync(join(tmpdir(), 'chatflow-mig8-'));
  t.after(() => { try { rmSync(pasta, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* Windows pode segurar o arquivo um instante */ } });
  const caminho = join(pasta, 'a.sqlite');
  const db = new DatabaseSync(caminho);
  db.exec('PRAGMA foreign_keys = ON');
  for (const [, sql] of lerPasta('db/migrations', '0007')) db.exec(sql);
  db.exec('PRAGMA user_version = 7');
  const ins = (sql, ...p) => db.prepare(sql).run(...p);
  for (const [id, nic] of [['e1', '119255'], ['e3', null]]) ins(`INSERT INTO empresas (id, nome, nome_normalizado, agente, modulos, nicochat_workspace_id) VALUES (?, ?, ?, '{}', '{}', ?)`, id, id, id, nic);
  ins(`INSERT INTO membros (id, empresa_id, email, nome, papel, senha_hash, salt, iteracoes, criado_em) VALUES ('m1', 'e1', 'ana@example.invalid', 'Ana', 'gestor', ?, ?, 1000, '2026-11-20T10:00:00.000Z')`, hash, 'b'.repeat(32));
  ins(`INSERT INTO membros (id, empresa_id, email, nome, papel, criado_em) VALUES ('m4', 'e3', 'legado@example.invalid', 'Legado', 'equipe', '2026-11-20T10:00:00.000Z')`);
  ins(`INSERT INTO tokens_senha (id, empresa_id, membro_id, tipo, token_hash, criado_em, expira_em) VALUES ('t1', 'e1', 'm1', 'redefinicao', 'th1', '2026-11-20T10:00:00.000Z', '2026-11-27T10:00:00.000Z')`);
  ins(`INSERT INTO sessoes_acesso (token_hash, empresa_id, membro_id, email, papel, criada_em, expira_em) VALUES ('sh1', 'e1', 'm1', 'ana@example.invalid', 'gestor', '2026-11-20T10:00:00.000Z', '2026-11-27T10:00:00.000Z')`);
  ins(`INSERT INTO sessoes_acesso (token_hash, empresa_id, membro_id, email, papel, criada_em, expira_em) VALUES ('sh-adm', 'e1', NULL, 'root@example.invalid', 'adm', '2026-11-20T10:00:00.000Z', '2026-11-27T10:00:00.000Z')`);
  ins(`INSERT INTO sessoes_acesso (token_hash, empresa_id, membro_id, email, papel, criada_em, expira_em) VALUES ('sh-leg', 'e3', NULL, 'root@example.invalid', 'adm', '2026-11-20T10:00:00.000Z', '2026-11-27T10:00:00.000Z')`);
  ins("INSERT INTO tentativas_login (empresa_id, email, n, ate) VALUES ('e1', 'ana@example.invalid', 3, 99)");
  // contagem do que a migração remove (sem workspace possível)
  const removidos = {
    membros: db.prepare('SELECT count(*) AS n FROM membros m JOIN empresas e ON e.id = m.empresa_id WHERE e.nicochat_workspace_id IS NULL').get().n,
    sessoes: db.prepare('SELECT count(*) AS n FROM sessoes_acesso s JOIN empresas e ON e.id = s.empresa_id WHERE e.nicochat_workspace_id IS NULL').get().n,
  };
  assert.deepEqual(removidos, { membros: 1, sessoes: 1 });
  db.close();

  const store = criarRepositorioSqlite({ plat, caminho }); // aplica a 0008 ao abrir
  t.after(async () => { try { await store.fechar?.(); } catch { /* já fechado */ } });
  const sessao = await store.acessoSessaoPorHash('sh1');
  assert.deepEqual([sessao.workspaceId, sessao.membroId, sessao.papel, sessao.nome, sessao.empresas], ['119255', 'm1', 'gestor', 'Ana', ['e1']]);
  assert.deepEqual((await store.acessoSessaoPorHash('sh-adm')).empresas, ['e1'], 'sessão sem membro segue o workspace da empresa');
  assert.equal(await store.acessoSessaoPorHash('sh-leg'), null, 'sessão de empresa sem workspace é removida');
  const m = await store.membroPorEmail('119255', 'ana@example.invalid');
  assert.deepEqual([m.id, m.senhaHash, m.empresas, m.temSenha], ['m1', hash, ['e1'], true]);
  assert.equal(await store.membroObter('119255', 'm4'), null);
  assert.deepEqual(await store.tentativasLoginObter('119255', 'ana@example.invalid'), { n: 3, ate: 99 });
  assert.deepEqual(await store.tokenSenhaConsumir('th1', AGORA), { workspaceId: '119255', membroId: 'm1', tipo: 'redefinicao' });
  assert.equal((await store.empresaObter('e3', { incluirConhecimento: false })).workspaceId, null);
  assert.deepEqual((await store.empresaListar({ incluirConhecimento: false })).map((e) => [e.id, e.workspaceId]), [['e1', '119255'], ['e3', null]]);
});

test('SQLite: sem dados antigos a 0008 só cria o esquema novo', () => {
  const db = new DatabaseSync(':memory:');
  for (const [, sql] of lerPasta('db/migrations')) db.exec(sql);
  assert.equal(db.prepare('SELECT count(*) AS n FROM workspaces').get().n, 0);
  assert.equal(db.prepare('SELECT count(*) AS n FROM membros').get().n, 0);
  db.close();
});

test('Postgres/PGlite: a 0008 renomeia empresa, preserva dados de negócio e migra o acesso por workspace', async (t) => {
  const { PGlite } = await import('@electric-sql/pglite');
  const { btree_gist } = await import('@electric-sql/pglite/contrib/btree_gist');
  const db = new PGlite({ extensions: { btree_gist } });
  t.after(() => db.close());
  await db.exec(`CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS; CREATE SCHEMA IF NOT EXISTS extensions;`);
  for (const [, sql] of lerPasta('db/postgres/migrations', '0007')) await db.exec(sql);

  // modelo antigo: `workspaces` é a empresa e `workspace_id` o id dela
  for (const [id, nicochat] of [['e1', '119255'], ['e2', '777'], ['e3', null]]) {
    await db.query(`INSERT INTO workspaces (id, nome, nome_normalizado, agente, modulos, nicochat_workspace_id) VALUES ($1, $2, $2, '{}', '{}', $3)`, [id, `Empresa ${id}`, nicochat]);
  }
  const { rows: [{ id: ambienteId }] } = await db.query("INSERT INTO ambientes (workspace_id, nome, nome_normalizado) VALUES ('e1', 'Salão', 'salão') RETURNING id");
  await db.query("INSERT INTO mesas (workspace_id, ambiente_id, mesa_id, capacidade, reservavel) VALUES ('e1', $1, 'S1', 4, true)", [ambienteId]);
  await db.query(`INSERT INTO reservas (id, workspace_id, codigo, mesa_id, ambiente, data, horario, pessoas, inicio, fim, status)
    VALUES ('r1', 'e1', 'AAAAAAAA', 'S1', 'Salão', '2026-11-25', '20:00', 2, 1000, 1090, 'confirmada')`);
  await db.query("INSERT INTO historico (workspace_id, entidade, acao, evento) VALUES ('e1', 'reserva', 'criada', '{}')");
  const membro = (id, empresa, email, camada, senha) => db.query(`INSERT INTO membros (id, workspace_id, email, nome, camada, senha_hash, senha_salt, senha_iteracoes)
    VALUES ($1, $2, $3, $1, $4, $5, $6, $7)`, [id, empresa, email, camada, senha ? hash : null, senha ? 'b'.repeat(32) : null, senha ? 1000 : null]);
  await membro('m1', 'e1', 'gestor@example.invalid', 'gestor', true);
  await membro('m2', 'e1', 'adm@example.invalid', 'adm', true);
  await membro('m3', 'e2', 'convidado@example.invalid', 'equipe', false);
  await membro('m4', 'e3', 'legado@example.invalid', 'equipe', true);
  const ate = '2026-11-27T10:00:00.000Z';
  await db.query("INSERT INTO tokens_senha (id, workspace_id, membro_id, tipo, token_hash, expira_em) VALUES ('t1', 'e2', 'm3', 'convite', 'th1', $1), ('t4', 'e3', 'm4', 'convite', 'th4', $1)", [ate]);
  await db.query("INSERT INTO sessoes (token_hash, workspace_id, membro_id, email, camada, criada_em, expira_em) VALUES ('sh1', 'e1', 'm1', 'x@example.invalid', 'gestor', $1, $1), ('sh4', 'e3', 'm4', 'y@example.invalid', 'equipe', $1, $1)", [ate]);
  await db.query("INSERT INTO tentativas_login (workspace_id, email, n, ate) VALUES ('e1', 'gestor@example.invalid', 3, $1), ('e3', 'legado@example.invalid', 1, $1)", [ate]);

  for (const [arquivo, sql] of lerPasta('db/postgres/migrations')) if (arquivo.startsWith('0008')) await db.exec(sql);

  const linhas = async (sql, ...p) => (await db.query(sql, p)).rows.map((l) => ({ ...l }));
  assert.deepEqual(await linhas('SELECT id, nome FROM workspaces ORDER BY id'), [{ id: '119255', nome: '119255' }, { id: '777', nome: '777' }]);
  assert.deepEqual(await linhas('SELECT id, workspace_id FROM empresas ORDER BY id'),
    [{ id: 'e1', workspace_id: '119255' }, { id: 'e2', workspace_id: '777' }, { id: 'e3', workspace_id: null }]);
  assert.equal((await linhas("SELECT count(*)::int AS n FROM reservas WHERE empresa_id = 'e1'"))[0].n, 1);
  assert.equal((await linhas("SELECT count(*)::int AS n FROM mesas WHERE empresa_id = 'e1'"))[0].n, 1);
  assert.equal((await linhas("SELECT count(*)::int AS n FROM historico WHERE empresa_id = 'e1'"))[0].n, 1);
  assert.equal((await linhas("SELECT count(*)::int AS n FROM reservas_codigos WHERE empresa_id = 'e1'"))[0].n, 1, 'o gatilho de códigos segue valendo com a coluna nova');
  await assert.rejects(() => db.query(`INSERT INTO reservas (id, empresa_id, codigo, mesa_id, ambiente, data, horario, pessoas, inicio, fim, status)
    VALUES ('r2', 'e1', 'AAAAAAAA', 'S1', 'Salão', '2026-11-26', '20:00', 2, 5000, 5090, 'confirmada')`), { code: '23505' }, 'código emitido uma vez');
  assert.deepEqual(await linhas('SELECT id, workspace_id, email, camada, senha_hash IS NOT NULL AS tem FROM membros ORDER BY id'), [
    { id: 'm1', workspace_id: '119255', email: 'gestor@example.invalid', camada: 'gestor', tem: true },
    { id: 'm2', workspace_id: '119255', email: 'adm@example.invalid', camada: 'adm', tem: true },
    { id: 'm3', workspace_id: '777', email: 'convidado@example.invalid', camada: 'equipe', tem: false }]);
  assert.deepEqual(await linhas('SELECT membro_id, empresa_id FROM membro_empresas ORDER BY membro_id'), [{ membro_id: 'm1', empresa_id: 'e1' }, { membro_id: 'm3', empresa_id: 'e2' }]);
  assert.deepEqual(await linhas('SELECT id, workspace_id FROM tokens_senha'), [{ id: 't1', workspace_id: '777' }]);
  assert.deepEqual(await linhas('SELECT token_hash, workspace_id FROM sessoes'), [{ token_hash: 'sh1', workspace_id: '119255' }]);
  assert.deepEqual(await linhas('SELECT workspace_id, n FROM tentativas_login'), [{ workspace_id: '119255', n: 3 }]);
  assert.equal((await linhas("SELECT count(*)::int AS n FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE 'mig\\_%'"))[0].n, 0);
  await assert.rejects(() => db.query("INSERT INTO membro_empresas (workspace_id, membro_id, empresa_id) VALUES ('119255', 'm1', 'e2')"), { code: '23503' }, 'empresa de outro workspace');

  // RLS ligado e forçado em todas as tabelas, inclusive as criadas pela 0008
  const sem = (await linhas(`SELECT relname FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p')
    AND NOT (relrowsecurity AND relforcerowsecurity)`)).map((l) => l.relname);
  assert.deepEqual(sem, []);
  for (const tabela of ['workspaces', 'empresas', 'membros', 'membro_empresas', 'tokens_senha', 'sessoes', 'tentativas_login']) {
    await db.exec('SET ROLE anon');
    try { await assert.rejects(() => db.query(`SELECT * FROM public.${tabela}`), { code: '42501' }, tabela); } finally { await db.exec('RESET ROLE'); }
  }
  // mover a empresa com permissões penduradas é recusado pela FK; sem elas, várias empresas no mesmo workspace são permitidas
  await assert.rejects(() => db.query("UPDATE empresas SET workspace_id = '119255' WHERE id = 'e2'"), { code: '23503' });
  await db.query("DELETE FROM membro_empresas WHERE empresa_id = 'e2'");
  await db.query("UPDATE empresas SET workspace_id = '119255', nicochat_workspace_id = '119255' WHERE id = 'e2'");
  assert.equal((await linhas("SELECT count(*)::int AS n FROM empresas WHERE workspace_id = '119255'"))[0].n, 2);

  await db.exec(readFileSync(join(raiz, 'db/postgres/migrations/0009_formatos_reservas.sql'), 'utf8'));
  // O repositório enxerga o que migrou: sessão e membro antigos seguem válidos no workspace deles.
  const { criarRepositorioPostgres } = await import('../src/postgres/repositorio.js');
  const ajustar = (r) => ({ rows: r.rows, rowCount: r.affectedRows ?? r.rows.length });
  const executor = { query: async (sql, p = []) => ajustar(await db.query(sql, p)),
    transaction: (f) => db.transaction((tx) => f({ query: async (sql, p = []) => ajustar(await tx.query(sql, p)) })), fechar: async () => {} };
  const store = criarRepositorioPostgres({ executor, plat: { ...(await import('../src/plataforma.js')).plataformaWeb(), agora: () => Date.parse('2026-11-21T15:00:00.000Z') } });
  assert.equal((await store.reservaObter('e1', 'AAAAAAAA')).criadaEm, null);
  assert.deepEqual((await store.empresaObter('e1')).formatos, { data: 'dd/mm/aaaa', hora: '24h' });
  const sessao = await store.acessoSessaoPorHash('sh1');
  assert.deepEqual([sessao.workspaceId, sessao.membroId, sessao.papel, sessao.empresas], ['119255', 'm1', 'gestor', ['e1']]);
  assert.equal((await store.membroPorEmail('119255', 'gestor@example.invalid')).senhaHash, hash);
  assert.deepEqual(await store.tokenSenhaConsumir('th1', '2026-11-21T15:00:00.000Z'), { workspaceId: '777', membroId: 'm3', tipo: 'convite' });
  assert.equal((await store.empresaObter('e3', { incluirConhecimento: false })).workspaceId, null);
});
