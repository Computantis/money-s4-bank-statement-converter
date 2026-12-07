(function (root, factory) {
  const core = typeof module === "object" && module.exports ? require("./core.js") : root.ComputantisCore;
  const api = factory(core);
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.ComputantisRbParser = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (core) {
  "use strict";

  const DATE_RE = /\b(\d{1,2})[.]\s*(\d{1,2})[.]\s*(\d{4})\b/;
  const AMOUNT_RE = /^-?\d[\d ]*[.,]\d{2}(?:\s+[A-Z]{3})?$/;

  function normalize(value) {
    return String(value || "").replace(/\u00a0/g, " ").replace(/[‐‑‒–—−]/g, "-").replace(/\s+/g, " ").trim();
  }

  function buildLines(items, pageNumber) {
    const rows = [];
    const useful = (items || []).filter((item) => item.str?.trim() && item.transform && Number.isFinite(item.transform[5]));
    useful.sort((a, b) => b.transform[5] - a.transform[5] || a.transform[4] - b.transform[4]);
    for (const item of useful) {
      const y = Number(item.transform[5]);
      let row = rows.find((candidate) => Math.abs(candidate.y - y) <= 1.8);
      if (!row) { row = { pageNumber, y, segments: [] }; rows.push(row); }
      row.segments.push({ text: normalize(item.str), x: Number(item.transform[4]), y, width: Number(item.width || 0) });
    }
    rows.forEach((row) => {
      row.segments.sort((a, b) => a.x - b.x);
      row.text = normalize(row.segments.map((part) => part.text).join(" "));
    });
    return rows.sort((a, b) => b.y - a.y);
  }

  function flatText(lines) { return normalize(lines.map((line) => line.text).join(" ")); }
  function columnText(line, minX, maxX) {
    return normalize((line?.segments || []).filter((part) => part.x >= minX && part.x < maxX).map((part) => part.text).join(" "));
  }
  function parseDate(value) {
    const match = normalize(value).match(DATE_RE);
    return match ? core.parseCzechDate(`${match[1]}.${match[2]}.${match[3]}`) : null;
  }
  function parseMoney(value) {
    const match = normalize(value).match(/-?\d[\d ]*[.,]\d{2}/);
    return match ? core.parseMoneyToMinor(match[0]) : null;
  }

  function matchesDocument(pageItems) {
    const text = (pageItems || []).slice(0, 3).flat().map((item) => item?.str || "").join(" ");
    return /Raiffeisen\s*Bank|Raiffeisenbank|RZBCCZPP/i.test(text)
      || (/V[yý]pis\s+z\s+b[eě][zž]n[eé]ho\s+[uú][cč]tu/i.test(text) && /\/\s*5500\b/.test(text));
  }

  function amountAfterLabel(lines, label) {
    const line = lines.find((candidate) => label.test(candidate.text));
    if (!line) return null;
    const value = line.segments.filter((part) => part.x > 150).map((part) => part.text).join(" ");
    return parseMoney(value);
  }

  function metadata(lines, pageNumber, pageCount) {
    const text = flatText(lines);
    const title = text.match(/V[yý]pis\s+z\s+b[eě][zž]n[eé]ho\s+[uú][cč]tu\s+[cč][.]?\s*(\d{1,10})\s+([A-Z]{3})/i);
    const accountMatch = text.match(/[CČ][ií]slo\s+[uú][cč]tu\s*:\s*((?:\d\s*){1,10})\/\s*((?:\d\s*){4})\s+([A-Z]{3})/i);
    const period = text.match(/za\s+obdob[ií]\s*:\s*(\d{1,2}[.]\s*\d{1,2}[.]\s*\d{4})\s*-\s*(\d{1,2}[.]\s*\d{1,2}[.]\s*\d{4})/i);
    const statementNumber = text.match(/Po[rř]adov[eé]\s+[cč][.]?\s+v[yý]pisu\s*:\s*(\d{1,5})/i);
    const ibanMatch = text.replace(/\s/g, "").match(/CZ\d{22}/i);
    const bicMatch = text.match(/BIC\s*:\s*([A-Z0-9]{8,11})/i);
    const pageLabel = text.match(/Strana\s+(\d+)\s*\/\s*(\d+)/i);
    const accountNumber = normalize(accountMatch?.[1] || title?.[1] || "").replace(/\s/g, "");
    const bankCode = normalize(accountMatch?.[2] || (title ? "5500" : "")).replace(/\s/g, "");
    const account = core.splitAccount(`${accountNumber}/${bankCode}`);
    const ownerLine = lines.find((line) => line.y > 620 && line.segments.some((part) => part.x > 300)
      && /\b(?:s[.]?r[.]?o[.]?|a[.]?s[.]?)\b/i.test(line.text));
    const owner = ownerLine ? normalize(ownerLine.segments.filter((part) => part.x > 300).map((part) => part.text).join(" ")) : "";
    return {
      bank: "Raiffeisenbank Česká republika", pageNumber, pageCount, lines, text,
      recognized: !!(account.valid && period && statementNumber), partial: !!(account.valid && (!period || !statementNumber)),
      anchors: { account: account.valid, period: !!period, statementNumber: !!statementNumber },
      account: account.valid ? account : { prefix: "", number: accountNumber, bankCode },
      owner, currency: String(accountMatch?.[3] || title?.[2] || "").toUpperCase(),
      statementNumber: statementNumber ? statementNumber[1].padStart(3, "0") : "",
      periodStart: period ? parseDate(period[1]) : null, periodEnd: period ? parseDate(period[2]) : null,
      iban: ibanMatch ? ibanMatch[0].toUpperCase() : "", bic: bicMatch ? bicMatch[1].toUpperCase() : "",
      declaredPage: Number(pageLabel?.[1] || pageNumber), declaredPageCount: Number(pageLabel?.[2] || pageCount),
      openingBalanceMinor: amountAfterLabel(lines, /Po[cč][aá]te[cč]n[ií]\s+z[uů]statek/i),
      totalCreditMinor: amountAfterLabel(lines, /P[rř][ií]jmy\s+celkem/i),
      totalDebitMinor: amountAfterLabel(lines, /V[yý]daje\s+celkem/i),
      closingBalanceMinor: amountAfterLabel(lines, /Kone[cč]n[yý]\s+z[uů]statek/i)
    };
  }

  function amountOnLine(line) {
    const candidates = line.segments.filter((part) => part.x >= 480 && AMOUNT_RE.test(normalize(part.text)));
    if (!candidates.length) return null;
    const raw = candidates[candidates.length - 1].text;
    return { raw, amountMinor: parseMoney(raw) };
  }

  function transactionStart(line) {
    return !!(parseDate(columnText(line, 30, 90)) && columnText(line, 90, 200)
      && columnText(line, 200, 355) && amountOnLine(line));
  }

  function cleanSymbol(value, width) {
    const digits = String(value || "").replace(/\D/g, "");
    return digits.length <= width ? digits : "";
  }

  function parseTransaction(block, currency) {
    const start = block[0]; const amount = amountOnLine(start);
    const bookingDate = parseDate(columnText(start, 30, 90));
    const valueDate = block.slice(1).map((line) => parseDate(columnText(line, 30, 90))).find(Boolean) || bookingDate;
    const category = columnText(start, 90, 200);
    const type = columnText(start, 200, 355);
    const code = block.slice(1).map((line) => columnText(line, 30, 90)).find((value) => /^\d{6,13}$/.test(value)) || "";
    const counterRaw = block.slice(1).map((line) => columnText(line, 90, 200)).find((value) => /^(?:\d{1,6}-)?\d{1,10}\/\d{4}$/.test(value)) || "";
    const counterAccount = counterRaw ? core.splitAccount(counterRaw) : { prefix: "", number: "", bankCode: "", valid: true };
    const names = block.slice(1).map((line) => columnText(line, 90, 200)).filter((value) => value && value !== category && value !== counterRaw);
    const counterpartyName = [...new Set(names)].join(" ");
    const detailValues = block.slice(1).map((line) => columnText(line, 200, 355)).filter(Boolean);
    let vs = ""; let ks = ""; let ss = ""; const messages = []; const additional = [];
    for (const value of detailValues) {
      const symbol = value.match(/^(VS|KS|SS)\s*:\s*(\d+)/i);
      if (symbol) {
        if (symbol[1].toUpperCase() === "VS") vs = cleanSymbol(symbol[2], 10);
        if (symbol[1].toUpperCase() === "KS") ks = cleanSymbol(symbol[2], 4);
        if (symbol[1].toUpperCase() === "SS") ss = cleanSymbol(symbol[2], 10);
      } else if (/^PK\s*:/i.test(value)) additional.push(value);
      else messages.push(value);
    }
    const symbolAt = (line) => cleanSymbol(columnText(line, 355, 435), 10);
    if (!vs) vs = symbolAt(start);
    if (!ks) ks = block.slice(1).map(symbolAt).find((value) => value && value.length <= 4) || "";
    const paymentMessage = [...new Set(messages)].join(" | ");
    const transactionDescription = paymentMessage || type;
    const id = `rb-p${start.pageNumber}-${code || Math.round(start.y * 10)}`;
    const tx = {
      id, transactionId: id, gpcId: code || undefined, bookingDate, valueDate, amountMinor: amount.amountMinor,
      type, transactionType: type, transactionCategory: category, transactionDescription, accountingDescription: "",
      counterpartyName, counterAccount: { prefix: counterAccount.prefix || "", number: counterAccount.number || "", bankCode: counterAccount.bankCode || "" },
      counterpartyAccount: { prefix: counterAccount.prefix || "", number: counterAccount.number || "", bankCode: counterAccount.bankCode || "" },
      counterpartyIBAN: "", counterpartyBIC: "", bankCode: counterAccount.bankCode || "", currency,
      vs, ks, ss, variableSymbol: vs, constantSymbol: ks, specificSymbol: ss,
      paymentMessage, additionalInformation: additional.join(" | "), sourcePage: start.pageNumber, sourcePdfPage: start.pageNumber,
      sourceY: start.y, confidence: 0.98, included: true, isZeroAmountTransaction: false, reviewed: false,
      reviewStatus: "pending", editedFields: [], original: null
    };
    tx.original = core.clone({ ...tx, original: null });
    return tx;
  }

  function parseTransactions(page) {
    const starts = page.lines.map((line, index) => transactionStart(line) ? index : -1).filter((index) => index >= 0);
    return starts.map((startIndex, position) => {
      const endIndex = starts[position + 1] ?? page.lines.length;
      const block = page.lines.slice(startIndex, endIndex).filter((line) => line.y > 52);
      return parseTransaction(block, page.currency);
    });
  }

  function validateStatement(statement) {
    const issues = [];
    if (!statement.account?.number || !/^\d{4}$/.test(statement.account?.bankCode || "")) issues.push({ level: "error", code: "account", message: "Číslo účtu nebylo spolehlivě rozpoznáno." });
    if (!statement.periodStart || !statement.periodEnd) issues.push({ level: "error", code: "period", message: "Období výpisu nebylo spolehlivě rozpoznáno." });
    if (!statement.statementNumber) issues.push({ level: "error", code: "statement-number", message: "Číslo výpisu nebylo spolehlivě rozpoznáno." });
    if (!/^[A-Z]{3}$/.test(statement.currency || "")) issues.push({ level: "error", code: "currency", message: "Měna výpisu nebyla spolehlivě rozpoznána." });
    const included = (statement.transactions || []).filter((tx) => tx.included !== false);
    const credit = included.filter((tx) => tx.amountMinor > 0).reduce((sum, tx) => sum + tx.amountMinor, 0);
    const debit = included.filter((tx) => tx.amountMinor < 0).reduce((sum, tx) => sum + Math.abs(tx.amountMinor), 0);
    if (credit !== statement.totalCreditMinor) issues.push({ level: "error", code: "credit-mismatch", message: `Součet příjmů ${core.formatMinor(credit)} neodpovídá výpisu ${core.formatMinor(statement.totalCreditMinor)}` });
    if (debit !== statement.totalDebitMinor) issues.push({ level: "error", code: "debit-mismatch", message: `Součet výdajů ${core.formatMinor(debit)} neodpovídá výpisu ${core.formatMinor(statement.totalDebitMinor)}` });
    if (Number.isSafeInteger(statement.openingBalanceMinor) && Number.isSafeInteger(statement.closingBalanceMinor)
      && statement.openingBalanceMinor + credit - debit !== statement.closingBalanceMinor) issues.push({ level: "error", code: "balance-mismatch", message: "Nesouhlasí počáteční a konečný zůstatek" });
    const present = new Set((statement.pages || []).map((page) => page.declaredPage));
    const missing = [];
    for (let page = 1; page <= statement.declaredPageCount; page += 1) if (!present.has(page)) missing.push(page);
    if (missing.length) issues.push({ level: "error", code: "missing-pages", message: `V PDF chybí deklarované strany: ${missing.join(", ")}` });
    if (statement.accountIbanMismatch) issues.push({ level: "error", code: "account-iban-mismatch", message: "Číslo účtu neodpovídá IBAN." });
    statement.transactions.forEach((tx, index) => {
      if (!tx.bookingDate) issues.push({ level: "error", code: "date", message: `Položka ${index + 1}: chybí datum` });
    });
    return { issues, credit, debit, creditCount: included.filter((tx) => tx.amountMinor > 0).length,
      debitCount: included.filter((tx) => tx.amountMinor < 0).length, transactionCount: included.length,
      valid: !issues.some((issue) => issue.level === "error") };
  }

  function parseExtractedPages(pageItems) {
    const pages = pageItems.map((items, index) => metadata(buildLines(items, index + 1), index + 1, pageItems.length));
    const first = pages.find((page) => page.recognized || page.partial);
    if (!first) return { bank: "Raiffeisenbank Česká republika", pages, statements: [], unrecognizedPages: pages.map((page) => page.pageNumber), recognitionDiagnostics: { account: 1, period: 1, statementNumber: 1 } };
    const transactions = pages.flatMap(parseTransactions);
    const ibanAccount = first.iban ? core.accountFromCzechIban(first.iban) : null;
    const accountIbanMismatch = !!ibanAccount && (ibanAccount.number !== first.account.number || ibanAccount.prefix !== first.account.prefix || ibanAccount.bankCode !== first.account.bankCode);
    const key = `${first.account.number}/${first.account.bankCode}:${first.periodEnd}:${first.statementNumber}`;
    const statement = {
      id: core.hashText(key), bank: first.bank, owner: pages.find((page) => page.owner)?.owner || "", account: first.account,
      accountPrefix: first.account.prefix, accountNumber: first.account.number, bankCode: first.account.bankCode,
      iban: pages.find((page) => page.iban)?.iban || "", bic: pages.find((page) => page.bic)?.bic || "",
      accountVerifiedByIban: !!ibanAccount && !accountIbanMismatch, accountIbanMismatch,
      currency: first.currency, statementNumber: first.statementNumber, periodStart: first.periodStart, periodEnd: first.periodEnd,
      openingBalanceMinor: pages.find((page) => Number.isSafeInteger(page.openingBalanceMinor))?.openingBalanceMinor ?? null,
      totalCreditMinor: pages.find((page) => Number.isSafeInteger(page.totalCreditMinor))?.totalCreditMinor ?? null,
      totalDebitMinor: Math.abs(pages.find((page) => Number.isSafeInteger(page.totalDebitMinor))?.totalDebitMinor ?? 0),
      closingBalanceMinor: pages.find((page) => Number.isSafeInteger(page.closingBalanceMinor))?.closingBalanceMinor ?? null,
      declaredPageCount: Math.max(...pages.map((page) => page.declaredPageCount || 1)),
      pages: pages.map((page) => ({ pageNumber: page.pageNumber, declaredPage: page.declaredPage, declaredPageCount: page.declaredPageCount })),
      transactions, expertOverrides: [], recognitionStatus: "complete", exportFormat: "gpc", supportsSta: true
    };
    statement.validation = validateStatement(statement);
    statement.recognitionStatus = statement.validation.valid ? "complete" : "partial";
    const missing = { account: pages.filter((page) => !page.anchors.account).length, period: pages.filter((page) => !page.anchors.period).length,
      statementNumber: pages.filter((page) => !page.anchors.statementNumber).length };
    return { bank: statement.bank, profile: "raiffeisenbank-cz-gpc", pages, statements: [statement], unrecognizedPages: pages.filter((page) => !page.recognized && !page.partial).map((page) => page.pageNumber), recognitionDiagnostics: missing };
  }

  return { buildLines, matchesDocument, metadata, parseTransactions, validateStatement, parseExtractedPages };
});
