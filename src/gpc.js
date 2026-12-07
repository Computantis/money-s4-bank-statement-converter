(function (root, factory) {
  const core = typeof module === "object" && module.exports ? require("./core.js") : root.ComputantisCore;
  const api = factory(core);
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.ComputantisGpc = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (core) {
  "use strict";

  function digits(value, width, label) {
    const text = String(value ?? "").replace(/\s/g, "");
    if (!/^\d*$/.test(text)) throw new Error(`${label}: povoleny jsou pouze číslice`);
    if (text.length > width) throw new Error(`${label}: maximální délka je ${width}`);
    return text.padStart(width, "0");
  }

  function fixedText(value, width, profile, warnings, label) {
    const source = String(value ?? "").replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim();
    const text = profile.ascii ? core.transliterate(source) : source;
    const encoded = core.encodeCp1250(text);
    if (encoded.unsupported.length) warnings.push(`${label}: nepodporované znaky byly nahrazeny`);
    const decoded = core.decodeCp1250(encoded.bytes);
    if (encoded.bytes.length > width) warnings.push(`${label}: text byl zkrácen na ${width} znaků`);
    return decoded.slice(0, width).padEnd(width, " ");
  }

  function accountField(account, profile) {
    const parsed = typeof account === "string" ? core.splitAccount(account) : account;
    if (!parsed || !parsed.number) return "0".repeat(16);
    return profile.accountFormat === "internal"
      ? core.accountToInternal(parsed.prefix, parsed.number)
      : core.normalizeAccount(parsed.prefix, parsed.number);
  }

  function signedMagnitude(value, width) {
    return digits(Math.abs(Number(value || 0)), width, "Částka");
  }

  function makeProfile(overrides = {}) {
    return {
      id: "csas-money-reference",
      name: "Česká spořitelna – Money (vnitřní ABO)",
      accountFormat: "internal",
      ascii: true,
      turnoverMarkers: "signed",
      includeExtendedText: false,
      extendedVariant: "076-078-079",
      bankVariant: "csas",
      channelCode: "PB",
      currencyCode: null,
      ...overrides
    };
  }

  function validateStatementForExport(statement) {
    const errors = [];
    if (!statement.account?.number) errors.push("Chybí číslo účtu");
    if (!statement.periodStart || !statement.periodEnd) errors.push("Chybí období výpisu");
    if (!statement.statementNumber) errors.push("Chybí číslo výpisu");
    if (!core.gpcCurrencyCode(statement.currency)) errors.push(`Měna ${statement.currency || "(neuvedena)"} nemá podporovaný číselný kód GPC`);
    const included = statement.transactions.filter((tx) => tx.included !== false);
    const credit = included.filter((tx) => tx.amountMinor > 0).reduce((sum, tx) => sum + tx.amountMinor, 0);
    const debit = included.filter((tx) => tx.amountMinor < 0).reduce((sum, tx) => sum + Math.abs(tx.amountMinor), 0);
    if (credit !== Math.abs(statement.totalCreditMinor || 0)) errors.push("Součet příjmů neodpovídá hlavičce");
    if (debit !== Math.abs(statement.totalDebitMinor || 0)) errors.push("Součet výdajů neodpovídá hlavičce");
    if ((statement.openingBalanceMinor || 0) + credit - debit !== (statement.closingBalanceMinor || 0)) errors.push("Nesouhlasí počáteční a konečný zůstatek");
    return { errors, credit, debit, included };
  }

  function uniqueText(values) {
    const output = [];
    values.map(core.cleanDescription).filter(Boolean).forEach((text) => {
      const key = text.toLocaleLowerCase("cs");
      if (!output.some((item) => item.key === key || item.key.includes(key) || key.includes(item.key))) output.push({ key, text });
    });
    return output.map((item) => item.text).join(" | ");
  }

  function transactionCategory(tx) {
    if (tx.counterpartyIBAN || tx.counterpartyBIC || /\b(SEPA|SWIFT|ZAHRANIČ)/i.test(`${tx.type || ""} ${tx.transactionDescription || ""}`)) return "international";
    if (tx.counterAccount?.number || tx.vs || tx.ks || tx.ss) return "domestic";
    return "other";
  }

  function extendedRecords(tx, index, profile, warnings) {
    if (!profile.includeExtendedText) return [];
    const purpose = uniqueText([tx.accountingDescription, tx.transactionDescription, tx.paymentMessage, tx.additionalInformation, tx.type]);
    if (profile.bankVariant === "kb-km") {
      if (!purpose) return [];
      const encoded = core.encodeCp1250(profile.ascii ? core.transliterate(purpose) : purpose);
      if (encoded.unsupported.length) warnings.push(`Transakce ${index + 1}: nepodporované znaky byly nahrazeny`);
      if (encoded.bytes.length > 140) warnings.push(`Transakce ${index + 1}: text GPC byl zkrácen na 140 znaků`);
      const safe = core.decodeCp1250(encoded.bytes).slice(0, 140);
      const records = ["078" + safe.slice(0, 70).padEnd(70, " ")];
      if (safe.length > 70) records.push("079" + safe.slice(70, 140).padEnd(70, " "));
      return records;
    }
    const reference = tx.bankReference || tx.gpcId || String(index + 1);
    const detail = uniqueText([tx.counterpartyName, purpose]);
    const records = [
      "076" + fixedText(reference, 26, profile, warnings, `Transakce ${index + 1} – reference`) + "000000" + fixedText(detail, 92, profile, warnings, `Transakce ${index + 1} – doplňující údaj`) + " "
    ];
    const category = transactionCategory(tx);
    if (category === "international") {
      const original = tx.originalAmountText || "";
      const rate = tx.exchangeRateInfo?.raw || "";
      const amountInfo = uniqueText([original, tx.currency ? `${core.formatMinor(tx.amountMinor, tx.currency).replace(/^\+/, "")}` : "", rate ? `KURS ${rate}` : ""]);
      records.push("078" + fixedText(amountInfo, 35, profile, warnings, `Transakce ${index + 1} – částka/měna`) + fixedText(tx.counterpartyIBAN, 35, profile, warnings, `Transakce ${index + 1} – IBAN`) + fixedText(tx.counterpartyBIC, 54, profile, warnings, `Transakce ${index + 1} – BIC`) + " ");
      const message = uniqueText([tx.accountingDescription, tx.transactionDescription, tx.paymentMessage, tx.additionalInformation]);
      records.push("079" + fixedText(message.slice(0, 35), 35, profile, warnings, `Transakce ${index + 1} – zpráva 1`) + fixedText(message.slice(35, 70) || tx.counterpartyName, 35, profile, warnings, `Transakce ${index + 1} – zpráva 2`) + fixedText(message.slice(70, 105), 35, profile, warnings, `Transakce ${index + 1} – zpráva 3`) + " ".repeat(20));
    } else if (purpose) {
      const parts = [purpose.slice(0, 35), purpose.slice(35, 70), purpose.slice(70, 105), purpose.slice(105, 140)];
      records.push("078" + fixedText(parts[0], 35, profile, warnings, `Transakce ${index + 1} – zpráva 1`) + fixedText(parts[1], 35, profile, warnings, `Transakce ${index + 1} – zpráva 2`) + " ".repeat(54) + " ");
      if (parts[2] || parts[3]) records.push("079" + fixedText(parts[2], 35, profile, warnings, `Transakce ${index + 1} – zpráva 3`) + fixedText(parts[3], 35, profile, warnings, `Transakce ${index + 1} – zpráva 4`) + " ".repeat(55));
      if (purpose.length > 140) warnings.push(`Transakce ${index + 1}: text GPC byl zkrácen na 140 znaků`);
    }
    return records;
  }

  function generateStatement(statement, profileOverrides = {}) {
    const profile = makeProfile(profileOverrides);
    const warnings = [];
    const check = validateStatementForExport(statement);
    if (check.errors.length) throw new Error(check.errors.join("; "));
    const currencyCode = core.gpcCurrencyCode(statement.currency) || (profile.currencyCode ? `0${String(profile.currencyCode).replace(/^0/, "").padStart(4, "0")}` : null);
    const ownAccount = accountField(statement.account, profile);
    const zeroTurnoverMarkers = profile.bankVariant === "kb-km" || profile.bankVariant === "csob";
    const debitMarker = zeroTurnoverMarkers ? "0" : profile.turnoverMarkers === "signed" ? "-" : "0";
    const creditMarker = zeroTurnoverMarkers ? "0" : profile.turnoverMarkers === "signed" ? "+" : "0";
    const headerTail = profile.bankVariant === "kb-km"
      ? `${String(statement.iban || "").replace(/\s/g, "").slice(0, 8).padEnd(8, " ")}${String(profile.channelCode || "PB").slice(0, 2).padEnd(2, " ")}${" ".repeat(4)}`
      : " ".repeat(14);
    const header = [
      "074",
      ownAccount,
      fixedText(statement.owner, 20, profile, warnings, "Majitel účtu"),
      core.isoToGpcDate(statement.periodStart),
      signedMagnitude(statement.openingBalanceMinor, 14), statement.openingBalanceMinor < 0 ? "-" : "+",
      signedMagnitude(statement.closingBalanceMinor, 14), statement.closingBalanceMinor < 0 ? "-" : "+",
      digits(check.debit, 14, "Debetní obrat"), debitMarker,
      digits(check.credit, 14, "Kreditní obrat"), creditMarker,
      digits(statement.statementNumber, 3, "Číslo výpisu"),
      core.isoToGpcDate(statement.periodEnd),
      headerTail
    ].join("");
    const records = [header];
    check.included.forEach((tx, index) => {
      const direction = tx.amountMinor < 0 ? "1" : "2";
      // ABO 075 positions 98-117 are "Doplňující údaj". Money ERP imports
      // this as payer/counterparty data, not as the accounting description.
      // Never substitute Popis here: that reproduced the source GPC's bug.
      const name = tx.counterpartyName || "";
      const kbDataKind = `${statement.currency === "CZK" ? "1" : "2"}0${/inkaso|collection/i.test(`${tx.type || ""} ${tx.transactionDescription || ""}`) ? "02" : "01"}`;
      const currencyOrKind = profile.bankVariant === "kb-km" ? `0${kbDataKind}` : currencyCode;
      const valueDate = tx.valueDate || tx.bookingDate;
      const valueDateField = profile.bankVariant === "kb-km" && valueDate === statement.periodEnd ? "000000" : core.isoToGpcDate(valueDate);
      const record = [
        "075", ownAccount,
        accountField(tx.counterAccount, profile),
        digits(tx.gpcId || index + 1, 13, "ID transakce"),
        digits(Math.abs(tx.amountMinor), 12, "Částka transakce"), direction,
        digits(tx.vs, 10, "Variabilní symbol"), "00",
        digits(tx.counterAccount?.bankCode || tx.bankCode, 4, "Kód banky"),
        digits(tx.ks, 4, "Konstantní symbol"),
        digits(tx.ss, 10, "Specifický symbol"),
        valueDateField,
        fixedText(name, 20, profile, warnings, `Transakce ${index + 1}`),
        currencyOrKind,
        core.isoToGpcDate(tx.bookingDate)
      ].join("");
      records.push(record);
      records.push(...extendedRecords(tx, index, profile, warnings));
    });
    records.forEach((record, index) => {
      const length = core.encodeCp1250(record).bytes.length;
      const type = record.slice(0, 3);
      const expected = profile.bankVariant === "kb-km" && (type === "078" || type === "079") ? 73 : 128;
      if (length !== expected) throw new Error(`Záznam ${index + 1} má ${length} bajtů místo ${expected}`);
    });
    const text = records.join("\r\n") + "\r\n";
    return { bytes: core.encodeCp1250(text, { fatal: true }).bytes, text, records, warnings, profile };
  }

  function parseGpc(input, profileOverrides = {}) {
    const profile = makeProfile(profileOverrides);
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    const text = core.decodeCp1250(bytes);
    const lines = text.split(/\r\n|\n|\r/).filter((line) => line.length);
    const statements = [];
    const errors = [];
    let current = null;
    let lastTx = null;
    lines.forEach((line, index) => {
      const type = line.slice(0, 3);
      const expectedLength = profile.bankVariant === "kb-km" && (type === "078" || type === "079") ? 73 : 128;
      if (core.encodeCp1250(line).bytes.length !== expectedLength) errors.push(`Řádek ${index + 1}: délka není ${expectedLength} bajtů`);
      if (type === "074") {
        const accountRaw = line.slice(3, 19);
        const account = profile.accountFormat === "internal" ? core.accountFromInternal(accountRaw) : { prefix: accountRaw.slice(0, 6).replace(/^0+/, ""), number: accountRaw.slice(6).replace(/^0+/, "") || "0" };
        current = {
          account, owner: line.slice(19, 39).trim(), periodStart: core.gpcToIsoDate(line.slice(39, 45)),
          openingBalanceMinor: Number(line.slice(45, 59)) * (line[59] === "-" ? -1 : 1),
          closingBalanceMinor: Number(line.slice(60, 74)) * (line[74] === "-" ? -1 : 1),
          totalDebitMinor: Number(line.slice(75, 89)), totalCreditMinor: Number(line.slice(90, 104)),
          statementNumber: line.slice(105, 108), periodEnd: core.gpcToIsoDate(line.slice(108, 114)), currency: "", transactions: []
        };
        statements.push(current);
      } else if (type === "075") {
        if (!current) { errors.push(`Řádek ${index + 1}: transakce bez hlavičky`); return; }
        const counterRaw = line.slice(19, 35);
        const counter = profile.accountFormat === "internal" ? core.accountFromInternal(counterRaw) : { prefix: counterRaw.slice(0, 6).replace(/^0+/, ""), number: counterRaw.slice(6).replace(/^0+/, "") || "0" };
        if (/^0+$/.test(counterRaw)) { counter.prefix = ""; counter.number = ""; }
        counter.bankCode = line.slice(73, 77).replace(/^0+$/, "");
        const sign = line[60] === "1" || line[60] === "4" ? -1 : 1;
        lastTx = {
          gpcId: line.slice(35, 48), amountMinor: sign * Number(line.slice(48, 60)),
          vs: line.slice(61, 71), ks: line.slice(77, 81), ss: line.slice(81, 91),
          valueDate: profile.bankVariant === "kb-km" && line.slice(91, 97) === "000000" ? current.periodEnd : core.gpcToIsoDate(line.slice(91, 97)), counterpartyName: line.slice(97, 117).trim(),
          transactionDescription: "", accountingDescription: "", paymentMessage: "", additionalInformation: "",
          currencyCode: line.slice(117, 122), currency: profile.bankVariant === "kb-km"
            ? (line.slice(118, 119) === "1" ? "CZK" : String(profile.statementCurrency || "EUR").toUpperCase())
            : core.currencyFromGpcCode(line.slice(117, 122)), bookingDate: core.gpcToIsoDate(line.slice(122, 128)),
          counterAccount: counter, included: true, extendedText: ""
        };
        if (!lastTx.currency) errors.push(`Řádek ${index + 1}: neznámý kód měny ${lastTx.currencyCode}`);
        if (!current.currency) current.currency = lastTx.currency;
        else if (current.currency !== lastTx.currency) errors.push(`Řádek ${index + 1}: měna pohybu neodpovídá výpisu`);
        current.transactions.push(lastTx);
      } else if (type === "076") {
        if (lastTx) { lastTx.bankReference = line.slice(3, 29).trim(); lastTx.counterpartyDebitDate = /^0{6}$/.test(line.slice(29, 35)) ? null : core.gpcToIsoDate(line.slice(29, 35)); lastTx.extendedDetail = line.slice(35, 127).trimEnd(); }
        else errors.push(`Řádek ${index + 1}: doplňující informace bez transakce`);
      } else if (type === "078" || type === "079") {
        if (lastTx) lastTx.extendedText += line.slice(3).trimEnd();
        else errors.push(`Řádek ${index + 1}: doplňující text bez transakce`);
      } else errors.push(`Řádek ${index + 1}: neznámý typ ${type}`);
    });
    return { statements, errors, lineCount: lines.length, hasFinalCrlf: text.endsWith("\r\n") };
  }

  function compareRoundTrip(statement, parsedStatement, profileOverrides = {}) {
    const differences = [];
    const fields = ["periodStart", "periodEnd", "currency", "openingBalanceMinor", "closingBalanceMinor", "totalDebitMinor", "totalCreditMinor"];
    fields.forEach((field) => { if (statement[field] !== parsedStatement[field]) differences.push(field); });
    const expected = statement.transactions.filter((tx) => tx.included !== false);
    if (expected.length !== parsedStatement.transactions.length) differences.push("transactions.length");
    expected.forEach((tx, index) => {
      const actual = parsedStatement.transactions[index];
      if (!actual) return;
      ["amountMinor", "bookingDate", "valueDate"].forEach((field) => { if (tx[field] !== actual[field]) differences.push(`transactions[${index}].${field}`); });
      const expectedCounterparty = previewTransaction(tx, profileOverrides).gpc075AdditionalDetail;
      if (expectedCounterparty !== actual.counterpartyName) differences.push(`transactions[${index}].counterpartyName`);
    });
    return differences;
  }

  function previewTransaction(tx, profileOverrides = {}) {
    const profile = makeProfile(profileOverrides);
    const warnings = [];
    const counterparty = fixedText(tx.counterpartyName || "", 20, profile, warnings, "Firma / Protistrana").trimEnd();
    return {
      counterpartyName: tx.counterpartyName || "",
      transactionDescription: tx.transactionDescription || "",
      accountingDescription: core.composeAccountingDescription(tx),
      paymentMessage: tx.paymentMessage || "",
      additionalInformation: tx.additionalInformation || "",
      gpc075AdditionalDetail: counterparty,
      extendedGpcText: uniqueText([tx.accountingDescription, tx.transactionDescription, tx.paymentMessage, tx.additionalInformation, tx.type]),
      unsupportedInBasicGpc: [
        tx.transactionDescription ? "Popis" : "",
        tx.paymentMessage ? "Zpráva pro příjemce" : "",
        tx.additionalInformation ? "Doplňující informace" : ""
      ].filter(Boolean), warnings
    };
  }

  return { makeProfile, validateStatementForExport, generateStatement, parseGpc, compareRoundTrip, previewTransaction };
});
