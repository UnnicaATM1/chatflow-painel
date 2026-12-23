# Ligar a busca de conversas da MIA

> **Busca direta suspensa. Não cadastre a chave por enquanto, nem no teste nem na produção.** O fluxo do ChatFlow faz a análise e envia os resultados. Guarde as instruções abaixo para uma eventual retomada.

**Quem pode:** só o João cadastra as chaves na Cloudflare. Depois de ligada, a busca pode ser usada pelo ADM e pelo Gestor.

> **Antes de cadastrar a chave**, confirme que a versão com o botão de busca já foi publicada naquele ambiente. Confira primeiro no teste e depois na produção.

A chave do canal permite ao ADM e ao Gestor buscar conversas pelo botão **Atualizar**.

A cada 20 minutos, com a aba visível, o painel primeiro recarrega os números. Depois, só consulta o canal se ainda não recebeu nenhuma conversa ou se a última chegou há pelo menos 20 minutos. Mesmo quando a busca falha ou não traz conversas, a tela espera pelo menos 20 minutos antes de consultar o canal automaticamente de novo.

| Ambiente | Painel | Nome do app na Cloudflare |
|---|---|---|
| Teste | https://staging.unnicachatflow.com/app/ | `chatflow-painel-staging` |
| Produção | https://painel.unnicachatflow.com/app/ | `chatflow-painel` |

## Antes de começar

- **A chave permite ler e também alterar o canal.** Trate como senha: não envie por mensagem, e-mail ou print, e não salve em arquivo do projeto.
- **Escolha só uma forma de receber conversas em cada empresa.** Se o fluxo do canal já envia conversas para a MIA, não ligue a busca na mesma empresa: a mesma conversa seria contada duas vezes.
- **O teste vai ler conversas reais** se você usar a chave de um canal com clientes. Prefira um canal de teste.

## Passo 1: ligar a MIA na empresa

1. Entre no painel do ambiente (comece pelo teste) e escolha a empresa.
2. Abra a aba **Configuração**.
3. Em **Recursos desta empresa**, marque **MIA, análise de conversas**. A aba **MIA** aparece.

## Passo 2: anotar o código da empresa

1. Com a empresa escolhida, abra a aba **API**.
2. Em **Endereços desta empresa**, veja o primeiro endereço. O código é a parte entre `/empresas/` e `/agente`, por exemplo `empresa_1`.
3. Repita em cada ambiente. O teste e a produção têm bancos separados, e a mesma empresa pode ter códigos diferentes.

## Passo 3: criar a chave do canal

1. Na plataforma de conversas do ChatFlow, abra a página **Chaves de API** da workspace. [Fonte 1]
2. Selecione a workspace e o fluxo, que é o canal da empresa, e crie a chave. [Fonte 1]
3. Digite um nome para a chave e clique em **Criar**. [Fonte 2]
4. Copie a chave na hora. Ela aparece uma única vez. [Fonte 2]
5. A chave precisa da permissão **Manage Flow**. [Fonte 2]

Não confunda com a chave da aba **API** do painel, que começa com `k1_`. Ela não serve aqui.

**A conferir:** se a permissão é escolhida ao criar a chave ou já vem incluída.

## Passo 4: montar o texto que será guardado

Uma empresa:

```json
{ "empresa_1": "COLE_AQUI_A_CHAVE" }
```

Duas ou mais empresas, com vírgula entre elas e sem vírgula depois da última:

```json
{ "empresa_1": "CHAVE_DA_PRIMEIRA", "empresa_2": "CHAVE_DA_SEGUNDA" }
```

- Use aspas retas (`"`). Editores de texto como o Word trocam por aspas curvas, e aí não funciona.
- Se o texto tiver um erro, o painel continua no ar, mas age como se nenhuma empresa tivesse chave.

## Passo 5: cadastrar na Cloudflare, no app de teste

Os nomes abaixo estão em inglês, como na documentação oficial. [Fonte 3]

1. Entre em https://dash.cloudflare.com e escolha a conta onde estão os apps do painel.
2. Abra **Workers & Pages**.
3. Em **Overview**, escolha `chatflow-painel-staging` e abra **Settings**. Não use o app `chatflow-ponte`: ele só liga o domínio.
4. Em **Variables and Secrets**, selecione **Add**.
5. No tipo, escolha **Secret**. Não use um tipo de texto comum, porque a chave ficaria visível. Também não crie depois uma variável comum com o mesmo nome: ela substitui e apaga o segredo. [Fonte 3]
6. Em **Variable name**, escreva exatamente:

   ```
   CHATFLOW_CONVERSAS_CHAVES
   ```

7. Em **Value**, cole o texto do passo 4.
8. Selecione **Deploy**. É isso que aplica a mudança.

Depois de salvo, o valor fica oculto na Cloudflare. [Fonte 3] Novas publicações do painel não apagam o segredo. [Fonte 4]

**A conferir:** se a Cloudflare mostra esses nomes em português na sua conta.

## Passo 6: testar

1. Envie uma mensagem ao canal com um contato de teste seu. Escreva uma frase comum: comandos como `#one` não contam.
2. No painel de **teste**, entre como ADM, escolha a empresa e abra a aba **MIA**.
3. Clique em **Atualizar**. Aguarde **Buscando conversas…**. Confira a contagem **N conversas novas ou atualizadas** e procure a conversa de teste no período correto.
4. O botão fica desabilitado durante a busca. Depois, mostra **Atualizado agora** e continua desabilitado por 2 minutos, inclusive em caso de erro. Espere **Atualizar** voltar. Sem novas mensagens no canal de teste, clique outra vez. A conversa deve continuar aparecendo uma única vez.

A busca lê desde a meia-noite de ontem para contatos com interação nas últimas 24 horas. Só conta dias com fala do cliente. Ela não identifica quem concluiu, desistiu ou reclamou. O limite é de 10 páginas de 20 contatos.

| Mensagem | O que fazer |
|---|---|
| Busquei os primeiros 200 contatos. Ainda há mais conversas. | A lista pode estar incompleta. Outra busca recomeça na primeira página. |
| **Atualizar** só recarrega os números, sem mostrar **Buscando conversas…** | A chave não foi reconhecida. Confira o nome do segredo, o código da empresa e as aspas do texto. |
| O ChatFlow recusou a chave desta empresa. | A chave está errada, foi revogada ou está sem a permissão. Crie outra e troque. |
| Muitas buscas seguidas. Tente de novo em alguns minutos. | A busca parou. O painel recarrega os dados já gravados. Espere alguns minutos. |
| Esta empresa acabou de ser atualizada. Tente de novo em 2 minutos. | Alguém já buscou nesta empresa. Os números já gravados aparecem na tela. Espere 2 minutos. |
| Não foi possível buscar as conversas agora. | Tente mais tarde. Se continuar, avise o suporte. |

## Passo 7: repetir na produção

Só siga se o teste deu certo e o botão já foi publicado na produção.

1. Refaça os passos 1 e 2 no painel de **produção** e anote os códigos de lá.
2. Refaça o passo 3 para o canal de produção. Não reaproveite a chave do canal de teste.
3. Monte o texto do passo 4 com os códigos e as chaves da produção.
4. Refaça o passo 5 no app `chatflow-painel`.
5. Teste como no passo 6, agora no painel de produção.

## Trocar uma chave ou incluir uma empresa

O valor antigo não aparece mais, e o novo substitui o anterior por inteiro. Monte o texto com **todas** as empresas, não só a que mudou.

**A conferir:** a documentação da Cloudflare não descreve como editar pelo painel o valor de um segredo que já existe. Pela linha de comando, `wrangler secret put` cria ou atualiza o segredo e publica na hora. [Fonte 5]

## Desligar a busca

1. Em **Variables and Secrets**, selecione **Edit**. [Fonte 3]
2. Selecione o **X** ao lado de `CHATFLOW_CONVERSAS_CHAVES`.
3. Selecione **Deploy**.

Isso desliga a busca de todas as empresas daquele ambiente. As conversas já recebidas continuam na MIA. Se uma chave vazou, revogue também a chave na página **Chaves de API**. [Fonte 2]

## Fontes

Consultadas em 23/12/2026.

1. Página Chaves de API: https://docs.nicochat.com/start/workspaces-espacos-trabalho
2. Permissões da API: https://docs.nicochat.com/developers/api
3. Segredos na Cloudflare: https://developers.cloudflare.com/workers/configuration/secrets/
4. Publicação e segredos: https://developers.cloudflare.com/workers/wrangler/configuration/#source-of-truth
5. Comando de segredo: https://developers.cloudflare.com/workers/wrangler/commands/workers/#secret-put
