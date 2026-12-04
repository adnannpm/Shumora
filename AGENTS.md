# Shumora — UI design rules

These rules are mandatory for new or redesigned renderer UI. Do not add a competing design system, theme, icon set, or UI font without maintainer approval. Existing UI can migrate as it is redesigned; do not rewrite unrelated screens.

| Area | Required standard |
| --- | --- |
| UI styling | **WebTUI + Tailwind CSS.** Use WebTUI for the terminal-style primitives and visual language; use Tailwind CSS for layout, spacing, and local styling. |
| Color themes | **Catppuccin / Tokyo Night only.** Use shared semantic tokens for surfaces, text, borders, accents, and states. Do not hard-code palette values in components or introduce a third theme. |
| Icons | **Lucide + Nerd Fonts.** Use Lucide for UI controls and navigation, and Nerd Fonts glyphs for terminal, CLI, and workspace markers. Do not use emoji as control icons. Give icon-only controls accessible names. |
| Typography | **Geist Mono / JetBrains Mono only** as project UI typefaces. Use Geist Mono for the app UI and JetBrains Mono for terminal and CLI surfaces. Use a compatible Nerd Font where glyph coverage is needed, with a generic monospace fallback. |

## Terminal, CLI, and Spaces sidebar

The sidebar for terminals, CLI sessions, and Spaces **must follow Dockview / Paneforge design patterns**. This rule is scoped to the workspace sidebar, not general app navigation. Dockview and Paneforge are design references; this does not require installing either library.

- Use compact panel headers and clear grouping for spaces and their sessions. Distinguish the active space and focused pane without relying on color alone.
- Use docking-style tabs for terminal views and visible split handles where panels are resizable. Keep pane and sidebar controls consistent with the main workspace.
- Resizing, collapsing, and switching views must not stop running sessions. Controls must work by keyboard and show a visible focus state.

## Before merging UI changes

- Verify the changed screens in both Catppuccin and Tokyo Night, including contrast, focus states, and icon rendering.
- For sidebar changes, check active and inactive states, narrow and collapsed layouts, keyboard navigation, and resizing. Confirm running terminals survive view-only changes.
- Run the relevant renderer tests and type check. Review the affected screens visually; passing tests alone do not prove the design matches these rules.
