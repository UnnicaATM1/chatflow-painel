// Contrato F (docs/contrato-acesso.md): membros, convites, sessões de acesso, tentativas de login, e-mails ADM e vínculo
// com o NicoChat. Este arquivo tem os ajudantes puros (usados pelos 4 repositórios) e a implementação em SQL que SQLite
// e D1 compartilham (mesmo dialeto, mesmas tabelas de db/migrations/0007_acesso.sql). Nada aqui registra senha ou token:
// só recebe e devolve hashes. Toda consulta é filtrada por empresa.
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

export const membroPublico = (m) => m && { id: m.id, email: m.email, nome: m.nome, papel: m.papel, ativo: Boolean(m.ativo), temSenha: m.senhaHash != null };
export const membroCompleto = (m) => m && { ...membroPublico(m), senhaHash: m.senhaHash, salt: m.salt, iteracoes: m.iteracoes, ultimoLogin: m.ultimoLogin ?? null };

// SQLite e D1: `obter(sql, ...p)` -> linha | null, `listar(sql, ...p)` -> linhas, `gravar(sql, ...p)` -> nº de linhas
// alteradas. Podem ser síncronas (SQLite) ou assíncronas (D1).
export function operacoesAcessoSql({ obter, listar, gravar, p }) {
  const agoraIso = () => new Date(p.agora()).toISOString();
  const COLUNAS = `id, email, nome, papel, ativo, senha_hash AS senhaHash, salt, iteracoes, ultimo_login AS ultimoLogin`;
  const lerMembro = async (empresa, id) => membroCompleto(await obter(`SELECT ${COLUNAS} FROM membros WHERE empresa_id = ? AND id = ?`, empresa, id));

  return {
    // ---- vínculo com o NicoChat
    async workspaceIdPorNicochat(nicochatId) {
      const valor = nicochatDe(nicochatId);
      if (valor === null) return null;
      return (await obter('SELECT id FROM empresas WHERE nicochat_workspace_id = ?', valor))?.id ?? null;
    },
    async empresaNicochatObter(empresa) {
      return (await obter('SELECT nicochat_workspace_id AS v FROM empresas WHERE id = ?', empresa))?.v ?? null;
    },
    async empresaNicochatDefinir(empresa, nicochatId) {
      const valor = nicochatDe(nicochatId);
      if (valor !== null && await obter('SELECT 1 AS um FROM empresas WHERE nicochat_workspace_id = ? AND id <> ?', valor, empresa)) return { erro: 'nicochat_em_uso' };
      return (await gravar('UPDATE empresas SET nicochat_workspace_id = ? WHERE id = ?', valor, empresa)) ? { ok: true } : { erro: 'nao_encontrado' };
    },

    // ---- membros
    async membroCriar(empresa, { id, email, nome, papel, senhaHash, salt, iteracoes }) {
      const cred = credencialDeAcesso({ senhaHash, salt, iteracoes });
      const novoId = id ?? p.uuid();
      const n = await gravar(`INSERT INTO membros (id, empresa_id, email, nome, papel, senha_hash, salt, iteracoes, criado_em)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (empresa_id, email) DO NOTHING`,
      novoId, empresa, emailDeAcesso(email), nome, papelDeAcesso(papel), cred.senhaHash, cred.salt, cred.iteracoes, agoraIso());
      return n ? membroPublico(await lerMembro(empresa, novoId)) : { erro: 'email_duplicado' };
    },
    async membroPorEmail(empresa, email) {
      return membroCompleto(await obter(`SELECT ${COLUNAS} FROM membros WHERE empresa_id = ? AND email = ?`, empresa, emailDeAcesso(email)));
    },
    membroObter: lerMembro,
    async membroListar(empresa) {
      return (await listar(`SELECT ${COLUNAS} FROM membros WHERE empresa_id = ? ORDER BY criado_em, rowid`, empresa)).map(membroPublico);
    },
    async membroAtualizar(empresa, id, { nome, papel, ativo } = {}) {
      if (!(await obter('SELECT 1 AS um FROM membros WHERE empresa_id = ? AND id = ?', empresa, id))) return null;
      if (nome !== undefined) await gravar('UPDATE membros SET nome = ? WHERE empresa_id = ? AND id = ?', nome, empresa, id);
      if (papel !== undefined) await gravar('UPDATE membros SET papel = ? WHERE empresa_id = ? AND id = ?', papelDeAcesso(papel), empresa, id);
      if (ativo !== undefined) await gravar('UPDATE membros SET ativo = ? WHERE empresa_id = ? AND id = ?', ativo ? 1 : 0, empresa, id);
      return membroPublico(await lerMembro(empresa, id));
    },
    // Com `nome`, senha e nome são gravados no mesmo UPDATE.
    async membroSenhaDefinir(empresa, id, { nome, ...cred } = {}) {
      const c = credencialDeAcesso(cred);
      if (c.senhaHash === null) throw new Error('credencial vazia');
      return (await gravar(`UPDATE membros SET senha_hash = ?, salt = ?, iteracoes = ?, nome = COALESCE(?, nome) WHERE empresa_id = ? AND id = ?`,
        c.senhaHash, c.salt, c.iteracoes, nome ?? null, empresa, id)) > 0;
    },
    async membroNomeDefinir(empresa, id, nome) {
      if (!(await gravar('UPDATE membros SET nome = ? WHERE empresa_id = ? AND id = ?', nome, empresa, id))) return null;
      return membroPublico(await lerMembro(empresa, id));
    },
    async membroLoginMarcar(empresa, id, iso) { await gravar('UPDATE membros SET ultimo_login = ? WHERE empresa_id = ? AND id = ?', iso, empresa, id); },
    // As sessões e os tokens do membro saem junto (ON DELETE CASCADE).
    async membroRemover(empresa, id) { return (await gravar('DELETE FROM membros WHERE empresa_id = ? AND id = ?', empresa, id)) > 0; },

    // ---- e-mails ADM
    async admEmailExiste(email) { return Boolean(await obter('SELECT 1 AS um FROM adm_emails WHERE email = ?', emailDeAcesso(email))); },
    async admEmailAdicionar(email) { await gravar('INSERT INTO adm_emails (email) VALUES (?) ON CONFLICT DO NOTHING', emailDeAcesso(email)); },

    // ---- tokens de convite e redefinição
    async tokenSenhaCriar(empresa, { id, membroId, tipo, tokenHash, expiraEm }) {
      await gravar('INSERT INTO tokens_senha (id, empresa_id, membro_id, tipo, token_hash, criado_em, expira_em) VALUES (?, ?, ?, ?, ?, ?, ?)',
        id ?? p.uuid(), empresa, membroId, tipo, tokenHash, agoraIso(), expiraEm);
    },
    async tokensSenhaInvalidar(empresa, membroId) {
      await gravar('DELETE FROM tokens_senha WHERE empresa_id = ? AND membro_id = ? AND usado_em IS NULL', empresa, membroId);
    },
    // Atômico, também no D1: um único UPDATE ... WHERE usado_em IS NULL AND expira_em > agora decide quem consome (o banco
    // serializa as escritas). Só vence quem alterou exatamente uma linha; as outras chamadas veem usado_em preenchido.
    async tokenSenhaConsumir(tokenHash, agoraIsoTexto) {
      const alteradas = await listar(`UPDATE tokens_senha SET usado_em = ? WHERE token_hash = ? AND usado_em IS NULL AND expira_em > ?
        RETURNING empresa_id AS workspaceId, membro_id AS membroId, tipo`, agoraIsoTexto, tokenHash, agoraIsoTexto);
      if (alteradas.length !== 1) return null;
      return { workspaceId: alteradas[0].workspaceId, membroId: alteradas[0].membroId, tipo: alteradas[0].tipo };
    },

    // ---- sessões de acesso
    async acessoSessaoCriar(empresa, { tokenHash, membroId = null, email, papel, criadaEm, expiraEm }) {
      await gravar(`INSERT INTO sessoes_acesso (token_hash, empresa_id, membro_id, email, papel, criada_em, expira_em)
        VALUES (?, ?, ?, ?, ?, ?, ?)`, tokenHash, empresa, membroId, emailDeAcesso(email), papelDeAcesso(papel), criadaEm, expiraEm);
    },
    // Sessão expirada já volta null. `nome`: nome de tratamento do membro, ou o e-mail se a sessão não tem membro.
    async acessoSessaoPorHash(tokenHash) {
      const l = await obter(`SELECT s.empresa_id AS workspaceId, s.membro_id AS membroId, s.email AS email, COALESCE(m.nome, s.email) AS nome,
        s.papel AS papel, s.criada_em AS criadaEm, s.expira_em AS expiraEm, s.reautenticado_em AS reautenticadoEm
        FROM sessoes_acesso s LEFT JOIN membros m ON m.empresa_id = s.empresa_id AND m.id = s.membro_id
        WHERE s.token_hash = ? AND s.expira_em > ?`, tokenHash, agoraIso());
      return l ? { workspaceId: l.workspaceId, membroId: l.membroId, email: l.email, nome: l.nome, papel: l.papel, criadaEm: l.criadaEm,
        expiraEm: l.expiraEm, reautenticadoEm: l.reautenticadoEm } : null;
    },
    async acessoSessaoReautenticar(tokenHash, iso) { await gravar('UPDATE sessoes_acesso SET reautenticado_em = ? WHERE token_hash = ?', iso, tokenHash); },
    async acessoSessaoRemover(tokenHash) { await gravar('DELETE FROM sessoes_acesso WHERE token_hash = ?', tokenHash); },
    async acessoSessoesRemoverDoMembro(empresa, membroId, exceto = null) {
      await gravar('DELETE FROM sessoes_acesso WHERE empresa_id = ? AND membro_id = ? AND token_hash IS NOT ?', empresa, membroId, exceto);
    },
    async acessoSessoesExpiradasRemover(agoraIsoTexto) { await gravar('DELETE FROM sessoes_acesso WHERE expira_em <= ?', agoraIsoTexto); },

    // ---- tentativas de login (a regra de bloqueio fica na rota)
    async tentativasLoginObter(empresa, email) {
      const l = await obter('SELECT n, ate FROM tentativas_login WHERE empresa_id = ? AND email = ?', empresa, emailDeAcesso(email));
      return l ? { n: l.n, ate: l.ate } : null;
    },
    async tentativasLoginRegistrar(empresa, email, { n, ate }) {
      await gravar(`INSERT INTO tentativas_login (empresa_id, email, n, ate) VALUES (?, ?, ?, ?)
        ON CONFLICT (empresa_id, email) DO UPDATE SET n = excluded.n, ate = excluded.ate`, empresa, emailDeAcesso(email), n, ate);
    },
    async tentativasLoginLimpar(empresa, email) { await gravar('DELETE FROM tentativas_login WHERE empresa_id = ? AND email = ?', empresa, emailDeAcesso(email)); },
  };
}
