# Advanced PDF: preparing for the app stores

General preparation only. Nothing has been submitted to any store. Written 2026-12-07.

## What is already done in the code

| Item | Status |
|---|---|
| Web App Manifest: name, short_name, id, lang=he, dir=rtl, categories, description | ✔ |
| Icons 192/512 plus maskable | ✔ (existing) |
| Store screenshots in the manifest: 2 wide (1280×800) and 2 narrow (824×1830) | ✔ `public/screenshots/` |
| Shortcut to "כלי PDF" (`./?tools`) | ✔ |
| Single theme_color/background_color (#17191C) in the manifest, the HTML pages and the Electron window | ✔ |
| robots.txt (blocks `/api/`) | ✔ |
| Non-blocking font loading, `fetchpriority` on the logo | ✔ |
| Lighthouse (local, vite preview): Performance 88 · Accessibility 100 · Best practices 96 · SEO 100 | measured 2026-12-07 |
| Privacy policy and terms of use (`/privacy.html`, `/terms.html`) | exist; see the gap below |

## Listing text (Hebrew; Play Store limits in brackets)

- **App name** (30): Advanced PDF
- **Short description** (80): צפייה, מדידה וכמויות בתוכניות PDF, וגם מיזוג, פיצול ודחיסה.
- **Long description** (4000):
  > Advanced PDF מיועד לאנשי מקצוע שעובדים עם תוכניות: צפייה מהירה בקבצי PDF גדולים, כיול קנה מידה, מדידת אורכים ושטחים, ספירת פריטים וייצוא כתב כמויות לאקסל או ל־PDF.
  > כלי PDF מובנים: מיזוג קבצים, פיצול וחילוץ עמודים, סיבוב/מחיקה/סידור עמודים ודחיסה.
  > הקבצים נפתחים ומעובדים במכשיר עצמו; הם לא מועלים לשרת.
- **Category:** Productivity (Play) / Productivity (Microsoft Store). Secondary option: Business.
- **Content rating:** Everyone / 3+ (no user-generated content and no communication between users).

## Privacy and data-safety questionnaire (Play "Data safety" / Microsoft privacy)

| Question | Answer, based on the code |
|---|---|
| Are PDF files sent to a server? | No. Processing happens on the device (pdf.js / pdf-lib). |
| Account (optional) | Email and name via sign-in (Google / email link). Purpose: app functionality and account. |
| Diagnostic reports | **Only when the user presses "שלח"** (the crash card or "שלח דוח תקלה" in the menu). Contents: technical details (browser, screen, app actions, errors). The account email is included if the user is signed in. Kept 30 days and emailed to the developer. |
| Data sharing with third parties | No (service providers only: Vercel hosting and the email provider). |
| Encryption in transit | Yes (HTTPS). |
| Data deletion | Need to specify a contact address or route for requesting deletion. **Decide.** |

**Gap:** `privacy.html` doesn't mention the diagnostic reports. They need a paragraph before submitting; a proposed paragraph is waiting for your approval.

## Next steps by store

### Google Play (TWA)
1. Generate an Android package with PWABuilder (pwabuilder.com) from https://pdf-viewer-lemon.vercel.app. Suggested package id: `com.ygilbi.advancedpdf`.
2. Get the **SHA-256 fingerprint** of the signing key (Play App Signing) and add `public/.well-known/assetlinks.json`. Without it, the app shows a browser address bar.
3. Google Play Console developer account (one-time fee). New personal accounts need closed testing (testers over a set period) before publishing to production. Check the current requirements in the Console.
4. Upload the screenshots from `public/screenshots/` plus a 1024×500 feature graphic (not created yet).

### Microsoft Store
- **Option A (PWA):** PWABuilder → Windows package (MSIX). Requires a Partner Center account.
- **Option B (current Electron app):** submit the existing EXE installer as a "Win32 app" in Partner Center. The silent install (`/S`) is already supported and tested. Using the store's own update mechanism would require building MSIX instead of NSIS.

### Apple (App Store)
Apple doesn't accept a plain PWA. It needs a native wrapper (for example Capacitor) with real native features, an Apple Developer account and a Mac to build. Recommended only after Play and Microsoft.

## Not changed (needs a manual step outside the code)
- The app name on the Google Cloud OAuth consent screen and in the Google Drive integration: "PDF Viewer" → "Advanced PDF".
- The site address (`pdf-viewer-lemon.vercel.app`) and the repository name stay unchanged unless you decide otherwise. A custom domain looks more professional in a store listing.
