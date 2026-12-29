#!/usr/bin/env node
// Verificação repetível da tela do MIA Vigia ("Leitura automática das conversas") num Chrome sem janela. Fora do `npm test`.
// Escrita a partir de docs/plano-mia-vigia.md (seção Tela), SEM ler a tela nova: os casos pulam, com aviso, enquanto o texto não existir em web/mia.js.
//
//   node scripts/verificar-tela-mia-vigia.mjs [--estrito] [--mia <arquivo>] [--chrome <caminho>] [--exigir-aviso-busca-direta]
//
// - Usa o web/mia.js REAL (ou o arquivo de --mia), React e bundle.js reais. API falsa de GET e PUT /mia/vigia: nenhuma rede, nenhuma chave, nenhum canal.
// - O Chrome roda com o fuso do navegador em UTC, para provar que a tela formata no fuso do Brasil sozinha.
// - Sai com 0 se todos os casos passam; 1 se algum falha; --estrito também falha quando há caso pulado.
//
// DÚVIDAS DE CONTRATO (premissas; se a tela do T004 escolher outra coisa, o caso falha e o ajuste é só aqui):
//  1. O bloco é achado pelo título "Leitura automática das conversas"; tudo é procurado no menor contêiner do título que tenha botões.
//  2. A tela segue recebendo as props de hoje: ehAdm e papel ('gestor' | 'equipe'). A Equipe não vê o bloco nem pede /mia/vigia.
//  3. Salvar: botão "Salvar leitura automática" (qualquer botão do bloco que comece com "Salvar"), que envia { ativo, inicio, fim, dias, intervaloMin } (exatamente essas chaves; dias em ordem crescente, 1 = segunda).
//  4. Ligado/desligado: caixa ou interruptor (checkbox/role=switch) ou botão Ligar/Desligar, com rótulo contendo "ligad", "ativ", "ligar" ou "desligar".
//  5. "Começa às" e "Termina às": campos (input, time ou texto, ou select) com esse rótulo (aria-label, placeholder ou <label>), valor HH:MM.
//  6. Dias: 7 controles (botões ou caixas) com rótulo começando por seg, ter, qua, qui, sex, sáb, dom; marcado = checked/aria-pressed/aria-checked.
//     Desmarcar o último marcado: ou o controle se recusa, ou desmarca; nos dois casos aparece o aviso "ao menos um dia" e nenhum PUT leva dias vazio.
//  7. Intervalo: select (opções com 20, 30, 60) ou botões/rádios com esses números; só esses três.
//  8. Início igual ao fim: a tela mostra "O início e o fim não podem ser iguais" e não envia, OU envia e mostra o 400 do servidor (mesma frase). Nunca grava.
//  9. Última e próxima leitura: rótulos "Última leitura" e "Próxima leitura"; valor formatado no fuso America/Sao_Paulo, 24 h, com dia da semana (a própria
//     tela formata; o fmt do harness também é São Paulo); null = "nunca", "aguardando o fluxo do ChatFlow" ou traço. Aviso (conferido por trecho): "Mudanças de horário valem a partir da próxima leitura"
// 10. 400 e 409 do servidor: a tela mostra o texto do servidor (e.message) e mantém o digitado. Carregando = texto "Carregando"; erro de rede = texto próprio ou o motivo.
// 11. Salvar: o botão fica desabilitado (ou muda para "Salvando…") enquanto o PUT não volta, e só um PUT sai.
// 12. Busca direta ligada (mia/estado buscaLigada true): o bloco avisa que o Vigia e a busca direta não podem ficar ligados juntos (texto com "Vigia", "busca direta" e
//     "juntos" ou "ao mesmo tempo"). A tela deixa tentar ligar; o 409 do servidor mostra o motivo. Se a tela travar o interruptor, esta parte vira só um AVISO.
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

const HARNESS = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>verificação MIA Vigia</title>
<link rel="stylesheet" href="/web/tokens.css"><link rel="stylesheet" href="/web/bundle.css"></head>
<body><div id="root" class="k1"></div>
<script src="/web/vendor/react.production.min.js"></script>
<script src="/web/vendor/react-dom.production.min.js"></script>
<script src="/web/bundle.js"></script>
<script src="/mia-sob-teste.js"></script>
<script>
(() => {
  // Dados falsos. cfg.vigia = o que o GET devolve; cfg.puts = corpos de PUT recebidos; cfg.aceitos = PUTs que o servidor falso aceitou.
  const cfg = window.__cfg = { chamadas: [], puts: [], aceitos: 0, putErro: null, falhaVigia: false, atrasoVigia: 0, atrasoPut: 0, buscaLigada: false,
    vigia: { ativo: false, inicio: '16:00', fim: '02:00', dias: [1, 2, 3, 4, 5, 6, 7], intervaloMin: 20, ultimaLeituraEm: null, proximaLeituraEm: null } };
  const dois = (n) => String(n).padStart(2, '0');
  const sp = (v) => new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(v));
  const fmt = { // o painel formata no fuso da empresa (aqui, São Paulo) em 24 h
    data: (v) => { const p = String(v).slice(0, 10).split('-'); return p[2] + '/' + p[1] + '/' + p[0]; },
    hora: (v) => v,
    instante: sp,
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
    const atraso = rota === 'vigia' ? (metodo === 'GET' ? cfg.atrasoVigia : cfg.atrasoPut) : 0;
    setTimeout(() => {
      if (rota === 'estado') return ok({ ativo: true, retencaoDias: 180, buscaLigada: cfg.buscaLigada });
      if (rota === 'acesso') return ok({ ativo: true, retencaoDias: corpo && corpo.retencaoDias });
      if (rota === 'resumo') return ok(window.__resumo(5));
      if (rota === 'palavras') return ok({ palavras: [] });
      if (rota === 'motivos') return ok({ motivos: [] });
      if (rota === 'acoes') return ok({ acoes: [] });
      if (rota === 'conversas') return ok({ total: 0, itens: [], porPagina: 50 });
      if (rota === 'parametros') return ok({ parametros: [], instrucao: '', versao: 'v1' });
      if (rota === 'respostas') return ok({ parametros: [] });
      if (rota === 'buscar') return ok({ criadas: 0, atualizadas: 0, proxima: null });
      if (rota === 'vigia' && metodo === 'GET') {
        if (cfg.falhaVigia) return falha('Falha de rede no Vigia (falsa)');
        return ok(copia(cfg.vigia));
      }
      if (rota === 'vigia' && metodo === 'PUT') {
        cfg.puts.push(copia(corpo));
        if (cfg.putErro) return falha(cfg.putErro.msg, cfg.putErro.status);
        // validação do servidor (contrato: inválido = 400 e nada gravado)
        const hhmm = /^([01]\\d|2[0-3]):[0-5]\\d$/;
        if (!hhmm.test(corpo.inicio) || !hhmm.test(corpo.fim)) return falha('Horário inválido: use HH:MM.', 400);
        if (corpo.inicio === corpo.fim) return falha('O início e o fim não podem ser iguais', 400);
        const d = corpo.dias;
        if (!Array.isArray(d) || !d.length || d.some((x) => !Number.isInteger(x) || x < 1 || x > 7) || new Set(d).size !== d.length) return falha('Escolha ao menos um dia, de 1 a 7, sem repetição.', 400);
        if (![20, 30, 60].includes(corpo.intervaloMin)) return falha('O intervalo deve ser 20, 30 ou 60 minutos.', 400);
        if (corpo.ativo && cfg.buscaLigada) return falha('A busca direta está ligada nesta empresa. Desligue a busca direta antes de ligar o Vigia.', 409);
        cfg.aceitos++;
        cfg.vigia = Object.assign({}, cfg.vigia, { ativo: corpo.ativo, inicio: corpo.inicio, fim: corpo.fim, dias: corpo.dias.slice(), intervaloMin: corpo.intervaloMin });
        return ok(copia(cfg.vigia));
      }
      return falha('rota falsa desconhecida: ' + rota);
    }, atraso || 5);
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
  await cdp('Emulation.setTimezoneOverride', { timezoneId: 'UTC' }); // o navegador fica em UTC: a tela tem de formatar no fuso do Brasil sozinha
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 1800, deviceScaleFactor: 1, mobile: false });
  return 'http://127.0.0.1:' + servidor.address().port + '/';
}

// ---------- utilitários de teste ----------
let urlBase = '';
const BLOCO = 'Leitura automática das conversas';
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
const clicarAtualizar = async () => { // o botão da análise fica fora do bloco
  verdade(await js('(() => { const b = [...document.querySelectorAll("button")].find((x) => !x.disabled && x.innerText.trim() === "Atualizar"); if (b) b.click(); return !!b; })()'), 'não achei o botão Atualizar habilitado');
};
const existeBotao = (re, onde = 'bloco') => js('(() => { const t = window.__t; const esc = ' + (onde === 'bloco' ? 't.bloco()' : 't.linha(' + JSON.stringify(onde) + ')') + ';'
  + ' if (!esc) return null; const re = new RegExp(' + JSON.stringify(re.source) + ', "i"); const b = t.botoes(esc).find((x) => t.casa(x, re)); return b ? { desabilitado: b.disabled } : null; })()');
// preenche o campo (input/textarea/select) cujo aria-label/placeholder casa com a regex, preferindo o primeiro VAZIO; nome: linha onde procurar
async function preencher(re, valor, { onde = 'bloco', ultimo = false, indice = null, digitar = false } = {}) {
  const r = await js('(() => { const t = window.__t; const esc = ' + (onde === 'bloco' ? 't.bloco()' : 't.linha(' + JSON.stringify(onde) + ')') + '; if (!esc) return "sem escopo";'
    + ' const re = new RegExp(' + JSON.stringify(re.source) + ', "i");'
    + ' let c = [...esc.querySelectorAll("input:not([type=checkbox]),textarea,select")].filter((e) => t.visivel(e) && (re.test(e.getAttribute("aria-label") || "") || re.test(e.placeholder || "") || (!e.getAttribute("aria-label") && re.test((e.closest("label") || {}).textContent || ""))));'
    + ' if (!c.length) return "sem campo " + re + ": " + [...esc.querySelectorAll("input,textarea,select")].map((e) => (e.getAttribute("aria-label") || e.placeholder || e.tagName)).join(" | ");'
    + ' const vazios = c.filter((e) => !e.value); const el = ' + (indice !== null ? 'c[' + indice + ']' : ultimo ? 'c[c.length - 1]' : '(vazios[0] || c[0])') + '; if (!el) return "sem o campo de índice ' + indice + '"; ' + (digitar ? 'el.focus(); el.select(); window.__alvo = el;' : 't.setar(el, ' + JSON.stringify(valor) + ');') + ' return "ok"; })()');
  if (r === 'ok' && digitar) await cdp('Input.insertText', { text: valor }); // digitação de verdade: respeita maxLength
  if (r !== 'ok') throw new Error('não deu para preencher ' + re + ': ' + r);
  await espera(60);
}
// Salva: se a edição já gerou o PUT, não faz nada; senão clica em "Salvar" do bloco (se houver).
async function salvar(antes) {
  await espera(120);
  if ((await putsN()) > antes) return;
  if (await existeBotao(/^salvar/)) { await clicar(/^salvar/); await espera(150); }
}
const aceitosN = () => cfgGet('aceitos'); // PUTs que o servidor falso aceitou (os inválidos levam 400 e não contam)
const avisos = []; // observações que NÃO reprovam o script (lacunas do plano)
// ---------- utilitários do Vigia ----------
const V = (extra) => Object.assign({ ativo: false, inicio: '16:00', fim: '02:00', dias: [1, 2, 3, 4, 5, 6, 7], intervaloMin: 20, ultimaLeituraEm: null, proximaLeituraEm: null }, extra || {});
const AVISO_HORARIO = 'Mudanças de horário valem a partir da próxima leitura'; // por trecho: a frase continua ("Ligar ou antecipar também só vale na próxima leitura já marcada.")
const FRASE_IGUAIS = 'O início e o fim não podem ser iguais';
// Mais funções que rodam NA PÁGINA, sobre o bloco: dias, interruptor de ligado, campos.
const AJUDANTES2 = String.raw`(() => {
  const t = window.__t;
  const SEL = 'button,[role=button],input[type=checkbox],input[type=radio],[role=checkbox],[role=switch]';
  const DIA = /^(seg|ter|qua|qui|sex|s[áa]b|dom)/i;
  const rot = (e) => t.norm(e.getAttribute('aria-label') || (e.closest('label') || {}).textContent || e.innerText || e.title || '');
  const marcado = (e) => {
    if (e.type === 'checkbox' || e.type === 'radio') return e.checked;
    const a = e.getAttribute('aria-pressed') ?? e.getAttribute('aria-checked');
    if (a !== null) return a === 'true';
    return /(ativo|marcado|selecionado|on)\b/.test(e.className || '');
  };
  const dias = () => { const b = t.bloco(); return b ? [...b.querySelectorAll(SEL)].filter((e) => t.visivel(e) && DIA.test(rot(e))) : []; };
  const ligado = () => { const b = t.bloco(); return b ? [...b.querySelectorAll(SEL)].find((e) => t.visivel(e) && !DIA.test(rot(e)) && /(^|\s)(des)?lig|ativ/.test(rot(e)) && !/salv/.test(rot(e))) : null; };
  const estadoLigado = (e) => {
    if (e.type === 'checkbox' || e.getAttribute('role') === 'switch' || e.getAttribute('role') === 'checkbox') return e.type === 'checkbox' ? e.checked : e.getAttribute('aria-checked') === 'true';
    if (/^desligar/.test(rot(e))) return true; if (/^ligar/.test(rot(e))) return false;
    return marcado(e);
  };
  const campo = (re) => { const b = t.bloco(); return b ? [...b.querySelectorAll('input:not([type=checkbox]):not([type=radio]),select,textarea')].find((e) => t.visivel(e) && (re.test(e.getAttribute('aria-label') || '') || re.test(e.placeholder || '') || re.test((e.closest('label') || {}).textContent || ''))) : null; };
  window.__t.v = { dias: () => dias().map((e) => ({ rot: rot(e), on: marcado(e), dis: !!e.disabled })), clicarDia: (i) => dias()[i].click(), ligado: () => { const e = ligado(); return e ? { on: estadoLigado(e), dis: !!e.disabled } : null; },
    clicarLigado: () => ligado().click(), valor: (re) => { const e = campo(re); return e ? e.value : null; }, texto: () => (t.bloco() || { innerText: '' }).innerText };
})()`;
const inst2 = async () => { await inst(); await js(AJUDANTES2); };
const re = (r) => 'new RegExp(' + JSON.stringify(r.source) + ', "i")';
const dias = () => js('window.__t.v.dias()');
const ligadoEstado = () => js('window.__t.v.ligado()');
const valorCampo = (r) => js('window.__t.v.valor(' + re(r) + ')');
const textoBloco = () => js('window.__t.v.texto()');
const setDias = async (alvo) => { // deixa marcados exatamente os dias de `alvo` (1 = segunda)
  const atual = await dias();
  for (let i = 0; i < 7; i++) if (atual[i].on !== alvo.includes(i + 1)) { await js('window.__t.v.clicarDia(' + i + ')'); await espera(50); }
};
const intervalos = () => js(String.raw`(() => { const t = window.__t, b = t.bloco(); if (!b) return [];
  const n1 = (s) => (String(s).match(/\d+/) || [0])[0] * 1;
  const sel = [...b.querySelectorAll('select')].find((s) => [...s.options].some((o) => /(^|\D)(20|30|60)(\D|$)/.test(o.text)));
  if (sel) return [...sel.options].map((o) => n1(o.text)).filter(Boolean);
  return [...b.querySelectorAll('button,[role=radio],input[type=radio],label')].filter(t.visivel).map((e) => t.norm(e.innerText || e.getAttribute('aria-label') || '')).filter((x) => /^\d+\s*(min|minutos)?$/.test(x)).map(n1); })()`);
const escolherIntervalo = async (n) => {
  const r = await js(String.raw`(() => { const t = window.__t, b = t.bloco(); const n1 = (s) => (String(s).match(/\d+/) || [0])[0] * 1; const alvo = ` + n + String.raw`;
    const sel = [...b.querySelectorAll('select')].find((s) => [...s.options].some((o) => n1(o.text) === alvo));
    if (sel) { t.setar(sel, [...sel.options].find((o) => n1(o.text) === alvo).value); return 'ok'; }
    const e = [...b.querySelectorAll('button,[role=radio],input[type=radio],label')].filter(t.visivel).find((x) => /^\d+\s*(min|minutos)?$/.test(t.norm(x.innerText || x.getAttribute('aria-label') || '')) && n1(x.innerText || x.getAttribute('aria-label')) === alvo);
    if (e) { e.click(); return 'ok'; } return 'sem controle de intervalo ' + alvo; })()`);
  if (r !== 'ok') throw new Error('não deu para escolher o intervalo ' + n + ': ' + r);
  await espera(80);
};
const ligar = async (alvo) => { // deixa o interruptor no estado desejado
  const e = await ligadoEstado(); if (!e) throw new Error('não achei o controle de ligado/desligado');
  if (e.on !== alvo) { await js('window.__t.v.clicarLigado()'); await espera(80); }
};
// trecho do texto do bloco depois de um rótulo, até o próximo rótulo de leitura (ou 90 caracteres)
const trecho = (t, rotulo) => {
  const baixo = t.toLowerCase(); let i = baixo.indexOf(rotulo + ':'); if (i < 0) i = baixo.indexOf(rotulo); if (i < 0) return ''; // o aviso do horário também cita "próxima leitura": vale o rótulo com dois-pontos
  const outros = ['última leitura:', 'próxima leitura:'].filter((x) => x !== rotulo + ':').map((x) => baixo.indexOf(x, i + 1)).filter((x) => x > 0);
  return t.slice(i, Math.min(i + 90, ...outros));
};
const EXIGE_AVISO_BUSCA = args.includes('--exigir-aviso-busca-direta');
const PESSOAIS = ['91234-5678', 'maria.falsa@exemplo.com', 'Maria Falsa'];
const salvarN = async (antes) => { await espera(120); if ((await putsN()) > antes) return; await clicar(/^salvar/); await espera(150); };

// ---------- casos ----------
const casos = [
  { n: 1, nome: 'o bloco só aparece para ADM e Gestor; a Equipe não vê nem pede /mia/vigia', requer: BLOCO, async rodar() {
    for (const perfil of ['adm', 'gestor']) { await abrir(perfil, { vigia: V() }); await esperar((t) => tem(t, BLOCO), 'bloco para ' + perfil); }
    await abrir('equipe', { vigia: V() });
    const t = await esperar((t) => tem(t, 'Última atualização') || tem(t, 'Funil') || tem(t, 'conversas'), 'aba MIA da Equipe'); await espera(300);
    verdade(!tem(await texto(), BLOCO), 'a Equipe não pode ver o bloco');
    igual(await cfgGet('chamadas.filter((c) => c.rota === "vigia").length'), 0, 'a Equipe não pode nem pedir /mia/vigia');
    semMarcaAntiga(t);
  } },
  { n: 2, nome: 'aviso: mudanças de horário valem a partir da próxima leitura', requer: BLOCO, async rodar() {
    for (const perfil of ['adm', 'gestor']) { await abrir(perfil, { vigia: V() }); const t = await esperar((t) => tem(t, AVISO_HORARIO), 'o aviso para ' + perfil); semMarcaAntiga(t); }
  } },
  { n: 3, nome: 'os campos refletem o GET: ligado, começa às, termina às, dias e intervalo (só 20, 30 e 60)', requer: BLOCO, async rodar() {
    await abrir('gestor', { vigia: V({ ativo: true, inicio: '18:30', fim: '23:15', dias: [1, 2, 3, 4, 5], intervaloMin: 30 }) });
    await esperar((t) => tem(t, BLOCO), 'bloco'); await inst2(); await espera(400);
    igual((await ligadoEstado()).on, true, 'o interruptor mostra ligado');
    igual(await valorCampo(/começa/), '18:30', 'Começa às'); igual(await valorCampo(/termina/), '23:15', 'Termina às');
    const d = await dias(); igual(d.length, 7, 'sete controles de dia'); igual(d.map((x) => x.on), [true, true, true, true, true, false, false], 'dias marcados (seg a sex)');
    igual([...new Set(await intervalos())].sort((a, b) => a - b), [20, 30, 60], 'intervalos oferecidos');
    await abrir('gestor', { vigia: V() }); await esperar((t) => tem(t, BLOCO), 'bloco'); await inst2(); await espera(400);
    igual((await ligadoEstado()).on, false, 'o interruptor mostra desligado');
  } },
  { n: 4, nome: '"do dia seguinte" só aparece quando o fim é menor que o início', requer: BLOCO, async rodar() {
    await abrir('gestor', { vigia: V({ inicio: '16:00', fim: '02:00' }) }); await esperar((t) => tem(t, BLOCO), 'bloco'); await inst2(); await espera(300);
    verdade(tem(await textoBloco(), 'do dia seguinte'), '16:00 a 02:00 precisa mostrar "do dia seguinte"');
    await preencher(/começa/, '08:00'); await preencher(/termina/, '18:00'); await espera(150);
    verdade(!tem(await textoBloco(), 'do dia seguinte'), '08:00 a 18:00 não pode mostrar "do dia seguinte"');
    await preencher(/termina/, '07:00'); await espera(150);
    verdade(tem(await textoBloco(), 'do dia seguinte'), '08:00 a 07:00 atravessa a meia-noite e deve mostrar de novo');
  } },
  { n: 5, nome: 'dias: ao menos um; desmarcar o último avisa e não envia', requer: BLOCO, async rodar() {
    await abrir('gestor', { vigia: V({ dias: [1] }) }); await esperar((t) => tem(t, BLOCO), 'bloco'); await inst2(); await espera(300);
    const antes = await putsN();
    await js('window.__t.v.clicarDia(0)'); await espera(150);
    // o aviso pode vir na hora de desmarcar ou na hora de tentar salvar; o que não pode é enviar sem nenhum dia
    if (!/(ao menos|pelo menos|um dia)/i.test(await textoBloco())) await salvarN(antes).catch(() => {});
    await esperar((t) => /(ao menos|pelo menos|um dia)/i.test(t.split(BLOCO).pop()), 'o aviso de ao menos um dia (ao desmarcar ou ao salvar)');
    igual(await cfgGet('puts.filter((p) => !p.dias || p.dias.length === 0).length'), 0, 'nenhum PUT pode ir com dias vazio');
    verdade((await dias())[0].on || (await cfgGet('puts.length')) === antes, 'o dia só pode sair se a tela impedir o envio; o estado mostrado não bate');
  } },
  { n: 6, nome: 'início igual ao fim: mostra a frase e não grava', requer: BLOCO, async rodar() {
    await abrir('gestor', { vigia: V() }); await esperar((t) => tem(t, BLOCO), 'bloco'); await inst2(); await espera(300);
    const antes = await putsN();
    await preencher(/começa/, '10:00'); await preencher(/termina/, '10:00'); await salvarN(antes);
    await esperar((t) => tem(t, FRASE_IGUAIS), 'a frase de início igual ao fim (da tela ou do 400 do servidor)');
    igual(await aceitosN(), 0, 'início igual ao fim nunca pode ser gravado');
  } },
  { n: 7, nome: 'salvar envia o corpo certo: { ativo, inicio, fim, dias, intervaloMin } em HH:MM', requer: BLOCO, async rodar() {
    await abrir('adm', { vigia: V() }); await esperar((t) => tem(t, BLOCO), 'bloco'); await inst2(); await espera(300);
    const antes = await putsN();
    await ligar(true); await preencher(/começa/, '18:30'); await preencher(/termina/, '03:15'); await setDias([1, 3, 5]); await escolherIntervalo(30);
    await salvarN(antes); await esperar(async () => (await aceitosN()) === 1, 'PUT aceito');
    const p = await ultimoPut();
    igual(Object.keys(p).sort(), ['ativo', 'dias', 'fim', 'inicio', 'intervaloMin'], 'chaves do corpo');
    igual(p, { ativo: true, inicio: '18:30', fim: '03:15', dias: [1, 3, 5], intervaloMin: 30 }, 'corpo enviado');
    igual((await ligadoEstado()).on, true, 'depois de salvar continua ligado'); igual(await valorCampo(/começa/), '18:30', 'e com o horário salvo');
  } },
  { n: 8, nome: 'última e próxima leitura no fuso e formato do Brasil (24 h, dia da semana), mesmo com o navegador em UTC', requer: BLOCO, async rodar() {
    await abrir('gestor', { vigia: V({ ativo: true, ultimaLeituraEm: '2026-12-23T19:20:00.000Z', proximaLeituraEm: '2026-12-23T19:40:00.000Z' }) });
    await esperar((t) => tem(t, 'última leitura') && tem(t, 'próxima leitura'), 'rótulos das leituras'); await inst2(); await espera(300);
    const t = await textoBloco(); const u = trecho(t, 'última leitura'), n = trecho(t, 'próxima leitura');
    verdade(/\b16:20\b/.test(u) && /23\/12/.test(u) && /(seg|ter|qua|qui|sex|s[áa]b|dom)/i.test(u), 'a última leitura deveria mostrar qua 23/12/2026 16:20 (São Paulo, 24 h): "' + u.replace(/\n/g, ' ') + '"');
    verdade(/\b16:40\b/.test(n) && /23\/12/.test(n) && /(seg|ter|qua|qui|sex|s[áa]b|dom)/i.test(n), 'a próxima leitura deveria mostrar qua 23/12/2026 16:40: "' + n.replace(/\n/g, ' ') + '"');
    verdade(!/\b19:(20|40)\b/.test(t) && !/\bPM\b|\bAM\b/i.test(t), 'a tela mostrou UTC ou 12 h em vez do horário do Brasil em 24 h');
  } },
  { n: 9, nome: 'sem leitura ainda: "nunca" ou traço na última e na próxima', requer: BLOCO, async rodar() {
    await abrir('gestor', { vigia: V({ ativo: true }) }); await esperar((t) => tem(t, 'última leitura:') && tem(t, 'próxima leitura:'), 'rótulos (a próxima só aparece com a leitura ligada)'); await inst2(); await espera(300);
    const t = await textoBloco();
    for (const r of ['última leitura', 'próxima leitura']) { const v = trecho(t, r).slice(r.length); verdade(/nunca|nenhuma ainda|aguardando o fluxo|—|–|(^|[\s:])-+(\s|$)/i.test(v), 'sem data, "' + r + '" deveria dizer nunca, "nenhuma ainda", "aguardando o fluxo do ChatFlow" ou mostrar um traço: "' + v.replace(/\n/g, ' ') + '"'); }
    verdade(!/null|undefined|invalid date|nan/i.test(t), 'a tela mostrou valor técnico (null, undefined, Invalid Date)');
  } },
  { n: 10, nome: 'erro 400 do servidor mostra o texto e mantém o digitado', requer: BLOCO, async rodar() {
    await abrir('gestor', { vigia: V(), putErro: { status: 400, msg: 'Horário recusado pelo servidor falso (400).' } });
    await esperar((t) => tem(t, BLOCO), 'bloco'); await inst2(); await espera(300); const antes = await putsN();
    await preencher(/começa/, '19:00'); await preencher(/termina/, '04:00'); await setDias([2, 4]); await salvarN(antes);
    await esperar((t) => tem(t, 'Horário recusado pelo servidor falso (400).'), 'o texto do 400');
    igual(await valorCampo(/começa/), '19:00', 'o horário digitado continua'); igual(await valorCampo(/termina/), '04:00', 'o fim digitado continua');
    igual((await dias()).map((x) => x.on), [false, true, false, true, false, false, false], 'os dias escolhidos continuam');
  } },
  { n: 11, nome: 'erro 409 do servidor mostra o texto e mantém o digitado', requer: BLOCO, async rodar() {
    await abrir('adm', { vigia: V(), putErro: { status: 409, msg: 'Conflito falso do servidor (409).' } });
    await esperar((t) => tem(t, BLOCO), 'bloco'); await inst2(); await espera(300); const antes = await putsN();
    await preencher(/começa/, '20:00'); await escolherIntervalo(60); await salvarN(antes);
    const t = await esperar((t) => tem(t, 'Conflito falso do servidor (409).'), 'o texto do 409');
    verdade(!/^\s*erro 409/im.test(t), 'não pode mostrar só "Erro 409"'); semMarcaAntiga(t);
    igual(await valorCampo(/começa/), '20:00', 'o horário digitado continua');
  } },
  { n: 12, nome: 'carregando e erro: o bloco mostra Carregando; falha mostra o motivo e o resto da aba continua', requer: BLOCO, async rodar() {
    await abrir('gestor', { vigia: V(), atrasoVigia: 900 });
    await esperar((t) => tem(t, BLOCO) && tem(t, 'Carregando'), 'estado de carregando no bloco', 800);
    await esperar((t) => tem(t, AVISO_HORARIO), 'o bloco completo depois de carregar');
    await abrir('gestor', { vigia: V(), falhaVigia: true });
    const t = await esperar((t) => /Falha de rede no Vigia|Não foi possível carregar/i.test(t), 'um motivo da falha do Vigia');
    verdade(tem(t, 'Última atualização') || tem(t, 'Ações de melhoria'), 'o resto da aba MIA continua de pé');
  } },
  { n: 13, nome: 'o botão Salvar fica desabilitado enquanto salva e só um PUT sai', requer: BLOCO, async rodar() {
    await abrir('gestor', { vigia: V(), atrasoPut: 700 }); await esperar((t) => tem(t, BLOCO), 'bloco'); await inst2(); await espera(300);
    await preencher(/começa/, '17:00'); const antes = await putsN();
    await clicar(/^salvar/); await espera(150);
    const b = await existeBotao(/^(salvar|salvando)/);
    verdade(b && (b.desabilitado || /salvando/i.test(await textoBloco())), 'durante o PUT o Salvar precisa estar desabilitado (ou mostrar Salvando…)');
    await clicar(/^salvar/).catch(() => {}); // segundo clique: ignorado
    await esperar(async () => (await aceitosN()) === 1, 'o PUT terminar');
    igual((await putsN()) - antes, 1, 'só um PUT, mesmo com dois cliques');
  } },
  { n: 14, nome: 'o Gestor edita e salva; o prazo de guarda do ADM continua só do ADM', requer: BLOCO, async rodar() {
    await abrir('gestor', { vigia: V() }); await esperar((t) => tem(t, BLOCO), 'bloco do Gestor'); await inst2(); await espera(300);
    verdade(!tem(await texto(), 'Guardar conversas por'), 'o Gestor não pode ver o ajuste de retenção (só ADM)');
    const antes = await putsN(); await preencher(/começa/, '17:15'); await salvarN(antes); await esperar(async () => (await aceitosN()) === 1, 'o Gestor salvou');
    igual((await ultimoPut()).inicio, '17:15', 'horário gravado pelo Gestor');
    igual(await cfgGet('chamadas.filter((c) => c.rota === "acesso" && c.metodo === "PUT").length'), 0, 'o Gestor não grava os ajustes do ADM');
  } },
  { n: 15, nome: 'texto da tela: nunca NicoChat nem dado pessoal da API falsa', requer: BLOCO, async rodar() {
    const sujo = Object.assign(V({ ativo: true, ultimaLeituraEm: '2026-12-23T19:20:00.000Z', proximaLeituraEm: '2026-12-23T19:40:00.000Z' }), // campos fora do contrato: a tela nunca pode mostrá-los
      { contato: '+55 11 91234-5678', email: 'maria.falsa@exemplo.com', nomeCliente: 'Maria Falsa da Silva', erro: 'falha com Maria Falsa' });
    for (const perfil of ['adm', 'gestor', 'equipe']) {
      await abrir(perfil, { vigia: sujo }); await espera(700); const t = await texto(); semMarcaAntiga(t); semPessoais(t);
    }
  } },
  { n: 16, nome: 'com a busca direta ligada o bloco avisa que Vigia e busca direta não podem ficar ligados juntos (o plano não exige: só AVISA)', requer: BLOCO, async rodar() {
    await abrir('gestor', { vigia: V(), buscaLigada: true }); await esperar((t) => tem(t, BLOCO), 'bloco'); await inst2(); await espera(500);
    const b = await textoBloco(); const tem1 = /vigia/i.test(b) && /busca direta/i.test(b) && /(juntos|ao mesmo tempo)/i.test(b);
    if (!tem1) {
      const m = 'a tela não avisa que o Vigia e a busca direta não podem ficar ligados juntos; só o 409 do servidor, ao tentar ligar, explica (caso 17). O plano não exige o aviso.';
      if (EXIGE_AVISO_BUSCA) throw new Error(m + ' (--exigir-aviso-busca-direta)'); avisos.push('caso 16: ' + m);
    }
    await abrir('gestor', { vigia: V(), buscaLigada: false }); await esperar((t) => tem(t, BLOCO), 'bloco'); await inst2(); await espera(500);
    verdade(!/busca direta/i.test(await textoBloco()), 'sem busca direta ligada o aviso não deve aparecer');
  } },
  { n: 17, nome: 'ligar o Vigia com a busca direta ligada: o 409 do servidor mostra o motivo', requer: BLOCO, async rodar() {
    await abrir('adm', { vigia: V(), buscaLigada: true }); await esperar((t) => tem(t, BLOCO), 'bloco'); await inst2(); await espera(300);
    const e = await ligadoEstado();
    if (e.dis) { avisos.push('caso 17: a tela trava o interruptor com a busca direta ligada; a parte do 409 do servidor não foi exercitada (premissa 12).'); return; }
    const antes = await putsN(); await ligar(true); await salvarN(antes);
    await esperar((t) => tem(t, 'Desligue a busca direta antes de ligar o Vigia.'), 'o motivo do 409 (busca direta ligada)');
    igual(await aceitosN(), 0, 'nada foi gravado'); igual((await ligadoEstado()).on, true, 'o digitado (ligado) continua na tela até a pessoa decidir');
  } },
  { n: 18, nome: 'Atualizar relê a última e a próxima leitura sem apagar o que está sendo editado', requer: BLOCO, async rodar() {
    await abrir('gestor', { vigia: V() }); await esperar((t) => tem(t, 'nenhuma ainda') && tem(t, 'Última atualização'), 'tela carregada'); await inst2();
    await preencher(/começa/, '17:45');
    await js('Object.assign(window.__cfg.vigia, { ultimaLeituraEm: new Date(Date.now()).toISOString() })');
    verdade(tem(await textoBloco(), 'nenhuma ainda'), 'antes do clique a hora ainda é a velha');
    await clicarAtualizar();
    await esperar(async () => /última leitura:.*\d\d:\d\d/i.test(await textoBloco()), 'a última leitura nova depois de Atualizar');
    igual(await valorCampo(/começa/), '17:45', 'o horário digitado e não salvo continua');
    igual((await existeBotao(/^salvar/)).desabilitado, false, 'ainda dá para salvar o que foi digitado');
    igual(await putsN(), 0, 'Atualizar não grava nada');
  } },
  { n: 19, nome: 'Atualizar também relê as horas quando busca as conversas', requer: BLOCO, async rodar() {
    await abrir('gestor', { vigia: V(), buscaLigada: true }); // leitura desligada: aqui nenhum relógio relê sozinho
    await esperar((t) => tem(t, 'Última atualização') && tem(t, 'nenhuma ainda'), 'tela carregada'); await inst2();
    const buscas = await js('window.__rota("A", "buscar")');
    await js('Object.assign(window.__cfg.vigia, { ultimaLeituraEm: new Date(Date.now()).toISOString() })');
    await clicarAtualizar();
    await esperar(async () => /última leitura:.*\d\d:\d\d/i.test(await textoBloco()), 'a última leitura nova depois da busca');
    igual(await js('window.__rota("A", "buscar")'), buscas + 1, 'o clique buscou as conversas');
  } },
  { n: 20, nome: 'a última leitura aparece sozinha quando a releitura cai entre a rodada e o fim', requer: BLOCO, async rodar() {
    await abrir('gestor', { vigia: V({ ativo: true }) });
    await esperar((t) => tem(t, 'aguardando o fluxo'), 'tela à espera do fluxo'); await inst2();
    await js('Object.assign(window.__cfg.vigia, { proximaLeituraEm: new Date(Date.now() + 20 * 60000).toISOString() })'); // a rodada começou
    await js('window.__relogio.avancar(61000)');
    await esperar(async () => { const b = await textoBloco(); return /próxima leitura:.*\d\d:\d\d/i.test(b) && tem(b, 'nenhuma ainda'); }, 'a próxima avançou e a última ainda não');
    await preencher(/começa/, '17:45');
    await js('Object.assign(window.__cfg.vigia, { ultimaLeituraEm: new Date(Date.now()).toISOString() })'); // a rodada terminou
    await js('window.__relogio.avancar(61000)');
    await esperar(async () => /última leitura:.*\d\d:\d\d/i.test(await textoBloco()), 'a última leitura em até 1 minuto, sem clicar');
    igual(await valorCampo(/começa/), '17:45', 'o horário digitado e não salvo continua');
  } },
  { n: 21, nome: 'Atualizar da Equipe não pede /mia/vigia', requer: BLOCO, async rodar() {
    await abrir('equipe', { vigia: V({ ativo: true }), buscaLigada: true }); await esperar((t) => tem(t, 'Última atualização'), 'análise da Equipe');
    const antes = await js('window.__rota("A", "resumo")');
    await clicarAtualizar(); await js('window.__relogio.avancar(3 * 60000)');
    verdade((await js('window.__rota("A", "resumo")')) > antes, 'o clique atualizou os números');
    igual(await js('window.__rota("A", "vigia")'), 0, 'a Equipe não pode pedir /mia/vigia');
  } },
];

// ---------- execução ----------
async function principal() {
  const inicio = Date.now(); const res = [];
  console.log('Verificação da tela do MIA Vigia\n  tela sob teste: ' + MIA + '\n  Chrome: ' + CHROME);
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
