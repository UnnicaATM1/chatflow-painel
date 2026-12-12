'use strict';

// Base de conhecimento de uma empresa: itens de texto, tabela (ex.: tabela de preços) e documento.
// O sistema de conversa lê tudo por GET; a equipe edita pelo painel.
import { empresa } from './agentes.js';

const LIM = {
  titulo: 120,
  texto: 50000,
  textoDoc: 200000, // texto extraído de .txt/.md/.csv
  colunas: 20,
  nomeColuna: 60,
  linhas: 1000,
  celula: 500,
  itens: 200,
  arquivoBytes: 4 * 1024 * 1024,
  links: 20, // itens do tipo link por empresa (cardápio, tabela de preços em PDF…)
  url: 500,
  nomeArquivo: 120,
};
const TIPOS = ['texto', 'tabela', 'documento', 'link'];

// Só tipos conhecidos; nunca HTML/SVG/JS (o arquivo é servido do mesmo endereço do painel).
const EXT = {
  txt: { mime: 'text/plain; charset=utf-8', texto: true },
  md: { mime: 'text/plain; charset=utf-8', texto: true },
  csv: { mime: 'text/plain; charset=utf-8', texto: true },
  pdf: { mime: 'application/pdf', magic: (b) => b.length > 4 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 },
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', magic: (b) => b.length > 4 && b[0] === 0x50 && b[1] === 0x4b },
  xlsx: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', magic: (b) => b.length > 4 && b[0] === 0x50 && b[1] === 0x4b },
};

function erro(msg, codigo) {
  return Object.assign(new Error(msg), { codigo });
}

const tam = (s) => [...s].length;

function texto(v, campo, max, obrigatorio) {
  if (typeof v !== 'string') throw erro(`${campo} deve ser texto`, 400);
  if (obrigatorio && !v.trim()) throw erro(`${campo} é obrigatório`, 400);
  if (tam(v) > max) throw erro(`${campo} passa do limite de ${max} caracteres`, 400);
  return v;
}

function validarTabela(t) {
  if (!t || typeof t !== 'object' || !Array.isArray(t.colunas) || !Array.isArray(t.linhas)) throw erro('tabela deve ter colunas e linhas', 400);
  if (t.colunas.length < 1 || t.colunas.length > LIM.colunas) throw erro(`a tabela deve ter de 1 a ${LIM.colunas} colunas`, 400);
  if (t.linhas.length > LIM.linhas) throw erro(`a tabela passa do limite de ${LIM.linhas} linhas`, 400);
  const colunas = t.colunas.map((c) => {
    const s = texto(typeof c === 'number' ? String(c) : c, 'nome de coluna', LIM.nomeColuna, true).trim();
    return s;
  });
  const linhas = t.linhas.map((l, i) => {
    if (!Array.isArray(l) || l.length !== colunas.length) throw erro(`a linha ${i + 1} deve ter ${colunas.length} células`, 400);
    return l.map((c) => texto(typeof c === 'number' ? String(c) : c, 'célula', LIM.celula, false));
  });
  return { colunas, linhas };
}

// Endereço público de um arquivo que o agente envia ao cliente: só https, sem usuário e senha.
function validarUrl(v) {
  if (typeof v !== 'string') throw erro('o endereço do link deve ser texto', 400);
  const u = v.trim();
  if (!u || tam(u) > LIM.url) throw erro(`o endereço do link deve ter de 1 a ${LIM.url} caracteres`, 400);
  if (/[\u0000-\u0020\u007f]/.test(u)) throw erro('o endereço do link não pode ter espaços nem caracteres de controle', 400);
  let p;
  try { p = new URL(u); } catch { throw erro('endereço do link inválido', 400); }
  if (p.protocol !== 'https:' || !p.hostname || p.username || p.password) throw erro('o endereço do link deve começar com https:// e não pode ter usuário e senha', 400);
  return u;
}

// Link informado pela equipe (cadastro manual). mime, tamanho e chave só o servidor grava, no envio ao bucket.
function validarLink(l) {
  if (!l || typeof l !== 'object' || Array.isArray(l)) throw erro('link deve ter o endereço (url)', 400);
  const out = { url: validarUrl(l.url) };
  if (l.nome !== undefined && l.nome !== '') out.nome = texto(l.nome, 'nome do arquivo', LIM.nomeArquivo, false).trim();
  return out;
}

function lerArquivo(store, a) {
  if (!a || typeof a !== 'object' || typeof a.nome !== 'string' || typeof a.base64 !== 'string') throw erro('arquivo deve ter nome e base64', 400);
  const nome = a.nome.split(/[\\/]/).pop().replace(/[\u0000-\u001f]/g, '').trim();
  if (!nome || tam(nome) > LIM.nomeArquivo) throw erro(`nome do arquivo deve ter de 1 a ${LIM.nomeArquivo} caracteres`, 400);
  const ext = (nome.includes('.') ? nome.split('.').pop() : '').toLowerCase();
  const regra = EXT[ext];
  if (!regra) throw erro(`tipo de arquivo não permitido; use ${Object.keys(EXT).join(', ')}`, 400);
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(a.base64)) throw erro('base64 inválido', 400);
  const estimado = Math.floor((a.base64.length * 3) / 4);
  if (estimado > LIM.arquivoBytes + 2) throw erro(`arquivo passa do limite de ${LIM.arquivoBytes / 1024 / 1024} MB`, 400);
  const buffer = store.plat.base64Decodificar(a.base64);
  if (buffer.length === 0) throw erro('arquivo vazio', 400);
  if (buffer.length > LIM.arquivoBytes) throw erro(`arquivo passa do limite de ${LIM.arquivoBytes / 1024 / 1024} MB`, 400);
  if (regra.magic && !regra.magic(buffer)) throw erro(`o conteúdo não corresponde a um arquivo .${ext}`, 400);
  let extraido;
  if (regra.texto) {
    extraido = new TextDecoder('utf-8', { ignoreBOM: true }).decode(buffer);
    if (extraido.includes('\u0000')) throw erro('o arquivo não parece ser texto', 400);
    if (tam(extraido) > LIM.textoDoc) throw erro(`o texto do arquivo passa do limite de ${LIM.textoDoc} caracteres`, 400);
  }
  return { arquivo: { nome, mime: regra.mime, tamanho: buffer.length, base64: a.base64 }, texto: extraido };
}

// Envio de cardápio e outros arquivos para o armazenamento público (Backblaze B2). Só PDF e imagem, conferidos pelos primeiros bytes.
const ENVIO_BYTES = 10 * 1024 * 1024;
const ENVIO_TIPOS = {
  pdf: { mime: 'application/pdf', magic: (b) => b.length > 4 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 },
  jpg: { mime: 'image/jpeg', magic: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  jpeg: { mime: 'image/jpeg', magic: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  png: { mime: 'image/png', magic: (b) => b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 },
  webp: { mime: 'image/webp', magic: (b) => b.length > 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50 },
};

function lerArquivoDeEnvio(store, a) {
  if (!a || typeof a !== 'object' || typeof a.nome !== 'string' || typeof a.base64 !== 'string') throw erro('arquivo deve ter nome e base64', 400);
  const nome = a.nome.split(/[\\/]/).pop().replace(/[\u0000-\u001f]/g, '').trim();
  if (!nome || tam(nome) > LIM.nomeArquivo) throw erro(`nome do arquivo deve ter de 1 a ${LIM.nomeArquivo} caracteres`, 400);
  const ext = (nome.includes('.') ? nome.split('.').pop() : '').toLowerCase();
  const regra = ENVIO_TIPOS[ext];
  if (!regra) throw erro(`tipo de arquivo não permitido; use ${Object.keys(ENVIO_TIPOS).join(', ')}`, 400);
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(a.base64)) throw erro('base64 inválido', 400);
  if (Math.floor((a.base64.length * 3) / 4) > ENVIO_BYTES + 2) throw erro(`arquivo passa do limite de ${ENVIO_BYTES / 1024 / 1024} MB`, 400);
  const bytes = store.plat.base64Decodificar(a.base64);
  if (bytes.length === 0) throw erro('arquivo vazio', 400);
  if (bytes.length > ENVIO_BYTES) throw erro(`arquivo passa do limite de ${ENVIO_BYTES / 1024 / 1024} MB`, 400);
  if (!regra.magic(bytes)) throw erro(`o conteúdo não corresponde a um arquivo .${ext}`, 400);
  return { nome, ext, mime: regra.mime, bytes };
}

// Envia o arquivo ao bucket e cria o item `link` (ou troca o link do item informado). O arquivo antigo fica no bucket.
async function enviarArquivo(store, armazenamento, empresaId, dados, itemId) {
  await empresa(store, empresaId);
  if (!armazenamento) throw erro('armazenamento de arquivos não configurado', 503);
  if (!dados || typeof dados !== 'object') throw erro('corpo inválido', 400);
  let atual;
  if (itemId !== undefined) {
    atual = (await achar(store, empresaId, itemId, { incluirArquivo: false })).item;
    if (atual.tipo !== 'link') throw erro('só item do tipo link recebe arquivo', 400);
  } else {
    texto(dados.titulo, 'título', LIM.titulo, true);
    if ((await store.conhecimentoListar(empresaId, { incluirArquivo: false })).filter((i) => i.tipo === 'link').length >= LIM.links) throw erro(`limite de ${LIM.links} links por empresa`, 400);
  }
  const a = lerArquivoDeEnvio(store, dados.arquivo);
  const agoraIso = new Date(store.plat.agora()).toISOString();
  const pasta = String(empresaId).replace(/[^A-Za-z0-9_-]/g, '_');
  const chave = `${pasta}/${agoraIso.slice(0, 10).replace(/-/g, '')}-${store.plat.aleatorio(6)}.${a.ext}`; // nome gerado aqui, nunca o do cliente
  const r = await armazenamento.enviar({ chave, bytes: a.bytes, mime: a.mime });
  const link = { url: r.url, nome: a.nome, mime: a.mime, tamanho: a.bytes.length, chave };
  if (atual) {
    const novo = { link, atualizadoEm: agoraIso };
    if (dados.titulo !== undefined) novo.titulo = texto(dados.titulo, 'título', LIM.titulo, true).trim();
    return store.conhecimentoEditar(empresaId, itemId, novo);
  }
  const item = { titulo: dados.titulo.trim(), tipo: 'link', link, criadoEm: agoraIso, atualizadoEm: agoraIso };
  const cr = await store.conhecimentoCriar(empresaId, item, LIM.itens);
  if (!cr.ok) throw erro(`limite de ${LIM.itens} itens de conhecimento por empresa`, 400);
  return cr.item;
}

async function achar(store, empresaId, id, { incluirArquivo = true } = {}) {
  await empresa(store, empresaId);
  const item = await store.conhecimentoObter(empresaId, id, { incluirArquivo });
  if (!item) throw erro('item de conhecimento inexistente', 404);
  return { item };
}

// O que o sistema de conversa e a tela recebem (sem os bytes do arquivo).
function publica(empresaId, item) {
  const out = { id: item.id, titulo: item.titulo, tipo: item.tipo, atualizadoEm: item.atualizadoEm };
  if (item.texto !== undefined) out.texto = item.texto;
  if (item.tabela) out.tabela = item.tabela;
  if (item.link) out.link = { url: item.link.url, ...(item.link.nome ? { nome: item.link.nome } : {}), ...(item.link.mime ? { mime: item.link.mime } : {}), ...(item.link.tamanho !== undefined ? { tamanho: item.link.tamanho } : {}) };
  if (item.arquivo) {
    out.arquivo = { nome: item.arquivo.nome, mime: item.arquivo.mime, tamanho: item.arquivo.tamanho, url: `/empresas/${empresaId}/conhecimento/${item.id}/arquivo` };
  }
  return out;
}

// Versão para o histórico: conteúdo sem bytes de arquivo e sem campos que mudam sozinhos.
function resumo(item) {
  const out = { titulo: item.titulo, tipo: item.tipo };
  if (item.texto !== undefined) out.texto = item.texto;
  if (item.tabela) out.tabela = item.tabela;
  if (item.link) out.link = { ...item.link };
  if (item.arquivo) out.arquivo = { nome: item.arquivo.nome, mime: item.arquivo.mime, tamanho: item.arquivo.tamanho };
  return out;
}

async function listarPublico(store, empresaId) {
  await empresa(store, empresaId);
  return (await store.conhecimentoListar(empresaId, { incluirArquivo: false })).map((i) => publica(empresaId, i));
}

async function obter(store, empresaId, id) {
  const { item } = await achar(store, empresaId, id, { incluirArquivo: false });
  return publica(empresaId, item);
}

async function criar(store, empresaId, dados) {
  await empresa(store, empresaId);
  if (!dados || typeof dados !== 'object') throw erro('corpo inválido', 400);
  const limite = () => erro(`limite de ${LIM.itens} itens de conhecimento por empresa`, 400);
  if ((await store.conhecimentoListar(empresaId, { incluirArquivo: false })).length >= LIM.itens) throw limite();
  if (!TIPOS.includes(dados.tipo)) throw erro(`tipo deve ser um de: ${TIPOS.join(', ')}`, 400);
  if (dados.tipo === 'link' && (await store.conhecimentoListar(empresaId, { incluirArquivo: false })).filter((i) => i.tipo === 'link').length >= LIM.links) throw erro(`limite de ${LIM.links} links por empresa`, 400);
  const agora = new Date(store.plat.agora()).toISOString();
  const item = { titulo: texto(dados.titulo, 'título', LIM.titulo, true).trim(), tipo: dados.tipo, criadoEm: agora, atualizadoEm: agora };
  if (dados.tipo === 'texto') item.texto = texto(dados.texto, 'texto', LIM.texto, true);
  if (dados.tipo === 'tabela') item.tabela = validarTabela(dados.tabela);
  if (dados.tipo === 'link') item.link = validarLink(dados.link);
  if (dados.tipo === 'documento') {
    const l = lerArquivo(store, dados.arquivo);
    item.arquivo = l.arquivo;
    if (l.texto !== undefined) item.texto = l.texto;
  }
  const r = await store.conhecimentoCriar(empresaId, item, LIM.itens); // ATÔMICA: id sequencial + limite
  if (!r.ok) throw limite();
  return r.item;
}

async function editar(store, empresaId, id, dados) {
  const { item } = await achar(store, empresaId, id, { incluirArquivo: false });
  if (!dados || typeof dados !== 'object') throw erro('corpo inválido', 400);
  if (dados.tipo !== undefined && dados.tipo !== item.tipo) throw erro('o tipo do item não pode ser alterado', 400);
  const novo = {};
  if (dados.titulo !== undefined) novo.titulo = texto(dados.titulo, 'título', LIM.titulo, true).trim();
  if (item.tipo === 'texto' && dados.texto !== undefined) novo.texto = texto(dados.texto, 'texto', LIM.texto, true);
  if (item.tipo === 'tabela' && dados.tabela !== undefined) novo.tabela = validarTabela(dados.tabela);
  if (item.tipo === 'link' && dados.link !== undefined) novo.link = validarLink(dados.link); // endereço novo troca o link inteiro (some o que veio de um envio anterior)
  if (item.tipo === 'documento' && dados.arquivo !== undefined) {
    const l = lerArquivo(store, dados.arquivo);
    novo.arquivo = l.arquivo;
    novo.texto = l.texto; // pode ser undefined (pdf/docx/xlsx): limpa o texto do arquivo anterior
  }
  if (Object.keys(novo).length === 0) throw erro('nenhuma alteração informada', 400);
  // texto undefined (pdf/docx/xlsx novo) limpa o texto do arquivo anterior: o repositório remove chaves undefined
  return store.conhecimentoEditar(empresaId, id, { ...novo, atualizadoEm: new Date(store.plat.agora()).toISOString() });
}

async function excluir(store, empresaId, id) {
  await achar(store, empresaId, id, { incluirArquivo: false });
  return store.conhecimentoExcluir(empresaId, id);
}

async function arquivoDe(store, empresaId, id) {
  const { item } = await achar(store, empresaId, id);
  if (!item.arquivo) throw erro('este item não tem arquivo', 404);
  return { nome: item.arquivo.nome, mime: item.arquivo.mime, buffer: store.plat.base64Decodificar(item.arquivo.base64) };
}


// ---- Busca: o chat pergunta por um assunto e recebe só o que interessa (linhas de tabela, parágrafos) ----
const norm = (s) => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const PALAVRAS_VAZIAS = new Set(['de', 'da', 'do', 'das', 'dos', 'no', 'na', 'nos', 'nas', 'um', 'uma', 'o', 'a', 'os', 'as', 'e', 'em', 'para', 'por', 'com', 'que', 'qual', 'quais', 'quanto', 'quanta', 'custa', 'voces', 'tem', 'me', 'se', 'ao', 'aos']);

function termos(q) {
  return norm(q).split(/[^a-z0-9]+/).filter((t) => t.length >= 2 && !PALAVRAS_VAZIAS.has(t)).map((t) => (t.length > 3 ? t.replace(/s$/, '') : t));
}
const MAX_LINHAS_BLOCO = 50; // teto de linhas devolvidas quando o título casa (o resto vem marcado como parcial)
const acertos = (texto, ts) => { const n = norm(texto); return ts.filter((t) => n.includes(t)).length; };

async function buscar(store, empresaId, consulta, limite = 5) {
  await empresa(store, empresaId);
  const itens = await store.conhecimentoListar(empresaId, { incluirArquivo: false });
  const q = typeof consulta === 'string' ? consulta.trim() : '';
  if (!q) throw erro('informe o assunto da busca em q', 400);
  if ([...q].length > 200) throw erro('a busca passa do limite de 200 caracteres', 400);
  const ts = termos(q);
  // pergunta genérica demais: devolve o catálogo para a IA escolher
  if (ts.length === 0) {
    return { consulta: q, catalogo: true, total: itens.length, resultados: itens.map((i) => ({ id: i.id, titulo: i.titulo, tipo: i.tipo })) };
  }
  const out = [];
  for (const it of itens) {
    const noTitulo = acertos(it.titulo + ' ' + (it.arquivo ? it.arquivo.nome : '') + (it.link && it.link.nome ? ' ' + it.link.nome : ''), ts);
    if (it.tipo === 'tabela') {
      const linhas = it.tabela.linhas.map((l) => ({ l, s: acertos(l.join(' '), ts) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s);
      if (linhas.length) out.push({ pontos: linhas[0].s * 2 + noTitulo, r: { id: it.id, titulo: it.titulo, tipo: 'tabela', colunas: it.tabela.colunas, linhas: linhas.slice(0, 20).map((x) => x.l), parcial: linhas.length < it.tabela.linhas.length } });
      else if (noTitulo) out.push({ pontos: noTitulo, r: { id: it.id, titulo: it.titulo, tipo: 'tabela', colunas: it.tabela.colunas, linhas: it.tabela.linhas.slice(0, 50), parcial: it.tabela.linhas.length > 50 } });
    } else if (it.texto !== undefined) {
      const paragrafos = it.texto.split(/\n+/).map((p) => ({ p: p.trim(), s: 0 })).filter((x) => x.p);
      paragrafos.forEach((x) => { x.s = acertos(x.p, ts); });
      const bons = paragrafos.filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, 5);
      const base = { id: it.id, titulo: it.titulo, tipo: it.tipo };
      if (it.arquivo) base.arquivo = { nome: it.arquivo.nome, url: `/empresas/${empresaId}/conhecimento/${it.id}/arquivo` };
      // A pergunta combina com o título: devolve o bloco inteiro, linha a linha, como foi cadastrado (como na tabela).
      // Só quando casa com uma frase solta devolve apenas as frases que casam.
      if (noTitulo) {
        out.push({ pontos: (bons.length ? bons[0].s * 2 : 0) + noTitulo, r: { ...base, trechos: paragrafos.slice(0, MAX_LINHAS_BLOCO).map((x) => x.p), ...(paragrafos.length > MAX_LINHAS_BLOCO ? { parcial: true } : {}) } });
      } else if (bons.length) out.push({ pontos: bons[0].s * 2, r: { ...base, trechos: bons.map((x) => x.p) } });
    } else if (it.tipo === 'link') {
      if (noTitulo) out.push({ pontos: noTitulo, r: { id: it.id, titulo: it.titulo, tipo: 'link', link: publica(empresaId, it).link } });
    } else if (it.arquivo && noTitulo) {
      out.push({ pontos: noTitulo, r: { id: it.id, titulo: it.titulo, tipo: 'documento', arquivo: { nome: it.arquivo.nome, url: `/empresas/${empresaId}/conhecimento/${it.id}/arquivo` } } });
    }
  }
  out.sort((a, b) => b.pontos - a.pontos);
  const resultados = out.slice(0, Math.min(Math.max(Number(limite) || 5, 1), 10)).map((x) => x.r);
  return { consulta: q, total: out.length, resultados };
}

export { buscar, validarUrl, enviarArquivo, LIM, TIPOS, criar, editar, excluir, obter, listarPublico, arquivoDe, publica, resumo, achar };
