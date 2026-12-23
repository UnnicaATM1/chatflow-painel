# Plano: defeitos de tela achados na escrita dos tutoriais (T001, TASK-031)

Branch `defeitos-tela`, pasta `chatflow-defeitos`, a partir da `feature-008-mia`. Valem as "Regras para todos" de `docs/plano-mia-atualizacao.md`. Não tocar em `web/mia.js`, `src/rotas-mia.js` nem `docs/tutoriais/`: outro setor está neles. Um commit por item, começando por reproduzir o defeito.

1. Avisos citam "aba Reservas"; o nome é **Workspace** (`web/app.js:406` e `:598`).
2. No Workspace, "Cancelar" age no primeiro clique (`web/app.js:349`). Pedir confirmação no próprio botão, sem janela do navegador.
3. Nome e contato do cliente anterior ficam no formulário depois de reservar (`web/app.js:279`). Limpar os dois junto com a observação.
4. "Desfazer" com a mesa ocupada mostra só "Erro 409". Mostrar o motivo. Reserva excluída não deve oferecer "Desfazer".
5. "Esqueci minha senha": o texto não pode dizer que um link foi enviado enquanto não há envio de e-mail, nem revelar se o e-mail existe. A tela deve mostrar 1 hora para redefinição (`REDEFINICAO_MS`) e 72 horas para convite (`CONVITE_MS`).
6. "Excluir empresa" não deve aparecer para a Equipe. O campo deve dizer de quem é a senha pedida, conforme a regra real da API. A recusa no servidor continua.
7. Mesa bloqueada para reserva aparece livre no mapa (`src/mapa.js`) e o erro diz que ela acabou de ser reservada. Só investigar e propor: pode mudar contrato e exige paridade com o Rust.

Aceite: teste para o que tiver regra no servidor, conferência em navegador com dados falsos para o que for só de tela, suíte completa sem falhas.
