// Gera a definição dos dois sub-fluxos do MIA Vigia para colar no ChatFlow (ferramenta de criação de sub-fluxo).
// Uso: node gerar.mjs item  |  node gerar.mjs rodada <ns do sub-fluxo do item>
// Nenhum segredo aqui: endereço, empresa e chaves vêm das variáveis do canal.
import { readFileSync } from 'node:fs';
const js = (n) => readFileSync(new URL(`./${n}.js`, import.meta.url), 'utf8').trim();
// As chaves vão pelo código da variável: pelo nome elas não são trocadas pelo valor.
const CHAVES = { painel: 'f321777v19925325', conversas: 'f321777v19925327', contatos: 'f321777v19925395' }; // códigos do canal do Park Foz: trocar em cada canal
const J = (v) => `{{${v} :: $}}`;
const T = (v) => `{{${v}}}`;
// Nomes das variáveis por contato. Todas as que guardam JSON são do tipo "JSON" (array): o tipo Long JSON não gravou neste canal.
const NOMES = { estado: 'controle', resposta: 'retorno', conversa: 'leitura', envio: 'corpo' };
const V = (n) => `mia_vigia_${NOMES[n] ?? n}`;
const TAREFA = 'MIA Vigia - Analisar conversa';
const PLATAFORMA = 'https://app.nicochat.com/api';
const acao = (id, title, action) => ({ id, type: 'action', title, action });
const fn = (id, title, arquivo, params, saidas) => acao(id, title, { kind: 'js_function', code: js(arquivo),
  params: Object.entries(params).map(([field, value]) => ({ field, value })),
  mappings: Object.entries(saidas).map(([de, para]) => ({ path: `$.result.${de}`, var_ns: V(para) })) });
const get = (id, title, url, url_params, arquivo, para) => acao(id, title, { kind: 'api', method: 'GET', url, body_type: 'none', auth: 'bearer', token: T(CHAVES.conversas),
  headers: [{ field: 'Accept', value: 'application/json' }], url_params, preprocess: 1, js_code: js(arquivo), mappings: [{ path: '$', var_ns: V(para) }] });
const post = (id, title, rota, payload) => acao(id, title, { kind: 'api', method: 'POST', url: `${T('mia_url')}/empresas/${T('mia_empresa')}/mia/${rota}`, body_type: 'raw', payload,
  auth: 'bearer', token: T(CHAVES.painel), headers: [{ field: 'Content-Type', value: 'application/json' }], mappings: [{ path: '$', var_ns: V('resposta') }] });
const limpar = (id, title, nomes) => ({ id, type: 'action', title, action: { steps: nomes.map((n) => ({ type: 'clear_value', var: V(n) })) } });
const se = (id, title, field, valores, operator = 'is') => ({ id, type: 'condition', title, condition: { groups: valores.map((v) => ({ label: String(v), operator: 'AND', items: [{ field: V(field), operator, value: String(v), type: 'var' }] })) } });
const liga = (...pares) => pares.map(([from, to, on]) => ({ from, to, ...(on ? { on } : {}) }));
const ir = (type, start, nodes, edges) => ({ schema: 'nicochat.flow_ir.v1', flow: { mode: 'draft', ...(type ? { type } : {}), subflows: [{ ...(type ? { type } : {}), start, nodes, edges }] } });

// Várias ações num bloco só: o ChatFlow corta a execução em 30 blocos seguidos (conta blocos, não ações) ou 80 pontos (conta ações).
const junto = (id, title, ...nos) => ({ id, type: 'action', title, action: { steps: nos.flatMap(({ action: { kind, steps, ...resto } }) => steps ?? [{ type: kind, ...resto }]) } });

const TEMP = ['resposta', 'item', 'conversa', 'envio', 'respostas', 'desfecho', 'motivo', 'resumo'];
const item = () => ir('workflow', 'ler', [
  junto('ler', 'Ler a conversa',
    limpar('', '', TEMP),
    fn('', '', 'item-pegar', { estado: J(V('estado')) }, { acao: 'acao', estado: 'estado', item: 'item' }),
    get('', '', `${PLATAFORMA}/subscriber/chat-messages`, [
      { field: 'user_ns', value: `{{${V('item')} :: $.u}}` }, { field: 'include_bot', value: '1' },
      { field: 'start_time', value: `{{${V('item')} :: $.ini}}` }, { field: 'limit', value: '100' }], 'mensagens-enxugar', 'conversa'),
    fn('', '', 'item-preparar', { estado: J(V('estado')), item: J(V('item')), conversa: J(V('conversa')) }, { acao: 'acao', dados: 'conversa', textos: 'envio' })),
  se('c', 'Tem fala nova do cliente?', 'acao', ['analisar']),
  junto('analisar', 'Analisar e enviar',
    acao('', '', { kind: 'ai_task', task: TAREFA, input: `PERGUNTAS DA EMPRESA:\n{{${V('instrucao')} :: $.t}}\n\nCONVERSA:\n{{${V('conversa')} :: $.entrada}}`, include_ai_messages: 0,
      mappings: ['desfecho', 'motivo', 'resumo', 'respostas'].map((p) => ({ param: p, into: V(p), var_type: p === 'respostas' ? 'array' : 'text' })) }),
    fn('', '', 'item-montar', { dados: J(V('conversa')), textos: J(V('envio')), item: J(V('item')), desfecho: T(V('desfecho')), motivo: T(V('motivo')), resumo: T(V('resumo')), respostas: J(V('respostas')) }, { acao: 'acao', envio: 'envio' }),
    post('', '', 'conversas', J(V('envio'))),
    registrar(), limpar('', '', TEMP)),
  junto('pular', 'Registrar sem análise', registrar(), limpar('', '', TEMP)),
], liga(['ler', 'c'], ['c', 'analisar', 'analisar'], ['c', 'pular', 'false']));
function registrar() {
  return fn('', '', 'item-registrar', { estado: J(V('estado')), dados: J(V('conversa')), resposta: J(V('resposta')), acao: T(V('acao')) }, { estado: 'estado' });
}

const PASSOS = [60, 30, 20, 10, 5, 1];
// O sub-fluxo ainda não existe: os blocos de espera nascem apontando para o do item e são trocados depois para o próprio fluxo.
const rodada = (nsItem) => ir('', 'dec', [
  fn('dec', 'Já é hora?', 'decidir', { estado: J(V('estado')) }, { acao: 'acao', passo: 'passo', estado: 'estado', lista: 'lista' }),
  se('c1', 'O que fazer agora?', 'acao', ['perguntar', 'parar']),
  junto('perg', 'Perguntar ao painel', limpar('', '', ['resposta', 'pagina', 'lista']), post('', '', 'vigia/rodada', '{}'),
    fn('', '', 'interpretar', { estado: J(V('estado')), resposta: J(V('resposta')), antes: J(V('instrucao')) }, { acao: 'acao', passo: 'passo', estado: 'estado', pagina: 'pagina', instrucao: 'instrucao' })),
  se('c2', 'Encerrar esta cadeia?', 'acao', ['parar']),
  se('cp', 'Quanto dormir?', 'passo', PASSOS.slice(0, 5), '='),
  ...PASSOS.map((p) => acao(`s${p}`, `Acordar em ${p} min`, { kind: 'schedule_flow', sub_flow: nsItem, mode: 'default', delay: { value: p, unit: 'm' } })),
  se('c3', 'Ler agora?', 'acao', ['ler', 'continuar']),
  junto('lista', 'Listar contatos com mensagem nova', limpar('', '', ['resposta']),
    get('', '', `${PLATAFORMA}/subscribers`, [{ field: 'is_interacted_in_last_24h', value: 'yes' }, { field: 'limit', value: '100' }, { field: 'page', value: T(V('pagina')) }], 'lista-enxugar', 'resposta'),
    fn('', '', 'juntar', { estado: J(V('estado')), resposta: J(V('resposta')), pagina: T(V('pagina')), permitido: T(CHAVES.contatos), eu: '{{user_ns}}' }, { acao: 'acao', pagina: 'pagina', estado: 'estado', lista: 'lista', corpo: 'envio' })),
  se('c4', 'Tem mais páginas?', 'acao', ['mais']),
  post('fim', 'Avisar ao painel que a lista fechou', 'vigia/fim', J(V('envio'))),
  se('c5', 'Tem conversa para ler?', 'acao', ['percorrer']),
  acao('loop', 'Ler cada conversa', { kind: 'loop_workflow', list: V('lista'), sub_flow: nsItem }),
  junto('soltar', 'Liberar a próxima leitura', fn('', '', 'soltar', { estado: J(V('estado')) }, { estado: 'estado' }), limpar('', '', ['resposta', 'envio', 'lista'])),
], liga(['dec', 'c1'], ['c1', 'perg', 'perguntar'], ['c1', 'cp', 'false'], ['perg', 'c2'], ['c2', 'cp', 'false'],
  ...PASSOS.slice(0, 5).map((p) => ['cp', `s${p}`, String(p)]), ['cp', 's1', 'false'], ...PASSOS.map((p) => [`s${p}`, 'c3']),
  ['c3', 'lista', 'ler'], ['c3', 'loop', 'continuar'], ['lista', 'c4'], ['c4', 'lista', 'mais'], ['c4', 'fim', 'false'], ['fim', 'c5'], ['c5', 'loop', 'percorrer'], ['c5', 'soltar', 'false'], ['loop', 'soltar']));

const [qual, ns] = process.argv.slice(2);
if (qual !== 'item' && !(qual === 'rodada' && ns)) throw new Error('uso: item | rodada <ns do item>');
console.log(JSON.stringify(qual === 'item' ? item() : rodada(ns)));
