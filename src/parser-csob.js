(function (root, factory) {
  const core = typeof module === "object" && module.exports ? require("./core.js") : root.ComputantisCore;
  const api = factory(core);
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.ComputantisCsobParser = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (core) {
  "use strict";

  const PARTIAL_DATE_RE = /\b(\d{1,2})[.]\s*(\d{1,2})[.]\s*/;
  const FULL_DATE_RE = /\b(\d{1,2})[.]\s*(\d{1,2})[.]\s*(\d{4})\b/;
  const ACCOUNT_RE = /\b((?:\d{1,6}-)?\d{1,10})\/(\d{4})\b/;
  const IBAN_RE = /\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/;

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
  function parseMoney(value) {
    const match = normalize(value).match(/-?\d[\d ]*[.,]\d{2}/);
    return match ? core.parseMoneyToMinor(match[0]) : null;
  }
  function parseFullDate(value) {
    const match = normalize(value).match(FULL_DATE_RE);
    return match ? core.parseCzechDate(`${match[1]}.${match[2]}.${match[3]}`) : null;
  }
  function parsePartialDate(value, periodStart, periodEnd) {
    const match = normalize(value).match(PARTIAL_DATE_RE);
    if (!match) return null;
    const years = [...new Set([String(periodStart || "").slice(0, 4), String(periodEnd || "").slice(0, 4)].filter(Boolean))];
    for (const year of years) {
      const date = core.parseCzechDate(`${match[1]}.${match[2]}.${year}`);
      if (date && (!periodStart || date >= periodStart) && (!periodEnd || date <= periodEnd)) return date;
    }
    return years.length ? core.parseCzechDate(`${match[1]}.${match[2]}.${years[0]}`) : null;
  }

  function matchesDocument(pageItems) {
    const text = (pageItems || []).slice(0, 2).flat().map((item) => item?.str || "").join(" ");
    return /VÝPIS\s+Z\s+ÚČTU/i.test(text) && /Obdob[ií]\s*:/i.test(text) && /Rok\s*\/\s*[cč][.]?\s*v[yý]pisu\s*:/i.test(text)
      && (/Československá\s+obchodní\s+banka|CEKOCZPP/i.test(text)
      || (/\/\s*0300\b/.test(text) && /csob[.]cz/i.test(text)));
  }

  function amountAfterLabel(text, label) {
    const match = text.match(new RegExp(`${label.source}\\s*(-?\\d[\\d ]*[.,]\\d{2})`, "i"));
    return match ? core.parseMoneyToMinor(match[1]) : null;
  }
  function countAfterLabel(text, label) {
    const match = text.match(new RegExp(`${label.source}\\s*(\\d+)`, "i"));
    return match ? Number(match[1]) : null;
  }

  function metadata(lines, pageNumber, pageCount) {
    const text = flatText(lines);
    const period = text.match(/Obdob[ií]\s*:\s*(\d{1,2}[.]\s*\d{1,2}[.]\s*\d{4})\s*-\s*(\d{1,2}[.]\s*\d{1,2}[.]\s*\d{4})/i);
    const accountMatch = text.match(/[ÚU][cč]et\s*:\s*((?:\d{1,6}-)?\d{1,10})\s*\/\s*(\d{4})/i);
    const statementNumber = text.match(/Rok\s*\/\s*[cč][.]?\s*v[yý]pisu\s*:\s*(\d{4})\s*\/\s*(\d{1,3})/i);
    const pageLabel = text.match(/Strana\s*:\s*(\d+)\s*\/\s*(\d+)/i);
    const iban = text.replace(/\s/g, "").match(/CZ\d{22}/i)?.[0]?.toUpperCase() || "";
    const bic = text.match(/BIC\s*:\s*([A-Z0-9]{8,11})/i)?.[1]?.toUpperCase() || "";
    const currency = text.match(/M[eě]na\s*:\s*([A-Z]{3})/i)?.[1]?.toUpperCase() || "";
    const owner = normalize(text.match(/N[aá]zev\s+[uú][cč]tu\s*:\s*(.*?)\s+Strana\s*:/i)?.[1] || "");
    const account = accountMatch ? core.splitAccount(`${accountMatch[1]}/${accountMatch[2]}`) : { prefix: "", number: "", bankCode: "", valid: false };
    return {
      bank: "ČSOB", pageNumber, pageCount, lines, text,
      recognized: !!(account.valid && period && statementNumber), partial: !!(account.valid && (!period || !statementNumber)),
      anchors: { account: account.valid, period: !!period, statementNumber: !!statementNumber },
      account, owner, currency,
      statementNumber: statementNumber ? statementNumber[2].padStart(3, "0") : "",
      periodStart: period ? parseFullDate(period[1]) : null, periodEnd: period ? parseFullDate(period[2]) : null,
      iban, bic, declaredPage: Number(pageLabel?.[1] || pageNumber), declaredPageCount: Number(pageLabel?.[2] || pageCount),
      openingBalanceMinor: amountAfterLabel(text, /Po[cč][aá]te[cč]n[ií]\s+z[uů]statek\s*:/),
      closingBalanceMinor: amountAfterLabel(text, /Kone[cč]n[yý]\s+z[uů]statek\s*:/),
      totalCreditMinor: amountAfterLabel(text, /Celkov[eé]\s+p[rř][ií]jmy\s*:/),
      totalDebitMinor: Math.abs(amountAfterLabel(text, /Celkov[eé]\s+v[yý]daje\s*:/) ?? 0),
      declaredCreditCount: countAfterLabel(text, /Po[cč]et\s+kreditn[ií]ch\s+polo[zž]ek\s*:/),
      declaredDebitCount: countAfterLabel(text, /Po[cč]et\s+debetn[ií]ch\s+polo[zž]ek\s*:/)
    };
  }

  function amountOnLine(line) {
    const candidates = (line.segments || []).filter((part) => part.x >= 440 && part.x < 510 && /^-?\d[\d ]*[.,]\d{2}$/.test(normalize(part.text)));
    if (!candidates.length) return null;
    return parseMoney(candidates[candidates.length - 1].text);
  }
  function isTransactionStart(line, periodStart, periodEnd) {
    return !!(parsePartialDate(columnText(line, 25, 62), periodStart, periodEnd)
      && columnText(line, 58, 225) && /^\d{1,13}$/.test(columnText(line, 385, 440)) && Number.isSafeInteger(amountOnLine(line)));
  }
  function transactionLines(page) {
    const disclaimer = page.lines.find((line) => /Pros[ií]me\s+V[aá]s\s+o\s+v[cč]asn[eé]/i.test(line.text));
    return page.lines.filter((line) => line.y > 50 && line.y < 680 && (!disclaimer || line.y > disclaimer.y)
      && !/^(?:Datum\s+Ozna[cč]en[ií]\s+platby|Valuta\s+Proti[uú][cč]et)/i.test(line.text));
  }
  function cleanDigits(value, width) {
    const digits = String(value || "").replace(/\D/g, "");
    return digits.length <= width ? digits : "";
  }
  function unique(values) {
    const seen = new Set(); const result = [];
    values.map(normalize).filter(Boolean).forEach((value) => { const key = value.toLocaleLowerCase("cs"); if (!seen.has(key)) { seen.add(key); result.push(value); } });
    return result;
  }

  function parseTransaction(block, periodStart, periodEnd, currency) {
    const start = block[0];
    const bookingDate = parsePartialDate(columnText(start, 25, 62), periodStart, periodEnd);
    const type = columnText(start, 58, 225);
    const counterpartyName = columnText(start, 220, 385);
    const gpcId = columnText(start, 385, 440);
    const amountMinor = amountOnLine(start);
    const full = block.slice(1).map((line) => line.text);
    const counterRaw = full.map((value) => value.match(ACCOUNT_RE)?.[0]).find(Boolean) || "";
    const parsedCounter = counterRaw ? core.splitAccount(counterRaw) : { prefix: "", number: "", bankCode: "" };
    const counterpartyIBAN = full.map((value) => value.replace(/\s/g, "").match(IBAN_RE)?.[0]).find(Boolean)?.toUpperCase() || "";
    const counterpartyBIC = full.map((value) => value.match(/BIC\s*:\s*([A-Z0-9]{8,11})/i)?.[1]).find(Boolean)?.toUpperCase() || "";
    const czIbanAccount = counterpartyIBAN.startsWith("CZ") ? core.accountFromCzechIban(counterpartyIBAN) : null;
    const counterAccount = parsedCounter.number ? parsedCounter : czIbanAccount || { prefix: "", number: "", bankCode: "" };
    const symbolLine = block.slice(1).find((line) => ACCOUNT_RE.test(line.text)) || block.slice(1).find((line) => /^\d{1,10}(?:\s+\d{1,4})?(?:\s+\d{1,10})?$/.test(normalize(line.text)));
    let vs = cleanDigits(columnText(symbolLine, 220, 295), 10);
    let ks = cleanDigits(columnText(symbolLine, 295, 327), 4);
    let ss = cleanDigits(columnText(symbolLine, 327, 390), 10);
    const identifier = normalize(full.map((value) => value.match(/Identifikace\s*:\s*(.*)/i)?.[1]).find((value) => value !== undefined) || "");
    const symbolText = identifier.match(/\/VS(\d*)\/SS(\d*)\/KS(\d*)/i);
    if (symbolText) { vs ||= cleanDigits(symbolText[1], 10); ss ||= cleanDigits(symbolText[2], 10); ks ||= cleanDigits(symbolText[3], 4); }
    const messages = []; const additional = [];
    for (const line of block.slice(1)) {
      let value = normalize(line.text);
      if (!value || value === "EU/EHP" || value === counterRaw || value.replace(/\s/g, "") === counterpartyIBAN) continue;
      if (/^BIC\s*:/i.test(value) || /^Č[ií]slo\s+transakce\s*:/i.test(value) || /^Reference\s+p[rř][ií]kazce\s*:/i.test(value)
        || /^Identifikace\s*:/i.test(value) || /^P[uů]vodn[ií]\s+pl[aá]tce\s*:/i.test(value) || /^Dopl[nň]uj[ií]c[ií]\s+[uú]daje\s*:/i.test(value)
        || /^Č[aá]stka\s*:/i.test(value)) { additional.push(value); continue; }
      if (/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(value.replace(/\s/g, ""))) continue;
      const purpose = value.match(/^Ú[cč]el\s+platby\s*:\s*(.*)/i);
      if (purpose) { if (purpose[1]) messages.push(purpose[1]); continue; }
      const place = value.match(/^M[ií]sto\s*:\s*(.*)/i);
      if (place) { if (place[1]) messages.push(place[1]); continue; }
      if (symbolLine === line) continue;
      value = value.replace(ACCOUNT_RE, "").trim();
      if (vs && value.startsWith(vs)) value = value.slice(vs.length).trim();
      if (ks && value === ks || ss && value === ss || /^\d{1,13}$/.test(value)) continue;
      if (value) messages.push(value);
    }
    const paymentMessage = unique(messages).join(" ");
    const additionalInformation = unique(additional).join(" | ");
    const datedDetail = full.map(parseFullDate).find(Boolean);
    const valueDate = datedDetail || bookingDate;
    const originalAmountText = normalize(full.map((value) => value.match(/Č[aá]stka\s*:\s*(.*)/i)?.[1]).find(Boolean) || "");
    const id = `csob-p${start.pageNumber}-${gpcId || Math.round(start.y * 10)}`;
    const tx = {
      id, transactionId: id, gpcId, bookingDate, valueDate, amountMinor, currency,
      type, transactionType: type, transactionCategory: /SEPA|EUR\s+v\s+r[aá]mci/i.test(type) ? "international" : "",
      transactionDescription: paymentMessage || type, accountingDescription: "", paymentMessage,
      additionalInformation, originalAmountText,
      counterpartyName, counterAccount: { prefix: counterAccount.prefix || "", number: counterAccount.number || "", bankCode: counterAccount.bankCode || "" },
      counterpartyAccount: { prefix: counterAccount.prefix || "", number: counterAccount.number || "", bankCode: counterAccount.bankCode || "" },
      counterpartyIBAN, counterpartyBIC, bankCode: counterAccount.bankCode || "",
      vs, ks, ss, variableSymbol: vs, constantSymbol: ks, specificSymbol: ss,
      bankReference: normalize(full.map((value) => value.match(/Č[ií]slo\s+transakce\s*:\s*(.*)/i)?.[1]).find(Boolean) || gpcId),
      sourcePage: start.pageNumber, sourcePdfPage: start.pageNumber, sourceY: start.y,
      confidence: 0.99, included: true, isZeroAmountTransaction: false, reviewed: false, reviewStatus: "pending", editedFields: [], original: null
    };
    tx.original = core.clone({ ...tx, original: null });
    return tx;
  }

  function parseTransactions(pages, periodStart, periodEnd, currency) {
    const lines = pages.flatMap(transactionLines);
    const starts = lines.map((line, index) => isTransactionStart(line, periodStart, periodEnd) ? index : -1).filter((index) => index >= 0);
    return starts.map((startIndex, position) => parseTransaction(lines.slice(startIndex, starts[position + 1] ?? lines.length), periodStart, periodEnd, currency));
  }

  function validateStatement(statement) {
    const issues = [];
    if (!statement.account?.number || statement.account?.bankCode !== "0300") issues.push({ level: "error", code: "account", message: "Číslo účtu ČSOB nebylo spolehlivě rozpoznáno." });
    if (!statement.periodStart || !statement.periodEnd) issues.push({ level: "error", code: "period", message: "Období výpisu nebylo spolehlivě rozpoznáno." });
    if (!statement.statementNumber) issues.push({ level: "error", code: "statement-number", message: "Číslo výpisu nebylo spolehlivě rozpoznáno." });
    if (!/^[A-Z]{3}$/.test(statement.currency || "")) issues.push({ level: "error", code: "currency", message: "Měna výpisu nebyla spolehlivě rozpoznána." });
    const included = (statement.transactions || []).filter((tx) => tx.included !== false);
    const creditRows = included.filter((tx) => tx.amountMinor > 0); const debitRows = included.filter((tx) => tx.amountMinor < 0);
    const credit = creditRows.reduce((sum, tx) => sum + tx.amountMinor, 0); const debit = debitRows.reduce((sum, tx) => sum + Math.abs(tx.amountMinor), 0);
    if (credit !== statement.totalCreditMinor) issues.push({ level: "error", code: "credit-mismatch", message: `Součet příjmů ${core.formatMinor(credit, statement.currency)} neodpovídá výpisu ${core.formatMinor(statement.totalCreditMinor, statement.currency)}` });
    if (debit !== statement.totalDebitMinor) issues.push({ level: "error", code: "debit-mismatch", message: `Součet výdajů ${core.formatMinor(debit, statement.currency)} neodpovídá výpisu ${core.formatMinor(statement.totalDebitMinor, statement.currency)}` });
    if (Number.isSafeInteger(statement.openingBalanceMinor) && Number.isSafeInteger(statement.closingBalanceMinor)
      && statement.openingBalanceMinor + credit - debit !== statement.closingBalanceMinor) issues.push({ level: "error", code: "balance-mismatch", message: "Nesouhlasí počáteční a konečný zůstatek" });
    if (Number.isSafeInteger(statement.declaredCreditCount) && creditRows.length !== statement.declaredCreditCount) issues.push({ level: "error", code: "credit-count", message: `Rozpoznáno ${creditRows.length} z ${statement.declaredCreditCount} kreditních položek.` });
    if (Number.isSafeInteger(statement.declaredDebitCount) && debitRows.length !== statement.declaredDebitCount) issues.push({ level: "error", code: "debit-count", message: `Rozpoznáno ${debitRows.length} z ${statement.declaredDebitCount} debetních položek.` });
    const present = new Set((statement.pages || []).map((page) => page.declaredPage));
    const missing = []; for (let page = 1; page <= statement.declaredPageCount; page += 1) if (!present.has(page)) missing.push(page);
    if (missing.length) issues.push({ level: "error", code: "missing-pages", message: `V PDF chybí deklarované strany: ${missing.join(", ")}` });
    if (statement.accountIbanMismatch) issues.push({ level: "error", code: "account-iban-mismatch", message: "Číslo účtu neodpovídá IBAN." });
    included.forEach((tx, index) => { if (!tx.bookingDate || !Number.isSafeInteger(tx.amountMinor)) issues.push({ level: "error", code: "transaction", message: `Položka ${index + 1} není úplná.` }); });
    return { issues, credit, debit, creditCount: creditRows.length, debitCount: debitRows.length, transactionCount: included.length, valid: !issues.some((issue) => issue.level === "error") };
  }

  function parseExtractedPages(pageItems) {
    const pages = pageItems.map((items, index) => metadata(buildLines(items, index + 1), index + 1, pageItems.length));
    const first = pages.find((page) => page.recognized || page.partial);
    if (!first) return { bank: "ČSOB", profile: "csob-gpc", pages, statements: [], unrecognizedPages: pages.map((page) => page.pageNumber), recognitionDiagnostics: { account: 1, period: 1, statementNumber: 1 } };
    const transactions = parseTransactions(pages, first.periodStart, first.periodEnd, first.currency);
    const ibanAccount = first.iban ? core.accountFromCzechIban(first.iban) : null;
    const accountIbanMismatch = !!ibanAccount && (ibanAccount.number !== first.account.number || ibanAccount.prefix !== first.account.prefix || ibanAccount.bankCode !== first.account.bankCode);
    const key = `${first.account.number}/${first.account.bankCode}:${first.periodEnd}:${first.statementNumber}`;
    const statement = {
      id: core.hashText(key), bank: "ČSOB", owner: first.owner, account: first.account,
      accountPrefix: first.account.prefix, accountNumber: first.account.number, bankCode: first.account.bankCode,
      iban: first.iban, bic: first.bic, accountVerifiedByIban: !!ibanAccount && !accountIbanMismatch, accountIbanMismatch,
      currency: first.currency, statementNumber: first.statementNumber, periodStart: first.periodStart, periodEnd: first.periodEnd,
      openingBalanceMinor: first.openingBalanceMinor, totalCreditMinor: first.totalCreditMinor, totalDebitMinor: first.totalDebitMinor, closingBalanceMinor: first.closingBalanceMinor,
      declaredCreditCount: first.declaredCreditCount, declaredDebitCount: first.declaredDebitCount,
      declaredPageCount: Math.max(...pages.map((page) => page.declaredPageCount || 1)),
      pages: pages.map((page) => ({ pageNumber: page.pageNumber, declaredPage: page.declaredPage, declaredPageCount: page.declaredPageCount })),
      transactions, expertOverrides: [], recognitionStatus: "complete", exportFormat: "gpc", supportsSta: false, gpcProfile: "extended"
    };
    statement.validation = validateStatement(statement);
    statement.recognitionStatus = statement.validation.valid ? "complete" : "partial";
    const missing = { account: pages.filter((page) => !page.anchors.account).length, period: pages.filter((page) => !page.anchors.period).length,
      statementNumber: pages.filter((page) => !page.anchors.statementNumber).length };
    return { bank: statement.bank, profile: "csob-gpc", pages, statements: [statement], unrecognizedPages: [], recognitionDiagnostics: missing };
  }

  return { buildLines, matchesDocument, metadata, parseTransactions, validateStatement, parseExtractedPages };
});
