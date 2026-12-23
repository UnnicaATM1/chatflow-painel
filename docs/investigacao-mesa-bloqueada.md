# Mesa bloqueada para reserva aparece livre no mapa (TASK-031, item 7)

Só investigação e proposta. Nada foi mudado em `src/mapa.js`, no Rust nem no contrato.

## O que acontece (reproduzido com o servidor real e dados falsos)

1. `PATCH /empresas/loja_a/mesas/S2 { "reservavel": false }` responde 200.
2. `GET /empresas/loja_a/mapa?data=…&horario=22:00` devolve S2 com `"situacao": "livre"` e `"reserva": null`.
3. `GET /empresas/loja_a/disponibilidade?…` devolve só S1: S2 não é oferecida.
4. `POST /empresas/loja_a/reservas` com `mesaId: "S2"` responde **200** `{ "status": "indisponivel", "alternativas": [], … }`.
5. No mapa, a mesa aparece clicável em "Nova reserva". Ao reservar, `web/app.js:521` mostra "Essa mesa acabou de ser reservada. Escolha outra." Isso é falso: ninguém reservou, a mesa está bloqueada.

## Causa

- `src/mapa.js` só calcula `situacao` por reserva confirmada na janela (`reservada` ou `livre`). Não olha `m.reservavel`.
- `src/reservas.js` (`livres`) descarta mesa com `!m.reservavel`. As duas regras divergem.
- O Rust repete a mesma lógica em `rust/one-core/src/mapa.rs:55`.
- Na tela, `bloqueada = novo && (m.situacao !== 'livre' || …)` (`web/app.js:553`) só desabilita mesa que não é `livre`.

## Opções

**A. Novo valor `situacao: "bloqueada"`** (mesa não reservável e sem reserva na janela; a reserva confirmada continua prevalecendo, `reservada`).
- Mudança de contrato: o campo passa a ter um terceiro valor. Qualquer leitor que trate "diferente de reservada" como livre erra. Hoje só o painel lê o mapa.
- A tela já desabilita tudo que não é `livre`, então o botão fica desabilitado sem outra mudança; falta o estilo de `data-situacao="bloqueada"` e o rótulo.

**B. Campo novo `reservavel: boolean` em cada mesa do mapa (recomendada).**
- Mudança aditiva: nenhum valor existente muda de significado. A tela usa `m.reservavel === false` para desabilitar e rotular "bloqueada para reserva".
- Menos risco para o Rust e para quem já lê `situacao`.

Nas duas, o texto de `web/app.js:521` deve passar a distinguir "não disponível para reserva" de "já reservada".

## O que a mudança toca

- `src/mapa.js` e `rust/one-core/src/mapa.rs` (paridade obrigatória: `tests/diferencial-rust.js` compara as respostas).
- Testes: `tests/api.test.js` (mapa com mesa bloqueada, antes e depois de reservar) e requisições novas no `tests/diferencial-rust.js`.
- `web/app.js` (desabilitar, rótulo, mensagem) e `docs`.
- Worker/D1: sem mudança de banco, o campo já existe.

## Dúvidas para o Arquiteto

1. A ou B? Recomendo B.
2. Mesa não reservável com reserva antiga confirmada (legado): continua `reservada`? Proponho que sim.
3. O Rust entra na mesma entrega ou em tarefa à parte? A paridade exige a mesma entrega.
