// Repositório: a única camada que enxerga como os dados são guardados. Hoje, memória.
// Amanhã, D1 (registros) e R2 (arquivos): troca só este arquivo; o núcleo e os serviços não mudam.
//
// Regras do contrato:
//  - Toda função é async (D1 é assíncrono). O que devolve é para LEITURA: quem precisa mudar algo chama uma operação nomeada.
//  - As operações marcadas ATÔMICA fazem tudo-ou-nada (no D1: uma transação ou `batch`). Ver docs/atomicidade.md.
//  - O repositório não conhece HTTP, papéis nem permissões; só dados e invariantes (sobreposição de mesa, id único, limites).

import { gerarCodigoReserva, plataformaWeb } from './plataforma.js';
import { prepararReservaSemeada } from './reservas.js';
import { fusoDe, minutosAbsolutos, parede } from './tempo.js';
import { credencialDeAcesso, emailDeAcesso, membroCompleto, membroPublico, nicochatDe, papelDeAcesso } from './acesso.js';
import { normalizarPapel } from './usuarios.js';

function congelar(o) {
  if (o && typeof o === 'object') { Object.values(o).forEach(congelar); Object.freeze(o); }
  return o;
}

const MODULOS_PADRAO = { reservas: true, conhecimento: true };

// Idempotência: as respostas guardadas por chave expiram e têm teto por empresa, para a memória não crescer sem limite.
export const IDEMPOTENCIA_TTL_PADRAO_MS = 24 * 60 * 60 * 1000; // 24 h
export const IDEMPOTENCIA_MAX_PADRAO = 10000; // entradas por empresa (as mais antigas saem primeiro)

// opcoes.plat: plataforma (padrão: Web API). opcoes.sink: função chamada com cada evento de histórico gravado
// (o adaptador Node usa para gravar em arquivo); o núcleo só chama sink(evento).
// opcoes.idempotenciaTtlMs / opcoes.idempotenciaMax: validade e teto por empresa das respostas de idempotência.
export function criarRepositorioMemoria({ plat, sink, idempotenciaTtlMs, idempotenciaMax, fuso } = {}) {
  const p = plat || plataformaWeb();
  const empresas = new Map(); // id -> { id, nome, agente, ambientes, modulos, chave, conhecimento: [], proxConhecimento }
  const reservas = new Map(); // UUID interno -> reserva com o código público em id
  const codigosPorEmpresa = new Map(); // empresa -> código já emitido -> UUID; preservado na exclusão
  const ttlIdem = idempotenciaTtlMs > 0 ? idempotenciaTtlMs : IDEMPOTENCIA_TTL_PADRAO_MS;
  const maxIdem = idempotenciaMax > 0 ? idempotenciaMax : IDEMPOTENCIA_MAX_PADRAO;
  const idempotencia = new Map(); // empresaId -> Map(chave -> { resposta, quando }), na ordem em que foram gravadas
  const usuarios = new Map(); // id -> { id, nome, email, papel, ativo, empresas:Set, senhaHash, salt, iteracoes, criadoEm, ultimoLogin }
  const sessoes = new Map(); // hash do token -> { usuarioId, criadaEm, expiraEm, reautenticadoEm }
  const usuarioPublico = (u) => ({ id: u.id, nome: u.nome, email: u.email, papel: normalizarPapel(u.papel), ativo: u.ativo, empresas: [...u.empresas],
    criadoEm: u.criadoEm, ultimoLogin: u.ultimoLogin });
  const usuarioCompleto = (u) => ({ ...usuarioPublico(u), senhaHash: u.senhaHash, salt: u.salt, iteracoes: u.iteracoes });
  // Resposta guardada para a chave, ou null se não existe ou já passou da validade (e então é esquecida).
  const idemObter = (empresaId, chave) => {
    const m = idempotencia.get(empresaId);
    const e = m && m.get(chave);
    if (!e) return null;
    if (p.agora() - e.quando >= ttlIdem) { m.delete(chave); return null; }
    return e.resposta;
  };
  // Guarda a resposta; descarta o que já expirou e, passando do teto, as entradas mais antigas.
  const idemGravar = (empresaId, chave, resposta) => {
    let m = idempotencia.get(empresaId);
    if (!m) { m = new Map(); idempotencia.set(empresaId, m); }
    const agora = p.agora();
    m.delete(chave); // regravar a chave a torna a mais nova
    m.set(chave, { resposta, quando: agora });
    for (const [k, e] of m) { if (agora - e.quando >= ttlIdem) m.delete(k); else break; }
    while (m.size > maxIdem) m.delete(m.keys().next().value);
  };
  // Reserva ATIVA: confirmada que ainda não terminou no relógio de parede da empresa (fuso de negócio).
  const agoraMin = () => { const w = parede(p.agora(), fusoDe(fuso)); return minutosAbsolutos(w.data, w.horario); };
  const codigosAtivosDe = (empresaId, mesaIds) => {
    const agora = agoraMin();
    return [...reservas.values()]
      .filter((r) => r.empresaId === empresaId && mesaIds.has(r.mesaId) && r.status === 'confirmada' && r.fim > agora)
      .map((r) => r.id).sort();
  };
  // Revalida o layout no momento da mutação: a mesa (e o ambiente dela) ainda existem na empresa?
  const mesaExiste = (empresaId, mesaId, ambiente) => Boolean(empresas.get(empresaId)?.ambientes
    .some((a) => (ambiente === undefined || a.nome === ambiente) && a.mesas.some((m) => m.id === mesaId)));
  const historico = [];
  const boot = p.uuid();
  let tentativasAdmin = { n: 0, ate: 0 };
  // Contrato F (docs/contrato-acesso.md): acesso por empresa. Mesmos efeitos dos repositórios em SQL, inclusive o ON DELETE CASCADE.
  const nicochat = new Map(); // empresa -> workspace_id do NicoChat (único)
  const membros = new Map(); // empresa -> Map(id -> membro)
  const admEmails = new Set();
  const tokensSenha = new Map(); // tokenHash -> { empresa, membroId, tipo, expiraEm, usadoEm }
  const sessoesAcesso = new Map(); // tokenHash -> { empresa, membroId, email, papel, criadaEm, expiraEm, reautenticadoEm }
  const tentativasLogin = new Map(); // `${empresa}\n${email}` -> { n, ate }
  const membrosDe = (empresa) => { if (!membros.has(empresa)) membros.set(empresa, new Map()); return membros.get(empresa); };
  const cascataDoMembro = (empresa, id) => {
    for (const [h, t] of tokensSenha) if (t.empresa === empresa && t.membroId === id) tokensSenha.delete(h);
    for (const [h, x] of sessoesAcesso) if (x.empresa === empresa && x.membroId === id) sessoesAcesso.delete(h);
  };

  const sobrepoe = (r, mesaId, ini, fim, ignorarId) =>
    r.id !== ignorarId && r.mesaId === mesaId && r.status === 'confirmada' && ini < r.fim && fim > r.inicio;
  const ocupada = (empresaId, mesaId, ini, fim, ignorarId) =>
    [...reservas.values()].some((r) => r.empresaId === empresaId && sobrepoe(r, mesaId, ini, fim, ignorarId));
  const obterReserva = (empresaId, id) => reservas.get(codigosPorEmpresa.get(empresaId)?.get(id)) || null;

  function inserirReserva(empresaId, dados) {
    const codigos = codigosPorEmpresa.get(empresaId) || new Map();
    const codigo = gerarCodigoReserva(p, (c) => codigos.has(c));
    const uuid = p.uuid();
    if (reservas.has(uuid)) throw new Error('UUID de reserva duplicado');
    const reserva = { id: codigo, empresaId, ...dados };
    reservas.set(uuid, reserva);
    codigos.set(codigo, uuid);
    codigosPorEmpresa.set(empresaId, codigos);
    return reserva;
  }

  return {
    plat: p,

    // ---------- empresas ----------
    async empresaObter(id) { return empresas.get(id) || null; },
    async empresaListar() { return [...empresas.values()]; },
    async empresaCriar({ id, nome, agente, ambientes, modulos, reservas: sementes = [], nicochatWorkspaceId }) {
      const vinculo = nicochatDe(nicochatWorkspaceId);
      if (vinculo !== null && [...nicochat].some(([empresa, v]) => v === vinculo && empresa !== id)) throw new Error('workspace do NicoChat já vinculado a outra empresa');
      const e = { id, nome, agente, ambientes, chave: null, modulos: { ...MODULOS_PADRAO, ...(modulos || {}) }, conhecimento: [], proxConhecimento: 1 };
      const criadas = [];
      try {
        for (const semente of sementes) {
          const dados = prepararReservaSemeada(semente, ambientes);
          if (dados.status === 'confirmada' && ocupada(id, dados.mesaId, dados.inicio, dados.fim)) throw new Error('sobreposição de reservas na semente');
          criadas.push(inserirReserva(id, dados));
        }
      } catch (erro) {
        const codigos = codigosPorEmpresa.get(id);
        for (const reserva of criadas) {
          reservas.delete(codigos.get(reserva.id));
          codigos.delete(reserva.id);
        }
        throw erro;
      }
      empresas.set(id, e);
      if (vinculo !== null) nicochat.set(id, vinculo); // ausente preserva o vínculo existente
      return e;
    },
    // Próximo id livre. Ids de empresa nunca são reaproveitados: também confere o histórico (empresas excluídas).
    async empresaProximoId() {
      let n = empresas.size + 1;
      while (empresas.has(`empresa_${n}`) || historico.some((e) => e.empresaId === `empresa_${n}`)) n++;
      return `empresa_${n}`;
    },
    async empresaNomeEmUso(nome, ignorarId) {
      return [...empresas.values()].some((x) => x.id !== ignorarId && x.nome.toLowerCase() === nome.toLowerCase());
    },
    async empresaRenomear(id, nome) {
      const e = empresas.get(id);
      const antes = e.nome;
      e.nome = nome;
      return { antes, depois: nome };
    },
    async empresaModulosDefinir(id, modulos) {
      const e = empresas.get(id);
      Object.assign(e.modulos, modulos);
      return { ...e.modulos };
    },
    async agenteAtualizar(id, mudancas) {
      Object.assign(empresas.get(id).agente, mudancas);
    },

    // ---------- usuários e sessões (login individual por camada) ----------
    // usuarioCriar devolve o usuário público ou { erro: 'email_duplicado' }. Leituras por e-mail e id trazem o hash (só o núcleo usa).
    async usuarioCriar(d) {
      if ([...usuarios.values()].some((u) => u.email === d.email)) return { erro: 'email_duplicado' };
      const u = { id: p.uuid(), nome: d.nome, email: d.email, papel: normalizarPapel(d.papel), ativo: true, empresas: new Set((d.empresas || []).filter((e) => empresas.has(e))),
        senhaHash: d.senhaHash, salt: d.salt, iteracoes: d.iteracoes, criadoEm: d.criadoEm, ultimoLogin: null };
      usuarios.set(u.id, u);
      return usuarioPublico(u);
    },
    async usuarioPorEmail(email) { for (const u of usuarios.values()) if (u.email === email) return usuarioCompleto(u); return null; },
    async usuarioObter(id) { const u = usuarios.get(id); return u ? usuarioCompleto(u) : null; },
    async usuarioListar() { return [...usuarios.values()].map(usuarioPublico); },
    // m: { nome?, papel?, ativo?, empresas? }; devolve o usuário público ou null
    async usuarioAtualizar(id, m) {
      const u = usuarios.get(id);
      if (!u) return null;
      if (m.nome !== undefined) u.nome = m.nome;
      if (m.papel !== undefined) u.papel = normalizarPapel(m.papel);
      if (m.ativo !== undefined) u.ativo = Boolean(m.ativo);
      if (m.empresas !== undefined) u.empresas = new Set(m.empresas.filter((e) => empresas.has(e)));
      return usuarioPublico(u);
    },
    async usuarioSenhaDefinir(id, c) {
      const u = usuarios.get(id);
      if (!u) return false;
      u.senhaHash = c.senhaHash; u.salt = c.salt; u.iteracoes = c.iteracoes;
      return true;
    },
    async usuarioLoginMarcar(id, quando) { const u = usuarios.get(id); if (u) u.ultimoLogin = quando; },
    async usuarioSuperadminsAtivos() { return [...usuarios.values()].filter((u) => u.papel === 'adm' && u.ativo).map((u) => u.id); },
    async sessaoCriar(s) { sessoes.set(s.tokenHash, { usuarioId: s.usuarioId, criadaEm: s.criadaEm, expiraEm: s.expiraEm, reautenticadoEm: null }); },
    async sessaoPorHash(hash) { const s = sessoes.get(hash); return s ? { ...s } : null; },
    async sessaoReautenticar(hash, quando) { const s = sessoes.get(hash); if (s) s.reautenticadoEm = quando; },
    async sessaoRemover(hash) { sessoes.delete(hash); },
    // exceto: hash da sessão a manter (troca de senha mantém a atual)
    async sessoesRemoverDoUsuario(usuarioId, exceto = null) {
      for (const [h, s] of sessoes) if (s.usuarioId === usuarioId && h !== exceto) sessoes.delete(h);
    },
    async sessoesExpiradasRemover(agoraIso) { for (const [h, s] of sessoes) if (s.expiraEm <= agoraIso) sessoes.delete(h); },

    // ---------- chave de API da empresa (só o hash é guardado) ----------
    async chaveDefinir(id, chave) { empresas.get(id).chave = chave; },
    async chaveRemover(id) { empresas.get(id).chave = null; },
    // Autenticação: acha a empresa dona do hash (comparação em tempo constante).
    async empresaPorChaveHash(hash) {
      for (const e of empresas.values()) if (e.chave && p.iguaisTempoConstante(hash, e.chave.hash)) return e.id;
      return null;
    },

    // ---------- ambientes e mesas ----------
    // { ok: true } | { ok: false, motivo: 'duplicado' }
    async ambienteCriar(empresaId, nome) {
      const e = empresas.get(empresaId);
      if (e.ambientes.some((a) => a.nome.toLowerCase() === nome.toLowerCase())) return { ok: false, motivo: 'duplicado' };
      e.ambientes.push({ nome, mesas: [] });
      return { ok: true };
    },
    // Cria a mesa com o próximo id livre (letra do ambiente + número). Devolve a mesa ou null se o ambiente não existe.
    async mesaCriar(empresaId, ambienteNome, { capacidade, reservavel, descricao }) {
      const e = empresas.get(empresaId);
      const amb = e.ambientes.find((a) => a.nome === ambienteNome);
      if (!amb) return null;
      const base = (amb.nome.match(/[A-Za-z]/) || ['M'])[0].toUpperCase();
      const existentes = new Set(e.ambientes.flatMap((a) => a.mesas.map((m) => m.id)));
      let n = 1;
      while (existentes.has(`${base}${n}`)) n++;
      const mesa = { id: `${base}${n}`, capacidade, reservavel: reservavel !== false, ...(descricao ? { descricao } : {}) };
      amb.mesas.push(mesa);
      return mesa;
    },
    // Contrato A. ambienteId = nome do ambiente.
    // Devolve o ambiente atualizado ({ nome, mesas }) ou { erro: 'nome_duplicado' | 'nao_encontrado' }. Atualiza o nome nas reservas.
    async ambienteRenomear(empresaId, ambienteId, nome) {
      const e = empresas.get(empresaId);
      const amb = e.ambientes.find((a) => a.nome === ambienteId);
      if (!amb) return { erro: 'nao_encontrado' };
      if (e.ambientes.some((a) => a !== amb && a.nome.toLowerCase() === nome.toLowerCase())) return { erro: 'nome_duplicado' };
      amb.nome = nome;
      for (const r of reservas.values()) if (r.empresaId === empresaId && r.ambiente === ambienteId) r.ambiente = nome;
      return amb;
    },
    // Tudo ou nada. { ok: true, mesasRemovidas } | { erro: 'nao_encontrado' } | { erro: 'mesa_com_reserva', reservas }
    async ambienteRemover(empresaId, ambienteId) {
      const e = empresas.get(empresaId);
      const amb = e.ambientes.find((a) => a.nome === ambienteId);
      if (!amb) return { erro: 'nao_encontrado' };
      const ids = amb.mesas.map((m) => m.id);
      const bloqueio = codigosAtivosDe(empresaId, new Set(ids));
      if (bloqueio.length) return { erro: 'mesa_com_reserva', reservas: bloqueio };
      for (const r of reservas.values()) if (r.empresaId === empresaId && ids.includes(r.mesaId)) r.mesaId = null;
      e.ambientes.splice(e.ambientes.indexOf(amb), 1);
      return { ok: true, mesasRemovidas: ids };
    },
    // { ok: true, reservasDesligadas } | { erro: 'nao_encontrado' } | { erro: 'mesa_com_reserva', reservas }
    async mesaRemover(empresaId, mesaId) {
      const amb = empresas.get(empresaId).ambientes.find((a) => a.mesas.some((m) => m.id === mesaId));
      if (!amb) return { erro: 'nao_encontrado' };
      const bloqueio = codigosAtivosDe(empresaId, new Set([mesaId]));
      if (bloqueio.length) return { erro: 'mesa_com_reserva', reservas: bloqueio };
      const desligadas = [];
      for (const r of reservas.values()) if (r.empresaId === empresaId && r.mesaId === mesaId) { r.mesaId = null; desligadas.push(r.id); }
      amb.mesas.splice(amb.mesas.findIndex((m) => m.id === mesaId), 1);
      return { ok: true, reservasDesligadas: desligadas.sort() };
    },
    // Devolve { antes, mesa } ou null se a mesa não existe.
    async mesaEditar(empresaId, mesaId, { capacidade, reservavel, descricao }) {
      const mesa = empresas.get(empresaId).ambientes.flatMap((a) => a.mesas).find((m) => m.id === mesaId);
      if (!mesa) return null;
      const antes = { capacidade: mesa.capacidade, reservavel: mesa.reservavel, ...(mesa.descricao ? { descricao: mesa.descricao } : {}) };
      if (capacidade !== undefined) mesa.capacidade = capacidade;
      if (reservavel !== undefined) mesa.reservavel = reservavel;
      if (descricao) mesa.descricao = descricao;
      else if (descricao === '') delete mesa.descricao;
      return { antes, mesa };
    },

    // ---------- reservas ----------
    async reservaListar(empresaId, { data } = {}) {
      return [...reservas.values()].filter((r) => r.empresaId === empresaId && (!data || r.data === data));
    },
    async reservaObter(empresaId, id) { return obterReserva(empresaId, id); },
    // Reservas confirmadas da empresa (menos `ignorarId`): base para calcular mesas livres e o mapa.
    async reservaConfirmadas(empresaId, ignorarId) {
      return [...reservas.values()].filter((r) => r.empresaId === empresaId && r.status === 'confirmada' && r.id !== ignorarId);
    },
    // ATÔMICA. Reserva a primeira mesa livre da lista `candidatas` ([{ mesaId, ambiente }], em ordem de preferência):
    //   1) se a chave de idempotência já tem resposta, devolve { criada: false, resposta };
    //   2) rechecando a sobreposição agora, insere a reserva na primeira candidata livre e guarda a resposta da chave;
    //   3) se todas foram tomadas nesse meio-tempo, devolve { conflito: true } (nada gravado).
    async reservaCriar({ empresaId, chave, candidatas, reserva }) {
      const antiga = chave ? idemObter(empresaId, chave) : null;
      if (antiga) return { criada: false, resposta: antiga };
      for (const c of candidatas) {
        if (!mesaExiste(empresaId, c.mesaId, c.ambiente) || ocupada(empresaId, c.mesaId, reserva.inicio, reserva.fim)) continue;
        const r = inserirReserva(empresaId, { mesaId: c.mesaId, ambiente: c.ambiente, ...reserva, status: 'confirmada' });
        const resposta = { status: 'confirmada', reservaId: r.id, mesa: r.mesaId, ambiente: r.ambiente };
        if (chave) idemGravar(empresaId, chave, resposta);
        return { criada: true, resposta, reserva: r };
      }
      return { conflito: true };
    },
    // Guarda a resposta de uma chave de idempotência (usada para a resposta "indisponivel", que não grava reserva).
    async idempotenciaObter(empresaId, chave) { return idemObter(empresaId, chave); },
    async idempotenciaGravar(empresaId, chave, resposta) { idemGravar(empresaId, chave, resposta); },
    // Quantas respostas de idempotência a empresa guarda agora (inclui as ainda não varridas por expiração).
    async idempotenciaTamanho(empresaId) { const m = idempotencia.get(empresaId); return m ? m.size : 0; },
    // ATÔMICA. Muda pessoas/data/horário/mesa de uma reserva confirmada, rechecando a sobreposição. cliente: campos de nome/contato
    // ('' apaga o campo). { ok: true, reserva } | { ok: false, motivo: 'conflito' }
    async reservaEditar({ empresaId, id, dados, cliente }) {
      const r = obterReserva(empresaId, id);
      if (!r || r.status !== 'confirmada' || !mesaExiste(empresaId, dados.mesaId, dados.ambiente)
        || ocupada(empresaId, dados.mesaId, dados.inicio, dados.fim, id)) return { ok: false, motivo: 'conflito' };
      Object.assign(r, dados, cliente || {});
      for (const k of Object.keys(cliente || {})) if (cliente[k] === '') delete r[k];
      return { ok: true, reserva: r };
    },
    // ATÔMICA. Cancela (libera a mesa). Devolve a reserva.
    async reservaCancelar(empresaId, id) {
      const r = obterReserva(empresaId, id);
      if (!r) return null; // excluída em paralelo
      r.status = 'cancelada';
      return r;
    },
    // Contrato A. Exclui em definitivo só reserva cancelada; o código continua emitido (nunca reaproveitado).
    // { ok: true, reserva: instantâneo } | { erro: 'nao_encontrada' } | { erro: 'reserva_ativa' }
    async reservaExcluir(empresaId, reservaId) {
      const r = obterReserva(empresaId, reservaId);
      if (!r) return { erro: 'nao_encontrada' };
      if (r.status === 'confirmada') return { erro: 'reserva_ativa' };
      const codigos = codigosPorEmpresa.get(empresaId);
      reservas.delete(codigos.get(reservaId));
      codigos.set(reservaId, null);
      return { ok: true, reserva: { ...r } };
    },
    // ATÔMICA. Reativa rechecando a sobreposição. { ok: true, reserva } | { ok: false, motivo: 'conflito' }
    async reservaReativar(empresaId, id) {
      const r = obterReserva(empresaId, id);
      if (!r) return { ok: false, motivo: 'conflito' };
      if (r.status === 'confirmada') return { ok: true, reserva: r };
      if (r.mesaId == null || !mesaExiste(empresaId, r.mesaId, r.ambiente) || ocupada(empresaId, r.mesaId, r.inicio, r.fim, id)) return { ok: false, motivo: 'conflito' };
      r.status = 'confirmada';
      return { ok: true, reserva: r };
    },

    // ---------- base de conhecimento ----------
    async conhecimentoListar(empresaId) { return empresas.get(empresaId).conhecimento; },
    async conhecimentoObter(empresaId, id) { return empresas.get(empresaId).conhecimento.find((x) => x.id === id) || null; },
    // ATÔMICA (id sequencial + limite). { ok: true, item } | { ok: false, motivo: 'limite' }
    async conhecimentoCriar(empresaId, item, maxItens) {
      const e = empresas.get(empresaId);
      if (e.conhecimento.length >= maxItens) return { ok: false, motivo: 'limite' };
      const novo = { id: e.proxConhecimento, ...item };
      e.proxConhecimento += 1;
      e.conhecimento.push(novo);
      return { ok: true, item: novo };
    },
    // `mudancas` entram por cima do item; chave com valor undefined é removida. Devolve o item ou null.
    async conhecimentoEditar(empresaId, id, mudancas) {
      const item = empresas.get(empresaId).conhecimento.find((x) => x.id === id);
      if (!item) return null;
      for (const [k, v] of Object.entries(mudancas)) { if (v === undefined) delete item[k]; else item[k] = v; }
      return item;
    },
    async conhecimentoExcluir(empresaId, id) {
      const e = empresas.get(empresaId);
      const item = e.conhecimento.find((x) => x.id === id) || null;
      if (item) e.conhecimento = e.conhecimento.filter((x) => x.id !== id);
      return item;
    },

    // ---------- histórico (só acrescenta; não existe operação para alterar ou apagar eventos) ----------
    async historicoAcrescentar(ev) {
      const e = congelar({ seq: historico.length + 1, boot, quando: new Date(p.agora()).toISOString(), ...JSON.parse(JSON.stringify(ev)) });
      historico.push(e);
      if (sink) sink(e); // sumidouro de auditoria injetado pelo adaptador (arquivo, fila...); o núcleo só chama sink(evento)
      return e;
    },
    async historicoListar(empresaId, { entidade, entidadeId, limite } = {}) {
      const n = Math.min(Math.max(Number(limite) || 200, 1), 1000);
      return historico
        .filter((e) => e.empresaId === empresaId && (!entidade || e.entidade === entidade) && (!entidadeId || String(e.entidadeId) === String(entidadeId)))
        .slice(-n)
        .reverse();
    },
    async historicoObter(empresaId, seq) { return historico.find((e) => e.seq === seq && e.empresaId === empresaId) || null; },
    async historicoDesfeito(empresaId, seq) { return historico.some((e) => e.empresaId === empresaId && e.acao === 'desfeita' && e.refSeq === seq); },
    async historicoExcluidas() { return historico.filter((e) => e.acao === 'excluida' && e.entidade === 'empresa').reverse(); },

    // ---------- acesso (contrato F) ----------
    async workspaceIdPorNicochat(nicochatId) {
      const v = nicochatDe(nicochatId);
      if (v === null) return null;
      for (const [empresa, x] of nicochat) if (x === v) return empresa;
      return null;
    },
    async empresaNicochatObter(empresa) { return nicochat.get(empresa) ?? null; },
    async empresaNicochatDefinir(empresa, nicochatId) {
      const v = nicochatDe(nicochatId);
      if (!empresas.has(empresa)) return { erro: 'nao_encontrado' };
      if (v !== null && [...nicochat].some(([e, x]) => x === v && e !== empresa)) return { erro: 'nicochat_em_uso' };
      if (v === null) nicochat.delete(empresa); else nicochat.set(empresa, v);
      return { ok: true };
    },
    async membroCriar(empresa, { id, email, nome, papel, senhaHash, salt, iteracoes }) {
      const cred = credencialDeAcesso({ senhaHash, salt, iteracoes });
      const mail = emailDeAcesso(email);
      const papelFinal = papelDeAcesso(papel);
      if (!empresas.has(empresa)) throw new Error('empresa inexistente');
      const lista = membrosDe(empresa);
      if ([...lista.values()].some((m) => m.email === mail)) return { erro: 'email_duplicado' };
      const m = { id: id ?? p.uuid(), email: mail, nome, papel: papelFinal, ativo: true, ...cred, ultimoLogin: null };
      lista.set(m.id, m);
      return membroPublico(m);
    },
    async membroPorEmail(empresa, email) {
      const mail = emailDeAcesso(email);
      return membroCompleto([...(membros.get(empresa)?.values() || [])].find((m) => m.email === mail) || null);
    },
    async membroObter(empresa, id) { return membroCompleto(membros.get(empresa)?.get(id) || null); },
    async membroListar(empresa) { return [...(membros.get(empresa)?.values() || [])].map(membroPublico); },
    async membroAtualizar(empresa, id, { nome, papel, ativo } = {}) {
      const m = membros.get(empresa)?.get(id);
      if (!m) return null;
      if (nome !== undefined) m.nome = nome;
      if (papel !== undefined) m.papel = papelDeAcesso(papel);
      if (ativo !== undefined) m.ativo = Boolean(ativo);
      return membroPublico(m);
    },
    async membroSenhaDefinir(empresa, id, { nome, ...cred } = {}) {
      const c = credencialDeAcesso(cred);
      if (c.senhaHash === null) throw new Error('credencial vazia');
      const m = membros.get(empresa)?.get(id);
      if (!m) return false;
      Object.assign(m, c);
      if (nome !== undefined) m.nome = nome; // senha e nome na mesma operação
      return true;
    },
    async membroNomeDefinir(empresa, id, nome) {
      const m = membros.get(empresa)?.get(id);
      if (!m) return null;
      m.nome = nome;
      return membroPublico(m);
    },
    async membroLoginMarcar(empresa, id, iso) { const m = membros.get(empresa)?.get(id); if (m) m.ultimoLogin = iso; },
    async membroRemover(empresa, id) {
      if (!membros.get(empresa)?.delete(id)) return false;
      cascataDoMembro(empresa, id);
      return true;
    },
    async admEmailExiste(email) { return admEmails.has(emailDeAcesso(email)); },
    async admEmailAdicionar(email) { admEmails.add(emailDeAcesso(email)); },
    async tokenSenhaCriar(empresa, { id, membroId, tipo, tokenHash, expiraEm }) {
      if (!membros.get(empresa)?.has(membroId)) throw new Error('membro inexistente nesta empresa');
      if (!['convite', 'redefinicao'].includes(tipo)) throw new Error('tipo de token inválido');
      if (tokensSenha.has(tokenHash)) throw new Error('token duplicado');
      tokensSenha.set(tokenHash, { id: id ?? p.uuid(), empresa, membroId, tipo, expiraEm, usadoEm: null });
    },
    async tokensSenhaInvalidar(empresa, membroId) {
      for (const [h, t] of tokensSenha) if (t.empresa === empresa && t.membroId === membroId && !t.usadoEm) tokensSenha.delete(h);
    },
    async tokenSenhaConsumir(tokenHash, agoraIso) {
      const t = tokensSenha.get(tokenHash);
      if (!t || t.usadoEm || !(t.expiraEm > agoraIso)) return null;
      t.usadoEm = agoraIso;
      return { workspaceId: t.empresa, membroId: t.membroId, tipo: t.tipo };
    },
    async acessoSessaoCriar(empresa, { tokenHash, membroId = null, email, papel, criadaEm, expiraEm }) {
      if (!empresas.has(empresa)) throw new Error('empresa inexistente');
      if (membroId !== null && !membros.get(empresa)?.has(membroId)) throw new Error('membro inexistente nesta empresa');
      sessoesAcesso.set(tokenHash, { empresa, membroId, email: emailDeAcesso(email), papel: papelDeAcesso(papel), criadaEm, expiraEm, reautenticadoEm: null });
    },
    // Sessão expirada já volta null. `nome` é o nome de tratamento do membro (ou o e-mail, se a sessão não tem membro).
    async acessoSessaoPorHash(tokenHash) {
      const x = sessoesAcesso.get(tokenHash);
      if (!x || x.expiraEm <= new Date(p.agora()).toISOString()) return null;
      const nome = x.membroId ? membros.get(x.empresa)?.get(x.membroId)?.nome ?? x.email : x.email;
      return { workspaceId: x.empresa, membroId: x.membroId, email: x.email, nome, papel: x.papel, criadaEm: x.criadaEm, expiraEm: x.expiraEm, reautenticadoEm: x.reautenticadoEm };
    },
    async acessoSessaoReautenticar(tokenHash, iso) { const x = sessoesAcesso.get(tokenHash); if (x) x.reautenticadoEm = iso; },
    async acessoSessaoRemover(tokenHash) { sessoesAcesso.delete(tokenHash); },
    async acessoSessoesRemoverDoMembro(empresa, membroId, exceto = null) {
      for (const [h, x] of sessoesAcesso) if (x.empresa === empresa && x.membroId === membroId && h !== exceto) sessoesAcesso.delete(h);
    },
    async acessoSessoesExpiradasRemover(agoraIso) { for (const [h, x] of sessoesAcesso) if (x.expiraEm <= agoraIso) sessoesAcesso.delete(h); },
    // `ate` em milissegundos, como em tentativasAdmin.
    async tentativasLoginObter(empresa, email) { const t = tentativasLogin.get(`${empresa}\n${emailDeAcesso(email)}`); return t ? { ...t } : null; },
    async tentativasLoginRegistrar(empresa, email, { n, ate }) { tentativasLogin.set(`${empresa}\n${emailDeAcesso(email)}`, { n, ate }); },
    async tentativasLoginLimpar(empresa, email) { tentativasLogin.delete(`${empresa}\n${emailDeAcesso(email)}`); },

    // ---------- exclusão de empresa ----------
    // ATÔMICA. Apaga a empresa com tudo o que é dela (reservas, chaves de idempotência, conhecimento, chave de API)
    // e grava o evento de auditoria junto. Devolve o evento gravado.
    async empresaExcluir(id, evento) {
      empresas.delete(id);
      for (const u of usuarios.values()) u.empresas.delete(id);
      const codigos = codigosPorEmpresa.get(id);
      for (const [codigo, uuid] of codigos || []) {
        reservas.delete(uuid);
        codigos.set(codigo, null);
      }
      idempotencia.delete(id);
      nicochat.delete(id);
      membros.delete(id);
      for (const [h, t] of tokensSenha) if (t.empresa === id) tokensSenha.delete(h);
      for (const [h, x] of sessoesAcesso) if (x.empresa === id) sessoesAcesso.delete(h);
      for (const k of tentativasLogin.keys()) if (k.startsWith(`${id}\n`)) tentativasLogin.delete(k);
      return this.historicoAcrescentar(evento);
    },
    // Bloqueio por tentativas erradas da senha do administrador (n erros, bloqueado até `ate` em ms).
    async tentativasAdminObter() { return { ...tentativasAdmin }; },
    async tentativasAdminGravar(t) { tentativasAdmin = { n: t.n, ate: t.ate }; },
  };
}
