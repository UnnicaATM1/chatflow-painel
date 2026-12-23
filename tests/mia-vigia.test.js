'use strict';

// MIA Vigia: cálculo do horário (puro). Rotas e banco: tests/mia-vigia-api.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const { configDe, esperaMin, horaLocal, instanteDe, planejarRodada, proximaAbertura, travada, validarVigia } = require('../src/mia-vigia');

const SP = 'America/Sao_Paulo';
const NY = 'America/New_York';
// Dezembro em São Paulo: -03:00. 2026-12-25 é sexta-feira.
const sp = (texto) => Date.parse(`${texto.replace(' ', 'T')}-03:00`);
const cfg = (extra = {}) => ({ ativo: true, inicio: '16:00', fim: '02:00', dias: [1, 2, 3, 4, 5, 6, 7], intervaloMin: 20, ...extra });
const plano = (quando, extra, guardado) => {
  const p = planejarRodada({ ...cfg(extra), ...guardado }, sp(quando), SP);
  return [p.executar, horaLocal(Date.parse(p.proximaEm), SP)];
};

test('Vigia: rodada dentro, no fim, na tolerância e fora do horário', () => {
  assert.deepEqual(plano('2026-12-25 15:59:59'), [false, '2026-12-25 16:00:00']);
  assert.deepEqual(plano('2026-12-25 16:00:00'), [true, '2026-12-25 16:20:00']);
  assert.deepEqual(plano('2026-12-25 23:50:07'), [true, '2026-12-26 00:10:07']);
  assert.deepEqual(plano('2026-12-26 01:50:00'), [true, '2026-12-26 02:00:00']); // leitura final no fim
  assert.deepEqual(plano('2026-12-26 02:00:00'), [true, '2026-12-26 16:00:00']);
  assert.deepEqual(plano('2026-12-26 02:05:00'), [true, '2026-12-26 16:00:00']);
  assert.deepEqual(plano('2026-12-26 02:05:01'), [false, '2026-12-26 16:00:00']);
  assert.deepEqual(plano('2026-12-25 20:00:00', { ativo: false }), [false, '2026-12-26 16:00:00']);
});

test('Vigia: vale o dia em que a janela abre', () => {
  assert.deepEqual(plano('2026-12-26 01:00:00', { dias: [5] }), [true, '2026-12-26 01:20:00']); // sexta inclui a madrugada de sábado
  assert.deepEqual(plano('2026-12-26 01:00:00', { dias: [6] }), [false, '2026-12-26 16:00:00']);
  assert.deepEqual(plano('2026-12-26 02:03:00', { dias: [5] }), [true, '2027-01-01 16:00:00']); // um dia só: sexta seguinte
  assert.deepEqual(plano('2026-12-28 01:00:00', { dias: [7] }), [true, '2026-12-28 01:20:00']); // domingo para segunda
  assert.equal(horaLocal(proximaAbertura(cfg({ dias: [5] }), sp('2026-12-25 16:00:00'), SP), SP), '2027-01-01 16:00:00');
});

test('Vigia: janela no mesmo dia e janela de quase 24 horas', () => {
  const dia = { inicio: '08:00', fim: '18:00' };
  assert.deepEqual(plano('2026-12-25 17:50:00', dia), [true, '2026-12-25 18:00:00']);
  assert.deepEqual(plano('2026-12-25 18:06:00', dia), [false, '2026-12-26 08:00:00']);
  const quase = { inicio: '16:00', fim: '15:58' };
  assert.deepEqual(plano('2026-12-25 15:59:00', quase), [true, '2026-12-25 16:00:00']); // tolerância da janela de ontem
  assert.deepEqual(plano('2026-12-25 16:01:00', quase), [true, '2026-12-25 16:21:00']); // a janela nova vence a tolerância
});

test('Vigia: de onde ler', () => {
  const agora = sp('2026-12-25 16:00:00');
  const ler = (lidoAte) => planejarRodada({ ...cfg(), lidoAte }, agora, SP);
  assert.equal(ler(null).desde, new Date(agora - 20 * 60000).toISOString());
  assert.equal(ler(new Date(agora - 14 * 3600000).toISOString()).desde, new Date(agora - 14 * 3600000).toISOString());
  assert.equal(ler(new Date(agora - 72 * 3600000).toISOString()).desde, new Date(agora - 24 * 3600000).toISOString());
  assert.equal(ler(null).ate, new Date(agora).toISOString());
});

test('Vigia: horário de verão', () => {
  // Nova York: 2026-03-08 pula de 02:00 para 03:00; 2026-11-01 repete de 01:00 a 02:00.
  assert.equal(new Date(instanteDe('2026-03-08', '02:30', NY)).toISOString(), '2026-03-08T07:00:00.000Z');
  assert.equal(new Date(instanteDe('2026-03-08', '16:00', NY)).toISOString(), '2026-03-08T20:00:00.000Z');
  assert.equal(new Date(instanteDe('2026-03-07', '16:00', NY)).toISOString(), '2026-03-07T21:00:00.000Z');
  assert.equal(new Date(instanteDe('2026-11-01', '01:30', NY)).toISOString(), '2026-11-01T05:30:00.000Z');
  assert.equal(new Date(instanteDe('2026-12-25', '16:00', SP)).toISOString(), '2026-12-25T19:00:00.000Z');
});

test('Vigia: trava de 60 segundos', () => {
  const agora = sp('2026-12-25 16:00:00');
  const em = (ms) => ({ proximaEm: new Date(agora + ms).toISOString() });
  assert.equal(travada(null, agora), false);
  assert.equal(travada({ proximaEm: null }, agora), false);
  assert.equal(travada(em(60000), agora), false);
  assert.equal(travada(em(60001), agora), true);
  assert.equal(travada(em(-3600000), agora), false);
  // Rodada que acabou de começar: a próxima (o fim) está a menos de 60 s, mas a vez já foi tomada.
  const comecou = (ms, proximaEm = em(30000).proximaEm) => ({ proximaEm, rodadaAte: new Date(agora - ms).toISOString() });
  assert.equal(travada(comecou(0), agora), true);
  assert.equal(travada(comecou(54000), agora), true);
  assert.equal(travada(comecou(60000), agora), false);
  assert.equal(travada(comecou(0, null), agora), false); // configuração alterada no meio
});

test('Vigia: espera em minutos inteiros, para cima', () => {
  assert.deepEqual([-5000, 0, 2000, 60000, 60001, 1200000].map((ms) => esperaMin(ms, 0)), ['1', '1', '1', '1', '2', '20']);
});

test('Vigia: validação da configuração', () => {
  assert.deepEqual(validarVigia(cfg({ dias: [7, 1] })).config, cfg({ dias: [1, 7] }));
  for (const ruim of [null, [], cfg({ ativo: 1 }), cfg({ inicio: '24:00' }), cfg({ inicio: '8:00' }), cfg({ fim: undefined }), cfg({ fim: '16:00' }),
    cfg({ dias: [] }), cfg({ dias: [1, 1] }), cfg({ dias: [0] }), cfg({ dias: ['1'] }), cfg({ intervaloMin: '20' }), cfg({ intervaloMin: 15 })]) {
    assert.ok(validarVigia(ruim).erro, JSON.stringify(ruim));
  }
  assert.equal(validarVigia(cfg({ fim: '16:00' })).erro, 'O início e o fim não podem ser iguais');
  assert.deepEqual(configDe(null), { ativo: false, inicio: '16:00', fim: '02:00', dias: [1, 2, 3, 4, 5, 6, 7], intervaloMin: 20 });
});
