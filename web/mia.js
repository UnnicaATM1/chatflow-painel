'use strict';

// MIA (feature 008): tela de análise de conversas. Carregada antes de app.js; expõe window.ChatFlowMia.Tela.
// Só aparece para quem tem o módulo liberado (o ADM sempre vê a aba, para ligar). Nenhum texto de conversa é montado como HTML:
// tudo passa pelo React (escapado). Gráficos em SVG usando as variáveis do tema (claro e escuro).
(function () {
  var R = window.React, h = R.createElement, K = window.ChatFlow;
  var useState = R.useState, useEffect = R.useEffect;

  var CSS = [
    '.mia-grade { display: grid; gap: var(--space-3); grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); }',
    '.mia-duas { display: grid; gap: var(--space-3); grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); }',
    '.mia-kpi { background: var(--surface-sunken); border: 1px solid var(--border); border-radius: var(--radius-xl); padding: var(--space-3); }',
    '.mia-kpi b { display: block; font-size: 28px; line-height: 34px; color: var(--ink); }',
    '.mia-kpi span { font-size: 12px; color: var(--ink-muted); }',
    '.mia-barra { display: grid; grid-template-columns: minmax(80px, 38%) 1fr auto; gap: 8px; align-items: center; font-size: 13px; padding: 3px 0; }',
    '.mia-barra .trilho { background: var(--surface-sunken); border-radius: 6px; height: 12px; overflow: hidden; }',
    '.mia-barra .preenche { height: 12px; border-radius: 6px; background: var(--brand-500); }',
    '.mia-barra.acento .preenche { background: var(--accent-500); }',
    '.mia-barra.perigo .preenche { background: var(--danger); }',
    '.mia-barra .nome { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--ink); }',
    '.mia-tabela { width: 100%; border-collapse: collapse; font-size: 13px; }',
    '.mia-tabela th, .mia-tabela td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--border); vertical-align: top; }',
    '.mia-campo { background: var(--surface-card); color: var(--ink); border: 1px solid var(--border-strong); border-radius: 8px; padding: 6px 8px; font: inherit; }',
    '[data-theme="dark"] .mia-campo { color-scheme: dark; }', // sem isto o relógio do campo de hora some no fundo escuro
    '.mia-item { border: 1px solid var(--border); border-radius: var(--radius-xl); padding: var(--space-3); }',
    '.mia-item textarea { box-sizing: border-box; width: 100%; resize: vertical; }',
    '.mia-quieto { border: 0; margin: 0; padding: 0; min-width: 0; }',
    '.mia-selo { display: inline-block; border-radius: 999px; padding: 1px 8px; font-size: 12px; background: var(--surface-sunken); color: var(--ink); border: 1px solid var(--border); }',
    '.mia-selo.concluiu { color: var(--col-encerrado-fg); background: var(--col-encerrado-bg); }',
    '.mia-selo.desistiu { color: var(--col-pendente-fg); background: var(--col-pendente-bg); }',
    '.mia-selo.reclamou { color: var(--danger); }',
    '.mia-selo.em_andamento { color: var(--col-andamento-fg); background: var(--col-andamento-bg); }',
  ].join('\n');
  function injetarCss() {
    if (document.getElementById('mia-css')) return;
    var s = document.createElement('style'); s.id = 'mia-css'; s.textContent = CSS; document.head.appendChild(s);
  }

  var DESFECHOS = { concluiu: 'Concluiu', desistiu: 'Desistiu', reclamou: 'Reclamou', em_andamento: 'Em andamento' };
  var CANAIS = { whatsapp: 'WhatsApp', instagram: 'Instagram', messenger: 'Messenger', web: 'Site', outro: 'Outro' };
  var PERIODOS = [['7 dias', 7], ['30 dias', 30], ['90 dias', 90]];
  var INTERVALO_MS = 20 * 60 * 1000; // a aba aberta busca os números de novo a cada 20 minutos
  var MAX_PAGINAS_BUSCA = 10; // teto por busca: 200 contatos, para caber na cota de chamadas da plataforma
  var ESPERA_BUSCA_MS = 2 * 60 * 1000; // o botão descansa depois de cada busca; igual ao intervalo por empresa do servidor (src/rotas-mia.js)
  var rotuloCanal = function (c) { return CANAIS[c] || c; };

  function dois(n) { return String(n).padStart(2, '0'); }
  function dataIso(d) { return d.getFullYear() + '-' + dois(d.getMonth() + 1) + '-' + dois(d.getDate()); }
  function intervalo(dias) {
    var fim = new Date(); var ini = new Date(); ini.setDate(ini.getDate() - (dias - 1));
    return { de: dataIso(ini), ate: dataIso(fim) };
  }
  function pct(n) { return String(n).replace('.', ',') + '%'; }
  function caminho(empresa, rota, params) {
    var q = Object.keys(params || {}).filter(function (k) { return params[k] !== undefined && params[k] !== ''; })
      .map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(params[k]); }).join('&');
    return '/empresas/' + encodeURIComponent(empresa) + '/mia/' + rota + (q ? '?' + q : '');
  }

  function Cartao(p) { return h('div', { className: 'mia-kpi' }, h('b', null, p.valor), h('span', null, p.rotulo)); }

  // Lista de barras horizontais (palavras, canais, motivos). itens: [{ nome, valor }]
  function Barras(p) {
    var max = Math.max.apply(null, [1].concat(p.itens.map(function (i) { return i.valor; })));
    if (!p.itens.length) return h(K.EmptyState, null, p.vazio || 'Sem dados no período.');
    return h('div', { role: 'list' }, p.itens.map(function (i) {
      return h('div', { key: i.nome, role: 'listitem', className: 'mia-barra ' + (p.tom || '') },
        h('span', { className: 'nome', title: i.nome }, i.nome),
        h('span', { className: 'trilho' }, h('span', { className: 'preenche', style: { display: 'block', width: Math.max(2, Math.round((i.valor / max) * 100)) + '%' } })),
        h('span', { className: 'mono' }, i.valor));
    }));
  }

  // Conversas por dia (barras em SVG).
  function Serie(p) {
    var dados = p.dados, W = 640, H = 140, base = H - 22;
    var max = Math.max.apply(null, [1].concat(dados.map(function (d) { return d.conversas; })));
    var largura = W / Math.max(dados.length, 1);
    var passo = Math.max(1, Math.ceil(dados.length / 8));
    if (!dados.some(function (d) { return d.conversas > 0; })) return h(K.EmptyState, null, 'Nenhuma conversa no período.');
    return h('svg', { viewBox: '0 0 ' + W + ' ' + H, width: '100%', role: 'img', 'aria-label': 'Conversas por dia', style: { maxHeight: 180 } },
      h('line', { x1: 0, x2: W, y1: base, y2: base, stroke: 'var(--border-strong)' }),
      dados.map(function (d, i) {
        var alt = Math.round((d.conversas / max) * (base - 8));
        return h('g', { key: d.dia },
          h('rect', { x: i * largura + 1, y: base - alt, width: Math.max(largura - 2, 1), height: alt, rx: 2, fill: 'var(--brand-500)' }, h('title', null, p.fmt.data(d.dia) + ': ' + d.conversas + ' conversas, ' + d.mensagens + ' mensagens')),
          i % passo === 0 && h('text', { x: i * largura + largura / 2, y: H - 6, textAnchor: 'middle', fontSize: 10, fill: 'var(--ink-muted)' }, d.dia.slice(8) + '/' + d.dia.slice(5, 7)));
      }));
  }

  function Selo(p) { return h('span', { className: 'mia-selo ' + p.desfecho }, DESFECHOS[p.desfecho] || p.desfecho); }

  // Sem status não houve resposta do painel (rede): a mensagem do navegador vem em inglês.
  function motivoDoErro(e, semResposta) { return e.status ? e.message : semResposta; }

  var TIPOS_RESPOSTA = { sim_nao: 'Sim ou não', opcoes: 'Lista de opções', texto: 'Texto curto' };
  var MAX_PARAMETROS = 10;

  // O que a empresa quer saber das conversas (ADM e Gestor). Quem usa passa key = empresa.
  // O PUT leva a lista inteira e o servidor EXCLUI, com as respostas, todo id que faltar. Por isso não há editor nem Salvar
  // sem uma lista lida do servidor, e a resposta de cada gravação vira a nova lista (com os ids dos itens criados).
  function ParametrosMia(p) {
    var si = useState(null), itens = si[0], setItens = si[1];
    var ss = useState([]), salvos = ss[0], setSalvos = ss[1]; // como estão no servidor, para descartar alterações
    var se = useState(''), erroCarga = se[0], setErroCarga = se[1];
    var st = useState(0), tentativa = st[0], setTentativa = st[1];
    var sd = useState(false), mudou = sd[0], setMudou = sd[1];
    var sv = useState(false), salvando = sv[0], setSalvando = sv[1];
    var sm = useState(null), msg = sm[0], setMsg = sm[1]; // { erro, texto }
    var sx = useState(null), excluindo = sx[0], setExcluindo = sx[1]; // chave do item que espera confirmação
    var montado = R.useRef(false), ocupado = R.useRef(false), seq = R.useRef(0), versao = R.useRef(undefined);
    function receber(r) {
      if (!r || !Array.isArray(r.parametros)) throw new Error('resposta sem a lista');
      var lista = r.parametros.map(function (x) {
        return { chave: ++seq.current, id: x.id, nome: x.nome, pergunta: x.pergunta, tipo: x.tipo, opcoes: (x.opcoes || []).join('\n'), ativo: x.ativo !== false };
      });
      versao.current = r.versao; // o servidor recusa salvar por cima de uma lista que outra pessoa mudou
      setItens(lista); setSalvos(lista); setMudou(false); setExcluindo(null);
    }
    useEffect(function () { montado.current = true; return function () { montado.current = false; }; }, []);
    useEffect(function () {
      var vivo = true;
      setErroCarga('');
      p.api(p.token, 'GET', caminho(p.empresa, 'parametros')).then(function (r) { if (vivo) receber(r); })
        .catch(function (e) { if (vivo) setErroCarga(motivoDoErro(e, 'Não foi possível carregar as perguntas agora.')); });
      return function () { vivo = false; };
    }, [p.empresa, p.token, tentativa]);
    function mexer(lista) { setItens(lista); setMudou(true); setMsg(null); }
    function mudar(chave, campos) { mexer(itens.map(function (x) { return x.chave === chave ? Object.assign({}, x, campos) : x; })); }
    function mover(i, salto) {
      var lista = itens.slice(), x = lista.splice(i, 1)[0];
      lista.splice(i + salto, 0, x); mexer(lista);
    }
    function excluir(chave) { setExcluindo(null); mexer(itens.filter(function (x) { return x.chave !== chave; })); }
    function adicionar() { mexer(itens.concat([{ chave: ++seq.current, nome: '', pergunta: '', tipo: 'sim_nao', opcoes: '', ativo: true }])); }
    function salvar() {
      if (ocupado.current) return;
      ocupado.current = true; setSalvando(true); setMsg(null);
      var corpo = { versao: versao.current, parametros: itens.map(function (x) {
        var opcoes = x.tipo === 'opcoes' ? x.opcoes.split('\n').map(function (o) { return o.trim(); }).filter(Boolean) : [];
        return Object.assign(x.id ? { id: x.id } : {}, { nome: x.nome.trim(), pergunta: x.pergunta.trim(), tipo: x.tipo, opcoes: opcoes, ativo: x.ativo });
      }) };
      p.api(p.token, 'PUT', caminho(p.empresa, 'parametros'), corpo).then(function (r) {
        if (!montado.current) return;
        receber(r); setMsg({ texto: 'Salvo.' }); p.aoSalvar();
      }).catch(function (e) {
        if (montado.current) setMsg({ erro: true, conflito: e.status === 409 && /outra pessoa/.test(e.message), texto: motivoDoErro(e, 'Não foi possível salvar agora. O que você digitou continua aqui.').replace(/^parametros\[(\d+)\]/, function (t, n) { return 'Pergunta ' + (Number(n) + 1); }) });
      }).then(function () { ocupado.current = false; if (montado.current) setSalvando(false); });
    }
    function item(x, i) {
      var esperando = excluindo === x.chave;
      return h('div', { key: x.chave, className: 'mia-item k1-stack', role: 'group', 'aria-label': 'Pergunta ' + (i + 1) },
        h('div', { className: 'k1-row' },
          h('input', { className: 'mia-campo', style: { flex: '1 1 200px' }, maxLength: 40, placeholder: 'Nome curto. Ex.: Área externa', 'aria-label': 'Nome', value: x.nome, onChange: function (e) { mudar(x.chave, { nome: e.target.value }); } }),
          h('label', null, 'Resposta ', h('select', { className: 'mia-campo', value: x.tipo, onChange: function (e) { mudar(x.chave, { tipo: e.target.value }); } },
            Object.keys(TIPOS_RESPOSTA).map(function (k) { return h('option', { key: k, value: k }, TIPOS_RESPOSTA[k]); }))),
          h('label', null, h('input', { type: 'checkbox', checked: x.ativo, onChange: function (e) { mudar(x.chave, { ativo: e.target.checked }); } }), ' Ligada')),
        h('textarea', { className: 'mia-campo', rows: 2, maxLength: 300, placeholder: 'Pergunta. Ex.: O cliente pediu mesa na área externa?', 'aria-label': 'Pergunta', value: x.pergunta, onChange: function (e) { mudar(x.chave, { pergunta: e.target.value }); } }),
        x.tipo === 'opcoes' && h('label', null, 'Opções, uma por linha (de 2 a 10)',
          h('textarea', { className: 'mia-campo', rows: 4, value: x.opcoes, onChange: function (e) { mudar(x.chave, { opcoes: e.target.value }); } })),
        esperando
          ? h('div', { className: 'k1-row', role: 'alert' },
            h('span', null, 'Excluir "' + (x.nome || 'sem nome') + '"? Ao salvar, as respostas já recebidas deste item somem e não dá para desfazer.'),
            h(K.Button, { variant: 'danger', onClick: function () { excluir(x.chave); } }, 'Confirmar exclusão'),
            h(K.Button, { variant: 'ghost', onClick: function () { setExcluindo(null); } }, 'Voltar'))
          : h('div', { className: 'k1-row' },
            h(K.Button, { variant: 'ghost', disabled: i === 0, onClick: function () { mover(i, -1); } }, 'Subir'),
            h(K.Button, { variant: 'ghost', disabled: i === itens.length - 1, onClick: function () { mover(i, 1); } }, 'Descer'),
            // Item ainda não salvo não tem respostas: sai sem confirmação.
            h(K.Button, { variant: 'ghost', onClick: function () { if (x.id) setExcluindo(x.chave); else excluir(x.chave); } }, 'Excluir')));
    }
    var titulo = h('h3', { style: { margin: 0 } }, 'O que você quer saber das conversas');
    if (!itens) {
      return h('div', { className: 'k1-stack' }, titulo, erroCarga
        ? h('div', { className: 'k1-row' }, h('div', { role: 'alert', className: 'erro' }, erroCarga), h(K.Button, { variant: 'secondary', onClick: function () { setTentativa(tentativa + 1); } }, 'Tentar de novo'))
        : h('div', { className: 'rotulo', role: 'status' }, 'Carregando…'));
    }
    return h('div', { className: 'k1-stack' }, titulo,
      h('div', null, 'Não peça dados pessoais, como CPF, telefone ou endereço.'),
      h('div', null, 'Vale para as conversas analisadas daqui em diante.'),
      h('fieldset', { className: 'mia-quieto k1-stack', disabled: salvando },
        itens.length === 0 && h(K.EmptyState, null, 'Nenhuma pergunta criada ainda.'),
        itens.map(item),
        h('div', { className: 'k1-row' },
          h(K.Button, { variant: 'secondary', disabled: itens.length >= MAX_PARAMETROS, onClick: adicionar }, '+ Nova pergunta'),
          h('span', null, itens.length + ' de ' + MAX_PARAMETROS)),
        h('div', { className: 'k1-row' },
          h(K.Button, { variant: 'primary', disabled: salvando || !mudou, onClick: salvar }, salvando ? 'Salvando…' : 'Salvar perguntas'),
          mudou && h(K.Button, { variant: 'ghost', onClick: function () { setItens(salvos); setMudou(false); setExcluindo(null); setMsg(null); } }, 'Descartar alterações'))),
      msg && h('div', msg.erro ? { role: 'alert', className: 'erro' } : { role: 'status' }, msg.texto),
      msg && msg.conflito && h('div', { className: 'k1-row' }, h(K.Button, { variant: 'secondary', onClick: function () { setItens(null); setMsg(null); setTentativa(tentativa + 1); } }, 'Recarregar e perder o que digitei')));
  }

  // Um cartão por parâmetro. Busca à parte dos números da tela: se falhar, só este trecho mostra o erro.
  function Respostas(p) {
    var filtros = [p.de, p.ate, p.canal].join('|');
    var sd = useState(null), dados = sd[0], setDados = sd[1];
    var se = useState(null), erro = se[0], setErro = se[1];
    useEffect(function () {
      var vivo = true;
      p.api(p.token, 'GET', caminho(p.empresa, 'respostas', { de: p.de, ate: p.ate, canal: p.canal })).then(function (r) {
        if (!Array.isArray(r.parametros)) throw new Error('resposta sem a lista');
        if (vivo) { setDados({ filtros: filtros, itens: r.parametros }); setErro(null); }
      }).catch(function (e) { if (vivo) setErro(motivoDoErro(e, 'tente de novo em alguns minutos.')); });
      return function () { vivo = false; };
    }, [p.empresa, p.token, filtros, p.versao, p.versaoParametros]);
    function cartao(x) {
      var valores = (x.valores || []).map(function (v) { return { nome: x.tipo === 'sim_nao' ? (v.valor === 'sim' ? 'Sim' : 'Não') : v.valor, valor: v.n }; });
      return h('section', { key: x.id, className: 'painel k1-stack' },
        h('h2', { style: { overflowWrap: 'anywhere' } }, x.nome),
        !x.respondidas ? h(K.EmptyState, null, 'Nenhuma resposta neste período.') : [
          h('div', { key: 'n' }, x.respondidas + (x.respondidas === 1 ? ' resposta' : ' respostas')),
          x.tipo !== 'texto' && h(Barras, { key: 'b', itens: valores }),
          p.gestor && x.tipo === 'texto' && x.ultimas && h('table', { key: 'u', className: 'mia-tabela' }, h('tbody', null, x.ultimas.map(function (u, i) {
            return h('tr', { key: i }, h('td', { style: { overflowWrap: 'anywhere' } }, u.valor), h('td', { className: 'mono' }, p.fmt.data(u.dia)));
          })))]);
    }
    var itens = dados && dados.filtros === filtros ? dados.itens : [];
    if (!erro && !itens.length) return null;
    return h('div', { className: 'k1-stack' },
      erro && h('div', { role: 'alert', className: 'erro' }, 'Não foi possível carregar as respostas: ' + erro),
      itens.length > 0 && h('div', { className: 'mia-duas' }, itens.map(cartao)));
  }

  var DIAS_SEMANA = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom']; // no contrato, 1 = segunda a 7 = domingo
  var ATRASO_MS = 5 * 60 * 1000;

  // Leitura automática das conversas (ADM e Gestor). Quem usa passa uma key por empresa.
  // "leitura" é o que está gravado no servidor (ligada, última e próxima); "f" é o formulário, que só muda ao carregar, salvar ou digitar.
  function VigiaMia(p) {
    var sf = useState(null), f = sf[0], setF = sf[1];
    var sl = useState(null), leitura = sl[0], setLeitura = sl[1];
    var se = useState(''), erroCarga = se[0], setErroCarga = se[1];
    var st = useState(0), tentativa = st[0], setTentativa = st[1];
    var sd = useState(false), mudou = sd[0], setMudou = sd[1];
    var sv = useState(false), salvando = sv[0], setSalvando = sv[1];
    var sm = useState(null), msg = sm[0], setMsg = sm[1]; // { erro, texto }
    var stq = useState(0), setTique = stq[1]; // redesenha quando a hora vence, mesmo sem resposta do servidor
    var montado = R.useRef(false), ocupado = R.useRef(false), pedidos = R.useRef(0); // só vale a resposta do último pedido
    function lerHoras(r) { setLeitura({ ativo: Boolean(r.ativo), ultima: r.ultimaLeituraEm, proxima: r.proximaLeituraEm, lidaEm: Date.now() }); }
    function receber(r) {
      if (!r || !Array.isArray(r.dias)) throw new Error('resposta sem a configuração');
      lerHoras(r);
      setF({ ativo: Boolean(r.ativo), inicio: r.inicio, fim: r.fim, dias: r.dias, intervaloMin: r.intervaloMin });
      setMudou(false);
    }
    useEffect(function () { montado.current = true; return function () { montado.current = false; }; }, []);
    useEffect(function () {
      var vivo = true;
      setErroCarga('');
      p.api(p.token, 'GET', caminho(p.empresa, 'vigia')).then(function (r) { if (vivo) receber(r); })
        .catch(function (e) { if (vivo) setErroCarga(motivoDoErro(e, 'Não foi possível carregar a leitura automática agora.')); });
      return function () { vivo = false; };
    }, [p.empresa, p.token, tentativa]);
    // Relê só as horas, nunca o formulário: o que a pessoa está editando fica como está.
    function relerHoras() {
      if (ocupado.current) return; // a resposta da gravação em curso já traz as horas
      var meu = pedidos.current += 1;
      p.api(p.token, 'GET', caminho(p.empresa, 'vigia')).then(function (r) { if (montado.current && meu === pedidos.current) lerHoras(r); })
        .catch(function () { /* fica o que já estava na tela; tenta de novo no próximo minuto */ });
    }
    useEffect(function () { if (p.releitura) relerHoras(); }, [p.releitura]); // botão Atualizar
    // Com a tela aberta, relê a cada minuto e quando a próxima leitura vence. Não espera o vencimento: a última leitura só é
    // gravada no fim da rodada, depois que a próxima já avançou.
    useEffect(function () {
      if (!leitura || !leitura.ativo) return undefined;
      function conferir() {
        if (document.hidden) return;
        setTique(function (n) { return n + 1; });
        relerHoras();
      }
      var relogio = setInterval(conferir, 60 * 1000);
      var falta = leitura.proxima ? Date.parse(leitura.proxima) - Date.now() : 0;
      var vencimento = falta > 0 ? setTimeout(conferir, falta + 500) : null;
      document.addEventListener('visibilitychange', conferir);
      return function () { clearInterval(relogio); clearTimeout(vencimento); document.removeEventListener('visibilitychange', conferir); };
    }, [p.empresa, p.token, leitura]);
    function mudar(campos) { setF(Object.assign({}, f, campos)); setMudou(true); setMsg(null); }
    function alternarDia(n) { mudar({ dias: f.dias.indexOf(n) >= 0 ? f.dias.filter(function (d) { return d !== n; }) : f.dias.concat([n]).sort() }); }
    function salvar() {
      if (ocupado.current) return;
      var falta = !f.inicio || !f.fim ? 'Informe a hora de começar e a de terminar.' : f.inicio === f.fim ? 'O início e o fim não podem ser iguais.' : !f.dias.length ? 'Escolha ao menos um dia da semana.' : '';
      if (falta) { setMsg({ erro: true, texto: falta }); return; }
      ocupado.current = true; pedidos.current += 1; setSalvando(true); setMsg(null);
      p.api(p.token, 'PUT', caminho(p.empresa, 'vigia'), { ativo: f.ativo, inicio: f.inicio, fim: f.fim, dias: f.dias, intervaloMin: Number(f.intervaloMin) }).then(function (r) {
        // Ligar a leitura automática muda o que a tela pode fazer (buscaLigada). Se esta releitura falhar, a gravação continua valendo.
        p.api(p.token, 'GET', caminho(p.empresa, 'estado')).then(p.aoMudar).catch(function () { /* o estado se acerta na próxima abertura da tela */ });
        if (!montado.current) return;
        receber(r); setMsg({ texto: 'Salvo.' });
      }).catch(function (e) {
        if (montado.current) setMsg({ erro: true, texto: motivoDoErro(e, 'Não foi possível salvar agora. O que você digitou continua aqui.') });
      }).then(function () { ocupado.current = false; if (montado.current) setSalvando(false); });
    }
    // Hora vencida nunca aparece como próxima. O atraso só é afirmado com dado lido depois do prazo.
    function textoProxima() {
      if (!leitura.proxima) return 'Próxima leitura: aguardando o fluxo do ChatFlow';
      var hora = Date.parse(leitura.proxima);
      if (leitura.lidaEm - hora > ATRASO_MS) return 'Leitura atrasada: era esperada em ' + p.fmt.instante(leitura.proxima) + '.';
      if (hora <= Date.now()) return 'Próxima leitura: a qualquer momento';
      return 'Próxima leitura: ' + p.fmt.instante(leitura.proxima);
    }
    var titulo = h('h3', { style: { margin: 0 } }, 'Leitura automática das conversas');
    if (!f) {
      return h('div', { className: 'k1-stack' }, titulo, erroCarga
        ? h('div', { className: 'k1-row' }, h('div', { role: 'alert', className: 'erro' }, erroCarga), h(K.Button, { variant: 'secondary', onClick: function () { setTentativa(tentativa + 1); } }, 'Tentar de novo'))
        : h('div', { className: 'rotulo', role: 'status' }, 'Carregando…'));
    }
    var viraODia = Boolean(f.inicio && f.fim && f.fim < f.inicio);
    return h('div', { className: 'k1-stack' }, titulo,
      h('fieldset', { className: 'mia-quieto k1-stack', disabled: salvando },
        h('label', null, h('input', { type: 'checkbox', checked: f.ativo, onChange: function (e) { mudar({ ativo: e.target.checked }); } }), ' Ligada'),
        h('div', { className: 'k1-row' },
          h('label', null, 'Começa às ', h('input', { type: 'time', className: 'mia-campo', value: f.inicio, onChange: function (e) { mudar({ inicio: e.target.value }); } })),
          h('label', null, 'Termina às ', h('input', { type: 'time', className: 'mia-campo', value: f.fim, onChange: function (e) { mudar({ fim: e.target.value }); } }), viraODia && ' do dia seguinte'),
          h('label', null, 'Ler a cada ', h('select', { className: 'mia-campo', value: String(f.intervaloMin), onChange: function (e) { mudar({ intervaloMin: Number(e.target.value) }); } },
            [20, 30, 60].map(function (m) { return h('option', { key: m, value: String(m) }, m + ' minutos'); })))),
        h('div', { className: 'k1-row', role: 'group', 'aria-label': 'Dias da semana' }, DIAS_SEMANA.map(function (nome, i) {
          return h('label', { key: nome, style: { whiteSpace: 'nowrap' } }, h('input', { type: 'checkbox', checked: f.dias.indexOf(i + 1) >= 0, onChange: function () { alternarDia(i + 1); } }), ' ' + nome);
        })),
        viraODia && h('div', null, 'O dia marcado é o de início: a madrugada seguinte entra junto.'),
        h('div', null, 'Mudanças de horário valem a partir da próxima leitura. Ligar ou antecipar também só vale na próxima leitura já marcada.'),
        h('div', { className: 'k1-row' }, h(K.Button, { variant: 'primary', disabled: salvando || !mudou, onClick: salvar }, salvando ? 'Salvando…' : 'Salvar leitura automática'))),
      msg && h('div', msg.erro ? { role: 'alert', className: 'erro' } : { role: 'status' }, msg.texto),
      h('div', null, 'Última leitura: ' + (leitura.ultima ? p.fmt.instante(leitura.ultima) : 'nenhuma ainda')),
      leitura.ativo && h('div', null, textoProxima()));
  }

  // Ajustes da MIA, dentro da aba MIA. O prazo de guardar conversas é só do ADM; a leitura automática e as perguntas são do ADM e do Gestor.
  function AjustesMia(p) {
    return h('section', { className: 'painel k1-stack' },
      h('h2', null, 'Ajustes da MIA'),
      p.nivel === 'adm' && h(PrazoMia, { empresa: p.empresa, token: p.token, api: p.api, estado: p.estado, aoMudar: p.aoMudar }),
      // Keys diferentes entre irmãos: com a mesma, o React pode manter na tela o bloco da empresa anterior.
      h(VigiaMia, { key: 'vigia-' + p.empresa, empresa: p.empresa, token: p.token, api: p.api, fmt: p.fmt, aoMudar: p.aoMudar, releitura: p.releitura }),
      h(ParametrosMia, { key: p.empresa, empresa: p.empresa, token: p.token, api: p.api, aoSalvar: p.aoSalvarParametros }));
  }

  // Por quantos dias guardar as conversas. Ligar e desligar a MIA fica em Configuração.
  function PrazoMia(p) {
    var sr = useState(String(p.estado.retencaoDias || 180)), ret = sr[0], setRet = sr[1];
    var sm = useState(''), msg = sm[0], setMsg = sm[1];
    function salvar() {
      setMsg('');
      p.api(p.token, 'PUT', caminho(p.empresa, 'acesso'), { ativo: true, retencaoDias: Number(ret) })
        .then(function (r) { p.aoMudar(r); setMsg('Salvo.'); })
        .catch(function (e) { setMsg(e.message); });
    }
    return h('div', { className: 'k1-stack' },
      h('div', { className: 'k1-row' },
        h('label', null, 'Guardar conversas por ', h('select', { className: 'mia-campo', value: ret, onChange: function (e) { setRet(e.target.value); setMsg(''); } },
          [30, 60, 90, 180, 365, 730].map(function (d) { return h('option', { key: d, value: String(d) }, d + ' dias'); }))),
        h(K.Button, { variant: 'primary', onClick: salvar }, 'Salvar')),
      h('div', { className: 'rotulo' }, 'Conversas mais antigas são apagadas sozinhas. Telefones nunca são guardados inteiros. Para desligar a MIA, use Configuração.'),
      msg && h('div', { role: 'status', className: msg === 'Salvo.' ? 'rotulo' : 'erro' }, msg));
  }

  function Acoes(p) {
    var sl = useState(null), lista = sl[0], setLista = sl[1];
    var st = useState(p.sugestao || ''), texto = st[0], setTexto = st[1];
    var sm = useState(''), msg = sm[0], setMsg = sm[1];
    var sr = useState(0), recarga = sr[0], setRecarga = sr[1];
    useEffect(function () { setTexto(p.sugestao || ''); }, [p.sugestao]);
    useEffect(function () {
      var vivo = true;
      p.api(p.token, 'GET', caminho(p.empresa, 'acoes')).then(function (r) { if (vivo) setLista(r.acoes); }).catch(function (e) { if (vivo) setMsg(e.message); });
      return function () { vivo = false; };
    }, [p.empresa, p.token, recarga]);
    function criar() {
      if (!texto.trim()) return;
      p.api(p.token, 'POST', caminho(p.empresa, 'acoes'), { descricao: texto, motivo: p.motivo || undefined })
        .then(function () { setTexto(''); setMsg(''); setRecarga(recarga + 1); p.aoMudar(); }).catch(function (e) { setMsg(e.message); });
    }
    function alternar(a) {
      p.api(p.token, 'PATCH', caminho(p.empresa, 'acoes/' + encodeURIComponent(a.id)), { status: a.status === 'feita' ? 'aberta' : 'feita' })
        .then(function () { setRecarga(recarga + 1); p.aoMudar(); }).catch(function (e) { setMsg(e.message); });
    }
    return h('section', { className: 'painel k1-stack' },
      h('h2', null, 'Ações de melhoria'),
      h('div', { className: 'k1-row' },
        h('input', { className: 'mia-campo', style: { flex: '1 1 280px' }, maxLength: 500, placeholder: 'O que vamos melhorar no atendimento?', value: texto, 'aria-label': 'Nova ação de melhoria', onChange: function (e) { setTexto(e.target.value); } }),
        h(K.Button, { variant: 'primary', onClick: criar }, 'Criar ação')),
      p.motivo && h('div', { className: 'rotulo' }, 'Ligada ao motivo: ' + p.motivo),
      msg && h('div', { role: 'status', className: 'erro' }, msg),
      lista && lista.length === 0 && h(K.EmptyState, null, 'Nenhuma ação criada ainda. Escolha um motivo acima para começar.'),
      lista && lista.length > 0 && h('table', { className: 'mia-tabela' },
        h('tbody', null, lista.map(function (a) {
          return h('tr', { key: a.id },
            h('td', { style: { width: 28 } }, h('input', { type: 'checkbox', checked: a.status === 'feita', 'aria-label': 'Marcar como feita', onChange: function () { alternar(a); } })),
            h('td', { style: a.status === 'feita' ? { textDecoration: 'line-through', color: 'var(--ink-muted)' } : null }, a.descricao),
            h('td', { className: 'rotulo' }, a.motivo || ''));
        }))));
  }

  function Conversas(p) {
    var sl = useState(null), r = sl[0], setR = sl[1];
    var sp = useState(1), pagina = sp[0], setPagina = sp[1];
    var sf = useState(''), filtro = sf[0], setFiltro = sf[1];
    useEffect(function () { setPagina(1); }, [p.de, p.ate, p.canal, filtro, p.empresa]);
    useEffect(function () {
      var vivo = true;
      p.api(p.token, 'GET', caminho(p.empresa, 'conversas', { de: p.de, ate: p.ate, canal: p.canal, desfecho: filtro, pagina: pagina }))
        .then(function (x) { if (vivo) setR(x); }).catch(function () { if (vivo) setR({ total: 0, itens: [], porPagina: 50 }); });
      return function () { vivo = false; };
    }, [p.empresa, p.token, p.de, p.ate, p.canal, filtro, pagina, p.versao]);
    var paginas = r ? Math.max(1, Math.ceil(r.total / r.porPagina)) : 1;
    return h('section', { className: 'painel k1-stack' },
      h('div', { className: 'k1-row' }, h('h2', { style: { margin: 0 } }, 'Histórico das conversas'),
        h('select', { className: 'mia-campo', value: filtro, 'aria-label': 'Filtrar por resultado', onChange: function (e) { setFiltro(e.target.value); } },
          [h('option', { key: '', value: '' }, 'Todos os resultados')].concat(Object.keys(DESFECHOS).map(function (d) { return h('option', { key: d, value: d }, DESFECHOS[d]); })))),
      r && r.itens.length === 0 && h(K.EmptyState, null, 'Nenhuma conversa neste filtro.'),
      r && r.itens.length > 0 && h('div', { style: { overflowX: 'auto' } }, h('table', { className: 'mia-tabela' },
        h('thead', null, h('tr', null, ['Quando', 'Canal', 'Contato', 'Msgs', 'Resultado', 'Motivo e resumo'].map(function (c) { return h('th', { key: c }, c); }))),
        h('tbody', null, r.itens.map(function (c) {
          return h('tr', { key: c.id },
            h('td', { className: 'mono' }, p.fmt.instante(c.inicio)), h('td', null, rotuloCanal(c.canal)), h('td', { className: 'mono' }, c.contato),
            h('td', { className: 'mono' }, c.mensagens), h('td', null, h(Selo, { desfecho: c.desfecho })),
            h('td', null, (c.motivo ? c.motivo + (c.resumo ? ' · ' : '') : '') + (c.resumo || '')));
        })))),
      r && paginas > 1 && h('div', { className: 'k1-row' },
        h(K.Button, { variant: 'ghost', disabled: pagina <= 1, onClick: function () { setPagina(pagina - 1); } }, 'Anterior'),
        h('span', { className: 'rotulo' }, 'Página ' + pagina + ' de ' + paginas),
        h(K.Button, { variant: 'ghost', disabled: pagina >= paginas, onClick: function () { setPagina(pagina + 1); } }, 'Próxima')));
  }

  function ApagarContato(p) {
    var sc = useState(''), contato = sc[0], setContato = sc[1];
    var sm = useState(''), msg = sm[0], setMsg = sm[1];
    var sy = useState(false), certeza = sy[0], setCerteza = sy[1];
    function apagar() {
      if (!contato.trim()) return;
      if (!certeza) { setCerteza(true); return; } // segundo clique confirma (sem janela do navegador)
      setCerteza(false);
      p.api(p.token, 'POST', caminho(p.empresa, 'contatos/apagar'), { contato: contato })
        .then(function (r) { setMsg(r.apagadas + ' conversa(s) apagada(s).'); setContato(''); p.aoMudar(); }).catch(function (e) { setMsg(e.message); });
    }
    return h('section', { className: 'painel k1-stack' },
      h('h2', null, 'Apagar dados de um contato'),
      h('div', { className: 'rotulo' }, 'Se uma pessoa pedir a exclusão dos dados dela (LGPD), digite o telefone como foi enviado.'),
      h('div', { className: 'k1-row' },
        h('input', { className: 'mia-campo', value: contato, placeholder: '+55 11 90000-0000', autoComplete: 'off', 'aria-label': 'Contato a apagar', onChange: function (e) { setContato(e.target.value); setCerteza(false); } }),
        h(K.Button, { variant: 'secondary', onClick: apagar }, certeza ? 'Confirmar: apagar para sempre' : 'Apagar')),
      msg && h('div', { role: 'status', className: 'rotulo' }, msg));
  }

  function Analise(p) {
    var sper = useState(30), dias = sper[0], setDias = sper[1];
    var scan = useState(''), canal = scan[0], setCanal = scan[1];
    var sd = useState(null), dados = sd[0], setDados = sd[1];
    var sm = useState(''), erro = sm[0], setErro = sm[1];
    var sv = useState(0), versao = sv[0], setVersao = sv[1];
    var smo = useState(''), motivoSel = smo[0], setMotivoSel = smo[1];
    var sa = useState(null), atualizadoEm = sa[0], setAtualizadoEm = sa[1];
    var sc = useState(false), carregando = sc[0], setCarregando = sc[1];
    var sb = useState(false), buscando = sb[0], setBuscando = sb[1];
    var sbl = useState(false), emEspera = sbl[0], setEmEspera = sbl[1];
    var sav = useState(null), aviso = sav[0], setAviso = sav[1]; // resultado da última busca: { erro, linhas }
    var montado = R.useRef(false), ocupado = R.useRef(false), fimDaBusca = R.useRef(0), decidirBusca = R.useRef(false);
    var podeBuscar = p.buscaLigada && p.nivel !== 'equipe';
    var iv = intervalo(dias);
    var filtros = dias + '|' + canal;
    function atualizar() { setVersao(function (v) { return v + 1; }); p.aoAtualizar(); }
    // Trocar de empresa ou sair da aba desmonta esta tela (key = empresa): a busca em curso para de paginar e não mostra nada.
    useEffect(function () { montado.current = true; return function () { montado.current = false; }; }, []);
    useEffect(function () {
      if (!emEspera) return undefined;
      var t = setTimeout(function () { setEmEspera(false); }, ESPERA_BUSCA_MS);
      return function () { clearTimeout(t); };
    }, [emEspera]);
    // Traz as conversas novas da plataforma, uma página por vez, e no fim (com ou sem erro) recarrega os números gravados.
    function buscar() {
      if (ocupado.current) return;
      ocupado.current = true;
      var total = 0, feitas = 0;
      setAviso(null); setBuscando(true);
      function terminar(novoAviso) {
        ocupado.current = false; fimDaBusca.current = Date.now();
        setBuscando(false); setEmEspera(true); setAviso(novoAviso);
        atualizar();
      }
      function falhar(e) {
        // Sem status não houve resposta do painel (rede): a mensagem do navegador vem em inglês.
        if (montado.current) terminar({ erro: true, linhas: [e.status ? e.message : 'Não foi possível buscar as conversas agora.'] });
      }
      function pedir(pagina) {
        p.api(p.token, 'POST', caminho(p.empresa, 'buscar'), { pagina: pagina }).then(function (r) {
          if (!montado.current) return;
          feitas += 1; total += (r.criadas || 0) + (r.atualizadas || 0);
          if (r.proxima && feitas < MAX_PAGINAS_BUSCA) { pedir(r.proxima); return; }
          terminar({ linhas: [total + ' conversas novas ou atualizadas'].concat(r.proxima ? ['Busquei os primeiros 200 contatos. Ainda há mais conversas.'] : []) });
        }).catch(function (e) { return falhar(e); }); // qualquer erro, inclusive 503, encerra a paginação
      }
      pedir(1);
    }
    // Automática: primeiro recarrega os números; só busca na plataforma se, com o dado recém-lido, a última conversa recebida
    // já passou do prazo. Assim, se outra tela acabou de buscar, esta não repete as chamadas.
    function atualizarSozinha() {
      if (ocupado.current) return;
      decidirBusca.current = podeBuscar;
      atualizar();
    }
    function buscarSeAntiga(ultimaRecebidaEm) {
      if (!decidirBusca.current) return;
      decidirBusca.current = false;
      var agora = Date.now();
      if ((!ultimaRecebidaEm || agora - Date.parse(ultimaRecebidaEm) >= INTERVALO_MS) && agora - fimDaBusca.current >= INTERVALO_MS) buscar();
    }
    // Só busca com a aba do navegador visível; ao voltar para ela, busca na hora se os números já passaram do prazo.
    useEffect(function () {
      if (!atualizadoEm) return undefined;
      function seVencido() { if (!document.hidden && Date.now() - atualizadoEm.getTime() >= INTERVALO_MS) atualizarSozinha(); }
      var relogio = setInterval(seVencido, 60 * 1000);
      document.addEventListener('visibilitychange', seVencido);
      return function () { clearInterval(relogio); document.removeEventListener('visibilitychange', seVencido); };
    }, [atualizadoEm, podeBuscar]);
    useEffect(function () {
      var vivo = true;
      var par = { de: iv.de, ate: iv.ate, canal: canal };
      setErro(''); setCarregando(true);
      Promise.all([
        p.api(p.token, 'GET', caminho(p.empresa, 'resumo', par)),
        p.api(p.token, 'GET', caminho(p.empresa, 'palavras', par)),
        p.api(p.token, 'GET', caminho(p.empresa, 'motivos', { tipo: 'desistiu', de: iv.de, ate: iv.ate })),
        p.api(p.token, 'GET', caminho(p.empresa, 'motivos', { tipo: 'reclamou', de: iv.de, ate: iv.ate })),
      ]).then(function (r) { if (vivo) { setDados({ filtros: filtros, resumo: r[0], palavras: r[1].palavras, desistiu: r[2].motivos, reclamou: r[3].motivos }); setAtualizadoEm(new Date()); setCarregando(false); buscarSeAntiga(r[0].ultimaRecebidaEm); } })
        .catch(function (e) { if (vivo) { setErro(e.message); setCarregando(false); } });
      return function () { vivo = false; };
    }, [p.empresa, p.token, dias, canal, versao]);
    var gestor = p.nivel !== 'equipe';
    var botaoAtualizar = h(K.Button, { variant: 'secondary', disabled: buscando || carregando || emEspera, onClick: podeBuscar ? buscar : atualizar },
      buscando ? 'Buscando conversas…' : carregando ? 'Atualizando…' : emEspera ? 'Atualizado agora' : 'Atualizar');
    var avisoBusca = aviso && h('div', aviso.erro ? { role: 'alert', className: 'erro' } : { role: 'status' }, aviso.linhas.map(function (l) { return h('div', { key: l }, l); }));
    // Falha ao atualizar mantém na tela os números que já estavam certos para este filtro.
    if (erro && (!dados || dados.filtros !== filtros)) return h('div', { className: 'k1-stack' }, h('div', { className: 'k1-row' }, h('div', { role: 'alert', className: 'erro' }, erro), botaoAtualizar), avisoBusca);
    if (!dados) return h('div', { className: 'rotulo', role: 'status' }, 'Carregando análise…');
    var r = dados.resumo, f = r.funil, t = r.taxas;
    var motivoLista = function (lista, tom) {
      return h(Barras, { tom: tom, vazio: 'Nenhum motivo informado no período.', itens: lista.map(function (m) { return { nome: m.motivo, valor: m.total }; }) });
    };
    function porMotivo(lista) {
      return gestor && lista.length > 0 && h('div', { className: 'k1-row' }, lista.slice(0, 5).map(function (m) {
        return h(K.Button, { key: m.motivo, variant: 'ghost', onClick: function () { setMotivoSel(m.motivo); } }, 'Agir sobre: ' + m.motivo);
      }));
    }
    return h('div', { className: 'k1-stack' },
      h('div', { className: 'k1-row' },
        h(K.Segmented, { items: PERIODOS.map(function (x) { return x[0]; }), value: PERIODOS.filter(function (x) { return x[1] === dias; })[0][0], onChange: function (n) { setDias(PERIODOS.filter(function (x) { return x[0] === n; })[0][1]); } }),
        h('select', { className: 'mia-campo', value: canal, 'aria-label': 'Filtrar por canal', onChange: function (e) { setCanal(e.target.value); } },
          [h('option', { key: '', value: '' }, 'Todos os canais')].concat(Object.keys(CANAIS).map(function (c) { return h('option', { key: c, value: c }, CANAIS[c]); }))),
        h('span', { className: 'rotulo' }, p.fmt.data(iv.de) + ' a ' + p.fmt.data(iv.ate)),
        botaoAtualizar,
        atualizadoEm && h('span', { className: 'rotulo', role: 'status', title: 'Atualiza sozinha a cada 20 minutos com a tela aberta.' }, 'Última atualização: ' + p.fmt.instante(atualizadoEm.toISOString())),
        r.ultimaRecebidaEm && h('span', { className: 'rotulo', title: 'Quando chegou a conversa mais recente, em qualquer período ou canal.' }, 'Últimos dados recebidos em ' + p.fmt.instante(r.ultimaRecebidaEm))),
      avisoBusca,
      erro && h('div', { role: 'alert', className: 'erro' }, 'Não foi possível atualizar agora: ' + erro),
      f.total === 0 && h(K.EmptyState, null, r.ultimaRecebidaEm ? 'Nenhuma conversa neste período.' : 'Ainda não chegaram conversas. Os números aparecem aqui assim que o fluxo de atendimento começar a enviar as conversas.'),
      h('div', { className: 'mia-grade' },
        h(Cartao, { valor: f.total, rotulo: 'Conversas' }),
        h(Cartao, { valor: pct(t.concluiu), rotulo: 'Concluíram o pedido (' + f.concluiu + ')' }),
        h(Cartao, { valor: pct(t.desistiu), rotulo: 'Desistiram (' + f.desistiu + ')' }),
        h(Cartao, { valor: pct(t.reclamou), rotulo: 'Reclamaram (' + f.reclamou + ')' }),
        h(Cartao, { valor: r.usuarios.distintos, rotulo: 'Pessoas diferentes (' + r.usuarios.novos + ' novas, ' + r.usuarios.recorrentes + ' voltaram)' })),
      h('section', { className: 'painel k1-stack' }, h('h2', null, 'Conversas por dia'), h(Serie, { dados: r.serie, fmt: p.fmt })),
      h('div', { className: 'mia-duas' },
        h('section', { className: 'painel k1-stack' }, h('h2', null, 'Funil'),
          h(Barras, { itens: [{ nome: 'Entraram', valor: f.total }, { nome: 'Concluíram', valor: f.concluiu }, { nome: 'Em andamento', valor: f.emAndamento }, { nome: 'Desistiram', valor: f.desistiu }, { nome: 'Reclamaram', valor: f.reclamou }] })),
        h('section', { className: 'painel k1-stack' }, h('h2', null, 'Canais'),
          h(Barras, { tom: 'acento', itens: r.canais.map(function (c) { return { nome: rotuloCanal(c.canal), valor: c.total }; }) }))),
      h('div', { className: 'mia-duas' },
        h('section', { className: 'painel k1-stack' }, h('h2', null, 'Palavras mais faladas'),
          h(Barras, { itens: dados.palavras.slice(0, 15).map(function (x) { return { nome: x.termo, valor: x.total }; }), vazio: 'Sem palavras no período.' })),
        h('section', { className: 'painel k1-stack' }, h('h2', null, 'Quem mais conversou'),
          r.usuarios.ranking.length === 0 ? h(K.EmptyState, null, 'Sem contatos no período.') : h('table', { className: 'mia-tabela' },
            h('thead', null, h('tr', null, ['Contato', 'Conversas', 'Mensagens'].map(function (c) { return h('th', { key: c }, c); }))),
            h('tbody', null, r.usuarios.ranking.map(function (u, i) { return h('tr', { key: i }, h('td', { className: 'mono' }, u.contato), h('td', { className: 'mono' }, u.conversas), h('td', { className: 'mono' }, u.mensagens)); }))))),
      h('div', { className: 'mia-duas' },
        h('section', { className: 'painel k1-stack' }, h('h2', null, 'Por que desistiram'), motivoLista(dados.desistiu, 'perigo'), porMotivo(dados.desistiu)),
        h('section', { className: 'painel k1-stack' }, h('h2', null, 'Do que reclamaram'), motivoLista(dados.reclamou, 'perigo'), porMotivo(dados.reclamou))),
      h(Respostas, { empresa: p.empresa, token: p.token, api: p.api, fmt: p.fmt, gestor: gestor, de: iv.de, ate: iv.ate, canal: canal, versao: versao, versaoParametros: p.versaoParametros }),
      gestor && h(Acoes, { key: 'a' + motivoSel, empresa: p.empresa, token: p.token, api: p.api, motivo: motivoSel, sugestao: motivoSel ? 'Melhorar: ' + motivoSel : '', aoMudar: atualizar }),
      !gestor && h('section', { className: 'painel' }, h('div', { className: 'rotulo' }, 'Ações de melhoria: ' + r.acoes.abertas + ' abertas, ' + r.acoes.feitas + ' feitas')),
      gestor && h(Conversas, { empresa: p.empresa, token: p.token, api: p.api, fmt: p.fmt, de: iv.de, ate: iv.ate, canal: canal, versao: versao }),
      gestor && h(ApagarContato, { empresa: p.empresa, token: p.token, api: p.api, aoMudar: atualizar }));
  }

  // Props: empresa, token, api(token, metodo, caminho, corpo), fmt (formatos de data), ehAdm, papel.
  function Tela(p) {
    injetarCss();
    var se = useState(null), estado = se[0], setEstado = se[1];
    var sp = useState(0), versaoParametros = sp[0], setVersaoParametros = sp[1]; // salvar as perguntas recarrega os cartões
    var sr = useState(0), releitura = sr[0], setReleitura = sr[1]; // atualizar a análise relê também as horas da leitura automática
    useEffect(function () {
      var vivo = true;
      setEstado(null);
      p.api(p.token, 'GET', caminho(p.empresa, 'estado')).then(function (r) { if (vivo) setEstado(Object.assign({ empresa: p.empresa }, r)); }).catch(function () { if (vivo) setEstado({ ativo: false, retencaoDias: 180 }); });
      return function () { vivo = false; };
    }, [p.empresa, p.token]);
    if (!estado) return h('div', { className: 'rotulo', role: 'status' }, 'Carregando…');
    // O PUT dos ajustes não devolve buscaLigada: junta com o que já se sabe. Resposta que chega depois da troca de empresa é ignorada.
    function ajustado(novo) { setEstado(function (atual) { return atual && atual.empresa === p.empresa ? Object.assign({}, atual, novo) : atual; }); }
    var nivel = p.ehAdm ? 'adm' : (p.papel === 'equipe' ? 'equipe' : 'gestor');
    return h('div', { className: 'k1-stack' },
      nivel !== 'equipe' && estado.ativo && h(AjustesMia, { empresa: p.empresa, token: p.token, api: p.api, fmt: p.fmt, nivel: nivel, estado: estado, aoMudar: ajustado, releitura: releitura,
        aoSalvarParametros: function () { setVersaoParametros(function (v) { return v + 1; }); } }),
      estado.ativo
        ? h(Analise, { key: p.empresa, empresa: p.empresa, token: p.token, api: p.api, fmt: p.fmt, nivel: nivel, versaoParametros: versaoParametros, buscaLigada: Boolean(estado.buscaLigada), aoAtualizar: function () { setReleitura(function (v) { return v + 1; }); } })
        : h(K.EmptyState, null, p.ehAdm ? 'A MIA está desligada nesta empresa. Ligue em Configuração, em "MIA, análise de conversas".' : 'A MIA não está liberada para esta empresa.'));
  }

  // Caixinha "MIA" em Configuração > Recursos desta empresa (só ADM), no mesmo formato de Reservas e Base de conhecimento.
  // Props: empresa, token, api, aoMudar(ativo).
  function Interruptor(p) {
    var se = useState(null), estado = se[0], setEstado = se[1];
    var sm = useState(''), msg = sm[0], setMsg = sm[1];
    useEffect(function () {
      var vivo = true;
      setEstado(null); setMsg('');
      p.api(p.token, 'GET', caminho(p.empresa, 'estado')).then(function (r) { if (vivo) setEstado(r); }).catch(function () { if (vivo) setEstado({ ativo: false, retencaoDias: 180 }); });
      return function () { vivo = false; };
    }, [p.empresa, p.token]);
    function mudar(ativo) {
      setMsg('Salvando…');
      p.api(p.token, 'PUT', caminho(p.empresa, 'acesso'), { ativo: ativo, retencaoDias: Number(estado.retencaoDias) || 180 })
        .then(function (r) { setEstado(r); setMsg(ativo ? 'MIA ligada para esta empresa.' : 'MIA desligada. Os dados ficam guardados até vencerem.'); if (p.aoMudar) p.aoMudar(Boolean(r.ativo)); })
        .catch(function (e) { setMsg(e.message); });
    }
    return h('div', { className: 'k1-stack' },
      h('label', { className: 'k1-row', style: { alignItems: 'flex-start', gap: 10, flexWrap: 'nowrap' } },
        h('input', { type: 'checkbox', checked: Boolean(estado && estado.ativo), disabled: !estado, style: { marginTop: 4 }, onChange: function (e) { mudar(e.target.checked); } }),
        h('span', null, h('b', null, 'MIA, análise de conversas'), h('br'), h('span', { style: { color: 'var(--ink-muted)', fontSize: 13 } }, 'Dashboards, palavras mais faladas, funil e motivos de desistência e reclamação, com ações de melhoria. Ligada, aparece a aba MIA, onde ficam os ajustes.'))),
      msg && h('div', { className: /ligada|desligada|Salvando/i.test(msg) ? 'rotulo' : 'erro', role: 'status' }, msg));
  }

  // Linhas legíveis dos eventos da MIA no Histórico (só exibição; o evento gravado não muda). null = evento sem texto próprio.
  function mudancas(e) {
    var antes = e.antes || {}, depois = e.depois || {}, linhas = [];
    function aspas(t) { return '“' + t + '”'; }
    function ligada(v) { return v ? 'ligada' : 'desligada'; }
    function comparar(rotulo, a, d) { if (a !== d) linhas.push(rotulo + ': ' + a + ' → ' + d); }
    if (e.acao === 'mia_vigia_alterado') {
      var horario = function (v) { return v.inicio ? v.inicio + ' às ' + v.fim + (v.fim < v.inicio ? ' do dia seguinte' : '') : 'não informado'; };
      var dias = function (v) { var ds = v.dias || []; return ds.length === 7 ? 'todos os dias' : ds.map(function (n) { return DIAS_SEMANA[n - 1]; }).join(', ') || 'não informado'; };
      var intervalo = function (v) { return v.intervaloMin ? v.intervaloMin + ' minutos' : 'não informado'; };
      comparar('Leitura automática', ligada(antes.ativo), ligada(depois.ativo));
      comparar('Horário', horario(antes), horario(depois));
      comparar('Dias', dias(antes), dias(depois));
      comparar('Ler a cada', intervalo(antes), intervalo(depois));
      return linhas;
    }
    if (e.acao === 'mia_ligada' || e.acao === 'mia_desligada') { // o ADM também grava aqui ao mudar só o prazo
      comparar('MIA', ligada(antes.ativo), ligada(depois.ativo));
      comparar('Guardar conversas por', antes.retencaoDias + ' dias', depois.retencaoDias + ' dias');
      return linhas.length ? linhas : ['Salvo sem mudança.'];
    }
    if (e.acao !== 'mia_parametros_alterados') return null;
    var velhas = antes.parametros || [], novas = depois.parametros || [];
    var achar = function (lista, id) { return lista.filter(function (q) { return q.id === id; })[0]; };
    var tipo = function (q) { return TIPOS_RESPOSTA[q.tipo] || q.tipo; };
    var opcoes = function (q) { return (q.opcoes || []).join(', ') || 'nenhuma'; };
    var completa = function (q) { return aspas(q.nome) + ' · ' + q.pergunta + ' · ' + tipo(q) + (q.tipo === 'opcoes' ? ': ' + opcoes(q) : '') + (q.ativo ? '' : ' · desligada'); };
    novas.forEach(function (q) { if (!achar(velhas, q.id)) linhas.push('Incluída: ' + completa(q)); });
    velhas.forEach(function (q) { if (!achar(novas, q.id)) linhas.push('Removida: ' + completa(q)); });
    novas.forEach(function (q) {
      var v = achar(velhas, q.id);
      if (!v) return;
      var rotulo = 'Mudada ' + aspas(q.nome) + ', ';
      comparar(rotulo + 'nome', aspas(v.nome), aspas(q.nome));
      comparar(rotulo + 'pergunta', aspas(v.pergunta), aspas(q.pergunta));
      comparar(rotulo + 'resposta', tipo(v), tipo(q));
      comparar(rotulo + 'opções', opcoes(v), opcoes(q));
      comparar(rotulo + 'situação', ligada(v.ativo), ligada(q.ativo));
    });
    // Ordem: só entre as perguntas que já existiam e continuam; incluir ou remover não conta como mudança de ordem.
    var ficaram = velhas.filter(function (q) { return achar(novas, q.id); }), agora = novas.filter(function (q) { return achar(velhas, q.id); });
    if (ficaram.some(function (q, i) { return q.id !== agora[i].id; })) linhas.push('Nova ordem: ' + novas.map(function (q) { return q.nome; }).join(', '));
    return linhas;
  }

  window.ChatFlowMia = { Tela: Tela, Interruptor: Interruptor, mudancas: mudancas };
})();
