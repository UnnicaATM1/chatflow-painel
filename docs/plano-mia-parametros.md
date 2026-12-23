# Plano: o que cada empresa quer saber das conversas (parâmetros da MIA)

Pedido do João em 23/12/2026. Quem lê, resume e classifica a conversa é a IA do fluxo no ChatFlow. O painel guarda o que cada empresa quer saber, entrega isso ao fluxo como **uma variável** do prompt e recebe as respostas prontas.

Caminho: painel (perguntas da empresa) > fluxo lê a variável > IA analisa a conversa > fluxo envia desfecho, motivo, resumo e respostas > aba MIA mostra.

## Decisões

1. O fluxo é a única fonte da análise. A busca direta (`POST /mia/buscar`) continua no código, mas sem chave cadastrada. As duas nunca ficam ligadas na mesma empresa: contariam em dobro.
2. Nada disso entra em `/contexto`: ele é lido no início da conversa, pode ficar velho e tem paridade com o Rust, que não tem a MIA.
3. `idle_minutes` do agente não muda: encurtar troca a memória do agente por um resumo e pode atrapalhar o atendimento (`docs/relatorio-mia-20-minutos.md`).
4. Só JS (memória, SQLite, D1). Postgres segue 501.

## Contrato

Parâmetro:

```json
{ "id": "p1", "nome": "Área externa", "pergunta": "O cliente pediu mesa na área externa?", "tipo": "sim_nao", "opcoes": [], "ativo": true }
```

- `id`: gerado pelo servidor (`p1`, `p2`…), estável, nunca reaproveitado na empresa, nem depois de excluir.
- `nome` 1 a 40 caracteres; `pergunta` 1 a 300; `tipo`: `sim_nao`, `opcoes` ou `texto`; `opcoes`: 2 a 10 textos de até 40, sem repetição (ignorando maiúsculas), só no tipo `opcoes`. Até 10 parâmetros por empresa.
- Mudar `tipo` ou `opcoes` de um parâmetro que já tem respostas: 409, "Este item já tem respostas. Crie outro no lugar.". Mudar `nome`, `pergunta`, `ativo` e ordem é livre.

| Rota | Quem | Resposta |
|---|---|---|
| `GET /empresas/{id}/mia/parametros` | ADM, Gestor e chave `k1_` da empresa | `{ parametros: [...], instrucao: "texto" }`. A chave recebe só os ativos |
| `PUT /empresas/{id}/mia/parametros` | ADM, Gestor | corpo `{ parametros: [...] }` com a lista inteira, na ordem. Sem `id` = novo; `id` ausente da lista = excluído, com as respostas dele. `id` desconhecido = 400. Auditado |
| `GET /empresas/{id}/mia/respostas?de&ate&canal&desfecho` | ADM, Gestor, Equipe | contagem por parâmetro (abaixo) |

`instrucao` é o texto pronto para a variável do prompt, montado por função pura em `src/mia-parametros.js`: uma linha por parâmetro ativo com id, pergunta e formato da resposta (`sim` ou `nao`; uma das opções; texto curto), mais regras fixas: responder só com base na conversa; omitir o que não foi falado; nunca trazer nome, telefone, e-mail, documento, endereço ou dado de pagamento; devolver um objeto JSON `{"p1":"sim"}`. Sem parâmetros ativos, `instrucao` é `""`. Quebras de linha e aspas no texto do usuário são normalizadas, para uma pergunta não se passar por outra linha.

Resposta agregada:

```json
{ "parametros": [
  { "id": "p1", "nome": "Área externa", "tipo": "sim_nao", "respondidas": 12, "valores": [{ "valor": "sim", "n": 9 }, { "valor": "nao", "n": 3 }] },
  { "id": "p2", "nome": "Sugestão", "tipo": "texto", "respondidas": 4, "ultimas": [{ "valor": "Queria rodízio no almoço", "dia": "2026-12-23" }] }
] }
```

- `ultimas`: até 10, só para ADM e Gestor. Equipe recebe só `respondidas` nesse tipo.
- Parâmetro inativo com respostas no período continua aparecendo.

Entrada: `POST /empresas/{id}/mia/conversas` aceita em cada conversa o campo opcional `respostas`: objeto `{"p1":"sim"}` ou texto com esse JSON (com ou sem cercas de código), porque a IA devolve texto.

- **Resposta ruim nunca derruba a conversa.** JSON quebrado, id desconhecido, inativo ou valor fora do tipo: descarta só aquela resposta. O retorno ganha `respostasIgnoradas: número`.
- `sim_nao`: aceita sim/não sem diferenciar acento, maiúscula e booleano; grava `sim` ou `nao`. `opcoes`: compara sem maiúscula e acento, grava a opção como cadastrada. `texto`: até 200 caracteres, corta o excesso; descarta se tiver e-mail ou sequência de 8 dígitos ou mais (contando os separados por ponto, espaço, traço ou parênteses).
- Reenviar a conversa com `respostas` substitui todas as respostas dela. Sem o campo, as respostas antigas ficam.

## Banco (0012, só tabelas novas)

- `mia_parametros(empresa_id, parametro_id, nome, pergunta, tipo, opcoes JSON, ativo, ordem, criado_em)`, PK (empresa_id, parametro_id), CASCADE da empresa. O próximo número precisa sobreviver a exclusões: guardar a sequência em tabela própria `mia_parametros_seq(empresa_id, ultimo)`.
- `mia_respostas(empresa_id, conversa_id, parametro_id, valor)`, PK dos três, CASCADE da conversa e do parâmetro, índice (empresa_id, parametro_id).
- Retenção, apagar contato e excluir empresa levam as respostas junto, nos três bancos.

## Tela

Na aba MIA, em "Ajustes da MIA", para ADM e Gestor: bloco **O que você quer saber das conversas**. Lista editável: nome, pergunta, tipo de resposta (Sim ou não, Lista de opções, Texto curto), ligar e desligar, subir e descer, excluir com confirmação que avisa que as respostas somem. Aviso: "Não peça dados pessoais, como CPF, telefone ou endereço." e "Vale para as conversas analisadas daqui em diante.". Os outros ajustes continuam só do ADM.
Na análise: um cartão por parâmetro, com barras para sim ou não e opções, e as últimas respostas para texto. Sem respostas no período: "Nenhuma resposta neste período.". Nenhum texto diz NicoChat.

## Setores

| Task | Setor | Entrega |
|---|---|---|
| Banco | T002 | migração 0012, métodos do store nos três bancos: `miaParametrosListar`, `miaParametrosSalvar`, `miaRespostasResumo`, `miaIngerir` com `respostas` já validadas |
| API e tela | T004 | `src/mia-parametros.js` (validação, instrução, leitura das respostas), rotas, tela, `docs/mia.md` e tutorial |
| Testes | T003 | contrato, segurança e tela no Chrome; estudo do botão (fase 2) |
| Fluxo | T00 | editar o rascunho no ChatFlow depois do painel no staging |

Todos partem de `feature-008-mia`. Só os testes ligados à mudança; a suíte completa é do T00. Sem push, sem `HANDOFF.md`.

## Fluxo no ChatFlow (T00, quando a conexão voltar)

Rascunho `f321777s5285977`, tarefa de IA `f321777at1068143`: ler `/mia/parametros` logo antes da análise, passar `instrucao` como variável do prompt, pedir as respostas numa **única saída de texto** e enviá-la em `respostas`. Testar com contato falso apontando para o staging. Publicar só com o ok do João.

## Fase 2: botão "Atualizar" aciona a análise

A API pública tem `POST /subscriber/send-sub-flow` (`user_ns`, `sub_flow_ns`). O botão listaria os contatos ativos e dispararia o fluxo de análise para cada um; o resultado chega pelo envio normal, sem duplicar. Antes de programar, provar com contato falso: não tira o cliente da conversa com o agente, não troca a memória do agente, não envia mensagem ao cliente, e quanto demora. Rodar em contato real exige o ok do João.

## Revisão 1: lacunas do contrato (23/12/2026)

1. `PUT /mia/parametros` com sucesso: 200, com o mesmo corpo do GET do ADM (`{ parametros, instrucao }`), já com os ids e na ordem salva, incluindo os inativos.
2. Limite ou formato inválido: 400 `{ erro: "texto" }`, nada é gravado. O texto aponta a posição, como `parametros[2]: pergunta obrigatória (até 300 caracteres)`. Os testes conferem status, `erro` em texto e nada gravado, não a frase exata. Tipo ou opções de item já respondido: 409 com a frase do plano. MIA desligada: 404. Equipe no GET e no PUT de parâmetros: 403. Chave `k1_` no PUT e em `/mia/respostas`: 403.
3. Auditoria do PUT: entidade `mia`, `entidadeId` `parametros`, ação `mia_parametros_alterados`, com a lista antes e depois. Se nada mudou, não audita.
4. `respostasIgnoradas` só aparece quando ao menos uma conversa do lote trouxe o campo `respostas` (então pode ser 0). Sem o campo, a resposta do POST continua idêntica à atual. JSON quebrado conta como 1 ignorada.
5. `instrucao`: os testes conferem invariantes, não o texto literal. Uma linha por parâmetro ativo, começando por `- p1: `, com a pergunta e o formato da resposta; nenhuma quebra de linha vinda do usuário; regras fixas depois da lista, com a proibição de dados pessoais e o exemplo de JSON; `""` sem ativos.
6. Excluir a empresa: em SQLite e D1, zero linhas dela em `mia_parametros`, `mia_parametros_seq` e `mia_respostas`. Em memória não há tabela: conferir pelos métodos `miaParametrosListar` e `miaRespostasResumo`, vazios.

## Revisão 2: edição por duas pessoas e avisos (23/12/2026)

1. `GET` (ADM e Gestor) e `PUT` de `/mia/parametros` devolvem `versao`, um resumo da lista completa (com inativos e ordem) calculado na rota, sem migração. O `PUT` aceita `versao` opcional: se não bater com a lista atual, 409 com "As perguntas foram alteradas por outra pessoa. Recarregue antes de salvar." e nada é gravado. A tela sempre envia `versao` e, no 409, mantém o que a pessoa digitou até ela recarregar. A chave `k1_` não recebe `versao`. A janela de milissegundos entre conferir e gravar é aceita.
2. A tela esconde o aviso "Para trazer as conversas na hora, falta cadastrar a chave desta empresa." enquanto a busca direta estiver suspensa.
3. Fluxo: o texto da IA vai no corpo HTTP com escape de aspas e quebras de linha. O teste com contato falso inclui resposta com aspas, quebra de linha e cerca de código.
