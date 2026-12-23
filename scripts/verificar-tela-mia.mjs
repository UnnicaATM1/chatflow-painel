#!/usr/bin/env node
// Verificação repetível da tela da MIA (web/mia.js) num Chrome sem janela. Fora do `npm test`.
//
//   node scripts/verificar-tela-mia.mjs [--estrito] [--mia <arquivo>] [--chrome <caminho>]
//
// - Usa o web/mia.js REAL (ou o arquivo de --mia, só para provar que um caso quebra), React e bundle.js reais.
// - Dados 100% falsos: a função api() da tela é trocada por uma falsa. Nenhuma rede, nenhuma chave, nenhum canal.
// - Relógio virtual: Date e setInterval são trocados na página; o tempo só anda quando o script manda.
// - Sem dependência nova: Chrome do sistema + protocolo CDP pelo WebSocket nativo do Node.
// - Sai com 0 se todos os casos passam; 1 se algum falha; --estrito também falha quando há caso pulado.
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
const LIMITE_TOTAL_MS = 55 * 1000;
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

const HARNESS = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>verificação MIA</title>
<link rel="stylesheet" href="/web/tokens.css"><link rel="stylesheet" href="/web/bundle.css"></head>
<body><div id="root" class="k1"></div>
<script src="/web/vendor/react.production.min.js"></script>
<script src="/web/vendor/react-dom.production.min.js"></script>
<script src="/web/bundle.js"></script>
<script src="/mia-sob-teste.js"></script>
<script>
(() => {
  // Dados falsos. __cfg.resumo[empresa] = corpo do resumo; __cfg.falha[empresa] = true faz o resumo falhar.
  const cfg = window.__cfg = { resumo: {}, falha: {}, chamadas: [], buscaLigada: false, ultimaHaMin: {}, modoBusca: 'curta', atrasoBusca: 0 };
  const T0 = Date.now(); // ultimaHaMin é em minutos antes da abertura da página (negativo = depois, para simular conversa chegando)
  const dois = (n) => String(n).padStart(2, '0');
  const fmt = { // formato fixo DD/MM/AAAA HH:MM em UTC, só para o teste ser igual em qualquer computador
    data: (v) => { const p = String(v).slice(0, 10).split('-'); return p[2] + '/' + p[1] + '/' + p[0]; },
    hora: (v) => v,
    instante: (v) => { const d = new Date(v); return dois(d.getUTCDate()) + '/' + dois(d.getUTCMonth() + 1) + '/' + d.getUTCFullYear() + ' ' + dois(d.getUTCHours()) + ':' + dois(d.getUTCMinutes()); },
  };
  window.__resumo = (total, extra) => Object.assign({
    funil: { total: total, concluiu: total, desistiu: 0, reclamou: 0, emAndamento: 0 },
    taxas: { concluiu: total ? 100 : 0, desistiu: 0, reclamou: 0 },
    usuarios: { distintos: total, novos: total, recorrentes: 0, ranking: [] },
    canais: [], serie: [{ dia: '2026-12-23', conversas: total, mensagens: total * 3 }], acoes: { abertas: 0, feitas: 0 },
  }, extra || {});
  const api = (token, metodo, caminho, corpo) => new Promise((ok, erro) => {
    const m = /^\\/empresas\\/([^/]+)\\/mia\\/([^/?]+)/.exec(caminho); const emp = decodeURIComponent(m[1]), rota = m[2];
    cfg.chamadas.push({ empresa: emp, rota: rota, pagina: corpo && corpo.pagina });
    setTimeout(() => {
      if (rota === 'estado') return ok({ ativo: true, retencaoDias: 180, buscaLigada: cfg.buscaLigada });
      if (rota === 'resumo') {
        if (cfg.falha[emp]) return erro(new Error('Falha de rede (falsa)'));
        const r = Object.assign({}, cfg.resumo[emp] || window.__resumo(0));
        if (cfg.ultimaHaMin[emp] !== undefined) r.ultimaRecebidaEm = new Date(T0 - cfg.ultimaHaMin[emp] * 60000).toISOString();
        return ok(r);
      }
      if (rota === 'buscar') {
        const pg = corpo.pagina;
        if (cfg.modoBusca === 'vazia') return ok({ pagina: pg, proxima: null, contatos: 0, recebidas: 0, criadas: 0, atualizadas: 0 });
        if (cfg.modoBusca === 'falha') return erro(new Error('Falha de rede na busca (falsa)'));
        if (cfg.modoBusca === 'limite' || (cfg.modoBusca === 'limite3' && pg === 3)) { const e = new Error('Muitas buscas seguidas. Tente de novo em alguns minutos.'); e.status = 503; return erro(e); }
        return ok({ pagina: pg, proxima: cfg.modoBusca === 'curta' ? null : pg + 1, contatos: 20, recebidas: 20, criadas: 2, atualizadas: 1 });
      }
      if (rota === 'palavras') return ok({ palavras: [] });
      if (rota === 'motivos') return ok({ motivos: [] });
      if (rota === 'acoes') return ok({ acoes: [] });
      if (rota === 'conversas') return ok({ total: 0, itens: [], porPagina: 50 });
      return erro(new Error('rota falsa desconhecida: ' + rota));
    }, rota === 'buscar' ? cfg.atrasoBusca || 5 : 5);
  });
  const root = ReactDOM.createRoot(document.getElementById('root'));
  window.__montar = (empresa) => root.render(React.createElement(window.ChatFlowMia.Tela, { empresa: empresa, token: 't', api: api, fmt: fmt, ehAdm: false, papel: 'gestor' }));
  window.__resumos = (emp) => cfg.chamadas.filter((c) => c.empresa === emp && c.rota === 'resumo').length;
  window.__rota = (emp, rota) => cfg.chamadas.filter((c) => c.empresa === emp && c.rota === rota).length;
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
const perfil = mkdtempSync(join(tmpdir(), 'verificar-mia-'));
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
async function paginaNova(config) { // recarrega do zero (relógio de volta ao início) e aplica a configuração de dados
  await cdp('Page.navigate', { url: urlBase + '?r=' + Math.random() });
  for (let i = 0; i < 100; i++) { try { if (await js('window.__pronto === true && !!window.ChatFlowMia')) break; } catch { /* navegando */ } await espera(50); }
  if (!(await js('window.__pronto === true && !!window.ChatFlowMia'))) throw new Error('a página de teste não carregou (React, bundle.js ou mia.js)');
  await js('(' + ((c) => { Object.keys(c.resumo || {}).forEach((e) => { window.__cfg.resumo[e] = window.__resumo(c.resumo[e].__total, c.resumo[e].__extra); }); Object.assign(window.__cfg, c.cfg || {}); }).toString() + ')(' + JSON.stringify(config || {}) + ')');
}
const texto = () => js('document.body.innerText');
async function esperar(cond, rotulo, ms = 4000) {
  const ate = Date.now() + ms; let ultimo = '';
  while (Date.now() < ate) { try { ultimo = await texto(); if (await cond(ultimo)) return ultimo; } catch { /* repete */ } await espera(40); }
  throw new Error('não apareceu: ' + rotulo + '\n--- texto da tela ---\n' + ultimo.slice(0, 700));
}
const contar = (empresa) => js('window.__resumos(' + JSON.stringify(empresa) + ')');
const rotaN = (empresa, rota) => js('window.__rota(' + JSON.stringify(empresa) + ',' + JSON.stringify(rota) + ')');
const botao = (rotulo) => js('(() => { const b = [...document.querySelectorAll("button")].find((x) => x.innerText.trim() === ' + JSON.stringify(rotulo) + '); return b ? { desabilitado: b.disabled } : null; })()');
const clicarBotao = (rotulo) => js('(() => { const b = [...document.querySelectorAll("button")].find((x) => x.innerText.trim() === ' + JSON.stringify(rotulo) + ' && !x.disabled); if (!b) throw new Error("botão não encontrado ou desabilitado: ' + rotulo + '"); b.click(); return true; })()');
const igual = (a, b, msg) => { if (a !== b) throw new Error(msg + ' (esperado ' + JSON.stringify(b) + ', veio ' + JSON.stringify(a) + ')'); };
const verdade = (v, msg) => { if (!v) throw new Error(msg); };
const semMarcaAntiga = (t) => verdade(!/nico\s*chat/i.test(t), 'a tela mostra o nome do produto antigo; a marca é ChatFlow');
const HORA_INICIAL = '23/12/2026 13:00';

const avancarMinutos = (min) => js('window.__relogio.avancar(' + min + ' * 60000)');
async function abrirAutomatica(idade, modoBusca = 'curta') {
  const ultimaHaMin = idade === null ? {} : { A: idade };
  await paginaNova({ resumo: { A: window_resumo(5, { ultimaRecebidaEm: null }) }, cfg: { buscaLigada: true, ultimaHaMin, modoBusca } });
  await js('window.__montar("A")');
  await esperar(x => x.includes('Última atualização: ' + HORA_INICIAL), 'carga inicial da atualização automática');
  igual(await contar('A'), 1, 'uma leitura na abertura');
  igual(await rotaN('A', 'buscar'), 0, 'sem busca na abertura');
}

async function conferirRodada(esperado, contexto) {
  await esperar(x => x.includes('Última atualização: 23/12/2026 13:20'), contexto + ': atualização aos 20 min');
  // Descarta só o resumo da abertura. Conferir a ordem também evita aceitar busca anterior à releitura.
  const ordem = await js('window.__cfg.chamadas.filter(c => c.empresa === "A" && ["resumo", "buscar"].includes(c.rota)).slice(1).map(c => c.rota).join(",")');
  igual(ordem, esperado, contexto + ': sequência de leituras e buscas');
}

// ---------- casos ----------
const casos = [
  { n: 1, nome: 'botão Atualizar refaz a busca e muda a hora', async rodar() {
    await paginaNova({ resumo: { A: window_resumo(5) } });
    await js('window.__montar("A")');
    let t = await esperar((x) => x.includes('Última atualização: ' + HORA_INICIAL), 'Última atualização ' + HORA_INICIAL);
    igual(await contar('A'), 1, 'buscas de resumo na abertura');
    await js('window.__relogio.avancar(5 * 60 * 1000)');
    igual(await contar('A'), 1, 'cinco minutos sozinhos não devem buscar');
    await clicarBotao('Atualizar');
    t = await esperar((x) => x.includes('Última atualização: 23/12/2026 13:05'), 'Última atualização 23/12/2026 13:05 depois do clique');
    igual(await contar('A'), 2, 'buscas de resumo depois de clicar em Atualizar');
    semMarcaAntiga(t);
  } },
  { n: 2, nome: 'não busca aos 19 minutos e busca depois dos 20', async rodar() {
    await paginaNova({ resumo: { A: window_resumo(5) } });
    await js('window.__montar("A")');
    await esperar((x) => x.includes('Última atualização: ' + HORA_INICIAL), 'primeira carga');
    igual(await contar('A'), 1, 'buscas na abertura');
    await js('window.__relogio.avancar(19 * 60 * 1000)');
    igual(await contar('A'), 1, 'aos 19 minutos não pode ter buscado de novo');
    await js('window.__relogio.avancar(2 * 60 * 1000)');
    await esperar((x) => x.includes('Última atualização: 23/12/2026 13:20'), 'Última atualização 23/12/2026 13:20 (a busca acontece na verificação do minuto 20)');
    igual(await contar('A'), 2, 'buscas depois dos 20 minutos (uma só)');
  } },
  { n: 3, nome: 'texto digitado não se perde na atualização', async rodar() {
    await paginaNova({ resumo: { A: window_resumo(5) } });
    await js('window.__montar("A")');
    await esperar((x) => x.includes('Nova ação') || x.includes('Ações de melhoria'), 'caixa de nova ação');
    await js('document.querySelector("input[aria-label=\\"Nova ação de melhoria\\"]").focus()');
    await cdp('Input.insertText', { text: 'Reduzir o tempo de resposta' });
    igual(await js('document.querySelector("input[aria-label=\\"Nova ação de melhoria\\"]").value'), 'Reduzir o tempo de resposta', 'texto digitado');
    await clicarBotao('Atualizar');
    await esperar((x) => !x.includes('Atualizando…') && x.includes('Última atualização'), 'fim da atualização por clique');
    igual(await js('document.querySelector("input[aria-label=\\"Nova ação de melhoria\\"]").value'), 'Reduzir o tempo de resposta', 'texto depois de Atualizar');
    await js('window.__relogio.avancar(21 * 60 * 1000)'); // e também na atualização automática
    await esperar((x) => x.includes('Última atualização: 23/12/2026 13:20'), 'atualização automática');
    igual(await contar('A'), 3, 'buscas (abertura, clique, automática)');
    igual(await js('document.querySelector("input[aria-label=\\"Nova ação de melhoria\\"]").value'), 'Reduzir o tempo de resposta', 'texto depois da atualização automática');
  } },
  { n: 4, nome: 'falha de rede mantém os números e avisa; trocar de empresa não mostra números da anterior', async rodar() {
    await paginaNova({ resumo: { A: window_resumo(137), B: window_resumo(42) } });
    await js('window.__montar("A")');
    await esperar((x) => x.includes('137') && x.includes('Última atualização: ' + HORA_INICIAL), 'números da empresa A (137)');
    await js('window.__cfg.falha.A = true');
    await clicarBotao('Atualizar');
    let t = await esperar((x) => x.includes('Não foi possível atualizar agora'), 'aviso de falha');
    verdade(t.includes('137'), 'os números antigos sumiram da tela depois da falha');
    verdade(t.includes('Última atualização: ' + HORA_INICIAL), 'a hora da última atualização boa foi trocada pela da tentativa que falhou');
    semMarcaAntiga(t);
    // trocar de empresa (B também falha): a tela não pode mostrar nada de A em nenhum instante
    await js('window.__cfg.falha.B = true');
    await js('window.__montar("B")');
    const vistos = [];
    const ate = Date.now() + 1500;
    while (Date.now() < ate) { vistos.push(await texto()); await espera(25); }
    vistos.forEach((v) => verdade(!v.includes('137'), 'a empresa B mostrou número da empresa A:\n' + v.slice(0, 400)));
    verdade(vistos.some((v) => v.includes('Falha de rede')), 'a empresa B não mostrou o aviso de falha');
    // B volta a funcionar: mostra só os números dela
    await js('window.__cfg.falha.B = false');
    await clicarBotao('Atualizar');
    t = await esperar((x) => x.includes('42'), 'números da empresa B (42)');
    verdade(!t.includes('137'), 'depois de recuperar, a empresa B ainda mostra número da A');
  } },
  { n: 5, nome: '"Últimos dados recebidos em" com data e sem data', requer: 'Últimos dados recebidos em', async rodar() {
    await paginaNova({ resumo: {
      A: window_resumo(5, { ultimaRecebidaEm: '2026-12-23T12:40:00.000Z' }),
      B: window_resumo(5, { ultimaRecebidaEm: null }),
      C: window_resumo(5), // campo ausente (resposta de versão antiga)
    } });
    await js('window.__montar("A")');
    let t = await esperar((x) => x.includes('Última atualização'), 'tela da empresa A');
    verdade(t.includes('Últimos dados recebidos em 23/12/2026 12:40'), 'com data: faltou "Últimos dados recebidos em 23/12/2026 12:40"\n' + t.slice(0, 500));
    semMarcaAntiga(t);
    for (const emp of ['B', 'C']) {
      await js('window.__montar(' + JSON.stringify(emp) + ')');
      t = await esperar((x) => x.includes('Última atualização'), 'tela da empresa ' + emp);
      verdade(!t.includes('Últimos dados recebidos'), 'sem data (empresa ' + emp + '): o texto "Últimos dados recebidos" não deveria aparecer');
    }
  } },
  { n: 6, nome: 'período vazio com data preenchida mostra "Nenhuma conversa neste período."', requer: 'Nenhuma conversa neste período.', async rodar() {
    await paginaNova({ resumo: {
      A: window_resumo(0, { ultimaRecebidaEm: '2026-11-02T09:15:00.000Z' }),
      B: window_resumo(0, { ultimaRecebidaEm: null }),
    } });
    await js('window.__montar("A")');
    let t = await esperar((x) => x.includes('Última atualização'), 'tela da empresa A');
    verdade(t.includes('Nenhuma conversa neste período.'), 'com data e total zero: faltou "Nenhuma conversa neste período."\n' + t.slice(0, 500));
    verdade(!t.includes('Ainda não chegaram conversas'), 'com data e total zero: não deveria dizer "Ainda não chegaram conversas"');
    await js('window.__montar("B")');
    t = await esperar((x) => x.includes('Última atualização'), 'tela da empresa B');
    verdade(t.includes('Ainda não chegaram conversas'), 'sem data e total zero: deveria manter "Ainda não chegaram conversas"');
    verdade(!t.includes('Nenhuma conversa neste período.'), 'sem data e total zero: não deveria dizer "Nenhuma conversa neste período."');
  } },
  { n: 7, nome: 'automática relê o resumo e só busca se a data estiver vencida', requer: 'Buscando conversas', async rodar() {
    await abrirAutomatica(-10); // às 13:20 o resumo informa dados de 13:10
    await avancarMinutos(20);
    await conferirRodada('resumo', 'data recente');

    await abrirAutomatica(120);
    await avancarMinutos(20);
    await conferirRodada('resumo,buscar,resumo', 'data antiga');
  } },
  { n: '7b', nome: 'outra tela atualizou desde a abertura: a releitura recente evita a busca', requer: 'Buscando conversas', async rodar() {
    await abrirAutomatica(120);
    await avancarMinutos(10);
    await js('window.__cfg.ultimaHaMin.A = -10'); // outra tela recebeu dados às 13:10
    await avancarMinutos(10);
    await conferirRodada('resumo', 'data antiga na abertura e recente na releitura');
  } },
  { n: '7c', nome: 'data nula na releitura exige busca na plataforma', requer: 'Buscando conversas', async rodar() {
    await abrirAutomatica(null);
    await avancarMinutos(20);
    await conferirRodada('resumo,buscar,resumo', 'sem data');
  } },
  { n: '7d', nome: 'busca vazia, falha de rede ou 503: só tenta de novo após 20 minutos', requer: 'Buscando conversas', async rodar() {
    for (const modo of ['vazia', 'falha', 'limite']) {
      await abrirAutomatica(120, modo); // a resposta não muda a data de recebimento
      await avancarMinutos(20);
      await conferirRodada('resumo,buscar,resumo', modo);
      let anterior = 0;
      for (const minuto of [1, 5, 19, 20]) {
        await avancarMinutos(minuto - anterior);
        anterior = minuto;
        if (minuto === 20) await esperar(async () => (await rotaN('A', 'buscar')) >= 2, modo + ': nova tentativa aos 20 min');
        igual(await rotaN('A', 'buscar'), minuto === 20 ? 2 : 1, modo + ': total de buscas após ' + minuto + ' min');
      }
    }
  } },
  { n: 8, nome: 'clique sempre busca; botão desabilitado durante a busca e por 2 min, com "Atualizado agora"', requer: 'Atualizado agora', async rodar() {
    await paginaNova({ resumo: { A: window_resumo(5) }, cfg: { buscaLigada: true, ultimaHaMin: { A: 5 }, atrasoBusca: 400 } });
    await js('window.__montar("A")');
    await esperar((x) => x.includes('Última atualização: ' + HORA_INICIAL), 'primeira carga');
    igual(await rotaN('A', 'buscar'), 0, 'abrir a tela não busca com a última conversa recente');
    await clicarBotao('Atualizar'); // mesmo com dados recentes, o clique busca
    await esperar((x) => x.includes('Buscando conversas'), 'texto "Buscando conversas…"');
    igual((await botao('Buscando conversas…'))?.desabilitado, true, 'o botão deve ficar desabilitado durante a busca');
    await esperar((x) => x.includes('Atualizado agora'), 'texto "Atualizado agora" depois da busca');
    igual(await rotaN('A', 'buscar'), 1, 'um clique, uma busca');
    igual((await botao('Atualizado agora'))?.desabilitado, true, 'depois da busca o botão continua desabilitado');
    await js('window.__relogio.avancar(90 * 1000)');
    igual((await botao('Atualizado agora'))?.desabilitado, true, 'aos 90 s ainda desabilitado');
    await js('window.__relogio.avancar(31 * 1000)'); // 121 s depois do fim da busca
    const t = await esperar((x) => !x.includes('Atualizado agora'), 'volta do botão a "Atualizar" depois de 2 min');
    igual((await botao('Atualizar'))?.desabilitado, false, 'depois de 60 s o botão volta a funcionar');
    await clicarBotao('Atualizar');
    await esperar(async () => (await rotaN('A', 'buscar')) === 2, 'segunda busca depois da liberação');
    semMarcaAntiga(t);
  } },
  { n: 9, nome: 'mais páginas depois de 10: mostra "Busquei os primeiros 200 contatos. Ainda há mais conversas."', requer: 'Busquei os primeiros', async rodar() {
    await paginaNova({ resumo: { A: window_resumo(5) }, cfg: { buscaLigada: true, ultimaHaMin: { A: 5 }, modoBusca: 'infinita' } });
    await js('window.__montar("A")');
    await esperar((x) => x.includes('Última atualização: ' + HORA_INICIAL), 'primeira carga');
    await clicarBotao('Atualizar');
    const t = await esperar((x) => x.includes('Busquei os primeiros 200 contatos. Ainda há mais conversas.'), 'aviso do teto de 200 contatos', 6000);
    igual(await rotaN('A', 'buscar'), 10, 'a tela para em 10 páginas');
    const pgs = await js('window.__cfg.chamadas.filter((c) => c.rota === "buscar").map((c) => c.pagina).join(",")');
    igual(pgs, '1,2,3,4,5,6,7,8,9,10', 'páginas pedidas, em ordem');
    semMarcaAntiga(t);
  } },
  { n: 10, nome: 'ao receber 503 a tela para de paginar, mostra o motivo e recarrega os números', requer: 'Buscando conversas', async rodar() {
    await paginaNova({ resumo: { A: window_resumo(5) }, cfg: { buscaLigada: true, ultimaHaMin: { A: 5 }, modoBusca: 'limite3' } });
    await js('window.__montar("A")');
    await esperar((x) => x.includes('Última atualização: ' + HORA_INICIAL), 'primeira carga');
    const r0 = await contar('A');
    await clicarBotao('Atualizar');
    const t = await esperar((x) => x.includes('Muitas buscas seguidas. Tente de novo em alguns minutos.'), 'motivo do 503 na tela');
    igual(await rotaN('A', 'buscar'), 3, 'parou de paginar na página que recebeu 503');
    await esperar(async () => (await contar('A')) === r0 + 1, 'recarga dos números depois do 503');
    verdade(t.includes('Última atualização'), 'os números continuam na tela');
    semMarcaAntiga(t);
  } },
];
function window_resumo(total, extra) { return { __total: total, __extra: extra || null }; }

// ---------- execução ----------
async function principal() {
  const inicio = Date.now(); const res = [];
  console.log('Verificação da tela da MIA\n  tela sob teste: ' + MIA + '\n  Chrome: ' + CHROME);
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
  if (cont('pulado')) console.log('AVISO: ' + cont('pulado') + ' caso(s) pulado(s) por falta de código na tela' + (ESTRITO ? ' (--estrito: conta como falha).' : '.'));
  return cont('falhou') > 0 || (ESTRITO && cont('pulado') > 0) ? 1 : 0;
}

let codigo = 1;
try { codigo = await principal(); } catch (e) { console.error('ERRO NA VERIFICAÇÃO: ' + e.message); codigo = 1; }
clearTimeout(relogioMax); limpar();
process.exit(codigo);
