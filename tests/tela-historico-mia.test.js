'use strict';

// Histórico: as mudanças da MIA aparecem em frases, completas (TASK-042). Roda o web/mia.js real com um navegador mínimo.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

const ler = (n) => readFileSync(join(__dirname, '..', 'web', n), 'utf8');
const janela = { React: { createElement() {} }, ChatFlow: {} };
vm.runInNewContext(ler('mia.js'), { window: janela, document: {} });
const linhas = (acao, antes, depois) => JSON.parse(JSON.stringify(janela.ChatFlowMia.mudancas({ entidade: 'mia', acao, antes, depois })));
const p = (id, nome, extra = {}) => ({ id, nome, pergunta: `Falou de ${nome}?`, tipo: 'sim_nao', opcoes: [], ativo: true, ...extra });

test('Vigia: mostra só o que mudou, antes e depois', () => {
  const antes = { ativo: false, inicio: '16:00', fim: '02:00', dias: [1, 2, 3, 4, 5, 6, 7], intervaloMin: 20 };
  assert.deepEqual(linhas('mia_vigia_alterado', antes, { ativo: true, inicio: '11:00', fim: '23:00', dias: [5, 6], intervaloMin: 30 }), [
    'Leitura automática: desligada → ligada',
    'Horário: 16:00 às 02:00 do dia seguinte → 11:00 às 23:00',
    'Dias: todos os dias → Sex, Sáb',
    'Ler a cada: 20 minutos → 30 minutos',
  ]);
  assert.deepEqual(linhas('mia_vigia_alterado', antes, { ...antes, ativo: true }), ['Leitura automática: desligada → ligada']);
});

test('MIA ligada e desligada: situação e prazo em frases', () => {
  const a = (ativo, retencaoDias) => ({ ativo, retencaoDias });
  assert.deepEqual(linhas('mia_ligada', a(false, 180), a(true, 180)), ['MIA: desligada → ligada']);
  assert.deepEqual(linhas('mia_desligada', a(true, 180), a(false, 180)), ['MIA: ligada → desligada']);
  assert.deepEqual(linhas('mia_ligada', a(true, 180), a(true, 90)), ['Guardar conversas por: 180 dias → 90 dias']);
  assert.deepEqual(linhas('mia_ligada', a(true, 90), a(true, 90)), ['Salvo sem mudança.']);
});

test('perguntas: incluídas, removidas e mudadas', () => {
  const antes = { parametros: [p('p1', 'Área externa'), p('p2', 'Música')] };
  const depois = { parametros: [p('p1', 'Varanda', { pergunta: 'Pediu varanda?', ativo: false }), p('p3', 'Ocasião', { tipo: 'opcoes', opcoes: ['Aniversário', 'Família'] })] };
  assert.deepEqual(linhas('mia_parametros_alterados', antes, depois), [
    'Incluída: “Ocasião” · Falou de Ocasião? · Lista de opções: Aniversário, Família',
    'Removida: “Música” · Falou de Música? · Sim ou não',
    'Mudada “Varanda”, nome: “Área externa” → “Varanda”',
    'Mudada “Varanda”, pergunta: “Falou de Área externa?” → “Pediu varanda?”',
    'Mudada “Varanda”, situação: ligada → desligada',
  ]);
  const o = (opcoes) => ({ parametros: [p('p1', 'Mesa', { tipo: 'opcoes', opcoes })] });
  assert.deepEqual(linhas('mia_parametros_alterados', o(['Salão', 'Bar']), o(['Salão', 'Deck'])), ['Mudada “Mesa”, opções: Salão, Bar → Salão, Deck']);
  assert.deepEqual(linhas('mia_parametros_alterados', { parametros: [p('p1', 'Mesa')] }, { parametros: [p('p1', 'Mesa', { tipo: 'texto' })] }), ['Mudada “Mesa”, resposta: Sim ou não → Texto curto']);
});

test('perguntas: a troca de ordem aparece, e incluir no meio não conta como troca', () => {
  const [a, b, c] = [p('p1', 'A'), p('p2', 'B'), p('p3', 'C')];
  assert.deepEqual(linhas('mia_parametros_alterados', { parametros: [a, b] }, { parametros: [b, a] }), ['Nova ordem: B, A']);
  assert.equal(linhas('mia_parametros_alterados', { parametros: [a, b] }, { parametros: [a, c, b] }).length, 1);
});

test('nada é cortado: 10 perguntas com textos no tamanho máximo', () => {
  const dez = Array.from({ length: 10 }, (_, i) => p(`p${i + 1}`, `Item ${i}`.padEnd(40, 'n'), { pergunta: `${i}`.padEnd(300, 'x') }));
  const r = linhas('mia_parametros_alterados', { parametros: [] }, { parametros: dez });
  assert.equal(r.length, 10);
  r.forEach((l, i) => assert.ok(l.includes(dez[i].pergunta) && l.includes(dez[i].nome) && !l.includes('…')));
});

test('outros eventos seguem como antes, e a base de conhecimento não fala de API', () => {
  assert.equal(janela.ChatFlowMia.mudancas({ entidade: 'mia', acao: 'acao_criada', depois: {} }), null);
  assert.match(ler('app.js'), /opcao\('conhecimento', 'Base de conhecimento', '(?:(?!API)[^'])*'\)/);
});
