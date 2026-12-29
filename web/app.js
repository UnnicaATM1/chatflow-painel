'use strict';

(function () {
  // Endereço da API vindo de config.js (sem barra no fim). Vazio = mesma origem do painel.
  var BASE = String((window.CHATFLOW_CONFIG && window.CHATFLOW_CONFIG.apiBase) || '').replace(/\/$/, '');
  var R = window.React, h = R.createElement, K = window.ChatFlow;
  var useState = R.useState, useEffect = R.useEffect, useCallback = R.useCallback, useRef = R.useRef;

  // Fila de gravações: opções marcam na hora do clique e são salvas em segundo plano, uma de cada vez e na ordem
  // dos cliques (para um envio mais lento não sobrescrever o mais novo). `ultimo` indica que não resta envio pendente.
  function useFila() {
    var ref = useRef(null);
    if (!ref.current) {
      var fim = Promise.resolve(), n = 0;
      ref.current = {
        pendentes: function () { return n; },
        enviar: function (tarefa) {
          n++;
          var atual = fim.then(tarefa);
          fim = atual.then(function () {}, function () {});
          return atual.then(function () { n--; return { ultimo: n === 0 }; }, function (e) { n--; e.ultimo = n === 0; throw e; });
        },
      };
    }
    return ref.current;
  }

  function dois(n) { return String(n).padStart(2, '0'); }
  function dataLocal(d) { return d.getFullYear() + '-' + dois(d.getMonth() + 1) + '-' + dois(d.getDate()); }
  function hoje() { return dataLocal(new Date()); }

  // Datas de reserva são dias civis. UTC evita deslocamentos de dia e mudanças de horário de verão.
  function diaUTC(data, salto) {
    var partes = data.split('-').map(Number);
    var d = new Date(Date.UTC(partes[0], partes[1] - 1, partes[2]));
    if (partes[0] < 100) d.setUTCFullYear(partes[0]);
    if (salto) d.setUTCDate(d.getUTCDate() + salto);
    return d;
  }
  function deslocarDia(data, salto) {
    var d = diaUTC(data || hoje(), salto);
    return d.getUTCFullYear() > 0 && d.getUTCFullYear() <= 9999 ? d.toISOString().slice(0, 10) : data;
  }

  var DIAS = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
  function criarFormatador(formatos) {
    function data(valor, completo) {
      if (!valor) return '';
      var partes = valor.split('-'), ano = partes[0], mes = partes[1], dia = partes[2];
      var semana = DIAS[diaUTC(valor).getUTCDay()];
      var texto = formatos.data === 'aaaa-mm-dd' ? valor : formatos.data === 'mm/dd/aaaa' ? mes + '/' + dia + '/' + ano : dia + '/' + mes + '/' + ano;
      return (completo ? semana : semana.slice(0, 3)) + ', ' + texto;
    }
    function hora(valor) {
      if (!valor || formatos.hora === '24h') return valor || '';
      var h = Number(valor.slice(0, 2));
      return (h % 12 || 12) + valor.slice(2) + (h < 12 ? ' AM' : ' PM');
    }
    function instante(iso) {
      var d = new Date(iso);
      if (!iso || isNaN(d.getTime())) return 'sem registro';
      return data(dataLocal(d)) + ', ' + hora(dois(d.getHours()) + ':' + dois(d.getMinutes()) + ':' + dois(d.getSeconds()));
    }
    // criadaEm da reserva já traz o horário do negócio com seu deslocamento.
    function marcacao(iso) {
      if (!iso) return 'sem registro';
      return 'marcada em ' + data(iso.slice(0, 10)) + ', ' + hora(iso.slice(11, 16));
    }
    return { data: data, hora: hora, instante: instante, marcacao: marcacao };
  }
  var PADRAO = { data: 'dd/mm/aaaa', hora: '24h' };
  var Formato = R.createContext(criarFormatador(PADRAO));

  // Mantém as preferências ao trocar de aba e reinicia ao mudar de empresa.
  function FormatosEmpresa(p) {
    var sf = useState(null), formatos = sf[0], setFormatos = sf[1];
    var se = useState(''), erro = se[0], setErro = se[1];
    var sr = useState(0), tentativa = sr[0], tentar = sr[1];
    var ss = useState(false), salvando = ss[0], setSalvando = ss[1];
    var rota = '/empresas/' + encodeURIComponent(p.empresa) + '/formatos';
    useEffect(function () {
      var ativo = true;
      setErro('');
      api(p.token, 'GET', rota).then(function (r) {
        if (ativo) setFormatos({ data: r && r.data || PADRAO.data, hora: r && r.hora || PADRAO.hora });
      }).catch(function (e) { if (ativo) setErro(e.message || 'Não foi possível carregar os formatos.'); });
      return function () { ativo = false; };
    }, [p.token, rota, tentativa]);
    function salvar(valores) {
      setSalvando(true);
      return api(p.token, 'PUT', rota, valores).then(setFormatos).finally(function () { setSalvando(false); });
    }
    var fmt = criarFormatador(formatos || PADRAO);
    fmt.config = { formatos: formatos, erro: erro, repetir: function () { tentar(tentativa + 1); }, salvar: salvar, salvando: salvando };
    return h(Formato.Provider, { value: fmt }, p.children);
  }

  function lerToken() { try { return sessionStorage.getItem('k1token') || ''; } catch (e) { return ''; } }
  function lerOperador() { try { return sessionStorage.getItem('k1operador') || ''; } catch (e) { return ''; } }
  function gravarOperador(n) { try { if (n) sessionStorage.setItem('k1operador', n); else sessionStorage.removeItem('k1operador'); } catch (e) { /* ignora */ } }
  function gravarToken(t) { try { if (t) sessionStorage.setItem('k1token', t); else sessionStorage.removeItem('k1token'); } catch (e) { /* ignora */ } }

  function api(token, metodo, caminho, corpo) {
    return fetch(BASE + caminho, {
      method: metodo,
      headers: Object.assign({ Authorization: 'Bearer ' + token }, lerOperador() ? { 'X-Operador': encodeURIComponent(lerOperador()) } : {}, corpo ? { 'Content-Type': 'application/json' } : {}),
      body: corpo ? JSON.stringify(corpo) : undefined,
    }).then(function (r) {
      return r.json().then(function (j) {
        if (!r.ok) { var e = new Error(j.erro || 'Erro ' + r.status); e.status = r.status; e.dados = j; throw e; }
        return j;
      });
    });
  }

  // Login individual: e-mail e senha viram um token de sessão (s1_…). A chave de acesso (do servidor) fica como emergência.
  function loginUsuario(email, senha) {
    return fetch(BASE + '/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: email, senha: senha }) })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) { var e = new Error(j.erro || 'Erro ' + r.status); e.status = r.status; throw e; } return j; }); });
  }

  // Acesso pelo iFrame do NicoChat: /app/?workspace_id=...&user_email=...&token=... (nomes exatos). Os parâmetros são lidos uma vez
  // e o e-mail e o token saem da barra de endereço (history.replaceState); o e-mail fica só na memória da página.
  var PARAMS_ACESSO = (function () {
    try {
      var u = new URL(location.href), ws = u.searchParams.get('workspace_id'), em = u.searchParams.get('user_email'), tk = u.searchParams.get('token');
      if (!ws || !em) return null;
      u.searchParams.delete('user_email'); u.searchParams.delete('token');
      history.replaceState(null, '', u.pathname + (u.searchParams.toString() ? '?' + u.searchParams.toString() : '') + u.hash);
      return { workspace: ws, email: em, token: tk || '' };
    } catch (e) { return null; }
  })();

  function chamarAcesso(rota, corpo) {
    return fetch(BASE + '/api/acesso/' + rota, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-ChatFlow-Acesso': '1' }, body: JSON.stringify(corpo) })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) { var e = new Error(j.erro || 'Erro ' + r.status); e.status = r.status; throw e; } return j; }); });
  }

  function AcessoNico(p) {
    var P = PARAMS_ACESSO;
    var sc = useState(null), ctxAcesso = sc[0], setCtxAcesso = sc[1];
    var sn = useState(''), nome = sn[0], setNome = sn[1];
    var ss = useState(''), senha = ss[0], setSenha = ss[1];
    var sk = useState(P.token), codigo = sk[0], setCodigo = sk[1];
    var sm = useState(P.token ? 'definir' : 'entrar'), modo = sm[0], setModo = sm[1]; // entrar | definir
    var se = useState(''), erro = se[0], setErro = se[1];
    var si = useState(''), info = si[0], setInfo = si[1];
    var sb = useState(false), ocupado = sb[0], setOcupado = sb[1];
    var corpoBase = { workspace_id: P.workspace, email: P.email };
    // No ambiente de teste o nome não é perguntado: vale o do cadastro.
    var nomeFinal = p.teste ? (ctxAcesso && ctxAcesso.nome) || P.email.split('@')[0].slice(0, 80) : nome.trim();
    function carregar() {
      chamarAcesso('contexto', corpoBase).then(function (c) { setCtxAcesso(c); setNome(c.nome || ''); if (c.estado === 'convidado') setModo('definir'); else if (c.estado === 'ativo' && !P.token) setModo('entrar'); })
        .catch(function () { setCtxAcesso({ estado: 'sem_acesso', nome: null }); });
    }
    useEffect(carregar, []);
    function depoisDeEntrar(r) {
      gravarToken(r.token);
      api(r.token, 'GET', '/empresas').then(function (empresas) { p.onEntrar(r.token, empresas); });
    }
    function entrar(ev) {
      ev.preventDefault(); setErro(''); setOcupado(true);
      chamarAcesso('entrar', Object.assign({ senha: senha }, corpoBase)).then(function (r) {
        var trocou = !p.teste && nome.trim() && nome.trim() !== (ctxAcesso.nome || '');
        return (trocou ? api(r.token, 'PATCH', '/api/acesso/nome', { nome: nome.trim() }) : Promise.resolve()).catch(function () {}).then(function () { depoisDeEntrar(r); });
      }).catch(function (e) { setErro(e.status === 401 ? 'E-mail ou senha inválidos.' : e.status === 429 ? 'Muitas tentativas. Aguarde alguns minutos.' : e.message); setOcupado(false); });
    }
    function definir(ev) {
      ev.preventDefault(); setErro(''); setOcupado(true);
      chamarAcesso('definir-senha', Object.assign({ token: codigo.trim(), senha: senha, nome: nomeFinal }, corpoBase))
        .then(function () { return chamarAcesso('entrar', Object.assign({ senha: senha }, corpoBase)); })
        .then(depoisDeEntrar)
        .catch(function (e) { setErro(e.message); setOcupado(false); });
    }
    function esqueci() {
      setErro(''); setInfo('');
      chamarAcesso('esqueci', corpoBase).then(function () { setInfo('Pedido recebido. Este painel ainda não envia e-mail: peça o código de acesso ao administrador do workspace e cole abaixo.'); setModo('definir'); })
        .catch(function (e) { setErro(e.message); });
    }
    if (!ctxAcesso) return h('div', { className: 'pagina' }, h(K.EmptyState, null, 'Carregando…'));
    if (ctxAcesso.estado === 'sem_acesso') {
      return h('div', { className: 'pagina', style: { maxWidth: 420, marginTop: 64 } }, h('div', { className: 'painel k1-stack' },
        h('h1', null, 'Sem acesso'), h('div', null, 'Este e-mail não tem acesso a este workspace. Peça ao gestor para cadastrar você.')));
    }
    var definindo = modo === 'definir';
    return h('div', { className: 'pagina', style: { maxWidth: 420, marginTop: 64 } },
      h('div', { className: 'painel' },
        h('form', { className: 'k1-stack', onSubmit: definindo ? definir : entrar },
          h('h1', null, definindo ? 'Criar sua senha' : 'Entrar no ChatFlow Painel'),
          h('label', { className: 'campo' }, h('span', { className: 'rotulo' }, 'E-mail'),
            h('input', { type: 'email', value: P.email, readOnly: true, 'aria-readonly': 'true', style: { background: 'var(--surface-sunken)' } })),
          !p.teste && h('label', { className: 'campo' }, h('span', { className: 'rotulo' }, 'Como quer ser chamado (aparece no histórico)'),
            h('input', { type: 'text', value: nome, maxLength: 80, autoComplete: 'name', onChange: function (e) { setNome(e.target.value); } })),
          definindo && h('label', { className: 'campo' }, h('span', { className: 'rotulo' }, 'Código do convite'),
            h('input', { type: 'text', value: codigo, autoComplete: 'off', onChange: function (e) { setCodigo(e.target.value); } })),
          h('label', { className: 'campo' }, h('span', { className: 'rotulo' }, definindo ? 'Nova senha (mínimo 10 caracteres)' : 'Senha'),
            h('input', { type: 'password', value: senha, autoComplete: definindo ? 'new-password' : 'current-password', onChange: function (e) { setSenha(e.target.value); } })),
          definindo && h('div', { className: 'rotulo' }, 'O código de redefinição de senha vale 1 hora e o de um convite novo vale 72 horas.'),
          info && h('div', { className: 'rotulo', role: 'status' }, info),
          erro && h('div', { className: 'erro', role: 'alert' }, erro),
          h(K.Button, { type: 'submit', disabled: ocupado || !senha || (definindo && (!codigo.trim() || !nomeFinal)) }, definindo ? 'Criar senha e entrar' : 'Entrar'),
          h(K.Button, { variant: 'ghost', type: 'button', onClick: definindo ? function () { setModo('entrar'); setErro(''); setInfo(''); } : esqueci }, definindo ? 'Já tenho senha' : 'Esqueci minha senha'))));
  }

  function Login(p) {
    var sm = useState('usuario'), modo = sm[0], setModo = sm[1];
    var st = useState(''), valor = st[0], setValor = st[1];
    var sn = useState(lerOperador()), nome = sn[0], setNome = sn[1];
    var sq = useState(''), email = sq[0], setEmail = sq[1];
    var se = useState(''), erro = se[0], setErro = se[1];
    function entrarUsuario(ev) {
      ev.preventDefault(); setErro('');
      gravarOperador('');
      loginUsuario(email, valor).then(function (r) {
        return api(r.token, 'GET', '/empresas').then(function (empresas) { gravarToken(r.token); p.onEntrar(r.token, empresas); });
      }).catch(function (e) { setErro(e.status === 401 ? 'E-mail ou senha inválidos.' : e.status === 429 ? 'Muitas tentativas. Aguarde um minuto.' : e.message); });
    }
    function entrarChave(ev) {
      ev.preventDefault(); setErro('');
      gravarOperador(nome.trim());
      api(valor, 'GET', '/empresas').then(function (empresas) { gravarToken(valor); p.onEntrar(valor, empresas); })
        .catch(function (e) { setErro(e.status === 401 ? 'Chave inválida.' : e.status === 403 ? 'Esta chave não acessa o painel.' : e.message); });
    }
    var usuario = modo === 'usuario';
    return h('div', { className: 'pagina', style: { maxWidth: 420, marginTop: 64 } },
      h('div', { className: 'painel' },
        h('form', { className: 'k1-stack', onSubmit: usuario ? entrarUsuario : entrarChave },
          h('h1', null, 'Entrar no ChatFlow Painel'),
          usuario
            ? h('label', { className: 'campo' }, h('span', { className: 'rotulo' }, 'E-mail'),
              h('input', { type: 'email', value: email, autoComplete: 'username', onChange: function (e) { setEmail(e.target.value); } }))
            : h('label', { className: 'campo' }, h('span', { className: 'rotulo' }, 'Seu nome (aparece no histórico)'),
              h('input', { type: 'text', value: nome, maxLength: 60, autoComplete: 'off', onChange: function (e) { setNome(e.target.value); } })),
          h('label', { className: 'campo' }, h('span', { className: 'rotulo' }, usuario ? 'Senha' : 'Chave de acesso'),
            h('input', { type: 'password', value: valor, autoComplete: usuario ? 'current-password' : 'off', onChange: function (e) { setValor(e.target.value); } })),
          erro && h('div', { className: 'erro', role: 'alert' }, erro),
          h(K.Button, { type: 'submit', disabled: !valor || (usuario && !email) }, 'Entrar'),
          h(K.Button, { variant: 'ghost', type: 'button', onClick: function () { setModo(usuario ? 'chave' : 'usuario'); setErro(''); setValor(''); } },
            usuario ? 'Entrar com chave de acesso' : 'Entrar com e-mail e senha'))));
  }

  // Tema claro ou escuro (fundo azul escuro do design system). A escolha fica neste navegador.
  function lerTema() { try { return localStorage.getItem('chatflow-tema') === 'dark' ? 'dark' : 'light'; } catch (e) { return 'light'; } }
  // Ícone de tema no canto superior direito da barra: lua no tema claro (vai para o escuro) e sol no escuro.
  function BotaoTema() {
    var st = useState(lerTema()), tema = st[0], setTema = st[1];
    function alternar() {
      var novo = tema === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', novo);
      try { localStorage.setItem('chatflow-tema', novo); } catch (e) { /* sem armazenamento: vale só nesta sessão */ }
      setTema(novo);
    }
    var rotulo = tema === 'dark' ? 'Mudar para o tema claro' : 'Mudar para o tema escuro';
    var traco = { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' };
    return h('button', { type: 'button', className: 'btn-tema', 'aria-label': rotulo, title: rotulo, 'aria-pressed': String(tema === 'dark'), onClick: alternar },
      tema === 'dark'
        ? h('svg', Object.assign({ width: 18, height: 18, viewBox: '0 0 24 24', 'aria-hidden': 'true' }, traco), h('circle', { cx: 12, cy: 12, r: 4 }),
          h('path', { d: 'M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41' }))
        : h('svg', Object.assign({ width: 18, height: 18, viewBox: '0 0 24 24', 'aria-hidden': 'true' }, traco), h('path', { d: 'M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z' })));
  }
  function TopoComTema(p) { return h('div', { className: 'topo-tema' }, h(K.TopBar, p), h(BotaoTema)); }

  function chaveNova() { return (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : String(Date.now()) + Math.random(); }

  function NovaReserva(p) {
    var sd = useState(hoje()), data = sd[0], setData = sd[1];
    var sh = useState('20:00'), hora = sh[0], setHora = sh[1];
    var sp = useState('2'), pessoas = sp[0], setPessoas = sp[1];
    var sv = useState(null), disp = sv[0], setDisp = sv[1];
    var sm = useState(''), msg = sm[0], setMsg = sm[1];
    var sn = useState(''), nomeCli = sn[0], setNomeCli = sn[1];
    var sc2 = useState(''), contatoCli = sc2[0], setContatoCli = sc2[1];
    var so = useState(''), obsCli = so[0], setObsCli = so[1];
    function consultar() {
      setMsg(''); setDisp(null);
      api(p.token, 'GET', '/empresas/' + encodeURIComponent(p.empresa) + '/disponibilidade?data=' + data + '&horario=' + hora + '&pessoas=' + Number(pessoas))
        .then(setDisp).catch(function (e) { setMsg(e.message); });
    }
    function reservar(mesaId) {
      api(p.token, 'POST', '/empresas/' + encodeURIComponent(p.empresa) + '/reservas', { data: data, horario: hora, pessoas: Number(pessoas), mesaId: mesaId, chave: chaveNova(), nomeCliente: nomeCli.trim() || undefined, contato: contatoCli.trim() || undefined, observacao: obsCli.trim() || undefined })
        .then(function (r) {
          if (r.status === 'confirmada') { setMsg('Reserva confirmada na mesa ' + r.mesa + '.'); setDisp(null); setObsCli(''); setNomeCli(''); setContatoCli(''); p.aoReservar(data); }
          else { setMsg('Mesa já reservada. Disponibilidade atualizada.'); setDisp({ ambientes: r.disponibilidade }); }
        }).catch(function (e) { setMsg(e.message); });
    }
    var total = disp ? disp.ambientes.reduce(function (n, a) { return n + a.mesas.length; }, 0) : 0;
    return h('div', { className: 'k1-stack', style: { borderBottom: '1px solid var(--border)', paddingBottom: 16 } },
      h('div', { className: 'rotulo' }, '+ Nova reserva'),
      h('div', { className: 'k1-row' },
        h('input', { type: 'date', value: data, 'aria-label': 'Data da reserva', onChange: function (e) { setData(e.target.value); setDisp(null); } }),
        h('input', { type: 'time', value: hora, 'aria-label': 'Horário da reserva', onChange: function (e) { setHora(e.target.value); setDisp(null); } }),
        h('input', { type: 'number', min: 1, value: pessoas, style: { width: 80 }, 'aria-label': 'Pessoas', onChange: function (e) { setPessoas(e.target.value); setDisp(null); } }),
        h(K.Button, { onClick: consultar }, 'Ver disponibilidade')),
      h('div', { className: 'k1-row' },
        h('input', { type: 'text', value: nomeCli, maxLength: 80, placeholder: 'Nome do cliente (opcional)', 'aria-label': 'Nome do cliente', style: { minWidth: 220 }, onChange: function (e) { setNomeCli(e.target.value); } }),
        h('input', { type: 'text', value: contatoCli, maxLength: 40, placeholder: 'Telefone ou e-mail (opcional)', 'aria-label': 'Contato do cliente', style: { minWidth: 220 }, onChange: function (e) { setContatoCli(e.target.value); } }),
        h('input', { type: 'text', value: obsCli, maxLength: 300, placeholder: 'Observação (opcional): aniversário, criança, acessibilidade…', 'aria-label': 'Observação da reserva', style: { flex: '1 1 320px', minWidth: 0 }, onChange: function (e) { setObsCli(e.target.value); } })),
      msg && h('div', { role: 'status', className: /confirmada/.test(msg) ? 'rotulo' : 'erro' }, msg),
      disp && total === 0 && h(K.EmptyState, null, 'Sem mesa livre neste horário para ' + pessoas + ' pessoas.'),
      disp && total > 0 && disp.ambientes.map(function (a) {
        return h('div', { key: a.ambiente }, h('div', { className: 'rotulo', style: { marginBottom: 8 } }, a.ambiente),
          a.mesas.length === 0 ? h('div', { className: 'rotulo' }, 'Sem mesas livres') :
            h('div', { className: 'mesas' }, a.mesas.map(function (m) {
              return h('button', { key: m.id, type: 'button', className: 'mesa', 'data-situacao': 'livre', onClick: function () { reservar(m.id); } }, h('b', null, m.id), m.capacidade + ' lugares · reservar', m.descricao && h('span', { className: 'mesa-local' }, m.descricao));
            })));
      }));
  }

  function LinhaReserva(p) {
    var fmt = R.useContext(Formato);
    var r = p.r, base = '/empresas/' + encodeURIComponent(p.empresa) + '/reservas/' + r.id;
    var sa = useState(false), aberto = sa[0], setAberto = sa[1];
    var sf = useState({ data: r.data, horario: r.horario, pessoas: String(r.pessoas), mesaId: r.mesaId }), f = sf[0], setF = sf[1];
    var sd = useState(null), disp = sd[0], setDisp = sd[1];
    var sm = useState(''), msg = sm[0], setMsg = sm[1];
    var so = useState(r.observacao || ''), obs = so[0], setObs = so[1];
    var ativa = r.status === 'confirmada';
    var sx = useState(false), confExcluir = sx[0], setConfExcluir = sx[1];
    var scc = useState(false), confCancelar = scc[0], setConfCancelar = scc[1]; // 1º clique em Cancelar só pede confirmação, no próprio botão
    function excluirDefinitivo() {
      api(p.token, 'DELETE', base + '?definitivo=1').then(function () { p.recarregar(); })
        .catch(function (e) { setConfExcluir(false); setMsg(e.status === 409 ? 'Esta reserva está ativa. Cancele antes de excluir em definitivo.' : e.message); });
    }
    function enviar(metodo, corpo) {
      api(p.token, metodo, base, corpo).then(function () { setMsg(''); setAberto(false); p.recarregar(); })
        .catch(function (e) {
          setMsg(e.status === 409 ? 'Mesa ou horário indisponível para essa mudança.' : e.message);
          if (e.status === 409 && corpo) {
            api(p.token, 'GET', '/empresas/' + encodeURIComponent(p.empresa) + '/disponibilidade?data=' + (corpo.data || r.data) + '&horario=' + (corpo.horario || r.horario) + '&pessoas=' + (corpo.pessoas || r.pessoas) + '&ignorar=' + r.id).then(setDisp).catch(function () {});
          }
        });
    }
    function consultar(novo) {
      var x = Object.assign({}, f, novo); setF(x); setDisp(null);
      if (Number(x.pessoas) >= 1 && x.data && x.horario) {
        api(p.token, 'GET', '/empresas/' + encodeURIComponent(p.empresa) + '/disponibilidade?data=' + x.data + '&horario=' + x.horario + '&pessoas=' + Number(x.pessoas) + '&ignorar=' + r.id).then(setDisp).catch(function () {});
      }
    }
    return h(R.Fragment, null,
      h('tr', { style: ativa ? null : { opacity: 0.55 } },
        h('td', { className: 'mono' }, fmt.hora(r.horario)),
        h('td', { className: 'mono' }, h('span', { className: 'k1-row', style: { gap: 4, flexWrap: 'nowrap' } },
          ativa && h(K.Button, { variant: 'secondary', 'aria-label': 'Retirar uma pessoa', disabled: r.pessoas <= 1, onClick: function () { enviar('PATCH', { pessoas: r.pessoas - 1 }); } }, '−'),
          r.pessoas,
          ativa && h(K.Button, { variant: 'secondary', 'aria-label': 'Adicionar uma pessoa', onClick: function () { enviar('PATCH', { pessoas: r.pessoas + 1 }); } }, '+'))),
        h('td', null, r.ambiente), h('td', { className: 'mono' }, r.mesaId),
        h('td', null, r.nomeCliente ? h('span', null, r.nomeCliente, r.contato && h('span', { className: 'rotulo', style: { display: 'block' } }, r.contato)) : h('span', { style: { color: 'var(--ink-muted)' } }, '—'),
          r.observacao && h('span', { className: 'reserva-obs' }, 'Obs.: ' + r.observacao),
          h('span', { className: 'reserva-obs' }, fmt.marcacao(r.criadaEm))),
        h('td', null, h('span', { className: 'k1-pill k1-pill-' + (ativa ? 'concluida' : 'pendente') }, ativa ? 'Confirmada' : 'Cancelada')),
        h('td', null, h('span', { className: 'k1-row', style: { gap: 4 } },
          ativa && h(K.Button, { variant: 'secondary', onClick: function () { setAberto(!aberto); if (!aberto) consultar({}); } }, 'Editar'),
          ativa && !confCancelar && h(K.Button, { variant: 'danger', onClick: function () { setConfCancelar(true); } }, 'Cancelar'),
          ativa && confCancelar && h(K.Button, { variant: 'danger', onClick: function () { enviar('DELETE'); } }, 'Confirmar cancelamento'),
          ativa && confCancelar && h(K.Button, { variant: 'ghost', onClick: function () { setConfCancelar(false); } }, 'Voltar'),
          !ativa && !confExcluir && h(K.Button, { variant: 'primary', onClick: function () { enviar('PATCH', { status: 'confirmada' }); } }, 'Reativar'),
          !ativa && !confExcluir && h(K.Button, { variant: 'danger', onClick: function () { setMsg(''); setConfExcluir(true); } }, 'Excluir')))),
      confExcluir && h('tr', null, h('td', { colSpan: 7 }, h('div', { className: 'k1-row', role: 'alert' },
        h('span', null, 'Excluir em definitivo a reserva #' + r.id + '? Não dá para desfazer. Fica um registro no histórico.'),
        h(K.Button, { variant: 'danger', onClick: excluirDefinitivo }, 'Confirmar exclusão'),
        h(K.Button, { variant: 'ghost', onClick: function () { setConfExcluir(false); } }, 'Cancelar')))),
      (msg && !aberto) && h('tr', null, h('td', { colSpan: 7, className: 'erro', role: 'alert' }, msg)),
      aberto && h('tr', null, h('td', { colSpan: 7 }, h('div', { className: 'k1-stack', style: { padding: '8px 0' } },
        h('div', { className: 'k1-row' },
          h('input', { type: 'date', value: f.data, 'aria-label': 'Nova data', onChange: function (e) { consultar({ data: e.target.value }); } }),
          h('input', { type: 'time', value: f.horario, 'aria-label': 'Novo horário', onChange: function (e) { consultar({ horario: e.target.value }); } }),
          h('input', { type: 'number', min: 1, value: f.pessoas, style: { width: 80 }, 'aria-label': 'Pessoas', onChange: function (e) { consultar({ pessoas: e.target.value }); } })),
        disp && disp.ambientes.map(function (a) {
          return h('div', { key: a.ambiente }, h('div', { className: 'rotulo', style: { marginBottom: 6 } }, a.ambiente),
            a.mesas.length === 0 ? h('div', { className: 'rotulo' }, 'Sem mesas livres') : h('div', { className: 'mesas' }, a.mesas.map(function (m) {
              return h('button', { key: m.id, type: 'button', className: 'mesa', 'data-situacao': 'livre', 'aria-pressed': String(f.mesaId === m.id), onClick: function () { setF(Object.assign({}, f, { mesaId: m.id })); } }, h('b', null, m.id), m.capacidade + ' lugares', m.descricao && h('span', { className: 'mesa-local' }, m.descricao));
            })));
        }),
        h('input', { type: 'text', value: obs, maxLength: 300, placeholder: 'Observação da reserva', 'aria-label': 'Observação da reserva #' + r.id, style: { width: '100%', boxSizing: 'border-box' }, onChange: function (e) { setObs(e.target.value); } }),
        msg && h('div', { className: 'erro', role: 'alert' }, msg),
        h('div', { className: 'k1-row' },
          h(K.Button, { onClick: function () { enviar('PATCH', { data: f.data, horario: f.horario, pessoas: Number(f.pessoas), mesaId: f.mesaId, observacao: obs }); } }, 'Salvar alterações'),
          h(K.Button, { variant: 'ghost', onClick: function () { setAberto(false); setMsg(''); } }, 'Fechar'))))));
  }

  function Reservas(p) {
    var fmt = R.useContext(Formato);
    var sd = useState(hoje()), data = sd[0], setData = sd[1];
    var sl = useState(null), lista = sl[0], setLista = sl[1];
    var se = useState(''), erro = se[0], setErro = se[1];
    var sr = useState(0), recarga = sr[0], setRecarga = sr[1];
    useEffect(function () {
      api(p.token, 'GET', '/empresas/' + encodeURIComponent(p.empresa) + '/reservas?data=' + data).then(setLista).catch(function (e) { setErro(e.message); });
    }, [p.empresa, data, p.token, recarga]);
    return h('section', { className: 'painel k1-stack' },
      h(NovaReserva, { token: p.token, empresa: p.empresa, aoReservar: function (d) { setData(d); setRecarga(recarga + 1); } }),
      h('div', { className: 'k1-row' }, h('h2', null, 'Reservas'), h('input', { type: 'date', value: data, 'aria-label': 'Data', onChange: function (e) { setData(e.target.value); } }), h('span', null, fmt.data(data))),
      erro && h('div', { className: 'erro', role: 'alert' }, erro),
      lista && lista.length === 0 && h(K.EmptyState, null, 'Nenhuma reserva em ' + fmt.data(data) + '. Elas chegam pelo chat do agente.'),
      lista && lista.length > 0 && h('table', null,
        h('thead', null, h('tr', null, ['Horário', 'Pessoas', 'Ambiente', 'Mesa', 'Cliente', 'Situação', 'Ações'].map(function (c) { return h('th', { key: c }, c); }))),
        h('tbody', null, lista.slice().sort(function (a, b) { return a.horario < b.horario ? -1 : 1; }).map(function (r) {
          return h(LinhaReserva, { key: r.id + r.horario + r.pessoas + r.mesaId + r.status + (r.observacao || ''), r: r, token: p.token, empresa: p.empresa, recarregar: function () { setRecarga(recarga + 1); } });
        }))));
  }

  // Cancelar e alterar a reserva da mesa selecionada, direto no mapa.
  function AcoesReserva(p) {
    var fmt = R.useContext(Formato);
    var r = p.reserva, base = '/empresas/' + encodeURIComponent(p.empresa) + '/reservas/' + r.id;
    var sa = useState(false), editando = sa[0], setEditando = sa[1];
    var sc = useState(false), confCancelar = sc[0], setConfCancelar = sc[1];
    var sf = useState({ data: r.data, horario: r.horario, pessoas: String(r.pessoas), observacao: r.observacao || '' }), f = sf[0], setF = sf[1];
    var sm = useState(''), msg = sm[0], setMsg = sm[1];
    function enviar(metodo, corpo) {
      api(p.token, metodo, base, corpo).then(function () { setMsg(''); setEditando(false); setConfCancelar(false); p.aoMudar(corpo && corpo.data ? corpo.data : null, corpo && corpo.horario ? corpo.horario : null); })
        .catch(function (e) { setMsg(e.status === 409 ? 'A mesa não está livre nessa data e horário, ou não comporta essas pessoas. Escolha outro horário ou mude de mesa na aba Workspace.' : e.message); });
    }
    return h('div', { className: 'k1-stack' },
      h('div', { className: 'k1-row' },
        !editando && h(K.Button, { variant: 'secondary', onClick: function () { setEditando(true); setMsg(''); } }, 'Alterar reserva'),
        !confCancelar && !editando && h(K.Button, { variant: 'danger', onClick: function () { setConfCancelar(true); setMsg(''); } }, 'Cancelar reserva')),
      confCancelar && h('div', { className: 'k1-stack', role: 'alert' },
        h('span', null, 'Cancelar a reserva de ' + (r.nomeCliente || 'sem nome') + ' em ' + fmt.data(r.data) + ' às ' + fmt.hora(r.horario) + '? A mesa volta a ficar livre.'),
        h('div', { className: 'k1-row' }, h(K.Button, { variant: 'danger', onClick: function () { enviar('DELETE'); } }, 'Confirmar cancelamento'), h(K.Button, { variant: 'ghost', onClick: function () { setConfCancelar(false); } }, 'Voltar'))),
      editando && h('div', { className: 'k1-stack' },
        h('div', { className: 'k1-row' },
          h('input', { type: 'date', value: f.data, 'aria-label': 'Nova data', onChange: function (e) { setF(Object.assign({}, f, { data: e.target.value })); } }),
          h('input', { type: 'time', value: f.horario, 'aria-label': 'Novo horário', onChange: function (e) { setF(Object.assign({}, f, { horario: e.target.value })); } }),
          h('input', { type: 'number', min: 1, value: f.pessoas, style: { width: 80 }, 'aria-label': 'Pessoas', onChange: function (e) { setF(Object.assign({}, f, { pessoas: e.target.value })); } })),
        h('input', { type: 'text', value: f.observacao, maxLength: 300, placeholder: 'Observação da reserva', 'aria-label': 'Observação da reserva', style: { width: '100%', boxSizing: 'border-box' }, onChange: function (e) { setF(Object.assign({}, f, { observacao: e.target.value })); } }),
        h('div', { className: 'k1-row' },
          h(K.Button, { onClick: function () { enviar('PATCH', { data: f.data, horario: f.horario, pessoas: Number(f.pessoas), observacao: f.observacao }); } }, 'Salvar alterações'),
          h(K.Button, { variant: 'ghost', onClick: function () { setEditando(false); setMsg(''); } }, 'Fechar'))),
      msg && h('div', { className: 'erro', role: 'alert' }, msg));
  }

  function ZoomMesas(p) {
    function botao(rotulo, valor, icone) {
      return h('button', { type: 'button', title: rotulo, 'aria-label': rotulo,
        disabled: valor < 50 || valor > 200 || valor === p.zoom, onClick: function () { p.alterar(valor); } },
        h('svg', { width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
          strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, focusable: 'false' },
          h('path', { d: icone })));
    }
    var lupa = 'M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0M16 16l6 6M7 10h6';
    return h('div', { className: 'zoom-mesas', role: 'group', 'aria-label': 'Tamanho das mesas' },
      botao('Diminuir mesas', p.zoom - 10, lupa),
      h('output', { 'aria-live': 'polite', 'aria-atomic': true }, p.zoom + '%'),
      botao('Aumentar mesas', p.zoom + 10, lupa + 'M10 7v6'),
      botao('Restaurar tamanho', 100, 'M3 4v6h6M3 10a9 9 0 1 1 1 7'));
  }

  function Mapa(p) {
    var fmt = R.useContext(Formato);
    var chaveZoom = 'chatflow-zoom-mesas-' + p.empresa;
    var sz = useState(function () {
      try {
        var valor = Number(localStorage.getItem(chaveZoom));
        return valor >= 50 && valor <= 200 && valor % 10 === 0 ? valor : 100;
      } catch (e) { return 100; }
    }), zoom = sz[0], setZoom = sz[1];
    function alterarZoom(valor) {
      setZoom(valor);
      try { localStorage.setItem(chaveZoom, String(valor)); } catch (e) { /* O iframe pode bloquear o armazenamento. */ }
    }
    var sd = useState(hoje()), data = sd[0], setData = sd[1];
    var sh = useState('20:00'), hora = sh[0], setHora = sh[1];
    var sm = useState(null), mapa = sm[0], setMapa = sm[1];
    var ss = useState(null), sel = ss[0], setSel = ss[1];
    var se = useState(''), erro = se[0], setErro = se[1];
    var st = useState(null), todas = st[0], setTodas = st[1]; // reservas de hoje em diante
    var saPassado = useState([]), anteriores = saPassado[0], setAnteriores = saPassado[1];
    var diaPassado = data && data < hoje() ? data : '';
    var sr = useState(0), recarga = sr[0], setRecarga = sr[1];
    var sp = useState(false), pulou = sp[0], setPulou = sp[1];
    var sv = useState(false), verProximas = sv[0], setVerProximas = sv[1]; // a lista de próximas reservas só aparece se a pessoa pedir
    var sno = useState(false), novo = sno[0], setNovo = sno[1]; // modo "nova reserva escolhendo a mesa no mapa"
    var snf = useState({ pessoas: '2', nome: '', contato: '', obs: '' }), nf = snf[0], setNf = snf[1];
    var snm = useState(''), mesaNova = snm[0], setMesaNova = snm[1];
    var snmsg = useState(''), msgNova = snmsg[0], setMsgNova = snmsg[1];
    useEffect(function () {
      api(p.token, 'GET', '/empresas/' + encodeURIComponent(p.empresa) + '/reservas?a_partir_de=' + hoje()).then(function (l) { setTodas(l); }).catch(function () { setTodas([]); });
    }, [p.empresa, p.token, recarga]);
    // As ações da mesa precisam do id, que não vem em /mapa.
    useEffect(function () {
      setAnteriores([]);
      if (!diaPassado) return;
      var ativo = true;
      api(p.token, 'GET', '/empresas/' + encodeURIComponent(p.empresa) + '/reservas?data=' + diaPassado)
        .then(function (l) { if (ativo) setAnteriores(l); })
        .catch(function (e) { if (ativo) setErro(e.message); });
      return function () { ativo = false; };
    }, [p.empresa, p.token, recarga, diaPassado]);
    var proximas = (todas || []).filter(function (r) { return r.status === 'confirmada' && r.data >= hoje(); })
      .sort(function (a, b) { return (a.data + a.horario) < (b.data + b.horario) ? -1 : 1; });
    // Ao abrir, se não há reserva hoje, vai direto para a próxima (antes o mapa abria vazio e parecia que a reserva não tinha sido gravada).
    useEffect(function () {
      if (pulou || todas === null) return;
      setPulou(true);
      if (proximas.length && !proximas.some(function (r) { return r.data === hoje(); })) { setData(proximas[0].data); setHora(proximas[0].horario); }
    }, [todas]);
    function escolherDia(dia) {
      setPulou(true);
      setData(dia);
      setMesaNova('');
      setMsgNova('');
    }
    useEffect(function () {
      var ativo = true;
      setSel(null);
      setMapa(null);
      if (!data || !hora) return;
      api(p.token, 'GET', '/empresas/' + encodeURIComponent(p.empresa) + '/mapa?data=' + data + '&horario=' + hora)
        .then(function (m) { if (ativo) { setErro(''); setMapa(m); } })
        .catch(function (e) { if (ativo) setErro(e.message); });
      return function () { ativo = false; };
    }, [p.empresa, data, hora, p.token, recarga]);
    var destaque = proximas.length && proximas[0].data === data && proximas[0].horario === hora ? proximas[0].mesaId : null; // a próxima reserva já abre destacada no mapa
    function abrirNovo() { setNovo(true); setSel(null); setMesaNova(''); setMsgNova(''); setVerProximas(false); }
    function fecharNovo() { setNovo(false); setMesaNova(''); setMsgNova(''); }
    function confirmarNova() {
      if (!mesaNova) { setMsgNova('Escolha uma mesa livre no mapa.'); return; }
      setMsgNova('Salvando…');
      api(p.token, 'POST', '/empresas/' + encodeURIComponent(p.empresa) + '/reservas', { data: data, horario: hora, pessoas: Number(nf.pessoas), mesaId: mesaNova, chave: chaveNova(), nomeCliente: nf.nome.trim() || undefined, contato: nf.contato.trim() || undefined, observacao: nf.obs.trim() || undefined })
        .then(function (r) {
          if (r.status === 'confirmada') { var id = mesaNova; setNovo(false); setMesaNova(''); setMsgNova(''); setNf({ pessoas: '2', nome: '', contato: '', obs: '' }); setRecarga(recarga + 1); setSel(id); }
          else {
            var atual = null;
            (mapa || []).forEach(function (a) { a.mesas.forEach(function (x) { if (x.id === mesaNova) atual = x; }); });
            setMsgNova(atual && atual.reservavel === false || r.status === 'indisponivel' && (!atual || atual.situacao === 'livre')
              ? 'Esta mesa está bloqueada ou não está disponível para reserva. Escolha outra, ou libere a mesa em Configuração.'
              : 'Essa mesa acabou de ser reservada. Escolha outra.');
            setMesaNova(''); setRecarga(recarga + 1);
          }
        }).catch(function (e) { setMsgNova(e.status === 409 ? 'A mesa não comporta essas pessoas ou já está ocupada nesse horário. Escolha outra.' : e.message); });
    }
    var mesa = null;
    if (mapa && sel) mapa.forEach(function (a) { a.mesas.forEach(function (m) { if (m.id === sel) mesa = Object.assign({ ambiente: a.ambiente }, m); }); });
    var reservaDaMesa = mesa && mesa.reserva ? (diaPassado ? anteriores : todas || []).filter(function (r) { return r.status === 'confirmada' && r.data === data && r.mesaId === mesa.id && r.horario === mesa.reserva.horario; })[0] : null;
    return h('div', { className: 'grade' },
      h('section', { className: 'painel k1-stack' },
        h('div', { className: 'k1-row' }, h('h2', null, 'Mapa de mesas'),
          h(ZoomMesas, { zoom: zoom, alterar: alterarZoom }),
          h('div', { className: 'dias-mapa', role: 'group', 'aria-label': 'Navegar por data' },
            h('button', { type: 'button', title: 'Dia anterior', 'aria-label': 'Dia anterior', onClick: function () { escolherDia(deslocarDia(data, -1)); } }, '‹'),
            h('input', { type: 'date', value: data, 'aria-label': 'Data', onChange: function (e) { escolherDia(e.target.value); } }),
            h('button', { type: 'button', title: 'Dia seguinte', 'aria-label': 'Dia seguinte', onClick: function () { escolherDia(deslocarDia(data, 1)); } }, '›'),
            h('button', { type: 'button', onClick: function () { escolherDia(hoje()); } }, 'Hoje')),
          h('span', { 'aria-live': 'polite' }, fmt.data(data, true)),
          h('input', { type: 'time', value: hora, 'aria-label': 'Horário', onChange: function (e) { setHora(e.target.value); } })),
        h('div', { className: 'k1-row' },
          !novo && h(K.Button, { onClick: abrirNovo }, '+ Nova reserva'),
          proximas.length > 0 && !novo && h(K.Button, { variant: 'secondary', 'aria-expanded': String(verProximas), onClick: function () { setVerProximas(!verProximas); } }, (verProximas ? 'Esconder' : 'Ver') + ' próximas reservas (' + proximas.length + ')')),
        novo && h('div', { className: 'rotulo' }, 'Nova reserva: escolha a data e o horário acima, informe os dados e toque numa mesa livre do mapa.'),
        verProximas && proximas.length > 0 && h('div', { className: 'k1-stack' }, h('div', { className: 'rotulo' }, 'Próximas reservas (clique para ver no mapa)'),
          h('div', { className: 'k1-row' }, proximas.slice(0, 8).map(function (r) {
            return h(K.Button, { key: r.id, variant: r.data === data && r.horario === hora ? 'primary' : 'secondary', onClick: function () { escolherDia(r.data); setHora(r.horario); } },
              fmt.data(r.data) + ' ' + fmt.hora(r.horario) + ' · ' + r.mesaId + (r.nomeCliente ? ' · ' + r.nomeCliente : ''));
          }))),
        erro && h('div', { className: 'erro', role: 'alert' }, erro),
        mapa && mapa.length === 0 && h(K.EmptyState, null, 'Cadastre um salão na aba Configuração antes de reservar mesa.'),
        mapa && mapa.map(function (a) {
          return h('div', { key: a.ambiente }, h('div', { className: 'rotulo', style: { marginBottom: 8 } }, a.ambiente),
            h('div', { className: 'mesas', style: { '--escala-mesa': zoom / 100 } }, a.mesas.map(function (m) {
              var pressionada = novo ? mesaNova === m.id : sel === m.id;
              var semReserva = m.reservavel === false; // mesa bloqueada para reserva (Configuração > Bloquear reservas)
              var bloqueada = novo && (m.situacao !== 'livre' || semReserva || m.capacidade < Number(nf.pessoas));
              var rotulo = m.id + ', ' + m.capacidade + (m.capacidade === 1 ? ' lugar' : ' lugares') + ', ' + m.situacao + (semReserva ? ', bloqueada para reserva' : '') + (m.descricao ? ', ' + m.descricao : '');
              return h('button', { key: m.id, type: 'button', className: 'mesa', title: rotulo, 'aria-label': rotulo,
                'data-situacao': m.situacao, 'data-reservavel': String(!semReserva), 'data-destaque': String(destaque === m.id && !novo), disabled: bloqueada, 'aria-pressed': String(pressionada),
                onClick: function () { if (novo) { setMesaNova(m.id); setMsgNova(''); } else setSel(m.id); } },
                h('b', null, m.id),
                semReserva && h('span', { className: 'mesa-bloqueada' }, 'Bloqueada'),
                h('span', { className: 'mesa-capacidade' },
                  h('svg', { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'currentColor', 'aria-hidden': true, focusable: 'false' },
                    h('circle', { cx: 8, cy: 4, r: 3 }),
                    h('path', { d: 'M2 15v-2a6 5 0 0 1 12 0v2Z' })),
                  m.capacidade));
            })));
        })),
      h('aside', { className: 'painel k1-stack' },
        h('h2', null, novo ? 'Nova reserva' : 'Detalhe da mesa'),
        novo && h('div', { className: 'k1-stack' },
          h('div', null, 'Data: ', h('b', { className: 'mono' }, fmt.data(data)), ' · Horário: ', h('b', { className: 'mono' }, fmt.hora(hora))),
          h('label', { className: 'k1-row' }, 'Pessoas', h('input', { type: 'number', min: 1, value: nf.pessoas, style: { width: 80 }, 'aria-label': 'Pessoas', onChange: function (e) { setNf(Object.assign({}, nf, { pessoas: e.target.value })); setMesaNova(''); } })),
          h('input', { type: 'text', value: nf.nome, maxLength: 80, placeholder: 'Nome do cliente (opcional)', 'aria-label': 'Nome do cliente', onChange: function (e) { setNf(Object.assign({}, nf, { nome: e.target.value })); } }),
          h('input', { type: 'text', value: nf.contato, maxLength: 40, placeholder: 'Telefone ou e-mail (opcional)', 'aria-label': 'Contato do cliente', onChange: function (e) { setNf(Object.assign({}, nf, { contato: e.target.value })); } }),
          h('input', { type: 'text', value: nf.obs, maxLength: 300, placeholder: 'Observação (opcional)', 'aria-label': 'Observação da reserva', onChange: function (e) { setNf(Object.assign({}, nf, { obs: e.target.value })); } }),
          h('div', null, 'Mesa: ', h('b', { className: 'mono' }, mesaNova || 'toque numa mesa livre no mapa')),
          msgNova && h('div', { role: 'status', className: /Salvando/.test(msgNova) ? 'rotulo' : 'erro' }, msgNova),
          h('div', { className: 'k1-row' }, h(K.Button, { disabled: !mesaNova || Number(nf.pessoas) < 1, onClick: confirmarNova }, 'Confirmar reserva'), h(K.Button, { variant: 'ghost', onClick: fecharNovo }, 'Cancelar'))),
        !novo && !mesa && h(K.EmptyState, null, 'Selecione uma mesa.'),
        !novo && mesa && h('div', { className: 'k1-stack' },
          h('div', { className: 'mono', style: { fontSize: 20, fontWeight: 700 } }, mesa.id),
          h('div', null, mesa.ambiente + ' · ' + mesa.capacidade + ' lugares'),
          mesa.descricao && h('div', { style: { color: 'var(--ink-muted)', overflowWrap: 'anywhere' } }, mesa.descricao),
          mesa.reserva
            ? h('div', { className: 'k1-stack' }, h('span', { className: 'k1-pill k1-pill-concluida' }, 'Confirmada'),
              h('div', null, 'Data: ', h('b', { className: 'mono' }, fmt.data(data))),
              h('div', null, 'Horário: ', h('b', { className: 'mono' }, fmt.hora(mesa.reserva.horario))), h('div', null, 'Pessoas: ', h('b', { className: 'mono' }, mesa.reserva.pessoas)),
              h('div', null, 'Situação: ', h('b', null, mesa.reserva.status)),
              h('div', { className: 'reserva-obs' }, fmt.marcacao(mesa.reserva.criadaEm)),
              mesa.reserva.nomeCliente && h('div', null, 'Cliente: ', h('b', null, mesa.reserva.nomeCliente)),
              mesa.reserva.contato && h('div', null, 'Contato: ', h('b', { className: 'mono' }, mesa.reserva.contato)),
              mesa.reserva.observacao && h('div', { style: { overflowWrap: 'anywhere' } }, 'Observação: ', h('b', null, mesa.reserva.observacao)),
              reservaDaMesa && h(AcoesReserva, { key: reservaDaMesa.id + reservaDaMesa.horario + reservaDaMesa.pessoas, reserva: reservaDaMesa, token: p.token, empresa: p.empresa,
                aoMudar: function (novaData, novaHora) { if (novaData) setData(novaData); if (novaHora) setHora(novaHora); setSel(null); setRecarga(recarga + 1); } }))
            : h('div', null, 'Livre neste horário.'))));
  }

  // Mensagem do 409 de remoção: lista as reservas ativas que impedem a operação.
  function textoConflito(e, oQue) {
    var lista = e.dados && Array.isArray(e.dados.reservas) ? e.dados.reservas : [];
    var plural = lista.length > 1;
    return 'Não dá para remover ' + oQue + ': há reserva' + (plural ? 's' : '') + ' ativa' + (plural ? 's' : '')
      + (lista.length ? ' (' + lista.map(function (x) { return '#' + (x && typeof x === 'object' ? x.id : x); }).join(', ') + ')' : '')
      + '. Cancele ' + (plural ? 'essas reservas' : 'a reserva') + ' na aba Workspace e tente de novo.';
  }

  // Uma linha que descreve o local da mesa (até 150 caracteres). Aparece no mapa, na reserva e na consulta de disponibilidade.
  function CampoDescricaoMesa(p) {
    return h('label', { className: 'k1-row mesa-campo-descricao' }, h('span', { className: 'rotulo' }, 'Descrição do local'),
      h('input', { type: 'text', value: p.valor, maxLength: 150, placeholder: 'Ex.: encostada na parede do bar, com visão para a entrada', 'aria-label': p.rotulo, onChange: function (e) { p.aoMudar(e.target.value); }, onKeyDown: function (e) { if (e.key === 'Enter' && p.aoConfirmar) { e.preventDefault(); p.aoConfirmar(); } } }),
      h('span', { className: 'rotulo mono' }, p.valor.length + '/150'));
  }

  function LinhaMesa(p) {
    var m = p.mesa;
    var sc = useState(String(m.capacidade)), cap = sc[0], setCap = sc[1];
    var sd = useState(m.descricao || ''), desc = sd[0], setDesc = sd[1];
    var sl = useState(m.reservavel), reservavel = sl[0], setReservavel = sl[1];
    var fila = useFila();
    useEffect(function () { if (!fila.pendentes()) setReservavel(m.reservavel); }, [m.reservavel]);
    function alternarReservavel() {
      var novo = !reservavel;
      setReservavel(novo); setMsg('Salvando…');
      fila.enviar(function () { return api(p.token, 'PATCH', '/empresas/' + encodeURIComponent(p.empresa) + '/mesas/' + encodeURIComponent(m.id), { reservavel: novo }); })
        .then(function (r) { if (r.ultimo) { setMsg('Salvo.'); p.recarregar(); } })
        .catch(function (e) { setReservavel(!novo); setMsg(e.message); p.recarregar(); });
    }
    var se = useState(''), msg = se[0], setMsg = se[1];
    var sr = useState(false), confRemover = sr[0], setConfRemover = sr[1];
    var conflito = msg.indexOf('Não dá para remover') === 0;
    function salvar(corpo) {
      api(p.token, 'PATCH', '/empresas/' + encodeURIComponent(p.empresa) + '/mesas/' + encodeURIComponent(m.id), corpo)
        .then(function () { setMsg('Salvo.'); p.recarregar(); }).catch(function (e) { setMsg(e.message); });
    }
    function remover() {
      api(p.token, 'DELETE', '/empresas/' + encodeURIComponent(p.empresa) + '/mesas/' + encodeURIComponent(m.id))
        .then(function () { p.recarregar(); })
        .catch(function (e) { setConfRemover(false); setMsg(e.status === 409 ? textoConflito(e, 'a mesa ' + m.id) : e.message); });
    }
    return h('div', { className: 'k1-stack', style: { gap: 4, paddingBottom: 12, borderBottom: '1px solid var(--border)' } },
      h('div', { className: 'k1-row', style: { padding: '6px 0' } },
        h('b', { className: 'mono', style: { minWidth: 90 } }, m.id),
        h('label', { className: 'k1-row' }, 'Lugares', h('input', { type: 'number', min: 1, max: 100, value: cap, style: { width: 72 }, onChange: function (e) { setCap(e.target.value); } })),
        h(K.Button, { variant: 'secondary', onClick: function () { salvar({ capacidade: Number(cap), descricao: desc }); } }, 'Salvar'),
        h(K.Button, { variant: reservavel ? 'neutral' : 'primary', onClick: alternarReservavel }, reservavel ? 'Bloquear reservas' : 'Liberar reservas'),
        !confRemover && h(K.Button, { variant: 'danger', 'aria-label': 'Remover a mesa ' + m.id, onClick: function () { setMsg(''); setConfRemover(true); } }, 'Remover mesa'),
        !conflito && h('span', { className: 'rotulo' }, msg)),
      h(CampoDescricaoMesa, { valor: desc, rotulo: 'Descrição do local da mesa ' + m.id, aoMudar: function (v) { setDesc(v); setMsg(''); }, aoConfirmar: function () { salvar({ descricao: desc }); } }),
      confRemover && h('div', { className: 'k1-row', role: 'alert' },
        h('span', null, 'Remover a mesa ' + m.id + '? Reservas canceladas ou passadas ficam sem mesa e continuam no histórico.'),
        h(K.Button, { variant: 'danger', onClick: remover }, 'Confirmar remoção'),
        h(K.Button, { variant: 'ghost', onClick: function () { setConfRemover(false); } }, 'Cancelar')),
      conflito && h('div', { className: 'erro', role: 'alert' }, msg));
  }

  // Cabeçalho do ambiente: nome, renomear e remover (tudo na própria tela).
  function CabecalhoAmbiente(p) {
    var a = p.ambiente, idAmb = a.id !== undefined ? a.id : a.nome;
    var base = '/empresas/' + encodeURIComponent(p.empresa) + '/ambientes/' + encodeURIComponent(idAmb);
    var sm = useState('ver'), modo = sm[0], setModo = sm[1]; // ver | renomear | remover
    var sn = useState(a.nome), nome = sn[0], setNome = sn[1];
    var se = useState(''), msg = se[0], setMsg = se[1];
    function renomear(ev) {
      ev.preventDefault();
      api(p.token, 'PATCH', base, { nome: nome.trim() })
        .then(function () { setModo('ver'); setMsg(''); p.recarregar(); })
        .catch(function (e) { setMsg(e.status === 409 ? 'Já existe um ambiente com esse nome.' : e.message); });
    }
    function remover() {
      api(p.token, 'DELETE', base)
        .then(function () { p.recarregar(); })
        .catch(function (e) { setModo('ver'); setMsg(e.status === 409 ? textoConflito(e, 'o ambiente ' + a.nome) : e.message); });
    }
    return h('div', { className: 'k1-stack', style: { gap: 6, margin: '8px 0 4px' } },
      h('div', { className: 'k1-row' },
        h('div', { className: 'rotulo' }, a.nome),
        modo === 'ver' && h(K.Button, { variant: 'secondary', 'aria-label': 'Renomear o ambiente ' + a.nome, onClick: function () { setNome(a.nome); setMsg(''); setModo('renomear'); } }, 'Renomear'),
        modo === 'ver' && h(K.Button, { variant: 'danger', 'aria-label': 'Remover o ambiente ' + a.nome, onClick: function () { setMsg(''); setModo('remover'); } }, 'Remover ambiente')),
      modo === 'renomear' && h('form', { className: 'k1-row', onSubmit: renomear },
        h('input', { type: 'text', value: nome, maxLength: 60, 'aria-label': 'Novo nome do ambiente ' + a.nome, style: { minWidth: 220 }, onChange: function (e) { setNome(e.target.value); setMsg(''); } }),
        h(K.Button, { type: 'submit', disabled: !nome.trim() || nome.trim() === a.nome }, 'Salvar nome'),
        h(K.Button, { variant: 'ghost', onClick: function () { setModo('ver'); setMsg(''); } }, 'Cancelar')),
      modo === 'remover' && h('div', { className: 'k1-row', role: 'alert' },
        h('span', null, 'Remover o ambiente ' + a.nome + (a.mesas.length ? ' e as ' + a.mesas.length + ' mesa(s) dele' : '') + '? Se houver reserva ativa em alguma mesa, nada é removido.'),
        h(K.Button, { variant: 'danger', onClick: remover }, 'Confirmar remoção'),
        h(K.Button, { variant: 'ghost', onClick: function () { setModo('ver'); } }, 'Cancelar')),
      msg && h('div', { className: 'erro', role: 'alert' }, msg));
  }

  function NomeEmpresa(p) {
    var sv = useState(p.nome), v = sv[0], setV = sv[1];
    var sm = useState(''), msg = sm[0], setMsg = sm[1];
    var mudou = v.trim() !== p.nome;
    function salvar() {
      api(p.token, 'PATCH', '/empresas/' + encodeURIComponent(p.empresa), { nome: v })
        .then(function (r) { setMsg('Nome salvo.'); setV(r.nome); p.aoRenomear(); })
        .catch(function (e) { setMsg(e.message); });
    }
    return h('div', { className: 'k1-stack', style: { borderBottom: '1px solid var(--border)', paddingBottom: 16 } },
      h('label', { className: 'campo' }, h('span', { className: 'rotulo' }, 'Nome da empresa'),
        h('div', { className: 'k1-row' },
          h('input', { type: 'text', value: v, maxLength: 60, 'aria-label': 'Nome da empresa', style: { minWidth: 280 }, onChange: function (e) { setV(e.target.value); setMsg(''); } }),
          h(K.Button, { disabled: !mudou || !v.trim(), onClick: salvar }, 'Salvar nome'),
          msg && h('span', { className: msg === 'Nome salvo.' ? 'rotulo' : 'erro', role: 'status' }, msg))));
  }

  function NovoAmbiente(p) {
    var sv = useState(''), v = sv[0], setV = sv[1];
    var sm = useState(''), msg = sm[0], setMsg = sm[1];
    function criar() {
      api(p.token, 'POST', '/empresas/' + encodeURIComponent(p.empresa) + '/ambientes', { nome: v })
        .then(function () { setV(''); setMsg(''); p.recarregar(); }).catch(function (e) { setMsg(e.message); });
    }
    return h('div', { className: 'k1-row' },
      h('input', { type: 'text', value: v, maxLength: 40, placeholder: 'Ex.: Salão, Varanda, Área externa', 'aria-label': 'Nome do novo ambiente', style: { minWidth: 260 }, onChange: function (e) { setV(e.target.value); setMsg(''); } }),
      h(K.Button, { disabled: !v.trim(), onClick: criar }, '+ Novo ambiente'),
      msg && h('span', { className: 'erro', role: 'alert' }, msg));
  }

  function NovaMesa(p) {
    var sv = useState('4'), cap = sv[0], setCap = sv[1];
    var sd = useState(''), desc = sd[0], setDesc = sd[1];
    var sm = useState(''), msg = sm[0], setMsg = sm[1];
    function criar() {
      api(p.token, 'POST', '/empresas/' + encodeURIComponent(p.empresa) + '/mesas', { ambiente: p.ambiente, capacidade: Number(cap), descricao: desc })
        .then(function () { setMsg(''); setDesc(''); p.recarregar(); }).catch(function (e) { setMsg(e.message); });
    }
    return h('div', { className: 'k1-row', style: { padding: '6px 0' } },
      h('label', { className: 'k1-row' }, 'Lugares', h('input', { type: 'number', min: 1, max: 100, value: cap, style: { width: 72 }, 'aria-label': 'Lugares da nova mesa em ' + p.ambiente, onChange: function (e) { setCap(e.target.value); } })),
      h(CampoDescricaoMesa, { valor: desc, rotulo: 'Descrição do local da nova mesa em ' + p.ambiente, aoMudar: setDesc }),
      h(K.Button, { variant: 'secondary', onClick: criar }, '+ Nova mesa'),
      msg && h('span', { className: 'erro', role: 'alert' }, msg));
  }

  function ExcluirEmpresa(p) {
    var sa = useState(false), aberto = sa[0], setAberto = sa[1];
    var sc = useState(''), confirmar = sc[0], setConfirmar = sc[1];
    var ss = useState(''), senha = ss[0], setSenha = ss[1];
    var sm = useState(''), msg = sm[0], setMsg = sm[1];
    var se = useState(false), enviando = se[0], setEnviando = se[1];
    function fechar() { setAberto(false); setConfirmar(''); setSenha(''); setMsg(''); }
    function excluir(ev) {
      ev.preventDefault();
      setEnviando(true);
      api(p.token, 'POST', '/empresas/' + encodeURIComponent(p.empresa) + '/excluir', { senha: senha, confirmarNome: confirmar })
        .then(function () { setSenha(''); p.aoExcluir(); })
        .catch(function (e) { setSenha(''); setMsg(e.status === 403 && /senha/.test(e.message) ? (p.sessaoUsuario ? 'Sua senha está incorreta.' : 'Senha do administrador incorreta.') : e.message); })
        .then(function () { setEnviando(false); });
    }
    return h('div', { className: 'k1-stack', style: { borderTop: '1px solid var(--border)', paddingTop: 16, marginTop: 8 } },
      h('div', { className: 'rotulo', style: { color: 'var(--danger)' } }, 'Zona de risco'),
      !aberto && h('div', null, h(K.Button, { variant: 'danger', onClick: function () { setAberto(true); } }, 'Excluir empresa…')),
      aberto && h('form', { className: 'k1-stack', onSubmit: excluir },
        h('div', null, 'Excluir ', h('b', null, p.nome), ' apaga o agente, os ambientes, as mesas, as reservas e a chave de API. ', h('b', null, 'Não dá para desfazer.'), ' Fica um registro completo no histórico.'),
        h('label', { className: 'campo' }, h('span', { className: 'rotulo' }, 'Digite o nome da empresa para confirmar'),
          h('input', { type: 'text', value: confirmar, autoComplete: 'off', 'aria-label': 'Nome da empresa para confirmar a exclusão', onChange: function (e) { setConfirmar(e.target.value); setMsg(''); } })),
        h('label', { className: 'campo' }, h('span', { className: 'rotulo' }, p.sessaoUsuario ? 'Sua senha de acesso (a mesma do login)' : 'Senha do administrador do servidor'),
          h('input', { type: 'password', value: senha, autoComplete: 'off', 'aria-label': p.sessaoUsuario ? 'Sua senha de acesso' : 'Senha do administrador', onChange: function (e) { setSenha(e.target.value); setMsg(''); } })),
        msg && h('div', { className: 'erro', role: 'alert' }, msg),
        h('div', { className: 'k1-row' },
          h(K.Button, { type: 'submit', variant: 'danger', disabled: enviando || confirmar !== p.nome || !senha }, enviando ? 'Excluindo…' : 'Excluir empresa definitivamente'),
          h(K.Button, { variant: 'ghost', onClick: fechar }, 'Cancelar'))));
  }

  var SEM_MODULOS = {};

  function RecursosEmpresa(p) {
    var sm = useState(''), msg = sm[0], setMsg = sm[1];
    var so = useState({}), marcado = so[0], setMarcado = so[1];
    var fila = useFila();
    useEffect(function () { if (!fila.pendentes()) setMarcado({}); }, [p.modulos]);
    function mudar(chave, valor) {
      var corpo = {}; corpo[chave] = valor;
      setMarcado(function (a) { return Object.assign({}, a, corpo); }); setMsg('Salvando…');
      fila.enviar(function () { return api(p.token, 'PATCH', '/empresas/' + encodeURIComponent(p.empresa) + '/modulos', corpo); })
        .then(function (r) { if (r.ultimo) { setMsg(function (t) { return t === 'Salvando…' ? 'Salvo.' : t; }); p.aoMudar(); } })
        .catch(function (e) {
          setMarcado(function (a) { var n = Object.assign({}, a); delete n[chave]; return n; });
          setMsg(e.message); p.aoMudar();
        });
    }
    function opcao(chave, titulo, desc) {
      return h('label', { key: chave, className: 'k1-row', style: { alignItems: 'flex-start', gap: 10, flexWrap: 'nowrap' } },
        h('input', { type: 'checkbox', checked: chave in marcado ? marcado[chave] : p.modulos[chave] !== false, style: { marginTop: 4 }, onChange: function (e) { mudar(chave, e.target.checked); } }),
        h('span', null, h('b', null, titulo), h('br'), h('span', { style: { color: 'var(--ink-muted)', fontSize: 13 } }, desc)));
    }
    return h('div', { className: 'k1-stack', style: { borderBottom: '1px solid var(--border)', paddingBottom: 16 } },
      h('div', { className: 'rotulo' }, 'Recursos desta empresa'),
      opcao('reservas', 'Reservas e mapa de mesas', 'Para negócios com mesas. Desligado, somem as abas Reservas e Mapa de mesas e a API deixa de oferecer disponibilidade e reservas.'),
      opcao('conhecimento', 'Base de conhecimento', 'Tabelas de preços, textos e documentos que o atendimento usa para responder aos clientes.'),
      p.ehAdm && window.ChatFlowMia && h(window.ChatFlowMia.Interruptor, { empresa: p.empresa, token: p.token, api: api, aoMudar: p.aoMiaMudar }),
      h('div', { style: { color: 'var(--ink-muted)', fontSize: 12 } }, 'Desligar um recurso não apaga nada: os dados ficam guardados e voltam quando ele for ligado de novo.'),
      msg && h('div', { className: msg === 'Salvo.' || msg === 'Salvando…' ? 'rotulo' : 'erro', role: 'status' }, msg));
  }

  // Pré-cadastro de quem pode entrar pelo iFrame do NicoChat (gestor e ADM). O convite sai pelo Mailer quando a pessoa pede
  // "esqueci minha senha" na tela de acesso; nada é enviado daqui.
  var ROTULO_CAMADA = { equipe: 'Equipe', gestor: 'Gestor', adm: 'ADM' };
  function MembrosEmpresa(p) {
    var sl = useState(null), lista = sl[0], setLista = sl[1];
    var sf = useState({ email: '', nome: '', papel: 'equipe', empresas: [p.empresa] }), f = sf[0], setF = sf[1];
    var sm = useState(''), msg = sm[0], setMsg = sm[1];
    var sr = useState(0), recarga = sr[0], setRecarga = sr[1];
    var sx = useState(''), confRemover = sx[0], setConfRemover = sx[1];
    var sc = useState(null), codigo = sc[0], setCodigo = sc[1];
    var scp = useState(''), copiado = scp[0], setCopiado = scp[1];
    var base = '/workspaces/' + encodeURIComponent(p.workspaceId) + '/membros';
    // empresas do workspace que quem está logado enxerga: são as que podem ser concedidas
    var doWs = (p.empresas || []).filter(function (e) { return e.workspaceId === p.workspaceId; });
    var nomeDe = function (id) { var e = doWs.filter(function (x) { return x.id === id; })[0]; return e ? e.nome : id; };
    // O código do convite só existe nesta tela, na memória, até a pessoa fechar o aviso ou trocar de empresa.
    useEffect(function () { setCodigo(null); setCopiado(''); }, [p.empresa]);
    useEffect(function () { api(p.token, 'GET', base).then(setLista).catch(function (e) { setLista([]); setMsg(e.message); }); }, [p.workspaceId, p.token, recarga]);
    function recarregar() { setRecarga(recarga + 1); }
    function criar(ev) {
      ev.preventDefault();
      api(p.token, 'POST', base, { email: f.email, nome: f.nome, papel: f.papel, empresas: f.papel === 'adm' ? [] : f.empresas })
        .then(function (r) {
          setF({ email: '', nome: '', papel: 'equipe', empresas: [p.empresa] }); setCopiado('');
          setCodigo({ nome: r.nome, codigo: r.codigoConvite, expira: r.codigoExpiraEm });
          setMsg('Cadastrado. Entregue o código abaixo à pessoa: ele não será mostrado de novo.'); recarregar();
        })
        .catch(function (e) { setMsg(e.message); });
    }
    function novoCodigo(m) {
      setCopiado('');
      api(p.token, 'POST', base + '/' + encodeURIComponent(m.id) + '/convite').then(function (r) { setCodigo({ nome: m.nome, codigo: r.codigoConvite, expira: r.codigoExpiraEm }); setMsg(''); recarregar(); }).catch(function (e) { setMsg(e.message); });
    }
    function copiar() {
      var texto = codigo.codigo;
      var ok = function () { setCopiado('Copiado.'); };
      var falha = function () { setCopiado('Não deu para copiar sozinho: selecione o código e copie.'); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(texto).then(ok, falha); else falha();
    }
    function mudar(m, corpo) { api(p.token, 'PATCH', base + '/' + encodeURIComponent(m.id), corpo).then(function () { setMsg(''); recarregar(); }).catch(function (e) { setMsg(e.message); }); }
    function remover(m) { api(p.token, 'DELETE', base + '/' + encodeURIComponent(m.id)).then(function () { setConfRemover(''); recarregar(); }).catch(function (e) { setMsg(e.message); }); }
    var camadas = p.ehAdm ? ['equipe', 'gestor', 'adm'] : ['equipe', 'gestor'];
    return h('div', { className: 'k1-stack', style: { borderBottom: '1px solid var(--border)', paddingBottom: 16 } },
      h('div', { className: 'rotulo' }, 'Quem pode entrar pelo ChatFlow neste workspace (' + p.workspaceId + ')'),
      lista && lista.length === 0 && h('div', { className: 'rotulo' }, 'Ninguém cadastrado ainda.'),
      lista && lista.length > 0 && h('table', null,
        h('thead', null, h('tr', null, ['Nome', 'E-mail', 'Camada', 'Empresas', 'Situação', ''].map(function (c, i) { return h('th', { key: i }, c); }))),
        h('tbody', null, lista.map(function (m) {
          return h('tr', { key: m.id, style: m.ativo ? null : { opacity: 0.55 } },
            h('td', null, m.nome), h('td', { className: 'mono' }, m.email),
            h('td', null, (m.papel === 'adm' && !p.ehAdm) ? ROTULO_CAMADA[m.papel] : h('select', { value: m.papel, 'aria-label': 'Camada de ' + m.nome, onChange: function (e) { mudar(m, { papel: e.target.value }); } },
              camadas.map(function (x) { return h('option', { key: x, value: x }, ROTULO_CAMADA[x]); }))),
            h('td', null, m.papel === 'adm' ? 'Todas' : h('details', null,
              h('summary', null, (m.empresas || []).length === 0 ? 'Nenhuma' : (m.empresas || []).map(nomeDe).join(', ')),
              doWs.map(function (e) {
                var marcada = (m.empresas || []).indexOf(e.id) >= 0;
                return h('label', { key: e.id, className: 'k1-row', style: { gap: 4, fontSize: 13 } },
                  h('input', { type: 'checkbox', checked: marcada, 'aria-label': e.nome + ' para ' + m.nome, onChange: function () {
                    var atual = m.empresas || [];
                    mudar(m, { empresas: marcada ? atual.filter(function (x) { return x !== e.id; }) : atual.concat([e.id]) });
                  } }), e.nome);
              }))),
            h('td', null, !m.ativo ? 'Desativado' : m.temSenha ? 'Ativo' : 'Convidado'),
            h('td', null, h('span', { className: 'k1-row', style: { gap: 4 } },
              confRemover === m.id
                ? [h('span', { key: 't' }, 'Remover ' + m.nome + '?'), h(K.Button, { key: 'c', variant: 'danger', onClick: function () { remover(m); } }, 'Confirmar remoção'), h(K.Button, { key: 'n', variant: 'ghost', onClick: function () { setConfRemover(''); } }, 'Cancelar')]
                : [m.ativo && h(K.Button, { key: 'k', variant: 'secondary', 'aria-label': 'Gerar novo código para ' + m.nome, onClick: function () { novoCodigo(m); } }, 'Gerar código'),
                  h(K.Button, { key: 'a', variant: 'secondary', onClick: function () { mudar(m, { ativo: !m.ativo }); } }, m.ativo ? 'Desativar' : 'Reativar'),
                  h(K.Button, { key: 'r', variant: 'danger', 'aria-label': 'Remover ' + m.nome, onClick: function () { setMsg(''); setConfRemover(m.id); } }, 'Remover')])));
        }))),
      codigo && h('div', { className: 'k1-stack', role: 'alert', style: { border: '1px solid var(--border)', borderRadius: 8, padding: 12 } },
        h('strong', null, 'Código de acesso de ' + codigo.nome + ' (aparece só desta vez)'),
        h('div', { className: 'k1-row' },
          h('input', { type: 'text', readOnly: true, className: 'mono', value: codigo.codigo, 'aria-label': 'Código do convite', style: { flex: 1 }, onFocus: function (e) { e.target.select(); } }),
          h(K.Button, { onClick: copiar }, 'Copiar'),
          h(K.Button, { variant: 'ghost', onClick: function () { setCodigo(null); setCopiado(''); } }, 'Fechar')),
        h('span', { style: { fontSize: 12, color: 'var(--ink-muted)' } }, 'Não será mostrado de novo. Passe à pessoa por um canal seguro; ela o digita na tela de acesso do ChatFlow ao criar a senha. Vale por 72 horas e só uma vez. Gerar outro código cancela este.'),
        copiado && h('span', { className: 'rotulo', role: 'status' }, copiado)),
      h('form', { className: 'k1-row', onSubmit: criar },
        h('input', { type: 'email', value: f.email, placeholder: 'e-mail', 'aria-label': 'E-mail do novo membro', onChange: function (e) { setF(Object.assign({}, f, { email: e.target.value })); } }),
        h('input', { type: 'text', value: f.nome, maxLength: 80, placeholder: 'nome', 'aria-label': 'Nome do novo membro', onChange: function (e) { setF(Object.assign({}, f, { nome: e.target.value })); } }),
        h('select', { value: f.papel, 'aria-label': 'Camada do novo membro', onChange: function (e) { setF(Object.assign({}, f, { papel: e.target.value })); } }, camadas.map(function (x) { return h('option', { key: x, value: x }, ROTULO_CAMADA[x]); })),
        f.papel !== 'adm' && h('span', { className: 'k1-row', style: { gap: 8, fontSize: 13 } }, doWs.map(function (e) {
          return h('label', { key: e.id, className: 'k1-row', style: { gap: 4 } },
            h('input', { type: 'checkbox', checked: f.empresas.indexOf(e.id) >= 0, 'aria-label': 'Liberar ' + e.nome + ' para o novo membro', onChange: function () {
              setF(Object.assign({}, f, { empresas: f.empresas.indexOf(e.id) >= 0 ? f.empresas.filter(function (x) { return x !== e.id; }) : f.empresas.concat([e.id]) }));
            } }), e.nome);
        })),
        h(K.Button, { type: 'submit', disabled: !f.email.trim() || !f.nome.trim() || (f.papel !== 'adm' && f.empresas.length === 0) }, '+ Cadastrar')),
      msg && h('div', { className: /^Cadastrado/.test(msg) ? 'rotulo' : 'erro', role: 'status' }, msg));
  }

  function ConfigurarFormatos() {
    var cfg = R.useContext(Formato).config;
    var sr = useState(null), rascunho = sr[0], setRascunho = sr[1];
    var sm = useState(''), msg = sm[0], setMsg = sm[1];
    var se = useState(''), erro = se[0], setErro = se[1];
    var atual = rascunho || cfg.formatos;
    function campo(nome, titulo, opcoes) {
      return h('label', { className: 'k1-row' }, titulo,
        h('select', { value: atual[nome], disabled: cfg.salvando, onChange: function (e) {
          setRascunho(Object.assign({}, atual, { [nome]: e.target.value }));
          setMsg(''); setErro('');
        } }, opcoes.map(function (op) { return h('option', { key: op, value: op }, op); })));
    }
    function salvar() {
      setErro(''); setMsg('');
      cfg.salvar(atual).then(function () { setRascunho(null); setMsg('Formatos salvos.'); })
        .catch(function (e) { setErro(e.message || 'Não foi possível salvar os formatos.'); });
    }
    var exemplo = criarFormatador(atual || PADRAO);
    return h('section', { className: 'k1-stack', 'aria-label': 'Formato de data e hora' },
      h('h2', null, 'Formato de data e hora'),
      cfg.erro ? h('div', { className: 'k1-row' }, h('span', { role: 'alert', className: 'erro' }, cfg.erro),
        h(K.Button, { variant: 'secondary', onClick: cfg.repetir }, 'Tentar novamente'))
        : !atual ? h('span', { role: 'status' }, 'Carregando…')
        : h('div', { className: 'k1-row' },
          campo('data', 'Data', ['dd/mm/aaaa', 'mm/dd/aaaa', 'aaaa-mm-dd']),
          campo('hora', 'Hora', ['24h', '12h']),
          h('output', { 'aria-live': 'polite' }, exemplo.data('2026-12-17', true) + ', ' + exemplo.hora('14:30')),
          h(K.Button, { disabled: cfg.salvando || (atual.data === cfg.formatos.data && atual.hora === cfg.formatos.hora), onClick: salvar }, cfg.salvando ? 'Salvando…' : 'Salvar formatos')),
      msg && h('span', { role: 'status' }, msg),
      erro && h('span', { role: 'alert', className: 'erro' }, erro));
  }

  function Configuracao(p) {
    var s = useState(null), est = s[0], setEst = s[1];
    var se = useState(''), erro = se[0], setErro = se[1];
    var carregar = useCallback(function () {
      api(p.token, 'GET', '/empresas/' + encodeURIComponent(p.empresa) + '/estrutura').then(setEst).catch(function (e) { setErro(e.message); });
    }, [p.empresa, p.token]);
    useEffect(function () { setEst(null); carregar(); }, [carregar]);
    var reservasOn = !!est && !(est.modulos && est.modulos.reservas === false);
    var workspaceId = ((p.empresas || []).filter(function (e) { return e.id === p.empresa; })[0] || {}).workspaceId || null;
    return h('section', { className: 'painel k1-stack' },
      h('h2', null, 'Configuração · ' + (est && !reservasOn ? 'Empresa' : 'Empresa → Ambiente → Mesa')),
      h(ConfigurarFormatos),
      est && h(NomeEmpresa, { key: est.nome, nome: est.nome, token: p.token, empresa: p.empresa, aoRenomear: p.aoRenomear }),
      est && p.podeMembros && workspaceId && h(MembrosEmpresa, { key: workspaceId, token: p.token, empresa: p.empresa, empresas: p.empresas, workspaceId: workspaceId, ehAdm: p.ehAdm }),
      est && h(RecursosEmpresa, { modulos: est.modulos || SEM_MODULOS, token: p.token, empresa: p.empresa, ehAdm: p.ehAdm, aoMiaMudar: p.aoMiaMudar, aoMudar: function () { carregar(); p.aoRenomear(); } }),
      erro && h('div', { className: 'erro', role: 'alert' }, erro),
      reservasOn && est.ambientes.length === 0 && h(K.EmptyState, null, 'Nenhum ambiente cadastrado. Crie o primeiro abaixo para poder cadastrar mesas e receber reservas.'),
      reservasOn && est.ambientes.map(function (a) {
        return h('div', { key: a.nome }, h(CabecalhoAmbiente, { ambiente: a, token: p.token, empresa: p.empresa, recarregar: carregar }),
          a.mesas.map(function (m) { return h(LinhaMesa, { key: m.id + '|' + m.capacidade + '|' + (m.descricao || ''), mesa: m, token: p.token, empresa: p.empresa, recarregar: carregar }); }),
          h(NovaMesa, { key: 'nova-' + a.nome + a.mesas.length, ambiente: a.nome, token: p.token, empresa: p.empresa, recarregar: carregar }));
      }),
      reservasOn && h(NovoAmbiente, { token: p.token, empresa: p.empresa, recarregar: carregar }),
      est && p.podeExcluir && h(ExcluirEmpresa, { key: 'ex-' + p.empresa, sessaoUsuario: p.sessaoUsuario, nome: est.nome, token: p.token, empresa: p.empresa, aoExcluir: p.aoExcluir }));
  }

  var CAMPOS = [
    { id: 'nome', rotulo: 'Nome do agente', limite: 100, curto: true, dica: 'Como o agente se apresenta aos clientes desta empresa.' },
    { id: 'descricao', rotulo: 'Descrição', limite: 1000, dica: 'O que é a empresa, o que oferece e o que a diferencia.' },
    { id: 'personalidade', rotulo: 'Personalidade e Objetivo da IA', limite: 2000, dica: 'Como o agente fala e qual é a meta dele nas conversas.' },
    { id: 'habilidades', rotulo: 'Habilidades', limite: 22000, dica: 'Tudo o que o agente sabe fazer e como deve agir em cada situação.' },
    { id: 'produtos', rotulo: 'Informações sobre Produtos e Serviços', limite: 22000, dica: 'Cardápio, preços, horários, serviços e o que mais o agente precisa saber.' },
    { id: 'restricoes', rotulo: 'Restrições', limite: 2000, dica: 'O que o agente nunca deve fazer ou prometer.' },
  ];

  function contar(s) { return Array.from(s || '').length; }

  // Caixa de texto que cresce junto com o conteúdo, sem barra de rolagem interna.
  function CaixaTexto(p) {
    var ref = R.useRef(null);
    R.useLayoutEffect(function () {
      var el = ref.current;
      if (!el) return;
      el.style.height = 'auto';
      el.style.height = el.scrollHeight + 2 + 'px';
    }, [p.value]);
    return h('textarea', { ref: function (el) { ref.current = el; if (p.inputRef) p.inputRef(el); }, value: p.value, 'aria-label': p.rotulo, rows: 3, onChange: function (e) { p.onChange(e.target.value); }, style: { resize: 'none', overflow: 'hidden' } });
  }

  // Busca dentro dos textos do agente: ignora maiúsculas e acentos e devolve onde cada ocorrência começa e termina no texto original.
  function normalizarBusca(t) {
    var texto = '', mapa = [], i = 0;
    for (var ch of String(t || '')) {
      var n = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      for (var k = 0; k < n.length; k++) { texto += n[k]; mapa.push(i); }
      i += ch.length;
    }
    return { texto: texto, mapa: mapa, total: i };
  }
  function acharTodos(texto, termo) {
    var achados = [], nb = normalizarBusca(String(termo || '').trim()).texto;
    if (nb.length < 2) return achados;
    var nt = normalizarBusca(texto), pos = 0;
    while ((pos = nt.texto.indexOf(nb, pos)) >= 0) {
      var ultimo = pos + nb.length - 1;
      achados.push({ ini: nt.mapa[pos], fim: ultimo + 1 < nt.mapa.length ? nt.mapa[ultimo + 1] : nt.total });
      pos += nb.length;
    }
    return achados;
  }
  // Altura do texto até o ponto da busca, para rolar a página até a linha certa (a caixa cresce sozinha, não tem rolagem própria).
  function alturaAteOPonto(el, ate) {
    var cs = window.getComputedStyle(el), d = document.createElement('div');
    ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth', 'boxSizing', 'width'].forEach(function (k) { d.style[k] = cs[k]; });
    d.style.position = 'absolute'; d.style.visibility = 'hidden'; d.style.whiteSpace = 'pre-wrap'; d.style.overflowWrap = 'break-word';
    d.textContent = el.value.slice(0, ate) || ' ';
    document.body.appendChild(d);
    var altura = d.offsetHeight;
    document.body.removeChild(d);
    return altura;
  }
  var LIMITE_RESULTADOS = 50;

  function Agentes(p) {
    var sbq = useState(''), busca = sbq[0], setBusca = sbq[1];
    var sat = useState(0), atual = sat[0], setAtual = sat[1];
    var refs = R.useRef({});
    var ss = useState(null), salvo = ss[0], setSalvo = ss[1];
    var sr = useState({}), rasc = sr[0], setRasc = sr[1];
    var sm = useState({ tipo: '', texto: '' }), msg = sm[0], setMsg = sm[1];
    var sg = useState(false), gravando = sg[0], setGravando = sg[1];
    useEffect(function () {
      setSalvo(null);
      api(p.token, 'GET', '/empresas/' + encodeURIComponent(p.empresa) + '/agente').then(function (c) { setSalvo(c); setRasc(Object.assign({}, c)); setMsg({ tipo: '', texto: '' }); })
        .catch(function (e) { setMsg({ tipo: 'erro', texto: e.message }); });
    }, [p.empresa, p.token]);

    var alterados = salvo ? CAMPOS.filter(function (c) { return rasc[c.id] !== salvo[c.id]; }) : [];
    var estourou = CAMPOS.filter(function (c) { return contar(rasc[c.id]) > c.limite; });
    var pode = alterados.length > 0 && estourou.length === 0 && !gravando;

    var resultados = [];
    if (salvo) CAMPOS.forEach(function (c) { acharTodos(rasc[c.id], busca).forEach(function (a) { resultados.push({ campo: c.id, rotulo: c.rotulo, ini: a.ini, fim: a.fim }); }); });
    function irPara(i) {
      var m = resultados[i]; if (!m) return;
      setAtual(i);
      var el = refs.current[m.campo]; if (!el) return;
      el.focus({ preventScroll: true });
      el.setSelectionRange(m.ini, m.fim);
      var y = el.tagName === 'TEXTAREA' ? alturaAteOPonto(el, m.ini) : 0;
      window.scrollTo({ top: Math.max(0, el.getBoundingClientRect().top + window.pageYOffset + y - window.innerHeight / 3), behavior: 'smooth' });
    }
    function trecho(m) {
      var t = rasc[m.campo] || '', a = Math.max(0, m.ini - 40), f = Math.min(t.length, m.fim + 60);
      return h('span', null, (a > 0 ? '…' : '') + t.slice(a, m.ini).replace(/\s+/g, ' '), h('mark', { style: { background: 'var(--brand-500)', color: 'var(--on-brand)', padding: '0 2px', borderRadius: 2 } }, t.slice(m.ini, m.fim)), t.slice(m.fim, f).replace(/\s+/g, ' ') + (f < t.length ? '…' : ''));
    }
    var porCampo = {};
    resultados.forEach(function (m) { porCampo[m.campo] = (porCampo[m.campo] || 0) + 1; });
    var termoOk = busca.trim().length >= 2;

    function salvarTudo() {
      var campos = {};
      alterados.forEach(function (c) { campos[c.id] = rasc[c.id]; });
      setGravando(true);
      api(p.token, 'PATCH', '/empresas/' + encodeURIComponent(p.empresa) + '/agente', { campos: campos })
        .then(function (cfg) {
          setSalvo(cfg); setRasc(Object.assign({}, cfg));
          setMsg({ tipo: 'ok', texto: alterados.length === 1 ? 'Salvo. 1 campo atualizado.' : 'Salvo. ' + alterados.length + ' campos atualizados.' });
        })
        .catch(function (e) { setMsg({ tipo: 'erro', texto: e.status === 403 ? 'Algum campo alterado não pode ser editado pela equipe da empresa. ' + e.message : e.message }); })
        .then(function () { setGravando(false); });
    }
    function descartar() { setRasc(Object.assign({}, salvo)); setMsg({ tipo: '', texto: '' }); }

    return h('section', { className: 'painel k1-stack' },
      h('h2', null, 'Atendimento · Agentes'),
      salvo && h('div', { className: 'k1-stack', style: { position: 'sticky', top: 0, zIndex: 2, background: 'var(--surface-card)', padding: '8px 0' } },
        h('div', { className: 'k1-row', role: 'search' },
          h('svg', { width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', 'aria-hidden': 'true', style: { color: 'var(--ink-muted)', flex: '0 0 auto' } }, h('circle', { cx: 11, cy: 11, r: 7 }), h('line', { x1: 21, y1: 21, x2: 16.65, y2: 16.65 })),
          h('input', { type: 'search', value: busca, placeholder: 'Buscar no texto do agente (nome, descrição, habilidades, produtos…)', 'aria-label': 'Buscar no texto do agente', style: { flex: '1 1 320px', minWidth: 0 },
            onChange: function (e) { setBusca(e.target.value); setAtual(0); },
            onKeyDown: function (e) { if (e.key === 'Enter' && resultados.length) { e.preventDefault(); irPara(e.shiftKey ? (atual - 1 + resultados.length) % resultados.length : atual); } if (e.key === 'Escape') { setBusca(''); setAtual(0); } } }),
          termoOk && h('span', { className: 'rotulo', role: 'status', 'aria-live': 'polite' }, resultados.length ? (resultados.length === 1 ? '1 resultado' : resultados.length + ' resultados') : 'Nenhum resultado'),
          termoOk && resultados.length > 1 && h(K.Button, { variant: 'secondary', 'aria-label': 'Resultado anterior', onClick: function () { irPara((atual - 1 + resultados.length) % resultados.length); } }, '↑'),
          termoOk && resultados.length > 1 && h(K.Button, { variant: 'secondary', 'aria-label': 'Próximo resultado', onClick: function () { irPara((atual + 1) % resultados.length); } }, '↓'),
          busca && h(K.Button, { variant: 'ghost', onClick: function () { setBusca(''); setAtual(0); } }, 'Limpar'))),
      salvo && termoOk && resultados.length > 0 && h('div', { className: 'k1-stack', style: { gap: 4, maxHeight: 240, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 8, padding: 8 } },
        resultados.slice(0, LIMITE_RESULTADOS).map(function (m, i) {
          return h('button', { key: i, type: 'button', 'aria-current': String(i === atual), onClick: function () { irPara(i); },
            style: { textAlign: 'left', background: i === atual ? 'var(--surface-sunken)' : 'transparent', border: 'none', borderRadius: 6, padding: '6px 8px', cursor: 'pointer', font: '400 13px/18px var(--font-sans)', color: 'var(--ink)', overflowWrap: 'anywhere' } },
            h('span', { className: 'rotulo', style: { display: 'block' } }, m.rotulo), trecho(m));
        }),
        resultados.length > LIMITE_RESULTADOS && h('div', { className: 'rotulo' }, 'Mostrando os ' + LIMITE_RESULTADOS + ' primeiros de ' + resultados.length + '. Escreva mais letras para afinar a busca.')),
      !salvo && !msg.texto && h(K.EmptyState, null, 'Carregando…'),
      salvo && CAMPOS.map(function (c) {
        var n = contar(rasc[c.id]), acima = n > c.limite, mudou = rasc[c.id] !== salvo[c.id];
        return h('div', { key: c.id, className: 'campo' },
          h('div', { className: 'k1-row', style: { justifyContent: 'space-between' } },
            h('span', { className: 'rotulo' }, c.rotulo + (mudou ? ' · alterado' : '') + (termoOk && porCampo[c.id] ? ' · ' + porCampo[c.id] + (porCampo[c.id] === 1 ? ' achado' : ' achados') : '')),
            h('span', { className: 'mono', style: { fontSize: 12, color: acima ? 'var(--danger)' : 'var(--ink-muted)' }, 'aria-live': 'polite' }, n.toLocaleString('pt-BR') + ' / ' + c.limite.toLocaleString('pt-BR'))),
          h('span', { style: { fontSize: 12, color: 'var(--ink-muted)' } }, c.dica),
          c.curto
            ? h('input', { ref: function (el) { refs.current[c.id] = el; }, type: 'text', value: rasc[c.id] || '', 'aria-label': c.rotulo, onChange: function (e) { var r = Object.assign({}, rasc); r[c.id] = e.target.value; setRasc(r); setMsg({ tipo: '', texto: '' }); } })
            : h(CaixaTexto, { inputRef: function (el) { refs.current[c.id] = el; }, value: rasc[c.id] || '', rotulo: c.rotulo, onChange: function (v) { var r = Object.assign({}, rasc); r[c.id] = v; setRasc(r); setMsg({ tipo: '', texto: '' }); } }),
          acima && h('div', { className: 'erro', role: 'alert' }, 'Passou ' + (n - c.limite).toLocaleString('pt-BR') + ' caractere(s) do limite.'));
      }),
      salvo && h('div', { className: 'k1-row', style: { position: 'sticky', bottom: 0, background: 'var(--surface-card)', padding: '12px 0', borderTop: '1px solid var(--border)' } },
        h(K.Button, { disabled: !pode, onClick: salvarTudo }, gravando ? 'Salvando…' : 'Salvar alterações'),
        h(K.Button, { variant: 'ghost', disabled: alterados.length === 0 || gravando, onClick: descartar }, 'Descartar'),
        h('span', { className: msg.tipo === 'erro' ? 'erro' : 'rotulo', role: msg.tipo === 'erro' ? 'alert' : 'status' },
          msg.texto || (estourou.length ? 'Reduza o texto dos campos em vermelho para salvar.' : alterados.length ? alterados.length + ' campo(s) com alteração não salva' : ''))));
  }

  var ROTULO = { mia_ligada: 'MIA ligada', mia_desligada: 'MIA desligada', acao_criada: 'Ação de melhoria criada', acao_concluida: 'Ação de melhoria concluída', acao_reaberta: 'Ação de melhoria reaberta', contato_apagado: 'Contato apagado (LGPD)', mia_parametros_alterados: 'Perguntas da MIA alteradas', mia_vigia_alterado: 'Leitura automática da MIA alterada', criada: 'Criada', editada: 'Editada', cancelada: 'Cancelada', reativada: 'Reativada', desfeita: 'Desfeita', chave_gerada: 'Chave gerada', chave_revogada: 'Chave revogada', excluida: 'Excluída', reserva_excluida: 'Excluída', exclusao_negada: 'Exclusão negada', criado: 'Cadastrado', editado: 'Editado', removido: 'Removido', senha_criada: 'Senha criada', convite_reemitido: 'Código de convite gerado', nicochat_vinculado: 'Vínculo com o ChatFlow', senha_redefinida: 'Senha redefinida' };
  function objeto(e) {
    return e.entidade === 'reserva' ? 'Reserva #' + e.entidadeId : e.entidade === 'mesa' ? 'Mesa ' + e.entidadeId : e.entidade === 'empresa' ? 'Empresa' : e.entidade === 'conhecimento' ? 'Conhecimento #' + e.entidadeId : e.entidade === 'ambiente' ? 'Ambiente ' + e.entidadeId : e.entidade === 'api' ? 'Chave da API' : e.entidade === 'membro' ? 'Membro' : e.entidade === 'mia' ? 'MIA' : e.entidade === 'empresa' ? 'Empresa' : 'Agente · ' + e.entidadeId;
  }
  var PAPEL = { chat: 'Chat do agente', cliente: 'Equipe da empresa', integracao: 'Equipe de integração', equipe: 'Equipe', gestor: 'Gestor', adm: 'ADM', admin: 'Gestor', superadmin: 'ADM' };
  function mudancas(e, fmt) {
    var linhas = e.entidade === 'mia' && window.ChatFlowMia && window.ChatFlowMia.mudancas(e);
    if (linhas) return h('div', { className: 'k1-stack', style: { gap: 4, fontFamily: 'var(--font-sans)', overflowWrap: 'anywhere' } }, linhas.map(function (l, i) { return h('div', { key: i }, l); }));
    var ks = Object.keys(e.depois || {});
    function curto(k, v) {
      if (e.entidade === 'reserva' && v) {
        if (k === 'data') return fmt.data(v);
        if (k === 'horario') return fmt.hora(v);
        if (k === 'criadaEm') return fmt.marcacao(v);
      }
      var s = JSON.stringify(v);
      return s && s.length > 80 ? s.slice(0, 77) + '…"' : s;
    }
    return ks.map(function (k) { return k + ': ' + (e.antes && k in e.antes ? curto(k, e.antes[k]) : '—') + ' → ' + curto(k, e.depois[k]); }).join(' · ');
  }

  // MIA (feature 008): tela opcional em web/mia.js. A ponte entrega a api() e o formatador de datas da empresa.
  function Mia(p) {
    var fmt = R.useContext(Formato);
    if (!p.papel) return h('div', { className: 'rotulo', role: 'status' }, 'Carregando…'); // sem o papel, a tela mostraria à Equipe o que é do Gestor
    return h(window.ChatFlowMia.Tela, { empresa: p.empresa, token: p.token, api: api, fmt: fmt, ehAdm: p.ehAdm, papel: p.papel });
  }

  function Historico(p) {
    var fmt = R.useContext(Formato);
    var sl = useState(null), lista = sl[0], setLista = sl[1];
    var se = useState(''), msg = se[0], setMsg = se[1];
    var sr = useState(0), recarga = sr[0], setRecarga = sr[1];
    var sx = useState([]), excluidas = sx[0], setExcluidas = sx[1];
    useEffect(function () { api(p.token, 'GET', '/historico/excluidas').then(setExcluidas).catch(function () { setExcluidas([]); }); }, [p.token]);
    useEffect(function () {
      api(p.token, 'GET', '/empresas/' + encodeURIComponent(p.empresa) + '/historico').then(setLista).catch(function (e) { setMsg(e.message); });
    }, [p.empresa, p.token, recarga]);
    function desfazer(seq) {
      api(p.token, 'POST', '/empresas/' + encodeURIComponent(p.empresa) + '/historico/' + seq + '/desfazer')
        .then(function () { setMsg('Ação desfeita e registrada.'); setRecarga(recarga + 1); })
        .catch(function (e) {
          var livres = e.dados && Array.isArray(e.dados.disponibilidade) ? e.dados.disponibilidade.reduce(function (t, a) { return t.concat(a.mesas.map(function (m) { return m.id; })); }, []) : [];
          setMsg(e.status === 409 && e.dados && e.dados.status === 'indisponivel'
            ? 'Não dá para desfazer: a mesa já foi ocupada por outra reserva nesse horário.' + (livres.length ? ' Mesas livres: ' + livres.join(', ') + '.' : '') + ' Mude a reserva para outro horário ou mesa.'
            : e.message);
        });
    }
    var desfeitos = {}, reservasExcluidas = {};
    (lista || []).forEach(function (e) { if (e.acao === 'desfeita') desfeitos[e.refSeq] = true; if (e.entidade === 'reserva' && e.acao === 'reserva_excluida') reservasExcluidas[e.entidadeId] = true; });
    return h('section', { className: 'painel k1-stack' },
      h('h2', null, 'Histórico de modificações'),
      h('div', { className: 'rotulo' }, 'Nada é apagado. Desfazer cria um novo registro.'),
      msg && h('div', { role: 'status', className: /desfeita/.test(msg) ? 'rotulo' : 'erro' }, msg),
      lista && lista.length === 0 && h(K.EmptyState, null, 'Nenhuma modificação registrada ainda.'),
      lista && lista.length > 0 && h('table', null,
        h('thead', null, h('tr', null, ['#', 'Quando', 'Quem', 'O quê', 'Mudança', ''].map(function (c, i) { return h('th', { key: i }, c); }))),
        h('tbody', null, lista.map(function (e) {
          return h('tr', { key: e.seq },
            h('td', { className: 'mono' }, e.seq),
            h('td', { className: 'mono' }, fmt.instante(e.quando)),
            h('td', null, (e.operador ? e.operador + ' · ' : '') + (PAPEL[e.papel] || e.papel) + (e.usuarioEmail ? ' · ' + e.usuarioEmail : '')),
            h('td', null, objeto(e) + ' · ' + (ROTULO[e.acao] || e.acao) + (e.refSeq ? ' (#' + e.refSeq + ')' : '')),
            h('td', { className: 'mono', style: { fontSize: 12 } }, e.acao === 'excluida' && e.entidade === 'conhecimento' ? 'removido: ' + e.antes.titulo : e.acao === 'criada' && e.entidade === 'reserva' ? 'pessoas ' + e.depois.pessoas + ', ' + fmt.data(e.depois.data) + ' ' + fmt.hora(e.depois.horario) + ', ' + e.depois.mesaId + ', ' + fmt.marcacao(e.depois.criadaEm) : mudancas(e, fmt)),
            h('td', null, e.entidade === 'reserva' && !desfeitos[e.seq] && !reservasExcluidas[e.entidadeId] && e.acao !== 'reserva_excluida' && h(K.Button, { variant: 'secondary', onClick: function () { desfazer(e.seq); } }, 'Desfazer')));
        }))),
      excluidas.length > 0 && h('div', { className: 'k1-stack', style: { borderTop: '1px solid var(--border)', paddingTop: 16 } },
        h('h2', null, 'Empresas excluídas'),
        h('div', { className: 'rotulo' }, 'O conteúdo completo de cada uma ficou gravado no registro de auditoria.'),
        h('table', null,
          h('thead', null, h('tr', null, ['#', 'Quando', 'Quem', 'Empresa', 'Continha'].map(function (c) { return h('th', { key: c }, c); }))),
          h('tbody', null, excluidas.map(function (x) {
            return h('tr', { key: x.seq }, h('td', { className: 'mono' }, x.seq), h('td', { className: 'mono' }, fmt.instante(x.quando)),
              h('td', null, (x.operador ? x.operador + ' · ' : '') + (PAPEL[x.papel] || x.papel)), h('td', null, x.nome),
              h('td', { className: 'mono', style: { fontSize: 12 } }, x.ambientes + ' ambiente(s), ' + x.mesas + ' mesa(s), ' + x.reservas + ' reserva(s)'));
          })))));
  }

  var TIPO_ROTULO = { texto: 'Texto', tabela: 'Tabela', documento: 'Documento', link: 'Link' };
  var EXT_OK = ['txt', 'md', 'csv', 'pdf', 'docx', 'xlsx'];
  var EXT_ENVIO = ['pdf', 'jpg', 'jpeg', 'png', 'webp']; // cardápio enviado ao armazenamento público

  function paraBase64(buf) {
    var bin = '', bytes = new Uint8Array(buf), passo = 0x8000;
    for (var i = 0; i < bytes.length; i += passo) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + passo));
    return btoa(bin);
  }
  function tamanhoBr(n) { return n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1).replace('.', ',') + ' KB' : (n / 1048576).toFixed(1).replace('.', ',') + ' MB'; }
  function baixar(token, caminho, nome, aoErro) {
    fetch(BASE + caminho, { headers: { Authorization: 'Bearer ' + token } })
      .then(function (r) { if (!r.ok) throw new Error('Não foi possível baixar (' + r.status + ').'); return r.blob(); })
      .then(function (b) { var u = URL.createObjectURL(b), a = document.createElement('a'); a.href = u; a.download = nome; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(u); }, 1000); })
      .catch(function (e) { aoErro(e.message); });
  }
  // Planilha colada (Excel/Sheets usam TAB; CSV usa ; ou ,): a primeira linha vira os nomes das colunas.
  function lerPlanilha(txt) {
    var linhas = txt.replace(/\r/g, '').split('\n').filter(function (l) { return l.trim() !== ''; });
    if (!linhas.length) return null;
    var sep = linhas[0].indexOf('\t') >= 0 ? '\t' : linhas[0].indexOf(';') >= 0 ? ';' : ',';
    var m = linhas.map(function (l) { return l.split(sep).map(function (c) { return c.trim(); }); });
    var n = m[0].length;
    return { colunas: m[0], linhas: m.slice(1).map(function (l) { var r = l.slice(0, n); while (r.length < n) r.push(''); return r; }) };
  }

  function EditorConhecimento(p) {
    var item = p.item, tipo = item ? item.tipo : p.tipo;
    var st = useState(item ? item.titulo : ''), titulo = st[0], setTitulo = st[1];
    var sx = useState(item && tipo === 'texto' ? item.texto : ''), texto = sx[0], setTexto = sx[1];
    var sb = useState(item && item.tabela ? { colunas: item.tabela.colunas.slice(), linhas: item.tabela.linhas.map(function (r) { return r.slice(); }) } : { colunas: ['Item', 'Preço'], linhas: [['', '']] }), tab = sb[0], setTab = sb[1];
    var sa = useState(null), arq = sa[0], setArq = sa[1];
    var sc = useState(''), colar = sc[0], setColar = sc[1];
    var sm = useState(''), msg = sm[0], setMsg = sm[1];
    var sg = useState(false), gravando = sg[0], setGravando = sg[1];
    var su = useState(item && item.link ? item.link.url : ''), url = su[0], setUrl = su[1];
    var base = '/empresas/' + encodeURIComponent(p.empresa) + '/conhecimento';
    var passou = (tipo === 'texto' && contar(texto) > 50000) || contar(titulo) > 120;

    function setCelula(i, j, v) { var l = tab.linhas.map(function (r) { return r.slice(); }); l[i][j] = v; setTab({ colunas: tab.colunas, linhas: l }); }
    function setColuna(j, v) { var c = tab.colunas.slice(); c[j] = v; setTab({ colunas: c, linhas: tab.linhas }); }
    function addLinha() { setTab({ colunas: tab.colunas, linhas: tab.linhas.concat([tab.colunas.map(function () { return ''; })]) }); }
    function delLinha(i) { setTab({ colunas: tab.colunas, linhas: tab.linhas.filter(function (_, k) { return k !== i; }) }); }
    function addColuna() { setTab({ colunas: tab.colunas.concat(['Coluna ' + (tab.colunas.length + 1)]), linhas: tab.linhas.map(function (r) { return r.concat(['']); }) }); }
    function delColuna(j) { setTab({ colunas: tab.colunas.filter(function (_, k) { return k !== j; }), linhas: tab.linhas.map(function (r) { return r.filter(function (_, k) { return k !== j; }); }) }); }
    function aplicarColar() {
      var r = lerPlanilha(colar);
      if (!r) { setMsg('Cole as células da planilha (a primeira linha vira os nomes das colunas).'); return; }
      setTab(r); setColar(''); setMsg('');
    }
    function escolher(ev) {
      var f = ev.target.files && ev.target.files[0];
      if (!f) return;
      var ext = (f.name.indexOf('.') >= 0 ? f.name.split('.').pop() : '').toLowerCase();
      if (EXT_OK.indexOf(ext) < 0) { setMsg('Tipo não permitido. Use ' + EXT_OK.join(', ') + '.'); ev.target.value = ''; return; }
      if (f.size > 4 * 1024 * 1024) { setMsg('O arquivo passa de 4 MB.'); ev.target.value = ''; return; }
      var fr = new FileReader();
      fr.onload = function () { setArq({ nome: f.name, base64: paraBase64(fr.result), tamanho: f.size }); setMsg(''); };
      fr.onerror = function () { setMsg('Não foi possível ler o arquivo.'); };
      fr.readAsArrayBuffer(f);
    }
    function escolherEnvio(ev) {
      var f = ev.target.files && ev.target.files[0];
      if (!f) return;
      var ext = (f.name.indexOf('.') >= 0 ? f.name.split('.').pop() : '').toLowerCase();
      if (EXT_ENVIO.indexOf(ext) < 0) { setMsg('Tipo não permitido. Use ' + EXT_ENVIO.join(', ') + '.'); ev.target.value = ''; return; }
      if (f.size > 10 * 1024 * 1024) { setMsg('O arquivo passa de 10 MB.'); ev.target.value = ''; return; }
      var fr = new FileReader();
      fr.onload = function () { setArq({ nome: f.name, base64: paraBase64(fr.result), tamanho: f.size }); setMsg(''); };
      fr.onerror = function () { setMsg('Não foi possível ler o arquivo.'); };
      fr.readAsArrayBuffer(f);
    }
    function salvar() {
      if (tipo === 'link') {
        // arquivo escolhido: vai ao armazenamento público (Backblaze) e o servidor cria ou troca o link; senão, só o endereço digitado
        if (arq) {
          setGravando(true);
          var envio = { arquivo: { nome: arq.nome, base64: arq.base64 } };
          if (item) { envio.itemId = item.id; if (titulo.trim() !== item.titulo) envio.titulo = titulo.trim(); } else envio.titulo = titulo.trim();
          api(p.token, 'POST', base + '/envio', envio).then(function () { p.aoSalvar(); }).catch(function (e) { setMsg(e.message); setGravando(false); });
          return;
        }
        if (!item && !url.trim()) { setMsg('Informe o endereço do link ou escolha um arquivo para enviar.'); return; }
        var c = item ? {} : { tipo: 'link' };
        if (!item || titulo.trim() !== item.titulo) c.titulo = titulo.trim();
        if (!item || url.trim() !== item.link.url) c.link = { url: url.trim() };
        if (item && Object.keys(c).length === 0) { setMsg('Nada foi alterado.'); return; }
        setGravando(true);
        api(p.token, item ? 'PATCH' : 'POST', item ? base + '/' + item.id : base, c).then(function () { p.aoSalvar(); }).catch(function (e) { setMsg(e.message); setGravando(false); });
        return;
      }
      var corpo = item ? {} : { tipo: tipo };
      if (!item || titulo.trim() !== item.titulo) corpo.titulo = titulo.trim();
      if (tipo === 'texto' && (!item || texto !== item.texto)) corpo.texto = texto;
      if (tipo === 'tabela' && (!item || JSON.stringify(tab) !== JSON.stringify(item.tabela))) corpo.tabela = tab;
      if (tipo === 'documento' && arq) corpo.arquivo = { nome: arq.nome, base64: arq.base64 };
      if (tipo === 'documento' && !item && !arq) { setMsg('Escolha o arquivo do documento.'); return; }
      if (item && Object.keys(corpo).length === 0) { setMsg('Nada foi alterado.'); return; }
      setGravando(true);
      api(p.token, item ? 'PATCH' : 'POST', item ? base + '/' + item.id : base, corpo)
        .then(function () { p.aoSalvar(); })
        .catch(function (e) { setMsg(e.message); setGravando(false); });
    }

    return h('div', { className: 'item k1-stack' },
      h('div', { className: 'rotulo' }, (item ? 'Editar ' : 'Novo ') + TIPO_ROTULO[tipo].toLowerCase()),
      h('label', { className: 'campo' },
        h('div', { className: 'k1-row', style: { justifyContent: 'space-between' } }, h('span', { className: 'rotulo' }, 'Título'), h('span', { className: 'mono', style: { fontSize: 12, color: contar(titulo) > 120 ? 'var(--danger)' : 'var(--ink-muted)' } }, contar(titulo) + ' / 120')),
        h('input', { type: 'text', value: titulo, placeholder: tipo === 'tabela' ? 'Ex.: Tabela de preços' : 'Ex.: Horário de funcionamento', 'aria-label': 'Título', onChange: function (e) { setTitulo(e.target.value); setMsg(''); } })),
      tipo === 'texto' && h('div', { className: 'campo' },
        h('div', { className: 'k1-row', style: { justifyContent: 'space-between' } }, h('span', { className: 'rotulo' }, 'Texto'), h('span', { className: 'mono', style: { fontSize: 12, color: contar(texto) > 50000 ? 'var(--danger)' : 'var(--ink-muted)' } }, contar(texto).toLocaleString('pt-BR') + ' / 50.000')),
        h(CaixaTexto, { value: texto, rotulo: 'Texto', onChange: function (v) { setTexto(v); setMsg(''); } })),
      tipo === 'tabela' && h('div', { className: 'k1-stack' },
        h('div', { className: 'grade-edicao' }, h('table', null,
          h('thead', null, h('tr', null, tab.colunas.map(function (c, j) {
            return h('th', { key: j }, h('div', { className: 'k1-row', style: { flexWrap: 'nowrap', gap: 4 } },
              h('input', { type: 'text', value: c, 'aria-label': 'Nome da coluna ' + (j + 1), onChange: function (e) { setColuna(j, e.target.value); } }),
              h(K.Button, { variant: 'ghost', disabled: tab.colunas.length <= 1, 'aria-label': 'Remover coluna ' + (j + 1), onClick: function () { delColuna(j); } }, '×')));
          }).concat([h('th', { key: 'acao' })]))),
          h('tbody', null, tab.linhas.map(function (l, i) {
            return h('tr', { key: i }, l.map(function (c, j) { return h('td', { key: j }, h('input', { type: 'text', value: c, 'aria-label': 'Linha ' + (i + 1) + ', ' + (tab.colunas[j] || 'coluna ' + (j + 1)), onChange: function (e) { setCelula(i, j, e.target.value); } })); })
              .concat([h('td', { key: 'acao' }, h(K.Button, { variant: 'ghost', 'aria-label': 'Remover linha ' + (i + 1), onClick: function () { delLinha(i); } }, '×'))]));
          })))),
        h('div', { className: 'k1-row' }, h(K.Button, { variant: 'secondary', onClick: addLinha }, '+ Linha'), h(K.Button, { variant: 'secondary', onClick: addColuna, disabled: tab.colunas.length >= 20 }, '+ Coluna'),
          h('span', { className: 'rotulo' }, tab.linhas.length + ' linha(s) · ' + tab.colunas.length + ' coluna(s)')),
        h('details', null, h('summary', { style: { cursor: 'pointer', fontSize: 13 } }, 'Colar de uma planilha (Excel, Google Planilhas ou CSV)'),
          h('div', { className: 'k1-stack', style: { marginTop: 8 } },
            h('textarea', { value: colar, rows: 4, 'aria-label': 'Colar planilha', placeholder: 'Cole aqui. A primeira linha vira os nomes das colunas.', style: { width: '100%', boxSizing: 'border-box', font: '400 13px/20px var(--font-mono)', padding: 8, border: '1px solid var(--border-strong)', borderRadius: 6, background: 'var(--surface-card)', color: 'var(--ink)' }, onChange: function (e) { setColar(e.target.value); } }),
            h('div', null, h(K.Button, { variant: 'secondary', disabled: !colar.trim(), onClick: aplicarColar }, 'Aplicar (substitui a tabela)'))))),
      tipo === 'documento' && h('div', { className: 'k1-stack' },
        item && item.arquivo && !arq && h('div', null, 'Arquivo atual: ', h('b', null, item.arquivo.nome), ' · ' + tamanhoBr(item.arquivo.tamanho) + (item.texto !== undefined ? ' · o texto é lido pelo sistema de conversa' : ' · o sistema de conversa recebe o link para baixar')),
        arq && h('div', null, 'Novo arquivo: ', h('b', null, arq.nome), ' · ' + tamanhoBr(arq.tamanho)),
        h('label', { className: 'campo' }, h('span', { className: 'rotulo' }, item ? 'Substituir arquivo (opcional)' : 'Arquivo'),
          h('input', { type: 'file', accept: '.txt,.md,.csv,.pdf,.docx,.xlsx', 'aria-label': 'Arquivo do documento', onChange: escolher })),
        h('div', { style: { color: 'var(--ink-muted)', fontSize: 12 } }, 'Até 4 MB. Arquivos .txt, .md e .csv têm o texto lido direto pela API. PDF, Word e Excel ficam disponíveis para download.')),
      tipo === 'link' && h('div', { className: 'k1-stack' },
        arq && h('div', null, 'Arquivo escolhido: ', h('b', null, arq.nome), ' · ' + tamanhoBr(arq.tamanho) + ' · será enviado ao armazenamento ao salvar'),
        h('label', { className: 'campo' }, h('span', { className: 'rotulo' }, 'Endereço do link (https)'),
          h('input', { type: 'url', value: url, disabled: !!arq, placeholder: 'https://…/cardapio.pdf', 'aria-label': 'Endereço do link', onChange: function (e) { setUrl(e.target.value); setMsg(''); } })),
        h('label', { className: 'campo' }, h('span', { className: 'rotulo' }, item ? 'Ou enviar um arquivo novo (substitui o link)' : 'Ou enviar um arquivo (PDF ou imagem)'),
          h('input', { type: 'file', accept: '.pdf,.jpg,.jpeg,.png,.webp', 'aria-label': 'Arquivo do cardápio', onChange: escolherEnvio })),
        h('div', { style: { color: 'var(--ink-muted)', fontSize: 12 } }, 'PDF, JPG, PNG ou WebP, até 10 MB. O arquivo vai para um armazenamento público: qualquer pessoa com o link consegue abrir. Não envie documento sensível. O arquivo anterior continua guardado lá, só o link muda.')),
      msg && h('div', { className: 'erro', role: 'alert' }, msg),
      h('div', { className: 'k1-row' },
        h(K.Button, { disabled: gravando || passou || !titulo.trim(), onClick: salvar }, gravando ? 'Salvando…' : 'Salvar'),
        h(K.Button, { variant: 'ghost', onClick: p.aoCancelar }, 'Cancelar')));
  }

  // Busca no Conhecimento: destaca o termo (sem diferenciar maiúsculas e acentos) e conta as ocorrências de cada item.
  function termoAtivo(termo) { return String(termo || '').trim().length >= 2; }
  function marcar(texto, termo) {
    texto = String(texto == null ? '' : texto);
    var achados = acharTodos(texto, termo);
    if (!achados.length) return texto;
    var saida = [], pos = 0;
    achados.forEach(function (m, i) {
      saida.push(texto.slice(pos, m.ini));
      saida.push(h('mark', { key: i, 'data-busca': '1', style: { background: 'var(--brand-500)', color: 'var(--on-brand)', padding: '0 2px', borderRadius: 2 } }, texto.slice(m.ini, m.fim)));
      pos = m.fim;
    });
    saida.push(texto.slice(pos));
    return saida;
  }
  function textosDoItem(it) {
    var t = [it.titulo];
    if (typeof it.texto === 'string') t.push(it.texto);
    if (it.tabela) { it.tabela.colunas.forEach(function (c) { t.push(c); }); it.tabela.linhas.forEach(function (l) { l.forEach(function (c) { t.push(c); }); }); }
    if (it.arquivo) t.push(it.arquivo.nome);
    if (it.link) { t.push(it.link.url); if (it.link.nome) t.push(it.link.nome); }
    return t;
  }
  function contarItem(it, termo) {
    return textosDoItem(it).reduce(function (n, x) { return n + acharTodos(x, termo).length; }, 0);
  }

  function ItemConhecimento(p) {
    var fmt = R.useContext(Formato);
    var it = p.item, termo = p.termo, buscando = termoAtivo(termo);
    var sa = useState(false), confirmar = sa[0], setConfirmar = sa[1];
    var sm = useState(''), msg = sm[0], setMsg = sm[1];
    function excluir() {
      api(p.token, 'DELETE', '/empresas/' + encodeURIComponent(p.empresa) + '/conhecimento/' + it.id).then(p.aoMudar).catch(function (e) { setMsg(e.message); });
    }
    return h('div', { className: 'item k1-stack' },
      h('div', { className: 'k1-row', style: { justifyContent: 'space-between' } },
        h('div', { className: 'k1-row' }, h('b', null, marcar(it.titulo, termo)), h('span', { className: 'k1-pill k1-pill-pendente' }, TIPO_ROTULO[it.tipo]),
          h('span', { className: 'rotulo' }, 'atualizado em ' + fmt.instante(it.atualizadoEm))),
        h('div', { className: 'k1-row' },
          h(K.Button, { variant: 'secondary', onClick: p.aoEditar }, 'Editar'),
          !confirmar && h(K.Button, { variant: 'danger', onClick: function () { setConfirmar(true); } }, 'Excluir'),
          confirmar && h(K.Button, { variant: 'danger', onClick: excluir }, 'Confirmar exclusão'),
          confirmar && h(K.Button, { variant: 'ghost', onClick: function () { setConfirmar(false); } }, 'Cancelar'))),
      it.tipo === 'texto' && h('div', { style: { whiteSpace: 'pre-wrap', color: 'var(--ink-muted)', fontSize: 13 } }, buscando ? marcar(it.texto, termo) : (it.texto.length > 300 ? it.texto.slice(0, 300) + '…' : it.texto)),
      it.tipo === 'tabela' && h('div', { className: 'grade-edicao' }, h('table', null,
        h('thead', null, h('tr', null, it.tabela.colunas.map(function (c, j) { return h('th', { key: j }, marcar(c, termo)); }))),
        h('tbody', null, it.tabela.linhas.map(function (l, i) { return h('tr', { key: i }, l.map(function (c, j) { return h('td', { key: j }, marcar(c, termo)); })); })))),
      it.tipo === 'tabela' && h('div', { className: 'rotulo' }, it.tabela.linhas.length + ' linha(s) · ' + it.tabela.colunas.length + ' coluna(s)'),
      it.tipo === 'documento' && h('div', { className: 'k1-stack' },
        h('div', { className: 'k1-row' }, h('span', null, marcar(it.arquivo.nome, termo), ' · ' + tamanhoBr(it.arquivo.tamanho)),
          h(K.Button, { variant: 'secondary', onClick: function () { baixar(p.token, it.arquivo.url, it.arquivo.nome, setMsg); } }, 'Baixar')),
        it.texto !== undefined && h('div', { style: { whiteSpace: 'pre-wrap', color: 'var(--ink-muted)', fontSize: 13 } }, buscando ? marcar(it.texto, termo) : (it.texto.length > 300 ? it.texto.slice(0, 300) + '…' : it.texto))),
      it.tipo === 'link' && h('div', { className: 'k1-stack' },
        h('div', { className: 'k1-row' }, h('a', { href: it.link.url, target: '_blank', rel: 'noopener noreferrer', style: { wordBreak: 'break-all' } }, marcar(it.link.url, termo)),
          it.link.nome && h('span', { className: 'rotulo' }, marcar(it.link.nome, termo), (it.link.tamanho ? ' · ' + tamanhoBr(it.link.tamanho) : '')))),
      msg && h('div', { className: 'erro', role: 'alert' }, msg));
  }

  function Conhecimento(p) {
    var si = useState(null), itens = si[0], setItens = si[1];
    var se = useState(''), erro = se[0], setErro = se[1];
    var sd = useState(null), editando = sd[0], setEditando = sd[1]; // { tipo } novo | { item } edição
    var sr = useState(0), recarga = sr[0], setRecarga = sr[1];
    var sbq = useState(''), busca = sbq[0], setBusca = sbq[1];
    var sat = useState(0), atual = sat[0], setAtual = sat[1];
    var raiz = R.useRef(null);
    var buscando = termoAtivo(busca);
    useEffect(function () {
      api(p.token, 'GET', '/empresas/' + encodeURIComponent(p.empresa) + '/conhecimento').then(function (r) { setErro(''); setItens(r.itens); })
        .catch(function (e) { setErro(e.message); });
    }, [p.empresa, p.token, recarga]);
    function depois() { setEditando(null); setRecarga(recarga + 1); }
    var contagens = {}, total = 0, itensComAchado = 0;
    if (itens && buscando) itens.forEach(function (it) { var n = contarItem(it, busca); contagens[it.id] = n; total += n; if (n) itensComAchado++; });
    var visiveis = itens ? (buscando ? itens.filter(function (it) { return contagens[it.id] > 0 || (editando && editando.item && editando.item.id === it.id); }) : itens) : null;
    // Marca a ocorrência atual no texto (contorno) e, ao navegar, rola até ela.
    function marcarAtual(indice, rolar) {
      var el = raiz.current; if (!el) return;
      var marcas = el.querySelectorAll('mark[data-busca]');
      marcas.forEach(function (m) { m.removeAttribute('data-atual'); });
      var m = marcas[indice]; if (!m) return;
      m.setAttribute('data-atual', 'true');
      if (rolar) m.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
    useEffect(function () { setAtual(0); marcarAtual(0, false); }, [busca, itens]);
    function ir(i) {
      var marcas = raiz.current ? raiz.current.querySelectorAll('mark[data-busca]').length : 0;
      if (!marcas) return;
      var n = (i + marcas) % marcas;
      setAtual(n); marcarAtual(n, true);
    }
    return h('section', { className: 'painel k1-stack', ref: raiz },
      h('h2', null, 'Base de conhecimento'),
      itens && h('div', { className: 'k1-row', role: 'search', style: { position: 'sticky', top: 0, zIndex: 2, background: 'var(--surface-card)', padding: '8px 0' } },
        h('svg', { width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', 'aria-hidden': 'true', style: { color: 'var(--ink-muted)', flex: '0 0 auto' } }, h('circle', { cx: 11, cy: 11, r: 7 }), h('line', { x1: 21, y1: 21, x2: 16.65, y2: 16.65 })),
        h('input', { type: 'search', value: busca, placeholder: 'Buscar no conhecimento (títulos, textos, tabelas, links…)', 'aria-label': 'Buscar no conhecimento', style: { flex: '1 1 320px', minWidth: 0 },
          onChange: function (e) { setBusca(e.target.value); },
          onKeyDown: function (e) { if (e.key === 'Enter') { e.preventDefault(); ir(e.shiftKey ? atual - 1 : atual + 1); } if (e.key === 'Escape') setBusca(''); } }),
        buscando && h('span', { className: 'rotulo', role: 'status', 'aria-live': 'polite' }, total ? total + (total === 1 ? ' resultado' : ' resultados') + ' em ' + itensComAchado + (itensComAchado === 1 ? ' item' : ' itens') + (total > 1 ? ' · ' + (atual + 1) + ' de ' + total : '') : 'Nenhum resultado'),
        buscando && total > 1 && h(K.Button, { variant: 'secondary', 'aria-label': 'Resultado anterior', onClick: function () { ir(atual - 1); } }, '↑'),
        buscando && total > 1 && h(K.Button, { variant: 'secondary', 'aria-label': 'Próximo resultado', onClick: function () { ir(atual + 1); } }, '↓'),
        busca && h(K.Button, { variant: 'ghost', onClick: function () { setBusca(''); } }, 'Limpar')),
      p.ehAdm && h('div', { className: 'rotulo' }, 'O sistema de conversa lê tudo isto de uma vez pela API: GET /empresas/' + p.empresa + '/conhecimento'),
      h('div', { className: 'k1-row' },
        h(K.Button, { variant: 'secondary', onClick: function () { setEditando({ tipo: 'texto' }); } }, '+ Novo texto'),
        h(K.Button, { variant: 'secondary', onClick: function () { setEditando({ tipo: 'tabela' }); } }, '+ Nova tabela'),
        h(K.Button, { variant: 'secondary', onClick: function () { setEditando({ tipo: 'documento' }); } }, '+ Novo documento'),
        h(K.Button, { variant: 'secondary', onClick: function () { setEditando({ tipo: 'link' }); } }, '+ Cardápio / link')),
      erro && h('div', { className: 'erro', role: 'alert' }, erro),
      editando && editando.tipo && h(EditorConhecimento, { key: 'novo-' + editando.tipo, tipo: editando.tipo, token: p.token, empresa: p.empresa, aoSalvar: depois, aoCancelar: function () { setEditando(null); } }),
      itens && itens.length === 0 && !editando && h(K.EmptyState, null, 'Nada cadastrado ainda. Adicione uma tabela de preços, um texto ou um documento para o agente consultar.'),
      visiveis && visiveis.map(function (it) {
        return editando && editando.item && editando.item.id === it.id
          ? h(EditorConhecimento, { key: 'ed-' + it.id, item: it, token: p.token, empresa: p.empresa, aoSalvar: depois, aoCancelar: function () { setEditando(null); } })
          : h(ItemConhecimento, { key: it.id + it.atualizadoEm, item: it, termo: busca, token: p.token, empresa: p.empresa, aoMudar: depois, aoEditar: function () { setEditando({ item: it }); } });
      }));
  }

  function Resultado(p) {
    return h('tr', null,
      h('td', null, h('span', { className: 'k1-pill k1-pill-' + (p.ok ? 'concluida' : 'pendente') }, p.ok ? 'OK' : 'Falhou')),
      h('td', null, p.titulo),
      h('td', { className: 'mono' }, p.status + ' · ' + p.ms + ' ms'),
      h('td', { style: { color: 'var(--ink-muted)' } }, p.detalhe));
  }

  function ApiEmpresa(p) {
    var fmt = R.useContext(Formato);
    var sa = useState(null), st = sa[0], setSt = sa[1];
    var sb = useState(''), bloqueio = sb[0], setBloqueio = sb[1];
    var sn = useState(null), nova = sn[0], setNova = sn[1];
    var sc = useState(''), chaveTeste = sc[0], setChaveTeste = sc[1];
    var sr = useState(null), testes = sr[0], setTestes = sr[1];
    var se = useState(''), msg = se[0], setMsg = se[1];
    var sj = useState(null), amostra = sj[0], setAmostra = sj[1];
    var sf = useState(0), recarga = sf[0], setRecarga = sf[1];
    var so = useState(BASE || location.origin), origem = so[0], setOrigem = so[1];
    var sq = useState(''), conf = sq[0], setConf = sq[1]; // '' | 'gerar' | 'revogar': confirmação na própria tela
    var base = (BASE || location.origin) + '/empresas/' + encodeURIComponent(p.empresa);
    useEffect(function () {
      setSt(null); setBloqueio('');
      api(p.token, 'GET', '/empresas/' + encodeURIComponent(p.empresa) + '/api').then(setSt)
        .catch(function (e) { setBloqueio(e.status === 403 ? 'Somente a equipe de integração gerencia a chave de API. Entre com a chave de integração para continuar.' : e.message); });
    }, [p.empresa, p.token, recarga]);

    function gerar() {
      setConf('');
      api(p.token, 'POST', '/empresas/' + encodeURIComponent(p.empresa) + '/api/chave').then(function (r) { setNova(r.chave); setChaveTeste(r.chave); setTestes(null); setMsg(''); setRecarga(recarga + 1); })
        .catch(function (e) { setMsg(e.message); });
    }
    function revogar() {
      setConf('');
      api(p.token, 'DELETE', '/empresas/' + encodeURIComponent(p.empresa) + '/api/chave').then(function () { setNova(null); setMsg('Chave revogada.'); setRecarga(recarga + 1); })
        .catch(function (e) { setMsg(e.message); });
    }
    function copiar(texto) { try { navigator.clipboard.writeText(texto).then(function () { setMsg('Copiado.'); }, function () { setMsg('Não foi possível copiar; selecione e copie manualmente.'); }); } catch (e) { setMsg('Não foi possível copiar; selecione e copie manualmente.'); } }

    // Chamadas feitas com a chave colada, exatamente como o sistema de conversa faria.
    function chamar(caminho, chave) {
      var t0 = performance.now();
      return fetch(BASE + caminho, { headers: chave ? { Authorization: 'Bearer ' + chave } : {} }).then(function (r) {
        return r.text().then(function (txt) { var j = null; try { j = JSON.parse(txt); } catch (e) { /* texto puro */ } return { status: r.status, json: j, ms: Math.round(performance.now() - t0) }; });
      }).catch(function () { return { status: 0, json: null, ms: Math.round(performance.now() - t0) }; });
    }
    var atual = ((p.empresas || []).filter(function (x) { return x.id === p.empresa; })[0]) || {};
    var mod = atual.modulos || { reservas: true, conhecimento: true };
    function testar() {
      var chave = chaveTeste.trim();
      var outra = (p.empresas || []).filter(function (l) { return l.id !== p.empresa; })[0];
      var d = hoje();
      var id = encodeURIComponent(p.empresa);
      var chamadas = { agente: chamar('/empresas/' + id + '/agente', chave) };
      if (mod.reservas) chamadas.disp = chamar('/empresas/' + id + '/disponibilidade?data=' + d + '&horario=20:00&pessoas=2', chave);
      chamadas.ctx = chamar('/empresas/' + id + '/contexto', chave);
      if (mod.conhecimento) chamadas.conh = chamar('/empresas/' + id + '/conhecimento', chave);
      chamadas.outra = outra ? chamar('/empresas/' + encodeURIComponent(outra.id) + '/agente', chave) : Promise.resolve(null);
      chamadas.semChave = chamar('/empresas/' + id + '/agente', '');
      var chaves = Object.keys(chamadas);
      setTestes(null); setAmostra(null);
      Promise.all(chaves.map(function (k) { return chamadas[k]; })).then(function (lista) {
        var r = {}; chaves.forEach(function (k, i) { r[k] = lista[i]; });
        var linhas = [
          { ok: r.agente.status === 200, titulo: 'Ler a configuração do agente desta empresa', status: r.agente.status, ms: r.agente.ms, detalhe: r.agente.status === 200 ? 'Recebeu o bloco completo, com nome do agente.' : r.agente.status === 401 ? 'Chave inválida, revogada ou de outra empresa.' : 'Resposta inesperada.' },
        ];
        if (r.disp) linhas.push({ ok: r.disp.status === 200, titulo: 'Consultar disponibilidade de mesas (hoje 20:00, 2 pessoas)', status: r.disp.status, ms: r.disp.ms, detalhe: r.disp.status === 200 ? 'Mesas livres devolvidas por ambiente.' : 'Falhou.' });
        linhas.push({ ok: r.ctx.status === 200 && !!(r.ctx.json && r.ctx.json.prompt), titulo: 'Ler o contexto completo do agente em uma chamada (one_contexto)', status: r.ctx.status, ms: r.ctx.ms, detalhe: r.ctx.status === 200 && r.ctx.json ? 'Prompt pronto com ' + r.ctx.json.prompt.length.toLocaleString('pt-BR') + ' caracteres.' : 'Falhou.' });
        if (r.conh) linhas.push({ ok: r.conh.status === 200, titulo: 'Ler a base de conhecimento (textos, tabelas e documentos)', status: r.conh.status, ms: r.conh.ms, detalhe: r.conh.status === 200 && r.conh.json ? r.conh.json.itens.length + ' item(ns) recebido(s).' : 'Falhou.' });
        if (r.outra) linhas.push({ ok: r.outra.status === 403, titulo: 'Isolamento: a chave NÃO pode acessar outra empresa', status: r.outra.status, ms: r.outra.ms, detalhe: r.outra.status === 403 ? 'Bloqueado, como esperado.' : 'ATENÇÃO: acesso indevido a outra empresa.' });
        linhas.push({ ok: r.semChave.status === 401, titulo: 'Sem chave, o acesso é negado', status: r.semChave.status, ms: r.semChave.ms, detalhe: r.semChave.status === 401 ? 'Bloqueado, como esperado.' : 'ATENÇÃO: acesso sem chave.' });
        setTestes(linhas);
        setAmostra({ agente: r.agente.json, disponibilidade: r.disp && r.disp.json, conhecimento: r.conh && r.conh.json, prompt: r.ctx.json && r.ctx.json.prompt });
      });
    }

    // Definições das functions do fluxo ONE para esta empresa (a chave fica como {{CHAVE_API}}: nunca é gravada aqui).
    function funcoesNico() {
      var o = origem.trim().replace(/\/$/, ''), id = p.empresa, auth = { Authorization: 'Bearer {{CHAVE_API}}' };
      var lista = [{
        name: 'one_contexto', method: 'GET', url: o + '/empresas/' + id + '/contexto', headers: auth,
        description: 'Traz do ONE o contexto completo do agente (nome, descrição, personalidade, habilidades, produtos, restrições, base de conhecimento) e um prompt de sistema pronto em `prompt`. Chame uma vez no início da conversa.',
        parameters: { type: 'object', properties: {}, required: [] },
      }];
      if (mod.conhecimento) {
        lista.push({
          name: 'one_buscar_conhecimento', method: 'GET', url: o + '/empresas/' + id + '/conhecimento/buscar?q={{consulta}}', headers: auth,
          description: 'Busca na base de conhecimento a informação que o cliente pediu (tabela de preços, horários, pagamento, regras). Devolve só o que interessa. Responda apenas com o que vier; se não vier nada, diga que vai confirmar com a equipe.',
          parameters: { type: 'object', properties: { consulta: { type: 'string', description: 'O assunto da pergunta, com as palavras do cliente (codificar para URL)' } }, required: ['consulta'] },
        });
      }
      if (mod.reservas) {
        lista.push({
          name: 'one_disponibilidade', method: 'GET', url: o + '/empresas/' + id + '/disponibilidade?data={{data}}&horario={{horario}}&pessoas={{pessoas}}', headers: auth,
          description: 'Consulta as mesas livres em uma data e horário, separadas por ambiente. Chame SEMPRE antes de oferecer ou registrar reserva. Quando a mesa vier com "descricao", use essa frase para explicar o local ao cliente, sem inventar detalhes.',
          parameters: { type: 'object', properties: { data: { type: 'string', description: 'AAAA-MM-DD' }, horario: { type: 'string', description: 'HH:MM' }, pessoas: { type: 'integer', minimum: 1 } }, required: ['data', 'horario', 'pessoas'] },
        });
        lista.push({
          name: 'one_reservar', method: 'POST', url: o + '/empresas/' + id + '/reservas', headers: Object.assign({ 'Content-Type': 'application/json', 'Idempotency-Key': '{{uuid_da_reserva}}' }, auth),
          description: "Registra a reserva. Só confirme ao cliente se a resposta tiver status 'confirmada'. Reenvie a MESMA Idempotency-Key se precisar repetir a chamada.",
          parameters: { type: 'object', properties: { data: { type: 'string' }, horario: { type: 'string' }, pessoas: { type: 'integer', minimum: 1 }, mesaId: { type: 'string', description: 'opcional' }, ambiente: { type: 'string', description: 'opcional' }, nomeCliente: { type: 'string', description: 'nome do cliente (envie sempre que tiver)' }, contato: { type: 'string', description: 'telefone ou e-mail do cliente (envie sempre que tiver)' }, observacao: { type: 'string', description: 'opcional, até 300 caracteres: só o que o cliente disse e importa para a reserva' } }, required: ['data', 'horario', 'pessoas'] },
          body: { data: '{{data}}', horario: '{{horario}}', pessoas: '{{pessoas}}', mesaId: '{{mesaId}}', ambiente: '{{ambiente}}', nomeCliente: '{{contato.nome}}', contato: '{{contato.telefone}}', observacao: '{{observacao}}' },
        });
      }
      return lista;
    }
    var fnico = funcoesNico();
    var privado = /127\.0\.0\.1|localhost|\[::1\]/.test(origem);
    var linhasEnd = [
      ['GET', base + '/agente', 'Lê o nome, a descrição, a personalidade, as habilidades, os produtos e as restrições do agente'],
      ['GET', base + '/recursos', 'Diz quais recursos esta empresa usa e quais endereços estão disponíveis'],
    ];
    if (mod.reservas) {
      linhasEnd.push(['GET', base + '/disponibilidade?data=AAAA-MM-DD&horario=HH:MM&pessoas=N', 'Devolve as mesas livres por ambiente']);
      linhasEnd.push(['POST', base + '/reservas', 'Registra a reserva (JSON com data, horario, pessoas, mesaId; cabeçalho Idempotency-Key)']);
    }
    if (mod.conhecimento) {
      linhasEnd.push(['GET', base + '/conhecimento', 'Lê todos os textos, tabelas (colunas e linhas) e documentos da base de conhecimento']);
      linhasEnd.push(['GET', base + '/conhecimento/ID_DO_ITEM/arquivo', 'Baixa o arquivo de um documento (o endereço vem no campo arquivo.url)']);
    }
    var exemplo = 'curl -H "Authorization: Bearer SUA_CHAVE" "' + base + '/agente"';
    return h('section', { className: 'painel k1-stack' },
      h('h2', null, 'API · conexão com o sistema de conversa'),
      h('div', { className: 'rotulo' }, 'Cada empresa tem a sua chave. Ela só acessa esta empresa.'),
      bloqueio && h('div', { className: 'erro', role: 'alert' }, bloqueio),
      !bloqueio && st && h('div', { className: 'k1-stack' },
        h('div', { className: 'k1-row' },
          h('span', { className: 'k1-pill k1-pill-' + (st.ativa ? 'concluida' : 'pendente') }, st.ativa ? 'Chave ativa' : 'Sem chave'),
          st.ativa && h('span', { className: 'mono' }, st.prefixo + '…'),
          st.ativa && h('span', { className: 'rotulo' }, 'criada em ' + fmt.instante(st.criadaEm)),
          !conf && h(K.Button, { onClick: st.ativa ? function () { setMsg(''); setConf('gerar'); } : gerar }, st.ativa ? 'Gerar nova chave' : 'Gerar chave'),
          !conf && st.ativa && h(K.Button, { variant: 'danger', onClick: function () { setMsg(''); setConf('revogar'); } }, 'Revogar')),
        conf && h('div', { className: 'k1-row', role: 'alert' },
          h('span', null, conf === 'gerar' ? 'Já existe uma chave ativa. Gerar outra invalida a atual e o sistema de conversa deixa de funcionar até receber a nova.' : 'Revogar a chave desta empresa? O sistema de conversa perde o acesso imediatamente.'),
          h(K.Button, { variant: 'danger', onClick: conf === 'gerar' ? gerar : revogar }, conf === 'gerar' ? 'Confirmar nova chave' : 'Confirmar revogação'),
          h(K.Button, { variant: 'ghost', onClick: function () { setConf(''); } }, 'Cancelar')),
        nova && h('div', { className: 'k1-stack', style: { background: 'var(--surface-sunken)', border: '1px solid var(--border-strong)', borderRadius: 8, padding: 12 } },
          h('div', { className: 'rotulo' }, 'Copie agora. Esta chave não será mostrada de novo.'),
          h('div', { className: 'k1-row' }, h('code', { className: 'mono', style: { wordBreak: 'break-all' } }, nova), h(K.Button, { variant: 'secondary', onClick: function () { copiar(nova); } }, 'Copiar'))),
        msg && h('div', { role: 'status', className: 'rotulo' }, msg)),

      h('div', { className: 'k1-stack', style: { borderTop: '1px solid var(--border)', paddingTop: 16 } },
        h('h2', null, 'Endereços desta empresa'),
        h('table', null, h('tbody', null, linhasEnd.map(function (l) { return h('tr', { key: l[1] }, h('td', { className: 'mono' }, l[0]), h('td', { className: 'mono', style: { wordBreak: 'break-all' } }, l[1]), h('td', { style: { color: 'var(--ink-muted)' } }, l[2])); }))),
        h('div', { className: 'k1-row' }, h('code', { className: 'mono', style: { fontSize: 12, wordBreak: 'break-all' } }, exemplo), h(K.Button, { variant: 'secondary', onClick: function () { copiar(exemplo); } }, 'Copiar exemplo'))),

      h('div', { className: 'k1-stack', style: { borderTop: '1px solid var(--border)', paddingTop: 16 } },
        h('h2', null, 'Conectar ao ChatFlow (fluxo ONE)'),
        h('div', { className: 'rotulo' }, 'Uma cópia do fluxo por empresa, cada uma com a chave desta empresa.'),
        h('div', { className: 'k1-stack', style: { background: 'var(--surface-sunken)', border: '1px solid var(--border-strong)', borderRadius: 8, padding: 12 } },
          h('div', null, h('b', null, 'Gatilho: '), 'toda conversa nova do cliente. (Para testar à mão, dá para usar uma mensagem com ', h('code', { className: 'mono' }, '#one'), '.)'),
          h('ol', { style: { margin: 0, paddingLeft: 20, fontSize: 13, color: 'var(--ink-muted)' } },
            h('li', null, 'No início de toda conversa, o fluxo chama one_contexto e recebe o prompt do agente pronto.'),
            h('li', null, 'A IA do ChatFlow responde ao cliente usando esse prompt.'),
            mod.conhecimento && h('li', null, 'Se o cliente pergunta preço, horário ou regra, a IA chama one_buscar_conhecimento.'),
            mod.reservas && h('li', null, 'Se quer reservar, a IA chama one_disponibilidade e depois one_reservar (com nome e contato do cliente).'))),
        h('label', { className: 'campo' }, h('span', { className: 'rotulo' }, 'Endereço público do ONE (o ChatFlow precisa conseguir acessar)'),
          h('input', { type: 'text', value: origem, 'aria-label': 'Endereço público do ONE', style: { maxWidth: 460 }, onChange: function (e) { setOrigem(e.target.value); } })),
        privado && h('div', { className: 'erro', role: 'alert' }, 'Este endereço só existe neste computador: o ChatFlow, que roda na nuvem, não consegue chamá-lo. Use o endereço público do ONE (servidor ou túnel) antes de configurar o fluxo.'),
        h('div', { className: 'k1-row' }, h(K.Button, { variant: 'secondary', onClick: function () { copiar(JSON.stringify(fnico, null, 2)); } }, 'Copiar todas as functions (JSON)'),
          h('span', { className: 'rotulo' }, fnico.length + ' function(s) · coloque a chave desta empresa no lugar de {{CHAVE_API}}')),
        fnico.map(function (fn) {
          return h('details', { key: fn.name },
            h('summary', { style: { cursor: 'pointer', fontSize: 13 } }, h('b', { className: 'mono' }, fn.name), ' · ' + fn.method),
            h('pre', { className: 'mono', style: { fontSize: 12, background: 'var(--surface-sunken)', padding: 12, borderRadius: 8, maxHeight: 260, overflow: 'auto', whiteSpace: 'pre-wrap', margin: '8px 0 0' } }, JSON.stringify(fn, null, 2)));
        })),

      h('div', { className: 'k1-stack', style: { borderTop: '1px solid var(--border)', paddingTop: 16 } },
        h('h2', null, 'Testar a API desta empresa'),
        h('div', { className: 'rotulo' }, 'Cole a chave da empresa. Os testes só leem dados; nenhuma reserva é criada.'),
        h('div', { className: 'k1-row' },
          h('input', { type: 'password', value: chaveTeste, autoComplete: 'off', placeholder: 'k1_…', 'aria-label': 'Chave da empresa para o teste', style: { minWidth: 360 }, onChange: function (e) { setChaveTeste(e.target.value); } }),
          h(K.Button, { disabled: !chaveTeste.trim(), onClick: testar }, 'Testar conexão')),
        testes && h('table', null,
          h('thead', null, h('tr', null, ['Resultado', 'Teste', 'Resposta', 'Detalhe'].map(function (c) { return h('th', { key: c }, c); }))),
          h('tbody', null, testes.map(function (l, i) { return h(Resultado, Object.assign({ key: i }, l)); }))),
        testes && h('div', { className: testes.every(function (l) { return l.ok; }) ? 'rotulo' : 'erro', role: 'status' }, testes.every(function (l) { return l.ok; }) ? 'Tudo certo: a API desta empresa está funcionando.' : 'Há testes que falharam. Veja o detalhe acima.'),
        amostra && amostra.agente && h('div', { className: 'k1-stack' },
          h('div', { className: 'rotulo' }, 'O que o sistema de conversa recebe ao ler o agente'),
          h('pre', { className: 'mono', style: { fontSize: 12, background: 'var(--surface-sunken)', padding: 12, borderRadius: 8, maxHeight: 280, overflow: 'auto', whiteSpace: 'pre-wrap', margin: 0 } }, JSON.stringify(amostra.agente, null, 2))),
        amostra && amostra.disponibilidade && h('div', { className: 'k1-stack' },
          h('div', { className: 'rotulo' }, 'O que ele recebe ao consultar a disponibilidade'),
          h('pre', { className: 'mono', style: { fontSize: 12, background: 'var(--surface-sunken)', padding: 12, borderRadius: 8, maxHeight: 220, overflow: 'auto', margin: 0 } }, JSON.stringify(amostra.disponibilidade, null, 2))),
        amostra && amostra.conhecimento && h('div', { className: 'k1-stack' },
          h('div', { className: 'rotulo' }, 'O que ele recebe ao ler a base de conhecimento'),
          h('pre', { className: 'mono', style: { fontSize: 12, background: 'var(--surface-sunken)', padding: 12, borderRadius: 8, maxHeight: 280, overflow: 'auto', whiteSpace: 'pre-wrap', margin: 0 } }, JSON.stringify(amostra.conhecimento, null, 2))),
        amostra && amostra.prompt && h('div', { className: 'k1-stack' },
          h('div', { className: 'k1-row' }, h('div', { className: 'rotulo' }, 'Prompt do agente montado pelo ONE (vem pronto em one_contexto)'), h(K.Button, { variant: 'secondary', onClick: function () { copiar(amostra.prompt); } }, 'Copiar prompt')),
          h('pre', { className: 'mono', style: { fontSize: 12, background: 'var(--surface-sunken)', padding: 12, borderRadius: 8, maxHeight: 320, overflow: 'auto', whiteSpace: 'pre-wrap', margin: 0 } }, amostra.prompt))));
  }

  // Workspaces do NicoChat (só o ADM, pelo painel): cada workspace_id vale para várias empresas, cada uma com a própria chave
  // de API e o próprio canal. O ADM cria o workspace e as empresas dentro dele.
  function Workspaces(p) {
    var sl = useState(null), lista = sl[0], setLista = sl[1];
    var sf = useState({ id: '', nome: '' }), f = sf[0], setF = sf[1];
    var sm = useState(''), msg = sm[0], setMsg = sm[1];
    var sn = useState({}), nomes = sn[0], setNomes = sn[1];
    var sr = useState(0), recarga = sr[0], setRecarga = sr[1];
    var sx = useState(''), confExcluir = sx[0], setConfExcluir = sx[1];
    useEffect(function () { api(p.token, 'GET', '/workspaces').then(setLista).catch(function (e) { setLista([]); setMsg(e.message); }); }, [p.token, recarga]);
    function recarregar() { setRecarga(recarga + 1); }
    var idTexto = f.id.trim();
    var idRuim = idTexto !== '' && !/^[A-Za-z0-9_.-]{1,64}$/.test(idTexto);
    function criar(ev) {
      ev.preventDefault();
      api(p.token, 'POST', '/workspaces', { id: idTexto, nome: f.nome }).then(function () { setF({ id: '', nome: '' }); setMsg('Workspace criado. Agora crie as empresas dele.'); recarregar(); }).catch(function (e) { setMsg(e.status === 409 ? 'Já existe um workspace com esse id.' : e.message); });
    }
    function criarEmpresa(w) {
      var nome = (nomes[w.id] || '').trim();
      api(p.token, 'POST', '/workspaces/' + encodeURIComponent(w.id) + '/empresas', { nome: nome }).then(function (l) { setNomes(Object.assign({}, nomes, (function () { var o = {}; o[w.id] = ''; return o; })())); setMsg('Empresa criada.'); recarregar(); p.aoMudar(l.id); }).catch(function (e) { setMsg(e.message); });
    }
    function excluir(w) { api(p.token, 'DELETE', '/workspaces/' + encodeURIComponent(w.id)).then(function () { setConfExcluir(''); setMsg('Workspace excluído.'); recarregar(); p.aoMudar(); }).catch(function (e) { setConfExcluir(''); setMsg(e.message); }); }
    return h('section', { className: 'painel k1-stack' },
      h('h2', null, 'Workspaces do ChatFlow'),
      h('span', { style: { fontSize: 12, color: 'var(--ink-muted)' } }, 'O id é o workspace_id que o ChatFlow envia ao abrir o painel no iFrame. Um workspace vale para várias empresas; cada empresa tem a própria chave de API e o próprio canal.'),
      lista && lista.length === 0 && h('div', { className: 'rotulo' }, 'Nenhum workspace ainda. Crie o primeiro abaixo.'),
      lista && lista.map(function (w) {
        return h('div', { key: w.id, className: 'k1-stack', style: { borderBottom: '1px solid var(--border)', paddingBottom: 12 } },
          h('div', { className: 'k1-row' }, h('strong', null, w.nome), h('span', { className: 'mono' }, w.id), h('span', { className: 'rotulo' }, w.empresas + (w.empresas === 1 ? ' empresa' : ' empresas'))),
          h('div', { className: 'k1-row' },
            h('input', { type: 'text', value: nomes[w.id] || '', maxLength: 60, placeholder: 'Nome da nova empresa', 'aria-label': 'Nome da nova empresa em ' + w.nome, onChange: function (e) { var o = {}; o[w.id] = e.target.value; setNomes(Object.assign({}, nomes, o)); setMsg(''); } }),
            h(K.Button, { disabled: !(nomes[w.id] || '').trim(), onClick: function () { criarEmpresa(w); } }, '+ Criar empresa'),
            w.empresas === 0 && (confExcluir === w.id
              ? [h(K.Button, { key: 'c', variant: 'danger', onClick: function () { excluir(w); } }, 'Confirmar exclusão'), h(K.Button, { key: 'n', variant: 'ghost', onClick: function () { setConfExcluir(''); } }, 'Cancelar')]
              : h(K.Button, { variant: 'danger', 'aria-label': 'Excluir workspace ' + w.nome, onClick: function () { setConfExcluir(w.id); } }, 'Excluir'))));
      }),
      h('form', { className: 'k1-row', onSubmit: criar },
        h('input', { type: 'text', className: 'mono', value: f.id, maxLength: 64, placeholder: 'workspace_id (ex.: 119255)', 'aria-label': 'workspace_id do ChatFlow', onChange: function (e) { setF(Object.assign({}, f, { id: e.target.value })); setMsg(''); } }),
        h('input', { type: 'text', value: f.nome, maxLength: 60, placeholder: 'nome do workspace', 'aria-label': 'Nome do workspace', onChange: function (e) { setF(Object.assign({}, f, { nome: e.target.value })); setMsg(''); } }),
        h(K.Button, { type: 'submit', disabled: !idTexto || idRuim || !f.nome.trim() }, '+ Criar workspace')),
      idRuim && h('div', { className: 'erro', role: 'alert' }, 'Use só letras, números, ponto, hífen ou sublinhado, sem espaços (até 64).'),
      msg && h('div', { className: /^(Workspace criado|Empresa criada|Workspace excluído)/.test(msg) ? 'rotulo' : 'erro', role: 'status' }, msg));
  }

  function NovaEmpresa(p) {
    var sa = useState(false), aberto = sa[0], setAberto = sa[1];
    var sv = useState(''), v = sv[0], setV = sv[1];
    var sr = useState(true), reservas = sr[0], setReservas = sr[1];
    var sk = useState(true), conh = sk[0], setConh = sk[1];
    var sm = useState(''), msg = sm[0], setMsg = sm[1];
    var sw = useState([]), workspaces = sw[0], setWorkspaces = sw[1];
    var sk2 = useState(''), ws = sk2[0], setWs = sk2[1];
    // ADM do painel escolhe o workspace; quem entrou pelo iFrame cria sempre no próprio (o servidor força).
    useEffect(function () {
      if (!aberto || !p.escolherWorkspace) return;
      api(p.token, 'GET', '/workspaces').then(function (l) { setWorkspaces(l); setWs(function (a) { return a || (l[0] && l[0].id) || ''; }); }).catch(function () {});
    }, [aberto]);
    function criar(ev) {
      ev.preventDefault();
      api(p.token, 'POST', '/empresas', Object.assign({ nome: v, modulos: { reservas: reservas, conhecimento: conh } }, p.escolherWorkspace && ws ? { workspace_id: ws } : {})).then(function (l) { setV(''); setMsg(''); setAberto(false); p.aoCriar(l.id); })
        .catch(function (e) { setMsg(e.message); });
    }
    if (!aberto) return h(K.Button, { variant: 'secondary', onClick: function () { setAberto(true); } }, '+ Nova empresa');
    return h('form', { className: 'k1-row', onSubmit: criar },
      h('input', { type: 'text', value: v, maxLength: 60, autoFocus: true, placeholder: 'Nome da empresa', 'aria-label': 'Nome da nova empresa', onChange: function (e) { setV(e.target.value); setMsg(''); } }),
      p.escolherWorkspace && workspaces.length > 0 && h('select', { value: ws, 'aria-label': 'Workspace da nova empresa', onChange: function (e) { setWs(e.target.value); } }, workspaces.map(function (w) { return h('option', { key: w.id, value: w.id }, w.nome + ' (' + w.id + ')'); })),
      h('label', { className: 'k1-row', style: { gap: 4, fontSize: 13 } }, h('input', { type: 'checkbox', checked: reservas, onChange: function (e) { setReservas(e.target.checked); } }), 'Reservas e mapa de mesas'),
      h('label', { className: 'k1-row', style: { gap: 4, fontSize: 13 } }, h('input', { type: 'checkbox', checked: conh, onChange: function (e) { setConh(e.target.checked); } }), 'Base de conhecimento'),
      h(K.Button, { type: 'submit', disabled: !v.trim() }, 'Criar'),
      h(K.Button, { variant: 'ghost', onClick: function () { setAberto(false); setMsg(''); } }, 'Cancelar'),
      msg && h('span', { className: 'erro', role: 'alert' }, msg));
  }

  // Configuração: equipe e gestor digitam a própria senha de novo (o servidor confere e guarda por 5 min); o ADM entra direto.
  function SenhaConfig(p) {
    var sv = useState(''), v = sv[0], setV = sv[1];
    var sm = useState(''), msg = sm[0], setMsg = sm[1];
    function conferir(e) {
      e.preventDefault();
      if (!p.sessaoUsuario) { if (v === p.token) { setV(''); p.aoLiberar(); } else { setMsg('Senha incorreta.'); } return; }
      api(p.token, 'POST', '/eu/reautenticar', { senha: v }).then(function () { setV(''); p.aoLiberar(); })
        .catch(function (er) { setMsg(er.status === 429 ? 'Muitas tentativas. Aguarde um minuto.' : 'Senha incorreta.'); });
    }
    return h('section', { className: 'painel k1-stack' },
      h('h2', null, 'Configuração protegida'),
      h('div', { className: 'rotulo' }, 'Digite novamente a sua senha para abrir esta aba.'),
      h('form', { className: 'k1-row', onSubmit: conferir },
        h('input', { type: 'password', value: v, autoComplete: 'current-password', 'aria-label': 'Sua senha', placeholder: 'Sua senha', onChange: function (e) { setV(e.target.value); setMsg(''); } }),
        h(K.Button, { type: 'submit', disabled: !v }, 'Abrir'),
        msg && h('span', { className: 'erro', role: 'alert' }, msg)));
  }

  var ROTULO_PAPEL = { equipe: 'Equipe', gestor: 'Gestor', adm: 'ADM' };

  // Tela Usuários (só ADM): cadastro individual com senha própria, camada e empresas liberadas.
  function Usuarios(p) {
    var fmt = R.useContext(Formato);
    var sl = useState(null), lista = sl[0], setLista = sl[1];
    var sm = useState(''), msg = sm[0], setMsg = sm[1];
    var sf = useState({ nome: '', email: '', papel: 'equipe', senha: '', empresas: [] }), f = sf[0], setF = sf[1];
    var sr = useState(0), recarga = sr[0], setRecarga = sr[1];
    var ss = useState(null), redef = ss[0], setRedef = ss[1]; // { id, senha }
    var fila = useFila();
    var sg = useState(false), salvando = sg[0], setSalvando = sg[1];
    useEffect(function () {
      var vivo = true;
      api(p.token, 'GET', '/usuarios').then(function (l) { if (vivo && !fila.pendentes()) setLista(l); }).catch(function (e) { setMsg(e.message); });
      return function () { vivo = false; };
    }, [p.token, recarga]);
    function mudar(campo, valor) { var n = Object.assign({}, f); n[campo] = valor; setF(n); }
    function alternarEmpresa(id) { mudar('empresas', f.empresas.indexOf(id) >= 0 ? f.empresas.filter(function (x) { return x !== id; }) : f.empresas.concat(id)); }
    function criar(ev) {
      ev.preventDefault(); setMsg('');
      api(p.token, 'POST', '/usuarios', f).then(function () { setF({ nome: '', email: '', papel: 'equipe', senha: '', empresas: [] }); setMsg('Usuário criado.'); setRecarga(recarga + 1); })
        .catch(function (e) { setMsg(e.message); });
    }
    function recarregar() { setRecarga(function (n) { return n + 1; }); }
    function atualizar(id, mudanca) {
      setMsg(''); setSalvando(true);
      setLista(function (l) { return l.map(function (u) { return u.id === id ? Object.assign({}, u, mudanca) : u; }); });
      fila.enviar(function () { return api(p.token, 'PATCH', '/usuarios/' + encodeURIComponent(id), mudanca); })
        .then(function (r) { if (r.ultimo) { setSalvando(false); recarregar(); } })
        .catch(function (e) { setMsg(e.message); if (e.ultimo) setSalvando(false); recarregar(); });
    }
    function alternarEmpresaDe(u, id) {
      var atual = u.empresas || [];
      atualizar(u.id, { empresas: atual.indexOf(id) >= 0 ? atual.filter(function (x) { return x !== id; }) : atual.concat(id) });
    }
    function redefinir(ev) {
      ev.preventDefault(); setMsg('');
      api(p.token, 'POST', '/usuarios/' + encodeURIComponent(redef.id) + '/senha', { senha: redef.senha })
        .then(function () { setRedef(null); setMsg('Senha redefinida. As sessões dessa pessoa foram encerradas.'); })
        .catch(function (e) { setMsg(e.message); });
    }
    var empresas = p.empresas || [];
    return h('section', { className: 'painel k1-stack' },
      h('h2', null, 'Usuários'),
      h('div', { className: 'rotulo' }, 'Cada pessoa entra com o próprio e-mail e senha. O histórico registra quem fez cada alteração.'),
      msg && h('div', { role: 'status', className: /criado|redefinida/.test(msg) ? 'rotulo' : 'erro' }, msg),
      salvando && h('div', { role: 'status', className: 'rotulo' }, 'Salvando…'),
      h('form', { className: 'k1-stack', onSubmit: criar },
        h('div', { className: 'k1-row' },
          h('input', { type: 'text', placeholder: 'Nome', value: f.nome, maxLength: 80, 'aria-label': 'Nome', onChange: function (e) { mudar('nome', e.target.value); } }),
          h('input', { type: 'email', placeholder: 'E-mail', value: f.email, 'aria-label': 'E-mail', autoComplete: 'off', onChange: function (e) { mudar('email', e.target.value); } }),
          h('select', { value: f.papel, 'aria-label': 'Camada', onChange: function (e) { mudar('papel', e.target.value); } },
            ['equipe', 'gestor', 'adm'].map(function (x) { return h('option', { key: x, value: x }, ROTULO_PAPEL[x]); })),
          h('input', { type: 'password', placeholder: 'Senha provisória (10+ caracteres)', value: f.senha, 'aria-label': 'Senha provisória', autoComplete: 'new-password', onChange: function (e) { mudar('senha', e.target.value); } })),
        f.papel !== 'adm' && h('div', { className: 'k1-row' }, h('span', { className: 'rotulo' }, 'Empresas liberadas:'),
          empresas.map(function (e) {
            return h('label', { key: e.id, className: 'k1-row', style: { gap: 4, fontSize: 13 } },
              h('input', { type: 'checkbox', checked: f.empresas.indexOf(e.id) >= 0, onChange: function () { alternarEmpresa(e.id); } }), e.nome);
          })),
        h(K.Button, { type: 'submit', disabled: !f.nome.trim() || !f.email.trim() || f.senha.length < 10 }, 'Criar usuário')),
      redef && h('form', { className: 'k1-row', onSubmit: redefinir },
        h('span', null, 'Nova senha para ' + redef.nome + ':'),
        h('input', { type: 'password', value: redef.senha, autoComplete: 'new-password', 'aria-label': 'Nova senha', onChange: function (e) { setRedef(Object.assign({}, redef, { senha: e.target.value })); } }),
        h(K.Button, { type: 'submit', disabled: redef.senha.length < 10 }, 'Redefinir'),
        h(K.Button, { variant: 'ghost', type: 'button', onClick: function () { setRedef(null); } }, 'Cancelar')),
      lista && lista.length === 0 && h(K.EmptyState, null, 'Nenhum usuário ainda. Crie o primeiro ADM acima.'),
      lista && lista.length > 0 && h('table', null,
        h('thead', null, h('tr', null, ['Nome', 'E-mail', 'Camada', 'Empresas', 'Último acesso', ''].map(function (c, i) { return h('th', { key: i }, c); }))),
        h('tbody', null, lista.map(function (u) {
          return h('tr', { key: u.id, style: u.ativo ? undefined : { opacity: 0.55 } },
            h('td', null, u.nome + (u.ativo ? '' : ' (inativo)')),
            h('td', { className: 'mono', style: { fontSize: 12 } }, u.email),
            h('td', null, h('select', { value: u.papel, 'aria-label': 'Camada de ' + u.nome, onChange: function (e) { atualizar(u.id, { papel: e.target.value }); } },
              ['equipe', 'gestor', 'adm'].map(function (x) { return h('option', { key: x, value: x }, ROTULO_PAPEL[x]); }))),
            h('td', null, u.papel === 'adm' ? 'Todas' : empresas.map(function (e) {
              return h('label', { key: e.id, className: 'k1-row', style: { gap: 4, fontSize: 12 } },
                h('input', { type: 'checkbox', checked: (u.empresas || []).indexOf(e.id) >= 0, onChange: function () { alternarEmpresaDe(u, e.id); } }), e.nome);
            })),
            h('td', { className: 'mono', style: { fontSize: 12 } }, u.ultimoLogin ? fmt.instante(u.ultimoLogin) : 'nunca'),
            h('td', null, h('div', { className: 'k1-row' },
              h(K.Button, { variant: 'secondary', onClick: function () { atualizar(u.id, { ativo: !u.ativo }); } }, u.ativo ? 'Desativar' : 'Ativar'),
              h(K.Button, { variant: 'ghost', onClick: function () { setRedef({ id: u.id, nome: u.nome, senha: '' }); } }, 'Redefinir senha'))));
        }))));
  }

  // Minha conta: o usuário troca a própria senha.
  function MinhaConta(p) {
    var sa = useState(false), aberto = sa[0], setAberto = sa[1];
    var sv = useState({ atual: '', nova: '' }), v = sv[0], setV = sv[1];
    var sm = useState(''), msg = sm[0], setMsg = sm[1];
    function trocar(ev) {
      ev.preventDefault();
      api(p.token, 'POST', '/eu/senha', v).then(function () { setV({ atual: '', nova: '' }); setMsg('Senha alterada.'); setAberto(false); })
        .catch(function (e) { setMsg(e.message); });
    }
    if (!aberto) return h(K.Button, { variant: 'ghost', onClick: function () { setAberto(true); setMsg(''); } }, 'Minha senha');
    return h('form', { className: 'k1-row', onSubmit: trocar },
      h('input', { type: 'password', placeholder: 'Senha atual', value: v.atual, 'aria-label': 'Senha atual', autoComplete: 'current-password', onChange: function (e) { setV(Object.assign({}, v, { atual: e.target.value })); } }),
      h('input', { type: 'password', placeholder: 'Nova senha (10+)', value: v.nova, 'aria-label': 'Nova senha', autoComplete: 'new-password', onChange: function (e) { setV(Object.assign({}, v, { nova: e.target.value })); } }),
      h(K.Button, { type: 'submit', disabled: !v.atual || v.nova.length < 10 }, 'Trocar'),
      h(K.Button, { variant: 'ghost', type: 'button', onClick: function () { setAberto(false); } }, 'Cancelar'),
      msg && h('span', { className: 'erro', role: 'alert' }, msg));
  }

  // Ambiente de teste (TASK-010): a tarja vermelha fica em todas as telas do teste, inclusive a de acesso, e não fecha.
  // Os links entre os ambientes levam só workspace_id e user_email (nunca token ou senha) e navegam na própria janela,
  // porque o painel está dentro do iFrame do NicoChat. Cada ambiente tem a própria sessão: ao trocar, pede o login de novo.
  function urlDoOutroAmbiente(base, workspace, email) {
    try {
      var u = new URL(base);
      if (workspace) u.searchParams.set('workspace_id', workspace);
      if (workspace && email) u.searchParams.set('user_email', email);
      return u.href;
    } catch (e) { return base; }
  }
  var ESTILO_TARJA = { position: 'sticky', top: 0, zIndex: 10000, background: '#b71c1c', color: '#fff', padding: '8px 16px', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12, font: '600 13px/20px var(--font-sans)' };
  var ESTILO_LINK_TARJA = { background: '#fff', color: '#b71c1c', padding: '4px 12px', borderRadius: 6, textDecoration: 'none', font: '600 13px/20px var(--font-sans)' };
  // Versão: rodapé em todas as telas e comparação com o outro ambiente (GET /api/versao, com CORS pela lista de origens do outro lado).
  function textoVersao(v) { return v && v.versao ? 'v' + v.versao + ' · ' + v.commit : ''; }
  function compararVersoes(local, outra, nomeOutro) {
    if (outra === undefined) return 'comparando versões…';
    if (!local || !outra || !local.commit || !outra.commit || local.commit === 'desconhecido' || outra.commit === 'desconhecido') return 'não foi possível comparar as versões';
    if (local.commit === outra.commit) return nomeOutro + ' na mesma versão';
    var a = Date.parse(local.dataCommit), b = Date.parse(outra.dataCommit);
    if (isNaN(a) || isNaN(b)) return 'versões diferentes entre teste e produção';
    var producaoAntiga = nomeOutro === 'produção' ? b < a : a < b;
    return producaoAntiga ? 'produção desatualizada' : 'produção mais nova que o teste';
  }
  function useVersaoDoOutro(urlOutro) {
    var s = useState(undefined), v = s[0], setV = s[1];
    useEffect(function () {
      setV(undefined);
      if (!urlOutro) return;
      var vivo = true, ctl = typeof AbortController === 'function' ? new AbortController() : null;
      var t = setTimeout(function () { if (ctl) ctl.abort(); }, 8000);
      fetch(new URL('/api/versao', urlOutro).href, ctl ? { signal: ctl.signal } : {})
        .then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; })
        .then(function (j) { clearTimeout(t); if (vivo) setV(j && j.commit ? j : null); });
      return function () { vivo = false; clearTimeout(t); };
    }, [urlOutro]);
    return v;
  }
  function TarjaTeste(p) {
    return h('div', { role: 'status', 'data-ambiente': 'teste', style: ESTILO_TARJA },
      h('strong', null, 'AMBIENTE DE TESTE'),
      h('span', { style: { flex: '1 1 240px', fontWeight: 400 } }, 'Os dados aqui não são os reais: o que você mudar não vai para a produção.'),
      h('span', { 'data-comparacao': 'versao', style: { flex: '1 1 100%', fontWeight: 400, fontSize: 12 } },
        'Teste ' + (textoVersao(p.versao) || 'desconhecida') + (p.urlProducao ? ' · Produção ' + (p.versaoOutro ? textoVersao(p.versaoOutro) : p.versaoOutro === undefined ? '…' : 'indisponível') + ' · ' : ' · ') + compararVersoes(p.versao, p.versaoOutro, 'produção')),
      p.urlProducao && h('a', { href: urlDoOutroAmbiente(p.urlProducao, p.workspace, p.email), target: '_self', style: ESTILO_LINK_TARJA }, 'Voltar para produção'));
  }

  function App() {
    var st = useState(lerToken()), token = st[0], setToken = st[1];
    var sl = useState(null), empresas = sl[0], setEmpresas = sl[1];
    var sa = useState(null), empresa = sa[0], setEmpresa = sa[1];
    var sb = useState('Workspace'), aba = sb[0], setAba = sb[1];
    var smi = useState({}), miaPorEmpresa = smi[0], setMiaPorEmpresa = smi[1]; // empresa -> MIA ligada? (a aba MIA só aparece nas empresas em que o ADM ligou o módulo)
    var si = useState(null), eu = si[0], setEu = si[1]; // { papel, nome, ... } vindo do servidor; null enquanto carrega
    var sx = useState(false), cfgLiberada = sx[0], setCfgLiberada = sx[1];
    var sam = useState({ ambiente: 'producao' }), amb = sam[0], setAmb = sam[1]; // vindo de GET /api/ambiente
    useEffect(function () {
      var vivo = true;
      fetch(BASE + '/api/ambiente', token ? { headers: { Authorization: 'Bearer ' + token } } : {})
        .then(function (r) { return r.ok ? r.json() : null; }).then(function (j) { if (vivo && j && j.ambiente) setAmb(j); }).catch(function () {});
      return function () { vivo = false; };
    }, [token]);
    useEffect(function () {
      setEu(null);
      if (!token) return;
      var vivo = true;
      api(token, 'GET', '/eu').then(function (r) { if (vivo) setEu(r); }).catch(function () { if (vivo) setEu({ papel: 'equipe', id: null }); });
      return function () { vivo = false; };
    }, [token]);
    var papelEu = eu ? eu.papel : null;
    var ehAdm = papelEu === 'adm' || papelEu === 'integracao';
    useEffect(function () {
      if (!token || !empresa || !eu || !window.ChatFlowMia) return;
      var vivo = true;
      api(token, 'GET', '/empresas/' + encodeURIComponent(empresa) + '/mia/estado')
        .then(function (r) { if (vivo) setMiaPorEmpresa(function (m) { var n = Object.assign({}, m); n[empresa] = Boolean(r.ativo); return n; }); }).catch(function () {});
      return function () { vivo = false; };
    }, [token, empresa, eu]);
    var sessaoUsuario = Boolean(eu && eu.id);
    useEffect(function () {
      if (!token) return;
      api(token, 'GET', '/empresas').then(function (l) { setEmpresas(l); setEmpresa(function (a) { return a || (l[0] && l[0].id); }); })
        .catch(function () { gravarToken(''); setToken(''); });
    }, [token]);
    function aposExcluir() { api(token, 'GET', '/empresas').then(function (l) { setEmpresas(l); setEmpresa(l[0] ? l[0].id : null); setAba('Workspace'); }).catch(function () {}); }
    function recarregarEmpresas() { api(token, 'GET', '/empresas').then(setEmpresas).catch(function () {}); }
    // depois de criar ou excluir workspace e empresas pela aba Workspaces
    function aposMudarWorkspaces() { api(token, 'GET', '/empresas').then(function (l) { setEmpresas(l); setEmpresa(function (a) { return l.some(function (x) { return x.id === a; }) ? a : (l[0] && l[0].id) || null; }); }).catch(function () {}); }
    var sv = useState(null), ver = sv[0], setVer = sv[1]; // versão deste ambiente
    useEffect(function () {
      fetch(BASE + '/api/versao').then(function (r) { return r.ok ? r.json() : null; }).then(setVer).catch(function () {});
    }, []);
    var urlOutro = amb.ambiente === 'teste' ? amb.urlProducao : amb.urlTeste;
    var versaoOutro = useVersaoDoOutro(urlOutro);
    var wsAtual = ((empresas || []).filter(function (l) { return l.id === empresa; })[0] || {}).workspaceId || (PARAMS_ACESSO && PARAMS_ACESSO.workspace) || '';
    var emailAtual = (PARAMS_ACESSO && PARAMS_ACESSO.email) || (eu && eu.email) || '';
    var rodape = h('div', { 'data-rodape': 'versao', className: 'rotulo', style: { textAlign: 'center', padding: '12px 0', textTransform: 'none' } }, textoVersao(ver) || 'versão desconhecida');
    var comTarja = function (el) { return h(R.Fragment, null, amb.ambiente === 'teste' && h(TarjaTeste, { urlProducao: amb.urlProducao, workspace: wsAtual, email: emailAtual, versao: ver, versaoOutro: versaoOutro }), el, rodape); };
    if (!token || !empresas) return comTarja(token ? h('div', { className: 'pagina' }, h(K.EmptyState, null, 'Carregando…')) : h(PARAMS_ACESSO ? AcessoNico : Login, { teste: amb.ambiente === 'teste', onEntrar: function (t, l) { setToken(t); setEmpresas(l); setEmpresa(l[0] && l[0].id); } }));
    var nome = (empresas.filter(function (l) { return l.id === empresa; })[0] || {}).nome || '';
    if (empresas.length === 0) {
      return comTarja(h('div', null,
        h(TopoComTema, { logoSrc: 'logo-chatflow.png', brandSub: 'Painel', unit: '', modules: ['Atendimento', 'Estrutura de Negócio'], active: 'Atendimento', user: (eu && eu.nome) || lerOperador() || 'Equipe', initials: ((eu && eu.nome) || lerOperador() || 'EQ').slice(0, 2).toUpperCase() }),
        h('main', { className: 'pagina' },
          h('h1', null, 'Nenhuma empresa'),
          h(K.EmptyState, null, ehAdm || !sessaoUsuario ? 'Crie o primeiro workspace e a primeira empresa para começar.' : 'Nenhuma empresa liberada para você. Peça ao ADM.'),
          ehAdm && !PARAMS_ACESSO && h(Workspaces, { token: token, aoMudar: aposMudarWorkspaces }),
          h('div', { className: 'k1-row' },
            (ehAdm || !sessaoUsuario) && h(NovaEmpresa, { escolherWorkspace: ehAdm && !PARAMS_ACESSO, token: token, aoCriar: function (id) { api(token, 'GET', '/empresas').then(function (l) { setEmpresas(l); setEmpresa(id); setAba('Configuração'); }); } }),
            h(K.Button, { variant: 'ghost', onClick: function () { if (sessaoUsuario) { api(token, 'POST', '/logout').catch(function () {}); } gravarToken(''); gravarOperador(''); setToken(''); setEmpresas(null); setCfgLiberada(false); } }, 'Sair')))));
    }
    var modAtual = (empresas.filter(function (l) { return l.id === empresa; })[0] || {}).modulos || { reservas: true, conhecimento: true };
    var abas = [].concat(modAtual.reservas ? ['Workspace', 'Mapa de mesas'] : [], ['Configuração', 'Agentes'], modAtual.conhecimento ? ['Conhecimento'] : [], (ehAdm ? ['API'] : []), (papelEu && papelEu !== 'equipe' ? ['Histórico'] : []), (ehAdm ? ['Usuários'] : []), (ehAdm && !PARAMS_ACESSO ? ['Workspaces'] : []), (window.ChatFlowMia && miaPorEmpresa[empresa] ? ['MIA'] : []));
    var abaAtual = abas.indexOf(aba) >= 0 ? aba : abas[0];
    var tela = abaAtual === 'Workspace' ? Reservas : abaAtual === 'Mapa de mesas' ? Mapa : abaAtual === 'Configuração' ? Configuracao : abaAtual === 'Histórico' ? Historico : abaAtual === 'API' ? ApiEmpresa : abaAtual === 'Usuários' ? Usuarios : abaAtual === 'Workspaces' ? Workspaces : abaAtual === 'Conhecimento' ? Conhecimento : abaAtual === 'MIA' ? Mia : Agentes;
    return comTarja(h('div', null,
      h(TopoComTema, { logoSrc: 'logo-chatflow.png', brandSub: 'Painel', unit: nome, modules: modAtual.reservas ? ['Atendimento', 'Estrutura de Negócio'] : ['Atendimento'], active: modAtual.reservas && ['Workspace', 'Mapa de mesas', 'Configuração'].indexOf(abaAtual) >= 0 ? 'Estrutura de Negócio' : 'Atendimento', user: (eu && eu.nome) || lerOperador() || 'Equipe', initials: ((eu && eu.nome) || lerOperador() || 'EQ').slice(0, 2).toUpperCase() }),
      h(K.Tabs, { items: abas, value: abaAtual, onChange: setAba }),
      h('main', { className: tela === Mapa ? 'pagina pagina-mapa' : 'pagina' },
        h('div', { className: 'k1-row' }, h('h1', null, abaAtual + ' · ' + nome),
          h('div', { style: { maxWidth: '100%', overflowX: 'auto' } }, h(K.Segmented, { items: empresas.map(function (l) { return l.nome; }), value: nome, onChange: function (n) { var l = empresas.filter(function (x) { return x.nome === n; })[0]; if (l) setEmpresa(l.id); } })),
          (ehAdm || !sessaoUsuario) && h(NovaEmpresa, { escolherWorkspace: ehAdm && !PARAMS_ACESSO, token: token, aoCriar: function (id) { api(token, 'GET', '/empresas').then(function (l) { setEmpresas(l); setEmpresa(id); setAba('Configuração'); }); } }),
          amb.ambiente !== 'teste' && ehAdm && amb.urlTeste && h('a', { href: urlDoOutroAmbiente(amb.urlTeste, wsAtual, emailAtual), target: '_self', className: 'rotulo', style: { textDecoration: 'underline' } }, 'Ambiente de teste'),
          amb.ambiente !== 'teste' && ehAdm && amb.urlTeste && h('span', { className: 'rotulo', 'data-comparacao': 'versao' }, compararVersoes(ver, versaoOutro, 'teste')),
          sessaoUsuario && h(MinhaConta, { token: token }),
          h(K.Button, { variant: 'ghost', onClick: function () { if (sessaoUsuario) { api(token, 'POST', '/logout').catch(function () {}); } gravarToken(''); gravarOperador(''); setToken(''); setEmpresas(null); setCfgLiberada(false); } }, 'Sair')),
        h(FormatosEmpresa, { key: empresa, empresa: empresa, token: token },
          h(abaAtual === 'Configuração' && !ehAdm && !cfgLiberada ? SenhaConfig : tela, { sessaoUsuario: sessaoUsuario, podeExcluir: Boolean(papelEu) && papelEu !== 'equipe', podeMembros: papelEu === 'gestor' || ehAdm || papelEu === 'cliente', ehAdm: ehAdm, papel: papelEu, aoMiaMudar: function (ativo) { setMiaPorEmpresa(function (m) { var n = Object.assign({}, m); n[empresa] = ativo; return n; }); }, aoLiberar: function () { setCfgLiberada(true); }, token: token, empresa: empresa, empresas: empresas, aoRenomear: recarregarEmpresas, aoMudar: aposMudarWorkspaces, aoExcluir: aposExcluir, key: abaAtual + empresa })))));
  }

  ReactDOM.createRoot(document.getElementById('root')).render(h(App));
})();
