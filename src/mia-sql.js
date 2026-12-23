// MIA (feature 008): operações de banco em SQL, compartilhadas por SQLite e D1 (mesmo dialeto, tabelas de db/migrations/0010).
// Sem Node. Recebe os mesmos ajudantes que `operacoesAcessoSql` (obter, listar, gravar) mais `lote`, que roda vários comandos
// juntos (D1: db.batch; SQLite: transação). Toda consulta é filtrada por empresa e usa a janela de dias (de, ate) em `dia`.
// A versão em memória (src/mia-memoria.js) tem os mesmos efeitos e a mesma ordenação, e os testes rodam o mesmo contrato nas duas.
import { LIMITES } from './mia.js';

// WHERE comum: empresa, janela de dias e, se vier, canal e desfecho. `c` é o apelido de mia_conversas.
function filtro(empresa, { de, ate: fim, canal, desfecho, motivo }) {
  const onde = ['c.empresa_id = ?', 'c.dia >= ?', 'c.dia <= ?'];
  const args = [empresa, de, fim];
  if (canal) { onde.push('c.canal = ?'); args.push(canal); }
  if (desfecho) { onde.push('c.desfecho = ?'); args.push(desfecho); }
  if (motivo) { onde.push('c.motivo = ?'); args.push(motivo); }
  return { onde: onde.join(' AND '), args };
}

const acessoDe = (l) => l && ({ ativo: Boolean(l.ativo), retencaoDias: l.retencao_dias, salt: l.salt, liberadoEm: l.liberado_em ?? null, liberadoPor: l.liberado_por ?? null });
const acaoDe = (l) => l && ({ id: l.id, motivo: l.motivo ?? null, descricao: l.descricao, responsavel: l.responsavel ?? null, status: l.status,
  criadaEm: l.criada_em, concluidaEm: l.concluida_em ?? null });
const conversaDe = (l) => ({ id: l.conversa_id, canal: l.canal, inicio: l.inicio, fim: l.fim ?? null, dia: l.dia, mensagens: l.mensagens,
  desfecho: l.desfecho, motivo: l.motivo ?? null, resumo: l.resumo ?? null, contatoFinal: l.contato_final ?? '' });

const parametroDe = (l) => ({ id: l.parametro_id, nome: l.nome, pergunta: l.pergunta, tipo: l.tipo, opcoes: JSON.parse(l.opcoes), ativo: Boolean(l.ativo),
  temRespostas: Boolean(l.tem) });
const numeroDoId = (id) => { const m = /^p(\d+)$/.exec(id); return m ? Number(m[1]) : 0; };

const COLUNAS_ACAO = 'id, motivo, descricao, responsavel, status, criada_em, concluida_em';

export function operacoesMiaSql({ obter, listar, gravar, lote }) {
  // Sem `this`: o store do SQLite chama cada operação solta, dentro da fila.
  const acessoObter = async (empresa) =>
    acessoDe(await obter('SELECT ativo, retencao_dias, salt, liberado_em, liberado_por FROM mia_acesso WHERE empresa_id = ?', empresa));
  const parametrosListar = async (empresa) => (await listar(`SELECT p.parametro_id, p.nome, p.pergunta, p.tipo, p.opcoes, p.ativo,
      EXISTS (SELECT 1 FROM mia_respostas r WHERE r.empresa_id = p.empresa_id AND r.parametro_id = p.parametro_id) AS tem
    FROM mia_parametros p WHERE p.empresa_id = ? ORDER BY p.ordem`, empresa)).map(parametroDe);
  const vigiaObter = async (empresa) => {
    const l = await obter('SELECT ativo, inicio, fim, dias, intervalo_min, controle, proxima_em, rodada, rodada_ate, lido_ate, ultima_ok_em FROM mia_vigia WHERE empresa_id = ?', empresa);
    return l && { ativo: Boolean(l.ativo), inicio: l.inicio, fim: l.fim, dias: JSON.parse(l.dias), intervaloMin: l.intervalo_min, proximaEm: l.proxima_em ?? null,
      rodada: l.rodada ?? null, rodadaAte: l.rodada_ate ?? null, lidoAte: l.lido_ate ?? null, ultimaOkEm: l.ultima_ok_em ?? null, controle: l.controle };
  };
  return {
    miaAcessoObter: acessoObter,
    async miaAcessoDefinir(empresa, { ativo, retencaoDias, salt, em, por }) {
      await gravar(`INSERT INTO mia_acesso (empresa_id, ativo, retencao_dias, salt, liberado_em, liberado_por) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT (empresa_id) DO UPDATE SET ativo = excluded.ativo, retencao_dias = excluded.retencao_dias,
          liberado_em = excluded.liberado_em, liberado_por = excluded.liberado_por`,
      empresa, ativo ? 1 : 0, retencaoDias, salt, em, por);
      return acessoObter(empresa);
    },

    // conversas: já validadas e com `contatoHash` e `contatoFinal` no lugar do contato bruto. Reenviar a mesma id atualiza.
    async miaIngerir(empresa, todas, agoraIso) {
      // Contato apagado: ignora a conversa iniciada antes ou no instante do pedido (comparação por instante, não por texto).
      const hashes = [...new Set(todas.map((c) => c.contatoHash))];
      const apagados = new Map();
      if (hashes.length) {
        for (const l of await listar(`SELECT contato_hash, apagado_em FROM mia_apagados WHERE empresa_id = ?
          AND contato_hash IN (${hashes.map(() => '?').join(', ')})`, empresa, ...hashes)) apagados.set(l.contato_hash, Date.parse(l.apagado_em));
      }
      const conversas = todas.filter((c) => !(apagados.has(c.contatoHash) && Date.parse(c.inicio) <= apagados.get(c.contatoHash)));
      if (!conversas.length) return { criadas: 0, atualizadas: 0 };
      const ids = conversas.map((c) => c.id);
      const existentes = new Set((await listar(`SELECT conversa_id FROM mia_conversas WHERE empresa_id = ?
        AND conversa_id IN (${ids.map(() => '?').join(', ')})`, empresa, ...ids)).map((l) => l.conversa_id));
      const comandos = [];
      for (const c of conversas) {
        comandos.push([`INSERT INTO mia_conversas (empresa_id, conversa_id, canal, inicio, fim, dia, mensagens, desfecho, motivo, resumo,
            contato_hash, contato_final, atualizada_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT (empresa_id, conversa_id) DO UPDATE SET canal = excluded.canal, inicio = excluded.inicio, fim = excluded.fim,
            dia = excluded.dia, mensagens = excluded.mensagens, desfecho = excluded.desfecho, motivo = excluded.motivo,
            resumo = excluded.resumo, contato_hash = excluded.contato_hash, contato_final = excluded.contato_final,
            atualizada_em = excluded.atualizada_em`,
        empresa, c.id, c.canal, c.inicio, c.fim, c.dia, c.mensagens, c.desfecho, c.motivo, c.resumo, c.contatoHash, c.contatoFinal, agoraIso]);
        comandos.push(['DELETE FROM mia_termos WHERE empresa_id = ? AND conversa_id = ?', empresa, c.id]);
        // 20 termos por instrução: o D1 aceita no máximo 100 valores por comando (20 x 4 = 80).
        for (let i = 0; i < c.termos.length; i += 20) {
          const parte = c.termos.slice(i, i + 20);
          comandos.push([`INSERT INTO mia_termos (empresa_id, conversa_id, termo, n) VALUES ${parte.map(() => '(?, ?, ?, ?)').join(', ')}`,
            ...parte.flatMap((t) => [empresa, c.id, t.termo, t.n])]);
        }
        // Campo `respostas` presente (até {}) substitui todas; ausente preserva. Ids que não existem na empresa são ignorados.
        if (c.respostas !== undefined) {
          comandos.push(['DELETE FROM mia_respostas WHERE empresa_id = ? AND conversa_id = ?', empresa, c.id]);
          for (const [pid, valor] of Object.entries(c.respostas ?? {})) {
            comandos.push([`INSERT INTO mia_respostas (empresa_id, conversa_id, parametro_id, valor)
              SELECT p.empresa_id, ?, p.parametro_id, ? FROM mia_parametros p WHERE p.empresa_id = ? AND p.parametro_id = ?`, c.id, String(valor), empresa, pid]);
          }
        }
      }
      await lote(comandos);
      return { criadas: conversas.length - existentes.size, atualizadas: existentes.size };
    },

    // Apaga até `maximo` conversas mais velhas que o dia limite (retenção). Devolve quantas.
    async miaRetencaoAplicar(empresa, diaLimite, maximo = LIMITES.retencaoPorChamada, agoraIso = new Date().toISOString()) {
      await gravar('DELETE FROM mia_apagados WHERE empresa_id = ? AND apagado_em < ?', empresa,
        new Date(Date.parse(agoraIso) - LIMITES.apagadosDias * 86400000).toISOString());
      const velhas = `SELECT conversa_id FROM mia_conversas WHERE empresa_id = ? AND dia < ? ORDER BY dia, conversa_id LIMIT ?`;
      const r = await lote([
        [`DELETE FROM mia_respostas WHERE empresa_id = ? AND conversa_id IN (${velhas})`, empresa, empresa, diaLimite, maximo],
        [`DELETE FROM mia_termos WHERE empresa_id = ? AND conversa_id IN (${velhas})`, empresa, empresa, diaLimite, maximo],
        [`DELETE FROM mia_conversas WHERE empresa_id = ? AND conversa_id IN (${velhas})`, empresa, empresa, diaLimite, maximo],
      ]);
      return r[2];
    },
    // Apaga e registra o pedido na mesma transação, mesmo sem conversa. Apagar de novo avança apagado_em.
    async miaContatoApagar(empresa, contatoHash, agoraIso = new Date().toISOString()) {
      const dele = 'SELECT conversa_id FROM mia_conversas WHERE empresa_id = ? AND contato_hash = ?';
      const r = await lote([
        [`DELETE FROM mia_respostas WHERE empresa_id = ? AND conversa_id IN (${dele})`, empresa, empresa, contatoHash],
        [`DELETE FROM mia_termos WHERE empresa_id = ? AND conversa_id IN (${dele})`, empresa, empresa, contatoHash],
        ['DELETE FROM mia_conversas WHERE empresa_id = ? AND contato_hash = ?', empresa, contatoHash],
        [`INSERT INTO mia_apagados (empresa_id, contato_hash, apagado_em) VALUES (?, ?, ?)
          ON CONFLICT (empresa_id, contato_hash) DO UPDATE SET apagado_em = excluded.apagado_em`, empresa, contatoHash, agoraIso],
      ]);
      return r[2];
    },

    // Maior atualizada_em da empresa inteira (sem período nem canal); null sem conversa.
    async miaUltimaRecebida(empresa) {
      const l = await obter('SELECT MAX(atualizada_em) AS ultima FROM mia_conversas WHERE empresa_id = ?', empresa);
      return l?.ultima ?? null;
    },

    async miaFunil(empresa, periodo) {
      const f = filtro(empresa, periodo);
      const linhas = await listar(`SELECT c.desfecho, COUNT(*) AS n FROM mia_conversas c WHERE ${f.onde} GROUP BY c.desfecho`, ...f.args);
      const por = Object.fromEntries(linhas.map((l) => [l.desfecho, l.n]));
      const funil = { concluiu: por.concluiu ?? 0, desistiu: por.desistiu ?? 0, reclamou: por.reclamou ?? 0, emAndamento: por.em_andamento ?? 0 };
      return { total: funil.concluiu + funil.desistiu + funil.reclamou + funil.emAndamento, ...funil };
    },
    async miaCanais(empresa, periodo) {
      const f = filtro(empresa, periodo);
      return (await listar(`SELECT c.canal, COUNT(*) AS total FROM mia_conversas c WHERE ${f.onde} GROUP BY c.canal ORDER BY total DESC, c.canal`, ...f.args))
        .map((l) => ({ canal: l.canal, total: l.total }));
    },
    async miaSerie(empresa, periodo) {
      const f = filtro(empresa, periodo);
      return (await listar(`SELECT c.dia, COUNT(*) AS conversas, COALESCE(SUM(c.mensagens), 0) AS mensagens FROM mia_conversas c
        WHERE ${f.onde} GROUP BY c.dia ORDER BY c.dia`, ...f.args)).map((l) => ({ dia: l.dia, conversas: l.conversas, mensagens: l.mensagens }));
    },
    // novos = contatos cuja primeira conversa de toda a base cai no período; recorrentes = os demais que falaram no período.
    async miaUsuarios(empresa, periodo) {
      const f = filtro(empresa, periodo);
      const base = `SELECT c.contato_hash, COUNT(*) AS conversas, COALESCE(SUM(c.mensagens), 0) AS mensagens, MAX(c.contato_final) AS final,
        (SELECT MIN(p.dia) FROM mia_conversas p WHERE p.empresa_id = c.empresa_id AND p.contato_hash = c.contato_hash) AS primeira
        FROM mia_conversas c WHERE ${f.onde} GROUP BY c.contato_hash`;
      const resumo = await obter(`SELECT COUNT(*) AS distintos, COALESCE(SUM(CASE WHEN primeira >= ? THEN 1 ELSE 0 END), 0) AS novos FROM (${base})`,
        periodo.de, ...f.args);
      const ranking = await listar(`${base} ORDER BY conversas DESC, mensagens DESC, c.contato_hash LIMIT ?`, ...f.args, LIMITES.rankingUsuarios);
      return { distintos: resumo.distintos, novos: resumo.novos, recorrentes: resumo.distintos - resumo.novos,
        ranking: ranking.map((l) => ({ contatoFinal: l.final ?? '', conversas: l.conversas, mensagens: l.mensagens })) };
    },
    async miaPalavras(empresa, periodo, limite = LIMITES.palavrasPadrao) {
      const f = filtro(empresa, periodo);
      return (await listar(`SELECT t.termo, SUM(t.n) AS total FROM mia_termos t
        JOIN mia_conversas c ON c.empresa_id = t.empresa_id AND c.conversa_id = t.conversa_id
        WHERE ${f.onde} GROUP BY t.termo ORDER BY total DESC, t.termo LIMIT ?`, ...f.args, limite)).map((l) => ({ termo: l.termo, total: l.total }));
    },
    // Ranking de motivos de um desfecho (desistiu ou reclamou). O motivo já vem na forma canônica (motivoCanonico).
    async miaMotivos(empresa, periodo, desfecho) {
      const f = filtro(empresa, { ...periodo, desfecho });
      return (await listar(`SELECT c.motivo AS motivo, COUNT(*) AS total FROM mia_conversas c WHERE ${f.onde} AND c.motivo IS NOT NULL
        GROUP BY c.motivo ORDER BY total DESC, c.motivo LIMIT 50`, ...f.args)).map((l) => ({ motivo: l.motivo, total: l.total }));
    },
    async miaConversasListar(empresa, periodo, { limite = LIMITES.paginaConversas, deslocamento = 0 } = {}) {
      const f = filtro(empresa, periodo);
      const { n } = await obter(`SELECT COUNT(*) AS n FROM mia_conversas c WHERE ${f.onde}`, ...f.args);
      const linhas = await listar(`SELECT c.conversa_id, c.canal, c.inicio, c.fim, c.dia, c.mensagens, c.desfecho, c.motivo, c.resumo, c.contato_final
        FROM mia_conversas c WHERE ${f.onde} ORDER BY c.inicio DESC, c.conversa_id LIMIT ? OFFSET ?`, ...f.args, limite, deslocamento);
      return { total: n, itens: linhas.map(conversaDe) };
    },

    // Parâmetros da empresa, na ordem salva. temRespostas = há ao menos uma resposta guardada.
    miaParametrosListar: parametrosListar,
    // lista: parâmetros já validados, na ordem final. Sem id = novo (p<n+1> da sequência); id ausente = excluído com as respostas.
    // Leituras antes, escritas num lote só (atômico). Nada é gravado quando ok é false.
    async miaParametrosSalvar(empresa, lista, agoraIso) {
      if (lista.length > LIMITES.parametrosMax) return { ok: false, motivo: 'limite' };
      const atuais = await parametrosListar(empresa);
      const porId = new Map(atuais.map((p) => [p.id, p]));
      for (const p of lista) {
        if (p.id === undefined || p.id === null) continue;
        const antes = porId.get(p.id);
        if (!antes) return { ok: false, motivo: 'id_desconhecido', id: p.id };
        if (antes.temRespostas && (antes.tipo !== p.tipo || JSON.stringify(antes.opcoes) !== JSON.stringify(p.opcoes ?? []))) return { ok: false, motivo: 'tem_respostas', id: p.id };
      }
      const seq = await obter('SELECT ultimo FROM mia_parametros_seq WHERE empresa_id = ?', empresa);
      let ultimo = Math.max(seq?.ultimo ?? 0, ...atuais.map((p) => numeroDoId(p.id)));
      const mantidos = new Set(lista.map((p) => p.id).filter((id) => id !== undefined && id !== null));
      const comandos = [];
      for (const p of atuais) {
        if (mantidos.has(p.id)) continue;
        comandos.push(['DELETE FROM mia_respostas WHERE empresa_id = ? AND parametro_id = ?', empresa, p.id]);
        comandos.push(['DELETE FROM mia_parametros WHERE empresa_id = ? AND parametro_id = ?', empresa, p.id]);
      }
      lista.forEach((p, i) => {
        const opcoes = JSON.stringify(p.opcoes ?? []);
        if (p.id === undefined || p.id === null) {
          ultimo += 1;
          comandos.push([`INSERT INTO mia_parametros (empresa_id, parametro_id, nome, pergunta, tipo, opcoes, ativo, ordem, criado_em)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, empresa, `p${ultimo}`, p.nome, p.pergunta, p.tipo, opcoes, p.ativo ? 1 : 0, i, agoraIso]);
        } else {
          comandos.push(['UPDATE mia_parametros SET nome = ?, pergunta = ?, tipo = ?, opcoes = ?, ativo = ?, ordem = ? WHERE empresa_id = ? AND parametro_id = ?',
            p.nome, p.pergunta, p.tipo, opcoes, p.ativo ? 1 : 0, i, empresa, p.id]);
        }
      });
      comandos.push(['INSERT INTO mia_parametros_seq (empresa_id, ultimo) VALUES (?, ?) ON CONFLICT (empresa_id) DO UPDATE SET ultimo = MAX(ultimo, excluded.ultimo)', empresa, ultimo]);
      await lote(comandos);
      return { ok: true, parametros: await parametrosListar(empresa) };
    },
    // Contagem por parâmetro no período (mesmo filtro dos outros mia*). Inativo só aparece se tiver resposta no período.
    // Poucas consultas por chamada (limite da D1): parâmetros, totais, valores e as últimas de texto.
    async miaRespostasResumo(empresa, periodo, { ultimas = 10 } = {}) {
      const f = filtro(empresa, periodo);
      const dos = `FROM mia_respostas r JOIN mia_conversas c ON c.empresa_id = r.empresa_id AND c.conversa_id = r.conversa_id WHERE ${f.onde}`;
      const parametros = await listar(`SELECT p.parametro_id, p.nome, p.pergunta, p.tipo, p.opcoes, p.ativo, 0 AS tem FROM mia_parametros p WHERE p.empresa_id = ? ORDER BY p.ordem`, empresa);
      const totais = new Map((await listar(`SELECT r.parametro_id, COUNT(*) AS n ${dos} GROUP BY r.parametro_id`, ...f.args)).map((l) => [l.parametro_id, l.n]));
      const valores = await listar(`SELECT r.parametro_id, r.valor, COUNT(*) AS n ${dos} AND r.parametro_id IN
        (SELECT parametro_id FROM mia_parametros WHERE empresa_id = ? AND tipo <> 'texto') GROUP BY r.parametro_id, r.valor ORDER BY n DESC, r.valor`, ...f.args, empresa);
      const textos = await listar(`SELECT parametro_id, valor, dia FROM (SELECT r.parametro_id, r.valor, c.dia, ROW_NUMBER() OVER
        (PARTITION BY r.parametro_id ORDER BY c.dia DESC, c.inicio DESC, c.conversa_id DESC) AS pos ${dos} AND r.parametro_id IN
        (SELECT parametro_id FROM mia_parametros WHERE empresa_id = ? AND tipo = 'texto')) WHERE pos <= ? ORDER BY parametro_id, pos`, ...f.args, empresa, ultimas);
      return parametros.filter((p) => p.ativo || totais.has(p.parametro_id)).map((p) => {
        const base = { id: p.parametro_id, nome: p.nome, tipo: p.tipo, ativo: Boolean(p.ativo), respondidas: totais.get(p.parametro_id) ?? 0 };
        if (p.tipo === 'texto') return { ...base, ultimas: textos.filter((t) => t.parametro_id === p.parametro_id).map((t) => ({ valor: t.valor, dia: t.dia })) };
        return { ...base, valores: valores.filter((v) => v.parametro_id === p.parametro_id).map((v) => ({ valor: v.valor, n: v.n })) };
      });
    },

    // MIA Vigia. Sem registro: null (a rota aplica o padrão). O cálculo de horário fica fora do banco.
    miaVigiaObter: vigiaObter,
    // Cria ou atualiza a configuração; zera só proxima_em e preserva rodada, rodada_ate, lido_ate e ultima_ok_em. Soma 1 ao controle.
    async miaVigiaSalvar(empresa, { ativo, inicio, fim, dias, intervaloMin }) {
      await gravar(`INSERT INTO mia_vigia (empresa_id, ativo, inicio, fim, dias, intervalo_min, controle, proxima_em) VALUES (?, ?, ?, ?, ?, ?, 1, NULL)
        ON CONFLICT (empresa_id) DO UPDATE SET ativo = excluded.ativo, inicio = excluded.inicio, fim = excluded.fim, dias = excluded.dias,
          intervalo_min = excluded.intervalo_min, proxima_em = NULL, controle = mia_vigia.controle + 1`, empresa, ativo ? 1 : 0, inicio, fim, JSON.stringify(dias), intervaloMin);
      return vigiaObter(empresa);
    },
    // Uma única gravação condicional: só grava se o controle atual for igual ao recebido (soma 1). controle 0 = sem registro: cria com a
    // configuração padrão; se outra chamada criou antes, false. rodada null (fora do horário): grava só proxima_em, mantém rodada e rodada_ate.
    async miaVigiaReservar(empresa, { controle, proximaEm, rodada = null, rodadaAte = null }) {
      let mudou;
      if (controle === 0) {
        mudou = await gravar(`INSERT INTO mia_vigia (empresa_id, controle, proxima_em, rodada, rodada_ate) VALUES (?, 1, ?, ?, ?)
          ON CONFLICT (empresa_id) DO NOTHING`, empresa, proximaEm, rodada, rodada ? rodadaAte : null);
      } else if (rodada) {
        mudou = await gravar('UPDATE mia_vigia SET proxima_em = ?, rodada = ?, rodada_ate = ?, controle = controle + 1 WHERE empresa_id = ? AND controle = ?',
          proximaEm, rodada, rodadaAte, empresa, controle);
      } else {
        mudou = await gravar('UPDATE mia_vigia SET proxima_em = ?, controle = controle + 1 WHERE empresa_id = ? AND controle = ?', proximaEm, empresa, controle);
      }
      return mudou === 1;
    },
    // Só a rodada atual (outra, ou sem registro: false, sem gravar). ok: lido_ate = rodada_ate e ultima_ok_em = em. Sem ok: true, nada muda.
    // Rodada já concluída: true sem mudar nada. Não apaga a rodada: repetir o fim é inofensivo.
    async miaVigiaConcluir(empresa, { rodada, ok, em }) {
      if (!rodada) return false;
      // Já concluída (lido_ate = rodada_ate): true sem mudar nada, nem ultima_ok_em.
      if (ok && await gravar('UPDATE mia_vigia SET lido_ate = rodada_ate, ultima_ok_em = ? WHERE empresa_id = ? AND rodada = ? AND lido_ate IS NOT rodada_ate', em, empresa, rodada) === 1) return true;
      return Boolean(await obter('SELECT 1 AS x FROM mia_vigia WHERE empresa_id = ? AND rodada = ?', empresa, rodada));
    },

    async miaAcaoCriar(empresa, { id, motivo, descricao, responsavel, criadaEm }) {
      await gravar(`INSERT INTO mia_acoes (id, empresa_id, motivo, descricao, responsavel, status, criada_em) VALUES (?, ?, ?, ?, ?, 'aberta', ?)`,
        id, empresa, motivo ?? null, descricao, responsavel ?? null, criadaEm);
      return acaoDe(await obter(`SELECT ${COLUNAS_ACAO} FROM mia_acoes WHERE empresa_id = ? AND id = ?`, empresa, id));
    },
    async miaAcaoListar(empresa) {
      return (await listar(`SELECT ${COLUNAS_ACAO} FROM mia_acoes WHERE empresa_id = ? ORDER BY CASE status WHEN 'aberta' THEN 0 ELSE 1 END, criada_em DESC, id`, empresa)).map(acaoDe);
    },
    async miaAcaoAtualizar(empresa, id, { descricao, motivo, responsavel, status, concluidaEm }) {
      const atual = acaoDe(await obter(`SELECT ${COLUNAS_ACAO} FROM mia_acoes WHERE empresa_id = ? AND id = ?`, empresa, id));
      if (!atual) return null;
      const novo = { descricao: descricao ?? atual.descricao, motivo: motivo !== undefined ? motivo : atual.motivo,
        responsavel: responsavel !== undefined ? responsavel : atual.responsavel, status: status ?? atual.status };
      const concluida = novo.status === 'feita' ? (atual.status === 'feita' ? atual.concluidaEm : concluidaEm) : null;
      await gravar(`UPDATE mia_acoes SET descricao = ?, motivo = ?, responsavel = ?, status = ?, concluida_em = ? WHERE empresa_id = ? AND id = ?`,
        novo.descricao, novo.motivo, novo.responsavel, novo.status, concluida, empresa, id);
      return { ...atual, ...novo, concluidaEm: concluida };
    },
    async miaAcaoContagem(empresa) {
      const l = await listar('SELECT status, COUNT(*) AS n FROM mia_acoes WHERE empresa_id = ? GROUP BY status', empresa);
      const por = Object.fromEntries(l.map((x) => [x.status, x.n]));
      return { abertas: por.aberta ?? 0, feitas: por.feita ?? 0 };
    },
  };
}
