use serde::{Deserialize, Serialize};
use std::collections::HashSet;

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
enum Orientation {
    Right,
    Down,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(untagged)]
enum SplitTree {
    Group(usize),
    Split {
        orientation: Orientation,
        ratio: f64,
        first: Box<SplitTree>,
        second: Box<SplitTree>,
    },
}

impl SplitTree {
    fn validate(&self, group_count: usize, leaves: &mut HashSet<usize>, depth: usize) -> bool {
        match self {
            Self::Group(index) => *index < group_count && leaves.insert(*index),
            Self::Split {
                ratio,
                first,
                second,
                ..
            } => {
                depth < 3
                    && (25.0..=75.0).contains(ratio)
                    && first.validate(group_count, leaves, depth + 1)
                    && second.validate(group_count, leaves, depth + 1)
            }
        }
    }
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
struct TabGroup {
    ids: Vec<String>,
    active: String,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
struct Layout {
    groups: Vec<TabGroup>,
    focused: usize,
    orientation: Orientation,
    tree: SplitTree,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
struct Space {
    id: String,
    name: String,
    layout: Layout,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct Spaces {
    #[serde(deserialize_with = "Deserialize::deserialize")]
    active: Option<String>,
    spaces: Vec<Space>,
}

impl Spaces {
    pub fn tab_ids(&self) -> impl Iterator<Item = &str> {
        self.spaces
            .iter()
            .flat_map(|space| &space.layout.groups)
            .flat_map(|group| group.ids.iter().map(String::as_str))
    }

    pub fn is_empty(&self) -> bool {
        self.spaces.is_empty()
    }

    pub fn validate(&self) -> Result<(), String> {
        let mut space_ids = HashSet::new();
        let mut tab_ids = HashSet::new();
        if self.spaces.iter().any(|space| {
            let layout = &space.layout;
            let count = layout.groups.len();
            let mut leaves = HashSet::new();
            space.id.is_empty()
                || !space_ids.insert(&space.id)
                || space.name.trim().is_empty()
                || !(1..=4).contains(&count)
                || layout.focused >= count
                || !layout.tree.validate(count, &mut leaves, 0)
                || leaves.len() != count
                || layout.groups.iter().any(|group| {
                    let valid_active = if group.ids.is_empty() {
                        count == 1 && group.active.is_empty()
                    } else {
                        group.ids.contains(&group.active)
                    };
                    !valid_active
                        || group
                            .ids
                            .iter()
                            .any(|id| id.is_empty() || !tab_ids.insert(id))
                })
        }) || (match &self.active {
            Some(active) => !space_ids.contains(active),
            None => !self.is_empty(),
        }) {
            return Err("Invalid saved workspace layout".into());
        }
        Ok(())
    }
}
