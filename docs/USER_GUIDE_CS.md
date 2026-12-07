# Uživatelský návod

## Požadavky

- moderní verze Microsoft Edge, Google Chrome nebo jiného prohlížeče založeného na Chromiu;
- bankovní výpis v PDF s čitelnou textovou vrstvou;
- kontrolní kopie účetní databáze pro první import nového bankovního profilu.

Pro běžné použití není nutná instalace Pythonu, Node.js ani lokálního serveru.

## Načtení výpisu

1. Otevřete `index.html`.
2. Zvolte **Načíst PDF** nebo přejděte do aplikace a použijte tlačítko `+`.
3. Vyberte jeden nebo více PDF souborů.
4. Po dokončení rozpoznání otevřete každý výpis a zkontrolujte souhrn.

PDF bez textové vrstvy je nutné nejprve zpracovat pomocí OCR. Aplikace sama OCR neprovádí.

## Povinná kontrola

Před exportem ověřte:

- banku a číslo vlastního účtu;
- měnu a období;
- číslo výpisu;
- počet příchozích a odchozích pohybů;
- kreditní a debetní obrat;
- počáteční a konečný zůstatek;
- datum, částku, protistranu, popis a platební symboly u významných položek.

Rozpoznané údaje lze upravit. Ruční změny zůstávají v pracovním prostoru a jsou zahrnuty do následné kontroly exportu.

## Export

Pro každý výpis zvolte právě jeden dostupný formát:

- **GPC/ABO** — pevné bankovní záznamy ve Windows-1250;
- **MultiCash/STA** — profil MT940 podporovaný danou bankou;
- **Kontrolní CSV** — pomocný přehled, nikoli bankovní importní formát;
- **ZIP** — hromadný export podle zvoleného formátu každého výpisu.

Před stažením aplikace vytvořený GPC nebo STA soubor znovu načte a porovná s editovanými daty. První skutečný import vždy proveďte v testovací kopii účetní databáze.

## Pracovní prostor a soukromí

Výpisy, ruční změny a případně zdrojové PDF mohou být uloženy v IndexedDB daného prohlížeče. Archiv je určen pro organizaci práce; koš umožňuje obnovení, dokud není obsah odstraněn trvale.

Aplikace bankovní PDF sama neodesílá na server. U sdíleného počítače po dokončení práce trvale odstraňte nepotřebná data nebo vymažte úložiště webu v prohlížeči.

## Money S4

GPC a STA jsou technické exportní formáty určené pro homebankingové importní procesy. Konkrétní pole, názvy protistran a popisy mohou být v Money S4 ovlivněny zvoleným bankovním profilem, verzí programu a konfigurací importu. Výsledek prvního importu proto ověřte před použitím v produkční databázi.
