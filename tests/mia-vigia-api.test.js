'use strict';

// MIA Vigia: rotas /mia/vigia, /mia/vigia/rodada e /mia/vigia/fim, iguais em memória, SQLite e D1. Tudo fictício.
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { criarContexto, tratar } = require('../src/nucleo');
const { criarRepositorioMemoria } = require('../src/repositorio');
const { criarRepositorioSqlite } = require('../src/sqlite/repositorio');
const { plataformaWeb } = require('../src/plataforma');
const { abrirD1 } = require('./auxiliar/d1.cjs');

const SENHA = 'senha-forte-123';
const marca = require('node:crypto').randomUUID(); // marcador descartável da plataforma simulada

async function preparar(modo, t) {
  const relogio = { agora: Date.parse('2026-12-22T15:00:00Z') };
  const plat = { ...plataformaWeb(), agora: () => relogio.agora };
  let store;
  if (modo === 'd1') store = (await abrirD1(t)).abrir({ plat });
  else if (modo === 'memoria') store = criarRepositorioMemoria({ plat });
  else {
    const pasta = mkdtempSync(join(tmpdir(), 'chatflow-mia-'));
    store = criarRepositorioSqlite({ plat, caminho: join(pasta, 'a.sqlite') });
    t.after(async () => { try { await store.fechar?.(); } catch { /* já fechado */ } rmSync(pasta, { recursive: true, force: true }); });
  }
  const opcoes = { store, plat, tokens: { cliente: 'tcl', integracao: 'ti' }, adminSenha: 'admin-env' };
  let ctx = criarContexto(opcoes);
  const configurarBusca = (conversasChaves, conversasBuscar) => {
    ctx = criarContexto({ ...opcoes, conversasChaves, conversasBuscar, conversasBase: 'https://teste.invalid/api' });
  };
  const chamar = async (metodo, caminho, { token, corpo } = {}) => {
    const bytes = corpo === undefined ? null : new TextEncoder().encode(JSON.stringify(corpo));
    const r = await tratar({ metodo, url: caminho, ip: '127.0.0.1', corpo: bytes, headers: token ? { authorization: `Bearer ${token}` } : {} }, ctx);
    assert.ok(!JSON.stringify(r).includes(marca), 'resposta expôs a chave da plataforma');
    return { status: r.status, corpo: r.corpo };
  };
  const su = { token: 'ti' };
  const e1 = (await chamar('POST', '/empresas', { ...su, corpo: { nome: 'Alfa' } })).corpo.id;
  const e2 = (await chamar('POST', '/empresas', { ...su, corpo: { nome: 'Beta' } })).corpo.id;
  const chaveE1 = (await chamar('POST', `/empresas/${e1}/api/chave`, su)).corpo.chave;
  const login = async (nome, papel, empresas) => {
    const email = `${nome.toLowerCase()}@x.com`;
    assert.equal((await chamar('POST', '/usuarios', { ...su, corpo: { nome, email, papel, senha: SENHA, empresas } })).status, 201);
    return (await chamar('POST', '/login', { corpo: { email, senha: SENHA } })).corpo.token;
  };
  const gestor = await login('Gina', 'gestor', [e1]);
  const equipe = await login('Eli', 'equipe', [e1]);
  const ligar = (e, corpo = { ativo: true }) => chamar('PUT', `/empresas/${e}/mia/acesso`, { ...su, corpo });
  const enviar = (e, conversas, token = su.token) => chamar('POST', `/empresas/${e}/mia/conversas`, { token, corpo: { conversas } });
  return { chamar, login, configurarBusca, relogio, store, e1, e2, su, chaveE1, gestor, equipe, ligar, enviar };
}

const CONFIG = { ativo: true, inicio: '16:00', fim: '02:00', dias: [1, 2, 3, 4, 5, 6, 7], intervaloMin: 20 };
const PADRAO = { ...CONFIG, ativo: false, ultimaLeituraEm: null, proximaLeituraEm: null };
const VAZIA = { executar: false, reagendar: false, rodada: null, desde: null, desdeUnix: null, ate: null, proximaEm: null, proximaLocal: null, esperaMin: null, instrucao: null };
const sp = (hora) => Date.parse(`2026-12-${hora.replace(' ', 'T')}:00-03:00`); // '22 16:00'
const iso = (hora) => new Date(sp(hora)).toISOString();

for (const modo of ['memoria', 'sqlite', 'd1']) {
  test(`Vigia: configuração, permissões e auditoria (${modo})`, async (t) => {
    const { chamar, e1, e2, su, chaveE1, gestor, equipe, ligar, store, relogio } = await preparar(modo, t);
    const base = `/empresas/${e1}/mia/vigia`;
    const rodada = (token) => chamar('POST', `${base}/rodada`, { token, corpo: {} });
    for (const r of [await chamar('GET', base, su), await chamar('PUT', base, { ...su, corpo: CONFIG }), await rodada(chaveE1),
      await chamar('POST', `${base}/fim`, { token: chaveE1, corpo: { rodada: 'x', ok: true } })]) assert.equal(r.status, 404);
    await ligar(e1); await ligar(e2);
    assert.deepEqual(await chamar('GET', base, { token: gestor }), { status: 200, corpo: PADRAO });
    for (const token of [equipe, chaveE1]) {
      assert.equal((await chamar('GET', base, { token })).status, 403);
      assert.equal((await chamar('PUT', base, { token, corpo: CONFIG })).status, 403);
    }
    for (const token of [su.token, gestor, equipe]) {
      assert.equal((await rodada(token)).status, 403);
      assert.equal((await chamar('POST', `${base}/fim`, { token, corpo: { rodada: 'x', ok: true } })).status, 403);
    }
    assert.ok([401, 403].includes((await chamar('POST', `/empresas/${e2}/mia/vigia/rodada`, { token: chaveE1, corpo: {} })).status));
    assert.deepEqual(await chamar('PUT', base, { token: gestor, corpo: { ...CONFIG, fim: '16:00' } }), { status: 400, corpo: { erro: 'O início e o fim não podem ser iguais' } });

    const eventos = async () => (await store.historicoListar(e1, {})).filter((h) => h.acao === 'mia_vigia_alterado');
    const temHistorico = typeof store.historicoListar === 'function';
    const igual = { ...CONFIG, ativo: false, dias: [7, 6, 5, 4, 3, 2, 1] };
    assert.deepEqual((await chamar('PUT', base, { token: gestor, corpo: igual })).corpo, PADRAO); // igual ao padrão: nada muda
    if (temHistorico) assert.equal((await eventos()).length, 0);
    assert.deepEqual((await chamar('PUT', base, { token: gestor, corpo: CONFIG })).corpo, { ...PADRAO, ativo: true });
    if (temHistorico) assert.equal((await eventos()).length, 1);

    // Salvar igual mantém a próxima leitura e a trava; mudar de verdade limpa.
    relogio.agora = sp('22 16:00');
    assert.equal((await rodada(chaveE1)).corpo.executar, true);
    assert.equal((await chamar('PUT', base, { token: gestor, corpo: CONFIG })).corpo.proximaLeituraEm, iso('22 16:20'));
    assert.deepEqual((await rodada(chaveE1)).corpo, VAZIA);
    assert.equal((await chamar('PUT', base, { token: gestor, corpo: { ...CONFIG, intervaloMin: 30 } })).corpo.proximaLeituraEm, null);
    assert.equal((await rodada(chaveE1)).corpo.proximaEm, iso('22 16:30'));
    assert.equal((await chamar('PUT', base, { token: gestor, corpo: { ...CONFIG, ativo: false } })).corpo.proximaLeituraEm, null);
    assert.deepEqual((await chamar('GET', `/empresas/${e2}/mia/vigia`, su)).corpo, PADRAO);
  });

  test(`Vigia: rodada, fim e leitura seguinte (${modo})`, async (t) => {
    const { chamar, e1, su, chaveE1, gestor, ligar, relogio } = await preparar(modo, t);
    const base = `/empresas/${e1}/mia/vigia`;
    const rodada = async () => { const r = await chamar('POST', `${base}/rodada`, { token: chaveE1, corpo: {} }); assert.equal(r.status, 200); return r.corpo; };
    const fim = async (id, ok) => (await chamar('POST', `${base}/fim`, { token: chaveE1, corpo: { rodada: id, ok } })).status;
    await ligar(e1);
    await chamar('PUT', `/empresas/${e1}/mia/parametros`, { ...su, corpo: { parametros: [{ nome: 'Área', pergunta: 'Pediu área externa?', tipo: 'sim_nao' }] } });
    const { instrucao } = (await chamar('GET', `/empresas/${e1}/mia/parametros`, { token: chaveE1 })).corpo;

    relogio.agora = sp('22 12:00'); // sem configuração salva: desligado
    assert.deepEqual(await rodada(), { ...VAZIA, reagendar: true, proximaEm: iso('22 16:00'), proximaLocal: '2026-12-22 16:00:00', esperaMin: '240' });
    assert.equal(await fim('inexistente', true), 409);
    await chamar('PUT', base, { ...su, corpo: CONFIG });

    relogio.agora = sp('22 16:00');
    const um = await rodada();
    assert.deepEqual({ ...um, rodada: null }, { executar: true, reagendar: true, rodada: null, desde: iso('22 15:40'), desdeUnix: sp('22 15:40') / 1000,
      ate: iso('22 16:00'), proximaEm: iso('22 16:20'), proximaLocal: '2026-12-22 16:20:00', esperaMin: '20', instrucao });
    for (const corpo of [{}, { rodada: um.rodada }, { rodada: 1, ok: true }, { rodada: um.rodada, ok: 'true' }]) {
      assert.equal((await chamar('POST', `${base}/fim`, { token: chaveE1, corpo })).status, 400);
    }
    relogio.agora = sp('22 16:03');
    assert.equal(await fim(um.rodada, true), 200);
    relogio.agora = sp('22 16:04');
    assert.equal(await fim(um.rodada, true), 200); // repetido: não muda
    assert.equal((await chamar('GET', base, { token: gestor })).corpo.ultimaLeituraEm, iso('22 16:03'));

    relogio.agora = sp('22 16:20');
    const dois = await rodada();
    assert.equal(dois.desde, iso('22 16:00')); // o `ate` da anterior, não a hora do fim
    assert.equal(await fim(um.rodada, true), 409);
    assert.equal(await fim(dois.rodada, false), 200);
    relogio.agora = sp('22 16:40');
    const tres = await rodada();
    assert.equal(tres.desde, iso('22 16:00')); // falhou: relê
    // Mudar o horário no meio da rodada não perde o fim dela.
    await chamar('PUT', base, { ...su, corpo: { ...CONFIG, intervaloMin: 60 } });
    assert.equal(await fim(tres.rodada, true), 200);

    relogio.agora = sp('23 02:00'); // leitura final
    const final = await rodada();
    assert.equal(final.executar, true);
    assert.equal(final.desde, iso('22 16:40'));
    assert.equal(final.proximaLocal, '2026-12-23 16:00:00');
    assert.equal(await fim(final.rodada, true), 200);
    relogio.agora = sp('23 16:00');
    assert.equal((await rodada()).desde, iso('23 02:00')); // o que chegou fora do horário é lido na abertura
  });

  test(`Vigia: chamadas ao mesmo tempo, só uma cadeia continua (${modo})`, async (t) => {
    const { chamar, e1, su, chaveE1, ligar, relogio } = await preparar(modo, t);
    const base = `/empresas/${e1}/mia/vigia`;
    const juntas = async () => {
      const r = await Promise.all(Array.from({ length: 5 }, () => chamar('POST', `${base}/rodada`, { token: chaveE1, corpo: {} })));
      assert.ok(r.every((x) => x.status === 200));
      return [r.filter((x) => x.corpo.executar).length, r.filter((x) => x.corpo.reagendar).length];
    };
    await ligar(e1);
    relogio.agora = sp('22 12:00');
    assert.deepEqual(await juntas(), [0, 1]); // sem registro e fora do horário
    await chamar('PUT', base, { ...su, corpo: CONFIG });
    relogio.agora = sp('22 16:00');
    assert.deepEqual(await juntas(), [1, 1]);
    assert.deepEqual(await juntas(), [0, 0]);
    // A menos de 60 s do fim, a próxima leitura (o fim) não basta como trava.
    relogio.agora = sp('23 01:59') + 1000;
    assert.deepEqual(await juntas(), [1, 1]);
    relogio.agora = sp('23 02:00') + 1000; // a cadeia que levou a vez volta 1 minuto depois e faz a leitura final
    assert.deepEqual(await juntas(), [1, 1]);
  });

  test(`Vigia: ativo desliga a busca direta e avisa a tela (${modo})`, async (t) => {
    const { chamar, configurarBusca, e1, su, gestor, ligar } = await preparar(modo, t);
    let chamadas = 0;
    configurarBusca(JSON.stringify({ [e1]: marca }), async () => { chamadas++; return Response.json({ data: [] }); });
    await ligar(e1);
    const ligada = async () => (await chamar('GET', `/empresas/${e1}/mia/estado`, { token: gestor })).corpo.buscaLigada;
    const buscar = () => chamar('POST', `/empresas/${e1}/mia/buscar`, { token: gestor, corpo: { pagina: 1 } });
    assert.equal(await ligada(), true);
    await chamar('PUT', `/empresas/${e1}/mia/vigia`, { ...su, corpo: CONFIG });
    assert.equal(await ligada(), false);
    const r = await buscar();
    assert.equal(r.status, 409);
    assert.match(r.corpo.erro, /leitura automática está ligada/);
    assert.equal(chamadas, 0);
    await chamar('PUT', `/empresas/${e1}/mia/vigia`, { ...su, corpo: { ...CONFIG, ativo: false } });
    assert.equal(await ligada(), true);
    assert.equal((await buscar()).status, 200); // o 409 não gastou o intervalo de 2 minutos
  });
}
