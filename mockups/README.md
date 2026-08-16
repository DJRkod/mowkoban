# Sign-in button mockups

Real renders: each variant was rendered by the production Google Identity Services
library on the live mowkoban.com Account page (real background, fonts, and CSP) and
screenshotted. Picking one = copying its options into `renderSignInButton`
(`apps/web/src/account/gis.ts`).

| File | Look | `renderButton` options |
|------|------|------------------------|
| `01-current-outline-rect.png` | Current: outline / rectangular / 220px | `{"type":"standard","theme":"outline","size":"large","text":"signin_with","shape":"rectangular","logo_alignment":"left","width":220}` |
| `02-outline-pill.png` | Outline / pill / 220px | `{"type":"standard","theme":"outline","size":"large","text":"signin_with","shape":"pill","logo_alignment":"left","width":220}` |
| `03-blue-rect.png` | Filled blue / rectangular / 220px | `{"type":"standard","theme":"filled_blue","size":"large","text":"signin_with","shape":"rectangular","logo_alignment":"left","width":220}` |
| `04-blue-pill.png` | Filled blue / pill / 220px | `{"type":"standard","theme":"filled_blue","size":"large","text":"signin_with","shape":"pill","logo_alignment":"left","width":220}` |
| `05-black-rect.png` | Filled black / rectangular / 220px | `{"type":"standard","theme":"filled_black","size":"large","text":"signin_with","shape":"rectangular","logo_alignment":"left","width":220}` |
| `06-black-pill.png` | Filled black / pill / 220px | `{"type":"standard","theme":"filled_black","size":"large","text":"signin_with","shape":"pill","logo_alignment":"left","width":220}` |
| `07-outline-full-width.png` | Outline / rectangular / full container width (400px max) | `{"type":"standard","theme":"outline","size":"large","text":"signin_with","shape":"rectangular","logo_alignment":"left","width":400}` |
| `08-blue-pill-continue.png` | Filled blue / pill / "Continue with Google" | `{"type":"standard","theme":"filled_blue","size":"large","text":"continue_with","shape":"pill","logo_alignment":"left","width":240}` |
| `09-outline-pill-center-logo.png` | Outline / pill / centered logo / 280px | `{"type":"standard","theme":"outline","size":"large","text":"signin_with","shape":"pill","logo_alignment":"center","width":280}` |
| `10-outline-medium.png` | Outline / rectangular / medium size | `{"type":"standard","theme":"outline","size":"medium","text":"signin_with","shape":"rectangular","logo_alignment":"left","width":220}` |

`contact-sheet.png` shows all variants together on the page background.
