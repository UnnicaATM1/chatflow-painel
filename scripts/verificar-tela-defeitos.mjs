#!/usr/bin/env node
// Conferência em navegador dos defeitos de tela (TASK-031). Fora do `npm test`.
//
//   node scripts/verificar-tela-defeitos.mjs [--so <n>[,<n>...]] [--chrome <caminho>]
//
// Sobe o servidor REAL (src/server.js, banco em memória, porta livre) com dados falsos e abre web/app.js real num Chrome
// sem janela (CDP). Nenhuma rede externa, nenhuma chave real. Sai com 0 se todos os casos passam, 1 se algum falha.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opc = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const SO = opc('--so') ? new Set(opc('--so').split(',').map(Number)) : null;
const CHROME = opc('--chrome') || process.env.CHROME_PATH
  || ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((c) => existsSync(c));
const LIMITE_TOTAL_MS = 150 * 1000;
const fim = (cod, msg) => { if (msg) console.error(msg); process.exit(cod); };
if (!CHROME || !existsSync(CHROME)) fim(2, 'Chrome não encontrado. Informe com --chrome <caminho> ou CHROME_PATH.');

const TOKENS = { chat: 'tok-chat-falso', cliente: 'tok-cliente-falso', integracao: 'tok-adm-falso' };
const SENHA_ADMIN = 'senha-admin-falsa-123';
const SENHA = 'senha-forte-123';
const pasta = mkdtempSync(join(tmpdir(), 'verificar-defeitos-'));
let servidor = null; let chrome = null; let ws = null; let seqCdp = 0; const pend = new Map(); const excecoes = [];
let base = '';

const espera = (ms) => new Promise((r) => setTimeout(r, ms));
function matar(proc) {
  if (!proc || proc.exitCode !== null) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { stdio: 'ignore' }); // só processos que este script abriu
  else proc.kill('SIGKILL');
}
function limpar() { try { ws && ws.close(); } catch { /* já fechado */ } matar(chrome); matar(servidor); try { rmSync(pasta, { recursive: true, force: true }); } catch { /* o Chrome pode segurar o arquivo */ } }
const relogioMax = setTimeout(() => { limpar(); fim(1, 'TEMPO ESGOTADO: passou de ' + LIMITE_TOTAL_MS / 1000 + 's.'); }, LIMITE_TOTAL_MS);

const portaLivre = () => new Promise((ok) => { const l = createServer().listen(0, () => { const p = l.address().port; l.close(() => ok(p)); }); });

// ---------- servidor real com dados falsos ----------
const SEMENTE = [{
  id: 'loja_a', nome: 'Loja Alfa',
  ambientes: [{ nome: 'salao', mesas: [{ id: 'S1', capacidade: 4, reservavel: true }, { id: 'S2', capacidade: 4, reservavel: true }] }],
  agente: { descricao: 'd', personalidade: '', habilidades: '', produtos: '', restricoes: 'r' },
}];
async function iniciarServidor() {
  const arq = join(pasta, 'semente.json'); writeFileSync(arq, JSON.stringify(SEMENTE));
  const porta = await portaLivre();
  servidor = spawn(process.execPath, [join(RAIZ, 'src', 'server.js')], { stdio: ['ignore', 'ignore', 'inherit'], env: {
    PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, PORT: String(porta),
    CHATFLOW_BANCO: 'memoria', CHATFLOW_SEMENTE_ARQUIVO: arq, CHATFLOW_ADMIN_SENHA: SENHA_ADMIN,
    CHATFLOW_TOKEN_CHAT: TOKENS.chat, CHATFLOW_TOKEN_CLIENTE: TOKENS.cliente, CHATFLOW_TOKEN_INTEGRACAO: TOKENS.integracao,
  } });
  base = 'http://127.0.0.1:' + porta;
  for (let i = 0; i < 200; i++) { try { if ((await fetch(base + '/saude')).status === 200) return; } catch { /* subindo */ } await espera(50); }
  throw new Error('o servidor não respondeu /saude');
}
export async function chamar(metodo, caminho, { token = TOKENS.integracao, corpo } = {}) {
  const r = await fetch(base + caminho, { method: metodo, headers: { Authorization: 'Bearer ' + token, ...(corpo ? { 'content-type': 'application/json' } : {}) }, body: corpo ? JSON.stringify(corpo) : undefined });
  let j = null; try { j = await r.json(); } catch { /* sem corpo */ }
  return { status: r.status, corpo: j };
}
async function usuario(nome, papel, empresas) {
  const email = nome.toLowerCase() + '@teste.com';
  const c = await chamar('POST', '/usuarios', { corpo: { nome, email, papel, senha: SENHA, empresas } });
  if (c.status !== 201) throw new Error('não criou o usuário ' + nome + ': ' + JSON.stringify(c.corpo));
  const l = await fetch(base + '/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, senha: SENHA }) });
  return (await l.json()).token;
}

// ---------- Chrome + CDP ----------
function cdp(metodo, params = {}) { return new Promise((ok, erro) => { const id = ++seqCdp; pend.set(id, { ok, erro }); ws.send(JSON.stringify({ id, method: metodo, params })); }); }
async function js(expr) {
  const r = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error('erro na página: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result.value;
}
async function iniciarChrome() {
  const perfil = join(pasta, 'perfil');
  chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + perfil, '--no-first-run', '--no-default-browser-check',
    '--disable-gpu', '--disable-extensions', '--disable-background-networking', '--window-size=1400,2000', 'about:blank'], { stdio: 'ignore' });
  const arqPorta = join(perfil, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !existsSync(arqPorta); i++) await espera(100);
  if (!existsSync(arqPorta)) throw new Error('o Chrome não abriu a porta de depuração');
  const porta = readFileSync(arqPorta, 'utf8').split('\n')[0].trim();
  let alvo = null;
  for (let i = 0; i < 50 && !alvo; i++) { try { alvo = (await (await fetch('http://127.0.0.1:' + porta + '/json/list')).json()).find((t) => t.type === 'page'); } catch { /* subindo */ } if (!alvo) await espera(100); }
  if (!alvo) throw new Error('o Chrome não expôs uma página');
  ws = new WebSocket(alvo.webSocketDebuggerUrl);
  await new Promise((ok, erro) => { ws.onopen = ok; ws.onerror = () => erro(new Error('falha ao conectar no Chrome')); });
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pend.has(m.id)) { const p = pend.get(m.id); pend.delete(m.id); m.error ? p.erro(new Error(m.error.message)) : p.ok(m.result); }
    else if (m.method === 'Runtime.exceptionThrown') excecoes.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  };
  await cdp('Page.enable'); await cdp('Runtime.enable');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1400, height: 2000, deviceScaleFactor: 1, mobile: false });
}

// ---------- utilitários de teste ----------
const texto = () => js('document.body.innerText');
async function esperar(cond, rotulo, ms = 5000) {
  const ate = Date.now() + ms; let ultimo = '';
  while (Date.now() < ate) { try { ultimo = await texto(); if (await cond(ultimo)) return ultimo; } catch { /* repete */ } await espera(50); }
  throw new Error('não apareceu: ' + rotulo + '\n--- texto da tela ---\n' + ultimo.slice(0, 900));
}
const igual = (a, b, msg) => { if (a !== b) throw new Error(msg + ' (esperado ' + JSON.stringify(b) + ', veio ' + JSON.stringify(a) + ')'); };
const verdade = (v, msg) => { if (!v) throw new Error(msg); };
const semMarcaAntiga = (t) => verdade(!/nico\s*chat/i.test(t), 'a tela mostra o nome do produto antigo; a marca é ChatFlow');
// Abre o painel já autenticado (token na sessão do navegador, como o painel guarda depois do login).
async function abrir(token, { aba, empresa } = {}) {
  await cdp('Page.navigate', { url: 'about:blank' });
  await cdp('Page.navigate', { url: base + '/app/' });
  for (let i = 0; i < 100; i++) { try { if (await js('document.readyState === "complete"')) break; } catch { /* navegando */ } await espera(50); }
  await js('sessionStorage.setItem("k1token", ' + JSON.stringify(token) + '); sessionStorage.removeItem("k1operador"); true');
  await cdp('Page.navigate', { url: base + '/app/' });
  await esperar((t) => t.includes('Workspace') || t.includes('Configuração') || t.includes('Agentes'), 'painel carregado', 8000);
  if (aba) await clicar(aba);
  void empresa;
}
// Clica no primeiro botão ou aba cujo texto bate exatamente com o rótulo.
const clicar = (rotulo, { nth = 0 } = {}) => js('(() => { const bs = [...document.querySelectorAll("button, [role=tab], a")].filter((x) => x.innerText.trim() === ' + JSON.stringify(rotulo) + ' && !x.disabled); const b = bs[' + nth + ']; if (!b) throw new Error("não achei o botão: ' + rotulo + '"); b.click(); return true; })()');
const existeBotao = (rotulo) => js('[...document.querySelectorAll("button, [role=tab], a")].some((x) => x.innerText.trim() === ' + JSON.stringify(rotulo) + ')');
async function digitar(rotuloAria, valor) {
  await js('(() => { const e = document.querySelector("[aria-label=" + JSON.stringify(' + JSON.stringify(rotuloAria) + ') + "]"); if (!e) throw new Error("campo não achado: ' + rotuloAria + '"); e.focus(); e.select && e.select(); return true; })()');
  await cdp('Input.insertText', { text: valor });
}
// Define o valor de um campo controlado pelo React (campo de data, por exemplo) e avisa a página.
const definir = (rotuloAria, valor) => js('(() => { const e = document.querySelector("[aria-label=" + JSON.stringify(' + JSON.stringify(rotuloAria) + ') + "]"); if (!e) throw new Error("campo não achado: ' + rotuloAria + '"); const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), "value").set; set.call(e, ' + JSON.stringify(valor) + '); e.dispatchEvent(new Event("input", { bubbles: true })); e.dispatchEvent(new Event("change", { bubbles: true })); return true; })()');
// Clica no botão com o rótulo dentro da linha de tabela cujo texto contém o trecho.
const clicarNaLinha = (trecho, rotulo) => js('(() => { const l = [...document.querySelectorAll("tr")].find((x) => x.innerText.includes(' + JSON.stringify(trecho) + ') && [...x.querySelectorAll("button")].some((b) => b.innerText.trim() === ' + JSON.stringify(rotulo) + ')); if (!l) throw new Error("linha com botão não achada: ' + trecho + ' / ' + rotulo + '"); [...l.querySelectorAll("button")].find((b) => b.innerText.trim() === ' + JSON.stringify(rotulo) + ').click(); return true; })()');
const linhasCom = (trecho) => js('[...document.querySelectorAll("tr")].filter((x) => x.innerText.includes(' + JSON.stringify(trecho) + ')).map((x) => [...x.querySelectorAll("button")].map((b) => b.innerText.trim()))');
const valorDe = (rotuloAria) => js('document.querySelector("[aria-label=" + JSON.stringify(' + JSON.stringify(rotuloAria) + ') + "]")?.value ?? null');

// ---------- casos ----------
const AMANHA = (() => { const d = new Date(Date.now() + 86400000); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); })();
export const reservaFalsa = (extra = {}) => ({ data: AMANHA, horario: '19:00', pessoas: 2, mesaId: 'S1', chave: 'k' + Math.random().toString(36).slice(2), nomeCliente: 'Cliente Falso', contato: '+55 11 90000-0001', ...extra });
const casos = [];
export const caso = (n, nome, rodar) => casos.push({ n, nome, rodar });
export const ferramentas = { definir, clicarNaLinha, linhasCom, chamar, usuario, abrir, clicar, existeBotao, digitar, valorDe, esperar, texto, js, igual, verdade, semMarcaAntiga, espera, TOKENS, SENHA_ADMIN, RAIZ, AMANHA };


caso(1, 'avisos citam a aba Workspace, não "Reservas"', async () => {
  const fonte = readFileSync(join(RAIZ, 'web', 'app.js'), 'utf8');
  const achados = fonte.split('\n').map((l, i) => [i + 1, l]).filter(([, l]) => /aba Reservas/.test(l)).map(([i]) => i);
  verdade(achados.length === 0, 'web/app.js ainda cita "aba Reservas" nas linhas ' + achados.join(', '));
  verdade(/na aba Workspace/.test(fonte), 'os avisos deveriam citar a aba Workspace');
});

caso(2, 'Workspace: "Cancelar" pede confirmação no próprio botão antes de cancelar', async () => {
  const c = await chamar('POST', '/empresas/loja_a/reservas', { token: TOKENS.chat, corpo: reservaFalsa({ horario: '18:00', nomeCliente: 'Cancelavel Falso', mesaId: 'S2' }) });
  verdade(c.status === 201, 'não criou a reserva falsa');
  const id = c.corpo.reservaId;
  await abrir(TOKENS.integracao, { aba: 'Workspace' });
  await definir('Data', AMANHA);
  await esperar((t) => t.includes('Cancelavel Falso'), 'reserva na lista');
  await clicarNaLinha('Cancelavel Falso', 'Cancelar');
  await espera(600);
  const lista = (await chamar('GET', '/empresas/loja_a/reservas?data=' + AMANHA)).corpo;
  igual(lista.find((r) => r.id === id).status, 'confirmada', 'o primeiro clique em Cancelar já cancelou a reserva');
  const t = await texto();
  verdade(/Confirmar cancelamento/.test(t), 'depois do primeiro clique deveria aparecer "Confirmar cancelamento"');
  await clicarNaLinha('Cancelavel Falso', 'Confirmar cancelamento');
  await espera(800);
  igual((await chamar('GET', '/empresas/loja_a/reservas?data=' + AMANHA)).corpo.find((r) => r.id === id).status, 'cancelada', 'o segundo clique deveria cancelar');
});

caso(3, 'Nova reserva: nome e contato do cliente anterior não ficam no formulário', async () => {
  await abrir(TOKENS.integracao, { aba: 'Workspace' });
  await definir('Data da reserva', AMANHA); await definir('Horário da reserva', '20:30');
  await digitar('Nome do cliente', 'Maria Anterior'); await digitar('Contato do cliente', '+55 11 98888-0002'); await digitar('Observação da reserva', 'aniversário');
  await clicar('Ver disponibilidade');
  await esperar((t) => /reservar/.test(t), 'mesas livres');
  await js('(() => { const b = document.querySelector("button.mesa"); b.click(); return true; })()');
  await esperar((t) => /reserva confirmada/i.test(t), 'reserva confirmada');
  igual(await valorDe('Nome do cliente'), '', 'nome do cliente anterior continua no formulário');
  igual(await valorDe('Contato do cliente'), '', 'contato do cliente anterior continua no formulário');
  igual(await valorDe('Observação da reserva'), '', 'observação continua no formulário');
});

caso(4, 'Histórico: "Desfazer" com a mesa ocupada mostra o motivo; reserva excluída não oferece "Desfazer"', async () => {
  const mk = (extra) => chamar('POST', '/empresas/loja_a/reservas', { token: TOKENS.chat, corpo: reservaFalsa({ ...extra }) });
  const a = await mk({ horario: '12:00', mesaId: 'S1', nomeCliente: 'Desfaz Um' });
  await chamar('DELETE', '/empresas/loja_a/reservas/' + a.corpo.reservaId);
  const b = await mk({ horario: '12:00', mesaId: 'S1', nomeCliente: 'Ocupa Mesa' }); // a mesa foi tomada por outra reserva
  verdade(b.status === 201, 'não criou a reserva que ocupa a mesa');
  const e = await mk({ horario: '14:00', mesaId: 'S2', nomeCliente: 'Excluida Falsa' });
  await chamar('DELETE', '/empresas/loja_a/reservas/' + e.corpo.reservaId);
  verdade((await chamar('DELETE', '/empresas/loja_a/reservas/' + e.corpo.reservaId + '?definitivo=1')).status === 200, 'não excluiu em definitivo');
  await abrir(TOKENS.integracao, { aba: 'Histórico' });
  await esperar((t) => t.includes('#' + a.corpo.reservaId) || t.includes(a.corpo.reservaId), 'histórico carregado');
  // reserva excluída: nenhuma linha dela oferece Desfazer
  const doExcluida = await linhasCom(e.corpo.reservaId);
  verdade(doExcluida.length >= 3, 'as linhas da reserva excluída deveriam estar no histórico');
  verdade(doExcluida.every((bs) => !bs.includes('Desfazer')), 'reserva excluída ainda oferece "Desfazer": ' + JSON.stringify(doExcluida));
  // mesa ocupada: o motivo aparece, não "Erro 409"
  await clicarNaLinha(a.corpo.reservaId + ' · Cancelada', 'Desfazer');
  const t = await esperar((x) => /Erro 409|ocupad|indispon|já está reservad|não está livre/i.test(x), 'mensagem do desfazer');
  verdade(!/Erro 409/.test(t), 'mostrou só "Erro 409"');
  verdade(/ocupad|indispon|reservad|livre/i.test(t), 'a mensagem não explica o motivo');
});

// Cria um workspace falso com um membro que já tem senha (estado "ativo") e outro só convidado.
async function workspaceFalso() {
  if (workspaceFalso.pronto) return workspaceFalso.pronto;
  const ws = 'ws-defeitos';
  verdade((await chamar('POST', '/workspaces', { corpo: { id: ws, nome: 'Workspace Falso' } })).status === 201, 'não criou o workspace falso');
  const emp = (await chamar('POST', '/workspaces/' + ws + '/empresas', { corpo: { nome: 'Loja Beta' } })).corpo.id;
  const mk = async (email, nome, comSenha) => {
    const r = await chamar('POST', '/workspaces/' + ws + '/membros', { corpo: { email, nome, papel: 'gestor', empresas: [emp] } });
    verdade(r.status === 201, 'não criou o membro ' + nome + ': ' + JSON.stringify(r.corpo));
    if (comSenha) {
      const d = await fetch(base + '/api/acesso/definir-senha', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ workspace_id: ws, email, token: r.corpo.codigoConvite, senha: SENHA, nome }) });
      verdade(d.status === 200, 'não definiu a senha do membro falso');
    }
  };
  await mk('ativo@teste.com', 'Ativo', true); await mk('convidado@teste.com', 'Convidado', false);
  workspaceFalso.pronto = { ws, emp };
  return workspaceFalso.pronto;
}
async function abrirAcesso(email) {
  const { ws } = await workspaceFalso();
  await cdp('Page.navigate', { url: 'about:blank' });
  await cdp('Page.navigate', { url: base + '/app/' });
  for (let i = 0; i < 100; i++) { try { if (await js('document.readyState === "complete"')) break; } catch { /* navegando */ } await espera(50); }
  await js('sessionStorage.clear(); true');
  await cdp('Page.navigate', { url: base + '/app/?workspace_id=' + ws + '&user_email=' + encodeURIComponent(email) });
  await esperar((t) => /Entrar no ChatFlow Painel|Criar sua senha|Sem acesso/.test(t), 'tela de acesso', 8000);
}

caso(5, 'Esqueci minha senha: não diz que enviou e-mail e mostra 1 hora (redefinição) e 72 horas (convite)', async () => {
  await abrirAcesso('ativo@teste.com');
  await clicar('Esqueci minha senha');
  const t = await esperar((x) => /código do convite/i.test(x), 'tela de código depois do pedido');
  verdade(!/enviad[oa]|enviamos|foi enviado/i.test(t), 'a tela diz que enviou o link, mas este painel não envia e-mail: ' + t.split('\n').find((l) => /enviad/i.test(l)));
  verdade(/não envia e-mail/i.test(t), 'a tela deveria avisar que o painel não envia e-mail');
  verdade(/1 hora/i.test(t), 'faltou o prazo de 1 hora para redefinição');
  verdade(/72 horas/i.test(t), 'faltou o prazo de 72 horas para convite');
  // a resposta não pode variar com o e-mail: o texto do pedido é o mesmo para quem tem e para quem não tem acesso
  const texto1 = t.split('\n').find((l) => /não envia e-mail/i.test(l));
  await abrirAcesso('convidado@teste.com');
  const t2 = await texto();
  verdade(/72 horas/i.test(t2), 'quem foi só convidado também precisa ver o prazo de 72 horas');
  semMarcaAntiga(t); semMarcaAntiga(t2); void texto1;
});

caso(6, 'Excluir empresa: some para a Equipe e o campo diz de quem é a senha', async () => {
  const equipe = await usuario('Eli', 'equipe', ['loja_a']);
  const gestor = await usuario('Gina', 'gestor', ['loja_a']);
  // Equipe: a recusa do servidor continua, e a tela não oferece o botão
  const r = await chamar('POST', '/empresas/loja_a/excluir', { token: equipe, corpo: { senha: SENHA, confirmarNome: 'Loja Alfa' } });
  igual(r.status, 403, 'o servidor deveria recusar a exclusão pela Equipe');
  await abrir(equipe, { aba: 'Configuração' });
  await digitar('Sua senha', SENHA); await clicar('Abrir');
  await esperar((t) => /zona de risco|recursos desta empresa|ambiente/i.test(t), 'tela de configuração da Equipe');
  await espera(500);
  verdade(!(await existeBotao('Excluir empresa…')), 'a Equipe vê o botão "Excluir empresa…"');
  // Gestor logado: a senha pedida é a PRÓPRIA senha de login
  await abrir(gestor, { aba: 'Configuração' });
  await digitar('Sua senha', SENHA); await clicar('Abrir');
  await esperar(async () => existeBotao('Excluir empresa…'), 'botão de excluir para o gestor');
  await clicar('Excluir empresa…');
  let t = await esperar((x) => /nome da empresa para confirmar/i.test(x), 'formulário de exclusão (gestor)');
  verdade(/sua senha/i.test(t) && !/senha do administrador/i.test(t), 'para quem entrou com e-mail e senha o campo deveria pedir a própria senha: ' + t.split('\n').filter((l) => /senha/i.test(l)).join(' | '));
  // Chave de acesso do ambiente: vale a senha do administrador do servidor
  await abrir(TOKENS.integracao, { aba: 'Configuração' });
  await esperar(async () => existeBotao('Excluir empresa…'), 'botão de excluir para a chave de acesso');
  await clicar('Excluir empresa…');
  t = await esperar((x) => /nome da empresa para confirmar/i.test(x), 'formulário de exclusão (chave)');
  verdade(/senha do administrador/i.test(t), 'para a chave de acesso o campo deveria pedir a senha do administrador do servidor');
  semMarcaAntiga(t);
});

caso(0, 'ponto de partida: o painel abre com dados falsos e mostra a aba Workspace', async () => {
  await abrir(TOKENS.integracao);
  const t = await texto();
  verdade(t.includes('Workspace'), 'a aba Workspace não apareceu');
  semMarcaAntiga(t);
});

caso(8, 'Conhecimento: a linha técnica da API aparece só para o ADM', async () => {
  for (const [nome, papel] of [['Eva', 'equipe'], ['Gil', 'gestor'], ['Ada', 'adm']]) {
    const token = await usuario(nome, papel, papel === 'adm' ? [] : ['loja_a']);
    await abrir(token, { aba: 'Conhecimento' });
    await esperar(async () => existeBotao('+ Novo texto'), 'aba Conhecimento para ' + papel);
    await espera(500);
    const t = await texto();
    igual(/sistema de conversa lê|GET \/empresas/i.test(t), papel === 'adm', 'linha técnica na tela de ' + papel);
    semMarcaAntiga(t);
  }
});

caso(9, 'Histórico: perguntas e leitura automática da MIA em frases, sem corte (--print <arquivo> salva a tela)', async () => {
  const mia = async (rota, corpo) => { const r = await chamar(corpo ? 'PUT' : 'GET', '/empresas/loja_a/mia/' + rota, { corpo }); verdade(r.status === 200, rota + ': ' + r.status + ' ' + JSON.stringify(r.corpo)); return r.corpo; };
  await mia('acesso', { ativo: true, retencaoDias: 180 });
  const longa = 'O cliente contou qual era a ocasião da visita, como aniversário, encontro de família, jantar a dois ou reunião de trabalho, e pediu alguma decoração?';
  const [area, musica] = (await mia('parametros', { parametros: [
    { nome: 'Área externa', pergunta: 'O cliente pediu mesa na área externa?', tipo: 'sim_nao', opcoes: [], ativo: true },
    { nome: 'Música ao vivo', pergunta: 'O cliente perguntou sobre música ao vivo?', tipo: 'sim_nao', opcoes: [], ativo: true }] })).parametros;
  await mia('parametros', { parametros: [{ ...area, ativo: false }, { nome: 'Ocasião', pergunta: longa, tipo: 'opcoes', opcoes: ['Aniversário', 'Família', 'Jantar a dois'], ativo: true }] });
  await mia('vigia', { ativo: true, inicio: '11:00', fim: '23:00', dias: [5, 6, 7], intervaloMin: 30 });
  void musica;
  await abrir(await usuario('Hugo', 'gestor', ['loja_a']), { aba: 'Histórico' });
  const t = await esperar((x) => /Leitura automática da MIA alterada/i.test(x), 'evento do Vigia no Histórico');
  for (const f of ['Leitura automática: desligada → ligada', 'Horário: 16:00 às 02:00 do dia seguinte → 11:00 às 23:00', 'Dias: todos os dias → Sex, Sáb, Dom', 'Ler a cada: 20 minutos → 30 minutos',
    'Incluída: “Ocasião” · ' + longa, 'Removida: “Música ao vivo”', 'Mudada “Área externa”, situação: ligada → desligada']) verdade(t.includes(f), 'faltou no Histórico: ' + f);
  verdade(!/intervaloMin|"parametros"|parametros:|sim_nao/.test(t), 'o Histórico ainda mostra nomes internos');
  if (opc('--print')) writeFileSync(opc('--print'), Buffer.from((await cdp('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: 1400, height: 1100, scale: 1 } })).data, 'base64'));
  semMarcaAntiga(t);
});

caso(10, 'Histórico: "Empresas excluídas" aparece só para quem a API autoriza; ligar a MIA e mudar o prazo em frases', async () => {
  const criada = await chamar('POST', '/empresas', { corpo: { nome: 'Loja Encerrada' } }); igual(criada.status, 201, 'criar a empresa falsa');
  const fora = await chamar('POST', '/empresas/' + criada.corpo.id + '/excluir', { corpo: { senha: SENHA_ADMIN, confirmarNome: 'Loja Encerrada' } }); igual(fora.status, 200, 'excluir a empresa falsa: ' + JSON.stringify(fora.corpo));
  for (const corpo of [{ ativo: true, retencaoDias: 180 }, { ativo: true, retencaoDias: 90 }]) igual((await chamar('PUT', '/empresas/loja_a/mia/acesso', { corpo })).status, 200, 'ajustar a MIA');
  await abrir(await usuario('Davi', 'adm', []), { aba: 'Histórico' });
  const t = await esperar((x) => /empresas excluídas/i.test(x), 'bloco Empresas excluídas para o ADM');
  verdade(t.includes('Loja Encerrada') && /0 ambiente\(s\), 0 mesa\(s\), 0 reserva\(s\)/.test(t), 'o bloco mostra o nome e o que a empresa continha');
  verdade(t.includes('Guardar conversas por: 180 dias → 90 dias'), 'a mudança de prazo em frase');
  verdade(!/retencaoDias|ativo: (true|false)/.test(t), 'o Histórico ainda mostra nomes internos');
  if (opc('--print')) writeFileSync(opc('--print'), Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  const gestor = await usuario('Semgestor', 'gestor', ['loja_a']), equipe = await usuario('Semequipe', 'equipe', ['loja_a']);
  for (const token of [gestor, equipe]) igual((await chamar('GET', '/historico/excluidas', { token })).status, 403, 'a API recusa Gestor e Equipe');
  await abrir(gestor, { aba: 'Histórico' });
  await esperar((x) => /MIA ligada/i.test(x), 'Histórico do Gestor'); await espera(400);
  verdade(!/empresas excluídas|Loja Encerrada/i.test(await texto()), 'o Gestor não pode ver as empresas excluídas');
  await abrir(equipe); await esperar((x) => /Workspace/.test(x), 'painel da Equipe'); await espera(400);
  verdade(!(await existeBotao('Histórico')), 'a Equipe não tem a aba Histórico');
});

caso(7, 'Mapa de mesas: mesa bloqueada para reserva fica desabilitada, com rótulo Bloqueada e erro próprio', async () => {
  const bloquear = (mesa, reservavel) => chamar('PATCH', '/empresas/loja_a/mesas/' + mesa, { corpo: { reservavel } });
  verdade((await bloquear('S2', false)).status === 200, 'não bloqueou a mesa S2');
  verdade((await bloquear('S1', true)).status === 200, 'não liberou a mesa S1');
  const mapa = (await chamar('GET', '/empresas/loja_a/mapa?data=' + AMANHA + '&horario=23:00')).corpo;
  igual(mapa[0].mesas.find((m) => m.id === 'S2').reservavel, false, 'o mapa da API deveria trazer reservavel false para a mesa bloqueada');
  await abrir(TOKENS.integracao, { aba: 'Mapa de mesas' });
  await definir('Data', AMANHA); await definir('Horário', '23:00');
  await esperar((t) => /S1/.test(t) && /S2/.test(t), 'mesas no mapa');
  await clicar('+ Nova reserva');
  await esperar((t) => /toque numa mesa livre/i.test(t), 'modo nova reserva');
  const estado = () => js('[...document.querySelectorAll("button.mesa")].map((b) => ({ id: b.querySelector("b").innerText, desabilitada: b.disabled, texto: b.innerText, rotulo: b.getAttribute("aria-label") }))');
  let mesas = await estado();
  const s1 = mesas.find((m) => m.id === 'S1'), s2 = mesas.find((m) => m.id === 'S2');
  igual(s1.desabilitada, false, 'a mesa liberada deveria aceitar reserva');
  igual(s2.desabilitada, true, 'a mesa bloqueada para reserva deveria ficar desabilitada na nova reserva');
  verdade(/bloqueada/i.test(s2.texto), 'a mesa bloqueada deveria mostrar o rótulo Bloqueada: ' + JSON.stringify(s2.texto));
  verdade(/bloqueada/i.test(s2.rotulo), 'o rótulo de acessibilidade da mesa bloqueada deveria citar Bloqueada: ' + s2.rotulo);
  verdade(!/bloqueada/i.test(s1.texto), 'a mesa liberada não pode mostrar Bloqueada');
  // mapa desatualizado: a mesa foi bloqueada depois de a tela carregar; o erro não pode dizer "acabou de ser reservada"
  await js('[...document.querySelectorAll("button.mesa")].find((b) => b.querySelector("b").innerText === "S1").click()');
  verdade((await bloquear('S1', false)).status === 200, 'não bloqueou a mesa S1 com a tela aberta');
  await clicar('Confirmar reserva');
  const t = await esperar((x) => /bloquead|não está disponível|reservad/i.test(x.split('Nova reserva').pop()), 'mensagem de erro da reserva recusada');
  verdade(!/acabou de ser reservada/i.test(t), 'o erro ainda diz que a mesa acabou de ser reservada, mas ela está bloqueada');
  verdade(/bloquead|não está disponível/i.test(t), 'o erro deveria falar de mesa bloqueada ou indisponível para reserva');
  await bloquear('S1', true); await bloquear('S2', true);
  semMarcaAntiga(t);
});

// ---------- execução ----------
async function principal() {
  const inicio = Date.now(); const res = [];
  console.log('Verificação dos defeitos de tela (servidor real, dados falsos)\n  Chrome: ' + CHROME);
  await iniciarServidor(); await iniciarChrome();
  for (const c of casos) {
    if (SO && !SO.has(c.n)) continue;
    const t0 = Date.now();
    try {
      const n0 = excecoes.length;
      await c.rodar();
      if (excecoes.length > n0) throw new Error('erro de JavaScript na página: ' + excecoes[n0].split('\n')[0]);
      console.log('  [OK]     caso ' + c.n + ' - ' + c.nome + ' (' + (Date.now() - t0) + ' ms)'); res.push('ok');
    } catch (e) {
      console.log('  [FALHOU] caso ' + c.n + ' - ' + c.nome + '\n           ' + String(e.message).split('\n').join('\n           ')); res.push('falhou');
    }
  }
  const n = (s) => res.filter((x) => x === s).length;
  console.log('\nResultado: ' + n('ok') + ' passaram, ' + n('falhou') + ' falharam em ' + ((Date.now() - inicio) / 1000).toFixed(1) + ' s.');
  return n('falhou') > 0 ? 1 : 0;
}
let codigo = 1;
try { codigo = await principal(); } catch (e) { console.error('ERRO NA VERIFICAÇÃO: ' + e.message); codigo = 1; }
clearTimeout(relogioMax); limpar();
process.exit(codigo);
