//! Contexto completo do agente de uma empresa, pronto para o sistema de conversa (espelha `src/contexto.js`):
//! o bloco do agente, os recursos ligados, a base de conhecimento e um prompt montado.
//! Sem travessões nos textos (regra do design system para textos de agente).

use crate::agentes::{empresa, ler_config};
use crate::conhecimento::{listar_publico, tamanho16};
use crate::util::Res;
use one_store::{Empresa, Json, Repositorio};
use serde_json::json;

/// Recursos que a empresa usa e os endereços que o sistema de conversa pode chamar.
pub fn recursos_de(e: &Empresa) -> Json {
    let base = format!("/empresas/{}", e.id);
    let mut ep: Vec<Json> = vec![
        json!({ "metodo": "GET", "caminho": format!("{base}/contexto"), "descricao": "contexto completo do agente em uma chamada" }),
        json!({ "metodo": "GET", "caminho": format!("{base}/agente"), "descricao": "configuração do agente" }),
    ];
    if e.modulos.reservas {
        ep.push(json!({ "metodo": "GET", "caminho": format!("{base}/disponibilidade?data=AAAA-MM-DD&horario=HH:MM&pessoas=N"), "descricao": "mesas livres por ambiente" }));
        ep.push(json!({ "metodo": "POST", "caminho": format!("{base}/reservas"), "descricao": "registrar reserva (cabeçalho Idempotency-Key)" }));
    }
    if e.modulos.conhecimento {
        ep.push(json!({ "metodo": "GET", "caminho": format!("{base}/conhecimento/buscar?q=ASSUNTO"), "descricao": "busca no conhecimento (preços, horários, regras): devolve só o que interessa" }));
        ep.push(json!({ "metodo": "GET", "caminho": format!("{base}/conhecimento"), "descricao": "todos os itens de conhecimento (textos, tabelas, documentos)" }));
        ep.push(json!({ "metodo": "GET", "caminho": format!("{base}/conhecimento/:itemId"), "descricao": "um item" }));
    }
    json!({ "empresa": e.nome, "reservas": e.modulos.reservas, "conhecimento": e.modulos.conhecimento, "endpoints": ep })
}

/// Acima deste tamanho (em unidades UTF-16, como o `length` do JavaScript) o prompt não carrega o conhecimento inteiro.
const LIMITE_PROMPT_CONHECIMENTO: usize = 6000;

fn celula(c: &Json) -> String {
    crate::util::js_string(Some(c))
        .replace('|', "/")
        .replace('\n', " ")
}

fn tabela_markdown(t: &Json) -> String {
    let colunas: Vec<&Json> = t["colunas"]
        .as_array()
        .map(|a| a.iter().collect())
        .unwrap_or_default();
    let mut linhas = vec![
        format!(
            "| {} |",
            colunas
                .iter()
                .map(|c| celula(c))
                .collect::<Vec<_>>()
                .join(" | ")
        ),
        format!(
            "| {} |",
            colunas
                .iter()
                .map(|_| "---")
                .collect::<Vec<_>>()
                .join(" | ")
        ),
    ];
    for l in t["linhas"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default()
    {
        linhas.push(format!(
            "| {} |",
            l.as_array()
                .map(|a| a.iter().map(celula).collect::<Vec<_>>().join(" | "))
                .unwrap_or_default()
        ));
    }
    linhas.join("\n")
}

fn secao(titulo: &str, texto: &str) -> String {
    if texto.trim().is_empty() {
        String::new()
    } else {
        format!("\n## {titulo}\n{}\n", texto.trim())
    }
}

pub fn montar_prompt(e: &Empresa, agente: &Json, itens: &[Json]) -> String {
    let campo = |k: &str| agente[k].as_str().unwrap_or("").to_string();
    let nome = campo("nome");
    let nome = if nome.trim().is_empty() {
        "o assistente".to_string()
    } else {
        nome.trim().to_string()
    };
    let mut p = format!("Você é {nome}, atendente virtual da empresa {}.\n", e.nome);
    if !campo("descricao").trim().is_empty() {
        p.push_str(&format!("\n{}\n", campo("descricao").trim()));
    }
    p.push_str(&secao("Personalidade e objetivo", &campo("personalidade")));
    p.push_str(&secao("Habilidades", &campo("habilidades")));
    p.push_str(&secao("Produtos e serviços", &campo("produtos")));
    p.push_str(&secao("Restrições", &campo("restricoes")));

    // links vão na seção própria abaixo, não na base de conhecimento
    let links: Vec<&Json> = itens
        .iter()
        .filter(|i| i["tipo"].as_str() == Some("link"))
        .collect();
    let saberes: Vec<&Json> = itens
        .iter()
        .filter(|i| i["tipo"].as_str() != Some("link"))
        .collect();
    if e.modulos.conhecimento && !saberes.is_empty() {
        let mut completo = String::new();
        for it in saberes.iter().copied() {
            let titulo = it["titulo"].as_str().unwrap_or("");
            match it["tipo"].as_str() {
                Some("tabela") => completo.push_str(&format!(
                    "\n### {titulo}\n{}\n",
                    tabela_markdown(&it["tabela"])
                )),
                Some("texto") => completo.push_str(&format!(
                    "\n### {titulo}\n{}\n",
                    it["texto"].as_str().unwrap_or("")
                )),
                _ => {
                    let corpo = match it.get("texto").and_then(Json::as_str) {
                        Some(t) => t.to_string(),
                        None => format!(
                            "Arquivo disponível para consulta em {}",
                            it["arquivo"]["url"].as_str().unwrap_or("")
                        ),
                    };
                    completo.push_str(&format!(
                        "\n### {titulo} (documento {})\n{corpo}\n",
                        it["arquivo"]["nome"].as_str().unwrap_or("")
                    ));
                }
            }
        }
        p.push_str("\n## Base de conhecimento\n");
        if tamanho16(&completo) <= LIMITE_PROMPT_CONHECIMENTO {
            p.push_str("Use estas informações para responder. Se algo não estiver aqui, use a função one_buscar_conhecimento; se mesmo assim não achar, diga que vai confirmar com a equipe e não invente.\n");
            p.push_str(&completo);
        } else {
            p.push_str("A empresa tem uma base de conhecimento (preços, horários, regras, documentos). Quando o cliente perguntar sobre preços, produtos, serviços, horários ou regras, chame a função one_buscar_conhecimento com o assunto e responda só com o que ela devolver. Se não achar, diga que vai confirmar com a equipe e não invente.\n");
            let titulos: Vec<&str> = saberes
                .iter()
                .map(|i| i["titulo"].as_str().unwrap_or(""))
                .collect();
            p.push_str(&format!("Assuntos disponíveis: {}.\n", titulos.join("; ")));
        }
    }

    if e.modulos.conhecimento && !links.is_empty() {
        p.push_str("\n## Links para enviar ao cliente\nQuando o cliente pedir o cardápio, a tabela de preços ou outro arquivo desta lista, envie o endereço correspondente, sozinho numa linha, exatamente como está aqui. Não invente nem altere endereços.\n");
        for l in &links {
            p.push_str(&format!(
                "- {}: {}\n",
                l["titulo"].as_str().unwrap_or(""),
                l["link"]["url"].as_str().unwrap_or("")
            ));
        }
    }

    if e.modulos.reservas {
        p.push_str("\n## Reservas de mesa\nPara reservar: 1) pergunte data, horário, número de pessoas e o ambiente preferido; 2) consulte a disponibilidade antes de oferecer qualquer horário; 3) ofereça ao cliente apenas as mesas livres devolvidas; 4) quando o cliente escolher, registre a reserva; 5) antes de registrar, confirme com o cliente o nome e o telefone da reserva e envie em nomeCliente e contato; se o cliente avisou algo importante (aniversário, criança, acessibilidade, alergia), envie em observacao, sem inventar; 6) só confirme ao cliente depois que o sistema responder \"confirmada\". Se a resposta for \"indisponivel\", ofereça as alternativas devolvidas e não prometa mesa.\n");
    }
    format!("{}\n", p.trim())
}

struct Agora {
    data: String,
    horario: String,
    dia_semana: &'static str,
    texto: String,
}

/// Os campos de API usam o relógio de parede do negócio. Só o texto muda de formato.
fn agora_no_fuso(ms: i64, fuso: &str, data_fmt: &str, hora_fmt: &str) -> Res<Agora> {
    use chrono::{Datelike, Timelike};
    const DIAS: [&str; 7] = [
        "domingo",
        "segunda-feira",
        "terça-feira",
        "quarta-feira",
        "quinta-feira",
        "sexta-feira",
        "sábado",
    ];
    let minutos = crate::tempo::agora_minutos(ms, fuso)?;
    let t = chrono::DateTime::from_timestamp(minutos * 60, 0)
        .ok_or_else(|| crate::util::err(400, "data ou horário inválido"))?;
    let dia_semana = DIAS[t.weekday().num_days_from_sunday() as usize];
    let (a, m, d) = (t.year(), t.month(), t.day());
    let data = format!("{a:04}-{m:02}-{d:02}");
    let horario = format!("{:02}:{:02}", t.hour(), t.minute());
    let data_texto = match data_fmt {
        "aaaa-mm-dd" => data.clone(),
        "mm/dd/aaaa" => format!("{m:02}/{d:02}/{a:04}"),
        _ => format!("{d:02}/{m:02}/{a:04}"),
    };
    let hora_texto = if hora_fmt == "12h" {
        let (pm, hora) = t.hour12();
        format!("{hora}:{:02} {}", t.minute(), if pm { "PM" } else { "AM" })
    } else {
        horario.clone()
    };
    Ok(Agora {
        data,
        horario,
        dia_semana,
        texto: format!("{dia_semana}, {data_texto}, {hora_texto}"),
    })
}

pub async fn contexto<R: Repositorio>(
    repo: &R,
    empresa_id: &str,
    agora_ms: i64,
    fuso: &str,
) -> Res<Json> {
    let e = empresa(repo, empresa_id).await?;
    let mut agente = ler_config(repo, empresa_id).await?;
    // o texto do agente pode usar {{data_hora_atual}}
    let data_fmt = e.formatos["data"]
        .as_str()
        .filter(|s| !s.is_empty())
        .unwrap_or("dd/mm/aaaa");
    let hora_fmt = e.formatos["hora"]
        .as_str()
        .filter(|s| !s.is_empty())
        .unwrap_or("24h");
    let momento = agora_no_fuso(agora_ms, fuso, data_fmt, hora_fmt)?;
    if let Some(campos) = agente.as_object_mut() {
        for v in campos.values_mut() {
            if let Json::String(s) = v {
                *s = s.replace("{{data_hora_atual}}", &momento.texto);
            }
        }
    }
    let itens = if e.modulos.conhecimento {
        listar_publico(repo, empresa_id).await?
    } else {
        Vec::new()
    };
    let r = recursos_de(&e);
    let prompt = montar_prompt(&e, &agente, &itens);
    let links_ctx: Vec<Json> = itens
        .iter()
        .filter(|i| i["tipo"].as_str() == Some("link"))
        .map(|i| json!({ "titulo": i["titulo"], "url": i["link"]["url"] }))
        .collect();
    Ok(json!({
        "empresa": { "id": e.id, "nome": e.nome },
        "agente": agente,
        "recursos": { "reservas": r["reservas"], "conhecimento": r["conhecimento"] },
        "conhecimento": itens,
        "links": links_ctx,
        "formatos": { "data": data_fmt, "hora": hora_fmt },
        "agora": {
            "data": momento.data, "horario": momento.horario,
            "diaSemana": momento.dia_semana, "texto": momento.texto,
        },
        "prompt": format!("Data e hora atual: {}\n{prompt}", momento.texto),
    }))
}

#[cfg(test)]
mod testes {
    #![allow(clippy::unwrap_used)]
    use super::*;
    #[test]
    fn contexto_na_virada_do_dia() {
        let ms = chrono::DateTime::parse_from_rfc3339("2026-12-18T02:05:00Z")
            .unwrap()
            .timestamp_millis();
        let local = agora_no_fuso(ms, crate::tempo::FUSO_PADRAO, "dd/mm/aaaa", "24h").unwrap();
        assert_eq!(local.texto, "quinta-feira, 17/12/2026, 23:05");
        assert_eq!(local.data, "2026-12-17");
        assert_eq!(local.horario, "23:05");
        assert_eq!(
            agora_no_fuso(ms, "UTC", "mm/dd/aaaa", "12h").unwrap().texto,
            "sexta-feira, 12/18/2026, 2:05 AM"
        );
    }
}
