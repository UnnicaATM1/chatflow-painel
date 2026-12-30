'use strict';

// Senha única entre teste e produção (TASK-048). Dois núcleos de verdade em memória; a "rede" entre eles é uma função.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { criarContexto, tratar } = require('../src/nucleo');
const { criarRepositorioMemoria } = require('../src/repositorio');
const { plataformaWeb } = require('../src/plataforma');
const { mailerDeTeste } = require('../src/mailer');
const { abrirD1 } = require('./auxiliar/d1.cjs');

const URL_PROD = 'https://oficial.exemplo.invalid';
const ANTIGA = 'senha-antiga-123';
const NOVA = 'senha-nova-45678';
const EMAIL = 'ana@teste.invalid';
const WS = 'ws1';

function lado(store, extra = {}) {
  const mailer = mailerDeTeste();
  const ctx = criarContexto({ store, tokens: { cliente: 'tcl', integracao: 'ti' }, mailer, limiteLoginPorMinuto: 100, ...extra });
  const chamar = (metodo, url, corpo, headers = {}) => tratar({ metodo, url, ip: '10.0.0.1', headers,
    corpo: corpo === undefined ? null : new TextEncoder().encode(JSON.stringify(corpo)) }, ctx);
  const su = { authorization: 'Bearer ti' };
  return { ctx, chamar, store, mailer, su,
    login: (senha, email = EMAIL) => chamar('POST', '/login', { email, senha }),
    entrar: (senha, email = EMAIL) => chamar('POST', '/api/acesso/entrar', { workspace_id: WS, email, senha }) };
}

async function montar(t, { modo = 'memoria', rede } = {}) {
  const abrir = async () => (modo === 'd1' ? (await abrirD1(t)).abrir({ plat: plataformaWeb() }) : criarRepositorioMemoria({ plat: plataformaWeb() }));
  const prod = lado(await abrir());
  const pedidos = [];
  const paraProducao = async (url, o) => {
    pedidos.push({ url, o });
    if (rede) return rede(url, o);
    const u = new URL(url);
    assert.equal(u.origin, URL_PROD);
    const headers = Object.fromEntries(Object.entries(o.headers).map(([k, v]) => [k.toLowerCase(), v]));
    const r = await prod.chamar(o.method, u.pathname, JSON.parse(o.body), headers);
    return new Response(JSON.stringify(r.corpo), { status: r.status });
  };
  const teste = lado(await abrir(), { ambiente: 'teste', urlProducao: URL_PROD + '/', producaoBuscar: paraProducao });
  return { prod, teste, pedidos };
}
const usuario = async (l, senha, email = EMAIL) => {
  const r = await l.chamar('POST', '/usuarios', { nome: 'Ana', email, papel: 'adm', senha }, l.su);
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  return r.corpo;
};
async function membro(l, senha) {
  await l.chamar('POST', '/workspaces', { id: WS, nome: 'Um' }, l.su);
  const m = await l.chamar('POST', `/workspaces/${WS}/membros`, { email: EMAIL, nome: 'Ana Cadastro', papel: 'adm' }, l.su);
  assert.equal(m.status, 201, JSON.stringify(m.corpo));
  if (senha) assert.equal((await l.chamar('POST', '/api/acesso/definir-senha', { workspace_id: WS, email: EMAIL, token: m.corpo.codigoConvite, senha, nome: 'Ana Cadastro' })).status, 200);
  return m.corpo;
}

for (const modo of ['memoria', 'd1']) {
  test(`login: a senha trocada na produção entra no teste e atualiza a cópia (${modo})`, async (t) => {
    const { prod, teste, pedidos } = await montar(t, { modo });
    await usuario(prod, NOVA); await usuario(teste, ANTIGA);
    const r = await teste.login(NOVA);
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    assert.equal((await teste.chamar('GET', '/eu', undefined, { authorization: 'Bearer ' + r.corpo.token })).corpo.email, EMAIL);
    assert.deepEqual(pedidos.map((p) => new URL(p.url).pathname), ['/login', '/logout'], 'a sessão aberta na produção é encerrada');
    const tokenProd = pedidos[1].o.headers.Authorization;
    assert.equal((await prod.chamar('GET', '/eu', undefined, { authorization: tokenProd })).status, 401);
    pedidos.length = 0;
    assert.equal((await teste.login(NOVA)).status, 200);
    assert.equal(pedidos.length, 0, 'depois confere sozinho');
    assert.equal((await teste.login(ANTIGA)).status, 401, 'a senha antiga deixa de valer');
  });

  test(`acesso por dentro do ChatFlow: vale a senha da produção, mesmo sem senha criada no teste (${modo})`, async (t) => {
    const { prod, teste } = await montar(t, { modo });
    await membro(prod, NOVA); await membro(teste, null);
    const c = await teste.chamar('POST', '/api/acesso/contexto', { workspace_id: WS, email: EMAIL });
    assert.deepEqual(c.corpo, { estado: 'ativo', nome: 'Ana Cadastro' }, 'não pede para criar outra senha');
    assert.equal((await teste.entrar('senha-errada-1')).status, 401);
    const r = await teste.entrar(NOVA);
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    assert.equal(r.corpo.usuario.nome, 'Ana Cadastro', 'o nome do cadastro não muda');
  });
}

for (const modo of ['memoria', 'd1']) {
  test(`por dentro do ChatFlow também vale a senha da tela normal, local ou da produção (${modo})`, async (t) => {
    const { prod, teste, pedidos } = await montar(t, { modo });
    await usuario(prod, NOVA); await membro(prod, 'senha-do-acesso-1');
    await usuario(teste, ANTIGA); await membro(teste, 'senha-esquecida-1');
    assert.equal((await teste.entrar('senha-errada-1')).status, 401);
    pedidos.length = 0;
    assert.equal((await teste.entrar(ANTIGA)).status, 200, 'cópia local da tela normal');
    assert.equal(pedidos.length, 0);
    assert.equal((await teste.entrar(NOVA)).status, 200, 'tela normal da produção');
    assert.ok(!pedidos.some((p) => p.url.endsWith('/entrar')), 'não gasta tentativa do acesso na produção');
    assert.equal((await teste.entrar('senha-do-acesso-1')).status, 200, 'a deste acesso na produção continua valendo');
    assert.equal((await prod.entrar(NOVA)).status, 401, 'na produção nada muda');
  });
}

test('recusas: senha errada, e-mail só na produção e usuário desativado no teste', async (t) => {
  const { prod, teste, pedidos } = await montar(t);
  await usuario(prod, NOVA); await usuario(prod, NOVA, 'so-prod@teste.invalid');
  const u = await usuario(teste, ANTIGA);
  assert.equal((await teste.login('senha-errada-1')).status, 401);
  assert.equal((await teste.login(NOVA, 'so-prod@teste.invalid')).status, 401, 'a produção não cria conta no teste');
  pedidos.length = 0;
  assert.equal((await teste.login(NOVA, 'ninguem@teste.invalid')).status, 401);
  assert.equal(pedidos.length, 1, 'pergunta igual para e-mail inexistente: não revela cadastro');
  await usuario(teste, ANTIGA, 'outro-adm@teste.invalid');
  const off = await teste.chamar('PATCH', `/usuarios/${u.id}`, { ativo: false }, teste.su);
  assert.equal(off.status, 200, JSON.stringify(off.corpo));
  assert.equal((await teste.login(NOVA)).status, 401);
});

test('membro desativado no teste não entra com a senha da produção', async (t) => {
  const { prod, teste } = await montar(t);
  await membro(prod, NOVA);
  const m = await membro(teste, ANTIGA);
  await usuario(prod, NOVA); await usuario(teste, NOVA);
  assert.equal((await teste.chamar('PATCH', `/workspaces/${WS}/membros/${m.id}`, { ativo: false }, teste.su)).status, 200);
  assert.equal((await teste.entrar(NOVA)).status, 401);
  assert.deepEqual((await teste.chamar('POST', '/api/acesso/contexto', { workspace_id: WS, email: EMAIL })).corpo, { estado: 'sem_acesso', nome: null });
});

test('produção fora do ar ou com limite: avisa, e a senha já copiada continua entrando', async (t) => {
  let resposta = () => { throw new Error('sem rede'); };
  const { teste } = await montar(t, { rede: () => resposta() });
  await usuario(teste, ANTIGA);
  assert.equal((await teste.login(ANTIGA)).status, 200);
  const r = await teste.login(NOVA);
  assert.equal(r.status, 503);
  assert.match(r.corpo.erro, /painel oficial/);
  resposta = () => new Response('{}', { status: 429 });
  assert.equal((await teste.login(NOVA)).status, 429);
  resposta = () => new Response('', { status: 302 });
  assert.equal((await teste.login(NOVA)).status, 503);
  resposta = () => new Response(JSON.stringify({ usuario: { email: 'outra@teste.invalid' } }), { status: 200 });
  assert.equal((await teste.login(NOVA)).status, 401, 'resposta de outra pessoa não vale');
});

test('na produção nada muda, a senha só viaja por https e não há volta em círculo', async (t) => {
  const store = criarRepositorioMemoria({ plat: plataformaWeb() });
  const nunca = () => assert.fail('não deveria chamar outro ambiente');
  for (const extra of [{ ambiente: 'producao', urlProducao: URL_PROD }, { urlProducao: URL_PROD }, { ambiente: 'teste' }, { ambiente: 'teste', urlProducao: 'http://oficial.exemplo.invalid' }]) {
    assert.equal(lado(store, { ...extra, producaoBuscar: nunca }).ctx.senhaProducao, null, JSON.stringify(extra));
  }
  const { teste, pedidos } = await montar(t);
  const r = await teste.chamar('POST', '/login', { email: EMAIL, senha: NOVA }, { 'x-chatflow-teste': '1' });
  assert.equal(r.status, 401);
  assert.equal(pedidos.length, 0);
});

test('tela: o campo do nome some só no teste', () => {
  const tela = readFileSync(join(__dirname, '..', 'web', 'app.js'), 'utf8');
  assert.match(tela, /!p\.teste && h\('label', \{ className: 'campo' \}, h\('span', \{ className: 'rotulo' \}, 'Como quer ser chamado/);
  assert.match(tela, /AcessoNico : Login, \{ teste: amb\.ambiente === 'teste'/);
});
