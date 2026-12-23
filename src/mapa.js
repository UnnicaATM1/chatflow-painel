import { empresa } from './agentes.js';
import { DURACAO_MIN } from './reservas.js';
import { minutosAbsolutos } from './tempo.js';

export async function mapa(store, empresaId, data, horario, empresaLida) {
  const l = empresaLida ?? await empresa(store, empresaId);
  const i = minutosAbsolutos(data, horario);
  const confirmadas = await store.reservaConfirmadasNaJanela(empresaId, i, i + DURACAO_MIN);
  return l.ambientes.map((a) => ({
    ambiente: a.nome,
    mesas: a.mesas.map((m) => {
      const r = confirmadas.find((x) => x.mesaId === m.id && i < x.fim && i + DURACAO_MIN > x.inicio);
      return {
        id: m.id,
        capacidade: m.capacidade,
        reservavel: m.reservavel === true, // mesa bloqueada para reserva segue 'livre' no mapa (sem reserva na janela), mas não aceita nova reserva
        ...(m.descricao ? { descricao: m.descricao } : {}),
        situacao: r ? 'reservada' : 'livre',
        reserva: r ? { criadaEm: r.criadaEm ?? null, horario: r.horario, pessoas: r.pessoas, status: r.status, ...(r.nomeCliente ? { nomeCliente: r.nomeCliente } : {}), ...(r.contato ? { contato: r.contato } : {}), ...(r.observacao ? { observacao: r.observacao } : {}) } : null,
      };
    }),
  }));
}
