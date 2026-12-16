// Migra os dados do D1 (Cloudflare) para o Postgres do ChatFlow (db/postgres/migrations).
//
//   node scripts/d1-para-postgres.mjs --origem <export.sql | export.json> [--gravar] [--backup-dir <pasta>]
//
// - ORIGEM: o arquivo de `wrangler d1 export` (SQL, carregado num SQLite em memória) ou um JSON { tabela: [linhas] }
//   gerado por exportarD1(). O script nunca fala com o D1 de produção.
// - DESTINO: só por variável de ambiente, CHATFLOW_POSTGRES_URL (nunca por argumento, nunca registrada).
// - PADRÃO É DRY-RUN: faz tudo (inserções e conferência de contagens) dentro de uma transação e a desfaz no fim.
//   Só grava de verdade com --gravar; nesse caso grava antes um backup do destino em --backup-dir (padrão ./backups,
//   arquivo com permissão 600: contém hashes de senha e chaves de API, trate como segredo).
// - TUDO OU NADA: uma transação só. Se alguma contagem divergir da origem, nada é gravado e o código de saída é 1.
// - IDEMPOTENTE: cada tabela usa ON CONFLICT DO NOTHING; rodar duas vezes não duplica nada.
//
// Mapeamento (modelo da TASK-009, workspace com várias empresas; a origem precisa estar com a migração 0008 aplicada):
// workspaces -> workspaces; empresas -> empresas (com workspace_id); membros + membro_empresas -> membros + membro_empresas;
// usuarios + usuario_empresas (legado) -> um membro por (workspace, e-mail) com as empresas do usuário naquele workspace,
// sem sobrescrever o membro que já veio de `membros`; usuário de empresa sem workspace é ignorado (aviso); todo usuário adm
// também entra em adm_emails. Sessões, convites e tentativas não migram (o usuário entra de novo); chatflow_revisao não existe no Postgres. Anexos do conhecimento ficam
// no R2: este script não os copia (só conta quantos itens os referenciam).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { FORMATOS_PADRAO, validarFormatos } from '../src/tempo.js';
import { camadaDoPapel } from '../src/postgres/camadas.js';

const SQL_ORIGEM = {
  workspaces: 'SELECT id, nome FROM workspaces ORDER BY rowid',
  empresas: `SELECT id, nome, nome_normalizado, agente, modulos, chave, prox_conhecimento, nicochat_workspace_id, workspace_id
    FROM empresas ORDER BY rowid`,
  membros: `SELECT id, workspace_id, email, nome, papel, senha_hash, salt, iteracoes, ativo, criado_em, ultimo_login
    FROM membros ORDER BY rowid`,
  membro_empresas: 'SELECT workspace_id, membro_id, empresa_id FROM membro_empresas ORDER BY rowid',
  ambientes: 'SELECT id, empresa_id, nome, nome_normalizado FROM ambientes ORDER BY id',
  mesas: 'SELECT empresa_id, ambiente_id, mesa_id, capacidade, reservavel, descricao FROM mesas ORDER BY ordem',
  reservas: `SELECT id, empresa_id, codigo, mesa_id, ambiente, data, horario, pessoas, inicio, fim, status, nome_cliente,
    contato, observacao FROM reservas ORDER BY rowid`,
  reservas_codigos: 'SELECT empresa_id, codigo FROM reservas_codigos ORDER BY rowid',
  idempotencia: 'SELECT empresa_id, chave, resposta, criada_em FROM idempotencia ORDER BY id',
  conhecimento: 'SELECT empresa_id, id, item FROM conhecimento ORDER BY empresa_id, id',
  historico: 'SELECT seq, empresa_id, entidade, entidade_id, acao, ref_seq, evento FROM historico ORDER BY seq',
  tentativas_admin: 'SELECT id, n, ate FROM tentativas_admin',
  usuarios: 'SELECT id, nome, email, senha_hash, salt, iteracoes, papel, ativo, criado_em, ultimo_login FROM usuarios ORDER BY rowid',
  usuario_empresas: 'SELECT usuario_id, empresa_id FROM usuario_empresas ORDER BY rowid',
};

// ---------- origem

// `consultar(sql)` devolve as linhas (array de objetos), síncrono ou assíncrono.
export async function exportarD1(consultar) {
  const dados = {};
  // A origem pode estar na 0008 ou na 0009. Só exporte os campos conhecidos.
  for (const [tabela, sql] of Object.entries(SQL_ORIGEM)) {
    const coluna = { empresas: 'formatos', reservas: 'criada_em' }[tabela];
    const existe = coluna && (await consultar(`PRAGMA table_info(${tabela})`)).some((c) => c.name === coluna);
    dados[tabela] = await consultar(existe ? sql.replace('SELECT ', `SELECT ${coluna}, `) : sql);
  }
  return dados;
}

export async function lerOrigemArquivo(caminho) {
  if (/\.json$/i.test(caminho)) {
    const dados = JSON.parse(readFileSync(caminho, 'utf8'));
    for (const tabela of Object.keys(SQL_ORIGEM)) if (!Array.isArray(dados[tabela])) throw new Error(`export JSON sem a tabela ${tabela}`);
    return dados;
  }
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(readFileSync(caminho, 'utf8'));
    return await exportarD1(async (sql) => db.prepare(sql).all().map((l) => ({ ...l })));
  } finally {
    db.close();
  }
}

// ---------- transformação (origem -> linhas do Postgres)

const texto = (v) => (v === null || v === undefined ? null : String(v));
const paraJson = (v) => (typeof v === 'string' ? v : JSON.stringify(v));

export function planejar(origem) {
  const ids = new Set([...origem.empresas.map((e) => e.id), ...origem.historico.map((h) => h.empresa_id),
    ...origem.reservas_codigos.map((c) => c.empresa_id)]);
  const workspaces = [...new Set([...origem.workspaces.map((w) => w.id), ...origem.empresas.map((e) => e.workspace_id).filter(Boolean)])];
  const wsDaEmpresa = new Map(origem.empresas.map((e) => [e.id, e.workspace_id ?? null]));
  const avisos = [];

  // 1) membros do modelo novo, como estão.
  const membros = [];
  const chaves = new Set();
  const permitidas = new Map();
  for (const { membro_id, empresa_id, workspace_id } of origem.membro_empresas) {
    if (wsDaEmpresa.get(empresa_id) !== workspace_id) continue;
    permitidas.set(membro_id, [...(permitidas.get(membro_id) ?? []), empresa_id]);
  }
  for (const m of origem.membros) {
    const email = String(m.email).trim().toLowerCase();
    const camada = camadaDoPapel(m.papel);
    chaves.add(`${m.workspace_id}\n${email}`);
    membros.push({ id: m.id, workspace_id: m.workspace_id, email, nome: m.nome, camada, senha_hash: m.senha_hash ?? null, senha_salt: m.salt ?? null,
      senha_iteracoes: m.iteracoes ?? null, ativo: Boolean(m.ativo), criado_em: m.criado_em, ultimo_login: m.ultimo_login ?? null,
      empresas: camada === 'adm' ? [] : [...new Set(permitidas.get(m.id) ?? [])].sort() });
  }

  // 2) usuários do modelo antigo: um membro por (workspace, e-mail), com as empresas do usuário naquele workspace.
  const empresasDe = new Map();
  for (const { usuario_id, empresa_id } of origem.usuario_empresas) {
    if (!empresasDe.has(usuario_id)) empresasDe.set(usuario_id, []);
    empresasDe.get(usuario_id).push(empresa_id);
  }
  const adm = new Set();
  let admSemEmpresa = 0;
  let semWorkspace = 0;
  for (const u of origem.usuarios) {
    const email = String(u.email).trim().toLowerCase();
    const camada = camadaDoPapel(u.papel);
    if (camada === 'adm') adm.add(email);
    const lista = [...new Set(empresasDe.get(u.id) || [])].filter((e) => wsDaEmpresa.has(e)).sort();
    const porWorkspace = new Map();
    for (const empresa of lista) {
      const ws = wsDaEmpresa.get(empresa);
      if (ws === null) { semWorkspace++; continue; }
      porWorkspace.set(ws, [...(porWorkspace.get(ws) ?? []), empresa]);
    }
    if (!porWorkspace.size) {
      if (camada === 'adm') admSemEmpresa++;
      else avisos.push('usuário sem empresa em workspace ignorado (não existe membro sem workspace)');
      continue;
    }
    let i = 0;
    for (const [ws, doWorkspace] of porWorkspace) {
      const chave = `${ws}\n${email}`;
      if (chaves.has(chave)) continue; // o membro do modelo novo vale
      chaves.add(chave);
      // Primeiro membro herda o id do usuário; os demais ganham um id derivado (membros.id é único no banco todo).
      membros.push({ id: i++ === 0 ? u.id : `${u.id}:${ws}`, workspace_id: ws, email, nome: u.nome, camada, senha_hash: u.senha_hash,
        senha_salt: u.salt, senha_iteracoes: u.iteracoes, ativo: Boolean(u.ativo), criado_em: u.criado_em, ultimo_login: u.ultimo_login ?? null,
        empresas: camada === 'adm' ? [] : doWorkspace });
    }
  }
  if (semWorkspace) avisos.push(`${semWorkspace} vínculo(s) de usuário com empresa sem workspace (legado) não migrados`);
  if (admSemEmpresa) avisos.push(`${admSemEmpresa} usuário(s) adm sem empresa em workspace: entram só em adm_emails (a senha não migra; não há membro para guardá-la)`);
  const anexos = origem.conhecimento.filter((c) => /"arquivoChave"\s*:/.test(c.item)).length;
  if (anexos) avisos.push(`${anexos} item(ns) de conhecimento com anexo no R2: os arquivos NÃO foram copiados (copie o bucket à parte)`);
  avisos.push('sessões, convites e tentativas de login não migrados: todos precisam entrar (ou ser convidados) de novo');
  const membroEmpresas = membros.flatMap((m) => m.empresas.map((empresa) => ({ workspace_id: m.workspace_id, membro_id: m.id, empresa_id: empresa })));
  return { ids: [...ids], workspaces, membros, membroEmpresas, adm: [...adm], avisos };
}

// ---------- destino

const TABELAS_PG = ['workspaces', 'empresas', 'ambientes', 'mesas', 'reservas', 'reservas_codigos', 'idempotencia', 'conhecimento',
  'historico', 'tentativas_admin', 'membros', 'membro_empresas', 'adm_emails'];

function numerar(sql) {
  let n = 0;
  return sql.replace(/\?/g, () => `$${++n}`);
}

async function backupDoDestino(executor, pasta, agora) {
  const { rows: tabelas } = await executor.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename");
  const dados = {};
  for (const { tablename } of tabelas) dados[tablename] = (await executor.query(`SELECT * FROM public."${tablename}"`)).rows;
  mkdirSync(pasta, { recursive: true, mode: 0o700 });
  const arquivo = join(pasta, `destino-antes-${new Date(agora).toISOString().replace(/[:.]/g, '-')}.json`);
  writeFileSync(arquivo, JSON.stringify(dados), { mode: 0o600, flag: 'wx' });
  return { arquivo, tabelas: tabelas.length, linhas: Object.values(dados).reduce((n, l) => n + l.length, 0) };
}

class DryRun extends Error {}

// Executa a migração. `origem` é o resultado de exportarD1/lerOrigemArquivo; `executor` vem de
// src/postgres/driver-pg.js (ou do PGlite nos testes). Devolve o relatório; lança se alguma contagem divergir.
export async function migrar({ origem, executor, gravar = false, backupDir = 'backups', agora = Date.now() }) {
  const plano = planejar(origem);
  const relatorio = { modo: gravar ? 'gravado' : 'dry-run', tabelas: [], avisos: plano.avisos, backup: null };
  if (gravar) relatorio.backup = await backupDoDestino(executor, backupDir, agora);

  const esperado = {
    workspaces: plano.workspaces.length, empresas: origem.empresas.length, ambientes: origem.ambientes.length, mesas: origem.mesas.length,
    reservas: origem.reservas.length, reservas_codigos: origem.reservas_codigos.length, idempotencia: origem.idempotencia.length,
    conhecimento: origem.conhecimento.length, historico: origem.historico.length, tentativas_admin: origem.tentativas_admin.length,
    membros: plano.membros.length, membro_empresas: plano.membroEmpresas.length, adm_emails: plano.adm.length,
  };

  try {
    await executor.transaction(async (cx) => {
      const sql = async (texto, ...params) => (await cx.query(numerar(texto), params)).rowCount;
      const inseridas = Object.fromEntries(TABELAS_PG.map((t) => [t, 0]));
      const inserir = async (tabela, texto, ...params) => { inseridas[tabela] += await sql(texto, ...params); };

      const codigosAntes = Number((await cx.query(numerar('SELECT count(*) AS n FROM reservas_codigos WHERE empresa_id = ANY(?::text[])'), [plano.ids])).rows[0].n);
      const nomeDoWorkspace = new Map(origem.workspaces.map((w) => [w.id, w.nome]));
      for (const id of plano.workspaces) {
        await inserir('workspaces', 'INSERT INTO workspaces (id, nome) VALUES (?, ?) ON CONFLICT DO NOTHING', id, nomeDoWorkspace.get(id) ?? id);
      }
      for (const e of origem.empresas) {
        await inserir('empresas', `INSERT INTO empresas (id, nome, nome_normalizado, agente, modulos, chave, prox_conhecimento,
          nicochat_workspace_id, workspace_id, formatos) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`, e.id, e.nome,
        e.nome_normalizado ?? e.nome.toLowerCase(), paraJson(e.agente), paraJson(e.modulos), e.chave == null ? null : paraJson(e.chave),
        e.prox_conhecimento, texto(e.nicochat_workspace_id), texto(e.workspace_id),
        JSON.stringify(validarFormatos(typeof e.formatos === 'string' ? JSON.parse(e.formatos) : e.formatos ?? FORMATOS_PADRAO)));
      }
      for (const a of origem.ambientes) {
        await inserir('ambientes', `INSERT INTO ambientes (empresa_id, nome, nome_normalizado) VALUES (?, ?, ?)
          ON CONFLICT (empresa_id, nome_normalizado) DO NOTHING`, a.empresa_id, a.nome, a.nome_normalizado);
      }
      const nomeDoAmbiente = new Map(origem.ambientes.map((a) => [a.id, a.nome_normalizado]));
      for (const m of origem.mesas) {
        await inserir('mesas', `INSERT INTO mesas (empresa_id, ambiente_id, mesa_id, capacidade, reservavel, descricao)
          SELECT ?, a.id, ?, ?, ?, ? FROM ambientes a WHERE a.empresa_id = ? AND a.nome_normalizado = ?
          ON CONFLICT (empresa_id, mesa_id) DO NOTHING`, m.empresa_id, m.mesa_id, m.capacidade, Boolean(m.reservavel),
        m.descricao ?? '', m.empresa_id, nomeDoAmbiente.get(m.ambiente_id));
      }
      for (const r of origem.reservas) {
        await inserir('reservas', `INSERT INTO reservas (id, empresa_id, codigo, mesa_id, ambiente, data, horario, pessoas, inicio, fim,
          status, nome_cliente, contato, observacao, criada_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
        r.id, r.empresa_id, r.codigo, r.mesa_id ?? null, r.ambiente, r.data, r.horario, r.pessoas, r.inicio, r.fim, r.status,
        texto(r.nome_cliente), texto(r.contato), texto(r.observacao), texto(r.criada_em));
      }
      // O gatilho já registrou os códigos das reservas inseridas; faltam os das reservas excluídas (nunca reemitir).
      for (const c of origem.reservas_codigos) {
        await sql('INSERT INTO reservas_codigos (empresa_id, codigo) VALUES (?, ?) ON CONFLICT DO NOTHING', c.empresa_id, c.codigo);
      }
      for (const i of origem.idempotencia) {
        await inserir('idempotencia', `INSERT INTO idempotencia (empresa_id, chave, resposta, criada_em) VALUES (?, ?, ?, ?)
          ON CONFLICT DO NOTHING`, i.empresa_id, i.chave, paraJson(i.resposta), i.criada_em);
      }
      for (const c of origem.conhecimento) {
        await inserir('conhecimento', 'INSERT INTO conhecimento (empresa_id, id, item) VALUES (?, ?, ?) ON CONFLICT DO NOTHING',
          c.empresa_id, c.id, paraJson(c.item));
      }
      for (const h of origem.historico) {
        const ev = JSON.parse(paraJson(h.evento));
        await inserir('historico', `INSERT INTO historico (seq, empresa_id, entidade, entidade_id, acao, ref_seq, evento, ator_email, ator_nome)
          OVERRIDING SYSTEM VALUE VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`, h.seq, h.empresa_id, h.entidade,
        texto(h.entidade_id), h.acao, h.ref_seq ?? null, paraJson(h.evento), ev.usuarioEmail ?? null, ev.usuarioNome ?? ev.operador ?? null);
      }
      for (const t of origem.tentativas_admin) {
        await inserir('tentativas_admin', 'INSERT INTO tentativas_admin (id, n, ate) VALUES (?, ?, ?) ON CONFLICT DO NOTHING', t.id, t.n, t.ate);
      }
      for (const m of plano.membros) {
        await inserir('membros', `INSERT INTO membros (id, workspace_id, email, nome, camada, senha_hash, senha_salt, senha_iteracoes,
          ativo, criado_em, ultimo_login) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?::timestamptz, ?::timestamptz) ON CONFLICT DO NOTHING`,
        m.id, m.workspace_id, m.email, m.nome, m.camada, m.senha_hash, m.senha_salt, m.senha_iteracoes, m.ativo, m.criado_em, m.ultimo_login);
      }
      for (const m of plano.membroEmpresas) {
        await inserir('membro_empresas', 'INSERT INTO membro_empresas (workspace_id, membro_id, empresa_id) VALUES (?, ?, ?) ON CONFLICT DO NOTHING',
          m.workspace_id, m.membro_id, m.empresa_id);
      }
      for (const email of plano.adm) await inserir('adm_emails', 'INSERT INTO adm_emails (email) VALUES (?) ON CONFLICT DO NOTHING', email);

      // Conferência: contagem do destino (limitada ao que veio da origem) igual à da origem.
      const ids = plano.ids;
      const contar = async (consulta, ...params) => Number((await cx.query(numerar(consulta), params)).rows[0].n);
      const encontrado = {
        workspaces: await contar('SELECT count(*) AS n FROM workspaces WHERE id = ANY(?::text[])', plano.workspaces),
        empresas: await contar('SELECT count(*) AS n FROM empresas WHERE id = ANY(?::text[])', ids),
        ambientes: await contar('SELECT count(*) AS n FROM ambientes WHERE empresa_id = ANY(?::text[])', ids),
        mesas: await contar('SELECT count(*) AS n FROM mesas WHERE empresa_id = ANY(?::text[])', ids),
        reservas: await contar('SELECT count(*) AS n FROM reservas WHERE empresa_id = ANY(?::text[])', ids),
        reservas_codigos: await contar('SELECT count(*) AS n FROM reservas_codigos WHERE empresa_id = ANY(?::text[])', ids),
        idempotencia: await contar('SELECT count(*) AS n FROM idempotencia WHERE empresa_id = ANY(?::text[])', ids),
        conhecimento: await contar('SELECT count(*) AS n FROM conhecimento WHERE empresa_id = ANY(?::text[])', ids),
        historico: await contar('SELECT count(*) AS n FROM historico WHERE empresa_id = ANY(?::text[])', ids),
        tentativas_admin: await contar('SELECT count(*) AS n FROM tentativas_admin'),
        membros: await contar('SELECT count(*) AS n FROM membros WHERE workspace_id = ANY(?::text[])', plano.workspaces),
        membro_empresas: await contar('SELECT count(*) AS n FROM membro_empresas WHERE workspace_id = ANY(?::text[])', plano.workspaces),
        adm_emails: await contar('SELECT count(*) AS n FROM adm_emails WHERE email = ANY(?::text[])', plano.adm),
      };
      // Os códigos das reservas entram pelo gatilho; "inseridas" aqui é a diferença de antes (de qualquer origem) para depois.
      inseridas.reservas_codigos = encontrado.reservas_codigos - codigosAntes;
      for (const tabela of TABELAS_PG) relatorio.tabelas.push({ tabela, origem: esperado[tabela], destino: encontrado[tabela], inseridas: inseridas[tabela] });
      const divergentes = relatorio.tabelas.filter((t) => t.origem !== t.destino);
      if (divergentes.length) {
        throw new Error(`contagens divergem (nada foi gravado): ${divergentes.map((t) => `${t.tabela} origem ${t.origem} destino ${t.destino}`).join('; ')}`);
      }
      if (!gravar) throw new DryRun();
      // O histórico entrou com seq explícito: a sequência precisa continuar depois do maior.
      await cx.query(`SELECT setval(pg_get_serial_sequence('historico', 'seq'), COALESCE((SELECT max(seq) FROM historico), 1),
        (SELECT max(seq) IS NOT NULL FROM historico))`);
    });
  } catch (erro) {
    if (!(erro instanceof DryRun)) throw erro;
  }
  return relatorio;
}

// ---------- linha de comando

function formatar(r) {
  const linhas = [`modo: ${r.modo}${r.modo === 'dry-run' ? ' (nada foi gravado; use --gravar para gravar)' : ''}`];
  if (r.backup) linhas.push(`backup do destino: ${r.backup.arquivo} (${r.backup.tabelas} tabelas, ${r.backup.linhas} linhas; contém segredos, proteja)`);
  linhas.push('tabela              origem  destino  inseridas');
  for (const t of r.tabelas) linhas.push(`${t.tabela.padEnd(18)} ${String(t.origem).padStart(7)} ${String(t.destino).padStart(8)} ${String(t.inseridas).padStart(10)}`);
  for (const a of r.avisos) linhas.push(`AVISO: ${a}`);
  return linhas.join('\n');
}

async function principal(argv) {
  const argumento = (nome) => { const i = argv.indexOf(nome); return i >= 0 ? argv[i + 1] : undefined; };
  const origemArquivo = argumento('--origem');
  if (!origemArquivo || argv.some((a) => /^--(url|postgres-url)/.test(a))) {
    console.error('uso: node scripts/d1-para-postgres.mjs --origem <export.sql|export.json> [--gravar] [--backup-dir <pasta>]\n'
      + 'A URL do Postgres vem só de CHATFLOW_POSTGRES_URL.');
    return 2;
  }
  const { criarExecutorPg } = await import('../src/postgres/driver-pg.js');
  const executor = await criarExecutorPg({ url: process.env.CHATFLOW_POSTGRES_URL, max: 2 });
  try {
    const relatorio = await migrar({ origem: await lerOrigemArquivo(origemArquivo), executor, gravar: argv.includes('--gravar'),
      backupDir: argumento('--backup-dir') || 'backups' });
    console.log(formatar(relatorio));
    return 0;
  } finally {
    await executor.fechar();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  principal(process.argv.slice(2)).then((codigo) => { process.exitCode = codigo; }, (erro) => {
    console.error(`migração FALHOU: ${erro.message}`);
    process.exitCode = 1;
  });
}
