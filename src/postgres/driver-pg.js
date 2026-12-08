// Executor de produção do repositório Postgres, sobre o pacote `pg` (pool de conexões).
// A URL vem só do ambiente (CHATFLOW_POSTGRES_URL) e nunca é registrada: nem aqui, nem nas mensagens de erro.
// `pg` é carregado sob demanda, só quando CHATFLOW_BANCO=postgres.

export async function criarExecutorPg({ url, max = 10 } = {}) {
  if (!url) throw new Error('CHATFLOW_POSTGRES_URL não está definida');
  const { default: pg } = await import('pg');
  // bigint (int8) chega como texto por padrão; os ids e contadores do ChatFlow cabem em Number.
  const types = { getTypeParser: (oid, formato) => (oid === 20 ? (v) => Number(v) : pg.types.getTypeParser(oid, formato)) };
  const pool = new pg.Pool({ connectionString: url, max, types });
  pool.on('error', () => { /* conexão ociosa caída: o pool abre outra; nada de URL ou detalhe no log */ });

  const consultar = (cliente) => async (sql, params = []) => {
    const r = await cliente.query(sql, params);
    return { rows: r.rows, rowCount: r.rowCount ?? 0 };
  };
  return {
    query: consultar(pool),
    async transaction(executar) {
      const cliente = await pool.connect();
      try {
        await cliente.query('BEGIN');
        const resposta = await executar({ query: consultar(cliente) });
        await cliente.query('COMMIT');
        return resposta;
      } catch (erro) {
        try { await cliente.query('ROLLBACK'); } catch { /* conexão já perdida */ }
        throw erro;
      } finally {
        cliente.release();
      }
    },
    fechar: () => pool.end(),
  };
}
