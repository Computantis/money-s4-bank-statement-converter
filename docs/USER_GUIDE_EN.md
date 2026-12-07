# User guide

## Requirements

- a current version of Microsoft Edge, Google Chrome or another Chromium-based browser;
- a bank statement PDF with a readable text layer;
- a test copy of the accounting database for the first import using a new bank profile.

Normal use does not require Python, Node.js or a local server.

## Load a statement

1. Open `index.html`.
2. Select **Načíst PDF**, or enter the application and use the `+` button.
3. Choose one or multiple PDF files.
4. After recognition completes, open each statement and review its summary.

An image-only PDF must be processed with OCR first. The application does not perform OCR itself.

## Required review

Before export, verify:

- the bank and own account number;
- currency and statement period;
- statement number;
- incoming and outgoing transaction counts;
- credit and debit turnover;
- opening and closing balances;
- the date, amount, counterparty, description and payment symbols of material transactions.

Recognized fields can be edited. Manual corrections remain in the workspace and are included in export validation.

## Export

Select exactly one available format per statement:

- **GPC/ABO** — fixed bank records encoded in Windows-1250;
- **MultiCash/STA** — the bank-specific supported MT940 profile;
- **Control CSV** — a review aid, not a banking import format;
- **ZIP** — batch export using the selected format of each statement.

Before download, the application parses the generated GPC or STA file again and compares it with the edited data. Always perform the first real import in a test copy of the accounting database.

## Workspace and privacy

Statements, manual corrections and optionally source PDFs may be stored in the browser's IndexedDB. The archive organizes completed work; the trash remains recoverable until items are permanently deleted.

The application does not upload banking PDFs. On a shared computer, permanently remove data after use or clear the site's browser storage.

## Money S4

GPC and STA are technical export formats intended for homebanking import workflows. The exact counterparty and description field mapping in Money S4 may depend on the selected bank profile, application version and import configuration. Validate the first import before using the workflow in a production database.
