// Contrato F, versão 2 (docs/contrato-acesso.md): workspaces com várias empresas, membros (com as empresas que cada um vê),
// convites, sessões de acesso, tentativas de login e e-mails ADM, tudo POR WORKSPACE. Este arquivo tem os ajudantes puros (usados pelos 4 repositórios) e a implementação em SQL que SQLite
// e D1 compartilham (mesmo dialeto, mesmas tabelas de db/migrations/0007 e 0008). Nada aqui registra senha ou token:
// só recebe e devolve hashes. Toda consulta é filtrada por workspace (ou empresa).
import { PAPEIS_USUARIO, normalizarPapel } from './usuarios.js';

export function papelDeAcesso(papel) {
  const normalizado = normalizarPapel(papel);
  if (!PAPEIS_USUARIO.includes(normalizado)) throw new Error('papel inválido (use adm, gestor ou equipe)');
  return normalizado;
}
export const emailDeAcesso = (email) => String(email ?? '').trim().toLowerCase();
export const nicochatDe = (id) => (id === null || id === undefined || id === '' ? null : String(id));

// { senhaHash, salt, iteracoes } todos ou nenhum. Devolve os três (nulos no convidado).
export function credencialDeAcesso({ senhaHash = null, salt = null, iteracoes = null } = {}) {
  const dados = [senhaHash, salt, iteracoes];
  if (dados.some((v) => v === null) && dados.some((v) => v !== null)) throw new Error('credencial incompleta (senhaHash, salt e iteracoes juntos)');
  return { senhaHash, salt, iteracoes };
}

// `empresas` = ids permitidas; o adm vê todas as do workspace e por isso fica com a lista vazia.
export const membroPublico = (m) => m && { id: m.id, email: m.email, nome: m.nome, papel: m.papel, ativo: Boolean(m.ativo), temSenha: m.senhaHash != null,
  empresas: m.papel === 'adm' ? [] : [...(m.empresas ?? [])] };
export const membroCompleto = (m) => m && { ...membroPublico(m), senhaHash: m.senhaHash, salt: m.salt, iteracoes: m.iteracoes, ultimoLogin: m.ultimoLogin ?? null };
export const idDeWorkspace = (id) => (id === null || id === undefined || id === '' ? null : String(id));
export const listaDeIds = (ids) => [...new Set((ids ?? []).map(String))];

// Contrato E em SQLite e D1. Só os dados públicos, sem ler a credencial.
export async function sessaoComUsuarioSql(listar, hash) {
  const linhas = await listar(`SELECT s.usuario_id AS usuarioId, s.criada_em AS criadaEm, s.expira_em AS expiraEm,
    s.reautenticado_em AS reautenticadoEm, u.nome, u.email, u.papel, u.ativo, u.criado_em AS criadoEm,
    u.ultimo_login AS ultimoLogin, ue.empresa_id AS empresa
    FROM sessoes s JOIN usuarios u ON u.id = s.usuario_id
    LEFT JOIN usuario_empresas ue ON ue.usuario_id = u.id
    WHERE s.token_hash = ? ORDER BY ue.empresa_id`, hash);
  if (!linhas.length) return null;
  const { usuarioId, criadaEm, expiraEm, reautenticadoEm, nome, email, papel, ativo, criadoEm, ultimoLogin } = linhas[0];
  return { sessao: { usuarioId, criadaEm, expiraEm, reautenticadoEm },
    usuario: { id: usuarioId, nome, email, papel: normalizarPapel(papel), ativo: Boolean(ativo), criadoEm, ultimoLogin,
      empresas: linhas.filter((l) => l.empresa != null).map((l) => l.empresa) } };
}

// SQLite e D1: `obter(sql, ...p)` -> linha | null, `listar(sql, ...p)` -> linhas, `gravar(sql, ...p)` -> nº de linhas
// alteradas. Podem ser síncronas (SQLite) ou assíncronas (D1).
export function operacoesAcessoSql({ obter, listar, gravar, p }) {
  const agoraIso = () => new Date(p.agora()).toISOString();
  const COLUNAS = `id, email, nome, papel, ativo, senha_hash AS senhaHash, salt, iteracoes, ultimo_login AS ultimoLogin`;

  const empresasDoMembro = async (workspace, id) => (await listar(`SELECT me.empresa_id AS id FROM membro_empresas me
    JOIN empresas e ON e.id = me.empresa_id WHERE me.workspace_id = ? AND me.membro_id = ? ORDER BY e.rowid`, workspace, id)).map((l) => l.id);
  async function acessoSessaoComMembro(tokenHash) {
    const linhas = await listar(`SELECT s.workspace_id, s.membro_id, s.email, s.papel, s.criada_em, s.expira_em,
      s.reautenticado_em, m.id AS membro, m.nome, m.ativo, e.id AS empresa
      FROM sessoes_acesso s LEFT JOIN membros m ON m.workspace_id = s.workspace_id AND m.id = s.membro_id
      LEFT JOIN empresas e ON e.workspace_id = s.workspace_id AND (s.papel = 'adm' OR EXISTS (
        SELECT 1 FROM membro_empresas me WHERE me.workspace_id = s.workspace_id AND me.membro_id = m.id AND me.empresa_id = e.id))
      WHERE s.token_hash = ? AND s.expira_em > ? ORDER BY e.rowid`, tokenHash, agoraIso());
    const l = linhas[0];
    if (!l) return null;
    const empresas = linhas.filter((r) => r.empresa != null).map((r) => r.empresa);
    const sessao = { workspaceId: l.workspace_id, membroId: l.membro_id, email: l.email, nome: l.nome ?? l.email,
      papel: l.papel, empresas, criadaEm: l.criada_em, expiraEm: l.expira_em, reautenticadoEm: l.reautenticado_em };
    return { sessao, membro: l.membro == null ? null : { id: l.membro, nome: l.nome, ativo: Boolean(l.ativo) } };
  }
  const lerMembro = async (workspace, id) => {
    const l = await obter(`SELECT ${COLUNAS} FROM membros WHERE workspace_id = ? AND id = ?`, workspace, id);
    return l && membroCompleto({ ...l, empresas: await empresasDoMembro(workspace, id) });
  };
  const foraDoWorkspace = async (workspace, ids) => {
    for (const empresa of ids) if (!(await obter('SELECT 1 AS um FROM empresas WHERE id = ? AND workspace_id = ?', empresa, workspace))) return true;
    return false;
  };
  const gravarEmpresas = async (workspace, id, ids) => {
    await gravar('DELETE FROM membro_empresas WHERE workspace_id = ? AND membro_id = ?', workspace, id);
    for (const empresa of ids) await gravar('INSERT INTO membro_empresas (workspace_id, membro_id, empresa_id) VALUES (?, ?, ?) ON CONFLICT DO NOTHING', workspace, id, empresa);
  };

  // Mover a empresa de workspace apaga as permissões dela (a FK composta exige o mesmo workspace).
  const definirWorkspace = async (empresa, workspaceId) => {
    const atual = await obter('SELECT workspace_id AS ws FROM empresas WHERE id = ?', empresa);
    if (!atual) return { erro: 'nao_encontrado' };
    const novo = idDeWorkspace(workspaceId);
    if (novo !== null && !(await obter('SELECT 1 AS um FROM workspaces WHERE id = ?', novo))) return { erro: 'workspace_inexistente' };
    if ((atual.ws ?? null) !== novo) {
      await gravar('DELETE FROM membro_empresas WHERE empresa_id = ?', empresa);
      await gravar('UPDATE empresas SET workspace_id = ? WHERE id = ?', novo, empresa);
    }
    return { ok: true };
  };

  return {
    // ---- workspaces
    async workspaceCriar({ id, nome }) {
      const chave = idDeWorkspace(id);
      if (chave === null || !String(nome ?? '').trim()) throw new Error('workspace precisa de id e nome');
      const n = await gravar('INSERT INTO workspaces (id, nome) VALUES (?, ?) ON CONFLICT (id) DO NOTHING', chave, String(nome));
      return n ? { id: chave, nome: String(nome) } : { erro: 'workspace_existente' };
    },
    async workspaceObter(id) {
      const l = await obter('SELECT id, nome FROM workspaces WHERE id = ?', idDeWorkspace(id));
      return l ? { id: l.id, nome: l.nome } : null;
    },
    async workspaceListar() { return (await listar('SELECT id, nome FROM workspaces ORDER BY rowid')).map((l) => ({ id: l.id, nome: l.nome })); },
    async workspaceRenomear(id, nome) {
      if (!(await gravar('UPDATE workspaces SET nome = ? WHERE id = ?', String(nome), idDeWorkspace(id)))) return null;
      return { id: idDeWorkspace(id), nome: String(nome) };
    },
    // Só workspace sem empresas. Membros, tokens, sessões e tentativas saem junto (ON DELETE CASCADE).
    async workspaceRemover(id) {
      const chave = idDeWorkspace(id);
      if (await obter('SELECT 1 AS um FROM empresas WHERE workspace_id = ?', chave)) return { erro: 'workspace_com_empresas' };
      await gravar('DELETE FROM workspaces WHERE id = ?', chave);
      return { ok: true };
    },
    empresaWorkspaceDefinir: definirWorkspace,
    // Compatibilidade com o vínculo antigo (empresa = workspace do NicoChat): o id vira workspace (nome = id) e a empresa entra nele.
    async workspaceIdPorNicochat(nicochatId) {
      const valor = idDeWorkspace(nicochatId);
      return valor === null ? null : (await obter('SELECT id FROM workspaces WHERE id = ?', valor))?.id ?? null;
    },
    async empresaNicochatObter(empresa) {
      return (await obter('SELECT workspace_id AS v FROM empresas WHERE id = ?', empresa))?.v ?? null; // o workspaceId da empresa
    },
    async empresaNicochatDefinir(empresa, nicochatId) {
      if (!(await obter('SELECT 1 AS um FROM empresas WHERE id = ?', empresa))) return { erro: 'nao_encontrado' };
      const valor = idDeWorkspace(nicochatId);
      if (valor !== null) await gravar('INSERT INTO workspaces (id, nome) VALUES (?, ?) ON CONFLICT (id) DO NOTHING', valor, valor);
      await definirWorkspace(empresa, valor);
      await gravar('UPDATE empresas SET nicochat_workspace_id = ? WHERE id = ?', valor, empresa);
      return { ok: true };
    },

    // ---- membros (por workspace)
    async membroCriar(workspace, { id, email, nome, papel, empresas = [], senhaHash, salt, iteracoes }) {
      const cred = credencialDeAcesso({ senhaHash, salt, iteracoes });
      const papelFinal = papelDeAcesso(papel);
      const ids = listaDeIds(empresas);
      if (!(await obter('SELECT 1 AS um FROM workspaces WHERE id = ?', workspace))) throw new Error('workspace inexistente');
      if (await foraDoWorkspace(workspace, ids)) return { erro: 'empresa_fora_do_workspace' };
      const novoId = id ?? p.uuid();
      const n = await gravar(`INSERT INTO membros (id, workspace_id, email, nome, papel, senha_hash, salt, iteracoes, criado_em)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (workspace_id, email) DO NOTHING`,
      novoId, workspace, emailDeAcesso(email), nome, papelFinal, cred.senhaHash, cred.salt, cred.iteracoes, agoraIso());
      if (!n) return { erro: 'email_duplicado' };
      if (papelFinal !== 'adm') await gravarEmpresas(workspace, novoId, ids);
      return membroPublico(await lerMembro(workspace, novoId));
    },
    async membroPorEmail(workspace, email) {
      const l = await obter(`SELECT id FROM membros WHERE workspace_id = ? AND email = ?`, workspace, emailDeAcesso(email));
      return l ? lerMembro(workspace, l.id) : null;
    },
    membroObter: lerMembro,
    async membroListar(workspace) {
      const permissoes = new Map();
      for (const l of await listar(`SELECT me.membro_id AS m, me.empresa_id AS e FROM membro_empresas me JOIN empresas e ON e.id = me.empresa_id
        WHERE me.workspace_id = ? ORDER BY e.rowid`, workspace)) permissoes.set(l.m, [...(permissoes.get(l.m) ?? []), l.e]);
      return (await listar(`SELECT ${COLUNAS} FROM membros WHERE workspace_id = ? ORDER BY criado_em, rowid`, workspace))
        .map((l) => membroPublico({ ...l, empresas: permissoes.get(l.id) ?? [] }));
    },
    async membroAtualizar(workspace, id, { nome, papel, ativo, empresas } = {}) {
      if (!(await obter('SELECT 1 AS um FROM membros WHERE workspace_id = ? AND id = ?', workspace, id))) return null;
      const ids = empresas === undefined ? null : listaDeIds(empresas);
      if (ids && await foraDoWorkspace(workspace, ids)) return { erro: 'empresa_fora_do_workspace' };
      const papelFinal = papel === undefined ? undefined : papelDeAcesso(papel);
      if (nome !== undefined) await gravar('UPDATE membros SET nome = ? WHERE workspace_id = ? AND id = ?', nome, workspace, id);
      if (papelFinal !== undefined) await gravar('UPDATE membros SET papel = ? WHERE workspace_id = ? AND id = ?', papelFinal, workspace, id);
      if (ativo !== undefined) await gravar('UPDATE membros SET ativo = ? WHERE workspace_id = ? AND id = ?', ativo ? 1 : 0, workspace, id);
      if (papelFinal === 'adm') await gravarEmpresas(workspace, id, []);
      else if (ids) await gravarEmpresas(workspace, id, ids);
      return membroPublico(await lerMembro(workspace, id));
    },
    async membroEmpresasDefinir(workspace, id, empresaIds) {
      const m = await obter('SELECT papel FROM membros WHERE workspace_id = ? AND id = ?', workspace, id);
      if (!m) return { erro: 'nao_encontrado' };
      const ids = listaDeIds(empresaIds);
      if (await foraDoWorkspace(workspace, ids)) return { erro: 'empresa_fora_do_workspace' };
      await gravarEmpresas(workspace, id, m.papel === 'adm' ? [] : ids);
      return { ok: true };
    },
    // Com `nome`, senha e nome são gravados no mesmo UPDATE.
    async membroSenhaDefinir(workspace, id, { nome, ...cred } = {}) {
      const c = credencialDeAcesso(cred);
      if (c.senhaHash === null) throw new Error('credencial vazia');
      return (await gravar(`UPDATE membros SET senha_hash = ?, salt = ?, iteracoes = ?, nome = COALESCE(?, nome) WHERE workspace_id = ? AND id = ?`,
        c.senhaHash, c.salt, c.iteracoes, nome ?? null, workspace, id)) > 0;
    },
    async membroNomeDefinir(workspace, id, nome) {
      if (!(await gravar('UPDATE membros SET nome = ? WHERE workspace_id = ? AND id = ?', nome, workspace, id))) return null;
      return membroPublico(await lerMembro(workspace, id));
    },
    async membroLoginMarcar(workspace, id, iso) { await gravar('UPDATE membros SET ultimo_login = ? WHERE workspace_id = ? AND id = ?', iso, workspace, id); },
    // As sessões, os tokens e as permissões do membro saem junto (ON DELETE CASCADE).
    async membroRemover(workspace, id) { return (await gravar('DELETE FROM membros WHERE workspace_id = ? AND id = ?', workspace, id)) > 0; },

    // ---- e-mails ADM
    async admEmailExiste(email) { return Boolean(await obter('SELECT 1 AS um FROM adm_emails WHERE email = ?', emailDeAcesso(email))); },
    async admEmailAdicionar(email) { await gravar('INSERT INTO adm_emails (email) VALUES (?) ON CONFLICT DO NOTHING', emailDeAcesso(email)); },

    // ---- tokens de convite e redefinição
    async tokenSenhaCriar(workspace, { id, membroId, tipo, tokenHash, expiraEm }) {
      await gravar('INSERT INTO tokens_senha (id, workspace_id, membro_id, tipo, token_hash, criado_em, expira_em) VALUES (?, ?, ?, ?, ?, ?, ?)',
        id ?? p.uuid(), workspace, membroId, tipo, tokenHash, agoraIso(), expiraEm);
    },
    async tokensSenhaInvalidar(workspace, membroId) {
      await gravar('DELETE FROM tokens_senha WHERE workspace_id = ? AND membro_id = ? AND usado_em IS NULL', workspace, membroId);
    },
    // Atômico, também no D1: um único UPDATE ... WHERE usado_em IS NULL AND expira_em > agora decide quem consome (o banco
    // serializa as escritas). Só vence quem alterou exatamente uma linha; as outras chamadas veem usado_em preenchido.
    async tokenSenhaConsumir(tokenHash, agoraIsoTexto) {
      const alteradas = await listar(`UPDATE tokens_senha SET usado_em = ? WHERE token_hash = ? AND usado_em IS NULL AND expira_em > ?
        RETURNING workspace_id AS workspaceId, membro_id AS membroId, tipo`, agoraIsoTexto, tokenHash, agoraIsoTexto);
      if (alteradas.length !== 1) return null;
      return { workspaceId: alteradas[0].workspaceId, membroId: alteradas[0].membroId, tipo: alteradas[0].tipo };
    },

    // ---- sessões de acesso
    async acessoSessaoCriar(workspace, { tokenHash, membroId = null, email, papel, criadaEm, expiraEm }) {
      await gravar(`INSERT INTO sessoes_acesso (token_hash, workspace_id, membro_id, email, papel, criada_em, expira_em)
        VALUES (?, ?, ?, ?, ?, ?, ?)`, tokenHash, workspace, membroId, emailDeAcesso(email), papelDeAcesso(papel), criadaEm, expiraEm);
    },
    // Sessão expirada já volta null. `nome`: nome de tratamento do membro, ou o e-mail se a sessão não tem membro.
    // `empresas`: resolvidas agora (adm: todas do workspace; gestor e equipe: as listadas que ainda existem nele).
    acessoSessaoComMembro,
    async acessoSessaoPorHash(hash) { return (await acessoSessaoComMembro(hash))?.sessao ?? null; },
    async acessoSessaoReautenticar(tokenHash, iso) { await gravar('UPDATE sessoes_acesso SET reautenticado_em = ? WHERE token_hash = ?', iso, tokenHash); },
    async acessoSessaoRemover(tokenHash) { await gravar('DELETE FROM sessoes_acesso WHERE token_hash = ?', tokenHash); },
    async acessoSessoesRemoverDoMembro(workspace, membroId, exceto = null) {
      await gravar('DELETE FROM sessoes_acesso WHERE workspace_id = ? AND membro_id = ? AND token_hash IS NOT ?', workspace, membroId, exceto);
    },
    async acessoSessoesExpiradasRemover(agoraIsoTexto) { await gravar('DELETE FROM sessoes_acesso WHERE expira_em <= ?', agoraIsoTexto); },

    // ---- tentativas de login (a regra de bloqueio fica na rota)
    async tentativasLoginObter(workspace, email) {
      const l = await obter('SELECT n, ate FROM tentativas_login WHERE workspace_id = ? AND email = ?', workspace, emailDeAcesso(email));
      return l ? { n: l.n, ate: l.ate } : null;
    },
    async tentativasLoginRegistrar(workspace, email, { n, ate }) {
      await gravar(`INSERT INTO tentativas_login (workspace_id, email, n, ate) VALUES (?, ?, ?, ?)
        ON CONFLICT (workspace_id, email) DO UPDATE SET n = excluded.n, ate = excluded.ate`, workspace, emailDeAcesso(email), n, ate);
    },
    async tentativasLoginLimpar(workspace, email) { await gravar('DELETE FROM tentativas_login WHERE workspace_id = ? AND email = ?', workspace, emailDeAcesso(email)); },
  };
}
