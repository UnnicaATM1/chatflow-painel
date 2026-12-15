// If-None-Match em GET usa comparação fraca, inclusive em listas de ETags.
export function cachePainel(nome, etag, condicao) {
  const longo = nome.startsWith('vendor/') || nome === 'bundle.js' || nome === 'bundle.css';
  const headers = { ETag: etag, 'Cache-Control': longo ? 'public, max-age=31536000, immutable' : 'no-cache' };
  const atual = condicao?.split(',').some((valor) => {
    const tag = valor.trim();
    return tag === '*' || tag === etag || tag === 'W/' + etag;
  });
  return { headers, atual };
}
