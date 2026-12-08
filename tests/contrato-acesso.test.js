'use strict';

// Contrato F (docs/contrato-acesso.md): membros, convites, sessões de acesso, tentativas, e-mails ADM, vínculo NicoChat e
// autor do histórico, com o mesmo comportamento em memória, SQLite, D1 (Miniflare) e Postgres (PGlite).
// Só endereços x@example.invalid e hashes inventados; nada de senha ou token real.
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { criarRepositorioSqlite } = require('../src/sqlite/repositorio');
const { criarRepositorioMemoria } = require('../src/repositorio');
const { plataformaWeb } = require('../src/plataforma');
const { abrirD1 } = require('./auxiliar/d1.cjs');
const { abrirPostgres } = require('./auxiliar/postgres.cjs');

const AGORA = '2026-11-21T15:00:00.000Z';
const plat = { ...plataformaWeb(), agora: () => Date.parse(AGORA) };
const cred = { senhaHash: 'a'.repeat(64), salt: 'b'.repeat(32), iteracoes: 100000 };
const A = 'empresa_a';
const B = 'empresa_b';
const novo = (extra = {}) => ({ email: 'ana@example.invalid', nome: 'Ana', papel: 'equipe', ...extra });
const mais = (ms) => new Date(Date.parse(AGORA) + ms).toISOString();

async function criar(modo, t) {
  let store;
  if (modo === 'd1') store = (await abrirD1(t)).abrir({ plat });
  else if (modo === 'postgres') store = (await abrirPostgres(t, { plat })).abrir();
  else if (modo === 'memoria') store = criarRepositorioMemoria({ plat });
  else {
    const pasta = mkdtempSync(join(tmpdir(), 'chatflow-acesso-'));
    store = criarRepositorioSqlite({ plat, caminho: join(pasta, 'a.sqlite') });
    t.after(async () => { try { await store.fechar?.(); } catch { /* já fechado */ } rmSync(pasta, { recursive: true, force: true }); });
  }
  for (const id of [A, B]) await store.empresaCriar({ id, nome: `Empresa ${id}`, agente: {}, ambientes: [], reservas: [] });
  return store;
}

for (const modo of ['memoria', 'sqlite', 'd1', 'postgres']) {
  test(`membro convidado sem senha, depois com senha (${modo})`, async (t) => {
    const s = await criar(modo, t);
    const m = await s.membroCriar(A, novo({ email: ' Ana@Example.Invalid ' }));
    assert.deepEqual(Object.keys(m).sort(), ['ativo', 'email', 'id', 'nome', 'papel', 'temSenha']);
    assert.equal(m.email, 'ana@example.invalid');
    assert.equal(m.temSenha, false);
    assert.equal(m.ativo, true);
    const cheio = await s.membroPorEmail(A, 'ANA@example.invalid');
    assert.equal(cheio.id, m.id);
    assert.deepEqual([cheio.senhaHash, cheio.salt, cheio.iteracoes, cheio.ultimoLogin], [null, null, null, null]);
    assert.equal((await s.membroObter(A, m.id)).email, 'ana@example.invalid');
    assert.equal(await s.membroObter(A, 'nada'), null);
    assert.equal(await s.membroPorEmail(A, 'outro@example.invalid'), null);
    assert.equal(await s.membroSenhaDefinir(A, m.id, cred), true);
    assert.equal(await s.membroSenhaDefinir(A, 'nada', cred), false);
    const depois = await s.membroObter(A, m.id);
    assert.deepEqual([depois.temSenha, depois.senhaHash, depois.salt, depois.iteracoes], [true, cred.senhaHash, cred.salt, cred.iteracoes]);
    await s.membroLoginMarcar(A, m.id, AGORA);
    assert.equal((await s.membroObter(A, m.id)).ultimoLogin, AGORA);
    const lista = await s.membroListar(A);
    assert.deepEqual(lista, [{ id: m.id, email: 'ana@example.invalid', nome: 'Ana', papel: 'equipe', ativo: true, temSenha: true }]);
    assert.ok(!JSON.stringify(lista).includes(cred.senhaHash), 'a lista não traz credenciais');
    // senha já nasce junta: membro com credencial completa
    const c = await s.membroCriar(A, novo({ email: 'carla@example.invalid', nome: 'Carla', papel: 'gestor', ...cred }));
    assert.equal(c.temSenha, true);
    assert.deepEqual((await s.membroListar(A)).map((x) => x.nome), ['Ana', 'Carla']);
    // validações
    await assert.rejects(() => s.membroCriar(A, novo({ email: 'z@example.invalid', papel: 'superusuario' })), /papel/);
    await assert.rejects(() => s.membroCriar(A, novo({ email: 'y@example.invalid', senhaHash: 'so-o-hash' })), /credencial/);
    assert.equal((await s.membroCriar(A, novo({ email: 'v@example.invalid', papel: 'superadmin' }))).papel, 'adm', 'nome antigo vira adm');
    // atualizar
    const at = await s.membroAtualizar(A, m.id, { nome: 'Ana B', papel: 'gestor', ativo: false });
    assert.deepEqual([at.nome, at.papel, at.ativo], ['Ana B', 'gestor', false]);
    assert.equal((await s.membroAtualizar(A, m.id, {})).nome, 'Ana B', 'sem campos, nada muda');
    assert.equal(await s.membroAtualizar(A, 'nada', { nome: 'x' }), null);
    assert.equal(await s.membroRemover(A, m.id), true);
    assert.equal(await s.membroRemover(A, m.id), false);
  });

  test(`e-mail duplicado é por empresa e sem diferenciar caixa (${modo})`, async (t) => {
    const s = await criar(modo, t);
    assert.ok((await s.membroCriar(A, novo())).id);
    assert.deepEqual(await s.membroCriar(A, novo({ email: 'ANA@example.invalid', nome: 'Outra' })), { erro: 'email_duplicado' });
    assert.ok((await s.membroCriar(B, novo())).id, 'a outra empresa aceita o mesmo e-mail');
    assert.equal((await s.membroListar(A)).length, 1);
  });

  test(`token de convite: uso único, validade, concorrência e invalidação (${modo})`, async (t) => {
    const s = await criar(modo, t);
    const m = await s.membroCriar(A, novo());
    const token = (hash, expiraEm, tipo = 'convite') => s.tokenSenhaCriar(A, { membroId: m.id, tipo, tokenHash: hash, expiraEm });
    await token('h-ok', mais(3600e3));
    await token('h-vencido', mais(-1000));
    await token('h-redef', mais(3600e3), 'redefinicao');
    assert.equal(await s.tokenSenhaConsumir('h-vencido', AGORA), null, 'vencido');
    assert.equal(await s.tokenSenhaConsumir('h-nao-existe', AGORA), null);
    assert.deepEqual(await s.tokenSenhaConsumir('h-redef', AGORA), { workspaceId: A, membroId: m.id, tipo: 'redefinicao' });
    const corrida = await Promise.all([1, 2, 3, 4, 5].map(() => s.tokenSenhaConsumir('h-ok', AGORA)));
    assert.deepEqual(corrida.filter(Boolean), [{ workspaceId: A, membroId: m.id, tipo: 'convite' }], 'só um consome');
    assert.equal(await s.tokenSenhaConsumir('h-ok', AGORA), null, 'uso único');
    // invalidar apaga os pendentes antes de emitir outro
    await token('h-p1', mais(3600e3));
    await token('h-p2', mais(3600e3));
    await s.tokensSenhaInvalidar(A, m.id);
    assert.equal(await s.tokenSenhaConsumir('h-p1', AGORA), null);
    assert.equal(await s.tokenSenhaConsumir('h-p2', AGORA), null);
    // token_hash é único na tabela inteira, não por empresa
    const b = await s.membroCriar(B, novo());
    await assert.rejects(() => s.tokenSenhaCriar(B, { membroId: b.id, tipo: 'convite', tokenHash: 'h-ok', expiraEm: mais(1000) }), undefined, 'hash repetido em outra empresa');
    // validações
    await assert.rejects(() => token('h-tipo', mais(1000), 'qualquer'));
    await assert.rejects(() => s.tokenSenhaCriar(B, { membroId: m.id, tipo: 'convite', tokenHash: 'h-cruzado', expiraEm: mais(1000) }), undefined, 'membro de outra empresa');
    // remover o membro leva os tokens junto
    await token('h-sai', mais(3600e3));
    await s.membroRemover(A, m.id);
    assert.equal(await s.tokenSenhaConsumir('h-sai', AGORA), null);
  });

  test(`sessão de acesso: por hash, reautenticar, remover, expirar e sair com o membro (${modo})`, async (t) => {
    const s = await criar(modo, t);
    const m = await s.membroCriar(A, novo({ ...cred }));
    const sessao = (hash, extra = {}) => s.acessoSessaoCriar(A, { tokenHash: hash, membroId: m.id, email: 'Ana@example.invalid', papel: 'equipe', criadaEm: AGORA, expiraEm: mais(3600e3), ...extra });
    await sessao('s1');
    await sessao('s2');
    await sessao('s3');
    await sessao('s-adm', { membroId: null, email: 'root@example.invalid', papel: 'adm' });
    await sessao('s-velha', { expiraEm: mais(-1000) });
    assert.deepEqual(await s.acessoSessaoPorHash('s1'), { workspaceId: A, membroId: m.id, email: 'ana@example.invalid', nome: 'Ana', papel: 'equipe',
      criadaEm: AGORA, expiraEm: mais(3600e3), reautenticadoEm: null });
    const adm = await s.acessoSessaoPorHash('s-adm');
    assert.deepEqual([adm.membroId, adm.papel, adm.email, adm.nome], [null, 'adm', 'root@example.invalid', 'root@example.invalid']);
    assert.equal(await s.acessoSessaoPorHash('nada'), null);
    await s.acessoSessaoReautenticar('s1', mais(5000));
    assert.equal((await s.acessoSessaoPorHash('s1')).reautenticadoEm, mais(5000));
    assert.equal(await s.acessoSessaoPorHash('s-velha'), null, 'expirada já volta null, sem esperar a limpeza');
    assert.equal((await s.membroNomeDefinir(A, m.id, 'Ana Paula')).nome, 'Ana Paula');
    assert.equal(await s.membroNomeDefinir(A, 'nada', 'x'), null);
    assert.equal((await s.acessoSessaoPorHash('s1')).nome, 'Ana Paula', 'a sessão traz o nome atual do membro');
    assert.equal(await s.membroSenhaDefinir(A, m.id, { ...cred, nome: 'Ana P.' }), true);
    assert.deepEqual([(await s.membroObter(A, m.id)).nome, (await s.membroObter(A, m.id)).senhaHash], ['Ana P.', cred.senhaHash]);
    await s.membroNomeDefinir(A, m.id, 'Ana');
    await s.acessoSessaoRemover('s2');
    assert.equal(await s.acessoSessaoPorHash('s2'), null);
    await s.acessoSessoesExpiradasRemover(AGORA);
    assert.equal(await s.acessoSessaoPorHash('s-velha'), null);
    assert.ok(await s.acessoSessaoPorHash('s1'));
    await s.acessoSessoesRemoverDoMembro(A, m.id, 's1');
    assert.equal(await s.acessoSessaoPorHash('s3'), null);
    assert.ok(await s.acessoSessaoPorHash('s1'), 'a exceção fica');
    assert.ok(await s.acessoSessaoPorHash('s-adm'), 'sessão sem membro não é do membro');
    await s.membroRemover(A, m.id);
    assert.equal(await s.acessoSessaoPorHash('s1'), null, 'sai junto com o membro');
    await assert.rejects(() => s.acessoSessaoCriar(A, { tokenHash: 's-x', membroId: m.id, email: 'x@example.invalid', papel: 'equipe', criadaEm: AGORA, expiraEm: AGORA }), undefined, 'membro inexistente');
  });

  test(`tentativas de login por empresa e e-mail (${modo})`, async (t) => {
    const s = await criar(modo, t);
    assert.equal(await s.tentativasLoginObter(A, 'ana@example.invalid'), null);
    await s.tentativasLoginRegistrar(A, 'Ana@example.invalid', { n: 3, ate: Date.parse(mais(60e3)) });
    assert.deepEqual(await s.tentativasLoginObter(A, 'ana@example.invalid'), { n: 3, ate: Date.parse(mais(60e3)) });
    await s.tentativasLoginRegistrar(A, 'ana@example.invalid', { n: 4, ate: Date.parse(mais(120e3)) });
    assert.deepEqual(await s.tentativasLoginObter(A, 'ana@example.invalid'), { n: 4, ate: Date.parse(mais(120e3)) });
    assert.equal(await s.tentativasLoginObter(B, 'ana@example.invalid'), null, 'outra empresa');
    assert.equal(await s.tentativasLoginObter(A, 'outra@example.invalid'), null, 'outro e-mail');
    await s.tentativasLoginLimpar(B, 'ana@example.invalid');
    assert.equal((await s.tentativasLoginObter(A, 'ana@example.invalid')).n, 4);
    await s.tentativasLoginLimpar(A, 'ana@example.invalid');
    assert.equal(await s.tentativasLoginObter(A, 'ana@example.invalid'), null);
  });

  test(`isolamento: a empresa B não lê nem altera o acesso da A (${modo})`, async (t) => {
    const s = await criar(modo, t);
    const m = await s.membroCriar(A, novo({ ...cred }));
    await s.tokenSenhaCriar(A, { membroId: m.id, tipo: 'convite', tokenHash: 'h-a', expiraEm: mais(3600e3) });
    await s.acessoSessaoCriar(A, { tokenHash: 's-a', membroId: m.id, email: 'ana@example.invalid', papel: 'equipe', criadaEm: AGORA, expiraEm: mais(3600e3) });
    await s.tentativasLoginRegistrar(A, 'ana@example.invalid', { n: 2, ate: Date.parse(mais(1000)) });
    // leitura
    assert.equal(await s.membroObter(B, m.id), null);
    assert.equal(await s.membroPorEmail(B, 'ana@example.invalid'), null);
    assert.deepEqual(await s.membroListar(B), []);
    assert.equal(await s.tentativasLoginObter(B, 'ana@example.invalid'), null);
    // escrita pela B com ids da A
    assert.equal(await s.membroAtualizar(B, m.id, { nome: 'invadido', ativo: false }), null);
    assert.equal(await s.membroSenhaDefinir(B, m.id, { ...cred, senhaHash: 'c'.repeat(64) }), false);
    await s.membroLoginMarcar(B, m.id, AGORA);
    assert.equal(await s.membroRemover(B, m.id), false);
    await s.tokensSenhaInvalidar(B, m.id);
    await s.acessoSessoesRemoverDoMembro(B, m.id);
    const depois = await s.membroObter(A, m.id);
    assert.deepEqual([depois.nome, depois.ativo, depois.senhaHash, depois.ultimoLogin], ['Ana', true, cred.senhaHash, null]);
    assert.ok(await s.acessoSessaoPorHash('s-a'));
    assert.deepEqual(await s.tokenSenhaConsumir('h-a', AGORA), { workspaceId: A, membroId: m.id, tipo: 'convite' }, 'o token continua da A');
    // a mesma pessoa na B é outro membro, com a própria senha
    const b = await s.membroCriar(B, novo({ ...cred, senhaHash: 'd'.repeat(64) }));
    assert.notEqual(b.id, m.id);
    assert.equal((await s.membroPorEmail(A, 'ana@example.invalid')).senhaHash, cred.senhaHash);
    // excluir a B não toca na A; excluir a A leva o acesso dela
    await s.empresaExcluir(B, { empresaId: B, entidade: 'empresa', entidadeId: B, acao: 'excluida' });
    assert.equal((await s.membroListar(A)).length, 1);
    await s.empresaExcluir(A, { empresaId: A, entidade: 'empresa', entidadeId: A, acao: 'excluida' });
    assert.equal(await s.acessoSessaoPorHash('s-a'), null);
    assert.deepEqual(await s.membroListar(A), []);
    assert.equal(await s.tentativasLoginObter(A, 'ana@example.invalid'), null);
  });

  test(`e-mails ADM: só no banco, idempotente e sem diferenciar caixa (${modo})`, async (t) => {
    const s = await criar(modo, t);
    assert.equal(await s.admEmailExiste('root@example.invalid'), false);
    await s.admEmailAdicionar(' Root@Example.Invalid ');
    await s.admEmailAdicionar('root@example.invalid');
    assert.equal(await s.admEmailExiste('ROOT@example.invalid'), true);
    assert.equal(await s.admEmailExiste('outro@example.invalid'), false);
    // o ADM sem pré-cadastro vira membro adm convidado na hora (fluxo da rota)
    const m = await s.membroCriar(A, { email: 'root@example.invalid', nome: 'Root', papel: 'adm' });
    assert.deepEqual([m.papel, m.temSenha], ['adm', false]);
  });

  test(`histórico guarda o autor do momento (usuarioEmail e usuarioNome) (${modo})`, async (t) => {
    const s = await criar(modo, t);
    const com = await s.historicoAcrescentar({ empresaId: A, entidade: 'reserva', entidadeId: 'R1', acao: 'criada', usuarioEmail: 'ana@example.invalid', usuarioNome: 'Ana' });
    const sem = await s.historicoAcrescentar({ empresaId: A, entidade: 'reserva', entidadeId: 'R2', acao: 'criada' });
    assert.deepEqual([com.usuarioEmail, com.usuarioNome], ['ana@example.invalid', 'Ana']);
    assert.equal('usuarioEmail' in sem, false);
    const lido = await s.historicoObter(A, com.seq);
    assert.deepEqual([lido.usuarioEmail, lido.usuarioNome], ['ana@example.invalid', 'Ana']);
    const lista = await s.historicoListar(A);
    assert.deepEqual(lista.map((e) => e.entidadeId), ['R2', 'R1']);
    assert.deepEqual([lista[1].usuarioEmail, lista[1].usuarioNome], ['ana@example.invalid', 'Ana']);
    assert.equal('usuarioEmail' in lista[0], false);
    assert.deepEqual(await s.historicoListar(B), []);
  });

  test(`vínculo com o NicoChat (${modo})`, async (t) => {
    const s = await criar(modo, t);
    assert.equal(await s.workspaceIdPorNicochat('119255'), null);
    assert.equal(await s.workspaceIdPorNicochat(null), null);
    assert.deepEqual(await s.empresaNicochatDefinir(A, 119255), { ok: true });
    assert.equal(await s.workspaceIdPorNicochat('119255'), A);
    assert.equal(await s.workspaceIdPorNicochat(119255), A);
    assert.equal(await s.empresaNicochatObter(A), '119255');
    assert.equal(await s.empresaNicochatObter('inexistente'), null);
    assert.deepEqual(await s.empresaNicochatDefinir(B, '119255'), { erro: 'nicochat_em_uso' });
    assert.deepEqual(await s.empresaNicochatDefinir('nao_existe', '1'), { erro: 'nao_encontrado' });
    await s.empresaCriar({ id: A, nome: `Empresa ${A}`, agente: {}, ambientes: [] }); // recriar preserva o vínculo
    assert.equal(await s.workspaceIdPorNicochat('119255'), A);
    await s.empresaCriar({ id: 'empresa_c', nome: 'C', agente: {}, ambientes: [], nicochatWorkspaceId: '555' });
    assert.equal(await s.workspaceIdPorNicochat('555'), 'empresa_c');
    assert.deepEqual(await s.empresaNicochatDefinir(A, null), { ok: true });
    assert.equal(await s.workspaceIdPorNicochat('119255'), null);
    await s.empresaExcluir('empresa_c', { empresaId: 'empresa_c', entidade: 'empresa', entidadeId: 'empresa_c', acao: 'excluida' });
    assert.equal(await s.workspaceIdPorNicochat('555'), null, 'excluir libera o vínculo');
  });
}
