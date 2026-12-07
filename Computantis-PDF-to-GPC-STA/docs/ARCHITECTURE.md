# Architecture

The application is a zero-server browser bundle. `tools/build.mjs` embeds the UI styles, PDF.js, JSZip and the application modules into one `index.html` file.

## Modules

- `core.js` — dates, monetary minor units, Czech account numbers, IBAN checks and Windows-1250 primitives.
- `parser-csas.js`, `parser-kb.js`, `parser-rb.js`, `parser-csob.js` — isolated coordinate-aware PDF parsers.
- `gpc.js` — fixed-width ABO/GPC generation, reverse parsing and round-trip validation.
- `sta.js` — bank-profile-driven MultiCash/MT940 generation and reverse validation.
- `workspace.js` — statement identity, lifecycle, filtering and pagination.
- `storage.js` — versioned IndexedDB persistence.
- `app.js` — browser orchestration and user interactions.

PDF documents are released after text extraction; extracted statement models and manual edits can remain in IndexedDB. Export performs a reverse parse and comparison before downloading the file.

Bank-specific behavior belongs in a parser or profile. Shared amount, date, account and encoding rules belong in `core.js`. A future computantis.eu integration can replace `storage.js` with another repository adapter while keeping parsing and export client-side.

## Public-data boundary

No real bank fixture belongs in this repository. Private regression fixtures should be kept in an access-controlled environment. Public tests must use synthetic models with invented identifiers.
