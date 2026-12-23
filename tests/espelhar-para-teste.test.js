'use strict';

// scripts/espelhar-para-teste.mjs (TASK-011): produção -> teste. Tudo com dublês: dois SQLite em memória fazem o papel
// dos D1 de produção e de teste, e o "wrangler" é uma função injetada. Nada toca D1, R2 ou rede reais.
// Dados sintéticos; e-mails só @example.invalid; hashes e chaves inventados.
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { spawnSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');

const raiz = join(__dirname, '..');
const migracoes = join(raiz, 'src/d1/migrations');
const mod = () => import('../scripts/espelhar-para-teste.mjs');
const configPath = join(raiz, 'wrangler.jsonc');
const bancosReais = async () => (await mod()).lerBancos(readFileSync(join(raiz, 'wrangler.jsonc'), 'utf8'));

// Conta Cloudflare sintética: o wrangler.jsonc do projeto não traz account_id, então a referência vem da variável ESPERADO.
const CONTA = 'a1'.repeat(16);
const ENV_OK = { CLOUDFLARE_ACCOUNT_ID: CONTA, CHATFLOW_CLOUDFLARE_ACCOUNT_ID_ESPERADO: CONTA };

const PII = { nome: 'Maria Teste Silvério', contato: '+55 11 90000-1234', obs: 'alergia a amendoim, aniversário' };
const hashSenha = 'a'.repeat(64);

function criarBanco({ ultimaMigracao } = {}) {
  const db = new DatabaseSync(':memory:');
  const arquivos = readdirSync(migracoes).filter((f) => f.endsWith('.sql')).sort();
  db.exec('CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TEXT)');
  for (const f of arquivos.slice(0, ultimaMigracao ?? arquivos.length)) {
    db.exec(readFileSync(join(migracoes, f), 'utf8'));
    db.prepare('INSERT INTO d1_migrations (name) VALUES (?)').run(f);
  }
  return db;
}
const q = (db, sql, ...p) => db.prepare(sql).all(...p).map((l) => ({ ...l }));
const lit = (v) => (v === null ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`);

// Formato do `wrangler d1 export`: esquema, dados, depois índices e gatilhos.
function exportar(db) {
  const mestre = q(db, "SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY rowid");
  const tabelas = mestre.filter((m) => m.type === 'table');
  const saida = ['PRAGMA defer_foreign_keys=TRUE;', ...tabelas.map((t) => `${t.sql};`)];
  for (const t of tabelas) {
    const cols = q(db, `PRAGMA table_xinfo("${t.name}")`).filter((c) => c.hidden === 0).map((c) => c.name).join(', ');
    for (const l of q(db, `SELECT ${cols} FROM "${t.name}" ORDER BY rowid`)) {
    saida.push(`INSERT INTO "${t.name}" (${Object.keys(l).join(', ')}) VALUES (${Object.values(l).map(lit).join(', ')});`);
    }
  }
  for (const m of mestre.filter((x) => x.type !== 'table')) saida.push(`${m.sql};`);
  return saida.join('\n') + '\n';
}

function semearProducao(db) {
  db.exec(`
    INSERT INTO workspaces (id, nome) VALUES ('119255', 'Workspace Sintético');
    INSERT INTO empresas (id, nome, nome_normalizado, agente, modulos, chave, nicochat_workspace_id, workspace_id)
      VALUES ('e1', 'Empresa Um', 'empresa um', '{"nome":"Agente"}', '{}', '{"hash":"${'c'.repeat(64)}"}', '119255', '119255'),
             ('e2', 'Empresa Dois', 'empresa dois', '{}', '{}', NULL, '119255', '119255');
    INSERT INTO ambientes (empresa_id, nome, nome_normalizado) VALUES ('e1', 'Salão', 'salão');
    INSERT INTO mesas (empresa_id, ambiente_id, mesa_id, capacidade, reservavel) SELECT 'e1', id, 'S1', 4, 1 FROM ambientes WHERE empresa_id = 'e1';
    INSERT INTO reservas (id, empresa_id, codigo, mesa_id, ambiente, data, horario, pessoas, inicio, fim, status, nome_cliente, contato, observacao)
      VALUES ('r1', 'e1', 'AAAAAAAA', 'S1', 'Salão', '2026-12-10', '20:00', 2, 1000, 1090, 'confirmada', '${PII.nome}', '${PII.contato}', '${PII.obs}'),
             ('r2', 'e1', 'BBBBBBBB', 'S1', 'Salão', '2026-12-11', '20:00', 2, 5000, 5090, 'cancelada', NULL, NULL, NULL),
             ('r3', 'e1', 'CCCCCCCC', 'S1', 'Salão', '2026-12-12', '20:00', 2, 9000, 9090, 'confirmada', 'Outro Cliente Fictício', '', NULL);
    DELETE FROM reservas WHERE id = 'r2'; -- o código BBBBBBBB continua em reservas_codigos
    INSERT INTO historico (empresa_id, entidade, entidade_id, acao, evento, ator_email, ator_nome) VALUES
      ('e1', 'reserva', 'AAAAAAAA', 'criada', '{"acao":"criada","depois":{"mesaId":"S1","nomeCliente":"${PII.nome}","contato":"${PII.contato}","observacao":"${PII.obs}","pessoas":2},"usuarioNome":"Equipe"}', 'equipe@example.invalid', 'Equipe'),
      ('e1', 'reserva', 'CCCCCCCC', 'editada', '{"acao":"editada","antes":{"nomeCliente":"Outro Cliente Fictício"},"depois":{"nomeCliente":"Outro Cliente Fictício"}}', NULL, NULL);
    INSERT INTO conhecimento (empresa_id, id, item) VALUES ('e1', 1, '{"titulo":"Menu","texto":"Pratos do dia"}'),
      ('e1', 2, '{"titulo":"Doc","arquivoChave":"empresas/e1/anexo-1"}');
    INSERT INTO membros (id, workspace_id, email, nome, papel, senha_hash, salt, iteracoes, criado_em)
      VALUES ('m1', '119255', 'gestor@example.invalid', 'Gestor', 'gestor', '${hashSenha}', '${'b'.repeat(32)}', 1000, '2026-12-01T10:00:00.000Z'),
             ('m2', '119255', 'adm@example.invalid', 'Adm', 'adm', '${hashSenha}', '${'b'.repeat(32)}', 1000, '2026-12-01T10:00:00.000Z');
    INSERT INTO membro_empresas (workspace_id, membro_id, empresa_id) VALUES ('119255', 'm1', 'e1');
    INSERT INTO idempotencia (empresa_id, chave, resposta, criada_em) VALUES ('e1', 'kp', '{"nomeCliente":"${PII.nome}"}', 1);
    INSERT INTO sessoes_acesso (token_hash, workspace_id, membro_id, email, papel, criada_em, expira_em)
      VALUES ('sessao-prod', '119255', 'm1', 'gestor@example.invalid', 'gestor', '2026-12-01T10:00:00.000Z', '2026-12-30T10:00:00.000Z');
    INSERT INTO tokens_senha (id, workspace_id, membro_id, tipo, token_hash, criado_em, expira_em)
      VALUES ('t1', '119255', 'm1', 'convite', 'token-prod', '2026-12-01T10:00:00.000Z', '2026-12-30T10:00:00.000Z');
    INSERT INTO tentativas_login (workspace_id, email, n, ate) VALUES ('119255', 'gestor@example.invalid', 2, 99);
  `);
}

function semearTesteAntigo(db) {
  db.exec(`
    INSERT INTO workspaces (id, nome) VALUES ('ws_velho', 'Teste Antigo');
    INSERT INTO empresas (id, nome, nome_normalizado, agente, modulos, workspace_id) VALUES ('velha', 'Velha', 'velha', '{}', '{}', 'ws_velho');
    INSERT INTO membros (id, workspace_id, email, nome, papel, criado_em) VALUES ('mv', 'ws_velho', 'velho@example.invalid', 'Velho', 'adm', '2026-12-01T10:00:00.000Z');
    INSERT INTO sessoes_acesso (token_hash, workspace_id, membro_id, email, papel, criada_em, expira_em)
      VALUES ('sessao-teste-velha', 'ws_velho', 'mv', 'velho@example.invalid', 'adm', '2026-12-01T10:00:00.000Z', '2026-12-30T10:00:00.000Z');
    INSERT INTO historico (empresa_id, entidade, acao, evento) VALUES ('velha', 'empresa', 'criada', '{"marca":"velho"}');
    INSERT INTO usuarios (id, nome, email, senha_hash, salt, iteracoes, papel, criado_em)
      VALUES ('u1', 'Legado', 'legado@example.invalid', 'h', 's', 1, 'equipe', '2026-12-01T10:00:00.000Z');
    INSERT INTO usuario_empresas (usuario_id, empresa_id) VALUES ('u1', 'velha');
    INSERT INTO idempotencia (empresa_id, chave, resposta, criada_em) VALUES ('velha', 'k1', '{"ok":true}', 1), ('velha', 'k2', '{"ok":true}', 2);
  `);
}

// "wrangler" de mentira. Registra cada chamada e opera nos dois SQLite.
function criarAmbiente({ testeAntigo = true, migracoesTeste, semMigracoesProd = false, eventos = [] } = {}) {
  const prod = criarBanco();
  semearProducao(prod);
  for (const [acao, evento] of eventos) prod.prepare("INSERT INTO historico (empresa_id, entidade, entidade_id, acao, evento) VALUES ('e1', 'reserva', 'AAAAAAAA', ?, ?)").run(acao, evento);
  if (semMigracoesProd) prod.exec('DROP TABLE d1_migrations');
  const staging = criarBanco({ ultimaMigracao: migracoesTeste });
  if (testeAntigo) semearTesteAntigo(staging);
  const chamadas = [];
  const ganchos = { aposImportar: null, aposRestaurar: null };
  const executar = async (args, opcoes) => {
    chamadas.push(args);
    assert.equal(opcoes?.cwd, raiz, 'o wrangler roda na raiz do projeto');
    assert.equal(opcoes?.conta, CONTA, 'o processo recebe a conta validada');
    const arquivo = args[args.indexOf('--file') + 1];
    if (args[1] === 'export') {
      writeFileSync(args[args.indexOf('--output') + 1], exportar(args[2] === 'chatflow-prod' ? prod : staging));
      return { stdout: '' };
    }
    assert.equal(args[2], 'chatflow-staging', 'só o teste recebe execute');
    const sql = readFileSync(arquivo, 'utf8');
    if (args.includes('--json')) return { stdout: JSON.stringify([{ results: q(staging, sql), success: true }]) };
    staging.exec('BEGIN');
    try { staging.exec(sql); staging.exec('COMMIT'); } catch (e) { staging.exec('ROLLBACK'); throw e; }
    if (ganchos.aposRestaurar && /restaurar/.test(arquivo)) ganchos.aposRestaurar(staging);
    if (ganchos.aposImportar && /importar/.test(arquivo) && /DELETE FROM workspaces/.test(sql) && /INSERT INTO workspaces/.test(sql)) ganchos.aposImportar(staging);
    return { stdout: '' };
  };
  return { prod, staging, chamadas, executar, ganchos };
}

const pastaTemp = (t) => {
  const p = mkdtempSync(join(tmpdir(), 'chatflow-espelho-'));
  t.after(() => rmSync(p, { recursive: true, force: true }));
  return p;
};
const contagem = (db, tabela) => db.prepare(`SELECT count(*) AS n FROM ${tabela}`).get().n;
const tudoDoBanco = (db) => exportar(db);
// Conteúdo das tabelas, sem a ordem física e sem os contadores internos (revisão do D1 e sqlite_sequence).
const foto = (db) => JSON.stringify(Object.fromEntries(q(db, "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> 'chatflow_revisao' ORDER BY name")
  .map(({ name }) => [name, q(db, `SELECT * FROM ${name}`).map((l) => JSON.stringify(l)).sort()])));

test('a trava lê o banco de teste do wrangler.jsonc e recusa qualquer outro destino antes de qualquer comando', async (t) => {
  const { espelhar, lerBancos, ErroTrava, validarArgumentos } = await mod();
  const bancos = await bancosReais();
  assert.equal(bancos.producao, 'chatflow-prod');
  assert.equal(bancos.teste, 'chatflow-staging');
  assert.ok(bancos.producaoId && bancos.testeId && bancos.producaoId !== bancos.testeId, 'database_id distintos');
  const pasta = pastaTemp(t);
  const recusados = [
    [[], /informe o banco de destino/],
    [['--destino', 'chatflow-prod'], /PRODUÇÃO/],
    [['--destino=chatflow-prod'], /PRODUÇÃO/],
    [['--destino', ''], /vazio/],
    [['--destino='], /vazio/],
    [['--destino'], /vazio/],
    [['--destino', '--gravar'], /vazio/],
    [['--destino', '   '], /vazio/],
    [['--destino', 'chatflow-staging', '--destino', 'chatflow-prod'], /repetido/],
    [['--destino', 'chatflow-prod', '--destino', 'chatflow-staging'], /repetido/],
    [['--destino', 'chatflow-staging', 'chatflow-prod'], /ambíguo/],
    [['--destino', 'CHATFLOW-STAGING'], /não é o banco de teste/],
    [['--destino', 'chatflow-staging '], /não é o banco de teste/],
    [['--destino', 'chatflow-outro'], /não é o banco de teste/],
    [['--destino', 'chatflow-staging', '--origem', 'x'], /ambíguo/],
    [['--destino', 'chatflow-staging', '--backup-dir'], /sem pasta/],
    [['--destino', 'chatflow-staging', '--backup-dir', '-x'], /sem pasta/],
    [['--destino', 'chatflow-staging', '--backup-dir', 'a;b'], /não permitido/],
    [['--destino', 'chatflow-staging', '--backup-dir', 'a&b'], /não permitido/],
    [['--destino', 'chatflow-staging', '--backup-dir', 'a"b'], /não permitido/],
    [['--destino', 'chatflow-staging', '--backup-dir', 'a$(x)'], /não permitido/],
    [['--destino', 'chatflow-staging', '--backup-dir', 'a' + String.fromCharCode(10) + 'b'], /não permitido/],
  ];
  for (const [argv, padrao] of recusados) {
    const amb = criarAmbiente();
    await assert.rejects(() => espelhar({ configPath, cwd: raiz, env: ENV_OK, argv, bancos, executar: amb.executar }), (e) => e instanceof ErroTrava && padrao.test(e.message), JSON.stringify(argv));
    assert.equal(amb.chamadas.length, 0, `nenhum comando para ${JSON.stringify(argv)}`);
  }
  assert.deepEqual(validarArgumentos(['--destino', 'chatflow-staging', '--backup-dir', pasta], bancos), { destino: 'chatflow-staging', gravar: false, completo: false, backupDir: pasta });
  // configuração perigosa
  assert.throws(() => lerBancos('{"d1_databases":[{"database_name":"x","database_id":"1"}],"env":{"staging":{"d1_databases":[{"database_name":"x","database_id":"2"}]}}}'), ErroTrava);
  // database_id: ausente ou igual nos dois bancos é recusado, mesmo com nomes diferentes
  const cfg = (a, b) => JSON.stringify({ d1_databases: [{ database_name: 'p', ...a }], env: { staging: { d1_databases: [{ database_name: 't', ...b }] } } });
  assert.deepEqual(lerBancos(cfg({ database_id: 'id-p' }, { database_id: 'id-t' })), { producao: 'p', teste: 't', producaoId: 'id-p', testeId: 'id-t' });
  for (const [a, b] of [[{}, { database_id: 'id-t' }], [{ database_id: 'id-p' }, {}], [{}, {}], [{ database_id: 'igual' }, { database_id: 'igual' }], [{ database_id: ' ' }, { database_id: 'id-t' }]]) {
    assert.throws(() => lerBancos(cfg(a, b)), ErroTrava, JSON.stringify([a, b]));
  }
  assert.throws(() => lerBancos('{"d1_databases":[{"database_name":"x"}],"env":{"staging":{"d1_databases":[{"database_name":""}]}}}'), ErroTrava);
  assert.throws(() => lerBancos('{"d1_databases":[{"database_name":"x"}]}'), ErroTrava);
});

test('a segunda trava, comando a comando: produção só exporta; outro banco nunca', async () => {
  const { conferirComando, ErroTrava } = await mod();
  const bancos = await bancosReais();
  const cfg = ['--config', configPath];
  conferirComando(['d1', 'export', 'chatflow-prod', '--remote', '--output', 'x.sql', ...cfg], bancos, configPath);
  conferirComando(['d1', 'execute', 'chatflow-staging', '--remote', '--file', 'x.sql', ...cfg], bancos, configPath);
  // sem --config, com outro --config ou com --config repetido: recusado
  for (const args of [['d1', 'export', 'chatflow-prod', '--remote'], ['d1', 'export', 'chatflow-prod', '--remote', '--config', 'outro.jsonc'],
    ['d1', 'export', 'chatflow-prod', '--remote', ...cfg, '--config', 'outro.jsonc']]) assert.throws(() => conferirComando(args, bancos, configPath), ErroTrava, args.join(' '));
  for (const args of [
    ['d1', 'execute', 'chatflow-prod', '--remote', '--file', 'x.sql'],
    ['d1', 'export', 'chatflow-prod', '--output', 'x.sql'], // sem --remote
    ['d1', 'migrations', 'apply', 'chatflow-prod'],
    ['d1', 'execute', 'chatflow-outro', '--remote'],
    ['d1', 'delete', 'chatflow-staging'],
    ['r2', 'bucket', 'delete', 'chatflow-prod'],
    ['deploy'],
  ]) assert.throws(() => conferirComando([...args, ...cfg], bancos, configPath), ErroTrava, args.join(' '));
});

test('dry-run (padrão): lê produção e teste, mostra as contagens e não grava nada', async (t) => {
  const { espelhar, formatar } = await mod();
  const bancos = await bancosReais();
  const amb = criarAmbiente();
  const pasta = pastaTemp(t);
  const antes = tudoDoBanco(amb.staging);
  const r = await espelhar({ configPath, cwd: raiz, env: ENV_OK, argv: ['--destino', 'chatflow-staging', '--backup-dir', pasta], bancos, executar: amb.executar });
  assert.equal(r.modo, 'dry-run');
  assert.equal(tudoDoBanco(amb.staging), antes, 'o teste não mudou');
  assert.equal(r.backup, null);
  assert.deepEqual(readdirSync(pasta), [], 'sem backup nem arquivos temporários');
  assert.ok(amb.chamadas.every((c) => c[1] === 'export' ? c[2] === 'chatflow-prod' : c.includes('--json')), 'só exporta a produção e consulta o teste');
  const por = Object.fromEntries(r.tabelas.map((x) => [x.tabela, x]));
  assert.deepEqual([por.reservas.origem, por.reservas.destinoAntes, por.reservas.destinoDepois], [2, 0, null]);
  assert.deepEqual([por.reservas_codigos.origem, por.empresas.origem, por.empresas.destinoAntes, por.membros.origem, por.membro_empresas.origem], [3, 2, 1, 2, 1]);
  assert.deepEqual([por.sessoes_acesso.origem, por.sessoes_acesso.destinoAntes, por.tokens_senha.origem, por.tentativas_login.origem], [0, 1, 0, 0]);
  const texto = formatar(r);
  assert.match(texto, /dry-run \(simulação: nada foi gravado/);
  // tempo verbal de simulação: nada de "copiou", "apagou" ou "foram" no relatório
  assert.doesNotMatch(texto, /copiou|apagou|\bforam\b|\bfoi\b(?! gravado)/i);
  assert.match(texto, /seriam apagadas no teste por cascata|seriam apagados no teste/);
  assert.match(texto, /NÃO seriam copiados/);
});

test('--gravar anonimiza por padrão: o texto original não fica em lugar nenhum do teste; o resto é copiado', async (t) => {
  const { espelhar } = await mod();
  const bancos = await bancosReais();
  const amb = criarAmbiente();
  const pasta = pastaTemp(t);
  const revisaoAntes = q(amb.staging, 'SELECT revisao FROM chatflow_revisao')[0]?.revisao;
  const r = await espelhar({ configPath, cwd: raiz, env: ENV_OK, argv: ['--destino', 'chatflow-staging', '--gravar', '--backup-dir', pasta], bancos, executar: amb.executar, agora: Date.parse('2026-12-08T12:00:00Z') });
  assert.equal(r.modo, 'gravado');
  assert.ok(r.tabelas.every((x) => x.origem === x.destinoDepois), JSON.stringify(r.tabelas));
  // anonimização: nada do cliente real em tabela alguma do destino
  const dump = tudoDoBanco(amb.staging);
  for (const original of [PII.nome, PII.contato, PII.obs, 'Outro Cliente Fictício', 'amendoim', '90000-1234']) assert.ok(!dump.includes(original), `"${original}" não pode estar no teste`);
  const reservas = q(amb.staging, 'SELECT id, nome_cliente, contato, observacao FROM reservas ORDER BY id');
  assert.deepEqual(reservas, [{ id: 'r1', nome_cliente: 'Cliente anonimizado', contato: 'contato anonimizado', observacao: 'observação anonimizada' },
    { id: 'r3', nome_cliente: 'Cliente anonimizado', contato: '', observacao: null }]);
  const eventos = q(amb.staging, 'SELECT evento FROM historico ORDER BY seq').map((l) => JSON.parse(l.evento));
  assert.deepEqual(eventos[0].depois, { mesaId: 'S1', nomeCliente: 'Cliente anonimizado', contato: 'contato anonimizado', observacao: 'observação anonimizada', pessoas: 2 });
  assert.equal(eventos[0].usuarioNome, 'Equipe', 'dados da equipe não são de cliente');
  assert.deepEqual(eventos[1].antes, { nomeCliente: 'Cliente anonimizado' });
  // copiado como está
  assert.deepEqual(q(amb.staging, 'SELECT id, nome FROM workspaces'), [{ id: '119255', nome: 'Workspace Sintético' }]);
  assert.deepEqual(q(amb.staging, 'SELECT id FROM empresas ORDER BY rowid').map((e) => e.id), ['e1', 'e2']);
  assert.equal(contagem(amb.staging, 'mesas'), 1);
  assert.deepEqual(q(amb.staging, 'SELECT membro_id, empresa_id FROM membro_empresas'), [{ membro_id: 'm1', empresa_id: 'e1' }]);
  assert.deepEqual(q(amb.staging, 'SELECT email, senha_hash FROM membros ORDER BY id').map((m) => m.senha_hash), [hashSenha, hashSenha], 'o hash da senha vai junto');
  assert.equal(q(amb.staging, "SELECT chave FROM empresas WHERE id = 'e1'")[0].chave, `{"hash":"${'c'.repeat(64)}"}`);
  assert.equal(q(amb.staging, 'SELECT item FROM conhecimento WHERE id = 1')[0].item, '{"titulo":"Menu","texto":"Pratos do dia"}', 'conhecimento não é anonimizado');
  assert.equal(contagem(amb.staging, 'reservas_codigos'), 3, 'o código da reserva excluída continua registrado');
  // excluídas: vazias; o teste antigo sumiu
  for (const t2 of ['sessoes_acesso', 'tentativas_login', 'tokens_senha']) assert.equal(contagem(amb.staging, t2), 0, t2);
  assert.equal(q(amb.staging, "SELECT count(*) AS n FROM workspaces WHERE id = 'ws_velho'")[0].n, 0);
  assert.equal(contagem(amb.staging, 'historico'), 2);
  assert.ok(!dump.includes('sessao-prod') && !dump.includes('token-prod') && !dump.includes('sessao-teste-velha'));
  // o histórico continua só de inserção e a revisão do D1 avançou
  assert.throws(() => amb.staging.exec('DELETE FROM historico'), /apenas novos eventos/);
  assert.throws(() => amb.staging.exec("UPDATE historico SET acao = 'x'"), /apenas novos eventos/);
  if (revisaoAntes !== undefined) assert.equal(q(amb.staging, 'SELECT revisao FROM chatflow_revisao')[0].revisao, revisaoAntes + 1);
  // backup do teste antes de importar, na pasta; temporários apagados
  const arquivos = readdirSync(pasta);
  assert.deepEqual(arquivos, [`espelho-teste-antes-2026-12-08T12-00-00-000Z.sql`]);
  const backup = readFileSync(join(pasta, arquivos[0]), 'utf8');
  assert.ok(backup.includes('ws_velho') && backup.includes('sessao-teste-velha'), 'o backup é o estado anterior do teste');
  assert.ok(!backup.includes(PII.nome));
  // a produção não mudou
  assert.equal(contagem(amb.prod, 'reservas'), 2);
  assert.ok(amb.chamadas.every((c) => c[1] !== 'execute' || c[2] === 'chatflow-staging'));
  assert.ok(r.avisos.some((a) => /anexo no R2/.test(a)), 'lacuna dos anexos registrada');
  assert.ok(r.avisos.some((a) => /sessões, tentativas de login e tokens/.test(a)));
  for (const t2 of ['usuario_empresas', 'idempotencia']) assert.equal(contagem(amb.staging, t2), 0, `${t2} apagada por cascata`);
  assert.ok(r.avisos.some((a) => /idempotencia.*foram apagadas no teste por cascata/.test(a)), 'cascata avisada');
  assert.ok(!dump.includes('"nomeCliente":"Maria') && !dump.includes('kp'), 'idempotencia da produção não é copiada');
  assert.ok(amb.chamadas.every((c) => c.at(-2) === '--config' && c.at(-1) === configPath && c.filter((x) => x === '--config').length === 1), 'todo comando leva o --config validado');
  assert.ok(!r.avisos.some((a) => /DADO PESSOAL REAL/.test(a)));
});

test('--completo preserva os dados do cliente e avisa que dado pessoal real foi para o teste', async (t) => {
  const { espelhar, formatar } = await mod();
  const bancos = await bancosReais();
  const amb = criarAmbiente();
  const pasta = pastaTemp(t);
  const r = await espelhar({ configPath, cwd: raiz, env: ENV_OK, argv: ['--destino', 'chatflow-staging', '--gravar', '--completo', '--backup-dir', pasta], bancos, executar: amb.executar });
  const reserva = q(amb.staging, "SELECT nome_cliente, contato, observacao FROM reservas WHERE id = 'r1'")[0];
  assert.deepEqual(reserva, { nome_cliente: PII.nome, contato: PII.contato, observacao: PII.obs });
  assert.ok(q(amb.staging, "SELECT evento FROM historico WHERE entidade_id = 'AAAAAAAA'")[0].evento.includes(PII.nome));
  assert.ok(r.avisos.some((a) => /DADO PESSOAL REAL/.test(a)));
  assert.match(formatar(r), /COMPLETO \(sem anonimização\)/);
  for (const t2 of ['sessoes_acesso', 'tentativas_login', 'tokens_senha']) assert.equal(contagem(amb.staging, t2), 0, `${t2} segue vazia mesmo com --completo`);
});

test('rodar de novo não duplica nada e dá as mesmas contagens', async (t) => {
  const { espelhar } = await mod();
  const bancos = await bancosReais();
  const amb = criarAmbiente();
  const pasta = pastaTemp(t);
  const argv = ['--destino', 'chatflow-staging', '--gravar', '--backup-dir', pasta];
  await espelhar({ configPath, cwd: raiz, env: ENV_OK, argv, bancos, executar: amb.executar, agora: 1_000_000 });
  const depois1 = foto(amb.staging);
  const r2 = await espelhar({ configPath, cwd: raiz, env: ENV_OK, argv, bancos, executar: amb.executar, agora: 2_000_000 });
  assert.ok(r2.tabelas.every((x) => x.origem === x.destinoAntes && x.origem === x.destinoDepois), JSON.stringify(r2.tabelas));
  assert.equal(foto(amb.staging), depois1);
  assert.equal(readdirSync(pasta).length, 2, 'um backup por execução');
});

test('contagem divergente: o teste é restaurado ao estado anterior e o erro diz quais tabelas', async (t) => {
  const { espelhar } = await mod();
  const bancos = await bancosReais();
  const amb = criarAmbiente();
  const pasta = pastaTemp(t);
  const antes = foto(amb.staging);
  amb.ganchos.aposImportar = (db) => db.exec("DELETE FROM membro_empresas"); // simula perda no meio do caminho
  await assert.rejects(() => espelhar({ configPath, cwd: raiz, env: ENV_OK, argv: ['--destino', 'chatflow-staging', '--gravar', '--backup-dir', pasta], bancos, executar: amb.executar }),
    /contagens divergem \(membro_empresas esperado 1 obtido 0\).*restaurado ao estado anterior/);
  amb.ganchos.aposImportar = null;
  assert.equal(foto(amb.staging), antes, 'voltou ao que era (inclusive o histórico do teste antigo)');
  assert.deepEqual(readdirSync(pasta).filter((f) => f.startsWith('espelho-teste-antes')).length, 1, 'o backup fica');
  assert.deepEqual(readdirSync(pasta).filter((f) => f.startsWith('.espelho')), [], 'temporários apagados mesmo na falha');
});

test('falha do comando de importação também restaura; e migrações diferentes recusam antes de gravar', async (t) => {
  const { espelhar } = await mod();
  const bancos = await bancosReais();
  const pasta = pastaTemp(t);
  const amb = criarAmbiente();
  const quebrado = async (args, opcoes) => {
    if (args.includes('--yes') && /importar/.test(args[args.indexOf('--file') + 1]) && !amb.chamadas.some((c) => c.__falhou)) {
      amb.chamadas.push(Object.assign([...args], { __falhou: true }));
      throw new Error('wrangler d1 execute falhou (código 1)');
    }
    return amb.executar(args, opcoes);
  };
  const antes = foto(amb.staging);
  await assert.rejects(() => espelhar({ configPath, cwd: raiz, env: ENV_OK, argv: ['--destino', 'chatflow-staging', '--gravar', '--backup-dir', pasta], bancos, executar: quebrado }),
    /wrangler d1 execute falhou.*restaurado ao estado anterior/);
  assert.equal(foto(amb.staging), antes);

  const velho = criarAmbiente({ migracoesTeste: 3, testeAntigo: false });
  const antesVelho = tudoDoBanco(velho.staging);
  await assert.rejects(() => espelhar({ configPath, cwd: raiz, env: ENV_OK, argv: ['--destino', 'chatflow-staging', '--gravar', '--backup-dir', pasta], bancos, executar: velho.executar }), /migrações do teste .* diferem/);
  assert.equal(tudoDoBanco(velho.staging), antesVelho);
  assert.ok(velho.chamadas.every((c) => !c.includes('--yes')), 'nada foi importado');
});

test('linha de comando: destino de produção, vazio ou ausente sai com código 2 sem rodar nada', () => {
  const rodar = (...args) => spawnSync(process.execPath, [join(raiz, 'scripts/espelhar-para-teste.mjs'), ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot }, cwd: raiz });
  for (const args of [[], ['--destino', 'chatflow-prod'], ['--destino', 'chatflow-prod', '--gravar'], ['--destino', ''], ['--destino=chatflow-prod'], ['--destino', 'chatflow-staging', 'chatflow-prod']]) {
    const r = rodar(...args);
    assert.equal(r.status, 2, JSON.stringify(args));
    assert.match(r.stderr, /RECUSADO/);
    assert.ok(!existsSync(join(raiz, 'backups', '.espelho')), 'nada criado');
  }
});

test('rollback com cascata: usuario_empresas e idempotencia voltam e as contagens são conferidas antes de anunciar', async (t) => {
  const { espelhar } = await mod();
  const bancos = await bancosReais();
  const pasta = pastaTemp(t);
  const argv = ['--destino', 'chatflow-staging', '--gravar', '--backup-dir', pasta];
  // restauração confirmada
  const amb = criarAmbiente();
  const antes = foto(amb.staging);
  assert.equal(contagem(amb.staging, 'usuario_empresas'), 1);
  assert.equal(contagem(amb.staging, 'idempotencia'), 2);
  amb.ganchos.aposImportar = (db) => { assert.equal(contagem(db, 'idempotencia'), 0, 'a cascata apagou'); db.exec('DELETE FROM mesas'); };
  await assert.rejects(() => espelhar({ configPath, cwd: raiz, env: ENV_OK, argv, bancos, executar: amb.executar }), /contagens divergem \(mesas esperado 1 obtido 0\).*restaurado ao estado anterior e as contagens conferem/);
  amb.ganchos.aposImportar = null;
  assert.equal(foto(amb.staging), antes, 'tudo de volta, inclusive as tabelas apagadas por cascata');
  assert.equal(contagem(amb.staging, 'usuario_empresas'), 1);
  assert.equal(contagem(amb.staging, 'idempotencia'), 2);
  const contou = amb.chamadas.filter((c) => c.includes('--json') && /contagem/.test(c[c.indexOf('--file') + 1]));
  assert.ok(contou.length >= 3, 'contou antes, depois da importação e depois da restauração');

  // restauração que NÃO fecha as contagens: não pode anunciar "restaurado"
  const amb2 = criarAmbiente();
  amb2.ganchos.aposImportar = (db) => db.exec('DELETE FROM mesas');
  amb2.ganchos.aposRestaurar = (db) => db.exec('DELETE FROM usuario_empresas');
  await assert.rejects(() => espelhar({ configPath, cwd: raiz, env: ENV_OK, argv, bancos, executar: amb2.executar }), (e) => {
    assert.match(e.message, /restauração automática NÃO foi confirmada \(contagens da restauração divergem \(usuario_empresas esperado 1 obtido 0\)\)/);
    assert.doesNotMatch(e.message, /foi restaurado ao estado anterior/);
    assert.match(e.message, /restaure à mão com o backup/);
    return true;
  });
});

test('sem d1_migrations no export da produção: --gravar é recusado sem alterar nada; o dry-run avisa', async (t) => {
  const { espelhar, ErroTrava } = await mod();
  const bancos = await bancosReais();
  const pasta = pastaTemp(t);
  const amb = criarAmbiente({ semMigracoesProd: true });
  const antes = tudoDoBanco(amb.staging);
  await assert.rejects(() => espelhar({ configPath, cwd: raiz, env: ENV_OK, argv: ['--destino', 'chatflow-staging', '--gravar', '--backup-dir', pasta], bancos, executar: amb.executar }), (e) => e instanceof ErroTrava && /d1_migrations/.test(e.message));
  assert.equal(tudoDoBanco(amb.staging), antes);
  assert.ok(amb.chamadas.every((c) => c[2] === 'chatflow-prod' || c.includes('--json')), 'nem backup nem importação');
  assert.deepEqual(readdirSync(pasta), []);
  const seco = await espelhar({ configPath, cwd: raiz, env: ENV_OK, argv: ['--destino', 'chatflow-staging', '--backup-dir', pasta], bancos, executar: criarAmbiente({ semMigracoesProd: true }).executar });
  assert.ok(seco.avisos.some((a) => /d1_migrations.*seria recusado/.test(a)));
});

test('config divergente ou ausente: nenhum comando roda', async (t) => {
  const { espelhar, ErroTrava } = await mod();
  const bancos = await bancosReais();
  const pasta = pastaTemp(t);
  const outro = join(pasta, 'wrangler.jsonc');
  writeFileSync(outro, JSON.stringify({ d1_databases: [{ database_name: 'chatflow-prod', database_id: 'x1' }], env: { staging: { d1_databases: [{ database_name: 'chatflow-staging', database_id: 'x2' }] } } }));
  for (const cfg of [outro, join(pasta, 'nao-existe.jsonc'), 'wrangler.jsonc', undefined]) {
    const amb = criarAmbiente();
    await assert.rejects(() => espelhar({ configPath, cwd: raiz, env: ENV_OK, argv: ['--destino', 'chatflow-staging', '--backup-dir', pasta], bancos, executar: amb.executar, configPath: cfg }), ErroTrava, String(cfg));
    assert.equal(amb.chamadas.length, 0);
  }
});

test('anonimização: evento com JSON inválido ou que não é objeto é RECUSADO e nada é gravado', async (t) => {
  const { espelhar, anonimizar, ErroAnonimizacao } = await mod();
  const bancos = await bancosReais();
  const pasta = pastaTemp(t);
  for (const evento of ['{"depois":{"nomeCliente":"Fulano Quebrado"', 'não é json', '"texto solto com Fulano Quebrado"', '[1,2]', 'null', '']) {
    const amb = criarAmbiente({ eventos: [['editada', evento]] });
    const antes = tudoDoBanco(amb.staging);
    await assert.rejects(() => espelhar({ configPath, cwd: raiz, env: ENV_OK, argv: ['--destino', 'chatflow-staging', '--gravar', '--backup-dir', pasta], bancos, executar: amb.executar }), /evento do histórico seq \d+ n.o é (JSON válido|um objeto JSON): recusado/, evento);
    assert.equal(tudoDoBanco(amb.staging), antes, 'teste intacto');
    assert.ok(amb.chamadas.every((c) => c[1] === 'export' ? c[2] === 'chatflow-prod' : c.includes('--json')), 'nada importado');
    assert.deepEqual(readdirSync(pasta), []);
  }
  assert.throws(() => anonimizar({ reservas: [], historico: [{ seq: 7, evento: '{' }] }), ErroAnonimizacao);
  // com --completo o evento é copiado como está (decisão do dono)
  const amb = criarAmbiente({ eventos: [['editada', 'texto cru']] });
  await espelhar({ configPath, cwd: raiz, env: ENV_OK, argv: ['--destino', 'chatflow-staging', '--gravar', '--completo', '--backup-dir', pasta], bancos, executar: amb.executar });
  assert.equal(q(amb.staging, "SELECT count(*) AS n FROM historico WHERE evento = 'texto cru'")[0].n, 1);
});

test('anonimização: todas as formas conhecidas do evento (aninhadas, outras grafias, não texto) e nada original sobra', async (t) => {
  const { espelhar, valoresRestantes, anonimizar } = await mod();
  const bancos = await bancosReais();
  const pasta = pastaTemp(t);
  // valores sintéticos com aspas, barra e acento (o JSON os escapa de outro jeito), todos DIFERENTES dos substitutos
  const V = { n1: 'Zélia "Zeca" d\'Ávila', n2: 'Rui\\Barra Teste', n3: 'Wanda Snake Case', n4: 'Otávio Em Lista', n5: 'Pietra Plural', c1: '+55 21 98888-7777', c2: 'zelia@example.invalid',
    num: 21988887777, o1: 'sem glúten e "cadeira de bebê"', o2: 'obs em lista 123', o3: 'obs profunda abc' };
  const e = (o) => JSON.stringify(o);
  const eventos = [
    ['criada', e({ acao: 'criada', depois: { nomeCliente: V.n1, contato: V.c1, observacao: V.o1, pessoas: 2 } })],
    ['editada', e({ acao: 'editada', antes: { nomeCliente: V.n2 }, depois: { nomeCliente: V.n1, contato: V.c2 } })],
    ['editada', e({ acao: 'editada', depois: { nome_cliente: V.n3, Contato: V.c1, OBSERVAÇÃO: V.o2, observacoes: V.o3 } })],
    ['desfeita', e({ acao: 'desfeita', refSeq: 1, antes: { reservas: [{ nomeCliente: V.n4, itens: [{ contato: V.c2 }] }] }, depois: { extra: { nivel: { nomeCliente: V.n5 } } } })],
    ['editada', e({ acao: 'editada', depois: { contato: V.num, observacao: { texto: V.o1, linhas: [V.o2] } } })],
  ];
  const amb = criarAmbiente({ eventos });
  amb.prod.exec(`UPDATE reservas SET nome_cliente = '${V.n1.replace(/'/g, "''")}', observacao = '${V.o1}' WHERE id = 'r1'`);
  await espelhar({ configPath, cwd: raiz, env: ENV_OK, argv: ['--destino', 'chatflow-staging', '--gravar', '--backup-dir', pasta], bancos, executar: amb.executar });
  const dump = tudoDoBanco(amb.staging);
  const formas = (v) => [String(v), JSON.stringify(String(v)).slice(1, -1), JSON.stringify(JSON.stringify(String(v))).slice(1, -1).replace(/^\\"|\\"$/g, ''), JSON.stringify(String(v)).slice(1, -1).replace(/\\\\/g, '\\\\\\\\')];
  for (const v of Object.values(V)) for (const forma of formas(v)) assert.ok(!dump.includes(forma), `"${forma}" sobrou no teste`);
  // a estrutura do evento permanece; só o valor sai
  const lido = q(amb.staging, "SELECT evento FROM historico WHERE acao IN ('criada','editada','desfeita') AND entidade_id = 'AAAAAAAA' ORDER BY seq").map((l) => JSON.parse(l.evento)).slice(1); // [0] é o evento semeado da produção
  assert.equal(lido[0].depois.pessoas, 2);
  assert.equal(lido[3].antes.reservas[0].itens[0].contato, 'contato anonimizado');
  assert.equal(lido[3].depois.extra.nivel.nomeCliente, 'Cliente anonimizado');
  assert.equal(lido[2].depois.nome_cliente, 'Cliente anonimizado');
  assert.equal(lido[2].depois.Contato, 'contato anonimizado');
  assert.equal(lido[2].depois['OBSERVAÇÃO'], 'observação anonimizada');
  assert.equal(lido[2].depois.observacoes, 'observação anonimizada');
  assert.equal(lido[4].depois.contato, 'contato anonimizado', 'valor não textual também sai');
  assert.equal(lido[4].depois.observacao, 'observação anonimizada', 'objeto aninhado no campo sai inteiro');

  // vazamento fora dos campos conhecidos (texto livre em outra chave): a conferência acusa e não depende do substituto
  const sujo = anonimizar({ reservas: [{ nome_cliente: 'Hortênsia Vazada', contato: null, observacao: null }],
    historico: [{ seq: 1, evento: e({ depois: { nomeCliente: 'Hortênsia Vazada' }, resumo: 'pedido de Hortênsia Vazada confirmado' }) }] });
  assert.equal(valoresRestantes(sujo.dados, sujo.originais), 1);
  // e nos dois sentidos: valor curto que só coincide com parte do substituto não é falso positivo
  const limpo = anonimizar({ reservas: [{ nome_cliente: 'Cliente', contato: 'contato', observacao: 'obs' }], historico: [] });
  assert.equal(valoresRestantes(limpo.dados, limpo.originais), 0);
  // o espelho recusa o vazamento de ponta a ponta
  const amb2 = criarAmbiente({ eventos: [['editada', e({ depois: { nomeCliente: 'Hortênsia Vazada' }, resumo: 'pedido de Hortênsia Vazada confirmado' })]] });
  amb2.prod.exec("UPDATE reservas SET nome_cliente = 'Hortênsia Vazada' WHERE id = 'r1'");
  const antes2 = tudoDoBanco(amb2.staging);
  await assert.rejects(() => espelhar({ configPath, cwd: raiz, env: ENV_OK, argv: ['--destino', 'chatflow-staging', '--gravar', '--backup-dir', pasta], bancos, executar: amb2.executar }), /dado de cliente restou fora dos campos anonimizados/);
  assert.equal(tudoDoBanco(amb2.staging), antes2);
});

test('sanitizar: stderr externo não leva e-mail, token, código de controle nem tamanho ilimitado', async () => {
  const { sanitizar } = await mod();
  const bruto = '\u001b[31mERRO\u001b[0m falhou para joao@example.invalid com Authorization: Bearer abcdefghijklmnopqrstuvwxyz0123456789 e chave AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA\u0000\u0007 ' + 'x '.repeat(500);
  const limpo = sanitizar(bruto);
  assert.ok(limpo.length <= 300);
  for (const proibido of ['example.invalid', 'abcdefghijklmnop', 'AAAAAAAAAAAAAAAAAAAA', '\u001b', '\u0000', '\u0007']) assert.ok(!limpo.includes(proibido), proibido);
  assert.match(limpo, /ERRO falhou/);
});

test('o wrangler é chamado sem shell: argumentos vão em array para node + wrangler.js', async () => {
  const fonte = readFileSync(join(raiz, 'scripts/espelhar-para-teste.mjs'), 'utf8');
  assert.match(fonte, /spawn\(process\.execPath, \[bin, \.\.\.args\], \{[^}]*shell: false/);
  assert.doesNotMatch(fonte, /npx\.cmd|shell:\s*win|shell:\s*true/);
});

test('localizarWrangler: resolve via wrangler/package.json e o campo bin, sem iniciar o Wrangler', async (t) => {
  const { localizarWrangler } = await mod();
  const novo = (pkg, arquivos = {}) => {
    const pasta = pastaTemp(t);
    const pacote = join(pasta, 'node_modules', 'wrangler');
    require('node:fs').mkdirSync(join(pacote, 'bin'), { recursive: true });
    writeFileSync(join(pasta, 'package.json'), '{}');
    writeFileSync(join(pacote, 'package.json'), JSON.stringify(pkg));
    for (const [rel, conteudo] of Object.entries(arquivos)) writeFileSync(join(pacote, rel), conteudo);
    return { pasta, pacote };
  };
  // bin como objeto (formato do Wrangler 4) e como string; o subpath bin/wrangler.js NÃO é usado para resolver
  const a = novo({ name: 'wrangler', exports: { './package.json': './package.json' }, bin: { wrangler: './bin/wrangler.js' } }, { 'bin/wrangler.js': '// não executado' });
  assert.equal(localizarWrangler(a.pasta, { path: '' }), join(a.pacote, 'bin', 'wrangler.js'));
  const b = novo({ name: 'wrangler', exports: { './package.json': './package.json' }, bin: 'bin/outro.js' }, { 'bin/outro.js': '// não executado' });
  assert.equal(localizarWrangler(b.pasta, { path: '' }), join(b.pacote, 'bin', 'outro.js'));
  // pacote com outro nome, bin ausente, bin que não existe ou que sai do pacote: não serve
  for (const pkg of [{ name: 'outro', bin: { wrangler: './bin/wrangler.js' } }, { name: 'wrangler' }, { name: 'wrangler', bin: { wrangler: './bin/nao-existe.js' } }, { name: 'wrangler', bin: { wrangler: '../fora.js' } }]) {
    const c = novo(pkg, { 'bin/wrangler.js': '//' });
    writeFileSync(join(c.pacote, '..', 'fora.js'), '//');
    assert.throws(() => localizarWrangler(c.pasta, { path: '' }), /wrangler não encontrado .*nada foi executado/, JSON.stringify(pkg));
  }
  // não instalado: mensagem clara
  const vazia = pastaTemp(t);
  assert.equal(localizarWrangler(vazia, { path: join(a.pasta, 'node_modules', '.bin') }), join(a.pacote, 'bin', 'wrangler.js'));
  writeFileSync(join(vazia, 'package.json'), '{}');
  assert.throws(() => localizarWrangler(vazia, { path: '' }), /npm i -D wrangler.*nada foi executado/);
  // npm global pelo PATH (pasta do executável com node_modules ao lado)
  const global = pastaTemp(t);
  const pacoteGlobal = join(global, 'bin-global', 'node_modules', 'wrangler');
  require('node:fs').mkdirSync(join(pacoteGlobal, 'bin'), { recursive: true });
  writeFileSync(join(pacoteGlobal, 'package.json'), JSON.stringify({ name: 'wrangler', bin: { wrangler: './bin/wrangler.js' } }));
  writeFileSync(join(pacoteGlobal, 'bin', 'wrangler.js'), '//');
  assert.equal(localizarWrangler(vazia, { path: ['', join(global, 'bin-global')].join(require('node:path').delimiter) }), join(pacoteGlobal, 'bin', 'wrangler.js'));
});

test('conta explícita e coerente com produção, staging e variável antiga', async () => {
  const { validarConta } = await mod();
  const id = 'a'.repeat(32);
  const outro = 'b'.repeat(32);
  const env = { CLOUDFLARE_ACCOUNT_ID: id };
  assert.doesNotThrow(() => validarConta({ account_id: id }, env));
  for (const valor of [undefined, ' ', id.slice(1), 'z'.repeat(32)]) {
    assert.throws(() => validarConta({}, { CLOUDFLARE_ACCOUNT_ID: valor }), /CLOUDFLARE_ACCOUNT_ID/);
  }
  for (const config of [{ account_id: outro }, { env: { staging: { account_id: outro } } }]) {
    assert.throws(() => validarConta(config, env), /divergentes/);
  }
  assert.throws(() => validarConta({ account_id: id }, { ...env, CF_ACCOUNT_ID: outro }), /divergentes/);
  assert.equal(validarConta({ account_id: id }, env), id, 'devolve a conta validada');
});

test('texto livre reconhece nomes curtos isolados, variação de caixa, acentos e espaços', async () => {
  const { valoresRestantes } = await mod();
  const dados = { reservas: [], historico: [{ evento: JSON.stringify({ resumo: 'Para ANA, falar com JOAO   LOPES.' }) }] };
  assert.equal(valoresRestantes(dados, new Set(['Ana', 'João Lopes'])), 2);
  assert.equal(valoresRestantes(dados, new Set(['Ara', 'Lop'])), 0);
});

test('conta: sem referência do projeto ou com ID diferente, espelhar() recusa com ZERO comandos e destino intacto', async (t) => {
  const { espelhar, ErroTrava } = await mod();
  const bancos = await bancosReais();
  const pasta = pastaTemp(t);
  const outra = 'b2'.repeat(16);
  const casos = [
    [{ CLOUDFLARE_ACCOUNT_ID: CONTA }, /sem conta Cloudflare esperada/], // qualquer ID de 32 hex sem referência: recusado
    [{ CLOUDFLARE_ACCOUNT_ID: outra, CHATFLOW_CLOUDFLARE_ACCOUNT_ID_ESPERADO: CONTA }, /divergentes/],
    [{ CLOUDFLARE_ACCOUNT_ID: CONTA, CHATFLOW_CLOUDFLARE_ACCOUNT_ID_ESPERADO: CONTA, CF_ACCOUNT_ID: outra }, /divergentes/],
    [{ CLOUDFLARE_ACCOUNT_ID: CONTA, CHATFLOW_CLOUDFLARE_ACCOUNT_ID_ESPERADO: 'curto' }, /inválida/],
    [{ CHATFLOW_CLOUDFLARE_ACCOUNT_ID_ESPERADO: CONTA }, /CLOUDFLARE_ACCOUNT_ID/],
    [{}, /CLOUDFLARE_ACCOUNT_ID/],
  ];
  for (const [env, padrao] of casos) {
    for (const flags of [[], ['--gravar']]) {
      const amb = criarAmbiente();
      const antes = tudoDoBanco(amb.staging);
      await assert.rejects(() => espelhar({ configPath, cwd: raiz, env, argv: ['--destino', 'chatflow-staging', ...flags, '--backup-dir', join(pasta, 'bk')], bancos, executar: amb.executar }),
        (e) => e instanceof ErroTrava && padrao.test(e.message), JSON.stringify(env));
      assert.equal(amb.chamadas.length, 0, 'nenhum comando executado');
      assert.equal(tudoDoBanco(amb.staging), antes, 'teste intacto');
      assert.ok(!existsSync(join(pasta, 'bk')), 'nem a pasta de backup foi criada');
    }
  }
  // o executor real também não inicia o wrangler sem conta validada
  const { executarWranglerReal } = await mod();
  await assert.rejects(() => executarWranglerReal(['d1', 'export', 'chatflow-prod', '--remote'], { cwd: raiz }), /conta Cloudflare não validada/);
});

test('texto livre: telefone só no resumo ou com outra pontuação NÃO chega ao teste (recusa com destino intacto)', async (t) => {
  const { espelhar, anonimizar, valoresRestantes, textoLivreSuspeito } = await mod();
  const bancos = await bancosReais();
  const pasta = pastaTemp(t);
  const e = (o) => JSON.stringify(o);
  const argv = ['--destino', 'chatflow-staging', '--gravar', '--backup-dir', pasta];
  const recusas = [
    // mesmo número do contato da reserva, escrito de outro jeito num campo livre
    [e({ depois: { contato: PII.contato }, resumo: 'cliente ligou do 11900001234' }), /restou fora dos campos anonimizados/],
    [e({ depois: { contato: PII.contato }, anotacao: 'ligar para (11) 9.0000-1234' }), /restou fora dos campos anonimizados/],
    [e({ depois: { contato: PII.contato }, anotacao: 'wpp 55 11 90000 1234' }), /restou fora dos campos anonimizados/],
    // telefone que NÃO está em nenhum campo reconhecido: não há original para comparar, o padrão de telefone pega
    [e({ depois: { pessoas: 3 }, anotacao: 'retornar para +55 (21) 97777-6666' }), /telefone em campo livre/],
    [e({ depois: { pessoas: 3 }, lista: ['ok', { x: '21 977776666' }] }), /telefone em campo livre/],
    // chave que por nome carrega dado de cliente fora das reconhecidas
    [e({ depois: { nome_do_cliente: 'Beatriz Fora Do Campo' } }), /campo livre de cliente fora dos reconhecidos/],
    [e({ depois: { resumo: 'pedido da Beatriz' } }), /campo livre de cliente fora dos reconhecidos/],
    [e({ depois: { telefone_alt: 'sem numero' } }), /campo livre de cliente fora dos reconhecidos/],
  ];
  for (const [evento, padrao] of recusas) {
    const amb = criarAmbiente({ eventos: [['editada', evento]] });
    const antes = tudoDoBanco(amb.staging);
    await assert.rejects(() => espelhar({ configPath, cwd: raiz, env: ENV_OK, argv, bancos, executar: amb.executar }), padrao, evento);
    assert.equal(tudoDoBanco(amb.staging), antes, 'teste intacto');
    assert.ok(amb.chamadas.every((c) => (c[1] === 'export' ? c[2] === 'chatflow-prod' : c.includes('--json'))), 'nada importado');
  }
  // a mensagem de recusa nunca repete o dado real
  const amb = criarAmbiente({ eventos: [['editada', e({ depois: { pessoas: 3 }, anotacao: 'retornar para +55 (21) 97777-6666' })]] });
  await assert.rejects(() => espelhar({ configPath, cwd: raiz, env: ENV_OK, argv, bancos, executar: amb.executar }), (erro) => !/97777|6666/.test(erro.message));
  // eventos normais (datas, horas, ids numéricos, substitutos) não são falso positivo
  const limpo = anonimizar({ reservas: [], historico: [{ seq: 1, entidade: 'reserva', evento: e({ acao: 'editada', quando: '2026-12-10T20:00:00.000Z', depois: { data: '2026-12-10', horario: '20:00', pessoas: 2, inicio: 1765396800000, nomeCliente: 'Fulano', contato: '11900001234' }, usuarioNome: 'Equipe' }) }] });
  assert.deepEqual(textoLivreSuspeito(limpo.dados), []);
  assert.equal(valoresRestantes(limpo.dados, limpo.originais), 0);
  // com --completo a decisão é do dono: copia como está
  const completo = criarAmbiente({ eventos: [['editada', e({ depois: { pessoas: 3 }, anotacao: 'retornar para +55 (21) 97777-6666' })]] });
  await espelhar({ configPath, cwd: raiz, env: ENV_OK, argv: [...argv, '--completo'], bancos, executar: completo.executar });
  assert.equal(q(completo.staging, "SELECT count(*) AS n FROM historico WHERE evento LIKE '%97777-6666%'")[0].n, 1);
});
