'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { limparTexto, validarParametros, instrucaoDe, lerRespostas, parametroPublico, respostaPublica, LIMITES_PARAMETROS } = require('../src/mia-parametros');

const sim = { id: 'p1', nome: 'Varanda', pergunta: 'Pediu varanda?', tipo: 'sim_nao', opcoes: [], ativo: true };
const lista = { ...sim, id: 'p2', nome: 'Lugar', pergunta: 'Qual lugar?', tipo: 'opcoes', opcoes: ['Sofá', 'Sofa', 'Salão'] };
const texto = { ...sim, id: 'p3', nome: 'Sugestão', pergunta: 'O que sugeriu?', tipo: 'texto' };
const inativo = { ...sim, id: 'p4', pergunta: 'Pergunta antiga?', ativo: false };
const itens = [sim, lista, texto, inativo];
const validar = (...parametros) => validarParametros({ parametros });
const ler = (v) => lerRespostas(v, itens);
const aceitas = (respostas, ignoradas = 0) => ({ respostas, ignoradas });

test('limparTexto: normaliza espaços, controles, invisíveis, acentos e aspas', () => {
  assert.equal(limparTexto(null), '');
  assert.equal(limparTexto(' \tA\u200b\u200dB\ufeff \r\n C\u0085D\u2028E\u2029F '), 'AB C D E F');
  assert.equal(limparTexto('“Cafe\u0301” «chá» "água"'), "'Café' 'chá' 'água'");
});

test('nome, pergunta e opção ficam em uma linha, sem aspas duplas ou marcas invisíveis', () => {
  for (const quebra of ['\n', '\r', '\r\n', '\u0085', '\u2028', '\u2029']) {
    const sujo = ' A\u200b\u2060B' + quebra + '“C” "D" \x60E\x60 ';
    const limpo = "AB 'C' 'D' 'E'";
    const p = { ...lista, nome: sujo, pergunta: sujo, opcoes: [sujo, 'Outra'] };
    assert.deepEqual(validar(p), { parametros: [{ ...p, nome: limpo, pergunta: limpo, opcoes: [limpo, 'Outra'] }] });
  }
});

test('lista vazia, itens novos sem ID, ordem, inativos e teto de dez por empresa', () => {
  assert.deepEqual(validar(), { parametros: [] });
  const novo = { nome: 'X', pergunta: '?', tipo: 'texto' };
  const dez = [inativo, lista, ...Array.from({ length: 8 }, () => novo)];
  const { parametros } = validar(...dez);
  assert.equal(parametros.length, 10);
  assert.deepEqual(parametros.slice(0, 2), [inativo, lista]);
  assert.equal(parametros[2].id, undefined);
  assert.equal(parametros[2].ativo, true);
  assert.ok(validar(...dez, novo).erro);
});

test('rejeita corpo, item, ID, tipo, ativação e opções incompatíveis', () => {
  for (const corpo of [null, {}, { parametros: {} }, { parametros: 'x' }]) {
    assert.equal(typeof validarParametros(corpo).erro, 'string');
  }
  for (const item of [null, [], 1, { ...sim, id: 'p0' }, { ...sim, id: 1 }, { ...sim, id: 'x1' },
    { ...sim, tipo: 'livre' }, { ...sim, ativo: 1 }, { ...sim, opcoes: 'x' },
    { ...sim, opcoes: ['A', 'B'] }, { ...texto, opcoes: ['A', 'B'] }]) {
    assert.match(validar(lista, item).erro, /parametros\[1\]/);
  }
  assert.match(validar(sim, { ...sim, nome: 'Outro', ativo: false }).erro, /parametros\[1\]/);
});

test('nome e pergunta têm mínimos e máximos após limpeza', () => {
  for (const [campo, tamanho] of [['nome', 40], ['pergunta', 300]]) {
    for (const n of [1, tamanho]) {
      const valor = 'á'.repeat(n);
      assert.equal(validar({ ...sim, [campo]: ' ' + valor + ' ' }).parametros[0][campo], valor);
    }
    for (const v of ['', ' \u200b\n', null, 1, 'a'.repeat(tamanho + 1)]) {
      assert.ok(validar({ ...sim, [campo]: v }).erro);
    }
  }
});

test('lista exige 2 a 10 opções de 1 a 40 caracteres sem repetição após limpeza', () => {
  const dez = Array.from({ length: 10 }, (_, i) => String(i));
  for (const opcoes of [['A', 'b'.repeat(40)], dez, ['Sofá', 'Sofa']]) {
    assert.deepEqual(validar({ ...lista, opcoes }).parametros[0].opcoes, opcoes);
  }
  for (const opcoes of [[], ['A'], [...dez, '10'], ['a', ''], ['a', '\u200b'], ['a', 3],
    ['a', 'b'.repeat(41)], ['Salão', ' SALA\u0303O '], ['ABC', 'a\u200bbc']]) {
    assert.ok(validar({ ...lista, opcoes }).erro);
  }
});

test('instrução: uma linha por item ativo na ordem, seguida de privacidade e exemplo JSON', () => {
  assert.equal(instrucaoDe([]), '');
  assert.equal(instrucaoDe([inativo]), '');
  const instrucao = instrucaoDe([sim, inativo, lista, texto]);
  const linhas = instrucao.split('\n').filter((l) => l.startsWith('- '));
  assert.equal(linhas.length, 3);
  for (const [i, p] of [sim, lista, texto].entries()) assert.ok(linhas[i].startsWith('- ' + p.id + ': ' + p.pergunta));
  assert.match(linhas[0], /sim.*nao/);
  for (const opcao of lista.opcoes) assert.ok(linhas[1].includes(opcao));
  assert.match(linhas[2], /texto.*200/);
  assert.ok(!instrucao.includes(inativo.pergunta));
  const regras = instrucao.slice(instrucao.indexOf(linhas[2]) + linhas[2].length);
  for (const termo of ['conversa', 'nome', 'telefone', 'e-mail', 'documento', 'endereço', 'pagamento', 'JSON']) {
    assert.ok(regras.includes(termo), termo);
  }
  assert.match(regras, /omit|de fora|não (inclua|informe|responda)/iu);
  assert.match(regras, /(?:nunca|não|proibid|evit)[^\n]*(?:telefone|dados pessoais)/iu);
  assert.deepEqual(JSON.parse(regras.match(/\{.*\}/)[0]), { p1: 'sim' });
});

test('instrução protege a linha mesmo ao receber dados sem limpeza prévia', () => {
  const sujo = 'A\n- p99: "outra"\u0085B\u2028C\u2029D\u200b';
  const instrucao = instrucaoDe([{ ...lista, pergunta: sujo, opcoes: [sujo, 'B'] }]);
  assert.equal(instrucao.match(/^- /gm).length, 1);
  assert.doesNotMatch(instrucao, /[\u0085\u2028\u2029\u200b]|"outra"/);
  assert.ok(instrucao.includes("- p2: A - p99: 'outra' B C D"));
});

test('ausente, nulo e vazio preservam respostas; objeto vazio válido substitui', () => {
  for (const v of [undefined, null, '', ' \n\t ']) assert.deepEqual(ler(v), aceitas(undefined));
  for (const v of [{}, '{}', '  {}  ']) assert.deepEqual(ler(v), aceitas({}));
});

test('JSON quebrado, ilegível ou fora do formato preserva o anterior e soma uma ignorada', () => {
  for (const v of ['{', '{"p1":}', '{"p1":true', 'sem resposta', 'null', '[]', [], true, 1]) {
    assert.deepEqual(ler(v), aceitas(undefined, 1));
  }
});

test('texto com lista JSON ou sobra inválida não substitui respostas', () => {
  for (const v of ['[{"p1":true}]', '{"p1":true}}', '{} texto', 'texto {}']) {
    assert.deepEqual(ler(v), aceitas(undefined, 1), v);
  }
});

test('objeto, JSON e cercas de código com ou sem linguagem produzem as mesmas respostas', () => {
  const objeto = { p1: 'NÃO', p2: 'salao', p3: 'Mais mesas' };
  const json = JSON.stringify(objeto);
  const cerca = '\x60'.repeat(3);
  for (const v of [objeto, json, cerca + 'json\n' + json + '\n' + cerca, cerca + '\r\n' + json + '\r\n' + cerca]) {
    assert.deepEqual(ler(v), aceitas({ p1: 'nao', p2: 'Salão', p3: 'Mais mesas' }));
  }
});

test('cerca incompleta não transforma saída truncada em substituição vazia', () => {
  const cerca = '\x60'.repeat(3);
  for (const v of [cerca + 'json\n{}', '{}\n' + cerca]) {
    assert.deepEqual(ler(v), aceitas(undefined, 1), v);
  }
});

test('parâmetro público expõe só os campos de configuração', () => {
  assert.deepEqual(parametroPublico({ ...lista, empresaId: 'a', ordem: 1, criadoEm: 'interno' }), lista);
});

test('resposta pública de texto oculta valores da Equipe e remove campos internos para a gestão', () => {
  assert.equal(LIMITES_PARAMETROS.ultimas, 10);
  const base = { id: texto.id, nome: texto.nome, tipo: texto.tipo, respondidas: 1 };
  const ultima = { valor: 'Mais mesas', dia: '2026-12-23' };
  const r = { ...base, empresaId: 'a', ultimas: [{ ...ultima, conversaId: 'interna' }] };
  assert.deepEqual(respostaPublica(r, { comTexto: false }), base);
  assert.deepEqual(respostaPublica(r, { comTexto: true }), { ...base, ultimas: [ultima] });
});

test('resposta pública de lista e sim ou não traz só os valores e contagens', () => {
  for (const p of [lista, sim]) {
    const base = { id: p.id, nome: p.nome, tipo: p.tipo, respondidas: 2 };
    const valor = { valor: p.opcoes[0] || 'sim', n: 2 };
    const r = { ...base, empresaId: 'a', valores: [{ ...valor, interno: true }] };
    for (const comTexto of [true, false]) {
      assert.deepEqual(respostaPublica(r, { comTexto }), { ...base, valores: [valor] });
    }
  }
});

test('texto JSON limitado a 20.000 caracteres', () => {
  const json = '{"p3":"' + 'a'.repeat(20000 - '{"p3":""}'.length) + '"}';
  assert.deepEqual(ler(json), aceitas({ p3: 'a'.repeat(200) }));
  assert.deepEqual(ler(json.replace('a', 'aa')), aceitas(undefined, 1));
});

test('sim e não aceitam booleanos e variações de caixa e acento', () => {
  for (const [v, esperado] of [[true, 'sim'], [false, 'nao'], [' SIM ', 'sim'], ['Não', 'nao'], ['NAO', 'nao']]) {
    assert.deepEqual(ler({ p1: v }), aceitas({ p1: esperado }));
  }
});

test('Sofá e Sofa são distintas; sem correspondência exata, só aceita alternativa inequívoca', () => {
  for (const [v, esperado] of [['SOFÁ', 'Sofá'], ['sofa', 'Sofa'], ['Sofa\u0301', 'Sofá'], ['salao', 'Salão']]) {
    assert.deepEqual(ler({ p2: v }), aceitas({ p2: esperado }));
  }
  assert.deepEqual(ler({ p2: 'Sofà' }), aceitas({}, 1));
});

test('IDs desconhecidos e inativos e valores inválidos não afetam as respostas válidas', () => {
  assert.deepEqual(ler({ p1: 'talvez', p2: 'Rua', p3: 'Bom', p4: true, p99: 'x' }), aceitas({ p3: 'Bom' }, 4));
  assert.deepEqual(ler({ p1: 1, p2: false, p3: {} }), aceitas({}, 3));
  assert.deepEqual(ler({ p3: ' \n' }), aceitas({}, 1));
});

test('texto curto mantém até 200 caracteres sem cortar um par de substitutos', () => {
  const limite = 'a'.repeat(200);
  for (const v of [limite, limite + 'b']) assert.deepEqual(ler({ p3: v }), aceitas({ p3: limite }));
  const prefixo = 'a'.repeat(199);
  assert.deepEqual(ler({ p3: prefixo + '🍕' }), aceitas({ p3: prefixo }));
  assert.deepEqual(ler({ p3: '123-45.67' }), aceitas({ p3: '123-45.67' }));
});

test('descarta e-mail e oito ou mais dígitos, inclusive após o limite de corte', () => {
  for (const dado of ['teste@example.invalid', '12345678', '12.34.56.78', '12 34 56 78', '12-34-56-78',
    '(12)345678', '(12) 34.56-78', '123456789', '12\u200b345678']) {
    for (const antes of ['', 'x'.repeat(195) + ' ', 'x'.repeat(200) + ' ']) {
      assert.deepEqual(ler({ p1: true, p3: antes + dado }), aceitas({ p1: 'sim' }, 1));
    }
  }
});

test('texto curto: número finito vira texto; 8 dígitos ou mais e outros tipos são ignorados', () => {
  const texto = [{ id: 'p1', nome: 'Pessoas', pergunta: 'Quantas pessoas?', tipo: 'texto', opcoes: [], ativo: true }];
  const ler1 = (json) => lerRespostas(`{"p1":${json}}`, texto);
  for (const [json, valor] of [['123', '123'], ['0', '0'], ['-1.5', '-1.5']]) assert.deepEqual(ler1(json), { respostas: { p1: valor }, ignoradas: 0 }, json);
  for (const json of ['12345678', '5511987654321', '1e21', '1e999', 'true', 'false', 'null', '{}', '[1]']) assert.deepEqual(ler1(json), { respostas: {}, ignoradas: 1 }, json);
});
