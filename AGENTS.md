# AGENTS.md — Password In Your Hands

Quick architectural reference for AI coding assistants and maintainers working on **Password In Your Hands** (a zero-knowledge, serverless PWA password manager backed by Google Sheets).

---

## 1. Tech Stack & Runtime Model
- **Zero-build Vanilla ES Modules**: Plain HTML5, CSS3, and browser-native `<script type="module">` JS. **No bundler, no `package.json`, no transpiler.**
- **Backend / Database**: User's personal Google Sheet accessed directly from the browser via **Google Sheets API v4** (`fetch`) and **Google Identity Services (GIS)** OAuth2 implicit token flow.
- **Cryptography**: Browser **Web Crypto API** (`crypto.subtle`), zero third-party crypto dependencies.
- **Hosting**: Static hosting (GitHub Pages subpath-compatible via `./` relative paths) + PWA Service Worker (`sw.js`).
- **Local Development**: Must be served over `http://` or `https://` (e.g., `python -m http.server 8080`), **not** `file://` (ES modules, Service Worker, and Google OAuth require an HTTP origin).

---

## 2. File Map & Module Responsibilities

| File | Responsibility & Key Exports |
| --- | --- |
| `index.html` | Single-page DOM containing 4 `.screen` views (`setup-screen`, `login-screen`, `dashboard-screen`, `add-screen`), 2 modals (`unlock-modal`, `delete-modal`), top-right `VI`/`EN` switcher, GIS script tag, and `<script type="module" src="js/app.js">`. |
| `css/style.css` | Dark glassmorphism theme (`--bg-primary`, `--accent-cyan`, `--accent-purple`), screen transitions, entry cards, modals, toast notifications, responsive breakpoints (`480px`, `768px`, `1024px`). |
| `js/app.js` | Main orchestrator: config persistence, screen routing (`showScreen`), CRUD workflows (`loadEntries`, `renderEntries`, `initAddScreen`, `openEditScreen`, `deleteEntry`), search filtering (`applySearchFilter`), `window.app` bridge for inline card `onclick` handlers, and SW registration (`./sw.js`). |
| `js/auth.js` | Master Password lifecycle: `setupMasterPassword`, `verifyMasterPassword`, `getMasterPassword`, `isLoggedIn`, `logout`, `hasMasterPassword`, `changeMasterPassword`. Holds plaintext Master Password in **module memory only** (`currentMasterPassword`). |
| `js/crypto.js` | `encrypt(plaintext, password)`, `decrypt(ciphertext, password)`, `hashPassword(password)`. |
| `js/gsheets.js` | GIS OAuth2 token client (`initTokenClient`, `requestSignIn`, `isAuthenticated`, `clearAuth`) + Sheets REST API (`testConnection`, `fetchAllRows`, `appendRow`, `updateRow`, `updateCell`, `deleteRow`). Lazily resolves the first sheet's tab title (`sheetName`) and numeric grid ID (`sheetGridId`) via `ensureSheetMetadata()`. |
| `js/i18n.js` | Bilingual dictionary (`vi`, `en`): `initI18n`, `setLang`, `getLang`, `t`, `updateDOM`. Dispatches `document` `'langchange'` event on switch. |
| `js/password-gen.js` | Cryptographically random password generator (`generatePassword`) using `crypto.getRandomValues` + Fisher-Yates shuffle, plus strength evaluator (`getPasswordStrength`). |
| `js/utils.js` | `generateId`, `copyToClipboard`, `showToast`, `debounce`, `showLoading`, `hideLoading`, `getWebsiteInitial`, `formatWebsite`. |
| `sw.js` | PWA Service Worker (network-first with `cache: 'no-cache'` revalidation and cache fallback). Current cache version: `piyh-v4`. |
| `manifest.json` | PWA web app manifest (`start_url: "./index.html"`). |
| `README.md` / `README_en.md` | End-user setup and usage documentation (Vietnamese & English). |

---

## 3. Data Architecture & Google Sheets Schema

All data lives in the **first tab** of the user's Google Spreadsheet (tab name auto-detected via API metadata, supporting non-English default names like `Trang tính1`).

### Sheet Columns (`A:D`)
| Column | Index | Config Row | Password Entry Row |
| --- | --- | --- | --- |
| `A` | `0` | `'CONFIG'` | Unique entry ID (`generateId()`) |
| `B` | `1` | `'master_hash'` | `AES-256-GCM(website)` |
| `C` | `2` | `SHA-256 hex(masterPassword)` | `AES-256-GCM(username)` |
| `D` | `3` | `''` | `AES-256-GCM(password)` |

### Important Row Mutation Rules
- **Never rely on cached `rowIndex` alone** for `updateRow` or `deleteRow`. Always re-fetch `GSheets.fetchAllRows()` and locate `rows[i][0] === entryId` right before writing/deleting, because rows shift whenever an entry is deleted.
- `rows` index `i` is **0-based**; Google Sheets A1 notation (`updateRow`, `updateCell`) is **1-based** (`rowNumber = i + 1`), whereas `batchUpdate` `deleteDimension` (`deleteRow`) uses **0-based** `startIndex`/`endIndex` and numeric `sheetGridId`.

---

## 4. Cryptography & Security Model

- **Key Derivation & Cipher** (`js/crypto.js`):
  - `PBKDF2` with `SHA-256`, `100,000` iterations, random `16-byte` salt -> `AES-256-GCM` key with random `12-byte` IV.
  - Ciphertext format: `Base64(salt[16] || iv[12] || ciphertext_with_tag)`.
- **Zero-Knowledge Guarantees**:
  - Plaintext credentials and Master Password never leave the browser.
  - Plaintext `currentMasterPassword` stays in JS closure memory (`js/auth.js`) for the active tab only; reload requires re-entering the Master Password.
  - Config Backup Export (`securevault-config.json`): JSON `{ sheetUrl, clientId }` encrypted via `Crypto.encrypt(...)` using the Master Password.

---

## 5. Browser Storage Keys

> **Legacy Naming Gotcha:** The app was originally named `SecureVault` before being renamed to **Password In Your Hands**. Keep these existing keys/filenames unchanged unless migrating user data cleanly.

- `localStorage`:
  - `securevault_config`: JSON `{ sheetUrl, clientId, sheetId }`
  - `securevault_lang`: `'vi'` | `'en'`
  - `gsheets_token`: OAuth2 bearer token
  - `gsheets_token_expires`: Unix ms timestamp
- `sessionStorage`:
  - `auth_session`: `'active'` while unlocked
- Export/Import backup filename: `securevault-config.json`

---

## 6. UI Screens & Key Flows (`js/app.js`)

1. **Startup (`init`)**:
   - Initializes i18n, password eye toggles, and all 4 screen listeners.
   - If `securevault_config` is missing -> shows `setup-screen`; otherwise restores `sheetId` (and valid OAuth token if unexpired) -> shows `login-screen`.
2. **Setup (`setup-screen`)**:
   - Supports importing encrypted `securevault-config.json` or manual Sheet URL + OAuth Client ID entry.
   - Signs into Google, verifies Sheet access (`testConnection`), and either redirects to `login-screen` if `CONFIG | master_hash` already exists or saves a new Master Password.
3. **Login (`login-screen`)**:
   - Re-authenticates Google OAuth if token expired, verifies `SHA-256(password)` against `CONFIG | master_hash`, decrypts all rows into `entries`, renders `dashboard-screen`.
4. **Dashboard (`dashboard-screen`)**:
   - Search filters `entries` -> `filteredEntries` (`applySearchFilter`).
   - Per-entry card actions (`window.app.*`):
     - `editEntry(id)` (`✏️`): Opens `add-screen` in **Edit mode**.
     - `confirmDelete(id)` (`🗑️`): Confirmation modal -> `deleteEntry(id)`.
     - `copyEntryField(id, 'username' | 'password')` (`📋`): Copies directly from memory (safe for symbols like `"`, `'`, `<`, `>`).
     - `toggleEncrypted(id)` (`👁️`): Toggles truncated ciphertext preview.
     - `unlockPassword(id)` (`🔓`): Prompts for Master Password in `#unlock-modal` and reveals plaintext for 30s.
5. **Add / Edit (`add-screen`)**:
   - Shared form controlled by module state `editingEntryId` (`null` = Add mode, `<id>` = Edit mode).
   - `setAddScreenMode(isEdit)` updates both `innerHTML` and `data-i18n` attributes on `#add-screen-title` and `#btn-save` so live language switching preserves Add vs Edit context.
   - Save encrypts all 3 fields and calls either `GSheets.appendRow(...)` (Add) or `GSheets.updateRow(rowIndex, ...)` (Edit), then resets state via `resetAddScreen()`.

---

## 7. Critical Conventions & Gotchas for Future Changes

1. **Always bump `CACHE_NAME` in `sw.js` AND the `?v=<n>` query string** across `index.html`, `sw.js`, and all JS `import` specifiers (currently `?v=4` / `piyh-v4`) whenever changing HTML/CSS/JS files. All imports pointing to the same module (e.g. `./i18n.js?v=4`) must share the exact same `?v=<n>` string so ES module singleton state (`currentLang`, `currentMasterPassword`) is shared across modules and browsers bypass GitHub Pages' 10-minute `max-age=600` HTTP cache immediately.
2. **Keep paths relative (`./...`)** in `sw.js`, `manifest.json`, and `app.js` SW registration so deployments on subpaths (`https://<user>.github.io/<repo>/`) work without 404s.
3. **i18n parity**: Every key added to `dictionary.vi` in `js/i18n.js` must also exist in `dictionary.en`. Dynamic HTML strings should use `t('key')` and re-render on `document` `'langchange'` events.
4. **HTML injection safety**: Always wrap user-entered strings (`website`, `username`, sheet titles) with `escapeHtml()` when injecting into `innerHTML`, and never embed raw passwords inside inline HTML `onclick="..."` string literals (look up by `entry.id` instead).
5. **Known incomplete helper**: `Auth.changeMasterPassword()` in `js/auth.js` updates the `CONFIG | master_hash` cell in Sheets, but does **not** yet re-encrypt existing password rows—if implementing Master Password rotation later, re-encrypt and update all entry rows first/atomically before updating `master_hash`.
