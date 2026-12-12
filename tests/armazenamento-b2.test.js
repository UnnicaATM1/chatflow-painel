'use strict';

// src/armazenamento-b2.js (TASK 003): envio ao Backblaze B2 pela API S3. Servidor S3 falso em 127.0.0.1, sem rede e sem chave real.
// A assinatura esperada é recalculada aqui com node:crypto (implementação independente da Web Crypto do módulo).
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');

const KEY_ID = '0050000000000000000000001'; // inventada
const APP_KEY = 'K005-chave-de-teste-inventada';

const hmac = (k, d) => crypto.createHmac('sha256', k).update(d).digest();
const sha = (d) => crypto.createHash('sha256').update(d).digest('hex');

function servidor(responder) {
  const recebidas = [];
  const srv = http.createServer((req, res) => {
    const partes = [];
    req.on('data', (c) => partes.push(c));
    req.on('end', () => {
      recebidas.push({ metodo: req.method, url: req.url, cab: req.headers, corpo: Buffer.concat(partes) });
      const r = responder(recebidas.length);
      res.writeHead(r);
      res.end('<Error>detalhe interno com K005-chave-de-teste-inventada</Error>');
    });
  });
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok({ srv, recebidas, porta: srv.address().port })));
}

const config = (porta, extra = {}) => ({ keyId: KEY_ID, appKey: APP_KEY, bucket: 'cardapios-teste', endpoint: `http://127.0.0.1:${porta}`, regiao: 'us-east-005', ...extra });

test('envia o arquivo com assinatura SigV4 correta e devolve o link público', async () => {
  const { srv, recebidas, porta } = await servidor(() => 200);
  try {
    const { criarArmazenamento } = await import('../src/armazenamento-b2.js');
    const agora = Date.UTC(2026, 11, 12, 15, 30, 45);
    const arm = criarArmazenamento(config(porta), { agora: () => agora });
    const bytes = new Uint8Array(Buffer.from('%PDF-1.4 conteudo do cardapio'));
    const r = await arm.enviar({ chave: 'empresa_1/20261212-abc123.pdf', bytes, mime: 'application/pdf' });
    assert.equal(r.chave, 'empresa_1/20261212-abc123.pdf');
    assert.equal(r.url, `http://127.0.0.1:${porta}/cardapios-teste/empresa_1/20261212-abc123.pdf`);
    assert.equal(recebidas.length, 1);
    const q = recebidas[0];
    assert.equal(q.metodo, 'PUT');
    assert.equal(q.url, '/cardapios-teste/empresa_1/20261212-abc123.pdf');
    assert.deepEqual(q.corpo, Buffer.from(bytes));
    assert.equal(q.cab['x-amz-date'], '20261212T153045Z');
    assert.equal(q.cab['x-amz-content-sha256'], sha(Buffer.from(bytes)));

    // recalcula a assinatura de forma independente
    const host = `127.0.0.1:${porta}`;
    const canon = ['PUT', q.url, '', `content-type:application/pdf\nhost:${host}\nx-amz-content-sha256:${sha(q.corpo)}\nx-amz-date:20261212T153045Z\n`, 'content-type;host;x-amz-content-sha256;x-amz-date', sha(q.corpo)].join('\n');
    const escopo = '20261212/us-east-005/s3/aws4_request';
    const paraAssinar = ['AWS4-HMAC-SHA256', '20261212T153045Z', escopo, sha(canon)].join('\n');
    const k = hmac(hmac(hmac(hmac('AWS4' + APP_KEY, '20261212'), 'us-east-005'), 's3'), 'aws4_request');
    const esperada = `AWS4-HMAC-SHA256 Credential=${KEY_ID}/${escopo}, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, Signature=${hmac(k, paraAssinar).toString('hex')}`;
    assert.equal(q.cab.authorization, esperada);
    assert.ok(!JSON.stringify(q.cab).includes(APP_KEY), 'a chave secreta nunca viaja');
  } finally { srv.close(); }
});

test('recusa do armazenamento vira erro 502 sem vazar chave nem corpo da resposta', async () => {
  const { srv, porta } = await servidor(() => 403);
  try {
    const { criarArmazenamento } = await import('../src/armazenamento-b2.js');
    const arm = criarArmazenamento(config(porta));
    await assert.rejects(arm.enviar({ chave: 'a/b.pdf', bytes: new Uint8Array([1, 2, 3]), mime: 'application/pdf' }), (e) => {
      assert.equal(e.codigo, 502);
      assert.match(e.message, /HTTP 403/);
      assert.ok(!e.message.includes(APP_KEY) && !e.message.includes(KEY_ID) && !e.message.includes('detalhe interno'));
      return true;
    });
  } finally { srv.close(); }
});

test('falha de rede também vira erro 502 sem detalhe', async () => {
  const { criarArmazenamento } = await import('../src/armazenamento-b2.js');
  const arm = criarArmazenamento(config(9), { fetch: async () => { throw new Error('ECONNREFUSED com ' + APP_KEY); } });
  await assert.rejects(arm.enviar({ chave: 'a/b.pdf', bytes: new Uint8Array([1]), mime: 'application/pdf' }), (e) => e.codigo === 502 && !e.message.includes(APP_KEY));
});

test('configuração incompleta ou insegura devolve null', async () => {
  const { criarArmazenamento } = await import('../src/armazenamento-b2.js');
  const ok = { keyId: KEY_ID, appKey: APP_KEY, bucket: 'cardapios-teste', endpoint: 's3.us-east-005.backblazeb2.com' };
  assert.ok(criarArmazenamento(ok));
  for (const faltando of ['keyId', 'appKey', 'bucket', 'endpoint']) assert.equal(criarArmazenamento({ ...ok, [faltando]: '' }), null, faltando);
  assert.equal(criarArmazenamento(undefined), null);
  assert.equal(criarArmazenamento({ ...ok, endpoint: 'http://s3.us-east-005.backblazeb2.com' }), null, 'http fora do loopback');
  assert.equal(criarArmazenamento({ ...ok, endpoint: 'https://exemplo.com/caminho?x=1' }), null);
  assert.equal(criarArmazenamento({ ...ok, bucket: '../x' }), null);
});

test('endereço público: padrão do Backblaze, domínio próprio e codificação da chave', async () => {
  const { criarArmazenamento } = await import('../src/armazenamento-b2.js');
  const base = { keyId: KEY_ID, appKey: APP_KEY, bucket: 'cardapios-teste', endpoint: 'https://s3.us-east-005.backblazeb2.com/' };
  assert.equal(criarArmazenamento(base).urlDe('empresa_1/a b.pdf'), 'https://cardapios-teste.s3.us-east-005.backblazeb2.com/empresa_1/a%20b.pdf');
  assert.equal(criarArmazenamento({ ...base, urlPublica: 'https://cdn.exemplo.com.br/' }).urlDe('empresa_1/x.pdf'), 'https://cdn.exemplo.com.br/empresa_1/x.pdf');
  assert.equal(criarArmazenamento({ ...base, urlPublica: 'http://inseguro.com' }).urlDe('x.pdf'), 'https://cardapios-teste.s3.us-east-005.backblazeb2.com/x.pdf', 'urlPublica só https');
});

test('chave de objeto inválida é recusada antes de qualquer envio', async () => {
  const { criarArmazenamento } = await import('../src/armazenamento-b2.js');
  let chamou = false;
  const arm = criarArmazenamento({ keyId: KEY_ID, appKey: APP_KEY, bucket: 'cardapios-teste', endpoint: 's3.us-east-005.backblazeb2.com' }, { fetch: async () => { chamou = true; return { ok: true }; } });
  for (const chave of ['', '/abs.pdf', 'a/../b.pdf']) await assert.rejects(arm.enviar({ chave, bytes: new Uint8Array([1]), mime: 'application/pdf' }), (e) => e.codigo === 400);
  assert.equal(chamou, false);
});
