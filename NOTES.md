# NOTES

Decisions, commands, paths and numbers worth keeping across long sessions (compaction drops them).

| RULE | WHY | WHAT-WOULD-CHANGE-IT |
|------|-----|----------------------|
| Edit mode: a selected element (measurement, markup, signature, calibration line) shows a red "מחק …" button above the toolbar; Delete/Backspace also delete; Ctrl+Z restores | Phones have no Delete key — signatures and the calibration line could not be deleted there (reproduced 2× phone + 2× desktop, 2026-11-29) | A long-press delete (pending owner approval) or a per-element context menu |
| The calibration line is selectable only in edit mode, only along the line; over an area / opening it wins | Areas are hit anywhere inside, so they would always cover the line | If users select the calibration by mistake while editing areas |
| Undo / redo / snap stay in the floating capsule (not in the top bar) | Frequent action needs one tap in a fixed spot; the phone top bar is full (moving them in re-creates QA #1: buttons scrolled off-screen); the capsule's issues (ghosted, small) were fixed (70% idle, opaque, 44px) | Owner asks for it, or the top bar gets a "more ⋯" overflow so there is room |
| Design direction "גרפיט וסרט מדידה" applied via tailwind tokens (slate→graphite, sky→tape yellow w/ dark text, amber→orange), IBM Plex fonts self-hosted | Owner approved 2026-11-30; tokens keep every screen consistent | A light theme for outdoor use (PRODUCT.md: undecided) |
| Desktop program updates (0.4.0): checked on every launch via `/api/desktop/update` (Vercel → GitHub releases, CDN 5 min); installs only after the user confirms; SHA-256 from GitHub's asset digest; Windows `Setup.exe /S --updated --force-run`; rollback = install the previous release | Owner's answers 2026-12-06 (1ב 2 ask 3 every launch 4 Vercel 7 rollback 8 one PC) | Owner asks for silent installs, a beta channel, or a code-signing certificate |
| Installer files stay on GitHub Releases, not Vercel: ~120 MB per file is too big for a git-based Vercel deploy; Vercel serves only the feed | Size limits | Releases move to Vercel Blob / another host |
| Web-content check is forced on launch (`runUpdateCheck(true)`); the 6 h re-check keeps the weekly rule (updater tests unchanged) | Owner: "בכל פתיחת התוכנה" | Owner asks for a different schedule |
| macOS: zip + dmg per arch, `mac.identity: null` + `scripts/adhoc-sign.cjs` (ad-hoc), Gatekeeper warning stays; self-update swaps the .app (refuses when translocated / not writable) | Owner: warning stays (5), Mac too (13). Not run on a real Mac yet | A Mac test run, or an Apple Developer ID |
| "הגדרות התוכנה": top bar gear (desktop only, `appSettings` in the user group) + empty-screen link; holds the update manager and the permanent "הגדר כתוכנת PDF ראשית" | Owner (10ב) | — |
| .pdf file icon = option 10 "תג אפליקציה" (graphite page, tape-yellow badge, graphite P), drawn in scripts/make-icons.py `file_icon()` (SVG twin: scripts/assets/file-pdf.svg); desktop copies via desktop/scripts/make-icons.py | Owner picked 10 of 10 (2026-12-06) | Owner picks another option (SVGs of all 10 were in the session scratchpad only) |
| No macOS build for now: mac config stays in desktop/package.json but CI builds Windows only | Owner 2026-12-06: "כרגע אל תבנה לMac" | Owner asks for the Mac build |
| Release job needs desktop/release-notes/<version>.md (fails without it); body carries it between `<!-- whats-new -->` markers for the update feed. Smoke test rolls back to the latest release and forward (`/S --updated`) | Owner approved (2, 3) | — |
