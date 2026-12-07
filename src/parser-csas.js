(function (root, factory) {
  const core = typeof module === "object" && module.exports ? require("./core.js") : root.ComputantisCore;
  const api = factory(core);
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.ComputantisCsasParser = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (core) {
  "use strict";

  const DATE_RE = /\b(\d{1,2}\.\d{1,2}\.\d{4})\b/;
  const AMOUNT_RE = /^[+-]?\d[\d ]*[.,]\d{2}$/;

  function matchesDocument(pageItems) {
    const text = pageItems.slice(0, 3).flat().map((item) => item?.str || "").join(" ");
    return /Česk[aá]\s+spořitelna/i.test(text) || (/V[YÝ]PIS\s+Z\s+[ÚU]ČTU/i.test(text) && /(?:\/\s*0800\b|GIBACZPX)/i.test(text));
  }

  function buildLines(items, pageNumber) {
    const rows = [];
    const useful = items.filter((item) => item.str && item.str.trim() && item.transform && Number.isFinite(item.transform[5]));
    useful.sort((a, b) => b.transform[5] - a.transform[5] || a.transform[4] - b.transform[4]);
    for (const item of useful) {
      const y = item.transform[5];
      let row = rows.find((candidate) => Math.abs(candidate.y - y) <= 1.8);
      if (!row) { row = { pageNumber, y, segments: [] }; rows.push(row); }
      row.segments.push({ text: item.str.trim(), x: item.transform[4], y, width: item.width || 0, height: item.height || 0 });
    }
    rows.forEach((row) => {
      row.segments.sort((a, b) => a.x - b.x);
      row.text = row.segments.map((segment) => segment.text).join(" ").replace(/\s+/g, " ").trim();
    });
    return rows.sort((a, b) => b.y - a.y);
  }

  function findText(lines, pattern) {
    for (const line of lines) {
      const match = line.text.match(pattern);
      if (match) return match;
    }
    return null;
  }

  function parseSummary(lines, label) {
    const match = findText(lines, new RegExp(`${label}:?\\s*([+-]?[0-9 ]+[.,][0-9]{2})`, "i"));
    return match ? core.parseMoneyToMinor(match[1]) : null;
  }

  function fileNameHints(fileName) {
    const match = String(fileName || "").match(/(?:^|[^0-9])(\d{4})-(\d{2})_(?:(\d{1,6})-)?(\d{1,10})_([A-Z]{3})(?:\.|_|$)/i);
    return match ? { year: match[1], month: match[2], prefix: match[3] || "", accountNumber: match[4], currency: match[5].toUpperCase() } : {};
  }

  function pageMetadata(lines, pageNumber, hints = {}) {
    const all = lines.map((line) => line.text).join("\n");
    const flat = all.replace(/\u00a0/g, " ").replace(/\s+/g, " ");
    const date = "(\\d{1,2}\\.\\s*\\d{1,2}\\.\\s*\\d{4})";
    const period = flat.match(new RegExp(`(?:Obdob[ií](?:\\s+v[yý]pisu)?|V[yý]pis\\s+za\\s+obdob[ií])\\s*:?\\s*${date}\\s*(?:-|–|—|až|do)\\s*${date}`, "i"))
      || (/V[YÝ]PIS\s+Z\s+[ÚU]ČTU/i.test(flat) ? flat.match(new RegExp(`${date}\\s*(?:-|–|—)\\s*${date}`, "i")) : null);
    const account = flat.match(/(?:Č[ií]slo\s+[úu]čtu\s*\/\s*k[oó]d\s+banky|Bankovn[ií]\s+[úu]čet)\s*:?\s*([0-9\s-]{1,20})\s*\/\s*(\d{4})/i);
    const statementNumber = flat.match(/(?:Č[ií]slo\s+v[yý]pisu|V[yý]pis\s*č\.?)\s*:?\s*(\d{1,5})/i);
    const owner = flat.match(/(?:Majitel|N[aá]zev)\s+[úu]čtu\s*:?\s*(.+?)(?=\s+(?:M[eě]na|Č[ií]slo|Obdob[ií]|Pro\s+[úu]hrady)\b|$)/i);
    const currency = flat.match(/M[eě]na\s+[úu]čtu\s*:?\s*([A-Z]{3})/i);
    const iban = all.match(/Číslo účtu \(IBAN\):\s*([A-Z]{2}\d{2}(?:\s*\d+)+)/i);
    const bic = all.match(/K[oó]d\s+banky\s*\(BIC\)\s*:\s*([A-Z0-9]{8,11})/i);
    const pageLabel = flat.match(/Strana(?:\s+č\.?)?\s*:?\s*(\d+)\s*\/\s*(\d+)/i);
    const accountText = account ? account[1].replace(/\s+/g, "") : hints.accountNumber ? `${hints.prefix ? `${hints.prefix}-` : ""}${hints.accountNumber}` : "";
    const bankCode = account ? account[2] : hints.accountNumber ? "0800" : "";
    const anchors = { period: !!period, account: !!accountText, statementNumber: !!statementNumber };
    const parsedAccount = accountText ? core.splitAccount(`${accountText}/${bankCode}`) : null;
    const bankMarker = /Česk[aá]\s+spořitelna|V[YÝ]PIS\s+Z\s+[ÚU]ČTU/i.test(flat);
    const completeHeader = !!(period && statementNumber);
    if (!parsedAccount?.valid || (!completeHeader && !bankMarker)) return { pageNumber, recognized: false, partial: false, lines, anchors };
    return {
      recognized: completeHeader, partial: !completeHeader, bank: "Česká spořitelna", pageNumber, lines,
      periodStart: period ? core.parseCzechDate(period[1]) : null, periodEnd: period ? core.parseCzechDate(period[2]) : null,
      statementNumber: statementNumber ? statementNumber[1].padStart(3, "0") : "",
      account: parsedAccount, owner: owner ? owner[1].trim() : "",
      currency: currency ? currency[1] : hints.currency || "", iban: iban ? iban[1].replace(/\s+/g, "") : "",
      bic: bic ? bic[1].toUpperCase() : "",
      declaredPage: pageLabel ? Number(pageLabel[1]) : null,
      declaredPageCount: pageLabel ? Number(pageLabel[2]) : null,
      openingBalanceMinor: parseSummary(lines, "Počáteční zůstatek"),
      totalCreditMinor: parseSummary(lines, "Celkem přišlo"),
      totalDebitMinor: Math.abs(parseSummary(lines, "Celkem odešlo") || 0),
      closingBalanceMinor: parseSummary(lines, "Konečný zůstatek")
    };
  }

  function columnText(line, minX, maxX) {
    return line.segments.filter((s) => s.x >= minX && s.x < maxX).map((s) => s.text).join(" ").replace(/\s+/g, " ").trim();
  }

  function amountOnLine(line) {
    // AV/KI lines may contain original foreign amount, exchange rate and CZK
    // equivalent. They are metadata of the preceding movement, not movements.
    if (/\b(?:AV|KI):/i.test(line.text)) return null;
    const candidates = line.segments.filter((s) => s.x >= 465 && AMOUNT_RE.test(s.text.replace(/\u00a0/g, " ")));
    if (!candidates.length) return null;
    const raw = candidates[candidates.length - 1].text;
    return { raw, amountMinor: core.parseMoneyToMinor(raw), segment: candidates[candidates.length - 1] };
  }

  function isStopLine(text) {
    return /^(KONEČNÝ ZŮSTATEK|NEPROVEDENÉ POLOŽKY|PLATBY ČEKAJÍCÍ NA ZAÚČTOVÁNÍ|SLUŽBY, KTERÉ|KE DNI |INFORMACE O OBRATOVÉM|ZAREGISTRUJTE|Vážení klienti)/i.test(text);
  }

  function isTableHeader(text) {
    return /Zaúčtováno\s+Položka/i.test(text) || (/Zaúčtováno/i.test(text) && /Částka/i.test(text));
  }

  function extractPostedLines(lines) {
    const output = [];
    let active = false;
    for (const line of lines) {
      if (isTableHeader(line.text)) { active = true; continue; }
      if (active && isStopLine(line.text)) break;
      if (/PŘEHLED POHYBŮ NA ÚČTU/i.test(line.text)) { active = true; continue; }
      if (active && line.y > 52 && line.y < 735 && !/^Provedeno\s+Popis/i.test(line.text)) output.push(line);
    }
    return output;
  }

  function cleanDigits(value, width) {
    const digits = String(value || "").replace(/\D/g, "");
    return digits.length <= width ? digits : "";
  }

  function newTransaction(line, amount, context) {
    const left = columnText(line, 90, 238);
    const middle = columnText(line, 238, 392);
    const symbols = columnText(line, 392, 475);
    const sameDate = columnText(line, 40, 96).match(DATE_RE);
    const accountMatch = middle.match(/^(?:(\d{1,6})-)?(\d{1,10})\/(\d{4})$/);
    const bookingDate = core.parseCzechDate(sameDate ? sameDate[1] : context.date);
    let type = left || context.type || "";
    if (!left && context.type) type = context.type;
    return {
      id: `p${line.pageNumber}-y${Math.round(line.y * 10)}`,
      bookingDate, valueDate: bookingDate, amountMinor: amount.amountMinor,
      type, transactionType: type, transactionDescription: type, accountingDescription: "", counterpartyName: accountMatch ? "" : middle,
      counterAccount: accountMatch ? { prefix: accountMatch[1] || "", number: accountMatch[2], bankCode: accountMatch[3] } : { prefix: "", number: "", bankCode: "" },
      counterpartyIBAN: "", counterpartyBIC: "", currency: context.currency || "",
      bankCode: accountMatch ? accountMatch[3] : "", vs: /^\d{1,10}$/.test(symbols) ? symbols : "",
      ks: "", ss: "", paymentMessage: "", additionalInformation: "", sourcePage: line.pageNumber,
      sourcePdfPage: line.pageNumber, sourceY: line.y, confidence: 0.86, included: amount.amountMinor !== 0,
      isZeroAmountTransaction: amount.amountMinor === 0, reviewed: false, reviewStatus: "pending", editedFields: [], original: null
    };
  }

  function applyDetailLine(tx, line, context) {
    const left = columnText(line, 40, 96);
    const desc = columnText(line, 90, 238);
    const middle = columnText(line, 238, 392);
    const symbol = columnText(line, 392, 475);
    const dateMatch = left.match(DATE_RE);
    const exchangeRate = middle.match(/^(\d+(?:[.,]\d+)?)\s*\/\s*(\d+(?:[.,]\d+)?)$/);
    if (dateMatch && !amountOnLine(line)) tx.valueDate = core.parseCzechDate(dateMatch[1]) || tx.valueDate;
    if (exchangeRate) {
      tx.exchangeRateInfo = { transactionRate: exchangeRate[1], accountRate: exchangeRate[2], raw: middle };
      tx.additionalInformation += `${tx.additionalInformation ? " | " : ""}Kurz měny obratu / účtu: ${middle}`;
    } else if (middle) {
      const account = core.splitAccount(middle);
      if (account.valid && !tx.counterAccount.number) tx.counterAccount = account;
      else if (/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/i.test(middle.replace(/\s/g, ""))) tx.counterpartyIBAN = middle.replace(/\s/g, "").toUpperCase();
      else if (/^[A-Z0-9]{8}(?:[A-Z0-9]{3})?$/i.test(middle)) tx.counterpartyBIC = middle.toUpperCase();
      else if (!tx.counterpartyName) tx.counterpartyName = middle;
      else if (tx.counterpartyName !== middle) tx.additionalInformation += `${tx.additionalInformation ? " | " : ""}${middle}`;
    }
    if (symbol && /^\d{1,10}$/.test(symbol)) {
      if (!tx.ks && symbol.length <= 4) tx.ks = symbol;
      else if (!tx.ss) tx.ss = symbol;
    }
    const detail = desc || (/^(AV|KI):/i.test(line.text) ? line.text : "");
    if (detail) {
      if (/^(AV|KI):/i.test(detail)) {
        tx.paymentMessage += `${tx.paymentMessage ? " | " : ""}${detail}`;
        const reason = detail.replace(/^(AV|KI):\s*/i, "").trim();
        // AV/KI containing words is usually more useful than the generic
        // operation type. Preserve the complete bank message separately.
        if (/[\p{L}]{3}/u.test(reason) && tx.transactionDescription === tx.type) tx.transactionDescription = reason;
      }
      else if (detail !== tx.type) tx.transactionDescription += `${tx.transactionDescription ? " – " : ""}${detail}`;
    }
    if (!context.date && dateMatch) context.date = dateMatch[1];
  }

  function parsePageTransactions(meta) {
    const lines = extractPostedLines(meta.lines);
    const transactions = [];
    const context = { date: "", type: "", currency: meta.currency };
    let current = null;
    for (const line of lines) {
      const dateMatch = columnText(line, 40, 96).match(DATE_RE);
      if (dateMatch) context.date = dateMatch[1];
      const left = columnText(line, 90, 238);
      if (dateMatch && left) context.type = left;
      const amount = amountOnLine(line);
      if (amount) {
        current = newTransaction(line, amount, context);
        transactions.push(current);
      } else if (current) applyDetailLine(current, line, context);
    }
    transactions.forEach((tx) => {
      tx.vs = cleanDigits(tx.vs, 10);
      tx.ks = cleanDigits(tx.ks, 4);
      tx.ss = cleanDigits(tx.ss, 10);
      tx.transactionId = tx.id; tx.counterpartyAccount = tx.counterAccount;
      tx.variableSymbol = tx.vs; tx.constantSymbol = tx.ks; tx.specificSymbol = tx.ss;
      tx.original = core.clone({ ...tx, original: null });
    });
    return transactions;
  }

  function validateStatement(statement) {
    const issues = [];
    if (!statement.account?.number || !statement.account?.bankCode) issues.push({ level: "error", code: "account", message: "Číslo účtu nebylo spolehlivě rozpoznáno." });
    if (!statement.periodStart || !statement.periodEnd) issues.push({ level: "error", code: "period", message: "Období výpisu nebylo spolehlivě rozpoznáno." });
    if (!String(statement.statementNumber || "").trim()) issues.push({ level: "error", code: "statement-number", message: "Číslo výpisu nebylo spolehlivě rozpoznáno." });
    if (!/^[A-Z]{3}$/.test(statement.currency || "")) issues.push({ level: "error", code: "currency", message: "Měna výpisu nebyla spolehlivě rozpoznána. Potvrďte ji ručně." });
    if (!Number.isSafeInteger(statement.openingBalanceMinor)) issues.push({ level: "error", code: "opening-balance", message: "Počáteční zůstatek nebyl spolehlivě rozpoznán." });
    if (!Number.isSafeInteger(statement.closingBalanceMinor)) issues.push({ level: "error", code: "closing-balance", message: "Konečný zůstatek nebyl spolehlivě rozpoznán." });
    const included = statement.transactions.filter((tx) => tx.included !== false);
    const credit = included.filter((tx) => tx.amountMinor > 0).reduce((sum, tx) => sum + tx.amountMinor, 0);
    const debit = included.filter((tx) => tx.amountMinor < 0).reduce((sum, tx) => sum + Math.abs(tx.amountMinor), 0);
    if (statement.totalCreditMinor !== null && credit !== statement.totalCreditMinor) issues.push({ level: "error", code: "credit-mismatch", message: `Součet příjmů ${core.formatMinor(credit)} neodpovídá výpisu ${core.formatMinor(statement.totalCreditMinor)}` });
    if (statement.totalDebitMinor !== null && debit !== statement.totalDebitMinor) issues.push({ level: "error", code: "debit-mismatch", message: `Součet výdajů ${core.formatMinor(debit)} neodpovídá výpisu ${core.formatMinor(statement.totalDebitMinor)}` });
    if (statement.openingBalanceMinor !== null && statement.closingBalanceMinor !== null && statement.openingBalanceMinor + credit - debit !== statement.closingBalanceMinor) issues.push({ level: "error", code: "balance-mismatch", message: "Nesouhlasí počáteční a konečný zůstatek" });
    const present = new Set(statement.pages.map((p) => p.declaredPage).filter(Boolean));
    const missing = [];
    for (let i = 1; i <= statement.declaredPageCount; i += 1) if (!present.has(i)) missing.push(i);
    if (missing.length) issues.push({ level: "warning", code: "missing-pages", message: `V PDF chybí deklarované strany: ${missing.join(", ")}` });
    statement.transactions.forEach((tx, index) => {
      if (!tx.bookingDate) issues.push({ level: "error", code: "date", message: `Položka ${index + 1}: chybí datum` });
      if (tx.bookingDate && statement.periodStart && statement.periodEnd && (tx.bookingDate < statement.periodStart || tx.bookingDate > statement.periodEnd)) issues.push({ level: "warning", code: "date-period", message: `Položka ${index + 1}: datum je mimo období` });
    });
    return { issues, credit, debit, valid: !issues.some((issue) => issue.level === "error") };
  }

  function assembleStatements(pages) {
    const map = new Map();
    for (const page of pages.filter((p) => p.recognized || p.partial)) {
      const key = `${page.account.number}/${page.account.bankCode}:${page.periodEnd || "unknown-period"}:${page.statementNumber || "unknown-number"}`;
      if (!map.has(key)) map.set(key, {
        id: core.hashText(key), bank: page.bank, owner: page.owner, account: page.account, iban: page.iban, bic: page.bic,
        currency: page.currency, statementNumber: page.statementNumber, periodStart: page.periodStart,
        periodEnd: page.periodEnd, openingBalanceMinor: page.openingBalanceMinor,
        closingBalanceMinor: page.closingBalanceMinor, totalCreditMinor: page.totalCreditMinor,
        totalDebitMinor: page.totalDebitMinor, declaredPageCount: page.declaredPageCount || 1,
        pages: [], transactions: [], expertOverrides: [], recognitionStatus: page.partial ? "partial" : "complete"
      });
      const statement = map.get(key);
      statement.pages.push({ pageNumber: page.pageNumber, declaredPage: page.declaredPage, declaredPageCount: page.declaredPageCount });
      statement.declaredPageCount = Math.max(statement.declaredPageCount, page.declaredPageCount || 1);
      for (const field of ["owner", "iban", "bic", "openingBalanceMinor", "closingBalanceMinor", "totalCreditMinor", "totalDebitMinor"]) {
        if ((statement[field] === null || statement[field] === "") && page[field] !== null && page[field] !== "") statement[field] = page[field];
      }
      statement.transactions.push(...parsePageTransactions(page));
    }
    const statements = Array.from(map.values()).sort((a, b) => String(b.periodEnd || "").localeCompare(String(a.periodEnd || "")));
    statements.forEach((statement) => { statement.validation = validateStatement(statement); });
    return statements;
  }

  function parseExtractedPages(pageItems, options = {}) {
    const hints = fileNameHints(options.fileName);
    const pages = pageItems.map((items, index) => pageMetadata(buildLines(items, index + 1), index + 1, hints));
    const statements = assembleStatements(pages);
    const missing = { period: 0, account: 0, statementNumber: 0 };
    pages.filter((page) => !page.recognized).forEach((page) => Object.keys(missing).forEach((key) => { if (!page.anchors?.[key]) missing[key] += 1; }));
    return { bank: "Česká spořitelna", pages, statements, unrecognizedPages: pages.filter((p) => !p.recognized && !p.partial).map((p) => p.pageNumber), recognitionDiagnostics: missing };
  }

  return { buildLines, fileNameHints, matchesDocument, pageMetadata, parsePageTransactions, validateStatement, assembleStatements, parseExtractedPages };
});
