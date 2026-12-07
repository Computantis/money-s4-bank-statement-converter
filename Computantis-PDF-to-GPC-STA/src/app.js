(function () {
  "use strict";

  const core = globalThis.ComputantisCore;
  const gpc = globalThis.ComputantisGpc;
  const sta = globalThis.ComputantisSta;
  const csas = globalThis.ComputantisCsasParser;
  const kb = globalThis.ComputantisKbParser;
  const rb = globalThis.ComputantisRbParser;
  const csob = globalThis.ComputantisCsobParser;
  const workspace = globalThis.ComputantisWorkspace;
  const storage = globalThis.ComputantisStorage;
  const OPEN_APP_ON_START_KEY = "computantis-open-app-on-start";
  const state = {
    files: new Map(), statements: [], selectedStatementId: null, selectedTransactionId: null,
    checkedRows: new Set(), selectedStatements: new Set(), history: [], future: [], profile: gpc.makeProfile(),
    renderToken: 0, pdfRenderTask: null, pdfViewerPage: null, location: "current", statementPage: 1, statementQuery: "", statementYear: "",
    unlockedArchives: new Set(), persistenceAvailable: true, saveTimer: null, saving: false,
    saveRequested: false, savePromise: null, importInProgress: false, accountProfiles: [], processingReports: [], activeObjectUrls: new Set(), livePdfDocuments: new Set(),
    lastExportFormat: (() => { try { return localStorage.getItem("computantis-last-export-format") === "sta" ? "sta" : "gpc"; } catch { return "gpc"; } })()
  };

  const $ = (selector) => document.querySelector(selector);
  const $$ = (selector) => Array.from(document.querySelectorAll(selector));
  const els = {};
  const datePicker = { element: null, input: null, year: null, month: null, selectedIso: null };
  const monthNames = ["Leden", "Únor", "Březen", "Duben", "Květen", "Červen", "Červenec", "Srpen", "Září", "Říjen", "Listopad", "Prosinec"];

  function cacheElements() {
    ["start-screen", "workspace", "pdf-input", "project-input", "drop-zone", "statement-list",
      "statement-bank", "statement-title", "validation-panel", "transaction-table", "table-footer",
      "search-input", "sort-select", "select-all", "progress-panel", "progress", "progress-text",
      "progress-value", "pdf-canvas", "pdf-highlight", "pdf-page-label", "pdf-page-select", "pdf-page-prev", "pdf-page-next", "toast", "export-gpc-button", "export-sta-button",
      "expert-export-button", "undo-button", "redo-button", "statement-search", "statement-year",
      "selected-statement-count", "select-filtered-statements", "page-prev", "page-next", "page-label",
      "bulk-actions", "readonly-banner", "choice-modal", "choice-title", "choice-message", "choice-actions",
      "backup-input", "format-gpc", "format-sta", "account-modal", "account-form", "toast-message", "toast-close",
      "processing-modal", "processing-report", "processing-copy-button", "processing-close-button",
      "goto-item-input", "goto-item-button", "storage-summary", "enter-app-button", "home-button",
      "open-app-on-start", "empty-workspace"].forEach((id) => { els[id] = document.getElementById(id); });
  }

  function toast(message, timeout = 3500, level = "info") {
    els["toast-message"].textContent = message;
    els.toast.className = `toast ${level}`;
    els.toast.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { els.toast.hidden = true; }, timeout);
  }

  function closeToast() { clearTimeout(toast.timer); els.toast.hidden = true; }

  function maskedAccount(statement) {
    const number = String(statement?.account?.number || "");
    return number ? `••••${number.slice(-4)}/${statement.account.bankCode || "----"}` : "neuveden";
  }

  function processingReportText() {
    if (!state.processingReports.length) return "Zatím nejsou k dispozici žádné podrobnosti zpracování.";
    return state.processingReports.map((report) => {
      const lines = [`Soubor: ${report.fileName}`, `Banka: ${report.bank || "nerozpoznána"}`, `Účet: ${report.account || "neuveden"}`,
        `Výpisy: ${report.statementCount}`, `Položky: ${report.transactionCount}`, `Úspěšné: ${report.successCount}`, `Vyžadují kontrolu: ${report.reviewCount}`];
      if (report.balanceDifferenceMinor) lines.push(`Rozdíl zůstatku: ${displayMinor(report.balanceDifferenceMinor)}`);
      if (report.issues.length) lines.push("Zjištění:", ...report.issues.map((item) => `- ${item}`));
      return lines.join("\n");
    }).join("\n\n");
  }

  function openProcessingReport() { els["processing-report"].textContent = processingReportText(); els["processing-modal"].hidden = false; }

  async function copyProcessingReport() {
    const text = processingReportText();
    try { await navigator.clipboard.writeText(text); toast("Podrobnosti byly zkopírovány."); }
    catch { const range = document.createRange(); range.selectNodeContents(els["processing-report"]); const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range); toast("Text je označen. Zkopírujte jej pomocí Ctrl+C.", 6000, "warning"); }
  }

  function showProgress(message, value) {
    els["progress-panel"].hidden = false;
    els["progress-text"].textContent = message;
    els.progress.value = value;
    els["progress-value"].textContent = `${Math.round(value)} %`;
  }

  function hideProgress() { els["progress-panel"].hidden = true; }
  function selectedStatement() { return state.statements.find((item) => item.id === state.selectedStatementId) || null; }
  function selectedTransaction() { const s = selectedStatement(); return s?.transactions.find((tx) => tx.id === state.selectedTransactionId) || null; }
  function isReadOnly(statement = selectedStatement()) { return !statement || statement.location === "trash" || (statement.location === "archive" && !state.unlockedArchives.has(statement.id)); }

  function openAppOnStartPreference() {
    try { return localStorage.getItem(OPEN_APP_ON_START_KEY) === "true"; }
    catch { return false; }
  }

  function showWorkspace() {
    els["start-screen"].hidden = true; els.workspace.hidden = false; renderAll();
  }

  function showStartScreen() {
    els["start-screen"].hidden = false; els.workspace.hidden = true; closeDatePicker(); clearPdfCanvas();
    els["open-app-on-start"].checked = openAppOnStartPreference();
  }

  function saveOpenAppOnStartPreference() {
    try { localStorage.setItem(OPEN_APP_ON_START_KEY, els["open-app-on-start"].checked ? "true" : "false"); }
    catch {
      els["open-app-on-start"].checked = false;
      toast("Nastavení spuštění nelze lokálně uložit. Data výpisů zůstala beze změny.", 7000, "warning");
    }
  }

  function choiceDialog(title, message, choices) {
    return new Promise((resolve) => {
      els["choice-title"].textContent = title; els["choice-message"].textContent = message;
      els["choice-actions"].replaceChildren(...choices.map((choice) => {
        const button = document.createElement("button"); button.type = "button"; button.textContent = choice.label; button.className = choice.className || "";
        button.addEventListener("click", () => { els["choice-modal"].hidden = true; resolve(choice.value); }, { once: true }); return button;
      }));
      els["choice-modal"].hidden = false;
    });
  }

  function serializableFiles(includeBytes = true) {
    return Array.from(state.files.values()).map((file) => ({ id: file.id, name: file.name, bytes: includeBytes ? file.bytes : null }));
  }

  function scheduleSave() {
    if (!state.persistenceAvailable) return;
    clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(saveWorkspace, 450);
  }

  async function saveWorkspace() {
    if (!state.persistenceAvailable) return;
    if (state.saving) { state.saveRequested = true; return state.savePromise; }
    state.saving = true;
    state.savePromise = (async () => {
      try {
        do {
          state.saveRequested = false;
          await storage.save({ statements: state.statements, files: serializableFiles(true), profile: state.profile, accountProfiles: state.accountProfiles });
        } while (state.saveRequested && state.persistenceAvailable);
      } catch (error) { state.persistenceAvailable = false; toast(storage.storageErrorMessage(error), 9000); }
      finally { state.saving = false; state.savePromise = null; updateStorageSummary(); }
    })();
    return state.savePromise;
  }

  async function ensurePdfDoc(source) {
    if (!source) return null;
    if (!source.bytes?.byteLength) return null;
    const data = source.bytes instanceof Uint8Array ? source.bytes.slice() : new Uint8Array(source.bytes);
    const doc = await globalThis.pdfjsLib.getDocument({ data, disableFontFace: true, useWorkerFetch: false }).promise;
    state.livePdfDocuments.add(doc);
    return doc;
  }

  async function releasePdfSource(source) {
    if (!source) return;
    const doc = source.pdfDoc;
    source.pdfDoc = null; source.pdfDocPromise = null;
    if (doc) { await doc.destroy().catch(() => {}); state.livePdfDocuments.delete(doc); }
  }

  async function releaseAllPdfResources() {
    state.renderToken += 1;
    if (state.pdfRenderTask) { state.pdfRenderTask.cancel(); state.pdfRenderTask = null; }
    await Promise.all([...Array.from(state.files.values(), (source) => releasePdfSource(source)),
      ...Array.from(state.livePdfDocuments, async (doc) => { await doc.destroy().catch(() => {}); state.livePdfDocuments.delete(doc); })]);
    for (const url of state.activeObjectUrls) URL.revokeObjectURL(url);
    state.activeObjectUrls.clear();
  }

  function clearPdfCanvas() {
    state.renderToken += 1;
    if (state.pdfRenderTask) { state.pdfRenderTask.cancel(); state.pdfRenderTask = null; }
    const canvas = els["pdf-canvas"];
    if (!canvas) return;
    const context = canvas.getContext("2d"); context.clearRect(0, 0, canvas.width, canvas.height);
    canvas.width = 1; canvas.height = 1;
    if (els["pdf-highlight"]) els["pdf-highlight"].style.display = "none";
    state.pdfViewerPage = null;
    if (els["pdf-page-select"]) { els["pdf-page-select"].replaceChildren(); els["pdf-page-select"].disabled = true; }
    if (els["pdf-page-prev"]) els["pdf-page-prev"].disabled = true;
    if (els["pdf-page-next"]) els["pdf-page-next"].disabled = true;
  }

  async function restoreWorkspace({ reveal = true } = {}) {
    try {
      const saved = await storage.load(); if (!saved?.statements.length) return false;
      let recoveredPrefixes = 0;
      state.statements = saved.statements.map((statement) => {
        const hadPrefix = !!String(statement.account?.prefix || statement.accountPrefix || "").replace(/\D/g, "");
        const normalized = workspace.normalizeStatement(statement);
        if (!hadPrefix && normalized.accountPrefixRecoveredFromIban && normalized.account.prefix) recoveredPrefixes += 1;
        return normalized;
      });
      state.profile = gpc.makeProfile(saved.profile);
      state.accountProfiles = Array.isArray(saved.accountProfiles) ? saved.accountProfiles : [];
      state.files = new Map(saved.files.map((file) => [file.id, { ...file, bytes: file.bytes ? new Uint8Array(file.bytes) : null, pdfDoc: null, pdfDocPromise: null }]));
      state.statements.forEach(recalculate);
      const first = state.statements.find((item) => item.location === "current") || state.statements[0];
      state.location = first.location; state.selectedStatementId = first.id; state.selectedTransactionId = first.transactions[0]?.id || null;
      if (reveal) showWorkspace();
      if (recoveredPrefixes) {
        scheduleSave();
        if (reveal) toast(`Obnoven pracovní prostor: ${state.statements.length} výpisů. Předčíslí účtu bylo bezpečně doplněno z IBAN u ${recoveredPrefixes} výpisů.`, 7000);
      } else if (reveal) toast(`Obnoven pracovní prostor: ${state.statements.length} výpisů.`);
      return true;
    } catch (error) {
      state.persistenceAvailable = false; toast(`Lokální data nelze obnovit: ${error.message}. Použijte zálohu.`, 9000); return false;
    }
  }

  function snapshot() {
    const statement = selectedStatement();
    if (!statement || isReadOnly(statement)) return;
    state.history.push(core.clone(statement));
    if (state.history.length > 60) state.history.shift();
    state.future = [];
    updateUndoButtons();
  }

  function restoreSnapshot(source, target) {
    const index = state.statements.findIndex((item) => item.id === target.id);
    if (index >= 0) state.statements[index] = source;
    state.selectedStatementId = source.id;
    recalculate(source); renderAll(); scheduleSave();
  }

  function undo() {
    const statement = selectedStatement();
    if (!statement || !state.history.length) return;
    state.future.push(core.clone(statement));
    restoreSnapshot(state.history.pop(), statement);
  }

  function redo() {
    const statement = selectedStatement();
    if (!statement || !state.future.length) return;
    state.history.push(core.clone(statement));
    restoreSnapshot(state.future.pop(), statement);
  }

  function updateUndoButtons() {
    els["undo-button"].disabled = !state.history.length;
    els["redo-button"].disabled = !state.future.length;
  }

  function recalculate(statement) {
    statement.currency = String(statement.currency || "").trim().toUpperCase();
    statement.accountPrefix = String(statement.account?.prefix || "").replace(/\s+/g, "");
    statement.accountNumber = String(statement.account?.number || "").replace(/\s+/g, "");
    statement.bankCode = String(statement.account?.bankCode || "").replace(/\s+/g, "");
    statement.transactions.forEach((tx) => {
      tx.transactionId = tx.id;
      tx.transactionType = tx.type || "";
      tx.counterpartyAccount = tx.counterAccount;
      tx.variableSymbol = tx.vs || ""; tx.constantSymbol = tx.ks || ""; tx.specificSymbol = tx.ss || "";
      tx.currency = statement.currency;
      tx.sourcePdfPage = tx.sourcePage;
      tx.isZeroAmountTransaction = tx.amountMinor === 0;
      tx.reviewStatus = tx.reviewed ? "reviewed" : (tx.confidence < 0.7 || !tx.bookingDate ? "needs-review" : "pending");
    });
    statement.declaredTransactionCount = Number.isSafeInteger(statement.declaredCreditCount) && Number.isSafeInteger(statement.declaredDebitCount)
      ? statement.declaredCreditCount + statement.declaredDebitCount : null;
    if (statement.statementKind === "credit-card") kb.refreshCreditCardValidations(statement);
    statement.validation = statement.account?.bankCode === "0300" || /^ČSOB/i.test(statement.bank || "")
      ? csob.validateStatement(statement) : statement.account?.bankCode === "0100" || /Komer[cč]n[ií]/i.test(statement.bank || "")
      ? kb.validateStatement(statement) : statement.account?.bankCode === "5500" || /Raiffeisen/i.test(statement.bank || "")
        ? rb.validateStatement(statement) : csas.validateStatement(statement);
    statement.recognitionStatus = statement.validation.valid ? "complete" : "partial";
    statement.identityKey = workspace.identityKey(statement);
    statement.fingerprint = workspace.fingerprint(statement);
    statement.updatedAt = new Date().toISOString();
  }

  function displayMinor(value) {
    const amount = Number(value || 0);
    return `${amount < 0 ? "-" : ""}${Math.floor(Math.abs(amount) / 100)}.${String(Math.abs(amount) % 100).padStart(2, "0")}`;
  }

  function formatBytes(value) {
    const bytes = Math.max(0, Number(value) || 0);
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  }

  async function storageSnapshot() {
    const estimate = await storage.estimate().catch(() => null);
    return {
      statements: state.statements.length,
      current: state.statements.filter((item) => item.location === "current").length,
      archive: state.statements.filter((item) => item.location === "archive").length,
      trash: state.statements.filter((item) => item.location === "trash").length,
      sourcePdfs: state.files.size,
      sourcePdfBytes: Array.from(state.files.values()).reduce((sum, file) => sum + (file.bytes?.byteLength || 0), 0),
      livePdfDocuments: state.livePdfDocuments.size,
      objectUrls: state.activeObjectUrls.size,
      storageUsage: estimate?.usage ?? null,
      storageQuota: estimate?.quota ?? null,
      jsHeapUsed: performance.memory?.usedJSHeapSize ?? null
    };
  }

  async function updateStorageSummary() {
    if (!els["storage-summary"]) return;
    const snapshot = await storageSnapshot();
    const usage = snapshot.storageUsage !== null ? ` · úložiště přibl. ${formatBytes(snapshot.storageUsage)}` : ` · PDF data ${formatBytes(snapshot.sourcePdfBytes)}`;
    els["storage-summary"].textContent = `Uloženo: ${snapshot.statements} výpisů · zdrojové PDF: ${snapshot.sourcePdfs}${usage}`;
    els["storage-summary"].title = "Koš je obnovitelný. Zdrojové PDF se po přesunu posledního souvisejícího výpisu do koše uvolní; záznam výpisu se odstraní až při trvalém smazání.";
  }

  function accountProfileKey(value) {
    return [value.owner, value.account?.prefix || value.accountPrefix, value.account?.number || value.accountNumber, value.account?.bankCode || value.bankCode, value.currency]
      .map((item) => String(item || "").trim().toLocaleLowerCase("cs")).join("|");
  }

  function accountProfileFor(statement) {
    const exact = state.accountProfiles.find((profile) => accountProfileKey(profile) === accountProfileKey(statement));
    if (exact) return exact;
    return state.accountProfiles.find((profile) => !profile.accountPrefix
      && [profile.owner, profile.accountNumber, profile.bankCode, profile.currency].map((item) => String(item || "").trim().toLocaleLowerCase("cs")).join("|")
        === [statement.owner, statement.account?.number, statement.account?.bankCode, statement.currency].map((item) => String(item || "").trim().toLocaleLowerCase("cs")).join("|")) || null;
  }

  function gpcOptionsFor(statement) {
    const selected = statement.gpcProfile || accountProfileFor(statement)?.gpcProfile || "basic";
    const isKb = statement.account?.bankCode === "0100" || /Komer[cč]n[ií]/i.test(statement.bank || "");
    const isCsob = statement.account?.bankCode === "0300" || /^ČSOB/i.test(statement.bank || "");
    return { ...state.profile, includeExtendedText: selected === "extended", ascii: isCsob ? false : selected !== "extended",
      accountFormat: isCsob ? "normalized" : state.profile.accountFormat,
      bankVariant: isCsob ? "csob" : isKb ? "kb-km" : "csas", turnoverMarkers: isCsob || isKb ? "zero" : state.profile.turnoverMarkers,
      statementCurrency: statement.currency, channelCode: "PB" };
  }

  function staOptionsFor(statement) {
    return { id: isRaiffeisenStatement(statement) ? "rb" : statement.account?.bankCode === "0100" || /Komer[cč]n[ií]/i.test(statement.bank || "") ? "kb" : "csas" };
  }

  function accountDisplay(account, withBank = false) {
    if (!account?.number) return "";
    const base = `${account.prefix ? `${account.prefix}-` : ""}${account.number}`;
    return withBank && account.bankCode ? `${base}/${account.bankCode}` : base;
  }

  function displayDate(value) { return core.formatDateDisplay(value); }

  function closeDatePicker() {
    if (datePicker.element) datePicker.element.hidden = true;
    datePicker.input = null;
  }

  function positionDatePicker() {
    if (!datePicker.input || !datePicker.element) return;
    const rect = datePicker.input.getBoundingClientRect();
    const width = 294;
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    const below = rect.bottom + 6;
    const height = datePicker.element.offsetHeight || 330;
    const top = below + height <= window.innerHeight ? below : Math.max(8, rect.top - height - 6);
    datePicker.element.style.left = `${left}px`;
    datePicker.element.style.top = `${top}px`;
  }

  function renderDatePicker() {
    const picker = datePicker.element;
    if (!picker) return;
    const firstWeekday = new Date(Date.UTC(datePicker.year, datePicker.month, 1)).getUTCDay();
    const mondayIndex = (firstWeekday + 6) % 7;
    const count = core.daysInMonth(datePicker.year, datePicker.month + 1);
    picker.querySelector(".date-picker-month").value = String(datePicker.month);
    picker.querySelector(".date-picker-year").value = String(datePicker.year).padStart(4, "0");
    const days = picker.querySelector(".date-picker-days");
    days.replaceChildren();
    for (let i = 0; i < mondayIndex; i += 1) {
      const empty = document.createElement("span"); empty.className = "empty"; days.append(empty);
    }
    for (let day = 1; day <= count; day += 1) {
      const iso = `${String(datePicker.year).padStart(4, "0")}-${String(datePicker.month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      const button = document.createElement("button");
      button.type = "button"; button.textContent = String(day); button.dataset.iso = iso;
      if (iso === datePicker.selectedIso) button.className = "selected";
      button.addEventListener("click", () => {
        const input = datePicker.input;
        input.value = displayDate(iso);
        input.setCustomValidity(""); input.classList.remove("invalid-date");
        closeDatePicker();
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
      days.append(button);
    }
    requestAnimationFrame(positionDatePicker);
  }

  function moveCalendarMonth(offset) {
    datePicker.month += offset;
    if (datePicker.month < 0) { datePicker.month = 11; datePicker.year -= 1; }
    if (datePicker.month > 11) { datePicker.month = 0; datePicker.year += 1; }
    datePicker.year = Math.max(1000, Math.min(9999, datePicker.year));
    renderDatePicker();
  }

  function openDatePicker(input) {
    if (datePicker.input === input && !datePicker.element.hidden) { closeDatePicker(); return; }
    const iso = core.parseDateDisplay(input.value);
    const fallback = iso || selectedStatement()?.periodEnd || "2000-01-01";
    datePicker.input = input;
    datePicker.selectedIso = iso;
    datePicker.year = Number(fallback.slice(0, 4));
    datePicker.month = Number(fallback.slice(5, 7)) - 1;
    datePicker.element.hidden = false;
    renderDatePicker();
  }

  function initDatePicker() {
    const picker = document.createElement("div");
    picker.className = "date-picker"; picker.hidden = true; picker.setAttribute("role", "dialog"); picker.setAttribute("aria-label", "Výběr data");
    picker.innerHTML = `<div class="date-picker-head"><button type="button" class="date-picker-prev" aria-label="Předchozí měsíc">‹</button><select class="date-picker-month" aria-label="Měsíc">${monthNames.map((name, index) => `<option value="${index}">${name}</option>`).join("")}</select><input class="date-picker-year" type="text" inputmode="numeric" maxlength="4" aria-label="Rok"><button type="button" class="date-picker-next" aria-label="Následující měsíc">›</button></div><div class="date-picker-week"><span>Po</span><span>Út</span><span>St</span><span>Čt</span><span>Pá</span><span>So</span><span>Ne</span></div><div class="date-picker-days"></div><p class="date-picker-hint">Rok lze přepsat přímo čtyřmi číslicemi.</p>`;
    document.body.append(picker); datePicker.element = picker;
    picker.querySelector(".date-picker-prev").addEventListener("click", () => moveCalendarMonth(-1));
    picker.querySelector(".date-picker-next").addEventListener("click", () => moveCalendarMonth(1));
    picker.querySelector(".date-picker-month").addEventListener("change", (event) => { datePicker.month = Number(event.target.value); renderDatePicker(); });
    const yearInput = picker.querySelector(".date-picker-year");
    yearInput.addEventListener("input", () => {
      if (/^\d{4}$/.test(yearInput.value) && Number(yearInput.value) >= 1000) { datePicker.year = Number(yearInput.value); renderDatePicker(); yearInput.focus(); yearInput.select(); }
    });
    document.addEventListener("pointerdown", (event) => {
      if (datePicker.input && !picker.contains(event.target) && !event.target.closest?.(".date-trigger")) closeDatePicker();
    });
    document.addEventListener("keydown", (event) => { if (event.key === "Escape" && datePicker.input) closeDatePicker(); });
    window.addEventListener("resize", () => datePicker.input && positionDatePicker());
  }

  function decorateDateInput(input) {
    input.type = "text"; input.inputMode = "numeric"; input.maxLength = 10; input.placeholder = "DD.MM.RRRR"; input.autocomplete = "off"; input.classList.add("date-input");
    const wrapper = document.createElement("span"); wrapper.className = "date-editor";
    const parent = input.parentNode;
    if (parent) parent.insertBefore(wrapper, input);
    wrapper.append(input);
    const trigger = document.createElement("button"); trigger.type = "button"; trigger.className = "date-trigger"; trigger.textContent = "▦"; trigger.title = "Otevřít kalendář"; trigger.setAttribute("aria-label", "Otevřít kalendář"); trigger.disabled = input.disabled;
    trigger.addEventListener("click", () => openDatePicker(input)); wrapper.append(trigger);
    input.addEventListener("input", () => {
      input.setCustomValidity(""); input.classList.remove("invalid-date");
      const iso = core.parseDateDisplay(input.value);
      if (iso && datePicker.input === input) { datePicker.selectedIso = iso; datePicker.year = Number(iso.slice(0, 4)); datePicker.month = Number(iso.slice(5, 7)) - 1; renderDatePicker(); }
    });
    input.addEventListener("keydown", (event) => { if (event.altKey && event.key === "ArrowDown") { event.preventDefault(); openDatePicker(input); } });
    return wrapper;
  }

  function invalidDate(input) {
    const message = "Zadejte platné datum ve formátu DD.MM.RRRR (např. 15.03.2016).";
    input.setCustomValidity(message); input.classList.add("invalid-date"); input.reportValidity(); toast(message, 6000);
  }

  function statementFilename(statement, extension = "gpc") {
    return `${statement.account.number}_${statement.periodEnd.slice(0, 7)}_${String(statement.statementNumber).padStart(3, "0")}.${extension}`;
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    state.activeObjectUrls.add(url);
    const anchor = document.createElement("a");
    anchor.href = url; anchor.download = filename; document.body.append(anchor); anchor.click(); anchor.remove();
    setTimeout(() => { URL.revokeObjectURL(url); state.activeObjectUrls.delete(url); }, 2000);
  }

  function importErrorMessage(file, error) {
    const detail = error?.message || String(error);
    const stage = error?.stage ? ` [${error.stage}]` : "";
    if (error?.code === "NO_TEXT") return `${file.name}: PDF nemá čitelný text${stage}. Proveďte OCR v NAPS2 a načtěte soubor znovu.`;
    if (error?.code === "BANK_UNSUPPORTED") return `${file.name}: banka nebo záhlaví výpisu nebyly rozpoznány${stage}. Textová vrstva PDF je čitelná.`;
    if (error?.code === "FORMAT") return `${file.name}: text PDF byl přečten, ale chybí údaje potřebné k vytvoření výpisu${stage}. ${detail}`;
    if (error?.name === "InvalidPDFException" || /invalid pdf|corrupt|poškozen/i.test(detail)) return `${file.name}: dokument je poškozený nebo není platným PDF.`;
    if (error?.name === "PasswordException") return `${file.name}: PDF je chráněno heslem a nelze je přečíst.`;
    if (error?.name === "QuotaExceededError" || /memory|allocation|quota|space/i.test(detail)) return `${file.name}: není dostatek paměti nebo místa v lokálním úložišti.`;
    if (/arraybuffer|read|load|missing pdf/i.test(detail)) return `${file.name}: PDF soubor nelze přečíst.`;
    return `${file.name}: při zpracování vznikla chyba — ${detail}`;
  }

  function parserForPages(pageItems) {
    if (csob?.matchesDocument(pageItems)) return csob;
    if (rb?.matchesDocument(pageItems)) return rb;
    if (kb?.matchesDocument(pageItems)) return kb;
    const bankText = pageItems.slice(0, 3).flat().map((item) => item?.str || "").join(" ");
    if (csas?.matchesDocument(pageItems) || /GIBACZPX|\bERSTE\s+Premier\b/i.test(bankText)) return csas;
    return null;
  }

  function reportForResult(file, result, extraIssues = []) {
    const statements = result?.statements || []; const transactions = statements.flatMap((statement) => statement.transactions || []);
    const issues = [...extraIssues];
    statements.forEach((statement) => statement.validation?.issues?.forEach((issue) => issues.push(issue.message)));
    if (result?.unrecognizedPages?.length) issues.push(`Nerozpoznané strany: ${result.unrecognizedPages.join(", ")}`);
    const reviewCount = transactions.filter((tx) => tx.reviewStatus === "needs-review" || !tx.bookingDate || tx.confidence < 0.7).length;
    const balanceDifferenceMinor = statements.reduce((sum, statement) => {
      if (![statement.openingBalanceMinor, statement.closingBalanceMinor].every(Number.isSafeInteger)) return sum;
      const included = (statement.transactions || []).filter((tx) => tx.included !== false);
      const movement = included.reduce((total, tx) => total + (Number.isSafeInteger(tx.amountMinor) ? tx.amountMinor : 0), 0);
      return sum + statement.openingBalanceMinor + movement - statement.closingBalanceMinor;
    }, 0);
    return { fileName: file.name, bank: result?.bank || "", account: statements[0] ? maskedAccount(statements[0]) : "", statementCount: statements.length,
      transactionCount: transactions.length, successCount: Math.max(0, transactions.length - reviewCount), reviewCount, balanceDifferenceMinor,
      partialStatementCount: statements.filter((statement) => statement.recognitionStatus === "partial" || !statement.validation?.valid).length,
      issues: [...new Set(issues)].slice(0, 100) };
  }

  function importSummary(added, reports, failures) {
    const reviewStatements = reports.reduce((sum, report) => sum + (report.issues.length || report.reviewCount ? report.statementCount || 1 : 0), 0);
    const reviewItems = reports.reduce((sum, report) => sum + report.reviewCount, 0);
    const hasBalance = reports.some((report) => report.issues.some((item) => /Nesouhlas[ií].*z[uů]statek|rozd[ií]l.*z[uů]stat/i.test(item)));
    const missingDates = reports.reduce((sum, report) => sum + report.issues.filter((item) => /chybí datum/i.test(item)).length, 0);
    if (failures.some((item) => item.code === "NO_TEXT")) return { text: failures.find((item) => item.code === "NO_TEXT").message, timeout: 8000, level: "warning" };
    if (!added) return { text: failures[0]?.message || "PDF se nepodařilo načíst. Podrobnosti jsou v protokolu zpracování.", timeout: 9000, level: "error" };
    if (reports.some((report) => report.partialStatementCount)) return { text: "Neúplně rozpoznáno — vyžaduje kontrolu.", timeout: 7500, level: "warning" };
    if (hasBalance) return { text: "Nesouhlasí konečný zůstatek výpisu.", timeout: 7000, level: "error" };
    if (missingDates) return { text: `U ${missingDates} ${missingDates === 1 ? "položky chybí datum" : "položek chybí datum"}.`, timeout: 7000, level: "warning" };
    if (added === 1 && reports.length === 1 && failures.length === 0) return { text: "Všechny položky výpisu byly úspěšně načteny.", timeout: 4200, level: "info" };
    if (reports.length > 1 || added > 1) return { text: `Načteno ${added} výpisů.${reviewStatements ? ` ${reviewStatements} vyžadují kontrolu.` : ""}`, timeout: reviewStatements ? 6500 : 3200, level: reviewStatements ? "warning" : "info" };
    if (reviewItems) return { text: `Výpis byl načten, ale ${reviewItems} ${reviewItems === 1 ? "položka vyžaduje" : "položky vyžadují"} kontrolu.`, timeout: 6500, level: "warning" };
    if (reviewStatements || failures.length) return { text: "Neúplně rozpoznáno — vyžaduje kontrolu.", timeout: 6500, level: "warning" };
    return { text: "Všechny položky výpisu byly úspěšně načteny.", timeout: 3200, level: "info" };
  }

  async function acceptImportedStatement(statement, fileId, fileName) {
    statement.sourceFileId = fileId; statement.sourceFileName = fileName;
    statement.fingerprint = workspace.fingerprint(statement); statement.identityKey = workspace.identityKey(statement);
    // A statement in the trash must not block importing the original PDF again.
    const duplicate = state.statements.find((item) => item.location !== "trash" && (item.fingerprint === statement.fingerprint || item.identityKey === statement.identityKey));
    if (duplicate) {
      const decision = await choiceDialog("Možný duplicitní výpis", `Výpis ${statement.account.number}/${statement.account.bankCode}, období ${displayDate(statement.periodStart)}–${displayDate(statement.periodEnd)}, č. ${statement.statementNumber} již existuje.`, [
        { label: "Zrušit import", value: "skip" }, { label: "Otevřít existující", value: "open" }, { label: "Vytvořit samostatnou kopii", value: "copy", className: "primary" }
      ]);
      if (decision === "open") {
        state.location = duplicate.location; state.selectedStatementId = duplicate.id; state.selectedTransactionId = duplicate.transactions[0]?.id || null; return false;
      }
      if (decision !== "copy") return false;
      statement.duplicateOf = duplicate.id;
    }
    workspace.normalizeStatement(statement, { forceNewId: true });
    const savedProfile = accountProfileFor(statement);
    const isRb = statement.account?.bankCode === "5500" || /Raiffeisen/i.test(statement.bank || "");
    const isCsob = statement.account?.bankCode === "0300" || /^ČSOB/i.test(statement.bank || "");
    statement.exportFormat = statement.supportsSta === false ? "gpc" : savedProfile?.exportFormat || state.lastExportFormat;
    statement.gpcProfile = savedProfile?.gpcProfile || (isCsob || statement.currency === "EUR" ? "extended" : "basic");
    const isKb = statement.account?.bankCode === "0100" || /Komer[cč]n[ií]/i.test(statement.bank || "");
    statement.moneyProfile = savedProfile?.moneyProfile || (isCsob ? "ČSOB / GPC" : isRb ? "Raiffeisenbank / GPC nebo MultiCash" : isKb ? "Komerční banka / MultiCash" : "Česká spořitelna / MultiCash");
    statement.staProfile = savedProfile?.staProfile || (isCsob ? "" : isRb ? "Raiffeisenbank MultiCash MT940 v4" : isKb ? "Komerční banka ProfiBanka MT940" : "Česká spořitelna MT940 3.2");
    if (savedProfile) { statement.iban ||= savedProfile.iban || ""; statement.bic ||= savedProfile.bic || ""; }
    statement.exportFormats = { gpc: statement.exportFormat === "gpc", sta: statement.exportFormat === "sta" };
    recalculate(statement); state.statements.push(statement); return true;
  }

  async function loadPdfFiles(fileList) {
    const files = Array.from(fileList || []).filter((file) => file.type === "application/pdf" || /\.pdf$/i.test(file.name));
    if (!files.length) { toast("Vyberte alespoň jeden PDF soubor."); return; }
    if (state.importInProgress) { toast("Probíhá jiný import. Počkejte prosím na jeho dokončení.", 6000); return; }
    state.importInProgress = true;
    const addButton = $("#add-pdf-button");
    if (addButton) addButton.disabled = true;
    showWorkspace();
    const failures = []; const reports = []; const addedStatementIds = []; let added = 0;
    for (let fileIndex = 0; fileIndex < files.length; fileIndex += 1) {
      const file = files[fileIndex]; let pdfDoc = null; let stage = "PDF-READ";
      try {
        showProgress(`Otevírám ${file.name}`, (fileIndex / files.length) * 100);
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (!bytes.byteLength) throw Object.assign(new Error("Prázdný soubor"), { code: "READ" });
        pdfDoc = await globalThis.pdfjsLib.getDocument({ data: bytes.slice(), disableFontFace: true, useWorkerFetch: false }).promise;
        stage = "PDF-TEXT";
        const pageItems = []; let textItems = 0;
        for (let pageNumber = 1; pageNumber <= pdfDoc.numPages; pageNumber += 1) {
          const page = await pdfDoc.getPage(pageNumber); const content = await page.getTextContent();
          pageItems.push(content.items); textItems += content.items.length; page.cleanup?.();
          showProgress(`${file.name}: strana ${pageNumber} z ${pdfDoc.numPages}`, ((fileIndex + pageNumber / pdfDoc.numPages) / files.length) * 100);
        }
        if (!textItems) throw Object.assign(new Error("Bez textové vrstvy"), { code: "NO_TEXT" });
        stage = "BANK-DETECTION";
        const parser = parserForPages(pageItems);
        if (!parser) throw Object.assign(new Error("Nepodporované nebo neúplné záhlaví bankovního výpisu."), { code: "BANK_UNSUPPORTED" });
        stage = "PARSER";
        const result = parser.parseExtractedPages(pageItems, { fileName: file.name });
        if (!result.statements.length) {
          const labels = { period: "období", account: "číslo účtu", statementNumber: "číslo výpisu" };
          const missing = Object.entries(result.recognitionDiagnostics || {}).filter(([, count]) => count).map(([key]) => labels[key]);
          throw Object.assign(new Error(`Chybí rozpoznatelné: ${missing.join(", ") || "záhlaví výpisu"}.`), { code: "FORMAT", bank: result.bank });
        }
        const fileId = `pdf-${core.hashBytes(bytes)}-${bytes.byteLength}`; const isNewFile = !state.files.has(fileId);
        if (isNewFile) state.files.set(fileId, { id: fileId, name: file.name, bytes, pdfDoc: null, pdfDocPromise: null });
        for (const statement of result.statements) {
          if (await acceptImportedStatement(statement, fileId, file.name)) { added += 1; addedStatementIds.push(statement.id); }
        }
        reports.push(reportForResult(file, result));
        if (!state.statements.some((statement) => statement.sourceFileId === fileId)) {
          const unused = state.files.get(fileId); await unused?.pdfDoc?.destroy?.().catch(() => {}); state.files.delete(fileId);
        }
        await pdfDoc.destroy(); pdfDoc = null;
      } catch (error) {
        error.stage ||= stage;
        const message = importErrorMessage(file, error); failures.push({ code: error?.code || "ERROR", message });
        reports.push({ fileName: file.name, bank: error?.bank || "", account: "", statementCount: 0, transactionCount: 0, successCount: 0, reviewCount: 0, balanceDifferenceMinor: 0, issues: [message] }); console.error(error);
        if (pdfDoc) await pdfDoc.destroy().catch(() => {});
      }
    }
    els["pdf-input"].value = ""; hideProgress(); state.importInProgress = false;
    if (addButton) addButton.disabled = false;
    const first = state.statements.find((item) => item.id === addedStatementIds[0]) || state.statements.find((item) => item.id === state.selectedStatementId) || state.statements.find((item) => item.location === "current") || state.statements[0];
    if (first) { state.location = first.location; state.selectedStatementId = first.id; state.selectedTransactionId = first.transactions[0]?.id || null; }
    state.history = []; state.future = []; state.statementPage = 1; renderAll(); scheduleSave();
    state.processingReports = reports;
    const summary = importSummary(added, reports, failures); toast(summary.text, summary.timeout, summary.level);
  }

  function statusFor(statement) {
    if (!statement.validation.valid) return "error";
    if (statement.validation.issues.some((issue) => issue.level === "warning")) return "warning";
    return "ok";
  }

  function isRaiffeisenStatement(statement) {
    return statement?.account?.bankCode === "5500" || /Raiffeisen/i.test(statement?.bank || "");
  }

  function supportsSta(statement) { return statement?.supportsSta !== false; }

  function filteredStatements() {
    return workspace.filterStatements(state.statements, { location: state.location, query: state.statementQuery, year: state.statementYear });
  }

  async function statementActionMenu(statement) {
    const choices = [{ label: "Otevřít", value: "open", className: "primary" }, { label: "Zkontrolovat", value: "check" }];
    if (statement.location === "current") choices.push({ label: "Archivovat", value: "archive" });
    if (statement.location === "archive") choices.push({ label: "Obnovit do aktuálních", value: "restore" });
    if (statement.location !== "trash") { choices.push({ label: "Exportovat GPC", value: "export" }); if (supportsSta(statement)) choices.push({ label: "Exportovat STA", value: "export-sta" }); choices.push({ label: "Smazat", value: "delete", className: "danger" }); }
    else { choices.push({ label: "Obnovit", value: "trash-restore" }); choices.push({ label: "Trvale smazat", value: "permanent", className: "danger" }); }
    choices.push({ label: "Zrušit", value: "cancel" });
    const action = await choiceDialog("Akce s výpisem", `${statement.bank}\n${statement.account.number}/${statement.account.bankCode}\n${displayDate(statement.periodStart)}–${displayDate(statement.periodEnd)} · č. ${statement.statementNumber}`, choices);
    if (action === "open") selectStatement(statement);
    if (action === "check") { selectStatement(statement); requestAnimationFrame(() => els["validation-panel"].scrollIntoView({ behavior: "smooth", block: "center" })); }
    if (action === "archive") moveStatements([statement.id], "archive");
    if (action === "restore") moveStatements([statement.id], "current");
    if (action === "trash-restore") restoreTrashStatements([statement.id]);
    if (action === "export") exportOne(statement);
    if (action === "export-sta") exportStaOne(statement);
    if (action === "delete") deleteStatementsToTrash([statement.id]);
    if (action === "permanent") permanentDeleteStatements([statement.id]);
  }

  function selectStatement(statement) {
    state.location = statement.location; state.selectedStatementId = statement.id;
    state.selectedTransactionId = statement.transactions[0]?.id || null; state.pdfViewerPage = null; state.checkedRows.clear(); state.history = []; state.future = [];
    renderAll();
  }

  function renderStatementList() {
    const locationCounts = workspace.counts(state.statements);
    $$('[data-count]').forEach((item) => { item.textContent = locationCounts[item.dataset.count] || 0; });
    $$('.workspace-tabs button').forEach((button) => button.classList.toggle("active", button.dataset.location === state.location));
    const years = [...new Set(state.statements.filter((item) => item.location === state.location).map((item) => String(item.periodEnd || "").slice(0, 4)).filter(Boolean))].sort().reverse();
    const currentYearValue = state.statementYear;
    els["statement-year"].replaceChildren(new Option("Všechny roky", ""), ...years.map((year) => new Option(year, year)));
    els["statement-year"].value = years.includes(currentYearValue) ? currentYearValue : "";
    if (!years.includes(currentYearValue)) state.statementYear = "";
    const filtered = filteredStatements();
    const page = workspace.paginate(filtered, state.statementPage, 20); state.statementPage = page.page;
    const nodes = []; let lastGroup = "";
    page.items.forEach((statement) => {
      if (state.location === "archive") {
        const group = workspace.archivePath(statement).slice(0, 4).join(" / ");
        if (group !== lastGroup) { const heading = document.createElement("div"); heading.className = "archive-group"; heading.textContent = group; nodes.push(heading); lastGroup = group; }
      }
      const button = document.createElement("div");
      button.className = `statement-item${statement.id === state.selectedStatementId ? " active" : ""}`;
      button.tabIndex = 0; button.setAttribute("role", "button");
      const checkbox = document.createElement("input"); checkbox.type = "checkbox"; checkbox.checked = state.selectedStatements.has(statement.id); checkbox.setAttribute("aria-label", "Vybrat výpis");
      checkbox.addEventListener("click", (event) => event.stopPropagation()); checkbox.addEventListener("change", () => { checkbox.checked ? state.selectedStatements.add(statement.id) : state.selectedStatements.delete(statement.id); renderBulkState(); });
      const menu = document.createElement("button"); menu.type = "button"; menu.className = "item-menu"; menu.textContent = "⋮"; menu.title = "Akce";
      menu.addEventListener("click", (event) => { event.stopPropagation(); statementActionMenu(statement); });
      const periodLabel = String(statement.periodEnd || "").slice(0, 7) || "období neuvedeno";
      button.innerHTML = `<i class="status-dot ${statusFor(statement)}"></i><strong>${periodLabel} · č. ${statement.statementNumber || "—"}</strong><span>${statement.bank} · ${statement.account.number}/${statement.account.bankCode} · ${statement.currency || ""}</span><em>${statement.transactions.length} položek · ${statement.location === "current" ? "aktuální" : statement.location === "archive" ? `archivováno ${statement.archivedAt ? new Date(statement.archivedAt).toLocaleDateString("cs-CZ") : ""}` : "v koši"}</em>`;
      button.prepend(checkbox); button.append(menu); button.addEventListener("click", () => selectStatement(statement));
      button.addEventListener("keydown", (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); selectStatement(statement); } }); nodes.push(button);
    });
    if (!page.items.length) { const empty = document.createElement("div"); empty.className = "archive-group"; empty.textContent = "Žádné výpisy v tomto oddílu."; nodes.push(empty); }
    els["statement-list"].replaceChildren(...nodes);
    els["page-label"].textContent = `${page.page} / ${page.pageCount} · ${page.total}`;
    els["page-prev"].disabled = page.page <= 1; els["page-next"].disabled = page.page >= page.pageCount;
    renderBulkState();
  }

  function renderHeader() {
    const statement = selectedStatement();
    if (!statement) return;
    els["statement-bank"].textContent = `${statement.bank} · ${statement.sourceFileName || "uložený projekt"}`;
    els["statement-title"].textContent = `Výpis ${statement.statementNumber || "—"} — ${displayDate(statement.periodStart) || "datum neuvedeno"} až ${displayDate(statement.periodEnd) || "datum neuvedeno"}`;
    const values = {
      owner: statement.owner, account: accountDisplay(statement.account), bankCode: statement.account.bankCode,
      currency: statement.currency, iban: statement.iban || "", bic: statement.bic || "",
      statementNumber: statement.statementNumber, periodStart: displayDate(statement.periodStart), periodEnd: displayDate(statement.periodEnd),
      openingBalanceMinor: displayMinor(statement.openingBalanceMinor), totalCreditMinor: displayMinor(statement.totalCreditMinor),
      totalDebitMinor: displayMinor(statement.totalDebitMinor), closingBalanceMinor: displayMinor(statement.closingBalanceMinor),
      declaredCreditCount: Number.isSafeInteger(statement.declaredCreditCount) ? statement.declaredCreditCount : "",
      declaredDebitCount: Number.isSafeInteger(statement.declaredDebitCount) ? statement.declaredDebitCount : ""
    };
    const readOnly = isReadOnly(statement);
    $$('[data-header-field]').forEach((input) => {
      input.value = values[input.dataset.headerField] ?? ""; input.disabled = readOnly;
      const trigger = input.closest(".date-editor")?.querySelector(".date-trigger"); if (trigger) trigger.disabled = readOnly;
    });
    $(".content").classList.toggle("readonly-mode", readOnly);
    els["readonly-banner"].hidden = statement.location !== "archive" || !readOnly;
    $("#archive-statement-button").hidden = statement.location !== "current";
    $("#restore-statement-button").hidden = statement.location === "current";
    $("#restore-statement-button").textContent = statement.location === "trash" ? "Obnovit" : "Obnovit do aktuálních";
    $("#unlock-statement-button").hidden = statement.location !== "archive" || !readOnly;
    $("#delete-statement-button").hidden = statement.location === "trash";
    $("#permanent-delete-button").hidden = statement.location !== "trash";
    ["add-row-button", "duplicate-row-button", "delete-row-button", "mark-reviewed-button"].forEach((id) => { $("#" + id).disabled = readOnly; });
    els["format-gpc"].checked = statement.exportFormat !== "sta";
    els["format-sta"].checked = statement.exportFormat === "sta";
    els["format-gpc"].disabled = statement.location === "trash";
    els["format-sta"].disabled = statement.location === "trash" || !supportsSta(statement);
    els["format-sta"].closest("label").hidden = !supportsSta(statement);
    els["export-gpc-button"].hidden = statement.exportFormat === "sta";
    els["export-sta-button"].hidden = statement.exportFormat !== "sta" || !supportsSta(statement);
  }

  function renderValidation() {
    const statement = selectedStatement();
    if (!statement) return;
    const cards = [];
    if (statement.recognitionStatus === "partial") cards.push({ level: "warning", title: "Neúplně rozpoznáno — vyžaduje kontrolu.", text: "Doplňte nebo opravte označené údaje. Export zůstává vypnutý, dokud povinné kontroly neprojdou." });
    const balanceOk = statement.openingBalanceMinor + statement.validation.credit - statement.validation.debit === statement.closingBalanceMinor;
    if (statement.validation.statusMessage) cards.push({ level: "ok", title: statement.validation.statusMessage,
      text: `Příchozí ${statement.validation.creditCount}/${statement.declaredCreditCount} · Odchozí ${statement.validation.debitCount}/${statement.declaredDebitCount} · Celkem ${statement.validation.transactionCount}` });
    else cards.push({ level: balanceOk ? "ok" : "error", title: balanceOk ? "OK — zůstatek souhlasí" : "Chyba — zůstatek", text: `${core.formatMinor(statement.openingBalanceMinor, statement.currency)} + ${core.formatMinor(statement.validation.credit, statement.currency)} − ${core.formatMinor(statement.validation.debit, statement.currency)} = ${core.formatMinor(statement.closingBalanceMinor, statement.currency)}` });
    if (!statement.validation.issues.length && !statement.validation.statusMessage) cards.push({ level: "ok", title: "OK — bez dalších chyb", text: `${statement.transactions.length} položek bylo zkontrolováno` });
    statement.validation.issues.forEach((issue) => cards.push({ level: issue.level,
      title: issue.level === "error" ? "Chyba" : issue.code === "credit-card-minimum-payment" ? "Upozornění" : "Zkontrolovat", text: issue.message }));
    els["validation-panel"].innerHTML = cards.map((card) => `<div class="validation-card ${card.level}"><strong>${escapeHtml(card.title)}</strong><span>${escapeHtml(card.text)}</span></div>`).join("");
    const blocksExport = validationBlocksExport(statement.validation, statement);
    els["export-gpc-button"].disabled = blocksExport || statement.location === "trash";
    els["export-sta-button"].disabled = blocksExport || statement.location === "trash" || !supportsSta(statement);
    els["expert-export-button"].hidden = true;
  }

  function isCreditCardAdvisoryIssue(issue, statement = null) {
    if (!issue) return false;
    if (issue.blocksExport === false) return true;
    if (statement?.statementKind !== "credit-card") return false;
    return /^credit-card-(?:limit|minimum|repayment|principal|interest)/i.test(String(issue.code || ""));
  }

  function validationBlocksExport(validation, statement = null) {
    if (Array.isArray(validation?.blockingErrors)) return validation.blockingErrors.some((issue) => issue.level === "error" && !isCreditCardAdvisoryIssue(issue, statement));
    const issues = Array.isArray(validation?.issues) ? validation.issues : [];
    if (issues.some((issue) => issue.level === "error" && !isCreditCardAdvisoryIssue(issue, statement))) return true;
    // Compatibility fallback for older saved projects whose validator did
    // not yet persist issue arrays.
    return !issues.length && validation?.valid === false;
  }

  function assertStatementExportable(statement) {
    recalculate(statement);
    if (!validationBlocksExport(statement.validation, statement)) return;
    const messages = (statement.validation.blockingErrors || statement.validation.issues || [])
      .filter((issue) => issue.level === "error" && !isCreditCardAdvisoryIssue(issue, statement)).map((issue) => issue.message);
    throw new Error(messages.length ? `Export nelze provést: ${messages.join(" ")}` : "Export nelze provést, protože povinné kontroly neprošly.");
  }

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
  }

  const editableColumns = ["bookingDate", "amountMinor", "currency", "type", "counterAccount", "bankCode", "counterpartyName", "transactionDescription", "accountingDescription", "paymentMessage", "vs", "ks", "ss"];

  function visibleTransactions() {
    const statement = selectedStatement();
    if (!statement) return [];
    const query = els["search-input"].value.trim().toLocaleLowerCase("cs");
    let list = statement.transactions.map((tx, sourceIndex) => ({ tx, sourceIndex }));
    if (query) list = list.filter(({ tx }) => [tx.bookingDate, tx.valueDate, displayMinor(tx.amountMinor), tx.type,
      accountDisplay(tx.counterAccount, true), tx.counterpartyName, tx.transactionDescription,
      tx.currency, tx.vs, tx.ks, tx.ss, tx.accountingDescription, tx.paymentMessage, tx.additionalInformation].join(" ").toLocaleLowerCase("cs").includes(query));
    const sort = els["sort-select"].value;
    if (sort !== "source") list.sort((a, b) => {
      if (sort === "date-asc") return a.tx.bookingDate.localeCompare(b.tx.bookingDate);
      if (sort === "date-desc") return b.tx.bookingDate.localeCompare(a.tx.bookingDate);
      if (sort === "amount-asc") return a.tx.amountMinor - b.tx.amountMinor;
      if (sort === "amount-desc") return b.tx.amountMinor - a.tx.amountMinor;
      return 0;
    });
    return list;
  }

  function inputCell(tx, field, value, className = "") {
    const td = document.createElement("td");
    const input = document.createElement("input");
    const isDate = field.includes("Date");
    input.type = "text";
    input.value = isDate ? displayDate(value) : value ?? "";
    input.className = className;
    input.dataset.txId = tx.id; input.dataset.field = field;
    input.disabled = isReadOnly();
    input.addEventListener("focus", () => { state.selectedTransactionId = tx.id; selectRowVisual(tx.id); renderPdfForSelection(); });
    input.addEventListener("change", onCellChange);
    input.addEventListener("paste", onGridPaste);
    td.append(isDate ? decorateDateInput(input) : input); return td;
  }

  function renderTable() {
    const statement = selectedStatement();
    const tbody = els["transaction-table"].querySelector("tbody");
    tbody.innerHTML = "";
    if (!statement) return;
    const visible = visibleTransactions();
    if (!visible.length) { tbody.innerHTML = '<tr class="empty-row"><td colspan="17">Žádné položky odpovídající filtru.</td></tr>'; return; }
    visible.forEach(({ tx, sourceIndex }, viewIndex) => {
      const tr = document.createElement("tr");
      tr.dataset.txId = tx.id;
      if (tx.id === state.selectedTransactionId) tr.classList.add("selected");
      if (tx.included === false) tr.classList.add("excluded");
      tr.addEventListener("click", (event) => { if (!event.target.matches('input[type="checkbox"]')) { state.selectedTransactionId = tx.id; selectRowVisual(tx.id); renderPdfForSelection(); } });
      const numberTd = document.createElement("td"); numberTd.className = "row-number";
      const currentNumber = viewIndex + 1; const originalNumber = sourceIndex + 1;
      numberTd.innerHTML = `<span class="row-number-main">${currentNumber}</span>${currentNumber !== originalNumber ? `<span class="row-number-original">pův. ${originalNumber}</span>` : ""}`;
      numberTd.title = currentNumber === originalNumber ? `Položka č. ${originalNumber}` : `Pozice ve výběru ${currentNumber}; původní položka č. ${originalNumber}`;
      tr.append(numberTd);
      const selectTd = document.createElement("td"); selectTd.className = "check";
      const select = document.createElement("input"); select.type = "checkbox"; select.checked = state.checkedRows.has(tx.id); select.disabled = isReadOnly(statement);
      select.addEventListener("change", () => { select.checked ? state.checkedRows.add(tx.id) : state.checkedRows.delete(tx.id); }); selectTd.append(select); tr.append(selectTd);
      const stateTd = document.createElement("td");
      const include = document.createElement("input"); include.type = "checkbox"; include.checked = tx.included !== false; include.title = "Zahrnout do exportu"; include.disabled = isReadOnly(statement);
      include.addEventListener("change", () => { if (isReadOnly(statement)) return; snapshot(); tx.included = include.checked; recalculate(statement); renderAll(); scheduleSave(); });
      const pill = document.createElement("span"); pill.className = `status-pill${tx.editedFields?.length ? " edited" : ""}`; pill.textContent = tx.reviewed ? "✓" : tx.editedFields?.length ? "Upr." : "—";
      stateTd.append(include, " ", pill); tr.append(stateTd);
      tr.append(inputCell(tx, "bookingDate", tx.bookingDate));
      tr.append(inputCell(tx, "amountMinor", displayMinor(tx.amountMinor), "amount"));
      tr.append(inputCell(tx, "currency", tx.currency || statement.currency));
      tr.append(inputCell(tx, "type", tx.type, "wide"));
      tr.append(inputCell(tx, "counterAccount", accountDisplay(tx.counterAccount)));
      tr.append(inputCell(tx, "bankCode", tx.counterAccount?.bankCode || tx.bankCode));
      tr.append(inputCell(tx, "counterpartyName", tx.counterpartyName, "wide"));
      tr.append(inputCell(tx, "transactionDescription", tx.transactionDescription, "wide"));
      tr.append(inputCell(tx, "accountingDescription", tx.accountingDescription, "wide"));
      tr.append(inputCell(tx, "paymentMessage", tx.paymentMessage, "wide"));
      tr.append(inputCell(tx, "vs", tx.vs)); tr.append(inputCell(tx, "ks", tx.ks)); tr.append(inputCell(tx, "ss", tx.ss));
      const pageTd = document.createElement("td"); pageTd.textContent = tx.sourcePage || "—"; tr.append(pageTd);
      tbody.append(tr);
    });
    els["table-footer"].textContent = `${visible.length} z ${statement.transactions.length} položek · Příjmy ${core.formatMinor(statement.validation.credit, statement.currency)} · Výdaje ${core.formatMinor(statement.validation.debit, statement.currency)}`;
  }

  async function goToTransactionNumber() {
    const statement = selectedStatement(); if (!statement) return;
    const number = Number(els["goto-item-input"].value);
    if (!Number.isInteger(number) || number < 1 || number > statement.transactions.length) {
      toast(`Zadejte číslo položky od 1 do ${statement.transactions.length}.`, 5000, "warning"); return;
    }
    const target = statement.transactions[number - 1];
    if (!visibleTransactions().some(({ tx }) => tx.id === target.id)) {
      const clear = await choiceDialog("Položka je skryta", `Položka č. ${number} je skryta aktuálním filtrem. Chcete filtr zrušit?`, [
        { label: "Zrušit", value: false }, { label: "Zrušit filtr a přejít", value: true, className: "primary" }
      ]);
      if (!clear) return;
      els["search-input"].value = "";
    }
    state.selectedTransactionId = target.id; renderTable(); renderPdfForSelection();
    requestAnimationFrame(() => {
      const row = Array.from(els["transaction-table"].querySelectorAll("tbody tr")).find((item) => item.dataset.txId === target.id);
      if (!row) return;
      row.scrollIntoView({ block: "center", behavior: "smooth" }); row.classList.add("jump-highlight");
      row.querySelector("input:not([type=checkbox])")?.focus({ preventScroll: true });
      setTimeout(() => row.classList.remove("jump-highlight"), 2300);
    });
  }

  function selectRowVisual(txId) {
    els["transaction-table"].querySelectorAll("tbody tr").forEach((row) => row.classList.toggle("selected", row.dataset.txId === txId));
  }

  function applyCellValue(tx, field, raw) {
    if (["bookingDate", "valueDate"].includes(field)) {
      const iso = core.parseDateDisplay(raw);
      if (!iso) throw new Error("Neplatné datum. Použijte DD.MM.RRRR.");
      tx[field] = iso;
    } else if (field === "amountMinor") {
      const value = core.parseMoneyToMinor(raw);
      if (value === null) throw new Error("Neplatná částka");
      tx.amountMinor = value;
      tx.isZeroAmountTransaction = value === 0;
    } else if (field === "currency") {
      const currency = raw.trim().toUpperCase();
      if (!/^[A-Z]{3}$/.test(currency)) throw new Error("Měna musí mít tři písmena, např. EUR.");
      if (currency !== selectedStatement().currency) throw new Error("Měna pohybu musí odpovídat měně výpisu. Změňte měnu v záhlaví výpisu.");
      tx.currency = currency;
    } else if (field === "counterAccount") {
      const parsed = core.splitAccount(`${raw}${String(raw).includes("/") ? "" : `/${tx.counterAccount?.bankCode || tx.bankCode || "0000"}`}`);
      if (!parsed.valid) throw new Error("Neplatné číslo protiúčtu");
      tx.counterAccount = parsed;
      tx.counterpartyAccount = parsed;
    } else if (field === "bankCode") {
      if (!/^\d{0,4}$/.test(raw)) throw new Error("Kód banky musí mít nejvýše 4 číslice");
      tx.counterAccount ||= { prefix: "", number: "", bankCode: "" };
      tx.counterAccount.bankCode = raw;
      tx.bankCode = raw;
    } else if (["vs", "ks", "ss"].includes(field)) {
      const max = { vs: 10, ks: 4, ss: 10 }[field];
      if (!new RegExp(`^\\d{0,${max}}$`).test(raw)) throw new Error(`${field.toUpperCase()} musí obsahovat nejvýše ${max} číslic`);
      tx[field] = raw;
      tx[{ vs: "variableSymbol", ks: "constantSymbol", ss: "specificSymbol" }[field]] = raw;
    } else {
      tx[field] = raw;
      if (field === "type") tx.transactionType = raw;
      if (field === "accountingDescription") tx.accountingDescriptionEdited = true;
    }
    tx.editedFields ||= [];
    if (!tx.editedFields.includes(field)) tx.editedFields.push(field);
  }

  function onCellChange(event) {
    const statement = selectedStatement();
    const tx = statement.transactions.find((item) => item.id === event.target.dataset.txId);
    try {
      if (isReadOnly(statement)) return;
      snapshot(); applyCellValue(tx, event.target.dataset.field, event.target.value); recalculate(statement); renderAll(); scheduleSave();
    } catch (error) {
      state.history.pop();
      if (["bookingDate", "valueDate"].includes(event.target.dataset.field)) invalidDate(event.target);
      else toast(error.message);
      updateUndoButtons();
    }
  }

  function onGridPaste(event) {
    const text = event.clipboardData?.getData("text/plain") || "";
    if (!text.includes("\t") && !/[\r\n]/.test(text.trim())) return;
    event.preventDefault();
    const statement = selectedStatement(); if (isReadOnly(statement)) return;
    const visible = visibleTransactions();
    const startRow = visible.findIndex(({ tx }) => tx.id === event.target.dataset.txId);
    const startCol = editableColumns.indexOf(event.target.dataset.field);
    if (startRow < 0 || startCol < 0) return;
    snapshot();
    try {
      text.trimEnd().split(/\r?\n/).forEach((line, rowOffset) => {
        const entry = visible[startRow + rowOffset]; if (!entry) return;
        line.split("\t").forEach((value, colOffset) => {
          const field = editableColumns[startCol + colOffset]; if (field) applyCellValue(entry.tx, field, value.trim());
        });
      });
      recalculate(statement); renderAll(); scheduleSave(); toast("Vložená data byla zpracována.");
    } catch (error) { restoreSnapshot(state.history.pop(), statement); toast(`Vložení selhalo: ${error.message}`); }
  }

  function onHeaderChange(event) {
    const statement = selectedStatement(); const field = event.target.dataset.headerField; const raw = event.target.value;
    if (isReadOnly(statement)) return;
    snapshot();
    try {
      if (field === "account") {
        const parsed = core.splitAccount(`${raw}/${statement.account.bankCode}`); if (!parsed.valid) throw new Error("Neplatné číslo účtu"); statement.account = parsed;
      } else if (field === "bankCode") {
        if (!/^\d{4}$/.test(raw)) throw new Error("Kód banky musí mít 4 číslice"); statement.account.bankCode = raw;
      } else if (field === "currency") {
        const currency = raw.trim().toUpperCase(); if (!/^[A-Z]{3}$/.test(currency)) throw new Error("Měna musí mít tři písmena, např. EUR.");
        statement.currency = currency; statement.transactions.forEach((tx) => { tx.currency = currency; });
      } else if (field === "iban") {
        const iban = raw.replace(/\s+/g, "").toUpperCase(); if (iban && !/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(iban)) throw new Error("Neplatný formát IBAN"); statement.iban = iban;
      } else if (field === "bic") {
        const bic = raw.replace(/\s+/g, "").toUpperCase(); if (bic && !/^[A-Z0-9]{8}([A-Z0-9]{3})?$/.test(bic)) throw new Error("BIC musí mít 8 nebo 11 znaků"); statement.bic = bic;
      } else if (["openingBalanceMinor", "closingBalanceMinor", "totalCreditMinor", "totalDebitMinor"].includes(field)) {
        const value = core.parseMoneyToMinor(raw); if (value === null) throw new Error("Neplatná částka"); statement[field] = field === "totalDebitMinor" ? Math.abs(value) : value;
      } else if (["declaredCreditCount", "declaredDebitCount"].includes(field)) {
        if (!/^\d+$/.test(raw.trim())) throw new Error("Počet pohybů musí být celé nezáporné číslo.");
        statement[field] = Number(raw); statement.countRecognition = "manual";
      } else if (["periodStart", "periodEnd"].includes(field)) {
        const iso = core.parseDateDisplay(raw); if (!iso) throw new Error("Neplatné datum. Použijte DD.MM.RRRR."); statement[field] = iso;
      } else statement[field] = raw;
      recalculate(statement); renderAll(); scheduleSave();
    } catch (error) {
      state.history.pop();
      if (["periodStart", "periodEnd"].includes(field)) invalidDate(event.target);
      else toast(error.message);
      updateUndoButtons();
    }
  }

  function updatePdfPageControls(pageCount, pageNumber) {
    const select = els["pdf-page-select"];
    if (!select) return;
    if (select.options.length !== pageCount) select.replaceChildren(...Array.from({ length: pageCount }, (_, index) => new Option(`Strana ${index + 1}`, String(index + 1))));
    select.value = String(pageNumber); select.disabled = pageCount < 1;
    els["pdf-page-prev"].disabled = pageNumber <= 1;
    els["pdf-page-next"].disabled = pageNumber >= pageCount;
  }

  async function renderPdfForSelection(requestedPage = null) {
    const statement = selectedStatement(); const tx = selectedTransaction();
    const source = statement && state.files.get(statement.sourceFileId);
    const token = ++state.renderToken;
    if (state.pdfRenderTask) {
      state.pdfRenderTask.cancel();
      state.pdfRenderTask = null;
    }
    if (!source || !(tx?.sourcePage || requestedPage) || !source.bytes?.byteLength) {
      els["pdf-page-label"].textContent = "PDF není připojeno";
      clearPdfCanvas(); return;
    }
    let pdfDoc; let page;
    try { pdfDoc = await ensurePdfDoc(source); }
    catch (error) { els["pdf-page-label"].textContent = "PDF nelze obnovit"; console.error(error); return; }
    try {
      const fallbackPage = tx?.sourcePage || 1;
      const targetPage = Math.min(pdfDoc.numPages, Math.max(1, Number(requestedPage || fallbackPage)));
      const highlightSelection = requestedPage === null && tx?.sourcePage === targetPage;
      page = await pdfDoc.getPage(targetPage); if (token !== state.renderToken) return;
      const scale = 1.35; const viewport = page.getViewport({ scale }); const canvas = els["pdf-canvas"]; const context = canvas.getContext("2d");
      canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
      const renderTask = page.render({ canvasContext: context, viewport }); state.pdfRenderTask = renderTask;
      try { await renderTask.promise; }
      catch (error) { if (error?.name === "RenderingCancelledException") return; throw error; }
      finally { if (state.pdfRenderTask === renderTask) state.pdfRenderTask = null; }
      if (token !== state.renderToken) return;
      state.pdfViewerPage = targetPage; updatePdfPageControls(pdfDoc.numPages, targetPage);
      els["pdf-page-label"].textContent = `Strana ${targetPage} z ${pdfDoc.numPages}`;
      requestAnimationFrame(() => {
        const highlight = els["pdf-highlight"];
        if (!highlightSelection || !Number.isFinite(tx?.sourceY)) { highlight.style.display = "none"; return; }
        const ratio = canvas.clientHeight / viewport.height;
        const top = 12 + Math.max(0, (viewport.height - tx.sourceY * scale - 14) * ratio);
        highlight.style.top = `${top}px`; highlight.style.display = "block";
      });
    } catch (error) {
      if (error?.name !== "RenderingCancelledException") { els["pdf-page-label"].textContent = "PDF nelze zobrazit"; console.error(error); }
    } finally {
      page?.cleanup?.();
      await pdfDoc.destroy().catch(() => {});
      state.livePdfDocuments.delete(pdfDoc);
    }
  }

  function navigatePdfPage(delta) {
    const current = Number(els["pdf-page-select"]?.value || state.pdfViewerPage || 1);
    renderPdfForSelection(current + delta);
  }

  function addRow() {
    const statement = selectedStatement(); if (!statement || isReadOnly(statement)) return; snapshot();
    const tx = {
      id: `manual-${Date.now()}`, bookingDate: statement.periodEnd, valueDate: statement.periodEnd,
      amountMinor: 0, currency: statement.currency, type: "", transactionType: "", transactionDescription: "", accountingDescription: "", counterpartyName: "", counterAccount: { prefix: "", number: "", bankCode: "" },
      bankCode: "", vs: "", ks: "", ss: "", paymentMessage: "", additionalInformation: "", sourcePage: null, sourceY: null,
      confidence: 1, included: false, reviewed: false, reviewStatus: "pending", isZeroAmountTransaction: true, editedFields: ["new"], original: null
    };
    statement.transactions.push(tx); state.selectedTransactionId = tx.id; recalculate(statement); renderAll(); scheduleSave();
  }

  function duplicateRows() {
    const statement = selectedStatement();
    if (isReadOnly(statement)) return;
    const ids = state.checkedRows.size ? [...state.checkedRows] : state.selectedTransactionId ? [state.selectedTransactionId] : [];
    if (!ids.length) return; snapshot();
    ids.forEach((id) => { const source = statement.transactions.find((tx) => tx.id === id); if (source) { const copy = core.clone(source); copy.id = `copy-${Date.now()}-${Math.random().toString(16).slice(2)}`; copy.editedFields = [...new Set([...(copy.editedFields || []), "duplicate"])]; statement.transactions.push(copy); state.selectedTransactionId = copy.id; } });
    recalculate(statement); renderAll(); scheduleSave();
  }

  function deleteRows() {
    const statement = selectedStatement(); const ids = state.checkedRows.size ? [...state.checkedRows] : state.selectedTransactionId ? [state.selectedTransactionId] : [];
    if (isReadOnly(statement)) return;
    if (!ids.length || !confirm(`Opravdu smazat ${ids.length} položek?`)) return;
    snapshot(); statement.transactions = statement.transactions.filter((tx) => !ids.includes(tx.id)); state.checkedRows.clear(); state.selectedTransactionId = statement.transactions[0]?.id || null; recalculate(statement); renderAll(); scheduleSave();
  }

  function markReviewed() {
    const statement = selectedStatement(); const ids = state.checkedRows.size ? state.checkedRows : new Set(statement.transactions.map((tx) => tx.id));
    if (isReadOnly(statement)) return;
    snapshot(); statement.transactions.forEach((tx) => { if (ids.has(tx.id)) tx.reviewed = true; }); renderAll(); scheduleSave();
  }

  function renderBulkState() {
    const filtered = filteredStatements();
    const selectedHere = filtered.filter((item) => state.selectedStatements.has(item.id));
    els["selected-statement-count"].textContent = `${state.selectedStatements.size} vybráno`;
    els["select-filtered-statements"].checked = filtered.length > 0 && selectedHere.length === filtered.length;
    els["select-filtered-statements"].indeterminate = selectedHere.length > 0 && selectedHere.length < filtered.length;
    $("#bulk-archive-button").hidden = state.location !== "current";
    $("#bulk-restore-button").hidden = state.location === "current";
    $("#bulk-delete-button").textContent = state.location === "trash" ? "Trvale smazat vybrané (Delete)" : "Smazat vybrané (Delete)";
    ["bulk-archive-button", "bulk-restore-button", "bulk-delete-button", "bulk-gpc-button", "bulk-sta-button", "bulk-zip-button"].forEach((id) => { $("#" + id).disabled = !state.selectedStatements.size; });
    $("#bulk-gpc-button").hidden = state.location === "trash"; $("#bulk-sta-button").hidden = state.location === "trash"; $("#bulk-zip-button").hidden = state.location === "trash";
    $("#empty-trash-button").hidden = state.location !== "trash" || !workspace.counts(state.statements).trash;
  }

  function reselectForLocation() {
    const selected = selectedStatement();
    if (!selected || selected.location !== state.location) {
      const next = workspace.filterStatements(state.statements, { location: state.location })[0] || null;
      state.selectedStatementId = next?.id || null; state.selectedTransactionId = next?.transactions[0]?.id || null;
    }
    state.statementPage = 1; state.history = []; state.future = [];
  }

  function moveStatements(ids, location) {
    const idSet = new Set(ids); const changed = state.statements.filter((item) => idSet.has(item.id) && item.location !== "trash");
    changed.forEach((item) => workspace.move(item, location)); state.selectedStatements.clear(); reselectForLocation(); renderAll(); scheduleSave();
    toast(`${changed.length} výpisů bylo ${location === "archive" ? "archivováno" : "obnoveno do aktuálních"}.`);
  }

  function restoreTrashStatements(ids) {
    const idSet = new Set(ids); const changed = state.statements.filter((item) => idSet.has(item.id) && item.location === "trash");
    changed.forEach((item) => workspace.restoreFromTrash(item)); state.selectedStatements.clear(); reselectForLocation(); renderAll(); scheduleSave();
    toast(`${changed.length} výpisů bylo obnoveno.`);
  }

  async function deleteStatementsToTrash(ids) {
    const items = state.statements.filter((item) => ids.includes(item.id) && item.location !== "trash"); if (!items.length) return;
    const sample = items[0];
    const message = items.length === 1
      ? `Účet: ${sample.account.number}/${sample.account.bankCode}\nObdobí: ${displayDate(sample.periodStart)}–${displayDate(sample.periodEnd)}\nVýpis č.: ${sample.statementNumber}\n\nDokument bude přesunut do koše.`
      : `${items.length} vybraných výpisů bude přesunuto do koše. Ostatní výpisy zůstanou beze změny.`;
    const decision = await choiceDialog("Přesunout do koše?", message, [{ label: "Zrušit", value: false }, { label: "Přesunout do koše", value: true, className: "danger" }]);
    if (!decision) return;
    items.forEach((item) => workspace.move(item, "trash")); cleanupUnusedFiles(); state.selectedStatements.clear(); reselectForLocation(); renderAll(); scheduleSave();
  }

  function cleanupUnusedFiles() {
    // Keep parsed rows in the trash, but release their large source PDF when no
    // current or archived statement still needs it.
    const used = new Set(state.statements.filter((item) => item.location !== "trash").map((item) => item.sourceFileId).filter(Boolean));
    for (const [id, file] of state.files) if (!used.has(id)) { releasePdfSource(file); state.files.delete(id); }
  }

  async function permanentDeleteStatements(ids, emptyAll = false) {
    const items = state.statements.filter((item) => ids.includes(item.id) && item.location === "trash"); if (!items.length) return;
    const decision = await choiceDialog(emptyAll ? "Vyprázdnit koš?" : "Trvale smazat?", `${items.length} výpisů a jejich lokálně uložená data budou nevratně odstraněna. Původní soubory ve Windows nebudou smazány.`, [{ label: "Zrušit", value: false }, { label: "Trvale smazat", value: true, className: "danger" }]);
    if (!decision) return;
    const idSet = new Set(items.map((item) => item.id)); state.statements = state.statements.filter((item) => !idSet.has(item.id)); cleanupUnusedFiles(); state.selectedStatements.clear(); reselectForLocation(); renderAll(); scheduleSave();
  }

  function openAccountSettings() {
    const statement = selectedStatement(); if (!statement) return;
    const profile = accountProfileFor(statement) || {};
    const isKb = statement.account?.bankCode === "0100" || /Komer[cč]n[ií]/i.test(statement.bank || "");
    const form = els["account-form"];
    const values = {
      owner: statement.owner, bank: statement.bank, accountPrefix: statement.account.prefix || "", accountNumber: statement.account.number,
      bankCode: statement.account.bankCode, iban: statement.iban || "", bic: statement.bic || "", currency: statement.currency,
      exportFormat: statement.exportFormat, moneyProfile: statement.moneyProfile || profile.moneyProfile || (isKb ? "Komerční banka / MultiCash" : "Česká spořitelna / MultiCash"),
      gpcProfile: statement.gpcProfile || profile.gpcProfile || "basic", staProfile: statement.staProfile || profile.staProfile || (isKb ? "Komerční banka ProfiBanka MT940" : "Česká spořitelna MT940 3.2")
    };
    Object.entries(values).forEach(([name, value]) => { if (form.elements[name]) form.elements[name].value = value; });
    const staOption = form.elements.exportFormat?.querySelector('option[value="sta"]');
    if (staOption) staOption.disabled = !supportsSta(statement);
    els["account-modal"].hidden = false;
  }

  function saveAccountSettings(event) {
    event.preventDefault();
    const statement = selectedStatement(); if (!statement || isReadOnly(statement)) return;
    const data = Object.fromEntries(new FormData(els["account-form"]));
    const bankCode = String(data.bankCode || "").trim(); const currency = String(data.currency || "").trim().toUpperCase();
    const accountPrefix = String(data.accountPrefix || "").replace(/\s+/g, "");
    const accountNumber = String(data.accountNumber || "").replace(/\s+/g, "");
    if (!/^\d{0,6}$/.test(accountPrefix) || !/^\d{1,10}$/.test(accountNumber) || !/^\d{4}$/.test(bankCode) || !/^[A-Z]{3}$/.test(currency)) { toast("Předčíslí může mít nejvýše 6 číslic, účet nejvýše 10 číslic, kód banky 4 číslice a měna 3 písmena.", 7000); return; }
    snapshot();
    statement.owner = String(data.owner || "").trim(); statement.bank = String(data.bank || "").trim();
    statement.account.prefix = accountPrefix; statement.account.number = accountNumber; statement.account.bankCode = bankCode;
    statement.accountNumberNeedsReview = false;
    statement.iban = String(data.iban || "").replace(/\s+/g, "").toUpperCase(); statement.bic = String(data.bic || "").replace(/\s+/g, "").toUpperCase();
    statement.currency = currency; statement.transactions.forEach((tx) => { tx.currency = currency; });
    statement.exportFormat = data.exportFormat === "sta" && supportsSta(statement) ? "sta" : "gpc";
    statement.exportFormats = { gpc: statement.exportFormat === "gpc", sta: statement.exportFormat === "sta" };
    statement.moneyProfile = String(data.moneyProfile || "").trim(); statement.gpcProfile = data.gpcProfile === "extended" ? "extended" : "basic"; statement.staProfile = String(data.staProfile || "").trim();
    const profile = { owner: statement.owner, bank: statement.bank, accountPrefix: statement.account.prefix, accountNumber: statement.account.number, bankCode, iban: statement.iban, bic: statement.bic, currency,
      exportFormat: statement.exportFormat, moneyProfile: statement.moneyProfile, gpcProfile: statement.gpcProfile, staProfile: statement.staProfile };
    const key = accountProfileKey(profile); const index = state.accountProfiles.findIndex((item) => accountProfileKey(item) === key);
    if (index >= 0) state.accountProfiles[index] = profile; else state.accountProfiles.push(profile);
    rememberExportFormat(statement.exportFormat); recalculate(statement); els["account-modal"].hidden = true; renderAll(); scheduleSave(); toast("Nastavení účtu bylo uloženo lokálně.");
  }

  async function backupData() {
    const option = await choiceDialog("Zálohovat data", "Zvolte, zda má záloha obsahovat také původní PDF soubory. Záloha s PDF bude výrazně větší.", [
      { label: "Zrušit", value: "cancel" }, { label: "Bez PDF", value: "without" }, { label: "Včetně PDF", value: "with", className: "primary" }
    ]);
    if (option === "cancel") return;
    const includePdfs = option === "with"; const zip = new globalThis.JSZip();
    const files = [];
    for (const source of state.files.values()) {
      const descriptor = { id: source.id, name: source.name, included: includePdfs && !!source.bytes?.byteLength, size: source.bytes?.byteLength || 0, checksum: source.bytes ? core.hashBytes(source.bytes) : null };
      if (descriptor.included) { descriptor.path = `pdf/${source.id}.pdf`; zip.file(descriptor.path, source.bytes); }
      files.push(descriptor);
    }
    const base = { format: "computantis-workspace-backup", version: 3, createdAt: new Date().toISOString(), includePdfs, profile: state.profile, accountProfiles: state.accountProfiles, statements: state.statements, files };
    const manifest = { ...base, checksum: core.hashText(JSON.stringify(base)) };
    zip.file("manifest.json", JSON.stringify(manifest, null, 2));
    const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE" });
    downloadBlob(blob, `computantis-zaloha-${new Date().toISOString().slice(0, 10)}.zip`); toast("Záloha byla vytvořena a opatřena kontrolním součtem.");
  }

  async function restoreBackup(file) {
    try {
      const zip = await globalThis.JSZip.loadAsync(await file.arrayBuffer()); const manifestEntry = zip.file("manifest.json");
      if (!manifestEntry) throw new Error("V záloze chybí manifest.json.");
      const manifest = JSON.parse(await manifestEntry.async("string"));
      if (manifest.format !== "computantis-workspace-backup" || ![2, 3].includes(manifest.version) || !Array.isArray(manifest.statements)) throw new Error("Nepodporovaný formát zálohy.");
      const { checksum, ...base } = manifest;
      if (core.hashText(JSON.stringify(base)) !== checksum) throw new Error("Kontrolní součet manifestu nesouhlasí.");
      const restoredFiles = new Map();
      for (const descriptor of manifest.files || []) {
        let bytes = null;
        if (descriptor.included) {
          const entry = zip.file(descriptor.path); if (!entry) throw new Error(`V záloze chybí ${descriptor.path}.`);
          bytes = await entry.async("uint8array"); if (core.hashBytes(bytes) !== descriptor.checksum) throw new Error(`PDF ${descriptor.name} je poškozené.`);
        }
        restoredFiles.set(descriptor.id, { id: descriptor.id, name: descriptor.name, bytes, pdfDoc: null });
      }
      const mode = await choiceDialog("Obnovit ze zálohy", `Záloha obsahuje ${manifest.statements.length} výpisů. Sloučení zachová současná data a přeskočí shodné dokumenty. Nahrazení odstraní současný pracovní prostor.`, [
        { label: "Zrušit", value: "cancel" }, { label: "Sloučit bez přepsání", value: "merge" }, { label: "Nahradit vše", value: "replace", className: "danger" }
      ]);
      if (mode === "cancel") return;
      const incoming = manifest.statements.map((item) => workspace.normalizeStatement(item));
      if (mode === "replace") {
        for (const source of state.files.values()) source.pdfDoc?.destroy?.().catch(() => {});
        state.statements = incoming; state.files = restoredFiles; state.profile = gpc.makeProfile(manifest.profile); state.accountProfiles = Array.isArray(manifest.accountProfiles) ? manifest.accountProfiles : [];
      } else {
        const fingerprints = new Set(state.statements.map((item) => item.fingerprint));
        incoming.forEach((item) => { if (!fingerprints.has(item.fingerprint)) { if (state.statements.some((existing) => existing.id === item.id)) workspace.normalizeStatement(item, { forceNewId: true }); state.statements.push(item); fingerprints.add(item.fingerprint); } });
        for (const [id, source] of restoredFiles) if (!state.files.has(id)) state.files.set(id, source);
      }
      state.statements.forEach(recalculate); state.location = "current"; reselectForLocation(); els["start-screen"].hidden = true; els.workspace.hidden = false; renderAll(); scheduleSave(); toast("Záloha byla ověřena a obnovena.");
    } catch (error) { toast(`Zálohu nelze obnovit: ${error.message}`, 9000); }
    finally { els["backup-input"].value = ""; }
  }

  function verifyGenerated(statement, result) {
    const parsed = gpc.parseGpc(result.bytes, result.profile);
    if (parsed.errors.length || parsed.statements.length !== 1) throw new Error(`Zpětná kontrola GPC selhala: ${parsed.errors.join("; ")}`);
    const differences = gpc.compareRoundTrip(statement, parsed.statements[0], result.profile);
    if (differences.length) throw new Error(`Zpětná kontrola našla rozdíly: ${differences.join(", ")}`);
    return parsed;
  }

  function rememberExportFormat(format) {
    state.lastExportFormat = format === "sta" ? "sta" : "gpc";
    try { localStorage.setItem("computantis-last-export-format", format); } catch {}
  }

  function verifyGeneratedSta(statement, result) {
    const parsed = sta.parseSta(result.bytes, staOptionsFor(statement));
    if (parsed.errors.length) throw new Error(`Zpětná kontrola STA selhala: ${parsed.errors.join("; ")}`);
    const differences = sta.compareRoundTrip(statement, parsed);
    if (differences.length) throw new Error(`Zpětná kontrola STA našla rozdíly: ${differences.join(", ")}`);
    return parsed;
  }

  function exportOne(statement) {
    try {
      if (statement.location === "trash") throw new Error("Výpis v koši nelze exportovat. Nejprve jej obnovte.");
      assertStatementExportable(statement);
      const result = gpc.generateStatement(statement, gpcOptionsFor(statement)); verifyGenerated(statement, result);
      downloadBlob(new Blob([result.bytes], { type: "application/octet-stream" }), statementFilename(statement));
      rememberExportFormat("gpc");
      toast(`GPC byl vytvořen a zpětně ověřen. ${result.warnings.length ? result.warnings.join("; ") : ""}`);
    } catch (error) { toast(error.message, 8000); }
  }

  function exportStaOne(statement) {
    try {
      if (statement.location === "trash") throw new Error("Výpis v koši nelze exportovat. Nejprve jej obnovte.");
      if (!supportsSta(statement)) throw new Error("Pro tento profil ČSOB je podporován export GPC.");
      assertStatementExportable(statement);
      const result = sta.generateStatement(statement, staOptionsFor(statement)); verifyGeneratedSta(statement, result);
      downloadBlob(new Blob([result.bytes], { type: "application/octet-stream" }), statementFilename(statement, "sta"));
      rememberExportFormat("sta");
      toast(`STA byl vytvořen a zpětně ověřen. ${result.warnings.length ? result.warnings.join("; ") : ""}`, result.warnings.length ? 8000 : 3500);
    } catch (error) { toast(error.message, 8000); }
  }

  async function exportStatementsZip(statements, filename = `computantis-export-${new Date().toISOString().slice(0, 10)}.zip`, forcedFormat = null) {
    statements.filter((statement) => statement.location !== "trash").forEach(recalculate);
    const valid = statements.filter((statement) => statement.location !== "trash" && !validationBlocksExport(statement.validation, statement));
    if (!valid.length) { toast("Není k dispozici žádný bezchybný výpis."); return; }
    const zip = new globalThis.JSZip(); const report = []; let fileCount = 0;
    try {
      valid.forEach((statement) => {
        assertStatementExportable(statement);
        const format = forcedFormat === "sta" ? "sta" : forcedFormat === "gpc" ? "gpc" : statement.exportFormat === "sta" ? "sta" : "gpc";
        if (format === "gpc") {
          const result = gpc.generateStatement(statement, gpcOptionsFor(statement)); verifyGenerated(statement, result);
          const entryName = statementFilename(statement, "gpc"); zip.file(entryName, result.bytes); report.push(`${entryName};GPC;OK;${statement.transactions.filter((tx) => tx.included !== false).length}`); fileCount += 1;
        }
        if (format === "sta") {
          if (!supportsSta(statement)) throw new Error(`Výpis ${statement.account.number}/${statement.account.bankCode} podporuje export GPC, nikoli STA.`);
          const result = sta.generateStatement(statement, staOptionsFor(statement)); verifyGeneratedSta(statement, result);
          const entryName = statementFilename(statement, "sta"); zip.file(entryName, result.bytes); report.push(`${entryName};STA;OK;${result.transactionCount}`); fileCount += 1;
        }
      });
      zip.file("kontrola.txt", `Computantis PDF → GPC / STA\r\nSoubor;Formát;Stav;Položky\r\n${report.join("\r\n")}\r\n`);
      const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE" });
      downloadBlob(blob, filename);
      if (forcedFormat) rememberExportFormat(forcedFormat);
      toast(`ZIP obsahuje ${fileCount} zpětně ověřených souborů z ${valid.length} výpisů.`);
    } catch (error) { toast(error.message, 8000); }
  }

  async function exportZip() { return exportStatementsZip(state.statements); }

  function selectedDocuments() { return state.statements.filter((item) => state.selectedStatements.has(item.id)); }

  function exportSelectedGpc() {
    const documents = selectedDocuments().filter((item) => item.location !== "trash");
    if (documents.length === 1) exportOne(documents[0]);
    else exportStatementsZip(documents, `computantis-vybrane-gpc-${new Date().toISOString().slice(0, 10)}.zip`, "gpc");
  }

  function exportSelectedSta() {
    const documents = selectedDocuments().filter((item) => item.location !== "trash");
    if (documents.length === 1) exportStaOne(documents[0]);
    else exportStatementsZip(documents, `computantis-vybrane-sta-${new Date().toISOString().slice(0, 10)}.zip`, "sta");
  }

  function exportCsv() {
    const rows = [["Zdroj", "Výpis", "Období", "Datum", "Valuta", "Částka", "Měna", "Položka", "Protiúčet", "Banka", "Firma / Protistrana", "Popis", "VS", "KS", "SS", "Zpráva", "Doplňující informace", "Strana", "Zahrnuto", "Zkontrolováno"]];
    state.statements.forEach((statement) => statement.transactions.forEach((tx) => rows.push([
      statement.sourceFileName || "", statement.statementNumber, statement.periodEnd.slice(0, 7), tx.bookingDate, tx.valueDate,
      displayMinor(tx.amountMinor), statement.currency, tx.type, accountDisplay(tx.counterAccount), tx.counterAccount?.bankCode || tx.bankCode,
      tx.counterpartyName, tx.transactionDescription, tx.vs, tx.ks, tx.ss, tx.paymentMessage,
      tx.additionalInformation, tx.sourcePage || "", tx.included !== false ? "ANO" : "NE", tx.reviewed ? "ANO" : "NE"
    ])));
    const csv = "\ufeff" + rows.map((row) => row.map((value) => `"${String(value ?? "").replace(/"/g, '""')}"`).join(";")).join("\r\n");
    downloadBlob(new Blob([csv], { type: "text/csv;charset=utf-8" }), `computantis-kontrola-${new Date().toISOString().slice(0, 10)}.csv`);
  }

  function exportProject() {
    const project = { format: "computantis-pdf-gpc-project", version: 2, savedAt: new Date().toISOString(), profile: state.profile, accountProfiles: state.accountProfiles, statements: state.statements };
    downloadBlob(new Blob([JSON.stringify(project, null, 2)], { type: "application/json" }), `computantis-projekt-${new Date().toISOString().slice(0, 10)}.json`);
  }

  function showExportPreview() {
    const tx = selectedTransaction() || selectedStatement()?.transactions[0];
    if (!tx) { toast("Vyberte položku výpisu."); return; }
    const statement = selectedStatement();
    if (statement.exportFormat === "sta") {
      try {
        const generated = sta.generateStatement(statement, staOptionsFor(statement)); const parsed = sta.parseSta(generated.bytes, staOptionsFor(statement));
        const index = statement.transactions.filter((item) => item.included !== false && item.amountMinor !== 0).findIndex((item) => item.id === tx.id);
        const actual = parsed.messages.flatMap((message) => message.transactions)[index];
        const field = actual?.field86Parsed;
        const isKb = staOptionsFor(statement).id === "kb";
        choiceDialog("Náhled exportu MultiCash / STA", [
          `:61: částka ${core.formatMinor(tx.amountMinor, statement.currency)} · ${displayDate(tx.bookingDate)}`,
          `:86: kód ${field?.transactionCode || "—"}`,
          isKb ? `Popis (?63): ${field?.subfields?.[63] || "(prázdné)"}` : `Popis (?25–?29): ${[25,26,27,28,29].map((code) => field?.subfields?.[code]).filter(Boolean).join(" ") || "(prázdné)"}`,
          isKb ? `Firma (?33): ${field?.subfields?.[33] || "(prázdné)"}` : `Firma (?32–?33): ${[32,33].map((code) => field?.subfields?.[code]).filter(Boolean).join(" ") || "(prázdné)"}`,
          isKb ? `Zpráva (?24–?27): ${[24,25,26,27].map((code) => field?.subfields?.[code]).filter(Boolean).join(" ") || "(prázdné)"}` : `Zpráva / detaily (?20–?24): ${[20,21,22,23,24].map((code) => field?.subfields?.[code]).filter(Boolean).join(" ") || "(prázdné)"}`,
          generated.warnings.length ? `Upozornění: ${generated.warnings.join("; ")}` : "Bez zkrácení textu."
        ].join("\n"), [{ label: "Zavřít", value: true, className: "primary" }]);
      } catch (error) { toast(error.message, 8000); }
      return;
    }
    const options = gpcOptionsFor(statement); const preview = gpc.previewTransaction(tx, options);
    const unsupported = preview.unsupportedInBasicGpc.length ? preview.unsupportedInBasicGpc.join(", ") : "žádné";
    choiceDialog("Náhled exportu GPC", [
      `Firma / Protistrana: ${preview.counterpartyName || "(prázdné)"}`,
      `Popis: ${preview.transactionDescription || "(prázdné)"}`,
      `Zpráva: ${preview.paymentMessage || "(prázdné)"}`,
      `Doplňující informace: ${preview.additionalInformation || "(prázdné)"}`,
      "",
      `GPC 075, pozice 98–117: ${preview.gpc075AdditionalDetail || "(20 mezer)"}`,
      options.includeExtendedText ? `Rozšířené záznamy ${options.bankVariant === "kb-km" ? "078/079" : "076/078/079"}: ${preview.extendedGpcText || "(prázdné)"}` : `V základním GPC nejsou samostatně přenositelné: ${unsupported}.`,
      "Money ERP uvádí, že ABO při převodu nepoužívá Popis záznamu. Náhled proto neslibuje jeho vyplnění v Money."
    ].join("\n"), [{ label: "Zavřít", value: true, className: "primary" }]);
  }

  async function openProject(file) {
    try {
      const project = JSON.parse(await file.text());
      if (project.format !== "computantis-pdf-gpc-project" || !Array.isArray(project.statements)) throw new Error("Soubor není projekt Computantis.");
      await releaseAllPdfResources();
      state.statements = project.statements.map((statement) => workspace.normalizeStatement(statement)); state.profile = gpc.makeProfile(project.profile); state.accountProfiles = Array.isArray(project.accountProfiles) ? project.accountProfiles : []; state.files.clear();
      state.statements.forEach(recalculate); state.location = state.statements[0]?.location || "current"; state.selectedStatementId = state.statements[0]?.id || null; state.selectedTransactionId = selectedStatement()?.transactions[0]?.id || null;
      showWorkspace(); scheduleSave(); toast("Projekt byl otevřen. Pro náhled PDF načtěte původní dokument znovu.");
    } catch (error) { toast(error.message, 7000); }
  }

  function renderAll() {
    renderStatementList();
    const statement = selectedStatement();
    if (!statement) { $(".content").hidden = true; els["empty-workspace"].hidden = false; clearPdfCanvas(); updateUndoButtons(); updateStorageSummary(); return; }
    els["empty-workspace"].hidden = true; $(".content").hidden = false; recalculate(statement); renderHeader(); renderValidation(); renderTable(); updateUndoButtons(); renderPdfForSelection();
    updateStorageSummary();
  }

  function bindEvents() {
    els["pdf-input"].addEventListener("change", (event) => {
      const files = Array.from(event.target.files || []);
      // Reset immediately so choosing the same file again always fires change.
      event.target.value = "";
      loadPdfFiles(files);
    });
    $("#add-pdf-button").addEventListener("click", () => { els["pdf-input"].value = ""; els["pdf-input"].click(); });
    els["enter-app-button"].addEventListener("click", showWorkspace);
    els["home-button"].addEventListener("click", showStartScreen);
    els["open-app-on-start"].addEventListener("change", saveOpenAppOnStartPreference);
    $("#project-open-button").addEventListener("click", () => { els["project-input"].value = ""; els["project-input"].click(); });
    els["project-input"].addEventListener("change", (event) => event.target.files[0] && openProject(event.target.files[0]));
    $$('.workspace-tabs button').forEach((button) => button.addEventListener("click", () => {
      state.location = button.dataset.location; state.statementPage = 1; state.statementQuery = ""; state.statementYear = ""; state.selectedStatements.clear();
      els["statement-search"].value = ""; reselectForLocation(); renderAll();
    }));
    els["statement-search"].addEventListener("input", () => { state.statementQuery = els["statement-search"].value; state.statementPage = 1; renderStatementList(); });
    els["statement-year"].addEventListener("change", () => { state.statementYear = els["statement-year"].value; state.statementPage = 1; renderStatementList(); });
    els["page-prev"].addEventListener("click", () => { state.statementPage -= 1; renderStatementList(); });
    els["page-next"].addEventListener("click", () => { state.statementPage += 1; renderStatementList(); });
    els["select-filtered-statements"].addEventListener("change", () => {
      filteredStatements().forEach((item) => els["select-filtered-statements"].checked ? state.selectedStatements.add(item.id) : state.selectedStatements.delete(item.id)); renderStatementList();
    });
    ["dragenter", "dragover"].forEach((name) => els["drop-zone"].addEventListener(name, (event) => { event.preventDefault(); els["drop-zone"].classList.add("drag"); }));
    ["dragleave", "drop"].forEach((name) => els["drop-zone"].addEventListener(name, (event) => { event.preventDefault(); els["drop-zone"].classList.remove("drag"); }));
    els["drop-zone"].addEventListener("drop", (event) => loadPdfFiles(event.dataTransfer.files));
    $$('[data-header-field]').forEach((input) => input.addEventListener("change", onHeaderChange));
    els["search-input"].addEventListener("input", renderTable); els["sort-select"].addEventListener("change", renderTable);
    els["goto-item-button"].addEventListener("click", goToTransactionNumber);
    els["goto-item-input"].addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); goToTransactionNumber(); } });
    els["pdf-page-select"].addEventListener("change", () => renderPdfForSelection(Number(els["pdf-page-select"].value)));
    els["pdf-page-prev"].addEventListener("click", () => navigatePdfPage(-1));
    els["pdf-page-next"].addEventListener("click", () => navigatePdfPage(1));
    els["select-all"].addEventListener("change", () => { visibleTransactions().forEach(({ tx }) => els["select-all"].checked ? state.checkedRows.add(tx.id) : state.checkedRows.delete(tx.id)); renderTable(); });
    $("#add-row-button").addEventListener("click", addRow); $("#duplicate-row-button").addEventListener("click", duplicateRows);
    $("#delete-row-button").addEventListener("click", deleteRows); $("#mark-reviewed-button").addEventListener("click", markReviewed);
    els["undo-button"].addEventListener("click", undo); els["redo-button"].addEventListener("click", redo);
    els["export-gpc-button"].addEventListener("click", () => selectedStatement() && exportOne(selectedStatement()));
    els["export-sta-button"].addEventListener("click", () => selectedStatement() && exportStaOne(selectedStatement()));
    ["format-gpc", "format-sta"].forEach((id) => els[id].addEventListener("change", () => {
      const statement = selectedStatement(); if (!statement) return;
      if (id === "format-sta" && !supportsSta(statement)) { els["format-gpc"].checked = true; toast("Pro tento profil ČSOB je podporován export GPC.", 6000, "warning"); return; }
      statement.exportFormat = id === "format-sta" ? "sta" : "gpc";
      statement.exportFormats = { gpc: statement.exportFormat === "gpc", sta: statement.exportFormat === "sta" };
      rememberExportFormat(statement.exportFormat);
      statement.updatedAt = new Date().toISOString(); renderHeader(); scheduleSave();
    }));
    $("#account-settings-button").addEventListener("click", openAccountSettings);
    $("#account-cancel-button").addEventListener("click", () => { els["account-modal"].hidden = true; });
    els["account-form"].addEventListener("submit", saveAccountSettings);
    $("#export-preview-button").addEventListener("click", showExportPreview);
    $("#export-zip-button").addEventListener("click", exportZip); $("#export-project-button").addEventListener("click", exportProject); $("#export-csv-button").addEventListener("click", exportCsv);
    $("#archive-statement-button").addEventListener("click", () => selectedStatement() && moveStatements([selectedStatement().id], "archive"));
    $("#restore-statement-button").addEventListener("click", () => { const item = selectedStatement(); if (!item) return; item.location === "trash" ? restoreTrashStatements([item.id]) : moveStatements([item.id], "current"); });
    $("#delete-statement-button").addEventListener("click", () => selectedStatement() && deleteStatementsToTrash([selectedStatement().id]));
    $("#permanent-delete-button").addEventListener("click", () => selectedStatement() && permanentDeleteStatements([selectedStatement().id]));
    $("#unlock-statement-button").addEventListener("click", () => { const item = selectedStatement(); if (item) { state.unlockedArchives.add(item.id); renderAll(); } });
    $("#bulk-archive-button").addEventListener("click", () => moveStatements([...state.selectedStatements], "archive"));
    $("#bulk-restore-button").addEventListener("click", () => state.location === "trash" ? restoreTrashStatements([...state.selectedStatements]) : moveStatements([...state.selectedStatements], "current"));
    $("#bulk-delete-button").addEventListener("click", () => state.location === "trash" ? permanentDeleteStatements([...state.selectedStatements]) : deleteStatementsToTrash([...state.selectedStatements]));
    $("#bulk-gpc-button").addEventListener("click", exportSelectedGpc);
    $("#bulk-sta-button").addEventListener("click", exportSelectedSta);
    $("#bulk-zip-button").addEventListener("click", () => exportStatementsZip(selectedDocuments(), `computantis-vybrane-${new Date().toISOString().slice(0, 10)}.zip`));
    $("#empty-trash-button").addEventListener("click", () => permanentDeleteStatements(state.statements.filter((item) => item.location === "trash").map((item) => item.id), true));
    $("#backup-button").addEventListener("click", backupData); $("#restore-backup-button").addEventListener("click", () => els["backup-input"].click());
    els["backup-input"].addEventListener("change", (event) => event.target.files[0] && restoreBackup(event.target.files[0]));
    els["toast-close"].addEventListener("click", closeToast);
    $("#processing-details-button").addEventListener("click", openProcessingReport);
    els["processing-close-button"].addEventListener("click", () => { els["processing-modal"].hidden = true; });
    els["processing-copy-button"].addEventListener("click", copyProcessingReport);
    document.addEventListener("keydown", (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") { event.preventDefault(); event.shiftKey ? redo() : undo(); }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "y") { event.preventDefault(); redo(); }
      if (event.key === "Delete" && !event.ctrlKey && !event.metaKey && !event.altKey) {
        const active = document.activeElement;
        if (active?.matches("textarea, select, [contenteditable=true], input:not([type=checkbox]):not([type=radio]):not([type=button])")) return;
        event.preventDefault();
        if (state.checkedRows.size) deleteRows();
        else {
          const ids = state.selectedStatements.size ? [...state.selectedStatements] : selectedStatement() ? [selectedStatement().id] : [];
          if (state.location === "trash") permanentDeleteStatements(ids); else deleteStatementsToTrash(ids);
        }
      }
    });
    window.addEventListener("pagehide", () => { releaseAllPdfResources(); clearPdfCanvas(); });
  }

  document.addEventListener("DOMContentLoaded", async () => {
    cacheElements(); initDatePicker();
    $$('[data-header-field="periodStart"], [data-header-field="periodEnd"]').forEach(decorateDateInput);
    bindEvents(); updateUndoButtons();
    els["open-app-on-start"].checked = openAppOnStartPreference();
    await restoreWorkspace({ reveal: false });
    if (openAppOnStartPreference()) showWorkspace(); else showStartScreen();
  });
  globalThis.ComputantisDiagnostics = Object.freeze({
    flushStorage: () => saveWorkspace(),
    storageSnapshot,
    releaseResources: () => releaseAllPdfResources(),
    resourceCounts: () => ({ statements: state.statements.length, sourcePdfs: state.files.size, sourcePdfBytes: Array.from(state.files.values()).reduce((sum, file) => sum + (file.bytes?.byteLength || 0), 0),
      livePdfDocuments: state.livePdfDocuments.size, objectUrls: state.activeObjectUrls.size, activeRenderTask: !!state.pdfRenderTask, importing: state.importInProgress })
  });
})();
