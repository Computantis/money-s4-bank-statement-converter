# Computantis PDF → GPC / STA Converter

[Čeština](#čeština) · [English](#english)

## Čeština

### Praktický převod bankovních PDF výpisů pro účetní workflow

Computantis PDF → GPC / STA Converter řeší situaci, kdy banka poskytne výpis v PDF, ale účetní systém nebo zavedený proces potřebuje strukturovaný soubor GPC/ABO nebo MultiCash/STA.

Aplikace načte textový PDF výpis přímo v prohlížeči, rozpozná jednotlivé pohyby, nabídne jejich kontrolu a úpravu a vytvoří bankovní soubor určený pro následný import — například do Money S4. Nejde o univerzální převod libovolného PDF: každý podporovaný bankovní profil má vlastní parser, validační pravidla a exportní nastavení.

> PDF a rozpoznaná data se zpracovávají lokálně v prohlížeči. Aplikace neobsahuje upload na server, analytiku ani externí API volání.

### Co aplikace umí

- načíst jeden nebo více textových PDF výpisů;
- rozpoznat výpisy a pohyby podporovaných českých bank;
- zobrazit zdrojovou stránku PDF vedle editovatelné tabulky;
- upravit, přidat, duplikovat nebo odstranit pohyb před exportem;
- kontrolovat počáteční a konečný zůstatek, kreditní a debetní obraty a počet položek;
- pracovat s CZK a EUR podle konkrétního bankovního profilu;
- exportovat jeden zvolený formát pro každý výpis;
- vytvořit GPC/ABO, MultiCash/STA, kontrolní CSV nebo ZIP;
- před stažením vytvořený bankovní soubor znovu načíst a porovnat s editovanými daty;
- ukládat pracovní stav, archiv a zálohu lokálně v IndexedDB.

### Podporované profily

| Banka | GPC/ABO | MultiCash/STA |
| --- | :---: | :---: |
| Česká spořitelna | Ano | Ano |
| Komerční banka | Ano | Ano |
| Raiffeisenbank Česká republika | Ano | Ano |
| ČSOB | Ano | — |

Podpora se vztahuje na ověřené struktury výpisů, nikoli automaticky na každou historickou nebo budoucí variantu PDF dané banky. Banky mohou rozložení dokumentů měnit.

### Typický pracovní postup

1. Otevřete `index.html` nebo publikovanou GitHub Pages verzi.
2. Načtěte PDF výpis s textovou vrstvou.
3. Zkontrolujte banku, účet, měnu, období, počet pohybů, obraty a zůstatky.
4. Opravte případné nepřesnosti v editovatelné tabulce.
5. Zvolte GPC nebo STA podle bankovního profilu a nastavení účetního systému.
6. Vytvořený soubor importujte do testovací kopie účetní databáze a ověřte mapování polí.

### Spuštění bez instalace

Pro běžné použití není potřeba Python, Node.js ani lokální server:

1. stáhněte repozitář jako ZIP;
2. rozbalte jej;
3. otevřete kořenový `index.html` dvojitým kliknutím.

Node.js je potřeba pouze pro vývoj, testování a vytvoření nového samostatného HTML souboru.

### GitHub Pages

Repozitář obsahuje ručně spouštěný workflow `.github/workflows/pages.yml`.

1. V **Settings → Pages** nastavte jako zdroj **GitHub Actions**.
2. Otevřete **Actions → Deploy GitHub Pages**.
3. Spusťte **Run workflow**.

GitHub Pages slouží pouze aplikaci. Bankovní PDF vybraný uživatelem aplikace na hosting neodesílá. Samotná návštěva stránky však podléhá standardním provozním logům poskytovatele hostingu.

### Vývoj a ověření

```text
npm test
npm run build
npm run check:public
npm run validate
```

Projekt nemá externí npm závislosti. PDF.js a JSZip jsou uloženy lokálně ve `vendor/`; jejich licence jsou v `third-party-licenses/`.

`npm run check:public` kontroluje také vytvořený `index.html`, zdrojové soubory a dokumentaci. Hledá zakázané bankovní soubory, IBAN, formátovaná čísla účtů, e-mailové adresy, lokální uživatelské cesty a běžné formáty hesel, tokenů a privátních klíčů.

### Struktura repozitáře

- `index.html` — hotová samostatná offline aplikace;
- `src/` — parsery, validace, GPC/STA generátory, úložiště a uživatelské rozhraní;
- `profiles/` — strojově čitelné bankovní profily;
- `vendor/` — lokální kopie PDF.js a JSZip;
- `tools/` — build a bezpečnostní kontrola veřejného balíčku;
- `tests/` — syntetický smoke test bez reálných bankovních dat;
- `docs/` — uživatelská, technická a prezentační dokumentace.

### Omezení a odpovědnost

- PDF musí obsahovat čitelnou textovou vrstvu; sken bez OCR nelze spolehlivě zpracovat.
- Automatické kontroly nenahrazují účetní kontrolu ani ověření prvního importu.
- Skutečný výsledek importu do Money S4 závisí také na verzi a nastavení Money S4.
- Tento projekt není oficiálním produktem ani partnerem uvedených bank nebo výrobce Money S4.
- Do veřejných Issues nebo Pull Requests nikdy nevkládejte skutečné výpisy, bankovní soubory, čísla účtů ani snímky s klientskými údaji.

### Dokumentace a licence

- [Český uživatelský návod](docs/USER_GUIDE_CS.md)
- [English user guide](docs/USER_GUIDE_EN.md)
- [Technická architektura](docs/ARCHITECTURE.md)
- [Podklady pro LinkedIn](docs/LINKEDIN_PRESENTATION.md)
- [Ochrana dat](PRIVACY.md)
- [Bezpečnostní pravidla](SECURITY.md)

Zdrojový kód je veřejně viditelný, ale není poskytován pod open-source licencí. Podmínky jsou uvedeny v souboru [LICENSE](LICENSE).

---

## English

### A practical bank-statement conversion tool for accounting workflows

Computantis PDF → GPC / STA Converter addresses a common operational gap: a bank provides a statement as a PDF, while the accounting system or established workflow expects a structured GPC/ABO or MultiCash/STA file.

The application reads a text-based PDF statement directly in the browser, extracts individual transactions, allows the user to review and edit them, and generates a banking file intended for subsequent import — for example into Money S4. It is not a universal converter for arbitrary PDFs: every supported bank uses a dedicated parser, validation rules and export profile.

> PDFs and extracted data are processed locally in the browser. The application contains no server upload, analytics or external API calls.

### Key capabilities

- load one or multiple text-based PDF statements;
- recognize statements and transactions from supported Czech banks;
- display the source PDF page next to an editable transaction table;
- edit, add, duplicate or delete transactions before export;
- validate opening and closing balances, credit and debit turnover, and transaction counts;
- handle CZK and EUR where supported by the selected bank profile;
- select one export format per statement;
- generate GPC/ABO, MultiCash/STA, control CSV or ZIP files;
- parse the generated banking file again and compare it with the edited data before download;
- retain the workspace, archive and backups locally in IndexedDB.

### Supported profiles

| Bank | GPC/ABO | MultiCash/STA |
| --- | :---: | :---: |
| Česká spořitelna | Yes | Yes |
| Komerční banka | Yes | Yes |
| Raiffeisenbank Česká republika | Yes | Yes |
| ČSOB | Yes | — |

Support applies to verified statement layouts, not automatically to every historical or future PDF variant issued by a bank. Banks may change document layouts.

### Typical workflow

1. Open `index.html` or the deployed GitHub Pages version.
2. Load a PDF statement that contains a readable text layer.
3. Verify the bank, account, currency, period, transaction count, turnover and balances.
4. Correct any recognition issues in the editable table.
5. Select GPC or STA according to the bank profile and accounting-system configuration.
6. Import the generated file into a test copy of the accounting database and verify field mapping.

### Run without installation

No Python, Node.js or local server is required for normal use:

1. download the repository as a ZIP file;
2. extract it;
3. open the root `index.html` by double-clicking it.

Node.js is required only for development, testing and rebuilding the standalone HTML bundle.

### GitHub Pages

The repository includes a manually triggered `.github/workflows/pages.yml` workflow.

1. Select **GitHub Actions** as the source in **Settings → Pages**.
2. Open **Actions → Deploy GitHub Pages**.
3. Choose **Run workflow**.

GitHub Pages only serves the application. The application does not send the selected banking PDF to the hosting provider. Visiting the hosted page is still subject to the provider's standard access logs.

### Development and validation

```text
npm test
npm run build
npm run check:public
npm run validate
```

The project has no external npm dependencies. PDF.js and JSZip are stored locally in `vendor/`, with their licenses in `third-party-licenses/`.

`npm run check:public` examines the generated `index.html`, source files and documentation. It detects forbidden banking files, IBANs, formatted account numbers, e-mail addresses, local user paths, and common password, token and private-key formats.

### Repository structure

- `index.html` — ready-to-use standalone offline application;
- `src/` — parsers, validation, GPC/STA generators, storage and user interface;
- `profiles/` — machine-readable bank profiles;
- `vendor/` — local PDF.js and JSZip copies;
- `tools/` — build tooling and public-package security checks;
- `tests/` — synthetic smoke test without real banking data;
- `docs/` — user, technical and presentation documentation.

### Limitations and responsibility

- The PDF must contain a readable text layer; an image-only scan requires OCR first.
- Automated validation does not replace accounting review or first-import acceptance testing.
- Actual Money S4 import behavior also depends on the installed version and configuration of Money S4.
- This project is not an official product of, or affiliated with, the listed banks or the owner of Money S4.
- Never attach real statements, banking files, account numbers or client screenshots to public Issues or Pull Requests.

### Documentation and license

- [Czech user guide](docs/USER_GUIDE_CS.md)
- [English user guide](docs/USER_GUIDE_EN.md)
- [Technical architecture](docs/ARCHITECTURE.md)
- [LinkedIn presentation copy](docs/LINKEDIN_PRESENTATION.md)
- [Privacy](PRIVACY.md)
- [Security policy](SECURITY.md)

The source is publicly visible but is not distributed under an open-source license. See [LICENSE](LICENSE) for terms.
