# Dúvidas assumidas como premissa (008)

Revise estas decisões. Se alguma estiver errada, avise antes de a MIA ir para o staging.

1. **Origem dos dados.** Assumido: o NicoChat **envia** os resumos por HTTP (nó no fluxo). Se preferir que o painel **busque** no NicoChat, é uma fase 2 que precisa de uma chave de API do NicoChat guardada como segredo do Worker.
2. **Rust.** Assumido: a MIA só existe em JS por enquanto, para não mexer no núcleo que funciona. Se quiser Rust já na v1, vira uma feature à parte.
3. **Equipe e retenção.** Assumido: Equipe vê só números e rankings; os dados ficam 180 dias (ADM ajusta entre 30 e 730).
4. **Como saber desistiu e reclamou.** Assumido: o fluxo do NicoChat manda o desfecho e o motivo (por tags ou campos). A MIA não decide sozinha.
5. **Postgres.** Fora desta entrega porque `db/postgres/migrations/**` não está liberado em `allowedPaths`. Para incluir, o João precisa acrescentar esse glob em `.reversa/reversa-config.json`.
6. **Contato.** Guardado só como identificador protegido (hash com sal da empresa) e 4 últimos dígitos. Não dá para ver o telefone completo na MIA.
