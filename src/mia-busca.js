// MIA: busca das conversas na plataforma (botão "Atualizar"). Só GET, sem dependência de Node: o `fetch` vem por
// parâmetro (`buscar`), o relógio por `agora` e o fuso por `fuso`. A chave nunca entra em mensagem de erro, log ou retorno.
// Contrato: docs/plano-mia-botao-buscar.md. As conversas saem prontas para `validarLote` (src/mia.js).
import { parede } from './tempo.js';

const BASE = 'https://app.nicochat.com/api'; // não usar o domínio .com.br: ele redireciona e a chave se perderia
export const LIMITES_BUSCA = Object.freeze({
  contatosPorPagina: 20, leiturasSimultaneas: 5, mensagensPorLeitura: 100, leiturasPorContato: 30,
  tempoMs: 10000, paginaMax: 1000, textosMax: 20, textoMax: 2000, idMax: 80, conversasMax: 50,
});

const MENSAGENS = Object.freeze({
  chave: 'O ChatFlow recusou a chave desta empresa.',
  limite: 'Muitas buscas seguidas. Tente de novo em alguns minutos.',
  indisponivel: 'Não foi possível buscar as conversas agora.',
});
export class ErroBusca extends Error {
  constructor(codigo) { super(MENSAGENS[codigo]); this.name = 'ErroBusca'; this.codigo = codigo; }
}

// JSON `{ "<id da empresa>": "<chave>" }` (segredo do Worker). Inválido, vazio ou empresa ausente = null, sem lançar.
export function chaveDaEmpresa(json, empresaId) {
  try {
    const mapa = typeof json === 'string' ? JSON.parse(json) : json;
    if (!mapa || typeof mapa !== 'object' || Array.isArray(mapa)) return null;
    if (typeof empresaId !== 'string' || !Object.hasOwn(mapa, empresaId)) return null;
    const chave = mapa[empresaId];
    return typeof chave === 'string' && chave.trim() ? chave.trim() : null;
  } catch { return null; }
}

// Instante (ms) da 00:00 do dia `dia` ('AAAA-MM-DD') no fuso: o primeiro minuto cujo dia de parede é esse.
function inicioDoDia(dia, fuso) {
  const base = Date.parse(`${dia}T00:00:00Z`);
  let t = base - 15 * 3600000;
  while (parede(t, fuso).data !== dia && t < base + 15 * 3600000) t += 15 * 60000;
  for (let i = 0; i < 15 && parede(t - 60000, fuso).data === dia; i++) t -= 60000;
  return t;
}
const somarDias = (dia, n) => new Date(Date.parse(`${dia}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

// GET com chave no cabeçalho, sem seguir redirecionamento e com tempo limite. Erros viram ErroBusca.
async function lerJson(buscar, caminho, params, chave, tempoMs) {
  const url = `${BASE}${caminho}?${new URLSearchParams(params)}`;
  const controle = new AbortController();
  const timer = setTimeout(() => controle.abort(), tempoMs);
  let resposta;
  try {
    resposta = await buscar(url, { method: 'GET', redirect: 'error', signal: controle.signal,
      headers: { Authorization: `Bearer ${chave}`, Accept: 'application/json' } });
    if (resposta.status === 401 || resposta.status === 403) throw new ErroBusca('chave');
    if (resposta.status === 429) throw new ErroBusca('limite');
    if (!resposta.ok) throw new ErroBusca('indisponivel');
    const corpo = await resposta.json();
    if (!corpo || typeof corpo !== 'object' || !Array.isArray(corpo.data)) throw new ErroBusca('indisponivel');
    return corpo.data;
  } catch (e) {
    throw e instanceof ErroBusca ? e : new ErroBusca('indisponivel'); // rede, tempo, redirecionamento, JSON ruim: nada do erro original passa
  } finally {
    clearTimeout(timer);
  }
}

const COMANDO = /^#\S+$/; // "#one", "#park": comando do robô, não é fala
const chaveMsg = (m) => (m.id !== undefined && m.id !== null ? `i${m.id}` : `t${m.ts}|${m.type}|${m.content ?? ''}`);
const valida = (m) => m && typeof m === 'object' && Number.isFinite(Number(m.ts)) && ['in', 'out', 'agent'].includes(m.type);

// Lê as mensagens de um contato desde `desde` (unix s). A ordem da API não é documentada: depois de um lote cheio
// (100), segue pelo lado em que a ordem do lote aponta, deduplicando por id, e para quando um lote não traz nada novo.
async function lerMensagens(buscar, chave, userNs, desdeS, tempoMs) {
  const vistas = new Map();
  let fim = null; // desc: end_time móvel; asc: start_time móvel
  let inicio = desdeS;
  let direcao = null;
  for (let i = 0; i < LIMITES_BUSCA.leiturasPorContato; i++) {
    const params = { user_ns: userNs, include_bot: '1', start_time: String(inicio), limit: String(LIMITES_BUSCA.mensagensPorLeitura) };
    if (fim !== null) params.end_time = String(fim);
    const lote = (await lerJson(buscar, '/subscriber/chat-messages', params, chave, tempoMs)).filter(valida);
    let novas = 0;
    for (const m of lote) { const k = chaveMsg(m); if (!vistas.has(k)) { vistas.set(k, { ...m, ts: Number(m.ts) }); novas++; } }
    if (lote.length < LIMITES_BUSCA.mensagensPorLeitura || novas === 0) break;
    const tempos = lote.map((m) => Number(m.ts));
    direcao ??= Number(lote[0].ts) > Number(lote[lote.length - 1].ts) ? 'desc' : 'asc';
    if (direcao === 'desc') fim = Math.min(...tempos); else inicio = Math.max(...tempos);
  }
  // A ordem da API não é documentada: ordena por tempo (empate: id), nunca confia na ordem recebida.
  return [...vistas.values()].sort((a, b) => a.ts - b.ts || (Number(a.id) - Number(b.id) || 0));
}

// Uma conversa por dia do fuso, só nos dias com fala do cliente. `mensagens` e inicio/fim contam TODAS as mensagens do dia
// (in, out, agent, inclusive comandos); só as falas do cliente que não são comando entram em `textos`.
// validarLote aceita no máximo 20 textos: ficam as 20 primeiras falas em ordem cronológica (o total segue em `mensagens`).
function conversasDoContato(user_ns, contato, mensagens, fuso) {
  const porDia = new Map();
  for (const m of mensagens) { // já em ordem cronológica
    const dia = parede(m.ts * 1000, fuso).data;
    if (!porDia.has(dia)) porDia.set(dia, []);
    porDia.get(dia).push(m);
  }
  const saida = [];
  for (const [dia, lista] of [...porDia].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const textos = lista
      .filter((m) => m.type === 'in' && typeof m.content === 'string' && m.content.trim() && !COMANDO.test(m.content.trim()))
      .map((m) => m.content.trim().slice(0, LIMITES_BUSCA.textoMax));
    if (!textos.length) continue; // sem fala do cliente (só robô, atendente ou comando): não vira conversa
    const id = `busca-${user_ns}-${dia}`;
    if (id.length > LIMITES_BUSCA.idMax) continue;
    saida.push({ id, canal: 'outro', contato, desfecho: 'em_andamento', mensagens: lista.length,
      inicio: new Date(lista[0].ts * 1000).toISOString(), fim: new Date(lista[lista.length - 1].ts * 1000).toISOString(),
      textos: textos.slice(0, LIMITES_BUSCA.textosMax) });
  }
  return saida;
}

// Uma página de contatos ativos e as conversas deles desde 00:00 de ontem no fuso da empresa.
// Devolve { proxima: número | null, contatos, conversas } ou lança ErroBusca (codigo: chave | limite | indisponivel).
export async function buscarPagina({ chave, pagina = 1, agora, fuso, buscar, tempoMs = LIMITES_BUSCA.tempoMs }) {
  if (typeof chave !== 'string' || !chave.trim() || /[\r\n\0]/.test(chave)) throw new ErroBusca('chave');
  const n = Number.isInteger(pagina) && pagina >= 1 && pagina <= LIMITES_BUSCA.paginaMax ? pagina : 1;
  const hoje = parede(agora, fuso).data;
  const desdeS = Math.floor(inicioDoDia(somarDias(hoje, -1), fuso) / 1000);
  const lista = await lerJson(buscar, '/subscribers', { is_interacted_in_last_24h: 'yes', limit: String(LIMITES_BUSCA.contatosPorPagina), page: String(n) }, chave, tempoMs);
  const contatos = lista.filter((s) => s && typeof s.user_ns === 'string' && s.user_ns);
  const resultados = new Array(contatos.length);
  let proximo = 0;
  let falha = null;
  const trabalhador = async () => {
    while (!falha && proximo < contatos.length) {
      const i = proximo++;
      const s = contatos[i];
      try {
        const mensagens = await lerMensagens(buscar, chave, s.user_ns, desdeS, tempoMs);
        const telefone = typeof s.phone === 'string' || typeof s.phone === 'number' ? String(s.phone).trim() : '';
        resultados[i] = conversasDoContato(s.user_ns, telefone || s.user_ns, mensagens, fuso);
      } catch (e) { falha ??= e; }
    }
  };
  await Promise.all(Array.from({ length: Math.min(LIMITES_BUSCA.leiturasSimultaneas, contatos.length) }, trabalhador));
  if (falha) throw falha instanceof ErroBusca ? falha : new ErroBusca('indisponivel');
  return {
    proxima: lista.length >= LIMITES_BUSCA.contatosPorPagina && n < LIMITES_BUSCA.paginaMax ? n + 1 : null,
    contatos: contatos.length,
    conversas: resultados.flat().slice(0, LIMITES_BUSCA.conversasMax),
  };
}
