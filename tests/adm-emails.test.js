'use strict';

// scripts/adm-emails.mjs: só endereços obviamente falsos (.invalid) e nada deles na saída.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { join } = require('node:path');
const { abrirPostgres } = require('./auxiliar/postgres.cjs');

const LISTA = ' ADM1@example.invalid , adm2@example.invalid,adm1@example.invalid,nao-e-email,,';
const script = join(__dirname, '../scripts/adm-emails.mjs');

test('adm-emails: dry-run não grava, --gravar grava, repetir não duplica, e nenhum endereço aparece na saída', async (t) => {
  const { executor } = await abrirPostgres(t);
  const { executar } = await import('../scripts/adm-emails.mjs');
  const db = await executor.db();
  const saida = [];
  const log = (l) => saida.push(l);
  const env = { CHATFLOW_ADM_EMAILS: LISTA };
  const total = async () => (await db.query('SELECT count(*)::int AS n FROM adm_emails')).rows[0].n;

  const seco = await executar({ env, executor, log });
  assert.deepEqual([seco.modo, seco.recebidos, seco.invalidos, seco.duplicados, seco.novos], ['dry-run', 4, 1, 1, 2]);
  assert.equal(await total(), 0);
  const gravado = await executar({ argv: ['--gravar'], env, executor, log });
  assert.deepEqual([gravado.modo, gravado.novos, gravado.jaExistiam], ['gravado', 2, 0]);
  assert.deepEqual((await db.query('SELECT email FROM adm_emails ORDER BY email')).rows.map((r) => r.email), ['adm1@example.invalid', 'adm2@example.invalid']);
  const outra = await executar({ argv: ['--gravar'], env, executor, log });
  assert.deepEqual([outra.novos, outra.jaExistiam], [0, 2]);
  assert.equal(await total(), 2);
  assert.ok(saida.length >= 6);
  assert.ok(!/example\.invalid|adm1|adm2|nao-e-email/i.test(saida.join('\n')), 'nenhum e-mail na saída');
  await assert.rejects(() => executar({ env: {}, executor, log }), /CHATFLOW_ADM_EMAILS não está definida/);
  await assert.rejects(() => executar({ argv: ['adm1@example.invalid'], env, executor, log }), (e) => !/example\.invalid/.test(e.message));
});

test('adm-emails: erro do banco não repassa o texto (que poderia citar o e-mail)', async () => {
  const { cadastrarAdmEmails } = await import('../scripts/adm-emails.mjs');
  const executor = { transaction: async () => { throw Object.assign(new Error('Failing row contains (adm1@example.invalid)'), { code: '23514' }); } };
  await assert.rejects(() => cadastrarAdmEmails({ executor, lista: 'adm1@example.invalid', gravar: true }), (e) => /23514/.test(e.message) && !/example\.invalid/.test(e.message));
});

test('adm-emails (linha de comando): sem URL falha sem imprimir os e-mails', () => {
  const r = spawnSync(process.execPath, [script, '--gravar'], { encoding: 'utf8', env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, CHATFLOW_ADM_EMAILS: LISTA } });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /CHATFLOW_POSTGRES_URL não está definida/);
  assert.ok(!/example\.invalid|adm1/i.test(r.stdout + r.stderr));
  const sem = spawnSync(process.execPath, [script], { encoding: 'utf8', env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot } });
  assert.equal(sem.status, 1);
  assert.match(sem.stderr, /CHATFLOW_ADM_EMAILS não está definida/);
});
