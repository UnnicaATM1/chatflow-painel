// Teste diferencial (não faz parte do npm test): mesmo roteiro de requisições contra o servidor JS e o binário Rust; compara status, cabeçalhos
// relevantes e corpo (normalizando o que muda sozinho: boot, quando, chave gerada, datas de criação).
const { spawn } = require('node:child_process');
const net = require('node:net');
const path = require('node:path');
const RAIZ = path.join(__dirname, '..');
// Binário Rust: CHATFLOW_RUST ou o build release do workspace (cargo build --release dentro de rust/).
const RUST = process.env.CHATFLOW_RUST || path.join(RAIZ, 'rust', 'target', 'release', process.platform === 'win32' ? 'one-node.exe' : 'one-node');

const livre = () => new Promise((r) => { const s = net.createServer().listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); });
// Uso: node tests/diferencial-rust.js   (precisa do binário Rust compilado). Sai com código 1 se houver diferença.
async function subir(cmd) {
  const porta = await livre();
  const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, PORT: String(porta), CHATFLOW_DEMO: '1', CHATFLOW_TOKEN_CLIENTE: 'tcl', CHATFLOW_TOKEN_INTEGRACAO: 'ti', CHATFLOW_TOKEN_CHAT: 'tc', CHATFLOW_ADMIN_SENHA: 'adm-1', CHATFLOW_AMBIENTE: 'Producao', CHATFLOW_URL_TESTE: 'https://u:s@Teste.Exemplo.invalid:443/app/?x=1#y' };
  const f = spawn(cmd[0], cmd.slice(1), { env, cwd: RAIZ, stdio: ['ignore', 'ignore', 'inherit'] });
  for (let i = 0; i < 200; i++) { try { if ((await fetch(`http://127.0.0.1:${porta}/saude`)).status === 200) break; } catch {} await new Promise((r) => setTimeout(r, 25)); }
  return { base: `http://127.0.0.1:${porta}`, parar: () => f.kill() };
}

const T = { cl: 'tcl', int: 'ti', chat: 'tc' };
const pdf = Buffer.from('%PDF-1.4 fake').toString('base64');
const roteiro = [
  ['GET', '/saude'], ['GET', '/api/versao'], ['GET', '/api/ambiente'], ['GET', '/api/ambiente', { t: 'x' }], ['GET', '/api/ambiente', { t: T.cl }], ['GET', '/api/ambiente', { t: T.int }], ['GET', '/empresas'], ['GET', '/empresas', { t: 'x' }], ['GET', '/empresas', { t: T.cl }],
  ['GET', '/empresas/empresa_1/estrutura', { t: T.cl }], ['GET', '/empresas/empresa_1/agente', { t: T.chat }],
  ['GET', '/empresas/%E0%A4%A/agente', { t: T.chat }], ['GET', '/empresas/empresa_9/agente', { t: T.chat }],
  ['PATCH', '/empresas/empresa_1/agente', { t: T.cl, b: { campos: { descricao: 'Nova descrição', habilidades: 'x' } } }],
  ['PATCH', '/empresas/empresa_1/agente', { t: T.cl, b: { campo: 'nome', valor: 'Bia' } }],
  ['PATCH', '/empresas/empresa_1/agente', { t: T.cl, b: { campos: {} } }],
  ['PATCH', '/empresas/empresa_1/agente', { t: T.cl, b: { campos: { descricao: 5 } } }],
  ['PATCH', '/empresas/empresa_1/agente', { t: T.cl, b: { campos: { zzz: 'a' } } }],
  ['PATCH', '/empresas/empresa_1/agente', { t: T.cl, b: {} }],
  ['PATCH', '/empresas/empresa_1/agente', { t: T.chat, b: { campo: 'nome', valor: 'x' } }],
  ['PATCH', '/empresas/empresa_1/agente', { t: T.int, b: { campos: { personalidade: 'é'.repeat(2001) } } }],
  ['GET', '/empresas/empresa_1/disponibilidade?data=2026-11-20&horario=20:00&pessoas=2', { t: T.chat }],
  ['GET', '/empresas/empresa_1/disponibilidade?data=2026-11-20&horario=20:00&pessoas=2.0', { t: T.chat }],
  ['GET', '/empresas/empresa_1/disponibilidade?data=2026-11-20&horario=20:00&pessoas=0', { t: T.chat }],
  ['GET', '/empresas/empresa_1/disponibilidade?data=2026-11-20&horario=20:00&pessoas=2&ignorar=', { t: T.chat }], ['GET', '/empresas/empresa_1/disponibilidade?data=2026-11-20&horario=20:00&pessoas=2&ignorar=1', { t: T.chat }],
  ['DELETE', '/empresas/empresa_1/reservas/', { t: T.cl }], ['DELETE', '/empresas/empresa_1/reservas/%E0', { t: T.cl }], ['DELETE', '/empresas/empresa_1/reservas/22222222', { t: T.cl }],
  ['GET', '/empresas/empresa_1/disponibilidade?data=2026-02-30&horario=20:00&pessoas=2', { t: T.chat }],
  ['POST', '/empresas/empresa_1/reservas', { t: T.chat, b: { data: '2026-11-20', horario: '20:00', pessoas: 2, ambiente: 'salao', nomeCliente: ' Ana ', contato: '+55 11 9' }, h: { 'idempotency-key': 'a1' } }],
  ['POST', '/empresas/empresa_1/reservas', { t: T.chat, b: { data: '2026-11-20', horario: '20:00', pessoas: 2, ambiente: 'salao' }, h: { 'idempotency-key': 'a1' } }],
  ['POST', '/empresas/empresa_1/reservas', { t: T.chat, b: { data: '2026-11-20', horario: '20:00', pessoas: 2, ambiente: 'salao', mesaId: 'S1' }, h: { 'idempotency-key': 'a2' } }],
  ['POST', '/empresas/empresa_1/reservas', { t: T.chat, b: { data: '2026-11-20', horario: '20:00', pessoas: 5, ambiente: 'salao' }, h: { 'idempotency-key': 'a3' } }],
  ['POST', '/empresas/empresa_1/reservas', { t: T.chat, b: { data: '2026-11-20', horario: '20:00', pessoas: 6, ambiente: 'salao' }, h: { 'idempotency-key': 'a4' } }],
  ['POST', '/empresas/empresa_1/reservas', { t: T.chat, b: { data: '2026-11-20', horario: '20:00', pessoas: 4.5 }, h: { 'idempotency-key': 'a5' } }],
  ['POST', '/empresas/empresa_1/reservas', { t: T.chat, b: { data: '2026-11-20', horario: '20:00', pessoas: 2, nomeCliente: 7 }, h: { 'idempotency-key': 'a6' } }],
  ['POST', '/empresas/empresa_1/reservas', { t: T.chat, b: { data: '2026-11-20', horario: '20:00', pessoas: 2, ambiente: 'nao-existe' }, h: { 'idempotency-key': 'a7' } }],
  ['POST', '/empresas/empresa_1/reservas', { t: T.chat, b: { data: '20/11', horario: '20:00', pessoas: 2 }, h: { 'idempotency-key': 'a8' } }],
  ['POST', '/empresas/empresa_1/reservas', { t: T.chat, b: { data: '2026-11-20', horario: '20:00', pessoas: 2 } }],
  ['POST', '/empresas/empresa_1/reservas', { t: T.chat, raw: '{ruim', h: { 'idempotency-key': 'a9' } }],
  ['POST', '/empresas/empresa_1/reservas', { t: T.chat, b: { data: '2026-11-22', horario: '20:00', pessoas: 2, observacao: 'x'.repeat(301) }, h: { 'idempotency-key': 'o0' } }],
  ['POST', '/empresas/empresa_1/reservas', { t: T.chat, b: { data: '2026-11-22', horario: '20:00', pessoas: 2, observacao: 5 }, h: { 'idempotency-key': 'o1' } }],
  ['POST', '/empresas/empresa_1/reservas', { t: T.chat, b: { data: '2026-11-22', horario: '20:00', pessoas: 2, nomeCliente: 'Bia', observacao: '  Aniversário\n com "criança"  ' }, h: { 'idempotency-key': 'o2' } }],
  ['GET', '/empresas/empresa_1/mapa?data=2026-11-22&horario=20:00', { t: T.cl }],
  ...['2026-11-20', '2026-11-21', '2026-11-22', '2026-11-23', '2024-02-29', '2026-02-29', '0099-01-01', '20/11', '', '2026-11-21&data=2026-11-20']
    .map((desde) => ['GET', '/empresas/empresa_1/reservas?a_partir_de=' + desde, { t: T.cl }]),
  ['GET', '/empresas/empresa_1/reservas', { t: T.cl }], ['GET', '/empresas/empresa_1/reservas?data=2026-11-20', { t: T.cl }],
  ['GET', '/empresas/empresa_1/mapa?data=2026-11-20&horario=20:30', { t: T.cl }], ['GET', '/empresas/empresa_1/mapa?data=2026-11-20', { t: T.cl }],
  ['PATCH', '/empresas/empresa_1/reservas/{R1}', { t: T.cl, b: { pessoas: 3 } }], ['PATCH', '/empresas/empresa_1/reservas/{R1}', { t: T.cl, b: { horario: '21:00', mesaId: 'S2' } }],
  ['PATCH', '/empresas/empresa_1/reservas/{R1}', { t: T.cl, b: { pessoas: null } }], ['PATCH', '/empresas/empresa_1/reservas/{R1}', { t: T.cl, b: { data: 'x' } }],
  ['PATCH', '/empresas/empresa_1/reservas/99', { t: T.cl, b: { pessoas: 3 } }], ['PATCH', '/empresas/empresa_1/reservas/abc', { t: T.cl, b: { pessoas: 3 } }],
  ['PATCH', '/empresas/empresa_1/reservas/{R1}', { t: T.cl, b: { observacao: 'Mesa perto da saída' } }], ['PATCH', '/empresas/empresa_1/reservas/{R1}', { t: T.cl, b: { observacao: '' } }],
  ['DELETE', '/empresas/empresa_1/reservas/{R1}', { t: T.cl }], ['PATCH', '/empresas/empresa_1/reservas/{R1}', { t: T.cl, b: { pessoas: 2 } }],
  ['PATCH', '/empresas/empresa_1/reservas/{R1}', { t: T.cl, b: { status: 'confirmada' }, h: { 'x-operador': 'Mari%C3%A1' } }],
  ['GET', '/empresas/empresa_1/historico', { t: T.cl }], ['GET', '/empresas/empresa_1/historico?entidade=reserva&id={R1}&limite=2', { t: T.cl }],
  ['POST', '/empresas/empresa_1/historico/6/desfazer', { t: T.cl }], ['POST', '/empresas/empresa_1/historico/6/desfazer', { t: T.cl }], ['POST', '/empresas/empresa_1/historico/xx/desfazer', { t: T.cl }],
  ['POST', '/empresas', { t: T.cl, b: { nome: 'Oficina Sul', modulos: { reservas: false } } }], ['POST', '/empresas', { t: T.cl, b: { nome: 'oficina sul' } }],
  ['POST', '/empresas', { t: T.cl, b: { nome: '' } }], ['POST', '/empresas', { t: T.cl, b: { nome: 'Z', modulos: { x: true } } }], ['POST', '/empresas', { t: T.cl, b: { nome: 'Z', modulos: { reservas: 'sim' } } }],
  ['PATCH', '/empresas/empresa_4', { t: T.cl, b: { nome: 'Oficina Norte' } }],
  ['PATCH', '/empresas/empresa_4/modulos', { t: T.cl, b: { conhecimento: false } }], ['PATCH', '/empresas/empresa_4/modulos', { t: T.cl, b: {} }],
  ['GET', '/empresas/empresa_4/reservas', { t: T.cl }], ['GET', '/empresas/empresa_4/recursos', { t: T.chat }], ['GET', '/empresas/empresa_1/recursos', { t: T.chat }],
  ['POST', '/empresas/empresa_1/ambientes', { t: T.cl, b: { nome: 'Varanda' } }], ['POST', '/empresas/empresa_1/ambientes', { t: T.cl, b: { nome: 'varanda' } }],
  ['POST', '/empresas/empresa_1/mesas', { t: T.cl, b: { ambiente: 'Varanda', capacidade: 8 } }], ['POST', '/empresas/empresa_1/mesas', { t: T.cl, b: { ambiente: 'Varanda', capacidade: 0 } }],
  ['POST', '/empresas/empresa_1/mesas', { t: T.cl, b: { ambiente: 'x', capacidade: 2 } }],
  ['PATCH', '/empresas/empresa_1/mesas/S2', { t: T.cl, b: { descricao: '  Encostada na parede do bar, com visão para a entrada  ' } }], ['PATCH', '/empresas/empresa_1/mesas/S2', { t: T.cl, b: { descricao: 'á'.repeat(151) } }], ['PATCH', '/empresas/empresa_1/mesas/S2', { t: T.cl, b: { descricao: 'a\nb' } }], ['PATCH', '/empresas/empresa_1/mesas/S2', { t: T.cl, b: { descricao: null } }],
  ['POST', '/empresas/empresa_1/mesas', { t: T.cl, b: { ambiente: 'Varanda', capacidade: 2, descricao: 'Perto da área verde' } }], ['POST', '/empresas/empresa_1/mesas', { t: T.cl, b: { ambiente: 'Varanda', capacidade: 2, descricao: 7 } }],
  ['GET', '/empresas/empresa_1/estrutura', { t: T.cl }], ['GET', '/empresas/empresa_1/mapa?data=2026-11-20&horario=20:30', { t: T.cl }], ['GET', '/empresas/empresa_1/disponibilidade?data=2026-11-21&horario=20:00&pessoas=2', { t: T.chat }],
  ['POST', '/empresas/empresa_1/reservas', { t: T.chat, b: { data: '2026-11-21', horario: '20:00', pessoas: 2, mesaId: 'ZZ' }, h: { 'idempotency-key': 'desc-1' } }],
  ['GET', '/empresas/empresa_1/historico?entidade=mesa', { t: T.cl }], ['PATCH', '/empresas/empresa_1/mesas/S2', { t: T.cl, b: { descricao: '' } }],
  ['PATCH', '/empresas/empresa_1/mesas/S1', { t: T.cl, b: { capacidade: 6, reservavel: false } }], ['PATCH', '/empresas/empresa_1/mesas/S1', { t: T.cl, b: { capacidade: 'a' } }], ['PATCH', '/empresas/empresa_1/mesas/ZZ', { t: T.cl, b: {} }],
  // mesa bloqueada para reserva (TASK-033): o mapa traz reservavel; sem reserva segue livre; com reserva antiga segue reservada
  ['PATCH', '/empresas/empresa_1/mesas/S2', { t: T.cl, b: { reservavel: false } }], ['GET', '/empresas/empresa_1/mapa?data=2026-11-20&horario=20:00', { t: T.cl }],
  ['GET', '/empresas/empresa_1/disponibilidade?data=2026-11-20&horario=20:00&pessoas=2', { t: T.chat }],
  ['POST', '/empresas/empresa_1/reservas', { t: T.chat, b: { data: '2026-11-20', horario: '20:00', pessoas: 2, ambiente: 'salao', mesaId: 'S2' }, h: { 'idempotency-key': 'bq1' } }],
  ['PATCH', '/empresas/empresa_1/mesas/S2', { t: T.cl, b: { reservavel: true } }],
  ['POST', '/empresas/empresa_1/reservas', { t: T.chat, b: { data: '2026-12-05', horario: '20:00', pessoas: 2, ambiente: 'salao', mesaId: 'S2' }, h: { 'idempotency-key': 'bq2' } }],
  ['PATCH', '/empresas/empresa_1/mesas/S2', { t: T.cl, b: { reservavel: false } }], ['GET', '/empresas/empresa_1/mapa?data=2026-12-05&horario=20:00', { t: T.cl }],
  ['PATCH', '/empresas/empresa_1/mesas/S2', { t: T.cl, b: { reservavel: true } }],
  ['POST', '/empresas/empresa_1/api/chave', { t: T.cl, b: {} }], ['GET', '/empresas/empresa_1/api', { t: T.int }], ['DELETE', '/empresas/empresa_1/api/chave', { t: T.int }], ['GET', '/empresas/empresa_1/api', { t: T.int }],
  ['POST', '/empresas/empresa_1/conhecimento', { t: T.cl, b: { tipo: 'tabela', titulo: 'Preços', tabela: { colunas: ['Item', 'Preço', 3], linhas: [['Lasanha', 'R$ 48 | médio'], ['Pizza', 59.9]] } } }],
  ['POST', '/empresas/empresa_1/conhecimento', { t: T.cl, b: { tipo: 'texto', titulo: 'Horários', texto: 'Aberto de terça a domingo.\n\nSegunda fechado.\nAlmoço das 12h às 15h' } }],
  ['POST', '/empresas/empresa_1/conhecimento', { t: T.cl, b: { tipo: 'documento', titulo: 'Cardápio', arquivo: { nome: 'dir/Cardápio 1.txt', base64: Buffer.from('Pizza de calabresa custa 50\nRefri 8').toString('base64') } } }],
  ['POST', '/empresas/empresa_1/conhecimento', { t: T.cl, b: { tipo: 'documento', titulo: 'Manual', arquivo: { nome: 'manual.pdf', base64: pdf } } }],
  ['POST', '/empresas/empresa_1/conhecimento', { t: T.cl, b: { tipo: 'documento', titulo: 'x', arquivo: { nome: 'x.exe', base64: pdf } } }],
  ['POST', '/empresas/empresa_1/conhecimento', { t: T.cl, b: { tipo: 'tabela', titulo: 't', tabela: { colunas: ['a'], linhas: [['1', '2']] } } }],
  ['POST', '/empresas/empresa_1/conhecimento', { t: T.cl, b: { tipo: 'outro', titulo: 't' } }],
  ['GET', '/empresas/empresa_1/conhecimento', { t: T.chat }], ['GET', '/empresas/empresa_1/conhecimento/1', { t: T.chat }], ['GET', '/empresas/empresa_1/conhecimento/99', { t: T.chat }],
  ['GET', '/empresas/empresa_1/conhecimento/3/arquivo', { t: T.chat, ver: ['content-type', 'content-disposition', 'x-content-type-options', 'content-security-policy'] }],
  ['GET', '/empresas/empresa_1/conhecimento/buscar?q=lasanha', { t: T.chat }], ['GET', '/empresas/empresa_1/conhecimento/buscar?q=quanto%20custa%20a%20pizza%3F', { t: T.chat }],
  ['GET', '/empresas/empresa_1/conhecimento/buscar?q=horarios+de+funcionamento', { t: T.chat }], ['GET', '/empresas/empresa_1/conhecimento/buscar?q=de%20para', { t: T.chat }],
  ['GET', '/empresas/empresa_1/conhecimento/buscar?q=', { t: T.chat }], ['GET', '/empresas/empresa_1/conhecimento/buscar?q=pizza&limite=1', { t: T.chat }],
  ['PATCH', '/empresas/empresa_1/conhecimento/2', { t: T.cl, b: { titulo: 'Horários 2', texto: 'Novo texto' } }], ['PATCH', '/empresas/empresa_1/conhecimento/2', { t: T.cl, b: {} }],
  ['PATCH', '/empresas/empresa_1/conhecimento/3', { t: T.cl, b: { arquivo: { nome: 'a.pdf', base64: pdf } } }],
  ['DELETE', '/empresas/empresa_1/conhecimento/1', { t: T.cl }], ['GET', '/empresas/empresa_1/contexto', { t: T.chat }], ['GET', '/empresas/empresa_2/contexto', { t: T.chat }],
  ['POST', '/empresas/empresa_3/excluir', { t: T.cl, b: { senha: 'errada', confirmarNome: 'Empresa 3' } }], ['POST', '/empresas/empresa_3/excluir', { t: T.cl, b: { senha: 'adm-1', confirmarNome: 'x' } }],
  // tipo link (cardápio): cadastro manual, endereços inválidos, troca, busca, contexto, histórico e envio sem armazenamento
  ['POST', '/empresas/empresa_1/conhecimento', { t: T.cl, b: { tipo: 'link', titulo: 'Cardápio Park Foz', link: { url: 'https://exemplo.s3.us-east-005.backblazeb2.com/empresa_1/20261212-abc.pdf', nome: 'cardapio.pdf', mime: 'x', tamanho: 9, chave: 'k' } } }],
  ['POST', '/empresas/empresa_1/conhecimento', { t: T.cl, b: { tipo: 'link', titulo: 'x', link: { url: 'http://exemplo.com/a.pdf' } } }],
  ['POST', '/empresas/empresa_1/conhecimento', { t: T.cl, b: { tipo: 'link', titulo: 'x', link: { url: 'https://u:s@exemplo.com/a.pdf' } } }],
  ['POST', '/empresas/empresa_1/conhecimento', { t: T.cl, b: { tipo: 'link', titulo: 'x', link: { url: 'javascript:alert(1)' } } }],
  ['POST', '/empresas/empresa_1/conhecimento', { t: T.cl, b: { tipo: 'link', titulo: 'x', link: { url: '/relativo.pdf' } } }],
  ['POST', '/empresas/empresa_1/conhecimento', { t: T.cl, b: { tipo: 'link', titulo: 'x', link: { url: 'https://' } } }],
  ['POST', '/empresas/empresa_1/conhecimento', { t: T.cl, b: { tipo: 'link', titulo: 'x', link: { url: 'https://exemplo .com' } } }],
  ['POST', '/empresas/empresa_1/conhecimento', { t: T.cl, b: { tipo: 'link', titulo: 'x', link: { url: 5 } } }],
  ['POST', '/empresas/empresa_1/conhecimento', { t: T.cl, b: { tipo: 'link', titulo: 'x' } }],
  ['PATCH', '/empresas/empresa_1/conhecimento/6', { t: T.cl, b: { titulo: 'Cardápio do Park Foz' } }],
  ['PATCH', '/empresas/empresa_1/conhecimento/6', { t: T.cl, b: { link: { url: 'https://cdn.exemplo.com.br/cardapio-2027.pdf' } } }],
  ['PATCH', '/empresas/empresa_1/conhecimento/6', { t: T.cl, b: { link: { url: 'ftp://x.com/a' } } }],
  ['GET', '/empresas/empresa_1/conhecimento/buscar?q=cardapio', { t: T.chat }],
  ['GET', '/empresas/empresa_1/conhecimento', { t: T.chat }],
  ['GET', '/empresas/empresa_1/contexto', { t: T.chat }],
  ['POST', '/empresas/empresa_1/conhecimento/envio', { t: T.cl, b: { titulo: 'Cardápio', arquivo: { nome: 'c.pdf', base64: pdf } } }],
  ['POST', '/empresas/empresa_1/conhecimento/envio', { t: T.chat, b: { titulo: 'Cardápio', arquivo: { nome: 'c.pdf', base64: pdf } } }],
  ['GET', '/empresas/empresa_1/historico?limite=5', { t: T.cl }],
  ['POST', '/empresas/empresa_3/excluir', { t: T.cl, b: { senha: 'adm-1', confirmarNome: 'Empresa 3' } }], ['GET', '/historico/excluidas', { t: T.cl }], ['GET', '/empresas/empresa_3/agente', { t: T.chat }],
  ['POST', '/empresas', { t: T.cl, b: { nome: 'Nova depois da exclusão' } }],
  // reservas do agente (TASK-013): minhas | cancelar | alterar, com o telefone conferido pelos 9 últimos dígitos
  ['POST', '/empresas/empresa_1/reservas', { t: T.chat, b: { data: '2099-03-10', horario: '20:00', pessoas: 2, ambiente: 'salao', nomeCliente: 'Ana', contato: '+55 (14) 98803-3996' }, h: { 'idempotency-key': 'ag1' } }],
  ['POST', '/empresas/empresa_1/reservas', { t: T.chat, b: { data: '2099-03-10', horario: '22:00', pessoas: 2, ambiente: 'salao', nomeCliente: 'Ana', contato: '+55 (14) 98803-3996' }, h: { 'idempotency-key': 'ag2' } }],
  ['GET', '/empresas/empresa_1/reservas/minhas?contato=014988033996', { t: T.chat }],
  ['GET', '/empresas/empresa_1/reservas/minhas?contato=5514988033997', { t: T.chat }],
  ['GET', '/empresas/empresa_1/reservas/minhas?contato=12345', { t: T.chat }],
  ['GET', '/empresas/empresa_1/reservas/minhas?contato=5514988033996', { t: null }],
  ['GET', '/empresas/empresa_9/reservas/minhas?contato=5514988033996', { t: T.chat }],
  ['GET', '/empresas/empresa_1/disponibilidade?data=2099-03-10&horario=20:00&pessoas=2&ignorar={R4}', { t: T.chat }],
  ['GET', '/empresas/empresa_1/disponibilidade?data=2099-03-10&horario=20:00&pessoas=2&ignorar=x', { t: T.chat }],
  ['POST', '/empresas/empresa_1/reservas/{R4}/cancelar', { t: T.chat, b: { contato: '5514988033997' } }],
  ['POST', '/empresas/empresa_1/reservas/{R4}/alterar', { t: T.chat, b: { contato: '33996', pessoas: 3 } }],
  ['POST', '/empresas/empresa_1/reservas/{R4}/alterar', { t: T.chat, b: { pessoas: 3 } }],
  ['POST', '/empresas/empresa_1/reservas/{R4}/cancelar', { t: T.chat, b: { contato: '' } }],
  ['POST', '/empresas/empresa_1/reservas/{R4}/alterar', { t: T.chat, b: { contato: '14988033996', horario: '21:00' } }],
  ['POST', '/empresas/empresa_1/reservas/{R4}/alterar', { t: T.chat, b: { contato: '14988033996', mesaId: 'S2' } }],
  ['POST', '/empresas/empresa_1/reservas/{R4}/alterar', { t: T.chat, b: { contato: '14988033996', mesaId: 'ZZ' } }],
  ['POST', '/empresas/empresa_1/reservas/{R4}/alterar', { t: T.chat, b: { contato: '14988033996', pessoas: 40, horario: '23:00' } }],
  ['POST', '/empresas/empresa_1/reservas/{R4}/alterar', { t: T.chat, b: { contato: '14988033996', pessoas: 0 } }],
  ['GET', '/empresas/empresa_1/reservas?data=2099-03-10', { t: T.cl }],
  ['POST', '/empresas/empresa_1/reservas/{R5}/alterar', { t: T.cl, b: { contato: '5514988033996', pessoas: 3 } }],
  ['POST', '/empresas/empresa_2/reservas/{R4}/cancelar', { t: T.chat, b: { contato: '5514988033996' } }],
  ['POST', '/empresas/empresa_1/reservas/ZZZZZZZZ/cancelar', { t: T.chat, b: { contato: '5514988033996' } }],
  ['POST', '/empresas/empresa_1/reservas/x/alterar', { t: T.chat, b: { contato: '5514988033996' } }],
  ['POST', '/empresas/empresa_1/reservas/{R4}/cancelar', { t: T.chat, b: { contato: '5514988033996' } }],
  ['POST', '/empresas/empresa_1/reservas/{R4}/cancelar', { t: T.chat, b: { contato: '5514988033996' } }],
  ['POST', '/empresas/empresa_1/reservas/{R4}/alterar', { t: T.chat, b: { contato: '5514988033996', pessoas: 3 } }],
  ['GET', '/empresas/empresa_1/reservas/minhas?contato=5514988033996', { t: T.chat }],
  ['GET', '/empresas/empresa_1/disponibilidade?data=2099-03-10&horario=21:00&pessoas=2', { t: T.chat }],
  ['GET', '/empresas/empresa_1/historico?entidade=reserva&id={R4}', { t: T.cl }],
  ['GET', '/empresas/empresa_1/historico?limite=abc', { t: T.cl }], ['PUT', '/empresas/empresa_1/agente', { t: T.cl, b: {} }], ['GET', '/nada', { t: T.cl }],
  ['GET', '/app', { t: null, manual: true, ver: ['location'] }], ['GET', '/app/', { t: null, so: ['status', 'content-type'] }], ['GET', '/app/config.js', { t: null, so: ['status', 'content-type'] }], ['GET', '/app/x.js', { t: null }],
  ['OPTIONS', '/empresas', { t: null }],
  ['GET', '/empresas/empresa_1/formatos', { t: T.chat }],
  ['PUT', '/empresas/empresa_1/formatos', { t: T.chat, b: { data: 'aaaa-mm-dd', hora: '24h' } }],
  ['PUT', '/empresas/empresa_1/formatos', { t: T.cl, b: { data: 'dd/mm/aaaa', hora: '25h' } }],
  ['PUT', '/empresas/empresa_1/formatos', { t: T.cl, b: { hora: '12h', data: 'mm/dd/aaaa' } }],
  ['GET', '/empresas/empresa_1/formatos', { t: T.cl }],
  ['GET', '/empresas/empresa_1/historico?entidade=empresa', { t: T.cl }],
];

// reservaId (TASK-012) é um código aleatório de 8 caracteres: o valor difere entre os servidores, só o formato e o papel contam.
// Cada código novo vira <R1>, <R2>... na ordem em que aparece; o mesmo código nunca vira dois marcadores.
const CODIGO = /^[2-9A-HJKMNP-Z]{8}$/;
function normalizar(v, codigos, chave) {
  if (Array.isArray(v)) return v.map((x) => normalizar(x, codigos, chave));
  if (typeof v === 'string' && (chave === 'reservaId' || chave === 'id' || chave === 'entidadeId') && CODIGO.test(v)) {
    if (!codigos.includes(v)) codigos.push(v);
    return `<R${codigos.indexOf(v) + 1}>`;
  }
  if (chave === 'reservaId' && typeof v !== 'object') return `<FORMATO INVÁLIDO: ${JSON.stringify(v)}>`;
  if (v && typeof v === 'object') {
    const o = {};
    for (const [k, x] of Object.entries(v)) {
      if (k === 'boot') o[k] = '<boot>';
      else if (k === 'quando' || k === 'criadoEm' || k === 'atualizadoEm' || k === 'criadaEm') o[k] = '<data>';
      else if (k === 'chave' && typeof x === 'string' && x.startsWith('k1_')) o[k] = '<chave>';
      else if (k === 'prefixo' && typeof x === 'string' && x.startsWith('k1_')) o[k] = '<prefixo>';
      else o[k] = normalizar(x, codigos, k);
    }
    return o;
  }
  return v;
}

async function* rodar(base) {
  const codigos = [];
  for (const [metodo, rotaModelo, o = {}] of roteiro) {
    const rota = rotaModelo.replace(/\{R(\d+)\}/g, (_, n) => codigos[n - 1] || 'ausente');
    const headers = { ...(o.t ? { Authorization: `Bearer ${o.t}` } : {}), ...(o.b || o.raw ? { 'Content-Type': 'application/json' } : {}), ...(o.h || {}) };
    const r = await fetch(base + rota, { method: metodo, headers, body: o.raw ?? (o.b ? JSON.stringify(o.b) : undefined), redirect: o.manual ? 'manual' : 'follow' });
    const tipo = r.headers.get('content-type') || '';
    let corpo;
    if (o.so) corpo = undefined;
    else if (tipo.startsWith('application/json')) corpo = normalizar(JSON.parse(await r.text()), codigos, '');
    else corpo = `<${(await r.arrayBuffer()).byteLength} bytes>`;
    const cab = Object.fromEntries((o.ver || []).map((h) => [h, r.headers.get(h)]));
    if (o.so) for (const h of o.so) if (h !== 'status') cab[h] = r.headers.get(h);
    yield { req: `${metodo} ${rotaModelo}`, status: r.status, cab, corpo, ordem: corpo && typeof corpo === 'object' ? JSON.stringify(corpo) : corpo };
  }
}

(async () => {
  // CHATFLOW_DIF_A (array JSON do comando) troca o lado "JS": usar o próprio Rust nos dois lados prova que a normalização dos ids é estável.
  const js = await subir(process.env.CHATFLOW_DIF_A ? JSON.parse(process.env.CHATFLOW_DIF_A) : [process.execPath, path.join(RAIZ, 'src', 'server.js')]);
  const rs = await subir([RUST]);
  try {
    // Executa cada par junto para comparar /contexto no mesmo minuto sem ocultar os campos de agora.
    const ladoA = rodar(js.base), ladoB = rodar(rs.base);
    const a = [], b = [];
    for (const _ of roteiro) {
      const [jsResp, rustResp] = await Promise.all([ladoA.next(), ladoB.next()]);
      a.push(jsResp.value);
      b.push(rustResp.value);
    }
    let dif = 0;
    for (let i = 0; i < a.length; i++) {
      const x = JSON.stringify([a[i].status, a[i].cab, a[i].ordem]);
      const y = JSON.stringify([b[i].status, b[i].cab, b[i].ordem]);
      if (x !== y) {
        dif++;
        console.log(`\n#${i} ${a[i].req}\n  JS  : ${x.slice(0, 700)}\n  RUST: ${y.slice(0, 700)}`);
      }
    }
    console.log(`\n${a.length} requisições comparadas, ${dif} diferenças`);
    if (dif) process.exitCode = 1; // como diz o cabeçalho: sai com 1 se houver diferença
  } finally { js.parar(); rs.parar(); }
})();
