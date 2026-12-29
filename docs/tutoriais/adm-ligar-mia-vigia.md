# Ligar o MIA Vigia em uma empresa

O MIA Vigia lê sozinho as conversas novas, no horário que você escolher, e atualiza a aba **MIA**. **Quem pode:** o ADM. Comece pelo painel de teste. **Usar com clientes reais só depois do ok do João.**

## Antes de começar

- Os fluxos **MIA Vigia** e **MIA Vigia - conversa** precisam estar instalados no canal da empresa. Quem instala, publica e inicia é a equipe técnica.
- Chave é senha: cole só no campo indicado. Não envie por mensagem, print ou arquivo.
- **Cuidado com a chave do painel.** Cada empresa tem uma só. Gerar outra derruba na hora tudo que usa a atual, inclusive o robô que atende os clientes.

## Passo 1: no painel, ligar a MIA e anotar o endereço

1. Escolha a empresa nos botões do topo e abra **Configuração**. Em **Recursos desta empresa**, marque **MIA, análise de conversas**. Espere **MIA ligada para esta empresa.**
2. Abra a aba **API** e veja o primeiro endereço em **Endereços desta empresa**. Exemplo: `https://painel.exemplo.com/empresas/empresa_1/agente`.
   O endereço do painel é a parte antes de `/empresas/`. O código da empresa é `empresa_1`.
3. Ainda na aba **API**, veja a situação da chave:
   - **Sem chave:** clique em **Gerar chave** e em **Copiar**. Ela aparece uma única vez.
   - **Chave ativa:** não gere outra. Use a mesma que já está no canal, no campo `one_chave`. Se ninguém a tiver, pare e fale com a equipe técnica.

## Passo 2: no ChatFlow, preencher os campos do canal

Abra o canal da empresa, clique em **Conteúdo** e em **Campos do Bot**. Use o lápis para editar cada campo:

| Campo | O que colocar |
|---|---|
| `mia_url` | O endereço do painel, sem barra no fim |
| `mia_empresa` | O código da empresa |
| `mia_chave` | A chave do painel, que começa com `k1_` |
| `mia_chave_conversas` | A chave do canal, criada no ChatFlow em **Chaves de API**, com a permissão **Manage Flow**. Também aparece uma única vez |
| `mia_vigia_contatos` | `ninguem` por enquanto |

## Passo 3: no painel, escolher o horário

1. Abra **MIA** e vá até **Ajustes da MIA**, em **Leitura automática das conversas**.
2. Marque **Ligada**. Preencha **Começa às**, **Termina às**, **Ler a cada** e os dias. Para o teste, escolha um horário que inclua a hora atual.
3. Clique em **Salvar leitura automática** e espere **Salvo.**

Faça isso **antes** de iniciar o fluxo. Se ele começar com a leitura desligada, só volta a perguntar na próxima abertura do horário.

## Passo 4: testar com um contato seu

1. Com um contato de teste seu, mande ao canal uma frase comum, como "Quero uma mesa para duas pessoas".
2. Peça à equipe técnica o código desse contato, já confirmado na lista de contatos do canal, e coloque-o em `mia_vigia_contatos`. Não pode ser o contato que roda o fluxo: ele é ignorado.
3. Peça à equipe técnica para iniciar o fluxo **MIA Vigia**.

**Funcionou quando tudo isto aparece na aba MIA.** Antes de conferir, clique em outra aba e volte: o botão **Atualizar** não atualiza as horas de leitura.

- **Última leitura** com a hora de agora e **Próxima leitura** com um horário à frente;
- a conversa de teste no **Histórico das conversas**. Pode levar alguns minutos; clique em **Atualizar**.

A **Última leitura** sozinha não basta: ela mostra que a lista de contatos foi lida, não que a conversa chegou.

Para testar de novo, mande outra mensagem e espere a **Próxima leitura**. Se a equipe técnica reiniciar o fluxo antes dela, ele para sozinho, e isso não é defeito.

Com o teste certo e o ok do João, troque `mia_vigia_contatos` para `todos` e acerte o horário definitivo.

## Se algo der errado

Primeiro, clique em outra aba e volte para a **MIA**, para ver as horas certas.

| O que aparece | O que conferir |
|---|---|
| A aba **MIA** não aparece | A MIA está desligada nesta empresa (passo 1) |
| **Próxima leitura: aguardando o fluxo do ChatFlow** | Depois de mudar o horário é normal: some quando o fluxo falar de novo com o painel. Se já passou da hora em que a leitura estava marcada antes da mudança, avise a equipe técnica. Se nunca sumiu, o fluxo não foi iniciado ou `mia_url`, `mia_empresa` ou `mia_chave` está errado |
| Há **Próxima leitura**, mas a última está em **nenhuma ainda** ou ficou velha | Fora do horário escolhido é normal. Dentro dele, a lista de contatos não foi lida: confira primeiro `mia_chave_conversas` |
| **Última leitura** em dia, mas a conversa não chega | Confira `mia_vigia_contatos`: em `ninguem` ou com código errado, nada chega. Se estiver certo, avise a equipe técnica |
| **Leitura atrasada: era esperada em…** | O fluxo não voltou na hora. Se continuar assim, avise a equipe técnica |

**Para pausar:** desmarque **Ligada** e salve. As conversas que já estavam na fila ainda podem chegar. Para parar na hora, peça à equipe técnica para parar o fluxo. Nada do que já chegou é apagado.

## Repetir em outra empresa

Cada empresa tem o seu canal, o seu código e as suas chaves: não copie os de outra. O mesmo vale ao passar do teste para a produção.

- [ ] Fluxos instalados no canal desta empresa
- [ ] MIA ligada; endereço e código anotados
- [ ] Chave do painel: usei a que já existe, ou gerei porque estava **Sem chave**
- [ ] Chave criada para este canal e cinco campos preenchidos, com `mia_vigia_contatos` em `ninguem`
- [ ] Horário salvo com **Ligada** marcada, antes de iniciar o fluxo
- [ ] Teste com um contato meu: leitura e conversa apareceram
- [ ] Ok do João, e só então `todos`

Para o dia a dia, veja [Como usar a MIA](mia.md).
