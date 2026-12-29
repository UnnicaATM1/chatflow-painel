# Ligar o MIA Vigia em uma empresa

O MIA Vigia lê sozinho as conversas novas, no horário que você escolher, e atualiza os números da aba **MIA**.

**Quem pode:** o ADM. Comece pelo painel de teste. **Usar com clientes reais só depois do ok do João.**

## Antes de começar

- Os fluxos **MIA Vigia** e **MIA Vigia - conversa** precisam estar instalados no canal da empresa. Quem instala, publica e inicia é a equipe técnica.
- Chave é senha: cole só no campo indicado. Não envie por mensagem, print ou arquivo.
- **Cuidado com a chave do painel.** Cada empresa tem uma só. Gerar outra derruba na hora tudo que usa a atual, inclusive o robô que atende os clientes.

## Passo 1: no painel, ligar a MIA e anotar o endereço

1. Escolha a empresa e abra **Configuração**. Em **Recursos desta empresa**, marque **MIA, análise de conversas**. Espere **MIA ligada para esta empresa.**
2. Abra a aba **API** e veja o primeiro endereço em **Endereços desta empresa**. Exemplo: `https://painel.exemplo.com/empresas/empresa_1/agente`.
   - Antes de `/empresas/` está o endereço do painel: `https://painel.exemplo.com`.
   - Entre `/empresas/` e `/agente` está o código da empresa: `empresa_1`.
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
| `mia_chave_conversas` | A chave do canal, criada no ChatFlow em **Chaves de API** para este canal. Não começa com `k1_` |
| `mia_vigia_contatos` | `ninguem` por enquanto |

A chave do canal também aparece uma única vez e precisa da permissão **Manage Flow**.

## Passo 3: no painel, escolher o horário

1. Abra **MIA** e vá até **Ajustes da MIA**, em **Leitura automática das conversas**.
2. Marque **Ligada**. Preencha **Começa às**, **Termina às**, **Ler a cada** e os dias. Para o teste, escolha um horário que inclua a hora atual.
3. Clique em **Salvar leitura automática** e espere **Salvo.**

Faça isso **antes** de iniciar o fluxo. Se ele começar com a leitura desligada, só volta a perguntar na próxima abertura do horário.

## Passo 4: testar com um contato seu

1. Peça à equipe técnica o código de um contato de teste e coloque-o em `mia_vigia_contatos`. Não use o contato que roda o fluxo: ele é ignorado.
2. Com esse contato, mande ao canal uma frase comum, como "Quero uma mesa para duas pessoas".
3. Peça à equipe técnica para iniciar o fluxo **MIA Vigia**.

**Funcionou quando os três aparecem na aba MIA:**

- **Última leitura** com a hora de agora;
- **Próxima leitura** com um horário à frente;
- a conversa de teste no **Histórico das conversas**. Ela pode levar alguns minutos; clique em **Atualizar**.

A **Última leitura** sozinha não basta: ela mostra que a lista de contatos foi lida, não que a conversa chegou.

Com o teste certo e o ok do João, troque `mia_vigia_contatos` para `todos` e acerte o horário definitivo.

## Se algo der errado

| O que aparece | O que conferir |
|---|---|
| A aba **MIA** não aparece | Passo 1: a MIA está desligada nesta empresa |
| **Última leitura: nenhuma ainda** e **Próxima leitura: aguardando o fluxo do ChatFlow** | O fluxo não foi iniciado, ou `mia_url`, `mia_empresa` ou `mia_chave` está errado |
| Há **Próxima leitura**, mas a última continua em **nenhuma ainda** | Se já passou do horário de início, confira `mia_chave_conversas` |
| **Última leitura** em dia, mas a conversa não chega | `mia_vigia_contatos` está em `ninguem` ou com o código errado. Se estiver certo, avise a equipe técnica |
| **Leitura atrasada: era esperada em…** | O fluxo parou. Avise a equipe técnica |
| Salvei e voltou **aguardando o fluxo do ChatFlow** | Normal depois de mudar o horário. Some na próxima vez que o fluxo falar com o painel |

**Para pausar:** desmarque **Ligada** e salve. As conversas já recebidas continuam na MIA.

## Repetir em outra empresa

Nada é reaproveitado: cada empresa tem o seu canal, o seu código e as suas chaves. O mesmo vale ao passar do teste para a produção.

- [ ] Fluxos instalados no canal desta empresa pela equipe técnica
- [ ] MIA ligada em **Configuração**
- [ ] Endereço e código anotados na aba **API** desta empresa
- [ ] Chave do painel: usei a que já existe, ou gerei porque estava **Sem chave**
- [ ] Chave do canal criada para este canal
- [ ] Cinco campos preenchidos, com `mia_vigia_contatos` em `ninguem`
- [ ] Horário salvo com **Ligada** marcada, antes de iniciar o fluxo
- [ ] Teste com um contato meu: os três sinais apareceram
- [ ] Ok do João, e só então `todos`

Para o dia a dia, veja [Como usar a MIA](mia.md).
