'use strict';

// TASK-037 — contrato de docs/plano-mia-parametros.md (5a9069f), sem consultar a implementação.
// DÚVIDAS
// - PUT não especifica corpo/status de sucesso nem ação de auditoria. Conferimos 2xx,
//   leitura posterior e evento novo. Limites inválidos devem ser rejeitados como erro
//   do cliente. Para id e conflito o plano fixa 400 e 409.
// - Sem o campo respostas, o contador zerado seria obrigatório? O teste legado
//   mia-api compara o retorno inteiro. Aqui só exigimos o contador com respostas.
// - Não há ordem definida para valores nem regra para categorias sem ocorrências.
//   Comparamos contagens positivas por valor e o conjunto das dez mais recentes.
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { criarContexto, tratar } = require('../src/nucleo');
const { criarRepositorioMemoria } = require('../src/repositorio');
const { criarRepositorioSqlite } = require('../src/sqlite/repositorio');
const { plataformaWeb } = require('../src/plataforma');

const parametro = (extra = {}) => ({
  nome: 'Varanda', pergunta: 'Pediu varanda?', tipo: 'sim_nao', opcoes: [], ativo: true, ...extra,
});
const lista = () => parametro({ nome: 'Bebida', pergunta: 'Qual bebida?', tipo: 'opcoes', opcoes: ['Água', 'Café'] });
const texto = () => parametro({ nome: 'Ideia', pergunta: 'Qual a sugestão?', tipo: 'texto' });
const conv = (id, respostas, extra = {}) => ({
  id, canal: 'whatsapp', inicio: '2026-12-20T15:00:00Z', mensagens: 3,
  desfecho: 'concluiu', contato: '5511912340001', respostas, ...extra,
});

async function montar(modo, t) {
  let agora = Date.parse('2026-12-22T15:00:00Z');
  const plat = { ...plataformaWeb(), agora: () => agora };
  let store, arquivo;
  if (modo === 'memoria') store = criarRepositorioMemoria({ plat });
  else {
    const pasta = mkdtempSync(join(tmpdir(), 'mia-parametros-'));
    arquivo = join(pasta, 'teste.sqlite');
    store = criarRepositorioSqlite({ plat, caminho: arquivo });
    t.after(async () => {
      try { await store.fechar?.(); } finally { rmSync(pasta, { recursive: true, force: true }); }
    });
  }
  const adm = 'integracao-teste';
  const ctx = criarContexto({ store, plat, agora: plat.agora, adminSenha: 'admin-env',
    tokens: { cliente: 'cliente-teste', integracao: adm } });
  async function api(metodo, url, corpo, token = adm) {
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
    await ok('PUT', mia + 'acesso', { ativo: true, retencaoDias: 30 });
    return {
      id, raiz, mia,
      put: (parametros, token) => api('PUT', mia + 'parametros', { parametros }, token),
      salvar: (parametros, token) => ok('PUT', mia + 'parametros', { parametros }, token),
      ler: token => ok('GET', mia + 'parametros', undefined, token),
      enviar: (conversas, token) => ok('POST', mia + 'conversas', { conversas }, token),
      respostas: async (filtro = 'de=2026-12-01&ate=2026-12-22', token) => {
        const r = await ok('GET', mia + 'respostas?' + filtro, undefined, token);
        assert.ok(Array.isArray(r.parametros));
        return r.parametros;
      },
      historico: () => ok('GET', raiz + '/historico'),
      chave: async () => {
        const { chave } = await ok('POST', raiz + '/api/chave');
        assert.ok(chave?.startsWith('k1_'));
        return chave;
      },
    };
  }
  async function login(papel, empresas) {
    const email = papel + '@example.invalid';
    const senha = require('node:crypto').randomUUID();
    await ok('POST', '/usuarios', { nome: 'Teste ' + papel, papel, empresas, email, senha });
    const { token } = await ok('POST', '/login', { email, senha });
    assert.ok(token);
    return token;
  }
  return { a: await empresa('Alfa'), empresa, login, api, ok, store, arquivo,
    dias: n => { agora += n * 86400000; } };
}

function contagens(p, esperado) {
  assert.equal(p.respondidas, Object.values(esperado).reduce((s, n) => s + n, 0));
  const pares = p.valores.filter(v => v.n !== 0).map(v => [v.valor, v.n]);
  assert.deepEqual(pares.sort(), Object.entries(esperado).sort());
}

// O segundo arquivo importa somente a montagem, sem registrar a bateria duas vezes.
module.exports = { montar, parametro, lista, texto, conv, contagens };
if (require.main === module) for (const modo of ['memoria', 'sqlite']) {
  const caso = (nome, executar) => test('MIA contrato | ' + nome + ' (' + modo + ')', async t => executar(await montar(modo, t)));

  caso('lista completa, ids estáveis, exclusão total sem reciclar ids e auditoria', async ({ a, login }) => {
    const adm = await login('adm', []);
    assert.deepEqual((await a.ler(adm)).parametros, []);
    const antes = (await a.historico()).length;
    await a.salvar([parametro(), lista()], adm);
    const { parametros } = await a.ler(adm);
    assert.deepEqual(parametros, [parametro({ id: 'p1' }), { ...lista(), id: 'p2' }]);
    assert.ok((await a.historico()).length > antes, 'PUT deve gerar evento de auditoria');
    await a.salvar([]);
    assert.deepEqual((await a.ler()).parametros, []);
    await a.salvar([texto()]);
    assert.deepEqual((await a.ler()).parametros.map(p => p.id), ['p3']);
    assert.equal((await a.put([parametro({ id: 'p1' })])).status, 400);
    assert.equal((await a.put([parametro({ id: 'p999' })])).status, 400);
    assert.deepEqual((await a.ler()).parametros.map(p => p.id), ['p3']);
  });

  caso('aceita limites inclusivos de nome, pergunta, quantidade e opções', async ({ a }) => {
    const itens = [parametro({ nome: 'A', pergunta: '?' }),
      parametro({ nome: 'B'.repeat(40), pergunta: 'C'.repeat(300) }), lista(),
      { ...lista(), nome: 'Dez', opcoes: Array.from({ length: 10 }, (_, i) => String(i).repeat(40)) },
      ...Array.from({ length: 6 }, (_, i) => parametro({ nome: 'Item ' + i }))];
    await a.salvar(itens);
    assert.deepEqual((await a.ler()).parametros, itens.map((p, i) => ({ ...p, id: 'p' + (i + 1) })));
  });

  caso('rejeita limites inválidos sem substituir a configuração anterior', async ({ a }) => {
    await a.salvar([parametro()]);
    const anterior = (await a.ler()).parametros;
    const invalidos = [
      ['nome vazio', [parametro({ nome: '' })]], ['nome 41', [parametro({ nome: 'a'.repeat(41) })]],
      ['pergunta vazia', [parametro({ pergunta: '' })]], ['pergunta 301', [parametro({ pergunta: 'a'.repeat(301) })]],
      ['tipo inválido', [parametro({ tipo: 'numero' })]],
      ['11 itens', Array.from({ length: 11 }, (_, i) => parametro({ nome: 'Pergunta ' + i }))],
      ...[[], ['A'], ['Café', 'CAFÉ'], ['A', 'b'.repeat(41)], Array.from({ length: 11 }, (_, i) => 'V' + i)]
        .map(opcoes => ['opções ' + JSON.stringify(opcoes), [{ ...lista(), opcoes }]]),
    ];
    for (const [nome, itens] of invalidos) {
      const { status } = await a.put(itens);
      assert.ok(status >= 400 && status < 500 && ![401, 403, 404, 429].includes(status), nome + ': ' + status);
      assert.deepEqual((await a.ler()).parametros, anterior, nome);
    }
  });

  caso('respostas travam tipo e opções, mas permitem editar e reordenar', async ({ a }) => {
    await a.salvar([parametro(), lista()]);
    const [p, q] = (await a.ler()).parametros;
    await a.enviar([conv('c1', { p1: true, p2: 'agua' })]);
    for (const itens of [[{ ...p, tipo: 'texto' }, q], [p, { ...q, opcoes: ['Água', 'Suco'] }]]) {
      const r = await a.put(itens);
      assert.equal(r.status, 409);
      assert.equal(r.corpo.erro, 'Este item já tem respostas. Crie outro no lugar.');
      assert.deepEqual((await a.ler()).parametros, [p, q]);
    }
    const novos = [q, { ...p, nome: 'Jardim', pergunta: 'Pediu jardim?', ativo: false }];
    await a.salvar(novos);
    assert.deepEqual((await a.ler()).parametros, novos);
    const inativo = (await a.respostas()).find(x => x.id === p.id);
    assert.equal(inativo.nome, 'Jardim');
    contagens(inativo, { sim: 1 });
  });

  caso('objeto, JSON puro e cercado, booleanos, acentos e grafia das opções', async ({ a }) => {
    await a.salvar([parametro(), lista()]);
    const r = await a.enviar([
      conv('a', { p1: true, p2: 'AGUA' }), conv('b', JSON.stringify({ p1: 'NÃO', p2: 'cafe' })),
      conv('c', '```json\n{"p1":false,"p2":"ÁGUA"}\n```'), conv('d', '```\n{"p1":"SIM","p2":"CAFE"}\n```'),
      conv('e', { p1: 'nao' }),
    ], await a.chave());
    assert.equal(r.criadas, 5);
    assert.equal(r.respostasIgnoradas, 0);
    const ps = await a.respostas();
    contagens(ps.find(p => p.id === 'p1'), { sim: 2, nao: 3 });
    contagens(ps.find(p => p.id === 'p2'), { 'Água': 2, 'Café': 2 });
  });

  caso('JSON quebrado e respostas inválidas preservam a conversa e os pares válidos', async ({ a, ok }) => {
    await a.salvar([parametro(), lista(), texto(), parametro({ nome: 'Antigo', ativo: false })]);
    const entradas = ['{quebrado', { p999: 'sim', p1: true }, { p4: true, p1: true },
      { p1: 'talvez', p2: 'agua' }, { p2: 'leite', p1: true }, { p3: 123, p1: true }];
    for (const [i, respostas] of entradas.entries()) {
      const r = await a.enviar([conv('c' + i, respostas)]);
      assert.equal(r.criadas, 1);
      assert.equal(r.respostasIgnoradas, 1, 'entrada ' + i);
    }
    assert.equal((await ok('GET', a.mia + 'conversas')).total, entradas.length);
    const ps = await a.respostas();
    contagens(ps.find(p => p.id === 'p1'), { sim: 4 });
    contagens(ps.find(p => p.id === 'p2'), { 'Água': 1 });
    assert.equal(ps.find(p => p.id === 'p3').respondidas, 0);
    assert.equal(ps.find(p => p.id === 'p4')?.respondidas ?? 0, 0);
  });

  caso('reenviar sem respostas preserva, com respostas substitui inclusive por objeto vazio', async ({ a }) => {
    await a.salvar([parametro(), lista()]);
    await a.enviar([conv('a', { p1: true, p2: 'cafe' })]);
    await a.enviar([conv('a', undefined, { mensagens: 8 })]);
    let ps = await a.respostas();
    contagens(ps.find(p => p.id === 'p1'), { sim: 1 });
    contagens(ps.find(p => p.id === 'p2'), { 'Café': 1 });
    await a.enviar([conv('a', { p1: false })]);
    ps = await a.respostas();
    contagens(ps.find(p => p.id === 'p1'), { nao: 1 });
    assert.equal(ps.find(p => p.id === 'p2').respondidas, 0);
    await a.enviar([conv('a', {})]);
    assert.ok((await a.respostas()).every(p => p.respondidas === 0));
  });

  caso('agregado respeita datas, canal e desfecho isolados e combinados', async ({ a }) => {
    await a.salvar([parametro()]);
    await a.enviar([
      conv('a', { p1: true }),
      conv('b', { p1: false }, { canal: 'instagram', desfecho: 'desistiu' }),
      conv('c', { p1: false }, { inicio: '2026-12-21T15:00:00Z' }),
    ]);
    for (const [periodo, esperado] of [
      ['de=2026-12-20&ate=2026-12-21', { sim: 1, nao: 2 }],
      ['de=2026-12-21&ate=2026-12-21', { nao: 1 }],
      ['de=2026-12-20&ate=2026-12-20', { sim: 1, nao: 1 }],
      ['de=2026-12-20&ate=2026-12-21&canal=whatsapp', { sim: 1, nao: 1 }],
      ['de=2026-12-20&ate=2026-12-21&desfecho=desistiu', { nao: 1 }],
      ['de=2026-12-20&ate=2026-12-20&canal=whatsapp&desfecho=concluiu', { sim: 1 }],
    ]) contagens((await a.respostas(periodo))[0], esperado);
  });
}
