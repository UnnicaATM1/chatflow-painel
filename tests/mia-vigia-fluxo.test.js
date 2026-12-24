'use strict';

// Fluxo MIA Vigia do ChatFlow: roda o código dos blocos (chatflow/mia-vigia) na mesma ordem do fluxo, contra as rotas reais. Tudo fictício.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { criarContexto, tratar } = require('../src/nucleo');
const { criarRepositorioMemoria } = require('../src/repositorio');
const { plataformaWeb } = require('../src/plataforma');

const relogio = { agora: 0 };
class DataFalsa extends Date {
  constructor(...a) { if (a.length) super(...a); else super(relogio.agora); }
  static now() { return relogio.agora; }
}
// Como no ChatFlow, tudo que passa por variável vira texto JSON; variável vazia chega como texto vazio e objeto vazio volta como lista vazia.
const bloco = (nome, campos) => {
  const f = new Function('Date', ...campos, readFileSync(join(__dirname, '../chatflow/mia-vigia', `${nome}.js`), 'utf8'));
  return (v = {}) => { const r = JSON.parse(JSON.stringify(f(DataFalsa, ...campos.map((c) => (v[c] === undefined ? '' : typeof v[c] === 'object' ? JSON.stringify(v[c]) : v[c]))), (k, x) => (x && typeof x === 'object' && !Object.keys(x).length ? [] : x)));
    for (const [k, x] of Object.entries(nome.endsWith('enxugar') ? { tudo: r } : r)) assert.ok(JSON.stringify(x).length <= 20000, `${nome}.${k} não cabe na variável`);
    return r; };
};
const B = {
  decidir: bloco('decidir', ['estado']),
  interpretar: bloco('interpretar', ['estado', 'resposta', 'antes']),
  listaEnxugar: bloco('lista-enxugar', ['payload']),
  juntar: bloco('juntar', ['estado', 'resposta', 'pagina', 'permitido', 'eu']),
  soltar: bloco('soltar', ['estado']),
  pegar: bloco('item-pegar', ['estado']),
  msgEnxugar: bloco('mensagens-enxugar', ['payload']),
  preparar: bloco('item-preparar', ['estado', 'item', 'conversa']),
  montar: bloco('item-montar', ['dados', 'textos', 'item', 'desfecho', 'motivo', 'resumo', 'respostas']),
  registrar: bloco('item-registrar', ['estado', 'dados', 'resposta', 'acao']),
};
const sp = (t) => Date.parse(`2026-12-${t.replace(' ', 'T')}:00-03:00`);
const min = 60000;

async function montar({ contatos = [], ia, permitido = 'todos' } = {}) {
  relogio.agora = sp('22 16:00');
  const plat = { ...plataformaWeb(), agora: () => relogio.agora };
  const ctx = criarContexto({ store: criarRepositorioMemoria({ plat }), plat, tokens: { cliente: 'tcl', integracao: 'ti' }, adminSenha: 'x' });
  const chamar = async (metodo, caminho, corpo, token = 'ti') => (await tratar({ metodo, url: caminho, ip: '127.0.0.1',
    corpo: corpo === undefined ? null : new TextEncoder().encode(JSON.stringify(corpo)), headers: { authorization: `Bearer ${token}` } }, ctx));
  const id = (await chamar('POST', '/empresas', { nome: 'Alfa' })).corpo.id;
  const chave = (await chamar('POST', `/empresas/${id}/api/chave`)).corpo.chave;
  await chamar('PUT', `/empresas/${id}/mia/acesso`, { ativo: true });
  await chamar('PUT', `/empresas/${id}/mia/vigia`, { ativo: true, inicio: '16:00', fim: '02:00', dias: [1, 2, 3, 4, 5, 6, 7], intervaloMin: 20 });
  const s = { estado: '', instrucao: '', blocos: 0, morrer: 0, painelFora: false, lidos: [], enviados: [], analises: 0 };
  const painel = async (rota, corpo) => (s.painelFora || (s.envioFora && rota === 'conversas') ? '' : (await chamar('POST', `/empresas/${id}/mia/${rota}`, corpo, chave)).corpo);
  const hora = (ms) => new Date(ms - 3 * 3600000).toISOString().slice(0, 19).replace('T', ' ');
  // Um despertar do fluxo. Devolve a ação e os minutos até o próximo (null = a cadeia parou).
  // s.blocos conta os blocos percorridos: o ChatFlow corta a execução no 30º.
  const acordar = async () => {
    let r = B.decidir({ estado: s.estado }); s.estado = r.estado; s.blocos = 2;
    if (r.acao === 'parar') return { acao: 'parar', passo: null };
    if (r.acao === 'dormir') return r;
    if (r.acao === 'continuar') { s.blocos += 3; await ler(r.lista); return r; }
    r = B.interpretar({ estado: s.estado, resposta: await painel('vigia/rodada', {}), antes: s.instrucao }); s.estado = r.estado; s.instrucao = r.instrucao; s.blocos += 5;
    if (r.acao === 'parar') return { acao: 'parar', passo: null };
    if (r.acao === 'dormir') return r;
    const saida = r;
    let { pagina } = r;
    let j;
    do {
      const data = contatos.slice((pagina - 1) * 100, pagina * 100).map((c) => ({ user_ns: c.u, phone: c.p, channel: 'waapi',
        last_message_at: hora(Math.max(...c.msgs.map((m) => m.ts * 1000))) }));
      j = B.juntar({ estado: s.estado, resposta: B.listaEnxugar({ payload: s.listaRuim ? { erro: 1 } : { data } }), pagina, permitido, eu: 'tecnico' });
      s.estado = j.estado; pagina = j.pagina; s.blocos += 2;
    } while (j.acao === 'mais');
    s.fim = await painel('vigia/fim', j.corpo); s.blocos += 2;
    await ler(j.lista);
    return saida;
  };
  async function ler(lista) {
    s.blocos += 2;
    for (const _ of lista) {
      s.blocos += 3;
      const g = B.pegar({ estado: s.estado }); s.estado = g.estado;
      if (s.morrer) { s.morrer -= 1; return; }
      let dados = ''; let resposta = ''; let acao = g.acao; let textos = '';
      if (acao === 'ler') {
        s.lidos.push(g.item.u);
        const c = contatos.find((x) => x.u === g.item.u);
        const p = B.preparar({ estado: s.estado, item: g.item, conversa: B.msgEnxugar({ payload: { data: c.msgs.filter((m) => m.ts >= g.item.ini).slice(-100) } }) });
        acao = p.acao; dados = p.dados; textos = p.textos;
      }
      if (acao === 'analisar') {
        s.analises += 1;
        const m = B.montar({ dados, textos, item: g.item, ...(ia ? ia(dados, g.item) : { desfecho: 'concluiu', resumo: 'Pediu mesa.' }) });
        acao = m.acao;
        if (acao === 'enviar') { s.enviados.push(m.envio.conversas[0]); resposta = await painel('conversas', m.envio); }
      }
      s.estado = B.registrar({ estado: s.estado, dados, resposta, acao }).estado;
    }
    s.estado = B.soltar({ estado: s.estado }).estado;
    assert.ok(s.blocos < 30, `${s.blocos} blocos`);
  }
  // Acorda como o ChatFlow faria, até a hora dada.
  const ate = async (fim) => { while (relogio.agora < fim) { const r = await acordar(); if (r.passo === null) return; relogio.agora += r.passo * min + 28000; } };
  return { s, acordar, ate, chamar, id };
}
const msg = (quando, type, content, extra = {}) => ({ id: Math.floor(Math.random() * 1e9), ts: sp(quando) / 1000, type, msg_type: 'text', content, ...extra });

test('fluxo: noite inteira com 20 min de intervalo, leitura final às 2h e volta às 16h, sem chamada adiantada', async () => {
  const { s, acordar } = await montar();
  const leituras = [];
  for (let i = 0; i < 400 && relogio.agora < sp('23 16:30'); i++) {
    const r = await acordar();
    assert.notEqual(r.acao, 'parar', `parou às ${new Date(relogio.agora - 3 * 3600000).toISOString()}`);
    if (r.acao === 'ler') leituras.push(new Date(relogio.agora - 3 * 3600000).toISOString().slice(8, 16));
    assert.equal(s.estado.aposErro, false);
    relogio.agora += r.passo * min + 28000; // o ChatFlow acorda com uns 30 s de atraso
  }
  assert.ok(leituras.length >= 28 && leituras.length <= 34, leituras.join(' '));
  assert.ok(leituras.some((l) => l.startsWith('23T02:0')), 'leitura final');
  assert.ok(leituras.at(-1).startsWith('23T16'), leituras.at(-1));
  assert.ok(!leituras.some((l) => l > '23T02:06' && l < '23T15:59'), 'nada fora do horário');
});

test('fluxo: segunda cadeia e início repetido param; painel fora do ar não encerra', async () => {
  const { s, acordar } = await montar();
  assert.equal((await acordar()).acao, 'ler');
  relogio.agora += 5000;
  assert.equal((await acordar()).acao, 'parar');
  relogio.agora += 65000;
  assert.equal((await acordar()).acao, 'dormir'); // sem fila, dorme até perto da próxima
  relogio.agora += 20 * min;
  s.painelFora = true;
  const r = await acordar();
  assert.equal(r.acao, 'dormir'); assert.equal(r.passo, 20);
  relogio.agora += 20 * min + 20000;
  s.painelFora = false;
  assert.equal((await acordar()).acao, 'ler');
});

test('fluxo: resposta perdida depois de o painel reservar a vez não encerra a cadeia', async () => {
  const { s, acordar, chamar, id } = await montar();
  const chave = (await chamar('POST', `/empresas/${id}/api/chave`)).corpo.chave;
  await chamar('POST', `/empresas/${id}/mia/vigia/rodada`, {}, chave); // a vez foi gravada, mas o fluxo não viu
  s.estado = { aposErro: true, passo: 1 };
  assert.equal((await acordar()).acao, 'dormir');
});

test('fluxo: conversa com aspas, quebra de linha e cerca; reler não duplica; só lê quem tem fala nova', async () => {
  const contatos = [
    { u: 'f1u1', p: '+55 11 90000-0001', msgs: [msg('22 15:50', 'in', 'Quero "mesa"\npara 4 \\ hoje'), msg('22 15:51', 'out', 'Claro!')] },
    { u: 'f1u2', p: '', msgs: [msg('22 15:55', 'out', 'Aviso do robô')] },
    { u: 'tecnico', p: '', msgs: [msg('22 15:55', 'in', 'oi')] },
  ];
  const { s, acordar, chamar, id } = await montar({ contatos, ia: () => ({ desfecho: 'Concluiu', motivo: 'Preço', resumo: 'Pediu "mesa", ligar 11 90000-0001', respostas: '```json\n{"p1":"sim"}\n```' }) });
  await acordar();
  assert.deepEqual(s.lidos.sort(), ['f1u1', 'f1u2']);
  assert.equal(s.enviados.length, 1);
  assert.equal(s.enviados[0].id, 'vigia-f1u1-2026-12-22');
  assert.equal(s.enviados[0].canal, 'whatsapp');
  assert.equal(s.enviados[0].motivo, undefined);
  assert.deepEqual(s.enviados[0].respostas, { p1: 'sim' });
  assert.ok(!/90000/.test(s.enviados[0].resumo));
  assert.deepEqual(s.fim, { ok: true });
  assert.equal(s.estado.fila.length, 0);
  relogio.agora += 20 * min;
  contatos[0].msgs.push(msg('22 16:10', 'in', 'e tem estacionamento?'));
  await acordar();
  const l = (await chamar('GET', `/empresas/${id}/mia/conversas`)).corpo.itens;
  assert.equal(l.length, 1); assert.equal(l[0].mensagens, 3);
});

test('fluxo: conversa que passa da meia-noite é uma só; IA vazia não envia o resumo do anterior e tenta de novo', async () => {
  const contatos = [{ u: 'f1u1', p: '1', msgs: [msg('22 23:50', 'in', 'oi')] }, { u: 'f1u3', p: '3', msgs: [msg('22 23:55', 'in', 'alô')] }];
  let falhar = true;
  const { s, acordar } = await montar({ contatos, ia: (d, it) => (it.u === 'f1u3' && falhar ? {} : { desfecho: 'em_andamento', resumo: `De ${it.u}` }) });
  relogio.agora = sp('23 00:00');
  await acordar();
  assert.deepEqual(s.enviados.map((c) => c.resumo), ['De f1u1']);
  assert.equal(s.estado.fila.length, 1);
  falhar = false;
  contatos[0].msgs.push(msg('23 00:10', 'in', 'e aí?'));
  relogio.agora = sp('23 00:21');
  await acordar();
  assert.equal(new Set(s.enviados.filter((c) => c.resumo === 'De f1u1').map((c) => c.id)).size, 1);
  assert.ok(s.enviados.some((c) => c.resumo === 'De f1u3'));
  assert.equal(s.estado.fila.length, 0);
});

test('fluxo: fila maior que o limite continua na rodada seguinte, sem perder ninguém', async () => {
  const contatos = Array.from({ length: 130 }, (_, i) => ({ u: `f1u${1000 + i}`, p: String(i), msgs: [msg('22 15:50', 'in', 'oi')] }));
  const { s, ate } = await montar({ contatos });
  await ate(sp('22 17:15'));
  assert.equal(new Set(s.enviados.map((c) => c.id)).size, 130);
  assert.equal(s.enviados.length, 130);
});

test('fluxo: conversa e fila enormes cabem na variável; o que passa do limite é relido', async () => {
  const longa = Array.from({ length: 100 }, (_, i) => msg('22 15:50', i % 2 ? 'out' : 'in', `"${i}" ação\n`.repeat(200)));
  const contatos = Array.from({ length: 200 }, (_, i) => ({ u: `f321777u${1122250000 + i}`, p: '+5511900000000', msgs: i ? [msg(`22 15:${41 + Math.floor(i / 12)}`, 'in', 'oi')] : longa }));
  const { s, acordar, ate } = await montar({ contatos });
  await acordar();
  assert.deepEqual(s.fim, { ok: false });
  relogio.agora += 65000;
  await ate(sp('22 18:30'));
  assert.equal(new Set(s.enviados.map((c) => c.id)).size, 200);
});

test('fluxo: lista recusada não avança a leitura; contato que falha sempre sai após 3 tentativas', async () => {
  const contatos = [{ u: 'f1u1', p: '1', msgs: [msg('22 15:50', 'in', 'oi')] }];
  const { s, acordar } = await montar({ contatos, ia: () => ({}) });
  s.listaRuim = true;
  await acordar();
  assert.deepEqual(s.fim, { ok: false });
  s.listaRuim = false;
  for (let i = 0; i < 6; i++) { relogio.agora += 20 * min + 20000; await acordar(); }
  assert.equal(s.analises, 3);
  assert.equal(s.enviados.length, 0);
});

test('fluxo: painel fora do ar no envio não descarta conversas nem gasta IA à toa', async () => {
  const contatos = Array.from({ length: 12 }, (_, i) => ({ u: `f1u${i}`, p: String(i), msgs: [msg('22 15:50', 'in', 'oi')] }));
  const { s, ate, chamar, id } = await montar({ contatos });
  s.envioFora = true;
  await ate(sp('22 18:00'));
  assert.ok(s.analises <= 7, `${s.analises} análises`); // uma por rodada
  assert.equal(s.estado.fila.length, 12);
  s.envioFora = false;
  await ate(sp('22 18:40'));
  assert.equal((await chamar('GET', `/empresas/${id}/mia/conversas`)).corpo.itens.length, 12);
  assert.equal(s.estado.fila.length, 0);
});

test('fluxo: IA fora do ar não esvazia a fila; conversa recusada pelo painel sai após 3 tentativas', async () => {
  const contatos = Array.from({ length: 12 }, (_, i) => ({ u: `f1u${i}`, p: String(i), msgs: [msg('22 15:50', 'in', 'oi')] }));
  let fora = true;
  const { s, ate } = await montar({ contatos, ia: () => (fora ? {} : { desfecho: 'concluiu', resumo: 'ok' }) });
  await ate(sp('22 17:00'));
  fora = false;
  await ate(sp('22 17:45'));
  assert.equal(new Set(s.enviados.map((c) => c.id)).size, 12);
  let estado = { fila: [], atual: { u: 'a', d: 1 }, desde: 1 };
  for (let i = 0; i < 3; i++) { estado = B.registrar({ estado, dados: {}, resposta: { erro: 'conversas[0]: canal inválido' }, acao: 'enviar' }).estado; estado.atual = estado.fila.shift(); }
  assert.equal(estado.atual, undefined);
});

test('fluxo: leitura cortada no meio é retomada em minutos, sem perder nem duplicar', async () => {
  const contatos = Array.from({ length: 12 }, (_, i) => ({ u: `f1u${i}`, p: String(i), msgs: [msg('22 15:50', 'in', 'oi')] }));
  const { s, ate } = await montar({ contatos });
  s.morrer = 1;
  await ate(sp('22 16:18'));
  assert.equal(new Set(s.enviados.map((c) => c.id)).size, 12);
  assert.equal(s.enviados.length, 12);
});

test('fluxo: 750 contatos na lista não passam do limite de blocos', async () => {
  const contatos = Array.from({ length: 750 }, (_, i) => ({ u: `f1u${i}`, p: '1', msgs: [msg(i < 700 ? '22 10:00' : '22 15:50', 'in', 'oi')] }));
  const { s, ate } = await montar({ contatos });
  await ate(sp('22 16:30'));
  assert.equal(new Set(s.enviados.map((c) => c.id)).size, 50);
});

test('fluxo: trava de teste: sem "todos", só lê o contato indicado', async () => {
  const contatos = [{ u: 'f1u1', p: '1', msgs: [msg('22 15:50', 'in', 'oi')] }, { u: 'f1u2', p: '2', msgs: [msg('22 15:50', 'in', 'oi')] }];
  for (const [permitido, esperado] of [['f1u2', ['f1u2']], ['ninguem', []], ['', []]]) {
    const { s, acordar } = await montar({ contatos, permitido });
    await acordar();
    assert.deepEqual(s.lidos, esperado);
  }
});
