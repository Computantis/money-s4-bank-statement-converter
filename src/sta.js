(function (root, factory) {
  const core = typeof module === "object" && module.exports ? require("./core.js") : root.ComputantisCore;
  const api = factory(core);
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.ComputantisSta = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (core) {
  "use strict";

  const CRLF = "\r\n";
  const HEADER_LINES = ["GIBACZPX 0800", "940 N2", ""];
  const BANK_PROFILES = Object.freeze({
    csas: { id: "csas", header: "GIBACZPX 0800", bic: "GIBACZPX", bankCode: "0800", statementTag: ":28:", accountMode: "bank-account", domesticCode: "020", name: "MultiCash Česká spořitelna MT940 3.2" },
    kb: { id: "kb", header: "{1:F01KOMBCZPPAXXX0000000000}{2:I940XXXXXXXXXXXXN}{3:{111:XXXXXXXXXXXXXXXX}}{4:", bic: "KOMBCZPP", bankCode: "0100", statementTag: ":28C:", accountMode: "bank-account", domesticCode: "010", name: "Komerční banka ProfiBanka MT940" },
    rb: { id: "rb", header: "", bic: "RZBCCZPP", bankCode: "5500", statementTag: ":28:", accountMode: "bank-account", domesticCode: "020", name: "Raiffeisenbank MultiCash MT940 v4" }
  });

  function makeProfile(statement, overrides = {}) {
    const bankCode = String(statement?.account?.bankCode || "");
    const inferred = bankCode === "5500" || /Raiffeisen/i.test(statement?.bank || "") ? "rb"
      : bankCode === "0100" || /Komer[cč]n[ií]/i.test(statement?.bank || "") ? "kb" : "csas";
    const base = BANK_PROFILES[overrides.id || inferred] || BANK_PROFILES.csas;
    return { ...base, ...overrides };
  }
  const CP852_HIGH = "ÇüéâäůćçłëŐőîŹÄĆÉĹĺôöĽľŚśÖÜŤťŁ×čáíóúĄąŽžĘę¬źČş«»░▒▓│┤ÁÂĚŞ╣║╗╝Żż┐└┴┬├─┼Ăă╚╔╩╦╠═╬¤đĐĎËďŇÍÎě┘┌█▄ŢŮ▀ÓßÔŃńňŠšŔÚŕŰýÝţ´­˝˛ˇ˘§÷¸°¨˙űŘř■ ";
  const CP852_MAP = new Map(Array.from(CP852_HIGH).map((char, index) => [char, index + 0x80]));

  function encodeCp852(value, options = {}) {
    const bytes = [];
    const unsupported = [];
    for (const char of String(value ?? "")) {
      const code = char.codePointAt(0);
      if (code < 0x80) bytes.push(code);
      else if (CP852_MAP.has(char)) bytes.push(CP852_MAP.get(char));
      else { unsupported.push(char); bytes.push(0x3f); }
    }
    if (unsupported.length && options.fatal) throw new Error(`Znaky mimo CP852: ${[...new Set(unsupported)].join(" ")}`);
    return { bytes: new Uint8Array(bytes), unsupported };
  }

  function decodeCp852(input) {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    let result = "";
    for (const byte of bytes) result += byte < 0x80 ? String.fromCharCode(byte) : CP852_HIGH[byte - 0x80];
    return result;
  }

  function cleanText(value) {
    return String(value ?? "").replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim();
  }

  function safeText(value, warnings, label) {
    const text = cleanText(value).replace(/\?/g, "/");
    const encoded = encodeCp852(text);
    if (encoded.unsupported.length) warnings.push(`${label}: nepodporované znaky byly nahrazeny znakem ?`);
    return decodeCp852(encoded.bytes).replace(/\?/g, "/");
  }

  function isoCompact(value, order) {
    const iso = core.parseIsoDate(value);
    if (!iso) throw new Error(`Neplatné datum: ${value}`);
    const yy = iso.slice(2, 4), mm = iso.slice(5, 7), dd = iso.slice(8, 10);
    return order === "MMDD" ? mm + dd : yy + mm + dd;
  }

  function amountText(minor) {
    if (!Number.isSafeInteger(minor)) throw new Error("Částka není celé číslo v haléřích");
    const absolute = Math.abs(minor);
    return `${Math.floor(absolute / 100)},${String(absolute % 100).padStart(2, "0")}`;
  }

  function ownAccount(statement) {
    const prefix = String(statement.account?.prefix || "").replace(/\s+/g, "");
    const number = String(statement.account?.number || "").replace(/\s+/g, "");
    if (!/^\d*$/.test(prefix) || !/^\d+$/.test(number) || prefix.length > 6 || number.length > 10) throw new Error("Neplatné číslo účtu");
    return { reference: prefix.padStart(6, "0") + number.padStart(10, "0"), display: `${prefix}${number.padStart(10, "0")}` };
  }

  function validateStatementForExport(statement) {
    const errors = [];
    let account;
    try { account = ownAccount(statement); } catch (error) { errors.push(error.message); }
    const bankCode = String(statement.account?.bankCode || "");
    if (!/^\d{4}$/.test(bankCode)) errors.push("Kód banky musí mít 4 číslice");
    if (!core.parseIsoDate(statement.periodStart) || !core.parseIsoDate(statement.periodEnd)) errors.push("Chybí platné období výpisu");
    if (!/^\d{1,5}$/.test(String(statement.statementNumber || ""))) errors.push("Číslo výpisu musí mít 1 až 5 číslic");
    if (!/^[A-Z]{3}$/.test(String(statement.currency || "CZK"))) errors.push("Měna musí být třípísmenný ISO kód");
    const included = (statement.transactions || []).filter((tx) => tx.included !== false && tx.amountMinor !== 0);
    for (const [index, tx] of included.entries()) {
      if (!Number.isSafeInteger(tx.amountMinor)) errors.push(`Položka ${index + 1}: neplatná částka`);
      if (tx.currency && tx.currency !== statement.currency) errors.push(`Položka ${index + 1}: měna pohybu neodpovídá měně výpisu`);
      if (!core.parseIsoDate(tx.bookingDate)) errors.push(`Položka ${index + 1}: neplatné datum zaúčtování`);
      if (!core.parseIsoDate(tx.valueDate || tx.bookingDate)) errors.push(`Položka ${index + 1}: neplatné datum valuty`);
      const date = tx.bookingDate;
      if (date && statement.periodStart && date < statement.periodStart || date && statement.periodEnd && date > statement.periodEnd) errors.push(`Položka ${index + 1}: datum je mimo období výpisu`);
    }
    const credit = included.filter((tx) => tx.amountMinor > 0).reduce((sum, tx) => sum + tx.amountMinor, 0);
    const debit = included.filter((tx) => tx.amountMinor < 0).reduce((sum, tx) => sum + Math.abs(tx.amountMinor), 0);
    if (credit !== Math.abs(statement.totalCreditMinor || 0)) errors.push("Součet příjmů neodpovídá hlavičce");
    if (debit !== Math.abs(statement.totalDebitMinor || 0)) errors.push("Součet výdajů neodpovídá hlavičce");
    if (!Number.isSafeInteger(statement.openingBalanceMinor) || !Number.isSafeInteger(statement.closingBalanceMinor)) errors.push("Zůstatek není celé číslo v haléřích");
    if ((statement.openingBalanceMinor || 0) + credit - debit !== (statement.closingBalanceMinor || 0)) errors.push("Nesouhlasí počáteční a konečný zůstatek");
    return { errors, credit, debit, included, account };
  }

  function balanceLine(tag, balance, date, currency) {
    const amount = amountText(balance);
    const limit = tag.startsWith(":62") ? 15 : 16;
    if (amount.length > limit) throw new Error(`${tag} částka překračuje limit ${limit} znaků`);
    return `${tag}${balance < 0 ? "D" : "C"}${isoCompact(date, "YYMMDD")}${currency}${amount}`;
  }

  function splitLimited(text, limits, warnings, label) {
    let rest = text;
    const chunks = [];
    for (const limit of limits) {
      if (!rest) break;
      let take = Math.min(limit, rest.length);
      if (rest.length > take) {
        const space = rest.lastIndexOf(" ", take);
        if (space > Math.floor(take / 2)) take = space;
      }
      chunks.push(rest.slice(0, take));
      rest = rest.slice(take).trimStart();
    }
    if (rest) warnings.push(`${label}: text byl zkrácen podle limitu formátu MT940`);
    return chunks;
  }

  function uniquePurpose(tx, warnings, index) {
    const source = [tx.accountingDescription, tx.transactionDescription, tx.paymentMessage, tx.additionalInformation, tx.type]
      .map((value) => cleanText(value).replace(/^(?:AV|KI):\s*/i, ""))
      .filter(Boolean);
    const unique = [];
    source.forEach((text) => {
      const key = text.toLocaleLowerCase("cs");
      if (!unique.some((item) => item.key === key || item.key.includes(key) || key.includes(item.key))) unique.push({ key, text });
    });
    return safeText(unique.map((item) => item.text).join(" | "), warnings, `Položka ${index + 1} – Popis`);
  }

  function textKey(tx) {
    const haystack = `${tx.type || ""} ${tx.transactionDescription || ""}`.toLocaleLowerCase("cs");
    if (/poplatek|cena za služ/.test(haystack)) return "NCHG";
    if (/úrok|urok/.test(haystack)) return "NINT";
    if (/daň|dan /.test(haystack)) return "NTAX";
    if (/hotov|výběr|vyber|vklad/.test(haystack)) return "NCMS";
    if (/kart/.test(haystack)) return "NMSC";
    return "NTRF";
  }

  function subfield(code, value, limit, warnings, label) {
    const safe = safeText(value || ".", warnings, label);
    if (safe.length > limit) warnings.push(`${label}: hodnota byla zkrácena na ${limit} znaků`);
    return `?${code}${safe.slice(0, limit) || "."}`;
  }

  function optionalSubfield(code, value, limit, warnings, label) {
    const clean = cleanText(value);
    if (!clean) return "";
    const safe = safeText(clean, warnings, label);
    if (safe.length > limit) warnings.push(`${label}: hodnota byla zkrácena na ${limit} znaků`);
    return `?${code}${safe.slice(0, limit)}`;
  }

  function transactionCategory(tx) {
    if (tx.counterpartyIBAN || tx.counterpartyBIC || /\b(SEPA|SWIFT|ZAHRANIČ)/i.test(`${tx.type || ""} ${tx.transactionDescription || ""}`)) return "international";
    if (tx.counterAccount?.number || tx.vs || tx.ks || tx.ss) return "domestic";
    return "other";
  }

  function textParts(value, limits, warnings, label) {
    return splitLimited(safeText(value || ".", warnings, label), limits, warnings, label);
  }

  function field86(tx, index, warnings, profile) {
    if (profile.id === "kb") return field86Kb(tx, index, warnings);
    if (profile.id === "rb") return field86Rb(tx, index, warnings);
    const purpose = uniquePurpose(tx, warnings, index);
    const purposeParts = splitLimited(purpose || ".", [35, 27, 27, 27, 27], warnings, `Položka ${index + 1} – Popis`);
    const counterparty = safeText(tx.counterpartyName, warnings, `Položka ${index + 1} – Firma`);
    const nameParts = splitLimited(counterparty || ".", [27, 27], warnings, `Položka ${index + 1} – Firma`);
    const counter = tx.counterAccount || {};
    const category = transactionCategory(tx);
    let value = category === "international" ? "030" : profile.domesticCode;
    value += subfield("00", String(tx.gpcId || index + 1), 27, warnings, `Položka ${index + 1} – číslo transakce`);
    value += subfield("10", tx.type || textKey(tx), 10, warnings, `Položka ${index + 1} – typ`);
    if (category === "domestic") {
      value += subfield("20", `KS:${tx.ks || "."}`, 27, warnings, `Položka ${index + 1} – KS`);
      value += subfield("21", `VS:${tx.vs || "."}`, 27, warnings, `Položka ${index + 1} – VS`);
      value += subfield("22", `SS:${tx.ss || "."}`, 27, warnings, `Položka ${index + 1} – SS`);
      value += subfield("23", counter.number ? `${counter.bankCode || tx.bankCode || ""}/${counter.prefix || ""}${counter.number}` : ".", 27, warnings, `Položka ${index + 1} – protiúčet`);
      value += subfield("24", ".", 29, warnings, `Položka ${index + 1} – VS2/SS2`);
    } else {
      const detailParts = textParts(tx.additionalInformation || tx.transactionDescription || tx.type, [27, 27, 27, 29], warnings, `Položka ${index + 1} – detaily`);
      value += subfield("20", tx.transactionDescription || tx.type, 27, warnings, `Položka ${index + 1} – popis transakce`);
      value += subfield("21", category === "international" && tx.exchangeRateInfo?.raw ? `KURS:${tx.exchangeRateInfo.raw}` : detailParts[0], 27, warnings, `Položka ${index + 1} – detail 1`);
      value += subfield("22", category === "international" ? tx.counterpartyIBAN : detailParts[1], 27, warnings, `Položka ${index + 1} – detail 2`);
      value += subfield("23", category === "international" ? tx.counterpartyBIC : detailParts[2], 27, warnings, `Položka ${index + 1} – detail 3`);
      value += subfield("24", detailParts[3], 29, warnings, `Položka ${index + 1} – detail 4`);
    }
    purposeParts.forEach((part, partIndex) => { value += subfield(String(25 + partIndex), part, partIndex ? 27 : 35, warnings, `Položka ${index + 1} – Popis`); });
    value += subfield("30", category === "international" ? tx.counterpartyBIC : counter.bankCode || tx.bankCode || ".", 12, warnings, `Položka ${index + 1} – banka protistrany`);
    value += subfield("31", category === "international" ? tx.counterpartyIBAN : `${counter.prefix || ""}${counter.number || ""}` || ".", 24, warnings, `Položka ${index + 1} – účet protistrany`);
    nameParts.forEach((part, partIndex) => { value += subfield(String(32 + partIndex), part, 27, warnings, `Položka ${index + 1} – Firma`); });
    if (value.length > 390) throw new Error(`Položka ${index + 1}: pole :86: překračuje 390 znaků`);
    const chunks = [];
    for (let offset = 0; offset < value.length; offset += 65) chunks.push(value.slice(offset, offset + 65));
    return `:86:${chunks.join(CRLF)}`;
  }

  function rbOrigin(tx) {
    const text = `${tx.type || ""} ${tx.transactionDescription || ""} ${tx.accountingDescription || ""}`;
    if (/kart|card/i.test(text)) return "PK-ACTR";
    if (/poplatek|úrok|urok|cena za služ/i.test(text)) return "  GE-IC";
    if (/hotov|výběr|vyber|vklad|ATM/i.test(text)) return "  GE-TT";
    if (/SEPA/i.test(text)) return "GPP-SEPA";
    if (tx.counterpartyIBAN || tx.counterpartyBIC || /zahranič|foreign|swift/i.test(text)) return "  GE-FT";
    if (tx.counterAccount?.number || tx.vs || tx.ks || tx.ss || /úhrada|uhrada|platba/i.test(text)) return tx.amountMinor < 0 ? "O-GE-CC" : "I-GE-CC";
    return "UNSP";
  }

  function rbAccount(counter) {
    if (!counter?.number) return "";
    const prefix = String(counter.prefix || "").replace(/\D/g, "");
    const number = String(counter.number || "").replace(/\D/g, "");
    return `${prefix ? `${prefix.padStart(6, "0")}-` : ""}${number.padStart(10, "0")}`;
  }

  function rbField86Lines(value, index) {
    const parts = value.split(/(?=\?\d{2})/);
    const lines = [];
    let line = parts.shift() || "";
    for (const part of parts) {
      if (line && line.length + part.length > 65) { lines.push(line); line = part; }
      else line += part;
    }
    if (line) lines.push(line);
    if (lines.some((item) => item.length > 65)) throw new Error(`Položka ${index + 1}: řádek :86: překračuje 65 znaků`);
    if (lines.length > 6) throw new Error(`Položka ${index + 1}: pole :86: překračuje 6 řádků`);
    return lines;
  }

  function field86Rb(tx, index, warnings) {
    const counter = tx.counterAccount || {};
    const origin = rbOrigin(tx);
    const transactionCode = tx.amountMinor < 0 ? "010" : "020";
    const originText = origin === "I-GE-CC" || origin === "O-GE-CC" ? "DOMACI PLATBA"
      : origin === "PK-ACTR" ? "KARETNI TRANSAKCE"
        : origin.trim() === "GE-TT" ? "HOTOVOSTNI TRANSAKCE"
          : origin.trim() === "GE-FT" || origin === "GPP-SEPA" ? "ZAHRANICNI PLATBA" : "OSTATNI OPERACE";
    const type = safeText(tx.type || tx.transactionDescription || "OSTATNI OPERACE", warnings, `Položka ${index + 1} – typ`).slice(0, 27);
    const purpose = uniquePurpose(tx, warnings, index) || type;
    const purposeParts = splitLimited(purpose, [27, 27, 27, 27, 27, 27], warnings, `Položka ${index + 1} – Popis`);
    const counterparty = safeText(tx.counterpartyName || "", warnings, `Položka ${index + 1} – Firma`);
    const nameParts = splitLimited(counterparty, [27, 27], warnings, `Položka ${index + 1} – Firma`);
    let value = transactionCode;
    value += optionalSubfield("20", originText, 27, warnings, `Položka ${index + 1} – původ`);
    value += optionalSubfield("00", type, 27, warnings, `Položka ${index + 1} – typ`);
    value += optionalSubfield("21", `KS${String(tx.ks || "0").replace(/\D/g, "").slice(-10).padStart(10, "0")}`, 12, warnings, `Položka ${index + 1} – KS`);
    value += optionalSubfield("22", `VS${String(tx.vs || "0").replace(/\D/g, "").slice(-10).padStart(10, "0")}`, 12, warnings, `Položka ${index + 1} – VS`);
    value += optionalSubfield("23", `SS${String(tx.ss || "0").replace(/\D/g, "").slice(-10).padStart(10, "0")}`, 12, warnings, `Položka ${index + 1} – SS`);
    value += optionalSubfield("24", "BANKOVNI VYPIS 000", 19, warnings, `Položka ${index + 1} – výpis`);
    value += optionalSubfield("25", "POPL.TRN 0,00", 27, warnings, `Položka ${index + 1} – poplatek`);
    value += optionalSubfield("26", nameParts[0] || type, 27, warnings, `Položka ${index + 1} – Firma`);
    value += optionalSubfield("27", purposeParts[0], 27, warnings, `Položka ${index + 1} – Popis 1`);
    value += optionalSubfield("28", purposeParts[1], 27, warnings, `Položka ${index + 1} – Popis 2`);
    value += optionalSubfield("30", counter.bankCode || tx.bankCode, 4, warnings, `Položka ${index + 1} – banka protistrany`);
    value += optionalSubfield("31", rbAccount(counter), 17, warnings, `Položka ${index + 1} – protiúčet`);
    value += optionalSubfield("32", nameParts[0], 27, warnings, `Položka ${index + 1} – Firma 1`);
    value += optionalSubfield("33", nameParts[1], 27, warnings, `Položka ${index + 1} – Firma 2`);
    ["60", "61", "62", "63"].forEach((code, partIndex) => {
      value += optionalSubfield(code, purposeParts[partIndex + 2], 27, warnings, `Položka ${index + 1} – Popis ${partIndex + 3}`);
    });
    const lines = rbField86Lines(value, index);
    return `:86:${lines.join(CRLF)}`;
  }

  function field86Kb(tx, index, warnings) {
    const category = transactionCategory(tx);
    const counter = tx.counterAccount || {};
    const sepa = /\bSEPA\b/i.test(`${tx.type || ""} ${tx.transactionDescription || ""}`);
    let value = sepa ? (tx.amountMinor < 0 ? "040" : "050") : category === "international" ? "020" : category === "domestic" ? "010" : "030";
    value += optionalSubfield("00", tx.exchangeRateInfo?.raw, 27, warnings, `Položka ${index + 1} – kurz`);
    const counterAccount = category === "international"
      ? (tx.counterpartyIBAN || `${counter.prefix || ""}${counter.number || ""}/${counter.bankCode || tx.bankCode || ""}`)
      : (counter.number ? `${counter.prefix ? `${counter.prefix}-` : ""}${counter.number}/${counter.bankCode || tx.bankCode || ""}` : "");
    value += optionalSubfield("20", counterAccount, 35, warnings, `Položka ${index + 1} – protiúčet`);
    if (category === "domestic") {
      value += optionalSubfield("21", tx.vs ? `VS:${tx.vs}` : "", 35, warnings, `Položka ${index + 1} – VS`);
      value += optionalSubfield("22", tx.ss ? `SS:${tx.ss}` : "", 35, warnings, `Položka ${index + 1} – SS`);
      value += optionalSubfield("23", tx.ks ? `KS:${tx.ks}` : "", 35, warnings, `Položka ${index + 1} – KS`);
    }
    const purpose = safeText(uniquePurpose(tx, warnings, index), warnings, `Položka ${index + 1} – zpráva`);
    const purposeCodes = category === "domestic" ? ["24", "25", "26", "27"] : ["22", "23", "24", "25"];
    splitLimited(purpose, [35, 35, 35, 35], warnings, `Položka ${index + 1} – zpráva`).forEach((part, partIndex) => {
      value += optionalSubfield(purposeCodes[partIndex], part, 35, warnings, `Položka ${index + 1} – zpráva`);
    });
    value += optionalSubfield("28", tx.type, 35, warnings, `Položka ${index + 1} – kód transakce`);
    value += optionalSubfield("29", tx.bankReference, 35, warnings, `Položka ${index + 1} – ID transakce`);
    value += optionalSubfield("33", tx.counterpartyName, 27, warnings, `Položka ${index + 1} – Firma`);
    value += optionalSubfield("60", tx.bankReference, 35, warnings, `Položka ${index + 1} – identifikace položky`);
    value += optionalSubfield("61", tx.operationCode, 35, warnings, `Položka ${index + 1} – operace`);
    value += optionalSubfield("63", tx.transactionDescription || tx.type, 35, warnings, `Položka ${index + 1} – systémový popis`);
    value += optionalSubfield("64", tx.accountingDescription || tx.additionalInformation, 35, warnings, `Položka ${index + 1} – poznámka 1`);
    value += optionalSubfield("65", category === "international" ? tx.counterpartyBIC : tx.additionalInformation, 35, warnings, `Položka ${index + 1} – poznámka 2`);
    if (value.length > 560) throw new Error(`Položka ${index + 1}: pole :86: překračuje 560 znaků`);
    const parts = value.split(/(?=\?\d{2})/);
    const lines = [parts.shift() || "030"];
    if (parts.length && lines[0].length + parts[0].length <= 38) lines[0] += parts.shift();
    lines.push(...parts);
    if (lines.length > 16) throw new Error(`Položka ${index + 1}: pole :86: překračuje 16 řádků`);
    return `:86:${lines.join(CRLF)}`;
  }

  function transactionBlock(tx, index, warnings, profile) {
    if (profile.id === "rb") {
      const amount = amountText(tx.amountMinor);
      if (amount.length > 15) throw new Error(`Položka ${index + 1}: částka překračuje limit 15 znaků`);
      const reference = cleanText(tx.bankReference || tx.gpcId || tx.clientReference || String(index + 1)).replace(/\s/g, "").slice(0, 16);
      const line61 = `:61:${isoCompact(tx.valueDate || tx.bookingDate, "YYMMDD")}${tx.amountMinor < 0 ? "D" : "C"}${amount}NMSC${reference}//${rbOrigin(tx)}`;
      return { text: `${line61}${CRLF}${field86Rb(tx, index, warnings)}`, amountMinor: tx.amountMinor };
    }
    const valueDate = tx.valueDate || tx.bookingDate;
    const reference = cleanText(tx.clientReference).replace(/\s/g, "").slice(0, 16) || " ";
    const amount = amountText(tx.amountMinor);
    if (amount.length > 16) throw new Error(`Položka ${index + 1}: částka překračuje limit 16 znaků`);
    const bankReference = cleanText(tx.bankReference).replace(/\s/g, "").slice(0, 16);
    const line61 = `:61:${isoCompact(tx.bookingDate, "YYMMDD")}${isoCompact(valueDate, "MMDD")}${tx.amountMinor < 0 ? "D" : "C"}${amount}${textKey(tx)}${reference}${bankReference ? `//${bankReference}` : ""}`;
    return { text: `${line61}${CRLF}${field86(tx, index, warnings, profile)}`, amountMinor: tx.amountMinor };
  }

  function messageLines(statement, check, page, opening, closing, blocks, finalPage, profile) {
    const number = String(Number(statement.statementNumber)).padStart(5, "0");
    const account = check.account;
    return [
      `:20:${profile.id === "kb" ? `${String(statement.periodEnd).replace(/-/g, "").slice(2)}0000${number}`.slice(0, 16) : account.reference}`,
      `:25:${profile.id === "kb" ? `${statement.account.bankCode}/${account.reference}` : profile.accountMode === "iban" && statement.iban ? String(statement.iban).replace(/\s/g, "").toUpperCase() : `${statement.account.bankCode}/${account.display}`}`,
      `${profile.statementTag}${number}/${profile.id === "kb" ? String(page) : String(page).padStart(5, "0")}`,
      balanceLine(page === 1 ? ":60F:" : ":60M:", opening, page === 1 ? statement.periodStart : blocks[0].bookingDate, statement.currency || "CZK"),
      ...blocks.map((item) => item.text),
      balanceLine(finalPage ? ":62F:" : ":62M:", closing, finalPage ? statement.periodEnd : blocks[blocks.length - 1].bookingDate, statement.currency || "CZK"),
      "-}"
    ];
  }

  function generateStatement(statement, profileOverrides = {}) {
    const warnings = [];
    const profile = makeProfile(statement, profileOverrides);
    const check = validateStatementForExport(statement);
    if (check.errors.length) throw new Error(check.errors.join("; "));
    const zeroCount = (statement.transactions || []).filter((tx) => tx.included !== false && tx.amountMinor === 0).length;
    if (zeroCount) warnings.push(`${zeroCount} nulových položek nebylo do STA zahrnuto`);
    if (profile.id === "kb" && !statement.iban) warnings.push("KB MT940: IBAN chybí, pole :25: používá tuzemské číslo účtu");
    const blocks = check.included.map((tx, index) => ({ ...transactionBlock(tx, index, warnings, profile), bookingDate: tx.bookingDate }));
    if (!blocks.length) throw new Error("Výpis neobsahuje žádné nenulové položky pro STA");
    if (profile.id === "rb") {
      if (String(statement.account.bankCode) !== "5500") throw new Error("Raiffeisenbank MT940 vyžaduje kód banky 5500");
      if (String(statement.account.prefix || "")) warnings.push("RB MT940 v4 pole :25: nepřenáší předčíslí vlastní účtu; bylo použito desetimístné číslo účtu");
      const number = String(statement.account.number).padStart(10, "0");
      const statementNumber = String(Number(statement.statementNumber)).padStart(3, "0").slice(-3);
      const lines = [
        `:20:${isoCompact(statement.periodEnd, "YYMMDD")}${number}`,
        ":21:000",
        `:25:5500/${number}`,
        `:28:${statementNumber}/00001`,
        balanceLine(":60F:", statement.openingBalanceMinor, statement.periodStart, statement.currency || "CZK"),
        ...blocks.map((item) => item.text),
        balanceLine(":62F:", statement.closingBalanceMinor, statement.periodEnd, statement.currency || "CZK")
      ];
      const text = `${lines.join(CRLF)}${CRLF}`;
      const encoded = encodeCp852(text, { fatal: true });
      return { bytes: encoded.bytes, text, pages: [{ lines, text: text.slice(0, -2), openingBalanceMinor: statement.openingBalanceMinor, closingBalanceMinor: statement.closingBalanceMinor, transactionCount: blocks.length }], warnings: [...new Set(warnings)], transactionCount: check.included.length, profile };
    }
    const pages = [];
    let cursor = 0;
    let running = statement.openingBalanceMinor;
    while (cursor < blocks.length) {
      const pageBlocks = [];
      const pageOpening = running;
      while (cursor < blocks.length) {
        const candidate = [...pageBlocks, blocks[cursor]];
        const candidateClosing = pageOpening + candidate.reduce((sum, item) => sum + item.amountMinor, 0);
        const probe = messageLines(statement, check, pages.length + 1, pageOpening, candidateClosing, candidate, cursor + 1 === blocks.length, profile).join(CRLF);
        if (probe.length > 2000 && pageBlocks.length) break;
        if (probe.length > 2000) throw new Error(`Položka ${cursor + 1}: záznam MT940 překračuje limit zprávy 2000 znaků`);
        pageBlocks.push(blocks[cursor]); cursor += 1;
      }
      const pageClosing = pageOpening + pageBlocks.reduce((sum, item) => sum + item.amountMinor, 0);
      const lines = messageLines(statement, check, pages.length + 1, pageOpening, pageClosing, pageBlocks, cursor === blocks.length, profile);
      const message = lines.join(CRLF);
      if (message.length > 2000) throw new Error("Zpráva MT940 překračuje limit 2000 znaků");
      pages.push({ lines, text: message, openingBalanceMinor: pageOpening, closingBalanceMinor: pageClosing, transactionCount: pageBlocks.length });
      running = pageClosing;
    }
    if (running !== statement.closingBalanceMinor) throw new Error("Kontrolní zůstatek STA nesouhlasí");
    const text = profile.id === "kb"
      ? pages.map((page) => `\x01${profile.header}${CRLF}${page.text}${CRLF}\x03${CRLF}`).join("")
      : [profile.header, "940 N2", ""].join(CRLF) + CRLF + pages.map((page) => page.text).join(CRLF) + CRLF;
    const encoded = encodeCp852(text, { fatal: true });
    return { bytes: encoded.bytes, text, pages, warnings: [...new Set(warnings)], transactionCount: check.included.length, profile };
  }

  function parseAmount(value) {
    const match = String(value).match(/^(\d+),(\d{2})$/);
    return match ? Number(match[1]) * 100 + Number(match[2]) : null;
  }

  function parseSta(input, profileOverrides = {}) {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    const text = decodeCp852(bytes);
    const errors = [];
    if (!text.endsWith(CRLF) || /(^|[^\r])\n|\r(?!\n)/.test(text)) errors.push("Soubor nepoužívá výhradně CRLF");
    const lines = text.split(CRLF);
    const kbWrapped = text.startsWith(`\x01${BANK_PROFILES.kb.header}`);
    const rbPlain = text.startsWith(":20:") && /\r\n:21:000\r\n:25:5500\//.test(text);
    const detectedId = kbWrapped ? "kb" : rbPlain ? "rb" : "csas";
    const profile = { ...BANK_PROFILES[detectedId], ...profileOverrides };
    let contentLines;
    if (profile.id === "kb") {
      contentLines = [];
      let inWrapper = false;
      for (const line of lines) {
        if (line.startsWith("\x01")) { if (line !== `\x01${profile.header}` || inWrapper) errors.push("Neplatná hlavička KB MT940"); inWrapper = true; continue; }
        if (line === "\x03") { if (!inWrapper) errors.push("Ukončení KB MT940 bez hlavičky"); inWrapper = false; continue; }
        if (line) contentLines.push(line);
      }
      if (inWrapper) errors.push("Chybí ukončovací znak X'03' KB MT940");
    } else if (profile.id === "rb") {
      contentLines = lines.filter(Boolean);
    } else {
      if (lines[0] !== profile.header || lines[1] !== "940 N2" || lines[2] !== "") errors.push("Neplatná hlavička MultiCash");
      contentLines = lines.slice(3);
    }
    const messages = [];
    let current = null;
    let currentTx = null;
    for (const line of contentLines) {
      if (line.startsWith(":20:")) {
        if (current && profile.id !== "rb") errors.push("Předchozí zpráva MT940 nebyla ukončena");
        current = { reference: line.slice(4), transactions: [], rawLines: [line] }; messages.push(current); currentTx = null;
      }
      else if (!current) { if (line) errors.push(`Řádek mimo zprávu: ${line}`); }
      else {
        current.rawLines.push(line);
        if (line.startsWith(":25:")) current.account = line.slice(4);
        else if (line.startsWith(":28:") || line.startsWith(":28C:")) current.statementPage = line.slice(line.startsWith(":28C:") ? 5 : 4);
        else if (/^:6[02][FM]:/.test(line)) {
          const match = line.match(/^:(60|62)([FM]):([CD])(\d{6})([A-Z]{3})(\d+,\d{2})$/);
          if (!match) errors.push(`Neplatný zůstatkový řádek: ${line}`);
          else {
            const amount = parseAmount(match[6]) * (match[3] === "D" ? -1 : 1);
            if (match[1] === "60") current.openingBalanceMinor = amount;
            else current.closingBalanceMinor = amount;
          }
        } else if (line.startsWith(":61:")) {
          const match = profile.id === "rb"
            ? line.match(/^:61:(\d{6})(R?[CD])(\d+,\d{2})(N[A-Z0-9]{3})(.{1,16}?)\/\/(.{1,16})$/)
            : line.match(/^:61:(\d{6})(\d{4})(R?[CD])(\d+,\d{2})(N[A-Z0-9]{3})(.{1,16}?)(?:\/\/(.{1,16}))?$/);
          if (!match) { errors.push(`Neplatný řádek :61:: ${line}`); currentTx = null; }
          else {
            currentTx = profile.id === "rb"
              ? { amountMinor: parseAmount(match[3]) * (match[2].endsWith("D") ? -1 : 1), valueDate: match[1], bookingDate: match[1].slice(2), textKey: match[4], reference: match[5], origin: match[6], field86: "" }
              : { amountMinor: parseAmount(match[4]) * (match[3].endsWith("D") ? -1 : 1), valueDate: match[1], bookingDate: match[2], textKey: match[5], reference: match[6], field86: "" };
            current.transactions.push(currentTx);
          }
        } else if (line.startsWith(":86:")) { if (!currentTx) errors.push(":86: bez :61:"); else currentTx.field86 = line.slice(4); }
        else if (line === "-}") { current.messageLength = current.rawLines.join(CRLF).length; if (current.messageLength > 2000) errors.push("Zpráva překračuje 2000 znaků"); current = null; currentTx = null; }
        else if (currentTx && currentTx.field86) currentTx.field86 += line;
      }
    }
    if (current && profile.id !== "rb") errors.push("Neukončená zpráva MT940");
    messages.flatMap((message) => message.transactions).forEach((tx) => { tx.field86Parsed = parseField86(tx.field86); });
    return { text, messages, errors, profile, hasFinalCrlf: text.endsWith(CRLF), transactionCount: messages.reduce((sum, message) => sum + message.transactions.length, 0) };
  }

  function parseField86(value) {
    const text = String(value || "");
    const subfields = {};
    for (const match of text.matchAll(/\?(\d{2})([^?]*)/g)) subfields[match[1]] = match[2];
    return { transactionCode: text.slice(0, 3), subfields };
  }

  function compareRoundTrip(statement, parsed) {
    const differences = [];
    const profile = makeProfile(statement, parsed.profile || {});
    const expectedAccount = ownAccount(statement);
    const expectedField25 = profile.id === "kb" ? `${statement.account.bankCode}/${expectedAccount.reference}`
      : profile.id === "rb" ? `5500/${String(statement.account.number).padStart(10, "0")}` : null;
    if (expectedField25 && parsed.messages.some((message) => message.account !== expectedField25)) differences.push("account");
    const expected = (statement.transactions || []).filter((tx) => tx.included !== false && tx.amountMinor !== 0);
    const actual = parsed.messages.flatMap((message) => message.transactions);
    if (expected.length !== actual.length) differences.push("transactions.length");
    expected.forEach((tx, index) => {
      if (!actual[index]) return;
      if (tx.amountMinor !== actual[index].amountMinor) differences.push(`transactions[${index}].amountMinor`);
      const purposeParts = [tx.accountingDescription, tx.transactionDescription, tx.paymentMessage, tx.additionalInformation, tx.type].map((value) => cleanText(value).replace(/^(?:AV|KI):\s*/i, "")).filter(Boolean);
      if (purposeParts.length && !purposeParts.some((part) => actual[index].field86.includes(safeText(part, [], "kontrola").slice(0, 20)))) differences.push(`transactions[${index}].description`);
    });
    if (parsed.messages[0]?.openingBalanceMinor !== statement.openingBalanceMinor) differences.push("openingBalanceMinor");
    if (parsed.messages.at(-1)?.closingBalanceMinor !== statement.closingBalanceMinor) differences.push("closingBalanceMinor");
    return [...new Set(differences)];
  }

  return { BANK_PROFILES, makeProfile, encodeCp852, decodeCp852, validateStatementForExport, generateStatement, parseSta, parseField86, compareRoundTrip };
});
