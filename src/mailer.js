// Entrega de convite e redefinição de senha. Interface:
//   mailer.enviarAcesso({ para, nome, workspaceId, tipo: 'convite' | 'redefinicao', token, expiraEm })
//
// O padrão (mailerNulo) NÃO envia nada e NUNCA registra o token nem o e-mail: serve para o projeto rodar sem
// provedor de e-mail. Quando houver um provedor, é só passar outra implementação em criarContexto({ mailer }).
// Nenhuma implementação pode gravar token, senha ou e-mail em log.

export function mailerNulo() {
  return Object.freeze({ nome: 'nulo', async enviarAcesso() { /* não envia, não registra */ } });
}

// Para testes: guarda as entregas na memória do processo (nunca em arquivo ou log).
export function mailerDeTeste() {
  const entregas = [];
  return { nome: 'teste', entregas, async enviarAcesso(e) { entregas.push({ ...e }); } };
}
