// Bucket de anexos em pasta local (adaptador Node), com a mesma forma do R2: put, get, delete.
// Serve a um único servidor com disco persistente. Para vários servidores, injete um bucket de armazenamento
// compartilhado (por exemplo o Storage do Supabase) em criarRepositorioPostgres.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export function criarBucketArquivos(pasta) {
  const raiz = resolve(pasta);
  mkdirSync(raiz, { recursive: true, mode: 0o700 });
  const caminho = (chave) => {
    const nome = chave.split('/').at(-1);
    if (!/^[a-f0-9-]{36}$/.test(nome)) throw new Error('chave de arquivo inválida');
    return join(raiz, nome);
  };
  return {
    async put(chave, bytes) { writeFileSync(caminho(chave), bytes, { flag: 'wx', mode: 0o600, flush: true }); },
    async get(chave) {
      let bytes;
      try { bytes = readFileSync(caminho(chave)); } catch (erro) { if (erro.code === 'ENOENT') return null; throw erro; }
      return { arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) };
    },
    async delete(chave) { rmSync(caminho(chave), { force: true }); },
  };
}
