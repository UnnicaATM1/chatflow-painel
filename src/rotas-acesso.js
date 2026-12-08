// Acesso pelo iFrame do NicoChat: login por workspace e e-mail, senha por workspace (TASK-007, contrato em docs/contrato-acesso.md).
//
// Públicas (sem autenticação prévia): POST /api/acesso/contexto, /entrar, /definir-senha e /esqueci.
// Autenticadas: PATCH /api/acesso/nome (nome de tratamento do próprio membro) e a gestão de membros
// (GET/POST /empresas/:id/membros, PATCH/DELETE /empresas/:id/membros/:mid).
//
// Regras que valem em tudo daqui:
//  - sem_acesso é uma resposta só: workspace inexistente, e-mail não cadastrado e membro inativo são indistinguíveis;
//  - nenhum token, senha ou e-mail vai para log; do token só o hash é guardado;
//  - o e-mail só é entregue ao Mailer (src/mailer.js), que por padrão não envia nada.
import { conferirSenha, criarCredencial, normalizarEmail, emailValido, validarSenhaNova, PAPEIS_USUARIO, normalizarPapel } from './usuarios.js';
import { registrar } from './historico.js';

export const SESSAO_ACESSO_MS = 12 * 60 * 60 * 1000;
export const CONVITE_MS = 72 * 60 * 60 * 1000;
export const REDEFINICAO_MS = 60 * 60 * 1000;
export const TENTATIVAS_MAX = 5;
export const BLOQUEIO_MS = 15 * 60 * 1000;
export const PREFIXO_SESSAO_ACESSO = 'a1_';
export const COOKIE_ACESSO = 'k1_acesso';

const SEM_ACESSO = Object.freeze({ estado: 'sem_acesso', nome: null });
const LINK_INVALIDO = 'link inválido ou expirado';

const textoCurto = (v, max) => (typeof v === 'string' && v.length <= max ? v.trim() : '');
const iso = (ms) => new Date(ms).toISOString();

export function cookieDeSessao(token, maxAgeS) {
  return `${COOKIE_ACESSO}=${token}; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=${maxAgeS}`;
}

// Uma entrada do corpo: { ws (como o NicoChat mandou), email normalizado, empresaId | null }.
async function identificar(c, b) {
  const ws = textoCurto(String(b.workspace_id ?? ''), 100);
  const email = normalizarEmail(b.email);
  const valido = ws && emailValido(email);
  const empresaId = valido ? await c.store.workspaceIdPorNicochat(ws) : null;
  return { ws, email, valido: Boolean(valido), empresaId };
}

// Membro apto a entrar: ativo. E-mail ADM sem pré-cadastro conta como convidado (o membro nasce no fluxo de convite).
async function situacao(c, { empresaId, email }) {
  if (!empresaId) return { estado: 'sem_acesso' };
  const m = await c.store.membroPorEmail(empresaId, email);
  if (m) return m.ativo ? { estado: m.temSenha ? 'ativo' : 'convidado', membro: m } : { estado: 'sem_acesso' };
  return (await c.store.admEmailExiste(email)) ? { estado: 'convidado', membro: null, admSemCadastro: true } : { estado: 'sem_acesso' };
}

async function emitirToken(c, { ws, email, empresaId, membro }) {
  const { store, plat, ctx } = c;
  const tipo = membro.temSenha ? 'redefinicao' : 'convite';
  const token = 'tk_' + plat.aleatorio(32);
  const expiraEm = iso(ctx.agora() + (tipo === 'convite' ? CONVITE_MS : REDEFINICAO_MS));
  await store.tokensSenhaInvalidar(empresaId, membro.id);
  await store.tokenSenhaCriar(empresaId, { id: plat.uuid(), membroId: membro.id, tipo, tokenHash: await c.hashChave(token), expiraEm });
  try { await ctx.mailer.enviarAcesso({ para: email, nome: membro.nome, workspaceId: ws, tipo, token, expiraEm }); } catch { /* a resposta não pode depender do e-mail */ }
  return { token, expiraEm, tipo };
}

async function falhaDeLogin(c, empresaId, email) {
  if (!empresaId) return;
  const agora = c.ctx.agora();
  const t = await c.store.tentativasLoginObter(empresaId, email);
  const n = (t && t.ate > agora ? t.n : 0) + 1;
  await c.store.tentativasLoginRegistrar(empresaId, email, { n, ate: agora + BLOQUEIO_MS });
}

export async function rotasAcessoPublicas(c) {
  const { req, ctx, store, plat, resp } = c;
  const caminho = req.url.split('?')[0];
  if (!caminho.startsWith('/api/acesso/') || req.metodo !== 'POST') return null;
  const rota = caminho.slice('/api/acesso/'.length);
  if (!['contexto', 'entrar', 'definir-senha', 'esqueci'].includes(rota)) return null;
  const b = await c.lerCorpo(req);
  const id = await identificar(c, b);
  const bloqueio = c.limitarLogin('acesso-ip:' + c.ip, 'acesso:' + id.ws + ':' + id.email);
  if (bloqueio) return bloqueio;

  // POST /api/acesso/contexto { workspace_id, email }: só o estado e o nome de tratamento.
  if (rota === 'contexto') {
    if (!id.valido) return resp(200, SEM_ACESSO);
    const s = await situacao(c, id);
    return resp(200, s.estado === 'sem_acesso' ? SEM_ACESSO : { estado: s.estado, nome: (s.membro && s.membro.nome) || null });
  }

  // POST /api/acesso/entrar { workspace_id, email, senha }
  if (rota === 'entrar') {
    const m = id.valido && id.empresaId ? await store.membroPorEmail(id.empresaId, id.email) : null;
    const t = id.empresaId ? await store.tentativasLoginObter(id.empresaId, id.email) : null;
    if (t && t.ate > ctx.agora() && t.n >= TENTATIVAS_MAX) {
      return resp(429, { erro: 'muitas tentativas; tente novamente em instantes' }, { 'Retry-After': String(Math.ceil((t.ate - ctx.agora()) / 1000)) });
    }
    const apto = Boolean(m && m.ativo && m.temSenha);
    // Sem membro, ainda gasta o mesmo tempo de derivação para não revelar se o e-mail existe.
    const credencialFalsa = { salt: '00'.repeat(16), iteracoes: 100000, senhaHash: '0'.repeat(64) };
    const ok = await conferirSenha(typeof b.senha === 'string' ? b.senha : '', apto ? m : credencialFalsa, plat.iguaisTempoConstante);
    if (!apto || !ok) {
      await falhaDeLogin(c, id.empresaId, id.email);
      return resp(401, { erro: 'e-mail ou senha inválidos' });
    }
    await store.tentativasLoginLimpar(id.empresaId, id.email);
    const papel = (await store.admEmailExiste(id.email)) ? 'adm' : m.papel;
    const agora = ctx.agora();
    const token = PREFIXO_SESSAO_ACESSO + plat.aleatorio(32);
    await store.acessoSessaoCriar(id.empresaId, { tokenHash: await c.hashChave(token), membroId: m.id, email: id.email, papel, criadaEm: iso(agora), expiraEm: iso(agora + SESSAO_ACESSO_MS) });
    await store.membroLoginMarcar(id.empresaId, m.id, iso(agora));
    return resp(200, { token, usuario: { id: m.id, nome: m.nome, email: id.email, papel, workspaceId: id.empresaId, empresas: [id.empresaId] } },
      { 'Set-Cookie': cookieDeSessao(token, SESSAO_ACESSO_MS / 1000) });
  }

  // POST /api/acesso/definir-senha { workspace_id, email, token, senha, nome }: convite ou redefinição, uso único.
  if (rota === 'definir-senha') {
    const erroSenha = validarSenhaNova(b.senha);
    if (erroSenha) return resp(400, { erro: erroSenha });
    const nome = textoCurto(b.nome, 80);
    if (!nome) return resp(400, { erro: 'nome de 1 a 80 caracteres' });
    const token = textoCurto(b.token, 200);
    if (!token || !id.valido) return resp(400, { erro: LINK_INVALIDO });
    const consumido = await store.tokenSenhaConsumir(await c.hashChave(token), iso(ctx.agora()));
    const m = consumido && id.empresaId ? await store.membroPorEmail(id.empresaId, id.email) : null;
    if (!consumido || !m || !m.ativo || consumido.workspaceId !== id.empresaId || consumido.membroId !== m.id) return resp(400, { erro: LINK_INVALIDO });
    const cred = await criarCredencial(b.senha);
    if (!(await store.membroSenhaDefinir(id.empresaId, m.id, { senhaHash: cred.senhaHash, salt: cred.salt, iteracoes: cred.iteracoes, nome }))) return resp(400, { erro: LINK_INVALIDO });
    await store.acessoSessoesRemoverDoMembro(id.empresaId, m.id);
    await store.tentativasLoginLimpar(id.empresaId, id.email);
    await registrar(store, { empresaId: id.empresaId, entidade: 'membro', entidadeId: m.id, acao: consumido.tipo === 'convite' ? 'senha_criada' : 'senha_redefinida',
      papel: m.papel, operador: nome, usuarioId: m.id, usuarioNome: nome, usuarioEmail: id.email });
    return resp(200, { ok: true });
  }

  // POST /api/acesso/esqueci { workspace_id, email }: resposta sempre igual; o token vai só ao Mailer.
  const s = id.valido ? await situacao(c, id) : { estado: 'sem_acesso' };
  if (s.estado !== 'sem_acesso') {
    let membro = s.membro;
    if (!membro) {
      const novo = await store.membroCriar(id.empresaId, { email: id.email, nome: id.email.split('@')[0].slice(0, 80), papel: 'adm' });
      membro = novo.erro ? await store.membroPorEmail(id.empresaId, id.email) : novo;
    }
    if (membro && membro.ativo !== false) await emitirToken(c, { ws: id.ws, email: id.email, empresaId: id.empresaId, membro });
  }
  return resp(200, { ok: true });
}

// PATCH /api/acesso/nome { nome } e gestão de membros: exigem autenticação.
export async function rotasAcessoAutenticadas(c) {
  const { req, store, resp, auth, partes } = c;
  if (partes[0] === 'api' && partes[1] === 'acesso' && partes[2] === 'nome' && partes.length === 3) {
    if (req.metodo !== 'PATCH') return resp(405, { erro: 'método não permitido' });
    if (!auth.acesso) return c.semPermissao();
    const nome = textoCurto((await c.lerCorpo(req)).nome, 80);
    if (!nome) return resp(400, { erro: 'nome de 1 a 80 caracteres' });
    const m = await store.membroNomeDefinir(auth.acesso.empresaId, auth.acesso.membroId, nome);
    if (!m) return resp(404, { erro: 'membro inexistente' });
    return resp(200, { nome: m.nome });
  }

  // GET/PUT /empresas/:id/nicochat: vínculo da empresa com o workspace_id do NicoChat. Só adm (como a chave de API) e só
  // por login do painel: quem entrou pelo iFrame não troca o próprio vínculo (perderia o acesso).
  if (partes[0] === 'empresas' && partes[2] === 'nicochat' && partes.length === 3) {
    if (!['GET', 'PUT'].includes(req.metodo)) return resp(405, { erro: 'método não permitido' });
    if (auth.acesso || !c.pode('api.gerir')) return c.semPermissao();
    const empresaId = c.idDe(1);
    if (!(await store.empresaObter(empresaId, { incluirConhecimento: false }))) return resp(404, { erro: 'empresa inexistente' });
    const atual = await store.empresaNicochatObter(empresaId);
    if (req.metodo === 'GET') return resp(200, { workspace_id: atual });
    const b = await c.lerCorpo(req);
    const bruto = b.workspace_id;
    const valor = bruto === null || bruto === undefined || bruto === '' ? null : String(bruto).trim();
    if (valor !== null && !/^[A-Za-z0-9_.-]{1,64}$/.test(valor)) return resp(400, { erro: 'workspace_id: só letras, números, ponto, hífen e sublinhado, sem espaços (até 64)' });
    const r = await store.empresaNicochatDefinir(empresaId, valor);
    if (r.erro === 'nicochat_em_uso') return resp(409, { erro: 'este workspace do NicoChat já está ligado a outra empresa' });
    if (r.erro) return resp(404, { erro: 'empresa inexistente' });
    if (atual !== valor) await registrar(store, { empresaId, entidade: 'empresa', entidadeId: empresaId, acao: 'nicochat_vinculado', ...c.ator, antes: { workspace_id: atual }, depois: { workspace_id: valor } });
    return resp(200, { workspace_id: valor });
  }

  if (!(partes[0] === 'empresas' && partes[2] === 'membros')) return null;
  if (!c.pode('membros.gerir')) return c.semPermissao();
  const empresaId = c.idDe(1);
  if (!(await store.empresaObter(empresaId, { incluirConhecimento: false }))) return resp(404, { erro: 'empresa inexistente' });
  const ator = c.ator;
  const ehAdmSessao = c.papel === 'adm' || c.papel === 'integracao' || c.papel === 'cliente';
  if (partes.length === 3 && req.metodo === 'GET') return resp(200, await store.membroListar(empresaId));

  const papelValido = (v) => { const p = normalizarPapel(v); return PAPEIS_USUARIO.includes(p) ? p : null; };
  // Só adm concede ou mexe em adm.
  const podeNesse = (papel) => ehAdmSessao || papel !== 'adm';

  if (partes.length === 3 && req.metodo === 'POST') {
    const b = await c.lerCorpo(req);
    const email = normalizarEmail(b.email);
    const nome = textoCurto(b.nome, 80);
    const papel = papelValido(b.papel === undefined ? 'equipe' : b.papel);
    if (!emailValido(email)) return resp(400, { erro: 'e-mail inválido' });
    if (!nome) return resp(400, { erro: 'nome de 1 a 80 caracteres' });
    if (!papel) return resp(400, { erro: 'papel deve ser equipe, gestor ou adm' });
    if (!podeNesse(papel)) return c.semPermissao();
    const m = await store.membroCriar(empresaId, { email, nome, papel });
    if (m.erro) return resp(409, { erro: 'e-mail já cadastrado neste workspace' });
    await registrar(store, { empresaId, entidade: 'membro', entidadeId: m.id, acao: 'criado', ...ator, depois: { nome: m.nome, papel: m.papel } });
    // Solução temporária enquanto o Mailer real não existe: o código sai UMA vez, só para quem tem membros.gerir.
    const emitido = await emitirToken(c, { ws: await store.empresaNicochatObter(empresaId), email, empresaId, membro: m });
    return resp(201, { ...m, codigoConvite: emitido.token, codigoExpiraEm: emitido.expiraEm });
  }

  if (partes.length === 5 && partes[4] === 'convite' && req.metodo === 'POST') {
    // Reemite o código (o anterior deixa de valer) e o devolve uma única vez, só a quem tem membros.gerir.
    const alvo = await store.membroObter(empresaId, c.idDe(3));
    if (!alvo) return resp(404, { erro: 'membro inexistente' });
    if (!podeNesse(alvo.papel)) return c.semPermissao();
    if (!alvo.ativo) return resp(409, { erro: 'membro desativado' });
    const emitido = await emitirToken(c, { ws: await store.empresaNicochatObter(empresaId), email: alvo.email, empresaId, membro: alvo });
    await registrar(store, { empresaId, entidade: 'membro', entidadeId: alvo.id, acao: 'convite_reemitido', ...ator, depois: { tipo: emitido.tipo } });
    return resp(200, { codigoConvite: emitido.token, codigoExpiraEm: emitido.expiraEm, tipo: emitido.tipo });
  }

  if (partes.length === 4) {
    const alvo = await store.membroObter(empresaId, c.idDe(3));
    if (!alvo) return resp(404, { erro: 'membro inexistente' });
    if (!podeNesse(alvo.papel)) return c.semPermissao();
    if (req.metodo === 'PATCH') {
      const b = await c.lerCorpo(req);
      const m = {};
      if (b.nome !== undefined) { const n = textoCurto(b.nome, 80); if (!n) return resp(400, { erro: 'nome de 1 a 80 caracteres' }); m.nome = n; }
      if (b.papel !== undefined) { const p = papelValido(b.papel); if (!p) return resp(400, { erro: 'papel deve ser equipe, gestor ou adm' }); if (!podeNesse(p)) return c.semPermissao(); m.papel = p; }
      if (b.ativo !== undefined) { if (typeof b.ativo !== 'boolean') return resp(400, { erro: 'ativo deve ser verdadeiro ou falso' }); m.ativo = b.ativo; }
      const novo = await store.membroAtualizar(empresaId, alvo.id, m);
      if (!novo) return resp(404, { erro: 'membro inexistente' });
      if (m.ativo === false || (m.papel && m.papel !== alvo.papel)) await store.acessoSessoesRemoverDoMembro(empresaId, alvo.id);
      await registrar(store, { empresaId, entidade: 'membro', entidadeId: alvo.id, acao: 'editado', ...ator,
        antes: Object.fromEntries(Object.keys(m).map((k) => [k, alvo[k]])), depois: m });
      return resp(200, novo);
    }
    if (req.metodo === 'DELETE') {
      await store.membroRemover(empresaId, alvo.id);
      await registrar(store, { empresaId, entidade: 'membro', entidadeId: alvo.id, acao: 'removido', ...ator, antes: { nome: alvo.nome, papel: alvo.papel } });
      return resp(200, { ok: true });
    }
  }
  return null;
}
