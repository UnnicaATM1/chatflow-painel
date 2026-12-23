// MIA (feature 008): operações em memória, com os mesmos efeitos e a mesma ordenação de src/mia-sql.js.
// O repositório em memória as espalha no store e chama `miaEmpresaExcluir` ao excluir a empresa (o mesmo efeito do ON DELETE CASCADE).
// Comparações de texto são binárias (como o SQLite), para os testes de contrato valerem igual nos dois.
import { LIMITES } from './mia.js';

const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const minimo = (a, b) => (a === undefined || b < a ? b : a);
const maximo = (a, b) => (a === undefined || b > a ? b : a);

export function criarMiaMemoria() {
  const acessos = new Map(); // empresa -> { ativo, retencaoDias, salt, liberadoEm, liberadoPor }
  const conversas = new Map(); // empresa -> Map(id -> conversa { ..., contatoHash, contatoFinal, termos: Map })
  const acoes = new Map(); // empresa -> Map(id -> ação)
  const apagados = new Map(); // empresa -> Map(contatoHash -> instante (ms) do pedido de apagar)
  const daEmpresa = (mapa, empresa) => { if (!mapa.has(empresa)) mapa.set(empresa, new Map()); return mapa.get(empresa); };

  const filtrar = (empresa, { de, ate, canal, desfecho, motivo }) => [...(conversas.get(empresa)?.values() ?? [])].filter((c) =>
    c.dia >= de && c.dia <= ate && (!canal || c.canal === canal) && (!desfecho || c.desfecho === desfecho)
    && (!motivo || c.motivo === motivo));
  const publica = (c) => ({ id: c.id, canal: c.canal, inicio: c.inicio, fim: c.fim, dia: c.dia, mensagens: c.mensagens, desfecho: c.desfecho,
    motivo: c.motivo, resumo: c.resumo, contatoFinal: c.contatoFinal ?? '' });
  const copiaAcao = (a) => ({ ...a });

  const ops = {
    async miaAcessoObter(empresa) { const a = acessos.get(empresa); return a ? { ...a } : null; },
    async miaAcessoDefinir(empresa, { ativo, retencaoDias, salt, em, por }) {
      const atual = acessos.get(empresa);
      acessos.set(empresa, { ativo: Boolean(ativo), retencaoDias, salt: atual?.salt ?? salt, liberadoEm: em ?? null, liberadoPor: por ?? null });
      return { ...acessos.get(empresa) };
    },

    async miaIngerir(empresa, lote, agoraIso) {
      const mapa = daEmpresa(conversas, empresa);
      const pedidos = apagados.get(empresa);
      let criadas = 0;
      let atualizadas = 0;
      for (const c of lote) {
        // Contato apagado: ignora a conversa iniciada antes ou no instante do pedido (por instante, não por texto).
        if (pedidos?.has(c.contatoHash) && Date.parse(c.inicio) <= pedidos.get(c.contatoHash)) continue;
        if (mapa.has(c.id)) atualizadas += 1; else criadas += 1;
        mapa.set(c.id, { id: c.id, canal: c.canal, inicio: c.inicio, fim: c.fim, dia: c.dia, mensagens: c.mensagens, desfecho: c.desfecho,
          motivo: c.motivo, resumo: c.resumo, contatoHash: c.contatoHash, contatoFinal: c.contatoFinal, atualizadaEm: agoraIso,
          termos: new Map(c.termos.map((t) => [t.termo, t.n])) });
      }
      return { criadas, atualizadas };
    },
    async miaRetencaoAplicar(empresa, diaLimite, max = LIMITES.retencaoPorChamada, agoraIso = new Date().toISOString()) {
      const pedidos = apagados.get(empresa);
      if (pedidos) {
        const corte = Date.parse(agoraIso) - LIMITES.apagadosDias * 86400000;
        for (const [hash, em] of pedidos) if (em < corte) pedidos.delete(hash);
      }
      const mapa = conversas.get(empresa);
      if (!mapa) return 0;
      const velhas = [...mapa.values()].filter((c) => c.dia < diaLimite).sort((a, b) => cmp(a.dia, b.dia) || cmp(a.id, b.id)).slice(0, max);
      for (const c of velhas) mapa.delete(c.id);
      return velhas.length;
    },
    async miaContatoApagar(empresa, contatoHash, agoraIso = new Date().toISOString()) {
      daEmpresa(apagados, empresa).set(contatoHash, Date.parse(agoraIso));
      const mapa = conversas.get(empresa);
      if (!mapa) return 0;
      const dele = [...mapa.values()].filter((c) => c.contatoHash === contatoHash);
      for (const c of dele) mapa.delete(c.id);
      return dele.length;
    },

    // Maior atualizadaEm da empresa inteira (sem período nem canal); null sem conversa. Comparação binária, como o MAX do SQLite.
    async miaUltimaRecebida(empresa) {
      let ultima = null;
      for (const c of conversas.get(empresa)?.values() ?? []) if (ultima === null || c.atualizadaEm > ultima) ultima = c.atualizadaEm;
      return ultima;
    },

    async miaFunil(empresa, periodo) {
      const n = { concluiu: 0, desistiu: 0, reclamou: 0, em_andamento: 0 };
      for (const c of filtrar(empresa, periodo)) n[c.desfecho] += 1;
      return { total: n.concluiu + n.desistiu + n.reclamou + n.em_andamento, concluiu: n.concluiu, desistiu: n.desistiu, reclamou: n.reclamou, emAndamento: n.em_andamento };
    },
    async miaCanais(empresa, periodo) {
      const por = new Map();
      for (const c of filtrar(empresa, periodo)) por.set(c.canal, (por.get(c.canal) ?? 0) + 1);
      return [...por].map(([canal, total]) => ({ canal, total })).sort((a, b) => b.total - a.total || cmp(a.canal, b.canal));
    },
    async miaSerie(empresa, periodo) {
      const por = new Map();
      for (const c of filtrar(empresa, periodo)) {
        const d = por.get(c.dia) ?? { dia: c.dia, conversas: 0, mensagens: 0 };
        d.conversas += 1; d.mensagens += c.mensagens; por.set(c.dia, d);
      }
      return [...por.values()].sort((a, b) => cmp(a.dia, b.dia));
    },
    async miaUsuarios(empresa, periodo) {
      const primeira = new Map();
      for (const c of conversas.get(empresa)?.values() ?? []) primeira.set(c.contatoHash, minimo(primeira.get(c.contatoHash), c.dia));
      const por = new Map();
      for (const c of filtrar(empresa, periodo)) {
        const u = por.get(c.contatoHash) ?? { hash: c.contatoHash, conversas: 0, mensagens: 0, final: undefined };
        u.conversas += 1; u.mensagens += c.mensagens; u.final = maximo(u.final, c.contatoFinal ?? ''); por.set(c.contatoHash, u);
      }
      const todos = [...por.values()];
      const novos = todos.filter((u) => primeira.get(u.hash) >= periodo.de).length;
      const ranking = todos.sort((a, b) => b.conversas - a.conversas || b.mensagens - a.mensagens || cmp(a.hash, b.hash)).slice(0, LIMITES.rankingUsuarios);
      return { distintos: todos.length, novos, recorrentes: todos.length - novos,
        ranking: ranking.map((u) => ({ contatoFinal: u.final ?? '', conversas: u.conversas, mensagens: u.mensagens })) };
    },
    async miaPalavras(empresa, periodo, limite = LIMITES.palavrasPadrao) {
      const total = new Map();
      for (const c of filtrar(empresa, periodo)) for (const [termo, n] of c.termos) total.set(termo, (total.get(termo) ?? 0) + n);
      return [...total].map(([termo, t]) => ({ termo, total: t })).sort((a, b) => b.total - a.total || cmp(a.termo, b.termo)).slice(0, limite);
    },
    async miaMotivos(empresa, periodo, desfecho) {
      const por = new Map();
      for (const c of filtrar(empresa, { ...periodo, desfecho })) {
        if (c.motivo === null) continue;
        por.set(c.motivo, (por.get(c.motivo) ?? 0) + 1);
      }
      return [...por].sort((a, b) => b[1] - a[1] || cmp(a[0], b[0])).slice(0, 50).map(([motivo, total]) => ({ motivo, total }));
    },
    async miaConversasListar(empresa, periodo, { limite = LIMITES.paginaConversas, deslocamento = 0 } = {}) {
      const todas = filtrar(empresa, periodo).sort((a, b) => cmp(b.inicio, a.inicio) || cmp(a.id, b.id));
      return { total: todas.length, itens: todas.slice(deslocamento, deslocamento + limite).map(publica) };
    },

    async miaAcaoCriar(empresa, { id, motivo, descricao, responsavel, criadaEm }) {
      const a = { id, motivo: motivo ?? null, descricao, responsavel: responsavel ?? null, status: 'aberta', criadaEm, concluidaEm: null };
      daEmpresa(acoes, empresa).set(id, a);
      return copiaAcao(a);
    },
    async miaAcaoListar(empresa) {
      return [...(acoes.get(empresa)?.values() ?? [])].map(copiaAcao)
        .sort((a, b) => (a.status === 'aberta' ? 0 : 1) - (b.status === 'aberta' ? 0 : 1) || cmp(b.criadaEm, a.criadaEm) || cmp(a.id, b.id));
    },
    async miaAcaoAtualizar(empresa, id, { descricao, motivo, responsavel, status, concluidaEm }) {
      const a = acoes.get(empresa)?.get(id);
      if (!a) return null;
      const novo = { descricao: descricao ?? a.descricao, motivo: motivo !== undefined ? motivo : a.motivo,
        responsavel: responsavel !== undefined ? responsavel : a.responsavel, status: status ?? a.status };
      Object.assign(a, novo, { concluidaEm: novo.status === 'feita' ? (a.status === 'feita' ? a.concluidaEm : concluidaEm) : null });
      return copiaAcao(a);
    },
    async miaAcaoContagem(empresa) {
      const n = { abertas: 0, feitas: 0 };
      for (const a of acoes.get(empresa)?.values() ?? []) n[a.status === 'aberta' ? 'abertas' : 'feitas'] += 1;
      return n;
    },
  };

  // Mesmo efeito do ON DELETE CASCADE dos bancos SQL: a MIA some junto com a empresa.
  const miaEmpresaExcluir = (empresa) => { acessos.delete(empresa); conversas.delete(empresa); acoes.delete(empresa); apagados.delete(empresa); };
  return { ops, miaEmpresaExcluir };
}
