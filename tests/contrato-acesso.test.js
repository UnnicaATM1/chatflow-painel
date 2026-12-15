'use strict';

// Contrato F, versão 2 (docs/contrato-acesso.md): workspaces com várias empresas, membros com acesso por empresa, convites,
// sessões de acesso, tentativas, e-mails ADM, vínculo NicoChat e autor do histórico, com o mesmo comportamento em memória, SQLite, D1 (Miniflare) e Postgres (PGlite).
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
// Dois workspaces: WA com três empresas (A1, A2, A3), WB com uma (B1), e uma empresa legado (L), sem workspace.
const WA = 'ws_a';
const WB = 'ws_b';
const [A1, A2, A3, B1, L] = ['empresa_a1', 'empresa_a2', 'empresa_a3', 'empresa_b1', 'empresa_l'];
const novo = (extra = {}) => ({ email: 'ana@example.invalid', nome: 'Ana', papel: 'equipe', empresas: [A1], ...extra });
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
  assert.deepEqual(await store.workspaceCriar({ id: WA, nome: 'Workspace A' }), { id: WA, nome: 'Workspace A' });
  await store.workspaceCriar({ id: WB, nome: 'Workspace B' });
  for (const [id, workspaceId] of [[A1, WA], [A2, WA], [A3, WA], [B1, WB], [L, undefined]]) {
    await store.empresaCriar({ id, nome: `Empresa ${id}`, agente: {}, ambientes: [], reservas: [], workspaceId });
  }
  return store;
}

for (const modo of ['memoria', 'sqlite', 'd1', 'postgres']) {
  test(`sessão com membro reflete alterações sem trazer credenciais (${modo})`, async (t) => {
    const s = await criar(modo, t);
    const m = await s.membroCriar(WA, novo({ ...cred, empresas: [A3, A1] }));
    const dados = { tokenHash: 'par', membroId: m.id, email: m.email, papel: 'equipe', criadaEm: AGORA, expiraEm: mais(60000) };
    await s.acessoSessaoCriar(WA, dados);
    const par = await s.acessoSessaoComMembro('par');
    assert.deepEqual(par.sessao.empresas, [A1, A3]);
    assert.deepEqual(par.membro, { id: m.id, nome: m.nome, ativo: true });
    await s.membroAtualizar(WA, m.id, { nome: 'Ana B', empresas: [A2], ativo: false });
    const atual = await s.acessoSessaoComMembro('par');
    assert.deepEqual(atual.sessao.empresas, [A2]);
    assert.deepEqual(atual.membro, { id: m.id, nome: 'Ana B', ativo: false });
    assert.equal(await s.acessoSessaoComMembro('ausente'), null);
    await s.acessoSessaoCriar(WA, { ...dados, tokenHash: 'expirada', expiraEm: AGORA });
    assert.equal(await s.acessoSessaoComMembro('expirada'), null);
    await s.acessoSessaoCriar(WA, { ...dados, tokenHash: 'global', papel: 'adm', membroId: null });
    const global = await s.acessoSessaoComMembro('global');
    assert.equal(global.membro, null);
    assert.deepEqual(global.sessao.empresas, [A1, A2, A3]);
    if (modo === 'postgres') assert.equal(await s.sessaoComUsuario('par'), null);
  });

  test(`workspaces: criar, obter, listar, renomear, remover só vazio (${modo})`, async (t) => {
    const s = await criar(modo, t);
    assert.deepEqual(await s.workspaceCriar({ id: WA, nome: 'Outro nome' }), { erro: 'workspace_existente' });
    assert.deepEqual(await s.workspaceObter(WA), { id: WA, nome: 'Workspace A' });
    assert.equal(await s.workspaceObter('nada'), null);
    assert.deepEqual((await s.workspaceListar()).map((w) => w.id), [WA, WB]);
    assert.deepEqual(await s.workspaceRenomear(WA, 'Renomeado'), { id: WA, nome: 'Renomeado' });
    assert.equal(await s.workspaceRenomear('nada', 'x'), null);
    await assert.rejects(() => s.workspaceCriar({ id: '', nome: 'x' }));
    // empresas do workspace, na ordem de criação, com a mesma forma de empresaListar
    const doA = await s.empresaListarDoWorkspace(WA);
    assert.deepEqual(doA.map((e) => e.id), [A1, A2, A3]);
    assert.deepEqual(doA.map((e) => e.workspaceId), [WA, WA, WA]);
    assert.deepEqual((await s.empresaListarDoWorkspace(WB)).map((e) => e.id), [B1]);
    assert.deepEqual(await s.empresaListarDoWorkspace('nada'), []);
    assert.equal((await s.empresaObter(L)).workspaceId, null);
    assert.equal((await s.empresaObter(A1)).workspaceId, WA);
    // remover: recusa com empresas; vazio vai embora com membros, tokens e sessões
    assert.deepEqual(await s.workspaceRemover(WA), { erro: 'workspace_com_empresas' });
    await s.workspaceCriar({ id: 'ws_vazio', nome: 'Vazio' });
    const m = await s.membroCriar('ws_vazio', { email: 'zoe@example.invalid', nome: 'Zoe', papel: 'adm', ...cred });
    await s.tokenSenhaCriar('ws_vazio', { membroId: m.id, tipo: 'convite', tokenHash: 'h-vazio', expiraEm: mais(3600e3) });
    await s.acessoSessaoCriar('ws_vazio', { tokenHash: 's-vazio', membroId: m.id, email: 'zoe@example.invalid', papel: 'adm', criadaEm: AGORA, expiraEm: mais(3600e3) });
    await s.tentativasLoginRegistrar('ws_vazio', 'zoe@example.invalid', { n: 1, ate: 5 });
    assert.deepEqual(await s.workspaceRemover('ws_vazio'), { ok: true });
    assert.equal(await s.workspaceObter('ws_vazio'), null);
    assert.equal(await s.tokenSenhaConsumir('h-vazio', AGORA), null);
    assert.equal(await s.acessoSessaoPorHash('s-vazio'), null);
    assert.equal(await s.tentativasLoginObter('ws_vazio', 'zoe@example.invalid'), null);
    await assert.rejects(() => s.membroCriar('ws_vazio', novo({ papel: 'adm', empresas: [] })), undefined, 'workspace inexistente');
  });

  test(`empresaCriar em workspace, mover empresa e workspace inexistente (${modo})`, async (t) => {
    const s = await criar(modo, t);
    await assert.rejects(() => s.empresaCriar({ id: 'empresa_x', nome: 'X', agente: {}, ambientes: [], workspaceId: 'nada' }), /workspace/);
    assert.equal(await s.empresaObter('empresa_x'), null);
    await s.empresaCriar({ id: A1, nome: 'A1 de novo', agente: {}, ambientes: [] }); // ausente preserva o vínculo
    assert.equal((await s.empresaObter(A1)).workspaceId, WA);
    assert.deepEqual(await s.empresaWorkspaceDefinir('nada', WA), { erro: 'nao_encontrado' });
    assert.deepEqual(await s.empresaWorkspaceDefinir(A1, 'nada'), { erro: 'workspace_inexistente' });
    assert.deepEqual(await s.empresaWorkspaceDefinir(L, WA), { ok: true });
    assert.deepEqual((await s.empresaListarDoWorkspace(WA)).map((e) => e.id), [A1, A2, A3, L]);
    assert.deepEqual(await s.empresaWorkspaceDefinir(L, null), { ok: true });
    assert.equal((await s.empresaObter(L)).workspaceId, null);
  });

  test(`membro convidado sem senha, depois com senha (${modo})`, async (t) => {
    const s = await criar(modo, t);
    const m = await s.membroCriar(WA, novo({ email: ' Ana@Example.Invalid ', empresas: [A2, A1] }));
    assert.deepEqual(Object.keys(m).sort(), ['ativo', 'email', 'empresas', 'id', 'nome', 'papel', 'temSenha']);
    assert.equal(m.email, 'ana@example.invalid');
    assert.deepEqual([m.temSenha, m.ativo, m.empresas], [false, true, [A1, A2]], 'empresas na ordem de criação das empresas');
    const cheio = await s.membroPorEmail(WA, 'ANA@example.invalid');
    assert.equal(cheio.id, m.id);
    assert.deepEqual([cheio.senhaHash, cheio.salt, cheio.iteracoes, cheio.ultimoLogin], [null, null, null, null]);
    assert.deepEqual((await s.membroObter(WA, m.id)).empresas, [A1, A2]);
    assert.equal(await s.membroObter(WA, 'nada'), null);
    assert.equal(await s.membroPorEmail(WA, 'outro@example.invalid'), null);
    assert.equal(await s.membroSenhaDefinir(WA, m.id, cred), true);
    assert.equal(await s.membroSenhaDefinir(WA, 'nada', cred), false);
    const depois = await s.membroObter(WA, m.id);
    assert.deepEqual([depois.temSenha, depois.senhaHash, depois.salt, depois.iteracoes], [true, cred.senhaHash, cred.salt, cred.iteracoes]);
    await s.membroLoginMarcar(WA, m.id, AGORA);
    assert.equal((await s.membroObter(WA, m.id)).ultimoLogin, AGORA);
    const lista = await s.membroListar(WA);
    assert.deepEqual(lista, [{ id: m.id, email: 'ana@example.invalid', nome: 'Ana', papel: 'equipe', ativo: true, temSenha: true, empresas: [A1, A2] }]);
    assert.ok(!JSON.stringify(lista).includes(cred.senhaHash), 'a lista não traz credenciais');
    const c = await s.membroCriar(WA, novo({ email: 'carla@example.invalid', nome: 'Carla', papel: 'gestor', empresas: [A3], ...cred }));
    assert.equal(c.temSenha, true);
    assert.deepEqual((await s.membroListar(WA)).map((x) => x.nome), ['Ana', 'Carla']);
    await assert.rejects(() => s.membroCriar(WA, novo({ email: 'z@example.invalid', papel: 'superusuario' })), /papel/);
    await assert.rejects(() => s.membroCriar(WA, novo({ email: 'y@example.invalid', senhaHash: 'so-o-hash' })), /credencial/);
    assert.equal((await s.membroCriar(WA, novo({ email: 'v@example.invalid', papel: 'superadmin' }))).papel, 'adm', 'nome antigo vira adm');
    const at = await s.membroAtualizar(WA, m.id, { nome: 'Ana B', papel: 'gestor', ativo: false });
    assert.deepEqual([at.nome, at.papel, at.ativo, at.empresas], ['Ana B', 'gestor', false, [A1, A2]]);
    assert.equal((await s.membroAtualizar(WA, m.id, {})).nome, 'Ana B', 'sem campos, nada muda');
    assert.equal(await s.membroAtualizar(WA, 'nada', { nome: 'x' }), null);
    assert.equal(await s.membroRemover(WA, m.id), true);
    assert.equal(await s.membroRemover(WA, m.id), false);
  });

  test(`e-mail duplicado é por workspace e sem diferenciar caixa (${modo})`, async (t) => {
    const s = await criar(modo, t);
    assert.ok((await s.membroCriar(WA, novo())).id);
    assert.deepEqual(await s.membroCriar(WA, novo({ email: 'ANA@example.invalid', nome: 'Outra' })), { erro: 'email_duplicado' });
    assert.ok((await s.membroCriar(WB, novo({ empresas: [B1] }))).id, 'o outro workspace aceita o mesmo e-mail');
    assert.equal((await s.membroListar(WA)).length, 1);
  });

  test(`membro com acesso a 1 de 3 empresas; adm vê todas; sessão devolve as empresas (${modo})`, async (t) => {
    const s = await criar(modo, t);
    const gestor = await s.membroCriar(WA, novo({ email: 'gestor@example.invalid', nome: 'Gê', papel: 'gestor', empresas: [A2], ...cred }));
    const adm = await s.membroCriar(WA, novo({ email: 'adm@example.invalid', nome: 'Adm', papel: 'adm', empresas: [A1], ...cred }));
    assert.deepEqual(gestor.empresas, [A2]);
    assert.deepEqual(adm.empresas, [], 'adm não guarda lista: vê todas');
    const sessao = (hash, m, papel) => s.acessoSessaoCriar(WA, { tokenHash: hash, membroId: m.id, email: m.email, papel, criadaEm: AGORA, expiraEm: mais(3600e3) });
    await sessao('s-gestor', gestor, 'gestor');
    await sessao('s-adm', adm, 'adm');
    await s.acessoSessaoCriar(WA, { tokenHash: 's-adm-global', membroId: null, email: 'root@example.invalid', papel: 'adm', criadaEm: AGORA, expiraEm: mais(3600e3) });
    assert.deepEqual((await s.acessoSessaoPorHash('s-gestor')).empresas, [A2]);
    assert.deepEqual((await s.acessoSessaoPorHash('s-adm')).empresas, [A1, A2, A3]);
    assert.deepEqual((await s.acessoSessaoPorHash('s-adm-global')).empresas, [A1, A2, A3], 'adm sem membro também vê todas');
    // a lista é resolvida na leitura: empresa que entra no workspace aparece para o adm, não para o gestor
    await s.empresaCriar({ id: 'empresa_a4', nome: 'A4', agente: {}, ambientes: [], workspaceId: WA });
    assert.deepEqual((await s.acessoSessaoPorHash('s-adm')).empresas, [A1, A2, A3, 'empresa_a4']);
    assert.deepEqual((await s.acessoSessaoPorHash('s-gestor')).empresas, [A2]);
    // empresa excluída sai da lista do gestor
    await s.empresaExcluir(A2, { empresaId: A2, entidade: 'empresa', entidadeId: A2, acao: 'excluida' });
    assert.deepEqual((await s.acessoSessaoPorHash('s-gestor')).empresas, []);
    assert.deepEqual((await s.membroObter(WA, gestor.id)).empresas, []);
    // rebaixar o adm para equipe começa sem empresas; promover limpa a lista
    assert.deepEqual((await s.membroAtualizar(WA, adm.id, { papel: 'equipe' })).empresas, []);
    assert.deepEqual((await s.membroAtualizar(WA, adm.id, { empresas: [A1, A3] })).empresas, [A1, A3]);
    assert.deepEqual((await s.membroAtualizar(WA, adm.id, { papel: 'adm' })).empresas, []);
  });

  test(`membroEmpresasDefinir substitui a lista e recusa empresa de outro workspace (${modo})`, async (t) => {
    const s = await criar(modo, t);
    const m = await s.membroCriar(WA, novo({ empresas: [A1] }));
    assert.deepEqual(await s.membroEmpresasDefinir(WA, m.id, [A3, A2]), { ok: true });
    assert.deepEqual((await s.membroObter(WA, m.id)).empresas, [A2, A3]);
    assert.deepEqual(await s.membroEmpresasDefinir(WA, m.id, [A1, B1]), { erro: 'empresa_fora_do_workspace' });
    assert.deepEqual(await s.membroEmpresasDefinir(WA, m.id, [L]), { erro: 'empresa_fora_do_workspace' }, 'legado não é de workspace nenhum');
    assert.deepEqual(await s.membroEmpresasDefinir(WA, m.id, ['nada']), { erro: 'empresa_fora_do_workspace' });
    assert.deepEqual((await s.membroObter(WA, m.id)).empresas, [A2, A3], 'a recusa não altera nada');
    assert.deepEqual(await s.membroEmpresasDefinir(WA, 'nada', [A1]), { erro: 'nao_encontrado' });
    assert.deepEqual(await s.membroEmpresasDefinir(WB, m.id, [B1]), { erro: 'nao_encontrado' }, 'membro de outro workspace');
    assert.deepEqual(await s.membroEmpresasDefinir(WA, m.id, []), { ok: true });
    assert.deepEqual((await s.membroObter(WA, m.id)).empresas, []);
    assert.deepEqual(await s.membroCriar(WA, novo({ email: 'b@example.invalid', empresas: [B1] })), { erro: 'empresa_fora_do_workspace' });
    assert.equal(await s.membroPorEmail(WA, 'b@example.invalid'), null, 'não cria o membro quando a empresa é recusada');
    assert.deepEqual(await s.membroAtualizar(WA, m.id, { nome: 'Nova', empresas: [B1] }), { erro: 'empresa_fora_do_workspace' });
    assert.equal((await s.membroObter(WA, m.id)).nome, 'Ana', 'a recusa não grava o nome');
  });

  test(`mover empresa de workspace limpa as permissões dela (${modo})`, async (t) => {
    const s = await criar(modo, t);
    const m = await s.membroCriar(WA, novo({ empresas: [A1, A2] }));
    assert.deepEqual(await s.empresaWorkspaceDefinir(A1, WB), { ok: true });
    assert.deepEqual((await s.membroObter(WA, m.id)).empresas, [A2]);
    assert.deepEqual(await s.empresaWorkspaceDefinir(A1, WA), { ok: true }); // voltar não devolve a permissão
    assert.deepEqual((await s.membroObter(WA, m.id)).empresas, [A2]);
    assert.deepEqual(await s.empresaWorkspaceDefinir(A2, null), { ok: true });
    assert.deepEqual((await s.membroObter(WA, m.id)).empresas, []);
    // recriar a empresa em outro workspace também limpa
    await s.membroEmpresasDefinir(WA, m.id, [A1]);
    await s.empresaCriar({ id: A1, nome: 'A1', agente: {}, ambientes: [], workspaceId: WB });
    assert.deepEqual((await s.membroObter(WA, m.id)).empresas, []);
    assert.equal((await s.empresaObter(A1)).workspaceId, WB);
  });

  test(`token de convite: uso único, validade, concorrência e invalidação (${modo})`, async (t) => {
    const s = await criar(modo, t);
    const m = await s.membroCriar(WA, novo());
    const token = (hash, expiraEm, tipo = 'convite') => s.tokenSenhaCriar(WA, { membroId: m.id, tipo, tokenHash: hash, expiraEm });
    await token('h-ok', mais(3600e3));
    await token('h-vencido', mais(-1000));
    await token('h-redef', mais(3600e3), 'redefinicao');
    assert.equal(await s.tokenSenhaConsumir('h-vencido', AGORA), null, 'vencido');
    assert.equal(await s.tokenSenhaConsumir('h-nao-existe', AGORA), null);
    assert.deepEqual(await s.tokenSenhaConsumir('h-redef', AGORA), { workspaceId: WA, membroId: m.id, tipo: 'redefinicao' });
    const corrida = await Promise.all([1, 2, 3, 4, 5].map(() => s.tokenSenhaConsumir('h-ok', AGORA)));
    assert.deepEqual(corrida.filter(Boolean), [{ workspaceId: WA, membroId: m.id, tipo: 'convite' }], 'só um consome');
    assert.equal(await s.tokenSenhaConsumir('h-ok', AGORA), null, 'uso único');
    await token('h-p1', mais(3600e3));
    await token('h-p2', mais(3600e3));
    await s.tokensSenhaInvalidar(WA, m.id);
    assert.equal(await s.tokenSenhaConsumir('h-p1', AGORA), null);
    assert.equal(await s.tokenSenhaConsumir('h-p2', AGORA), null);
    // token_hash é único na tabela inteira, não por workspace
    const b = await s.membroCriar(WB, novo({ empresas: [B1] }));
    await assert.rejects(() => s.tokenSenhaCriar(WB, { membroId: b.id, tipo: 'convite', tokenHash: 'h-ok', expiraEm: mais(1000) }), undefined, 'hash repetido em outro workspace');
    await assert.rejects(() => token('h-tipo', mais(1000), 'qualquer'));
    await assert.rejects(() => s.tokenSenhaCriar(WB, { membroId: m.id, tipo: 'convite', tokenHash: 'h-cruzado', expiraEm: mais(1000) }), undefined, 'membro de outro workspace');
    await token('h-sai', mais(3600e3));
    await s.membroRemover(WA, m.id);
    assert.equal(await s.tokenSenhaConsumir('h-sai', AGORA), null);
  });

  test(`sessão de acesso: por hash, reautenticar, remover, expirar e sair com o membro (${modo})`, async (t) => {
    const s = await criar(modo, t);
    const m = await s.membroCriar(WA, novo({ ...cred }));
    const sessao = (hash, extra = {}) => s.acessoSessaoCriar(WA, { tokenHash: hash, membroId: m.id, email: 'Ana@example.invalid', papel: 'equipe', criadaEm: AGORA, expiraEm: mais(3600e3), ...extra });
    await sessao('s1');
    await sessao('s2');
    await sessao('s3');
    await sessao('s-adm', { membroId: null, email: 'root@example.invalid', papel: 'adm' });
    await sessao('s-velha', { expiraEm: mais(-1000) });
    assert.deepEqual(await s.acessoSessaoPorHash('s1'), { workspaceId: WA, membroId: m.id, email: 'ana@example.invalid', nome: 'Ana', papel: 'equipe',
      empresas: [A1], criadaEm: AGORA, expiraEm: mais(3600e3), reautenticadoEm: null });
    const adm = await s.acessoSessaoPorHash('s-adm');
    assert.deepEqual([adm.membroId, adm.papel, adm.email, adm.nome], [null, 'adm', 'root@example.invalid', 'root@example.invalid']);
    assert.equal(await s.acessoSessaoPorHash('nada'), null);
    assert.equal(await s.acessoSessaoPorHash('s-velha'), null, 'expirada já volta null, sem esperar a limpeza');
    assert.equal((await s.membroNomeDefinir(WA, m.id, 'Ana Paula')).nome, 'Ana Paula');
    assert.equal(await s.membroNomeDefinir(WA, 'nada', 'x'), null);
    assert.equal((await s.acessoSessaoPorHash('s1')).nome, 'Ana Paula', 'a sessão traz o nome atual do membro');
    assert.equal(await s.membroSenhaDefinir(WA, m.id, { ...cred, nome: 'Ana P.' }), true);
    assert.deepEqual([(await s.membroObter(WA, m.id)).nome, (await s.membroObter(WA, m.id)).senhaHash], ['Ana P.', cred.senhaHash]);
    await s.acessoSessaoReautenticar('s1', mais(5000));
    assert.equal((await s.acessoSessaoPorHash('s1')).reautenticadoEm, mais(5000));
    await s.acessoSessaoRemover('s2');
    assert.equal(await s.acessoSessaoPorHash('s2'), null);
    await s.acessoSessoesExpiradasRemover(AGORA);
    await s.acessoSessoesRemoverDoMembro(WA, m.id, 's1');
    assert.equal(await s.acessoSessaoPorHash('s3'), null);
    assert.ok(await s.acessoSessaoPorHash('s1'), 'a exceção fica');
    assert.ok(await s.acessoSessaoPorHash('s-adm'), 'sessão sem membro não é do membro');
    await s.membroRemover(WA, m.id);
    assert.equal(await s.acessoSessaoPorHash('s1'), null, 'sai junto com o membro');
    await assert.rejects(() => s.acessoSessaoCriar(WA, { tokenHash: 's-x', membroId: m.id, email: 'x@example.invalid', papel: 'equipe', criadaEm: AGORA, expiraEm: AGORA }), undefined, 'membro inexistente');
  });

  test(`tentativas de login por workspace e e-mail (${modo})`, async (t) => {
    const s = await criar(modo, t);
    assert.equal(await s.tentativasLoginObter(WA, 'ana@example.invalid'), null);
    await s.tentativasLoginRegistrar(WA, 'Ana@example.invalid', { n: 3, ate: Date.parse(mais(60e3)) });
    assert.deepEqual(await s.tentativasLoginObter(WA, 'ana@example.invalid'), { n: 3, ate: Date.parse(mais(60e3)) });
    await s.tentativasLoginRegistrar(WA, 'ana@example.invalid', { n: 4, ate: Date.parse(mais(120e3)) });
    assert.deepEqual(await s.tentativasLoginObter(WA, 'ana@example.invalid'), { n: 4, ate: Date.parse(mais(120e3)) });
    assert.equal(await s.tentativasLoginObter(WB, 'ana@example.invalid'), null, 'outro workspace');
    assert.equal(await s.tentativasLoginObter(WA, 'outra@example.invalid'), null, 'outro e-mail');
    await s.tentativasLoginLimpar(WB, 'ana@example.invalid');
    assert.equal((await s.tentativasLoginObter(WA, 'ana@example.invalid')).n, 4);
    await s.tentativasLoginLimpar(WA, 'ana@example.invalid');
    assert.equal(await s.tentativasLoginObter(WA, 'ana@example.invalid'), null);
  });

  test(`isolamento: o workspace B não lê nem altera o acesso do A (${modo})`, async (t) => {
    const s = await criar(modo, t);
    const m = await s.membroCriar(WA, novo({ ...cred }));
    await s.tokenSenhaCriar(WA, { membroId: m.id, tipo: 'convite', tokenHash: 'h-a', expiraEm: mais(3600e3) });
    await s.acessoSessaoCriar(WA, { tokenHash: 's-a', membroId: m.id, email: 'ana@example.invalid', papel: 'equipe', criadaEm: AGORA, expiraEm: mais(3600e3) });
    await s.tentativasLoginRegistrar(WA, 'ana@example.invalid', { n: 2, ate: Date.parse(mais(1000)) });
    assert.equal(await s.membroObter(WB, m.id), null);
    assert.equal(await s.membroPorEmail(WB, 'ana@example.invalid'), null);
    assert.deepEqual(await s.membroListar(WB), []);
    assert.equal(await s.tentativasLoginObter(WB, 'ana@example.invalid'), null);
    assert.equal(await s.membroAtualizar(WB, m.id, { nome: 'invadido', ativo: false }), null);
    assert.equal(await s.membroNomeDefinir(WB, m.id, 'invadido'), null);
    assert.equal(await s.membroSenhaDefinir(WB, m.id, { ...cred, senhaHash: 'c'.repeat(64) }), false);
    assert.deepEqual(await s.membroEmpresasDefinir(WB, m.id, [B1]), { erro: 'nao_encontrado' });
    await s.membroLoginMarcar(WB, m.id, AGORA);
    assert.equal(await s.membroRemover(WB, m.id), false);
    await s.tokensSenhaInvalidar(WB, m.id);
    await s.acessoSessoesRemoverDoMembro(WB, m.id);
    const depois = await s.membroObter(WA, m.id);
    assert.deepEqual([depois.nome, depois.ativo, depois.senhaHash, depois.ultimoLogin, depois.empresas], ['Ana', true, cred.senhaHash, null, [A1]]);
    assert.ok(await s.acessoSessaoPorHash('s-a'));
    assert.deepEqual(await s.tokenSenhaConsumir('h-a', AGORA), { workspaceId: WA, membroId: m.id, tipo: 'convite' }, 'o token continua do A');
    const b = await s.membroCriar(WB, novo({ ...cred, senhaHash: 'd'.repeat(64), empresas: [B1] }));
    assert.notEqual(b.id, m.id);
    assert.equal((await s.membroPorEmail(WA, 'ana@example.invalid')).senhaHash, cred.senhaHash);
    assert.deepEqual((await s.acessoSessaoPorHash('s-a')).empresas, [A1], 'a sessão do A não enxerga empresas do B');
    // excluir uma empresa do B não toca no A; remover o workspace A (vazio de empresas) leva o acesso dele
    await s.empresaExcluir(B1, { empresaId: B1, entidade: 'empresa', entidadeId: B1, acao: 'excluida' });
    assert.equal((await s.membroListar(WA)).length, 1);
    assert.deepEqual(await s.membroObter(WB, b.id).then((x) => x.empresas), []);
    for (const e of [A1, A2, A3]) await s.empresaExcluir(e, { empresaId: e, entidade: 'empresa', entidadeId: e, acao: 'excluida' });
    assert.deepEqual(await s.workspaceRemover(WA), { ok: true });
    assert.equal(await s.acessoSessaoPorHash('s-a'), null);
    assert.deepEqual(await s.membroListar(WA), []);
    assert.equal(await s.tentativasLoginObter(WA, 'ana@example.invalid'), null);
    assert.ok(await s.membroObter(WB, b.id), 'o B segue intacto');
  });

  test(`e-mails ADM: só no banco, idempotente e sem diferenciar caixa (${modo})`, async (t) => {
    const s = await criar(modo, t);
    assert.equal(await s.admEmailExiste('root@example.invalid'), false);
    await s.admEmailAdicionar(' Root@Example.Invalid ');
    await s.admEmailAdicionar('root@example.invalid');
    assert.equal(await s.admEmailExiste('ROOT@example.invalid'), true);
    assert.equal(await s.admEmailExiste('outro@example.invalid'), false);
    const m = await s.membroCriar(WA, { email: 'root@example.invalid', nome: 'Root', papel: 'adm' });
    assert.deepEqual([m.papel, m.temSenha, m.empresas], ['adm', false, []]);
  });

  test(`histórico guarda o autor do momento (usuarioEmail e usuarioNome) (${modo})`, async (t) => {
    const s = await criar(modo, t);
    const com = await s.historicoAcrescentar({ empresaId: A1, entidade: 'reserva', entidadeId: 'R1', acao: 'criada', usuarioEmail: 'ana@example.invalid', usuarioNome: 'Ana' });
    const sem = await s.historicoAcrescentar({ empresaId: A1, entidade: 'reserva', entidadeId: 'R2', acao: 'criada' });
    assert.deepEqual([com.usuarioEmail, com.usuarioNome], ['ana@example.invalid', 'Ana']);
    assert.equal('usuarioEmail' in sem, false);
    const lido = await s.historicoObter(A1, com.seq);
    assert.deepEqual([lido.usuarioEmail, lido.usuarioNome], ['ana@example.invalid', 'Ana']);
    const lista = await s.historicoListar(A1);
    assert.deepEqual(lista.map((e) => e.entidadeId), ['R2', 'R1']);
    assert.deepEqual([lista[1].usuarioEmail, lista[1].usuarioNome], ['ana@example.invalid', 'Ana']);
    assert.equal('usuarioEmail' in lista[0], false);
    assert.deepEqual(await s.historicoListar(B1), []);
  });

  test(`vínculo antigo com o NicoChat vira workspace (${modo})`, async (t) => {
    const s = await criar(modo, t);
    assert.equal(await s.workspaceIdPorNicochat('119255'), null);
    assert.equal(await s.workspaceIdPorNicochat(null), null);
    assert.deepEqual(await s.empresaNicochatDefinir(L, 119255), { ok: true });
    assert.equal(await s.workspaceIdPorNicochat('119255'), '119255', 'o id do NicoChat é o id do workspace');
    assert.equal(await s.workspaceIdPorNicochat(119255), '119255');
    assert.deepEqual(await s.workspaceObter('119255'), { id: '119255', nome: '119255' });
    assert.equal(await s.empresaNicochatObter(L), '119255');
    assert.equal(await s.empresaNicochatObter('inexistente'), null);
    assert.equal((await s.empresaObter(L)).workspaceId, '119255');
    assert.deepEqual(await s.empresaNicochatDefinir(A1, '119255'), { ok: true }, 'várias empresas no mesmo workspace');
    assert.deepEqual((await s.empresaListarDoWorkspace('119255')).map((e) => e.id), [A1, L]);
    assert.deepEqual(await s.empresaNicochatDefinir('nao_existe', '1'), { erro: 'nao_encontrado' });
    await s.empresaCriar({ id: 'empresa_c', nome: 'C', agente: {}, ambientes: [], nicochatWorkspaceId: '555' });
    assert.equal(await s.workspaceIdPorNicochat('555'), '555');
    assert.equal((await s.empresaObter('empresa_c')).workspaceId, '555');
    assert.deepEqual(await s.empresaNicochatDefinir(L, null), { ok: true });
    assert.equal((await s.empresaObter(L)).workspaceId, null);
    assert.equal(await s.empresaNicochatObter(L), null);
    assert.equal(await s.workspaceIdPorNicochat('119255'), '119255', 'o workspace continua existindo');
  });
}
