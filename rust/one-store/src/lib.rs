//! `one-store`: modelo de dados, a interface da plataforma e o repositório do ONE.
//!
//! Espelha `src/repositorio.js` e `src/plataforma.js`. O trait [`Repositorio`] é assíncrono (D1 será) e tem as
//! operações atômicas com nome próprio (ver `docs/atomicidade.md`). Hoje só existe a versão em memória ([`Memoria`]).

pub mod memoria;
pub mod modelo;
pub mod plataforma;

pub use memoria::{Memoria, iguais_tempo_constante};
pub use modelo::{
    Ambiente, Chave, Credencial, Empresa, Membro, Mesa, Modulos, Reserva, Sessao, SessaoAcesso,
    TokenConsumido, Usuario, Workspace,
};
pub use plataforma::{Plataforma, iso_ms};
pub use serde_json::Value as Json;

use std::future::Future;

/// Resultado de [`Repositorio::reserva_criar`].
// valores curtos e passageiros: caixa extra não compensa
#[allow(clippy::large_enum_variant)]
#[derive(Debug, Clone)]
pub enum CriarReserva {
    /// A chave de idempotência já tinha resposta: nada foi criado.
    Repetida(Json),
    /// Reserva inserida; `resposta` também foi guardada para a chave.
    Criada { resposta: Json, reserva: Reserva },
    /// Todas as mesas candidatas foram tomadas nesse meio-tempo; nada foi gravado.
    Conflito,
}

/// Resultado de operações que rechecam sobreposição de mesa.
// valores curtos e passageiros: caixa extra não compensa
#[allow(clippy::large_enum_variant)]
#[derive(Debug, Clone)]
pub enum Muda {
    Ok(Reserva),
    Conflito,
}

pub enum RenomearAmbiente {
    Ok(Ambiente),
    Inexistente,
    NomeDuplicado,
}

pub enum RemoverLayout<T> {
    Ok(T, Vec<(String, String)>),
    Inexistente,
    ReservasAtivas(Vec<String>),
}

#[allow(clippy::large_enum_variant)]
pub enum ExcluirReserva {
    Ok(Reserva),
    Inexistente,
    Ativa,
}

/// Resultado de [`Repositorio::conhecimento_criar`].
#[derive(Debug, Clone)]
pub enum CriarItem {
    Ok(Json),
    Limite,
}

/// Todas as funções são assíncronas e devolvem valores (cópias). As marcadas ATÔMICA fazem tudo-ou-nada.
pub trait Repositorio: Send + Sync {
    // ---------- empresas ----------
    fn empresa_obter(&self, id: &str) -> impl Future<Output = Option<Empresa>> + Send;
    fn empresa_listar(&self) -> impl Future<Output = Vec<Empresa>> + Send;
    fn empresa_criar(&self, e: Empresa) -> impl Future<Output = Empresa> + Send;
    /// Próximo id livre; ids de empresas excluídas nunca são reaproveitados (confere o histórico).
    fn empresa_proximo_id(&self) -> impl Future<Output = String> + Send;
    fn empresa_nome_em_uso(
        &self,
        nome: &str,
        ignorar_id: Option<&str>,
    ) -> impl Future<Output = bool> + Send;
    fn empresa_renomear(&self, id: &str, nome: &str) -> impl Future<Output = ()> + Send;
    fn empresa_formatos_definir(&self, id: &str, formatos: Json)
    -> impl Future<Output = ()> + Send;
    fn empresa_modulos_definir(
        &self,
        id: &str,
        reservas: Option<bool>,
        conhecimento: Option<bool>,
    ) -> impl Future<Output = Modulos> + Send;
    fn agente_atualizar(
        &self,
        id: &str,
        mudancas: Vec<(String, String)>,
    ) -> impl Future<Output = ()> + Send;

    // ---------- chave de API da empresa ----------
    fn chave_definir(&self, id: &str, chave: Chave) -> impl Future<Output = ()> + Send;
    fn chave_remover(&self, id: &str) -> impl Future<Output = ()> + Send;
    /// Acha a empresa dona do hash (comparação em tempo constante).
    fn empresa_por_chave_hash(&self, hash: &str) -> impl Future<Output = Option<String>> + Send;

    // ---------- ambientes e mesas ----------
    /// `false` se já existe ambiente com esse nome (sem diferenciar maiúsculas).
    fn ambiente_criar(&self, empresa_id: &str, nome: &str) -> impl Future<Output = bool> + Send;
    fn ambiente_renomear(
        &self,
        empresa_id: &str,
        ambiente_id: &str,
        nome: &str,
    ) -> impl Future<Output = RenomearAmbiente> + Send;
    fn ambiente_remover(
        &self,
        empresa_id: &str,
        ambiente_id: &str,
        agora: i64,
    ) -> impl Future<Output = RemoverLayout<Ambiente>> + Send;
    fn mesa_remover(
        &self,
        empresa_id: &str,
        mesa_id: &str,
        agora: i64,
    ) -> impl Future<Output = RemoverLayout<(Mesa, String)>> + Send;
    /// Cria a mesa com o próximo id livre; `None` se o ambiente não existe.
    fn mesa_criar(
        &self,
        empresa_id: &str,
        ambiente: &str,
        capacidade: i64,
        reservavel: bool,
        descricao: &str,
    ) -> impl Future<Output = Option<Mesa>> + Send;
    /// Devolve `(antes, depois)` da mesa ou `None` se não existe.
    fn mesa_editar(
        &self,
        empresa_id: &str,
        mesa_id: &str,
        capacidade: Option<i64>,
        reservavel: Option<bool>,
        descricao: Option<&str>,
    ) -> impl Future<Output = Option<(Mesa, Mesa)>> + Send;

    // ---------- reservas ----------
    fn reserva_listar(
        &self,
        empresa_id: &str,
        data: Option<&str>,
    ) -> impl Future<Output = Vec<Reserva>> + Send;
    fn reserva_obter(
        &self,
        empresa_id: &str,
        id: &str,
    ) -> impl Future<Output = Option<Reserva>> + Send;
    fn reserva_confirmadas(
        &self,
        empresa_id: &str,
        ignorar_id: Option<&str>,
    ) -> impl Future<Output = Vec<Reserva>> + Send;
    fn reserva_confirmadas_na_janela(
        &self,
        empresa_id: &str,
        inicio: i64,
        fim: i64,
        ignorar_id: Option<&str>,
    ) -> impl Future<Output = Vec<Reserva>> + Send;
    /// ATÔMICA: reserva a primeira candidata `(mesa, ambiente)` sem sobreposição e guarda a resposta da chave.
    fn reserva_criar(
        &self,
        empresa_id: &str,
        chave: Option<&str>,
        candidatas: Vec<(String, String)>,
        nova: Reserva,
    ) -> impl Future<Output = CriarReserva> + Send;
    fn idempotencia_obter(
        &self,
        empresa_id: &str,
        chave: &str,
    ) -> impl Future<Output = Option<Json>> + Send;
    fn idempotencia_gravar(
        &self,
        empresa_id: &str,
        chave: &str,
        resposta: Json,
    ) -> impl Future<Output = ()> + Send;
    /// Quantas respostas de idempotência a empresa guarda agora (ainda não varridas por validade incluídas).
    fn idempotencia_tamanho(&self, empresa_id: &str) -> impl Future<Output = usize> + Send;
    /// ATÔMICA: muda pessoas/data/horário/mesa e dados do cliente, rechecando a sobreposição (ignora a própria reserva).
    fn reserva_editar(
        &self,
        empresa_id: &str,
        id: &str,
        dados: Reserva,
        nome_cliente: Option<String>,
        contato: Option<String>,
        observacao: Option<String>,
    ) -> impl Future<Output = Muda> + Send;
    /// ATÔMICA: marca cancelada.
    fn reserva_cancelar(
        &self,
        empresa_id: &str,
        id: &str,
    ) -> impl Future<Output = Option<Reserva>> + Send;
    /// ATÔMICA: volta a confirmada rechecando a sobreposição.
    fn reserva_reativar(&self, empresa_id: &str, id: &str) -> impl Future<Output = Muda> + Send;
    fn reserva_excluir(
        &self,
        empresa_id: &str,
        id: &str,
    ) -> impl Future<Output = ExcluirReserva> + Send;

    // ---------- base de conhecimento ----------
    fn conhecimento_listar(&self, empresa_id: &str) -> impl Future<Output = Vec<Json>> + Send;
    fn conhecimento_obter(
        &self,
        empresa_id: &str,
        id: i64,
    ) -> impl Future<Output = Option<Json>> + Send;
    /// ATÔMICA (id sequencial + limite). O item entra sem `id`; o repositório o coloca em primeiro lugar.
    fn conhecimento_criar(
        &self,
        empresa_id: &str,
        item: Json,
        max_itens: usize,
    ) -> impl Future<Output = CriarItem> + Send;
    /// As chaves de `mudancas` entram por cima do item; valor `null` remove a chave.
    fn conhecimento_editar(
        &self,
        empresa_id: &str,
        id: i64,
        mudancas: Vec<(String, Json)>,
    ) -> impl Future<Output = Option<Json>> + Send;
    fn conhecimento_excluir(
        &self,
        empresa_id: &str,
        id: i64,
    ) -> impl Future<Output = Option<Json>> + Send;

    // ---------- usuários e sessões (login individual por camada) ----------
    /// `Err(())` se o e-mail (já em minúsculas) está em uso. As empresas inexistentes são ignoradas.
    fn usuario_criar(&self, u: Usuario) -> impl Future<Output = Result<Usuario, ()>> + Send;
    fn usuario_por_email(&self, email: &str) -> impl Future<Output = Option<Usuario>> + Send;
    fn usuario_obter(&self, id: &str) -> impl Future<Output = Option<Usuario>> + Send;
    fn usuario_listar(&self) -> impl Future<Output = Vec<Usuario>> + Send;
    /// Muda só o que veio; devolve o usuário ou `None` se não existe.
    fn usuario_atualizar(
        &self,
        id: &str,
        nome: Option<String>,
        papel: Option<String>,
        ativo: Option<bool>,
        empresas: Option<Vec<String>>,
    ) -> impl Future<Output = Option<Usuario>> + Send;
    fn usuario_senha_definir(&self, id: &str, c: Credencial) -> impl Future<Output = bool> + Send;
    fn usuario_login_marcar(&self, id: &str, quando: &str) -> impl Future<Output = ()> + Send;
    fn usuario_superadmins_ativos(&self) -> impl Future<Output = Vec<String>> + Send;
    fn sessao_criar(&self, hash: &str, s: Sessao) -> impl Future<Output = ()> + Send;
    fn sessao_com_usuario(
        &self,
        hash: &str,
    ) -> impl Future<Output = Option<(Sessao, Usuario)>> + Send;
    fn sessao_por_hash(&self, hash: &str) -> impl Future<Output = Option<Sessao>> + Send;
    fn sessao_reautenticar(&self, hash: &str, quando: &str) -> impl Future<Output = ()> + Send;
    fn sessao_remover(&self, hash: &str) -> impl Future<Output = ()> + Send;
    /// Remove as sessões do usuário, exceto a de hash `exceto` (troca de senha mantém a atual).
    fn sessoes_remover_do_usuario(
        &self,
        usuario_id: &str,
        exceto: Option<&str>,
    ) -> impl Future<Output = ()> + Send;

    // ---------- acesso pelo iFrame do NicoChat (contrato F v2, docs/contrato-acesso.md) ----------
    // Membros, tokens, sessões e tentativas são POR WORKSPACE; a empresa só carrega o `workspace_id`.
    /// `Err("workspace_existente")`.
    fn workspace_criar(
        &self,
        id: &str,
        nome: &str,
    ) -> impl Future<Output = Result<Workspace, &'static str>> + Send;
    fn workspace_obter(&self, id: &str) -> impl Future<Output = Option<Workspace>> + Send;
    fn workspace_listar(&self) -> impl Future<Output = Vec<Workspace>> + Send;
    fn workspace_renomear(
        &self,
        id: &str,
        nome: &str,
    ) -> impl Future<Output = Option<Workspace>> + Send;
    /// `Err("workspace_com_empresas" | "nao_encontrado")`. Remove membros, tokens e sessões.
    fn workspace_remover(&self, id: &str) -> impl Future<Output = Result<(), &'static str>> + Send;
    fn empresa_listar_do_workspace(
        &self,
        workspace: &str,
    ) -> impl Future<Output = Vec<Empresa>> + Send;
    /// `Err("nao_encontrado" | "workspace_inexistente")`. Mover a empresa tira as permissões dela nos membros.
    fn empresa_workspace_definir(
        &self,
        empresa: &str,
        workspace: Option<&str>,
    ) -> impl Future<Output = Result<(), &'static str>> + Send;
    /// Compatibilidade: workspace da empresa.
    fn empresa_nicochat_obter(&self, empresa: &str) -> impl Future<Output = Option<String>> + Send;
    /// Compatibilidade: liga a empresa ao workspace (criando-o, com o id por nome, se não existir). `None` desliga.
    /// `Err("nao_encontrado")`.
    fn empresa_nicochat_definir(
        &self,
        empresa: &str,
        nicochat: Option<&str>,
    ) -> impl Future<Output = Result<(), &'static str>> + Send;
    /// `Err("email_duplicado" | "empresa_fora_do_workspace" | "workspace_inexistente")`. Nasce ativo e sem senha.
    /// Para `adm` a lista de empresas é ignorada (fica vazia).
    fn membro_criar(
        &self,
        workspace: &str,
        email: &str,
        nome: &str,
        papel: &str,
        empresas: &[String],
    ) -> impl Future<Output = Result<Membro, &'static str>> + Send;
    fn membro_por_email(
        &self,
        workspace: &str,
        email: &str,
    ) -> impl Future<Output = Option<Membro>> + Send;
    fn membro_obter(
        &self,
        workspace: &str,
        id: &str,
    ) -> impl Future<Output = Option<Membro>> + Send;
    fn membro_listar(&self, workspace: &str) -> impl Future<Output = Vec<Membro>> + Send;
    /// `Ok(None)` se o membro não existe; `Err("empresa_fora_do_workspace")`.
    fn membro_atualizar(
        &self,
        workspace: &str,
        id: &str,
        nome: Option<String>,
        papel: Option<String>,
        ativo: Option<bool>,
        empresas: Option<Vec<String>>,
    ) -> impl Future<Output = Result<Option<Membro>, &'static str>> + Send;
    /// Grava senha e, se vier, o nome na mesma operação.
    fn membro_senha_definir(
        &self,
        workspace: &str,
        id: &str,
        c: Credencial,
        nome: Option<String>,
    ) -> impl Future<Output = bool> + Send;
    fn membro_nome_definir(
        &self,
        workspace: &str,
        id: &str,
        nome: &str,
    ) -> impl Future<Output = Option<Membro>> + Send;
    fn membro_login_marcar(
        &self,
        workspace: &str,
        id: &str,
        quando: &str,
    ) -> impl Future<Output = ()> + Send;
    fn membro_remover(&self, workspace: &str, id: &str) -> impl Future<Output = bool> + Send;
    fn adm_email_existe(&self, email: &str) -> impl Future<Output = bool> + Send;
    fn adm_email_adicionar(&self, email: &str) -> impl Future<Output = ()> + Send;
    fn token_senha_criar(
        &self,
        workspace: &str,
        membro_id: &str,
        tipo: &str,
        token_hash: &str,
        expira_em: &str,
    ) -> impl Future<Output = ()> + Send;
    fn tokens_senha_invalidar(
        &self,
        workspace: &str,
        membro_id: &str,
    ) -> impl Future<Output = ()> + Send;
    /// Uso único: devolve o token uma só vez; vencido, usado ou inexistente dá `None`.
    fn token_senha_consumir(
        &self,
        token_hash: &str,
        agora_iso: &str,
    ) -> impl Future<Output = Option<TokenConsumido>> + Send;
    fn acesso_sessao_criar(&self, hash: &str, s: SessaoAcesso) -> impl Future<Output = ()> + Send;
    /// Sessão expirada já volta `None`.
    fn acesso_sessao_com_membro(
        &self,
        hash: &str,
    ) -> impl Future<Output = Option<(SessaoAcesso, Option<Membro>)>> + Send;
    fn acesso_sessao_por_hash(
        &self,
        hash: &str,
    ) -> impl Future<Output = Option<SessaoAcesso>> + Send;
    fn acesso_sessao_reautenticar(
        &self,
        hash: &str,
        quando: &str,
    ) -> impl Future<Output = ()> + Send;
    fn acesso_sessao_remover(&self, hash: &str) -> impl Future<Output = ()> + Send;
    fn acesso_sessoes_remover_do_membro(
        &self,
        workspace: &str,
        membro_id: &str,
    ) -> impl Future<Output = ()> + Send;
    /// `(n erros, bloqueado até ms)`.
    fn tentativas_login_obter(
        &self,
        workspace: &str,
        email: &str,
    ) -> impl Future<Output = Option<(u32, i64)>> + Send;
    fn tentativas_login_registrar(
        &self,
        workspace: &str,
        email: &str,
        n: u32,
        ate: i64,
    ) -> impl Future<Output = ()> + Send;
    fn tentativas_login_limpar(
        &self,
        workspace: &str,
        email: &str,
    ) -> impl Future<Output = ()> + Send;

    // ---------- histórico (só acrescenta) ----------
    fn historico_acrescentar(&self, ev: Json) -> impl Future<Output = Json> + Send;
    fn historico_listar(
        &self,
        empresa_id: &str,
        entidade: Option<&str>,
        entidade_id: Option<&str>,
        limite: Option<&str>,
    ) -> impl Future<Output = Vec<Json>> + Send;
    fn historico_obter(
        &self,
        empresa_id: &str,
        seq: i64,
    ) -> impl Future<Output = Option<Json>> + Send;
    fn historico_desfeito(&self, empresa_id: &str, seq: i64) -> impl Future<Output = bool> + Send;
    fn historico_excluidas(&self) -> impl Future<Output = Vec<Json>> + Send;

    // ---------- exclusão de empresa ----------
    /// ATÔMICA: apaga a empresa com tudo o que é dela e grava o evento de auditoria junto.
    fn empresa_excluir(&self, id: &str, evento: Json) -> impl Future<Output = Json> + Send;
    /// Bloqueio por senha errada do administrador: `(n erros, bloqueado até ms)`.
    fn tentativas_admin_obter(&self) -> impl Future<Output = (u32, i64)> + Send;
    fn tentativas_admin_gravar(&self, n: u32, ate: i64) -> impl Future<Output = ()> + Send;
}
