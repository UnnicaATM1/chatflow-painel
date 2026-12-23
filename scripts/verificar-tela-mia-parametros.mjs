#!/usr/bin/env node
// Verificação repetível da tela dos parâmetros da MIA ("O que você quer saber das conversas") num Chrome sem janela. Fora do `npm test`.
// Escrita a partir de docs/plano-mia-parametros.md (seção Tela), SEM ler a tela nova: os casos pulam, com aviso, enquanto o texto não existir em web/mia.js.
//
//   node scripts/verificar-tela-mia-parametros.mjs [--estrito] [--mia <arquivo>] [--chrome <caminho>]
//
// - Usa o web/mia.js REAL (ou o arquivo de --mia), React e bundle.js reais. API falsa: nenhuma rede, nenhuma chave, nenhum canal.
// - Sai com 0 se todos os casos passam; 1 se algum falha; --estrito também falha quando há caso pulado.
//
// DÚVIDAS DE CONTRATO (premissas deste script; se a tela do T004 escolher outra coisa, o caso falha e o ajuste é só aqui):
//  1. O bloco é achado pelo título "O que você quer saber das conversas" e tudo é procurado DENTRO do seu contêiner (section/.painel/ancestral do título).
//     Para o Gestor o bloco aparece mesmo sem a seção "Ajustes da MIA" do ADM (plano: "os outros ajustes continuam só do ADM").
//  2. A tela continua recebendo as props de hoje: ehAdm e papel ('gestor' | 'equipe'). ADM = ehAdm true.
//  3. Salvar: se a edição não gera o PUT sozinha, o script clica num botão "Salvar" do bloco. O PUT leva a lista inteira, na ordem; item novo sem id.
//  4. Botões achados pelo texto (sem maiúsculas): Adicionar, Subir, Descer, Excluir, Salvar; confirmação da exclusão: Confirmar/Sim/Excluir de novo e Cancelar/Voltar/Não.
//     Ligar e desligar: caixa/interruptor (checkbox ou role=switch) ou botão com Ligar/Desligar/Ativar/Desativar na linha.
//  5. Tipo de resposta: <select> com as opções "Sim ou não", "Lista de opções", "Texto curto" (ou botões com esses textos). Opções do tipo lista: um campo por opção
//     (aria-label ou placeholder com "opç") e botão para mais uma, ou um campo só com uma opção por linha/vírgula.
//  6. O PUT devolve { parametros: [...] } com os ids novos (igual ao GET).
//  7. Limites (10 parâmetros, 40/300 caracteres, 2 a 10 opções sem repetição): a tela impede (campo com maxLength, botão desabilitado) OU recusa na hora, e em qualquer
//     caso mostra uma mensagem com o número do limite. Nunca envia PUT inválido.
//  8. Erro 409 do tipo: a tela mostra o texto do servidor ("Este item já tem respostas. Crie outro no lugar.") sem inventar outro.
//  9. Análise: um cartão por parâmetro; barras = a classe .mia-barra que já existe (Barras), ou role progressbar/meter. A Equipe recebe da API respostas SEM `ultimas`.
// 11. Versão (revisão 2): o GET traz `versao`; o PUT sempre a envia no corpo ({ parametros, versao }); no 409 "As perguntas foram alteradas por outra pessoa..." a tela mantém o digitado
//     e oferece um botão com "Recarregar" (ou recarrega por conta própria ao clicar nele); só depois de recarregar mostra a lista nova e passa a enviar a versão nova.
// 12. O aviso "Para trazer as conversas na hora, falta cadastrar a chave desta empresa." fica escondido (busca direta suspensa): o harness manda estado.buscaLigada false.
// 10. Carregando: o texto "Carregando" aparece no bloco enquanto o GET dos parâmetros não volta; erro: a mensagem do erro aparece e o resto da aba continua de pé.
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WEB = join(RAIZ, 'web');
const args = process.argv.slice(2);
const opc = (nome) => { const i = args.indexOf(nome); return i >= 0 ? args[i + 1] : undefined; };
const ESTRITO = args.includes('--estrito');
const MIA = resolve(opc('--mia') || join(WEB, 'mia.js'));
const CHROME = opc('--chrome') || process.env.CHROME_PATH
  || ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((c) => existsSync(c));
const LIMITE_TOTAL_MS = 90 * 1000;
const fim = (cod, msg) => { if (msg) console.error(msg); process.exit(cod); };
if (!CHROME || !existsSync(CHROME)) fim(2, 'Chrome não encontrado. Informe com --chrome <caminho> ou CHROME_PATH.');
if (!existsSync(MIA)) fim(2, 'Arquivo da tela não encontrado: ' + MIA);
const fonteMia = readFileSync(MIA, 'utf8');

// ---------- página de teste (harness) e relógio virtual ----------
const BASE_UTC = Date.UTC(2026, 11, 23, 13, 0, 0); // 23/12/2026 13:00 UTC, congelado

const RELOGIO = `(() => {
  const Real = Date; let agora = ${BASE_UTC}; let seq = 1; const ivs = new Map();
  function FakeDate(...a) { if (!new.target) return new Real(agora).toString(); return a.length ? new Real(...a) : new Real(agora); }
  FakeDate.prototype = Real.prototype; FakeDate.now = () => agora; FakeDate.UTC = Real.UTC; FakeDate.parse = Real.parse;
  window.Date = FakeDate;
  window.setInterval = (fn, ms) => { const id = seq++; ivs.set(id, { fn, ms, prox: agora + ms }); return id; };
  window.clearInterval = (id) => { ivs.delete(id); };
  const setTimeoutReal = window.setTimeout.bind(window), clearTimeoutReal = window.clearTimeout.bind(window);
  // Esperas de 1 s ou mais (ex.: o bloqueio de 60 s do botão) seguem o relógio virtual; as curtas (React, rede falsa) ficam reais.
  window.setTimeout = (fn, ms, ...resto) => {
    if (!(ms >= 1000)) return setTimeoutReal(fn, ms, ...resto);
    const id = seq++; ivs.set(id, { fn: () => { ivs.delete(id); fn(...resto); }, ms, prox: agora + ms, uma: true }); return id;
  };
  window.clearTimeout = (id) => { if (ivs.has(id)) ivs.delete(id); else clearTimeoutReal(id); };
  const solta = () => new Promise((r) => setTimeoutReal(r, 40)); // deixa o React e a "rede" falsa assentarem
  window.__relogio = {
    agora: () => agora,
    ativos: () => ivs.size,
    async avancar(ms) {
      const alvo = agora + ms;
      for (;;) {
        let prox = null; ivs.forEach((v, k) => { if (v.prox <= alvo && (!prox || v.prox < prox[1].prox)) prox = [k, v]; });
        if (!prox) break;
        agora = prox[1].prox; if (!prox[1].uma) prox[1].prox += prox[1].ms; prox[1].fn(); await solta();
      }
      agora = alvo; await solta();
    },
  };
})();`;

const HARNESS = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>verificação MIA parâmetros</title>
<link rel="stylesheet" href="/web/tokens.css"><link rel="stylesheet" href="/web/bundle.css"></head>
<body><div id="root" class="k1"></div>
<script src="/web/vendor/react.production.min.js"></script>
<script src="/web/vendor/react-dom.production.min.js"></script>
<script src="/web/bundle.js"></script>
<script src="/mia-sob-teste.js"></script>
<script>
(() => {
  // Dados falsos. cfg.parametros / cfg.respostas = o que a API devolve; cfg.puts = corpos de PUT recebidos; cfg.chamadas = tudo que a tela pediu.
  const cfg = window.__cfg = { resumo: {}, chamadas: [], puts: [], parametros: [], respostas: [], instrucao: '', putErro: null, falhaParametros: false, falhaRespostas: false,
    atrasoParametros: 0, equipe: false, seq: 1, versao: 'v1', buscaLigada: false, aceitos: 0 };
  const dois = (n) => String(n).padStart(2, '0');
  const fmt = { // formato fixo DD/MM/AAAA HH:MM em UTC, só para o teste ser igual em qualquer computador
    data: (v) => { const p = String(v).slice(0, 10).split('-'); return p[2] + '/' + p[1] + '/' + p[0]; },
    hora: (v) => v,
    instante: (v) => { const d = new Date(v); return dois(d.getUTCDate()) + '/' + dois(d.getUTCMonth() + 1) + '/' + d.getUTCFullYear() + ' ' + dois(d.getUTCHours()) + ':' + dois(d.getUTCMinutes()); },
  };
  window.__resumo = (total) => ({
    funil: { total: total, concluiu: total, desistiu: 0, reclamou: 0, emAndamento: 0 },
    taxas: { concluiu: total ? 100 : 0, desistiu: 0, reclamou: 0 },
    usuarios: { distintos: total, novos: total, recorrentes: 0, ranking: [] },
    canais: [], serie: [{ dia: '2026-12-23', conversas: total, mensagens: total * 3 }], acoes: { abertas: 0, feitas: 0 },
  });
  const copia = (x) => JSON.parse(JSON.stringify(x));
  const api = (token, metodo, caminho, corpo) => new Promise((ok, erro) => {
    const m = /^\\/empresas\\/([^/]+)\\/mia\\/([^/?]+)/.exec(caminho); const emp = decodeURIComponent(m[1]), rota = m[2];
    cfg.chamadas.push({ empresa: emp, rota: rota, metodo: metodo });
    const falha = (msg, status) => { const e = new Error(msg); if (status) e.status = status; erro(e); };
    setTimeout(() => {
      if (rota === 'estado') return ok({ ativo: true, retencaoDias: 180, buscaLigada: cfg.buscaLigada });
      if (rota === 'acesso') return ok({ ativo: true, retencaoDias: corpo && corpo.retencaoDias });
      if (rota === 'resumo') return ok(window.__resumo(5));
      if (rota === 'palavras') return ok({ palavras: [] });
      if (rota === 'motivos') return ok({ motivos: [] });
      if (rota === 'acoes') return ok({ acoes: [] });
      if (rota === 'conversas') return ok({ total: 0, itens: [], porPagina: 50 });
      if (rota === 'parametros' && metodo === 'GET') {
        if (cfg.falhaParametros) return falha('Falha de rede nos parâmetros (falsa)');
        return ok({ parametros: copia(cfg.parametros), instrucao: cfg.instrucao, versao: cfg.versao });
      }
      if (rota === 'parametros' && metodo === 'PUT') {
        cfg.puts.push(copia(corpo));
        if (cfg.putErro) return falha(cfg.putErro.msg, cfg.putErro.status);
        if (corpo.versao !== undefined && corpo.versao !== cfg.versao) return falha('As perguntas foram alteradas por outra pessoa. Recarregue antes de salvar.', 409);
        // validação do servidor (contrato: inválido = 400 e NADA gravado)
        const lista = corpo.parametros || [];
        if (lista.length > 10) return falha('No máximo 10 perguntas.', 400);
        for (let i = 0; i < lista.length; i++) {
          const q = lista[i], n = 'Pergunta ' + (i + 1) + ': ';
          if (!q.nome || q.nome.length > 40) return falha(n + 'o nome tem de 1 a 40 caracteres.', 400);
          if (!q.pergunta || q.pergunta.length > 300) return falha(n + 'a pergunta tem de 1 a 300 caracteres.', 400);
          if (q.tipo === 'opcoes') {
            const o = (q.opcoes || []).map((x) => String(x).trim().toLowerCase());
            if (o.length < 2 || o.length > 10) return falha(n + 'a lista precisa de 2 a 10 opções.', 400);
            if (new Set(o).size !== o.length) return falha(n + 'há opções repetidas.', 400);
          }
        }
        cfg.aceitos++;
        cfg.parametros = corpo.parametros.map((q) => Object.assign({ opcoes: [], ativo: true }, q, { id: q.id || 'p' + (100 + cfg.seq++) }));
        cfg.versao = 'v' + (++cfg.seq);
        return ok({ parametros: copia(cfg.parametros), instrucao: cfg.instrucao, versao: cfg.versao });
      }
      if (rota === 'respostas') {
        if (cfg.falhaRespostas) return falha('Falha de rede nas respostas (falsa)');
        const r = copia(cfg.respostas); // o servidor só manda "ultimas" para ADM e Gestor
        if (cfg.equipe) r.forEach((q) => { delete q.ultimas; });
        return ok({ parametros: r });
      }
      return falha('rota falsa desconhecida: ' + rota);
    }, rota === 'parametros' && metodo === 'GET' ? cfg.atrasoParametros || 5 : 5);
  });
  const root = ReactDOM.createRoot(document.getElementById('root'));
  // perfil: 'adm' | 'gestor' | 'equipe' (as mesmas props que o painel passa: ehAdm e papel)
  window.__montar = (empresa, perfil) => root.render(React.createElement(window.ChatFlowMia.Tela, { empresa: empresa, token: 't', api: api, fmt: fmt, ehAdm: perfil === 'adm', papel: perfil === 'adm' ? 'cliente' : perfil }));
  window.__rota = (emp, rota, metodo) => cfg.chamadas.filter((c) => c.empresa === emp && c.rota === rota && (!metodo || c.metodo === metodo)).length;
  window.__pronto = true;
})();
</script></body></html>`;

const TIPOS = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png' };
const servidor = createServer((req, res) => {
  const url = new URL(req.url, 'http://x').pathname;
  if (url === '/') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(HARNESS); }
  if (url === '/mia-sob-teste.js') { res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' }); return res.end(fonteMia); }
  const m = /^\/web\/([\w./-]+)$/.exec(url);
  const arq = m && !m[1].includes('..') ? join(WEB, m[1]) : null;
  if (arq && existsSync(arq)) { res.writeHead(200, { 'content-type': TIPOS[extname(arq)] || 'application/octet-stream' }); return res.end(readFileSync(arq)); }
  res.writeHead(404); res.end();
});

// ---------- Chrome + CDP ----------
const perfil = mkdtempSync(join(tmpdir(), 'verificar-mia-par-'));
let chrome = null; let ws = null; let seqCdp = 0; const pend = new Map(); const excecoes = [];

function matarChrome() {
  if (chrome && chrome.exitCode === null) {
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(chrome.pid), '/T', '/F'], { stdio: 'ignore' }); // só a árvore que este script abriu
    else chrome.kill('SIGKILL');
  }
}
function limpar() { try { ws && ws.close(); } catch { /* já fechado */ } matarChrome(); servidor.close(); try { rmSync(perfil, { recursive: true, force: true }); } catch { /* o Chrome pode segurar o arquivo por um instante */ } }
const relogioMax = setTimeout(() => { limpar(); fim(1, 'TEMPO ESGOTADO: a verificação passou de ' + LIMITE_TOTAL_MS / 1000 + 's.'); }, LIMITE_TOTAL_MS);

const espera = (ms) => new Promise((r) => setTimeout(r, ms));
function cdp(metodo, params = {}) {
  return new Promise((ok, erro) => { const id = ++seqCdp; pend.set(id, { ok, erro }); ws.send(JSON.stringify({ id, method: metodo, params })); });
}
async function js(expr) {
  const r = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error('erro na página: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result.value;
}
async function iniciarChrome() {
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + perfil, '--no-first-run', '--no-default-browser-check',
    '--disable-gpu', '--disable-extensions', '--disable-background-networking', '--window-size=1280,1800', 'about:blank'], { stdio: 'ignore' });
  const arqPorta = join(perfil, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !existsSync(arqPorta); i++) await espera(100);
  if (!existsSync(arqPorta)) throw new Error('o Chrome não abriu a porta de depuração');
  const porta = readFileSync(arqPorta, 'utf8').split('\n')[0].trim();
  let alvo = null;
  for (let i = 0; i < 50 && !alvo; i++) {
    try { alvo = (await (await fetch('http://127.0.0.1:' + porta + '/json/list')).json()).find((t) => t.type === 'page'); } catch { /* ainda subindo */ }
    if (!alvo) await espera(100);
  }
  if (!alvo) throw new Error('o Chrome não expôs uma página');
  ws = new WebSocket(alvo.webSocketDebuggerUrl);
  await new Promise((ok, erro) => { ws.onopen = ok; ws.onerror = () => erro(new Error('falha ao conectar no Chrome')); });
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pend.has(m.id)) { const p = pend.get(m.id); pend.delete(m.id); m.error ? p.erro(new Error(m.error.message)) : p.ok(m.result); }
    else if (m.method === 'Runtime.exceptionThrown') excecoes.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  };
  await cdp('Page.enable'); await cdp('Runtime.enable');
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: RELOGIO });
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 1800, deviceScaleFactor: 1, mobile: false });
  return 'http://127.0.0.1:' + servidor.address().port + '/';
}

// ---------- utilitários de teste ----------
let urlBase = '';
const BLOCO = 'O que você quer saber das conversas';
const P1 = { id: 'p1', nome: 'Área externa', pergunta: 'O cliente pediu mesa na área externa?', tipo: 'sim_nao', opcoes: [], ativo: true };
const P2 = { id: 'p2', nome: 'Motivo da visita', pergunta: 'Qual foi o motivo da visita?', tipo: 'opcoes', opcoes: ['Aniversário', 'Trabalho', 'Lazer'], ativo: true };
const P3 = { id: 'p3', nome: 'Sugestão', pergunta: 'O cliente deu alguma sugestão?', tipo: 'texto', opcoes: [], ativo: true };
const RESP = [
  { id: 'p1', nome: 'Área externa', tipo: 'sim_nao', respondidas: 12, valores: [{ valor: 'sim', n: 9 }, { valor: 'nao', n: 3 }] },
  { id: 'p2', nome: 'Motivo da visita', tipo: 'opcoes', respondidas: 10, valores: [{ valor: 'Aniversário', n: 6 }, { valor: 'Lazer', n: 3 }, { valor: 'Trabalho', n: 1 }] },
  // os campos pessoais abaixo NÃO fazem parte do contrato: a tela nunca pode mostrá-los
  { id: 'p3', nome: 'Sugestão', tipo: 'texto', respondidas: 4, ultimas: [{ valor: 'Queria rodízio no almoço', dia: '2026-12-23', contato: '+55 11 91234-5678', email: 'maria.falsa@exemplo.com', nomeCliente: 'Maria Falsa da Silva' }] },
];
const PESSOAIS = ['91234-5678', 'maria.falsa@exemplo.com', 'Maria Falsa'];

async function paginaNova(cfg) { // recarrega do zero e aplica os dados falsos
  await cdp('Page.navigate', { url: urlBase + '?r=' + Math.random() });
  for (let i = 0; i < 100; i++) { try { if (await js('window.__pronto === true && !!window.ChatFlowMia')) break; } catch { /* navegando */ } await espera(50); }
  if (!(await js('window.__pronto === true && !!window.ChatFlowMia'))) throw new Error('a página de teste não carregou (React, bundle.js ou mia.js)');
  await js('Object.assign(window.__cfg, ' + JSON.stringify(cfg || {}) + ')');
}
const texto = () => js('document.body.innerText');
const tem = (t, s) => t.toLowerCase().includes(String(s).toLowerCase());
async function esperar(cond, rotulo, ms = 4000) {
  const ate = Date.now() + ms; let ultimo = '';
  while (Date.now() < ate) { try { ultimo = await texto(); if (await cond(ultimo)) return ultimo; } catch { /* repete */ } await espera(40); }
  throw new Error('não apareceu: ' + rotulo + '\n--- texto da tela ---\n' + ultimo.slice(0, 900));
}
const igual = (a, b, msg) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(msg + ' (esperado ' + JSON.stringify(b) + ', veio ' + JSON.stringify(a) + ')'); };
const verdade = (v, msg) => { if (!v) throw new Error(msg); };
const semMarcaAntiga = (t) => verdade(!/nico\s*chat/i.test(t), 'a tela mostra o nome do produto antigo; a marca é ChatFlow');
const semPessoais = (t) => PESSOAIS.forEach((p) => verdade(!t.includes(p), 'a tela mostra dado pessoal da API falsa: ' + p));
const cfgGet = (expr) => js('window.__cfg.' + expr);
const putsN = () => cfgGet('puts.length');
const ultimoPut = async () => (await cfgGet('puts')).slice(-1)[0];
const abrir = async (perfil, cfg) => { await paginaNova(cfg); await inst(); await js('window.__montar("A", ' + JSON.stringify(perfil) + ')'); };
// o nome de um parâmetro pode estar num campo editável (não entra no texto da tela): espera por ele dentro do bloco
async function esperarLinha(nome, rotulo = 'linha de ' + nome, ms = 4000) {
  const ate = Date.now() + ms;
  while (Date.now() < ate) { if (await js('(() => { const t = window.__t; const b = t.bloco(); return !!(b && t.ancora(b, ' + JSON.stringify(nome) + ')); })()')) return; await espera(40); }
  throw new Error('não apareceu: ' + rotulo + '\n--- texto da tela ---\n' + (await texto()).slice(0, 600));
}
const semLinha = (nome) => js('(() => { const t = window.__t; const b = t.bloco(); return !(b && t.ancora(b, ' + JSON.stringify(nome) + ')); })()');

// Funções que rodam NA PÁGINA (texto de função, chamadas por js()): ficam todas em window.__t.
const AJUDANTES = `(() => {
  const norm = (s) => String(s || '').replace(/\\s+/g, ' ').trim().toLowerCase();
  const visivel = (e) => !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length);
  const bloco = () => {
    const h = [...document.querySelectorAll('h1,h2,h3,h4,legend,strong,div,span,p')].filter((e) => !e.children.length && norm(e.textContent) === norm(${JSON.stringify(BLOCO)}));
    if (!h.length) return null;
    let c = h[0].parentElement; while (c && c.parentElement && !c.querySelector('button')) c = c.parentElement; // o menor contêiner do título que tenha botões (não a seção inteira dos Ajustes)
    return c;
  };
  const botoes = (esc) => [...esc.querySelectorAll('button, [role=button]')].filter(visivel);
  const rotulo = (b) => norm(b.innerText || b.getAttribute('aria-label') || b.title);
  const casa = (b, re) => re.test(rotulo(b)) || re.test(norm(b.getAttribute('aria-label'))) || re.test(norm(b.title));
  const ancora = (esc, nome) => [...esc.querySelectorAll('*')].find((e) => visivel(e) && (((e.tagName === 'INPUT' || e.tagName === 'TEXTAREA') && e.value === nome) || (!e.children.length && norm(e.textContent) === norm(nome))));
  // linha de um parâmetro: o menor ancestral da âncora que tenha algum botão ou caixa de ligar
  const linha = (nome, esc) => { let e = ancora(esc || bloco() || document.body, nome); const g = e && e.closest('[role=group]'); if (g) return g; while (e && !(botoes(e).length >= 1 || e.querySelector('input[type=checkbox],[role=switch]'))) e = e.parentElement; return e; };
  const setar = (el, valor) => {
    const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, valor);
    el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  };
  window.__t = { norm, visivel, bloco, botoes, rotulo, casa, ancora, linha, setar };
})()`;
const inst = () => js(AJUDANTES);
// clica num botão (por regex) dentro de um escopo: 'bloco' ou a linha de um parâmetro (nome)
async function clicar(re, onde = 'bloco') {
  let r = '';
  for (let i = 0; i < 40; i++) { // o bloco pode ainda estar carregando: tenta por até 2 s
    r = await js('(() => { const t = window.__t; const esc = ' + (onde === 'bloco' ? 't.bloco()' : 't.linha(' + JSON.stringify(onde) + ')') + ';'
      + ' if (!esc) return "sem escopo"; const re = new RegExp(' + JSON.stringify(re.source) + ', "i");'
      + ' const b = t.botoes(esc).find((x) => !x.disabled && t.casa(x, re)); if (!b) return "sem botão: " + t.botoes(esc).map(t.rotulo).join(" | ");'
      + ' b.click(); return "ok"; })()');
    if (r === 'ok') break;
    await espera(50);
  }
  if (r !== 'ok') throw new Error('não deu para clicar em ' + re + ' (' + (onde === 'bloco' ? 'no bloco' : 'na linha de ' + onde) + '): ' + r);
  await espera(80);
}
const existeBotao = (re, onde = 'bloco') => js('(() => { const t = window.__t; const esc = ' + (onde === 'bloco' ? 't.bloco()' : 't.linha(' + JSON.stringify(onde) + ')') + ';'
  + ' if (!esc) return null; const re = new RegExp(' + JSON.stringify(re.source) + ', "i"); const b = t.botoes(esc).find((x) => t.casa(x, re)); return b ? { desabilitado: b.disabled } : null; })()');
// preenche o campo (input/textarea/select) cujo aria-label/placeholder casa com a regex, preferindo o primeiro VAZIO; nome: linha onde procurar
async function preencher(re, valor, { onde = 'bloco', ultimo = false, indice = null, digitar = false } = {}) {
  const r = await js('(() => { const t = window.__t; const esc = ' + (onde === 'bloco' ? 't.bloco()' : 't.linha(' + JSON.stringify(onde) + ')') + '; if (!esc) return "sem escopo";'
    + ' const re = new RegExp(' + JSON.stringify(re.source) + ', "i");'
    + ' let c = [...esc.querySelectorAll("input:not([type=checkbox]),textarea")].filter((e) => t.visivel(e) && (re.test(e.getAttribute("aria-label") || "") || re.test(e.placeholder || "") || (!e.getAttribute("aria-label") && re.test((e.closest("label") || {}).textContent || ""))));'
    + ' if (!c.length) return "sem campo " + re + ": " + [...esc.querySelectorAll("input,textarea,select")].map((e) => (e.getAttribute("aria-label") || e.placeholder || e.tagName)).join(" | ");'
    + ' const vazios = c.filter((e) => !e.value); const el = ' + (indice !== null ? 'c[' + indice + ']' : ultimo ? 'c[c.length - 1]' : '(vazios[0] || c[0])') + '; if (!el) return "sem o campo de índice ' + indice + '"; ' + (digitar ? 'el.focus(); el.select(); window.__alvo = el;' : 't.setar(el, ' + JSON.stringify(valor) + ');') + ' return "ok"; })()');
  if (r === 'ok' && digitar) await cdp('Input.insertText', { text: valor }); // digitação de verdade: respeita maxLength
  if (r !== 'ok') throw new Error('não deu para preencher ' + re + ': ' + r);
  await espera(60);
}
async function escolherTipo(rotuloTipo, onde = 'bloco') {
  const r = await js('(() => { const t = window.__t; const esc = ' + (onde === 'bloco' ? 't.bloco()' : 't.linha(' + JSON.stringify(onde) + ')') + '; if (!esc) return "sem escopo";'
    + ' const alvo = ' + JSON.stringify(rotuloTipo.toLowerCase()) + ';'
    + ' const sel = [...esc.querySelectorAll("select")].filter(t.visivel).find((s) => [...s.options].some((o) => t.norm(o.text) === alvo));'
    + ' if (sel) { const o = [...sel.options].find((o) => t.norm(o.text) === alvo); t.setar(sel, o.value); return "ok"; }'
    + ' const b = t.botoes(esc).find((x) => t.rotulo(x) === alvo); if (b) { b.click(); return "ok"; } return "sem seletor de tipo com " + alvo; })()');
  if (r !== 'ok') throw new Error('não deu para escolher o tipo ' + rotuloTipo + ': ' + r);
  await espera(80);
}
const opcoesDoSeletor = () => js('(() => { const t = window.__t; const esc = t.bloco(); if (!esc) return []; const s = [...esc.querySelectorAll("select")].find((s) => [...s.options].some((o) => /sim ou n/i.test(o.text)));'
  + ' if (s) return [...s.options].map((o) => o.text.trim()); return t.botoes(esc).map(t.rotulo); })()');
// Salva: se a edição já gerou o PUT, não faz nada; senão clica em "Salvar" do bloco (se houver).
async function salvar(antes) {
  await espera(120);
  if ((await putsN()) > antes) return;
  if (await existeBotao(/^salvar/)) { await clicar(/^salvar/); await espera(150); }
}
const nomesDoPut = (p) => p.parametros.map((q) => q.nome);
const aceitosN = () => cfgGet('aceitos'); // PUTs que o servidor falso aceitou (os inválidos levam 400 e não contam)
const avisos = []; // observações que NÃO reprovam o script (lacunas do plano); --exigir-mensagem-limite as transforma em falha
const EXIGE_MSG_LIMITE = args.includes('--exigir-mensagem-limite');
// Opções de um parâmetro de lista: um <textarea> "uma por linha" (rótulo com "opç") OU um campo por opção. Mesmo contrato nos dois.
async function definirOpcoes(lista) {
  const area = await js('(() => { const t = window.__t; const b = t.bloco(); return !!(b && [...b.querySelectorAll("textarea")].some((e) => t.visivel(e) && /opç/i.test((e.closest("label") || {}).textContent || ""))); })()');
  if (area) { await preencher(/opç/, lista.join('\n')); return; }
  for (let i = 0; i < lista.length; i++) await preencher(/opç/, lista[i], { indice: i });
}

// ---------- casos ----------
const AVISO1 = 'Não peça dados pessoais, como CPF, telefone ou endereço.';
const AVISO2 = 'Vale para as conversas analisadas daqui em diante.';
const ANALISE = 'Nenhuma resposta neste período.'; // marca de que a análise por parâmetro existe na tela
const CONF409 = 'Este item já tem respostas. Crie outro no lugar.';
const casos = [
  { n: 1, nome: 'o bloco só aparece para ADM e Gestor; a Equipe não vê', requer: BLOCO, async rodar() {
    for (const perfil of ['adm', 'gestor']) {
      await abrir(perfil, { parametros: [P1] }); await esperar((t) => tem(t, BLOCO), 'bloco para ' + perfil);
    }
    await abrir('equipe', { parametros: [P1] });
    const t = await esperar((t) => tem(t, 'Última atualização') || tem(t, 'Funil') || tem(t, 'conversas'), 'aba MIA da Equipe');
    verdade(!tem(t, BLOCO), 'a Equipe não pode ver o bloco');
    igual(await cfgGet('chamadas.filter((c) => c.rota === "parametros").length'), 0, 'a Equipe não pode nem pedir /mia/parametros');
  } },
  { n: 2, nome: 'avisos: não peça dados pessoais e vale daqui em diante', requer: 'Não peça dados pessoais', async rodar() {
    for (const perfil of ['adm', 'gestor']) {
      await abrir(perfil, { parametros: [P1] });
      const t = await esperar((t) => tem(t, AVISO1) && tem(t, AVISO2), 'os dois avisos para ' + perfil);
      semMarcaAntiga(t);
    }
  } },
  { n: 3, nome: 'adicionar um parâmetro: o PUT leva o item novo, sem id, no fim da lista', requer: BLOCO, async rodar() {
    await abrir('gestor', { parametros: [P1] }); await esperarLinha(P1.nome, 'lista inicial');
    const antes = await putsN();
    await clicar(/^(\+\s*)?(adicionar|novo|nova)/);
    await preencher(/nome/, 'Reclamação'); await preencher(/pergunta/, 'O cliente reclamou de algo?');
    await salvar(antes);
    await esperar(async () => (await putsN()) > antes, 'PUT dos parâmetros');
    const p = await ultimoPut();
    igual(nomesDoPut(p), ['Área externa', 'Reclamação'], 'nomes enviados, na ordem');
    verdade(p.parametros[0].id === 'p1', 'o item que já existia mantém o id');
    verdade(!p.parametros[1].id, 'o item novo vai sem id (o servidor gera)');
    igual(p.parametros[1].pergunta, 'O cliente reclamou de algo?', 'pergunta enviada');
    await esperarLinha('Reclamação', 'o item novo na lista depois de salvar');
  } },
  { n: 4, nome: 'tipos: Sim ou não, Lista de opções e Texto curto', requer: BLOCO, async rodar() {
    await abrir('adm', { parametros: [] }); await esperar((t) => tem(t, BLOCO), 'bloco'); await inst();
    await clicar(/^(\+\s*)?(adicionar|novo|nova)/);
    const ops = (await opcoesDoSeletor()).join(' | ').toLowerCase();
    for (const tipo of ['sim ou não', 'lista de opções', 'texto curto']) verdade(ops.includes(tipo), 'falta o tipo "' + tipo + '" (achei: ' + ops + ')');
  } },
  { n: 5, nome: 'lista de opções: 2 a 10, sem repetição; o inválido não é gravado e a pessoa vê o motivo', requer: BLOCO, async rodar() {
    await abrir('gestor', { parametros: [] }); await esperar((t) => tem(t, BLOCO), 'bloco'); await inst();
    await clicar(/^(\+\s*)?(adicionar|novo|nova)/);
    await preencher(/nome/, 'Motivo'); await preencher(/pergunta/, 'Qual foi o motivo?'); await escolherTipo('Lista de opções');
    const antes = await putsN(); const ok0 = await aceitosN();
    // uma opção só: o servidor recusa (400) ou a tela nem envia; nada é gravado e aparece o motivo
    await definirOpcoes(['Lazer']); await salvar(antes);
    igual(await aceitosN(), ok0, 'com uma opção só nada pode ser gravado');
    await esperar((t) => /(2 a 10|ao menos 2|pelo menos 2|duas opç)/i.test(t.split(BLOCO).pop()), 'o motivo: a lista precisa de 2 a 10 opções');
    // duas iguais (ignorando maiúsculas): nada gravado, com motivo
    const antes2 = await putsN();
    await definirOpcoes(['Lazer', 'LAZER']); await salvar(antes2);
    igual(await aceitosN(), ok0, 'opções repetidas não podem ser gravadas');
    await esperar((t) => /repet|igual|duplic/i.test(t.split(BLOCO).pop()), 'o motivo: opção repetida');
    // corrigida: grava
    const antes3 = await putsN();
    await definirOpcoes(['Lazer', 'Trabalho']); await salvar(antes3);
    await esperar(async () => (await aceitosN()) === ok0 + 1, 'PUT aceito depois de corrigir');
    igual((await ultimoPut()).parametros[0].opcoes, ['Lazer', 'Trabalho'], 'opções enviadas');
  } },
  { n: 6, nome: 'editar nome e pergunta; ligar e desligar mantém o resto', requer: BLOCO, async rodar() {
    await abrir('gestor', { parametros: [P1, P2] }); await esperarLinha(P2.nome, 'lista');
    let antes = await putsN();
    await preencher(/nome/, 'Mesa fora', { onde: P1.nome, ultimo: true }); await salvar(antes);
    await esperar(async () => (await putsN()) > antes, 'PUT da edição');
    let p = await ultimoPut();
    igual(p.parametros.map((q) => [q.id, q.nome]), [['p1', 'Mesa fora'], ['p2', 'Motivo da visita']], 'edição preserva ids e ordem');
    igual(p.parametros[0].tipo, 'sim_nao', 'o tipo não muda ao editar o nome');
    antes = await putsN();
    const caixa = await js('(() => { const t = window.__t; const l = t.linha("Motivo da visita"); if (!l) return "sem linha"; const c = l.querySelector("input[type=checkbox],[role=switch]"); if (c) { c.click(); return "ok"; }'
      + ' const b = t.botoes(l).find((x) => /^(desligar|desativar|ligar|ativar|ativo)/i.test(t.rotulo(x))); if (b) { b.click(); return "ok"; } return "sem interruptor: " + t.botoes(l).map(t.rotulo).join(" | "); })()');
    igual(caixa, 'ok', 'interruptor de ligar e desligar na linha');
    await salvar(antes); await esperar(async () => (await putsN()) > antes, 'PUT ao desligar');
    p = await ultimoPut();
    igual(p.parametros.map((q) => [q.id, q.ativo]), [['p1', true], ['p2', false]], 'só o desligado muda');
  } },
  { n: 7, nome: 'subir e descer mudam a ordem enviada', requer: BLOCO, async rodar() {
    await abrir('gestor', { parametros: [P1, P2, P3] }); await esperarLinha(P3.nome, 'lista');
    let antes = await putsN();
    await clicar(/descer|↓|▼/, P1.nome); await salvar(antes); await esperar(async () => (await putsN()) > antes, 'PUT depois de descer');
    igual((await ultimoPut()).parametros.map((q) => q.id), ['p2', 'p1', 'p3'], 'descer o primeiro');
    antes = await putsN();
    await clicar(/subir|↑|▲/, P3.nome); await salvar(antes); await esperar(async () => (await putsN()) > antes, 'PUT depois de subir');
    igual((await ultimoPut()).parametros.map((q) => q.id), ['p2', 'p3', 'p1'], 'subir o último');
    igual(await existeBotao(/subir|↑|▲/, 'Motivo da visita').then((b) => !b || b.desabilitado), true, 'o primeiro da lista não sobe');
  } },
  { n: 8, nome: 'excluir pede confirmação e avisa que as respostas somem', requer: BLOCO, async rodar() {
    await abrir('adm', { parametros: [P1, P2] }); await esperarLinha(P2.nome, 'lista');
    const antes = await putsN();
    await clicar(/excluir|remover/, P2.nome); await espera(100);
    const t = await texto();
    igual(await putsN(), antes, 'o primeiro clique não pode excluir');
    verdade(/respostas/i.test(t) && /(some|somem|apagad|perd|exclu)/i.test(t.split(BLOCO).pop()), 'a confirmação precisa avisar que as respostas somem');
    await clicar(/voltar|cancelar|não|nao/, P2.nome);
    igual(await putsN(), antes, 'cancelar não envia nada'); verdade(!(await semLinha(P2.nome)), 'cancelar mantém o item');
    await clicar(/excluir|remover/, P2.nome); await clicar(/confirmar|sim|excluir|remover/, P2.nome);
    await salvar(antes); await esperar(async () => (await putsN()) > antes, 'PUT da exclusão');
    igual((await ultimoPut()).parametros.map((q) => q.id), ['p1'], 'a lista enviada não tem o excluído (a ausência do id é a exclusão)');
  } },
  { n: 9, nome: 'limite de 10 parâmetros, com mensagem', requer: BLOCO, async rodar() {
    const dez = Array.from({ length: 10 }, (_, i) => ({ id: 'p' + (i + 1), nome: 'Item ' + (i + 1), pergunta: 'Pergunta ' + (i + 1) + '?', tipo: 'sim_nao', opcoes: [], ativo: true }));
    await abrir('gestor', { parametros: dez }); await esperarLinha('Item 10', 'dez itens');
    const b = await existeBotao(/^(\+\s*)?(adicionar|novo|nova)/);
    const antes = await putsN();
    if (b && !b.desabilitado) { await clicar(/^(\+\s*)?(adicionar|novo|nova)/); await salvar(antes); }
    const t = await texto();
    verdade(/\b10\b/.test(t.split(BLOCO).pop()), 'falta a mensagem com o limite de 10 parâmetros');
    const p = await ultimoPut();
    verdade(!p || p.parametros.length <= 10, 'nunca pode enviar 11 parâmetros');
  } },
  { n: 10, nome: 'limite de caracteres: nome até 40 e pergunta até 300 (e, se houver, a mensagem do limite)', requer: BLOCO, async rodar() {
    await abrir('gestor', { parametros: [] }); await esperar((t) => tem(t, BLOCO), 'bloco'); await inst();
    await clicar(/^(\+\s*)?(adicionar|novo|nova)/);
    const antes = await putsN();
    const tam = (re) => js('(() => { const t = window.__t; const e = [...t.bloco().querySelectorAll("input,textarea")].find((i) => ' + re + '.test((i.getAttribute("aria-label") || "") + (i.placeholder || ""))); return e ? e.value.length : -1; })()');
    await preencher(/nome/, 'N'.repeat(45), { digitar: true });
    verdade((await tam('/nome/i')) <= 40, 'o campo de nome aceitou mais de 40 caracteres');
    const msgNome = /\b40\b/.test((await texto()).split(BLOCO).pop());
    await preencher(/pergunta/, 'P'.repeat(310), { digitar: true });
    verdade((await tam('/pergunta/i')) <= 300, 'o campo de pergunta aceitou mais de 300 caracteres');
    const msgPergunta = /\b300\b/.test((await texto()).split(BLOCO).pop());
    igual(await putsN(), antes, 'nada foi enviado durante a digitação');
    if (!msgNome || !msgPergunta) {
      const m = 'limite de caracteres sem mensagem: o campo corta em silêncio (' + (msgNome ? '' : 'nome 40 ') + (msgPergunta ? '' : 'pergunta 300') + '). O plano não exige mensagem.';
      if (EXIGE_MSG_LIMITE) throw new Error(m + ' (--exigir-mensagem-limite)'); avisos.push('caso 10: ' + m);
    }
  } },
  { n: 11, nome: 'o Gestor salva os parâmetros; os outros ajustes continuam só do ADM', requer: BLOCO, async rodar() {
    await abrir('gestor', { parametros: [P1] }); await esperar((t) => tem(t, BLOCO), 'bloco do Gestor');
    const t = await texto();
    verdade(!tem(t, 'Guardar conversas por'), 'o Gestor não pode ver o ajuste de retenção (só ADM)');
    await inst(); const antes = await putsN();
    await clicar(/desligar|desativar|ativo/, P1.nome).catch(async () => { await js('window.__t.linha("Área externa").querySelector("input[type=checkbox],[role=switch]").click()'); });
    await salvar(antes); await esperar(async () => (await putsN()) > antes, 'o Gestor salvou');
    igual(await cfgGet('chamadas.filter((c) => c.rota === "acesso" && c.metodo === "PUT").length'), 0, 'o Gestor não pode gravar os ajustes do ADM');
    await abrir('adm', { parametros: [P1] }); const ta = await esperar((t) => tem(t, BLOCO) && tem(t, 'Guardar conversas por'), 'bloco e ajustes do ADM');
    verdade(tem(ta, 'Guardar conversas por'), 'o ADM continua vendo os outros ajustes');
  } },
  { n: 12, nome: 'erro 409 ao mudar o tipo de um item com respostas mostra o texto do servidor', requer: BLOCO, async rodar() {
    await abrir('adm', { parametros: [P1], putErro: { status: 409, msg: CONF409 } }); await esperarLinha(P1.nome, 'lista');
    const antes = await putsN();
    await escolherTipo('Texto curto', P1.nome); await salvar(antes);
    const t = await esperar((t) => tem(t, CONF409), 'a mensagem do 409');
    verdade(!/erro 409/i.test(t), 'não pode mostrar só "Erro 409"');
    semMarcaAntiga(t);
  } },
  { n: 13, nome: 'análise: um cartão por parâmetro, com barras para sim ou não e opções', requer: ANALISE, async rodar() {
    await abrir('gestor', { parametros: [P1, P2, P3], respostas: RESP });
    const t = await esperar((t) => tem(t, 'Queria rodízio no almoço'), 'respostas na análise');
    for (const q of RESP) igual((t.match(new RegExp(q.nome, 'gi')) || []).length >= 1, true, 'cartão de ' + q.nome);
    const barras = await js('(() => { const cartao = (nome) => { const h = [...document.querySelectorAll("h1,h2,h3,h4,strong")].filter((e) => e.textContent.trim().toLowerCase() === nome.toLowerCase()); return h.length ? h[h.length - 1].closest("section,.painel,article,div") : null; };'
      + ' const n = (c) => c ? c.querySelectorAll(".mia-barra,[role=progressbar],[role=meter]").length : -1; return { p1: n(cartao("Área externa")), p2: n(cartao("Motivo da visita")), p3: n(cartao("Sugestão")) }; })()');
    igual(barras.p1, 2, 'barras de Área externa (sim e não)'); igual(barras.p2, 3, 'barras de Motivo da visita (3 opções)');
    verdade(barras.p3 === 0, 'texto não tem barras: tem ' + barras.p3);
    verdade(/9/.test(t) && /12/.test(t), 'a tela mostra as contagens (9 sim, 12 respondidas)');
    semMarcaAntiga(t); semPessoais(t);
  } },
  { n: 14, nome: 'últimas respostas de texto só para ADM e Gestor; a Equipe vê só a contagem', requer: ANALISE, async rodar() {
    for (const perfil of ['adm', 'gestor']) {
      await abrir(perfil, { parametros: [P1, P2, P3], respostas: RESP });
      const t = await esperar((t) => tem(t, 'Queria rodízio no almoço'), 'últimas respostas para ' + perfil); semPessoais(t);
    }
    await abrir('equipe', { parametros: [P1, P2, P3], respostas: RESP, equipe: true });
    const t = await esperar((t) => tem(t, 'Sugestão'), 'cartão de texto da Equipe');
    verdade(!tem(t, 'Queria rodízio'), 'a Equipe não pode ver as últimas respostas de texto');
    verdade(/\b4\b/.test(t), 'a Equipe ainda vê a contagem de respondidas (4)');
    semPessoais(t);
  } },
  { n: 15, nome: 'sem respostas no período: "Nenhuma resposta neste período."', requer: ANALISE, async rodar() {
    const vazio = RESP.map((q) => ({ id: q.id, nome: q.nome, tipo: q.tipo, respondidas: 0, valores: q.tipo === 'texto' ? undefined : [] }));
    await abrir('gestor', { parametros: [P1, P2, P3], respostas: vazio });
    const t = await esperar((t) => tem(t, ANALISE), 'mensagem de período vazio');
    verdade((t.match(/Nenhuma resposta neste período\./gi) || []).length >= 1, 'a mensagem aparece nos cartões vazios');
    semMarcaAntiga(t);
  } },
  { n: 16, nome: 'parâmetro inativo (ou já excluído) com respostas no período ainda aparece', requer: ANALISE, async rodar() {
    const inativo = [Object.assign({}, P1, { ativo: false }), P2];
    await abrir('gestor', { parametros: inativo, respostas: [RESP[0], RESP[1], { id: 'p9', nome: 'Pergunta antiga', tipo: 'sim_nao', respondidas: 5, valores: [{ valor: 'sim', n: 5 }] }] });
    await esperar((t) => tem(t, 'Pergunta antiga') && tem(t, 'Área externa'), 'cartões do inativo e do que sumiu da lista');
  } },
  { n: 17, nome: 'texto da tela: nunca NicoChat nem dado pessoal da API falsa (bloco e análise)', requer: BLOCO, async rodar() {
    for (const perfil of ['adm', 'gestor', 'equipe']) {
      await abrir(perfil, { parametros: [P1, P2, P3], respostas: RESP, equipe: perfil === 'equipe', instrucao: 'Instrução com 91234-5678 e maria.falsa@exemplo.com' });
      await espera(600); const t = await texto(); semMarcaAntiga(t); semPessoais(t);
    }
  } },
  { n: 18, nome: 'carregando e erro: o bloco mostra Carregando; falha mostra o motivo e o resto da aba continua', requer: BLOCO, async rodar() {
    await abrir('gestor', { parametros: [P1], atrasoParametros: 900 });
    await esperar((t) => tem(t, BLOCO) && tem(t, 'Carregando'), 'estado de carregando no bloco', 800);
    await esperarLinha(P1.nome, 'lista depois de carregar');
    await abrir('gestor', { falhaParametros: true });
    // sem resposta do servidor (rede) a tela mostra um texto próprio; com status mostraria o motivo do servidor: os dois servem, o que não pode é ficar mudo
    const t = await esperar((t) => /Falha de rede nos parâmetros|Não foi possível carregar as perguntas/i.test(t), 'um motivo da falha dos parâmetros');
    verdade(tem(t, 'Última atualização') || tem(t, 'Ações de melhoria'), 'o resto da aba MIA continua de pé');
    await abrir('gestor', { parametros: [P1], respostas: RESP, falhaRespostas: true });
    await esperar((t) => /Falha de rede nas respostas|Não foi possível carregar as respostas/i.test(t), 'um motivo da falha das respostas');
    await esperarLinha(P1.nome, 'o bloco continua de pé');
  } },
  { n: 19, nome: 'o PUT sempre envia a versão do último GET e passa a enviar a nova depois de salvar', requer: BLOCO, async rodar() {
    await abrir('gestor', { parametros: [P1, P2], versao: 'v1' }); await esperarLinha(P1.nome, 'lista');
    let antes = await putsN();
    await preencher(/nome/, 'Mesa fora', { onde: P1.nome, ultimo: true }); await salvar(antes);
    await esperar(async () => (await putsN()) > antes, 'primeiro PUT');
    igual((await ultimoPut()).versao, 'v1', 'o primeiro PUT leva a versão do GET');
    const nova = await cfgGet('versao'); verdade(nova !== 'v1', 'o servidor falso trocou a versão');
    await esperarLinha('Mesa fora', 'lista salva'); antes = await putsN();
    await preencher(/nome/, 'Mesa fora 2', { onde: 'Mesa fora', ultimo: true }); await salvar(antes);
    await esperar(async () => (await putsN()) > antes, 'segundo PUT');
    igual((await ultimoPut()).versao, nova, 'o segundo PUT leva a versão devolvida pelo primeiro');
    igual(await cfgGet('puts.filter((p) => p.versao === undefined).length'), 0, 'nenhum PUT sem versão');
  } },
  { n: 20, nome: 'versão velha (409): mantém o que foi digitado, não salva nada e só depois de recarregar mostra a lista nova', requer: BLOCO, async rodar() {
    const AVISO409 = 'As perguntas foram alteradas por outra pessoa. Recarregue antes de salvar.';
    await abrir('gestor', { parametros: [P1, P2], versao: 'v1' }); await esperarLinha(P1.nome, 'lista');
    // outra pessoa salva no meio: a lista e a versão no servidor mudam
    await js('Object.assign(window.__cfg, { versao: "v9", parametros: [Object.assign({}, ' + JSON.stringify(P1) + ', { nome: "Área nova" }), ' + JSON.stringify(P3) + '] })');
    const antes = await putsN();
    await preencher(/nome/, 'Meu texto digitado', { onde: P1.nome, ultimo: true }); await salvar(antes);
    const t = await esperar((t) => tem(t, AVISO409), 'o aviso do 409 de versão');
    semMarcaAntiga(t);
    igual(await cfgGet('parametros.map((q) => q.nome)'), ['Área nova', 'Sugestão'], 'nada foi salvo no servidor');
    await esperarLinha('Meu texto digitado', 'o que foi digitado continua na tela');
    verdade(await semLinha('Área nova'), 'a lista nova ainda não aparece antes de recarregar');
    await clicar(/recarregar|atualizar a lista|carregar de novo/);
    await esperarLinha('Área nova', 'a lista nova depois de recarregar');
    verdade(await semLinha('Meu texto digitado'), 'depois de recarregar a edição velha some');
    const n = await putsN();
    await preencher(/nome/, 'Sugestão 2', { onde: 'Sugestão', ultimo: true }); await salvar(n);
    await esperar(async () => (await putsN()) > n, 'PUT depois de recarregar');
    igual((await ultimoPut()).versao, 'v9', 'depois de recarregar a tela envia a versão nova');
  } },
  { n: 21, nome: 'o aviso "falta cadastrar a chave desta empresa" fica escondido com a busca direta suspensa', requer: BLOCO, async rodar() {
    await abrir('adm', { parametros: [P1], buscaLigada: false });
    const t = await esperar((t) => tem(t, 'Guardar conversas por') && tem(t, BLOCO), 'aba MIA do ADM'); await espera(300);
    verdade(!tem(await texto(), 'falta cadastrar a chave desta empresa'), 'o aviso da chave não pode aparecer enquanto a busca direta está suspensa');
    semMarcaAntiga(t);
  } },
];

// ---------- execução ----------
async function principal() {
  const inicio = Date.now(); const res = [];
  console.log('Verificação da tela dos parâmetros da MIA\n  tela sob teste: ' + MIA + '\n  Chrome: ' + CHROME);
  urlBase = await iniciarChrome();
  for (const c of casos) {
    const t0 = Date.now();
    if (c.requer && !fonteMia.includes(c.requer)) {
      console.log('  [PULADO] caso ' + c.n + ' - ' + c.nome + '\n           AVISO: esta tela ainda não tem o texto "' + c.requer + '". Caso NÃO verificado.');
      res.push('pulado'); continue;
    }
    try {
      const n0 = excecoes.length;
      await c.rodar();
      if (excecoes.length > n0) throw new Error('erro de JavaScript na página: ' + excecoes[n0].split('\n')[0]);
      console.log('  [OK]     caso ' + c.n + ' - ' + c.nome + ' (' + (Date.now() - t0) + ' ms)');
      res.push('ok');
    } catch (e) {
      console.log('  [FALHOU] caso ' + c.n + ' - ' + c.nome + '\n           ' + String(e.message).split('\n').join('\n           '));
      res.push('falhou');
    }
  }
  const cont = (s) => res.filter((x) => x === s).length;
  console.log('\nResultado: ' + cont('ok') + ' passaram, ' + cont('falhou') + ' falharam, ' + cont('pulado') + ' pulados em ' + ((Date.now() - inicio) / 1000).toFixed(1) + ' s.');
  avisos.forEach((a) => console.log('AVISO (não reprova): ' + a));
  if (cont('pulado')) console.log('AVISO: ' + cont('pulado') + ' caso(s) pulado(s) por falta de código na tela' + (ESTRITO ? ' (--estrito: conta como falha).' : '.'));
  return cont('falhou') > 0 || (ESTRITO && cont('pulado') > 0) ? 1 : 0;
}

let codigo = 1;
try { codigo = await principal(); } catch (e) { console.error('ERRO NA VERIFICAÇÃO: ' + e.message); codigo = 1; }
clearTimeout(relogioMax); limpar();
process.exit(codigo);
