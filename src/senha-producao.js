// Senha única entre os ambientes (TASK-048). Só existe no ambiente de teste: quando a senha não confere com a cópia local,
// o servidor pergunta à produção, pela mesma rota pública de login, se ela está certa. Assim nenhum hash sai de um banco
// para o outro e a troca de senha na produção vale no teste no próximo login. Nada aqui registra senha, token ou e-mail.
const PRAZO_MS = 8000;
const MARCA = 'X-ChatFlow-Teste'; // evita um ambiente perguntar a si mesmo se a URL estiver errada

// A senha só viaja por https; http vale só para a própria máquina (testes locais).
function destino(urlProducao) {
  if (!urlProducao) return null;
  const u = new URL(urlProducao);
  return u.protocol === 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname) ? u.origin : null;
}

// Devolve null fora do teste. No teste: { conferir(req, rota, corpo), estado(req, corpo) }.
export function criarSenhaProducao({ ambiente, urlProducao, buscar }) {
  const origem = ambiente === 'teste' ? destino(urlProducao) : null;
  if (!origem) return null;
  const post = (caminho, corpo, headers = {}) => buscar(origem + caminho, {
    method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(PRAZO_MS),
    headers: { 'Content-Type': 'application/json', [MARCA]: '1', ...headers }, body: JSON.stringify(corpo),
  });
  const repetido = (req) => Boolean(req.headers[MARCA.toLowerCase()]);
  return {
    // 'ok' | 'recusada' | 'limite' | 'fora'
    async conferir(req, rota, corpo) {
      if (repetido(req)) return 'recusada';
      try {
        const r = await post(rota, corpo);
        if (r.status === 429) return 'limite';
        if (r.status === 401 || r.status === 400) return 'recusada';
        if (r.status !== 200) return 'fora';
        const j = await r.json();
        // A sessão aberta na produção só serviu para conferir a senha: encerra na hora.
        if (j.token) try { await post('/logout', {}, { Authorization: 'Bearer ' + j.token }); } catch { /* vence sozinha */ }
        return String(j.usuario?.email ?? '').toLowerCase() === corpo.email ? 'ok' : 'recusada';
      } catch { return 'fora'; }
    },
    // A pessoa já tem senha neste workspace na produção?
    async temSenha(req, corpo) {
      if (repetido(req)) return false;
      try { const r = await post('/api/acesso/contexto', corpo); return r.status === 200 && (await r.json()).estado === 'ativo'; } catch { return false; }
    },
  };
}

// Resposta quando a produção não pôde decidir; null = siga com a recusa normal.
export function respostaSemDecisao(resp, estado) {
  if (estado === 'limite') return resp(429, { erro: 'muitas tentativas; tente novamente em instantes' }, { 'Retry-After': '60' });
  if (estado === 'fora') return resp(503, { erro: 'não foi possível conferir a senha com o painel oficial; tente novamente em instantes' });
  return null;
}
