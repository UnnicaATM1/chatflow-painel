'use strict';

// TASK-028. Só lemos fontes desta worktree. Nunca imprimir o trecho suspeito
// nos erros do teste, pois o próprio diagnóstico poderia revelar o segredo.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, readdirSync, statSync } = require('node:fs');
const { resolve } = require('node:path');

const raiz = resolve(__dirname, '..');
const modulo = 'src/mia-busca.js';
const rota = 'src/rotas-mia.js';
const worker = 'worker/index.js';
const tela = 'web/mia.js';
const segredo = 'CHATFLOW_CONVERSAS_CHAVES';

function ler(nome) {
  const caminho = resolve(raiz, nome);
  assert.ok(statSync(caminho, { throwIfNoEntry: false })?.isFile(), nome + ' ausente nesta branch');
  return readFileSync(caminho, 'utf8');
}

function arquivos(pasta) {
  const caminho = resolve(raiz, pasta);
  assert.ok(statSync(caminho, { throwIfNoEntry: false })?.isDirectory(), pasta + ' ausente nesta branch');
  return readdirSync(caminho, { withFileTypes: true }).flatMap(item => {
    const nome = pasta + '/' + item.name;
    return item.isDirectory() ? arquivos(nome) : item.isFile() ? [nome] : [];
  });
}

// Preserva URLs e templates ao retirar comentários. Para procurar variáveis,
// ignora também texto fixo como "chave recusada", mantendo as interpolações.
const literal = /'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g;
function codigo(nome) {
  const partes = new RegExp(literal.source + '|//[^\\n]*|/\\*[\\s\\S]*?\\*/', 'g');
  return ler(nome).replace(partes, s => s.startsWith('/') ? ' ' : s);
}
function usaSegredo(texto) {
  const expressoes = texto.replace(literal, s => s.startsWith('`')
    ? [...s.matchAll(/\$\{([^}]*)\}/g)].map(m => m[1]).join(' ') : ' ');
  return texto.includes(segredo) || /\b(?:CHATFLOW_CONVERSAS_CHAVES|chaves?|chaveDaEmpresa|chaveBusca\w*|chaveCanal|chaveConversas\w*|miaConversasChaves\w*|conversasChaves\w*|chavesConversas\w*|miaChaves\w*|apiKey|token)\b(?!\s*:)/i.test(expressoes);
}

// Delimita cada chamada, inclusive argumentos multilinha e chamadas aninhadas.
function chamadas(fonte, padrao) {
  const mascara = fonte.replace(literal, s => ' '.repeat(s.length));
  return [...mascara.matchAll(padrao)].map(m => {
    const inicio = m.index + m[0].length;
    let nivel = 1;
    for (let i = inicio; i < mascara.length; i++) {
      if (mascara[i] === '(') nivel++;
      if (mascara[i] === ')' && --nivel === 0) return fonte.slice(inicio, i);
    }
    assert.fail('Não foi possível delimitar a chamada na varredura');
  });
}

test('MIA | plataforma usa somente GET, redirect manual e Authorization Bearer', () => {
  const fonte = codigo(modulo);
  assert.ok(!/\b(?:POST|PUT|PATCH|DELETE)\b/.test(fonte), 'Método de escrita no módulo');
  assert.ok(!/\bmethod["']?\s*:\s*(?!\s*['"]GET['"]\s*[,}])/.test(fonte), 'method diferente de GET');
  const leituras = chamadas(fonte, /\b(?:buscar|fetch)\s*\(/g);
  assert.ok(leituras.length, 'Nenhuma chamada buscar/fetch encontrada');
  for (const args of leituras) {
    for (const [campo, valor] of [['method', 'GET'], ['redirect', 'manual']]) {
      const propriedades = [...args.matchAll(new RegExp('["\\x27]?\\b' + campo + '["\\x27]?\\s*:\\s*([^,}]+)', 'g'))];
      assert.ok(propriedades.length === 1 && ['"' + valor + '"', "'" + valor + "'"].includes(propriedades[0][1].trim()),
        'Cada leitura precisa de ' + campo + ' literal igual a ' + valor);
    }
    assert.ok(/headers\s*:\s*\{[^{}]*?["']?Authorization\b/i.test(args), 'Authorization fora de headers');
    const auth = /["']?Authorization["']?\s*:\s*(?:`Bearer \$\{chave\}`|['"]Bearer ['"]\s*\+\s*chave\b)/i;
    assert.ok(auth.test(args), 'Esperado Authorization Bearer em headers');
    assert.ok(!usaSegredo(args.replace(auth, '')), 'Chave fora de Authorization na leitura');
  }
});

test('MIA | origem HTTPS fixa e nenhuma credencial na URL', () => {
  const fonte = codigo(modulo);
  assert.ok(/['"`]https:\/\/app\.nicochat\.com\/api['"`]/.test(fonte), 'Base da API incorreta');
  assert.ok(!/nicochat\.com\.br/i.test(fonte), 'Domínio com redirecionamento');
  assert.ok(!/(?:[?&](?:chave|authorization)|\b(?:access_token|token|api_?key))\s*=|(?:set|append)\s*\(\s*['"](?:token|api_?key|chave|authorization)['"]/i.test(fonte),
    'Credencial em parâmetro de URL');
  for (const trecho of fonte.matchAll(/\b(?:url|params|caminho|endpoint)\s*=[^;]+|(?:new URL(?:SearchParams)?|searchParams\.(?:set|append))\s*\([^;]+/gi)) {
    assert.ok(!usaSegredo(trecho[0]), 'Chave na construção da URL');
  }
});

for (const nome of [modulo, rota, worker, 'src/node/inicializar.js']) {
  test('MIA | sem chave em logs, erros, respostas ou store em ' + nome, () => {
    const fonte = codigo(nome);
    const saidas = /\b(?:console\.\w+|throw\s+new\s+\w+|super|resp|json|Response|JSON\.stringify|store\.\w+)\s*\(/g;
    for (const args of chamadas(fonte, saidas)) {
      assert.ok(!usaSegredo(args), nome + ' contém possível exposição da chave em saída ou persistência');
    }
    for (const m of fonte.matchAll(/(?:\breturn\s+\{[^;]*?\}|\b(?:erro|error|mensagem|message)\s*[:=]\s*[^,;\n]+)/g)) {
      assert.ok(!usaSegredo(m[0]), nome + ' pode expor a chave em retorno ou mensagem');
    }
  });
}

// O núcleo também gera a chave de integração da empresa, independente da MIA.
test('MIA | núcleo não persiste nem devolve o segredo de conversas', () => {
  const fonte = codigo('src/nucleo.js');
  for (const args of chamadas(fonte, /\b(?:store\.\w+|console\.\w+|resp|JSON\.stringify|throw\s+new\s+\w+)\s*\(/g)) {
    assert.ok(!/CHATFLOW_CONVERSAS_CHAVES|conversasChaves|chavesConversas/i.test(args),
      'src/nucleo.js usa o segredo de conversas em uma saída');
  }
});

test('MIA | rota de busca integrada', () => {
  assert.ok(/['"]buscar['"]/.test(codigo(rota)), rota + ' ainda sem a rota mia/buscar');
});
test('MIA | Worker lê o segredo do ambiente', () => {
  assert.ok(/\benv(?:\??\.CHATFLOW_CONVERSAS_CHAVES|\[['"]CHATFLOW_CONVERSAS_CHAVES['"]\])/.test(codigo(worker)),
    worker + ' ainda sem leitura de ' + segredo);
});
test('MIA | segredo ausente das migrações', () => {
  for (const nome of arquivos('db/migrations')) assert.ok(!ler(nome).includes(segredo), nome + ' menciona o segredo');
});

test('MIA | exemplos de configuração só podem conter marcadores', () => {
  for (const nome of arquivos('docs').filter(n => /\.(?:mdx?|txt|json|ya?ml|example)$/i.test(n))) {
    const doc = ler(nome);
    for (const m of doc.matchAll(/CHATFLOW_CONVERSAS_CHAVES/g)) {
      const trecho = doc.slice(m.index + segredo.length).replace(/^["'`]?\s*/, '');
      // Aceita a descrição do contrato e exemplos JSON com <chave do canal>.
      const exemplo = trecho.match(/^(?:(?:=|:)\s*|[^\n]{0,80}\n```(?:json)?\s*)(?:JSON\s*)?[`'"]?(\{[^}]*\}|[^\s`'"]+)/i);
      if (!exemplo) continue;
      const valor = exemplo[1];
      const valores = valor.startsWith('{') ? [...valor.matchAll(/:\s*"([^"]*)"/g)].map(v => v[1]) : [valor];
      assert.ok((valores.length || valor === '{}') && valores.every(v => /^(?:<[^>]+>|\*+|\$\{[^}]+\}|REDACTED)?$/i.test(v)),
        nome + ' contém possível valor de ' + segredo);
    }
  }
});

test('MIA | constante de 5 leituras simultâneas no módulo', () => {
  const fonte = codigo(modulo);
  assert.ok(/\bconst\s+LIMITES_BUSCA\s*=\s*Object\.freeze\(\s*\{[^}]*\bleiturasSimultaneas\s*:\s*5\s*[,}]/.test(fonte)
    && /\bLIMITES_BUSCA\.leiturasSimultaneas\b/.test(fonte), 'Esperado LIMITES_BUSCA.leiturasSimultaneas = 5 em uso');
});

test('MIA | tela sem segredo e com teto de 10 páginas por busca', () => {
  const fonte = codigo(tela);
  assert.ok(!fonte.includes(segredo), 'Segredo do Worker referenciado na tela');
  const teto = fonte.match(/\b(?:const|var)\s+(\w*pag\w*)\s*=\s*10\s*[;,]/i);
  assert.ok(teto && new RegExp('(?:<=?|>=?|===?)\\s*' + teto[1] + '\\b').test(fonte),
    tela + ' precisa declarar e comparar o limite de 10 páginas por busca');
});

// Normaliza durações literais e as constantes simples usadas pela tela.
// A verificação é estrutural. O teste de navegador valida o relógio e os cliques.
function telaComTempos() {
  let fonte = codigo(tela).replace(/(\d)_(?=\d)/g, '$1')
    .replace(/\b20\s*\*\s*60\s*\*\s*1000\b/g, '1200000')
    .replace(/\b2\s*\*\s*60\s*\*\s*1000\b/g, '120000')
    .replace(/\b60\s*\*\s*1000\b/g, '60000');
  for (const [, nome, ms] of fonte.matchAll(/\b(?:const|var|let)\s+(\w+)\s*=\s*(60000|120000|1200000)\s*;/g)) {
    fonte = fonte.replace(new RegExp('\\b' + nome + '\\b', 'g'), ms);
  }
  return fonte;
}

test('MIA | busca automática verifica a idade de ultimaRecebidaEm', () => {
  const fonte = telaComTempos();
  // Não confundir com o relógio de recarga local (atualizadoEm).
  const nomes = ['ultimaRecebidaEm'];
  for (const [, nome, valor] of fonte.matchAll(/\b(?:var|let|const)\s+(\w+)\s*=\s*([^;]+);/g)) {
    if (new RegExp('\\b(?:' + nomes.join('|') + ')\\b').test(valor)) nomes.push(nome);
  }
  const recebida = new RegExp('\\b(?:' + nomes.join('|') + ')\\b');
  const guardas = fonte.split(/[;{}]/).filter(s => recebida.test(s));
  const idadeValida = guardas.some(s => />=\s*1200000\b/.test(s)
    || (/<\s*1200000\b/.test(s) && !/\bbuscar\w*\s*\(/i.test(s)
      && /\b(?:return|recarregar\w*|\w*recente\w*)\b/i.test(s)));
  assert.ok(idadeValida && /\b(?:buscar\w*|iniciarBusca)\s*\(|['"]buscar['"]/.test(fonte),
    tela + ' deve comparar a idade de ultimaRecebidaEm com 20 minutos (>= para buscar ou < para evitar a busca)');
});

test('MIA | botão bloqueado durante a busca e por 2 minutos depois', () => {
  const fonte = telaComTempos();
  const botao = chamadas(fonte, /\bh\s*\(\s*(?=K\.Button\b)/g)
    .find(args => /['"]Atualizado agora['"]/.test(args));
  assert.ok(botao, tela + ' precisa exibir "Atualizado agora" no botão de atualização');
  const desabilitado = botao.match(/\bdisabled\s*:\s*([^,}]+)/)?.[1] || '';
  assert.ok(/\b\w*(?:buscando|emBusca|buscaEmCurso|buscaEmAndamento|carregando)\w*\b/i.test(desabilitado),
    tela + ' deve desabilitar o botão enquanto busca');
  assert.ok(/\|\|/.test(desabilitado) && /\b\w*(?:espera|pausa|bloque|intervalo|cooldown|recente|atualizadoAgora|aguard|trava)\w*\b/i.test(desabilitado),
    tela + ' deve manter o botão desabilitado após a busca');
  assert.ok(chamadas(fonte, /\bsetTimeout\s*\(/g).some(args => /,\s*120000\s*$/.test(args))
    || /Date\.now\(\)\s*\+\s*120000\b/.test(fonte),
    tela + ' precisa de um bloqueio de 2 minutos após a busca');
});

test('MIA | 503 interrompe a paginação da busca', () => {
  const fonte = codigo(tela);
  assert.ok(/\bproxima\b/.test(fonte) && /['"]buscar['"]/.test(fonte),
    tela + ' ainda sem paginação de mia/buscar para verificar a parada no 503');
  const parada = /\b(?:return|break|throw)\b|\b(?:proxima|pagina)\s*=\s*null\b/;
  const blocos = [...fonte.matchAll(/\bif\s*\([^{};]*(?<![!=])={2,3}\s*503\s*\)\s*(?:\{([^{}]*)\}|([^;{}]+);)/g)];
  // Um catch que encerra todas as falhas também cobre 503.
  const falhas = [...fonte.matchAll(/\bcatch\s*(?:\([^)]*\))?\s*\{([^{}]*)\}/g)];
  const encerraTudo = falhas.some(m => !/\b(?:if|switch)\b|\?/.test(m[1]) && parada.test(m[1])
    && /['"]buscar['"]/.test(fonte.slice(Math.max(0, m.index - 800), m.index)));
  assert.ok(encerraTudo || blocos.some(m => parada.test(m[1] || m[2])),
    tela + ' precisa interromper a paginação ao receber 503, sem solicitar a página seguinte');
});
