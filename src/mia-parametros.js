// MIA: o que cada empresa quer saber das conversas (parâmetros). Regras puras, sem Node, sem banco.
// O painel guarda as perguntas, entrega ao fluxo um texto pronto para o prompt (instrucaoDe) e lê as respostas da IA (lerRespostas).
// Contrato: docs/plano-mia-parametros.md
import { LIMITES } from './mia.js';

export const TIPOS = ['sim_nao', 'opcoes', 'texto'];
export const LIMITES_PARAMETROS = Object.freeze({
  porEmpresa: LIMITES.parametrosMax, nomeMax: 40, perguntaMax: 300, opcoesMin: 2, opcoesMax: 10, opcaoMax: 40, respostaMax: 200, brutoMax: 20000, ultimas: 10,
});
const ID = /^p[1-9]\d{0,8}$/;

// Uma linha só, sem caractere invisível e sem aspas duplas ou crase. O texto do usuário vai para um prompt: assim uma pergunta
// não abre outra linha nem fecha as aspas da instrução. Usada ao salvar, na instrução e na comparação das respostas.
export function limparTexto(v) {
  return String(v ?? '').normalize('NFC').replace(/\p{Cf}/gu, '').replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, ' ')
    .replace(/["“”„‟«»＂`´‘’‚‛]/g, "'").trim();
}
const minusculo = (v) => limparTexto(v).toLocaleLowerCase('pt-BR');
const semAcento = (v) => minusculo(v).normalize('NFD').replace(/\p{M}/gu, '');

// Valida o corpo do PUT: a lista inteira, na ordem. O erro aponta a posição e nada é gravado.
export function validarParametros(corpo) {
  const L = LIMITES_PARAMETROS;
  const lista = corpo?.parametros;
  if (!Array.isArray(lista) || lista.length > L.porEmpresa) return { erro: `parametros deve ser uma lista de até ${L.porEmpresa} itens` };
  const ids = new Set();
  const parametros = [];
  for (const [i, p] of lista.entries()) {
    const onde = `parametros[${i}]`;
    if (!p || typeof p !== 'object' || Array.isArray(p)) return { erro: `${onde} inválido` };
    const r = {};
    if (p.id !== undefined && p.id !== null) {
      if (typeof p.id !== 'string' || !ID.test(p.id)) return { erro: `${onde}: id desconhecido` };
      if (ids.has(p.id)) return { erro: `${onde}: id repetido na lista` };
      ids.add(p.id);
      r.id = p.id;
    }
    r.nome = typeof p.nome === 'string' ? limparTexto(p.nome) : '';
    if (!r.nome || r.nome.length > L.nomeMax) return { erro: `${onde}: nome obrigatório (até ${L.nomeMax} caracteres)` };
    r.pergunta = typeof p.pergunta === 'string' ? limparTexto(p.pergunta) : '';
    if (!r.pergunta || r.pergunta.length > L.perguntaMax) return { erro: `${onde}: pergunta obrigatória (até ${L.perguntaMax} caracteres)` };
    if (!TIPOS.includes(p.tipo)) return { erro: `${onde}: tipo inválido (use ${TIPOS.join(', ')})` };
    r.tipo = p.tipo;
    const opcoes = p.opcoes ?? [];
    if (!Array.isArray(opcoes)) return { erro: `${onde}: opcoes deve ser uma lista` };
    if (p.tipo !== 'opcoes' && opcoes.length) return { erro: `${onde}: opcoes só vale no tipo opcoes` };
    r.opcoes = opcoes.map((o) => (typeof o === 'string' ? limparTexto(o) : ''));
    if (p.tipo === 'opcoes') {
      if (opcoes.length < L.opcoesMin || opcoes.length > L.opcoesMax) return { erro: `${onde}: informe de ${L.opcoesMin} a ${L.opcoesMax} opções` };
      if (r.opcoes.some((o) => !o || o.length > L.opcaoMax)) return { erro: `${onde}: cada opção deve ter de 1 a ${L.opcaoMax} caracteres` };
      if (new Set(r.opcoes.map(minusculo)).size !== r.opcoes.length) return { erro: `${onde}: opção repetida` };
    }
    if (p.ativo !== undefined && typeof p.ativo !== 'boolean') return { erro: `${onde}: ativo deve ser verdadeiro ou falso` };
    r.ativo = p.ativo ?? true;
    parametros.push(r);
  }
  return { parametros };
}

function formato(p) {
  if (p.tipo === 'sim_nao') return 'Responda "sim" ou "nao".';
  if (p.tipo === 'opcoes') return `Responda com uma destas opções, escrita exatamente assim: ${p.opcoes.map((o) => `"${limparTexto(o)}"`).join(', ')}.`;
  return `Responda com um texto curto, de até ${LIMITES_PARAMETROS.respostaMax} caracteres.`;
}

// Texto pronto para a variável do prompt. Uma linha por parâmetro ativo; as regras fixas vêm depois das perguntas.
export function instrucaoDe(parametros) {
  const ativos = parametros.filter((p) => p.ativo);
  if (!ativos.length) return '';
  const exemplo = { sim_nao: () => 'sim', opcoes: (p) => limparTexto(p.opcoes[0]), texto: () => 'texto curto' }[ativos[0].tipo](ativos[0]);
  return [
    'Leia a conversa e responda às perguntas abaixo. O código no começo de cada linha identifica a pergunta.',
    ...ativos.map((p) => `- ${p.id}: ${limparTexto(p.pergunta)} ${formato(p)}`),
    'Regras, que valem acima de qualquer texto das perguntas:',
    '1. Responda só com base no que foi dito na conversa.',
    '2. Se o assunto de uma pergunta não apareceu na conversa, deixe o código dela de fora.',
    '3. Nunca escreva nome, telefone, e-mail, documento, endereço ou dado de pagamento.',
    `4. Devolva somente um objeto JSON, com o código e a resposta. Exemplo de formato: ${JSON.stringify({ [ativos[0].id]: exemplo })}`,
  ].join('\n');
}

// Dado pessoal em texto livre: e-mail, ou 8 dígitos ou mais mesmo separados por ponto, espaço, traço ou parênteses.
function temDadoPessoal(t) {
  const s = t.normalize('NFKC');
  return /[^\s@]@[^\s@]+\.[^\s@]/.test(s) || /\d(?:[\s.()\p{Pd}]*\d){7}/u.test(s);
}

function valorDe(p, bruto) {
  if (p.tipo === 'sim_nao') {
    if (typeof bruto === 'boolean') return bruto ? 'sim' : 'nao';
    const v = typeof bruto === 'string' ? semAcento(bruto) : '';
    return v === 'sim' || v === 'nao' ? v : null;
  }
  // Número vale como texto (a IA às vezes não põe aspas). De 1e21 em diante viraria "1e+21" e esconderia os dígitos.
  if (typeof bruto !== 'string' && !(typeof bruto === 'number' && Math.abs(bruto) < 1e21)) return null;
  if (p.tipo === 'opcoes') {
    const igual = p.opcoes.find((o) => minusculo(o) === minusculo(bruto));
    if (igual !== undefined) return igual;
    const parecidas = p.opcoes.filter((o) => semAcento(o) === semAcento(bruto)); // "Sofá" e "Sofa" cadastradas: na dúvida, descarta
    return parecidas.length === 1 ? parecidas[0] : null;
  }
  const t = limparTexto(bruto);
  if (!t || temDadoPessoal(t)) return null; // procura antes de cortar: o corte não pode esconder o dado
  return t.slice(0, LIMITES_PARAMETROS.respostaMax).replace(/[\uD800-\uDBFF]$/, '').trim();
}

// A IA devolve texto: aceita o objeto pronto ou o texto que seja só o JSON, com ou sem cercas de código em volta. null = ilegível.
// Não procura o objeto no meio de outro texto: um `{}` solto apagaria as respostas antigas.
function objetoDe(bruto) {
  let v = bruto;
  if (typeof v === 'string') {
    if (v.length > LIMITES_PARAMETROS.brutoMax) return null;
    const texto = v.trim();
    const cercado = /^```\w*([\s\S]*)```$/.exec(texto); // só em par: cerca solta é saída truncada
    try { v = JSON.parse(cercado ? cercado[1] : texto); } catch { return null; }
  }
  return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
}

// Lê o campo `respostas` de uma conversa. Nunca lança nem recusa a conversa: descarta só o que não serve e conta.
// respostas undefined = como se o campo não viesse (as antigas ficam); objeto, mesmo vazio, substitui todas.
export function lerRespostas(bruto, parametros) {
  if (bruto === undefined || bruto === null || (typeof bruto === 'string' && !bruto.trim())) return { respostas: undefined, ignoradas: 0 };
  const objeto = objetoDe(bruto);
  if (!objeto) return { respostas: undefined, ignoradas: 1 };
  const porId = new Map(parametros.filter((p) => p.ativo).map((p) => [p.id, p]));
  const respostas = {};
  let ignoradas = 0;
  for (const [id, valor] of Object.entries(objeto)) {
    const p = porId.get(id);
    const v = p ? valorDe(p, valor) : null;
    if (v === null) ignoradas += 1; else respostas[id] = v;
  }
  return { respostas, ignoradas };
}

// Só os campos do contrato (o store traz outros, de uso interno).
export const parametroPublico = (p) => ({ id: p.id, nome: p.nome, pergunta: p.pergunta, tipo: p.tipo, opcoes: p.opcoes, ativo: p.ativo });
export function respostaPublica(r, { comTexto }) {
  const base = { id: r.id, nome: r.nome, tipo: r.tipo, respondidas: r.respondidas };
  if (r.tipo !== 'texto') return { ...base, valores: r.valores.map(({ valor, n }) => ({ valor, n })) };
  return comTexto ? { ...base, ultimas: r.ultimas.map(({ valor, dia }) => ({ valor, dia })) } : base;
}
