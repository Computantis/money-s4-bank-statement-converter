const assert = require("node:assert/strict");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const core = require(path.join(root, "src/core.js"));
const gpc = require(path.join(root, "src/gpc.js"));
const csob = require(path.join(root, "src/parser-csob.js"));
const kb = require(path.join(root, "src/parser-kb.js"));
const rb = require(path.join(root, "src/parser-rb.js"));
const csas = require(path.join(root, "src/parser-csas.js"));

const statement = {
  owner: "SYNTHETIC TEST ENTITY",
  account: { prefix: "", number: "1", bankCode: "0300" },
  currency: "CZK",
  statementNumber: "001",
  periodStart: "2026-01-01",
  periodEnd: "2026-01-31",
  openingBalanceMinor: 100000,
  totalCreditMinor: 50000,
  totalDebitMinor: 20000,
  closingBalanceMinor: 130000,
  transactions: [
    { bookingDate: "2026-01-10", valueDate: "2026-01-10", amountMinor: 50000, counterAccount: { prefix: "", number: "2", bankCode: "0800" }, counterpartyName: "SYNTHETIC PARTY A", transactionDescription: "SYNTHETIC CREDIT", paymentMessage: "TEST DATA ONLY", gpcId: "1", vs: "1", ks: "0308", ss: "", included: true },
    { bookingDate: "2026-01-20", valueDate: "2026-01-20", amountMinor: -20000, counterAccount: { prefix: "", number: "3", bankCode: "0100" }, counterpartyName: "SYNTHETIC PARTY B", transactionDescription: "SYNTHETIC DEBIT", paymentMessage: "TEST DATA ONLY", gpcId: "2", vs: "2", ks: "0308", ss: "", included: true }
  ]
};

const options = { accountFormat: "normalized", bankVariant: "csob", turnoverMarkers: "zero", includeExtendedText: true, ascii: false };
const generated = gpc.generateStatement(statement, options);
assert.ok(generated.records.every((record) => core.encodeCp1250(record).bytes.length === 128));
assert.equal(generated.records.filter((record) => record.startsWith("075")).length, 2);
const parsed = gpc.parseGpc(generated.bytes, options);
assert.deepEqual(parsed.errors, []);
assert.deepEqual(gpc.compareRoundTrip(statement, parsed.statements[0], options), []);
assert.equal(core.parseCzechDate("29.02.2024"), "2024-02-29");
assert.equal(typeof csob.parseExtractedPages, "function");
assert.equal(typeof kb.parseExtractedPages, "function");
assert.equal(typeof rb.parseExtractedPages, "function");
assert.equal(typeof csas.parseExtractedPages, "function");
console.log("PASS public smoke: modules, CP1250, 128-byte GPC and round-trip validation");
