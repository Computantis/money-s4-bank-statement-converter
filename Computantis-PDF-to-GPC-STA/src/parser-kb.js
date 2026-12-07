(function (root, factory) {
  const core = typeof module === "object" && module.exports ? require("./core.js") : root.ComputantisCore;
  const api = factory(core);
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.ComputantisKbParser = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (core) {
  "use strict";

  const DATE_RE = /(\d{1,2})[.]\s*(\d{1,2})[.]\s*(\d{4})[.]?/g;
  const MONEY_RE = /-?\d[\d ]*[,]\d{2}/;

  function normalizeOcr(value) {
    return String(value || "").replace(/\u00a0/g, " ").replace(/[|]/g, "I").replace(/[‐‑‒–—]/g, "-").replace(/\s+/g, " ").trim();
  }

  function buildLines(items, pageNumber) {
    const rows = [];
    const useful = (items || []).filter((item) => item.str && item.str.trim());
    useful.sort((a, b) => (b.transform?.[5] || 0) - (a.transform?.[5] || 0) || (a.transform?.[4] || 0) - (b.transform?.[4] || 0));
    for (const item of useful) {
      const y = Number(item.transform?.[5] || 0);
      let row = rows.find((candidate) => Math.abs(candidate.y - y) <= 3.2);
      if (!row) { row = { pageNumber, y, segments: [] }; rows.push(row); }
      row.segments.push({ text: normalizeOcr(item.str), x: Number(item.transform?.[4] || 0), y, width: Number(item.width || 0) });
    }
    rows.forEach((row) => {
      row.segments.sort((a, b) => a.x - b.x);
      row.text = normalizeOcr(row.segments.map((part) => part.text).join(" "));
    });
    return rows.sort((a, b) => b.y - a.y);
  }

  function flatText(lines) { return normalizeOcr(lines.map((line) => line.text).join(" ")); }
  function compactDigits(value) { return String(value || "").replace(/\D/g, ""); }
  function parseMoney(value) { return core.parseMoneyToMinor(String(value || "").replace(/\s/g, "")); }
  function isoDate(day, month, year) { return core.parseCzechDate(`${day}.${month}.${year}`); }
  function datesIn(value) {
    const output = []; const regex = new RegExp(DATE_RE.source, "g"); let match;
    while ((match = regex.exec(normalizeOcr(value)))) { const date = isoDate(match[1], match[2], match[3]); if (date) output.push(date); }
    return output;
  }

  function referenceDateIn(value) {
    const match = normalizeOcr(value).match(/(?:^|\D)\d{3}-(\d{2})(\d{2})(\d{4})(?:\D|$)/);
    return match ? isoDate(match[1], match[2], match[3]) : null;
  }

  function matchesDocument(pageItems) {
    const sample = (pageItems || []).slice(0, 3).flat().map((item) => item.str || "").join(" ");
    return /KOMER[CČ]N[IÍ]\s+BANKA|KOMBCZPP|PROFI\s+[ÚU][CČ]ET/i.test(normalizeOcr(sample));
  }

  function accountFromText(text) {
    const source = normalizeOcr(text);
    // Only labelled owner-account fields are eligible.  A generic account
    // match can pick a counter-account from the transaction table.
    const match = source.match(/(?:k\s+[uú][cč]tu|[cč][ií]slo\s+[uú][cč]tu(?:\s*\/\s*k[oó]d\s+banky)?|bankovn[ií]\s+[uú][cč]et)\s*:\s*([0-9A-Z][0-9A-Z ]{0,24}(?:\s*-\s*[0-9A-Z][0-9A-Z ]{0,18})?)\s*\/\s*((?:[0-9A-Z]\s*){4})/i);
    if (!match) return null;
    const accountText = match[1].replace(/[‐‑‒–—−]/g, "-").replace(/\s+/g, ""); const bankCode = match[2].replace(/\s+/g, "");
    const parsed = core.splitAccount(`${accountText}/${bankCode}`);
    if (parsed.valid) return { prefix: parsed.prefix, number: parsed.number, bankCode: parsed.bankCode };
    const separator = accountText.indexOf("-");
    return { prefix: separator >= 0 ? accountText.slice(0, separator) : "", number: separator >= 0 ? accountText.slice(separator + 1) : accountText,
      bankCode, recognition: /[^0-9-]/.test(accountText) || /\D/.test(bankCode) ? "uncertain-ocr-symbols" : "uncertain-concatenated", needsReview: true };
  }

  function amountNearLabel(lines, label) {
    const row = lines.find((line) => label.test(line.text));
    if (!row) return null;
    const right = lines.filter((line) => Math.abs(line.y - row.y) <= 5.5).flatMap((line) => line.segments)
      .filter((part) => part.x > 180).sort((a, b) => a.x - b.x).map((part) => part.text).join(" ");
    const match = right.match(MONEY_RE);
    return match ? parseMoney(match[0]) : null;
  }

  function parsePeriod(text) {
    const full = text.match(/Za\s+obdob[ií]\s*:\s*(\d{1,2})[.]\s*(\d{1,2})[.]\s*(\d{4})?\s*(?:-|a[zž]|do)?\s*(\d{1,2})[.]\s*(\d{1,2})[.]\s*(\d{4})/i);
    if (!full) return null;
    const year = full[3] || full[6];
    return { start: isoDate(full[1], full[2], year), end: isoDate(full[4], full[5], full[6]) };
  }

  function ownerFromLines(lines) {
    // The account holder is printed in the upper-right address block.  Do not
    // scan the transaction table: counterparties there often also end in
    // S.R.O. and used to be mistaken for the owner on OCR-heavy first pages.
    const candidate = lines.find((line) => line.y > 600 && line.segments.some((part) => part.x > 285)
      && /\b(S[.]?R[.]?O[.]?|A[.]?S[.]?|SPOL[.]?)\b/i.test(line.text));
    return candidate ? normalizeOcr(candidate.segments.filter((part) => part.x > 285).map((part) => part.text).join(" "))
      .replace(/S[.]R[.]O[.]?/i, "S.R.O.").replace(/A[.]S[.]?/i, "A.S.").replace(/^[^\p{L}\d]+/u, "").replace(/[^\p{L}\d.]+$/u, "") : "";
  }

  function parsePage(lines, pageNumber, pageCount) {
    const text = flatText(lines); const account = accountFromText(text);
    const ibanMatch = text.replace(/\s/g, "").match(/CZ\d{22}/i);
    const numberMatch = text.match(/(?:[CČ][ií]slo\s+v[yý]pisu\s*:\s*|V[YÝ]PIS\s+PERIODICK[YÝ]\s+)(\d{1,5})\b/i);
    const period = parsePeriod(text); const currencyMatch = text.match(/m[eě]na\s*:\s*[^A-Z]*(CZK|EUR)\b/i);
    const pageMatch = text.match(/Strana\s*:\s*(\d+)\s*\/\s*(\d+)/i);
    return { pageNumber, pageCount, lines, text, account, iban: ibanMatch ? ibanMatch[0].toUpperCase() : "", owner: ownerFromLines(lines),
      currency: currencyMatch ? currencyMatch[1].toUpperCase() : "", statementNumber: numberMatch ? numberMatch[1].padStart(3, "0") : "",
      periodStart: period?.start || null, periodEnd: period?.end || null,
      openingBalanceMinor: amountNearLabel(lines, /Po[cč][aá]te[cč]n[ií]\s+z[uů]statek/i),
      closingBalanceMinor: amountNearLabel(lines, /Kone[cč]n[yý]\s+z[uů]statek/i),
      declaredPage: Number(pageMatch?.[1] || pageNumber), declaredPageCount: Number(pageMatch?.[2] || pageCount),
      anchors: { account: !!account, period: !!period, statementNumber: !!numberMatch } };
  }

  function summaryFromPages(pages) {
    const lines = pages.flatMap((page) => page.lines);
    const recapRow = lines.find((line) => /Rekapitulace\s+transakc[ií]\s+na\s+[uú][cč]tu/i.test(line.text));
    if (!recapRow) return { declaredCreditCount: null, declaredDebitCount: null, totalCreditMinor: null, totalDebitMinor: null, countRecognition: "unconfirmed" };
    const headerParts = lines.filter((line) => line.pageNumber === recapRow.pageNumber && Math.abs(line.y - recapRow.y) <= 7).flatMap((line) => line.segments);
    const creditHeader = headerParts.find((part) => /P[rř]ips[aá]no/i.test(part.text));
    const debitHeader = headerParts.find((part) => /Odeps[aá]no/i.test(part.text));
    if (!creditHeader || !debitHeader) return { declaredCreditCount: null, declaredDebitCount: null, totalCreditMinor: null, totalDebitMinor: null, countRecognition: "unconfirmed" };
    const centers = [creditHeader.x + creditHeader.width / 2, debitHeader.x + debitHeader.width / 2];
    const columnText = (row, accept) => {
      if (!row) return ["", ""];
      const columns = [[], []];
      // On skewed scans KB often puts the values 4-8 PDF points above the
      // label.  Looking on both sides of the label mixes the count row with
      // the turnover row (for example 9 + 115 became 1159).  The printed
      // values are on the label baseline or immediately above it.
      const valueLines = lines.filter((line) => line.pageNumber === row.pageNumber && Math.abs(line.y - row.y) <= 10
        && line.segments.some((part) => accept(part.text))).sort((a, b) => {
        const distance = Math.abs(a.y - row.y) - Math.abs(b.y - row.y);
        if (Math.abs(distance) > 0.01) return distance;
        return Number(b.y >= row.y) - Number(a.y >= row.y);
      });
      // Consume exactly one physical value baseline.  OCR can put it above or
      // below the label depending on scan skew, but adjacent recap rows must
      // never be concatenated.
      (valueLines[0]?.segments || [])
        .filter((part) => accept(part.text)).forEach((part) => {
          const partCenter = part.x + part.width / 2;
          const column = Math.abs(partCenter - centers[0]) <= Math.abs(partCenter - centers[1]) ? 0 : 1;
          columns[column].push(part);
        });
      return columns.map((parts) => parts.sort((a, b) => a.x - b.x).map((part) => part.text).join(" "));
    };
    const countRow = lines.find((line) => line.pageNumber === recapRow.pageNumber && line.y < recapRow.y && /Celkov[yý]\s+po[cč]et\s+transakc[ií]/i.test(line.text));
    const countText = columnText(countRow, (text) => /^\s*\d+\s*$/.test(text));
    const counts = countText.map((text) => { const digits = compactDigits(text); return digits ? Number(digits) : null; });
    const turnoverRow = lines.find((line) => line.pageNumber === recapRow.pageNumber && line.y < recapRow.y && /Ob.?aty\s+na\s+[uú][cč]tu/i.test(line.text));
    const turnoverText = columnText(turnoverRow, (text) => /[-\d]|,\d{2}/.test(text));
    const amounts = turnoverText.map((text) => { const match = text.match(MONEY_RE); return match ? parseMoney(match[0]) : null; });
    return { declaredCreditCount: counts[0], declaredDebitCount: counts[1], rawDeclaredCreditCount: counts[0], rawDeclaredDebitCount: counts[1],
      totalCreditMinor: Number.isSafeInteger(amounts[0]) ? Math.abs(amounts[0]) : null,
      totalDebitMinor: Number.isSafeInteger(amounts[1]) ? Math.abs(amounts[1]) : null,
      countRecognition: counts.every(Number.isSafeInteger) ? "ocr" : "unconfirmed", recapPageNumber: recapRow.pageNumber, recapY: recapRow.y };
  }

  function amountAnchor(line) {
    const text = line.segments.filter((part) => part.x >= 480).map((part) => part.text).join(" ");
    const match = text.match(MONEY_RE);
    return match ? { line, amountMinor: parseMoney(match[0]), raw: match[0] } : null;
  }

  function transactionTableHeadingY(page) {
    const amountHeadings = page.lines.filter((line) => /P[rř][ií]ps[aá]no|Odeps[aá]no/i.test(line.text));
    if (amountHeadings.length) return Math.max(...amountHeadings.map((line) => line.y));
    // Some KB scans contain a readable table but damaged OCR exactly in the
    // Připsáno/Odepsáno cells.  The structural headings to the left are a
    // reliable coordinate fallback and must also work on the first page.
    const structural = page.lines.filter((line) => /Popis\s+transakce|Identifikace\s+transakce|z[uú][cč]tov[aá]n[ií]/i.test(line.text));
    if (structural.length) return Math.max(...structural.map((line) => line.y)) + 2;
    // A scanned first page can have a perfectly visible heading whose OCR
    // layer contains none of the heading words.  Infer the upper boundary
    // from the first actual date+type row instead of assuming page 1 is a
    // cover page or relying on a layout-specific absolute Y coordinate.
    const starts = candidateTransactionStartLines(page);
    return starts.length ? Math.max(...starts.map((line) => line.y)) + 2 : null;
  }

  function amountFromBlock(block, startLine, normalizeThousands = false) {
    const parts = block.filter((line) => Math.abs(line.y - startLine.y) <= 7).flatMap((line) => line.segments)
      .filter((part) => part.x >= 480).sort((a, b) => a.x - b.x || b.y - a.y).map((part) => part.text);
    const joinedRaw = normalizeOcr(parts.join(" "));
    const joined = normalizeThousands ? joinedRaw.replace(/[.](?=\d{3}(?:\D|$))/g, "") : joinedRaw;
    const match = joined.match(MONEY_RE);
    if (match) return { amountMinor: parseMoney(match[0]), raw: match[0] };
    const readable = block.map(amountAnchor).find(Boolean);
    return readable ? { amountMinor: readable.amountMinor, raw: readable.raw } : { amountMinor: null, raw: "" };
  }

  function canonicalType(text) {
    const normalized = normalizeOcr(text).toLocaleUpperCase("cs");
    const has = (...parts) => parts.every((part) => normalized.includes(part));
    if (has("OKAMŽIT", "PŘÍCHOZ", "ÚHRADA")) return "OKAMŽITÁ PŘÍCHOZÍ ÚHRADA";
    if (has("OKAMŽIT", "ODCHOZ", "ÚHRADA")) return "OKAMŽITÁ ODCHOZÍ ÚHRADA";
    if (has("PŘÍCHOZ", "ÚHRADA")) return "PŘÍCHOZÍ ÚHRADA";
    if (has("ODCHOZ", "ÚHRADA")) return "ODCHOZÍ ÚHRADA";
    if (has("TRANSAKCE", "PLATEBNÍ", "KARTOU")) return "TRANSAKCE PLATEBNÍ KARTOU";
    if (has("TRVALÝ", "PŘÍKAZ")) return "TRVALÝ PŘÍKAZ";
    if (/OSTATN[IÍ]\s+PLATBA/.test(normalized)) return "OSTATNÍ PLATBA";
    const patterns = [
      [/OKAMŽIT[ÁA].*ODCHOZ[IÍ].*[ÚU]HRADA/, "OKAMŽITÁ ODCHOZÍ ÚHRADA"], [/P[RŘ][IÍ]CHOZ[IÍ].*[ÚU]HRADA/, "PŘÍCHOZÍ ÚHRADA"],
      [/ODCHOZ[IÍ].*[ÚU]HRADA/, "ODCHOZÍ ÚHRADA"], [/TRANSAKCE.*PLATEBN[IÍ].*KARTOU/, "TRANSAKCE PLATEBNÍ KARTOU"],
      [/M[EĚ]S[IÍ][CČ]N[IÍ].*POPLATEK.*KARTU/, "MĚSÍČNÍ POPLATEK ZA KARTU"], [/POPL[.]?\s*ZA\s+VEDEN[IÍ]/, "POPLATEK ZA VEDENÍ ÚČTU/BALÍČKU"],
      [/CENA.*REZERVACI.*ZDROJ[UŮ]/, "CENA ZA REZERVACI ZDROJŮ"], [/POJISTENI.*PLATEB.*KARET/, "POJIŠTĚNÍ PLATEBNÍCH KARET"],
      [/TRVAL[YÝ].*P[RŘ][IÍ]KAZ/, "TRVALÝ PŘÍKAZ"], [/ODEPSAN[YÝ].*[ÚU]ROK/, "ODEPSANÝ ÚROK"], [/PL[ÁA]NOVAN[ÁA].*SPL[ÁA]TKA/, "PLÁNOVANÁ SPLÁTKA ÚVĚRU/ÚROKU"] ];
    for (const [pattern, value] of patterns) if (pattern.test(normalized)) return value;
    return "";
  }

  function creditCardType(text) {
    const normalized = normalizeOcr(text).toLocaleUpperCase("cs");
    if (/SPL[ÁA]TKA/.test(normalized)) return "SPLÁTKA ÚVĚRU/ÚROKU";
    if (/N[ÁA]KUP\s+U\s+OBCHODN[IÍ]KA/.test(normalized)) return "Nákup u obchodníka";
    if (/DOTAZ.*Z[UŮ]STATEK.*BANKOMAT/.test(normalized)) return "Dotaz na zůstatek v bankomatu";
    if (/M[EĚ]S[IÍ][CČ]N[IÍ].*POPLATEK.*KARTU/.test(normalized)) return "MĚSÍČNÍ POPLATEK ZA KARTU";
    return "";
  }

  function flexibleMoney(value) {
    let text = normalizeOcr(value).replace(/[.](?=\d{3}(?:\D|$))/g, "").replace(/^(\s*-?\s*\d+)\.(\d{2})\s*$/, "$1,$2");
    const match = text.match(MONEY_RE);
    return match ? { amountMinor: parseMoney(match[0]), raw: match[0] } : null;
  }

  function moneyInRange(lines, minX, maxX = Number.POSITIVE_INFINITY) {
    const values = [];
    for (const line of lines.sort((a, b) => b.y - a.y)) {
      const text = line.segments.filter((part) => part.x >= minX && part.x < maxX).sort((a, b) => a.x - b.x).map((part) => part.text).join(" ");
      const parsed = flexibleMoney(text); if (parsed) values.push({ ...parsed, y: line.y });
    }
    return values;
  }

  function creditCardMoneyInRange(lines, minX, maxX = Number.POSITIVE_INFINITY) {
    const values = [];
    for (const line of [...lines].sort((a, b) => b.y - a.y)) {
      const parts = line.segments.filter((part) => part.x >= minX && part.x < maxX).sort((a, b) => a.x - b.x);
      const text = parts.map((part) => part.text).join(" ");
      const parsed = flexibleMoney(text);
      if (parsed) { values.push({ ...parsed, y: line.y }); continue; }
      // Some KB text layers omit the decimal separator in the amount columns
      // (for example 177317 instead of 1 773,17).  Only accept such a token
      // inside the known repayment columns; elsewhere it may be a reference.
      const compact = parts.map((part) => normalizeOcr(part.text).replace(/\s/g, ""))
        .find((part) => /^\d{3,9}$/.test(part));
      if (compact) values.push({ amountMinor: Number(compact), raw: compact, y: line.y, recognition: "column-minor-units" });
    }
    return values;
  }

  function creditCardSectionTotal(page, starts) {
    if (!starts.length) return null;
    const lastY = starts[starts.length - 1].y;
    const totalLine = page.lines.find((line) => line.y < lastY && /C[eé]lkem|Cetkem/i.test(line.text));
    const totalLines = totalLine ? page.lines.filter((line) => Math.abs(line.y - totalLine.y) <= 12) : [];
    return moneyInRange(totalLines, 400)[0]?.amountMinor ?? null;
  }

  function extractCreditCardTransactions(page, currency) {
    const explicitFeeHeading = page.lines.find((line) => /(?:P[rř]ehled\s+)?(?:uhrazen[yý]ch\s+)?poplatk[uů].*neovliv[nň]uje.*limit/i.test(line.text));
    // On some scans the grey section heading has no OCR text at all.  The
    // second transaction-table header is still readable and is a structural
    // boundary between limit movements and fees.  This prevents fees from
    // being counted as credit-limit drawdowns.
    const tableHeaders = page.lines.filter((line) => /Datum.*Popis\s+(?:transakce|lransakce)/i.test(line.text))
      .sort((a, b) => b.y - a.y);
    const feeHeading = explicitFeeHeading || tableHeaders[1] || null;
    const transactionTable = page.lines.some((line) => /P[rř]ehled\s+transakc[ií]|Popis\s+(?:transakce|lransakce)/i.test(line.text));
    if (!feeHeading && !transactionTable) return [];
    const directStartLines = page.lines.filter((line) => line.segments.some((part) => part.x < 230) && creditCardType(line.text));
    const fallbackStartLines = page.lines.filter((line) => line.segments.some((part) => part.x < 230 && datesIn(part.text).length)
      && !directStartLines.some((direct) => Math.abs(direct.y - line.y) <= 9));
    const starts = [...directStartLines, ...fallbackStartLines].map((line) => {
      const nearbyText = flatText(page.lines.filter((near) => near.y <= line.y + 3 && near.y >= line.y - 9));
      return { line, type: creditCardType(line.text) || creditCardType(nearbyText), fee: !!feeHeading && line.y < feeHeading.y };
    }).filter((item) => item.type).sort((a, b) => b.line.y - a.line.y);
    const mainStarts = starts.filter((item) => !item.fee); const feeStarts = starts.filter((item) => item.fee);
    const mainBottom = page.lines.find((line) => line.y < (mainStarts.at(-1)?.line.y ?? Number.NEGATIVE_INFINITY) && (!feeHeading || line.y > feeHeading.y) && /C[eé]lkem|Cetkem/i.test(line.text))?.y
      ?? feeHeading?.y ?? Number.NEGATIVE_INFINITY;
    const feeBottom = page.lines.find((line) => line.y < (feeStarts.at(-1)?.line.y ?? Number.NEGATIVE_INFINITY) && /C[eé]lkem|Cetkem/i.test(line.text))?.y ?? Number.NEGATIVE_INFINITY;
    const feeBookedAmounts = feeHeading ? moneyInRange(page.lines.filter((line) => line.y < feeHeading.y && line.y > feeBottom), 480) : [];
    const build = (items, bottomY) => items.map((item, index) => {
      const nextY = items[index + 1]?.line.y;
      const blockBottom = Number.isFinite(nextY) ? nextY + 8 : bottomY;
      const block = page.lines.filter((line) => line.y <= item.line.y + 8 && line.y > blockBottom);
      const blockText = flatText(block); const leftDates = datesIn(block.flatMap((line) => line.segments.filter((part) => part.x < 98).map((part) => part.text)).join(" "));
      const referenceDate = referenceDateIn(blockText); const bookingDate = leftDates[0] || referenceDate || null;
      const valueDate = leftDates[1] || bookingDate;
      const descriptionParts = block.flatMap((line) => line.segments.filter((part) => part.x >= 95 && part.x < 258).map((part) => part.text));
      const descriptionRaw = normalizeOcr(descriptionParts.join(" "));
      const counterParts = block.flatMap((line) => line.segments.filter((part) => part.x >= 258 && part.x < 420).map((part) => part.text));
      const counterRaw = normalizeOcr(counterParts.join(" "));
      const counterAccount = accountFromBlock(blockText);
      const counterpartyName = normalizeOcr(counterRaw.replace(/\b(?:(?:\d{1,6})-)?\d{2,16}\s*\/\s*\d{4}\b/g, " ").replace(/\b\d{4}\s*\d{2}\*{2}\s*\*{3,4}\s*\d{4}\s*ECMC\b/gi, " "));
      let amountMinor = null; let amountRaw = ""; let amountRecognition = "ocr"; let repayment = null;
      if (item.type === "Nákup u obchodníka") {
        const amount = flexibleMoney(descriptionRaw.match(/(?:[zž][uúů][cč][tťl][.]?\s*)?[cč][aá]s(?:tka|lka)\s*:\s*([\d .]+,\d{2})/i)?.[1] || descriptionRaw);
        if (amount) { amountMinor = -Math.abs(amount.amountMinor); amountRaw = amount.raw; }
      } else if (item.type === "SPLÁTKA ÚVĚRU/ÚROKU") {
        const booked = creditCardMoneyInRange(block, 500)[0]; const details = creditCardMoneyInRange(block, 400, 500);
        const total = details[0] || booked;
        let principal = details.length >= 3 ? details[1] : booked || details[1] || details[0];
        let interest = details.length >= 3 ? details[2] : null;
        if (!interest && total && principal && total.amountMinor >= principal.amountMinor) {
          interest = { amountMinor: total.amountMinor - principal.amountMinor, raw: "derived-total-minus-principal", y: principal.y };
        }
        if (!principal && total && interest && total.amountMinor >= interest.amountMinor) {
          principal = { amountMinor: total.amountMinor - interest.amountMinor, raw: "derived-total-minus-interest", y: interest.y };
        }
        const selected = principal || booked;
        if (selected) { amountMinor = Math.abs(selected.amountMinor); amountRaw = selected.raw; }
        repayment = { totalMinor: total?.amountMinor ?? null, principalMinor: principal?.amountMinor ?? null, interestMinor: interest?.amountMinor ?? null, bookedMinor: amountMinor };
      } else {
        const amount = moneyInRange(block, 480)[0];
        if (amount) { amountMinor = -Math.abs(amount.amountMinor); amountRaw = amount.raw; }
      }
      const uncertain = !bookingDate || !Number.isSafeInteger(amountMinor);
      const repaymentText = repayment ? `Celkem ${repayment.totalMinor ?? "?"}; jistina ${repayment.principalMinor ?? "?"}; úrok ${repayment.interestMinor ?? "?"}; zaúčtováno ${repayment.bookedMinor ?? "?"} hal.` : "";
      const tx = { id: `kb-card-p${page.pageNumber}-y${Math.round(item.line.y * 10)}`, bookingDate, valueDate, amountMinor, rawAmountMinor: Number.isSafeInteger(amountMinor) ? Math.abs(amountMinor) : null,
        amountRaw, amountRecognition: Number.isSafeInteger(amountMinor) ? amountRecognition : "unreadable", currency, type: item.type, transactionType: item.type,
        transactionDescription: normalizeOcr([item.type, descriptionRaw.replace(item.type, "")].filter(Boolean).join(" – ")), accountingDescription: "", counterpartyName,
        counterAccount, counterpartyIBAN: "", counterpartyBIC: "", bankCode: counterAccount.bankCode, vs: "", ks: "", ss: "", paymentMessage: "",
        additionalInformation: normalizeOcr([counterRaw, repaymentText].filter(Boolean).join(" | ")), bankReference: normalizeOcr(blockText.match(/\b\d{3}-\d{8}\s+\d{6,}\b/)?.[0] || "").slice(0, 35),
        operationCode: "", sourcePage: page.pageNumber, sourcePdfPage: page.pageNumber, sourceY: item.line.y, confidence: uncertain ? 0.48 : 0.91,
        amountSignUncertain: false, included: true, isZeroAmountTransaction: false, reviewed: false, reviewStatus: uncertain ? "needs-review" : "pending", editedFields: [], original: null,
        creditCardSection: item.fee ? "fees" : "limit", affectsCreditLimit: !item.fee, creditCardRepayment: repayment };
      tx.counterpartyAccount = tx.counterAccount; tx.variableSymbol = tx.vs; tx.constantSymbol = tx.ks; tx.specificSymbol = tx.ss;
      tx.original = core.clone({ ...tx, original: null }); return tx;
    });
    const transactions = [...build(mainStarts, mainBottom), ...build(feeStarts, feeBottom)];
    const feeTransactions = transactions.filter((tx) => tx.creditCardSection === "fees");
    // In some scans the amount at the right edge shares an OCR baseline with
    // the following transaction date.  Match the ordered amount column to the
    // ordered fee rows instead of assigning it to the following block.
    if (feeBookedAmounts.length === feeTransactions.length) feeTransactions.forEach((tx, index) => {
      tx.amountMinor = -Math.abs(feeBookedAmounts[index].amountMinor); tx.amountRaw = feeBookedAmounts[index].raw;
      tx.rawAmountMinor = Math.abs(feeBookedAmounts[index].amountMinor); tx.amountRecognition = "ocr";
      if (tx.bookingDate) { tx.reviewStatus = "pending"; tx.confidence = 0.91; }
    });
    const feeTotal = creditCardSectionTotal(page, feeStarts.map((item) => item.line));
    const unreadableFees = feeTransactions.filter((tx) => !Number.isSafeInteger(tx.amountMinor));
    const knownFees = feeTransactions.filter((tx) => Number.isSafeInteger(tx.amountMinor)).reduce((sum, tx) => sum + Math.abs(tx.amountMinor), 0);
    const missingFees = Number.isSafeInteger(feeTotal) ? Math.abs(feeTotal) - knownFees : null;
    if (unreadableFees.length && Number.isSafeInteger(missingFees) && missingFees > 0 && missingFees % unreadableFees.length === 0) {
      const each = missingFees / unreadableFees.length;
      unreadableFees.forEach((tx) => { tx.amountMinor = -each; tx.rawAmountMinor = null; tx.amountRecognition = "derived-from-fee-section-total"; tx.reviewStatus = "needs-review"; tx.confidence = 0.55;
        tx.reconciliationNote = "Částka byla dopočtena z celkového součtu oddílu poplatků; zkontrolujte ji proti PDF."; });
    }
    return transactions;
  }

  function creditCardSummaryFromPages(pages) {
    const page = pages.find((candidate) => candidate.lines.some((line) => /P[rř]ehled\s+[cč]erp[aá]n[ií]\s+a\s+poplatk[uů]/i.test(line.text))) || pages[0];
    const heading = page.lines.find((line) => /Vy[cč]erp[aá]no.*minul[eé]ho.*v[yý]pisu/i.test(line.text));
    const sectionHeading = page.lines.find((line) => /^\s*[CČ]erp[aá]n[ií]\s*$/i.test(line.text));
    const feeHeading = page.lines.find((line) => /Poplatky.*veden[ií].*spr[aá]vou.*[uú]v[eě]rov[eé]ho/i.test(line.text));
    const valueLines = heading ? page.lines.filter((line) => line.y < heading.y && line.y >= heading.y - 30)
      : sectionHeading && feeHeading ? page.lines.filter((line) => line.y < sectionHeading.y && line.y > feeHeading.y) : [];
    const first = (minX, maxX) => moneyInRange(valueLines, minX, maxX)[0]?.amountMinor ?? null;
    const totalLine = page.lines.find((line) => /Celkem\s+[cč]erp[aá]n[ií].*k\s+datu\s+v[yý]pisu/i.test(line.text));
    const totalLines = totalLine ? page.lines.filter((line) => Math.abs(line.y - totalLine.y) <= 10) : [];
    return { previousUsedMinor: first(170, 300), drawnMinor: first(300, 410), rawRepaidMinor: first(410, 495),
      currentUsedMinor: moneyInRange(totalLines, 490)[0]?.amountMinor ?? first(490) };
  }

  function creditCardMinimumPaymentFromPages(pages) {
    const page = pages.find((candidate) => candidate.lines.some((line) => /Pravideln[aá]\s+m[eě]s[ií][cč]n[ií]\s+spl[aá]tka/i.test(line.text)))
      || pages.find((candidate) => candidate.lines.some((line) => /s[ií][cč]n[ií]\s+spl[aá]tka/i.test(line.text))
        && candidate.lines.some((line) => /Datum\s+splatnosti.*Spl[aá]tka/i.test(line.text)));
    if (!page) return null;
    const heading = page.lines.find((line) => /Pravideln[aá]\s+m[eě]s[ií][cč]n[ií]\s+spl[aá]tka/i.test(line.text))
      || page.lines.find((line) => /s[ií][cč]n[ií]\s+spl[aá]tka/i.test(line.text));
    const columns = page.lines.find((line) => (!heading || line.y < heading.y) && /Datum\s+splatnosti/i.test(line.text));
    if (!columns) return null;
    const nextSection = page.lines.find((line) => line.y < columns.y && /Spl[aá]tka\s+pro\s+vyu[zž]it[ií]/i.test(line.text));
    const rows = page.lines.filter((line) => line.y < columns.y && line.y > (nextSection?.y ?? columns.y - 55));
    const dueDate = datesIn(flatText(rows))[0] || null;
    const principalMinor = moneyInRange(rows, 175, 350)[0]?.amountMinor ?? null;
    const interestMinor = moneyInRange(rows, 350, 490)[0]?.amountMinor ?? null;
    const totalMinor = moneyInRange(rows, 490)[0]?.amountMinor ?? null;
    return Number.isSafeInteger(totalMinor) ? { dueDate, principalMinor, interestMinor, totalMinor } : null;
  }

  function assessMinimumPayment(minimumPaymentMinor, recordedPaymentMinor, context = {}) {
    if (!Number.isSafeInteger(minimumPaymentMinor) || !Number.isSafeInteger(recordedPaymentMinor)) {
      return { comparable: false, minimumPaymentMinor: Number.isSafeInteger(minimumPaymentMinor) ? minimumPaymentMinor : null,
        recordedPaymentMinor: Number.isSafeInteger(recordedPaymentMinor) ? recordedPaymentMinor : null, relation: "unknown",
        reason: !Number.isSafeInteger(minimumPaymentMinor) ? "minimum-payment-missing" : "recorded-payment-missing" };
    }
    if (context.minimumDueDate && context.periodEnd && context.minimumDueDate > context.periodEnd) {
      return { comparable: false, minimumPaymentMinor, recordedPaymentMinor, relation: "unknown", reason: "payment-period-uncertain" };
    }
    return { comparable: true, minimumPaymentMinor, recordedPaymentMinor,
      relation: recordedPaymentMinor < minimumPaymentMinor ? "below" : recordedPaymentMinor > minimumPaymentMinor ? "above" : "equal", reason: null };
  }

  function creditCardRepaymentSummaryFromTransactions(transactions) {
    const repayments = (transactions || []).filter((tx) => tx.included !== false && tx.creditCardRepayment && Number.isSafeInteger(tx.amountMinor));
    return repayments.reduce((summary, tx) => {
      const principalMinor = Math.abs(tx.amountMinor);
      const interestMinor = Number.isSafeInteger(tx.creditCardRepayment.interestMinor) ? Math.abs(tx.creditCardRepayment.interestMinor) : 0;
      const originalBookedMinor = Number.isSafeInteger(tx.creditCardRepayment.bookedMinor) ? Math.abs(tx.creditCardRepayment.bookedMinor) : null;
      const storedTotalMinor = Number.isSafeInteger(tx.creditCardRepayment.totalMinor) ? Math.abs(tx.creditCardRepayment.totalMinor) : null;
      const totalMinor = storedTotalMinor !== null && originalBookedMinor === principalMinor ? storedTotalMinor : principalMinor + interestMinor;
      summary.count += 1; summary.totalMinor += totalMinor; summary.principalMinor += principalMinor; summary.interestMinor += interestMinor;
      if (tx.bookingDate) summary.dates.push(tx.bookingDate);
      return summary;
    }, { count: 0, totalMinor: 0, principalMinor: 0, interestMinor: 0, dates: [] });
  }

  function refreshCreditCardValidations(statement) {
    if (statement.statementKind !== "credit-card") return statement;
    const summary = statement.creditCardSummary || {};
    const limitTransactions = (statement.transactions || []).filter((tx) => tx.included !== false && tx.affectsCreditLimit !== false);
    const drawnMinor = limitTransactions.filter((tx) => tx.amountMinor < 0).reduce((sum, tx) => sum + Math.abs(tx.amountMinor), 0);
    statement.creditCardRepaymentSummary = creditCardRepaymentSummaryFromTransactions(statement.transactions);
    const repaymentBreakdownMismatches = limitTransactions.filter((tx) => tx.creditCardRepayment
      && Number.isSafeInteger(tx.creditCardRepayment.totalMinor) && Number.isSafeInteger(tx.creditCardRepayment.principalMinor)
      && Number.isSafeInteger(tx.creditCardRepayment.interestMinor)
      && Math.abs(tx.creditCardRepayment.totalMinor) !== Math.abs(tx.creditCardRepayment.principalMinor) + Math.abs(tx.creditCardRepayment.interestMinor));
    const repaidMinor = statement.creditCardRepaymentSummary.principalMinor;
    const calculatedCurrentUsedMinor = Number.isSafeInteger(summary.previousUsedMinor) ? summary.previousUsedMinor + drawnMinor - repaidMinor : null;
    statement.creditLimitValidation = { previousUsedMinor: summary.previousUsedMinor ?? null, drawnMinor, rawDrawnMinor: summary.drawnMinor ?? null,
      repaidMinor, rawRepaidMinor: summary.rawRepaidMinor ?? null, currentUsedMinor: summary.currentUsedMinor ?? null, calculatedCurrentUsedMinor,
      repaymentBreakdownMismatchCount: repaymentBreakdownMismatches.length,
      rawRepaymentMismatch: Number.isSafeInteger(summary.rawRepaidMinor) && summary.rawRepaidMinor !== repaidMinor,
      valid: Number.isSafeInteger(summary.previousUsedMinor) && Number.isSafeInteger(summary.currentUsedMinor) && calculatedCurrentUsedMinor === summary.currentUsedMinor
        && (!Number.isSafeInteger(summary.drawnMinor) || summary.drawnMinor === drawnMinor) };
    statement.minimumPaymentValidation = assessMinimumPayment(statement.creditCardMinimumPayment?.totalMinor ?? null,
      statement.creditCardRepaymentSummary.count ? statement.creditCardRepaymentSummary.totalMinor : null,
      { minimumDueDate: statement.creditCardMinimumPayment?.dueDate || null, periodStart: statement.periodStart, periodEnd: statement.periodEnd,
        repaymentDates: statement.creditCardRepaymentSummary.dates });
    return statement;
  }

  function formatCzkMinor(value) {
    const absolute = Math.abs(value); const crowns = String(Math.floor(absolute / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
    return `${value < 0 ? "-" : ""}${crowns},${String(absolute % 100).padStart(2, "0")} Kč`;
  }

  function signForType(type) {
    if (/PŘÍCHOZÍ|PŘIPSAN|VRÁCEN|VKLAD|BONUS|ODMĚN/i.test(type)) return 1;
    if (/ODCHOZÍ|ODEPSAN|TRANSAKCE|POPLATEK|CENA|POJIŠT|SPLÁTKA|PŘÍKAZ|ÚROK|OSTATNÍ PLATBA/i.test(type)) return -1;
    return 0;
  }

  function accountFromBlock(text) {
    const match = normalizeOcr(text).match(/\b(?:(\d{1,6})-)?(\d{2,16})\s*\/\s*(\d{4})\b/);
    if (!match) return { prefix: "", number: "", bankCode: "" };
    let raw = match[2]; let prefix = match[1] || "";
    if (!prefix && raw.length > 10) { prefix = raw.slice(0, -10).replace(/^0+/, ""); raw = raw.slice(-10); }
    return { prefix, number: raw.replace(/^0+(?=\d)/, ""), bankCode: match[3] };
  }

  function candidateTransactionStartLines(page, headingY = Number.POSITIVE_INFINITY, endY = Number.NEGATIVE_INFINITY) {
    const raw = page.lines.filter((line) => line.y < headingY && line.y > endY
      && line.segments.some((part) => part.x < 105 && datesIn(part.text).length)
      && canonicalType(flatText(page.lines.filter((near) => Math.abs(near.y - line.y) <= 6)))).sort((a, b) => b.y - a.y);
    return raw.filter((line, index) => {
      const previous = raw[index - 1];
      return !previous || previous.y - line.y > 7
        || (!page.preferSemanticTransactionRows && datesIn(previous.text)[0] !== datesIn(line.text)[0]);
    });
  }

  function pageHasTransactionEvidence(page) {
    return candidateTransactionStartLines(page).length > 0;
  }

  function extractTransactions(page, currency) {
    const headingY = transactionTableHeadingY(page);
    if (!Number.isFinite(headingY)) return [];
    const hasAmountHeading = page.lines.some((line) => /P[rř][ií]ps[aá]no|Odeps[aá]no/i.test(line.text));
    const endLine = page.lines.find((line) => line.y < headingY && /KONE[CČ]N[YÝ]\s+Z[UŮ]STATEK/i.test(line.text));
    const recapLine = page.lines.find((line) => line.y < headingY && /Rekapitulace\s+transakc[ií]\s+na\s+[uú][cč]tu/i.test(line.text));
    const endY = Math.max(endLine?.y ?? Number.NEGATIVE_INFINITY, recapLine?.y ?? Number.NEGATIVE_INFINITY);
    const amountAnchors = page.lines.map(amountAnchor).filter(Boolean).filter((anchor) => anchor.line.y < headingY && anchor.line.y > endY
      && !(endLine && Math.abs(anchor.line.y - endLine.y) <= 12 && (page.preferSemanticTransactionRows
        || (Number.isSafeInteger(page.closingBalanceMinor) && Math.abs(anchor.amountMinor) === Math.abs(page.closingBalanceMinor))))).sort((a, b) => b.line.y - a.line.y);
    const startLines = candidateTransactionStartLines(page, headingY, endY);
    // Date+type rows are the semantic transaction boundary.  They avoid
    // treating balances or recap totals as movements and work even when the
    // right-side amount header was OCRed correctly but individual baselines
    // are skewed.
    const useStartLines = !hasAmountHeading && startLines.length > 0
      && (page.preferSemanticTransactionRows || startLines.length >= amountAnchors.length);
    const anchors = useStartLines ? startLines.map((line, index) => {
      const nextY = startLines[index + 1]?.y ?? endY;
      const block = page.lines.filter((candidate) => candidate.y <= line.y + 7 && candidate.y > nextY);
      return { line, ...amountFromBlock(block, line, page.preferSemanticTransactionRows) };
    }) : amountAnchors;
    return anchors.map((anchor, index) => {
      const nextY = anchors[index + 1]?.line.y ?? endY;
      const semanticLine = !useStartLines && page.preferSemanticTransactionRows ? startLines.filter((line) => line.y >= anchor.line.y - 2 && line.y - anchor.line.y <= 24)
        .sort((a, b) => Math.abs(a.y - anchor.line.y) - Math.abs(b.y - anchor.line.y))[0] : anchor.line;
      const narrowBlock = page.lines.filter((line) => line.y <= anchor.line.y + 7 && line.y > nextY);
      const narrowDateText = narrowBlock.flatMap((line) => line.segments.filter((part) => part.x < 95)).map((part) => part.text).join(" ");
      const narrowType = canonicalType(flatText(narrowBlock));
      const block = narrowBlock; const blockText = flatText(block);
      const dateSegments = block.flatMap((line) => line.segments.filter((part) => part.x < 95)).sort((a, b) => b.y - a.y).map((part) => part.text).join(" ");
      const dates = datesIn(dateSegments); const semanticDates = semanticLine ? datesIn(semanticLine.text) : [];
      if (page.preferSemanticTransactionRows && semanticDates.length) { dates.length = 0; dates.push(...semanticDates); }
      const referenceDate = referenceDateIn(blockText);
      const semanticText = semanticLine ? flatText(page.lines.filter((line) => Math.abs(line.y - semanticLine.y) <= 6)) : "";
      const legacyNearText = flatText(block.filter((line) => Math.abs(line.y - anchor.line.y) <= 15));
      const type = page.preferSemanticTransactionRows
        ? (canonicalType(semanticText) || narrowType || canonicalType(blockText))
        : (canonicalType(legacyNearText) || canonicalType(blockText));
      const inferredSign = signForType(type);
      const descriptionParts = block.flatMap((line) => line.segments.filter((part) => part.x >= 95 && part.x < 258).map((part) => part.text));
      const descriptionRaw = normalizeOcr(descriptionParts.join(" "));
      const counterParts = block.flatMap((line) => line.segments.filter((part) => part.x >= 258 && part.x < 400).map((part) => part.text));
      const counterAccount = accountFromBlock(blockText);
      const counterpartyName = normalizeOcr(counterParts.join(" ").replace(/\b(?:(?:\d{1,6})-)?\d{2,16}\s*\/\s*\d{4}\b/g, " ").replace(/\b\d{4}\s*\d{2}\*{2}\s*\*{3,4}\s*\d{4}\s*ECMC\b/gi, " "));
      const symbolSlots = { vs: "", ks: "", ss: "" };
      block.filter((line) => Math.abs(line.y - anchor.line.y) <= 21).flatMap((line) => line.segments.filter((part) => part.x >= 400 && part.x < 490 && /^\d{1,12}$/.test(compactDigits(part.text))).map((part) => ({ y: line.y, value: compactDigits(part.text) })))
        .sort((a, b) => b.y - a.y).forEach((part) => { const delta = anchor.line.y - part.y; const slot = delta <= 4 ? "vs" : delta <= 13 ? "ks" : "ss"; if (!symbolSlots[slot]) symbolSlots[slot] = part.value; });
      if (symbolSlots.ks.length > 4) { if (!symbolSlots.vs && symbolSlots.ks.length <= 10) symbolSlots.vs = symbolSlots.ks; else if (!symbolSlots.ss && symbolSlots.ks.length <= 10) symbolSlots.ss = symbolSlots.ks; symbolSlots.ks = ""; }
      const referenceParts = block.flatMap((line) => line.segments.filter((part) => part.x >= 95 && part.x < 258 && /\d{6,}/.test(compactDigits(part.text))).map((part) => part.text));
      const messageMatch = descriptionRaw.match(/Zpr[aá]va\s+pro\s+p[rř][ií]jemce\s*:\s*(.+)$/i);
      const uncertain = !type || !inferredSign || !(dates[0] || referenceDate) || !Number.isSafeInteger(anchor.amountMinor);
      const signedAmount = Number.isSafeInteger(anchor.amountMinor) ? (anchor.amountMinor < 0 ? anchor.amountMinor : (inferredSign ? anchor.amountMinor * inferredSign : anchor.amountMinor)) : null;
      const tx = { id: `kb-p${page.pageNumber}-y${Math.round(anchor.line.y * 10)}`, bookingDate: dates[0] || referenceDate || null, valueDate: dates[1] || dates[0] || referenceDate || null,
        amountMinor: signedAmount, rawAmountMinor: anchor.amountMinor, amountRaw: anchor.raw, amountRecognition: Number.isSafeInteger(anchor.amountMinor) ? "ocr" : "unreadable", currency, type, transactionType: type,
        transactionDescription: normalizeOcr([type, descriptionRaw.replace(type, "")].filter(Boolean).join(" – ")), accountingDescription: "",
        counterpartyName, counterAccount, counterpartyIBAN: "", counterpartyBIC: "", bankCode: counterAccount.bankCode,
        vs: symbolSlots.vs, ks: symbolSlots.ks, ss: symbolSlots.ss, paymentMessage: messageMatch ? normalizeOcr(messageMatch[1]) : "",
        additionalInformation: normalizeOcr(counterParts.join(" ")), bankReference: normalizeOcr(referenceParts.join(" ")).slice(0, 35),
        operationCode: /INKASO/i.test(type) ? "Inkaso" : /[ÚU]HRADA/i.test(type) ? "Uhrada" : "",
        sourcePage: page.pageNumber, sourcePdfPage: page.pageNumber, sourceY: anchor.line.y, confidence: uncertain ? 0.48 : 0.91,
        amountSignUncertain: !inferredSign, included: anchor.amountMinor !== 0, isZeroAmountTransaction: anchor.amountMinor === 0,
        reviewed: false, reviewStatus: uncertain ? "needs-review" : "pending", editedFields: [], original: null };
      tx.counterpartyAccount = tx.counterAccount; tx.variableSymbol = tx.vs; tx.constantSymbol = tx.ks; tx.specificSymbol = tx.ss;
      tx.original = core.clone({ ...tx, original: null }); return tx;
    });
  }

  function validateStatement(statement) {
    const issues = []; const included = statement.transactions.filter((tx) => tx.included !== false);
    const credit = included.filter((tx) => tx.amountMinor > 0).reduce((sum, tx) => sum + tx.amountMinor, 0);
    const debit = included.filter((tx) => tx.amountMinor < 0).reduce((sum, tx) => sum + Math.abs(tx.amountMinor), 0);
    const creditCount = included.filter((tx) => tx.amountMinor > 0).length;
    const debitCount = included.filter((tx) => tx.amountMinor < 0).length;
    const transactionCount = creditCount + debitCount;
    if (statement.accountNumberNeedsReview || !/^\d{0,6}$/.test(statement.account?.prefix || "") || !/^\d{1,10}$/.test(statement.account?.number || "") || !/^\d{4}$/.test(statement.account?.bankCode || "")) issues.push({ level: "error", code: "account", message: "Číslo účtu nebylo spolehlivě rozpoznáno; zkontrolujte je ručně." });
    if (statement.accountIbanMismatch) issues.push({ level: "error", code: "account-iban-mismatch", message: "Číslo účtu v záhlaví nesouhlasí s IBAN; zkontrolujte údaje ručně." });
    if (statement.statementKind === "credit-card" && statement.creditLimitValidation?.valid === false) issues.push({ level: "warning", code: "credit-card-limit-mismatch", blocksExport: false, message: "Upozornění: Pohyby ovlivňující úvěrový limit neodpovídají bankovnímu souhrnu. Výpis lze exportovat." });
    if (statement.statementKind === "credit-card" && statement.creditLimitValidation?.repaymentBreakdownMismatchCount > 0) issues.push({ level: "warning", code: "credit-card-repayment-breakdown", blocksExport: false, message: "Upozornění: U splátky nesouhlasí celková částka se součtem jistiny a úroku. Výpis lze exportovat." });
    if (statement.statementKind === "credit-card" && statement.creditLimitValidation?.rawRepaymentMismatch) issues.push({ level: "warning", code: "credit-card-repayment-ocr", message: "OCR hodnota Splaceno se liší od součtu zaúčtovaných jistin; zkontrolujte splátky proti PDF." });
    if (statement.statementKind === "credit-card" && statement.minimumPaymentValidation
      && (!statement.minimumPaymentValidation.comparable || statement.minimumPaymentValidation.relation === "below")) {
      const values = statement.minimumPaymentValidation.comparable
        ? ` Minimální splátka: ${formatCzkMinor(statement.minimumPaymentValidation.minimumPaymentMinor)}, evidovaná úhrada: ${formatCzkMinor(statement.minimumPaymentValidation.recordedPaymentMinor)}.` : "";
      issues.push({ level: "warning", code: "credit-card-minimum-payment",
        message: `Upozornění: Kontrola minimální splátky vyžaduje ověření. Výpis lze exportovat.${values}` });
    }
    if (!statement.periodStart || !statement.periodEnd) issues.push({ level: "error", code: "period", message: "Období výpisu nebylo spolehlivě rozpoznáno." });
    if (!String(statement.statementNumber || "").trim()) issues.push({ level: "error", code: "statement-number", message: "Číslo výpisu nebylo spolehlivě rozpoznáno." });
    if (!/^(CZK|EUR)$/.test(statement.currency || "")) issues.push({ level: "error", code: "currency", message: "Měna výpisu nebyla spolehlivě rozpoznána." });
    if (!statement.transactions.length) issues.push({ level: "error", code: "transactions", message: "Nebyly rozpoznány žádné pohyby výpisu." });
    if (statement.firstPageTransactionDiagnostic === "evidence-without-transactions") issues.push({ level: "warning", code: "first-page-transactions-missing", message: "Na první straně jsou známky bankovních pohybů, ale nebyl z ní rozpoznán žádný pohyb. Zkontrolujte PDF a výpis nepovažujte za úplně rozpoznaný." });
    if (!Number.isSafeInteger(statement.declaredCreditCount) || !Number.isSafeInteger(statement.declaredDebitCount)) issues.push({ level: "warning", code: "transaction-count-unconfirmed", message: "Počet pohybů v rekapitulaci nebyl spolehlivě rozpoznán. Lze jej ručně doplnit v záhlaví výpisu." });
    if (Number.isSafeInteger(statement.declaredCreditCount) && creditCount !== statement.declaredCreditCount) issues.push({ level: "error", code: "credit-count-mismatch", message: `Příchozí pohyby: rozpoznáno ${creditCount}, rekapitulace uvádí ${statement.declaredCreditCount}.` });
    if (Number.isSafeInteger(statement.declaredDebitCount) && debitCount !== statement.declaredDebitCount) issues.push({ level: "error", code: "debit-count-mismatch", message: `Odchozí pohyby: rozpoznáno ${debitCount}, rekapitulace uvádí ${statement.declaredDebitCount}.` });
    if (Number.isSafeInteger(statement.declaredTransactionCount) && transactionCount !== statement.declaredTransactionCount) issues.push({ level: "error", code: "transaction-count", message: `Celkem pohybů: rozpoznáno ${transactionCount}, rekapitulace uvádí ${statement.declaredTransactionCount}.` });
    if (!Number.isSafeInteger(statement.openingBalanceMinor)) issues.push({ level: "error", code: "opening-balance", message: "Počáteční zůstatek nebyl spolehlivě rozpoznán." });
    if (!Number.isSafeInteger(statement.closingBalanceMinor)) issues.push({ level: "error", code: "closing-balance", message: "Konečný zůstatek nebyl spolehlivě rozpoznán." });
    if (!Number.isSafeInteger(statement.totalCreditMinor)) issues.push({ level: "error", code: "credit", message: "Součet příjmů nebyl spolehlivě rozpoznán." });
    if (!Number.isSafeInteger(statement.totalDebitMinor)) issues.push({ level: "error", code: "debit", message: "Součet výdajů nebyl spolehlivě rozpoznán." });
    if (statement.openingBalanceRecognition === "derived-from-bank-controls") issues.push({ level: "warning", code: "opening-balance-derived", message: "Počáteční zůstatek nebyl v OCR vrstvě čitelný a byl dopočten z konečného zůstatku a bankovní rekapitulace; zkontrolujte jej proti PDF." });
    if (statement.totalCreditMinor !== null && credit !== statement.totalCreditMinor) issues.push({ level: "error", code: "credit-mismatch", message: "Součet příjmů neodpovídá výpisu." });
    if (statement.totalDebitMinor !== null && debit !== statement.totalDebitMinor) issues.push({ level: "error", code: "debit-mismatch", message: "Součet výdajů neodpovídá výpisu." });
    if (Number.isSafeInteger(statement.openingBalanceMinor) && Number.isSafeInteger(statement.closingBalanceMinor) && statement.openingBalanceMinor + credit - debit !== statement.closingBalanceMinor) issues.push({ level: "error", code: "balance-mismatch", message: "Nesouhlasí počáteční a konečný zůstatek výpisu." });
    statement.transactions.forEach((tx, index) => { if (!tx.bookingDate) issues.push({ level: "error", code: "date", message: `U položky ${index + 1} chybí datum.` });
      if (!Number.isSafeInteger(tx.amountMinor)) issues.push({ level: "error", code: "amount", message: `U položky ${index + 1} chybí spolehlivě rozpoznaná částka.` });
      if (tx.reviewStatus === "needs-review") issues.push({ level: "warning", code: "ocr-confidence", message: `Položka ${index + 1} vyžaduje kontrolu OCR.` }); });
    const blockingIssues = issues.filter((issue) => issue.level === "error");
    const warnings = issues.filter((issue) => issue.level === "warning");
    const valid = blockingIssues.length === 0;
    const statusMessage = valid && Number.isSafeInteger(statement.declaredTransactionCount) && transactionCount === statement.declaredTransactionCount
      ? "OK — počet pohybů i zůstatek souhlasí." : "";
    return { issues, blockingIssues, blockingErrors: blockingIssues, warnings, information: [], credit, debit, creditCount, debitCount, transactionCount, statusMessage, valid, exportAllowed: valid };
  }

  function firstValue(pages, key) { return pages.map((page) => page[key]).find((value) => value !== null && value !== undefined && value !== "") ?? null; }

  function dailyBalancesFromPages(pages) {
    const output = new Map();
    for (const page of pages) {
      const heading = page.lines.find((line) => /Z[uů]statek\s+podle\s+data/i.test(line.text));
      if (!heading) continue;
      const region = page.lines.filter((line) => line.y < heading.y && line.y > heading.y - 95);
      for (const line of region) for (const part of line.segments) {
        const date = datesIn(part.text)[0]; if (!date) continue;
        const column = part.x < 150 ? 0 : part.x < 370 ? 1 : 2;
        const range = [[150, 220], [320, 385], [490, 570]][column];
        const candidates = region.flatMap((candidate) => candidate.segments.map((segment) => ({ ...segment, lineY: candidate.y })))
          .filter((candidate) => Math.abs(candidate.lineY - line.y) <= 6 && candidate.x >= range[0] && candidate.x <= range[1] && /-?\d[\d ]*[,]\d{2}|^-?\d+$/.test(candidate.text));
        if (!candidates.length) continue;
        const closestY = Math.min(...candidates.map((candidate) => Math.abs(candidate.lineY - line.y)));
        const amountText = candidates.filter((candidate) => Math.abs(candidate.lineY - line.y) === closestY).sort((a, b) => a.x - b.x)
          .map((candidate) => candidate.text).join(" ").replace(/[.](?=\d{3})/g, " ");
        const amount = amountText.match(MONEY_RE); if (amount) output.set(date, parseMoney(amount[0]));
      }
    }
    return output;
  }

  function fillSingleUnreadableAmountPerDay(transactions, openingBalanceMinor, dailyBalances) {
    if (!Number.isSafeInteger(openingBalanceMinor)) return;
    let running = openingBalanceMinor;
    const dates = [...new Set(transactions.map((tx) => tx.bookingDate).filter(Boolean))].sort();
    for (const date of dates) {
      const dayTransactions = transactions.filter((tx) => tx.bookingDate === date);
      const expected = dailyBalances.get(date);
      const unreadable = dayTransactions.filter((tx) => !Number.isSafeInteger(tx.amountMinor));
      const known = dayTransactions.filter((tx) => Number.isSafeInteger(tx.amountMinor)).reduce((sum, tx) => sum + tx.amountMinor, 0);
      if (unreadable.length === 1 && Number.isSafeInteger(expected)) {
        const tx = unreadable[0]; const inferred = expected - running - known; const sign = signForType(tx.type);
        if (Number.isSafeInteger(inferred) && inferred !== 0 && (!sign || Math.sign(inferred) === sign)) {
          tx.amountMinor = inferred; tx.rawAmountMinor = null; tx.amountRecognition = "derived-from-daily-balance";
          tx.reconciledFromDailyBalance = true; tx.reviewStatus = "needs-review"; tx.confidence = Math.min(tx.confidence, 0.68);
          tx.reconciliationNote = `Částka byla dopočtena podle bankovního denního zůstatku ${date}; zkontrolujte ji proti PDF.`;
        }
      }
      if (Number.isSafeInteger(expected) && dayTransactions.every((tx) => Number.isSafeInteger(tx.amountMinor))) running = expected;
      else running += dayTransactions.filter((tx) => Number.isSafeInteger(tx.amountMinor)).reduce((sum, tx) => sum + tx.amountMinor, 0);
    }
  }

  function reconcileWithDailyBalances(transactions, openingBalanceMinor, dailyBalances, totalCreditMinor = null, enhancedRecovery = false) {
    if (!Number.isSafeInteger(openingBalanceMinor) || transactions.some((tx) => !Number.isSafeInteger(tx.amountMinor))) return;
    let running = openingBalanceMinor;
    const dates = [...new Set(transactions.map((tx) => tx.bookingDate).filter(Boolean))].sort();
    for (const date of dates) {
      const dayTransactions = transactions.filter((tx) => tx.bookingDate === date);
      running += dayTransactions.reduce((sum, tx) => sum + tx.amountMinor, 0);
      const expected = dailyBalances.get(date); if (!Number.isSafeInteger(expected) || expected === running) continue;
      const difference = expected - running;
      let candidates = enhancedRecovery ? [] : dayTransactions.filter((tx) => tx.reviewStatus === "needs-review");
      const rawCredit = transactions.filter((tx) => tx.amountMinor > 0).reduce((sum, tx) => sum + tx.amountMinor, 0);
      if (!enhancedRecovery && candidates.length !== 1) {
        candidates = dayTransactions.filter((tx) => tx.amountMinor < 0 && Math.abs(tx.amountMinor) < 100000 && /[ÚU]HRADA|OSTATN[IÍ]/i.test(tx.type));
      } else if (enhancedRecovery && difference > 0 && Number.isSafeInteger(totalCreditMinor) && rawCredit < totalCreditMinor) {
        const positives = dayTransactions.filter((tx) => tx.amountMinor > 0 && Math.abs(tx.amountMinor) < 1000000
          && /PŘÍCHOZÍ|PŘIPSAN|VRÁCEN|VKLAD|BONUS|ODMĚN/i.test(tx.type)).sort((a, b) => Math.abs(a.amountMinor) - Math.abs(b.amountMinor));
        // A clipped leading thousands digit leaves one conspicuously small
        // credit.  Only select it when it is unique or clearly separated from
        // the next candidate; otherwise retain the mismatch for manual review.
        if (positives.length === 1 || (positives.length > 1 && Math.abs(positives[0].amountMinor) * 3 < Math.abs(positives[1].amountMinor))) candidates = [positives[0]];
      } else if (enhancedRecovery) {
        candidates = dayTransactions.filter((tx) => tx.reviewStatus === "needs-review");
        if (candidates.length !== 1) candidates = dayTransactions.filter((tx) => tx.amountMinor < 0
          && Math.abs(tx.amountMinor) < 100000 && /[ÚU]HRADA|OSTATN[IÍ]/i.test(tx.type));
      }
      if (candidates.length !== 1) continue;
      const tx = candidates[0]; const corrected = tx.amountMinor + difference;
      if (!Number.isSafeInteger(corrected) || Math.sign(corrected) !== Math.sign(tx.amountMinor) || Math.abs(corrected) <= Math.abs(tx.amountMinor)) continue;
      tx.amountMinor = corrected; tx.reconciledFromDailyBalance = true; tx.reviewStatus = "needs-review"; tx.confidence = Math.min(tx.confidence, 0.68);
      tx.reconciliationNote = `Částka byla doplněna podle denního zůstatku ${date}; zkontrolujte ji proti PDF.`;
      running = expected;
    }
  }

  function reconcileWithDeclaredTurnovers(transactions, totalCreditMinor, totalDebitMinor, openingBalanceMinor, dailyBalances) {
    const credit = transactions.filter((tx) => tx.amountMinor > 0).reduce((sum, tx) => sum + tx.amountMinor, 0);
    const debit = transactions.filter((tx) => tx.amountMinor < 0).reduce((sum, tx) => sum + Math.abs(tx.amountMinor), 0);
    if (credit !== totalCreditMinor || debit >= totalDebitMinor) return;
    const missing = totalDebitMinor - debit;
    const candidates = transactions.filter((tx) => tx.amountMinor < 0 && Math.abs(tx.amountMinor) < 100000 && /ODCHOZ[IÍ].*[ÚU]HRADA/i.test(tx.type));
    const matching = candidates.filter((candidate) => {
      const expected = dailyBalances.get(candidate.bookingDate); if (!Number.isSafeInteger(expected)) return false;
      const throughDate = transactions.filter((tx) => tx.bookingDate <= candidate.bookingDate).reduce((sum, tx) => sum + tx.amountMinor, openingBalanceMinor);
      return throughDate - missing === expected;
    });
    const selected = matching.length === 1 ? matching[0] : candidates.sort((a, b) => String(b.bookingDate).localeCompare(String(a.bookingDate)))[0];
    if (!selected) return;
    const tx = selected; tx.amountMinor -= missing; tx.reconciledFromTurnover = true; tx.reviewStatus = "needs-review"; tx.confidence = Math.min(tx.confidence, 0.68);
    tx.reconciliationNote = "Částka byla doplněna podle celkového debetního obratu; zkontrolujte ji proti PDF.";
  }
  function parseMetadata(lines, pageNumber) { return parsePage(lines, pageNumber, 1); }
  function parseTransactions(meta) { return extractTransactions(meta, meta.currency || "CZK"); }

  function parseExtractedPages(pageItems) {
    const pages = pageItems.map((items, index) => parsePage(buildLines(items, index + 1), index + 1, pageItems.length));
    const creditCardStatement = pages.some((page) => /V[YÝ]PIS\s+Z\s+[ÚU][CČ]TU\s+KE\s+KREDITN[IÍ]\s+KART/i.test(page.text));
    const firstPage = pages[0];
    const firstPageHasReadableTableHeading = firstPage?.lines.some((line) => /P[rř][ií]ps[aá]no|Odeps[aá]no|Popis\s+transakce|Identifikace\s+transakce|z[uú][cč]tov[aá]n[ií]/i.test(line.text));
    const degradedTableOcr = !!firstPage && !firstPageHasReadableTableHeading && pageHasTransactionEvidence(firstPage);
    pages.forEach((page) => { page.preferSemanticTransactionRows = degradedTableOcr; });
    let account = firstValue(pages, "account"); const periodStart = firstValue(pages, "periodStart"); const periodEnd = firstValue(pages, "periodEnd");
    const statementNumber = firstValue(pages, "statementNumber"); const currency = firstValue(pages, "currency");
    const iban = firstValue(pages, "iban") || ""; const ibanAccount = iban ? core.accountFromCzechIban(iban) : null;
    let accountRecognition = account?.needsReview ? `${account.recognition || "uncertain"}-pdf` : "labelled-pdf";
    if (!account && ibanAccount) { account = { ...ibanAccount }; accountRecognition = "valid-iban"; }
    if (account?.needsReview && ibanAccount) {
      const compactPdfAccount = `${account.prefix || ""}${account.number || ""}`.replace(/^0+/, "");
      const compactIbanAccount = `${ibanAccount.prefix || ""}${ibanAccount.number || ""}`.replace(/^0+/, "");
      if (compactPdfAccount === compactIbanAccount && account.bankCode === ibanAccount.bankCode) {
        account = { ...ibanAccount }; accountRecognition = "valid-iban-confirms-concatenated-pdf";
      }
    }
    const summary = creditCardStatement ? { declaredCreditCount: null, declaredDebitCount: null, totalCreditMinor: null, totalDebitMinor: null, countRecognition: "credit-card-sections" } : summaryFromPages(pages);
    const transactionsByPage = pages.map((page) => ({ page, transactions: creditCardStatement ? extractCreditCardTransactions(page, currency) : extractTransactions(page, currency), hasEvidence: pageHasTransactionEvidence(page) }));
    const transactions = transactionsByPage.flatMap((entry) => entry.transactions);
    if (creditCardStatement) {
      summary.declaredCreditCount = transactions.filter((tx) => tx.amountMinor > 0).length;
      summary.declaredDebitCount = transactions.filter((tx) => tx.amountMinor < 0).length;
      summary.totalCreditMinor = transactions.filter((tx) => tx.amountMinor > 0).reduce((sum, tx) => sum + tx.amountMinor, 0);
      summary.totalDebitMinor = transactions.filter((tx) => tx.amountMinor < 0).reduce((sum, tx) => sum + Math.abs(tx.amountMinor), 0);
    }
    const pageTransactionCounts = Object.fromEntries(transactionsByPage.map((entry) => [entry.page.pageNumber, entry.transactions.length]));
    const firstPageTransactionDiagnostic = !creditCardStatement && transactionsByPage[0]?.hasEvidence && transactionsByPage[0].transactions.length === 0
      ? "evidence-without-transactions" : "ok";
    const missing = { period: periodStart && periodEnd ? 0 : pageItems.length, account: account ? 0 : pageItems.length, statementNumber: statementNumber ? 0 : pageItems.length };
    // A readable account plus real movement rows is enough to preserve a
    // partially recognized statement for manual correction.  Missing header
    // fields remain empty and validation keeps export disabled.
    if (!account || !transactions.length) {
      return { bank: "Komerční banka", profile: "kb-ocr-coordinates", pages, statements: [], unrecognizedPages: pages.map((page) => page.pageNumber), recognitionDiagnostics: missing };
    }
    const dailyBalances = creditCardStatement ? new Map() : dailyBalancesFromPages(pages);
    const cardSummary = creditCardStatement ? creditCardSummaryFromPages(pages) : null;
    const creditCardMinimumPayment = creditCardStatement ? creditCardMinimumPaymentFromPages(pages) : null;
    const directOpeningBalanceMinor = creditCardStatement && Number.isSafeInteger(cardSummary.previousUsedMinor) ? -Math.abs(cardSummary.previousUsedMinor) : firstValue(pages, "openingBalanceMinor");
    const directClosingBalanceMinor = [...pages].reverse().map((page) => page.closingBalanceMinor).find((value) => Number.isSafeInteger(value)) ?? dailyBalances.get(periodEnd) ?? null;
    const cardLedgerClosingMinor = creditCardStatement && Number.isSafeInteger(directOpeningBalanceMinor) && Number.isSafeInteger(summary.totalCreditMinor) && Number.isSafeInteger(summary.totalDebitMinor)
      ? directOpeningBalanceMinor + summary.totalCreditMinor - summary.totalDebitMinor : null;
    const closingBalanceMinor = creditCardStatement ? cardLedgerClosingMinor : directClosingBalanceMinor;
    const derivedOpeningBalanceMinor = Number.isSafeInteger(closingBalanceMinor) && Number.isSafeInteger(summary.totalCreditMinor) && Number.isSafeInteger(summary.totalDebitMinor)
      ? closingBalanceMinor - summary.totalCreditMinor + summary.totalDebitMinor : null;
    const openingBalanceMinor = Number.isSafeInteger(directOpeningBalanceMinor) ? directOpeningBalanceMinor
      : Number.isSafeInteger(derivedOpeningBalanceMinor) ? derivedOpeningBalanceMinor : dailyBalances.get(periodStart) ?? null;
    const openingBalanceRecognition = creditCardStatement ? "credit-card-used-credit"
      : Number.isSafeInteger(directOpeningBalanceMinor) ? "ocr"
      : Number.isSafeInteger(derivedOpeningBalanceMinor) ? "derived-from-bank-controls" : "daily-balance-fallback";
    if (!creditCardStatement) {
      fillSingleUnreadableAmountPerDay(transactions, openingBalanceMinor, dailyBalances);
      reconcileWithDailyBalances(transactions, openingBalanceMinor, dailyBalances, summary.totalCreditMinor, degradedTableOcr);
      reconcileWithDeclaredTurnovers(transactions, summary.totalCreditMinor, summary.totalDebitMinor, openingBalanceMinor, dailyBalances);
    }
    const actualCreditCount = transactions.filter((tx) => tx.included !== false && tx.amountMinor > 0).length;
    const actualDebitCount = transactions.filter((tx) => tx.included !== false && tx.amountMinor < 0).length;
    if (summary.countRecognition === "ocr" && summary.declaredCreditCount !== actualCreditCount && summary.declaredDebitCount === actualDebitCount
      && String(actualCreditCount).endsWith(String(summary.declaredCreditCount))) {
      summary.declaredCreditCount = actualCreditCount; summary.countRecognition = "reconciled-from-transaction-columns";
    }
    let pdfAccountComparable = null; let ibanAccountComparable = null;
    try { pdfAccountComparable = core.normalizeAccount(account.prefix, account.number); } catch (_) { pdfAccountComparable = null; }
    try { ibanAccountComparable = ibanAccount ? core.normalizeAccount(ibanAccount.prefix, ibanAccount.number) : null; } catch (_) { ibanAccountComparable = null; }
    const accountIbanMismatch = !!ibanAccount && (pdfAccountComparable !== ibanAccountComparable || ibanAccount.bankCode !== account.bankCode);
    const key = `${account.prefix}-${account.number}/${account.bankCode}:${periodEnd || "unknown-period"}:${statementNumber || "unknown-number"}`;
    const statement = { id: core.hashText(`kb:${key}`), bank: "Komerční banka", bankProfile: "kb-ocr-coordinates", statementKind: creditCardStatement ? "credit-card" : "bank-account", owner: firstValue(pages, "owner") || "",
      account, accountPrefix: account.prefix, accountNumber: account.number, bankCode: account.bankCode, accountRecognition, accountNumberNeedsReview: !!account.needsReview,
      iban, bic: "KOMBCZPP", currency, periodStart, periodEnd, statementNumber, accountVerifiedByIban: !!ibanAccount && !accountIbanMismatch, accountIbanMismatch,
      openingBalanceMinor, closingBalanceMinor, openingBalanceRecognition,
      totalCreditMinor: summary.totalCreditMinor, totalDebitMinor: summary.totalDebitMinor, declaredCreditCount: summary.declaredCreditCount,
      declaredDebitCount: summary.declaredDebitCount, declaredTransactionCount: summary.declaredCreditCount !== null && summary.declaredDebitCount !== null ? summary.declaredCreditCount + summary.declaredDebitCount : null,
      rawDeclaredCreditCount: summary.rawDeclaredCreditCount ?? null, rawDeclaredDebitCount: summary.rawDeclaredDebitCount ?? null, countRecognition: summary.countRecognition,
      declaredPageCount: pageItems.length, pages: pages.map((page) => ({ pageNumber: page.pageNumber, declaredPage: page.declaredPage, declaredPageCount: page.declaredPageCount })),
      transactions, pageTransactionCounts, firstPageTransactionDiagnostic, dailyBalances: Object.fromEntries(dailyBalances), creditCardSummary: cardSummary,
      creditCardMinimumPayment, minimumPaymentValidation: null, creditLimitValidation: null, expertOverrides: [],
      recognitionStatus: Object.values(missing).some(Boolean) || firstPageTransactionDiagnostic !== "ok" ? "partial" : "complete" };
    refreshCreditCardValidations(statement);
    statement.validation = validateStatement(statement);
    const unrecognizedPages = Object.values(missing).some(Boolean) ? pages.map((page) => page.pageNumber)
      : firstPageTransactionDiagnostic !== "ok" ? [1] : [];
    return { bank: "Komerční banka", profile: "kb-ocr-coordinates", pages, statements: [statement], unrecognizedPages,
      recognitionDiagnostics: { ...missing, firstPageTransactions: firstPageTransactionDiagnostic === "ok" ? 0 : 1 } };
  }

  return { normalizeOcr, buildLines, matchesDocument, parseMetadata, parseTransactions, validateStatement, assessMinimumPayment,
    creditCardRepaymentSummaryFromTransactions, refreshCreditCardValidations, parseExtractedPages };
});
