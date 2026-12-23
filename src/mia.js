// MIA (feature 008): regras puras do módulo de análise de conversas. Sem Node, sem banco, sem relógio próprio.
// Validação do lote enviado pelo NicoChat, contagem de termos, contato protegido, períodos, taxas e níveis de acesso.
// Contrato HTTP: _reversa_forward/008-mia-modo-inteligente-analise/interfaces/mia-http.md
import { parede } from './tempo.js';
import { ehAdm, ehGestor } from './usuarios.js';

export const CANAIS = ['whatsapp', 'instagram', 'messenger', 'web', 'outro'];
export const DESFECHOS = ['concluiu', 'desistiu', 'reclamou', 'em_andamento'];
export const LIMITES = Object.freeze({
  conversasPorLote: 50, idMax: 80, motivoMax: 120, resumoMax: 500, mensagensMax: 100000,
  termosPorConversa: 30, termosEnviados: 50, termoMin: 3, termoMax: 40, textosMax: 20, textoMax: 2000, contagemMax: 1000,
  periodoMaxDias: 365, periodoPadraoDias: 30, retencaoMin: 30, retencaoMax: 730, retencaoPadrao: 180,
  descricaoAcaoMax: 500, responsavelMax: 80, paginaConversas: 50, rankingUsuarios: 10, palavrasPadrao: 30, palavrasMax: 100,
  retencaoPorChamada: 500, apagadosDias: 40, parametrosMax: 10,
});

// ---------- níveis de acesso (a MIA tem a sua tabela: não mexe em src/permissoes.js nem em permissoes.rs) ----------
// 'ingestao' = chave `k1_…` da empresa (envia conversas, lê os parâmetros ativos e roda o Vigia); 'adm' = camada ADM e token de integração;
// 'gestor' = camada Gestor e token de cliente; 'equipe' = camada Equipe (só números e rankings).
export function nivelMia(papel) {
  if (papel === 'chat') return 'ingestao';
  if (ehAdm(papel)) return 'adm';
  if (ehGestor(papel) || papel === 'cliente') return 'gestor';
  return 'equipe';
}
const ACOES = Object.freeze({
  ligar: ['adm'],
  enviar: ['adm', 'gestor', 'ingestao'],
  buscar: ['adm', 'gestor'],
  ver: ['adm', 'gestor', 'equipe'],
  conversas: ['adm', 'gestor'],
  acoes: ['adm', 'gestor'],
  apagarContato: ['adm', 'gestor'],
  lerParametros: ['adm', 'gestor', 'ingestao'],
  salvarParametros: ['adm', 'gestor'],
  configurarVigia: ['adm', 'gestor'],
  rodarVigia: ['ingestao'], // só o fluxo: uma rodada pedida por pessoa tomaria a vez dele
});
export const miaPode = (papel, acao) => (ACOES[acao] ?? []).includes(nivelMia(papel));

// ---------- texto ----------
const limpar = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

// Palavras vazias do português que não dizem nada numa análise de conversa.
const STOPWORDS = new Set(`a o as os um uma uns umas de do da dos das em no na nos nas por pelo pela pelos pelas para pra com sem sob sobre
  entre até ate e ou mas que se como quando onde porque porquê pois então entao já ja não nao sim também tambem muito muita muitos muitas
  mais menos bem mal só so aqui ali lá la isso isto aquilo esse essa esses essas este esta estes estas aquele aquela ele ela eles elas eu tu
  você voce vocês voces nós nos meu minha meus minhas seu sua seus suas teu tua nosso nossa me te lhe lhes ser são sao era foi vai vou vamos
  tem têm ter tinha tenho temos está esta estou estão estao estava estar fica ficar faz fazer fiz fez pode posso podem quero queria quer
  gostaria favor obrigado obrigada olá ola oi bom boa dia tarde noite ok certo ainda sempre nunca todo toda todos todas cada outro outra
  outros outras mesmo mesma coisa ao aos à às num numa nuns numas dele dela deles delas desse dessa disso nisso nesse nessa neste nesta
  aí ai né ne tá ta`.split(/\s+/).filter(Boolean));

const TERMO = /^\p{L}[\p{L}\p{N}-]*$/u;
function normalizarTermo(t) {
  const termo = limpar(t).toLocaleLowerCase('pt-BR');
  if (termo.length < LIMITES.termoMin || termo.length > LIMITES.termoMax || !TERMO.test(termo) || STOPWORDS.has(termo)) return null;
  return termo;
}

// Motivo canônico: "PREÇO", "preço" e "Preço" viram o mesmo "Preço". Assim agrupar e filtrar é comparação exata,
// igual em memória, SQLite e D1 (o LOWER do SQL só trata ASCII).
export function motivoCanonico(m) {
  const t = limpar(m).toLocaleLowerCase('pt-BR');
  return t ? t.charAt(0).toLocaleUpperCase('pt-BR') + t.slice(1) : '';
}

// Conta as palavras de textos que serão descartados. Nada do texto é guardado: só o termo e a contagem.
export function contarTermos(textos) {
  const total = new Map();
  for (const texto of textos) {
    for (const palavra of String(texto).split(/[^\p{L}\p{N}-]+/u)) {
      const termo = normalizarTermo(palavra);
      if (termo) total.set(termo, (total.get(termo) ?? 0) + 1);
    }
  }
  return total;
}

// ---------- contato protegido ----------
// Telefone vira só dígitos (assim +55 (11) 9… e 5511… são o mesmo contato); outro identificador, minúsculo.
export function normalizarContato(c) {
  const t = limpar(c);
  return /^[+\d\s().-]+$/.test(t) ? t.replace(/\D/g, '') : t.toLocaleLowerCase('pt-BR');
}
export const contatoFinal = (c) => normalizarContato(c).replace(/[^\p{L}\p{N}]/gu, '').slice(-4);
export const contatoMascarado = (final) => (final ? `…${final}` : '…');
export const hashContato = (plat, salt, contato) => plat.sha256Hex(`${salt}:${normalizarContato(contato)}`);

// ---------- datas ----------
const DIA = /^\d{4}-\d{2}-\d{2}$/;
const diaValido = (s) => DIA.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);
export const somarDias = (dia, n) => new Date(Date.parse(`${dia}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const diasEntre = (de, ate) => Math.round((Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / 86400000);
export const diaDoInstante = (ms, fuso) => parede(ms, fuso).data;

// Período da consulta, em dias do fuso da empresa. Padrão: últimos 30 dias, no máximo 365.
export function periodoDe(consulta, hoje) {
  const ate = consulta.ate ?? hoje;
  const de = consulta.de ?? somarDias(ate, -(LIMITES.periodoPadraoDias - 1));
  if (!diaValido(de) || !diaValido(ate)) return { erro: 'período inválido (use de e ate no formato AAAA-MM-DD)' };
  if (de > ate) return { erro: 'o início do período vem depois do fim' };
  if (diasEntre(de, ate) + 1 > LIMITES.periodoMaxDias) return { erro: `período grande demais (máximo ${LIMITES.periodoMaxDias} dias)` };
  return { de, ate };
}
export function diasDoPeriodo(de, ate) {
  const dias = [];
  for (let d = de; d <= ate; d = somarDias(d, 1)) dias.push(d);
  return dias;
}

// ---------- ingestão ----------
function instanteIso(valor, campo) {
  const ms = typeof valor === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(valor) ? Date.parse(valor) : NaN;
  if (Number.isNaN(ms)) return { erro: `${campo} inválido (use data e hora em ISO 8601)` };
  return { ms, iso: new Date(ms).toISOString() };
}

function validarTermos(c, onde) {
  const total = new Map();
  if (c.termos !== undefined) {
    if (!Array.isArray(c.termos) || c.termos.length > LIMITES.termosEnviados) return { erro: `${onde}: termos inválido (lista de até ${LIMITES.termosEnviados})` };
    for (const t of c.termos) {
      const termo = t && typeof t === 'object' ? normalizarTermo(t.termo) : null;
      if (!termo || !Number.isInteger(t.n) || t.n < 1 || t.n > LIMITES.contagemMax) return { erro: `${onde}: termo inválido` };
      total.set(termo, (total.get(termo) ?? 0) + t.n);
    }
  }
  if (c.textos !== undefined) {
    if (!Array.isArray(c.textos) || c.textos.length > LIMITES.textosMax || c.textos.some((x) => typeof x !== 'string' || x.length > LIMITES.textoMax)) {
      return { erro: `${onde}: textos inválido (até ${LIMITES.textosMax} textos de ${LIMITES.textoMax} caracteres)` };
    }
    for (const [termo, n] of contarTermos(c.textos)) total.set(termo, Math.min(LIMITES.contagemMax, (total.get(termo) ?? 0) + n));
  }
  // Fica com os mais frequentes (empate: ordem alfabética), para o resultado não depender da ordem do envio.
  return { termos: [...total].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, LIMITES.termosPorConversa).map(([termo, n]) => ({ termo, n })) };
}

// Valida o corpo de POST /mia/conversas. Tudo ou nada: o primeiro erro aponta a posição e nada é gravado.
// Devolve conversas normalizadas (ainda com `contato` bruto: quem grava troca por hash e 4 dígitos e descarta o bruto).
export function validarLote(corpo, fuso) {
  const lista = corpo?.conversas;
  if (!Array.isArray(lista) || lista.length < 1 || lista.length > LIMITES.conversasPorLote) {
    return { erro: `conversas deve ser uma lista de 1 a ${LIMITES.conversasPorLote}` };
  }
  const vistos = new Set();
  const conversas = [];
  for (const [i, c] of lista.entries()) {
    const onde = `conversas[${i}]`;
    if (!c || typeof c !== 'object' || Array.isArray(c)) return { erro: `${onde} inválida` };
    const id = limpar(c.id);
    if (!id || id.length > LIMITES.idMax) return { erro: `${onde}: id obrigatório (até ${LIMITES.idMax} caracteres)` };
    if (vistos.has(id)) return { erro: `${onde}: id repetido no lote` };
    vistos.add(id);
    const canal = typeof c.canal === 'string' ? c.canal.trim().toLowerCase() : '';
    if (!CANAIS.includes(canal)) return { erro: `${onde}: canal inválido (use ${CANAIS.join(', ')})` };
    if (!DESFECHOS.includes(c.desfecho)) return { erro: `${onde}: desfecho inválido (use ${DESFECHOS.join(', ')})` };
    const inicio = instanteIso(c.inicio, `${onde}: inicio`);
    if (inicio.erro) return { erro: inicio.erro };
    let fim = null;
    if (c.fim !== undefined && c.fim !== null) {
      const f = instanteIso(c.fim, `${onde}: fim`);
      if (f.erro) return { erro: f.erro };
      if (f.ms < inicio.ms) return { erro: `${onde}: fim antes do início` };
      fim = f.iso;
    }
    const mensagens = c.mensagens === undefined ? 0 : c.mensagens;
    if (!Number.isInteger(mensagens) || mensagens < 0 || mensagens > LIMITES.mensagensMax) return { erro: `${onde}: mensagens inválido` };
    const motivo = c.motivo === undefined || c.motivo === null ? null : motivoCanonico(c.motivo);
    if (motivo !== null && motivo.length > LIMITES.motivoMax) return { erro: `${onde}: motivo grande demais (máximo ${LIMITES.motivoMax})` };
    const resumo = c.resumo === undefined || c.resumo === null ? null : limpar(c.resumo);
    if (resumo !== null && resumo.length > LIMITES.resumoMax) return { erro: `${onde}: resumo grande demais (máximo ${LIMITES.resumoMax})` };
    if (typeof c.contato !== 'string' && typeof c.contato !== 'number') return { erro: `${onde}: contato obrigatório` };
    const contato = String(c.contato);
    if (!normalizarContato(contato)) return { erro: `${onde}: contato obrigatório` };
    const t = validarTermos(c, onde);
    if (t.erro) return { erro: t.erro };
    conversas.push({ id, canal, inicio: inicio.iso, fim, dia: diaDoInstante(inicio.ms, fuso), mensagens, desfecho: c.desfecho,
      motivo: motivo || null, resumo: resumo || null, contato, termos: t.termos,
      ...(c.respostas !== undefined ? { respostas: c.respostas } : {}) }); // respostas ainda brutas: a rota lê com lerRespostas
  }
  return { conversas };
}

// ---------- liberação e ações de melhoria ----------
export function validarAcesso(corpo) {
  if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) return { erro: 'corpo inválido' };
  if (typeof corpo.ativo !== 'boolean') return { erro: 'ativo deve ser verdadeiro ou falso' };
  const r = { ativo: corpo.ativo };
  if (corpo.retencaoDias !== undefined) {
    if (!Number.isInteger(corpo.retencaoDias) || corpo.retencaoDias < LIMITES.retencaoMin || corpo.retencaoDias > LIMITES.retencaoMax) {
      return { erro: `retencaoDias deve ser um inteiro de ${LIMITES.retencaoMin} a ${LIMITES.retencaoMax}` };
    }
    r.retencaoDias = corpo.retencaoDias;
  }
  return r;
}

export function validarAcao(corpo, { parcial = false } = {}) {
  if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) return { erro: 'corpo inválido' };
  const r = {};
  if (!parcial || corpo.descricao !== undefined) {
    const d = limpar(corpo.descricao);
    if (!d || d.length > LIMITES.descricaoAcaoMax) return { erro: `descricao obrigatória (até ${LIMITES.descricaoAcaoMax} caracteres)` };
    r.descricao = d;
  }
  if (corpo.motivo !== undefined) {
    const m = motivoCanonico(corpo.motivo);
    if (m.length > LIMITES.motivoMax) return { erro: `motivo grande demais (máximo ${LIMITES.motivoMax})` };
    r.motivo = m || null;
  }
  if (corpo.responsavel !== undefined) {
    const p = limpar(corpo.responsavel);
    if (p.length > LIMITES.responsavelMax) return { erro: `responsavel grande demais (máximo ${LIMITES.responsavelMax})` };
    r.responsavel = p || null;
  }
  if (parcial && corpo.status !== undefined) {
    if (!['aberta', 'feita'].includes(corpo.status)) return { erro: 'status deve ser aberta ou feita' };
    r.status = corpo.status;
  }
  if (parcial && Object.keys(r).length === 0) return { erro: 'nenhum campo informado' };
  return r;
}

// ---------- números ----------
export function taxasDoFunil(f) {
  const t = f.total || 0;
  const taxa = (n) => (t ? Math.round((n / t) * 1000) / 10 : 0);
  return { concluiu: taxa(f.concluiu), desistiu: taxa(f.desistiu), reclamou: taxa(f.reclamou), emAndamento: taxa(f.emAndamento) };
}

// Preenche com zero os dias sem conversa, para o gráfico não pular datas.
export function completarSerie(linhas, de, ate) {
  const porDia = new Map(linhas.map((l) => [l.dia, l]));
  return diasDoPeriodo(de, ate).map((dia) => ({ dia, conversas: porDia.get(dia)?.conversas ?? 0, mensagens: porDia.get(dia)?.mensagens ?? 0 }));
}

export const conversaPublica = (c) => ({ id: c.id, canal: c.canal, inicio: c.inicio, fim: c.fim, dia: c.dia, mensagens: c.mensagens,
  desfecho: c.desfecho, motivo: c.motivo, resumo: c.resumo, contato: contatoMascarado(c.contatoFinal) });
