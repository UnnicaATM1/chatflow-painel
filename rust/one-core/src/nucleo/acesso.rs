//! Acesso pelo iFrame do NicoChat (espelha `src/rotas-acesso.js`, contrato em `docs/contrato-acesso.md`).
//!
//! Públicas: `POST /api/acesso/contexto|entrar|definir-senha|esqueci`. Autenticadas: `PATCH /api/acesso/nome` e a gestão
//! de membros em `/workspaces/:wid/membros`, a criação de workspaces e das empresas dentro deles. `sem_acesso` é uma resposta só; token e senha nunca vão para log.

use super::*;
use crate::mailer::EntregaAcesso;
use crate::util::slice16;
use one_store::Membro;
use one_store::SessaoAcesso;

pub(super) const SESSAO_ACESSO_MS: i64 = 12 * 60 * 60 * 1000;
const CONVITE_MS: i64 = 72 * 60 * 60 * 1000;
const REDEFINICAO_MS: i64 = 60 * 60 * 1000;
const TENTATIVAS_MAX: u32 = 5;
const BLOQUEIO_MS: i64 = 15 * 60 * 1000;
pub(super) const PREFIXO_SESSAO_ACESSO: &str = "a1_";
pub(super) const COOKIE_ACESSO: &str = "k1_acesso";
const LINK_INVALIDO: &str = "link inválido ou expirado";

pub(super) fn cookie_de_sessao(token: &str, max_age_s: i64) -> String {
    format!("{COOKIE_ACESSO}={token}; Path=/; HttpOnly; Secure; SameSite=None; Max-Age={max_age_s}")
}

/// `String(v ?? '')` do JavaScript.
fn txt(v: Option<&Json>) -> String {
    match v {
        None | Some(Json::Null) => String::new(),
        o => js_string(o),
    }
}

/// `typeof v === 'string' && v.length <= max ? v.trim() : ''`.
fn texto_curto(v: Option<&Json>, max: usize) -> String {
    match v {
        Some(Json::String(s)) if s.encode_utf16().count() <= max => s.trim().to_string(),
        _ => String::new(),
    }
}

fn com_cabecalho(mut r: Resp, k: &str, v: String) -> Resp {
    r.headers.push((k.into(), v));
    r
}

struct Ident {
    ws: String,
    email: String,
    valido: bool,
    workspace: Option<String>,
}

async fn identificar<R: Repositorio>(ctx: &Contexto<R>, b: &Json) -> Ident {
    let ws = texto_curto(Some(&Json::from(txt(b.get("workspace_id")))), 100);
    let email = normalizar_email(&txt(b.get("email")));
    let valido = !ws.is_empty() && crate::usuarios::email_valido(&email);
    // O workspace_id que o NicoChat manda é o próprio id do workspace (contrato v2): sem mapear para uma empresa.
    let workspace = if valido && ctx.repo.workspace_obter(&ws).await.is_some() {
        Some(ws.clone())
    } else {
        None
    };
    Ident {
        ws,
        email,
        valido,
        workspace,
    }
}

/// `(estado, membro, adm sem cadastro)`; estado é `sem_acesso`, `convidado` ou `ativo`.
async fn situacao<R: Repositorio>(ctx: &Contexto<R>, id: &Ident) -> (&'static str, Option<Membro>) {
    let Some(emp) = &id.workspace else {
        return ("sem_acesso", None);
    };
    if let Some(m) = ctx.repo.membro_por_email(emp, &id.email).await {
        return if m.ativo {
            (if m.tem_senha() { "ativo" } else { "convidado" }, Some(m))
        } else {
            ("sem_acesso", None)
        };
    }
    if ctx.repo.adm_email_existe(&id.email).await {
        ("convidado", None)
    } else {
        ("sem_acesso", None)
    }
}

/// Emite o token, entrega ao Mailer e devolve `(token, expira_em, tipo)`.
async fn emitir_token<R: Repositorio>(
    ctx: &Contexto<R>,
    ws: &str,
    email: &str,
    empresa: &str,
    m: &Membro,
) -> (String, String, &'static str) {
    let tipo = if m.tem_senha() {
        "redefinicao"
    } else {
        "convite"
    };
    let agora = ctx.plat.agora_ms();
    let token = format!("tk_{}", URL_SAFE_NO_PAD.encode(ctx.plat.aleatorio(32)));
    let expira = iso_ms(
        agora
            + if tipo == "convite" {
                CONVITE_MS
            } else {
                REDEFINICAO_MS
            },
    );
    ctx.repo.tokens_senha_invalidar(empresa, &m.id).await;
    ctx.repo
        .token_senha_criar(empresa, &m.id, tipo, &sha256_hex(&token), &expira)
        .await;
    ctx.mailer.enviar_acesso(EntregaAcesso {
        para: email.to_string(),
        nome: m.nome.clone(),
        workspace_id: ws.to_string(),
        tipo: tipo.into(),
        token: token.clone(),
        expira_em: expira.clone(),
    });
    (token, expira, tipo)
}

/// O histórico é por empresa. Evento de membro vai para cada empresa que ele enxerga; sem nenhuma (adm ou ainda sem
/// permissões), vai para a primeira empresa do workspace; workspace sem empresas não tem onde registrar.
async fn registrar_de_membro<R: Repositorio>(
    repo: &R,
    workspace: &str,
    membro: &Membro,
    ev: Vec<(&'static str, Json)>,
) {
    let mut alvos = membro.empresas.clone();
    if alvos.is_empty() {
        alvos = repo
            .empresa_listar_do_workspace(workspace)
            .await
            .into_iter()
            .take(1)
            .map(|e| e.id)
            .collect();
    }
    for e in alvos {
        let mut v: Vec<(&str, Json)> = vec![("empresaId", e.into())];
        v.extend(ev.iter().map(|(k, x)| (*k, x.clone())));
        registrar(repo, evento(v)).await;
    }
}

async fn falha_de_login<R: Repositorio>(ctx: &Contexto<R>, empresa: Option<&str>, email: &str) {
    let Some(e) = empresa else { return };
    let agora = ctx.plat.agora_ms();
    let n = match ctx.repo.tentativas_login_obter(e, email).await {
        Some((n, ate)) if ate > agora => n,
        _ => 0,
    } + 1;
    ctx.repo
        .tentativas_login_registrar(e, email, n, agora + BLOQUEIO_MS)
        .await;
}

pub(super) async fn publicas<R: Repositorio>(
    ctx: &Contexto<R>,
    req: &mut Req,
    cors: &[(String, String)],
    caminho: &str,
) -> Res<Option<Resp>> {
    let Some(rota) = caminho.strip_prefix("/api/acesso/") else {
        return Ok(None);
    };
    if req.metodo != "POST" || !["contexto", "entrar", "definir-senha", "esqueci"].contains(&rota) {
        return Ok(None);
    }
    let repo = &ctx.repo;
    let b = ler_corpo(req, LIMITE_CORPO).await?;
    let id = identificar(ctx, &b).await;
    let agora = ctx.plat.agora_ms();
    let (r1, r2) = {
        let mut l = ctx.login.lock().unwrap_or_else(|e| e.into_inner());
        (
            l.contar(
                &format!("acesso-ip:{}", ip_de(&ctx.cfg, req)),
                agora,
                ctx.cfg.limite_login,
            ),
            l.contar(
                &format!("acesso:{}:{}", id.ws, id.email),
                agora,
                ctx.cfg.limite_login,
            ),
        )
    };
    if let Err(retry) = r1.and(r2) {
        let r = resp(
            429,
            json!({ "erro": "muitas tentativas; tente novamente em instantes" }),
            cors,
        );
        return Ok(Some(com_cabecalho(r, "Retry-After", retry.to_string())));
    }
    let sem_acesso = json!({ "estado": "sem_acesso", "nome": null });

    if rota == "contexto" {
        if !id.valido {
            return Ok(Some(resp(200, sem_acesso, cors)));
        }
        let (estado, m) = situacao(ctx, &id).await;
        let corpo = if estado == "sem_acesso" {
            sem_acesso
        } else {
            json!({ "estado": estado, "nome": m.map(|m| m.nome) })
        };
        return Ok(Some(resp(200, corpo, cors)));
    }

    if rota == "entrar" {
        let m = match (&id.workspace, id.valido) {
            (Some(e), true) => repo.membro_por_email(e, &id.email).await,
            _ => None,
        };
        let t = match &id.workspace {
            Some(e) => repo.tentativas_login_obter(e, &id.email).await,
            None => None,
        };
        if let Some((n, ate)) = t
            && ate > agora
            && n >= TENTATIVAS_MAX
        {
            let r = resp(
                429,
                json!({ "erro": "muitas tentativas; tente novamente em instantes" }),
                cors,
            );
            return Ok(Some(com_cabecalho(
                r,
                "Retry-After",
                ((ate - agora + 999) / 1000).to_string(),
            )));
        }
        let senha = b.get("senha").and_then(Json::as_str).unwrap_or("");
        let apto = m.as_ref().is_some_and(|m| m.ativo && m.tem_senha());
        let ok = match (&m, apto) {
            (Some(m), true) => conferir_senha(
                senha,
                m.salt.as_deref().unwrap_or(""),
                m.iteracoes.unwrap_or(0),
                m.senha_hash.as_deref().unwrap_or(""),
            ),
            _ => {
                // sem membro, gasta o mesmo tempo de derivação para não revelar se o e-mail existe
                let _ = conferir_senha(
                    senha,
                    &"00".repeat(16),
                    crate::usuarios::ITERACOES_PBKDF2,
                    &"0".repeat(64),
                );
                false
            }
        };
        let (Some(m), true, Some(emp)) = (m, apto && ok, id.workspace.clone()) else {
            falha_de_login(ctx, id.workspace.as_deref(), &id.email).await;
            return Ok(Some(resp(
                401,
                json!({ "erro": "e-mail ou senha inválidos" }),
                cors,
            )));
        };
        repo.tentativas_login_limpar(&emp, &id.email).await;
        let papel = if repo.adm_email_existe(&id.email).await {
            "adm".to_string()
        } else {
            m.papel.clone()
        };
        let token = format!(
            "{PREFIXO_SESSAO_ACESSO}{}",
            URL_SAFE_NO_PAD.encode(ctx.plat.aleatorio(32))
        );
        repo.acesso_sessao_criar(
            &sha256_hex(&token),
            SessaoAcesso {
                workspace_id: emp.clone(),
                membro_id: Some(m.id.clone()),
                email: id.email.clone(),
                papel: papel.clone(),
                criada_em: iso_ms(agora),
                expira_em: iso_ms(agora + SESSAO_ACESSO_MS),
                reautenticado_em: None,
                empresas: Vec::new(),
            },
        )
        .await;
        repo.membro_login_marcar(&emp, &m.id, &iso_ms(agora)).await;
        let empresas = repo
            .acesso_sessao_por_hash(&sha256_hex(&token))
            .await
            .map(|s| s.empresas)
            .unwrap_or_default();
        let r = resp(
            200,
            json!({ "token": token, "usuario": { "id": m.id, "nome": m.nome, "email": id.email, "papel": papel, "workspaceId": emp, "empresas": empresas } }),
            cors,
        );
        return Ok(Some(com_cabecalho(
            r,
            "Set-Cookie",
            cookie_de_sessao(&token, SESSAO_ACESSO_MS / 1000),
        )));
    }

    if rota == "definir-senha" {
        if let Some(e) = validar_senha_nova(b.get("senha")) {
            return Ok(Some(resp(400, json!({ "erro": e }), cors)));
        }
        let nome = texto_curto(b.get("nome"), 80);
        if nome.is_empty() {
            return Ok(Some(resp(
                400,
                json!({ "erro": "nome de 1 a 80 caracteres" }),
                cors,
            )));
        }
        let invalido = || Ok(Some(resp(400, json!({ "erro": LINK_INVALIDO }), cors)));
        let token = texto_curto(b.get("token"), 200);
        if token.is_empty() || !id.valido {
            return invalido();
        }
        let consumido = repo
            .token_senha_consumir(&sha256_hex(&token), &iso_ms(agora))
            .await;
        let m = match (&consumido, &id.workspace) {
            (Some(_), Some(e)) => repo.membro_por_email(e, &id.email).await,
            _ => None,
        };
        let (Some(c), Some(m), Some(emp)) = (consumido, m, id.workspace.clone()) else {
            return invalido();
        };
        if !m.ativo || c.workspace_id != emp || c.membro_id != m.id {
            return invalido();
        }
        let senha = b.get("senha").and_then(Json::as_str).unwrap_or("");
        let cred = criar_credencial(senha, ctx.plat.aleatorio(16));
        if !repo
            .membro_senha_definir(&emp, &m.id, cred, Some(nome.clone()))
            .await
        {
            return invalido();
        }
        repo.acesso_sessoes_remover_do_membro(&emp, &m.id).await;
        repo.tentativas_login_limpar(&emp, &id.email).await;
        registrar_de_membro(
            repo,
            &emp,
            &m,
            vec![
                ("entidade", "membro".into()),
                ("entidadeId", m.id.clone().into()),
                (
                    "acao",
                    (if c.tipo == "convite" {
                        "senha_criada"
                    } else {
                        "senha_redefinida"
                    })
                    .into(),
                ),
                ("papel", m.papel.clone().into()),
                ("operador", nome.clone().into()),
                ("usuarioId", m.id.clone().into()),
                ("usuarioNome", nome.into()),
                ("usuarioEmail", id.email.clone().into()),
            ],
        )
        .await;
        return Ok(Some(resp(200, json!({ "ok": true }), cors)));
    }

    // esqueci: resposta sempre igual; o token vai só ao Mailer.
    let (estado, membro) = if id.valido {
        situacao(ctx, &id).await
    } else {
        ("sem_acesso", None)
    };
    if estado != "sem_acesso"
        && let Some(emp) = id.workspace.clone()
    {
        let membro = match membro {
            Some(m) => Some(m),
            None => {
                let nome: String = slice16(id.email.split('@').next().unwrap_or(""), 0, 80);
                match repo.membro_criar(&emp, &id.email, &nome, "adm", &[]).await {
                    Ok(m) => Some(m),
                    Err(_) => repo.membro_por_email(&emp, &id.email).await,
                }
            }
        };
        if let Some(m) = membro.filter(|m| m.ativo) {
            emitir_token(ctx, &id.ws, &id.email, &emp, &m).await;
        }
    }
    Ok(Some(resp(200, json!({ "ok": true }), cors)))
}

const ID_WORKSPACE_MSG: &str =
    "id do workspace: só letras, números, ponto, hífen e sublinhado, sem espaços (até 64)";

fn id_workspace_valido(v: &str) -> bool {
    !v.is_empty()
        && v.len() <= 64
        && v.bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'.' | b'-'))
}

fn nome_workspace(v: Option<&Json>) -> String {
    let n = v.and_then(Json::as_str).map_or("", str::trim);
    if n.is_empty() || n.chars().count() > 60 {
        String::new()
    } else {
        n.to_string()
    }
}

fn papel_valido(v: Option<&Json>) -> Option<String> {
    let p = normalizar_papel(v.and_then(Json::as_str).unwrap_or(""));
    PAPEIS_USUARIO.contains(&p).then(|| p.to_string())
}

/// `None` = ausente; `Some(Err)` = inválida; `Some(Ok)` = lista de ids sem repetição.
fn empresas_do_corpo(v: Option<&Json>) -> Option<Result<Vec<String>, ()>> {
    let v = v?;
    let Json::Array(l) = v else {
        return Some(Err(()));
    };
    if l.len() > 200 {
        return Some(Err(()));
    }
    let mut saida: Vec<String> = Vec::new();
    for e in l {
        match e.as_str() {
            Some(s) if !s.is_empty() && s.chars().count() <= 100 => {
                if !saida.iter().any(|x| x == s) {
                    saida.push(s.to_string());
                }
            }
            _ => return Some(Err(())),
        }
    }
    Some(Ok(saida))
}

#[allow(clippy::too_many_arguments, clippy::too_many_lines)]
pub(super) async fn autenticadas<R: Repositorio>(
    ctx: &Contexto<R>,
    req: &mut Req,
    cors: &[(String, String)],
    partes: &[&str],
    auth: &Auth,
    papel: &str,
    ator: &Ator,
    pode: &(dyn Fn(&str) -> bool + Sync),
) -> Res<Option<Resp>> {
    let repo = &ctx.repo;
    let m = req.metodo.clone();
    let m = m.as_str();
    let erro_json = |s: u16, e: &str| Ok(Some(resp(s, json!({ "erro": e }), cors)));
    if partes.len() == 3 && partes[0] == "api" && partes[1] == "acesso" && partes[2] == "nome" {
        if m != "PATCH" {
            return erro_json(405, "método não permitido");
        }
        let Some(a) = &auth.acesso else {
            return erro_json(403, "sem permissão");
        };
        let b = ler_corpo(req, LIMITE_CORPO).await?;
        let nome = texto_curto(b.get("nome"), 80);
        if nome.is_empty() {
            return erro_json(400, "nome de 1 a 80 caracteres");
        }
        return match repo
            .membro_nome_definir(&a.workspace, &a.membro, &nome)
            .await
        {
            Some(x) => Ok(Some(resp(200, json!({ "nome": x.nome }), cors))),
            None => erro_json(404, "membro inexistente"),
        };
    }
    if partes.first() != Some(&"workspaces") {
        return Ok(None);
    }
    // Quem pode mexer em qual workspace. global = tokens do ambiente e ADM do painel (enxergam tudo); sessão do iFrame só
    // no próprio workspace; usuário comum do painel só nos workspaces das empresas liberadas. limite = empresas que o ator
    // pode conceder (None = qualquer empresa do workspace).
    let global = auth.usuario.is_none() || pode("empresas.todas");
    let adm = ["adm", "integracao", "cliente"].contains(&papel);
    let escopo = |wid: String| async move {
        if global {
            return (true, None);
        }
        let Some(u) = &auth.usuario else {
            return (false, None);
        };
        if let Some(a) = &auth.acesso {
            return if a.workspace == wid {
                (
                    true,
                    if papel == "adm" {
                        None
                    } else {
                        Some(u.empresas.clone())
                    },
                )
            } else {
                (false, None)
            };
        }
        let mut dele = Vec::new();
        for e in &u.empresas {
            if let Some(l) = repo.empresa_obter(e).await
                && l.workspace_id.as_deref() == Some(wid.as_str())
            {
                dele.push(e.clone());
            }
        }
        if dele.is_empty() {
            (false, None)
        } else {
            (true, Some(dele))
        }
    };

    // GET /workspaces e POST /workspaces { id, nome }
    if partes.len() == 1 {
        if m == "GET" {
            let lista = if global {
                repo.workspace_listar().await
            } else if let Some(a) = &auth.acesso {
                repo.workspace_obter(&a.workspace)
                    .await
                    .into_iter()
                    .collect()
            } else {
                Vec::new()
            };
            let mut saida = Vec::new();
            for w in lista {
                let n = repo.empresa_listar_do_workspace(&w.id).await.len();
                saida.push(json!({ "id": w.id, "nome": w.nome, "empresas": n }));
            }
            return Ok(Some(resp(200, Json::Array(saida), cors)));
        }
        if m == "POST" {
            if auth.acesso.is_some() || !pode("api.gerir") {
                return erro_json(403, "sem permissão");
            }
            let b = ler_corpo(req, LIMITE_CORPO).await?;
            let id = match b.get("id") {
                Some(Json::String(s)) => s.trim().to_string(),
                Some(Json::Number(n)) => n.to_string(),
                _ => String::new(),
            };
            let nome = nome_workspace(b.get("nome"));
            if !id_workspace_valido(&id) {
                return erro_json(400, ID_WORKSPACE_MSG);
            }
            if nome.is_empty() {
                return erro_json(400, "nome do workspace deve ter de 1 a 60 caracteres");
            }
            return match repo.workspace_criar(&id, &nome).await {
                Ok(w) => Ok(Some(resp(
                    201,
                    json!({ "id": w.id, "nome": w.nome, "empresas": 0 }),
                    cors,
                ))),
                Err(_) => erro_json(409, "já existe um workspace com esse id"),
            };
        }
        return Ok(None);
    }

    let wid = dec(partes[1])?;
    let workspace = repo.workspace_obter(&wid).await;
    let (visivel_ws, limite) = escopo(wid.clone()).await;
    // Inexistente e fora do alcance respondem igual, para não revelar quais workspaces existem.
    if workspace.is_none() || !visivel_ws {
        return if !global && !visivel_ws {
            erro_json(403, "sem permissão")
        } else {
            erro_json(404, "workspace inexistente")
        };
    }

    // PATCH /workspaces/:wid { nome } e DELETE /workspaces/:wid: só ADM do painel
    if partes.len() == 2 && (m == "PATCH" || m == "DELETE") {
        if auth.acesso.is_some() || !pode("api.gerir") {
            return erro_json(403, "sem permissão");
        }
        if m == "PATCH" {
            let b = ler_corpo(req, LIMITE_CORPO).await?;
            let nome = nome_workspace(b.get("nome"));
            if nome.is_empty() {
                return erro_json(400, "nome do workspace deve ter de 1 a 60 caracteres");
            }
            return match repo.workspace_renomear(&wid, &nome).await {
                Some(w) => Ok(Some(resp(200, json!({ "id": w.id, "nome": w.nome }), cors))),
                None => erro_json(404, "workspace inexistente"),
            };
        }
        return match repo.workspace_remover(&wid).await {
            Ok(()) => Ok(Some(resp(200, json!({ "ok": true }), cors))),
            Err(_) => erro_json(
                409,
                "o workspace ainda tem empresas: exclua ou mova as empresas antes",
            ),
        };
    }

    // POST /workspaces/:wid/empresas { nome, modulos }: ADM cria a empresa dentro do workspace
    if partes.len() == 3 && partes[2] == "empresas" && m == "POST" {
        if !pode("empresa.criar") || (auth.acesso.is_some() && papel != "adm") {
            return erro_json(403, "sem permissão");
        }
        let b = ler_corpo(req, LIMITE_CORPO).await?;
        return Ok(Some(
            super::criar_empresa(repo, cors, ator, &b, Some(&wid)).await?,
        ));
    }

    if partes.get(2) != Some(&"membros") {
        return Ok(None);
    }
    if !pode("membros.gerir") {
        return erro_json(403, "sem permissão");
    }
    let dentro = |ids: &[String]| {
        limite
            .as_ref()
            .is_none_or(|l| ids.iter().all(|e| l.contains(e)))
    };
    let pode_nesse = |p: &str| adm || p != "adm";
    let pode_mexer = |mb: &Membro| pode_nesse(&mb.papel) && dentro(&mb.empresas);
    let visivel = |mb: &Membro| {
        mb.papel == "adm"
            || mb.empresas.is_empty()
            || limite
                .as_ref()
                .is_none_or(|l| mb.empresas.iter().any(|e| l.contains(e)))
    };
    let ao_alcance = |mb: &Membro| {
        let mut j = mb.publico();
        if let Some(l) = &limite {
            j["empresas"] = json!(
                mb.empresas
                    .iter()
                    .filter(|e| l.contains(e))
                    .collect::<Vec<_>>()
            );
        }
        j
    };

    let ev = |mb: &Membro, acao: &'static str, extra: Vec<(&'static str, Json)>| {
        let mut v: Vec<(&'static str, Json)> = vec![
            ("entidade", "membro".into()),
            ("entidadeId", mb.id.clone().into()),
            ("acao", acao.into()),
        ];
        v.extend(ator.pares());
        v.extend(extra);
        v
    };

    if partes.len() == 3 && m == "GET" {
        let lista: Vec<Json> = repo
            .membro_listar(&wid)
            .await
            .iter()
            .filter(|x| visivel(x))
            .map(ao_alcance)
            .collect();
        return Ok(Some(resp(200, Json::Array(lista), cors)));
    }
    if partes.len() == 3 && m == "POST" {
        let b = ler_corpo(req, LIMITE_CORPO).await?;
        let email = normalizar_email(&txt(b.get("email")));
        let nome = texto_curto(b.get("nome"), 80);
        let papel_n = match b.get("papel") {
            None => papel_valido(Some(&Json::from("equipe"))),
            v => papel_valido(v),
        };
        let empresas = empresas_do_corpo(b.get("empresas"));
        if !crate::usuarios::email_valido(&email) {
            return erro_json(400, "e-mail inválido");
        }
        if nome.is_empty() {
            return erro_json(400, "nome de 1 a 80 caracteres");
        }
        let Some(papel_n) = papel_n else {
            return erro_json(400, "papel deve ser equipe, gestor ou adm");
        };
        if matches!(empresas, Some(Err(()))) {
            return erro_json(400, "empresas deve ser uma lista de ids");
        }
        let empresas: Vec<String> = empresas.and_then(Result::ok).unwrap_or_default();
        if !pode_nesse(&papel_n) || !dentro(&empresas) {
            return erro_json(403, "sem permissão");
        }
        let lista = if papel_n == "adm" {
            Vec::new()
        } else {
            empresas
        };
        let novo = match repo
            .membro_criar(&wid, &email, &nome, &papel_n, &lista)
            .await
        {
            Ok(n) => n,
            Err("empresa_fora_do_workspace") => {
                return erro_json(400, "empresa fora deste workspace");
            }
            Err(_) => return erro_json(409, "e-mail já cadastrado neste workspace"),
        };
        registrar_de_membro(
            repo,
            &wid,
            &novo,
            ev(
                &novo,
                "criado",
                vec![(
                    "depois",
                    json!({ "nome": novo.nome, "papel": novo.papel, "empresas": novo.empresas }),
                )],
            ),
        )
        .await;
        // Solução temporária enquanto o Mailer real não existe: o código sai UMA vez, só para quem tem membros.gerir.
        let (token, expira, _) = emitir_token(ctx, &wid, &email, &wid, &novo).await;
        let mut corpo = ao_alcance(&novo);
        corpo["codigoConvite"] = token.into();
        corpo["codigoExpiraEm"] = expira.into();
        return Ok(Some(resp(201, corpo, cors)));
    }
    if partes.len() == 5 && partes[4] == "convite" && m == "POST" {
        // Reemite o código (o anterior deixa de valer) e o devolve uma única vez.
        let mid = dec(partes[3])?;
        let Some(alvo) = repo.membro_obter(&wid, &mid).await else {
            return erro_json(404, "membro inexistente");
        };
        if !pode_mexer(&alvo) {
            return erro_json(403, "sem permissão");
        }
        if !alvo.ativo {
            return erro_json(409, "membro desativado");
        }
        let (token, expira, tipo) = emitir_token(ctx, &wid, &alvo.email, &wid, &alvo).await;
        registrar_de_membro(
            repo,
            &wid,
            &alvo,
            ev(
                &alvo,
                "convite_reemitido",
                vec![("depois", json!({ "tipo": tipo }))],
            ),
        )
        .await;
        return Ok(Some(resp(
            200,
            json!({ "codigoConvite": token, "codigoExpiraEm": expira, "tipo": tipo }),
            cors,
        )));
    }
    if partes.len() == 4 {
        let mid = dec(partes[3])?;
        let Some(alvo) = repo.membro_obter(&wid, &mid).await else {
            return erro_json(404, "membro inexistente");
        };
        if !pode_mexer(&alvo) {
            return erro_json(403, "sem permissão");
        }
        if m == "PATCH" {
            let b = ler_corpo(req, LIMITE_CORPO).await?;
            let (mut nome, mut papel_m, mut ativo) = (None, None, None);
            if let Some(v) = b.get("nome") {
                let n = texto_curto(Some(v), 80);
                if n.is_empty() {
                    return erro_json(400, "nome de 1 a 80 caracteres");
                }
                nome = Some(n);
            }
            if let Some(v) = b.get("papel") {
                let Some(p) = papel_valido(Some(v)) else {
                    return erro_json(400, "papel deve ser equipe, gestor ou adm");
                };
                if !pode_nesse(&p) {
                    return erro_json(403, "sem permissão");
                }
                papel_m = Some(p);
            }
            if let Some(v) = b.get("ativo") {
                let Some(a) = v.as_bool() else {
                    return erro_json(400, "ativo deve ser verdadeiro ou falso");
                };
                ativo = Some(a);
            }
            let mut empresas_m: Option<Vec<String>> = None;
            match empresas_do_corpo(b.get("empresas")) {
                Some(Err(())) => return erro_json(400, "empresas deve ser uma lista de ids"),
                Some(Ok(l)) => {
                    if !dentro(&l) {
                        return erro_json(403, "sem permissão");
                    }
                    let vira_adm = papel_m.as_deref().unwrap_or(&alvo.papel) == "adm";
                    empresas_m = Some(if vira_adm { Vec::new() } else { l });
                }
                None => {}
            }
            let (mut antes, mut depois) = (Map::new(), Map::new());
            if let Some(n) = &nome {
                antes.insert("nome".into(), alvo.nome.clone().into());
                depois.insert("nome".into(), n.clone().into());
            }
            if let Some(p) = &papel_m {
                antes.insert("papel".into(), alvo.papel.clone().into());
                depois.insert("papel".into(), p.clone().into());
            }
            if let Some(a) = ativo {
                antes.insert("ativo".into(), alvo.ativo.into());
                depois.insert("ativo".into(), a.into());
            }
            if let Some(l) = &empresas_m {
                antes.insert("empresas".into(), json!(alvo.empresas));
                depois.insert("empresas".into(), json!(l));
            }
            let muda_papel = papel_m.as_deref().is_some_and(|p| p != alvo.papel);
            let novo = match repo
                .membro_atualizar(&wid, &alvo.id, nome, papel_m, ativo, empresas_m)
                .await
            {
                Ok(Some(n)) => n,
                Ok(None) => return erro_json(404, "membro inexistente"),
                Err(_) => return erro_json(400, "empresa fora deste workspace"),
            };
            if ativo == Some(false) || muda_papel {
                repo.acesso_sessoes_remover_do_membro(&wid, &alvo.id).await;
            }
            registrar_de_membro(
                repo,
                &wid,
                &novo,
                ev(
                    &alvo,
                    "editado",
                    vec![
                        ("antes", Json::Object(antes)),
                        ("depois", Json::Object(depois)),
                    ],
                ),
            )
            .await;
            return Ok(Some(resp(200, ao_alcance(&novo), cors)));
        }
        if m == "DELETE" {
            repo.membro_remover(&wid, &alvo.id).await;
            registrar_de_membro(
                repo,
                &wid,
                &alvo,
                ev(
                    &alvo,
                    "removido",
                    vec![("antes", json!({ "nome": alvo.nome, "papel": alvo.papel }))],
                ),
            )
            .await;
            return Ok(Some(resp(200, json!({ "ok": true }), cors)));
        }
    }
    Ok(None)
}

#[cfg(test)]
#[allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::cast_possible_truncation
)]
mod testes {
    use super::*;
    use crate::mailer::MailerDeTeste;
    use one_store::{Memoria, Plataforma};
    use std::future::Future;
    use std::pin::pin;
    use std::sync::atomic::{AtomicI64, AtomicU8, Ordering};
    use std::task::{Context, Poll, Waker};

    struct Plat(AtomicI64, AtomicU8);
    impl Plataforma for Plat {
        fn agora_ms(&self) -> i64 {
            self.0.load(Ordering::SeqCst)
        }
        fn aleatorio(&self, n: usize) -> Vec<u8> {
            vec![self.1.fetch_add(1, Ordering::SeqCst); n]
        }
    }

    fn bloquear<F: Future>(f: F) -> F::Output {
        let mut f = pin!(f);
        let mut cx = Context::from_waker(Waker::noop());
        loop {
            if let Poll::Ready(v) = f.as_mut().poll(&mut cx) {
                return v;
            }
        }
    }

    struct Mundo {
        ctx: Contexto<Memoria>,
        plat: Arc<Plat>,
        mailer: Arc<MailerDeTeste>,
        ip: std::cell::Cell<u32>,
    }

    impl Mundo {
        fn novo() -> Self {
            let plat = Arc::new(Plat(AtomicI64::new(1_800_000_000_000), AtomicU8::new(1)));
            let repo = Memoria::nova(plat.clone(), None);
            let mailer = Arc::new(MailerDeTeste::default());
            let mut cfg = Config::nova(Tokens {
                integracao: Some("ti".into()),
                ..Tokens::default()
            });
            cfg.confiar_proxy = true;
            let ctx = Contexto::novo(repo, plat.clone(), cfg)
                .unwrap_or_else(|_| unreachable!())
                .com_mailer(mailer.clone());
            let m = Self {
                ctx,
                plat,
                mailer,
                ip: std::cell::Cell::new(0),
            };
            for (id, ws) in [("e1", "ws-1"), ("e2", "ws-2")] {
                let e = Empresa::de_json(
                    &json!({ "id": id, "nome": id, "ambientes": [], "agente": {} }),
                )
                .unwrap_or_else(|_| unreachable!());
                bloquear(m.ctx.repo.empresa_criar(e));
                assert!(bloquear(m.ctx.repo.empresa_nicochat_definir(id, Some(ws))).is_ok());
            }
            m
        }

        fn chamar(
            &self,
            metodo: &str,
            url: &str,
            token: Option<&str>,
            corpo: Json,
            extra: &[(&str, &str)],
        ) -> (u16, Json, Vec<(String, String)>) {
            self.ip.set(self.ip.get() + 1);
            let mut headers = HashMap::new();
            headers.insert(
                "x-forwarded-for".to_string(),
                format!("10.0.{}.{}", self.ip.get() / 250, self.ip.get() % 250),
            );
            if let Some(t) = token {
                headers.insert("authorization".into(), format!("Bearer {t}"));
            }
            for (k, v) in extra {
                headers.insert((*k).into(), (*v).into());
            }
            let mut req = Req {
                metodo: metodo.into(),
                url: url.into(),
                headers,
                ip: "1.1.1.1".into(),
                fonte: Box::new(crate::nucleo::CorpoPronto(Some(
                    corpo.to_string().into_bytes(),
                ))),
            };
            let r = bloquear(crate::nucleo::tratar(&self.ctx, &mut req));
            let j = match r.corpo {
                CorpoResp::Json(j) => j,
                _ => Json::Null,
            };
            (r.status, j, r.headers)
        }

        fn acesso(&self, rota: &str, corpo: Json) -> (u16, Json, Vec<(String, String)>) {
            self.chamar("POST", &format!("/api/acesso/{rota}"), None, corpo, &[])
        }

        fn ultimo_token(&self) -> crate::mailer::EntregaAcesso {
            self.mailer
                .entregas
                .lock()
                .unwrap()
                .last()
                .cloned()
                .unwrap()
        }
    }

    #[test]
    fn convite_de_uso_unico_sessao_isolamento_e_vencimento() {
        let w = Mundo::novo();
        let senha = "senha-forte-123";
        let (s, m, _) = w.chamar(
            "POST",
            "/workspaces/ws-1/membros",
            Some("ti"),
            json!({ "email": "Bia@T.invalid", "nome": "Bia", "papel": "gestor" }),
            &[],
        );
        assert_eq!(s, 201, "{m}");
        assert_eq!(
            w.acesso(
                "contexto",
                json!({ "workspace_id": "ws-1", "email": "bia@t.invalid" })
            )
            .1,
            json!({ "estado": "convidado", "nome": "Bia" })
        );
        assert_eq!(
            w.acesso(
                "contexto",
                json!({ "workspace_id": "ws-2", "email": "bia@t.invalid" })
            )
            .1,
            json!({ "estado": "sem_acesso", "nome": null })
        );
        assert_eq!(
            w.acesso(
                "esqueci",
                json!({ "workspace_id": "ws-1", "email": "bia@t.invalid" })
            )
            .1,
            json!({ "ok": true })
        );
        let tk = w.ultimo_token();
        assert_eq!(
            (tk.tipo.as_str(), tk.workspace_id.as_str()),
            ("convite", "ws-1")
        );
        let base = json!({ "workspace_id": "ws-1", "email": "bia@t.invalid", "token": tk.token, "senha": senha, "nome": "Beatriz" });
        assert_eq!(w.acesso("definir-senha", base.clone()).0, 200);
        assert_eq!(w.acesso("definir-senha", base).0, 400, "uso único");
        let (s, e, h) = w.acesso(
            "entrar",
            json!({ "workspace_id": "ws-1", "email": "bia@t.invalid", "senha": senha }),
        );
        assert_eq!(s, 200, "{e}");
        let cookie = h
            .iter()
            .find(|(k, _)| k == "Set-Cookie")
            .map(|(_, v)| v.clone())
            .unwrap();
        for parte in ["HttpOnly", "Secure", "SameSite=None"] {
            assert!(cookie.contains(parte));
        }
        let token = e["token"].as_str().unwrap().to_string();
        assert_eq!(
            w.chamar("GET", "/eu", Some(&token), json!({}), &[]).1["email"],
            "bia@t.invalid"
        );
        let pelo_cookie = format!("k1_acesso={token}");
        assert_eq!(
            w.chamar(
                "GET",
                "/eu",
                None,
                json!({}),
                &[("cookie", &pelo_cookie), ("x-chatflow-acesso", "1")]
            )
            .0,
            200
        );
        assert_eq!(
            w.chamar("GET", "/eu", None, json!({}), &[("cookie", &pelo_cookie)])
                .0,
            401,
            "cookie sem o cabeçalho não vale"
        );
        assert_eq!(
            w.chamar("GET", "/empresas/e2/agente", Some(&token), json!({}), &[])
                .0,
            403,
            "isolamento"
        );
        assert_eq!(
            w.chamar("GET", "/usuarios", Some(&token), json!({}), &[]).0,
            403
        );
        assert_eq!(
            w.chamar(
                "PATCH",
                "/api/acesso/nome",
                Some(&token),
                json!({ "nome": "Bea" }),
                &[]
            )
            .1,
            json!({ "nome": "Bea" })
        );
        let (_, hist, _) = w.chamar("GET", "/empresas/e1/historico", Some("ti"), json!({}), &[]);
        let ev = hist
            .as_array()
            .unwrap()
            .iter()
            .find(|x| x["acao"] == "senha_criada")
            .unwrap();
        assert_eq!(ev["usuarioEmail"], "bia@t.invalid");
        assert!(!hist.to_string().contains("tk_"));
        // redefinição derruba a sessão
        w.acesso(
            "esqueci",
            json!({ "workspace_id": "ws-1", "email": "bia@t.invalid" }),
        );
        let tk2 = w.ultimo_token();
        assert_eq!(tk2.tipo, "redefinicao");
        assert_eq!(w.acesso("definir-senha", json!({ "workspace_id": "ws-1", "email": "bia@t.invalid", "token": tk2.token, "senha": "outra-senha-456", "nome": "Bea" })).0, 200);
        assert_eq!(w.chamar("GET", "/eu", Some(&token), json!({}), &[]).0, 401);
        // convite vencido
        w.acesso(
            "esqueci",
            json!({ "workspace_id": "ws-1", "email": "bia@t.invalid" }),
        );
        let tk3 = w.ultimo_token();
        w.plat.0.fetch_add(2 * 60 * 60 * 1000, Ordering::SeqCst);
        let r = w.acesso("definir-senha", json!({ "workspace_id": "ws-1", "email": "bia@t.invalid", "token": tk3.token, "senha": senha, "nome": "Bea" }));
        assert_eq!(
            (r.0, r.1),
            (400, json!({ "erro": "link inválido ou expirado" }))
        );
    }

    #[test]
    fn codigo_do_convite_sai_uma_vez_e_vinculo_do_nicochat() {
        let w = Mundo::novo();
        let senha = "senha-forte-123";
        let (s, n, _) = w.chamar(
            "POST",
            "/workspaces/ws-1/membros",
            Some("ti"),
            json!({ "email": "nel@t.invalid", "nome": "Nel", "papel": "equipe" }),
            &[],
        );
        assert_eq!(s, 201, "{n}");
        let velho = n["codigoConvite"].as_str().unwrap().to_string();
        assert!(velho.starts_with("tk_"));
        let id = n["id"].as_str().unwrap().to_string();
        // a listagem e o histórico nunca trazem o código
        let lista = w.chamar(
            "GET",
            "/workspaces/ws-1/membros",
            Some("ti"),
            Json::Null,
            &[],
        );
        assert!(!lista.1.to_string().contains(&velho));
        // reemitir invalida o anterior
        let (s, re, _) = w.chamar(
            "POST",
            &format!("/workspaces/ws-1/membros/{id}/convite"),
            Some("ti"),
            Json::Null,
            &[],
        );
        assert_eq!(s, 200, "{re}");
        let novo = re["codigoConvite"].as_str().unwrap().to_string();
        assert_ne!(novo, velho);
        let corpo = |t: &str| json!({ "workspace_id": "ws-1", "email": "nel@t.invalid", "token": t, "senha": senha, "nome": "Nel" });
        assert_eq!(w.acesso("definir-senha", corpo(&velho)).0, 400);
        assert_eq!(w.acesso("definir-senha", corpo(&novo)).0, 200);
        let hist = w
            .chamar("GET", "/empresas/e1/historico", Some("ti"), Json::Null, &[])
            .1
            .to_string();
        assert!(hist.contains("convite_reemitido") && !hist.contains("tk_"));
        assert_eq!(
            w.chamar(
                "POST",
                "/workspaces/ws-1/membros/nao-existe/convite",
                Some("ti"),
                Json::Null,
                &[]
            )
            .0,
            404
        );
        w.chamar(
            "PATCH",
            &format!("/workspaces/ws-1/membros/{id}"),
            Some("ti"),
            json!({ "ativo": false }),
            &[],
        );
        assert_eq!(
            w.chamar(
                "POST",
                &format!("/workspaces/ws-1/membros/{id}/convite"),
                Some("ti"),
                Json::Null,
                &[]
            )
            .0,
            409
        );
    }

    #[test]
    fn workspace_com_varias_empresas_e_empresas_permitidas() {
        let w = Mundo::novo();
        let senha = "senha-forte-123";
        let ti = Some("ti");
        let ch = |m: &str, u: &str, t: Option<&str>, c: Json| w.chamar(m, u, t, c, &[]);
        // o ADM cria workspace e empresas dentro dele
        assert_eq!(
            ch(
                "POST",
                "/workspaces",
                ti,
                json!({ "id": 119255, "nome": "Unnica Flow" })
            )
            .1,
            json!({ "id": "119255", "nome": "Unnica Flow", "empresas": 0 })
        );
        assert_eq!(
            ch(
                "POST",
                "/workspaces",
                ti,
                json!({ "id": "119255", "nome": "X" })
            )
            .0,
            409
        );
        for ruim in [
            json!({ "id": "com espaco", "nome": "X" }),
            json!({ "id": "a/b", "nome": "X" }),
            json!({ "id": "ok", "nome": " " }),
            json!({ "id": "ok" }),
        ] {
            assert_eq!(ch("POST", "/workspaces", ti, ruim).0, 400);
        }
        assert_eq!(
            ch(
                "POST",
                "/workspaces",
                Some("tcl"),
                json!({ "id": "n", "nome": "N" })
            )
            .0,
            401
        );
        let a = ch(
            "POST",
            "/workspaces/119255/empresas",
            ti,
            json!({ "nome": "Alfa" }),
        )
        .1;
        let b = ch(
            "POST",
            "/workspaces/119255/empresas",
            ti,
            json!({ "nome": "Beta" }),
        )
        .1;
        assert_eq!(a["workspaceId"], "119255");
        let (ea, eb) = (
            a["id"].as_str().unwrap().to_string(),
            b["id"].as_str().unwrap().to_string(),
        );
        assert_eq!(
            ch(
                "POST",
                "/workspaces/nada/empresas",
                ti,
                json!({ "nome": "Z" })
            )
            .0,
            404
        );
        assert_eq!(
            ch(
                "POST",
                "/empresas",
                ti,
                json!({ "nome": "Z", "workspace_id": "nada" })
            )
            .0,
            404
        );
        assert_eq!(ch("DELETE", "/workspaces/119255", ti, Json::Null).0, 409);
        assert_eq!(
            ch(
                "PATCH",
                "/workspaces/119255",
                ti,
                json!({ "nome": "Unnica" })
            )
            .1,
            json!({ "id": "119255", "nome": "Unnica" })
        );
        // membro gestor só da empresa Beta
        let (s, g, _) = ch(
            "POST",
            "/workspaces/119255/membros",
            ti,
            json!({ "email": "gea@t.invalid", "nome": "Gea", "papel": "gestor", "empresas": [eb] }),
        );
        assert_eq!(s, 201, "{g}");
        let cod = g["codigoConvite"].as_str().unwrap().to_string();
        assert_eq!(w.acesso("definir-senha", json!({ "workspace_id": "119255", "email": "gea@t.invalid", "token": cod, "senha": senha, "nome": "Gea" })).0, 200);
        let (s, e, _) = w.acesso(
            "entrar",
            json!({ "workspace_id": "119255", "email": "gea@t.invalid", "senha": senha }),
        );
        assert_eq!(s, 200, "{e}");
        assert_eq!(e["usuario"]["empresas"], json!([eb]));
        let tk = e["token"].as_str().unwrap().to_string();
        let gt = Some(tk.as_str());
        let ids: Vec<String> = ch("GET", "/empresas", gt, Json::Null)
            .1
            .as_array()
            .unwrap()
            .iter()
            .map(|x| x["id"].as_str().unwrap().to_string())
            .collect();
        assert_eq!(ids, vec![eb.clone()]);
        assert_eq!(
            ch("GET", &format!("/empresas/{ea}/agente"), gt, Json::Null).0,
            403
        );
        assert_eq!(
            ch("GET", &format!("/empresas/{eb}/agente"), gt, Json::Null).0,
            200
        );
        // gestor só concede o que tem; empresa de outro workspace é recusada; criação de workspace e empresa fica com o ADM
        let cria = |emp: Json| {
            ch(
                "POST",
                "/workspaces/119255/membros",
                gt,
                json!({ "email": "zed@t.invalid", "nome": "Zed", "papel": "equipe", "empresas": emp }),
            )
        };
        assert_eq!(cria(json!([eb, ea])).0, 403);
        assert_eq!(cria(json!([eb])).0, 201);
        assert_eq!(ch("POST", "/workspaces/119255/membros", ti, json!({ "email": "out@t.invalid", "nome": "Out", "papel": "equipe", "empresas": ["e2"] })).0, 400);
        assert_eq!(
            ch(
                "PATCH",
                "/workspaces/119255/membros/x",
                ti,
                json!({ "empresas": "x" })
            )
            .0,
            404
        );
        assert_eq!(ch("GET", "/workspaces/ws-1/membros", gt, Json::Null).0, 403);
        assert_eq!(
            ch("GET", "/workspaces/nao-existe/membros", gt, Json::Null).0,
            403
        );
        assert_eq!(
            ch("GET", "/workspaces/nao-existe/membros", ti, Json::Null).0,
            404
        );
        assert_eq!(
            ch(
                "POST",
                "/workspaces",
                gt,
                json!({ "id": "x1", "nome": "X" })
            )
            .0,
            403
        );
        assert_eq!(
            ch(
                "POST",
                "/workspaces/119255/empresas",
                gt,
                json!({ "nome": "Nova" })
            )
            .0,
            403
        );
        // ADM do workspace (e-mail ADM) vê todas e cria empresa só no próprio workspace
        bloquear(w.ctx.repo.adm_email_adicionar("chefe@t.invalid"));
        assert_eq!(
            w.acesso(
                "esqueci",
                json!({ "workspace_id": "119255", "email": "chefe@t.invalid" })
            )
            .0,
            200
        );
        let cod = w.ultimo_token().token;
        assert_eq!(w.acesso("definir-senha", json!({ "workspace_id": "119255", "email": "chefe@t.invalid", "token": cod, "senha": senha, "nome": "Chefe" })).0, 200);
        let (_, e, _) = w.acesso(
            "entrar",
            json!({ "workspace_id": "119255", "email": "chefe@t.invalid", "senha": senha }),
        );
        let tk = e["token"].as_str().unwrap().to_string();
        let at = Some(tk.as_str());
        assert_eq!(e["usuario"]["papel"], "adm");
        assert_eq!(
            ch("GET", "/empresas", at, Json::Null)
                .1
                .as_array()
                .unwrap()
                .len(),
            2
        );
        let (s, n, _) = ch("POST", "/empresas", at, json!({ "nome": "Pelo iFrame" }));
        assert_eq!((s, n["workspaceId"].clone()), (201, json!("119255")));
        assert_eq!(
            ch(
                "POST",
                "/workspaces/ws-1/empresas",
                at,
                json!({ "nome": "Fora" })
            )
            .0,
            403
        );
        assert_eq!(
            ch(
                "POST",
                "/workspaces",
                at,
                json!({ "id": "x1", "nome": "X" })
            )
            .0,
            403
        );
        assert_eq!(
            ch("GET", "/empresas", at, Json::Null)
                .1
                .as_array()
                .unwrap()
                .len(),
            3
        );
        assert_eq!(
            ch("GET", "/empresas", gt, Json::Null)
                .1
                .as_array()
                .unwrap()
                .len(),
            1
        );
        // a rota antiga de vínculo não existe mais
        assert_eq!(
            ch(
                "PUT",
                &format!("/empresas/{ea}/nicochat"),
                ti,
                json!({ "workspace_id": "1" })
            )
            .0,
            404
        );
    }

    #[test]
    fn adm_sem_pre_cadastro_e_limite_de_tentativas() {
        let w = Mundo::novo();
        bloquear(w.ctx.repo.adm_email_adicionar("root@t.invalid"));
        assert_eq!(
            w.acesso(
                "contexto",
                json!({ "workspace_id": "ws-2", "email": "root@t.invalid" })
            )
            .1,
            json!({ "estado": "convidado", "nome": null })
        );
        w.acesso(
            "esqueci",
            json!({ "workspace_id": "ws-2", "email": "root@t.invalid" }),
        );
        let tk = w.ultimo_token();
        assert_eq!(w.acesso("definir-senha", json!({ "workspace_id": "ws-2", "email": "root@t.invalid", "token": tk.token, "senha": "senha-forte-123", "nome": "Raiz" })).0, 200);
        let (s, e, _) = w.acesso("entrar", json!({ "workspace_id": "ws-2", "email": "root@t.invalid", "senha": "senha-forte-123" }));
        assert_eq!((s, e["usuario"]["papel"].as_str()), (200, Some("adm")));
        let t = e["token"].as_str().unwrap();
        assert_eq!(
            w.chamar("GET", "/empresas/e2/agente", Some(t), json!({}), &[])
                .0,
            200
        );
        assert_eq!(
            w.chamar("GET", "/empresas/e1/agente", Some(t), json!({}), &[])
                .0,
            403
        );
        // limite: 5 erradas e a próxima, mesmo certa, é 429
        for i in 0..5 {
            assert_eq!(w.acesso("entrar", json!({ "workspace_id": "ws-2", "email": "root@t.invalid", "senha": format!("errada-{i}") })).0, 401);
        }
        assert_eq!(w.acesso("entrar", json!({ "workspace_id": "ws-2", "email": "root@t.invalid", "senha": "senha-forte-123" })).0, 429);
    }

    #[test]
    fn frame_ancestors_recusa_fontes_malformadas() {
        assert_eq!(
            fontes_de_frame(
                "https://a.exemplo.invalid https://*.b.exemplo.invalid, https://c.exemplo.invalid:8443"
            ),
            [
                "https://a.exemplo.invalid",
                "https://*.b.exemplo.invalid",
                "https://c.exemplo.invalid:8443"
            ]
        );
        assert!(
            fontes_de_frame("http://inseguro.invalid; script-src * https://x.invalid/caminho *")
                .is_empty()
        );
        let mut cfg = Config::nova(Tokens::default());
        assert_eq!(cabecalhos_pagina(&cfg)[0].1, "frame-ancestors 'self'");
        cfg.frame_ancestors = fontes_de_frame("https://a.exemplo.invalid");
        assert_eq!(
            cabecalhos_pagina(&cfg)[0].1,
            "frame-ancestors https://a.exemplo.invalid"
        );
    }
}
