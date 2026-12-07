# Český návod

## Použití aplikace

1. Otevřete `index.html` dvojitým kliknutím nebo použijte publikovanou stránku GitHub Pages.
2. Zvolte „Načíst PDF“ a vyberte bankovní výpis.
3. Zkontrolujte banku, účet, období, měnu, počet pohybů, obraty a zůstatky.
4. Podle potřeby opravte údaje v tabulce.
5. Pro každý výpis zvolte právě jeden formát — GPC nebo STA — a proveďte export.
6. První import ověřte v kopii databáze účetního programu.

Aplikace zpracovává PDF v prohlížeči a sama je neodesílá na server. Data mohou zůstat uložená v IndexedDB daného prohlížeče; nepotřebné výpisy odstraňte z koše trvale.

## Omezení

- PDF musí obsahovat čitelnou textovou vrstvu. Naskenovaný dokument nejprve zpracujte pomocí OCR.
- Bankovní formáty se mohou měnit. Vždy ověřte počet položek, částky a zůstatky.
- Aktuální profil ČSOB podporuje export GPC.
- Výsledek importu do Money S3/S4 závisí také na nastavení účetního programu.

## Veřejný repozitář

Do GitHubu nevkládejte skutečné výpisy, GPC/STA soubory, čísla účtů ani snímky obrazovky s klientskými údaji. Před publikováním spusťte `npm run check:public`.
