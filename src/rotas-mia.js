// MIA (feature 008): rotas /empresas/:id/mia/*. Devolve a resposta do núcleo ou null quando a rota não é daqui.
// Nenhuma rota atual muda. Contrato: _reversa_forward/008-mia-modo-inteligente-analise/interfaces/mia-http.md
// Sem Node aqui. c = mesmo contexto das outras rotas (rotas-usuarios.js), mais reautenticado e exigirReautenticacao.
import { registrar } from './historico.js';
import {
  CANAIS, DESFECHOS, LIMITES, miaPode, validarLote, validarAcesso, validarAcao, periodoDe, somarDias, diaDoInstante,
  hashContato, contatoFinal, contatoMascarado, motivoCanonico, taxasDoFunil, completarSerie, conversaPublica,
} from './mia.js';
import { ErroBusca, buscarPagina, chaveDaEmpresa } from './mia-busca.js';
import { instrucaoDe, lerRespostas, parametroPublico, respostaPublica, validarParametros } from './mia-parametros.js';
import { configDe, esperaMin, horaLocal, planejarRodada, travada, validarVigia } from './mia-vigia.js';

const NAO_HABILITADO = { erro: 'módulo não habilitado' };
const PAGINAS_BUSCA = 10; // teto por busca: a plataforma tem cota de chamadas por hora
const INTERVALO_BUSCA_MS = 2 * 60 * 1000; // entre dois inícios de busca da mesma empresa, na mesma instância
const STATUS_BUSCA = { chave: 502, limite: 503, indisponivel: 502 };

export async function rotasMia(c) {
  const { req, ctx, store, resp, partes } = c;
  if (partes[0] !== 'empresas' || partes[2] !== 'mia' || !partes[1]) return null;
  const empresaId = c.idDe(1);
  const metodo = req.metodo;
  const sub = partes[3];
  const negar = () => c.semPermissao();

  if (typeof store.miaAcessoObter !== 'function') return resp(501, { erro: 'módulo não disponível neste banco' });
  // Só o estado dispensa a leitura da empresa: a tela o chama a cada troca de empresa (1 ida ao banco). Empresa inexistente recebe 404 nas demais rotas.
  const existe = async () => Boolean(await store.empresaObter(empresaId, { incluirConhecimento: false }));

  const acesso = await store.miaAcessoObter(empresaId);
  const ligada = Boolean(acesso?.ativo);
  const estado = { ativo: ligada, retencaoDias: acesso?.retencaoDias ?? LIMITES.retencaoPadrao, liberadoEm: acesso?.liberadoEm ?? null };
  const agoraIso = () => new Date(ctx.agora()).toISOString();
  const hoje = () => diaDoInstante(ctx.agora(), ctx.fuso);
  const chaveBusca = () => chaveDaEmpresa(ctx.conversasChaves, empresaId); // nunca sai daqui para resposta, log ou banco
  // Contato vira hash + 4 dígitos antes de ir ao banco; vale para o envio do fluxo e para a busca.
  const ingerir = async (validadas) => {
    const conversas = [];
    for (const { contato, ...resto } of validadas) {
      conversas.push({ ...resto, contatoHash: await hashContato(c.plat, acesso.salt, contato), contatoFinal: contatoFinal(contato) });
    }
    const r = await store.miaIngerir(empresaId, conversas, agoraIso());
    // Retenção oportunista: cada envio apaga um pouco do que já venceu, sem tarefa agendada.
    await store.miaRetencaoAplicar(empresaId, somarDias(hoje(), -estado.retencaoDias), undefined, agoraIso());
    return { recebidas: conversas.length, ...r };
  };
  const auditar = (acao, entidadeId, antes, depois) => registrar(store, { empresaId, entidade: 'mia', entidadeId, ...c.ator, acao, antes, depois });

  // GET /mia/estado: nunca 404, a tela usa para decidir se mostra a aba. A chave de ingestão não lê nada.
  if (sub === 'estado' && partes.length === 4 && metodo === 'GET') {
    if (!miaPode(c.papel, 'ver')) return negar();
    // Só o sim ou não vai para a tela. Com o Vigia ativo a busca fica desligada; ele só é lido quando faz diferença.
    const buscaLigada = chaveBusca() !== null && !(ligada && (await store.miaVigiaObter(empresaId))?.ativo);
    return resp(200, { ...estado, buscaLigada });
  }

  // PUT /mia/acesso: só o ADM, com reautenticação. Desligar mantém os dados.
  if (sub === 'acesso' && partes.length === 4 && metodo === 'PUT') {
    if (!miaPode(c.papel, 'ligar')) return negar();
    if (!c.reautenticado) return c.exigirReautenticacao();
    if (!(await existe())) return resp(404, { erro: 'empresa inexistente' });
    const v = validarAcesso(await c.lerCorpo(req));
    if (v.erro) return resp(400, { erro: v.erro });
    const retencaoDias = v.retencaoDias ?? estado.retencaoDias;
    const salt = acesso?.salt ?? c.plat.aleatorio(18);
    const novo = await store.miaAcessoDefinir(empresaId, { ativo: v.ativo, retencaoDias, salt, em: agoraIso(), por: c.ator.operador ?? c.papel });
    await auditar(v.ativo ? 'mia_ligada' : 'mia_desligada', 'acesso', { ativo: ligada, retencaoDias: estado.retencaoDias }, { ativo: novo.ativo, retencaoDias: novo.retencaoDias });
    return resp(200, { ativo: novo.ativo, retencaoDias: novo.retencaoDias, liberadoEm: novo.liberadoEm });
  }

  // Daqui em diante, sem o módulo ligado a empresa não tem MIA: 404, como se a rota não existisse.
  if (!['conversas', 'buscar', 'resumo', 'palavras', 'motivos', 'acoes', 'contatos', 'parametros', 'respostas', 'vigia'].includes(sub)) return null;
  if (!ligada) return resp(404, NAO_HABILITADO);

  const consulta = new URL(req.url, 'http://x').searchParams;
  const q = Object.fromEntries(consulta);
  const periodo = () => {
    const p = periodoDe({ de: q.de, ate: q.ate }, hoje());
    if (p.erro) return p;
    if (q.canal !== undefined && !CANAIS.includes(q.canal)) return { erro: `canal inválido (use ${CANAIS.join(', ')})` };
    if (q.desfecho !== undefined && !DESFECHOS.includes(q.desfecho)) return { erro: `desfecho inválido (use ${DESFECHOS.join(', ')})` };
    return { ...p, ...(q.canal ? { canal: q.canal } : {}), ...(q.desfecho ? { desfecho: q.desfecho } : {}) };
  };

  // POST /mia/conversas: recebe o lote, guarda só o que a análise precisa (contato vira hash + 4 dígitos, texto cru é descartado).
  if (sub === 'conversas' && partes.length === 4 && metodo === 'POST') {
    if (!miaPode(c.papel, 'enviar')) return negar();
    const v = validarLote(await c.lerCorpo(req), ctx.fuso);
    if (v.erro) return resp(400, { erro: v.erro });
    // Respostas da IA às perguntas da empresa: o que não serve é descartado e contado, nunca derruba a conversa.
    if (!v.conversas.some((conv) => conv.respostas !== undefined)) return resp(200, await ingerir(v.conversas));
    const parametros = await store.miaParametrosListar(empresaId);
    let respostasIgnoradas = 0;
    const lidas = v.conversas.map(({ respostas: bruto, ...conv }) => {
      const { respostas, ignoradas } = lerRespostas(bruto, parametros);
      respostasIgnoradas += ignoradas;
      return respostas === undefined ? conv : { ...conv, respostas };
    });
    return resp(200, { ...await ingerir(lidas), respostasIgnoradas });
  }

  // POST /mia/buscar { pagina }: lê uma página de contatos ativos na plataforma e grava como o envio do fluxo. A tela segue `proxima`.
  if (sub === 'buscar' && partes.length === 4 && metodo === 'POST') {
    if (!miaPode(c.papel, 'buscar')) return negar();
    const pagina = (await c.lerCorpo(req))?.pagina;
    if (!Number.isInteger(pagina) || pagina < 1 || pagina > PAGINAS_BUSCA) return resp(400, { erro: `pagina deve ser um número inteiro de 1 a ${PAGINAS_BUSCA}` });
    const chave = chaveBusca();
    if (!chave) return resp(409, { erro: 'A busca de conversas ainda não está ligada nesta empresa.' });
    if ((await store.miaVigiaObter(empresaId))?.ativo) {
      return resp(409, { erro: 'A leitura automática está ligada nesta empresa. A busca direta fica desligada para não contar em dobro.' });
    }
    if (pagina === 1) { // conta o início, mesmo que a busca falhe depois; as páginas seguintes são da mesma busca
      const agora = ctx.agora();
      if (agora - (ctx.inicioBuscaMia.get(empresaId) ?? -Infinity) < INTERVALO_BUSCA_MS) {
        return resp(503, { erro: 'Esta empresa acabou de ser atualizada. Tente de novo em 2 minutos.' });
      }
      ctx.inicioBuscaMia.set(empresaId, agora);
    }
    let lida;
    try {
      lida = await buscarPagina({ chave, pagina, agora: ctx.agora(), fuso: ctx.fuso, buscar: ctx.conversasBuscar, ...(ctx.conversasBase ? { base: ctx.conversasBase } : {}) });
    } catch (e) {
      const erro = e instanceof ErroBusca ? e : new ErroBusca('indisponivel'); // nada do erro original vai para a resposta
      return resp(STATUS_BUSCA[erro.codigo] ?? 502, { erro: erro.message });
    }
    let gravado = { recebidas: 0, criadas: 0, atualizadas: 0 };
    if (lida.conversas.length) {
      const v = validarLote({ conversas: lida.conversas }, ctx.fuso);
      if (v.erro) return resp(502, { erro: new ErroBusca('indisponivel').message });
      gravado = await ingerir(v.conversas);
    }
    return resp(200, { pagina, proxima: lida.proxima, contatos: lida.contatos, ...gravado });
  }

  // GET /mia/conversas: lista com resumo. A Equipe vê só números, nunca o texto das conversas.
  if (sub === 'conversas' && partes.length === 4 && metodo === 'GET') {
    if (!miaPode(c.papel, 'conversas')) return negar();
    const p = periodo();
    if (p.erro) return resp(400, { erro: p.erro });
    if (q.motivo) p.motivo = motivoCanonico(String(q.motivo)).slice(0, LIMITES.motivoMax);
    const pagina = Math.max(1, Number.parseInt(q.pagina ?? '1', 10) || 1);
    const r = await store.miaConversasListar(empresaId, p, { limite: LIMITES.paginaConversas, deslocamento: (pagina - 1) * LIMITES.paginaConversas });
    return resp(200, { pagina, porPagina: LIMITES.paginaConversas, total: r.total, itens: r.itens.map(conversaPublica) });
  }

  if (sub === 'resumo' && partes.length === 4 && metodo === 'GET') {
    if (!miaPode(c.papel, 'ver')) return negar();
    const p = periodo();
    if (p.erro) return resp(400, { erro: p.erro });
    const base = { de: p.de, ate: p.ate, ...(p.canal ? { canal: p.canal } : {}) };
    const [funil, canais, usuarios, serie, acoes, ultimaRecebidaEm] = await Promise.all([
      store.miaFunil(empresaId, base), store.miaCanais(empresaId, base), store.miaUsuarios(empresaId, base),
      store.miaSerie(empresaId, base), store.miaAcaoContagem(empresaId), store.miaUltimaRecebida(empresaId),
    ]);
    return resp(200, {
      periodo: { de: p.de, ate: p.ate }, funil, taxas: taxasDoFunil(funil), canais,
      usuarios: { distintos: usuarios.distintos, novos: usuarios.novos, recorrentes: usuarios.recorrentes,
        ranking: usuarios.ranking.map((u) => ({ contato: contatoMascarado(u.contatoFinal), conversas: u.conversas, mensagens: u.mensagens })) },
      serie: completarSerie(serie, p.de, p.ate), acoes, ultimaRecebidaEm: ultimaRecebidaEm ?? null,
    });
  }

  if (sub === 'palavras' && partes.length === 4 && metodo === 'GET') {
    if (!miaPode(c.papel, 'ver')) return negar();
    const p = periodo();
    if (p.erro) return resp(400, { erro: p.erro });
    const limite = Math.min(LIMITES.palavrasMax, Math.max(1, Number.parseInt(q.limite ?? String(LIMITES.palavrasPadrao), 10) || LIMITES.palavrasPadrao));
    return resp(200, { palavras: await store.miaPalavras(empresaId, p, limite) });
  }

  if (sub === 'motivos' && partes.length === 4 && metodo === 'GET') {
    if (!miaPode(c.papel, 'ver')) return negar();
    if (!['desistiu', 'reclamou'].includes(q.tipo)) return resp(400, { erro: 'tipo deve ser desistiu ou reclamou' });
    const p = periodoDe({ de: q.de, ate: q.ate }, hoje());
    if (p.erro) return resp(400, { erro: p.erro });
    return resp(200, { motivos: await store.miaMotivos(empresaId, p, q.tipo) });
  }

  // Parâmetros: o que a empresa quer saber das conversas. A chave da empresa (fluxo) lê só os ativos.
  if (sub === 'parametros' && partes.length === 4 && (metodo === 'GET' || metodo === 'PUT')) {
    if (!miaPode(c.papel, metodo === 'GET' ? 'lerParametros' : 'salvarParametros')) return negar();
    // versao = resumo da lista completa: quem salva por cima de uma lista velha excluiria o que outra pessoa criou.
    const versaoDe = (lista) => c.plat.sha256Hex(JSON.stringify(lista.map(parametroPublico)));
    const corpoDe = async (lista) => ({ parametros: lista.map(parametroPublico), instrucao: instrucaoDe(lista), versao: await versaoDe(lista) });
    if (metodo === 'GET') {
      const lista = await store.miaParametrosListar(empresaId);
      if (miaPode(c.papel, 'salvarParametros')) return resp(200, await corpoDe(lista));
      const ativos = lista.filter((p) => p.ativo);
      return resp(200, { parametros: ativos.map(parametroPublico), instrucao: instrucaoDe(ativos) });
    }
    const corpoEnviado = await c.lerCorpo(req);
    const v = validarParametros(corpoEnviado);
    if (v.erro) return resp(400, { erro: v.erro });
    const antes = (await store.miaParametrosListar(empresaId)).map(parametroPublico);
    if (corpoEnviado.versao !== undefined && corpoEnviado.versao !== await versaoDe(antes)) {
      return resp(409, { erro: 'As perguntas foram alteradas por outra pessoa. Recarregue antes de salvar.' });
    }
    const r = await store.miaParametrosSalvar(empresaId, v.parametros, agoraIso());
    if (!r.ok) {
      if (r.motivo === 'tem_respostas') return resp(409, { erro: 'Este item já tem respostas. Crie outro no lugar.' });
      return resp(400, { erro: r.motivo === 'id_desconhecido' ? `parametros: id desconhecido${r.id ? ` (${r.id})` : ''}` : 'parametros: lista recusada' });
    }
    const corpo = await corpoDe(r.parametros);
    if (JSON.stringify(antes) !== JSON.stringify(corpo.parametros)) {
      await auditar('mia_parametros_alterados', 'parametros', { parametros: antes }, { parametros: corpo.parametros });
    }
    return resp(200, corpo);
  }

  // MIA Vigia: horário da leitura automática (ADM e Gestor).
  if (sub === 'vigia' && partes.length === 4 && (metodo === 'GET' || metodo === 'PUT')) {
    if (!miaPode(c.papel, 'configurarVigia')) return negar();
    const publico = (v) => ({ ...configDe(v), ultimaLeituraEm: v?.ultimaOkEm ?? null, proximaLeituraEm: (v?.ativo && v.proximaEm) || null });
    const atual = await store.miaVigiaObter(empresaId);
    if (metodo === 'GET') return resp(200, publico(atual));
    const v = validarVigia(await c.lerCorpo(req));
    if (v.erro) return resp(400, { erro: v.erro });
    const antes = configDe(atual);
    // Salvar igual não grava: gravar limparia a próxima leitura e soltaria a trava do fluxo.
    if (JSON.stringify(antes) === JSON.stringify(v.config)) return resp(200, publico(atual));
    const salvo = await store.miaVigiaSalvar(empresaId, v.config);
    await auditar('mia_vigia_alterado', 'vigia', antes, v.config);
    return resp(200, publico(salvo));
  }

  // POST /mia/vigia/rodada: o fluxo pergunta se deve ler agora e quando voltar. Só uma chamada por vez leva `executar: true`.
  if (sub === 'vigia' && partes[4] === 'rodada' && partes.length === 5 && metodo === 'POST') {
    if (!miaPode(c.papel, 'rodarVigia')) return negar();
    const vazia = { executar: false, reagendar: false, rodada: null, desde: null, desdeUnix: null, ate: null, proximaEm: null, proximaLocal: null, esperaMin: null, instrucao: null };
    for (let tentativa = 0; tentativa < 3; tentativa++) {
      const guardado = await store.miaVigiaObter(empresaId);
      const agora = ctx.agora();
      // Trava: a próxima leitura já está marcada. Na segunda volta, `proximaEm` guardada quer dizer que outra chamada levou a vez.
      if (travada(guardado, agora) || (tentativa > 0 && guardado?.proximaEm)) return resp(200, vazia);
      const plano = planejarRodada(guardado, agora, ctx.fuso);
      const instrucao = plano.executar ? instrucaoDe((await store.miaParametrosListar(empresaId)).filter((p) => p.ativo)) : null;
      const rodada = plano.executar ? c.plat.uuid() : null;
      const levou = await store.miaVigiaReservar(empresaId, { controle: guardado?.controle ?? 0, proximaEm: plano.proximaEm, rodada, rodadaAte: plano.ate ?? null });
      // Quem perde lê de novo: se foi a configuração que mudou no meio, a trava está solta e a rodada é refeita com o horário novo.
      if (!levou) continue;
      return resp(200, { ...vazia, executar: plano.executar, reagendar: true, proximaEm: plano.proximaEm,
        proximaLocal: horaLocal(Date.parse(plano.proximaEm), ctx.fuso), esperaMin: esperaMin(Date.parse(plano.proximaEm), agora),
        ...(plano.executar ? { rodada, desde: plano.desde, desdeUnix: Math.floor(Date.parse(plano.desde) / 1000), ate: plano.ate, instrucao } : {}) });
    }
    // Três mudanças de configuração seguidas no mesmo instante: erro, para o fluxo tentar de novo em vez de parar.
    return resp(503, { erro: 'A configuração está mudando agora. Tente de novo.' });
  }

  // POST /mia/vigia/fim { rodada, ok }: com ok, a próxima rodada começa de onde esta parou; sem ok, relê.
  if (sub === 'vigia' && partes[4] === 'fim' && partes.length === 5 && metodo === 'POST') {
    if (!miaPode(c.papel, 'rodarVigia')) return negar();
    const corpo = await c.lerCorpo(req);
    if (typeof corpo?.rodada !== 'string' || !corpo.rodada || typeof corpo.ok !== 'boolean') return resp(400, { erro: 'informe rodada (texto) e ok (verdadeiro ou falso)' });
    if (!(await store.miaVigiaConcluir(empresaId, { rodada: corpo.rodada, ok: corpo.ok, em: agoraIso() }))) {
      return resp(409, { erro: 'Esta rodada não é a atual.' });
    }
    return resp(200, { ok: corpo.ok });
  }

  // GET /mia/respostas: contagem por parâmetro. O texto livre é da conversa: a Equipe recebe só a quantidade.
  if (sub === 'respostas' && partes.length === 4 && metodo === 'GET') {
    if (!miaPode(c.papel, 'ver')) return negar();
    const p = periodo();
    if (p.erro) return resp(400, { erro: p.erro });
    const comTexto = miaPode(c.papel, 'conversas');
    return resp(200, { parametros: (await store.miaRespostasResumo(empresaId, p)).map((r) => respostaPublica(r, { comTexto })) });
  }

  // Ações de melhoria: o texto é livre e interno, por isso a Equipe só vê a contagem (em /resumo).
  if (sub === 'acoes') {
    if (!miaPode(c.papel, 'acoes')) return negar();
    if (partes.length === 4 && metodo === 'GET') return resp(200, { acoes: await store.miaAcaoListar(empresaId) });
    if (partes.length === 4 && metodo === 'POST') {
      const v = validarAcao(await c.lerCorpo(req));
      if (v.erro) return resp(400, { erro: v.erro });
      const a = await store.miaAcaoCriar(empresaId, { id: c.plat.uuid(), ...v, criadaEm: agoraIso() });
      await auditar('acao_criada', a.id, null, { descricao: a.descricao, motivo: a.motivo });
      return resp(201, a);
    }
    if (partes.length === 5 && metodo === 'PATCH') {
      const v = validarAcao(await c.lerCorpo(req), { parcial: true });
      if (v.erro) return resp(400, { erro: v.erro });
      const id = c.idDe(4);
      const a = await store.miaAcaoAtualizar(empresaId, id, { ...v, concluidaEm: agoraIso() });
      if (!a) return resp(404, { erro: 'ação inexistente' });
      if (v.status) await auditar(v.status === 'feita' ? 'acao_concluida' : 'acao_reaberta', id, null, { status: a.status });
      return resp(200, a);
    }
    return null;
  }

  // POST /mia/contatos/apagar { contato }: direito de exclusão (LGPD). Apaga todas as conversas daquele contato.
  if (sub === 'contatos' && partes[4] === 'apagar' && partes.length === 5 && metodo === 'POST') {
    if (!miaPode(c.papel, 'apagarContato')) return negar();
    const corpo = await c.lerCorpo(req);
    if (typeof corpo?.contato !== 'string' && typeof corpo?.contato !== 'number') return resp(400, { erro: 'contato obrigatório' });
    const apagadas = await store.miaContatoApagar(empresaId, await hashContato(c.plat, acesso.salt, String(corpo.contato)), agoraIso());
    // O registro guarda só o final do contato, nunca o número inteiro.
    await auditar('contato_apagado', 'contato', null, { contato: contatoMascarado(contatoFinal(String(corpo.contato))), apagadas });
    return resp(200, { apagadas });
  }
  return null;
}
