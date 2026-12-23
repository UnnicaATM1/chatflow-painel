'use strict';

// TASK-040 — contrato público do Vigia, revisões 1 e 2 (fb0d654 e 2311755).
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { randomUUID } = require('node:crypto');
const { criarContexto, tratar } = require('../src/nucleo');
const { criarRepositorioMemoria } = require('../src/repositorio');
const { criarRepositorioSqlite } = require('../src/sqlite/repositorio');
const { plataformaWeb } = require('../src/plataforma');

const padrao = { ativo: false, inicio: '16:00', fim: '02:00', dias: [1, 2, 3, 4, 5, 6, 7], intervaloMin: 20 };
const ligado = { ...padrao, ativo: true };
// Datas de dezembro de 2026 em Brasília (UTC-3). Dia 18 é sexta-feira.
const ms = local => Date.parse('2026-12-' + local.replace(' ', 'T') + '-03:00');
const iso = local => new Date(ms(local)).toISOString();

function instante(valor, local) {
  assert.equal(typeof valor, 'string');
  assert.match(valor, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/);
  assert.equal(new Date(valor).toISOString(), iso(local));
}
function conferirRodada(r, agora) {
  assert.equal(typeof r.executar, 'boolean');
  assert.equal(typeof r.reagendar, 'boolean');
  if (r.executar) {
    assert.equal(r.reagendar, true);
    assert.ok(typeof r.rodada === 'string' && r.rodada.length > 0);
    assert.equal(typeof r.instrucao, 'string');
    assert.ok(Number.isFinite(Date.parse(r.desde)) && Number.isFinite(Date.parse(r.ate)));
    assert.equal(r.desdeUnix, Math.floor(Date.parse(r.desde) / 1000));
  } else {
    for (const campo of ['rodada', 'desde', 'desdeUnix', 'ate', 'instrucao']) assert.equal(r[campo], null, campo);
  }
  if (r.reagendar) {
    const faltam = Date.parse(r.proximaEm) - agora;
    assert.ok(faltam > 0, 'próxima leitura deve ser futura');
    assert.match(r.proximaLocal, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
    assert.equal(r.esperaMin, String(Math.max(1, Math.ceil(faltam / 60000))));
  } else {
    for (const campo of ['proximaEm', 'proximaLocal', 'esperaMin']) assert.equal(r[campo], null, campo);
  }
}

function proxima(r, local) {
  assert.equal(r.reagendar, true);
  instante(r.proximaEm, local);
  assert.equal(r.proximaLocal, '2026-12-' + local);
}
function executou(r, desde, ate) {
  assert.equal(r.executar, true);
  assert.ok(typeof r.rodada === 'string' && r.rodada.length > 0);
  instante(r.desde, desde);
  assert.equal(r.desdeUnix, Math.floor(ms(desde) / 1000));
  instante(r.ate, ate);
}
function conferirConfig(real, esperado) {
  for (const [campo, valor] of Object.entries(esperado)) assert.deepEqual(real[campo], valor, campo);
}

async function montar(modo, t) {
  let agora = ms('18 16:00:00');
  const hora = local => { agora = ms(local); assert.ok(Number.isFinite(agora)); };
  const plat = { ...plataformaWeb(), agora: () => agora };
  let store, arquivo;
  if (modo === 'memoria') store = criarRepositorioMemoria({ plat });
  else {
    const pasta = mkdtempSync(join(tmpdir(), 'mia-vigia-'));
    arquivo = join(pasta, 'teste.sqlite');
    store = criarRepositorioSqlite({ plat, caminho: arquivo });
    t.after(async () => {
      try { await store.fechar?.(); } finally { rmSync(pasta, { recursive: true, force: true }); }
    });
  }
  const tokens = { cliente: randomUUID(), integracao: randomUUID() };
  const opcoes = { store, plat, tokens, agora: plat.agora, fuso: 'America/Sao_Paulo', adminSenha: randomUUID() };
  let ctx = criarContexto(opcoes);
  const configurarBusca = (id, buscar) => {
    ctx = criarContexto({ ...opcoes, conversasChaves: JSON.stringify({ [id]: randomUUID() }),
      conversasBase: 'https://teste.invalid/api', conversasBuscar: buscar });
  };
  async function api(metodo, url, corpo, token = tokens.integracao) {
    return tratar({ metodo, url, ip: '127.0.0.1', headers: token ? { authorization: 'Bearer ' + token } : {},
      corpo: corpo === undefined ? null : new TextEncoder().encode(JSON.stringify(corpo)) }, ctx);
  }
  async function ok(...args) {
    const r = await api(...args);
    assert.ok(r.status >= 200 && r.status < 300, args[0] + ' ' + args[1] + ' retornou ' + r.status);
    return r.corpo;
  }
  async function empresa(nome) {
    const { id } = await ok('POST', '/empresas', { nome });
    const raiz = '/empresas/' + id;
    const mia = raiz + '/mia/';
    const url = mia + 'vigia';
    await ok('PUT', mia + 'acesso', { ativo: true });
    const { chave } = await ok('POST', raiz + '/api/chave');
    assert.ok(chave?.startsWith('k1_'));
    return {
      id, raiz, mia, url, chave,
      ler: token => ok('GET', url, undefined, token),
      salvar: (config = ligado, token) => ok('PUT', url, config, token),
      async rodada() {
        const r = await api('POST', url + '/rodada', {}, chave);
        assert.equal(r.status, 200, 'POST /mia/vigia/rodada');
        conferirRodada(r.corpo, agora);
        return r.corpo;
      },
      fim: (rodada, sucesso) => ok('POST', url + '/fim', { rodada, ok: sucesso }, chave),
      eventos: async () => (await ok('GET', raiz + '/historico')).filter(e => e.acao === 'mia_vigia_alterado'),
    };
  }
  async function login(papel, empresas = []) {
    const email = papel + '@example.invalid';
    const senha = randomUUID();
    await ok('POST', '/usuarios', { nome: 'Teste ' + papel, email, senha, papel, empresas });
    const { token } = await ok('POST', '/login', { email, senha });
    assert.ok(token);
    return token;
  }
  return { a: await empresa('Alfa'), empresa, hora, api, ok, login, configurarBusca, store, arquivo };
}

module.exports = { montar, padrao, ligado, conferirConfig, instante, proxima, executou };
if (require.main === module) for (const modo of ['memoria', 'sqlite']) {
  const caso = (nome, fn) => test('Vigia contrato | ' + nome + ' (' + modo + ')', async t => fn(await montar(modo, t)));

  caso('padrão sem registro e intervalos aceitos', async ({ a }) => {
    conferirConfig(await a.ler(), { ...padrao, ultimaLeituraEm: null, proximaLeituraEm: null });
    for (const intervaloMin of [20, 30, 60]) {
      const config = { ...ligado, inicio: '00:00', fim: '23:59', dias: [1, 7], intervaloMin };
      await a.salvar(config);
      conferirConfig(await a.ler(), { ...config, proximaLeituraEm: null });
    }
  });

  caso('horários, dias e intervalos inválidos dão 400 sem alterar a configuração', async ({ a, api }) => {
    await a.salvar();
    const antes = await a.ler();
    const invalidos = [
      ...['9:00', '24:00', '16:60', '16:00:00', ''].flatMap(h => [{ inicio: h }, { fim: h }]),
      ...[[], [0], [8], [1, 1], [1, 2.5], [1, 7, 1]].map(dias => ({ dias })),
      ...[0, 10, 15, 21, 40, 90].map(intervaloMin => ({ intervaloMin })),
      { inicio: '02:00' },
    ];
    for (const extra of invalidos) {
      const r = await api('PUT', a.url, { ...ligado, ...extra });
      assert.equal(r.status, 400, JSON.stringify(extra));
      if (extra.inicio === '02:00') assert.equal(r.corpo.erro, 'O início e o fim não podem ser iguais');
      assert.deepEqual(await a.ler(), antes);
    }
  });

  caso('audita antes e depois só quando muda e limpa o próximo agendamento ao editar', async ({ a }) => {
    await a.salvar();
    const n = (await a.eventos()).length;
    assert.equal(n, 1);
    await a.salvar();
    assert.equal((await a.eventos()).length, n);
    const r = await a.rodada();
    await a.fim(r.rodada, true);
    const antes = await a.ler();
    instante(antes.proximaLeituraEm, '18 16:20:00');
    await a.salvar(ligado);
    assert.deepEqual(await a.ler(), antes, 'PUT idêntico preserva a leitura e o agendamento');
    assert.equal((await a.eventos()).length, n);
    const alterada = { ...ligado, intervaloMin: 30 };
    await a.salvar(alterada);
    const depois = await a.ler();
    assert.equal(depois.proximaLeituraEm, null);
    assert.equal(depois.ultimaLeituraEm, antes.ultimaLeituraEm);
    const eventos = await a.eventos();
    assert.equal(eventos.length, n + 1);
    const evento = eventos.find(e => e.depois?.intervaloMin === 30);
    assert.ok(evento, 'registro da alteração do intervalo');
    conferirConfig(evento.antes, ligado);
    conferirConfig(evento.depois, alterada);
    assert.equal((await a.rodada()).executar, true, 'a trava anterior deve ter sido removida');
  });

  caso('primeira leitura usa o intervalo configurado e a instrução dos parâmetros ativos', async ({ a, hora, ok }) => {
    await ok('PUT', a.mia + 'parametros', { parametros: [
      { nome: 'Varanda', pergunta: 'Pediu varanda?', tipo: 'sim_nao', opcoes: [], ativo: true },
    ] });
    const { instrucao } = await ok('GET', a.mia + 'parametros', undefined, a.chave);
    assert.ok(instrucao.includes('Pediu varanda?'));
    hora('18 17:05:07');
    for (const [intervaloMin, desde, prox] of [[20, '16:45:07', '17:25:07'], [30, '16:35:07', '17:35:07'], [60, '16:05:07', '18:05:07']]) {
      await a.salvar({ ...ligado, intervaloMin });
      const r = await a.rodada();
      executou(r, '18 ' + desde, '18 17:05:07');
      proxima(r, '18 ' + prox);
      assert.equal(r.instrucao, instrucao);
      instante((await a.ler()).proximaLeituraEm, '18 ' + prox);
    }
  });

  caso('antes da abertura ou desligado não executa e reagenda para as 16h', async ({ a, hora }) => {
    hora('18 15:00:00');
    for (const ativo of [false, true]) {
      if (ativo) await a.salvar();
      const r = await a.rodada();
      assert.equal(r.executar, false);
      proxima(r, '18 16:00:00');
    }
  });

  caso('desligado às 17h não executa e mantém reagendamento', async ({ a, hora }) => {
    hora('18 17:00:00');
    const r = await a.rodada();
    assert.equal(r.executar, false);
    proxima(r, '19 16:00:00');
    assert.equal(r.esperaMin, '1380');
    assert.equal((await a.ler()).proximaLeituraEm, null);
  });

  for (const [horario, espera] of [['16:00:00', '20'], ['01:40:59', '20'], ['01:59:50', '1']]) {
    caso('esperaMin em texto às ' + horario + ' vale ' + espera, async ({ a, hora }) => {
      await a.salvar();
      hora('19 ' + horario);
      const r = await a.rodada();
      assert.equal(r.executar, true);
      proxima(r, horario === '16:00:00' ? '19 16:20:00' : '19 02:00:00');
      assert.equal(r.esperaMin, espera);
    });
  }

  caso('01:50 agenda a leitura final para 02:00 e então para a próxima abertura', async ({ a, hora }) => {
    await a.salvar();
    hora('19 01:50:00');
    const r = await a.rodada();
    executou(r, '19 01:30:00', '19 01:50:00');
    proxima(r, '19 02:00:00');
    await a.fim(r.rodada, true);
    hora('19 02:00:00');
    const final = await a.rodada();
    assert.notEqual(final.rodada, r.rodada);
    executou(final, '19 01:50:00', '19 02:00:00');
    proxima(final, '19 16:00:00');
    assert.equal(final.esperaMin, '840');
  });

  for (const [horario, esperado] of [['02:05:00', true], ['02:06:00', false]]) {
    caso('limite de tolerância às ' + horario, async ({ a, hora }) => {
      await a.salvar();
      hora('19 ' + horario);
      const r = await a.rodada();
      assert.equal(r.executar, esperado);
      proxima(r, '19 16:00:00');
    });
  }

  caso('a janela pertence à sexta em que abriu, mesmo no sábado de madrugada', async ({ a, hora }) => {
    await a.salvar({ ...ligado, dias: [5] });
    hora('19 01:00:00');
    const r = await a.rodada();
    assert.equal(r.executar, true);
    proxima(r, '19 01:20:00');
    hora('19 17:00:00');
    const fora = await a.rodada();
    assert.equal(fora.executar, false);
    proxima(fora, '25 16:00:00');
  });

  caso('domingo 01:00 não pertence à janela de sexta', async ({ a, hora }) => {
    await a.salvar({ ...ligado, dias: [5] });
    hora('20 01:00:00');
    const r = await a.rodada();
    assert.equal(r.executar, false);
    proxima(r, '25 16:00:00');
  });

  caso('janela sem virada usa o horário de Brasília e dia 7 é domingo', async ({ a, hora }) => {
    await a.salvar({ ...ligado, inicio: '08:30', fim: '12:00', dias: [7] });
    hora('20 08:29:00');
    const r = await a.rodada();
    assert.equal(r.executar, false);
    proxima(r, '20 08:30:00');
    hora('20 08:30:00');
    const abertura = await a.rodada();
    assert.equal(abertura.executar, true);
    proxima(abertura, '20 08:50:00');
  });

  caso('a abertura cobre as mensagens recebidas após o fechamento', async ({ a, hora }) => {
    await a.salvar();
    hora('19 02:00:00');
    const r = await a.rodada();
    await a.fim(r.rodada, true);
    hora('19 16:00:00');
    executou(await a.rodada(), '19 02:00:00', '19 16:00:00');
  });

  caso('parada de vários dias limita o início da releitura às últimas 24 horas', async ({ a, hora }) => {
    await a.salvar();
    const r = await a.rodada();
    await a.fim(r.rodada, true);
    hora('22 17:00:00');
    executou(await a.rodada(), '21 17:00:00', '22 17:00:00');
  });

  caso('fim bem-sucedido avança até ate, falha posterior relê o mesmo período', async ({ a, hora }) => {
    await a.salvar();
    const r = await a.rodada();
    executou(r, '18 15:40:00', '18 16:00:00');
    hora('18 16:10:00');
    await a.fim(r.rodada, true);
    const ultima = (await a.ler()).ultimaLeituraEm;
    instante(ultima, '18 16:10:00');
    hora('18 16:20:00');
    const falha = await a.rodada();
    assert.notEqual(falha.rodada, r.rodada);
    executou(falha, '18 16:00:00', '18 16:20:00');
    await a.fim(falha.rodada, false);
    assert.equal((await a.ler()).ultimaLeituraEm, ultima);
    hora('18 16:40:00');
    const seguinte = await a.rodada();
    assert.notEqual(seguinte.rodada, falha.rodada);
    executou(seguinte, '18 16:00:00', '18 16:40:00');
  });

  caso('repetir fim não altera o estado nem o início da próxima leitura', async ({ a, hora, api }) => {
    await a.salvar();
    const r = await a.rodada();
    await a.fim(r.rodada, true);
    const antes = await a.ler();
    instante(antes.ultimaLeituraEm, '18 16:00:00');
    hora('18 16:02:00');
    const repetido = await api('POST', a.url + '/fim', { rodada: r.rodada, ok: true }, a.chave);
    assert.equal(repetido.status, 200);
    assert.deepEqual(await a.ler(), antes);
    hora('18 16:20:00');
    executou(await a.rodada(), '18 16:00:00', '18 16:20:00');
  });
}
