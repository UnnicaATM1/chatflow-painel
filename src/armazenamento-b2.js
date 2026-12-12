'use strict';

// Envio de arquivos ao Backblaze B2 pela API compatível com S3 (PUT de objeto, AWS Signature V4).
// JS padrão e Web Crypto: roda no Worker e no Node 18+, sem SDK. As chaves ficam só na memória deste módulo:
// nunca vão para log, histórico, resposta da API nem mensagem de erro.

const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

async function sha256(dados) {
  return hex(await crypto.subtle.digest('SHA-256', dados));
}

async function hmac(chave, dados) {
  const k = await crypto.subtle.importKey('raw', chave, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, typeof dados === 'string' ? enc.encode(dados) : dados));
}

// RFC 3986, segmento a segmento (o S3 não codifica a barra do caminho).
const codificarChave = (chave) => chave.split('/').map((p) => encodeURIComponent(p).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())).join('/');

function erroDe(mensagem, codigo) {
  return Object.assign(new Error(mensagem), { codigo });
}

// Aceita "s3.us-east-005.backblazeb2.com", "https://s3.…" e, só para teste local, "http://127.0.0.1:porta".
function lerEndpoint(valor) {
  const bruto = String(valor || '').trim().replace(/\/+$/, '');
  if (!bruto) return null;
  const m = /^(?:(https?):\/\/)?([a-z0-9.-]+(?::\d+)?)$/i.exec(bruto);
  if (!m) return null;
  const esquema = (m[1] || 'https').toLowerCase();
  const host = m[2].toLowerCase();
  const local = /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host);
  if (esquema === 'http' && !local) return null; // http só em loopback (testes)
  return { esquema, host };
}

// config: { keyId, appKey, bucket, endpoint, urlPublica?, regiao? }. Devolve null se faltar algo obrigatório.
export function criarArmazenamento(config, { fetch: buscar = globalThis.fetch, agora = () => Date.now() } = {}) {
  const c = config || {};
  const keyId = typeof c.keyId === 'string' ? c.keyId.trim() : '';
  const appKey = typeof c.appKey === 'string' ? c.appKey.trim() : '';
  const bucket = typeof c.bucket === 'string' ? c.bucket.trim() : '';
  const ep = lerEndpoint(c.endpoint);
  if (!keyId || !appKey || !/^[A-Za-z0-9][A-Za-z0-9.-]{1,61}[A-Za-z0-9]$/.test(bucket) || !ep) return null;
  const regiao = c.regiao || (/^s3\.([a-z0-9-]+)\.backblazeb2\.com$/.exec(ep.host) || [])[1] || 'us-east-1';
  const baseLocal = ep.esquema === 'http'; // loopback: caminho /bucket/chave
  const urlPublica = typeof c.urlPublica === 'string' && /^https:\/\/[^\s]+$/.test(c.urlPublica.trim()) ? c.urlPublica.trim().replace(/\/+$/, '') : '';

  function urlDe(chave) {
    if (urlPublica) return `${urlPublica}/${codificarChave(chave)}`;
    if (baseLocal) return `${ep.esquema}://${ep.host}/${bucket}/${codificarChave(chave)}`;
    return `https://${bucket}.${ep.host}/${codificarChave(chave)}`;
  }

  // PUT de objeto no estilo caminho: https://<endpoint>/<bucket>/<chave>. O corpo vai assinado (hash do conteúdo).
  async function enviar({ chave, bytes, mime }) {
    if (typeof chave !== 'string' || !chave || chave.startsWith('/') || chave.includes('..')) throw erroDe('chave do arquivo inválida', 400);
    const corpo = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const data = new Date(agora()).toISOString().replace(/[:-]|\.\d{3}/g, ''); // AAAAMMDDTHHMMSSZ
    const dia = data.slice(0, 8);
    const caminho = `/${bucket}/${codificarChave(chave)}`;
    const hashCorpo = await sha256(corpo);
    const cabecalhos = { 'content-type': mime, host: ep.host, 'x-amz-content-sha256': hashCorpo, 'x-amz-date': data };
    const nomes = Object.keys(cabecalhos).sort();
    const canonicos = nomes.map((n) => `${n}:${String(cabecalhos[n]).trim()}\n`).join('');
    const assinados = nomes.join(';');
    const requisicao = ['PUT', caminho, '', canonicos, assinados, hashCorpo].join('\n');
    const escopo = `${dia}/${regiao}/s3/aws4_request`;
    const paraAssinar = ['AWS4-HMAC-SHA256', data, escopo, await sha256(enc.encode(requisicao))].join('\n');
    let k = await hmac(enc.encode('AWS4' + appKey), dia);
    k = await hmac(k, regiao);
    k = await hmac(k, 's3');
    k = await hmac(k, 'aws4_request');
    const assinatura = hex(await hmac(k, paraAssinar));
    const autorizacao = `AWS4-HMAC-SHA256 Credential=${keyId}/${escopo}, SignedHeaders=${assinados}, Signature=${assinatura}`;

    let r;
    try {
      r = await buscar(`${ep.esquema}://${ep.host}${caminho}`, {
        method: 'PUT',
        headers: { 'Content-Type': mime, 'x-amz-content-sha256': hashCorpo, 'x-amz-date': data, Authorization: autorizacao },
        body: corpo,
      });
    } catch {
      throw erroDe('não consegui falar com o armazenamento de arquivos', 502);
    }
    if (!r.ok) throw erroDe(`o armazenamento recusou o envio (HTTP ${r.status})`, 502); // sem corpo da resposta, sem credenciais
    return { chave, url: urlDe(chave) };
  }

  return { enviar, urlDe, bucket };
}

// Lê as variáveis CHATFLOW_B2_* (segredos do Worker ou do ambiente do servidor). Sem as quatro obrigatórias, devolve null.
export function armazenamentoDeEnv(env, deps) {
  const e = env || {};
  return criarArmazenamento({
    keyId: e.CHATFLOW_B2_KEY_ID,
    appKey: e.CHATFLOW_B2_APP_KEY,
    bucket: e.CHATFLOW_B2_BUCKET,
    endpoint: e.CHATFLOW_B2_ENDPOINT,
    urlPublica: e.CHATFLOW_B2_URL_PUBLICA,
  }, deps);
}
