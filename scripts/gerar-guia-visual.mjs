// Gera o guia visual para usuários (docs/guia-visual): prints numerados e vídeos curtos, com o painel real e dados fictícios.
// Uso: node scripts/gerar-guia-visual.mjs prints | reservar | alterar | ensinar | entender   (cada parte sobe o seu servidor; ~1 min)
// Mostra só o uso: nada de API, chaves, fluxo ou configuração do agente. Precisa do Chrome e do ffmpeg.
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PARTE = process.argv[2];
const RAIZ = dirname(dirname(fileURLToPath(import.meta.url)));
const SAIDA = join(RAIZ, 'docs', 'guia-visual');
const PARTES = ['prints', 'reservar', 'alterar', 'ensinar', 'entender'];
if (!PARTES.includes(PARTE)) { console.log('use:', PARTES.join(' | ')); process.exit(2); }
for (const p of ['img', 'videos']) mkdirSync(join(SAIDA, p), { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), 'guia-'));
const PORTA = 18950 + PARTES.indexOf(PARTE);
const B = `http://127.0.0.1:${PORTA}`;
const TI = 'token-ficticio-integracao';
const SENHA = 'senha-ficticia-1';
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const dia = (n) => { const d = new Date(Date.now() + n * 86400000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

const env = { ...process.env, PORT: String(PORTA), CHATFLOW_BANCO: 'sqlite', CHATFLOW_BANCO_ARQUIVO: join(tmp, 'a.sqlite'), CHATFLOW_TOKEN_INTEGRACAO: TI,
  CHATFLOW_TOKEN_CLIENTE: 'token-ficticio-cliente', CHATFLOW_TOKEN_CHAT: 'token-ficticio-chat', CHATFLOW_ADMIN_SENHA: SENHA };
delete env.CHATFLOW_CONVERSAS_CHAVES;
const srv = spawn(process.execPath, ['src/server.js'], { cwd: RAIZ, env, stdio: 'ignore' });
let chrome, ws, codigo = 0;

async function api(metodo, rota, corpo, token = TI) {
  const r = await fetch(B + rota, { method: metodo, headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined });
  const dados = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`${metodo} ${rota}: ${r.status} ${JSON.stringify(dados)}`);
  return dados;
}

async function semear() {
  const e = (await api('POST', '/empresas', { nome: 'Cantina Exemplo' })).id;
  const base = `/empresas/${e}`;
  await api('POST', '/usuarios', { nome: 'Ana', email: 'ana@exemplo.com', papel: 'gestor', senha: SENHA, empresas: [e] });
  await api('PUT', `${base}/mia/acesso`, { ativo: true });
  const existentes = (await api('GET', `${base}/mapa?data=${dia(0)}&horario=20:00`)).map((a) => a.ambiente);
  const mesas = [];
  for (const [ambiente, letra, lugares] of [['Salão', 'S', [2, 2, 4, 4, 4, 6]], ['Varanda', 'V', [2, 4, 4, 8]]]) {
    if (!existentes.includes(ambiente)) await api('POST', `${base}/ambientes`, { nome: ambiente });
    for (const [i, capacidade] of lugares.entries()) {
      const m = await api('POST', `${base}/mesas`, { ambiente, capacidade, descricao: letra === 'V' ? 'Área externa' : 'Área interna' });
      mesas.push(m.id ?? m.mesa?.id ?? `${letra}${i + 1}`);
    }
  }
  const reservar = (mesaId, horario, pessoas, nomeCliente, observacao) => api('POST', `${base}/reservas`, { data: dia(0), horario, pessoas, mesaId, chave: crypto.randomUUID(), nomeCliente, contato: '+55 11 90000-0000', observacao });
  await reservar(mesas[2], '19:30', 3, 'Marina (exemplo)', 'Aniversário');
  await reservar(mesas[7], '20:00', 4, 'Paulo (exemplo)');
  await reservar(mesas[0], '20:30', 2, 'Lia (exemplo)');
  await api('POST', `${base}/conhecimento`, { tipo: 'texto', titulo: 'Horário de funcionamento', texto: 'De terça a domingo, das 18h às 23h30. Segunda fechado.' });
  await api('POST', `${base}/conhecimento`, { tipo: 'tabela', titulo: 'Preços das pizzas', tabela: { colunas: ['Pizza', 'Média', 'Grande'], linhas: [['Margherita', 'R$ 48', 'R$ 62'], ['Calabresa', 'R$ 46', 'R$ 60'], ['Quatro queijos', 'R$ 52', 'R$ 68']] } });
  await api('PUT', `${base}/mia/parametros`, { parametros: [
    { nome: 'Área externa', pergunta: 'O cliente pediu mesa na área externa?', tipo: 'sim_nao' },
    { nome: 'Ocasião', pergunta: 'Qual era a ocasião?', tipo: 'opcoes', opcoes: ['Aniversário', 'Jantar a dois', 'Família'] }] });
  // Mais conversas de sexta a domingo, como num restaurante.
  const DIAS_ATRAS = Array.from({ length: 29 }, (_, d) => Array(({ 0: 6, 5: 8, 6: 10 })[new Date(Date.now() - d * 86400000).getDay()] ?? 2 + (d % 3)).fill(d)).flat();
  const motivos = ['Preço da entrega', 'Preço da entrega', 'Demora na resposta', 'Sem mesa no horário'];
  const conversas = Array.from({ length: 150 }, (_, i) => {
    const s = (i * 7919) % 100;
    const desfecho = s < 58 ? 'concluiu' : s < 78 ? 'desistiu' : s < 86 ? 'reclamou' : 'em_andamento';
    return { id: 'ex' + i, canal: ['whatsapp', 'whatsapp', 'whatsapp', 'instagram', 'web'][i % 5], inicio: new Date(Date.now() - DIAS_ATRAS[i % DIAS_ATRAS.length] * 86400000 - 3600000).toISOString(), mensagens: 4 + (i % 9), desfecho,
      ...(desfecho === 'desistiu' ? { motivo: motivos[i % 4], resumo: 'Exemplo de resumo da conversa' } : desfecho === 'reclamou' ? { motivo: i % 3 ? 'Pedido atrasou' : 'Item em falta', resumo: 'Exemplo de resumo da conversa' } : {}),
      contato: `+55 11 90000-${String(1000 + (i % 90))}`, respostas: { p1: i % 3 ? 'sim' : 'não', p2: ['Família', 'Aniversário', 'Família', 'Jantar a dois', 'Aniversário', 'Família', 'Família'][i % 7] },
      termos: [{ termo: 'pizza', n: 2 }, { termo: ['reserva', 'cardápio', 'entrega', 'aniversário', 'varanda'][i % 5], n: 1 + (i % 3) }] };
  });
  for (let i = 0; i < conversas.length; i += 50) await api('POST', `${base}/mia/conversas`, { conversas: conversas.slice(i, i + 50) });
  if (PARTE === 'prints') { // leitura automática já em uso: última e próxima leitura preenchidas
    const { chave } = await api('POST', `${base}/api/chave`);
    const hora = (h) => new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hourCycle: 'h23' }).format(new Date(Date.now() + h * 3600000)).padStart(2, '0') + ':00';
    await api('PUT', `${base}/mia/vigia`, { ativo: true, inicio: hora(-1), fim: hora(9), dias: [1, 2, 3, 4, 5, 6, 7], intervaloMin: 20 });
    const { rodada } = await api('POST', `${base}/mia/vigia/rodada`, {}, chave);
    await api('POST', `${base}/mia/vigia/fim`, { rodada, ok: true }, chave);
  }
  return { mesas, token: (await api('POST', '/login', { email: 'ana@exemplo.com', senha: SENHA })).token };
}

// ---------- navegador ----------
let n = 0;
const pend = new Map();
let aoQuadro = null;
const cdp = (method, params = {}) => new Promise((resolve, reject) => { const id = ++n; pend.set(id, (m) => (m.error ? reject(new Error(method + ': ' + m.error.message)) : resolve(m.result))); ws.send(JSON.stringify({ id, method, params })); });
async function js(x) {
  const r = await cdp('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
}
async function abrirChrome() {
  chrome = spawn(process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + join(tmp, 'perfil'),
    '--no-first-run', '--hide-scrollbars', '--disable-extensions', '--disable-background-networking', '--lang=pt-BR', 'about:blank'], { stdio: 'ignore' });
  const arq = join(tmp, 'perfil', 'DevToolsActivePort');
  for (let i = 0; i < 200 && !existsSync(arq); i++) await espera(100);
  const alvo = (await (await fetch('http://127.0.0.1:' + readFileSync(arq, 'utf8').split('\n')[0].trim() + '/json/list')).json()).find((t) => t.type === 'page');
  ws = new WebSocket(alvo.webSocketDebuggerUrl);
  await new Promise((r) => { ws.onopen = r; });
  ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id) { pend.get(m.id)?.(m); pend.delete(m.id); } else if (m.method === 'Page.screencastFrame') aoQuadro?.(m.params); };
  await cdp('Page.enable'); await cdp('Runtime.enable');
}
const tela = (width, height, deviceScaleFactor) => cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: false });
async function ate(x, oQue) {
  for (let i = 0; i < 200; i++) { if (await js(x)) return; await espera(50); }
  throw new Error('não apareceu: ' + oQue);
}

// Ajudantes dentro da página: achar elementos pelo que o usuário lê, numerar, cursor, legenda e cartões. A última linha some com texto técnico.
const AJUDA = `(() => {
  const vis = (x) => { const r = x.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  window.G = {
    achar(a) {
      if (a.sel) return [...document.querySelectorAll(a.sel)].filter(vis)[a.n ?? 0];
      const igual = (x) => (x.innerText ?? '').trim().toLowerCase().startsWith(a.t.toLowerCase());
      return [...document.querySelectorAll(a.em ?? 'button,[role=tab],h2,h3,label')].filter((x) => vis(x) && igual(x))[a.n ?? 0];
    },
    numerar(lista) {
      document.querySelectorAll('.g-num').forEach((x) => x.remove());
      lista.forEach((a, i) => {
        const el = this.achar(a); if (!el) throw new Error('sem ' + JSON.stringify(a));
        const r = el.getBoundingClientRect(), b = document.createElement('div');
        b.className = 'g-num'; b.textContent = i + 1;
        b.style.cssText = 'position:absolute;z-index:99999;width:26px;height:26px;border-radius:50%;background:#d6336c;color:#fff;font:700 15px/26px system-ui;text-align:center;box-shadow:0 0 0 3px #fff;left:' + (a.lado === 'direita' ? r.right + scrollX + 4 : Math.max(2, r.left + scrollX - 30)) + 'px;top:' + (r.top + scrollY - 15) + 'px';
        document.body.appendChild(b);
      });
    },
    preparar() {
      const d = document.createElement('div');
      d.innerHTML = '<div id="g-leg" style="position:fixed;left:0;right:0;bottom:0;z-index:99990;background:#020e1a;color:#fff;font:600 24px/32px system-ui;padding:16px 40px;text-align:center;border-top:4px solid #ff9550;opacity:0;pointer-events:none;transition:opacity .3s"></div>'
        + '<div id="g-car" style="position:fixed;inset:0;z-index:99998;pointer-events:none;background:#020e1a;color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:20px;text-align:center;transition:opacity .4s"><img src="logo-chatflow.png" style="height:64px"><div id="g-car-t" style="font:700 46px/56px system-ui;max-width:900px"></div><div id="g-car-s" style="font:400 25px/36px system-ui;color:#cbd5e1;max-width:820px"></div></div>'
        + '<svg id="g-cur" width="30" height="30" viewBox="0 0 24 24" style="position:fixed;z-index:99995;left:620px;top:380px;pointer-events:none;transition:left .55s ease,top .55s ease,transform .12s;filter:drop-shadow(0 2px 3px rgba(0,0,0,.4))"><path d="M4 2l15 11-7 1 4 7-3 1-4-7-5 5z" fill="#fff" stroke="#020e1a" stroke-width="1.5"/></svg>';
      document.body.appendChild(d);
    },
    cartao(t, s) { const c = document.getElementById('g-car'); if (t === null) { c.style.opacity = 0; return; } document.getElementById('g-car-t').textContent = t; document.getElementById('g-car-s').textContent = s; c.style.opacity = 1; },
    legenda(t) { const l = document.getElementById('g-leg'); l.style.opacity = t ? 1 : 0; if (t) l.textContent = t; },
    async ir(a) {
      const el = this.achar(a); if (!el) throw new Error('sem ' + JSON.stringify(a));
      let r = el.getBoundingClientRect();
      if (r.top < 120 || r.bottom > innerHeight - 110) { window.scrollBy({ top: r.top - 230, behavior: 'smooth' }); await new Promise((f) => setTimeout(f, 700)); r = el.getBoundingClientRect(); }
      const x = r.left + Math.min(r.width / 2, 130), y = r.top + Math.min(r.height / 2, 24), c = document.getElementById('g-cur');
      if (c) { c.style.left = x - 4 + 'px'; c.style.top = y - 2 + 'px'; await new Promise((f) => setTimeout(f, 620)); }
      return { x, y };
    },
  };
  const limpar = () => document.querySelectorAll('#root *').forEach((x) => { if (!x.childElementCount && /^\\s*(O sistema de conversa lê|v\\d+\\.\\d)/i.test(x.textContent)) x.style.display = 'none'; });
  new MutationObserver(limpar).observe(document.documentElement, { childList: true, subtree: true }); limpar();
})()`;

async function entrar(token, aba) {
  await cdp('Page.navigate', { url: B + '/app/' }); await espera(500);
  await js(`sessionStorage.setItem('k1token',${JSON.stringify(token)})`);
  await cdp('Page.navigate', { url: B + '/app/?r=1' });
  await ate(`[...document.querySelectorAll('button,[role=tab]')].some((x) => x.innerText.trim() === 'MIA')`, 'painel');
  await js(AJUDA);
  await js(`G.achar({ t: ${JSON.stringify(aba)} }).click()`);
  await espera(700);
}
const existe = (a) => `Boolean(G.achar(${JSON.stringify(a)}))`;
const texto = (s) => `document.body.innerText.toLowerCase().includes(${JSON.stringify(s.toLowerCase())})`;

// ---------- roteiro ----------
const campo = (rotulo, i = 0) => ({ sel: `[aria-label="${rotulo}"]`, n: i });
const roteiro = {
  legenda: (t, ms = 1500) => js(`G.legenda(${JSON.stringify(t)})`).then(() => espera(ms)),
  async clicar(a) {
    const { x, y } = await js(`G.ir(${JSON.stringify(a)})`);
    await js(`document.getElementById('g-cur').style.transform='scale(.75)'`);
    for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
    await espera(150); await js(`document.getElementById('g-cur').style.transform=''`); await espera(450);
  },
  async digitar(a, t, { limpar = false } = {}) {
    await this.clicar(a);
    if (limpar) await js('document.activeElement.select()');
    for (const c of t) { await cdp('Input.insertText', { text: c }); await espera(38); }
    await espera(250);
  },
  mostrar: (a) => js(`G.ir(${JSON.stringify(a)})`),
};

const VIDEOS = {
  reservar: { aba: 'Mapa de mesas', titulo: 'Reserve uma mesa em segundos', sub: 'Sem caderno e sem mesa marcada duas vezes', fim: 'Mesa certa, cliente confirmado', fimSub: 'Sua equipe vê a mesma informação, na hora',
    async cena(r, { mesas }) {
      await r.legenda('Veja no mapa quais mesas estão livres', 2200);
      await r.clicar({ t: '+ Nova reserva' });
      await r.legenda('Diga quantas pessoas e o nome do cliente', 700);
      await r.digitar(campo('Pessoas'), '4', { limpar: true });
      await r.digitar(campo('Nome do cliente'), 'Família Souza (exemplo)');
      await r.digitar(campo('Observação da reserva'), 'Cadeira de bebê');
      await r.legenda('Toque numa mesa livre', 500);
      await r.clicar({ sel: `button.mesa[aria-label^="${mesas[8]},"]` });
      await r.legenda('Confirme e pronto', 400);
      await r.clicar({ t: 'Confirmar reserva' });
      await ate(`!document.querySelector('[aria-label="Nome do cliente"]')`, 'reserva criada'); await espera(500);
      await r.legenda('A mesa muda de cor. Toque nela para ver os dados', 300);
      await r.clicar({ sel: `button.mesa[aria-label^="${mesas[8]},"]` });
      await ate(texto('Cadeira de bebê'), 'dados da reserva'); await espera(2800);
    } },
  alterar: { aba: 'Workspace', titulo: 'O cliente mudou os planos?', sub: 'Ajuste a reserva sem começar de novo', fim: 'Mudou, está atualizado', fimSub: 'Todas as alterações na mesma lista',
    async cena(r) {
      await r.legenda('Todas as reservas do dia em uma lista', 600);
      await r.mostrar({ t: 'Reservas', em: 'h2' }); await espera(1200);
      await r.legenda('Vem mais uma pessoa? Toque no +', 500);
      await r.clicar(campo('Adicionar uma pessoa')); await ate(`G.achar({ sel: 'tbody tr' }).innerText.includes('\\n4\\n')`, 'quarta pessoa'); await espera(900);
      await r.legenda('Mudou o horário? Use Editar', 400);
      await r.clicar({ t: 'Editar', n: 1 });
      await ate(`Boolean(document.querySelector('[aria-label="Novo horário"]'))`, 'edição');
      await js(`(() => { const c = document.querySelector('[aria-label="Novo horário"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(c, '21:30'); c.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      await espera(1100); await r.clicar({ t: 'Salvar alterações' }); await espera(900);
      await r.legenda('Desistiu? Cancele e a mesa volta a ficar livre', 500);
      await r.clicar({ t: 'Cancelar', em: 'button' }); await espera(500);
      await r.clicar({ t: 'Confirmar cancelamento' }); await espera(700);
      await r.legenda('Cancelou por engano? Reative com um clique', 1400);
      await r.clicar({ t: 'Reativar' });
      await ate(`![...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Reativar')`, 'reserva reativada'); await espera(2200);
    } },
  ensinar: { aba: 'Conhecimento', titulo: 'Ensine o atendimento a responder', sub: 'Escreva uma vez e use em todas as próximas conversas', fim: 'Menos perguntas repetidas', fimSub: 'Mais tempo para cuidar de quem está na sua frente',
    async cena(r) {
      await r.legenda('Horários, preços e cardápio em um só lugar', 2200);
      await r.clicar({ t: '+ Novo texto' });
      await r.legenda('Dê um título e escreva como você explicaria ao cliente', 400);
      await r.digitar(campo('Título'), 'Estacionamento');
      await r.digitar({ sel: 'main textarea' }, 'Temos 20 vagas gratuitas, com entrada pela rua lateral.');
      await r.clicar({ t: 'Salvar', em: 'button' });
      await ate(`!document.querySelector('[aria-label="Título"]')`, 'texto salvo');
      await r.legenda('Salvou, já vale para as próximas conversas', 2200);
      await r.legenda('Precisa conferir? Use a busca', 300);
      await r.digitar({ sel: 'input[type=search]' }, 'calabresa'); await espera(700);
      await r.legenda('A resposta aparece marcada', 2400);
    } },
  entender: { aba: 'MIA', titulo: 'Entenda seus clientes', sub: 'Veja o que funciona e o que faz a venda escapar', fim: 'Decida com números', fimSub: 'Descubra o motivo, crie a ação e acompanhe',
    antes: (r) => r.mostrar({ sel: '.mia-kpi', n: 1 }),
    async cena(r) {
      await r.legenda('Quantos falaram com você e quantos concluíram o pedido', 300);
      await r.mostrar({ sel: '.mia-kpi', n: 1 }); await espera(2300);
      await r.legenda('De onde vêm e sobre o que falam', 200);
      await r.mostrar({ t: 'Palavras mais faladas', em: 'h2' }); await espera(2300);
      await r.legenda('Por que as pessoas desistiram', 200);
      await r.mostrar({ t: 'Por que desistiram', em: 'h2' }); await espera(2000);
      await r.legenda('Transforme o motivo em uma ação', 300);
      await r.clicar({ t: 'Agir sobre: Preço da entrega' });
      await r.digitar(campo('Nova ação de melhoria'), 'Informar a taxa de entrega no começo da conversa', { limpar: true });
      await r.clicar({ t: 'Criar ação' }); await espera(600);
      await r.legenda('Quando terminar, marque como feita', 300);
      await r.clicar(campo('Marcar como feita')); await espera(2000);
    } },
};

async function gravar(nome, dados) {
  const v = VIDEOS[nome];
  await tela(1280, 720, 1.5);
  await entrar(dados.token, v.aba);
  await js('G.preparar()'); await js(`G.cartao(${JSON.stringify(v.titulo)}, ${JSON.stringify(v.sub)})`); await espera(600);
  const quadros = [];
  aoQuadro = (p) => { const arq = `q${String(quadros.length).padStart(5, '0')}.jpg`; writeFileSync(join(tmp, arq), Buffer.from(p.data, 'base64')); quadros.push({ arq, t: p.metadata.timestamp }); cdp('Page.screencastFrameAck', { sessionId: p.sessionId }).catch(() => {}); };
  await cdp('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: 1920, maxHeight: 1080 });
  const inicio = Date.now() / 1000;
  await v.antes?.(roteiro); await espera(2600); await js('G.cartao(null)'); await espera(600);
  await v.cena(roteiro, dados);
  await js(`G.legenda('')`); await js(`G.cartao(${JSON.stringify(v.fim)}, ${JSON.stringify(v.fimSub)})`); await espera(700);
  await js(`document.getElementById('g-car').style.transition='none'; document.getElementById('g-car').style.background='#020e1b'`); await espera(2600); // novo quadro com o cartão já opaco
  const fim = Date.now() / 1000;
  await cdp('Page.stopScreencast'); aoQuadro = null;
  // A tela parada não gera quadros: cada um dura até o seguinte.
  const lista = quadros.map((q, i) => `file '${q.arq}'\nduration ${Math.max(0.01, (quadros[i + 1]?.t ?? fim) - (i ? q.t : Math.min(q.t, inicio))).toFixed(3)}`).join('\n') + `\nfile '${quadros.at(-1).arq}'\n`;
  writeFileSync(join(tmp, 'lista.txt'), lista);
  const destino = join(SAIDA, 'videos', nome + '.mp4');
  const f = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-threads', '4', '-f', 'concat', '-safe', '0', '-i', join(tmp, 'lista.txt'), '-vf', 'fps=30,scale=1920:1080:flags=lanczos,format=yuv420p', '-c:v', 'libx264', '-crf', '23', '-preset', 'medium', '-movflags', '+faststart', destino], { encoding: 'utf8' });
  if (f.status !== 0) throw new Error('ffmpeg: ' + f.stderr);
  console.log(`${nome}.mp4: ${quadros.length} quadros, ${(fim - inicio).toFixed(0)} s`);
}

// Página do guia, montada a partir do mesmo telas.json dos prints.
function pagina(TELAS) {
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const secao = (t) => `<section id="${t.id}"><h2>${esc(t.titulo)}</h2><p class="ganho">${esc(t.ganho)}</p>
<img src="img/${t.id}.webp" alt="Tela ${esc(t.titulo)} com os botões numerados" loading="lazy">
<ol>${t.itens.map((i) => `<li><b>${esc(i.nome)}</b> ${esc(i.texto)}</li>`).join('')}</ol>${t.video ? `
<video controls preload="metadata" playsinline src="videos/${t.video}.mp4#t=1" aria-label="Vídeo: ${esc(VIDEOS[t.video].titulo)}"></video>` : ''}</section>`;
  return `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>ChatFlow: guia rápido</title>
<style>
body{margin:0;background:#f5f6f8;color:#0b1220;font:18px/1.55 Inter,"Segoe UI",system-ui,sans-serif}
header{background:#020e1a;color:#fff;padding:36px 20px 30px}header>div,main{max-width:1000px;margin:0 auto}
h1{font-size:34px;line-height:1.2;margin:18px 0 6px}header p{margin:0;color:#cbd5e1}
nav{display:flex;flex-wrap:wrap;gap:8px;margin-top:20px}nav a{color:#fff;border:1px solid #475569;border-radius:8px;padding:8px 14px;text-decoration:none;font-size:16px}nav a:hover,nav a:focus-visible{background:#1e2d40}
main{padding:8px 20px 48px}section{padding:36px 0;border-bottom:1px solid #d1d5db}section:last-child{border:0}
h2{font-size:26px;margin:0}.ganho{margin:2px 0 18px;color:#475569}
img,video{display:block;width:100%;height:auto;border:1px solid #d1d5db;border-radius:10px;box-sizing:border-box}header img{width:auto;height:44px;border:0;border-radius:0}
ol{list-style:none;counter-reset:n;padding:0;margin:18px 0;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,400px),1fr));gap:12px 28px}
li{counter-increment:n;position:relative;padding-left:40px}li:before{content:counter(n);position:absolute;left:0;top:1px;width:26px;height:26px;border-radius:50%;background:#d6336c;color:#fff;font:700 15px/26px system-ui;text-align:center}li b{display:block}
</style></head><body><header><div><img src="img/logo-chatflow.png" alt="ChatFlow"><h1>Guia rápido do painel</h1><p>O que cada tela faz por você, em poucos cliques. Os dados são de exemplo.</p>
<nav>${TELAS.map((t) => `<a href="#${t.id}">${esc(t.titulo)}</a>`).join('')}</nav></div></header>
<main>${TELAS.map(secao).join('\n')}</main></body></html>
`;
}

async function prints(dados) {
  const TELAS = JSON.parse(readFileSync(join(SAIDA, 'telas.json'), 'utf8'));
  copyFileSync(join(RAIZ, 'web', 'logo-chatflow.png'), join(SAIDA, 'img', 'logo-chatflow.png'));
  writeFileSync(join(SAIDA, 'index.html'), pagina(TELAS));
  await tela(1200, 900, 1.5);
  for (const t of TELAS) {
    await entrar(dados.token, t.aba);
    for (const a of t.antes ?? []) { await js(`(() => { const a = ${JSON.stringify(a)}, el = G.achar(a); if (!el) throw new Error('sem ' + JSON.stringify(a)); el.click(); })()`); await espera(500); }
    await espera(400);
    const alvos = t.itens.map((i) => i.alvo);
    await js(`G.numerar(${JSON.stringify(alvos)})`);
    // Recorta do primeiro ao último item, com folga; `recorte` aponta os elementos que precisam aparecer inteiros.
    const clip = await js(`(() => { const rs = ${JSON.stringify([...alvos, ...(t.recorte ?? [])])}.map((a) => G.achar(a).getBoundingClientRect()); const m = document.querySelector('main').getBoundingClientRect();
      const y0 = Math.max(0, Math.min(...rs.map((r) => r.top)) + scrollY - 16), y1 = Math.max(...rs.map((r) => r.bottom)) + scrollY + 30; return { x: Math.max(0, m.left - 10), y: y0, width: m.width + (m.left >= 10 ? 20 : 0), height: y1 - y0, scale: 1 }; })()`);
    const { data } = await cdp('Page.captureScreenshot', { format: 'webp', quality: 88, clip, captureBeyondViewport: true });
    writeFileSync(join(SAIDA, 'img', t.id + '.webp'), Buffer.from(data, 'base64'));
    console.log('print', t.id, Math.round(clip.width) + 'x' + Math.round(clip.height));
  }
}

try {
  for (let i = 0; i < 150; i++) { try { await fetch(B + '/app/'); break; } catch { await espera(100); } }
  const dados = await semear();
  await abrirChrome();
  if (PARTE === 'prints') await prints(dados); else await gravar(PARTE, dados);
} catch (e) { codigo = 1; console.log('ERRO', PARTE, e.message); try { const { data } = await cdp('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(tmpdir(), `guia-erro-${PARTE}.png`), Buffer.from(data, 'base64')); } catch { /* sem página */ } }
finally {
  try { ws?.close(); } catch { /* já fechado */ }
  chrome?.kill(); srv.kill(); await espera(1200);
  try { rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); } catch { console.log('pasta temporária ficou:', tmp); }
  process.exit(codigo);
}
