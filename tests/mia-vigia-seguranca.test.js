'use strict';

// TASK-040 — isolamento e concorrência pelo contrato de docs/plano-mia-vigia.md.
const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { montar, padrao, ligado, conferirConfig, instante, proxima, executou } = require('./mia-vigia-contrato.test.js');

function bloqueada(r) {
  assert.equal(r.executar, false);
  assert.equal(r.reagendar, false);
}

function linhas(arquivo, id) {
  const db = new DatabaseSync(arquivo, { readOnly: true });
  try { return db.prepare('SELECT * FROM mia_vigia WHERE empresa_id = ?').all(id); }
  finally { db.close(); }
}

// A leitura física complementa o GET. Em memória também provamos a identidade
// da rodada atual concluindo-a depois de cada tentativa indevida.
async function estado(a, arquivo) {
  return { config: await a.ler(), linhas: arquivo && linhas(arquivo, a.id) };
}

async function simultaneas(a, executar, local) {
  const resultados = await Promise.all(Array.from({ length: 5 }, () => a.rodada()));
  // a.rodada() já exige os cinco campos nulos em cada resposta sem execução.
  const executoras = resultados.filter(r => r.executar === true);
  assert.equal(executoras.length, executar ? 1 : 0, 'quantidade de leituras simultâneas');
  for (const r of resultados) {
    if (r.reagendar) proxima(r, local);
    else bloqueada(r);
  }
  return executoras[0];
}

for (const modo of ['memoria', 'sqlite']) {
  const caso = (nome, fn) => test('Vigia segurança | ' + nome + ' (' + modo + ')', async t => fn(await montar(modo, t)));

  caso('ADM e Gestor configuram, Equipe e chave não leem nem escrevem configuração', async ({ a, login, api }) => {
    const adm = await login('adm');
    const gestor = await login('gestor', [a.id]);
    const equipe = await login('equipe', [a.id]);
    await a.salvar(ligado, adm);
    conferirConfig(await a.ler(gestor), ligado);
    const config = { ...ligado, intervaloMin: 60 };
    await a.salvar(config, gestor);
    conferirConfig(await a.ler(adm), config);
    for (const token of [equipe, a.chave]) {
      assert.equal((await api('GET', a.url, undefined, token)).status, 403);
      assert.equal((await api('PUT', a.url, padrao, token)).status, 403);
    }
    conferirConfig(await a.ler(adm), config);
  });

  caso('somente a chave inicia e finaliza, mesmo com código de rodada válido', async ({ a, login, api, arquivo }) => {
    await a.salvar();
    const pessoas = [await login('adm'), await login('gestor', [a.id]), await login('equipe', [a.id])];
    for (const token of pessoas) assert.equal((await api('POST', a.url + '/rodada', {}, token)).status, 403);
    const r = await a.rodada();
    assert.equal(r.executar, true);
    const antes = await estado(a, arquivo);
    for (const token of pessoas) {
      assert.equal((await api('POST', a.url + '/fim', { rodada: r.rodada, ok: true }, token)).status, 403);
    }
    assert.deepEqual(await estado(a, arquivo), antes);
    await a.fim(r.rodada, true);
    instante((await a.ler()).ultimaLeituraEm, '18 16:00:00');
  });

  caso('MIA desligada devolve 404 nas quatro operações com credenciais autorizadas', async ({ a, api, ok }) => {
    await a.salvar();
    const { rodada } = await a.rodada();
    await ok('PUT', a.mia + 'acesso', { ativo: false });
    for (const [metodo, sufixo, corpo, token] of [
      ['GET', '', undefined, undefined], ['PUT', '', ligado, undefined],
      ['POST', '/rodada', {}, a.chave], ['POST', '/fim', { rodada, ok: true }, a.chave],
    ]) {
      const r = await api(metodo, a.url + sufixo, corpo, token);
      assert.equal(r.status, 404, metodo + ' /vigia' + sufixo);
    }
  });

  caso('chave da empresa A não inicia nem encerra rodada de B', async ({ a, empresa, api, arquivo }) => {
    const b = await empresa('Beta');
    await b.salvar();
    const antes = await estado(b, arquivo);
    const tentativa = await api('POST', b.url + '/rodada', {}, a.chave);
    assert.ok([403, 404].includes(tentativa.status));
    assert.deepEqual(await estado(b, arquivo), antes);
    const r = await b.rodada();
    assert.equal(r.executar, true);
    const atual = await estado(b, arquivo);
    const fim = await api('POST', b.url + '/fim', { rodada: r.rodada, ok: true }, a.chave);
    assert.ok([403, 404].includes(fim.status));
    assert.deepEqual(await estado(b, arquivo), atual);
    await b.fim(r.rodada, true);
    instante((await b.ler()).ultimaLeituraEm, '18 16:00:00');
  });

  caso('empresas mantêm agendas, rodadas, instruções e leituras independentes', async ({ a, empresa, api, hora, ok }) => {
    const b = await empresa('Beta');
    await a.salvar();
    conferirConfig(await b.ler(), padrao);
    await b.salvar({ ...ligado, intervaloMin: 60 });
    await ok('PUT', a.mia + 'parametros', { parametros: [
      { nome: 'Exclusivo', pergunta: 'Só da Alfa?', tipo: 'sim_nao', opcoes: [], ativo: true },
    ] });
    const ra = await a.rodada();
    const rb = await b.rodada();
    proxima(ra, '18 16:20:00');
    proxima(rb, '18 17:00:00');
    assert.ok(ra.instrucao.includes('Só da Alfa?'));
    assert.equal(rb.instrucao, '');
    assert.notEqual(ra.rodada, rb.rodada);
    assert.equal((await api('POST', b.url + '/fim', { rodada: ra.rodada, ok: true }, b.chave)).status, 409);
    await a.fim(ra.rodada, true);
    instante((await a.ler()).ultimaLeituraEm, '18 16:00:00');
    assert.equal((await b.ler()).ultimaLeituraEm, null);
    await b.fim(rb.rodada, false);
    hora('18 16:20:00');
    executou(await a.rodada(), '18 16:00:00', '18 16:20:00');
    bloqueada(await b.rodada());
    assert.equal((await b.ler()).ultimaLeituraEm, null);
  });

  caso('61 segundos antes bloqueia sem gravar e mantém a rodada anterior válida', async ({ a, hora, arquivo }) => {
    await a.salvar();
    const r = await a.rodada();
    proxima(r, '18 16:20:00');
    const antes = await estado(a, arquivo);
    hora('18 16:18:59');
    bloqueada(await a.rodada());
    assert.deepEqual(await estado(a, arquivo), antes);
    await a.fim(r.rodada, true);
    hora('18 16:20:00');
    executou(await a.rodada(), '18 16:00:00', '18 16:20:00');
  });

  for (const horario of ['16:19:01', '16:19:30']) {
    caso('a trava libera às ' + horario + ' para a leitura das 16:20', async ({ a, hora }) => {
      await a.salvar();
      const r = await a.rodada();
      await a.fim(r.rodada, true);
      hora('18 ' + horario);
      const segunda = await a.rodada();
      executou(segunda, '18 16:00:00', '18 ' + horario);
      assert.notEqual(segunda.rodada, r.rodada);
    });
  }

  caso('cinco chamadas logo após salvar deixam uma única rodada válida', async ({ a, hora }) => {
    hora('18 17:00:00');
    await a.salvar();
    const r = await simultaneas(a, true, '18 17:20:00');
    await a.fim(r.rodada, true);
    instante((await a.ler()).ultimaLeituraEm, '18 17:00:00');
  });

  // A 89 s a trava pode barrar a chamada. A 50 s várias podem reagendar a mesma abertura.
  for (const horario of ['15:58:30', '15:59:10']) {
    caso('cinco chamadas às ' + horario + ' não executam e preservam a abertura das 16:00', async ({ a, hora }) => {
      hora('18 15:00:00');
      await a.salvar();
      const anterior = await a.rodada();
      assert.equal(anterior.executar, false);
      proxima(anterior, '18 16:00:00');
      instante((await a.ler()).proximaLeituraEm, '18 16:00:00');
      hora('18 ' + horario);
      await simultaneas(a, false, '18 16:00:00');
      const depois = await a.ler();
      instante(depois.proximaLeituraEm, '18 16:00:00');
      assert.equal(depois.ultimaLeituraEm, null);
    });
  }

  caso('cinco chamadas na abertura exata das 16:00 executam uma única leitura', async ({ a, hora }) => {
    hora('18 15:59:01');
    await a.salvar();
    proxima(await a.rodada(), '18 16:00:00');
    hora('18 16:00:00');
    const r = await simultaneas(a, true, '18 16:20:00');
    await a.fim(r.rodada, true);
    instante((await a.ler()).ultimaLeituraEm, '18 16:00:00');
  });

  caso('às 15:59 com janela já aberta uma só das cinco chamadas executa', async ({ a, hora }) => {
    hora('18 15:40:00');
    await a.salvar({ ...ligado, inicio: '15:00', fim: '16:00' });
    const r = await a.rodada();
    proxima(r, '18 16:00:00');
    await a.fim(r.rodada, true);
    hora('18 15:59:01');
    const seguinte = await simultaneas(a, true, '18 16:00:00');
    executou(seguinte, '18 15:40:00', '18 15:59:01');
  });

  caso('fim desconhecido ou superado dá 409 sem substituir a rodada atual', async ({ a, hora, api, arquivo }) => {
    await a.salvar();
    const antiga = await a.rodada();
    hora('18 16:20:00');
    const atual = await a.rodada();
    assert.equal(atual.executar, true);
    assert.notEqual(atual.rodada, antiga.rodada);
    const antes = await estado(a, arquivo);
    for (const rodada of ['desconhecida', antiga.rodada]) {
      const r = await api('POST', a.url + '/fim', { rodada, ok: true }, a.chave);
      assert.equal(r.status, 409);
      assert.deepEqual(await estado(a, arquivo), antes);
    }
    await a.fim(atual.rodada, true);
    instante((await a.ler()).ultimaLeituraEm, '18 16:20:00');
  });

  caso('Vigia ativo impede busca direta antes de consultar a plataforma, desligado libera', async ({ a, configurarBusca, api, hora }) => {
    let chamadas = 0;
    configurarBusca(a.id, async () => { chamadas++; return Response.json({ data: [] }); });
    const estadoBusca = async () => {
      const r = await api('GET', a.mia + 'estado');
      assert.equal(r.status, 200);
      return r.corpo.buscaLigada;
    };
    assert.equal(await estadoBusca(), true);
    await a.salvar();
    assert.equal(await estadoBusca(), false);
    const buscar = () => api('POST', a.mia + 'buscar', { pagina: 1 });
    assert.equal((await buscar()).status, 409);
    assert.equal(chamadas, 0);
    await a.salvar(padrao);
    assert.equal(await estadoBusca(), true);
    hora('18 16:03:00'); // fora do intervalo de proteção da busca manual
    assert.equal((await buscar()).status, 200);
    assert.equal(chamadas, 1);
  });

  caso('excluir a empresa apaga a agenda e recriar o mesmo id não herda os marcos', async ({ a, empresa, store, arquivo, ok }) => {
    const b = await empresa('Beta');
    await b.salvar({ ...ligado, intervaloMin: 30 });
    const beta = await estado(b, arquivo);
    await a.salvar();
    const r = await a.rodada();
    await a.fim(r.rodada, true);
    instante((await a.ler()).ultimaLeituraEm, '18 16:00:00');
    if (arquivo) assert.equal(linhas(arquivo, a.id).length, 1);
    await store.empresaExcluir(a.id, { empresaId: a.id, entidade: 'empresa', entidadeId: a.id,
      acao: 'excluida', papel: 'adm', antes: {}, depois: null });
    if (arquivo) assert.equal(linhas(arquivo, a.id).length, 0);
    await store.empresaCriar({ id: a.id, nome: 'Alfa', agente: {}, ambientes: [], reservas: [] });
    await ok('PUT', a.mia + 'acesso', { ativo: true });
    conferirConfig(await a.ler(), { ...padrao, ultimaLeituraEm: null, proximaLeituraEm: null });
    assert.deepEqual(await estado(b, arquivo), beta);
  });
}
