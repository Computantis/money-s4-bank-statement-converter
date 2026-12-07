(function (root, factory) {
  const core = typeof module === "object" && module.exports ? require("./core.js") : root.ComputantisCore;
  const api = factory(core);
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.ComputantisWorkspace = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (core) {
  "use strict";

  const LOCATIONS = new Set(["current", "archive", "trash"]);

  function identityKey(statement) {
    return [statement.bank, statement.account?.prefix, statement.account?.number, statement.account?.bankCode, statement.currency,
      statement.periodStart, statement.periodEnd, statement.statementNumber].map((value) => String(value || "").trim()).join("|");
  }

  function fingerprint(statement) {
    const transactions = (statement.transactions || []).map((tx) => [tx.bookingDate, tx.valueDate, tx.amountMinor,
      tx.counterAccount?.prefix, tx.counterAccount?.number, tx.counterAccount?.bankCode || tx.bankCode,
      tx.vs, tx.ks, tx.ss, tx.counterpartyName, tx.transactionDescription, tx.paymentMessage,
      tx.additionalInformation, tx.type].join("~"));
    return core.hashText(`${identityKey(statement)}|${statement.openingBalanceMinor}|${statement.closingBalanceMinor}|${transactions.join("||")}`);
  }

  function normalizeStatement(statement, options = {}) {
    const now = options.now || new Date().toISOString();
    const existingAccount = statement.account || {};
    let accountPrefix = String(existingAccount.prefix || statement.accountPrefix || "").replace(/\s+/g, "");
    const accountNumber = String(existingAccount.number || statement.accountNumber || "").replace(/\s+/g, "");
    const bankCode = String(existingAccount.bankCode || statement.bankCode || "").replace(/\s+/g, "");
    if (!/^\d{0,6}$/.test(accountPrefix) || !/^\d{1,10}$/.test(accountNumber) || !/^\d{4}$/.test(bankCode)) statement.accountNumberNeedsReview = true;
    const ibanAccount = core.accountFromCzechIban(statement.iban);
    let ibanConfirmsNumber = false;
    try { ibanConfirmsNumber = !!ibanAccount && core.normalizeAccount("", accountNumber).slice(6) === core.normalizeAccount("", ibanAccount.number).slice(6); } catch (_) { ibanConfirmsNumber = false; }
    if (!accountPrefix && accountNumber && ibanAccount?.prefix && ibanConfirmsNumber && ibanAccount.bankCode === bankCode) {
      accountPrefix = ibanAccount.prefix;
      statement.accountPrefixRecoveredFromIban = true;
    }
    statement.account = { ...existingAccount, prefix: accountPrefix, number: accountNumber, bankCode };
    statement.accountPrefix = accountPrefix; statement.accountNumber = accountNumber; statement.bankCode = bankCode;
    (statement.transactions || []).forEach((tx) => {
      // Version 1 projects used description/message/additionalInfo. Keep their data,
      // but migrate to fields whose accounting purpose is unambiguous.
      tx.transactionDescription ??= tx.description ?? tx.type ?? "";
      tx.accountingDescription ??= "";
      tx.paymentMessage ??= tx.message ?? "";
      tx.additionalInformation ??= tx.additionalInfo ?? "";
      tx.id ||= tx.transactionId || `tx-${core.hashText(JSON.stringify(tx))}`;
      tx.transactionId = tx.id;
      tx.type ??= tx.transactionType ?? "";
      tx.transactionType = tx.type;
      tx.counterAccount ??= tx.counterpartyAccount ?? { prefix: "", number: "", bankCode: tx.bankCode || "" };
      tx.counterpartyAccount = tx.counterAccount;
      tx.counterpartyIBAN ??= "";
      tx.counterpartyBIC ??= "";
      tx.vs ??= tx.variableSymbol ?? ""; tx.variableSymbol = tx.vs;
      tx.ks ??= tx.constantSymbol ?? ""; tx.constantSymbol = tx.ks;
      tx.ss ??= tx.specificSymbol ?? ""; tx.specificSymbol = tx.ss;
      tx.currency ||= statement.currency || "";
      tx.sourcePage ??= tx.sourcePdfPage ?? null; tx.sourcePdfPage = tx.sourcePage;
      tx.isZeroAmountTransaction = tx.amountMinor === 0;
      tx.reviewed ??= tx.reviewStatus === "reviewed";
      tx.reviewStatus = tx.reviewed ? "reviewed" : "pending";
    });
    statement.currency = String(statement.currency || "").toUpperCase();
    statement.iban ||= ""; statement.bic ||= "";
    statement.location = LOCATIONS.has(statement.location) ? statement.location : "current";
    statement.createdAt ||= now;
    statement.updatedAt ||= now;
    statement.fingerprint ||= fingerprint(statement);
    statement.identityKey ||= identityKey(statement);
    statement.previousLocation ||= statement.location === "trash" ? "current" : null;
    if (!/^(gpc|sta)$/.test(statement.exportFormat || "")) {
      statement.exportFormat = statement.exportFormats?.sta && !statement.exportFormats?.gpc ? "sta" : "gpc";
    }
    statement.exportFormats = { gpc: statement.exportFormat === "gpc", sta: statement.exportFormat === "sta" };
    if (!statement.id || options.forceNewId) statement.id = `stmt-${statement.fingerprint}-${Date.now().toString(36)}-${Math.random().toString(16).slice(2, 8)}`;
    return statement;
  }

  function counts(statements) {
    return statements.reduce((result, item) => { result[item.location] = (result[item.location] || 0) + 1; return result; }, { current: 0, archive: 0, trash: 0 });
  }

  function filterStatements(statements, { location = "current", query = "", year = "" } = {}) {
    const needle = query.trim().toLocaleLowerCase("cs");
    return statements.filter((statement) => {
      if (statement.location !== location) return false;
      if (year && !String(statement.periodEnd || "").startsWith(`${year}-`)) return false;
      if (!needle) return true;
      return [statement.owner, statement.bank, statement.account?.number, statement.account?.bankCode,
        statement.periodStart, statement.periodEnd, statement.statementNumber, statement.currency]
        .join(" ").toLocaleLowerCase("cs").includes(needle);
    }).sort((a, b) => String(b.periodEnd).localeCompare(String(a.periodEnd)) || String(b.statementNumber).localeCompare(String(a.statementNumber)));
  }

  function paginate(items, page = 1, pageSize = 20) {
    const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
    const safePage = Math.min(Math.max(1, page), pageCount);
    return { items: items.slice((safePage - 1) * pageSize, safePage * pageSize), page: safePage, pageCount, total: items.length };
  }

  function move(statement, location, now = new Date().toISOString()) {
    if (!LOCATIONS.has(location)) throw new Error("Neplatné umístění výpisu");
    if (location === "trash") {
      statement.previousLocation = statement.location === "trash" ? statement.previousLocation || "current" : statement.location;
      statement.deletedAt = now;
    } else {
      statement.deletedAt = null;
      if (location === "archive") statement.archivedAt = now;
      if (location === "current") statement.archivedAt = null;
    }
    statement.location = location; statement.updatedAt = now;
    return statement;
  }

  function restoreFromTrash(statement, now = new Date().toISOString()) {
    return move(statement, statement.previousLocation === "archive" ? "archive" : "current", now);
  }

  function archivePath(statement) {
    return [statement.owner || "Bez firmy", statement.bank || "Neznámá banka",
      `${statement.account?.number || "bez účtu"}-${statement.account?.bankCode || "----"}`,
      String(statement.periodEnd || "").slice(0, 4) || "bez roku", String(statement.periodEnd || "").slice(5, 7) || "--"];
  }

  return { LOCATIONS, identityKey, fingerprint, normalizeStatement, counts, filterStatements, paginate, move, restoreFromTrash, archivePath };
});
