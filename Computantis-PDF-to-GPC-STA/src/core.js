(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.ComputantisCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const BANK_CODE_TO_CURRENCY = { CZK: "0203", EUR: "0978", USD: "0840", GBP: "0826" };

  function gpcCurrencyCode(currency) {
    const code = BANK_CODE_TO_CURRENCY[String(currency || "").toUpperCase()];
    return code ? `0${code}` : null;
  }

  function currencyFromGpcCode(value) {
    const normalized = String(value || "").replace(/^0/, "").padStart(4, "0");
    return Object.entries(BANK_CODE_TO_CURRENCY).find(([, code]) => code === normalized)?.[0] || null;
  }

  function cleanDescription(value) {
    return String(value ?? "").replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").replace(/^(?:AV|KI):\s*/i, "").trim();
  }

  function composeAccountingDescription(transaction) {
    const manual = cleanDescription(transaction?.accountingDescription);
    if (manual) return manual;
    for (const value of [transaction?.transactionDescription, transaction?.paymentMessage, transaction?.additionalInformation, transaction?.type]) {
      const text = cleanDescription(value);
      if (text) return text;
    }
    return "";
  }

  function assert(condition, message) {
    if (!condition) throw new Error(message);
  }

  function parseMoneyToMinor(value) {
    if (typeof value === "number" && Number.isInteger(value)) return value;
    const normalized = String(value ?? "")
      .replace(/\u00a0/g, " ")
      .trim()
      .replace(/\s+/g, "")
      .replace(",", ".");
    if (!normalized) return null;
    const match = normalized.match(/^([+-])?(\d+)(?:\.(\d{1,2}))?$/);
    if (!match) return null;
    const sign = match[1] === "-" ? -1 : 1;
    const fraction = (match[3] || "").padEnd(2, "0");
    return sign * (Number(match[2]) * 100 + Number(fraction));
  }

  function formatMinor(value, currency = "CZK") {
    const amount = Number(value || 0);
    const sign = amount < 0 ? "−" : amount > 0 ? "+" : "";
    const absolute = Math.abs(amount);
    const whole = Math.floor(absolute / 100).toLocaleString("cs-CZ");
    return `${sign}${whole},${String(absolute % 100).padStart(2, "0")} ${currency}`;
  }

  function parseCzechDate(value) {
    const match = String(value || "").trim().match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
    if (!match) return null;
    const day = Number(match[1]);
    const month = Number(match[2]);
    const year = Number(match[3]);
    if (year < 1000 || year > 9999 || month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null;
    return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }

  function isLeapYear(year) {
    return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  }

  function parseDateDisplay(value) {
    const text = String(value || "").trim();
    return /^\d{2}\.\d{2}\.\d{4}$/.test(text) ? parseCzechDate(text) : null;
  }

  function daysInMonth(year, month) {
    if (month === 2) return isLeapYear(year) ? 29 : 28;
    return [4, 6, 9, 11].includes(month) ? 30 : 31;
  }

  function parseIsoDate(value) {
    const match = String(value || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return null;
    return parseCzechDate(`${match[3]}.${match[2]}.${match[1]}`) ? match[0] : null;
  }

  function formatDateDisplay(value) {
    const iso = parseIsoDate(value);
    return iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : "";
  }

  function isoToGpcDate(value) {
    const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) throw new Error(`Neplatné datum: ${value}`);
    return `${match[3]}${match[2]}${match[1].slice(2)}`;
  }

  function gpcToIsoDate(value) {
    const match = String(value || "").match(/^(\d{2})(\d{2})(\d{2})$/);
    if (!match) return null;
    const year = Number(match[3]) >= 70 ? `19${match[3]}` : `20${match[3]}`;
    return `${year}-${match[2]}-${match[1]}`;
  }

  function normalizeAccount(prefix, number) {
    const p = String(prefix || "").replace(/\s+/g, "");
    const n = String(number || "").replace(/\s+/g, "");
    assert(/^\d*$/.test(p) && /^\d+$/.test(n), "Neplatné číslo účtu");
    assert(p.length <= 6 && n.length <= 10 && n.length > 0, "Neplatné číslo účtu");
    return p.padStart(6, "0") + n.padStart(10, "0");
  }

  function splitAccount(value) {
    const source = String(value || "").trim().replace(/[‐‑‒–—−]/g, "-").replace(/\s+/g, "");
    const match = source.match(/^(?:(\d{1,6})-)?(\d{1,10})(?:\/(\d{4}))?$/);
    if (!match) return { prefix: "", number: "", bankCode: "", valid: false };
    return { prefix: match[1] || "", number: match[2], bankCode: match[3] || "", valid: true };
  }

  function accountFromCzechIban(value) {
    const iban = String(value || "").replace(/\s+/g, "").toUpperCase();
    if (!/^CZ\d{22}$/.test(iban)) return null;
    const rearranged = iban.slice(4) + iban.slice(0, 4);
    let remainder = 0;
    for (const char of rearranged) {
      const digits = /[A-Z]/.test(char) ? String(char.charCodeAt(0) - 55) : char;
      for (const digit of digits) remainder = (remainder * 10 + Number(digit)) % 97;
    }
    if (remainder !== 1) return null;
    return {
      prefix: iban.slice(8, 14).replace(/^0+/, ""),
      number: iban.slice(14, 24).replace(/^0+(?=\d)/, ""),
      bankCode: iban.slice(4, 8)
    };
  }

  // Česká spořitelna ABO internal account permutation: 16,14,15,12,7,8,9,10,11,13,1..6.
  function accountToInternal(prefix, number) {
    const edit = normalizeAccount(prefix, number);
    const indexes = [15, 13, 14, 11, 6, 7, 8, 9, 10, 12, 0, 1, 2, 3, 4, 5];
    return indexes.map((index) => edit[index]).join("");
  }

  function accountFromInternal(value) {
    const internal = String(value || "");
    assert(/^\d{16}$/.test(internal), "Neplatný vnitřní formát účtu");
    const indexes = [15, 13, 14, 11, 6, 7, 8, 9, 10, 12, 0, 1, 2, 3, 4, 5];
    const edit = Array(16);
    indexes.forEach((target, source) => { edit[target] = internal[source]; });
    const prefix = edit.slice(0, 6).join("").replace(/^0+/, "");
    const number = edit.slice(6).join("").replace(/^0+/, "") || "0";
    return { prefix, number, edit: edit.join("") };
  }

  function transliterate(value) {
    const special = {
      ß: "ss", Æ: "AE", æ: "ae", Ø: "O", ø: "o", Ł: "L", ł: "l", Đ: "D", đ: "d",
      Ř: "R", ř: "r", Č: "C", č: "c", Š: "S", š: "s", Ž: "Z", ž: "z",
      Ě: "E", ě: "e", Ť: "T", ť: "t", Ď: "D", ď: "d", Ň: "N", ň: "n",
      Ů: "U", ů: "u"
    };
    return String(value ?? "")
      .replace(/[ßÆæØøŁłĐđŘřČčŠšŽžĚěŤťĎďŇňŮů]/g, (char) => special[char] || char)
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .replace(/[^\x20-\x7e]/g, "?");
  }

  const CP1250_EXTRA = "€\u0081‚\u0083„…†‡\u0088‰Š‹ŚŤŽŹ\u0090‘’“”•–—\u0098™š›śťžź\u00a0ˇ˘Ł¤Ą¦§¨©Ş«¬\u00ad®Ż°±˛ł´µ¶·¸ąş»Ľ˝ľżŔÁÂĂÄĹĆÇČÉĘËĚÍÎĎĐŃŇÓÔŐÖ×ŘŮÚŰÜÝŢßŕáâăäĺćçčéęëěíîďđńňóôőö÷řůúűüýţ˙";
  const CP1250_MAP = new Map(Array.from(CP1250_EXTRA).map((char, index) => [char, index + 0x80]));

  function encodeCp1250(value, options = {}) {
    const bytes = [];
    const unsupported = [];
    for (const char of String(value ?? "")) {
      const code = char.codePointAt(0);
      if (code < 0x80) bytes.push(code);
      else if (CP1250_MAP.has(char)) bytes.push(CP1250_MAP.get(char));
      else {
        unsupported.push(char);
        bytes.push(0x3f);
      }
    }
    if (unsupported.length && options.fatal) throw new Error(`Znaky mimo Windows-1250: ${[...new Set(unsupported)].join(" ")}`);
    return { bytes: new Uint8Array(bytes), unsupported };
  }

  function decodeCp1250(bytes) {
    let result = "";
    for (const byte of bytes) result += byte < 0x80 ? String.fromCharCode(byte) : CP1250_EXTRA[byte - 0x80];
    return result;
  }

  function clone(value) {
    return typeof structuredClone === "function" ? structuredClone(value) : JSON.parse(JSON.stringify(value));
  }

  function hashText(text) {
    let hash = 2166136261;
    for (let i = 0; i < text.length; i += 1) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16).padStart(8, "0");
  }

  function hashBytes(bytes) {
    let hash = 2166136261;
    for (const byte of bytes || []) { hash ^= byte; hash = Math.imul(hash, 16777619); }
    return (hash >>> 0).toString(16).padStart(8, "0");
  }

  return {
    BANK_CODE_TO_CURRENCY, gpcCurrencyCode, currencyFromGpcCode, cleanDescription, composeAccountingDescription,
    assert, parseMoneyToMinor, formatMinor, parseCzechDate,
    isLeapYear, daysInMonth, parseDateDisplay, parseIsoDate, formatDateDisplay,
    isoToGpcDate, gpcToIsoDate, normalizeAccount, splitAccount, accountFromCzechIban, accountToInternal,
    accountFromInternal, transliterate, encodeCp1250, decodeCp1250, clone, hashText, hashBytes
  };
});
