// Acesso pelo iFrame do NicoChat: login por workspace e e-mail, senha por workspace (TASK-007, contrato em docs/contrato-acesso.md).
//
// Públicas (sem autenticação prévia): POST /api/acesso/contexto, /entrar, /definir-senha e /esqueci.
// Autenticadas: PATCH /api/acesso/nome (nome de tratamento do próprio membro) e a gestão de membros
// (GET/POST /workspaces/:wid/membros, PATCH/DELETE /workspaces/:wid/membros/:mid, POST .../:mid/convite) e a criação
// de workspaces e das empresas dentro deles (GET/POST /workspaces, PATCH/DELETE /workspaces/:wid, POST /workspaces/:wid/empresas).
// O workspace é a unidade de login (TASK-009, contrato v2): um workspace_id do NicoChat vale para várias empresas.
//
// Regras que valem em tudo daqui:
//  - sem_acesso é uma resposta só: workspace inexistente, e-mail não cadastrado e membro inativo são indistinguíveis;
//  - nenhum token, senha ou e-mail vai para log; do token só o hash é guardado;
//  - o e-mail só é entregue ao Mailer (src/mailer.js), que por padrão não envia nada.
import { conferirSenha, criarCredencial, normalizarEmail, emailValido, validarSenhaNova, PAPEIS_USUARIO, normalizarPapel } from './usuarios.js';
import { registrar } from './historico.js';
import { respostaSemDecisao } from './senha-producao.js';

export const SESSAO_ACESSO_MS = 12 * 60 * 60 * 1000;
export const CONVITE_MS = 72 * 60 * 60 * 1000;
export const REDEFINICAO_MS = 60 * 60 * 1000;
export const TENTATIVAS_MAX = 5;
export const BLOQUEIO_MS = 15 * 60 * 1000;
export const PREFIXO_SESSAO_ACESSO = 'a1_';
export const COOKIE_ACESSO = 'k1_acesso';

export const ID_WORKSPACE = /^[A-Za-z0-9_.-]{1,64}$/;
const MSG_ID_WORKSPACE = 'id do workspace: só letras, números, ponto, hífen e sublinhado, sem espaços (até 64)';
const SEM_ACESSO = Object.freeze({ estado: 'sem_acesso', nome: null });
const LINK_INVALIDO = 'link inválido ou expirado';

const textoCurto = (v, max) => (typeof v === 'string' && v.length <= max ? v.trim() : '');
const iso = (ms) => new Date(ms).toISOString();

export function cookieDeSessao(token, maxAgeS) {
  return `${COOKIE_ACESSO}=${token}; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=${maxAgeS}`;
}

// Uma entrada do corpo: { ws (como o NicoChat mandou), email normalizado, workspaceId | null }.
async function identificar(c, b) {
  const ws = textoCurto(String(b.workspace_id ?? ''), 100);
  const email = normalizarEmail(b.email);
  const valido = ws && emailValido(email);
  // O workspace_id que o NicoChat manda é o próprio id do workspace (contrato v2): sem mapear para uma empresa.
  const workspaceId = valido && (await c.store.workspaceObter(ws)) ? ws : null;
  return { ws, email, valido: Boolean(valido), workspaceId };
}

// Membro apto a entrar: ativo. E-mail ADM sem pré-cadastro conta como convidado (o membro nasce no fluxo de convite).
async function situacao(c, { workspaceId, email }) {
  if (!workspaceId) return { estado: 'sem_acesso' };
  const m = await c.store.membroPorEmail(workspaceId, email);
  if (m) return m.ativo ? { estado: m.temSenha ? 'ativo' : 'convidado', membro: m } : { estado: 'sem_acesso' };
  return (await c.store.admEmailExiste(email)) ? { estado: 'convidado', membro: null, admSemCadastro: true } : { estado: 'sem_acesso' };
}

async function emitirToken(c, { ws, email, workspaceId, membro }) {
  const { store, plat, ctx } = c;
  const tipo = membro.temSenha ? 'redefinicao' : 'convite';
  const token = 'tk_' + plat.aleatorio(32);
  const expiraEm = iso(ctx.agora() + (tipo === 'convite' ? CONVITE_MS : REDEFINICAO_MS));
  await store.tokensSenhaInvalidar(workspaceId, membro.id);
  await store.tokenSenhaCriar(workspaceId, { id: plat.uuid(), membroId: membro.id, tipo, tokenHash: await c.hashChave(token), expiraEm });
  try { await ctx.mailer.enviarAcesso({ para: email, nome: membro.nome, workspaceId: ws, tipo, token, expiraEm }); } catch { /* a resposta não pode depender do e-mail */ }
  return { token, expiraEm, tipo };
}

// O histórico é por empresa. Evento de membro vai para cada empresa que ele enxerga; sem nenhuma (adm ou ainda sem
// permissões), vai para a primeira empresa do workspace; workspace sem empresas não tem onde registrar.
async function registrarDeMembro(store, workspaceId, membro, ev) {
  let alvos = (membro && membro.empresas) || [];
  if (!alvos.length) alvos = (await store.empresaListarDoWorkspace(workspaceId)).slice(0, 1).map((e) => e.id);
  for (const empresaId of alvos) await registrar(store, { empresaId, ...ev });
}

async function falhaDeLogin(c, workspaceId, email) {
  if (!workspaceId) return;
  const agora = c.ctx.agora();
  const t = await c.store.tentativasLoginObter(workspaceId, email);
  const n = (t && t.ate > agora ? t.n : 0) + 1;
  await c.store.tentativasLoginRegistrar(workspaceId, email, { n, ate: agora + BLOQUEIO_MS });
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
    // Só no teste: quem já tem senha na produção entra com ela, sem criar outra.
    if (s.estado === 'convidado' && s.membro && ctx.senhaProducao && await ctx.senhaProducao.temSenha(req, { workspace_id: id.ws, email: id.email })) s.estado = 'ativo';
    return resp(200, s.estado === 'sem_acesso' ? SEM_ACESSO : { estado: s.estado, nome: (s.membro && s.membro.nome) || null });
  }

  // POST /api/acesso/entrar { workspace_id, email, senha }
  if (rota === 'entrar') {
    const m = id.valido && id.workspaceId ? await store.membroPorEmail(id.workspaceId, id.email) : null;
    const t = id.workspaceId ? await store.tentativasLoginObter(id.workspaceId, id.email) : null;
    if (t && t.ate > ctx.agora() && t.n >= TENTATIVAS_MAX) {
      return resp(429, { erro: 'muitas tentativas; tente novamente em instantes' }, { 'Retry-After': String(Math.ceil((t.ate - ctx.agora()) / 1000)) });
    }
    const apto = Boolean(m && m.ativo && m.temSenha);
    // Sem membro, ainda gasta o mesmo tempo de derivação para não revelar se o e-mail existe.
    const credencialFalsa = { salt: '00'.repeat(16), iteracoes: 100000, senhaHash: '0'.repeat(64) };
    let ok = await conferirSenha(typeof b.senha === 'string' ? b.senha : '', apto ? m : credencialFalsa, plat.iguaisTempoConstante) && apto;
    // Só no ambiente de teste: a senha da produção também vale, inclusive para quem ainda não criou senha aqui.
    if (!ok && ctx.senhaProducao && id.valido && typeof b.senha === 'string') {
      // A pessoa tem uma senha na tela normal e outra aqui; no teste vale qualquer das duas (mesmo e-mail). A deste acesso vai por
      // último porque a recusa dela conta para o bloqueio de 15 minutos na produção.
      const u = await store.usuarioPorEmail(id.email);
      let estado = u && u.ativo && await conferirSenha(b.senha, u, plat.iguaisTempoConstante) ? 'ok'
        : await ctx.senhaProducao.conferir(req, '/login', { email: id.email, senha: b.senha });
      if (estado === 'recusada') estado = await ctx.senhaProducao.conferir(req, '/api/acesso/entrar', { workspace_id: id.ws, email: id.email, senha: b.senha });
      const semDecisao = respostaSemDecisao(resp, estado);
      if (semDecisao) return semDecisao;
      ok = estado === 'ok' && Boolean(m && m.ativo);
      if (ok) await store.membroSenhaDefinir(id.workspaceId, m.id, await criarCredencial(b.senha));
    }
    if (!ok) {
      await falhaDeLogin(c, id.workspaceId, id.email);
      return resp(401, { erro: 'e-mail ou senha inválidos' });
    }
    await store.tentativasLoginLimpar(id.workspaceId, id.email);
    const papel = (await store.admEmailExiste(id.email)) ? 'adm' : m.papel;
    const agora = ctx.agora();
    const token = PREFIXO_SESSAO_ACESSO + plat.aleatorio(32);
    const tokenHash = await c.hashChave(token);
    await store.acessoSessaoCriar(id.workspaceId, { tokenHash, membroId: m.id, email: id.email, papel, criadaEm: iso(agora), expiraEm: iso(agora + SESSAO_ACESSO_MS) });
    await store.membroLoginMarcar(id.workspaceId, m.id, iso(agora));
    const criada = await store.acessoSessaoPorHash(tokenHash);
    return resp(200, { token, usuario: { id: m.id, nome: m.nome, email: id.email, papel, workspaceId: id.workspaceId, empresas: criada ? criada.empresas : [] } },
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
    const m = consumido && id.workspaceId ? await store.membroPorEmail(id.workspaceId, id.email) : null;
    if (!consumido || !m || !m.ativo || consumido.workspaceId !== id.workspaceId || consumido.membroId !== m.id) return resp(400, { erro: LINK_INVALIDO });
    const cred = await criarCredencial(b.senha);
    if (!(await store.membroSenhaDefinir(id.workspaceId, m.id, { senhaHash: cred.senhaHash, salt: cred.salt, iteracoes: cred.iteracoes, nome }))) return resp(400, { erro: LINK_INVALIDO });
    await store.acessoSessoesRemoverDoMembro(id.workspaceId, m.id);
    await store.tentativasLoginLimpar(id.workspaceId, id.email);
    await registrarDeMembro(store, id.workspaceId, m, { entidade: 'membro', entidadeId: m.id, acao: consumido.tipo === 'convite' ? 'senha_criada' : 'senha_redefinida',
      papel: m.papel, operador: nome, usuarioId: m.id, usuarioNome: nome, usuarioEmail: id.email });
    return resp(200, { ok: true });
  }

  // POST /api/acesso/esqueci { workspace_id, email }: resposta sempre igual; o token vai só ao Mailer.
  const s = id.valido ? await situacao(c, id) : { estado: 'sem_acesso' };
  if (s.estado !== 'sem_acesso') {
    let membro = s.membro;
    if (!membro) {
      const novo = await store.membroCriar(id.workspaceId, { email: id.email, nome: id.email.split('@')[0].slice(0, 80), papel: 'adm' });
      membro = novo.erro ? await store.membroPorEmail(id.workspaceId, id.email) : novo;
    }
    if (membro && membro.ativo !== false) await emitirToken(c, { ws: id.ws, email: id.email, workspaceId: id.workspaceId, membro });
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
    const m = await store.membroNomeDefinir(auth.acesso.workspaceId, auth.acesso.membroId, nome);
    if (!m) return resp(404, { erro: 'membro inexistente' });
    return resp(200, { nome: m.nome });
  }

  if (partes[0] !== 'workspaces') return null;
  // Quem pode mexer em qual workspace. global = tokens do ambiente e ADM do painel (enxergam tudo); sessão do iFrame só no
  // próprio workspace; usuário comum do painel só nos workspaces das empresas liberadas. limite = empresas que o ator pode
  // conceder (null = qualquer empresa do workspace).
  const global = !auth.usuario || c.pode('empresas.todas');
  const adm = c.papel === 'adm' || c.papel === 'integracao' || c.papel === 'cliente';
  const escopo = async (wid) => {
    if (global) return { ok: true, limite: null };
    if (auth.acesso) return auth.acesso.workspaceId === wid ? { ok: true, limite: c.papel === 'adm' ? null : auth.usuario.empresas } : { ok: false };
    const dele = [];
    for (const e of auth.usuario.empresas) { const l = await store.empresaObter(e, { incluirConhecimento: false }); if (l && l.workspaceId === wid) dele.push(e); }
    return dele.length ? { ok: true, limite: dele } : { ok: false };
  };
  const nomeValido = (v) => { const n = typeof v === 'string' ? v.trim() : ''; return n && [...n].length <= 60 ? n : ''; };

  // GET /workspaces e POST /workspaces { id, nome } (id = workspace_id do NicoChat)
  if (partes.length === 1) {
    if (req.metodo === 'GET') {
      let lista = [];
      if (global) lista = await store.workspaceListar();
      else if (auth.acesso) lista = [await store.workspaceObter(auth.acesso.workspaceId)].filter(Boolean);
      return resp(200, await Promise.all(lista.map(async (w) => ({ id: w.id, nome: w.nome, empresas: (await store.empresaListarDoWorkspace(w.id)).length }))));
    }
    if (req.metodo === 'POST') {
      if (auth.acesso || !c.pode('api.gerir')) return c.semPermissao();
      const b = await c.lerCorpo(req);
      const id = typeof b.id === 'string' || typeof b.id === 'number' ? String(b.id).trim() : '';
      const nome = nomeValido(b.nome);
      if (!ID_WORKSPACE.test(id)) return resp(400, { erro: MSG_ID_WORKSPACE });
      if (!nome) return resp(400, { erro: 'nome do workspace deve ter de 1 a 60 caracteres' });
      const w = await store.workspaceCriar({ id, nome });
      if (w.erro) return resp(409, { erro: 'já existe um workspace com esse id' });
      return resp(201, { id: w.id, nome: w.nome, empresas: 0 });
    }
    return null;
  }

  const wid = c.idDe(1);
  const workspace = await store.workspaceObter(wid);
  const ver = await escopo(wid);
  // Inexistente e fora do alcance respondem igual, para não revelar quais workspaces existem.
  if (!workspace || !ver.ok) return !global && !ver.ok ? c.semPermissao() : resp(404, { erro: 'workspace inexistente' });

  // PATCH /workspaces/:wid { nome } e DELETE /workspaces/:wid: só ADM do painel (nunca pela sessão do iFrame)
  if (partes.length === 2 && (req.metodo === 'PATCH' || req.metodo === 'DELETE')) {
    if (auth.acesso || !c.pode('api.gerir')) return c.semPermissao();
    if (req.metodo === 'PATCH') {
      const nome = nomeValido((await c.lerCorpo(req)).nome);
      if (!nome) return resp(400, { erro: 'nome do workspace deve ter de 1 a 60 caracteres' });
      const w = await store.workspaceRenomear(wid, nome);
      return w ? resp(200, { id: w.id, nome: w.nome }) : resp(404, { erro: 'workspace inexistente' });
    }
    const r = await store.workspaceRemover(wid);
    if (r.erro) return resp(409, { erro: 'o workspace ainda tem empresas: exclua ou mova as empresas antes' });
    return resp(200, { ok: true });
  }

  // POST /workspaces/:wid/empresas { nome, modulos }: ADM cria a empresa dentro do workspace
  if (partes.length === 3 && partes[2] === 'empresas' && req.metodo === 'POST') {
    if (!c.pode('empresa.criar') || (auth.acesso && c.papel !== 'adm')) return c.semPermissao();
    return resp(...await c.criarEmpresa(await c.lerCorpo(req), c.ator, wid));
  }

  if (partes[2] !== 'membros') return null;
  if (!c.pode('membros.gerir')) return c.semPermissao();
  const ator = c.ator;
  const limite = ver.limite;
  const dentro = (ids) => !limite || ids.every((e) => limite.includes(e));
  const ehAdmSessao = adm;
  const papelValido = (v) => { const p = normalizarPapel(v); return PAPEIS_USUARIO.includes(p) ? p : null; };
  // Só adm concede ou mexe em adm.
  const podeNesse = (papel) => ehAdmSessao || papel !== 'adm';
  // Quem tem limite só enxerga (e só mexe em) membros cujas empresas estão todas dentro do limite.
  const podeMexer = (m) => podeNesse(m.papel) && dentro(m.empresas || []);
  const visivel = (m) => m.papel === 'adm' || (m.empresas || []).length === 0 || !limite || m.empresas.some((e) => limite.includes(e));
  const aoAlcance = (m) => (limite ? { ...m, empresas: (m.empresas || []).filter((e) => limite.includes(e)) } : m);
  // empresas do corpo: ausente = undefined; lista de ids de texto; qualquer outra coisa = null (inválido)
  const empresasDoCorpo = (v) => {
    if (v === undefined) return undefined;
    if (!Array.isArray(v) || v.length > 200 || v.some((e) => typeof e !== 'string' || !e || e.length > 100)) return null;
    return [...new Set(v)];
  };

  if (partes.length === 3 && req.metodo === 'GET') return resp(200, (await store.membroListar(wid)).filter(visivel).map(aoAlcance));

  if (partes.length === 3 && req.metodo === 'POST') {
    const b = await c.lerCorpo(req);
    const email = normalizarEmail(b.email);
    const nome = textoCurto(b.nome, 80);
    const papel = papelValido(b.papel === undefined ? 'equipe' : b.papel);
    const empresas = empresasDoCorpo(b.empresas);
    if (!emailValido(email)) return resp(400, { erro: 'e-mail inválido' });
    if (!nome) return resp(400, { erro: 'nome de 1 a 80 caracteres' });
    if (!papel) return resp(400, { erro: 'papel deve ser equipe, gestor ou adm' });
    if (empresas === null) return resp(400, { erro: 'empresas deve ser uma lista de ids' });
    if (!podeNesse(papel)) return c.semPermissao();
    if (!dentro(empresas || [])) return c.semPermissao();
    const m = await store.membroCriar(wid, { email, nome, papel, empresas: papel === 'adm' ? [] : (empresas || []) });
    if (m.erro === 'empresa_fora_do_workspace') return resp(400, { erro: 'empresa fora deste workspace' });
    if (m.erro) return resp(409, { erro: 'e-mail já cadastrado neste workspace' });
    await registrarDeMembro(store, wid, m, { entidade: 'membro', entidadeId: m.id, acao: 'criado', ...ator, depois: { nome: m.nome, papel: m.papel, empresas: m.empresas } });
    // Solução temporária enquanto o Mailer real não existe: o código sai UMA vez, só para quem tem membros.gerir.
    const emitido = await emitirToken(c, { ws: wid, email, workspaceId: wid, membro: m });
    return resp(201, { ...aoAlcance(m), codigoConvite: emitido.token, codigoExpiraEm: emitido.expiraEm });
  }

  if (partes.length === 5 && partes[4] === 'convite' && req.metodo === 'POST') {
    // Reemite o código (o anterior deixa de valer) e o devolve uma única vez, só a quem tem membros.gerir.
    const alvo = await store.membroObter(wid, c.idDe(3));
    if (!alvo) return resp(404, { erro: 'membro inexistente' });
    if (!podeMexer(alvo)) return c.semPermissao();
    if (!alvo.ativo) return resp(409, { erro: 'membro desativado' });
    const emitido = await emitirToken(c, { ws: wid, email: alvo.email, workspaceId: wid, membro: alvo });
    await registrarDeMembro(store, wid, alvo, { entidade: 'membro', entidadeId: alvo.id, acao: 'convite_reemitido', ...ator, depois: { tipo: emitido.tipo } });
    return resp(200, { codigoConvite: emitido.token, codigoExpiraEm: emitido.expiraEm, tipo: emitido.tipo });
  }

  if (partes.length === 4) {
    const alvo = await store.membroObter(wid, c.idDe(3));
    if (!alvo) return resp(404, { erro: 'membro inexistente' });
    if (!podeMexer(alvo)) return c.semPermissao();
    if (req.metodo === 'PATCH') {
      const b = await c.lerCorpo(req);
      const m = {};
      if (b.nome !== undefined) { const n = textoCurto(b.nome, 80); if (!n) return resp(400, { erro: 'nome de 1 a 80 caracteres' }); m.nome = n; }
      if (b.papel !== undefined) { const p = papelValido(b.papel); if (!p) return resp(400, { erro: 'papel deve ser equipe, gestor ou adm' }); if (!podeNesse(p)) return c.semPermissao(); m.papel = p; }
      if (b.ativo !== undefined) { if (typeof b.ativo !== 'boolean') return resp(400, { erro: 'ativo deve ser verdadeiro ou falso' }); m.ativo = b.ativo; }
      const empresas = empresasDoCorpo(b.empresas);
      if (empresas === null) return resp(400, { erro: 'empresas deve ser uma lista de ids' });
      if (empresas !== undefined) { if (!dentro(empresas)) return c.semPermissao(); m.empresas = (m.papel || alvo.papel) === 'adm' ? [] : empresas; }
      const novo = await store.membroAtualizar(wid, alvo.id, m);
      if (!novo) return resp(404, { erro: 'membro inexistente' });
      if (novo.erro) return resp(400, { erro: 'empresa fora deste workspace' });
      if (m.ativo === false || (m.papel && m.papel !== alvo.papel)) await store.acessoSessoesRemoverDoMembro(wid, alvo.id);
      await registrarDeMembro(store, wid, novo, { entidade: 'membro', entidadeId: alvo.id, acao: 'editado', ...ator,
        antes: Object.fromEntries(Object.keys(m).map((k) => [k, alvo[k]])), depois: m });
      return resp(200, aoAlcance(novo));
    }
    if (req.metodo === 'DELETE') {
      await store.membroRemover(wid, alvo.id);
      await registrarDeMembro(store, wid, alvo, { entidade: 'membro', entidadeId: alvo.id, acao: 'removido', ...ator, antes: { nome: alvo.nome, papel: alvo.papel } });
      return resp(200, { ok: true });
    }
  }
  return null;
}
