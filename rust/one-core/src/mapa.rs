//! Mapa de mesas (espelha `src/mapa.js`).

use crate::agentes::empresa;
use crate::reservas::DURACAO_MIN;
use crate::tempo::minutos_absolutos;
use crate::util::Res;
use one_store::{Json, Repositorio};
use serde_json::{Map, json};

pub async fn mapa<R: Repositorio>(
    repo: &R,
    empresa_id: &str,
    data: &str,
    horario: &str,
) -> Res<Json> {
    let l = empresa(repo, empresa_id).await?;
    let i = minutos_absolutos(data, horario)?;
    let confirmadas = repo
        .reserva_confirmadas_na_janela(empresa_id, i, i + DURACAO_MIN, None)
        .await;
    let ambientes: Vec<Json> = l
        .ambientes
        .iter()
        .map(|a| {
            let mesas: Vec<Json> = a
                .mesas
                .iter()
                .map(|m| {
                    let r = confirmadas.iter().find(|x| {
                        x.mesa_id.as_deref() == Some(m.id.as_str())
                            && i < x.fim
                            && i + DURACAO_MIN > x.inicio
                    });
                    let reserva = r.map_or(Json::Null, |r| {
                        let mut o = Map::new();
                        o.insert("criadaEm".into(), r.criada_em.clone().into());
                        o.insert("horario".into(), r.horario.clone().into());
                        o.insert("pessoas".into(), r.pessoas.into());
                        o.insert("status".into(), r.status.clone().into());
                        if let Some(n) = r.nome_cliente.as_ref().filter(|s| !s.is_empty()) {
                            o.insert("nomeCliente".into(), n.clone().into());
                        }
                        if let Some(c) = r.contato.as_ref().filter(|s| !s.is_empty()) {
                            o.insert("contato".into(), c.clone().into());
                        }
                        if let Some(t) = r.observacao.as_ref().filter(|s| !s.is_empty()) {
                            o.insert("observacao".into(), t.clone().into());
                        }
                        Json::Object(o)
                    });
                    let mut mesa = json!({ "id": m.id, "capacidade": m.capacidade, "reservavel": m.reservavel });
                    if !m.descricao.is_empty() {
                        mesa["descricao"] = m.descricao.clone().into();
                    }
                    mesa["situacao"] = if r.is_some() { "reservada" } else { "livre" }.into();
                    mesa["reserva"] = json!(reserva);
                    mesa
                })
                .collect();
            json!({ "ambiente": a.nome, "mesas": mesas })
        })
        .collect();
    Ok(Json::Array(ambientes))
}
