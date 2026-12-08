// CAMADA DE PERMISSÕES: o único lugar onde se decide QUEM pode fazer O QUÊ na API.
//
// Para liberar ou bloquear uma ação para uma camada, edite só a lista da ação em PERMISSOES abaixo.
// O núcleo (src/nucleo.js e src/rotas-*.js) pergunta com podeFazer(papel, 'acao') e não tem lista própria.
//
// Camadas (papéis) que existem:
//   equipe       usuário com login, só nas empresas liberadas para ele
//   gestor       usuário com login, só nas empresas liberadas para ele
//   adm          usuário com login, todas as empresas
//   cliente      chave de acesso do painel (variável CHATFLOW_TOKEN_CLIENTE), sem login individual
//   integracao   chave de integração (CHATFLOW_TOKEN_INTEGRACAO), equivale a adm
//   chat         chave `k1_…` de uma empresa: NÃO está em nenhuma lista aqui; só alcança as rotas de chat daquela empresa
//
// Regras que NÃO são lista de camadas e continuam no código do núcleo: escopo por empresa (usuário só vê as empresas
// liberadas), reautenticação de 5 minutos e a senha pedida para excluir empresa.
// Mudou a tabela? Rode `npm test` (tests/permissoes.test.js guarda a matriz esperada) e atualize docs/usuarios-e-camadas.md.

const TODOS_DO_PAINEL = ['equipe', 'gestor', 'adm', 'cliente', 'integracao'];
const DE_GESTOR_PARA_CIMA = ['gestor', 'adm', 'cliente', 'integracao'];
const SO_ADM = ['adm', 'integracao'];

export const PERMISSOES = Object.freeze({
  // Operar o painel: reservas, mesas, agente, conhecimento, ambientes.
  'painel.usar': TODOS_DO_PAINEL,
  // Histórico de alterações e desfazer (a equipe não vê).
  'historico.ver': DE_GESTOR_PARA_CIMA,
  'historico.desfazer': DE_GESTOR_PARA_CIMA,
  // Resumo das empresas excluídas.
  'historico.excluidas': ['adm', 'integracao', 'cliente'],
  // Criar empresa nova.
  'empresa.criar': ['adm', 'integracao', 'cliente'],
  // Excluir empresa (ainda exige a senha própria do usuário; token do env usa CHATFLOW_ADMIN_SENHA).
  'empresa.excluir': DE_GESTOR_PARA_CIMA,
  // Aba API: gerar, ver e revogar a chave `k1_…` de uma empresa.
  'api.gerir': SO_ADM,
  // Aba Usuários: criar usuários, trocar camada, ativar/desativar, redefinir senha.
  'usuarios.gerir': SO_ADM,
  // Pré-cadastro de membros da empresa (acesso pelo iFrame do NicoChat): convidar, mudar camada, desativar, remover.
  'membros.gerir': DE_GESTOR_PARA_CIMA,
  // Ver todas as empresas, sem precisar de liberação por empresa.
  'empresas.todas': SO_ADM,
  // Abrir Configuração (renomear empresa, módulos) sem digitar a senha de novo.
  'configuracao.sem-senha': SO_ADM,
});

export function podeFazer(papel, acao) {
  const lista = PERMISSOES[acao];
  if (!lista) throw new Error(`ação de permissão desconhecida: ${acao}`);
  return lista.includes(papel);
}
