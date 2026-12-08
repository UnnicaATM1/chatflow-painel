'use strict';

// Postgres local para testes, sem servidor: PGlite (Postgres real em WASM, com btree_gist) + as migrações de
// db/postgres/migrations. Cria antes os papéis e o esquema que o Supabase já tem (anon, authenticated, service_role,
// schema extensions). Nunca toca num Postgres de verdade e não lê CHATFLOW_POSTGRES_URL.
const { readFileSync, readdirSync } = require('node:fs');
const { join } = require('node:path');

const pasta = join(__dirname, '../../db/postgres/migrations');
const PREPARO = `CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
  CREATE SCHEMA IF NOT EXISTS extensions;`;

let moldePronto;
// Migra uma vez por processo e clona o diretório de dados nas demais aberturas (migrar cada banco custa segundos).
async function molde() {
  moldePronto ??= (async () => {
    const { PGlite } = await import('@electric-sql/pglite');
    const { btree_gist } = await import('@electric-sql/pglite/contrib/btree_gist');
    const db = new PGlite({ extensions: { btree_gist } });
    await db.exec(PREPARO);
    for (const arquivo of readdirSync(pasta).filter((f) => f.endsWith('.sql')).sort()) {
      await db.exec(readFileSync(join(pasta, arquivo), 'utf8'));
    }
    const dados = await db.dumpDataDir('none');
    await db.close();
    return dados;
  })();
  return moldePronto;
}

// Executor com a mesma forma de src/postgres/driver-pg.js. Abre sob demanda: o repositório é criado de forma
// síncrona e a primeira consulta espera o banco ficar pronto.
function criarExecutorPglite() {
  const pronto = (async () => {
    const { PGlite } = await import('@electric-sql/pglite');
    const { btree_gist } = await import('@electric-sql/pglite/contrib/btree_gist');
    const db = new PGlite({ extensions: { btree_gist }, loadDataDir: await molde(), parsers: { 20: (v) => Number(v) } });
    await db.waitReady;
    return db;
  })();
  const ajustar = (r) => ({ rows: r.rows, rowCount: r.affectedRows ?? r.rows.length });
  return {
    pronto,
    async db() { return pronto; },
    async query(sql, params = []) { return ajustar(await (await pronto).query(sql, params)); },
    async transaction(executar) {
      const db = await pronto;
      return db.transaction((tx) => executar({ query: async (sql, params = []) => ajustar(await tx.query(sql, params)) }));
    },
    async fechar() { await (await pronto).close(); },
  };
}

// Abre um repositório Postgres novo. `abrir(opcoes)` cria outro repositório sobre o MESMO banco (dois "servidores").
async function abrirPostgres(t, opcoesBase = {}) {
  const { criarRepositorioPostgres, criarBucketMemoria } = await import('../../src/postgres/repositorio.js');
  const executor = criarExecutorPglite();
  const bucket = criarBucketMemoria();
  await executor.pronto;
  t.after(async () => { try { await executor.fechar(); } catch { /* já fechado */ } });
  return { executor, bucket, abrir: (opcoes) => criarRepositorioPostgres({ executor, bucket, ...opcoesBase, ...opcoes }) };
}

// Para suítes que criam o repositório de forma síncrona (tests/api.test.js). O banco abre na primeira consulta.
function criarRepositorioPostgresLocal(opcoes = {}) {
  const { criarRepositorioPostgres } = require('../../src/postgres/repositorio.js');
  return criarRepositorioPostgres({ executor: criarExecutorPglite(), ...opcoes });
}

module.exports = { abrirPostgres, criarExecutorPglite, criarRepositorioPostgresLocal };
