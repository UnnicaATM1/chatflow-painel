# Desempenho do painel no navegador

TASK-017 · Parte A | Comparação das TASK-015 e TASK-016

## Preparação

Use uma instância local isolada com dados fictícios já preparados. Para validar a incorporação, use o iFrame do NicoChat em ambiente autorizado de teste. Se só puder abrir a URL diretamente, marque o iFrame como **não verificado**. Não use produção. Autentique apenas na instância local ou use sessão de teste já aberta para as leituras. Nas seções 1 a 6 não altere cadastros, reservas ou permissões.

Compare três versões identificadas por commit ou build, na mesma infraestrutura e com a mesma base.

- V0 antes da TASK-015 e da TASK-016.
- V1 com a TASK-015 isolada.
- V2 com ambas. Se faltar V1, reporte apenas o efeito conjunto.

Fixe navegador e versão, janela, fuso, data de referência, limite de rede e CPU. Use um gestor ativo com acesso às empresas A e B do mesmo workspace, com nomes distintos e módulos de reservas e conhecimento ligados. C fica fora da permissão. Anote previamente os totais e marcadores fictícios esperados por empresa, incluindo uma mesa ocupada em D às H, a mesma mesa livre em H2, uma reserva em D, um dia vazio D2, a última linha de uma tabela longa e um evento histórico. Use dias e horários idênticos nas três versões.

## Como medir cada ação

1. Abra DevTools em Network e Performance antes de navegar. Ative Preserve log e mantenha Disable cache desmarcado. Na rodada fria use perfil limpo. Na quente reabra o mesmo painel no mesmo perfil, sem recarga forçada. Repita o par cinco vezes por versão na ordem abaixo. Classifique retornos às abas separadamente da primeira abertura. Se a sessão persistir, marque o login pulado como N/A.
2. Para cada ação, marque t0 na navegação do documento do painel ou no clique ou alteração do filtro. Marque t1 no primeiro quadro com o resultado esperado da empresa e filtro atuais. Use a gravação com capturas de tela locais de dados fictícios. Não inclua digitação, espera humana ou tempo da página hospedeira. Registre t1 − t0 em ms. Nos documentos, anote também DOMContentLoaded e load relativos ao início da navegação.
3. Espere terminar as requisições da ação e mais 500 ms sem novas chamadas do painel antes da próxima ação. Não some essa espera ao tempo visual. Aos 30 s registre falha, sem descartar a amostra. Isole o frame do painel, incluindo seus recursos externos e excluindo o NicoChat. Conte todas as entradas iniciadas na janela, separando API, arquivos, OPTIONS, falhas e duplicatas por método e URL normalizada. Registre a duração de cada API.
4. Para cada tela anote bytes transferidos e tamanho descompactado em bytes, totais e por arquivo JS, CSS, imagem, fonte e resposta JSON. Registre status, Cache-Control, ETag e origem da resposta (rede, memória, disco, service worker ou revalidação 304). Separe cache do navegador de cache da CDN, quando sinalizado. Marque dados indisponíveis como N/D. Zero bytes isoladamente não comprova cache.
5. Não salve tokens, e-mails, senhas, URLs completas, cabeçalhos de autenticação, corpos ou HAR bruto no relatório. Substitua identificadores por A/B e use apenas os nomes dos parâmetros.

## 1. Login e iFrame por workspace

1. Em perfil limpo abra `/app/` local e autentique com e-mail e senha de teste. Verifique `POST /login` e a lista de empresas. Registre esta variante separadamente.
2. Em outro perfil abra o painel incorporado em `/app/?workspace_id=<workspace>&user_email=<email-codificado>`, sem token de convite. Confira `POST /api/acesso/contexto`, e-mail bloqueado e formulário de entrada.
3. Localmente mantenha o nome original, informe a senha e clique em Entrar. Confira `POST /api/acesso/entrar` e `GET /empresas`. Em teste remoto com sessão pronta, pule o envio do formulário.

**Esperado.** O painel abre dentro do frame sem bloqueio e mostra a primeira empresa autorizada com conteúdo. A lista do login direto segue as permissões próprias dessa conta.

**Medir.** Navegação até formulário e clique até primeiro conteúdo em intervalos separados. Conte chamadas de contexto, autenticação e empresas, bytes e cache do documento e arquivos iniciais.

## 2. Seletor de empresas

1. No iFrame confira que o seletor contém A e B e omite C. Abra Workspace em A.
2. Clique em B e aguarde o título `Workspace · B` e os dados próprios de B. Volte a A e confira os marcadores de A.

**Esperado.** Título e conteúdo correspondem à seleção. Dados da empresa anterior não permanecem sob o novo título.

**Medir.** Tempo de cada troca, chamadas por empresa, bytes recebidos, repetição de arquivos estáticos e uso de cache em A → B → A.

## 3. Mapa de mesas

1. Em A abra Mapa de mesas e aguarde o salão e as mesas.
2. Preencha Data com D e Horário com H, esperando cada atualização. Confira a mesa ocupada. Troque somente o horário para H2.

**Esperado.** A mesma mesa passa a livre. A consulta de referência é `GET /empresas/A/mapa?data=D&horario=H2`.

**Medir.** Tempo até o primeiro mapa e até a mudança de estado, quantidade de consultas por filtro, bytes e cache do mapa e das chamadas auxiliares.

## 4. Conhecimento

1. Abra Conhecimento em A e confira a lista de `GET /empresas/A/conhecimento`.
2. Localize a tabela longa, role até a última linha e confira o marcador. Saia para Mapa de mesas e volte a Conhecimento.

**Esperado.** A contagem confere e a tabela está completa. Nenhum anexo precisa ser aberto.

**Medir.** Tempo até a lista e até a última linha existir no DOM, sem incluir rolagem manual. Compare chamadas, bytes do JSON, arquivos adicionais e cache na volta.

## 5. Reservas

1. Clique na aba Workspace e aguarde o título Reservas. Selecione D no campo Data e confira a reserva conhecida.
2. Selecione D2 e aguarde “Nenhuma reserva em”. Volte a D.

**Esperado.** A lista acompanha a data de `GET /empresas/A/reservas?data=D`. O dia vazio não conserva registros anteriores.

**Medir.** Tempo até lista e estado vazio, requisições por data, bytes e cache ao repetir D.

## 6. Histórico

1. Com perfil gestor abra Histórico. Aguarde “Histórico de modificações” e localize o evento de A. Não clique em Desfazer.
2. Troque para B e confira o evento de B. Se houver sessão de equipe preparada, confirme nela que a aba não aparece.

**Esperado.** A lista pertence à empresa selecionada. A ausência da aba para equipe é esperada.

**Medir.** Tempo até o evento, contagem, bytes e cache de `GET /empresas/A/historico` e, separadamente, de `GET /historico/excluidas`. Registre erros de permissão mesmo quando a interface os ocultar.

## Regressão funcional em base local descartável

Execute os cenários abaixo após a rodada de leitura, em uma cópia local nova por repetição. Nunca execute as mutações em staging ou produção. Use uma data futura F, horário T, duas pessoas e mesa livre M com capacidade suficiente. Restaure a cópia após cada sequência 7–10. Aplique a mesma coleta de duração, chamadas, bytes e cache dos passos anteriores. Em builds sem a funcionalidade marque N/A e identifique a versão.

## 7. Criar reserva em Workspace

1. Em Workspace, na área + Nova reserva, preencha F, T, duas pessoas e o nome fictício Teste A. Clique em Ver disponibilidade.
2. Confira M entre as mesas livres. Clique uma vez no botão de M com o texto “reservar”. Esse clique efetiva a reserva. Anote o identificador local da reserva.

**Esperado.** Confirmação com M e exatamente uma reserva confirmada para Teste A em F. Reabra a data e confira que persiste.

**Medir.** Tempo da disponibilidade e da confirmação separadamente, um POST de criação e quantidade de consultas de atualização.

## 8. Cancelar reserva

1. Abra o detalhe da reserva de Teste A em M no Mapa de mesas, em F e T. Clique em Cancelar reserva e depois Voltar. Confira que continua ocupada.
2. Repita e clique em Confirmar cancelamento. Volte ao Workspace, confira o estado da reserva e consulte novamente a disponibilidade.

**Esperado.** Voltar não altera a reserva. A confirmação cancela somente a reserva criada, libera M e registra o evento no Histórico. Não use exclusão definitiva.

**Medir.** Zero DELETE ao voltar e um ao confirmar. Cronometre até o mapa atualizado e conte recargas.

## 9. Criar reserva pelo mapa

1. Em Mapa de mesas clique em + Nova reserva. Defina F e T, duas pessoas e Teste B. Confira Confirmar reserva desabilitado antes de escolher mesa.
2. Selecione M livre, confira a seleção e clique em Confirmar reserva. Reabra o mapa em F e T.

**Esperado.** M aparece ocupada com os dados de Teste B e uma única reserva ativa no Workspace.

**Medir.** Tempo de seleção e de confirmação até a ocupação, POST único e consultas de atualização.

## 10. Próximas reservas

1. Reabra Mapa de mesas em horário diferente. Confira a lista recolhida. Clique em Ver próximas reservas e valide aria-expanded=true.
2. Escolha a reserva de Teste B por data, hora e mesa. Confira os filtros e M. Se necessário, reabra a lista e clique em Esconder próximas reservas.

**Esperado.** O atalho abre F e T com M ocupada. O recolhimento devolve aria-expanded=false. A reserva cancelada de Teste A não aparece.

**Medir.** Tempo de expansão e de navegação até o mapa correto, chamadas adicionais e total exibido.

## 11. Tema escuro

1. Com tema claro clique em Mudar para o tema escuro. Confira fundo, textos, campos, foco, estados das mesas e destaques das buscas.
2. Troque de aba e recarregue o painel no mesmo perfil. Confira o tema e clique em Mudar para o tema claro.

**Esperado.** A escolha persiste no navegador, o botão alterna entre lua e sol e os estados continuam distinguíveis. Compare capturas locais com os mesmos dados e dimensões.

**Medir.** Tempo até a repintura, bytes extras e chamadas de rede ao alternar. Meça a recarga separadamente.

## 12. Lupa de Agentes

1. Em Agentes localize Buscar no texto do agente. Use uma base com “Café” em dois campos. Digite CAFE e confira a contagem e os campos encontrados.
2. Selecione um resultado e confira o trecho correspondente. Busque um termo ausente, valide Nenhum resultado e limpe a busca.

**Esperado.** A busca ignora caixa e acentos. O texto original permanece intacto e nenhum salvamento é disparado.

**Medir.** Tempo da última tecla até o resultado, contagem e requisições durante a busca local.

## 13. Lupa de Conhecimento

1. Em Buscar no conhecimento digite CAFE com “Café” presente em texto e tabela. Compare os destaques com as ocorrências conhecidas.
2. Clique em Próximo resultado e depois em Resultado anterior. Confira rolagem e indicação atual. Busque um termo ausente e depois limpe o campo.

**Esperado.** A navegação acompanha os destaques, o termo ausente não mantém resultados antigos e limpar restaura a lista e a tabela completa.

**Medir.** Tempo até destaque e até a troca de ocorrência em tabela longa, chamadas e bytes adicionais por busca.

## Controle de idas ao D1

Execute localmente `node --test tests/desempenho-d1.test.js`. A referência é `_reversa_refactor/nucleo-api/transformations/OPP-20261215-d1e4/before-after/medir-d1.cjs`. Cada execução de first, all, run, raw ou batch representa uma ida. Preparação dos dados e bind ficam fora da conta. Compare com a meta de uma ida para empresaObter sem conhecimento e até três para GET mapa. Não confunda idas internas com requisições HTTP do navegador. Em 15/12/2026, duas medições locais na worktree compartilhada com base 690ef91 mostraram uma ida para empresaObter em ambas. O mapa passou de três idas e 30 linhas de reservas para duas idas e uma linha. A worktree tinha mudanças simultâneas, portanto esses dados não isolam o efeito de cada tarefa.

## Automação e relatório

Em Playwright, crie um contexto por par frio/quente. Selecione o frame pela origem e caminho /app/ ou use a página no acesso direto. Localize abas pelo texto exato, empresa no seletor e campos por rótulo Data e Horário. Use fill com YYYY-MM-DD e HH:mm. Antes de cada ação, registre ouvintes de rede e inicie um relógio monotônico. Aguarde o marcador específico visível e o próximo quadro de renderização. Não condicione o sucesso a uma nova requisição, pois a tela pode reutilizar dados. Registre eventos de rede do frame e, em Chromium, use CDP Network para distinguir cache e transferência. Não intercepte rotas durante a medição. Colete os tamanhos por Resource Timing quando disponíveis. Atribua cada requisição à ação que a iniciou.

Use uma linha por ação e repetição. Mantenha uma tabela auxiliar por arquivo com a chave da amostra, caminho sanitizado, status, bytes, duração e origem do cache.

| Versão | Rodada | Cache | Tela e ação | Empresa | ms | Req. total/API | Bytes rede/descompactados | Memória/disco/304 | Erros | Resultado |
|---|---|---|---|---|---:|---|---|---|---|---|
| V0 | 1 | frio | Mapa, abrir | A | — | — | — | — | — | — |

Compare as medianas das execuções válidas por ação e condição, reportando também falhas sobre tentativas. Calcule V1 contra V0, V2 contra V1 e V2 contra V0 com `100 × (depois − antes) / antes`. Se a base for zero, informe só a diferença absoluta. Para tempo, chamadas e bytes, queda indica redução. Destaque regressões funcionais, dados incorretos ou vazamentos entre empresas mesmo quando a carga ficar mais rápida.
