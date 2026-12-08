// Versão em que o painel está: número (package.json), commit curto, data do commit e última migração do banco.
// Só Node (usa git e o sistema de arquivos). O build do Worker grava o resultado no pacote (scripts/build-worker.mjs)
// e o servidor Node calcula ao iniciar. O commit vem de WORKERS_CI_COMMIT_SHA (build da Cloudflare), com
// `git rev-parse --short HEAD` como alternativa local. Sem nenhum dos dois vale 'desconhecido', nunca um valor inventado.
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const DESCONHECIDO = 'desconhecido';

function git(raiz, args) {
  try {
    return execFileSync('git', args, { cwd: raiz, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).trim() || null;
  } catch { return null; }
}

export function calcularVersao(raiz, env = process.env) {
  let versao = DESCONHECIDO;
  try { versao = String(JSON.parse(readFileSync(join(raiz, 'package.json'), 'utf8')).version || DESCONHECIDO); } catch { /* sem package.json */ }
  const doAmbiente = String(env.WORKERS_CI_COMMIT_SHA || '').trim();
  // Só vale o git da própria pasta do projeto: um repositório de uma pasta acima não diz nada sobre esta versão.
  const topo = doAmbiente ? null : git(raiz, ['rev-parse', '--show-toplevel']);
  const proprio = topo && resolve(topo).toLowerCase() === resolve(raiz).toLowerCase();
  const completo = /^[0-9a-f]{7,40}$/i.test(doAmbiente) ? doAmbiente : (proprio ? git(raiz, ['rev-parse', 'HEAD']) : null);
  const commit = completo && /^[0-9a-f]{7,40}$/i.test(completo) ? completo.slice(0, 7).toLowerCase() : DESCONHECIDO;
  const dataCommit = commit === DESCONHECIDO ? DESCONHECIDO : (git(raiz, ['show', '-s', '--format=%cI', commit]) || DESCONHECIDO);
  let migracao = DESCONHECIDO;
  try {
    const numeros = readdirSync(join(raiz, 'src', 'd1', 'migrations')).map((n) => /^(\d{4})_.*\.sql$/.exec(n)?.[1]).filter(Boolean).sort();
    if (numeros.length) migracao = numeros.at(-1);
  } catch { /* sem migrações */ }
  return { versao, commit, dataCommit, migracao };
}
