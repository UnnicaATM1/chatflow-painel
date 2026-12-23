'use strict';

// Os prazos que a tela de acesso mostra (1 hora e 72 horas) precisam bater com os do servidor (TASK-031, item 5).
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { REDEFINICAO_MS, CONVITE_MS } = require('../src/rotas-acesso');

test('prazos do código de acesso: a tela mostra o mesmo que o servidor aplica', () => {
  assert.equal(REDEFINICAO_MS, 60 * 60 * 1000, 'redefinição: 1 hora');
  assert.equal(CONVITE_MS, 72 * 60 * 60 * 1000, 'convite: 72 horas');
  const tela = readFileSync(join(__dirname, '..', 'web', 'app.js'), 'utf8');
  assert.match(tela, /redefinição de senha vale 1 hora/);
  assert.match(tela, /convite novo vale 72 horas/);
  assert.doesNotMatch(tela, /o link para criar uma senha foi enviado/, 'o painel não envia e-mail');
});
