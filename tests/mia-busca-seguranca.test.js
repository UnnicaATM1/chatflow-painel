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

test('MIA | plataforma usa somente GET, redirect error e Authorization Bearer', () => {
  const fonte = codigo(modulo);
  assert.ok(!/\b(?:POST|PUT|PATCH|DELETE)\b/.test(fonte), 'Método de escrita no módulo');
  assert.ok(!/\bmethod["']?\s*:\s*(?!\s*['"]GET['"]\s*[,}])/.test(fonte), 'method diferente de GET');
  const leituras = chamadas(fonte, /\b(?:buscar|fetch)\s*\(/g);
  assert.ok(leituras.length, 'Nenhuma chamada buscar/fetch encontrada');
  for (const args of leituras) {
    for (const [campo, valor] of [['method', 'GET'], ['redirect', 'error']]) {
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

test('MIA | tela sem segredo e com teto de 25 páginas por busca', () => {
  const fonte = codigo(tela);
  assert.ok(!fonte.includes(segredo), 'Segredo do Worker referenciado na tela');
  const teto = fonte.match(/\b(?:const|var)\s+(\w*pag\w*)\s*=\s*25\s*[;,]/i);
  assert.ok(teto && fonte.match(new RegExp('\\b' + teto[1] + '\\b', 'g')).length > 1,
    tela + ' precisa declarar e usar uma constante de 25 páginas');
});
