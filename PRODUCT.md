# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Primary:** aluminium and facade estimators in Israel. They take off quantities from architects' drawings, often heavy vector PDFs: areas, openings, lengths, and counted items with width × height. They work on a desktop and, a lot, on an iPhone in the field.
- **Also:** contractors and site managers. They mainly view drawings, mark them up, sign, and compare drawing versions.

## Product Purpose

Turn an architect's PDF into a priced aluminium job, without retyping:
1. Open the drawing.
2. Calibrate the scale.
3. Measure and count, item by item.
4. Send the item list (width, height, area, quantity) to the ALOO quoting app, or export it to PDF / Excel / CSV.

Success: a quantity takeoff that goes straight into a quote, and works on a phone with heavy drawings.

## Positioning

- **Direct link to ALOO:** takeoff items go straight into ALOO's import, by clipboard paste or by a link.
- **Phone-first, Hebrew RTL:** works on an iPhone with heavy drawings. Files open in a clean view mode; edit mode is entered explicitly.
- **Version compare:** the changes between drawing versions are shown on the new version.
- **Free PDF editing without Acrobat:** signatures, text edits, markup, Save As.

## Operating Context

**Inputs:** architects' drawings (elevations, plans, sections) as PDF, often several files and versions per project.

**Workflow:**
1. Open the files from disk / Files / Drive.
2. Calibrate each sheet.
3. Measure areas and openings, and count items. Each new item is measured once, by two opposite corners.
4. Review the items table.
5. Export to ALOO, or to files.

**Environments:** an office desktop (the Windows desktop app and the browser) and an iPhone PWA in the field, sometimes outdoors.

## Capabilities and Constraints

- **Hebrew RTL** throughout the interface.
- **Heavy files on iPhone:** must not crash on heavy vector drawings. Memory is the binding limit (see the crash reports and fixes in the git history).
- **Two modes:** view (clean, temporary quick measurements only) and edit (saved measurements, items table, markup).
- **Items table columns:** שם פריט · קטגוריה · מערכת · רוחב · גובה · מ״ר · כמות · מידע נוסף.
- **Undecided:** a light theme for outdoor use (the app is dark only today).

## Brand Commitments

- **Names:** ALOO is the quoting app. The product belongs to גלבוע ייעוץ אלומיניום (Gilboa Aluminium Consulting).
- **Logo:** the existing "Professional Document Solutions" line-art PDF logo is kept as the logo on the app's pages.
- **App icon (owner, 2026-12-06: "בכל מקום"):** the "P" icon is used everywhere an icon appears: phone home screen, PWA, browser tab, the desktop app, and .pdf files on the computer. It is a graphite page with a tape-yellow badge and a graphite P (`scripts/make-icons.py`).

## Evidence on Hand

- **Sample drawing:** a demo facade drawing (`public/demo-facade.pdf`).
- **No customer evidence:** no testimonials, customer names, metrics or pricing. Do not invent any.

## Product Principles

1. The drawing comes first: controls stay out of its way, and nothing on it is ambiguous.
2. Every measurement can become a quote line: width, height, area and quantity are never lost on the way to ALOO.
3. The phone is a first-class device: 44px touch targets, works offline, and no crash on heavy files.
4. Show the state the user must know: whether the page is calibrated, which mode is on, and what changed.

## Accessibility & Inclusion

- **Contrast:** at least 4.5:1 for text. The interface is read outdoors on a phone.
- **Touch:** targets of at least 44×44 on touch screens.
- **Keyboard:** dialogs trap focus and close with Escape.
