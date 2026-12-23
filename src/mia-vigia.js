// MIA Vigia: leitura automática das conversas dentro de um horário. Regras puras: sem Node, sem banco, sem relógio próprio.
// Tudo é calculado no fuso da empresa e devolvido em instantes (ms). Contrato: docs/plano-mia-vigia.md
import { minutosAbsolutos, parede } from './tempo.js';
import { somarDias } from './mia.js';

const MIN = 60000;
const DIA = 24 * 60 * MIN;
const TOLERANCIA_MS = 5 * MIN; // a leitura final pode chegar um pouco depois do fim
const TRAVA_MS = MIN; // chamada mais adiantada que isso é de uma segunda cadeia do fluxo
// Perto do fim a próxima leitura fica a menos de 60 s e a trava acima não segura. Quem segue a resposta espera ao menos 1 minuto (esperaMin):
// chamada antes disso depois do início da última rodada também é de outra cadeia. Um pouco menos de 60 s, para nunca parar a cadeia certa.
const RODADA_RECENTE_MS = 55 * 1000;
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;

export const INTERVALOS = Object.freeze([20, 30, 60]);
export const VIGIA_PADRAO = Object.freeze({ ativo: false, inicio: '16:00', fim: '02:00', dias: Object.freeze([1, 2, 3, 4, 5, 6, 7]), intervaloMin: 20 });

// Só a configuração, com os dias em ordem: serve para responder, comparar e auditar.
export const configDe = (v) => {
  const { ativo, inicio, fim, dias, intervaloMin } = v ?? VIGIA_PADRAO;
  return { ativo: Boolean(ativo), inicio, fim, dias: [...dias].sort((a, b) => a - b), intervaloMin };
};

export function validarVigia(corpo) {
  if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) return { erro: 'corpo inválido' };
  if (typeof corpo.ativo !== 'boolean') return { erro: 'ativo deve ser verdadeiro ou falso' };
  for (const campo of ['inicio', 'fim']) {
    if (typeof corpo[campo] !== 'string' || !HORA.test(corpo[campo])) return { erro: `${campo} deve ser um horário de 00:00 a 23:59 (HH:MM)` };
  }
  if (corpo.inicio === corpo.fim) return { erro: 'O início e o fim não podem ser iguais' };
  const { dias } = corpo;
  if (!Array.isArray(dias) || !dias.length || dias.some((d) => !Number.isInteger(d) || d < 1 || d > 7) || new Set(dias).size !== dias.length) {
    return { erro: 'dias deve ter ao menos um dia, de 1 (segunda) a 7 (domingo), sem repetir' };
  }
  if (!INTERVALOS.includes(corpo.intervaloMin)) return { erro: `intervaloMin deve ser ${INTERVALOS.join(', ')}` };
  return { config: configDe(corpo) };
}

// Primeiro instante em que o relógio da empresa marca `data` e `horario`. Na hora pulada pelo horário de verão, o primeiro instante depois dela.
export function instanteDe(data, horario, fuso) {
  const alvo = minutosAbsolutos(data, horario);
  const naParede = (ms) => { const p = parede(ms, fuso); return minutosAbsolutos(p.data, p.horario); };
  const diferenca = (ms) => naParede(ms) - ms / MIN; // minutos do fuso em relação a UTC naquele instante
  const base = alvo * MIN;
  const candidatos = [...new Set([diferenca(base - DIA), diferenca(base + DIA)])].map((d) => base - d * MIN).sort((a, b) => a - b);
  const exato = candidatos.find((ms) => naParede(ms) === alvo);
  if (exato !== undefined) return exato;
  let ms = candidatos[0]; // hora que não existe: avança até o relógio passar dela
  while (naParede(ms) < alvo) ms += MIN;
  return ms;
}

const diaDaSemana = (data) => new Date(`${data}T00:00:00Z`).getUTCDay() || 7; // 1 = segunda … 7 = domingo

// Janela que ABRE no dia `data`, ou null se a empresa não lê nesse dia.
function janelaDo(config, data, fuso) {
  if (!config.dias.includes(diaDaSemana(data))) return null;
  const abre = instanteDe(data, config.inicio, fuso);
  const fecha = instanteDe(config.fim < config.inicio ? somarDias(data, 1) : data, config.fim, fuso);
  return fecha > abre ? { abre, fecha } : null;
}

// Janela em que `agora` cai. A janela aberta vale mais que a tolerância de uma que acabou de fechar.
export function janelaAtual(config, agora, fuso) {
  const hoje = parede(agora, fuso).data;
  const janelas = [hoje, somarDias(hoje, -1)].map((d) => janelaDo(config, d, fuso)).filter((j) => j && agora >= j.abre);
  return janelas.find((j) => agora < j.fecha) ?? janelas.find((j) => agora <= j.fecha + TOLERANCIA_MS) ?? null;
}

// Primeira abertura depois de `agora`. Até 8 dias à frente: com um só dia na semana e a janela de hoje já aberta, é a da semana que vem.
export function proximaAbertura(config, agora, fuso) {
  const hoje = parede(agora, fuso).data;
  for (let i = 0; i <= 8; i++) {
    const j = janelaDo(config, somarDias(hoje, i), fuso);
    if (j && j.abre > agora) return j.abre;
  }
  return null; // não acontece com ao menos um dia válido
}

const iso = (ms) => (ms === null ? null : new Date(ms).toISOString());

// 'AAAA-MM-DD HH:MM:SS' no relógio da empresa, o formato que o fluxo usa para se reagendar.
export function horaLocal(ms, fuso) {
  const { data, horario } = parede(ms, fuso);
  return `${data} ${horario}:${String(new Date(ms).getUTCSeconds()).padStart(2, '0')}`;
}

// Minutos inteiros até a próxima leitura, em texto: o fluxo não agenda por data, só espera um tempo. Para cima, para nunca chegar antes da hora.
export const esperaMin = (proximaMs, agora) => String(Math.max(1, Math.ceil((proximaMs - agora) / MIN)));

// Já existe outra cadeia do fluxo esperando a próxima leitura?
export function travada(guardado, agora) {
  if (!guardado?.proximaEm) return false; // nunca rodou ou a configuração mudou: caminho livre
  if (Date.parse(guardado.proximaEm) - agora > TRAVA_MS) return true;
  return Boolean(guardado.rodadaAte) && agora - Date.parse(guardado.rodadaAte) < RODADA_RECENTE_MS;
}

// O que a rodada de agora deve fazer. `guardado` = registro do banco ou null.
export function planejarRodada(guardado, agora, fuso) {
  const config = configDe(guardado);
  const janela = config.ativo ? janelaAtual(config, agora, fuso) : null;
  if (!janela) return { executar: false, proximaEm: iso(proximaAbertura(config, agora, fuso)) };
  const passo = config.intervaloMin * MIN;
  const proxima = agora >= janela.fecha ? proximaAbertura(config, agora, fuso) : Math.min(agora + passo, janela.fecha);
  const lidoAte = guardado?.lidoAte ? Date.parse(guardado.lidoAte) : agora - passo;
  return { executar: true, proximaEm: iso(proxima), desde: iso(Math.max(lidoAte, agora - DIA)), ate: iso(agora) };
}
