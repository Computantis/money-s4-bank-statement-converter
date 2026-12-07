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
  owner: "DEMO COMPANY",
  account: { prefix: "12", number: "3456789012", bankCode: "0300" },
  currency: "CZK",
  statementNumber: "001",
  periodStart: "2026-01-01",
  periodEnd: "2026-01-31",
  openingBalanceMinor: 100000,
  totalCreditMinor: 50000,
  totalDebitMinor: 20000,
  closingBalanceMinor: 130000,
  transactions: [
    { bookingDate: "2026-01-10", valueDate: "2026-01-10", amountMinor: 50000, counterAccount: { prefix: "", number: "111222333", bankCode: "0800" }, counterpartyName: "DEMO CUSTOMER", transactionDescription: "INVOICE 2026-001", paymentMessage: "SYNTHETIC TEST", gpcId: "1", vs: "2026001", ks: "0308", ss: "", included: true },
    { bookingDate: "2026-01-20", valueDate: "2026-01-20", amountMinor: -20000, counterAccount: { prefix: "", number: "444555666", bankCode: "0100" }, counterpartyName: "DEMO SUPPLIER", transactionDescription: "OFFICE SERVICE", paymentMessage: "SYNTHETIC TEST", gpcId: "2", vs: "2026002", ks: "0308", ss: "", included: true }
  ]
};

const options = { accountFormat: "normalized", bankVariant: "csob", turnoverMarkers: "zero", includeExtendedText: true, ascii: false };
const generated = gpc.generateStatement(statement, options);
assert.ok(generated.records.every((record) => core.encodeCp1250(record).bytes.length === 128));
assert.equal(generated.records.filter((record) => record.startsWith("075")).length, 2);
const parsed = gpc.parseGpc(generated.bytes, options);
assert.deepEqual(parsed.errors, []);
assert.deepEqual(gpc.compareRoundTrip(statement, parsed.statements[0], options), []);
assert.equal(core.accountFromCzechIban("CZ6508000000192000145399").bankCode, "0800");
assert.equal(typeof csob.parseExtractedPages, "function");
assert.equal(typeof kb.parseExtractedPages, "function");
assert.equal(typeof rb.parseExtractedPages, "function");
assert.equal(typeof csas.parseExtractedPages, "function");
console.log("PASS public smoke: modules, CP1250, 128-byte GPC and round-trip validation");
