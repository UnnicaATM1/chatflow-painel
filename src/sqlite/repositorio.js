import { randomUUID } from 'node:crypto';
import { closeSync, mkdirSync, openSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { gerarCodigoReserva, plataformaWeb } from '../plataforma.js';
import { IDEMPOTENCIA_MAX_PADRAO, IDEMPOTENCIA_TTL_PADRAO_MS } from '../repositorio.js';
import { prepararReservaSemeada } from '../reservas.js';
import { fusoDe, instanteNoFuso, minutosAbsolutos, parede, validarFormatos } from '../tempo.js';
import { limparIdempotencia } from './idempotencia-limpeza.js';
import { aplicarMigracoesSqlite } from './migracoes.js';
import { operacoesAcessoSql, idDeWorkspace } from '../acesso.js';
import { operacoesMiaSql } from '../mia-sql.js';
import { operacoesUsuariosSqlite } from './usuarios.js';

const MODULOS_PADRAO = { reservas: true, conhecimento: true };
const CONFLITO = { ok: false, motivo: 'conflito' };
const COLUNAS_RESERVA = 'codigo AS id, empresa_id AS empresaId, mesa_id AS mesaId, ambiente, data, horario, pessoas, inicio, fim, status, nome_cliente AS nomeCliente, contato, observacao, criada_em AS criadaEm';

// O DatabaseSync pode bloquear esperando outra conexão. A fila compartilhada permite que
// uma transação assíncrona termine antes de outra conexão local tentar obter o mesmo lock.
const filas = new Map();
function enfileirar(chave, executar) {
  const anterior = filas.get(chave) || Promise.resolve();
  const resultado = anterior.then(executar);
  const liberar = () => { if (filas.get(chave) === cauda) filas.delete(chave); };
  const cauda = resultado.then(liberar, liberar);
  filas.set(chave, cauda);
  return resultado;
}

function lerReserva(linha) {
  if (!linha) return null;
  const { nomeCliente, contato, observacao, ...reserva } = linha;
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

export function criarRepositorioSqlite({ plat, sink, caminho = ':memory:', idempotenciaTtlMs, idempotenciaMax, reservarArquivo, fuso } = {}) {
  const p = plat || plataformaWeb();
  const ttlMs = idempotenciaTtlMs > 0 ? Math.ceil(idempotenciaTtlMs) : IDEMPOTENCIA_TTL_PADRAO_MS;
  const max = idempotenciaMax > 0 ? Math.floor(idempotenciaMax) : IDEMPOTENCIA_MAX_PADRAO;
  const boot = p.uuid();
  const db = new DatabaseSync(caminho);
  let chaveFila;
  let liberarArquivo;
  try {
    chaveFila = caminho === ':memory:' ? db : realpathSync.native(caminho);
    db.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON');
    try {
      const diagnosticos = db.prepare('PRAGMA integrity_check').all().map((linha) => linha.integrity_check);
      if (diagnosticos.length !== 1 || diagnosticos[0] !== 'ok') throw new Error(diagnosticos.join('; ') || 'resultado vazio');
    } catch (erro) {
      throw new Error(`Integridade do SQLite falhou em "${caminho}": ${erro.message}. Consulte docs/operacao-sqlite.md, seção 5.`, { cause: erro });
    }
    if (caminho !== ':memory:' && reservarArquivo) {
      // Serializa a leitura, a recuperação de PID obsoleto e a criação do marcador
      // entre inicializações simultâneas do mesmo banco.
      db.exec('BEGIN IMMEDIATE');
      liberarArquivo = reservarArquivo(chaveFila);
      db.exec('COMMIT');
    }
    if (caminho !== ':memory:' && db.prepare('PRAGMA journal_mode = WAL').get().journal_mode !== 'wal') {
      throw new Error(`Não foi possível ativar WAL no SQLite em "${caminho}"`);
    }
    // Decisão do T00: preservar as reservas confirmadas vale mais que vazão.
    // FULL sincroniza cada commit do WAL para resistir a quedas de energia.
    db.exec('PRAGMA synchronous = FULL; PRAGMA wal_autocheckpoint = 1000; PRAGMA journal_size_limit = 67108864');
    aplicarMigracoesSqlite(db);
  } catch (erro) {
    db.close();
    liberarArquivo?.();
    throw erro;
  }

  const obter = (sql, ...params) => db.prepare(sql).get(...params);
  const listar = (sql, ...params) => db.prepare(sql).all(...params);
  const gravar = (sql, ...params) => db.prepare(sql).run(...params);
  // O backup precisa copiar também este diretório de anexos ao lado do arquivo SQLite.
  const pastaArquivos = caminho === ':memory:' ? null : `${chaveFila}.arquivos`;
  const arquivosEmMemoria = pastaArquivos ? null : new Map();
  let transacaoAtual = null;
  // Em WAL um leitor comum não bloqueia o escritor. Protege a leitura do anexo local
  // contra a remoção da versão anterior por outra conexão após o commit.
  const inicioLeitura = (comArquivos) => comArquivos && pastaArquivos ? 'BEGIN IMMEDIATE' : 'BEGIN';

  function caminhoDoArquivo(chave) {
    const nome = chave.split('/').at(-1);
    if (!/^[a-f0-9-]{36}$/.test(nome)) throw new Error('chave de arquivo inválida');
    return join(pastaArquivos, nome);
  }

  function removerArquivo(chave) {
    if (arquivosEmMemoria) arquivosEmMemoria.delete(chave);
    else {
      // A limpeza pode deixar um arquivo órfão, sem afetar a linha já confirmada ou revertida.
      try { rmSync(caminhoDoArquivo(chave), { force: true }); } catch { /* limpeza posterior */ }
    }
  }

  async function transacionar(executar, inicio = 'BEGIN IMMEDIATE') {
    if (transacaoAtual) return executar();
    db.exec(inicio);
    const tx = { eventos: [], arquivosCriados: [], arquivosDescartar: [] };
    transacaoAtual = tx;
    let resultado;
    try {
      resultado = await executar();
      db.exec('COMMIT');
    } catch (erro) {
      db.exec('ROLLBACK');
      for (const chave of tx.arquivosCriados) removerArquivo(chave);
      throw erro;
    } finally {
      transacaoAtual = null;
    }
    for (const chave of tx.arquivosDescartar) removerArquivo(chave);
    if (sink) for (const evento of tx.eventos) sink(evento);
    return resultado;
  }

  function guardarArquivo(empresaId, item) {
    if (typeof item.arquivo?.base64 !== 'string') return item;
    const { base64, ...arquivo } = item.arquivo;
    const bytes = p.base64Decodificar(base64);
    const chave = `empresas/${encodeURIComponent(empresaId)}/conhecimento/${randomUUID()}`;
    if (arquivosEmMemoria) {
      arquivosEmMemoria.set(chave, bytes);
      transacaoAtual.arquivosCriados.push(chave);
    } else {
      mkdirSync(pastaArquivos, { recursive: true, mode: 0o700 });
      const fd = openSync(caminhoDoArquivo(chave), 'wx', 0o600);
      transacaoAtual.arquivosCriados.push(chave);
      try { writeFileSync(fd, bytes, { flush: true }); } finally { closeSync(fd); }
    }
    return { ...item, arquivo, arquivoChave: chave };
  }

  function carregarItem({ arquivoChave, ...item }, incluirArquivo) {
    if (arquivoChave && incluirArquivo) {
      const bytes = arquivosEmMemoria ? arquivosEmMemoria.get(arquivoChave) : readFileSync(caminhoDoArquivo(arquivoChave));
      item.arquivo.base64 = p.base64Codificar(bytes);
    }
    return item;
  }

  const linhasConhecimento = (empresaId) =>
    listar('SELECT item FROM conhecimento WHERE empresa_id = ? ORDER BY id', empresaId).map((linha) => JSON.parse(linha.item));
  const listarConhecimento = (empresaId, incluirArquivo) =>
    linhasConhecimento(empresaId).map((item) => carregarItem(item, incluirArquivo));
  const obterItemGuardado = (empresaId, id) => {
    const linha = obter('SELECT item FROM conhecimento WHERE empresa_id = ? AND id = ?', empresaId, id);
    return linha ? JSON.parse(linha.item) : null;
  };
  function descartarArquivosDaEmpresa(empresaId) {
    for (const { arquivoChave } of linhasConhecimento(empresaId)) {
      if (arquivoChave) transacaoAtual.arquivosDescartar.push(arquivoChave);
    }
  }
  const lerMesa = ({ mesa_id, capacidade, reservavel, descricao }) => ({ id: mesa_id, capacidade, reservavel: Boolean(reservavel), ...(descricao ? { descricao } : {}) });
  function lerEmpresa(linha, incluirConhecimento) {
    if (!linha) return null;
    const { id, nome, agente, chave, modulos, prox_conhecimento, workspace_id } = linha;
    const ambientes = listar('SELECT id, nome FROM ambientes WHERE empresa_id = ? ORDER BY id', id).map((a) => ({
      nome: a.nome,
      mesas: listar('SELECT * FROM mesas WHERE empresa_id = ? AND ambiente_id = ? ORDER BY ordem', id, a.id).map(lerMesa),
    }));
    return {
      id, nome, agente: JSON.parse(agente), ambientes, chave: JSON.parse(chave),
      formatos: JSON.parse(linha.formatos), modulos: JSON.parse(modulos), conhecimento: incluirConhecimento ? listarConhecimento(id, true) : [], proxConhecimento: prox_conhecimento,
      workspaceId: workspace_id ?? null,
    };
  }

  function inserirAmbiente(empresaId, nome) {
    return gravar('INSERT INTO ambientes (empresa_id, nome, nome_normalizado) VALUES (?, ?, ?)', empresaId, nome, nome.toLowerCase()).lastInsertRowid;
  }

  function inserirMesa(empresaId, ambienteId, mesa) {
    gravar('INSERT INTO mesas (empresa_id, ambiente_id, mesa_id, capacidade, reservavel, descricao) VALUES (?, ?, ?, ?, ?, ?)',
      empresaId, ambienteId, mesa.id, mesa.capacidade, Number(Boolean(mesa.reservavel)), mesa.descricao || '');
  }

  const obterReserva = (empresaId, id) =>
    lerReserva(obter(`SELECT ${COLUNAS_RESERVA} FROM reservas WHERE empresa_id = ? AND codigo = ?`, empresaId, id));
  const ocupada = (empresaId, mesaId, inicio, fim, ignorarId = null) => Boolean(obter(
    `SELECT 1 FROM reservas WHERE empresa_id = ? AND mesa_id = ? AND status = 'confirmada'
      AND codigo IS NOT ? AND fim > ? AND inicio < ? LIMIT 1`, empresaId, mesaId, ignorarId, inicio, fim,
  ));

  // Revalida o layout na mutação: a mesa ainda existe no ambiente indicado?
  const mesaExiste = (empresaId, mesaId, ambiente) => Boolean(obter(
    `SELECT 1 FROM mesas m JOIN ambientes a ON a.id = m.ambiente_id AND a.empresa_id = m.empresa_id
      WHERE m.empresa_id = ? AND m.mesa_id = ? AND (? IS NULL OR a.nome = ?) LIMIT 1`, empresaId, mesaId, ambiente ?? null, ambiente ?? null));

  // Códigos das reservas ATIVAS (confirmadas que ainda não terminaram no relógio de parede da empresa) nas mesas dadas.
  function reservasAtivasDasMesas(empresaId, mesaIds) {
    const w = parede(p.agora(), fusoDe(fuso));
    const agora = minutosAbsolutos(w.data, w.horario);
    const codigos = [];
    for (const mesaId of mesaIds) {
      for (const r of listar("SELECT codigo FROM reservas WHERE empresa_id = ? AND mesa_id = ? AND status = 'confirmada' AND fim > ?", empresaId, mesaId, agora)) codigos.push(r.codigo);
    }
    return codigos.sort();
  }

  function inserirReserva(empresaId, reserva) {
    const { mesaId, ambiente, data, horario, pessoas, inicio, fim, status, nomeCliente, contato, observacao } = reserva;
    const codigo = gerarCodigoReserva(p, (c) => Boolean(obter('SELECT 1 FROM reservas_codigos WHERE empresa_id = ? AND codigo = ?', empresaId, c)));
    gravar(`INSERT INTO reservas
      (id, empresa_id, codigo, mesa_id, ambiente, data, horario, pessoas, inicio, fim, status, nome_cliente, contato, observacao, criada_em)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    p.uuid(), empresaId, codigo, mesaId, ambiente, data, horario, pessoas, inicio, fim, status, nomeCliente ?? null, contato ?? null, observacao || null, reserva.criadaEm ?? null);
    return codigo;
  }

  function idemObter(empresaId, chave) {
    const entrada = obter('SELECT resposta, criada_em FROM idempotencia WHERE empresa_id = ? AND chave = ?', empresaId, chave);
    if (!entrada) return null;
    const limite = p.agora() - ttlMs;
    if (entrada.criada_em > limite) return JSON.parse(entrada.resposta);
    gravar('DELETE FROM idempotencia WHERE empresa_id = ? AND chave = ? AND criada_em <= ?', empresaId, chave, limite);
    return null;
  }

  async function idemGravar(empresaId, chave, resposta) {
    const agoraMs = p.agora();
    gravar('DELETE FROM idempotencia WHERE empresa_id = ? AND chave = ?', empresaId, chave);
    gravar('INSERT INTO idempotencia (empresa_id, chave, resposta, criada_em) VALUES (?, ?, ?, ?)',
      empresaId, chave, JSON.stringify(resposta), agoraMs);
    await limparIdempotencia(db, { empresaId, ttlMs, max, agoraMs });
  }

  const lerEvento = (linha) => linha ? congelar({ seq: linha.seq, ...JSON.parse(linha.evento) }) : null;
  function acrescentarEvento(ev) {
    const evento = { boot, quando: new Date(p.agora()).toISOString(), ...JSON.parse(JSON.stringify(ev)) };
    const { empresaId, entidade, entidadeId, acao, refSeq } = evento;
    const { lastInsertRowid: seq } = gravar(
      'INSERT INTO historico (empresa_id, entidade, entidade_id, acao, ref_seq, evento, ator_email, ator_nome) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      empresaId, entidade, entidadeId == null ? null : String(entidadeId), acao, refSeq ?? null, JSON.stringify(evento),
      evento.usuarioEmail ?? null, evento.usuarioNome ?? null,
    );
    const e = congelar({ seq, ...evento });
    transacaoAtual.eventos.push(e);
    return e;
  }

  // A fachada interna participa da transação existente. A pública espera a fila do arquivo.
  const interno = {
    plat: p,

    async empresaObter(id, { incluirConhecimento = true } = {}) {
      return transacionar(() => lerEmpresa(obter('SELECT * FROM empresas WHERE id = ?', id), incluirConhecimento), inicioLeitura(incluirConhecimento));
    },
    async empresaListar({ incluirConhecimento = true } = {}) {
      return transacionar(() => listar('SELECT * FROM empresas ORDER BY rowid').map((e) => lerEmpresa(e, incluirConhecimento)), inicioLeitura(incluirConhecimento));
    },
    async empresaListarDoWorkspace(workspaceId, { incluirConhecimento = true } = {}) {
      return transacionar(() => listar('SELECT * FROM empresas WHERE workspace_id = ? ORDER BY rowid', idDeWorkspace(workspaceId))
        .map((e) => lerEmpresa(e, incluirConhecimento)), inicioLeitura(incluirConhecimento));
    },
    // workspaceId ausente preserva o vínculo da empresa. nicochatWorkspaceId é o vínculo antigo: o id vira workspace (nome = id).
    async empresaCriar({ id, nome, agente, ambientes, modulos, reservas: sementes = [], workspaceId, nicochatWorkspaceId }) {
      return transacionar(() => {
        const modulosFinais = { ...MODULOS_PADRAO, ...(modulos || {}) };
        const compat = idDeWorkspace(nicochatWorkspaceId);
        const ws = idDeWorkspace(workspaceId) ?? compat;
        if (compat !== null) gravar('INSERT INTO workspaces (id, nome) VALUES (?, ?) ON CONFLICT (id) DO NOTHING', compat, compat);
        else if (ws !== null && !obter('SELECT 1 FROM workspaces WHERE id = ?', ws)) throw new Error('workspace inexistente');
        const antes = obter('SELECT workspace_id FROM empresas WHERE id = ?', id);
        if (antes && ws !== null && antes.workspace_id !== ws) gravar('DELETE FROM membro_empresas WHERE empresa_id = ?', id);
        gravar(`INSERT INTO empresas (id, nome, nome_normalizado, agente, modulos, nicochat_workspace_id, workspace_id) VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT (id) DO UPDATE SET nome = excluded.nome, nome_normalizado = excluded.nome_normalizado, agente = excluded.agente,
          modulos = excluded.modulos, chave = NULL, prox_conhecimento = 1,
          nicochat_workspace_id = COALESCE(excluded.nicochat_workspace_id, empresas.nicochat_workspace_id),
          workspace_id = COALESCE(excluded.workspace_id, empresas.workspace_id)`,
        id, nome, nome.toLowerCase(), JSON.stringify(agente), JSON.stringify(modulosFinais), compat, ws);
        gravar('DELETE FROM ambientes WHERE empresa_id = ?', id);
        descartarArquivosDaEmpresa(id);
        gravar('DELETE FROM conhecimento WHERE empresa_id = ?', id);
        for (const a of ambientes) {
          const ambienteId = inserirAmbiente(id, a.nome);
          for (const mesa of a.mesas) inserirMesa(id, ambienteId, mesa);
        }
        for (const semente of sementes) inserirReserva(id, prepararReservaSemeada(semente, ambientes));
        return lerEmpresa(obter('SELECT * FROM empresas WHERE id = ?', id), false);
      });
    },
    async empresaProximoId() {
      let n = obter('SELECT COUNT(*) AS n FROM empresas').n + 1;
      while (obter('SELECT 1 FROM empresas WHERE id = ? UNION ALL SELECT 1 FROM historico WHERE empresa_id = ? LIMIT 1',
        `empresa_${n}`, `empresa_${n}`)) n++;
      return `empresa_${n}`;
    },
    async empresaNomeEmUso(nome, ignorarId) {
      return Boolean(obter(`SELECT 1 FROM empresas WHERE nome_normalizado = ? AND id IS NOT ?
        UNION ALL SELECT 1 FROM empresas WHERE nome = ? AND id IS NOT ? LIMIT 1`,
      nome.toLowerCase(), ignorarId ?? null, nome, ignorarId ?? null));
    },
    async empresaRenomear(id, nome) {
      return transacionar(() => {
        const { nome: antes } = obter('SELECT nome FROM empresas WHERE id = ?', id);
        gravar('UPDATE empresas SET nome = ?, nome_normalizado = ? WHERE id = ?', nome, nome.toLowerCase(), id);
        return { antes, depois: nome };
      });
    },
    async empresaFormatosDefinir(id, formatos) {
      gravar('UPDATE empresas SET formatos = ? WHERE id = ?', JSON.stringify(validarFormatos(formatos)), id);
    },
    async empresaModulosDefinir(id, modulos) {
      return transacionar(() => {
        const novos = { ...JSON.parse(obter('SELECT modulos FROM empresas WHERE id = ?', id).modulos), ...modulos };
        gravar('UPDATE empresas SET modulos = ? WHERE id = ?', JSON.stringify(novos), id);
        return novos;
      });
    },
    async agenteAtualizar(id, mudancas) {
      return transacionar(() => {
        const agente = { ...JSON.parse(obter('SELECT agente FROM empresas WHERE id = ?', id).agente), ...mudancas };
        gravar('UPDATE empresas SET agente = ? WHERE id = ?', JSON.stringify(agente), id);
      });
    },
    async chaveDefinir(id, chave) { gravar('UPDATE empresas SET chave = ? WHERE id = ?', JSON.stringify(chave), id); },
    async chaveRemover(id) { gravar('UPDATE empresas SET chave = NULL WHERE id = ?', id); },
    async empresaPorChaveHash(hash) {
      const e = obter('SELECT id, chave_hash FROM empresas WHERE chave_hash = ? ORDER BY rowid LIMIT 1', hash);
      return e && p.iguaisTempoConstante(hash, e.chave_hash) ? e.id : null;
    },

    async ambienteCriar(empresaId, nome) {
      const resultado = gravar(`INSERT INTO ambientes (empresa_id, nome, nome_normalizado) VALUES (?, ?, ?)
        ON CONFLICT (empresa_id, nome_normalizado) DO NOTHING`, empresaId, nome, nome.toLowerCase());
      return resultado.changes ? { ok: true } : { ok: false, motivo: 'duplicado' };
    },
    async mesaCriar(empresaId, ambienteNome, { capacidade, reservavel, descricao }) {
      return transacionar(() => {
        const amb = obter('SELECT id FROM ambientes WHERE empresa_id = ? AND nome = ?', empresaId, ambienteNome);
        if (!amb) return null;
        const base = (ambienteNome.match(/[A-Za-z]/) || ['M'])[0].toUpperCase();
        const existentes = new Set(listar('SELECT mesa_id FROM mesas WHERE empresa_id = ?', empresaId).map((m) => m.mesa_id));
        let n = 1;
        while (existentes.has(`${base}${n}`)) n++;
        const mesa = { id: `${base}${n}`, capacidade, reservavel: reservavel !== false, ...(descricao ? { descricao } : {}) };
        inserirMesa(empresaId, amb.id, mesa);
        return mesa;
      });
    },
    // Contrato A (mesmas assinaturas do repositório em memória). ambienteId = nome do ambiente.
    async ambienteRenomear(empresaId, ambienteId, nome) {
      return transacionar(() => {
        const amb = obter('SELECT id FROM ambientes WHERE empresa_id = ? AND nome = ?', empresaId, ambienteId);
        if (!amb) return { erro: 'nao_encontrado' };
        if (obter('SELECT 1 FROM ambientes WHERE empresa_id = ? AND nome_normalizado = ? AND id <> ?', empresaId, nome.toLowerCase(), amb.id)) {
          return { erro: 'nome_duplicado' };
        }
        gravar('UPDATE ambientes SET nome = ?, nome_normalizado = ? WHERE id = ?', nome, nome.toLowerCase(), amb.id);
        gravar('UPDATE reservas SET ambiente = ? WHERE empresa_id = ? AND ambiente = ?', nome, empresaId, ambienteId);
        return {
          nome,
          mesas: listar('SELECT * FROM mesas WHERE empresa_id = ? AND ambiente_id = ? ORDER BY ordem', empresaId, amb.id).map(lerMesa),
        };
      });
    },
    async ambienteRemover(empresaId, ambienteId) {
      return transacionar(() => {
        const amb = obter('SELECT id FROM ambientes WHERE empresa_id = ? AND nome = ?', empresaId, ambienteId);
        if (!amb) return { erro: 'nao_encontrado' };
        const ids = listar('SELECT mesa_id FROM mesas WHERE empresa_id = ? AND ambiente_id = ? ORDER BY ordem', empresaId, amb.id).map((m) => m.mesa_id);
        const bloqueio = reservasAtivasDasMesas(empresaId, ids);
        if (bloqueio.length) return { erro: 'mesa_com_reserva', reservas: bloqueio };
        for (const id of ids) gravar('UPDATE reservas SET mesa_id = NULL WHERE empresa_id = ? AND mesa_id = ?', empresaId, id);
        gravar('DELETE FROM mesas WHERE empresa_id = ? AND ambiente_id = ?', empresaId, amb.id);
        gravar('DELETE FROM ambientes WHERE id = ?', amb.id);
        return { ok: true, mesasRemovidas: ids };
      });
    },
    async mesaRemover(empresaId, mesaId) {
      return transacionar(() => {
        if (!obter('SELECT 1 FROM mesas WHERE empresa_id = ? AND mesa_id = ?', empresaId, mesaId)) return { erro: 'nao_encontrado' };
        const bloqueio = reservasAtivasDasMesas(empresaId, [mesaId]);
        if (bloqueio.length) return { erro: 'mesa_com_reserva', reservas: bloqueio };
        const desligadas = listar('SELECT codigo FROM reservas WHERE empresa_id = ? AND mesa_id = ? ORDER BY codigo', empresaId, mesaId).map((r) => r.codigo);
        gravar('UPDATE reservas SET mesa_id = NULL WHERE empresa_id = ? AND mesa_id = ?', empresaId, mesaId);
        gravar('DELETE FROM mesas WHERE empresa_id = ? AND mesa_id = ?', empresaId, mesaId);
        return { ok: true, reservasDesligadas: desligadas };
      });
    },
    async reservaExcluir(empresaId, reservaId) {
      return transacionar(() => {
        const r = obterReserva(empresaId, reservaId);
        if (!r) return { erro: 'nao_encontrada' };
        if (r.status === 'confirmada') return { erro: 'reserva_ativa' };
        gravar('DELETE FROM reservas WHERE empresa_id = ? AND codigo = ?', empresaId, reservaId);
        return { ok: true, reserva: r };
      });
    },
    async mesaEditar(empresaId, mesaId, { capacidade, reservavel, descricao }) {
      return transacionar(() => {
        const linha = obter('SELECT * FROM mesas WHERE empresa_id = ? AND mesa_id = ?', empresaId, mesaId);
        if (!linha) return null;
        const { id, ...antes } = lerMesa(linha);
        const texto = descricao ?? antes.descricao ?? '';
        const mesa = { id, capacidade: capacidade ?? antes.capacidade, reservavel: reservavel ?? antes.reservavel, ...(texto ? { descricao: texto } : {}) };
        gravar('UPDATE mesas SET capacidade = ?, reservavel = ?, descricao = ? WHERE ordem = ?', mesa.capacidade, Number(mesa.reservavel), texto, linha.ordem);
        return { antes, mesa };
      });
    },

    async reservaListar(empresaId, { data } = {}) {
      return listar(`SELECT ${COLUNAS_RESERVA} FROM reservas WHERE empresa_id = ?
        AND (? IS NULL OR data = ?) ORDER BY rowid`, empresaId, data || null, data || null).map(lerReserva);
    },
    async reservaObter(empresaId, id) { return obterReserva(empresaId, id); },
    async reservaConfirmadas(empresaId, ignorarId = null) {
      return listar(`SELECT ${COLUNAS_RESERVA} FROM reservas WHERE empresa_id = ?
        AND status = 'confirmada' AND codigo IS NOT ? ORDER BY rowid`, empresaId, ignorarId).map(lerReserva);
    },
    async reservaConfirmadasNaJanela(empresaId, inicio, fim, ignorarId = null) {
      return listar(`SELECT ${COLUNAS_RESERVA} FROM reservas WHERE empresa_id = ?
        AND status = 'confirmada' AND inicio < ? AND fim > ? AND codigo IS NOT ? ORDER BY rowid`, empresaId, fim, inicio, ignorarId).map(lerReserva);
    },
    async reservaCriar({ empresaId, chave, candidatas, reserva }, relogio) {
      const criadaEm = instanteNoFuso(relogio?.agora() ?? p.agora(), relogio?.fuso ?? fuso);
      return transacionar(async () => {
        const antiga = chave ? idemObter(empresaId, chave) : null;
        if (antiga) return { criada: false, resposta: antiga };
        const { inicio, fim } = reserva;
        const candidata = candidatas.find((c) => mesaExiste(empresaId, c.mesaId, c.ambiente) && !ocupada(empresaId, c.mesaId, inicio, fim));
        if (!candidata) return { conflito: true };
        const { mesaId, ambiente } = candidata;
        const id = inserirReserva(empresaId, { ...reserva, criadaEm, mesaId, ambiente, status: 'confirmada' });
        const resposta = { status: 'confirmada', reservaId: id, mesa: mesaId, ambiente };
        if (chave) await idemGravar(empresaId, chave, resposta);
        return { criada: true, resposta, reserva: obterReserva(empresaId, id) };
      });
    },
    async idempotenciaObter(empresaId, chave) { return idemObter(empresaId, chave); },
    async idempotenciaGravar(empresaId, chave, resposta) { return transacionar(() => idemGravar(empresaId, chave, resposta)); },
    async idempotenciaTamanho(empresaId) { return obter('SELECT COUNT(*) AS n FROM idempotencia WHERE empresa_id = ?', empresaId).n; },

    async reservaEditar({ empresaId, id, dados, cliente }) {
      return transacionar(() => {
        const atual = obterReserva(empresaId, id);
        if (atual?.status !== 'confirmada') return { ...CONFLITO };
        const nova = { ...atual, ...dados, ...cliente };
        if (!mesaExiste(empresaId, nova.mesaId, nova.ambiente) || ocupada(empresaId, nova.mesaId, nova.inicio, nova.fim, id)) return { ...CONFLITO };
        gravar(`UPDATE reservas SET mesa_id = ?, ambiente = ?, data = ?, horario = ?, pessoas = ?,
          inicio = ?, fim = ?, nome_cliente = ?, contato = ?, observacao = ? WHERE empresa_id = ? AND codigo = ?`,
        nova.mesaId, nova.ambiente, nova.data, nova.horario, nova.pessoas, nova.inicio, nova.fim,
        cliente?.nomeCliente === '' ? null : nova.nomeCliente ?? null, cliente?.contato === '' ? null : nova.contato ?? null,
        cliente?.observacao === '' ? null : nova.observacao ?? null,
        empresaId, id);
        return { ok: true, reserva: obterReserva(empresaId, id) };
      });
    },
    async reservaCancelar(empresaId, id) {
      return lerReserva(obter(`UPDATE reservas SET status = 'cancelada' WHERE empresa_id = ? AND codigo = ?
        RETURNING ${COLUNAS_RESERVA}`, empresaId, id));
    },
    async reservaReativar(empresaId, id) {
      return transacionar(() => {
        const atual = obterReserva(empresaId, id);
        if (!atual) return { ...CONFLITO };
        if (atual.status === 'confirmada') return { ok: true, reserva: atual };
        if (atual.mesaId == null || !mesaExiste(empresaId, atual.mesaId, atual.ambiente) || ocupada(empresaId, atual.mesaId, atual.inicio, atual.fim, id)) return { ...CONFLITO };
        gravar("UPDATE reservas SET status = 'confirmada' WHERE empresa_id = ? AND codigo = ?", empresaId, id);
        return { ok: true, reserva: { ...atual, status: 'confirmada' } };
      });
    },

    async conhecimentoListar(empresaId, { incluirArquivo = true } = {}) {
      return transacionar(() => listarConhecimento(empresaId, incluirArquivo), inicioLeitura(incluirArquivo));
    },
    async conhecimentoObter(empresaId, id, { incluirArquivo = true } = {}) {
      return transacionar(() => {
        const item = obterItemGuardado(empresaId, id);
        return item ? carregarItem(item, incluirArquivo) : null;
      }, inicioLeitura(incluirArquivo));
    },
    async conhecimentoCriar(empresaId, item, maxItens) {
      return transacionar(() => {
        if (obter('SELECT COUNT(*) AS n FROM conhecimento WHERE empresa_id = ?', empresaId).n >= maxItens) {
          return { ok: false, motivo: 'limite' };
        }
        const { id } = obter(`UPDATE empresas SET prox_conhecimento = prox_conhecimento + 1 WHERE id = ?
          RETURNING prox_conhecimento - 1 AS id`, empresaId);
        const novo = { id, ...item };
        gravar('INSERT INTO conhecimento (empresa_id, id, item) VALUES (?, ?, ?)', empresaId, id, JSON.stringify(guardarArquivo(empresaId, novo)));
        return { ok: true, item: novo };
      });
    },
    async conhecimentoEditar(empresaId, id, mudancas) {
      return transacionar(() => {
        const atual = obterItemGuardado(empresaId, id);
        if (!atual) return null;
        const novo = { ...atual, ...mudancas };
        for (const k of Object.keys(mudancas)) if (mudancas[k] === undefined) delete novo[k];
        if (Object.hasOwn(mudancas, 'arquivo')) delete novo.arquivoChave;
        const guardado = guardarArquivo(empresaId, novo);
        gravar('UPDATE conhecimento SET item = ? WHERE empresa_id = ? AND id = ?', JSON.stringify(guardado), empresaId, id);
        if (atual.arquivoChave && atual.arquivoChave !== guardado.arquivoChave) transacaoAtual.arquivosDescartar.push(atual.arquivoChave);
        return carregarItem(guardado, true);
      });
    },
    async conhecimentoExcluir(empresaId, id) {
      return transacionar(() => {
        const linha = obter('DELETE FROM conhecimento WHERE empresa_id = ? AND id = ? RETURNING item', empresaId, id);
        if (!linha) return null;
        const item = JSON.parse(linha.item);
        if (item.arquivoChave) transacaoAtual.arquivosDescartar.push(item.arquivoChave);
        return carregarItem(item, true);
      });
    },

    async historicoAcrescentar(ev) { return transacionar(() => acrescentarEvento(ev)); },
    async historicoListar(empresaId, { entidade, entidadeId, limite } = {}) {
      const n = Math.trunc(Math.min(Math.max(Number(limite) || 200, 1), 1000));
      const id = entidadeId ? String(entidadeId) : null;
      return listar(`SELECT seq, evento FROM historico WHERE empresa_id = ? AND (? IS NULL OR entidade = ?)
        AND (? IS NULL OR entidade_id = ?) ORDER BY seq DESC LIMIT ?`, empresaId, entidade || null, entidade || null, id, id, n).map(lerEvento);
    },
    async historicoObter(empresaId, seq) {
      return lerEvento(obter('SELECT seq, evento FROM historico WHERE empresa_id = ? AND seq = ?', empresaId, seq));
    },
    async historicoDesfeito(empresaId, seq) {
      return Boolean(obter("SELECT 1 FROM historico WHERE empresa_id = ? AND ref_seq = ? AND acao = 'desfeita'", empresaId, seq));
    },
    async historicoExcluidas() {
      return listar("SELECT seq, evento FROM historico WHERE acao = 'excluida' AND entidade = 'empresa' ORDER BY seq DESC").map(lerEvento);
    },

    async empresaExcluir(id, evento) {
      return transacionar(() => {
        descartarArquivosDaEmpresa(id);
        gravar('DELETE FROM empresas WHERE id = ?', id);
        return acrescentarEvento(evento);
      });
    },
    async tentativasAdminObter() { return { ...(obter('SELECT n, ate FROM tentativas_admin WHERE id = 1') || { n: 0, ate: 0 }) }; },
    ...operacoesUsuariosSqlite({ obter, listar, gravar, transacionar, p }),
    ...operacoesAcessoSql({ obter: (sql, ...params) => obter(sql, ...params) ?? null, listar, gravar: (sql, ...params) => gravar(sql, ...params).changes, p }),
    // MIA (feature 008): tabelas próprias (0010); vários comandos juntos rodam na transação já aberta pela fila do store.
    ...operacoesMiaSql({ obter: (sql, ...params) => obter(sql, ...params) ?? null, listar, gravar: (sql, ...params) => gravar(sql, ...params).changes,
      lote: (comandos) => transacionar(() => comandos.map(([sql, ...params]) => gravar(sql, ...params).changes)) }),
    async tentativasAdminGravar({ n, ate }) {
      gravar('INSERT INTO tentativas_admin (id, n, ate) VALUES (1, ?, ?) ON CONFLICT (id) DO UPDATE SET n = excluded.n, ate = excluded.ate', n, ate);
    },
  };

  const repositorio = { plat: p };
  for (const [nome, operacao] of Object.entries(interno)) {
    if (nome !== 'plat') repositorio[nome] = (...args) => enfileirar(chaveFila, () => operacao(...args));
  }
  repositorio.transacao = (executar) => enfileirar(chaveFila, () => transacionar(() => executar(interno)));
  let fechado = false;
  function fecharBanco() {
    if (fechado) return;
    try {
      // Na saída síncrona, pode haver uma transação interrompida. O checkpoint
      // incorpora somente gravações confirmadas e não deve esperar outro leitor.
      if (db.isTransaction) db.exec('ROLLBACK');
      if (liberarArquivo) {
        db.exec('PRAGMA busy_timeout = 0');
        if (db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get().busy) {
          throw new Error('Checkpoint do SQLite ocupado; o WAL será recuperado na próxima abertura');
        }
      }
    } finally {
      db.close();
      fechado = true;
      liberarArquivo?.();
    }
  }
  let fechamento;
  repositorio.fechar = () => {
    fechamento ??= enfileirar(chaveFila, fecharBanco);
    return fechamento;
  };
  repositorio.fecharNaSaida = fecharBanco;
  return repositorio;
}
