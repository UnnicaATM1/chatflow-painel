// Espelha o D1 de PRODUÇÃO no D1 de TESTE (staging). Rodado pelo João, nunca por agente (docs/espelho-teste.md).
//
//   node scripts/espelhar-para-teste.mjs --destino chatflow-staging [--gravar] [--completo] [--backup-dir <pasta>]
//
// TRAVA: o nome do banco de teste é lido de wrangler.jsonc (env.staging). O destino informado tem de ser IGUAL a ele;
// qualquer outro valor (inclusive o de produção, vazio ou argumento ambíguo/repetido) é recusado ANTES de qualquer comando.
// Além disso, todo comando do wrangler passa por uma segunda trava: em produção só `d1 export` (leitura) é aceito.
// PADRÃO É DRY-RUN: exporta a produção, lê o teste e mostra as contagens por tabela; nada é gravado.
// --gravar: exporta o teste para backup (backups/), importa e confere as contagens (tudo-ou-nada: se divergir, restaura o backup).
// Por padrão anonimiza nome do cliente, contato e observação (reservas e eventos do histórico). --completo copia tudo e
// o relatório avisa que dado pessoal real foi para o teste.
// Copia: workspaces, empresas, ambientes, mesas, reservas (e reservas_codigos), historico, conhecimento, membros (com o
// hash da senha) e membro_empresas. NÃO copia sessões, tentativas de login nem tokens de senha (e os apaga no teste).
// Anexos do conhecimento (R2): só conta e registra a lacuna. Nada aqui lê ou grava segredo, e-mail ou token em log.
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, delimiter, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';

export class ErroTrava extends Error {}

// Tabelas copiadas, na ordem de inserção (pais antes dos filhos). `reservas_codigos` entra depois de `reservas`.
export const COPIADAS = ['workspaces', 'empresas', 'ambientes', 'mesas', 'conhecimento', 'membros', 'membro_empresas', 'reservas', 'reservas_codigos', 'historico'];
// Tabelas que NÃO são copiadas e ficam vazias no teste depois do espelho.
export const EXCLUIDAS = ['sessoes_acesso', 'tentativas_login', 'tokens_senha'];

// ---------- configuração (wrangler.jsonc) e trava

export function removerComentariosJsonc(texto) {
  let saida = '';
  let i = 0;
  while (i < texto.length) {
    const c = texto[i];
    if (c === '"') {
      let j = i + 1;
      while (j < texto.length && texto[j] !== '"') j += texto[j] === '\\' ? 2 : 1;
      saida += texto.slice(i, j + 1);
      i = j + 1;
    } else if (c === '/' && texto[i + 1] === '/') {
      while (i < texto.length && texto[i] !== '\n') i++;
    } else if (c === '/' && texto[i + 1] === '*') {
      i = texto.indexOf('*/', i + 2);
      i = i < 0 ? texto.length : i + 2;
    } else { saida += c; i++; }
  }
  return saida.replace(/,(\s*[}\]])/g, '$1');
}

export function lerBancos(textoJsonc) {
  const config = JSON.parse(removerComentariosJsonc(textoJsonc));
  const nome = (lista) => lista?.[0]?.database_name;
  const producao = nome(config.d1_databases);
  const teste = nome(config.env?.staging?.d1_databases);
  if (typeof producao !== 'string' || !producao.trim()) throw new ErroTrava('wrangler.jsonc sem o banco de produção (d1_databases[0].database_name)');
  if (typeof teste !== 'string' || !teste.trim()) throw new ErroTrava('wrangler.jsonc sem o banco de teste (env.staging.d1_databases[0].database_name)');
  if (producao === teste) throw new ErroTrava('o banco de teste e o de produção têm o mesmo nome no wrangler.jsonc: recusado');
  // Nome não basta: o database_id é o que identifica o banco de verdade. Os dois têm de existir e ser diferentes.
  const id = (lista) => lista?.[0]?.database_id;
  const producaoId = id(config.d1_databases);
  const testeId = id(config.env?.staging?.d1_databases);
  const valido = (v) => typeof v === 'string' && v.trim() !== '';
  if (!valido(producaoId) || !valido(testeId)) throw new ErroTrava('wrangler.jsonc sem database_id da produção ou do teste: recusado');
  if (producaoId === testeId) throw new ErroTrava('o banco de teste e o de produção têm o mesmo database_id no wrangler.jsonc: recusado');
  return { producao, teste, producaoId, testeId };
}

// Interpreta os argumentos e aplica a trava. Lança ErroTrava sem executar nada.
export function validarArgumentos(argv, bancos) {
  const opcoes = { destino: undefined, gravar: false, completo: false, backupDir: 'backups' };
  let destinos = 0;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--gravar') opcoes.gravar = true;
    else if (a === '--completo') opcoes.completo = true;
    else if (a === '--destino' || a.startsWith('--destino=')) {
      destinos++;
      let valor;
      if (a === '--destino') { valor = argv[++i]; if (valor === undefined || valor.startsWith('--')) valor = ''; } else valor = a.slice('--destino='.length);
      opcoes.destino = valor;
    } else if (a === '--backup-dir') {
      const v = argv[++i];
      if (!v || v.startsWith('-')) throw new ErroTrava('--backup-dir sem pasta (ou começando com "-")');
      // Sem shell, mas a pasta vira argumento do wrangler: nada de caractere de controle, aspas ou metacaracteres.
      if (/[\u0000-\u001f"'`<>|*?;&$%!^]/.test(v)) throw new ErroTrava('--backup-dir com caractere não permitido');
      opcoes.backupDir = v;
    } else throw new ErroTrava(`argumento não reconhecido ou ambíguo: ${a.startsWith('--') ? a.split('=')[0] : 'argumento posicional'}`);
  }
  if (destinos === 0) throw new ErroTrava('informe o banco de destino: --destino <nome do banco de teste>');
  if (destinos > 1) throw new ErroTrava('--destino repetido: argumento ambíguo');
  if (!opcoes.destino || !opcoes.destino.trim()) throw new ErroTrava('--destino vazio');
  if (opcoes.destino === bancos.producao) throw new ErroTrava('o destino é o banco de PRODUÇÃO: recusado');
  if (opcoes.destino !== bancos.teste) throw new ErroTrava(`o destino informado não é o banco de teste do wrangler.jsonc (env.staging = ${bancos.teste}): recusado`);
  return opcoes;
}

// Segunda trava, na hora de cada comando: produção só aceita exportar; todo o resto só vale para o banco de teste.
export function conferirComando(args, bancos, configPath) {
  const [grupo, acao, banco] = args;
  if (configPath !== undefined) {
    const i = args.indexOf('--config');
    if (i < 0 || args[i + 1] !== configPath || args.lastIndexOf('--config') !== i) throw new ErroTrava('comando do wrangler sem o --config validado do wrangler.jsonc');
  }
  if (grupo !== 'd1') throw new ErroTrava(`comando do wrangler fora do escopo: ${grupo}`);
  if (banco === bancos.producao) {
    if (acao !== 'export' || !args.includes('--remote')) throw new ErroTrava('produção só aceita d1 export --remote (leitura)');
    return;
  }
  if (banco !== bancos.teste) throw new ErroTrava(`banco fora do escopo no comando do wrangler: ${String(banco)}`);
  if (!['export', 'execute'].includes(acao)) throw new ErroTrava(`ação do wrangler fora do escopo: ${acao}`);
}

// ---------- leitura do export (SQL do `wrangler d1 export`, carregado num SQLite em memória)

const ehGatilho = (sql) => /^\s*CREATE\s+(TEMP(ORARY)?\s+)?TRIGGER/i.test(sql);

export async function lerDump(textoSql) {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = OFF'); // o export pode trazer filhos antes dos pais
  const gatilhos = [];
  try {
    let resto = textoSql.trim();
    while (resto) {
      const instrucao = db.prepare(resto);
      const texto = instrucao.sourceSQL;
      if (!texto.trim()) break;
      // Gatilhos ficam para o fim: carregar os dados não pode disparar regras do banco.
      if (ehGatilho(texto)) gatilhos.push(texto.trim()); else instrucao.run();
      resto = resto.slice(texto.length).trimStart();
    }
    const existe = (t) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t));
    const dados = {};
    for (const tabela of COPIADAS) {
      if (!existe(tabela)) throw new ErroTrava(`a tabela ${tabela} não existe no export (migrações em dia?)`);
      // Colunas geradas (ex.: chave_hash) não se gravam: o banco recalcula.
      const colunas = db.prepare(`PRAGMA table_xinfo(${tabela})`).all().filter((c) => c.hidden === 0).map((c) => c.name);
      dados[tabela] = db.prepare(`SELECT ${colunas.join(', ')} FROM ${tabela} ORDER BY rowid`).all().map((l) => ({ ...l }));
    }
    // As excluídas não são copiadas; só são lidas para a RESTAURAÇÃO do teste (o backup tem o estado anterior inteiro).
    const excluidas = {};
    for (const tabela of EXCLUIDAS) excluidas[tabela] = existe(tabela) ? db.prepare(`SELECT * FROM ${tabela} ORDER BY rowid`).all().map((l) => ({ ...l })) : [];
    // Tabelas que o DELETE das copiadas apaga POR CASCATA (ex.: usuario_empresas, idempotencia). Entram no backup e na restauração.
    const cascata = {};
    const raizes = new Set([...COPIADAS, ...EXCLUIDAS]);
    const todas = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map((l) => l.name);
    for (let mudou = true; mudou;) {
      mudou = false;
      for (const t of todas) {
        if (raizes.has(t)) continue;
        const filha = db.prepare(`PRAGMA foreign_key_list("${t}")`).all().some((f) => raizes.has(f.table) && String(f.on_delete).toUpperCase() === 'CASCADE');
        if (filha) { raizes.add(t); mudou = true; }
      }
    }
    for (const t of raizes) {
      if (COPIADAS.includes(t) || EXCLUIDAS.includes(t)) continue;
      const colunas = db.prepare(`PRAGMA table_xinfo("${t}")`).all().filter((c) => c.hidden === 0).map((c) => c.name);
      cascata[t] = db.prepare(`SELECT ${colunas.join(', ')} FROM "${t}" ORDER BY rowid`).all().map((l) => ({ ...l }));
    }
    const migracoes = existe('d1_migrations') ? db.prepare('SELECT name FROM d1_migrations ORDER BY id').all().map((l) => l.name) : null;
    return { dados, excluidas, cascata, gatilhos, migracoes };
  } catch (erro) {
    if (erro instanceof ErroTrava) throw erro;
    // A mensagem do SQLite pode citar um pedaço do SQL (ou seja, dado real): não é repassada.
    throw new Error(`não foi possível ler o export SQL (${erro?.code ?? 'erro do SQLite'}; detalhes omitidos)`);
  } finally {
    db.close();
  }
}

// ---------- anonimização

// Dados de cliente que o sistema grava: nomeCliente, contato e observacao (src/reservas.js validarCliente) — nas colunas
// de `reservas` e, no JSON do evento do histórico, em `antes`/`depois` em qualquer profundidade. Aceitamos também as
// grafias com sublinhado, sem acento, e o plural, em qualquer caixa.
const SUBSTITUTOS = { nomecliente: 'Cliente anonimizado', contato: 'contato anonimizado', observacao: 'observação anonimizada' };
const chaveCliente = (k) => {
  const n = String(k).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/_/g, '').toLowerCase();
  return n === 'observacoes' ? 'observacao' : n;
};
export class ErroAnonimizacao extends Error {}
const soDigitos = (s) => String(s).replace(/\D/g, '');

// Campos livres de EVENTO DE RESERVA fora dos reconhecidos (nomeCliente/contato/observacao): um telefone escrito neles, com qualquer
// pontuação, ou uma chave que por nome carrega dado de cliente (telefone, cliente, resumo, mensagem...) com texto, não pode ir ao teste.
// Datas e horas ISO são descontadas antes de procurar o telefone. Devolve descrições SEM o valor (nunca repete dado real).
const CHAVE_LIVRE_DE_CLIENTE = /(telefone|celular|whats|fone|phone|cliente|resumo|mensagem|texto|descricao|comentario|nota|detalhe|email)/;
const TELEFONE = /\+?\d(?:[\s().-]{0,2}\d){7,}/;
const semDatas = (t) => t.replace(/\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?/g, ' ').replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, ' ');
export function textoLivreSuspeito(copia) {
  const achados = [];
  const visitar = (v, chave, seq) => {
    if (Array.isArray(v)) { for (const x of v) visitar(x, chave, seq); return; }
    if (v && typeof v === 'object') { for (const [k, x] of Object.entries(v)) visitar(x, k, seq); return; }
    if (typeof v !== 'string' || v === '' || Object.values(SUBSTITUTOS).includes(v)) return;
    const nome = String(chave).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[_\s-]/g, '').toLowerCase();
    if (TELEFONE.test(semDatas(v))) achados.push(`evento seq ${seq}: telefone em campo livre (${chave})`);
    else if (CHAVE_LIVRE_DE_CLIENTE.test(nome) && SUBSTITUTOS[chaveCliente(chave)] === undefined) achados.push(`evento seq ${seq}: campo livre de cliente fora dos reconhecidos (${chave})`);
  };
  for (const h of copia.historico) {
    if (h.entidade !== 'reserva') continue;
    visitar(JSON.parse(h.evento), '', h.seq);
  }
  return achados;
}

function textos(valor, saida) {
  if (typeof valor === 'string') { if (valor !== '') saida.add(valor); } else if (valor && typeof valor === 'object') for (const v of Object.values(valor)) textos(v, saida);
  else if (typeof valor === 'number' || typeof valor === 'boolean') saida.add(String(valor));
  return saida;
}

function anonimizarObjeto(valor, originais) {
  if (Array.isArray(valor)) return valor.map((v) => anonimizarObjeto(v, originais));
  if (valor && typeof valor === 'object') {
    const saida = {};
    for (const [k, v] of Object.entries(valor)) {
      const sub = SUBSTITUTOS[chaveCliente(k)];
      if (sub !== undefined && v !== null && v !== '') { textos(v, originais); saida[k] = sub; } else saida[k] = anonimizarObjeto(v, originais);
    }
    return saida;
  }
  return valor;
}

// Devolve cópia dos dados com os dados de cliente trocados por texto fixo, e o conjunto dos valores originais (para a conferência).
// Evento do histórico que não é um objeto JSON válido é RECUSADO: não dá para saber o que ele carrega.
export function anonimizar(dados) {
  const originais = new Set();
  const troca = (linha, coluna, texto) => (linha[coluna] !== null && linha[coluna] !== undefined && linha[coluna] !== '' ? (originais.add(String(linha[coluna])), texto) : linha[coluna]);
  const copia = { ...dados };
  copia.reservas = dados.reservas.map((r) => ({ ...r, nome_cliente: troca(r, 'nome_cliente', SUBSTITUTOS.nomecliente),
    contato: troca(r, 'contato', SUBSTITUTOS.contato), observacao: troca(r, 'observacao', SUBSTITUTOS.observacao) }));
  copia.historico = dados.historico.map((h) => {
    let evento;
    try { evento = JSON.parse(h.evento); } catch { throw new ErroAnonimizacao(`evento do histórico seq ${h.seq} não é JSON válido: recusado (nada foi gravado)`); }
    if (!evento || typeof evento !== 'object' || Array.isArray(evento)) throw new ErroAnonimizacao(`evento do histórico seq ${h.seq} não é um objeto JSON: recusado (nada foi gravado)`);
    return { ...h, evento: JSON.stringify(anonimizarObjeto(evento, originais)) };
  });
  return { dados: copia, originais };
}

// Procura, nas reservas e no histórico JÁ anonimizados, qualquer valor original de cliente (em toda coluna e em todo texto
// de dentro do JSON do evento). Devolve quantos valores restaram. Não depende do texto do substituto.
export function valoresRestantes(copia, originais) {
  const folhas = new Set();
  for (const r of copia.reservas) for (const v of Object.values(r)) textos(v, folhas);
  for (const h of copia.historico) {
    for (const [k, v] of Object.entries(h)) { if (k === 'evento') textos(JSON.parse(v), folhas); else textos(v, folhas); }
  }
  const substitutos = Object.values(SUBSTITUTOS);
  const normalizar = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const todos = [...folhas].filter((f) => !substitutos.includes(f)).map(normalizar);
  const digitosDasFolhas = [...folhas].filter((f) => !substitutos.includes(f)).map(soDigitos);
  const palavras = new Set(todos.flatMap((f) => f.match(/[\p{L}\p{N}]+/gu) ?? []));
  return [...originais].filter((o) => {
    const termo = normalizar(o);
    if (!termo) return false;
    if (folhas.has(o) && !substitutos.includes(o)) return true;
    // Telefone: compara por dígitos (os 9 últimos, como o sistema), então pontuação, DDI e espaços diferentes não escondem o número.
    const d = soDigitos(o);
    if (d.length >= 8) { const fim = d.slice(-9); if (digitosDasFolhas.some((f) => f.includes(fim))) return true; }
    if (termo.length < 4) return /^\p{L}+$/u.test(termo) && palavras.has(termo);
    return todos.some((f) => f.includes(termo));
  }).length;
}

// ---------- geração do SQL de importação

function literal(v) {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number' || typeof v === 'bigint') return String(v);
  if (v instanceof Uint8Array) return `X'${Buffer.from(v).toString('hex')}'`;
  return `'${String(v).replace(/'/g, "''")}'`;
}
const inserir = (tabela, linhas, modo = 'INSERT') => linhas.map((l) => {
  const colunas = Object.keys(l);
  return `${modo} INTO ${tabela} (${colunas.join(', ')}) VALUES (${colunas.map((c) => literal(l[c])).join(', ')});`;
});

// Apaga o que o espelho substitui e insere o novo conteúdo. O histórico recusa DELETE por gatilho: os gatilhos
// `historico_*` saem e voltam (o texto vem do próprio export).
export function gerarImportacao(dados, gatilhos, excluidas = {}, cascata = {}) {
  const deHistorico = gatilhos.filter((g) => /TRIGGER\s+(IF\s+NOT\s+EXISTS\s+)?"?historico_/i.test(g));
  const nomes = deHistorico.map((g) => g.match(/TRIGGER\s+(?:IF\s+NOT\s+EXISTS\s+)?"?(\w+)/i)[1]);
  return [
    'PRAGMA defer_foreign_keys = TRUE;',
    ...EXCLUIDAS.map((t) => `DELETE FROM ${t};`),
    ...nomes.map((n) => `DROP TRIGGER IF EXISTS ${n};`),
    ...['membro_empresas', 'membros', 'conhecimento', 'historico', 'reservas_codigos', 'reservas', 'mesas', 'ambientes', 'empresas', 'workspaces'].map((t) => `DELETE FROM ${t};`),
    ...['workspaces', 'empresas', 'ambientes', 'mesas', 'conhecimento', 'membros', 'membro_empresas', 'reservas'].flatMap((t) => inserir(t, dados[t])),
    ...EXCLUIDAS.flatMap((t) => inserir(t, excluidas[t] ?? [])), // só na restauração
    ...Object.entries(cascata).flatMap(([t, linhas]) => inserir(t, linhas)), // só na restauração: o DELETE acima apagou por cascata
    ...inserir('reservas_codigos', dados.reservas_codigos, 'INSERT OR IGNORE'), // o gatilho já registrou os das reservas; faltam os das excluídas
    ...inserir('historico', dados.historico),
    ...deHistorico.map((g) => (/IF\s+NOT\s+EXISTS/i.test(g) ? g : g.replace(/TRIGGER\s+/i, 'TRIGGER IF NOT EXISTS ')).replace(/;?\s*$/, ';')),
    'UPDATE chatflow_revisao SET revisao = revisao + 1;',
  ].join('\n') + '\n';
}

const sqlContagens = (tabelas) => `SELECT ${tabelas.map((t) => `(SELECT count(*) FROM ${t}) AS ${t}`).join(', ')};\n`;

// ---------- execução

// Texto vindo de fora (stderr do wrangler) nunca vai cru para o terminal ou para o log: sem códigos de controle,
// sem e-mail, sem sequência longa que pareça token/chave, e com tamanho limitado.
export function sanitizar(texto) {
  return String(texto ?? '')
    .replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ')
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '[e-mail omitido]')
    .replace(/\b(Bearer|Basic|token|key|secret|password|senha)\b\s*[:=]?\s*\S+/gi, '$1 [omitido]')
    .replace(/[A-Za-z0-9+/_=-]{24,}/g, '[omitido]')
    .replace(/\s+/g, ' ').trim().slice(0, 300);
}

// O wrangler é chamado como `node <bin do wrangler> ...args`, sem shell: nenhum argumento é interpretado por cmd/PowerShell.
// O Wrangler 4 não exporta o subpath wrangler/bin/wrangler.js; só wrangler/package.json. O bin vem do campo `bin` dele.
function binDoPacote(pasta) {
  const arquivo = join(pasta, 'package.json');
  if (!existsSync(arquivo)) return null;
  let pkg;
  try { pkg = JSON.parse(readFileSync(arquivo, 'utf8')); } catch { return null; }
  if (pkg?.name !== 'wrangler') return null;
  const rel = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin?.wrangler;
  if (typeof rel !== 'string' || !rel) return null;
  const alvo = resolve(pasta, rel);
  const dentro = alvo.startsWith(resolve(pasta) + sep); // o bin declarado não pode apontar para fora do pacote
  return dentro && existsSync(alvo) ? alvo : null;
}

export function localizarWrangler(raiz, { path = process.env.PATH } = {}) {
  try {
    const pkg = createRequire(join(raiz, 'package.json')).resolve('wrangler/package.json');
    const bin = binDoPacote(dirname(pkg));
    if (bin) return bin;
  } catch { /* não instalado no projeto: tenta o npm global pelo PATH */ }
  for (const pasta of String(path ?? '').split(delimiter)) {
    if (!pasta) continue;
    // npm exec coloca node_modules/.bin no PATH, inclusive para pacotes em cache.
    const candidatos = basename(pasta) === '.bin' && basename(dirname(pasta)) === 'node_modules'
      ? [join(pasta, '..', 'wrangler')]
      : [join(pasta, 'node_modules', 'wrangler'), join(pasta, '..', 'lib', 'node_modules', 'wrangler')];
    for (const pacote of candidatos) {
      const bin = binDoPacote(pacote);
      if (bin) return bin;
    }
  }
  throw new Error('wrangler não encontrado (nem no projeto nem junto ao npm global): instale com `npm i -D wrangler` e rode de novo; nada foi executado');
}

// Mensagens nossas (caminhos, nomes de tabela): só tiramos códigos de controle.
const semControle = (t) => String(t).replace(/[\u0000-\u001f]/g, ' ');

export function executarWranglerReal(args, { cwd, conta } = {}) {
  return new Promise((resolver, rejeitar) => {
    let bin;
    if (!/^[a-f0-9]{32}$/i.test(conta ?? '')) { rejeitar(new ErroTrava('conta Cloudflare não validada: o wrangler não foi iniciado')); return; }
    try { bin = localizarWrangler(cwd ?? process.cwd()); } catch (e) { rejeitar(e); return; }
    // O processo recebe SÓ a conta validada (as duas variáveis que o wrangler lê), nunca outra herdada do ambiente.
    const env = { ...process.env, CLOUDFLARE_ACCOUNT_ID: conta, CF_ACCOUNT_ID: conta };
    const filho = spawn(process.execPath, [bin, ...args], { cwd, env, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    filho.stdout.on('data', (d) => { stdout += d; });
    filho.stderr.on('data', (d) => { stderr += d; });
    filho.on('error', (e) => rejeitar(new Error(`não foi possível iniciar o wrangler: ${sanitizar(e.message)}`)));
    filho.on('close', (codigo) => (codigo === 0 ? resolver({ stdout })
      : rejeitar(new Error(`wrangler ${args.slice(0, 2).join(' ')} falhou (código ${codigo}): ${sanitizar(stderr.trim().split('\n').slice(-3).join(' | '))}`))));
  });
}

function lerJson(stdout) {
  try { return JSON.parse(stdout.slice(stdout.indexOf('['))); } catch { throw new Error('resposta do wrangler não é JSON válido (conteúdo omitido)'); }
}
function lerContagens(stdout) {
  const linha = lerJson(stdout)?.[0]?.results?.[0];
  if (!linha) throw new Error('resposta de contagem do wrangler sem resultado');
  return Object.fromEntries(Object.entries(linha).map(([k, v]) => [k, Number(v)]));
}
function lerMigracoes(stdout) {
  return (lerJson(stdout)?.[0]?.results ?? []).map((l) => l.name);
}

// Espelha produção -> teste. `executar(args, { cwd })` recebe os argumentos do wrangler e devolve { stdout }; nos testes é um dublê.
// `configPath`: wrangler.jsonc absoluto (relido e conferido contra `bancos`); `cwd`: raiz do projeto.
export async function espelhar({ argv, bancos, executar, configPath, cwd = process.cwd(), agora = Date.now(), env = process.env }) {
  const opcoes = validarArgumentos(argv, bancos); // antes de qualquer comando
  if (!configPath || !isAbsolute(configPath) || !existsSync(configPath)) throw new ErroTrava('o wrangler.jsonc (--config) não foi informado em caminho absoluto ou não existe');
  const relido = lerBancos(readFileSync(configPath, 'utf8'));
  for (const k of ['producao', 'teste', 'producaoId', 'testeId']) if (relido[k] !== bancos[k]) throw new ErroTrava(`o wrangler.jsonc em ${configPath} não confere com os bancos validados (${k}): recusado`);
  // A conta Cloudflare também é conferida AQUI, antes do primeiro comando (e antes de criar a pasta de backup): ela é passada ao processo.
  const conta = validarConta(JSON.parse(removerComentariosJsonc(readFileSync(configPath, 'utf8'))), env);
  const pastaBackup = resolve(cwd, opcoes.backupDir);
  const run = async (args) => { const completo = [...args, '--config', configPath]; conferirComando(completo, bancos, configPath); return executar(completo, { cwd, conta }); };
  const marca = new Date(agora).toISOString().replace(/[:.]/g, '-');
  mkdirSync(pastaBackup, { recursive: true });
  const arquivos = {
    origem: join(pastaBackup, `.espelho-origem-${marca}.sql`), contagem: join(pastaBackup, `.espelho-contagem-${marca}.sql`),
    migracoes: join(pastaBackup, `.espelho-migracoes-${marca}.sql`), importar: join(pastaBackup, `.espelho-importar-${marca}.sql`),
    restaurar: join(pastaBackup, `.espelho-restaurar-${marca}.sql`), backup: join(pastaBackup, `espelho-teste-antes-${marca}.sql`),
  };
  const simula = !opcoes.gravar;
  const relatorio = { modo: opcoes.gravar ? 'gravado' : 'dry-run', completo: opcoes.completo, tabelas: [], excluidas: EXCLUIDAS, cascata: [], avisos: [], backup: null };
  const teste = (...resto) => ['d1', ...resto];
  const contar = async (tabelas) => {
    writeFileSync(arquivos.contagem, sqlContagens(tabelas));
    return lerContagens((await run(teste('execute', bancos.teste, '--env', 'staging', '--remote', '--json', '--file', arquivos.contagem))).stdout);
  };
  try {
    // 1) produção (somente leitura)
    await run(['d1', 'export', bancos.producao, '--remote', '--output', arquivos.origem]);
    const origem = await lerDump(readFileSync(arquivos.origem, 'utf8'));
    const cascata = Object.keys(origem.cascata);
    relatorio.cascata = cascata;
    const tabelasContadas = [...COPIADAS, ...EXCLUIDAS, ...cascata];
    // 2) teste: mesmas migrações? Sem d1_migrations no export não há como conferir: --gravar é recusado.
    if (!origem.migracoes?.length) {
      if (opcoes.gravar) throw new ErroTrava('o export da produção não traz d1_migrations: não dá para conferir as migrações, --gravar recusado (nada foi alterado)');
      relatorio.avisos.push('o export da produção não traz d1_migrations: as migrações não foram conferidas e --gravar seria recusado');
    }
    writeFileSync(arquivos.migracoes, 'SELECT name FROM d1_migrations ORDER BY id;\n');
    const migracoesTeste = lerMigracoes((await run(teste('execute', bancos.teste, '--env', 'staging', '--remote', '--json', '--file', arquivos.migracoes))).stdout);
    if (origem.migracoes?.length && JSON.stringify(origem.migracoes) !== JSON.stringify(migracoesTeste)) {
      throw new Error(`as migrações do teste (${migracoesTeste.length}) diferem das da produção (${origem.migracoes.length}): aplique as migrações no teste antes de espelhar`);
    }
    const antes = await contar(tabelasContadas);
    // 3) conteúdo a gravar
    let copia = origem.dados;
    if (opcoes.completo) relatorio.avisos.push(`ATENÇÃO: --completo ${simula ? 'copiaria' : 'copiou'} DADO PESSOAL REAL de clientes (nome, contato e observação das reservas e do histórico) para o ambiente de teste`);
    else {
      let anon;
      try { anon = anonimizar(origem.dados); } catch (e) { if (e instanceof ErroAnonimizacao) throw new Error(e.message); throw e; }
      copia = anon.dados;
      const restou = valoresRestantes(copia, anon.originais);
      if (restou) throw new Error(`dado de cliente restou fora dos campos anonimizados (${restou} valor(es)): nada foi gravado; use --completo só se for decisão sua`);
      const suspeitos = textoLivreSuspeito(copia);
      if (suspeitos.length) throw new Error(`texto livre de evento de reserva com telefone ou dado de cliente fora dos campos reconhecidos (${suspeitos.slice(0, 5).join('; ')}${suspeitos.length > 5 ? `; +${suspeitos.length - 5}` : ''}): nada foi gravado; use --completo só se for decisão sua`);
    }
    const anexos = copia.conhecimento.filter((c) => /"arquivoChave"\s*:/.test(String(c.item))).length;
    if (anexos) relatorio.avisos.push(`${anexos} item(ns) de conhecimento com anexo no R2: os arquivos NÃO ${simula ? 'seriam copiados' : 'foram copiados'} (lacuna conhecida; o teste mostra o item, mas o anexo não abre)`);
    relatorio.avisos.push(simula
      ? 'sessões, tentativas de login e tokens de senha NÃO seriam copiados (e seriam apagados no teste); todos entrariam de novo no teste'
      : 'sessões, tentativas de login e tokens de senha NÃO foram copiados (e foram apagados no teste); todos entram de novo no teste');
    if (cascata.length) relatorio.avisos.push(`${cascata.join(', ')} ${simula ? 'seriam apagadas' : 'foram apagadas'} no teste por cascata (dependem das empresas) e ${simula ? 'não seriam' : 'não foram'} copiadas da produção`);
    const esperado = Object.fromEntries([...COPIADAS.map((t) => [t, copia[t].length]), ...EXCLUIDAS.map((t) => [t, 0]), ...cascata.map((t) => [t, 0])]);
    const montar = (depois) => tabelasContadas.map((t) => ({ tabela: t, origem: esperado[t], destinoAntes: antes[t], destinoDepois: depois ? depois[t] : null }));
    if (!opcoes.gravar) { relatorio.tabelas = montar(null); return relatorio; }

    // 4) --gravar: backup do teste, importação e conferência (tudo-ou-nada)
    await run(teste('export', bancos.teste, '--env', 'staging', '--remote', '--output', arquivos.backup));
    if (!existsSync(arquivos.backup) || statSync(arquivos.backup).size === 0) throw new Error('o backup do teste não foi gravado: nada foi alterado');
    relatorio.backup = arquivos.backup;
    const anterior = await lerDump(readFileSync(arquivos.backup, 'utf8'));
    const tabelasRestauro = [...COPIADAS, ...EXCLUIDAS, ...Object.keys(anterior.cascata)];
    const esperadoRestauro = Object.fromEntries([...COPIADAS.map((t) => [t, anterior.dados[t].length]), ...EXCLUIDAS.map((t) => [t, anterior.excluidas[t].length]),
      ...Object.entries(anterior.cascata).map(([t, l]) => [t, l.length])]);
    writeFileSync(arquivos.importar, gerarImportacao(copia, origem.gatilhos));
    let depois;
    let falha;
    try {
      await run(teste('execute', bancos.teste, '--env', 'staging', '--remote', '--yes', '--file', arquivos.importar));
      depois = await contar(tabelasContadas);
      const divergentes = tabelasContadas.filter((t) => depois[t] !== esperado[t]);
      if (divergentes.length) falha = `contagens divergem (${divergentes.map((t) => `${t} esperado ${esperado[t]} obtido ${depois[t]}`).join('; ')})`;
    } catch (erro) { falha = erro.message; }
    if (falha) {
      // Restaura TODAS as tabelas afetadas (inclusive as apagadas por cascata) e só anuncia "restaurado" depois de conferir as contagens.
      try {
        writeFileSync(arquivos.restaurar, gerarImportacao(anterior.dados, anterior.gatilhos.length ? anterior.gatilhos : origem.gatilhos, anterior.excluidas, anterior.cascata));
        await run(teste('execute', bancos.teste, '--env', 'staging', '--remote', '--yes', '--file', arquivos.restaurar));
        const restaurado = await contar(tabelasRestauro);
        const dif = tabelasRestauro.filter((t) => restaurado[t] !== esperadoRestauro[t]);
        if (dif.length) throw new Error(`contagens da restauração divergem (${dif.map((t) => `${t} esperado ${esperadoRestauro[t]} obtido ${restaurado[t]}`).join('; ')})`);
      } catch (e) {
        throw new Error(`${falha}; a restauração automática NÃO foi confirmada (${semControle(e.message)}); restaure à mão com o backup ${arquivos.backup}`);
      }
      throw new Error(`${falha}; o teste foi restaurado ao estado anterior e as contagens conferem (backup em ${arquivos.backup})`);
    }
    relatorio.tabelas = montar(depois);
    return relatorio;
  } finally {
    for (const f of [arquivos.origem, arquivos.contagem, arquivos.migracoes, arquivos.importar, arquivos.restaurar]) rmSync(f, { force: true });
  }
}

// ---------- linha de comando

export function formatar(r) {
  const simula = r.modo === 'dry-run';
  const linhas = [`modo: ${r.modo}${simula ? ' (simulação: nada foi gravado; use --gravar para gravar)' : ''}${r.completo ? ' · COMPLETO (sem anonimização)' : ' · anonimizado'}`];
  if (r.backup) linhas.push(`backup do teste: ${r.backup} (contém dados do teste, proteja)`);
  linhas.push(simula ? 'tabela              origem  teste-hoje  teste-após-gravar(simulado)' : 'tabela              origem  teste-antes  teste-depois');
  for (const t of r.tabelas) linhas.push(`${t.tabela.padEnd(18)} ${String(t.origem).padStart(7)} ${String(t.destinoAntes).padStart(12)} ${String(t.destinoDepois ?? '-').padStart(13)}`);
  for (const a of r.avisos) linhas.push(`AVISO: ${a}`);
  return linhas.join('\n');
}

// A conta tem de ser a ESPERADA pelo projeto: account_id no wrangler.jsonc (raiz ou env.staging) ou, na falta, a variável
// CHATFLOW_CLOUDFLARE_ACCOUNT_ID_ESPERADO. Sem nenhuma referência é recusado (qualquer ID de 32 hex não basta). Devolve o ID validado.
export function validarConta(config, env) {
  const hex = (v) => /^[a-f0-9]{32}$/i.test(v ?? '');
  const id = env.CLOUDFLARE_ACCOUNT_ID;
  if (!hex(id)) throw new ErroTrava('defina CLOUDFLARE_ACCOUNT_ID com o ID da conta do projeto');
  const referencias = [config?.account_id, config?.env?.staging?.account_id, env.CHATFLOW_CLOUDFLARE_ACCOUNT_ID_ESPERADO].filter((v) => v !== undefined && v !== '');
  if (!referencias.length) throw new ErroTrava('sem conta Cloudflare esperada: defina account_id no wrangler.jsonc ou CHATFLOW_CLOUDFLARE_ACCOUNT_ID_ESPERADO; nenhum comando foi executado');
  if (referencias.some((r) => !hex(r))) throw new ErroTrava('conta Cloudflare esperada inválida (precisa ter 32 caracteres hexadecimais)');
  for (const outra of [...referencias, env.CF_ACCOUNT_ID]) {
    if (outra !== undefined && outra.toLowerCase() !== id.toLowerCase()) throw new ErroTrava('contas Cloudflare divergentes entre configuração e ambiente');
  }
  return id.toLowerCase();
}

async function principal(argv) {
  const raiz = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
  const configPath = join(raiz, 'wrangler.jsonc');
  let bancos;
  try {
    const texto = readFileSync(configPath, 'utf8');
    bancos = lerBancos(texto);
    validarArgumentos(argv, bancos);
    validarConta(JSON.parse(removerComentariosJsonc(texto)), process.env);
  } catch (erro) {
    if (!(erro instanceof ErroTrava)) throw erro;
    console.error(`RECUSADO: ${erro.message}\nuso: node scripts/espelhar-para-teste.mjs --destino <banco de teste> [--gravar] [--completo] [--backup-dir <pasta>]`);
    return 2;
  }
  console.log(formatar(await espelhar({ argv, bancos, executar: executarWranglerReal, configPath, cwd: raiz })));
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  principal(process.argv.slice(2)).then((codigo) => { process.exitCode = codigo; }, (erro) => {
    console.error(erro instanceof ErroTrava ? `RECUSADO: ${erro.message}` : `espelho FALHOU: ${semControle(erro.message)}`);
    process.exitCode = erro instanceof ErroTrava ? 2 : 1;
  });
}
