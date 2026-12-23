'use strict';

// MIA: busca das conversas na plataforma (src/mia-busca.js). Servidor falso em memória, dados fictícios, sem rede.
const test = require('node:test');
const assert = require('node:assert/strict');
const busca = require('../src/mia-busca');
const { validarLote } = require('../src/mia');

const CHAVE = 'chave-ficticia-0000-teste';
const SP = 'America/Sao_Paulo';
const AGORA = Date.parse('2026-12-23T15:00:00Z'); // 12:00 em São Paulo
const S = (iso) => Math.floor(Date.parse(iso) / 1000);

// Plataforma falsa. `msgs`: { user_ns: [ChatMsg] }. `ordem`: 'asc' | 'desc'. Registra cada chamada.
function plataforma({ subs = [], msgs = {}, ordem = 'asc', falha } = {}) {
  const chamadas = [];
  let ativas = 0;
  let pico = 0;
  const buscar = async (url, init = {}) => {
    const u = new URL(url);
    chamadas.push({ url, caminho: u.pathname, params: Object.fromEntries(u.searchParams), init });
    ativas++; pico = Math.max(pico, ativas);
    try {
      await new Promise((r) => setTimeout(r, 2));
      if (falha) { const r = await falha(u, init); if (r) return r; }
      if (u.pathname === '/api/subscribers') {
        const limite = Number(u.searchParams.get('limit'));
        const pagina = Number(u.searchParams.get('page'));
        return resposta(200, { data: subs.slice((pagina - 1) * limite, pagina * limite) });
      }
      if (u.pathname === '/api/subscriber/chat-messages') {
        const de = Number(u.searchParams.get('start_time') ?? 0);
        const ate = u.searchParams.has('end_time') ? Number(u.searchParams.get('end_time')) : Infinity;
        const limite = Number(u.searchParams.get('limit'));
        let lista = (msgs[u.searchParams.get('user_ns')] ?? []).filter((m) => m.ts >= de && m.ts <= ate).sort((a, b) => a.ts - b.ts || a.id - b.id);
        lista = ordem === 'desc' ? lista.reverse().slice(0, limite) : lista.slice(0, limite);
        return resposta(200, { data: lista });
      }
      return resposta(404, {});
    } finally { ativas--; }
  };
  return { buscar, chamadas, pico: () => pico };
}
const resposta = (status, corpo) => ({ status, ok: status >= 200 && status < 300, json: async () => corpo });
const sub = (n, phone = `55119000000${String(n).padStart(2, '0')}`) => ({ user_ns: `f1u${n}`, phone, last_interaction: '2026-12-23 11:00:00' });
let seq = 0;
const msg = (iso, type, content = 'olá') => ({ id: ++seq, type, msg_type: 'text', content, ts: S(iso) });
const rodar = (p, extra = {}) => busca.buscarPagina({ chave: CHAVE, pagina: 1, agora: AGORA, fuso: SP, buscar: p.buscar, ...extra });

test('chaveDaEmpresa: devolve a chave da empresa; JSON inválido, empresa ausente ou valor ruim dão null sem lançar', () => {
  const json = JSON.stringify({ e1: ` ${CHAVE} `, e2: '', e3: 12, e4: null });
  assert.equal(busca.chaveDaEmpresa(json, 'e1'), CHAVE);
  for (const id of ['e2', 'e3', 'e4', 'e9', '__proto__', 'toString', '', undefined, null]) assert.equal(busca.chaveDaEmpresa(json, id), null, String(id));
  for (const ruim of ['{', '', 'null', '[]', '"texto"', '12', undefined, null, {}]) assert.equal(busca.chaveDaEmpresa(ruim, 'e1'), null, String(ruim));
  assert.equal(busca.chaveDaEmpresa({ e1: CHAVE }, 'e1'), CHAVE);
});

test('uma página: só GET, chave no cabeçalho e não na URL, sem redirecionamento, 20 contatos e proxima', async () => {
  const subs = Array.from({ length: 25 }, (_, i) => sub(i + 1));
  const p = plataforma({ subs, msgs: { f1u1: [msg('2026-12-23T13:00:00Z', 'in', 'quero reservar')] } });
  const r = await rodar(p, { pagina: 1 });
  assert.equal(r.contatos, 20);
  assert.equal(r.proxima, 2);
  assert.equal(r.conversas.length, 1);
  const lista = p.chamadas.find((c) => c.caminho === '/api/subscribers');
  assert.deepEqual(lista.params, { is_interacted_in_last_24h: 'yes', limit: '20', page: '1' });
  for (const c of p.chamadas) {
    assert.ok(c.url.startsWith('https://app.nicochat.com/api/'), c.url);
    assert.equal(c.init.method, 'GET');
    assert.equal(c.init.redirect, 'manual');
    assert.equal(c.init.headers.Authorization, `Bearer ${CHAVE}`);
    assert.ok(!c.url.includes(CHAVE) && !c.url.includes('chave'));
    assert.equal(c.init.body, undefined);
  }
  assert.equal(p.chamadas.filter((c) => c.caminho === '/api/subscriber/chat-messages').length, 20);
  const ultima = await rodar(p, { pagina: 2 });
  assert.equal(ultima.contatos, 5);
  assert.equal(ultima.proxima, null, 'página incompleta é a última');
  const vazia = await rodar(plataforma(), { pagina: 1 });
  assert.deepEqual(vazia, { proxima: null, contatos: 0, conversas: [], chamadas: 1 });
  assert.equal(r.chamadas, 21, 'lista + 20 leituras');
});

test('página inválida lança erro (não vira 1 em silêncio) e a décima cheia aponta para a 11', async () => {
  for (const pagina of [0, -1, 1.5, '2', NaN, null, 11, 1000]) {
    const p = plataforma({ subs: [sub(1)] });
    await assert.rejects(() => rodar(p, { pagina }), (e) => e instanceof RangeError && !String(e.message).includes(CHAVE), String(pagina));
    assert.equal(p.chamadas.length, 0);
  }
  const subs = Array.from({ length: 200 }, (_, i) => sub(i + 1));
  assert.equal((await rodar(plataforma({ subs }), { pagina: 9 })).proxima, 10);
  assert.equal((await rodar(plataforma({ subs }), { pagina: 10 })).proxima, 11, 'página 10 cheia: a tela precisa do 11 para avisar que há mais');
  assert.equal((await rodar(plataforma({ subs: subs.slice(0, 190) }), { pagina: 10 })).proxima, null, 'página 10 incompleta é a última');
  await assert.rejects(() => rodar(plataforma({ subs }), { pagina: 11 }), RangeError);
  assert.equal(busca.LIMITES_BUSCA.paginaMax, 10);
});

test('base: https ou http só para 127.0.0.1/localhost; qualquer outra é recusada sem a chave; padrão é a plataforma', async () => {
  const p = plataforma({ subs: [sub(1)] });
  await rodar(p, { base: 'http://127.0.0.1:4010/api/' });
  assert.ok(p.chamadas.every((c) => c.url.startsWith('http://127.0.0.1:4010/api/subscri')), p.chamadas[0].url);
  const p2 = plataforma({ subs: [sub(1)] });
  await rodar(p2, { base: 'http://localhost:9/api' });
  assert.ok(p2.chamadas[0].url.startsWith('http://localhost:9/api/subscribers?'));
  const p3 = plataforma({ subs: [sub(1)] });
  await rodar(p3, { base: 'https://plataforma-falsa.example.invalid/api' });
  assert.ok(p3.chamadas[0].url.startsWith('https://plataforma-falsa.example.invalid/api/subscribers?'));
  const p4 = plataforma({ subs: [sub(1)] });
  await rodar(p4);
  assert.ok(p4.chamadas[0].url.startsWith('https://app.nicochat.com/api/subscribers?'));
  await rodar(p4, { base: undefined });
  assert.equal(busca.BASE_PADRAO, 'https://app.nicochat.com/api');
  for (const base of ['http://app.nicochat.com/api', 'http://127.0.0.1.evil.example/api', 'ftp://x/api', 'file:///etc', 'http://usuario:senha@127.0.0.1/api', `https://x.example/api?k=${CHAVE}`,
    'https://x.example/api#a', 'app.nicochat.com/api', '', ' ', null, 5, 'https://']) {
    const p5 = plataforma({ subs: [sub(1)] });
    const e = await assert.rejects(() => rodar(p5, { base }), (erro) => erro instanceof TypeError && erro.message === 'base inválida' && !String(erro.stack).includes(CHAVE), String(base)) ?? null;
    assert.equal(p5.chamadas.length, 0, String(base));
    assert.equal(e, null);
  }
  // a base não vem de variável de ambiente
  const fonte = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/mia-busca.js'), 'utf8');
  assert.doesNotMatch(fonte, /env\b|environ/i);
});

test('cota: 1ª leitura de cada contato sempre; extras (2ª e 3ª) somam 24 por página; total no máximo 45', async () => {
  assert.equal(busca.LIMITES_BUSCA.leiturasPorContato, 3);
  assert.equal(busca.LIMITES_BUSCA.leiturasExtrasPorPagina, 24);
  assert.equal(busca.LIMITES_BUSCA.chamadasPorPagina, 45);
  // um contato com muito mais mensagens que 3 leituras alcançam: para na terceira
  const muitas = Array.from({ length: 1000 }, (_, i) => ({ id: i + 1, type: 'in', content: `m${i}`, ts: S('2026-12-22T10:00:00Z') + i }));
  const p = plataforma({ subs: [sub(1)], msgs: { f1u1: muitas } });
  const r = await rodar(p);
  assert.equal(p.chamadas.filter((c) => c.caminho.endsWith('chat-messages')).length, 3);
  assert.equal(r.chamadas, 4, 'lista + 3 leituras');
  // 20 contatos com mais de 300 mensagens: 1 lista + 20 primeiras + 24 extras = 45; os 20 contatos voltam, sem erro
  const msgs = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`f1u${i + 1}`, muitas]));
  const cheio = plataforma({ subs: Array.from({ length: 20 }, (_, i) => sub(i + 1)), msgs });
  const rc = await rodar(cheio);
  assert.equal(rc.chamadas, 45);
  assert.equal(cheio.chamadas.length, 45);
  assert.equal(rc.contatos, 20);
  assert.equal(rc.conversas.length, 20, 'os 20 contatos devolvem conversa, mesmo os que ficaram sem leitura extra');
  // orçamento menor: as primeiras leituras sempre acontecem (21) e as extras param ao alcançá-lo, sem erro
  const curto = plataforma({ subs: Array.from({ length: 20 }, (_, i) => sub(i + 1)), msgs });
  const rcurto = await rodar(curto, { orcamento: 10 });
  assert.ok(curto.chamadas.length >= 21 && curto.chamadas.length < 45, `chamadas: ${curto.chamadas.length}`);
  assert.equal(rcurto.conversas.length, 20);
  // sem saldo, o contato fica com o que já foi lido e nenhum erro é lançado
  const so1 = plataforma({ subs: [sub(1)], msgs: { f1u1: muitas } });
  assert.equal((await rodar(so1, { orcamento: 0 })).conversas.length, 1);
});

test('prazo total da página (padrão 25 s): estourou = indisponivel, mesmo com chamadas lentas que ignoram o sinal', async () => {
  assert.equal(busca.LIMITES_BUSCA.prazoMs, 25000);
  const lento = plataforma({ subs: [sub(1)], falha: () => new Promise(() => {}) }); // nunca responde nem olha o sinal
  const t0 = Date.now();
  const e = await erroDe(lento, { prazoMs: 60, tempoMs: 5000 });
  assert.equal(e.codigo, 'indisponivel');
  assert.ok(Date.now() - t0 < 1500);
  semChave(e);
  // muitas chamadas devagar, cada uma dentro do tempo mas somando mais que o prazo
  const devagar = plataforma({ subs: Array.from({ length: 10 }, (_, i) => sub(i + 1)), falha: async () => { await new Promise((r) => setTimeout(r, 40)); return null; } });
  assert.equal((await erroDe(devagar, { prazoMs: 100 })).codigo, 'indisponivel');
  // dentro do prazo, passa
  assert.equal((await rodar(plataforma({ subs: [sub(1)] }), { prazoMs: 5000 })).contatos, 1);
});

test('só #one e #park são comando; #promo do cliente é fala. Mensagens idênticas no mesmo segundo sem id não se juntam', async () => {
  const p = plataforma({ subs: [sub(1)], msgs: { f1u1: [
    msg('2026-12-23T13:00:00Z', 'in', '#ONE'), msg('2026-12-23T13:00:01Z', 'in', '#promo'), msg('2026-12-23T13:00:02Z', 'in', '#one pizza'),
  ] } });
  const r = await rodar(p);
  assert.deepEqual(r.conversas[0].textos, ['#promo\n#one pizza'], 'falas juntas por quebra de linha, sem o comando');
  const iguais = Array.from({ length: 5 }, () => ({ type: 'in', content: 'oi', ts: S('2026-12-23T13:00:00Z') }));
  const p2 = plataforma({ subs: [sub(1)], msgs: { f1u1: iguais } });
  const r2 = await rodar(p2);
  assert.equal(r2.conversas[0].mensagens, 5);
  // sobreposição entre blocos sem id não duplica: 130 mensagens sem id, algumas idênticas
  const semId = Array.from({ length: 130 }, (_, i) => ({ type: 'in', content: i % 10 === 0 ? 'igual' : `x${i}`, ts: S('2026-12-23T13:00:00Z') + Math.floor(i / 3) }));
  const r3 = await rodar(plataforma({ subs: [sub(1)], msgs: { f1u1: semId } }));
  assert.equal(r3.conversas[0].mensagens, 130);
});

test('só mensagem de texto conta palavras; áudio e imagem do cliente contam em mensagens e fazem a conversa existir', async () => {
  const midia = (iso, msg_type, content) => ({ ...msg(iso, 'in', content), msg_type });
  const p = plataforma({ subs: [sub(1), sub(2), sub(3)], msgs: {
    f1u1: [midia('2026-12-23T13:00:00Z', 'audio', 'https://arquivos.example.invalid/audio-secreto.ogg'), midia('2026-12-23T13:01:00Z', 'image', 'https://arquivos.example.invalid/foto.jpg'),
      { ...msg('2026-12-23T13:02:00Z', 'in', 'quero mesa para dois'), msg_type: 'text' }, { id: 77777, type: 'in', content: 'sem tipo informado', ts: S('2026-12-23T13:03:00Z') },
      { ...msg('2026-12-23T13:04:00Z', 'out', 'https://arquivos.example.invalid/cardapio.pdf'), msg_type: 'file' }],
    f1u2: [midia('2026-12-23T13:00:00Z', 'audio', 'https://arquivos.example.invalid/so-audio.ogg'), midia('2026-12-23T13:01:00Z', 'video', '')],
    f1u3: [{ ...msg('2026-12-23T13:00:00Z', 'out', 'foto do prato'), msg_type: 'image' }],
  } });
  const r = await rodar(p);
  assert.deepEqual(r.conversas.map((c) => c.id), ['busca-f1u1-2026-12-23', 'busca-f1u2-2026-12-23'], 'só robô não vira conversa');
  const [a, b] = r.conversas;
  assert.equal(a.mensagens, 5);
  assert.deepEqual(a.textos, ['quero mesa para dois\nsem tipo informado']);
  assert.ok(!JSON.stringify(r).includes('arquivos.example') && !JSON.stringify(r).includes('secreto'), 'endereço de arquivo não vira palavra');
  assert.equal(b.mensagens, 2);
  assert.deepEqual(b.textos, [], 'dia só com áudio/imagem: conversa com textos vazio');
  const lote = validarLote({ conversas: r.conversas }, SP);
  assert.equal(lote.erro, undefined, 'validarLote aceita textos vazio');
  assert.deepEqual(lote.conversas[1].termos, []);
  // um áudio cujo content parece comando não é comando (comando só vale em texto)
  const c = await rodar(plataforma({ subs: [sub(1)], msgs: { f1u1: [midia('2026-12-23T13:00:00Z', 'audio', '#one')] } }));
  assert.equal(c.conversas.length, 1);
  assert.deepEqual(c.conversas[0].textos, []);
});

test('no máximo 5 leituras de mensagens ao mesmo tempo', async () => {
  const p = plataforma({ subs: Array.from({ length: 20 }, (_, i) => sub(i + 1)) });
  await rodar(p);
  assert.ok(p.pico() >= 2 && p.pico() <= 5, `pico ${p.pico()}`);
});

test('leitura começa à 00:00 de ontem no fuso da empresa (e a virada do dia no fuso separa as conversas)', async () => {
  // 23/12 12:00 em SP: ontem 00:00 = 22/12 03:00 UTC
  const p_msgs = { f1u1: [
    msg('2026-12-22T02:59:00Z', 'in', 'antes da janela, dia 21 em SP'),
    msg('2026-12-22T03:00:00Z', 'in', 'exatamente a 00:00 de ontem'),
    msg('2026-12-23T02:30:00Z', 'in', 'noite de ontem em SP'),
    msg('2026-12-23T02:45:00Z', 'out', 'resposta do robô'),
    msg('2026-12-23T03:30:00Z', 'in', 'madrugada de hoje em SP'),
  ] };
  const p = plataforma({ subs: [sub(1)], msgs: p_msgs });
  const r = await rodar(p);
  const leitura = p.chamadas.find((c) => c.caminho === '/api/subscriber/chat-messages');
  assert.equal(leitura.params.start_time, String(S('2026-12-22T03:00:00Z')));
  assert.equal(leitura.params.include_bot, '1');
  assert.equal(leitura.params.limit, '100');
  assert.deepEqual(r.conversas.map((c) => [c.id, c.mensagens, c.inicio, c.fim]), [
    ['busca-f1u1-2026-12-22', 3, '2026-12-22T03:00:00.000Z', '2026-12-23T02:45:00.000Z'],
    ['busca-f1u1-2026-12-23', 1, '2026-12-23T03:30:00.000Z', '2026-12-23T03:30:00.000Z'],
  ]);
  // (a mensagem de 02:59Z fica antes da janela: o servidor falso a filtra por start_time)
  // fuso diferente muda o dia da mesma mensagem
  const p2 = plataforma({ subs: [sub(1)], msgs: p_msgs });
  const utc = await rodar(p2, { fuso: 'UTC' });
  assert.ok(utc.conversas.every((c) => /-2026-12-(22|23)$/.test(c.id)));
  assert.equal(p2.chamadas[1].params.start_time, String(S('2026-12-22T00:00:00Z')));
});

test('fuso com horário de verão e meia-noite deslocada: a janela começa no primeiro minuto de ontem', async () => {
  // Santiago em 2026-12-23 é UTC-3 (verão); ontem 00:00 = 03:00 UTC. Sydney (UTC+11, já é dia 24 lá): ontem 00:00 = 13:00 UTC do dia 22.
  for (const [fuso, esperado] of [['America/Santiago', '2026-12-22T03:00:00Z'], ['Australia/Sydney', '2026-12-22T13:00:00Z']]) {
    const p = plataforma({ subs: [sub(1)] });
    await rodar(p, { fuso });
    assert.equal(p.chamadas[1].params.start_time, String(S(esperado)), fuso);
  }
});

test('mais de 100 mensagens: continua lendo até completar, em ordem crescente e decrescente, sem repetir', async () => {
  const todas = Array.from({ length: 250 }, (_, i) => ({ id: 1000 + i, type: i % 3 === 0 ? 'out' : 'in', msg_type: 'text', content: `fala ${i}`, ts: S('2026-12-22T10:00:00Z') + i * 30 }));
  const fora = todas.filter((m) => m.type === 'in').length;
  for (const ordem of ['asc', 'desc']) {
    const p = plataforma({ subs: [sub(1)], ordem, msgs: { f1u1: todas } });
    const r = await rodar(p);
    assert.equal(r.conversas.length, 1, ordem);
    assert.equal(r.conversas[0].mensagens, 250, ordem);
    assert.equal(r.conversas[0].inicio, new Date(todas[0].ts * 1000).toISOString());
    assert.equal(r.conversas[0].fim, new Date(todas[249].ts * 1000).toISOString());
    const leituras = p.chamadas.filter((c) => c.caminho === '/api/subscriber/chat-messages').length;
    assert.ok(leituras >= 3 && leituras <= 6, `${ordem}: ${leituras} leituras`);
    assert.ok(fora > 0);
  }
});

test('130 mensagens do mesmo contato, do mais novo para o mais antigo e no mesmo segundo: lê em blocos e ordena por conta própria', async () => {
  const base = S('2026-12-23T13:00:00Z');
  const todas = Array.from({ length: 130 }, (_, i) => ({ id: 9000 + i, type: i === 0 ? 'out' : 'in', content: `fala numero${i}`, ts: base + Math.floor(i / 2) }));
  const p = plataforma({ subs: [sub(1)], ordem: 'desc', msgs: { f1u1: todas } });
  const r = await rodar(p);
  assert.equal(r.conversas[0].mensagens, 130);
  assert.equal(r.conversas[0].inicio, new Date(base * 1000).toISOString());
  assert.equal(r.conversas[0].fim, new Date((base + 64) * 1000).toISOString());
  assert.equal(r.conversas[0].textos.length, 1, '129 falas curtas cabem num bloco');
  assert.ok(r.conversas[0].textos[0].startsWith('fala numero1\nfala numero2\n') && r.conversas[0].textos[0].endsWith('fala numero129'), 'em ordem cronológica');
  assert.ok(r.conversas[0].textos[0].length <= 2000);
  assert.ok(p.chamadas.filter((c) => c.caminho.endsWith('chat-messages')).length <= 4);
});

test('sem laço infinito: servidor que ignora o filtro e devolve sempre as mesmas 100 mensagens', async () => {
  const cem = Array.from({ length: 100 }, (_, i) => ({ id: i + 1, type: 'in', content: `x${i}`, ts: S('2026-12-22T10:00:00Z') + i }));
  const p = plataforma({ subs: [sub(1)], falha: async (u) => (u.pathname.endsWith('chat-messages') ? resposta(200, { data: cem }) : null) });
  const r = await rodar(p);
  assert.equal(r.conversas[0].mensagens, 100);
  assert.ok(p.chamadas.length <= 3, `chamadas: ${p.chamadas.length}`);
  // mensagens sem id e todas com o mesmo instante também terminam
  const iguais = Array.from({ length: 100 }, () => ({ type: 'in', content: 'igual', ts: S('2026-12-22T10:00:00Z') }));
  const p2 = plataforma({ subs: [sub(1)], falha: async (u) => (u.pathname.endsWith('chat-messages') ? resposta(200, { data: iguais }) : null) });
  await rodar(p2);
  assert.ok(p2.chamadas.length <= 3);
  // e um servidor que sempre traz mensagens novas é cortado pelo teto de leituras
  let n = 0;
  const p3 = plataforma({ subs: [sub(1)], falha: async (u) => (u.pathname.endsWith('chat-messages')
    ? resposta(200, { data: Array.from({ length: 100 }, () => ({ id: ++n + 5000, type: 'in', content: 'a', ts: S('2026-12-22T10:00:00Z') + n })) }) : null) });
  await rodar(p3);
  assert.ok(p3.chamadas.filter((c) => c.caminho.endsWith('chat-messages')).length <= busca.LIMITES_BUSCA.leiturasPorContato);
});

test('comandos (#one, #park) não viram texto; dia sem fala do cliente (só robô, atendente ou comando) não vira conversa', async () => {
  const p = plataforma({ subs: [sub(1), sub(2), sub(3)], msgs: {
    f1u1: [msg('2026-12-23T13:00:00Z', 'in', '#one'), msg('2026-12-23T13:01:00Z', 'in', 'preciso de mesa para 4'), msg('2026-12-23T13:02:00Z', 'out', 'claro'), msg('2026-12-23T13:03:00Z', 'in', '  #park  ')],
    f1u2: [msg('2026-12-23T13:00:00Z', 'in', '#one'), msg('2026-12-23T13:01:00Z', 'out', 'bem-vindo')],
    f1u3: [msg('2026-12-23T13:00:00Z', 'out', 'promoção'), msg('2026-12-23T13:01:00Z', 'agent', 'posso ajudar?')],
  } });
  const r = await rodar(p);
  assert.equal(r.conversas.length, 1);
  const c = r.conversas[0];
  assert.equal(c.id, 'busca-f1u1-2026-12-23');
  assert.equal(c.mensagens, 4, 'mensagens do dia = todas, inclusive comandos');
  assert.equal(c.inicio, '2026-12-23T13:00:00.000Z');
  assert.equal(c.fim, '2026-12-23T13:03:00.000Z');
  assert.deepEqual(c.textos, ['preciso de mesa para 4'], 'só falas do cliente, sem comando');
  assert.equal(r.contatos, 3);
});

test('campos da conversa: contato = telefone ou user_ns, em_andamento, sem motivo e resumo, e aceita no validarLote', async () => {
  const p = plataforma({ subs: [sub(1), { user_ns: 'f1uSEM', phone: null }, { user_ns: 'f1uVAZIO', phone: '  ' }, { phone: '5511' }, null], msgs: {
    f1u1: [msg('2026-12-23T13:00:00Z', 'in', 'pizza de calabresa')],
    f1uSEM: [msg('2026-12-23T13:00:00Z', 'in', 'pizza fria')],
    f1uVAZIO: [msg('2026-12-23T13:00:00Z', 'in', 'tudo bem')],
  } });
  const r = await rodar(p);
  assert.equal(r.contatos, 3, 'sem user_ns não entra');
  assert.deepEqual(r.conversas.map((c) => c.contato), ['55119000000' + '01', 'f1uSEM', 'f1uVAZIO']);
  for (const c of r.conversas) {
    assert.equal(c.desfecho, 'em_andamento');
    assert.ok(!('motivo' in c) && !('resumo' in c));
    assert.ok(!('termos' in c));
  }
  const lote = validarLote({ conversas: r.conversas }, SP);
  assert.equal(lote.erro, undefined);
  assert.equal(lote.conversas.length, 3);
  assert.equal(lote.conversas[0].dia, '2026-12-23');
  assert.deepEqual(lote.conversas[0].termos.map((t) => t.termo), ['calabresa', 'pizza']);
});

test('20 contatos em 2 dias cabem no lote; as falas viram blocos de até 2000 caracteres', async () => {
  const msgs = {};
  const subs = Array.from({ length: 20 }, (_, i) => sub(i + 1));
  for (const s of subs) msgs[s.user_ns] = [msg('2026-12-22T15:00:00Z', 'in', 'ontem'), msg('2026-12-23T15:00:00Z', 'in', 'hoje')];
  msgs.f1u1 = [msg('2026-12-22T15:00:00Z', 'in', 'ontem'), ...Array.from({ length: 60 }, (_, i) => msg('2026-12-23T13:00:00Z', 'in', `${'palavra'.repeat(80)} ${i}`))];
  const r = await rodar(plataforma({ subs, msgs }));
  assert.equal(r.conversas.length, 40);
  const longa = r.conversas.find((c) => c.id === 'busca-f1u1-2026-12-23');
  assert.equal(longa.mensagens, 60);
  assert.ok(longa.textos.length > 1 && longa.textos.length <= 20 && longa.textos.every((t) => t.length <= 2000));
  const todas = longa.textos.join('\n').split('\n');
  assert.equal(todas.length, 60, 'todas as 60 falas contam palavras');
  assert.ok(todas[0].endsWith(' 0') && todas[59].endsWith(' 59'), 'em ordem cronológica');
  // muito texto: no máximo 20 blocos de 2000, o que passar disso não conta palavras mas segue em mensagens
  const enorme = Array.from({ length: 200 }, (_, i) => ({ id: 4000 + i, type: 'in', content: `${'abcdef '.repeat(250)}${i}`, ts: S('2026-12-23T13:00:00Z') + i }));
  const gigante = (await rodar(plataforma({ subs: [sub(1)], msgs: { f1u1: enorme } }))).conversas[0];
  assert.equal(gigante.mensagens, 200);
  assert.equal(gigante.textos.length, 20);
  assert.ok(gigante.textos.every((t) => t.length <= 2000));
  assert.ok(gigante.textos[0].startsWith('abcdef') && gigante.textos[0].includes('0'));
  assert.equal(validarLote({ conversas: [gigante] }, SP).erro, undefined);
  assert.equal(validarLote({ conversas: r.conversas }, SP).erro, undefined);
  // id acima do limite é descartado, não derruba o lote
  const comprido = { user_ns: 'u'.repeat(80), phone: '5511' };
  const r2 = await rodar(plataforma({ subs: [comprido, sub(2)], msgs: { [comprido.user_ns]: [msg('2026-12-23T13:00:00Z', 'in', 'oi')], f1u2: [msg('2026-12-23T13:00:00Z', 'in', 'oi')] } }));
  assert.deepEqual(r2.conversas.map((c) => c.id), ['busca-f1u2-2026-12-23']);
});

// ---------- erros ----------
const erroDe = async (p, extra) => { try { await rodar(p, extra); } catch (e) { return e; } assert.fail('devia lançar'); };
const semChave = (e) => {
  const tudo = [e.message, String(e), e.stack, JSON.stringify(e), e.codigo, ...Object.values(e).map(String)].join('\n');
  assert.ok(!tudo.includes(CHAVE), 'a chave vazou');
  assert.ok(!/chave-ficticia|Bearer/i.test(tudo), 'pedaço da chave ou do cabeçalho vazou');
};

test('401 e 403 = chave; 429 = limite; rede, 5xx, 404, JSON ruim e redirecionamento = indisponivel', async () => {
  const seCaminho = (fn) => async (u, init) => fn(u, init);
  const casos = [
    ['401 na lista', 401, 'chave'], ['403 na lista', 403, 'chave'], ['429 na lista', 429, 'limite'], ['500 na lista', 500, 'indisponivel'],
    ['503 na lista', 503, 'indisponivel'], ['404 na lista', 404, 'indisponivel'],
  ];
  for (const [nome, status, codigo] of casos) {
    const e = await erroDe(plataforma({ subs: [sub(1)], falha: seCaminho(() => resposta(status, {})) }));
    assert.equal(e.codigo, codigo, nome);
    semChave(e);
  }
  // nas mensagens de um contato
  for (const [status, codigo] of [[401, 'chave'], [403, 'chave'], [429, 'limite'], [502, 'indisponivel']]) {
    const e = await erroDe(plataforma({ subs: [sub(1), sub(2)], msgs: {}, falha: async (u) => (u.pathname.endsWith('chat-messages') ? resposta(status, {}) : null) }));
    assert.equal(e.codigo, codigo);
    semChave(e);
  }
  // rede que cita o cabeçalho no próprio erro, redirecionamento e JSON inválido
  const rede = await erroDe(plataforma({ subs: [sub(1)], falha: async (u, init) => { throw new TypeError(`fetch failed ${init.headers.Authorization} ${u}`); } }));
  assert.equal(rede.codigo, 'indisponivel'); semChave(rede);
  // 302 não é seguido: indisponível, uma única chamada, sem ir ao novo endereço
  const p302 = plataforma({ subs: [sub(1)], falha: async () => ({ status: 302, ok: false, headers: { get: () => 'https://outro.example.invalid/api' }, json: async () => ({}) }) });
  const e302 = await erroDe(p302);
  assert.equal(e302.codigo, 'indisponivel'); semChave(e302);
  assert.equal(p302.chamadas.length, 1);
  assert.ok(p302.chamadas.every((c) => c.url.startsWith('https://app.nicochat.com/api')));
  const redir = await erroDe(plataforma({ subs: [sub(1)], falha: async () => { throw new TypeError('redirect mode is set to error'); } }));
  assert.equal(redir.codigo, 'indisponivel'); semChave(redir);
  for (const corpo of [null, {}, { data: 'x' }, []]) {
    const e = await erroDe(plataforma({ falha: async () => resposta(200, corpo) }));
    assert.equal(e.codigo, 'indisponivel'); semChave(e);
  }
  const json = await erroDe(plataforma({ falha: async () => ({ status: 200, ok: true, json: async () => { throw new SyntaxError(`Unexpected token ${CHAVE}`); } }) }));
  assert.equal(json.codigo, 'indisponivel'); semChave(json);
  // mensagens fixas, no texto do plano
  assert.equal((await erroDe(plataforma({ falha: async () => resposta(401, {}) }))).message, 'O ChatFlow recusou a chave desta empresa.');
  assert.equal((await erroDe(plataforma({ falha: async () => resposta(429, {}) }))).message, 'Muitas buscas seguidas. Tente de novo em alguns minutos.');
  assert.equal((await erroDe(plataforma({ falha: async () => resposta(500, {}) }))).message, 'Não foi possível buscar as conversas agora.');
});

test('tempo esgotado: o pedido é abortado, vira indisponivel e a chave não aparece', async () => {
  let sinal;
  const p = plataforma({ subs: [sub(1)], falha: (u, init) => { sinal = init.signal; return new Promise((_, rejeitar) => { init.signal.addEventListener('abort', () => rejeitar(Object.assign(new Error(`abortado ${init.headers.Authorization}`), { name: 'AbortError' }))); }); } });
  const e = await erroDe(p, { tempoMs: 30 });
  assert.equal(e.codigo, 'indisponivel');
  assert.equal(sinal.aborted, true);
  semChave(e);
  // o tempo padrão é de 10 segundos
  assert.equal(busca.LIMITES_BUSCA.tempoMs, 10000);
  // falha na leitura de um contato (depois de a lista responder) também chega, e o resto para de começar
  let leituras = 0;
  const p2 = plataforma({ subs: Array.from({ length: 20 }, (_, i) => sub(i + 1)), falha: async (u) => { if (u.pathname.endsWith('chat-messages')) { leituras++; if (leituras === 1) return resposta(429, {}); } return null; } });
  const e2 = await erroDe(p2);
  assert.equal(e2.codigo, 'limite');
  assert.ok(leituras <= 6, `leituras depois da falha: ${leituras}`);
  semChave(e2);
});

test('chave ausente, vazia ou com quebra de linha: erro "chave" sem chamar a plataforma', async () => {
  for (const chave of [undefined, null, '', '   ', 'abc\ndef', 'abc\r', 12]) {
    const p = plataforma({ subs: [sub(1)] });
    const e = await erroDe(p, { chave });
    assert.equal(e.codigo, 'chave');
    assert.equal(p.chamadas.length, 0);
  }
});

test('o módulo só faz GET e não depende de Node: sem import de node:, sem process, sem POST', () => {
  const fonte = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/mia-busca.js'), 'utf8');
  assert.doesNotMatch(fonte, /from 'node:|require\(|process\.|Buffer|POST|PUT|PATCH|DELETE|console\./);
  assert.match(fonte, /method: 'GET'/);
  assert.match(fonte, /redirect: 'manual'/);
});
