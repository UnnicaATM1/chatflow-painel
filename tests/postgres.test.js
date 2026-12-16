'use strict';

// Repositório Postgres (TASK-005, TASK-009): isolamento entre empresas e entre workspaces, RLS ligado em todas as tabelas, histórico só de
// inserção, transação real e conflito de mesas decidido pelo banco. Roda no PGlite (Postgres real em WASM), sem rede.
// O PGlite é um único processo e um único superusuário: o que ele NÃO prova está listado em docs/postgres.md.
const test = require('node:test');
const assert = require('node:assert/strict');
const { abrirPostgres } = require('./auxiliar/postgres.cjs');
const { plataformaWeb } = require('../src/plataforma');

const AGORA = Date.parse('2026-11-21T15:00:00Z');
const plat = { ...plataformaWeb(), agora: () => AGORA };
const layout = () => [{ nome: 'Salão', mesas: [{ id: 'S1', capacidade: 4, reservavel: true }, { id: 'S2', capacidade: 2, reservavel: true }] }];
const reserva = (inicio = 1000, fim = 1090) => ({ data: '2026-11-25', horario: '20:00', pessoas: 2, inicio, fim, nomeCliente: 'Ana', contato: '4599', observacao: 'janela' });
const pedido = (empresaId, chave, extra = {}) => ({ empresaId, chave, candidatas: [{ mesaId: 'S1', ambiente: 'Salão' }], reserva: reserva(), ...extra });
const cred = { senhaHash: 'a'.repeat(64), salt: 'b'.repeat(32), iteracoes: 100000 };

async function dois(t) {
  const pg = await abrirPostgres(t, { plat });
  const store = pg.abrir();
  // Cada empresa (ws_a, ws_b) fica no próprio workspace (org_a, org_b).
  for (const id of ['org_a', 'org_b']) await store.workspaceCriar({ id, nome: `Workspace ${id}` });
  for (const [id, workspaceId] of [['ws_a', 'org_a'], ['ws_b', 'org_b']]) {
    await store.empresaCriar({ id, nome: `Empresa ${id}`, agente: { nome: id }, ambientes: layout(), reservas: [], workspaceId });
  }
  return { ...pg, store };
}

test('Postgres: criada_em conserva o instante e o deslocamento ao reabrir em outro fuso', async (t) => {
  const { abrir, executor } = await dois(t);
  const origem = abrir({ fuso: 'America/Sao_Paulo' });
  const { reserva: r } = await origem.reservaCriar(pedido('ws_a', 'marcacao'));
  const instante = '2026-11-21T12:00:00-03:00';
  assert.equal(r.criadaEm, instante);
  const linha = await executor.query('SELECT criada_em FROM reservas WHERE empresa_id = $1 AND codigo = $2', ['ws_a', r.id]);
  assert.equal(linha.rows[0].criada_em, instante);
  const destino = abrir({ fuso: 'UTC' });
  assert.equal((await destino.reservaObter('ws_a', r.id)).criadaEm, instante);
  assert.equal((await destino.reservaListar('ws_a'))[0].criadaEm, instante);
  assert.equal((await destino.reservaConfirmadasNaJanela('ws_a', 1000, 1090))[0].criadaEm, instante);
});

test('Postgres: janela semiaberta de confirmadas respeita ignorarId e empresa', async (t) => {
  const { store } = await dois(t);
  const { reserva: r } = await store.reservaCriar(pedido('ws_a', 'janela'));
  const janela = (i, ignorar) => store.reservaConfirmadasNaJanela('ws_a', i, i + 90, ignorar);
  assert.deepEqual(await janela(910), []);
  assert.deepEqual(await janela(1090), []);
  assert.deepEqual(await janela(911), [r]);
  assert.deepEqual(await janela(1089), [r]);
  assert.deepEqual(await janela(1000, r.id), []);
  assert.deepEqual(await store.reservaConfirmadasNaJanela('ws_b', 1000, 1090), []);
});

test('isolamento: a empresa B não lê nem altera reservas, mesas, histórico, conhecimento e membros da A (workspace A)', async (t) => {
  const { store } = await dois(t);
  const a = await store.reservaCriar(pedido('ws_a', 'k1'));
  assert.equal(a.criada, true);
  const codigoA = a.reserva.id;
  const ev = await store.historicoAcrescentar({ empresaId: 'ws_a', entidade: 'reserva', entidadeId: codigoA, acao: 'criada', usuarioNome: 'Ana', usuarioEmail: 'ana@x.com' });
  const conhecimento = await store.conhecimentoCriar('ws_a', { titulo: 'Menu', texto: 'segredo da A' }, 10);
  const membro = await store.membroCriar('org_a', { email: 'ana@x.com', nome: 'Ana', papel: 'gestor', empresas: ['ws_a'], ...cred });
  assert.equal(membro.papel, 'gestor');

  // Leitura: B não enxerga nada da A.
  assert.equal(await store.reservaObter('ws_b', codigoA), null);
  assert.deepEqual(await store.reservaListar('ws_b'), []);
  assert.deepEqual(await store.reservaConfirmadas('ws_b'), []);
  assert.equal(await store.historicoObter('ws_b', ev.seq), null);
  assert.deepEqual(await store.historicoListar('ws_b'), []);
  assert.equal(await store.historicoDesfeito('ws_b', ev.seq), false);
  assert.equal(await store.conhecimentoObter('ws_b', conhecimento.item.id), null);
  assert.deepEqual(await store.conhecimentoListar('ws_b'), []);
  assert.deepEqual(await store.membroListar('org_b'), []);
  assert.equal(await store.idempotenciaObter('ws_b', 'k1'), null);
  assert.equal(await store.idempotenciaTamanho('ws_b'), 0);

  // Escrita: tentar mexer na reserva da A pela B não muda nada.
  assert.equal(await store.reservaCancelar('ws_b', codigoA), null);
  assert.deepEqual(await store.reservaExcluir('ws_b', codigoA), { erro: 'nao_encontrada' });
  assert.equal((await store.reservaEditar({ empresaId: 'ws_b', id: codigoA, dados: { pessoas: 9 }, cliente: {} })).ok, false);
  assert.equal((await store.reservaReativar('ws_b', codigoA)).ok, false);
  assert.equal(await store.conhecimentoEditar('ws_b', conhecimento.item.id, { titulo: 'trocado' }), null);
  assert.equal(await store.conhecimentoExcluir('ws_b', conhecimento.item.id), null);
  assert.equal(await store.membroRemover('org_b', membro.id), false);
  const depois = await store.reservaObter('ws_a', codigoA);
  assert.equal(depois.status, 'confirmada');
  assert.equal(depois.pessoas, 2);
  assert.equal((await store.conhecimentoObter('ws_a', conhecimento.item.id)).titulo, 'Menu');
  assert.equal((await store.membroListar('org_a')).length, 1);

  // Mesas: o mesmo id S1 existe nas duas e cada uma edita só a sua.
  const editada = await store.mesaEditar('ws_b', 'S1', { capacidade: 8 });
  assert.equal(editada.mesa.capacidade, 8);
  assert.equal((await store.empresaObter('ws_a')).ambientes[0].mesas[0].capacidade, 4);
  assert.deepEqual(await store.mesaRemover('ws_b', 'S1'), { ok: true, reservasDesligadas: [] });
  assert.equal((await store.empresaObter('ws_a')).ambientes[0].mesas.length, 2);
  assert.equal((await store.ambienteRemover('ws_b', 'Salão')).ok, true);
  assert.equal((await store.empresaObter('ws_a')).ambientes.length, 1);
  assert.equal((await store.reservaListar('ws_a')).length, 1);

  // A mesma mesa e o mesmo horário na B não conflitam com a reserva da A; mesma chave de idempotência também não.
  const b = await store.reservaCriar(pedido('ws_b', 'k1'));
  assert.equal(b.conflito, true, 'a B já não tem a mesa S1 (removida acima): sem mesa livre, conflito');
});

test('isolamento: mesmo horário, mesma mesa e mesma chave de idempotência em duas workspaces', async (t) => {
  const { store } = await dois(t);
  const a = await store.reservaCriar(pedido('ws_a', 'k1'));
  const b = await store.reservaCriar(pedido('ws_b', 'k1'));
  assert.equal(a.criada, true);
  assert.equal(b.criada, true);
  assert.equal(b.reserva.empresaId, 'ws_b');
  assert.equal((await store.reservaCriar(pedido('ws_a', 'k1'))).criada, false, 'a repetição na própria workspace é idempotente');
  assert.equal((await store.membroCriar('org_a', { email: 'Mesmo@x.com', nome: 'M', papel: 'equipe', empresas: ['ws_a'], ...cred })).email, 'mesmo@x.com');
  assert.equal((await store.membroCriar('org_b', { email: 'mesmo@x.com', nome: 'M', papel: 'adm', ...cred })).papel, 'adm');
  assert.deepEqual(await store.membroCriar('org_b', { email: 'mesmo@x.com', nome: 'M', papel: 'adm', ...cred }), { erro: 'email_duplicado' });
  await assert.rejects(() => store.membroCriar('org_b', { email: 'x@x.com', nome: 'X', papel: 'superusuario', ...cred }), /papel sem camada/);
  assert.equal((await store.membroCriar('org_b', { email: 'y@x.com', nome: 'Y', papel: 'superadmin', ...cred })).papel, 'adm', 'nome antigo vira adm');
  // Excluir uma workspace apaga só os dados dela.
  await store.empresaExcluir('ws_a', { empresaId: 'ws_a', entidade: 'empresa', acao: 'excluida' });
  assert.equal(await store.empresaObter('ws_a'), null);
  assert.equal((await store.reservaListar('ws_b')).length, 1);
  assert.equal((await store.membroListar('org_b')).length, 2);
});

test('RLS: ligado e forçado em todas as tabelas; anon e authenticated não leem nem escrevem nada', async (t) => {
  const { executor } = await dois(t);
  const db = await executor.db();
  const tabelas = (await db.query(`SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class
    WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p') ORDER BY relname`)).rows;
  assert.ok(tabelas.length >= 14, `esperava as tabelas do esquema, achei ${tabelas.length}`);
  for (const nome of ['workspaces', 'empresas', 'membro_empresas', 'reservas', 'mesas', 'ambientes', 'historico', 'membros', 'sessoes', 'adm_emails', 'tentativas_admin', 'idempotencia', 'conhecimento', 'tokens_senha']) {
    assert.ok(tabelas.some((x) => x.relname === nome), `tabela ${nome} existe`);
  }
  const sem = tabelas.filter((x) => !x.relrowsecurity || !x.relforcerowsecurity).map((x) => x.relname);
  assert.deepEqual(sem, [], `tabelas sem RLS ligado e forçado: ${sem.join(', ')}`);
  const politicas = (await db.query("SELECT count(*)::int AS n FROM pg_policies WHERE schemaname = 'public'")).rows[0].n;
  assert.equal(politicas, 0, 'sem política alguma: negação total para quem não ignora RLS');

  for (const papel of ['anon', 'authenticated']) {
    for (const { relname } of tabelas) {
      await db.exec(`SET ROLE ${papel}`);
      try {
        await assert.rejects(() => db.query(`SELECT * FROM public.${relname} LIMIT 1`), { code: '42501' }, `${papel} lê ${relname}`);
        await assert.rejects(() => db.query(`DELETE FROM public.${relname}`), { code: '42501' }, `${papel} apaga ${relname}`);
      } finally { await db.exec('RESET ROLE'); }
    }
  }
  // As funções do esquema não ficam executáveis pelos papéis públicos.
  const funcoes = (await db.query(`SELECT p.proname FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
    AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR has_function_privilege('authenticated', p.oid, 'EXECUTE'))`)).rows;
  assert.deepEqual(funcoes, []);
});

test('histórico: o banco recusa UPDATE, DELETE e TRUNCATE, e guarda o autor do momento', async (t) => {
  const { store, executor } = await dois(t);
  const ev = await store.historicoAcrescentar({ empresaId: 'ws_a', entidade: 'reserva', entidadeId: 'R1', acao: 'criada', usuarioNome: 'Ana', usuarioEmail: 'ana@x.com' });
  const db = await executor.db();
  const autor = (await db.query('SELECT ator_email, ator_nome FROM historico WHERE seq = $1', [ev.seq])).rows[0];
  assert.deepEqual({ ...autor }, { ator_email: 'ana@x.com', ator_nome: 'Ana' });
  for (const sql of ["UPDATE historico SET acao = 'x'", 'DELETE FROM historico', 'TRUNCATE historico']) {
    await assert.rejects(() => db.query(sql), /historico aceita apenas novos eventos/, sql);
  }
  assert.equal((await store.historicoListar('ws_a')).length, 1);
  assert.equal((await store.historicoObter('ws_a', ev.seq)).acao, 'criada');
  // Excluir a workspace não leva o histórico junto (sem chave estrangeira) e ainda acrescenta o evento de exclusão.
  await store.empresaExcluir('ws_a', { empresaId: 'ws_a', entidade: 'empresa', acao: 'excluida' });
  assert.equal(await store.empresaObter('ws_a'), null);
  assert.equal((await store.historicoListar('ws_a')).length, 2);
  assert.equal((await store.historicoExcluidas()).length, 1);
});

test('transação real: erro no meio desfaz tudo; o conflito de mesas é decidido pelo banco', async (t) => {
  const { store, executor } = await dois(t);
  await assert.rejects(() => store.transacao(async (tx) => {
    await tx.ambienteCriar('ws_a', 'Varanda');
    await tx.mesaCriar('ws_a', 'Varanda', { capacidade: 4 });
    throw new Error('falha no meio');
  }), /falha no meio/);
  assert.deepEqual((await store.empresaObter('ws_a')).ambientes.map((x) => x.nome), ['Salão']);

  const db = await executor.db();
  const direto = (id, codigo, inicio, fim) => db.query(`INSERT INTO reservas (id, empresa_id, codigo, mesa_id, ambiente, data, horario, pessoas, inicio, fim, status)
    VALUES ($1, 'ws_a', $2, 'S1', 'Salão', '2026-11-25', '20:00', 2, $3, $4, 'confirmada')`, [id, codigo, inicio, fim]);
  await direto('r1', 'AAAAAAAA', 5000, 5090);
  await assert.rejects(() => direto('r2', 'BBBBBBBB', 5050, 5140), { code: '23P01' });
  await direto('r3', 'CCCCCCCC', 5090, 5180); // encostar não é sobrepor
  await assert.rejects(() => direto('r4', 'DDDDDDDD', 6000, 6090).then(() => direto('r5', 'AAAAAAAA', 7000, 7090)), { code: '23505' }, 'código emitido uma vez');

  // Duas operações ao mesmo tempo na mesma mesa: só uma vence, a outra recebe conflito.
  const resultados = await Promise.all([1, 2, 3, 4].map((i) => store.reservaCriar(pedido('ws_b', `c${i}`))));
  assert.equal(resultados.filter((r) => r.criada).length, 1);
  assert.equal(resultados.filter((r) => r.conflito).length, 3);
  assert.equal((await store.reservaListar('ws_b')).length, 1);
});

test('conflito entre transações: 23P01 refaz a operação e a segunda tentativa responde conflito', async (t) => {
  const pg = await abrirPostgres(t, { plat });
  const { criarRepositorioPostgres } = await import('../src/postgres/repositorio.js');
  let falhar = Infinity; // quantas tentativas ainda devem falhar com 23P01
  let tentativas = 0;
  const executor = {
    ...pg.executor,
    transaction: (fn) => pg.executor.transaction(async (cx) => {
      const resposta = await fn(cx);
      tentativas++;
      if (falhar-- > 0) throw Object.assign(new Error('simulado'), { code: '23P01' });
      return resposta;
    }),
  };
  const store = criarRepositorioPostgres({ executor, plat });
  await assert.rejects(() => store.empresaCriar({ id: 'ws_x', nome: 'X', agente: {}, ambientes: layout() }), /simulado/, 'depois das tentativas o erro sobe');
  assert.equal(tentativas, 5, 'tenta 5 vezes antes de desistir');
  falhar = 1; // uma falha só: a segunda tentativa passa
  tentativas = 0;
  const ok = await store.empresaCriar({ id: 'ws_y', nome: 'Y', agente: {}, ambientes: layout() });
  assert.equal(ok.id, 'ws_y');
  assert.equal(tentativas, 2);
  assert.equal((await store.empresaListar()).length, 1, 'a tentativa que falhou não deixou nada');
});

test('isolamento de transação: escrita abre SERIALIZABLE; leitura abre REPEATABLE READ somente leitura', async (t) => {
  const pg = await abrirPostgres(t, { plat });
  const { criarRepositorioPostgres } = await import('../src/postgres/repositorio.js');
  const primeiras = [];
  const executor = {
    ...pg.executor,
    transaction: (fn) => pg.executor.transaction((cx) => {
      let primeira = true;
      return fn({ query: (sql, params) => { if (primeira) { primeiras.push(sql); primeira = false; } return cx.query(sql, params); } });
    }),
  };
  const store = criarRepositorioPostgres({ executor, plat });
  await store.empresaCriar({ id: 'ws_z', nome: 'Z', agente: {}, ambientes: layout() });
  await store.reservaCriar(pedido('ws_z', 'k'));
  await store.empresaObter('ws_z');
  await store.reservaListar('ws_z');
  await store.transacao(async (tx) => { await tx.agenteAtualizar('ws_z', { nome: 'novo' }); });
  const SERIALIZAVEL = 'SET TRANSACTION ISOLATION LEVEL SERIALIZABLE';
  const LEITURA = 'SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY';
  assert.deepEqual(primeiras, [SERIALIZAVEL, SERIALIZAVEL, LEITURA, LEITURA, SERIALIZAVEL]);
});

test('anexos: ficam fora do tabela (bucket), a tabela recusa base64 e o item volta com o anexo', async (t) => {
  const { store, bucket, executor } = await dois(t);
  const base64 = Buffer.from('conteúdo do anexo').toString('base64');
  const criado = await store.conhecimentoCriar('ws_a', { titulo: 'Doc', arquivo: { nome: 'a.txt', tipo: 'text/plain', base64 } }, 10);
  assert.equal(bucket.tamanho, 1);
  const db = await executor.db();
  const guardado = (await db.query("SELECT item::text AS item FROM conhecimento WHERE empresa_id = 'ws_a'")).rows[0].item;
  assert.ok(!guardado.includes(base64), 'o banco não guarda o base64');
  assert.equal((await store.conhecimentoObter('ws_a', criado.item.id)).arquivo.base64, base64);
  assert.equal((await store.conhecimentoObter('ws_a', criado.item.id, { incluirArquivo: false })).arquivo.base64, undefined);
  await assert.rejects(() => db.query(`INSERT INTO conhecimento (empresa_id, id, item) VALUES ('ws_a', 99, '{"arquivo":{"base64":"x"}}')`), { code: '23514' });
  await store.conhecimentoExcluir('ws_a', criado.item.id);
  assert.equal(bucket.tamanho, 0);
  await assert.rejects(() => store.transacao(async (tx) => {
    await tx.conhecimentoCriar('ws_a', { titulo: 'Doc2', arquivo: { nome: 'b.txt', tipo: 'text/plain', base64 } }, 10);
    throw new Error('desfaz');
  }), /desfaz/);
  assert.equal(bucket.tamanho, 0, 'anexo enviado numa transação desfeita é apagado');
});

test('NicoChat: o id vira workspace; várias empresas no mesmo workspace e nenhum vazamento entre workspaces', async (t) => {
  const { store } = await dois(t);
  assert.equal(await store.workspaceIdPorNicochat('119255'), null);
  assert.deepEqual(await store.empresaNicochatDefinir('ws_a', 119255), { ok: true });
  assert.equal(await store.workspaceIdPorNicochat('119255'), '119255');
  assert.equal(await store.workspaceIdPorNicochat(119255), '119255');
  assert.deepEqual(await store.empresaNicochatDefinir('ws_b', '119255'), { ok: true }, 'a segunda empresa entra no mesmo workspace');
  assert.deepEqual((await store.empresaListarDoWorkspace('119255')).map((e) => e.id), ['ws_a', 'ws_b']);
  assert.deepEqual(await store.empresaNicochatDefinir('ws_zz', '1'), { erro: 'nao_encontrado' });
  await store.empresaCriar({ id: 'ws_a', nome: 'Empresa ws_a', agente: {}, ambientes: layout() }); // recriar preserva o vínculo
  assert.equal((await store.empresaObter('ws_a')).workspaceId, '119255');
  await store.empresaCriar({ id: 'ws_c', nome: 'C', agente: {}, ambientes: [], nicochatWorkspaceId: '555' });
  assert.equal(await store.workspaceIdPorNicochat('555'), '555');
  assert.deepEqual(await store.empresaNicochatDefinir('ws_a', null), { ok: true });
  assert.equal((await store.empresaObter('ws_a')).workspaceId, null);
  assert.equal(await store.workspaceIdPorNicochat(null), null);
});

test('convite: membro nasce sem senha; token de uso único, com validade, atômico e preso ao workspace', async (t) => {
  const { store, executor } = await dois(t);
  const m = await store.membroCriar('org_a', { email: 'novo@x.com', nome: 'Novo', papel: 'equipe', empresas: ['ws_a'] });
  assert.equal(m.papel, 'equipe');
  const db = await executor.db();
  assert.deepEqual({ ...(await db.query("SELECT senha_hash, senha_salt, senha_iteracoes FROM membros WHERE id = $1", [m.id])).rows[0] },
    { senha_hash: null, senha_salt: null, senha_iteracoes: null });
  await assert.rejects(() => db.query("UPDATE membros SET senha_hash = 'x' WHERE id = $1", [m.id]), { code: '23514' }, 'senha pela metade é recusada');
  await store.tokenSenhaCriar('org_a', { membroId: m.id, tipo: 'convite', tokenHash: 'h1', expiraEm: '2026-11-22T00:00:00.000Z' });
  await store.tokenSenhaCriar('org_a', { membroId: m.id, tipo: 'redefinicao', tokenHash: 'h2', expiraEm: '2026-11-20T00:00:00.000Z' });
  await assert.rejects(() => store.tokenSenhaCriar('org_b', { membroId: m.id, tipo: 'convite', tokenHash: 'h3', expiraEm: '2026-11-22T00:00:00.000Z' }), { code: '23503' }, 'membro de outra workspace');
  await assert.rejects(() => store.tokenSenhaCriar('org_a', { membroId: m.id, tipo: 'qualquer', tokenHash: 'h4', expiraEm: '2026-11-22T00:00:00.000Z' }), { code: '23514' });
  const agora = '2026-11-21T15:00:00.000Z';
  assert.equal(await store.tokenSenhaConsumir('h2', agora), null, 'vencido');
  assert.equal(await store.tokenSenhaConsumir('nao-existe', agora), null);
  const resultados = await Promise.all([1, 2, 3].map(() => store.tokenSenhaConsumir('h1', agora)));
  assert.deepEqual(resultados.filter(Boolean), [{ workspaceId: 'org_a', membroId: m.id, tipo: 'convite' }], 'só um consome');
  assert.equal(await store.tokenSenhaConsumir('h1', agora), null, 'uso único');
  await store.membroRemover('org_a', m.id);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM tokens_senha')).rows[0].n, 0, 'sai junto com o membro');
});

test('usuários e sessões globais: leituras vazias e escritas recusadas com 501 até o modelo de membros', async (t) => {
  const { store } = await dois(t);
  assert.equal(await store.usuarioPorEmail('a@x.com'), null);
  assert.equal(await store.sessaoPorHash('s1_x'), null);
  assert.deepEqual(await store.usuarioListar(), []);
  await assert.rejects(() => store.usuarioCriar({}), { codigo: 501 });
  await assert.rejects(() => store.sessaoCriar({}), { codigo: 501 });
});
