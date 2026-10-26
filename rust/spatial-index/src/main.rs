use std::collections::{BTreeSet, HashSet};
use std::io::{self, Read};

use rstar::{RTree, RTreeObject, AABB};
use serde::{Deserialize, Serialize};

const CONTRACT_VERSION: &str = "spatial.rtree.v1";
const RSTAR_VERSION: &str = "0.12.2";

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct Bounds {
    min_x: f64,
    min_y: f64,
    max_x: f64,
    max_y: f64,
}

impl Bounds {
    fn validate(&self) -> Result<(), String> {
        if ![self.min_x, self.min_y, self.max_x, self.max_y]
            .iter()
            .all(|value| value.is_finite())
            || self.min_x > self.max_x
            || self.min_y > self.max_y
        {
            return Err("Spatial bounds must be finite and ordered.".to_owned());
        }
        Ok(())
    }

    fn envelope(&self) -> AABB<[f64; 2]> {
        AABB::from_corners([self.min_x, self.min_y], [self.max_x, self.max_y])
    }
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct SpatialItem {
    id: String,
    frame: String,
    bounds: Bounds,
    source_ids: Vec<String>,
}

#[derive(Clone)]
struct IndexedItem(SpatialItem);

impl RTreeObject for IndexedItem {
    type Envelope = AABB<[f64; 2]>;

    fn envelope(&self) -> Self::Envelope {
        self.0.bounds.envelope()
    }
}

#[derive(Debug, Deserialize)]
struct Query {
    frame: String,
    bounds: Bounds,
}

#[derive(Debug, Deserialize)]
struct Request {
    frame: String,
    items: Vec<SpatialItem>,
    query: Query,
}

#[derive(Serialize)]
struct Kernel {
    name: &'static str,
    version: &'static str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SpatialView {
    contract: &'static str,
    contract_version: &'static str,
    frame: String,
    query: Bounds,
    items: Vec<SpatialItem>,
    source_ids: Vec<String>,
    authoritative: bool,
    kernel: Kernel,
}

fn query(request: Request) -> Result<SpatialView, String> {
    if request.frame.is_empty() || request.query.frame != request.frame {
        return Err("The index and query must declare the same coordinate frame.".to_owned());
    }
    if request.items.is_empty() {
        return Err("The rstar index needs at least one item.".to_owned());
    }
    request.query.bounds.validate()?;

    let mut ids = HashSet::new();
    for item in &request.items {
        item.bounds.validate()?;
        if item.id.is_empty()
            || !ids.insert(item.id.clone())
            || item.frame != request.frame
            || item.source_ids.is_empty()
            || item.source_ids.iter().any(String::is_empty)
        {
            return Err(
                "Indexed items need unique IDs, one shared frame, and source lineage.".to_owned(),
            );
        }
    }

    let tree = RTree::bulk_load(request.items.into_iter().map(IndexedItem).collect());
    let mut items: Vec<SpatialItem> = tree
        .locate_in_envelope_intersecting(&request.query.bounds.envelope())
        .map(|item| item.0.clone())
        .collect();
    items.sort_by(|left, right| left.id.cmp(&right.id));
    let source_ids = items
        .iter()
        .flat_map(|item| item.source_ids.iter().cloned())
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect();

    Ok(SpatialView {
        contract: "spatial.rtree",
        contract_version: CONTRACT_VERSION,
        frame: request.frame,
        query: request.query.bounds,
        items,
        source_ids,
        authoritative: false,
        kernel: Kernel {
            name: "rstar",
            version: RSTAR_VERSION,
        },
    })
}

fn run(input: &str) -> Result<String, String> {
    let request: Request =
        serde_json::from_str(input).map_err(|error| format!("Invalid spatial request: {error}"))?;
    let view = query(request)?;
    serde_json::to_string(&view)
        .map_err(|error| format!("Could not serialize spatial view: {error}"))
}

fn main() {
    let mut input = String::new();
    if let Err(error) = io::stdin().read_to_string(&mut input) {
        fail(&format!("Could not read spatial request: {error}"));
    }
    match run(&input) {
        Ok(output) => println!("{output}"),
        Err(error) => fail(&error),
    }
}

fn fail(message: &str) -> ! {
    eprintln!(
        "{}",
        serde_json::json!({ "error": "spatial-index", "message": message })
    );
    std::process::exit(2)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item(id: &str, frame: &str, min_x: f64, source_id: &str) -> SpatialItem {
        SpatialItem {
            id: id.to_owned(),
            frame: frame.to_owned(),
            bounds: Bounds {
                min_x,
                min_y: 0.0,
                max_x: min_x + 1.0,
                max_y: 1.0,
            },
            source_ids: vec![source_id.to_owned()],
        }
    }

    #[test]
    fn bounded_view_keeps_lineage_and_withholds_authority() {
        let view = query(Request {
            frame: "OGC:CRS84".to_owned(),
            items: vec![
                item("inside", "OGC:CRS84", 0.0, "obs-inside"),
                item("outside", "OGC:CRS84", 10.0, "obs-outside"),
            ],
            query: Query {
                frame: "OGC:CRS84".to_owned(),
                bounds: Bounds {
                    min_x: -1.0,
                    min_y: -1.0,
                    max_x: 2.0,
                    max_y: 2.0,
                },
            },
        })
        .expect("query should succeed");

        assert_eq!(view.items.len(), 1);
        assert_eq!(view.items[0].id, "inside");
        assert_eq!(view.source_ids, vec!["obs-inside"]);
        assert!(!view.authoritative);
    }

    #[test]
    fn mixed_frames_are_refused() {
        let result = query(Request {
            frame: "OGC:CRS84".to_owned(),
            items: vec![item("local", "LOCAL:YARD", 0.0, "obs-local")],
            query: Query {
                frame: "OGC:CRS84".to_owned(),
                bounds: Bounds {
                    min_x: -1.0,
                    min_y: -1.0,
                    max_x: 2.0,
                    max_y: 2.0,
                },
            },
        });
        assert!(result.is_err());
    }
}
