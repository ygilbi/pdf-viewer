# NOTES

Decisions, commands, paths and numbers worth keeping across long sessions (compaction drops them).

| RULE | WHY | WHAT-WOULD-CHANGE-IT |
|------|-----|----------------------|
| Edit mode: a selected element (measurement, markup, signature, calibration line) shows a red "מחק …" button above the toolbar; Delete/Backspace also delete; Ctrl+Z restores | Phones have no Delete key — signatures and the calibration line could not be deleted there (reproduced 2× phone + 2× desktop, 2026-11-29) | A long-press delete (pending owner approval) or a per-element context menu |
| The calibration line is selectable only in edit mode, only along the line; over an area / opening it wins | Areas are hit anywhere inside, so they would always cover the line | If users select the calibration by mistake while editing areas |
| Undo / redo / snap stay in the floating capsule (not in the top bar) | Frequent action needs one tap in a fixed spot; the phone top bar is full (moving them in re-creates QA #1: buttons scrolled off-screen); the capsule's issues (ghosted, small) were fixed (70% idle, opaque, 44px) | Owner asks for it, or the top bar gets a "more ⋯" overflow so there is room |
| Design direction "גרפיט וסרט מדידה" applied via tailwind tokens (slate→graphite, sky→tape yellow w/ dark text, amber→orange), IBM Plex fonts self-hosted | Owner approved 2026-11-30; tokens keep every screen consistent | A light theme for outdoor use (PRODUCT.md: undecided) |
