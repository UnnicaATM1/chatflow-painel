// Repositório Postgres (TASK-005, etapa D+E): mesma interface async dos repositórios memória, SQLite e D1.
// Esquema em db/postgres/migrations: `empresas` (dados de negócio, empresa_id) e `workspaces` (unidade de login: membros,
// convites, sessões e tentativas por workspace_id). Ver 0008 e docs/contrato-acesso.md (versão 2).
//
// Transação real (BEGIN/COMMIT), ao contrário da revisão global do D1. O que o banco decide sozinho:
//  - sobreposição de mesas: EXCLUDE reservas_sem_sobreposicao (23P01);
//  - código de reserva emitido uma vez: gatilho reservas_registrar_codigo (23505);
//  - histórico só aceita inserção: gatilhos de UPDATE, DELETE e TRUNCATE.
// Um conflito entre duas transações (23P01, 23505, 40001, 40P01) refaz a operação do começo, que então enxerga
// a gravação da outra e responde conflito pelo caminho normal.
//
// O repositório não abre conexão por conta própria: recebe um `executor` ({ query, transaction, fechar }).
// src/postgres/driver-pg.js cria o de produção (pacote `pg`, URL só por variável de ambiente); os testes locais
// usam o PGlite (tests/auxiliar/postgres.cjs). Este arquivo nunca registra a URL de conexão.
//
// Anexos do conhecimento ficam fora do banco (a tabela recusa base64). `bucket` tem a mesma forma do R2 usado
// pelo D1: put(chave, bytes), get(chave) -> { arrayBuffer() } | null, delete(chave).
import { gerarCodigoReserva, plataformaWeb } from '../plataforma.js';
import { IDEMPOTENCIA_MAX_PADRAO, IDEMPOTENCIA_TTL_PADRAO_MS } from '../repositorio.js';
import { prepararReservaSemeada } from '../reservas.js';
import { fusoDe, instanteNoFuso, minutosAbsolutos, parede, validarFormatos } from '../tempo.js';
import { credencialDeAcesso, emailDeAcesso, idDeWorkspace, listaDeIds, membroCompleto, membroPublico } from '../acesso.js';
import { camadaDoPapel, papelDaCamada } from './camadas.js';

const MODULOS = { reservas: true, conhecimento: true };
const CONFLITO = { ok: false, motivo: 'conflito' };
const TENTATIVAS = 5;
// Erros que significam "outra transação chegou antes": refazer a operação inteira.
const REFAZER = new Set(['23P01', '23505', '40001', '40P01']);
const COLUNAS_RESERVA = `codigo AS id, empresa_id AS "empresaId", mesa_id AS "mesaId", ambiente, data, horario, pessoas,
  inicio, fim, status, nome_cliente AS "nomeCliente", contato, observacao, criada_em AS "criadaEm"`;
const COLUNAS_GRAVACAO = 'id, empresa_id, codigo, mesa_id, ambiente, data, horario, pessoas, inicio, fim, status, nome_cliente, contato, observacao, criada_em';
const MESA_EXISTE = `EXISTS (SELECT 1 FROM mesas m JOIN ambientes a ON a.id = m.ambiente_id AND a.empresa_id = m.empresa_id
  WHERE m.empresa_id = ? AND m.mesa_id = ? AND (?::text IS NULL OR a.nome = ?))`;

const NAO_SUPORTADO = () => Object.assign(
  new Error('usuários e sessões ainda não estão disponíveis no modo Postgres (o fluxo novo usa os membros por workspace)'),
  { codigo: 501 });

// `?` -> `$n`. Nenhum SQL deste arquivo usa `?` como operador do Postgres.
function numerar(sql) {
  let n = 0;
  return sql.replace(/\?/g, () => `$${++n}`);
}

const COLUNAS_MEMBRO = `id, email, nome, camada, ativo, senha_hash AS "senhaHash", senha_salt AS salt, senha_iteracoes AS iteracoes,
  ultimo_login AS "ultimoLogin"`;
const iso = (v) => (v instanceof Date ? v.toISOString() : v ?? null);
const numero = (v) => (v === null || v === undefined ? v : Number(v));
const json = (v) => (typeof v === 'string' ? JSON.parse(v) : v);

function lerReserva(linha) {
  if (!linha) return null;
  const { nomeCliente, contato, observacao, ...reserva } = linha;
  reserva.inicio = Number(reserva.inicio);
  reserva.fim = Number(reserva.fim);
  if (nomeCliente !== null) reserva.nomeCliente = nomeCliente;
  if (contato !== null) reserva.contato = contato;
  if (observacao != null) reserva.observacao = observacao;
  return reserva;
}

function congelar(objeto) {
  if (objeto && typeof objeto === 'object') {
    Object.values(objeto).forEach(congelar);
    Object.freeze(objeto);
  }
  return objeto;
}

const lerEvento = (linha) => linha ? congelar({ seq: Number(linha.seq), ...json(linha.evento) }) : null;
const lerMesa = ({ mesa_id, capacidade, reservavel, descricao }) =>
  ({ id: mesa_id, capacidade, reservavel: Boolean(reservavel), ...(descricao ? { descricao } : {}) });

// Bucket em memória (testes e desenvolvimento). Em produção, injete um com armazenamento durável.
export function criarBucketMemoria() {
  const objetos = new Map();
  return {
    async put(chave, bytes) { objetos.set(chave, new Uint8Array(bytes)); },
    async get(chave) {
      const bytes = objetos.get(chave);
      return bytes ? { arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) } : null;
    },
    async delete(chave) { objetos.delete(chave); },
    get tamanho() { return objetos.size; },
  };
}

export function criarRepositorioPostgres({ executor: ex, plat, sink, bucket = criarBucketMemoria(), fuso,
  idempotenciaTtlMs, idempotenciaMax } = {}) {
  if (!ex) throw new Error('criarRepositorioPostgres precisa de um executor');
  const p = plat || plataformaWeb();
  const ttl = idempotenciaTtlMs > 0 ? Math.ceil(idempotenciaTtlMs) : IDEMPOTENCIA_TTL_PADRAO_MS;
  const teto = idempotenciaMax > 0 ? Math.floor(idempotenciaMax) : IDEMPOTENCIA_MAX_PADRAO;
  const boot = p.uuid();

  async function apagarArquivo(chave) {
    try { await bucket.delete(chave); } catch { /* órfão: a limpeza pode ser refeita à parte */ }
  }

  // Executa `executar(fachada)` numa transação (SERIALIZABLE para escrita, REPEATABLE READ somente leitura para leitura).
  async function transacionar(executar, { leitura = false } = {}) {
    for (let tentativa = 1; ; tentativa++) {
      const tx = { eventos: [], enviados: [], descartar: [] };
      let resposta;
      try {
        resposta = await ex.transaction(async (cx) => {
          // Leitura: retrato estável de várias tabelas. Escrita: SERIALIZABLE, porque várias operações leem, decidem e
          // gravam (mesclar JSON, checar reserva ativa antes de remover mesa, contar itens); a recusa (40001) é refeita.
          await cx.query(leitura ? 'SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY' : 'SET TRANSACTION ISOLATION LEVEL SERIALIZABLE');
          return executar(fachada(cx, tx));
        });
      } catch (erro) {
        await Promise.all(tx.enviados.map(apagarArquivo));
        if (REFAZER.has(erro?.code) && tentativa < TENTATIVAS) continue;
        throw erro;
      }
      await Promise.all(tx.descartar.map(apagarArquivo));
      if (sink) for (const evento of tx.eventos) sink(evento);
      return resposta;
    }
  }

  function fachada(cx, tx) {
    const consultar = async (sql, args) => cx.query(numerar(sql), args);
    const obter = async (sql, ...args) => (await consultar(sql, args)).rows[0] ?? null;
    const listar = async (sql, ...args) => (await consultar(sql, args)).rows;
    const gravar = async (sql, ...args) => (await consultar(sql, args)).rowCount;

    const obterReserva = async (empresa, id) => lerReserva(await obter(
      `SELECT ${COLUNAS_RESERVA} FROM reservas WHERE empresa_id = ? AND codigo = ?`, empresa, id));
    const empresasDoMembro = async (workspace, id) => (await listar(`SELECT me.empresa_id AS id FROM membro_empresas me
      JOIN empresas e ON e.id = me.empresa_id WHERE me.workspace_id = ? AND me.membro_id = ? ORDER BY e.ordem`, workspace, id)).map((l) => l.id);
    async function acessoSessaoComMembro(tokenHash) {
      const linhas = await listar(`SELECT s.workspace_id, s.membro_id, s.email, s.camada, s.criada_em, s.expira_em,
        s.reautenticado_em, m.id AS membro, m.nome, m.ativo, e.id AS empresa
        FROM sessoes s LEFT JOIN membros m ON m.workspace_id = s.workspace_id AND m.id = s.membro_id
        LEFT JOIN empresas e ON e.workspace_id = s.workspace_id AND (s.camada = ? OR EXISTS (
          SELECT 1 FROM membro_empresas me WHERE me.workspace_id = s.workspace_id AND me.membro_id = m.id AND me.empresa_id = e.id))
        WHERE s.token_hash = ? AND s.expira_em > ?::timestamptz ORDER BY e.ordem`,
        camadaDoPapel('adm'), tokenHash, new Date(p.agora()).toISOString());
      const l = linhas[0];
      if (!l) return null;
      const empresas = linhas.filter((r) => r.empresa != null).map((r) => r.empresa);
      const sessao = { workspaceId: l.workspace_id, membroId: l.membro_id, email: l.email, nome: l.nome ?? l.email,
        papel: papelDaCamada(l.camada), empresas, criadaEm: iso(l.criada_em), expiraEm: iso(l.expira_em), reautenticadoEm: iso(l.reautenticado_em) };
      return { sessao, membro: l.membro == null ? null : { id: l.membro, nome: l.nome, ativo: Boolean(l.ativo) } };
    }
    const paraMembro = (l, empresas) => l && membroCompleto({ ...l, papel: papelDaCamada(l.camada), ultimoLogin: iso(l.ultimoLogin), empresas });
    const lerMembro = async (workspace, id) => {
      const l = await obter(`SELECT ${COLUNAS_MEMBRO} FROM membros WHERE workspace_id = ? AND id = ?`, workspace, id);
      return l && paraMembro(l, await empresasDoMembro(workspace, id));
    };
    const foraDoWorkspace = async (workspace, ids) => {
      for (const empresa of ids) if (!(await obter('SELECT 1 AS um FROM empresas WHERE id = ? AND workspace_id = ?', empresa, workspace))) return true;
      return false;
    };
    const gravarEmpresas = async (workspace, id, ids) => {
      await gravar('DELETE FROM membro_empresas WHERE workspace_id = ? AND membro_id = ?', workspace, id);
      for (const empresa of ids) await gravar('INSERT INTO membro_empresas (workspace_id, membro_id, empresa_id) VALUES (?, ?, ?) ON CONFLICT DO NOTHING', workspace, id, empresa);
    };
    // Mover a empresa de workspace apaga as permissões dela (a FK composta exige o mesmo workspace).
    const definirWorkspace = async (empresa, workspaceId) => {
      const atual = await obter('SELECT workspace_id AS ws FROM empresas WHERE id = ?', empresa);
      if (!atual) return { erro: 'nao_encontrado' };
      const novo = idDeWorkspace(workspaceId);
      if (novo !== null && !(await obter('SELECT 1 AS um FROM workspaces WHERE id = ?', novo))) return { erro: 'workspace_inexistente' };
      if ((atual.ws ?? null) !== novo) {
        await gravar('DELETE FROM membro_empresas WHERE empresa_id = ?', empresa);
        await gravar('UPDATE empresas SET workspace_id = ? WHERE id = ?', novo, empresa);
      }
      return { ok: true };
    };
    const mesaExiste = async (empresa, mesaId, ambiente) =>
      Boolean(await obter(`SELECT 1 AS um WHERE ${MESA_EXISTE}`, empresa, mesaId, ambiente ?? null, ambiente ?? null));
    const ocupada = async (empresa, mesaId, inicio, fim, ignorarId = null) => Boolean(await obter(
      `SELECT 1 AS um FROM reservas WHERE empresa_id = ? AND mesa_id = ? AND status = 'confirmada'
        AND codigo IS DISTINCT FROM ?::text AND fim > ? AND inicio < ? LIMIT 1`, empresa, mesaId, ignorarId, inicio, fim));

    function agoraEmMinutos() {
      const w = parede(p.agora(), fusoDe(fuso));
      return minutosAbsolutos(w.data, w.horario);
    }

    // Códigos das reservas ativas (confirmadas que ainda não terminaram no relógio de parede) nas mesas dadas.
    async function reservasAtivasDasMesas(empresa, mesaIds) {
      if (!mesaIds.length) return [];
      const linhas = await listar(`SELECT codigo FROM reservas WHERE empresa_id = ? AND mesa_id = ANY(?::text[])
        AND status = 'confirmada' AND fim > ?`, empresa, mesaIds, agoraEmMinutos());
      return linhas.map((l) => l.codigo).sort();
    }

    async function codigoNovo(empresa, usados = new Set()) {
      for (let i = 0; i < 128; i++) {
        const codigo = gerarCodigoReserva(p, (c) => usados.has(c));
        if (!(await obter('SELECT 1 AS um FROM reservas_codigos WHERE empresa_id = ? AND codigo = ?', empresa, codigo))) return codigo;
        usados.add(codigo);
      }
      throw new Error('não foi possível gerar um código de reserva único');
    }

    async function inserirReserva(empresa, reserva, codigo) {
      const { mesaId, ambiente, data, horario, pessoas, inicio, fim, status, nomeCliente, contato, observacao } = reserva;
      const id = codigo ?? await codigoNovo(empresa);
      await gravar(`INSERT INTO reservas (${COLUNAS_GRAVACAO}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        p.uuid(), empresa, id, mesaId, ambiente, data, horario, pessoas, inicio, fim, status, nomeCliente ?? null, contato ?? null, observacao || null, reserva.criadaEm ?? null);
      return id;
    }

    async function guardarArquivo(empresa, item) {
      if (typeof item.arquivo?.base64 !== 'string') return item;
      const { base64, ...arquivo } = item.arquivo;
      const chave = `empresas/${encodeURIComponent(empresa)}/conhecimento/${p.uuid()}`;
      tx.enviados.push(chave);
      await bucket.put(chave, p.base64Decodificar(base64));
      return { ...item, arquivo, arquivoChave: chave };
    }

    async function carregarItem({ arquivoChave, ...item }, incluirArquivo) {
      if (arquivoChave && incluirArquivo) {
        const arquivo = await bucket.get(arquivoChave);
        if (!arquivo) throw new Error('anexo de conhecimento ausente');
        item.arquivo.base64 = p.base64Codificar(new Uint8Array(await arquivo.arrayBuffer()));
      }
      return item;
    }

    const conhecimentoGuardado = async (empresa, id) => {
      const linha = await obter('SELECT item FROM conhecimento WHERE empresa_id = ? AND id = ?', empresa, id);
      return linha ? json(linha.item) : null;
    };
    const conhecimentoDaEmpresa = async (empresa) =>
      (await listar('SELECT item FROM conhecimento WHERE empresa_id = ? ORDER BY id', empresa)).map((l) => json(l.item));
    async function descartarArquivosDaEmpresa(empresa) {
      for (const { arquivoChave } of await conhecimentoDaEmpresa(empresa)) if (arquivoChave) tx.descartar.push(arquivoChave);
    }

    async function lerEmpresa(linha, incluirConhecimento) {
      if (!linha) return null;
      const { id, nome, agente, chave, modulos, prox_conhecimento, workspace_id } = linha;
      const layout = await listar(`SELECT a.id AS ambiente_id, a.nome, m.mesa_id, m.capacidade, m.reservavel, m.descricao
        FROM ambientes a LEFT JOIN mesas m ON m.ambiente_id = a.id AND m.empresa_id = a.empresa_id
        WHERE a.empresa_id = ? ORDER BY a.id, m.ordem`, id);
      const ambientes = new Map();
      for (const l of layout) {
        const chaveAmbiente = Number(l.ambiente_id);
        if (!ambientes.has(chaveAmbiente)) ambientes.set(chaveAmbiente, { nome: l.nome, mesas: [] });
        if (l.mesa_id !== null) ambientes.get(chaveAmbiente).mesas.push(lerMesa(l));
      }
      const conhecimento = [];
      if (incluirConhecimento) {
        for (const item of await conhecimentoDaEmpresa(id)) conhecimento.push(await carregarItem(item, true));
      }
      return { id, nome, agente: json(agente), ambientes: [...ambientes.values()], chave: json(chave),
        formatos: JSON.parse(linha.formatos), modulos: json(modulos), conhecimento, proxConhecimento: prox_conhecimento, workspaceId: workspace_id ?? null };
    }

    async function idemObter(empresa, chave) {
      const linha = await obter('SELECT resposta, criada_em FROM idempotencia WHERE empresa_id = ? AND chave = ?', empresa, chave);
      if (!linha) return null;
      const limite = p.agora() - ttl;
      if (Number(linha.criada_em) > limite) return json(linha.resposta);
      await gravar('DELETE FROM idempotencia WHERE empresa_id = ? AND chave = ? AND criada_em <= ?', empresa, chave, limite);
      return null;
    }

    async function idemGravar(empresa, chave, resposta) {
      const agora = p.agora();
      await gravar('DELETE FROM idempotencia WHERE empresa_id = ? AND (chave = ? OR criada_em <= ?)', empresa, chave, agora - ttl);
      await gravar('INSERT INTO idempotencia (empresa_id, chave, resposta, criada_em) VALUES (?, ?, ?, ?)',
        empresa, chave, JSON.stringify(resposta), agora);
      await gravar(`DELETE FROM idempotencia WHERE id IN (SELECT id FROM idempotencia WHERE empresa_id = ?
        ORDER BY criada_em DESC, id DESC OFFSET ?)`, empresa, teto);
    }

    async function acrescentarEvento(ev) {
      const evento = { boot, quando: new Date(p.agora()).toISOString(), ...JSON.parse(JSON.stringify(ev)) };
      const { empresaId, entidade, entidadeId, acao, refSeq } = evento;
      const { seq } = await obter(`INSERT INTO historico (empresa_id, entidade, entidade_id, acao, ref_seq, evento, ator_email, ator_nome)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING seq`, empresaId, entidade, entidadeId == null ? null : String(entidadeId), acao,
      refSeq ?? null, JSON.stringify(evento), evento.usuarioEmail ?? null, evento.usuarioNome ?? null);
      const resultado = congelar({ seq: Number(seq), ...evento });
      tx.eventos.push(resultado);
      return resultado;
    }

    async function inserirMesa(empresa, ambienteId, mesa) {
      await gravar('INSERT INTO mesas (empresa_id, ambiente_id, mesa_id, capacidade, reservavel, descricao) VALUES (?, ?, ?, ?, ?, ?)',
        empresa, ambienteId, mesa.id, mesa.capacidade, Boolean(mesa.reservavel), mesa.descricao || '');
    }

    const operacoes = {
      plat: p,

      // ---- empresas
      async empresaObter(id, { incluirConhecimento = true } = {}) {
        return lerEmpresa(await obter('SELECT * FROM empresas WHERE id = ?', id), incluirConhecimento);
      },
      async empresaListar({ incluirConhecimento = true } = {}) {
        const empresas = [];
        for (const linha of await listar('SELECT * FROM empresas ORDER BY ordem')) empresas.push(await lerEmpresa(linha, incluirConhecimento));
        return empresas;
      },
      async empresaListarDoWorkspace(workspaceId, { incluirConhecimento = true } = {}) {
        const lista = [];
        for (const linha of await listar('SELECT * FROM empresas WHERE workspace_id = ? ORDER BY ordem', idDeWorkspace(workspaceId))) lista.push(await lerEmpresa(linha, incluirConhecimento));
        return lista;
      },
      // workspaceId ausente preserva o vínculo. nicochatWorkspaceId é o vínculo antigo: o id vira workspace (nome = id).
      async empresaCriar({ id, nome, agente, ambientes, modulos, reservas = [], workspaceId, nicochatWorkspaceId }) {
        const finais = { ...MODULOS, ...(modulos || {}) };
        const compat = idDeWorkspace(nicochatWorkspaceId);
        const ws = idDeWorkspace(workspaceId) ?? compat;
        if (compat !== null) await gravar('INSERT INTO workspaces (id, nome) VALUES (?, ?) ON CONFLICT (id) DO NOTHING', compat, compat);
        else if (ws !== null && !(await obter('SELECT 1 AS um FROM workspaces WHERE id = ?', ws))) throw new Error('workspace inexistente');
        const antes = await obter('SELECT workspace_id FROM empresas WHERE id = ?', id);
        if (antes && ws !== null && antes.workspace_id !== ws) await gravar('DELETE FROM membro_empresas WHERE empresa_id = ?', id);
        await gravar(`INSERT INTO empresas (id, nome, nome_normalizado, agente, modulos, nicochat_workspace_id, workspace_id) VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT (id) DO UPDATE SET nome = excluded.nome, nome_normalizado = excluded.nome_normalizado,
          agente = excluded.agente, modulos = excluded.modulos, chave = NULL, prox_conhecimento = 1,
          nicochat_workspace_id = COALESCE(excluded.nicochat_workspace_id, empresas.nicochat_workspace_id),
          workspace_id = COALESCE(excluded.workspace_id, empresas.workspace_id)`,
        id, nome, nome.toLowerCase(), JSON.stringify(agente), JSON.stringify(finais), compat, ws);
        await gravar('DELETE FROM ambientes WHERE empresa_id = ?', id); // as mesas saem junto (ON DELETE CASCADE)
        await descartarArquivosDaEmpresa(id);
        await gravar('DELETE FROM conhecimento WHERE empresa_id = ?', id);
        for (const a of ambientes) {
          const { id: ambienteId } = await obter(`INSERT INTO ambientes (empresa_id, nome, nome_normalizado) VALUES (?, ?, ?) RETURNING id`,
            id, a.nome, a.nome.toLowerCase());
          for (const mesa of a.mesas) await inserirMesa(id, ambienteId, mesa);
        }
        const usados = new Set();
        for (const semente of reservas) {
          const codigo = await codigoNovo(id, usados);
          usados.add(codigo);
          await inserirReserva(id, prepararReservaSemeada(semente, ambientes), codigo);
        }
        return lerEmpresa(await obter('SELECT * FROM empresas WHERE id = ?', id), false);
      },
      async empresaProximoId() {
        let n = Number((await obter('SELECT COUNT(*) AS n FROM empresas')).n) + 1;
        while (await obter(`SELECT 1 AS um FROM empresas WHERE id = ? UNION ALL SELECT 1 FROM historico WHERE empresa_id = ? LIMIT 1`,
          `empresa_${n}`, `empresa_${n}`)) n++;
        return `empresa_${n}`;
      },
      async empresaNomeEmUso(nome, ignorarId) {
        return Boolean(await obter(`SELECT 1 AS um FROM empresas WHERE id IS DISTINCT FROM ?::text
          AND (nome_normalizado = ? OR nome = ?) LIMIT 1`, ignorarId ?? null, nome.toLowerCase(), nome));
      },
      async empresaRenomear(id, nome) {
        const { nome: antes } = await obter('SELECT nome FROM empresas WHERE id = ?', id);
        await gravar('UPDATE empresas SET nome = ?, nome_normalizado = ? WHERE id = ?', nome, nome.toLowerCase(), id);
        return { antes, depois: nome };
      },
      async empresaFormatosDefinir(id, formatos) {
        await gravar('UPDATE empresas SET formatos = ? WHERE id = ?', JSON.stringify(validarFormatos(formatos)), id);
      },
      async empresaModulosDefinir(id, modulos) {
        const atuais = await obter('SELECT modulos FROM empresas WHERE id = ?', id);
        const novos = { ...json(atuais.modulos), ...modulos };
        await gravar('UPDATE empresas SET modulos = ? WHERE id = ?', JSON.stringify(novos), id);
        return novos;
      },
      async agenteAtualizar(id, mudancas) {
        const atual = await obter('SELECT agente FROM empresas WHERE id = ?', id);
        await gravar('UPDATE empresas SET agente = ? WHERE id = ?', JSON.stringify({ ...json(atual.agente), ...mudancas }), id);
      },
      async chaveDefinir(id, chave) { await gravar('UPDATE empresas SET chave = ? WHERE id = ?', JSON.stringify(chave), id); },
      async chaveRemover(id) { await gravar('UPDATE empresas SET chave = NULL WHERE id = ?', id); },
      async empresaPorChaveHash(hash) {
        const e = await obter('SELECT id, chave_hash FROM empresas WHERE chave_hash = ? ORDER BY ordem LIMIT 1', hash);
        return e && p.iguaisTempoConstante(hash, e.chave_hash) ? e.id : null;
      },
      // Vínculo antigo (empresa = workspace do NicoChat): o id vira workspace (nome = id) e a empresa entra nele.
      async workspaceIdPorNicochat(nicochatWorkspaceId) {
        const v = idDeWorkspace(nicochatWorkspaceId);
        return v === null ? null : (await obter('SELECT id FROM workspaces WHERE id = ?', v))?.id ?? null;
      },
      async empresaNicochatObter(id) {
        return (await obter('SELECT workspace_id AS v FROM empresas WHERE id = ?', id))?.v ?? null; // o workspaceId da empresa
      },
      async empresaNicochatDefinir(id, nicochatWorkspaceId) {
        if (!(await obter('SELECT 1 AS um FROM empresas WHERE id = ?', id))) return { erro: 'nao_encontrado' };
        const valor = idDeWorkspace(nicochatWorkspaceId);
        if (valor !== null) await gravar('INSERT INTO workspaces (id, nome) VALUES (?, ?) ON CONFLICT (id) DO NOTHING', valor, valor);
        await definirWorkspace(id, valor);
        await gravar('UPDATE empresas SET nicochat_workspace_id = ? WHERE id = ?', valor, id);
        return { ok: true };
      },
      empresaWorkspaceDefinir: (empresa, workspaceId) => definirWorkspace(empresa, workspaceId),
      async empresaExcluir(id, evento) {
        await descartarArquivosDaEmpresa(id);
        await gravar('DELETE FROM empresas WHERE id = ?', id);
        return acrescentarEvento(evento);
      },

      // ---- ambientes e mesas
      async ambienteCriar(empresa, nome) {
        const n = await gravar(`INSERT INTO ambientes (empresa_id, nome, nome_normalizado) VALUES (?, ?, ?)
          ON CONFLICT (empresa_id, nome_normalizado) DO NOTHING`, empresa, nome, nome.toLowerCase());
        return n ? { ok: true } : { ok: false, motivo: 'duplicado' };
      },
      async ambienteRenomear(empresa, ambiente, nome) {
        const atual = await obter('SELECT id FROM ambientes WHERE empresa_id = ? AND nome = ?', empresa, ambiente);
        if (!atual) return { erro: 'nao_encontrado' };
        if (await obter('SELECT 1 AS um FROM ambientes WHERE empresa_id = ? AND nome_normalizado = ? AND id <> ?',
          empresa, nome.toLowerCase(), atual.id)) return { erro: 'nome_duplicado' };
        await gravar('UPDATE ambientes SET nome = ?, nome_normalizado = ? WHERE empresa_id = ? AND id = ?', nome, nome.toLowerCase(), empresa, atual.id);
        await gravar('UPDATE reservas SET ambiente = ? WHERE empresa_id = ? AND ambiente = ?', nome, empresa, ambiente);
        const mesas = await listar('SELECT * FROM mesas WHERE empresa_id = ? AND ambiente_id = ? ORDER BY ordem', empresa, atual.id);
        return { nome, mesas: mesas.map(lerMesa) };
      },
      async ambienteRemover(empresa, ambiente) {
        const atual = await obter('SELECT id FROM ambientes WHERE empresa_id = ? AND nome = ?', empresa, ambiente);
        if (!atual) return { erro: 'nao_encontrado' };
        const ids = (await listar('SELECT mesa_id FROM mesas WHERE empresa_id = ? AND ambiente_id = ? ORDER BY ordem', empresa, atual.id)).map((m) => m.mesa_id);
        const bloqueio = await reservasAtivasDasMesas(empresa, ids);
        if (bloqueio.length) return { erro: 'mesa_com_reserva', reservas: bloqueio };
        if (ids.length) await gravar('UPDATE reservas SET mesa_id = NULL WHERE empresa_id = ? AND mesa_id = ANY(?::text[])', empresa, ids);
        await gravar('DELETE FROM mesas WHERE empresa_id = ? AND ambiente_id = ?', empresa, atual.id);
        await gravar('DELETE FROM ambientes WHERE empresa_id = ? AND id = ?', empresa, atual.id);
        return { ok: true, mesasRemovidas: ids };
      },
      async mesaCriar(empresa, ambiente, { capacidade, reservavel, descricao }) {
        const atual = await obter('SELECT id FROM ambientes WHERE empresa_id = ? AND nome = ?', empresa, ambiente);
        if (!atual) return null;
        const base = (ambiente.match(/[A-Za-z]/) || ['M'])[0].toUpperCase();
        const existentes = new Set((await listar('SELECT mesa_id FROM mesas WHERE empresa_id = ?', empresa)).map((m) => m.mesa_id));
        let n = 1;
        while (existentes.has(`${base}${n}`)) n++;
        const mesa = { id: `${base}${n}`, capacidade, reservavel: reservavel !== false, ...(descricao ? { descricao } : {}) };
        await inserirMesa(empresa, atual.id, mesa);
        return mesa;
      },
      async mesaEditar(empresa, mesaId, { capacidade, reservavel, descricao }) {
        const linha = await obter('SELECT * FROM mesas WHERE empresa_id = ? AND mesa_id = ?', empresa, mesaId);
        if (!linha) return null;
        const { id, ...antes } = lerMesa(linha);
        const texto = descricao ?? antes.descricao ?? '';
        const mesa = { id, capacidade: capacidade ?? antes.capacidade, reservavel: reservavel ?? antes.reservavel, ...(texto ? { descricao: texto } : {}) };
        await gravar('UPDATE mesas SET capacidade = ?, reservavel = ?, descricao = ? WHERE empresa_id = ? AND ordem = ?',
          mesa.capacidade, mesa.reservavel, texto, empresa, linha.ordem);
        return { antes, mesa };
      },
      async mesaRemover(empresa, mesaId) {
        if (!(await obter('SELECT 1 AS um FROM mesas WHERE empresa_id = ? AND mesa_id = ?', empresa, mesaId))) return { erro: 'nao_encontrado' };
        const bloqueio = await reservasAtivasDasMesas(empresa, [mesaId]);
        if (bloqueio.length) return { erro: 'mesa_com_reserva', reservas: bloqueio };
        const desligadas = (await listar('SELECT codigo FROM reservas WHERE empresa_id = ? AND mesa_id = ? ORDER BY codigo', empresa, mesaId)).map((r) => r.codigo);
        await gravar('UPDATE reservas SET mesa_id = NULL WHERE empresa_id = ? AND mesa_id = ?', empresa, mesaId);
        await gravar('DELETE FROM mesas WHERE empresa_id = ? AND mesa_id = ?', empresa, mesaId);
        return { ok: true, reservasDesligadas: desligadas };
      },

      // ---- reservas
      async reservaListar(empresa, { data } = {}) {
        return (await listar(`SELECT ${COLUNAS_RESERVA} FROM reservas WHERE empresa_id = ?
          AND (?::text IS NULL OR data = ?) ORDER BY ordem`, empresa, data || null, data || null)).map(lerReserva);
      },
      reservaObter: obterReserva,
      async reservaConfirmadas(empresa, ignorarId = null) {
        return (await listar(`SELECT ${COLUNAS_RESERVA} FROM reservas WHERE empresa_id = ?
          AND status = 'confirmada' AND codigo IS DISTINCT FROM ?::text ORDER BY ordem`, empresa, ignorarId)).map(lerReserva);
      },
      async reservaConfirmadasNaJanela(empresa, inicio, fim, ignorarId = null) {
        return (await listar(`SELECT ${COLUNAS_RESERVA} FROM reservas WHERE empresa_id = ?
          AND status = 'confirmada' AND inicio < ? AND fim > ? AND codigo IS DISTINCT FROM ?::text ORDER BY ordem`, empresa, fim, inicio, ignorarId)).map(lerReserva);
      },
      async reservaCriar({ empresaId, chave, candidatas, reserva }, relogio) {
        const criadaEm = instanteNoFuso(relogio?.agora() ?? p.agora(), relogio?.fuso ?? fuso);
        const antiga = chave ? await idemObter(empresaId, chave) : null;
        if (antiga) return { criada: false, resposta: antiga };
        const { inicio, fim } = reserva;
        let candidata = null;
        for (const c of candidatas) {
          if (await mesaExiste(empresaId, c.mesaId, c.ambiente) && !(await ocupada(empresaId, c.mesaId, inicio, fim))) { candidata = c; break; }
        }
        if (!candidata) return { conflito: true };
        const { mesaId, ambiente } = candidata;
        const id = await inserirReserva(empresaId, { ...reserva, criadaEm, mesaId, ambiente, status: 'confirmada' });
        const resposta = { status: 'confirmada', reservaId: id, mesa: mesaId, ambiente };
        if (chave) await idemGravar(empresaId, chave, resposta);
        return { criada: true, resposta, reserva: await obterReserva(empresaId, id) };
      },
      idempotenciaObter: idemObter,
      idempotenciaGravar: idemGravar,
      async idempotenciaTamanho(empresa) {
        return Number((await obter('SELECT COUNT(*) AS n FROM idempotencia WHERE empresa_id = ?', empresa)).n);
      },
      async reservaEditar({ empresaId, id, dados, cliente }) {
        const atual = await obterReserva(empresaId, id);
        if (atual?.status !== 'confirmada') return { ...CONFLITO };
        const nova = { ...atual, ...dados, ...cliente };
        if (!(await mesaExiste(empresaId, nova.mesaId, nova.ambiente)) || await ocupada(empresaId, nova.mesaId, nova.inicio, nova.fim, id)) return { ...CONFLITO };
        await gravar(`UPDATE reservas SET mesa_id = ?, ambiente = ?, data = ?, horario = ?, pessoas = ?,
          inicio = ?, fim = ?, nome_cliente = ?, contato = ?, observacao = ? WHERE empresa_id = ? AND codigo = ?`,
        nova.mesaId, nova.ambiente, nova.data, nova.horario, nova.pessoas, nova.inicio, nova.fim,
        cliente?.nomeCliente === '' ? null : nova.nomeCliente ?? null, cliente?.contato === '' ? null : nova.contato ?? null,
        cliente?.observacao === '' ? null : nova.observacao ?? null, empresaId, id);
        return { ok: true, reserva: await obterReserva(empresaId, id) };
      },
      async reservaCancelar(empresa, id) {
        return lerReserva(await obter(`UPDATE reservas SET status = 'cancelada' WHERE empresa_id = ? AND codigo = ?
          RETURNING ${COLUNAS_RESERVA}`, empresa, id));
      },
      async reservaReativar(empresa, id) {
        const atual = await obterReserva(empresa, id);
        if (!atual) return { ...CONFLITO };
        if (atual.status === 'confirmada') return { ok: true, reserva: atual };
        if (atual.mesaId == null || !(await mesaExiste(empresa, atual.mesaId, atual.ambiente)) || await ocupada(empresa, atual.mesaId, atual.inicio, atual.fim, id)) return { ...CONFLITO };
        await gravar("UPDATE reservas SET status = 'confirmada' WHERE empresa_id = ? AND codigo = ?", empresa, id);
        return { ok: true, reserva: { ...atual, status: 'confirmada' } };
      },
      async reservaExcluir(empresa, id) {
        const atual = await obterReserva(empresa, id);
        if (!atual) return { erro: 'nao_encontrada' };
        if (atual.status === 'confirmada') return { erro: 'reserva_ativa' };
        await gravar('DELETE FROM reservas WHERE empresa_id = ? AND codigo = ?', empresa, id);
        return { ok: true, reserva: atual };
      },

      // ---- conhecimento
      async conhecimentoListar(empresa, { incluirArquivo = true } = {}) {
        const itens = [];
        for (const item of await conhecimentoDaEmpresa(empresa)) itens.push(await carregarItem(item, incluirArquivo));
        return itens;
      },
      async conhecimentoObter(empresa, id, { incluirArquivo = true } = {}) {
        const item = await conhecimentoGuardado(empresa, id);
        return item ? carregarItem(item, incluirArquivo) : null;
      },
      async conhecimentoCriar(empresa, item, maxItens) {
        if (Number((await obter('SELECT COUNT(*) AS n FROM conhecimento WHERE empresa_id = ?', empresa)).n) >= maxItens) {
          return { ok: false, motivo: 'limite' };
        }
        const { id } = await obter(`UPDATE empresas SET prox_conhecimento = prox_conhecimento + 1 WHERE id = ?
          RETURNING prox_conhecimento - 1 AS id`, empresa);
        const novo = { id, ...item };
        await gravar('INSERT INTO conhecimento (empresa_id, id, item) VALUES (?, ?, ?)', empresa, id, JSON.stringify(await guardarArquivo(empresa, novo)));
        return { ok: true, item: novo };
      },
      async conhecimentoEditar(empresa, id, mudancas) {
        const atual = await conhecimentoGuardado(empresa, id);
        if (!atual) return null;
        const novo = { ...atual, ...mudancas };
        for (const campo of Object.keys(mudancas)) if (mudancas[campo] === undefined) delete novo[campo];
        if (Object.hasOwn(mudancas, 'arquivo')) delete novo.arquivoChave;
        const guardado = await guardarArquivo(empresa, novo);
        await gravar('UPDATE conhecimento SET item = ? WHERE empresa_id = ? AND id = ?', JSON.stringify(guardado), empresa, id);
        if (atual.arquivoChave && atual.arquivoChave !== guardado.arquivoChave) tx.descartar.push(atual.arquivoChave);
        return carregarItem(guardado, true);
      },
      async conhecimentoExcluir(empresa, id) {
        const linha = await obter('DELETE FROM conhecimento WHERE empresa_id = ? AND id = ? RETURNING item', empresa, id);
        if (!linha) return null;
        const item = json(linha.item);
        if (item.arquivoChave) tx.descartar.push(item.arquivoChave);
        return carregarItem(item, true);
      },

      // ---- histórico (só inserção; o banco recusa UPDATE, DELETE e TRUNCATE)
      historicoAcrescentar: acrescentarEvento,
      async historicoListar(empresa, { entidade, entidadeId, limite } = {}) {
        const n = Math.trunc(Math.min(Math.max(Number(limite) || 200, 1), 1000));
        const id = entidadeId ? String(entidadeId) : null;
        return (await listar(`SELECT seq, evento FROM historico WHERE empresa_id = ? AND (?::text IS NULL OR entidade = ?)
          AND (?::text IS NULL OR entidade_id = ?) ORDER BY seq DESC LIMIT ?`,
        empresa, entidade || null, entidade || null, id, id, n)).map(lerEvento);
      },
      async historicoObter(empresa, seq) {
        return lerEvento(await obter('SELECT seq, evento FROM historico WHERE empresa_id = ? AND seq = ?', empresa, seq));
      },
      async historicoDesfeito(empresa, seq) {
        return Boolean(await obter("SELECT 1 AS um FROM historico WHERE empresa_id = ? AND ref_seq = ? AND acao = 'desfeita'", empresa, seq));
      },
      async historicoExcluidas() {
        return (await listar("SELECT seq, evento FROM historico WHERE acao = 'excluida' AND entidade = 'empresa' ORDER BY seq DESC")).map(lerEvento);
      },

      // ---- tentativas da senha de exclusão (linha única global, como no SQLite e no D1)
      async tentativasAdminObter() {
        const linha = await obter('SELECT n, ate FROM tentativas_admin WHERE id = 1');
        return linha ? { n: linha.n, ate: Number(linha.ate) } : { n: 0, ate: 0 };
      },
      async tentativasAdminGravar({ n, ate }) {
        await gravar(`INSERT INTO tentativas_admin (id, n, ate) VALUES (1, ?, ?)
          ON CONFLICT (id) DO UPDATE SET n = excluded.n, ate = excluded.ate`, n, ate);
      },

      // ---- acesso (contrato F, versão 2). No SQL a coluna do papel é `camada`; a conversão fica em ./camadas.js.
      async workspaceCriar({ id, nome }) {
        const chave = idDeWorkspace(id);
        if (chave === null || !String(nome ?? '').trim()) throw new Error('workspace precisa de id e nome');
        const n = await gravar('INSERT INTO workspaces (id, nome) VALUES (?, ?) ON CONFLICT (id) DO NOTHING', chave, String(nome));
        return n ? { id: chave, nome: String(nome) } : { erro: 'workspace_existente' };
      },
      async workspaceObter(id) {
        const l = await obter('SELECT id, nome FROM workspaces WHERE id = ?', idDeWorkspace(id));
        return l ? { id: l.id, nome: l.nome } : null;
      },
      async workspaceListar() { return listar('SELECT id, nome FROM workspaces ORDER BY criado_em, id'); },
      async workspaceRenomear(id, nome) {
        if (!(await gravar('UPDATE workspaces SET nome = ? WHERE id = ?', String(nome), idDeWorkspace(id)))) return null;
        return { id: idDeWorkspace(id), nome: String(nome) };
      },
      // Só workspace sem empresas. Membros, tokens, sessões e tentativas saem junto (ON DELETE CASCADE).
      async workspaceRemover(id) {
        const chave = idDeWorkspace(id);
        if (await obter('SELECT 1 AS um FROM empresas WHERE workspace_id = ?', chave)) return { erro: 'workspace_com_empresas' };
        await gravar('DELETE FROM workspaces WHERE id = ?', chave);
        return { ok: true };
      },

      async membroCriar(workspace, { id, email, nome, papel, empresas: permitidas = [], senhaHash, salt, iteracoes }) {
        const cred = credencialDeAcesso({ senhaHash, salt, iteracoes });
        const camada = camadaDoPapel(papel);
        const ids = listaDeIds(permitidas);
        if (!(await obter('SELECT 1 AS um FROM workspaces WHERE id = ?', workspace))) throw new Error('workspace inexistente');
        if (await foraDoWorkspace(workspace, ids)) return { erro: 'empresa_fora_do_workspace' };
        const novoId = id ?? p.uuid();
        const n = await gravar(`INSERT INTO membros (id, workspace_id, email, nome, camada, senha_hash, senha_salt, senha_iteracoes)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (workspace_id, email) DO NOTHING`, novoId, workspace, emailDeAcesso(email), nome,
        camada, cred.senhaHash, cred.salt, cred.iteracoes);
        if (!n) return { erro: 'email_duplicado' };
        if (camada !== 'adm') await gravarEmpresas(workspace, novoId, ids);
        return membroPublico(await lerMembro(workspace, novoId));
      },
      async membroPorEmail(workspace, email) {
        const l = await obter('SELECT id FROM membros WHERE workspace_id = ? AND email = ?', workspace, emailDeAcesso(email));
        return l ? lerMembro(workspace, l.id) : null;
      },
      membroObter: lerMembro,
      async membroListar(workspace) {
        const permissoes = new Map();
        for (const l of await listar(`SELECT me.membro_id AS m, me.empresa_id AS e FROM membro_empresas me JOIN empresas e ON e.id = me.empresa_id
          WHERE me.workspace_id = ? ORDER BY e.ordem`, workspace)) permissoes.set(l.m, [...(permissoes.get(l.m) ?? []), l.e]);
        return (await listar(`SELECT ${COLUNAS_MEMBRO} FROM membros WHERE workspace_id = ? ORDER BY criado_em, id`, workspace))
          .map((l) => membroPublico(paraMembro(l, permissoes.get(l.id) ?? [])));
      },
      async membroAtualizar(workspace, id, { nome, papel, ativo, empresas: permitidas } = {}) {
        if (!(await obter('SELECT 1 AS um FROM membros WHERE workspace_id = ? AND id = ?', workspace, id))) return null;
        const ids = permitidas === undefined ? null : listaDeIds(permitidas);
        if (ids && await foraDoWorkspace(workspace, ids)) return { erro: 'empresa_fora_do_workspace' };
        const camada = papel === undefined ? undefined : camadaDoPapel(papel);
        if (nome !== undefined) await gravar('UPDATE membros SET nome = ? WHERE workspace_id = ? AND id = ?', nome, workspace, id);
        if (camada !== undefined) await gravar('UPDATE membros SET camada = ? WHERE workspace_id = ? AND id = ?', camada, workspace, id);
        if (ativo !== undefined) await gravar('UPDATE membros SET ativo = ? WHERE workspace_id = ? AND id = ?', Boolean(ativo), workspace, id);
        if (camada === 'adm') await gravarEmpresas(workspace, id, []);
        else if (ids) await gravarEmpresas(workspace, id, ids);
        return membroPublico(await lerMembro(workspace, id));
      },
      async membroEmpresasDefinir(workspace, id, empresaIds) {
        const m = await obter('SELECT camada FROM membros WHERE workspace_id = ? AND id = ?', workspace, id);
        if (!m) return { erro: 'nao_encontrado' };
        const ids = listaDeIds(empresaIds);
        if (await foraDoWorkspace(workspace, ids)) return { erro: 'empresa_fora_do_workspace' };
        await gravarEmpresas(workspace, id, m.camada === 'adm' ? [] : ids);
        return { ok: true };
      },
      // Com `nome`, senha e nome são gravados no mesmo UPDATE.
      async membroSenhaDefinir(workspace, id, { nome, ...cred } = {}) {
        const c = credencialDeAcesso(cred);
        if (c.senhaHash === null) throw new Error('credencial vazia');
        return (await gravar(`UPDATE membros SET senha_hash = ?, senha_salt = ?, senha_iteracoes = ?, nome = COALESCE(?::text, nome)
          WHERE workspace_id = ? AND id = ?`, c.senhaHash, c.salt, c.iteracoes, nome ?? null, workspace, id)) > 0;
      },
      async membroNomeDefinir(workspace, id, nome) {
        if (!(await gravar('UPDATE membros SET nome = ? WHERE workspace_id = ? AND id = ?', nome, workspace, id))) return null;
        return membroPublico(await lerMembro(workspace, id));
      },
      async membroLoginMarcar(workspace, id, iso) { await gravar('UPDATE membros SET ultimo_login = ?::timestamptz WHERE workspace_id = ? AND id = ?', iso, workspace, id); },
      // Sessões, tokens e permissões do membro saem junto (ON DELETE CASCADE).
      async membroRemover(workspace, id) { return (await gravar('DELETE FROM membros WHERE workspace_id = ? AND id = ?', workspace, id)) > 0; },

      async admEmailExiste(email) { return Boolean(await obter('SELECT 1 AS um FROM adm_emails WHERE email = ?', emailDeAcesso(email))); },
      async admEmailAdicionar(email) { await gravar('INSERT INTO adm_emails (email) VALUES (?) ON CONFLICT DO NOTHING', emailDeAcesso(email)); },

      // Convite e redefinição: só o hash do token, uso único, com expiração (ISO).
      async tokenSenhaCriar(workspace, { id, membroId, tipo, tokenHash, expiraEm }) {
        await gravar(`INSERT INTO tokens_senha (id, workspace_id, membro_id, tipo, token_hash, expira_em) VALUES (?, ?, ?, ?, ?, ?::timestamptz)`,
          id ?? p.uuid(), workspace, membroId, tipo, tokenHash, expiraEm);
      },
      async tokensSenhaInvalidar(workspace, membroId) {
        await gravar('DELETE FROM tokens_senha WHERE workspace_id = ? AND membro_id = ? AND usado_em IS NULL', workspace, membroId);
      },
      // Atômico: um único UPDATE ... WHERE usado_em IS NULL AND expira_em > agora; só vence quem alterou uma linha (a outra
      // transação, sob SERIALIZABLE, recebe 40001 e refaz já vendo o token usado). token_hash é UNIQUE na tabela toda.
      async tokenSenhaConsumir(tokenHash, agoraIso) {
        const alteradas = await listar(`UPDATE tokens_senha SET usado_em = ?::timestamptz WHERE token_hash = ? AND usado_em IS NULL
          AND expira_em > ?::timestamptz RETURNING workspace_id, membro_id, tipo`, agoraIso, tokenHash, agoraIso);
        return alteradas.length === 1 ? { workspaceId: alteradas[0].workspace_id, membroId: alteradas[0].membro_id, tipo: alteradas[0].tipo } : null;
      },

      async acessoSessaoCriar(workspace, { tokenHash, membroId = null, email, papel, criadaEm, expiraEm }) {
        await gravar(`INSERT INTO sessoes (token_hash, workspace_id, membro_id, email, camada, criada_em, expira_em)
          VALUES (?, ?, ?, ?, ?, ?::timestamptz, ?::timestamptz)`, tokenHash, workspace, membroId, emailDeAcesso(email), camadaDoPapel(papel), criadaEm, expiraEm);
      },
      // Sessão expirada já volta null. `nome`: nome de tratamento do membro, ou o e-mail se a sessão não tem membro.
      // `empresas`: resolvidas agora (adm: todas do workspace; gestor e equipe: as listadas que ainda existem nele).
      acessoSessaoComMembro,
      async acessoSessaoPorHash(hash) { return (await acessoSessaoComMembro(hash))?.sessao ?? null; },
      async acessoSessaoReautenticar(tokenHash, quando) { await gravar('UPDATE sessoes SET reautenticado_em = ?::timestamptz WHERE token_hash = ?', quando, tokenHash); },
      async acessoSessaoRemover(tokenHash) { await gravar('DELETE FROM sessoes WHERE token_hash = ?', tokenHash); },
      async acessoSessoesRemoverDoMembro(workspace, membroId, exceto = null) {
        await gravar('DELETE FROM sessoes WHERE workspace_id = ? AND membro_id = ? AND token_hash IS DISTINCT FROM ?::text', workspace, membroId, exceto);
      },
      async acessoSessoesExpiradasRemover(agoraIso) { await gravar('DELETE FROM sessoes WHERE expira_em <= ?::timestamptz', agoraIso); },

      async tentativasLoginObter(workspace, email) {
        const l = await obter('SELECT n, round(extract(epoch FROM ate) * 1000)::bigint AS ate FROM tentativas_login WHERE workspace_id = ? AND email = ?', workspace, emailDeAcesso(email));
        return l ? { n: l.n, ate: Number(l.ate) } : null;
      },
      // `ate` em milissegundos (a coluna é timestamptz; a conversão fica aqui).
      async tentativasLoginRegistrar(workspace, email, { n, ate }) {
        await gravar(`INSERT INTO tentativas_login (workspace_id, email, n, ate) VALUES (?, ?, ?, to_timestamp(?::double precision / 1000))
          ON CONFLICT (workspace_id, email) DO UPDATE SET n = excluded.n, ate = excluded.ate`, workspace, emailDeAcesso(email), n, ate);
      },
      async tentativasLoginLimpar(workspace, email) { await gravar('DELETE FROM tentativas_login WHERE workspace_id = ? AND email = ?', workspace, emailDeAcesso(email)); },

      // ---- usuários globais e sessões (contrato E): fora do modo Postgres até o modelo de membros ser definido.
      async usuarioCriar() { throw NAO_SUPORTADO(); },
      async usuarioPorEmail() { return null; },
      async usuarioObter() { return null; },
      async usuarioListar() { return []; },
      async usuarioAtualizar() { throw NAO_SUPORTADO(); },
      async usuarioSenhaDefinir() { throw NAO_SUPORTADO(); },
      async usuarioLoginMarcar() { throw NAO_SUPORTADO(); },
      async usuarioSuperadminsAtivos() { return []; },
      async sessaoCriar() { throw NAO_SUPORTADO(); },
      async sessaoComUsuario() { return null; },
      async sessaoPorHash() { return null; },
      async sessaoReautenticar() { throw NAO_SUPORTADO(); },
      async sessaoRemover() { /* sem sessões neste modo */ },
      async sessoesRemoverDoUsuario() { /* idem */ },
      async sessoesExpiradasRemover() { /* idem */ },
    };
    return operacoes;
  }

  const LEITURAS = new Set(['empresaObter', 'empresaListar', 'empresaProximoId', 'empresaNomeEmUso', 'empresaPorChaveHash',
    'reservaListar', 'reservaObter', 'reservaConfirmadas', 'reservaConfirmadasNaJanela', 'idempotenciaTamanho', 'conhecimentoListar',
    'conhecimentoObter', 'historicoListar', 'historicoObter', 'historicoDesfeito', 'historicoExcluidas', 'tentativasAdminObter',
    'membroListar', 'membroPorEmail', 'membroObter', 'admEmailExiste', 'acessoSessaoPorHash', 'acessoSessaoComMembro', 'sessaoComUsuario', 'tentativasLoginObter', 'workspaceIdPorNicochat', 'empresaNicochatObter',
    'workspaceObter', 'workspaceListar', 'empresaListarDoWorkspace']);
  const repositorio = { plat: p };
  for (const nome of Object.keys(fachada({ query: async () => ({ rows: [], rowCount: 0 }) }, { eventos: [], enviados: [], descartar: [] }))) {
    if (nome === 'plat') continue;
    repositorio[nome] = (...args) => transacionar((interna) => interna[nome](...args), { leitura: LEITURAS.has(nome) });
  }
  // A mesma fachada dentro de uma transação maior (o núcleo agrupa várias operações com store.transacao).
  repositorio.transacao = (executar) => transacionar((interna) => executar(interna));
  repositorio.fechar = () => ex.fechar?.();
  return repositorio;
}
