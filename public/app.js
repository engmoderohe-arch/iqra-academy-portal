(() => {
  "use strict";

  function hasTwoWords(v) {
    return String(v ?? "").trim().split(/\s+/).filter(Boolean).length >= 2;
  }
  function toWaHref(phone, text = "") {
    const ar = "٠١٢٣٤٥٦٧٨٩";
    let d = String(phone ?? "").replace(/[٠-٩]/g, ch => String(ar.indexOf(ch))).replace(/[^0-9]/g, "");
    if (!d || d.length < 7) return "";
    if (d.startsWith("00")) d = d.slice(2);
    if (d.startsWith("07") && d.length === 10) d = "962" + d.slice(1);
    else if (d.startsWith("7") && d.length === 9) d = "962" + d;
    else if (d.startsWith("0") && d.length === 10) d = "962" + d.slice(1);
    return text ? `https://wa.me/${d}?text=${encodeURIComponent(text)}` : `https://wa.me/${d}`;
  }
  function normalizeIntakeClient(raw) {
    const r = (raw && typeof raw === "object") ? raw : {};
    const parseAge = (v) => {
      if (v === null || v === undefined || v === "") return null;
      const ar = "٠١٢٣٤٥٦٧٨٩";
      const d = String(v).replace(/[٠-٩]/g, ch => String(ar.indexOf(ch))).replace(/[^0-9]/g, "");
      if (!d) return null;
      const n = Number.parseInt(d, 10);
      if (!Number.isFinite(n)) return null;
      return Math.max(3, Math.min(99, n));
    };
    const ready = Boolean(r.ready);
    let slots = ready ? Math.max(0, Math.min(30, parseArNum(r.slots, false))) : 0;
    if (ready && slots < 1) slots = 1;
    let ageMin = parseAge(r.ageMin);
    let ageMax = parseAge(r.ageMax);
    if (ageMin !== null && ageMax !== null && ageMin > ageMax) {
      const tmp = ageMin; ageMin = ageMax; ageMax = tmp;
    }
    const active = ready && slots > 0;
    return {
      ready: active,
      slots: active ? slots : 0,
      ageMin,
      ageMax,
      note: String(r.note || "").trim().slice(0, 300),
      // CLIENT_03 — additive optional availability fields (empty for every
      // historical record; the original shape is preserved alongside them).
      days: normIntakeDays(r.days),
      times: normIntakeTimes(r.times),
      updatedAt: String(r.updatedAt || ""),
      updatedAtAmman: String(r.updatedAtAmman || ""),
    };
  }

  function formatIntakeSlots(n) {
    const num = Math.max(0, Number(n) || 0);
    if (num === 1) return "1 طالب";
    if (num <= 10) return `${num} طلاب`;
    return `${num} طالباً`;
  }

  function formatIntakeAgeRange(intake) {
    const i = normalizeIntakeClient(intake);
    if (i.ageMin !== null && i.ageMax !== null) return `من ${i.ageMin} إلى ${i.ageMax} سنة`;
    if (i.ageMin !== null) return `من ${i.ageMin} سنة فأكثر`;
    if (i.ageMax !== null) return `حتى ${i.ageMax} سنة`;
    return "جميع الأعمار";
  }

  function intakeMatchesAge(intake, singleAge, chipRange) {
    const i = normalizeIntakeClient(intake);
    if (singleAge !== null && Number.isFinite(singleAge)) {
      return (i.ageMin === null || singleAge >= i.ageMin) && (i.ageMax === null || singleAge <= i.ageMax);
    }
    if (Array.isArray(chipRange) && chipRange.length === 2) {
      const [minR, maxR] = chipRange;
      const minOk = i.ageMin === null || maxR === null || i.ageMin <= maxR;
      const maxOk = i.ageMax === null || minR === null || i.ageMax >= minR;
      return minOk && maxOk;
    }
    return true;
  }

  // ── CLIENT_03: teaching days & time slots (additive to the original intake) ──
  const INTAKE_DAY_OPTS = [
    { key: "sat", label: "السبت" }, { key: "sun", label: "الأحد" }, { key: "mon", label: "الاثنين" },
    { key: "tue", label: "الثلاثاء" }, { key: "wed", label: "الأربعاء" }, { key: "thu", label: "الخميس" },
    { key: "fri", label: "الجمعة" },
  ];
  const INTAKE_DAY_LABEL = Object.fromEntries(INTAKE_DAY_OPTS.map(d => [d.key, d.label]));
  // Time-of-day buckets used by the admin "available time" filter. A slot matches
  // a bucket when the two ranges overlap (ranges are [start,end) in minutes).
  const INTAKE_TIME_BUCKETS = [
    { key: "morning", label: "صباحاً (٥–١٢)", ranges: [[300, 720]] },
    { key: "afternoon", label: "ظهراً (١٢–١٧)", ranges: [[720, 1020]] },
    { key: "evening", label: "مساءً (١٧–٢٢)", ranges: [[1020, 1320]] },
    { key: "night", label: "ليلاً (٢٢–٥)", ranges: [[1320, 1440], [0, 300]] },
  ];
  function normIntakeDays(v) {
    if (!Array.isArray(v)) return [];
    return INTAKE_DAY_OPTS.map(d => d.key).filter(k => v.includes(k));
  }
  function normIntakeTimes(v) {
    if (!Array.isArray(v)) return [];
    const ok = (x) => /^([01]?\d|2[0-3]):[0-5]\d$/.test(String(x || ""));
    const toMin = (x) => { const [h, m] = String(x).split(":").map(Number); return h * 60 + m; };
    const pad = (x) => { const [h, m] = String(x).split(":").map(Number); return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`; };
    const out = [];
    for (const t of v) {
      if (!t || !ok(t.start) || !ok(t.end)) continue;
      if (toMin(t.start) >= toMin(t.end)) continue;
      out.push({ start: pad(t.start), end: pad(t.end) });
    }
    return out.slice(0, 8);
  }
  function formatIntakeTime(hhmm) {
    const [h, m] = String(hhmm).split(":").map(Number);
    if (!Number.isFinite(h)) return String(hhmm);
    const ap = h < 12 ? "ص" : "م";
    const h12 = (h % 12) || 12;
    return `${AR_DIG(String(h12))}:${AR_DIG(String(m).padStart(2, "0"))} ${ap}`;
  }
  function formatIntakeDays(intake) {
    const i = normalizeIntakeClient(intake);
    return i.days.map(k => INTAKE_DAY_LABEL[k] || k).join(" · ");
  }
  function formatIntakeTimes(intake) {
    const i = normalizeIntakeClient(intake);
    return i.times.map(t => `${formatIntakeTime(t.start)}–${formatIntakeTime(t.end)}`).join(" · ");
  }
  // A time-of-day filter only matches teachers who declared a slot overlapping it.
  function intakeTimesInBucket(intake, bucketKey) {
    if (!bucketKey) return true;
    const b = INTAKE_TIME_BUCKETS.find(x => x.key === bucketKey);
    if (!b) return true;
    const i = normalizeIntakeClient(intake);
    if (!i.times.length) return false;
    const toMin = (x) => { const [h, m] = String(x).split(":").map(Number); return h * 60 + m; };
    return i.times.some(t => { const s = toMin(t.start), e = toMin(t.end); return b.ranges.some(([r0, r1]) => s < r1 && e > r0); });
  }
  function intakeHasDay(intake, dayKey) {
    if (!dayKey) return true;
    const i = normalizeIntakeClient(intake);
    return i.days.includes(dayKey);
  }

  function openTeacherIntakeModal() {
    const t = state.teacher;
    if (!t) return;
    const cur = normalizeIntakeClient(t.intake);
    let selectedReady = cur.ready;
    const initSlots = cur.slots > 0 ? cur.slots : 2;

    openModal(`
      <div class="modal-head">
        <div>
          <h3 class="modal-title">🎓 استقبال طلاب جدد</h3>
          <div class="field-hint">تحديد الاستعداد والعدد والأعمار المناسبة</div>
        </div>
        <button type="button" class="icon-close" data-close-modal aria-label="إغلاق">✕</button>
      </div>
      <div class="modal-body intake-modal-body" id="ti-modal-body">
        <div class="intake-privacy-banner">
          <span class="ipb-icon" aria-hidden="true">🔒</span>
          <div><strong>سري تماماً:</strong> هذا الاختيار يظهر لإدارة الأكاديمية العليا فقط (الأستاذ مصطفى والأستاذة آلاء) لتوزيع الطلاب الجدد ولا يراه أي معلم آخر.</div>
        </div>

        <div class="intake-field-group">
          <div class="intake-label">حالة الاستعداد الحالية</div>
          <div class="intake-mode-toggle" role="radiogroup" aria-label="حالة الاستعداد لاستقبال طلاب جدد">
            <button type="button" id="ti-mode-ready" class="intake-mode-btn ${selectedReady ? "is-active is-ready" : ""}" data-ready="1">
              <span>🟢 مستعد لاستقبال طلاب جدد</span>
            </button>
            <button type="button" id="ti-mode-off" class="intake-mode-btn ${!selectedReady ? "is-active is-off" : ""}" data-ready="0">
              <span>⏸️ غير متاح حالياً</span>
            </button>
          </div>
        </div>

        <div id="ti-ready-fields" style="display:${selectedReady ? "flex" : "none"};flex-direction:column;gap:14px;">
          <div class="intake-field-group">
            <label class="intake-label" for="ti-slots">👥 العدد المتاح لاستقباله</label>
            <div class="intake-chips-row" id="ti-slot-chips">
              ${[1, 2, 3, 5].map(n => `<button type="button" class="intake-chip ${initSlots === n ? "is-active" : ""}" data-slot-pick="${n}">${n === 1 ? "١ طالب" : n === 2 ? "٢ طلاب" : n === 3 ? "٣ طلاب" : "٥ طلاب"}</button>`).join("")}
            </div>
            <div class="intake-num-row">
              <input type="number" id="ti-slots" class="text-input" min="1" max="30" inputmode="numeric" value="${initSlots}" placeholder="1 - 30" />
              <span class="field-hint" style="margin:0;white-space:nowrap;">طالب / طالبة (١ إلى ٣٠)</span>
            </div>
          </div>

          <div class="intake-field-group">
            <div class="intake-label">🎂 الأعمار المناسبة (بالسنوات)</div>
            <div class="intake-chips-row" id="ti-age-presets">
              <button type="button" class="intake-chip" data-age-preset="4,7">٤–٧ سنوات</button>
              <button type="button" class="intake-chip" data-age-preset="7,12">٧–١٢ سنة</button>
              <button type="button" class="intake-chip" data-age-preset="13,18">١٣–١٨ سنة</button>
              <button type="button" class="intake-chip" data-age-preset="18,">كبار ١٨+</button>
              <button type="button" class="intake-chip" data-age-preset=",">جميع الأعمار</button>
            </div>
            <div class="intake-age-pair">
              <div>
                <label class="field-hint" for="ti-age-min" style="display:block;margin-bottom:4px;font-weight:700;color:#0F2B23;">من عمر (سنة)</label>
                <input type="number" id="ti-age-min" class="text-input" min="3" max="99" inputmode="numeric" value="${cur.ageMin !== null ? cur.ageMin : ""}" placeholder="مثلاً: 6" />
              </div>
              <div>
                <label class="field-hint" for="ti-age-max" style="display:block;margin-bottom:4px;font-weight:700;color:#0F2B23;">إلى عمر (سنة)</label>
                <input type="number" id="ti-age-max" class="text-input" min="3" max="99" inputmode="numeric" value="${cur.ageMax !== null ? cur.ageMax : ""}" placeholder="مثلاً: 15" />
              </div>
            </div>
            <div class="field-hint" style="margin-top:4px;">اترك الحقلين فارغين إذا كنت مستعداً لجميع الأعمار</div>
          </div>

          <div class="intake-field-group">
            <div class="intake-label">📅 أيام التدريس المتاحة</div>
            <div class="intake-chips-row" id="ti-days-chips">
              ${INTAKE_DAY_OPTS.map(d => `<button type="button" class="intake-chip ${cur.days.includes(d.key) ? "is-active" : ""}" data-day-pick="${d.key}">${esc(d.label)}</button>`).join("")}
            </div>
            <div class="field-hint" style="margin-top:4px;">اختر يوماً واحداً أو أكثر (اختياري)</div>
          </div>

          <div class="intake-field-group">
            <div class="intake-label">⏰ الأوقات المتاحة</div>
            <div id="ti-times-list" class="intake-times-list"></div>
            <button type="button" id="ti-time-add" class="btn btn-outline btn-sm" style="align-self:flex-start;">➕ إضافة وقت</button>
            <div class="field-hint" style="margin-top:4px;">أضف وقتاً أو أكثر (من – إلى). اختياري.</div>
          </div>

          <div class="intake-field-group">
            <label class="intake-label" for="ti-note">📝 ملاحظة للإدارة (اختياري)</label>
            <textarea id="ti-note" class="text-input" rows="3" maxlength="300" placeholder="مثلاً: الأوقات المتاحة (عصراً / مساءً)، التخصص (تأسيس، حفظ، مراجعة، تجويد…)">${esc(cur.note || "")}</textarea>
          </div>
        </div>
      </div>
      <div class="modal-foot" style="justify-content:space-between;gap:8px;">
        <button type="button" class="btn btn-outline btn-sm" data-close-modal>إلغاء</button>
        <button type="button" id="ti-save-btn" class="btn btn-primary" style="flex:1;justify-content:center;">💾 حفظ وإرسال سراً للإدارة</button>
      </div>
    `);

    const readyFields = document.getElementById("ti-ready-fields");
    const btnReady = document.getElementById("ti-mode-ready");
    const btnOff = document.getElementById("ti-mode-off");
    const slotsIn = document.getElementById("ti-slots");
    const ageMinIn = document.getElementById("ti-age-min");
    const ageMaxIn = document.getElementById("ti-age-max");
    const noteIn = document.getElementById("ti-note");
    const saveBtn = document.getElementById("ti-save-btn");

    // CLIENT_03 — teaching days (multi-select) + time slots (add/remove rows).
    const daysWrap = document.getElementById("ti-days-chips");
    const timesList = document.getElementById("ti-times-list");
    const timeAddBtn = document.getElementById("ti-time-add");
    const selectedDays = new Set(cur.days);
    const addTimeRow = (t = { start: "", end: "" }) => {
      if (!timesList || timesList.querySelectorAll(".intake-time-row").length >= 8) return;
      const row = document.createElement("div");
      row.className = "intake-time-row";
      row.innerHTML = `
        <input type="time" class="text-input intake-time-in" data-time-start value="${esc(t.start || "")}" aria-label="من" />
        <span class="intake-time-sep">–</span>
        <input type="time" class="text-input intake-time-in" data-time-end value="${esc(t.end || "")}" aria-label="إلى" />
        <button type="button" class="intake-time-del" data-time-del aria-label="حذف الوقت">✕</button>`;
      row.querySelector("[data-time-del]")?.addEventListener("click", () => row.remove());
      timesList.appendChild(row);
    };
    (cur.times || []).forEach(addTimeRow);
    timeAddBtn?.addEventListener("click", () => addTimeRow());
    daysWrap?.querySelectorAll("[data-day-pick]").forEach(b => {
      b.addEventListener("click", () => {
        const k = b.dataset.dayPick;
        if (selectedDays.has(k)) { selectedDays.delete(k); b.classList.remove("is-active"); }
        else { selectedDays.add(k); b.classList.add("is-active"); }
      });
    });
    const collectIntakeTimes = () => {
      const rows = timesList ? [...timesList.querySelectorAll(".intake-time-row")] : [];
      return normIntakeTimes(rows.map(r => ({
        start: r.querySelector("[data-time-start]")?.value,
        end: r.querySelector("[data-time-end]")?.value,
      })));
    };

    const syncModeUi = () => {
      if (btnReady) btnReady.className = `intake-mode-btn ${selectedReady ? "is-active is-ready" : ""}`;
      if (btnOff) btnOff.className = `intake-mode-btn ${!selectedReady ? "is-active is-off" : ""}`;
      if (readyFields) readyFields.style.display = selectedReady ? "flex" : "none";
      if (saveBtn) saveBtn.textContent = selectedReady ? "💾 حفظ وإرسال سراً للإدارة" : "💾 حفظ (غير متاح حالياً)";
    };

    const syncPresetHighlights = () => {
      const sv = parseArNum(slotsIn?.value || "", false);
      document.querySelectorAll("[data-slot-pick]").forEach(b => {
        b.classList.toggle("is-active", Number(b.dataset.slotPick) === sv);
      });
      const mn = String(ageMinIn?.value || "").trim();
      const mx = String(ageMaxIn?.value || "").trim();
      const curKey = `${mn},${mx}`;
      document.querySelectorAll("[data-age-preset]").forEach(b => {
        b.classList.toggle("is-active", b.dataset.agePreset === curKey);
      });
    };

    btnReady?.addEventListener("click", () => { selectedReady = true; syncModeUi(); });
    btnOff?.addEventListener("click", () => { selectedReady = false; syncModeUi(); });

    document.querySelectorAll("[data-slot-pick]").forEach(b => {
      b.addEventListener("click", () => {
        if (slotsIn) slotsIn.value = b.dataset.slotPick;
        syncPresetHighlights();
      });
    });
    slotsIn?.addEventListener("input", syncPresetHighlights);

    document.querySelectorAll("[data-age-preset]").forEach(b => {
      b.addEventListener("click", () => {
        const [mn, mx] = String(b.dataset.agePreset || ",").split(",");
        if (ageMinIn) ageMinIn.value = mn || "";
        if (ageMaxIn) ageMaxIn.value = mx || "";
        syncPresetHighlights();
      });
    });
    ageMinIn?.addEventListener("input", syncPresetHighlights);
    ageMaxIn?.addEventListener("input", syncPresetHighlights);
    syncPresetHighlights();

    saveBtn?.addEventListener("click", async () => {
      const slotsVal = selectedReady ? Math.max(1, Math.min(30, parseArNum(slotsIn?.value || "1", false) || 1)) : 0;
      const rawMin = String(ageMinIn?.value || "").trim();
      const rawMax = String(ageMaxIn?.value || "").trim();
      const ageMin = rawMin ? Math.max(3, Math.min(99, parseArNum(rawMin, false))) : null;
      const ageMax = rawMax ? Math.max(3, Math.min(99, parseArNum(rawMax, false))) : null;
      const note = String(noteIn?.value || "").trim().slice(0, 300);
      const days = INTAKE_DAY_OPTS.map(d => d.key).filter(k => selectedDays.has(k));
      const times = collectIntakeTimes();

      saveBtn.disabled = true;
      saveBtn.textContent = "⏳ جارٍ الحفظ…";
      try {
        const res = await apiFetch("/api/teacher/intake", {
          method: "POST",
          body: { ready: selectedReady, slots: slotsVal, ageMin, ageMax, note, days, times },
        });
        if (res.teacher) {
          state.teacher = res.teacher;
        } else if (state.teacher) {
          state.teacher.intake = res.intake || normalizeIntakeClient({ ready: selectedReady, slots: slotsVal, ageMin, ageMax, note, days, times });
        }
        closeModal();
        renderTeacherView();
        toast(selectedReady ? "تم حفظ استعدادك بسرية وإرساله للإدارة ✅" : "تم تحديث حالتك إلى غير متاح حالياً ✅");
      } catch (err) {
        saveBtn.disabled = false;
        syncModeUi();
        toast(err.message || "تعذّر حفظ الاستعداد، حاول مجدداً", true);
      }
    });
  }

  function openAdminIntakeModal() {
    let genderFilter = "all";
    let ageInputStr = "";
    let ageChipKey = "all";
    let searchQuery = "";

    const AGE_CHIPS = [
      { key: "all", label: "الكل", range: null },
      { key: "4-6", label: "٤–٦", range: [4, 6] },
      { key: "7-9", label: "٧–٩", range: [7, 9] },
      { key: "10-12", label: "١٠–١٢", range: [10, 12] },
      { key: "13-17", label: "١٣–١٧", range: [13, 17] },
      { key: "18+", label: "١٨+", range: [18, null] },
    ];

    openModal(`
      <div class="modal-head">
        <div>
          <h3 class="modal-title">🎓 معلمون مستعدون لاستقبال طلاب</h3>
          <div class="field-hint">قائمة سرية للإدارة العليا لتوزيع الطلاب الجدد حسب العمر والجنس</div>
        </div>
        <button type="button" class="icon-close" data-close-modal aria-label="إغلاق">✕</button>
      </div>
      <div class="modal-scroll-stage">
        <div class="modal-body act-modal-body" id="adm-intake-modal-body">
          <div class="intake-admin-filters">
            <div class="intake-age-filter-box">
              <div class="intake-age-filter-row">
                <label for="adm-intake-age" class="intake-filter-lbl">🎂 عمر الطالب الجديد (بالسنوات):</label>
                <div class="intake-age-inp-wrap">
                  <input type="text" id="adm-intake-age" class="intake-age-inp" inputmode="numeric" placeholder="مثلاً: 7" autocomplete="off" />
                  <button type="button" id="adm-intake-age-clear" class="intake-age-clear" style="display:none;" aria-label="مسح العمر">✕</button>
                </div>
              </div>
              <div class="intake-chips-row" id="adm-intake-age-chips">
                ${AGE_CHIPS.map(c => `<button type="button" class="intake-chip ${c.key === "all" ? "is-active" : ""}" data-intake-age-chip="${c.key}">${c.label}</button>`).join("")}
              </div>
            </div>

            <div class="triple-sheet-tabs act-sheet-tabs" id="adm-intake-gender-tabs">
              <button type="button" class="ds-tab active" data-intake-gender="all">الكل <span class="act-tab-sub">(0)</span></button>
              <button type="button" class="ds-tab" data-intake-gender="male">👨‍🏫 معلمون <span class="act-tab-sub">(0)</span></button>
              <button type="button" class="ds-tab" data-intake-gender="female">👩‍🏫 معلمات <span class="act-tab-sub">(0)</span></button>
            </div>

            <div class="act-search-wrap">
              <span class="act-search-icon" aria-hidden="true">🔍</span>
              <input type="search" id="adm-intake-search" class="act-search-input" placeholder="بحث باسم المعلم/ة أو الملاحظة…" autocomplete="off" spellcheck="false" />
              <button type="button" id="adm-intake-search-clear" class="act-search-clear" style="display:none;" aria-label="مسح البحث">✕</button>
            </div>

            <div class="intake-extra-filters">
              <div class="intake-extra-field">
                <label class="intake-filter-lbl" for="adm-intake-min-slots">👥 أدنى عدد مقاعد متاح</label>
                <input type="number" id="adm-intake-min-slots" class="text-input" min="1" max="30" inputmode="numeric" placeholder="أي عدد" />
              </div>
              <div class="intake-extra-field">
                <label class="intake-filter-lbl" for="adm-intake-day">📅 يوم متاح</label>
                <select id="adm-intake-day" class="text-input">
                  <option value="">أي يوم</option>
                  ${INTAKE_DAY_OPTS.map(d => `<option value="${d.key}">${esc(d.label)}</option>`).join("")}
                </select>
              </div>
              <div class="intake-extra-field">
                <label class="intake-filter-lbl" for="adm-intake-time">⏰ وقت متاح</label>
                <select id="adm-intake-time" class="text-input">
                  <option value="">أي وقت</option>
                  ${INTAKE_TIME_BUCKETS.map(b => `<option value="${b.key}">${esc(b.label)}</option>`).join("")}
                </select>
              </div>
            </div>
          </div>

          <div id="adm-intake-list-wrap" class="act-list-flow"></div>
        </div>
        <div id="adm-intake-scroll-cue" class="modal-scroll-cue" aria-hidden="true">
          <button type="button" id="adm-intake-scroll-cue-btn" class="modal-scroll-cue-pill">
            <span class="cue-arrow" aria-hidden="true">⬇️</span>
            <span id="adm-intake-scroll-cue-text">يوجد تكملة بالأسفل · مرّر للأسفل</span>
          </button>
        </div>
      </div>
      <div class="modal-foot" style="justify-content:flex-end;">
        <button type="button" class="btn btn-primary btn-sm" data-close-modal>إغلاق</button>
      </div>
    `);

    const modalBody = document.getElementById("adm-intake-modal-body");
    const ageIn = document.getElementById("adm-intake-age");
    const ageClear = document.getElementById("adm-intake-age-clear");
    const searchIn = document.getElementById("adm-intake-search");
    const searchClear = document.getElementById("adm-intake-search-clear");
    const genderTabsWrap = document.getElementById("adm-intake-gender-tabs");
    const listWrap = document.getElementById("adm-intake-list-wrap");
    const scrollCue = document.getElementById("adm-intake-scroll-cue");
    const scrollCueBtn = document.getElementById("adm-intake-scroll-cue-btn");
    const scrollCueText = document.getElementById("adm-intake-scroll-cue-text");

    const updateScrollCue = () => {
      if (!modalBody || !scrollCue) return;
      if (!document.body.contains(modalBody)) {
        window.removeEventListener("resize", updateScrollCue);
        return;
      }
      const remainingPx = modalBody.scrollHeight - modalBody.scrollTop - modalBody.clientHeight;
      if (remainingPx > 12) {
        let hiddenBelow = 0;
        const bodyRect = modalBody.getBoundingClientRect();
        modalBody.querySelectorAll("[data-intake-card]").forEach(card => {
          const r = card.getBoundingClientRect();
          if (r.bottom > bodyRect.bottom + 14) hiddenBelow++;
        });
        if (scrollCueText) {
          scrollCueText.textContent = hiddenBelow > 0
            ? `يوجد تكملة بالأسفل (${hiddenBelow} متبقي) · مرّر للأسفل`
            : "يوجد تكملة بالأسفل · مرّر للأسفل";
        }
        scrollCue.classList.add("is-visible");
        scrollCue.setAttribute("aria-hidden", "false");
      } else {
        scrollCue.classList.remove("is-visible");
        scrollCue.setAttribute("aria-hidden", "true");
      }
    };

    const scheduleCueUpdate = () => {
      requestAnimationFrame(() => {
        updateScrollCue();
        requestAnimationFrame(updateScrollCue);
      });
    };

    if (modalBody) {
      modalBody.addEventListener("scroll", updateScrollCue, { passive: true });
      window.addEventListener("resize", updateScrollCue, { passive: true });
    }
    scrollCueBtn?.addEventListener("click", () => {
      if (!modalBody) return;
      const step = Math.max(220, Math.round(modalBody.clientHeight * 0.68));
      modalBody.scrollBy({ top: step, behavior: "smooth" });
    });

    const getSingleAge = () => {
      const cleaned = String(ageInputStr || "").trim();
      if (!cleaned) return null;
      const n = parseArNum(cleaned, false);
      return n > 0 ? n : null;
    };

    // CLIENT_03 — the two administration lists are kept LIVE while the modal is
    // open: a lightweight /api/admin/intake-list is fetched on open and re-polled
    // (a teacher enabling/editing/disabling availability appears within seconds).
    const minSlotsIn = document.getElementById("adm-intake-min-slots");
    const daySel = document.getElementById("adm-intake-day");
    const timeSel = document.getElementById("adm-intake-time");
    let liveItems = null;
    let livePoll = null;
    const readySource = () => (liveItems !== null ? liveItems : (state.adminTeachers || []));
    const refreshLive = async (rerender = true) => {
      try {
        const res = await apiFetch("/api/admin/intake-list");
        if (Array.isArray(res?.items)) { liveItems = res.items; if (rerender) renderList(); }
      } catch { /* keep the last list on a transient error */ }
    };
    if (modalBody) {
      livePoll = setInterval(() => { if (document.body.contains(modalBody)) refreshLive(); else { clearInterval(livePoll); livePoll = null; } }, 3000);
    }

    const renderList = () => {
      const allReady = readySource()
        .map(t => ({ ...t, _intake: normalizeIntakeClient(t.intake) }))
        .filter(t => t._intake.ready && t._intake.slots > 0)
        .sort((a, b) => {
          const ta = Date.parse(a._intake.updatedAt || "") || 0;
          const tb = Date.parse(b._intake.updatedAt || "") || 0;
          if (tb !== ta) return tb - ta;
          if (b._intake.slots !== a._intake.slots) return b._intake.slots - a._intake.slots;
          return String(a.name || "").localeCompare(String(b.name || ""), "ar");
        });

      const singleAge = getSingleAge();
      const activeChip = AGE_CHIPS.find(c => c.key === ageChipKey);
      const chipRange = singleAge !== null ? null : (activeChip ? activeChip.range : null);
      const q = normAr(searchQuery).trim();
      const minSlots = Math.max(0, parseArNum(String(minSlotsIn?.value || ""), false) || 0);
      const dayKey = daySel?.value || "";
      const timeKey = timeSel?.value || "";

      const afterAgeAndSearch = allReady.filter(t => {
        if (!intakeMatchesAge(t._intake, singleAge, chipRange)) return false;
        if (minSlots > 0 && (Number(t._intake.slots) || 0) < minSlots) return false;
        if (!intakeHasDay(t._intake, dayKey)) return false;
        if (!intakeTimesInBucket(t._intake, timeKey)) return false;
        if (q) {
          const hay = normAr(`${t.name || ""} ${t._intake.note || ""} ${t.phone || ""}`);
          if (!hay.includes(q)) return false;
        }
        return true;
      });

      const cntAll = afterAgeAndSearch.length;
      const cntMale = afterAgeAndSearch.filter(t => t.gender !== "female").length;
      const cntFemale = afterAgeAndSearch.filter(t => t.gender === "female").length;

      if (genderTabsWrap) {
        genderTabsWrap.innerHTML = `
          <button type="button" class="ds-tab ${genderFilter === "all" ? "active" : ""}" data-intake-gender="all">الكل <span class="act-tab-sub">(${cntAll})</span></button>
          <button type="button" class="ds-tab ${genderFilter === "male" ? "active" : ""}" data-intake-gender="male">👨‍🏫 معلمون <span class="act-tab-sub">(${cntMale})</span></button>
          <button type="button" class="ds-tab ${genderFilter === "female" ? "active" : ""}" data-intake-gender="female">👩‍🏫 معلمات <span class="act-tab-sub">(${cntFemale})</span></button>
        `;
        genderTabsWrap.querySelectorAll("[data-intake-gender]").forEach(b => {
          b.addEventListener("click", () => {
            genderFilter = b.dataset.intakeGender || "all";
            renderList();
          });
        });
      }

      const filtered = afterAgeAndSearch.filter(t => {
        if (genderFilter === "male") return t.gender !== "female";
        if (genderFilter === "female") return t.gender === "female";
        return true;
      });
      const totalSlots = filtered.reduce((acc, t) => acc + (t._intake.slots || 0), 0);
      const filtHint = [
        minSlots > 0 ? `مقاعد ≥ ${minSlots}` : "",
        dayKey ? `يوم: ${INTAKE_DAY_LABEL[dayKey] || dayKey}` : "",
        timeKey ? `وقت: ${(INTAKE_TIME_BUCKETS.find(b => b.key === timeKey) || {}).label || timeKey}` : "",
      ].filter(Boolean).join(" · ");
      const ageLabelHint = (singleAge !== null
        ? ` · مناسب لعمر ${singleAge} سنة`
        : (activeChip && activeChip.key !== "all" ? ` · فئة ${activeChip.label} سنة` : "")) + (filtHint ? ` · ${filtHint}` : "");

      if (!allReady.length) {
        listWrap.innerHTML = `
          <div class="empty-state" style="padding:24px 14px;">
            <div style="font-size:28px;margin-bottom:6px;">🎓</div>
            <div style="font-weight:800;color:#0F2B23;margin-bottom:4px;">لا يوجد معلمون مفعّلون لاستقبال طلاب حالياً</div>
            <div class="field-hint">بمجرد أن يفعّل أي معلم أو معلمة خيار «استقبال طلاب جدد» من صفحته الرئيسية، سيظهر هنا فوراً بسرية تامة.</div>
          </div>
        `;
        scheduleCueUpdate();
        return;
      }

      if (!filtered.length) {
        listWrap.innerHTML = `
          <div class="act-summary-strip is-warn">
            <span>🔎 لا يوجد معلم/ة مطابق للفلتر الحالي${esc(ageLabelHint)} (المتاحون بالإجمال: ${allReady.length})</span>
          </div>
          <div class="empty-state">جرّب مسح العمر أو تغيير الفئة (معلمون / معلمات).</div>
        `;
        scheduleCueUpdate();
        return;
      }

      listWrap.innerHTML = `
        <div class="act-summary-strip">
          <span>🎓 عرض <strong>${filtered.length}</strong> معلم/ة جاهز · إجمالي <strong>${totalSlots} مقعد متاح</strong>${esc(ageLabelHint)}</span>
        </div>
        ${filtered.map((t, idx) => {
          const ink = t._intake;
          const isFem = t.gender === "female";
          const waMsg = `السلام عليكم ورحمة الله وبركاته ${isFem ? "معلمتنا الفاضلة" : "أستاذنا الفاضل"} ${t.name} 🌿\nبناءً على استعدادكم لاستقبال طلاب جدد في أكاديمية اقرأ، لدينا طالب جديد${singleAge !== null ? ` (عمره ${singleAge} سنوات)` : ""} نود تحويله لكم بإذن الله.`;
          const waHref = toWaHref(t.phone, waMsg);
          return `
            <article class="intake-teacher-card" data-intake-card="1">
              <div class="itc-head">
                <div class="itc-title-wrap">
                  <div class="itc-name">
                    <span class="act-idx-badge">${idx + 1} / ${filtered.length}</span>
                    <span>${isFem ? "👩‍🏫" : "👨‍🏫"} ${esc(t.name)}</span>
                  </div>
                  <div class="itc-sub">
                    <span class="itc-gender-chip ${isFem ? "is-fem" : "is-male"}">${isFem ? "معلمة" : "معلم"}</span>
                    <span>لديه ${t.studentCount || 0} طالب نشط</span>
                    ${ink.updatedAtAmman ? `<span>· 🕒 ${esc(ink.updatedAtAmman)}</span>` : ""}
                  </div>
                </div>
              </div>
              <div class="itc-pills">
                <span class="itc-pill-slots">🟢 يستقبل ${esc(formatIntakeSlots(ink.slots))}</span>
                <span class="itc-pill-age">🎂 الأعمار: ${esc(formatIntakeAgeRange(ink))}</span>
                ${ink.days.length ? `<span class="itc-pill-age">📅 ${esc(formatIntakeDays(ink))}</span>` : ""}
                ${ink.times.length ? `<span class="itc-pill-age">⏰ ${esc(formatIntakeTimes(ink))}</span>` : ""}
              </div>
              ${ink.note ? `<div class="itc-note">📝 ${esc(ink.note)}</div>` : ""}
              <div class="itc-actions">
                ${waHref ? `<a href="${esc(waHref)}" target="_blank" rel="noopener" class="btn btn-soft-green btn-sm itc-btn">📱 واتساب</a>` : ""}
                <button type="button" class="btn btn-primary btn-sm itc-btn" data-intake-dec="${esc(t.id)}">✅ تم تحويل طالب (-1 مقعد)</button>
                <button type="button" class="btn btn-outline btn-sm itc-btn" data-intake-open="${esc(t.id)}">👤 فتح الكشف</button>
              </div>
            </article>
          `;
        }).join("")}
      `;

      listWrap.querySelectorAll("[data-intake-dec]").forEach(btn => {
        btn.addEventListener("click", async () => {
          const tid = btn.dataset.intakeDec;
          const target = (state.adminTeachers || []).find(x => x.id === tid) || (liveItems || []).find(x => x.id === tid);
          if (!target) return;
          btn.disabled = true;
          btn.textContent = "⏳…";
          try {
            const res = await apiFetch("/api/admin/teacher/intake", {
              method: "POST",
              body: { teacherId: tid, action: "decrement" },
            });
            const next = normalizeIntakeClient(res.intake);
            target.intake = next;
            if (liveItems) { const li = liveItems.find(x => x.id === tid); if (li) li.intake = next; }
            renderAdminView();
            renderList();
            toast(next.ready
              ? `✅ تم تسجيل تحويل طالب لـ ${target.name} (المتبقي: ${next.slots} مقعد)`
              : `✅ تم تسجيل آخر طالب لـ ${target.name} — لم يعد لديه مقاعد متاحة`);
          } catch (err) {
            btn.disabled = false;
            btn.textContent = "✅ تم تحويل طالب (-1 مقعد)";
            toast(err.message || "تعذّر تحديث المقاعد", true);
          }
        });
      });

      listWrap.querySelectorAll("[data-intake-open]").forEach(btn => {
        btn.addEventListener("click", () => {
          const tid = btn.dataset.intakeOpen;
          const target = (state.adminTeachers || []).find(x => x.id === tid);
          if (!target) return;
          closeModal();
          ensureFullTeacher(target).then(full => {
            state.activeModalTeacherId = full.id;
            state.showSettlePanel = false;
            renderAdminTeacherModal(full);
          }).catch(err => toast(err.message || "تعذّر فتح الكشف", true));
        });
      });

      scheduleCueUpdate();
    };

    const syncAgeChipUi = () => {
      document.querySelectorAll("[data-intake-age-chip]").forEach(b => {
        b.classList.toggle("is-active", b.dataset.intakeAgeChip === ageChipKey && !ageInputStr.trim());
      });
      if (ageClear) ageClear.style.display = ageInputStr.trim() ? "inline-flex" : "none";
    };

    ageIn?.addEventListener("input", () => {
      ageInputStr = ageIn.value || "";
      if (ageInputStr.trim()) ageChipKey = "all";
      syncAgeChipUi();
      renderList();
    });
    ageClear?.addEventListener("click", () => {
      ageInputStr = "";
      if (ageIn) ageIn.value = "";
      syncAgeChipUi();
      renderList();
    });
    document.querySelectorAll("[data-intake-age-chip]").forEach(b => {
      b.addEventListener("click", () => {
        ageChipKey = b.dataset.intakeAgeChip || "all";
        ageInputStr = "";
        if (ageIn) ageIn.value = "";
        syncAgeChipUi();
        renderList();
      });
    });
    searchIn?.addEventListener("input", () => {
      searchQuery = searchIn.value || "";
      if (searchClear) searchClear.style.display = searchQuery.trim() ? "inline-flex" : "none";
      renderList();
    });
    searchClear?.addEventListener("click", () => {
      searchQuery = "";
      if (searchIn) searchIn.value = "";
      if (searchClear) searchClear.style.display = "none";
      renderList();
    });
    minSlotsIn?.addEventListener("input", renderList);
    daySel?.addEventListener("change", renderList);
    timeSel?.addEventListener("change", renderList);

    renderList();
    // Fetch the live list right away so the panel is authoritative on open.
    refreshLive();
  }


  function formatKpiStars(stars) {
    const n = Math.max(0, Math.min(5, Math.round(Number(stars) || 0)));
    return "★".repeat(n) + "☆".repeat(5 - n);
  }

  function renderKpiPillHtml(kpi, opts = {}) {
    const clickable = Boolean(opts.clickable);
    const teacherId = String(opts.teacherId || "");
    const onDark = Boolean(opts.onDark);
    const isSelf = Boolean(opts.isTeacherSelf);
    const compact = Boolean(opts.compact);
    const k = (kpi && typeof kpi === "object") ? kpi : null;
    const isNew = !k || k.isNew || k.score === null || k.score === undefined;
    const tier = isNew ? "new" : String(k.tier || "1");
    const cls = `kpi-pill tier-${tier}${clickable ? " is-btn" : ""}${onDark ? " on-dark" : ""}${compact ? " is-compact" : ""}`;
    const title = isNew
      ? "مؤشر الأداء (KPI) — جديد · يبدأ التقييم الشهري الرسمي الشهر المقبل"
      : `مؤشر الأداء (KPI): ${k.score}% (${k.label || ""}) · التقييم الرسمي يبدأ الشهر المقبل`;
    const inner = isNew
      ? `<span class="kpi-tag">KPI</span><span class="kpi-new-lbl">جديد</span>`
      : `<span class="kpi-tag">KPI</span><span class="kpi-stars" dir="ltr" aria-label="${k.stars} من 5 نجوم">${formatKpiStars(k.stars)}</span><span class="kpi-score" dir="ltr">${k.score}%</span>`;

    if (clickable) {
      const attr = isSelf
        ? `id="btn-teacher-kpi-info"`
        : `data-open-kpi-board="${esc(teacherId)}"`;
      return `<button type="button" class="${cls}" ${attr} title="${esc(title)}">${inner}</button>`;
    }
    return `<span class="${cls}" title="${esc(title)}">${inner}</span>`;
  }

  // === v161: Madinah Mushaf Juz -> Surah map (verified, all 30 Ajza) ===
  const JUZ_SURAHS = {"1":[1,2],"2":[2],"3":[2,3],"4":[3,4],"5":[4],"6":[4,5],"7":[5,6],"8":[6,7],"9":[7,8],"10":[8,9],"11":[9,10,11],"12":[11,12],"13":[12,13,14],"14":[15,16],"15":[17,18],"16":[18,19,20],"17":[21,22],"18":[23,24,25],"19":[25,26,27],"20":[27,28,29],"21":[29,30,31,32,33],"22":[33,34,35,36],"23":[36,37,38,39],"24":[39,40,41],"25":[41,42,43,44,45],"26":[46,47,48,49,50,51],"27":[51,52,53,54,55,56,57],"28":[58,59,60,61,62,63,64,65,66],"29":[67,68,69,70,71,72,73,74,75,76,77],"30":[78,79,80,81,82,83,84,85,86,87,88,89,90,91,92,93,94,95,96,97,98,99,100,101,102,103,104,105,106,107,108,109,110,111,112,113,114]};
  const SURAH_NAMES_AR = ["الفاتحة","البقرة","آل عمران","النساء","المائدة","الأنعام","الأعراف","الأنفال","التوبة","يونس","هود","يوسف","الرعد","إبراهيم","الحجر","النحل","الإسراء","الكهف","مريم","طه","الأنبياء","الحج","المؤمنون","النور","الفرقان","الشعراء","النمل","القصص","العنكبوت","الروم","لقمان","السجدة","الأحزاب","سبأ","فاطر","يس","الصافات","ص","الزمر","غافر","فصلت","الشورى","الزخرف","الدخان","الجاثية","الأحقاف","محمد","الفتح","الحجرات","ق","الذاريات","الطور","النجم","القمر","الرحمن","الواقعة","الحديد","المجادلة","الحشر","الممتحنة","الصف","الجمعة","المنافقون","التغابن","الطلاق","التحريم","الملك","القلم","الحاقة","المعارج","نوح","الجن","المزمل","المدثر","القيامة","الإنسان","المرسلات","النبأ","النازعات","عبس","التكوير","الانفطار","المطففين","الانشقاق","البروج","الطارق","الأعلى","الغاشية","الفجر","البلد","الشمس","الليل","الضحى","الشرح","التين","العلق","القدر","البينة","الزلزلة","العاديات","القارعة","التكاثر","العصر","الهمزة","الفيل","قريش","الماعون","الكوثر","الكافرون","النصر","المسد","الإخلاص","الفلق","الناس"];
  const AR_DIG = n => String(n).replace(/[0-9]/g, d => "٠١٢٣٤٥٦٧٨٩"[d]);
  function juzSurahList(j) { return JUZ_SURAHS[String(j)] || []; }
  function surahNameAr(n) { return SURAH_NAMES_AR[n - 1] || String(n); }
  const SURAH_AYAH_COUNTS = [
    7, 286, 200, 176, 120, 165, 206, 75, 129, 109,
    123, 111, 43, 52, 99, 128, 111, 110, 98, 135,
    112, 78, 118, 64, 77, 227, 93, 88, 69, 60,
    34, 30, 73, 54, 45, 83, 182, 88, 75, 85,
    54, 53, 89, 59, 37, 35, 38, 29, 18, 45,
    60, 49, 62, 55, 78, 96, 29, 22, 24, 13,
    14, 11, 11, 18, 12, 12, 30, 52, 52, 44,
    28, 28, 20, 56, 40, 31, 50, 40, 46, 42,
    29, 19, 36, 25, 22, 17, 19, 26, 30, 20,
    15, 21, 11, 8, 8, 19, 5, 8, 8, 11,
    11, 8, 3, 9, 5, 4, 7, 3, 6, 3,
    5, 4, 5, 6
  ];
  function surahAyahCount(n) { return SURAH_AYAH_COUNTS[n - 1] || 286; }
  function normArSearch(s) {
    return String(s || "").trim()
      .replace(/[\u064B-\u065F\u0670]/g, "")
      .replace(/[أإآٱ]/g, "ا")
      .replace(/ة/g, "ه")
      .replace(/ى/g, "ي")
      .toLowerCase();
  }
  function juzLabelAr(j) { return Number(j) === 30 ? "جزء عمّ (الجزء ٣٠)" : (Number(j) === 29 ? "جزء تبارك (الجزء ٢٩)" : `الجزء ${AR_DIG(j)}`); }
  // CLIENT_02 — Arabic ordinal for a Juz, in the genitive form used after «الجزء»
  // (matches the academy's own issued certificates).
  const JUZ_ORDINALS_AR = { 1: "الأول", 2: "الثاني", 3: "الثالث", 4: "الرابع", 5: "الخامس", 6: "السادس", 7: "السابع", 8: "الثامن", 9: "التاسع", 10: "العاشر", 11: "الحادي عشر", 12: "الثاني عشر", 13: "الثالث عشر", 14: "الرابع عشر", 15: "الخامس عشر", 16: "السادس عشر", 17: "السابع عشر", 18: "الثامن عشر", 19: "التاسع عشر", 20: "العشرين", 21: "الحادي والعشرين", 22: "الثاني والعشرين", 23: "الثالث والعشرين", 24: "الرابع والعشرين", 25: "الخامس والعشرين", 26: "السادس والعشرين", 27: "السابع والعشرين", 28: "الثامن والعشرين", 29: "التاسع والعشرين", 30: "الثلاثين" };
  function juzOrdinalAr(j) { return JUZ_ORDINALS_AR[Number(j)] || String(j); }
  function normCompletedSurahs(raw) {
    const out = {};
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
    Object.keys(raw).forEach(k => {
      const j = parseInt(k, 10);
      if (!(j >= 1 && j <= 30) || !Array.isArray(raw[k])) return;
      const allowed = new Set(juzSurahList(j));
      const arr = Array.from(new Set(raw[k].map(Number).filter(n => allowed.has(n)))).sort((a, b) => a - b);
      if (arr.length) out[String(j)] = arr;
    });
    return out;
  }
  function countSurahsTotal(cs) { return Object.values(cs || {}).reduce((a, arr) => a + (Array.isArray(arr) ? arr.length : 0), 0); }
  // Partial-progress chip text, e.g. "📖 جزء عمّ (٥/٣٧ سورة)" (skips Ajza already fully completed)
  function surahProgressChipsText(hifz) {
    const cs = normCompletedSurahs(hifz && hifz.completedSurahs);
    const done = new Set(Array.isArray(hifz && hifz.completedJuz) ? hifz.completedJuz.map(Number) : []);
    return Object.keys(cs).map(Number).filter(j => !done.has(j) && cs[String(j)].length < juzSurahList(j).length)
      .sort((a, b) => b - a)
      .map(j => `📖 ${j === 30 ? "جزء عمّ" : (j === 29 ? "جزء تبارك" : "جزء " + AR_DIG(j))} (${AR_DIG(cs[String(j)].length)}/${AR_DIG(juzSurahList(j).length)} سورة)`);
  }

  // Lines like "جزء عمّ (٥/٣٧): النبأ، النازعات، …" for parent reports (partial Ajza only; completed Ajza are listed with الأجزاء المنجزة)
  function buildSurahProgressSummary(rawCs, completedJuz) {
    const cs = normCompletedSurahs(rawCs);
    const done = new Set((completedJuz || []).map(Number));
    return Object.keys(cs).map(Number).filter(j => !done.has(j) && cs[String(j)].length < juzSurahList(j).length)
      .sort((a, b) => b - a)
      .map(j => {
        const arr = cs[String(j)];
        const nm = arr.map(surahNameAr);
        const shown = nm.length > 8 ? nm.slice(-8).join("، ") + ` و${AR_DIG(nm.length - 8)} سور أخرى` : nm.join("، ");
        return `${j === 30 ? "جزء عمّ" : (j === 29 ? "جزء تبارك" : "الجزء " + AR_DIG(j))} (${AR_DIG(arr.length)}/${AR_DIG(juzSurahList(j).length)} سورة): ${shown}`;
      });
  }

  function openTeacherKpiInfoModal(teacher) {
    const t = teacher || state.teacher;
    if (!t) return;
    const k = (t.kpi && typeof t.kpi === "object") ? t.kpi : { isNew: true, score: null, stars: 0, label: "جديد", tier: "new", breakdown: { logging: 0, schedule: 0, achievements: 0, settlement: 0 } };
    const b = k.breakdown || { logging: 0, schedule: 0, achievements: 0, settlement: 0 };
    const criteria = [
      { key: "logging", title: "١. الانتظام بالتسجيل والدخول المستمر", max: 20, val: Number(b.logging) || 0, desc: "الدخول المنتظم إلى المنصة وتسجيل حصص الطلاب أولاً بأول بالتاريخ واليوم." },
      { key: "achievements", title: "٢. توثيق وتحديث إنجازات الطلاب شهرياً (الحفظ والتميّز)", max: 50, val: Number(b.achievements) || 0, desc: "توثيق الإنجازات الحالية لجميع الطلاب يمنح حتى ٣٠ نقطة، والتحديث الشهري المستمر لسور وإنجازات كل طالب يرفعها حتى ٤٥ نقطة (لتصل النتيجة الإجمالية بحد أقصى إلى ٩٤–٩٥٪ لمن يحدّث جميع طلابه شهرياً)." },
      { key: "schedule", title: "٣. تنفيذ الحصص والالتزام بالبرنامج", max: 20, val: Number(b.schedule) || 0, desc: "استكمال الحصص المتفق عليها أسبوعياً لكل طالب نشط دون انقطاع." },
      { key: "settlement", title: "٤. الكشف النهائي والمستحقات", max: 10, val: Number(b.settlement) || 0, desc: "مراجعة الكشف النهائي بانتظام ورفعه خلال موعد الـ ٧٢ ساعة الشهري المحدد." },
    ];

    openModal(`
      <div class="modal-head">
        <div>
          <h3 class="modal-title">🏆 مؤشر الأداء (KPI) وتقييم النجوم</h3>
          <div class="field-hint">${esc(t.name)}</div>
        </div>
        <button type="button" class="icon-close" data-close-modal aria-label="إغلاق">✕</button>
      </div>
      <div class="modal-scroll-stage">
        <div class="modal-body act-modal-body" style="display:flex;flex-direction:column;gap:12px;">
          <div class="kpi-hero-card tier-${esc(k.isNew ? "new" : (k.tier || "1"))}">
            ${k.isNew ? `
              <div class="kpi-hero-stars">KPI · جديد</div>
              <div class="kpi-hero-sub">يبدأ حساب النجوم تلقائياً فور إضافة طلاب نشطين وتسجيل حصصهم.</div>
            ` : `
              <div class="kpi-hero-top">
                <span class="kpi-hero-stars" dir="ltr">${formatKpiStars(k.stars)}</span>
                <span class="kpi-hero-pct" dir="ltr">${k.score}%</span>
              </div>
              <div class="kpi-hero-label">التصنيف الحالي: <strong>${esc(k.label || "")}</strong> · ${Number(k.activeStudents) || 0} طالب نشط</div>
            `}
            <div class="kpi-cycle-note">📅 معاينة الشهر الحالي — يبدأ التقييم الشهري الأول رسمياً <strong>الشهر المقبل (يناير ٢٠٢٧)</strong>، وتتجدد النجوم كل شهر تلقائياً بناءً على مدخلاتك على المنصة.</div>
          </div>

          <div class="kpi-weights-note">⚖️ توزيع التقييم: توثيق وتحديث الإنجازات <strong>٥٠</strong> (٣٠ تسجيل + حتى ١٥ تحديث شهري = ٤٥) · الانتظام بالتسجيل <strong>٢٠</strong> · تنفيذ الحصص <strong>٢٠</strong> · الكشف النهائي <strong>١٠</strong> — أعلى تقييم كلي <strong>٩٤–٩٥٪</strong></div>
          <div class="kpi-criteria-list">
            ${criteria.map(c => {
              const pct = Math.max(0, Math.min(100, Math.round((c.val / c.max) * 100)));
              return `
                <div class="kpi-crit-item">
                  <div class="kpi-crit-head">
                    <span class="kpi-crit-title">${c.title}</span>
                    <span class="kpi-crit-pts" dir="ltr">${c.val} / ${c.max}</span>
                  </div>
                  <div class="kpi-bar-track"><div class="kpi-bar-fill" style="width:${pct}%;"></div></div>
                  <div class="kpi-crit-desc">${c.desc}</div>
                </div>
              `;
            }).join("")}
          </div>

          <div class="kpi-encouragement-box">
            🌟 يتم في بداية كل شهر تكريم المعلمين والمعلمات المتميزين والأكثر التزاماً بشهادات تكريم تقديرية وإبراز تميّزهم على صفحات الأكاديمية ومجموعة الكادر.
          </div>
        </div>
      </div>
      <div class="modal-foot" style="justify-content:flex-end;">
        <button type="button" class="btn btn-primary btn-sm" data-close-modal>حسناً</button>
      </div>
    `);
  }

  function openAdminKpiBoardModal(focusTeacherId = "") {
    let tabFilter = "all"; // all | male | female | top
    let searchQuery = "";
    const allTeachers = Array.isArray(state.adminTeachers) ? state.adminTeachers : [];

    if (focusTeacherId) {
      const target = allTeachers.find(x => x.id === focusTeacherId);
      if (target && target.name) searchQuery = target.name;
    }

    const sortByKpi = list => [...list].sort((a, b) => {
      const ka = a.kpi || {};
      const kb = b.kpi || {};
      const sa = (!ka.isNew && typeof ka.score === "number") ? ka.score : -1;
      const sb = (!kb.isNew && typeof kb.score === "number") ? kb.score : -1;
      if (sb !== sa) return sb - sa;
      return String(a.name || "").localeCompare(String(b.name || ""), "ar");
    });

    const ratedAll = allTeachers.filter(t => t.kpi && !t.kpi.isNew && typeof t.kpi.score === "number");
    const topAll = sortByKpi(ratedAll.filter(t => (t.kpi.stars || 0) >= 4));
    const avgScore = ratedAll.length
      ? Math.round(ratedAll.reduce((acc, t) => acc + (Number(t.kpi.score) || 0), 0) / ratedAll.length)
      : 0;

    openModal(`
      <div class="modal-head">
        <div>
          <h3 class="modal-title">🏆 مؤشر الأداء (KPI) وتقييم النجوم</h3>
          <div class="field-hint">تقييم شهري ديناميكي لالتزام جميع المعلمين والمعلمات على المنصة</div>
        </div>
        <button type="button" class="icon-close" data-close-modal aria-label="إغلاق">✕</button>
      </div>
      <div class="modal-scroll-stage">
        <div class="modal-body act-modal-body" id="adm-kpi-modal-body">
          <div class="kpi-board-info-strip">
            📊 يتغيّر التقييم شهرياً تلقائياً — <strong>توثيق الإنجازات الحالية لجميع الطلاب يمنح حتى ٣٠ نقطة، والتحديث الشهري المستمر لسور وإنجازات كل طالب يرفعها حتى ٤٥ نقطة من ٥٠</strong> (لتصل النتيجة الإجمالية بحد أقصى إلى <strong>٩٤–٩٥٪</strong> لمن يحدّث جميع طلابه شهرياً) · الانتظام بالتسجيل ٢٠ · تنفيذ الحصص ٢٠ · الكشف النهائي ١٠ — <strong>يبدأ التقييم الشهري الأول رسمياً الشهر المقبل (يناير ٢٠٢٧)</strong>.
          </div>

          <div class="kpi-board-summary-row">
            <div class="kpi-sum-chip"><span>المقيّمون</span><strong>${ratedAll.length}</strong></div>
            <div class="kpi-sum-chip is-gold"><span style="white-space:nowrap;">🌟 المتميزون (٤–٥★)</span><strong>${topAll.length}</strong></div>
            <div class="kpi-sum-chip is-teal"><span>متوسط KPI</span><strong dir="ltr">${avgScore}%</strong></div>
          </div>

          <div class="kpi-filter-tabs" id="adm-kpi-filter-tabs">
            <button type="button" class="ds-tab active" data-kpi-tab="all">الكل <span class="act-tab-sub">(${allTeachers.length})</span></button>
            <button type="button" class="ds-tab" data-kpi-tab="male">👨‍🏫 معلمون <span class="act-tab-sub">(${allTeachers.filter(t => t.gender !== "female").length})</span></button>
            <button type="button" class="ds-tab" data-kpi-tab="female">👩‍🏫 معلمات <span class="act-tab-sub">(${allTeachers.filter(t => t.gender === "female").length})</span></button>
            <button type="button" class="ds-tab" data-kpi-tab="top">🌟 المتميزون <span class="act-tab-sub">(${topAll.length})</span></button>
          </div>

          <div class="act-search-wrap" style="margin-top:8px;">
            <span class="act-search-icon" aria-hidden="true">🔍</span>
            <input type="search" id="adm-kpi-search" class="act-search-input" placeholder="بحث باسم المعلم أو المعلمة…" autocomplete="off" spellcheck="false" value="${esc(searchQuery)}" />
            <button type="button" id="adm-kpi-search-clear" class="act-search-clear" style="display:${searchQuery ? "inline-flex" : "none"};" aria-label="مسح البحث">✕</button>
          </div>

          <div id="adm-kpi-list-wrap" class="act-list-flow" style="margin-top:10px;"></div>
        </div>
        <div id="adm-kpi-scroll-cue" class="modal-scroll-cue" aria-hidden="true">
          <button type="button" id="adm-kpi-scroll-cue-btn" class="modal-scroll-cue-pill">
            <span class="cue-arrow" aria-hidden="true">⬇️</span>
            <span id="adm-kpi-scroll-cue-text">يوجد تكملة بالأسفل · مرّر للأسفل</span>
          </button>
        </div>
      </div>
      <div class="modal-foot" style="display:flex;gap:8px;flex-wrap:wrap;justify-content:space-between;align-items:center;">
        <button type="button" id="btn-copy-kpi-honor-roll" class="btn btn-gold btn-sm" style="flex:1;min-width:200px;">📋 نسخ قائمة المتميزين للتكريم (${topAll.length})</button>
        <button type="button" class="btn btn-outline btn-sm" data-close-modal>إغلاق</button>
      </div>
    `);

    const modalBody = document.getElementById("adm-kpi-modal-body");
    const tabsWrap = document.getElementById("adm-kpi-filter-tabs");
    const searchIn = document.getElementById("adm-kpi-search");
    const searchClear = document.getElementById("adm-kpi-search-clear");
    const listWrap = document.getElementById("adm-kpi-list-wrap");
    const scrollCue = document.getElementById("adm-kpi-scroll-cue");
    const scrollCueBtn = document.getElementById("adm-kpi-scroll-cue-btn");
    const scrollCueText = document.getElementById("adm-kpi-scroll-cue-text");
    const copyHonorBtn = document.getElementById("btn-copy-kpi-honor-roll");

    const updateScrollCue = () => {
      if (!modalBody || !scrollCue) return;
      if (!document.body.contains(modalBody)) {
        window.removeEventListener("resize", updateScrollCue);
        return;
      }
      const remainingPx = modalBody.scrollHeight - modalBody.scrollTop - modalBody.clientHeight;
      if (remainingPx > 12) {
        let hiddenBelow = 0;
        const bodyRect = modalBody.getBoundingClientRect();
        modalBody.querySelectorAll("[data-kpi-card]").forEach(card => {
          const r = card.getBoundingClientRect();
          if (r.bottom > bodyRect.bottom + 14) hiddenBelow++;
        });
        if (scrollCueText) {
          scrollCueText.textContent = hiddenBelow > 0
            ? `يوجد تكملة بالأسفل (${hiddenBelow} متبقي) · مرّر للأسفل`
            : "يوجد تكملة بالأسفل · مرّر للأسفل";
        }
        scrollCue.classList.add("is-visible");
        scrollCue.setAttribute("aria-hidden", "false");
      } else {
        scrollCue.classList.remove("is-visible");
        scrollCue.setAttribute("aria-hidden", "true");
      }
    };

    const scheduleCueUpdate = () => {
      requestAnimationFrame(() => {
        updateScrollCue();
        requestAnimationFrame(updateScrollCue);
      });
    };

    if (modalBody) {
      modalBody.addEventListener("scroll", updateScrollCue, { passive: true });
      window.addEventListener("resize", updateScrollCue, { passive: true });
    }
    scrollCueBtn?.addEventListener("click", () => {
      if (!modalBody) return;
      const step = Math.max(220, Math.round(modalBody.clientHeight * 0.68));
      modalBody.scrollBy({ top: step, behavior: "smooth" });
    });

    const renderList = () => {
      let list = sortByKpi(allTeachers);
      if (tabFilter === "male") list = list.filter(t => t.gender !== "female");
      else if (tabFilter === "female") list = list.filter(t => t.gender === "female");
      else if (tabFilter === "top") list = list.filter(t => t.kpi && !t.kpi.isNew && (t.kpi.stars || 0) >= 4);

      const q = normAr(searchQuery);
      if (q) {
        list = list.filter(t => normAr(t.name).includes(q));
      }

      if (!list.length) {
        listWrap.innerHTML = `<div class="empty-state" style="padding:24px 12px;">لا يوجد معلمون أو معلمات مطابقون لهذا الفلتر حالياً.</div>`;
        scheduleCueUpdate();
        return;
      }

      const total = list.length;
      listWrap.innerHTML = list.map((t, idx) => {
        const k = t.kpi || { isNew: true, score: null, stars: 0, tier: "new", label: "جديد", activeStudents: t.studentCount || 0, breakdown: { logging: 0, schedule: 0, achievements: 0, settlement: 0 } };
        const b = k.breakdown || { logging: 0, schedule: 0, achievements: 0, settlement: 0 };
        const bars = [
          { lbl: "التسجيل", val: Number(b.logging) || 0, max: 20 },
          { lbl: "الإنجازات", val: Number(b.achievements) || 0, max: 50 },
          { lbl: "الحصص", val: Number(b.schedule) || 0, max: 20 },
          { lbl: "الكشف", val: Number(b.settlement) || 0, max: 10 },
        ];
        const roleTxt = isDirectorTeacher(t) ? "👑 المدير" : (t.gender === "female" ? "👩‍🏫 معلمة" : "👨‍🏫 معلم");
        return `
          <div class="kpi-teacher-card tier-${esc(k.isNew ? "new" : (k.tier || "1"))}" data-kpi-card="${esc(t.id)}">
            <div class="ktc-head">
              <div class="ktc-title-wrap">
                <span class="ktc-rank" dir="ltr">${idx + 1} / ${total}</span>
                <span class="ktc-name">${esc(t.name)}</span>
              </div>
              ${renderKpiPillHtml(k)}
            </div>
            <div class="ktc-meta">
              <span>${roleTxt}</span>
              <span>·</span>
              <span>${Number(k.activeStudents ?? t.studentCount ?? 0)} طالب نشط</span>
              ${!k.isNew && k.label ? `<span>·</span><strong>${esc(k.label)}</strong>` : ""}
            </div>
            ${!k.isNew ? `
              <div class="ktc-bars-grid">
                ${bars.map(bar => {
                  const pct = Math.max(0, Math.min(100, Math.round((bar.val / bar.max) * 100)));
                  return `
                    <div class="ktc-bar-item">
                      <div class="ktc-bar-top">
                        <span>${bar.lbl}</span>
                        <span dir="ltr">${bar.val}/${bar.max}</span>
                      </div>
                      <div class="kpi-bar-track sm"><div class="kpi-bar-fill" style="width:${pct}%;"></div></div>
                    </div>
                  `;
                }).join("")}
              </div>
            ` : `<div class="field-hint" style="margin:6px 0 4px;">بانتظار تسجيل طلاب نشطين لبدء التقييم الشهري.</div>`}
            <div class="ktc-actions">
              <button type="button" class="btn btn-outline btn-sm" data-kpi-open-sheet="${esc(t.id)}">📋 فتح الكشف</button>
            </div>
          </div>
        `;
      }).join("");

      listWrap.querySelectorAll("[data-kpi-open-sheet]").forEach(btn => {
        btn.addEventListener("click", () => {
          const tid = btn.dataset.kpiOpenSheet;
          const target = allTeachers.find(x => x.id === tid);
          if (!target) return;
          btn.disabled = true;
          btn.textContent = "⏳…";
          ensureFullTeacher(target).then(full => {
            openFullSheetModal(full);
          }).catch(err => {
            btn.disabled = false;
            btn.textContent = "📋 فتح الكشف";
            toast(err.message || "تعذّر فتح الكشف", true);
          });
        });
      });

      scheduleCueUpdate();
    };

    tabsWrap?.querySelectorAll("[data-kpi-tab]").forEach(btn => {
      btn.addEventListener("click", () => {
        tabFilter = btn.dataset.kpiTab || "all";
        tabsWrap.querySelectorAll("[data-kpi-tab]").forEach(b => b.classList.toggle("active", b === btn));
        if (modalBody) modalBody.scrollTop = 0;
        renderList();
      });
    });

    searchIn?.addEventListener("input", () => {
      searchQuery = searchIn.value || "";
      if (searchClear) searchClear.style.display = searchQuery.trim() ? "inline-flex" : "none";
      if (modalBody) modalBody.scrollTop = 0;
      renderList();
    });
    searchClear?.addEventListener("click", () => {
      searchQuery = "";
      if (searchIn) searchIn.value = "";
      if (searchClear) searchClear.style.display = "none";
      if (modalBody) modalBody.scrollTop = 0;
      renderList();
    });

    copyHonorBtn?.addEventListener("click", () => {
      if (!topAll.length) {
        toast("لا يوجد معلمون بتقييم ٤–٥ نجوم بعد في هذه المعاينة", true);
        return;
      }
      const lines = [
        "🏆 قائمة المعلمين والمعلمات المتميزين — أكاديمية اقرأ التعليمية",
        "🌟 مؤشر الأداء والالتزام (KPI — ٤ و٥ نجوم) لشهادات التكريم:",
        "",
        ...topAll.map((t, i) => `${i + 1}. ${t.name} — ${formatKpiStars(t.kpi.stars)} (KPI ${t.kpi.score}%)`),
        "",
        "بارك الله في جهودكم وعطائكم المستمر في خدمة كتاب الله 🌿",
      ];
      copyText(lines.join("\n"));
      toast(`✅ تم نسخ قائمة المتميزين (${topAll.length} معلم/ة) جاهزة للتكريم`);
    });

    renderList();
  }

  function parseArNum(v, allowNeg = false) {
    const ar = "٠١٢٣٤٥٦٧٨٩";
    let s = String(v ?? "").trim().replace(/[٠-٩]/g, ch => String(ar.indexOf(ch))).replace(/[−–—]/g, "-");
    const neg = allowNeg && (s.startsWith("-") || s.endsWith("-"));
    const digits = s.replace(/[^0-9]/g, "");
    if (digits === "") return 0;
    const n = Number.parseInt(digits, 10) || 0;
    return neg ? -n : n;
  }
  
  
  function getTeacherCommitmentInfo(t) {
    const nowMs = Date.now();
    const tsList = [t.lastVisitedAt, t.lastUpdatedAt].filter(Boolean).map(x => Date.parse(x)).filter(ms => Number.isFinite(ms) && ms > 0);
    const lastMs = tsList.length ? Math.max(...tsList) : 0;
    const daysInactive = lastMs ? Math.max(0, Math.floor((nowMs - lastMs) / 86400000)) : 999;
    const todayS = Number(t.todaySessions) || 0;
    const weekS = Number(t.weekSessions) || 0;
    const lastAmman = t.lastUpdatedAtAmman || t.lastVisitedAtAmman || t.lastSavedAtAmman || "";
    let tier = "active"; // active (0-1d) | grey (2-6d) | red (7+d or never)
    if (!lastMs || daysInactive >= 7) tier = "red";
    else if (daysInactive >= 2) tier = "grey";
    else tier = "active";
    const isStar = tier === "active" && (todayS > 0 || weekS >= 3);
    const score = (todayS * 10) + (weekS * 2) + (lastMs ? 1 : 0);
    const daysLabel = !lastMs ? "لم يدخل بعد" : (daysInactive === 0 ? "اليوم" : (daysInactive === 1 ? "أمس (يوم واحد)" : (daysInactive === 2 ? "منذ يومين" : `منذ ${daysInactive} أيام`)));
    return { tier, isStar, daysInactive, daysLabel, lastMs, lastAmman, todayS, weekS, score };
  }

  function getTeacherPayBucket(t) {
    if (isExcludedFromPayroll(t)) return "special";
    const curM = (state.today || "").slice(0, 7);
    if (t && t.lastPaidMonth && curM && t.lastPaidMonth === curM) return "paid";
    if (t && t.payoutReady) return "ready";
    return "not_ready";
  }

  function getArMonthLabel(ym) {
    const [y, m] = String(ym || "").split("-");
    const names = ["", "كانون الثاني", "شباط", "آذار", "نيسان", "أيار", "حزيران", "تموز", "آب", "أيلول", "تشرين الأول", "تشرين الثاني", "كانون الأول"];
    const mi = parseInt(m, 10) || 0;
    return names[mi] ? `${names[mi]} ${y}` : (ym || "الشهر الحالي");
  }

  function fmtSignedHtml(n) {
    const num = Number(n) || 0;
    if (num < 0) return `<span dir="ltr" class="prepaid-num">${num}</span>`;
    return String(num);
  }
  const PUBLIC_SESSION_TYPES = ["قرآن ٣٠ دقيقة", "قرآن ٤٥ دقيقة (٢.٢٥ د)", "لغة عربية (٢.٥ د)", "سعر خاص (حسب الملاحظة)"];
  const SESSION_TYPES = ["قرآن ٣٠ دقيقة", "قرآن ٤٠ دقيقة (٢ د)", "قرآن ٤٥ دقيقة (٢.٢٥ د)", "لغة عربية (٢.٥ د)", "سعر خاص (حسب الملاحظة)"];
  // CLIENT_06 — the lesson catalogue (type × duration × compensation) is the
  // SERVER-owned trusted configuration. This array is only the recovered fallback;
  // `applyLessonCatalog()` refreshes it from the server so new lesson types and
  // durations are honoured without touching code. The rate is never recomputed in
  // the UI — it is resolved by the backend from this catalogue.
  const DEFAULT_LESSON_CATALOG = [
    { id: "lt_quran_30", name: "قرآن ٣٠ دقيقة", kind: "quran", durationMin: 30, rate: 1.5, currency: "JOD", active: true },
    { id: "lt_quran_40", name: "قرآن ٤٠ دقيقة (٢ د)", kind: "quran", durationMin: 40, rate: 2, currency: "JOD", active: true },
    { id: "lt_quran_45", name: "قرآن ٤٥ دقيقة (٢.٢٥ د)", kind: "quran", durationMin: 45, rate: 2.25, currency: "JOD", active: true },
    { id: "lt_arabic_30", name: "لغة عربية (٢.٥ د)", kind: "arabic", durationMin: 30, rate: 2.5, currency: "JOD", active: true },
    { id: "lt_islamic_30", name: "تربية إسلامية ٣٠ دقيقة", kind: "islamic", durationMin: 30, rate: 3, currency: "JOD", active: true },
    { id: "lt_custom_price", name: "سعر خاص (حسب الملاحظة)", kind: "custom", durationMin: 30, rate: 1.5, currency: "JOD", active: true, aliases: ["سعر خاص"] },
  ];
  let LESSON_CATALOG = DEFAULT_LESSON_CATALOG.map(e => ({ ...e }));
  function applyLessonCatalog(list) {
    if (Array.isArray(list) && list.length) LESSON_CATALOG = list.map(e => ({ ...e }));
  }
  const activeLessonCatalog = () => LESSON_CATALOG.filter(e => e && e.active !== false);
  // Resolve a stored session type to its catalogue entry (by name or alias).
  function lessonMetaOf(sessionType) {
    const s = String(sessionType || "").trim();
    if (!s) return null;
    return LESSON_CATALOG.find(e => String(e.name || "").trim() === s ||
      (Array.isArray(e.aliases) && e.aliases.some(a => String(a).trim() === s))) || null;
  }
  const KIND_LABEL_AR = { quran: "قرآن", arabic: "لغة عربية", islamic: "تربية إسلامية", custom: "سعر خاص" };
  function lessonKindLabel(kind) { return KIND_LABEL_AR[kind] || "حصة"; }
  // Compact "type · duration" label used on statements/PDFs (CLIENT_06 visibility).
  function lessonCellLabel(sessionType) {
    const m = lessonMetaOf(sessionType);
    if (!m) return "—";
    return `${lessonKindLabel(m.kind)} · ${AR_DIG(m.durationMin)} د`;
  }
  // Human label for a lesson type in a picker: name + kind·duration·rate, resolved
  // from the catalogue so the admin/teacher sees what they are choosing.
  function sessionTypeOptionLabel(sessionType) {
    const m = lessonMetaOf(sessionType);
    if (!m) return String(sessionType || "");
    return `${m.name} — ${lessonKindLabel(m.kind)} · ${AR_DIG(m.durationMin)} دقيقة · ${AR_DIG(m.rate)} د/حصة`;
  }
  // All selectable lesson types for ADMIN pickers: every ACTIVE catalogue entry,
  // plus the record's current (possibly now-inactive) type prepended so editing a
  // historical student never silently changes their lesson type.
  function allSessionTypeOptions(current) {
    const names = activeLessonCatalog().map(e => e.name);
    const cur = String(current || "").trim();
    if (cur && !names.includes(cur)) return [cur, ...names];
    return names.length ? names : SESSION_TYPES.slice();
  }
  // CLIENT_05 — the exceptional-accounting policy sets are SERVER-owned. These
  // arrays are only the recovered fallback; `applyExceptionConfig()` refreshes
  // them from /api/admin/overview so a change to the maintained config is honoured
  // without touching code — and the business logic below never keys off a name.
  const DEFAULT_ALLOW_40MIN_TEACHER_IDS = ["t_7bb5ee9b7daf"];
  const DEFAULT_DIRECTOR_TEACHER_IDS = ["t_47dfd461971e"];
  const DEFAULT_SPECIAL_PREPAY_TEACHER_IDS = ["t_7559ee2cafb4"];
  let ALLOW_40MIN_TEACHER_IDS = new Set(DEFAULT_ALLOW_40MIN_TEACHER_IDS);
  let DIRECTOR_TEACHER_IDS = new Set(DEFAULT_DIRECTOR_TEACHER_IDS);
  let SPECIAL_PREPAY_TEACHER_IDS = new Set(DEFAULT_SPECIAL_PREPAY_TEACHER_IDS);
  // The special-prepay per-session rate (client-confirmed ٢ د) is server-owned and
  // reaches the client through the exception config — never a code constant only.
  let SPECIAL_PREPAY_RATE = 2;
  function applyExceptionConfig(cfg) {
    if (!cfg || typeof cfg !== "object") return;
    const pick = (ids) => (Array.isArray(ids) && ids.length ? new Set(ids) : null);
    DIRECTOR_TEACHER_IDS = pick(cfg.directorIds) || DIRECTOR_TEACHER_IDS;
    SPECIAL_PREPAY_TEACHER_IDS = pick(cfg.specialPrepayIds) || SPECIAL_PREPAY_TEACHER_IDS;
    ALLOW_40MIN_TEACHER_IDS = pick(cfg.allow40minIds) || ALLOW_40MIN_TEACHER_IDS;
    const sp = Number(cfg.specialPrepayRate);
    if (Number.isFinite(sp) && sp > 0) SPECIAL_PREPAY_RATE = Math.round(sp * 100) / 100;
  }
  function isDirectorTeacher(t) { return !!(t && DIRECTOR_TEACHER_IDS.has(typeof t === "string" ? t : t.id)); }
  function isSpecialPrepayTeacher(t) { return !!(t && SPECIAL_PREPAY_TEACHER_IDS.has(typeof t === "string" ? t : t.id)); }
  function isExcludedFromPayroll(t) { return isDirectorTeacher(t) || isSpecialPrepayTeacher(t); }
  function getTeacherSessionTypes(teacher, student) {
    const allowed = Boolean((teacher && ALLOW_40MIN_TEACHER_IDS.has(teacher.id)) || (student && String(student.sessionType || "").includes("٤٠")));
    const names = activeLessonCatalog().map(e => e.name);
    const base = names.length ? names : (allowed ? SESSION_TYPES : PUBLIC_SESSION_TYPES);
    return allowed ? base : base.filter(n => !String(n).includes("٤٠"));
  }
  const SCHEDULES = ["حصة/أسبوع", "حصتان/أسبوع", "٣ حصص/أسبوع", "٤ حصص/أسبوع", "يومي"];
  const AR_WEEKDAYS = ["الأحد", "الإثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];

  function parseIsoYmd(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || "").trim());
    if (!m) return null;
    return { y: Number(m[1]), mo: Number(m[2]), d: Number(m[3]) };
  }

  function formatArabicDayDate(iso) {
    const p = parseIsoYmd(iso);
    if (!p) return String(iso || "");
    const wd = AR_WEEKDAYS[new Date(Date.UTC(p.y, p.mo - 1, p.d)).getUTCDay()] || "";
    return `${wd} ${p.y}/${String(p.mo).padStart(2, "0")}/${String(p.d).padStart(2, "0")}`;
  }

  function formatArabicDayShort(iso) {
    const p = parseIsoYmd(iso);
    if (!p) return String(iso || "");
    const wd = AR_WEEKDAYS[new Date(Date.UTC(p.y, p.mo - 1, p.d)).getUTCDay()] || "";
    return `${wd} ${p.d}/${p.mo}`;
  }

  function getStudentLastSessionInfo(s) {
    const logArr = Array.isArray(s?.log)
      ? s.log.filter(d => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d)).sort()
      : [];
    const fallbackDate = (typeof s?.lastSessionDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s.lastSessionDate.trim()))
      ? s.lastSessionDate.trim()
      : "";
    const lastDate = logArr.length ? logArr[logArr.length - 1] : fallbackDate;
    const td = state.today || "";
    if (lastDate) {
      const formatted = formatArabicDayDate(lastDate);
      if (td && lastDate === td) {
        return {
          hasDate: true,
          isToday: true,
          lastDate,
          formatted,
          text: `آخر حصة أُضيفت: اليوم (${formatted})`,
        };
      }
      return {
        hasDate: true,
        isToday: false,
        lastDate,
        formatted,
        text: `آخر حصة أُضيفت: ${formatted}`,
      };
    }
    if ((Number(s?.total) || 0) > 0 || (Number(s?.unpaid) || 0) > 0) {
      return {
        hasDate: false,
        isToday: false,
        lastDate: "",
        formatted: "",
        text: "آخر حصة أُضيفت: غير مسجّل بالتاريخ بعد (من الرصيد السابق)",
      };
    }
    return {
      hasDate: false,
      isToday: false,
      lastDate: "",
      formatted: "",
      text: "آخر حصة أُضيفت: لم تُضف حصص بعد",
    };
  }

  function renderLastSessionBadgeHtml(s) {
    const info = getStudentLastSessionInfo(s);
    const cls = info.isToday ? "is-today" : (info.hasDate ? "has-date" : "no-date");
    const ico = info.isToday ? "✅" : "📅";
    return `<div class="fs-last-session ${cls}">${ico} ${esc(info.text)}</div>`;
  }

  function renderAllDatesBtnHtml(s, attrName = "data-fs-dates-stu", extraAttr = "", extraStyle = "") {
    const logCnt = Array.isArray(s?.log) ? s.log.length : 0;
    const label = logCnt > 0 ? `📅 كل التواريخ (${logCnt})` : "📅 كل التواريخ";
    const cls = logCnt > 0 ? "fs-dates-btn has-log" : "fs-dates-btn";
    const st = extraStyle ? ` style="${extraStyle}"` : "";
    const ex = extraAttr ? ` ${extraAttr}` : "";
    return `<button type="button" class="${cls}" ${attrName}="${esc(s?.id || "")}"${ex}${st} title="عرض سجل أيام وتواريخ جميع حصص الطالب">${label}</button>`;
  }

  function getWeeklyScheduleQuota(schedule) {
    const sc = String(schedule || "");
    if (sc.includes("يومي") || sc.includes("٥") || sc.includes("5")) return 5;
    if (sc.includes("٤") || sc.includes("4")) return 4;
    if (sc.includes("٣") || sc.includes("3")) return 3;
    if (sc.includes("حصتان") || sc.includes("٢") || sc.includes("2")) return 2;
    if (sc.includes("حصة/أسبوع") || sc.includes("حصة واحدة") || sc.includes("١") || sc.includes("1")) return 1;
    return 2;
  }

  function formatQuotaSessionsAr(n) {
    if (n === 1) return "حصة واحدة";
    if (n === 2) return "حصتين";
    return `${n} حصص`;
  }

  function groupLogDatesWithCounts(dates) {
    const counts = new Map();
    for (const d of (dates || [])) {
      if (!d) continue;
      counts.set(d, (counts.get(d) || 0) + 1);
    }
    return [...counts.entries()].map(([date, count]) => ({ date, count }));
  }

  function shiftIsoDate(iso, deltaDays) {
    const p = parseIsoYmd(iso);
    if (!p) return String(iso || "");
    const dt = new Date(Date.UTC(p.y, p.mo - 1, p.d + Number(deltaDays || 0)));
    return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
  }

  function getWeekStartSatForIso(iso) {
    const p = parseIsoYmd(iso);
    if (!p) return "";
    const dt = new Date(Date.UTC(p.y, p.mo - 1, p.d));
    const dow = dt.getUTCDay(); // 0=Sun..6=Sat
    const back = (dow + 1) % 7; // Sat->0, Sun->1, ..., Fri->6
    return shiftIsoDate(iso, -back);
  }
  
  function studentStatusRank(s) {
    if (!s) return 0;
    const k = getStopKind(s);
    if (k === "full") return 3;
    if (k === "temp") return 2;
    if (s.status === "transferred" || s.subscriptionStatus === "منقول") return 1;
    return 0;
  }
  function sortStudentsForView(list) {
    return (list || []).map((s, i) => ({ s, i })).sort((a, b) => (studentStatusRank(a.s) - studentStatusRank(b.s)) || (a.i - b.i)).map(x => x.s);
  }

  function getStopKind(s) {
  if (!s) return "";
  if (s.subscriptionStatus === "متوقف مؤقتاً" || s.subscriptionStatus === "مجمّد") return "temp";
  if (s.subscriptionStatus === "متوقف" || s.subscriptionStatus === "متوقف نهائياً" || s.isStopped) {
    const n0 = String(s.note || "").trim();
    if (s.subscriptionStatus === "متوقف نهائياً" && n0.startsWith("متوقف — منقول إلى")) {
      return "full";
    }
    if (/(?:مؤقت|مؤقتا|مؤقتاً|امتحان|امتحانات|إمتحان|إمتحانات|اختبار|اختبارات|سفر|مسافر|مسافرة|إجازة|اجازة|اجازه|مجمّد|مجمد|راحة|استراحة|حالياً|حاليا|حتى\s+\d|يعود|تعود|ظرف|عزاء|أسبوع|اسبوع)/.test(n0)) {
      return "temp";
    }
    return "full";
  }
  const note = String(s.note || "").trim();
  if (!note) return "";
  if (/(?:يمكن|ممكن|ربما|احتمال|قد\s+يتوقف|قد\s+تتوقف)/.test(note)) return "";
  if (/(?:وقفنا|وقف\s+(?:لدى|عند)|وقفت\s+(?:لدى|عند))/.test(note) && !/(?:متوقف|متوقفة|متوقفه|منسحب|انسحب|انقطع|ترك(?:ت)?\s+الأكاديمية)/.test(note)) {
    return "";
  }
  const isTemp = /(?:مؤقت|مؤقتا|مؤقتاً|امتحان|امتحانات|إمتحان|إمتحانات|اختبار|اختبارات|سفر|مسافر|مسافرة|إجازة|اجازة|اجازه|مجمّد|مجمد|راحة|استراحة|حالياً|حاليا|حتى\s+\d|يعود|تعود|ظرف|عزاء|أسبوعين|اسبوعين|أسبوع|اسبوع)/.test(note);
  const isStop = /(?:^|[\s\/،,\.\-\(\)])(?:متوقف|متوقفة|متوقفه|توقف|توقفت|موقوف|موقوفة|موقوفه|موقف|موقفة|وقف|وقفت|منسحب|منسحبة|انسحب|انسحبت|انقطع|انقطعت|منقطع|منقطعة|ترك|تركت)(?=$|[\s\/،,\.\-\(\):!])/.test(note);
  if (isTemp && (isStop || /(?:مؤقت|إجازة|اجازة|سفر|امتحان|إمتحان|مجمّد|مجمد)/.test(note))) return "temp";
  if (isStop) return "full";
  return "";
}
  function isStoppedStu(s) {
    return getStopKind(s) === "full";
  }
  function isTempStoppedStu(s) {
    return getStopKind(s) === "temp";
  }
  function isTransferredLeaving(s) {
    if (!s) return false;
    if (s.status === "transferred" || s.subscriptionStatus === "منقول") return true;
    const note = String(s.note || "").trim();
    if (!note || /منقول(?:ة)?\s+من/.test(note)) return false;
    return /(?:^|[\s\/،,\.\-\(\)])(?:انتقل|انتقلت|منتقل|منتقلة|منقول|منقولة|نقل\s+إلى|نقل\s+الى|نقل\s+ل(?:معلم|معلمة|شيخ|أستاذ|استاذ)|تم\s+نقل(?:ه|ها)?)(?=$|[\s\/،,\.\-\(\):!])/.test(note);
  }
  function sessionTypeChip(st, stu, teacher) {
    if (isSpecialPrepayTeacher(teacher)) {
      return `<span class="mini-chip special-rate">🌟 سعر خاص: ٢ د/حصة</span>`;
    }
    const parts = [];
    const stTrim = String(st || "").trim();
    const meta = lessonMetaOf(stTrim);
    const isDefault30 = !stTrim || stTrim === "قرآن ٣٠ دقيقة" || stTrim === "30m";
    const cr = Number(stu?.customRate) > 0 ? Number(stu.customRate) : null;
    const cc = Number(stu?.customCycle) >= 1 ? Math.floor(Number(stu.customCycle)) : null;
    // CLIENT_06: the lesson type + duration resolved from the maintained catalogue
    // are shown for EVERY student (so 30/40/45-minute and Arabic/Islamic lessons are
    // distinguishable directly on the statement), together with the APPLICABLE
    // compensation rate (the student's verified exception when present, otherwise
    // the standard catalogue rate) — the admin never has to recompute it. The
    // perfectly-standard 30-minute Quran chip stays visually quiet.
    if (meta && Number(meta.durationMin) > 0) {
      const effRate = cr || Number(meta.rate);
      const lbl = `${lessonKindLabel(meta.kind)} · ${AR_DIG(meta.durationMin)} دقيقة · ${AR_DIG(effRate)} د/حصة`;
      const cls = isDefault30 && !cr ? "dur" : (meta.kind === "arabic" ? "green" : "gold");
      parts.push(`<span class="mini-chip ${cls}" title="نوع الحصة ومُدّتها وأجر المعلمة المعتمد">⏱️ ${esc(lbl)}</span>`);
    } else if (stTrim && !isDefault30) {
      parts.push(`<span class="mini-chip amber">⭐ ${esc(stTrim)}</span>`);
    }
    if (cc || (cr && (!meta || cr !== Number(meta.rate)))) {
      const lbl = [cr ? `${cr} د/حصة` : "", cc ? `كل ${cc} حصص` : ""].filter(Boolean).join(" · ");
      parts.push(`<span class="mini-chip amber">⭐ استثناء معتمد: ${esc(lbl)}</span>`);
    }
    return parts.join(" ");
  }

  // v171: Concise inline parenthetical badge beside student name in Admin sheet ONLY for non-standard 1.5 JD rates
  function getCompactExceptionTagHtml(s, teacher) {
    if (!s || isSpecialPrepayTeacher(teacher)) return "";
    const st = String(s.sessionType || "").trim();
    const cr = Number(s.customRate) > 0 ? Number(s.customRate) : null;
    if (st.includes("عرب") || st === "1h_2.5") return ` <span class="fs-c-tag green">(عربي)</span>`;
    if (st.includes("٤٥") || st.includes("45") || st === "45m" || st === "45m_2") return ` <span class="fs-c-tag gold">(٤٥ د)</span>`;
    if (st.includes("٤٠") || st.includes("40")) return ` <span class="fs-c-tag gold">(٤٠ د · ${cr || 2} د)</span>`;
    if (st === "1h" || st.includes("ساعة كاملة")) return ` <span class="fs-c-tag gold">(٦٠ د · 3 د)</span>`;
    if (cr && cr !== 1.5) return ` <span class="fs-c-tag amber">(${cr} د/حصة)</span>`;
    if (st && st !== "قرآن ٣٠ دقيقة" && st !== "30m") return ` <span class="fs-c-tag amber">(${esc(st)})</span>`;
    return "";
  }
  const SUB_STATUSES = ["نشط", "متوقف مؤقتاً", "مجمّد", "متوقف", "متوقف نهائياً", "منقول"];

  function relArTime(iso, fallbackAmman, emptyText) {
    if (!iso) return { text: emptyText, stale: false, days: null };
    const ts = Date.parse(iso);
    if (Number.isNaN(ts)) return { text: fallbackAmman || emptyText, stale: false, days: null };
    const diffMs = Math.max(0, Date.now() - ts);
    const mins = Math.floor(diffMs / 60000);
    const hrs = Math.floor(diffMs / 3600000);
    const days = Math.floor(diffMs / 86400000);
    let label = "";
    if (mins < 2) label = "الآن";
    else if (mins < 60) label = `قبل ${mins} دقيقة`;
    else if (hrs < 24) label = hrs === 1 ? "قبل ساعة" : (hrs === 2 ? "قبل ساعتين" : `قبل ${hrs} ساعات`);
    else if (days === 1) label = "قبل يوم";
    else if (days === 2) label = "قبل يومين";
    else if (days <= 10) label = `قبل ${days} أيام`;
    else label = `قبل ${days} يوماً`;
    const suffix = fallbackAmman ? ` (${fallbackAmman})` : "";
    return { text: label + suffix, stale: days >= 2, days };
  }

  function subBadgeClass(st) {
    if (st === "خلص اشتراكه وعليه دفع" || st === "متوقف") return "red";
    if (st === "قارب ينتهي") return "amber";
    if (st === "مجمّد") return "muted";
    if (st === "منقول") return "gold";
    return "green";
  }
  const $app = document.getElementById("app");
  const $print = document.getElementById("print-sheet");
  const $modalRoot = document.getElementById("modal-root");
  const $toastRoot = document.getElementById("toast-root");

  const params = new URLSearchParams(window.location.search);
  const TEACHER_TOKEN = (params.get("t") || "").trim();
  const ADMIN_TOKEN = (params.get("admin") || "").trim();
  const JOIN_PARAM = (params.get("join") || "").trim().toLowerCase();
  const SNAP_PARAM = (params.get("snap") || "").trim();

  const state = {
    mode: "lock", // lock | teacher | admin
    today: "",
    todayLabel: "",
    weekStart: "",
    // Teacher mode state
    teacher: null,
    dirty: false,
    saving: false,
    lastSaveMsg: "",
    expandedLogs: new Set(),
    teacherActiveStudentId: null,
    // Admin mode state
    adminSummary: null,
    adminPayoutWindows: null,
    adminTeachers: [],
    adminTransfers: [],
    adminTab: "male", // male | female | transfers
    adminOnlyActiveToday: false,
    adminOnlyPayoutReady: false,
    adminPayBucket: "all",
    adminPayrollGender: "female",
    adminPayrollStatus: "all",
    adminSearch: "",
    activeModalTeacherId: null,
    adminPageLimit: 30,
    adminHifzItems: [],
    adminHifzUpdates: [],
    adminHifzFilter: "all",
    adminAlerts: [],
    adminAlertFilter: "all",
    showSettlePanel: false,
    fsCompactMode: true,
    fsCompactFilter: "all",
    fsLastTeacherId: null,
    fsOpenTeacherId: null,
    fsOpenTab: "post",
    // CLIENT_07 — owner platform configuration (settings modal)
    uiConfig: null,
    uiDefaults: null,
    uiMeta: null,
    uiSettingsCat: "branding",
    uiCatDraft: {},
    platformBranding: null,
    platformParentCard: null,
  };

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function toast(msg, isError = false) {
    const el = document.createElement("div");
    el.className = "toast" + (isError ? " error" : "");
    el.textContent = msg;
    $toastRoot.appendChild(el);
    setTimeout(() => {
      el.style.opacity = "0";
      el.style.transition = "opacity 0.25s ease";
      setTimeout(() => el.remove(), 260);
    }, 3100);
  }

  async function apiFetch(path, options = {}) {
    const headers = Object.assign({ "Content-Type": "application/json" }, options.headers || {});
    if (TEACHER_TOKEN) {
      headers["X-Teacher-Token"] = TEACHER_TOKEN;
      try {
        const pt = localStorage.getItem(`iqra_pin_tok_${TEACHER_TOKEN}`) || "";
        if (pt) headers["X-Teacher-Pin-Token"] = pt;
      } catch (_) {}
    }
    if (ADMIN_TOKEN) {
      headers["X-Admin-Token"] = ADMIN_TOKEN;
      try {
        const sTok = localStorage.getItem("iqra_admin_session") || "";
        if (sTok) headers["X-Admin-Session"] = sTok;
      } catch (_) {}
    }
    const res = await fetch(path, {
      method: options.method || "GET",
      headers,
      body: options.body !== undefined ? (typeof options.body === "string" ? options.body : JSON.stringify(options.body)) : undefined,
      cache: "no-store",
    });
    let data = null;
    try {
      data = await res.json();
    } catch (_) {
      data = { ok: false, error: "تعذّر قراءة رد الخادم" };
    }
    if (!res.ok || !data || data.ok === false) {
      const err = new Error(data?.error || `خطأ في الاتصال (${res.status})`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function teacherPrivateUrl(token) {
    return `${window.location.origin}/?t=${encodeURIComponent(token)}`;
  }

  async function copyText(text, successMsg = "✅ تم نسخ الرابط الخاص") {
    let copied = false;
    // Tier 1: Modern Clipboard API
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch (_) {}

    // Tier 2: Synchronous textarea fallback (works reliably inside Android/Xiaomi PWAs & WebViews!)
    if (!copied) {
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.top = "0";
        ta.style.left = "0";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        ta.setSelectionRange(0, text.length);
        copied = document.execCommand("copy");
        ta.remove();
      } catch (_) {}
    }

    if (copied) {
      toast(successMsg);
      return;
    }

    // Tier 3: Clean 1-tap copy / WhatsApp share modal so user NEVER hits a dead-end!
    openModal(`
      <div class="modal-head">
        <h3>🔗 رابط الكشف الخاص</h3>
        <button type="button" class="modal-close" id="cp-m-close">✕</button>
      </div>
      <div class="modal-body" style="padding:14px;display:flex;flex-direction:column;gap:10px;">
        <input type="text" id="cp-m-inp" class="text-input" dir="ltr" readonly value="${esc(text)}" style="font-size:13px;" />
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
          <button type="button" id="cp-m-btn" class="btn btn-primary">📋 نسخ الرابط</button>
          <a href="https://wa.me/?text=${encodeURIComponent(text)}" target="_blank" rel="noopener" class="btn btn-soft-green" style="text-decoration:none;justify-content:center;">💬 إرسال واتساب</a>
        </div>
      </div>
    `);
    document.getElementById("cp-m-close")?.addEventListener("click", closeModal);
    const inp = document.getElementById("cp-m-inp");
    if (inp) { inp.focus(); inp.select(); }
    document.getElementById("cp-m-btn")?.addEventListener("click", () => {
      try {
        inp.focus(); inp.select(); inp.setSelectionRange(0, text.length);
        if (document.execCommand("copy")) { closeModal(); toast(successMsg); }
      } catch (_) {}
    });
  }

  function openWhatsAppShare(teacher) {
    const link = teacherPrivateUrl(teacher.token);
    const greet = teacher.gender === "female"
      ? `السلام عليكم ورحمة الله وبركاته، معلمتنا الفاضلة ${teacher.name} 🌿`
      : `السلام عليكم ورحمة الله وبركاته، شيخنا الفاضل ${teacher.name} 🌿`;
    const text =
      `${greet}\n` +
      `هذا رابطك الخاص بمتابعة دوام وحصص طلابك في *أكاديمية اقرأ التعليمية* (خاص بك فقط):\n` +
      `${link}\n\n` +
      `يرجى تثبيت الرابط في المحادثة، وتحديث حصص اليوم ثم الضغط على *حفظ التعديلات* في نهاية اليوم ✅`;
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener");
  }


  // =========================================================================
  // FULL TABLE SHEET VIEW (ALL STUDENTS TOGETHER LIKE WEEKLY STATEMENT)
  // =========================================================================
  
        function parseNoteDeduction(noteText) {
    const raw = String(noteText || "").trim();
    if (!raw) return { amount: 0, reason: "" };
    const ar = "٠١٢٣٤٥٦٧٨٩";
    const norm = raw.replace(/[٠-٩]/g, ch => String(ar.indexOf(ch)));
    if (/(?:خصم|سلفة|سلفه|اقتطاع|حسم|دين|مديونية|متبقي\s+علي|مطلوب)/.test(norm)) {
      const m = norm.match(/(\d+(?:\.\d{1,2})?)/);
      if (m) return { amount: parseFloat(m[1]) || 0, reason: raw };
    }
    return { amount: 0, reason: "" };
  }

  function getClientSessionRate(sessionType, stu, teacher) {
    if (isSpecialPrepayTeacher(teacher)) return SPECIAL_PREPAY_RATE;
    const cr = Number(stu?.customRate);
    if (Number.isFinite(cr) && cr > 0) return Math.round(cr * 100) / 100;
    // CLIENT_06 — the standard rate is resolved from the maintained catalogue
    // (mirrors the server's `resolveLessonRate`), never a per-file hardcoded table.
    // The legacy substring matcher stays only as a fallback for pre-catalogue values.
    const m = lessonMetaOf(sessionType);
    if (m && Number.isFinite(Number(m.rate))) return Number(m.rate);
    const s = String(sessionType || "");
    if (s.includes("٤٥") || s.includes("45") || s.includes("2.25") || s.includes("٢.٢٥")) return 2.25;
    if (s.includes("٤٠") || s.includes("40") || s.includes("٢ د") || s.includes("2 د")) return 2;
    if (s.includes("عربية") || s.includes("عربي") || s.includes("2.5") || s.includes("٢.٥")) return 2.5;
    return 1.5;
  }

  function defaultCycleSessions(s) {
    const u = Number(s.unpaid) || 0;
    if (u <= 0) return 0;
    const stopped = getStopKind(s) === "full";
    if (stopped || isTransferredLeaving(s)) return u;
    const cc = parseInt(s?.customCycle, 10);
    if (Number.isFinite(cc) && cc >= 1) return u >= cc ? Math.floor(u / cc) * cc : 0;
    const sc = String(s.schedule || "");
    if (sc.includes("يومي") || sc.includes("٥") || sc.includes("5")) return u >= 20 ? Math.floor(u / 20) * 20 : 0;
    if (sc.includes("٤") || sc.includes("4")) return u >= 16 ? Math.floor(u / 16) * 16 : 0;
    if (sc.includes("٣") || sc.includes("3")) return u >= 12 ? Math.floor(u / 12) * 12 : 0;
    if (sc.includes("حصتان") || sc.includes("2")) return u >= 8 ? Math.floor(u / 8) * 8 : 0;
    if (sc.includes("حصة/أسبوع") || sc.includes("1")) return u >= 4 ? Math.floor(u / 4) * 4 : 0;
    return u;
  }

  
  
  function buildPayrollWhatsAppText(teacher, st) {
    const isFem = teacher.gender === "female";
    const items = Array.isArray(st?.items) ? st.items : [];
    const totSess = Number(st?.settledSessions) || items.reduce((s, x) => s + (Number(x.sessions) || 0), 0);
    const grossJd = Number(st?.grossJod) || items.reduce((s, x) => s + (Number(x.jd ?? x.amount) || (Number(x.sessions) || 0) * 1.5), 0);
    const dedJd = Number(st?.deductionJd) || 0;
    const netJd = (st?.totalJod !== undefined && st?.totalJod !== null) ? Number(st.totalJod) : Math.max(0, Math.round((grossJd - dedJd) * 100) / 100);
    const fmtN = v => Number.isInteger(v) ? String(v) : String(Math.round(v * 100) / 100);
    const dateStr = st?.date || state.today || "";
    const lines = [
      `*كشف مستحقات — أكاديمية اقرأ التعليمية*`,
      `${isFem ? "المعلمة" : "المعلم"}: *${teacher.name}*`,
      dateStr ? `التاريخ: ${dateStr}` : "",
      `————————————`,
    ].filter(Boolean);
    items.forEach((it, idx) => {
      const sCnt = Number(it.sessions) || 0;
      const jd = (it.jd !== undefined && it.jd !== null) ? Number(it.jd) : ((it.amount !== undefined && it.amount !== null) ? Number(it.amount) : Math.round(sCnt * (Number(it.rate) || 1.5) * 100) / 100);
      const lm = settlementItemLessonMeta(teacher, st, it);
      const typeTxt = lm.sessionType ? ` · ${lm.label}` : "";
      lines.push(`${idx + 1}. ${it.name}${typeTxt} — ${sCnt} حصة × ${lm.rate} د = ${fmtN(jd)} دينار`);
    });
    lines.push(`————————————`);
    lines.push(`• إجمالي الحصص المحاسب عليها: *${totSess} حصة*`);
    if (dedJd > 0) {
      lines.push(`• الإجمالي قبل الخصم: ${fmtN(grossJd)} دينار`);
      lines.push(`• خصم / سلفة${st?.deductionNote ? ` (${st.deductionNote})` : ""}: -${fmtN(dedJd)} دينار`);
    }
    lines.push(`• *الصافي المستحق للتحويل: ${fmtN(netJd)} دينار*`);
    const cliqTxt = String(st?.cliq || teacher.cliq || "").trim();
    if (cliqTxt) lines.push(`• تم التحويل على: ${cliqTxt}`);
    lines.push(``);
    lines.push(`جزاكِ الله خيراً وبارك في جهودكِ وعطائكِ`.replace(/كِ/g, isFem ? "كِ" : "ك"));
    return lines.join("\n");
  }

  function openWhatsAppNative(text, phoneRaw = "") {
    const cleanPhone = String(phoneRaw || "").replace(/[^0-9]/g, "");
    let d = cleanPhone;
    if (d.startsWith("00")) d = d.slice(2);
    if (d.startsWith("07") && d.length === 10) d = "962" + d.slice(1);
    const isMob = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || "");
    const encText = encodeURIComponent(text);
    const url = isMob
      ? (d ? `whatsapp://send?phone=${d}&text=${encText}` : `whatsapp://send?text=${encText}`)
      : (d ? `https://wa.me/${d}?text=${encText}` : `https://wa.me/?text=${encText}`);
    const aLink = document.createElement("a");
    aLink.href = url;
    if (!isMob) { aLink.target = "_blank"; aLink.rel = "noopener noreferrer"; }
    document.body.appendChild(aLink);
    aLink.click();
    aLink.remove();
  }

  function sendPayrollDirectWhatsApp(teacher, st) {
    const msg = buildPayrollWhatsAppText(teacher, st);
    openWhatsAppNative(msg, teacher.phone);
    toast("✅ تم فتح واتساب مباشرة بكشف المستحقات!");
  }


  function buildPreSettlementStudents(teacher, latestSt) {
    if (latestSt && Array.isArray(latestSt.preSnapshot) && latestSt.preSnapshot.length) {
      const liveById = new Map();
      const liveByName = new Map();
      for (const ls of (teacher.students || [])) {
        if (ls.id) liveById.set(ls.id, ls);
        if (ls.name) liveByName.set(String(ls.name).trim(), ls);
      }
      return sortStudentsForView(latestSt.preSnapshot.map(s => {
        const liveMatch = (s.id && liveById.get(s.id)) || (s.name && liveByName.get(String(s.name).trim())) || null;
        return {
          ...s,
          sessionType: s.sessionType || (liveMatch ? liveMatch.sessionType : null) || "قرآن ٣٠ دقيقة",
          customRate: s.customRate ?? null,
          log: Array.isArray(s.log) ? s.log : [],
          lastSessionDate: s.lastSessionDate ?? null,
          paid: Number(s.paid) || 0,
          unpaid: Number(s.unpaid) || 0,
          total: (Number(s.total) || ((Number(s.paid) || 0) + (Number(s.unpaid) || 0))),
        };
      }));
    }
    const items = Array.isArray(latestSt?.items) ? latestSt.items : [];
    const byId = new Map();
    const byName = new Map();
    items.forEach(it => {
      const sess = Number(it.sessions) || 0;
      if (it.id) byId.set(it.id, (byId.get(it.id) || 0) + sess);
      if (it.name) byName.set(String(it.name).trim(), (byName.get(String(it.name).trim()) || 0) + sess);
    });
    const usedIds = new Set();
    const usedNames = new Set();
    const res = (teacher.students || []).map(s => {
      let add = 0;
      if (s.id && byId.has(s.id)) { add = byId.get(s.id); usedIds.add(s.id); usedNames.add(String(s.name || "").trim()); }
      else if (byName.has(String(s.name || "").trim())) { add = byName.get(String(s.name || "").trim()); usedNames.add(String(s.name || "").trim()); }
      const prePaid = Math.max(0, (Number(s.paid) || 0) - add);
      const preUnpaid = (Number(s.unpaid) || 0) + add;
      return { ...s, paid: prePaid, unpaid: preUnpaid, total: prePaid + preUnpaid };
    });
    // Restore stopped/transferred students that were removed at settlement time
    items.forEach(it => {
      const nm = String(it.name || "").trim();
      if ((it.id && usedIds.has(it.id)) || (nm && usedNames.has(nm))) return;
      const sess = Number(it.sessions) || 0;
      res.push({
        id: it.id || ("pre_" + nm),
        name: it.name || "طالب",
        schedule: it.schedule || "",
        subscriptionStatus: "متوقف",
        status: "active",
        note: "متوقف / منقول (أُزيل بعد التسوية)",
        paid: 0,
        unpaid: sess,
        total: sess,
      });
    });
    const remNames = Array.isArray(latestSt?.removedStopped) ? latestSt.removedStopped : [];
    remNames.forEach(rn => {
      const nm = String(rn || "").trim();
      if (!nm || res.some(x => String(x.name || "").trim() === nm)) return;
      res.push({
        id: "rem_" + nm,
        name: nm,
        schedule: "",
        subscriptionStatus: "متوقف",
        status: "active",
        note: "متوقف / منقول (أُزيل بعد التسوية)",
        paid: 0,
        unpaid: 0,
        total: 0,
      });
    });
    return sortStudentsForView(res);
  }

  function sendPreSheetDirectWhatsApp(teacher, latestSt, preStus) {
    const isFem = teacher.gender === "female";
    const lines = [
      `*الكشف قبل المحاسبة — أكاديمية اقرأ التعليمية*`,
      `${isFem ? "المعلمة" : "المعلم"}: *${teacher.name}*`,
      `تاريخ المحاسبة: ${latestSt?.date || state.today || ""}`,
      `————————————`,
    ];
    let totU = 0;
    preStus.forEach((s, idx) => {
      const p = Number(s.paid) || 0;
      const u = Number(s.unpaid) || 0;
      totU += u;
      const stLbl = s.status === "transferred" || s.subscriptionStatus === "منقول" ? " (منقول)" : (getStopKind(s) === "full" ? " (متوقف)" : (getStopKind(s) === "temp" ? " (متوقف مؤقتاً)" : ""));
      lines.push(`${idx + 1}. ${s.name}${stLbl} — الكلي: ${p + u} · محاسب: ${p} · غير محاسب: ${u}`);
    });
    lines.push(`————————————`);
    lines.push(`• عدد الطلاب: *${preStus.length}* · إجمالي غير المحاسب قبل التصفير: *${totU} حصة*`);
    openWhatsAppNative(lines.join("\n"), teacher.phone);
    toast("✅ تم فتح واتساب بالكشف قبل المحاسبة مباشرة!");
  }

  function sendPostSheetDirectWhatsApp(teacher) {
    const isFem = teacher.gender === "female";
    const hasSettled = Array.isArray(teacher.settlements) && teacher.settlements.length > 0;
    const stus = sortStudentsForView((teacher.students || []).filter(s => !s.transferred));
    const lines = [
      hasSettled
        ? `*الكشف المحدّث بعد التفريغ — أكاديمية اقرأ التعليمية*`
        : `*الكشف الحالي للطلاب — أكاديمية اقرأ التعليمية*`,
      `${isFem ? "المعلمة" : "المعلم"}: *${teacher.name}*`,
      `التاريخ: ${state.today || ""}`,
      `————————————`,
    ];
    let totAll = 0, totP = 0, totU = 0;
    stus.forEach((s, idx) => {
      const tot = Number(s.total) || 0;
      const p = Number(s.paid) || 0;
      const u = Number(s.unpaid) || 0;
      totAll += tot; totP += p; totU += u;
      const uLbl = u < 0 ? `دفع مسبق ${Math.abs(u)}` : `${u}`;
      lines.push(`${idx + 1}. ${s.name} — الكلي: ${tot} · محاسب: ${p} · غير محاسب: ${uLbl}`);
    });
    lines.push(`————————————`);
    lines.push(`• عدد الطلاب: *${stus.length}* · الكلي: *${totAll}* · محاسب: *${totP}* · غير محاسب: *${totU < 0 ? `دفع مسبق ${Math.abs(totU)}` : `${totU} حصة`}*`);
    openWhatsAppNative(lines.join("\n"), teacher.phone);
    toast(hasSettled ? "✅ تم فتح واتساب بالكشف بعد التفريغ مباشرة!" : "✅ تم فتح واتساب بالكشف الحالي مباشرة!");
  }

  async function shareOfficialReceiptOnWhatsApp(teacher, st, directToTeacher = false) {
    try {
      toast("⏳ جاري فتح واتساب بالكشف الرسمي…");
      const items = Array.isArray(st?.items) ? st.items : [];
      const totSess = Number(st?.settledSessions) || items.reduce((s, x) => s + (Number(x.sessions) || 0), 0);
      const grossJd = Number(st?.grossJod) || items.reduce((s, x) => s + (Number(x.jd ?? x.amount) || (Number(x.sessions) || 0) * 1.5), 0);
      const dedJd = Number(st?.deductionJd) || 0;
      const netJd = (st?.totalJod !== undefined && st?.totalJod !== null) ? Number(st.totalJod) : Math.max(0, Math.round((grossJd - dedJd) * 100) / 100);
      const res = await apiFetch("/api/admin/receipt/create", {
        method: "POST",
        body: {
          teacherName: teacher.name,
          gender: teacher.gender,
          date: st?.date || state.today || "",
          settledSessions: totSess,
          grossJod: grossJd,
          deductionJd: dedJd,
          deductionNote: st?.deductionNote || "",
          totalJod: netJd,
          cliq: st?.cliq || teacher.cliq || "",
          items,
        },
      });
      const recUrl = res?.url || "";
      const baseText = buildPayrollWhatsAppText(teacher, st);
      const fullMsg = recUrl ? `${baseText}\n\n*رابط الكشف الرسمي (بالشعار والختم):*\n${recUrl}` : baseText;
      openWhatsAppNative(fullMsg, directToTeacher ? teacher.phone : "");
    } catch (err) {
      openWhatsAppNative(buildPayrollWhatsAppText(teacher, st), directToTeacher ? teacher.phone : "");
    }
  }

  async function downloadPayrollReceiptPdf(teacher, st, opts = {}) {
    try {
      if (!opts.returnFilesOnly) toast("⏳ جاري تجهيز كشف المستحقات PDF…");
      const items = Array.isArray(st.items) ? st.items : [];
      const totSess = Number(st.settledSessions) || items.reduce((s, x) => s + (Number(x.sessions) || 0), 0);
      const totJd = st.totalJod !== undefined ? Number(st.totalJod) : Math.round(items.reduce((s, x) => s + (Number(x.jd) || 0), 0) * 100) / 100;
      const drawRows = items.length ? items : [{ name: "إجمالي الحصص المحاسب عليها", sessions: totSess, rate: 1.5, jd: totJd || Math.round(totSess * 1.5 * 100) / 100 }];

      const loadImg = src => new Promise(res => {
        const im = new Image(); im.crossOrigin = "anonymous";
        im.onload = () => res(im); im.onerror = () => res(null);
        im.src = src;
      });
      const [logoImg, sealImg] = await Promise.all([loadImg("/logo-clean.png"), loadImg("/seal-clean.png")]);

      const W = 1240, H = 1754;
      const PER_PAGE = 14;
      const pages = [];
      for (let start = 0; start < drawRows.length; start += PER_PAGE) {
        const chunk = drawRows.slice(start, start + PER_PAGE);
        const isLast = start + PER_PAGE >= drawRows.length;
        const cv = document.createElement("canvas");
        cv.width = W; cv.height = H;
        const ctx = cv.getContext("2d");
        ctx.fillStyle = "#FFFFFF";
        ctx.fillRect(0, 0, W, H);

        // Header band
        ctx.fillStyle = "#0D4A3A";
        ctx.fillRect(0, 0, W, 195);
        ctx.fillStyle = "#C79B46";
        ctx.fillRect(0, 195, W, 8);

        if (logoImg) {
          ctx.save();
          ctx.beginPath(); ctx.arc(W - 115, 98, 56, 0, Math.PI * 2); ctx.closePath();
          ctx.fillStyle = "#FFFFFF"; ctx.fill(); ctx.clip();
          ctx.drawImage(logoImg, W - 167, 46, 104, 104);
          ctx.restore();
        }

        ctx.direction = "rtl";
        ctx.textAlign = "right";
        ctx.fillStyle = "#FFFFFF";
        ctx.font = "900 37px Tajawal, sans-serif";
        ctx.fillText(teacher.gender === "female" ? "كشف حساب المعلمة — أكاديمية اقرأ التعليمية" : "كشف حساب المعلم — أكاديمية اقرأ التعليمية", W - 195, 84);
        ctx.fillStyle = "#F5E2B8";
        ctx.font = "700 26px Tajawal, sans-serif";
        ctx.fillText(`${teacher.gender === "female" ? "اسم المعلمة" : "اسم المعلم"}: ${teacher.name}`, W - 195, 132);
        ctx.fillStyle = "#D5EDE4";
        ctx.font = "600 22px Tajawal, sans-serif";
        const dateLbl = st.date || state.today || "";
        const cliqLbl = st.cliq || teacher.cliq || "";
        ctx.fillText(`التاريخ: ${dateLbl}${cliqLbl ? `  •  ${cliqLbl}` : ""}`, W - 195, 172);

        // Table
        let y = 246;
        const cols = [
          { lbl: "#", w: 60, align: "center" },
          { lbl: "اسم الطالب", w: 330, align: "right" },
          { lbl: "النوع · المُدّة", w: 330, align: "center" },
          { lbl: "عدد الحصص", w: 130, align: "center" },
          { lbl: "سعر الحصة", w: 130, align: "center" },
          { lbl: "المبلغ", w: 200, align: "center" },
        ];
        const tableX = 60, tableW = cols.reduce((s, c) => s + c.w, 0);
        ctx.fillStyle = "#0D4A3A";
        ctx.fillRect(tableX, y, tableW, 56);
        ctx.fillStyle = "#FFFFFF";
        ctx.font = "800 24px Tajawal, sans-serif";
        let cx = tableX + tableW;
        for (const col of cols) {
          ctx.textAlign = col.align;
          const tx = col.align === "center" ? cx - col.w / 2 : cx - 18;
          ctx.fillText(col.lbl, tx, y + 37, col.w - 16);
          cx -= col.w;
        }
        y += 56;

        chunk.forEach((it, idx) => {
          const rowNum = start + idx + 1;
          const rh = 56;
          ctx.fillStyle = rowNum % 2 === 1 ? "#FAFBF9" : "#FFFFFF";
          ctx.fillRect(tableX, y, tableW, rh);
          ctx.strokeStyle = "#DCE7E1"; ctx.lineWidth = 1.5;
          ctx.strokeRect(tableX, y, tableW, rh);
          const vals = [
            String(rowNum),
            String(it.name || ""),
            lessonCellLabel(settlementItemLessonMeta(teacher, st, it).sessionType),
            String(it.sessions || 0),
            `${Number(it.rate || 1.5)} دينار`,
            `${Number(it.jd || 0)} دينار`,
          ];
          cx = tableX + tableW;
          for (let ci = 0; ci < cols.length; ci++) {
            const col = cols[ci];
            ctx.textAlign = col.align;
            ctx.fillStyle = ci === 5 ? "#0D4A3A" : "#122922";
            ctx.font = ci === 1 || ci === 5 ? "800 23px Tajawal, sans-serif" : "700 22px Tajawal, sans-serif";
            const tx = col.align === "center" ? cx - col.w / 2 : cx - 18;
            ctx.fillText(vals[ci], tx, y + 36, col.w - 20);
            cx -= col.w;
          }
          y += rh;
        });

        if (isLast) {
          const dedJd = Number(st.deductionJd) > 0 ? Math.round(Number(st.deductionJd) * 100) / 100 : 0;
          const dedNote = String(st.deductionNote || "").trim();
          const grossJd = st.grossJod !== undefined ? Number(st.grossJod) : Math.round(items.reduce((s, x) => s + (Number(x.jd) || 0), 0) * 100) / 100 || Math.round(totSess * 1.5 * 100) / 100;
          const netJd = Math.round(Math.max(0, grossJd - dedJd) * 100) / 100;

          if (dedJd > 0) {
            // 1) Gross Row
            ctx.fillStyle = "#F4F8F6";
            ctx.fillRect(tableX, y, tableW, 56);
            ctx.strokeStyle = "#B8D0C5"; ctx.lineWidth = 1.5;
            ctx.strokeRect(tableX, y, tableW, 56);
            ctx.fillStyle = "#122922";
            ctx.font = "800 24px Tajawal, sans-serif";
            ctx.textAlign = "right";
            ctx.fillText("المجموع الكلي للحصص:", tableX + tableW - 24, y + 36);
            ctx.textAlign = "center";
            ctx.fillText(`${totSess} حصة`, tableX + 248 + 170 + 85, y + 36);
            ctx.fillText(`${grossJd} دينار`, tableX + 124, y + 36);
            y += 56;

            // 2) External Deduction / Advance Row
            ctx.fillStyle = "#FEF2F2";
            ctx.fillRect(tableX, y, tableW, 56);
            ctx.strokeStyle = "#FECACA"; ctx.lineWidth = 1.5;
            ctx.strokeRect(tableX, y, tableW, 56);
            ctx.fillStyle = "#991B1B";
            ctx.font = "800 23px Tajawal, sans-serif";
            ctx.textAlign = "right";
            ctx.fillText(`خصم / سلفة${dedNote ? ` (${dedNote})` : ""}:`, tableX + tableW - 24, y + 36, tableW - 290);
            ctx.textAlign = "center";
            ctx.fillText(`- ${dedJd} دينار`, tableX + 124, y + 36);
            y += 56;

            // 3) Net Payable Row
            ctx.fillStyle = "#ECFDF5";
            ctx.fillRect(tableX, y, tableW, 64);
            ctx.strokeStyle = "#0D4A3A"; ctx.lineWidth = 2.5;
            ctx.strokeRect(tableX, y, tableW, 64);
            ctx.fillStyle = "#0D4A3A";
            ctx.font = "900 26px Tajawal, sans-serif";
            ctx.textAlign = "right";
            ctx.fillText("الصافي المستحق بعد الخصم:", tableX + tableW - 24, y + 41);
            ctx.textAlign = "center";
            ctx.fillText(`${totSess} حصة`, tableX + 248 + 170 + 85, y + 41);
            ctx.fillText(`${netJd} دينار`, tableX + 124, y + 41);
            y += 88;
          } else {
            // Standard Single Total Row
            ctx.fillStyle = "#ECFDF5";
            ctx.fillRect(tableX, y, tableW, 64);
            ctx.strokeStyle = "#0D4A3A"; ctx.lineWidth = 2;
            ctx.strokeRect(tableX, y, tableW, 64);
            ctx.fillStyle = "#0D4A3A";
            ctx.font = "900 26px Tajawal, sans-serif";
            ctx.textAlign = "right";
            ctx.fillText("المجموع:", tableX + tableW - 24, y + 41);
            ctx.textAlign = "center";
            ctx.fillText(`${totSess} حصة`, tableX + 248 + 170 + 85, y + 41);
            ctx.fillText(`${totJd || Math.round(totSess * 1.5 * 100) / 100} دينار`, tableX + 124, y + 41);
            y += 90;
          }

          // Transfer line box
          if (cliqLbl) {
            ctx.fillStyle = "#F4F8F6";
            ctx.fillRect(tableX, y, tableW, 66);
            ctx.fillStyle = "#0D4A3A";
            ctx.fillRect(tableX + tableW - 8, y, 8, 66);
            ctx.fillStyle = "#122922";
            ctx.font = "700 22px Tajawal, sans-serif";
            ctx.textAlign = "right";
            ctx.fillText(`تم التحويل بتاريخ ${dateLbl} على: ${cliqLbl} — ${teacher.name}`, tableX + tableW - 24, y + 41, tableW - 44);
            y += 96;
          }

          // Official Seal + Signature
          if (sealImg && y + 175 < H - 70) {
            ctx.drawImage(sealImg, tableX + 36, y, 165, 165);
          }
          ctx.fillStyle = "#0D4A3A";
          ctx.font = "800 25px Tajawal, sans-serif";
          ctx.textAlign = "right";
          ctx.fillText("إدارة أكاديمية اقرأ التعليمية", tableX + tableW - 24, Math.min(y + 88, H - 95));
        }

        // Footer
        ctx.fillStyle = "#64748B";
        ctx.font = "600 19px Tajawal, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText("إدارة أكاديمية اقرأ التعليمية • كشف محاسبة رسمي", W / 2, H - 45);
        const b64 = cv.toDataURL("image/jpeg", 0.92).split(",")[1];
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let bi = 0; bi < bin.length; bi++) bytes[bi] = bin.charCodeAt(bi);
        pages.push({ bytes, widthPx: W, heightPx: H });
      }

      const dateTag = String(st.date || state.today || "latest").replace(/[^0-9-]/g, "");
      const idTag = String(teacher.id || "t").replace(/[^a-zA-Z0-9]/g, "").slice(-6) || "iqra";
            const pdfBytes = buildPdfFromJpegs(pages);
      const pdfFname = `Iqra-Payroll-${dateTag}-${idTag}.pdf`;
      const imgFiles = pages.map((pg, idx) => new File(
        [pg.bytes],
        pages.length > 1 ? `Iqra-Payroll-${dateTag}-${idTag}-p${idx + 1}.jpg` : `Iqra-Payroll-${dateTag}-${idTag}.jpg`,
        { type: "image/jpeg" }
      ));
      const pdfFile = new File([pdfBytes], pdfFname, { type: "application/pdf" });
      const triggerFileDl = async (blob, name, msg) => {
        let hostedDl = "";
        if (isInAppWebView() || isIosDevice()) {
          try {
            const isPdf = blob && blob.type === "application/pdf";
            const h = await ensureHostedReportUrl(blob, isPdf ? pdfBytes : null, name, (blob && blob.type) || "application/pdf");
            hostedDl = h.absDlUrl;
          } catch (_) {}
        }
        triggerDirectBlobOrServerDl(blob, name, hostedDl, msg);
      };

      if (opts.returnFilesOnly) {
        return { pdfFile, pdfBytes, pdfFname, imgFiles };
      }
      if (opts.preview) {
        const previewUrls = pages.map(pg => URL.createObjectURL(new Blob([pg.bytes], { type: "image/jpeg" })));
        openModal(`
          <div class="modal-head">
            <div>
              <h3>🖼️ كشف المستحقات — ${esc(teacher.name)}</h3>
              <div class="modal-sub">اختر مشاركة فورية على واتساب (صورة أو PDF) أو الحفظ المباشر بالمعرض/الجهاز</div>
            </div>
            <button type="button" class="icon-close" data-close-modal="1">×</button>
          </div>
          <div class="modal-body" style="padding:12px;">
            <div style="display:flex;flex-direction:column;gap:7px;margin-bottom:10px;">
              <button type="button" id="rp-wa-any" class="btn btn-gold btn-block" style="font-size:14.5px;padding:12px 8px;font-weight:900;">📤 إرسال الكشف لأي رقم على واتساب ✅</button>
              <button type="button" id="rp-wa-direct" class="btn btn-primary btn-block" style="font-size:14px;padding:11px 8px;font-weight:800;">💬 إرسال مباشر لشات ${teacher.gender === "female" ? "المعلمة" : "المعلم"} (${esc(teacher.phone || "")})</button>
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:7px;">
                <button type="button" id="rp-save-img" class="btn btn-soft-green" style="font-size:13px;padding:9px 6px;font-weight:800;">📥 حفظ صورة بالمعرض</button>
                <button type="button" id="rp-save-pdf" class="btn btn-outline" style="font-size:13px;padding:9px 6px;font-weight:800;">📥 حفظ ملف PDF</button>
              </div>
            </div>
            <div style="background:#F1F5F9;border:1px solid #CBD5E1;border-radius:12px;padding:8px;display:flex;flex-direction:column;gap:8px;">
              ${previewUrls.map(u => `<img src="${u}" alt="كشف المستحقات" style="width:100%;height:auto;border-radius:8px;box-shadow:0 2px 8px rgba(0,0,0,.12);display:block;" />`).join("")}
            </div>
            <div class="field-hint" style="text-align:center;margin-top:8px;">يمكنك أيضاً الضغط المطوّل على الصورة لحفظها أو مشاركتها مباشرة لأي رقم على واتساب 🌿</div>
          </div>
          <div class="modal-foot" style="justify-content:flex-end;">
            <button type="button" class="btn btn-primary btn-sm" data-close-modal>إغلاق</button>
          </div>
        `);
        document.getElementById("rp-share-img")?.addEventListener("click", async () => {
          if (navigator.share && navigator.canShare && navigator.canShare({ files: imgFiles })) {
            try { await navigator.share({ files: imgFiles }); toast("✅ تمت مشاركة الصورة بنجاح!"); return; }
            catch (e) { if (e && e.name === "AbortError") return; }
          }
          imgFiles.forEach(f => triggerFileDl(f, f.name, "✅ تم حفظ الصورة بالمعرض — أرفقها مباشرة بواتساب!"));
        });
        document.getElementById("rp-share-pdf")?.addEventListener("click", async () => {
          if (navigator.share && navigator.canShare && navigator.canShare({ files: [pdfFile] })) {
            try { await navigator.share({ files: [pdfFile] }); toast("✅ تمت مشاركة PDF بنجاح!"); return; }
            catch (e) { if (e && e.name === "AbortError") return; }
          }
          triggerFileDl(pdfFile, pdfFname, "✅ تم حفظ ملف PDF على جهازك — أرفقه مباشرة بواتساب!");
        });
        document.getElementById("rp-save-img")?.addEventListener("click", () => {
          imgFiles.forEach(f => triggerFileDl(f, f.name, "✅ تم حفظ صورة الكشف في جهازك/المعرض!"));
        });
        document.getElementById("rp-save-pdf")?.addEventListener("click", () => {
          triggerFileDl(pdfFile, pdfFname, "✅ تم حفظ ملف الكشف PDF على جهازك!");
        });
        document.getElementById("rp-wa-any")?.addEventListener("click", () => {
          shareOfficialReceiptOnWhatsApp(teacher, st, false);
        });
        document.getElementById("rp-wa-direct")?.addEventListener("click", () => {
          shareOfficialReceiptOnWhatsApp(teacher, st, true);
        });
        return;
      }

      if (opts.imgDownload) {
        imgFiles.forEach(f => triggerFileDl(f, f.name, "✅ تم حفظ صورة الكشف في جهازك/المعرض!"));
        return;
      }
      triggerFileDl(new Blob([pdfBytes], { type: "application/pdf" }), pdfFname, "✅ تم تنزيل كشف المستحقات PDF على جهازك!");
    } catch (err) {
      toast(err.message || "تعذّر إنشاء ملف الـ PDF", true);
    }
  }

  // CLIENT_06 — resolve the lesson type/duration shown for a SETTLED line item.
  // Historical settlements store no per-item type, so prefer the authentic
  // pre-settlement snapshot captured at settlement time, then fall back to the
  // student's current catalogue-mapped type. The stored per-item rate is shown
  // verbatim — it is the rate that applied when that settlement was created.
  function settlementItemLessonMeta(teacher, st, it) {
    const snap = Array.isArray(st?.preSnapshot) ? st.preSnapshot : [];
    const entry = snap.find(e => it.id ? e.id === it.id : it.name && e.name === it.name);
    let sessionType = entry?.sessionType || null;
    if (!sessionType) sessionType = (teacher?.students || []).find(s => it.id ? s.id === it.id : it.name && s.name === it.name)?.sessionType || null;
    const meta = lessonMetaOf(sessionType);
    return { sessionType, meta, rate: Number(it.rate) || 0, label: meta ? lessonCellLabel(sessionType) : (sessionType ? String(sessionType) : "—") };
  }

  function buildSettlementArchiveWaText(teacher, st) {
    const isFem = teacher?.gender === "female";
    const rawTN = String(teacher?.name || "").trim();
    const tLabel = /^(?:المعلمة|المعلم)\s+/.test(rawTN) ? rawTN : `${isFem ? "المعلمة" : "المعلم"} ${rawTN}`;
    const items = Array.isArray(st.items) ? st.items : [];
    const totSess = Number(st.settledSessions) || items.reduce((s, x) => s + (Number(x.sessions) || 0), 0);
    const grossJd = st.grossJod !== undefined ? Number(st.grossJod) : Math.round(items.reduce((s, x) => s + (Number(x.jd) || 0), 0) * 100) / 100;
    const dedJd = Number(st.deductionJd) || 0;
    const isSpecSt = st.kind === "special-prepay" || isSpecialPrepayTeacher(teacher);
    const totJd = st.totalJod !== undefined ? Number(st.totalJod) : Math.round(totSess * (isSpecSt ? 2 : 1.5) * 100) / 100;
    const dayDate = st.date ? formatArabicDayDate(st.date) : "";
    const cliqTxt = st.cliq || teacher?.cliq || "";
    const lines = [
      "🌿 *أكاديمية اقرأ التعليمية*",
      isSpecSt ? `🌟 *تفاصيل حوالة دفع مسبق خاصة — ${tLabel}*` : `🧾 *كشف حساب المحاسبة — ${tLabel}*`,
      ...(isSpecSt ? ["💎 *السعر الخاص:* ٢ دينار أردني لكل حصة (بدون خصم نسبة)"] : []),
      `📅 *التاريخ:* ${dayDate}${st.time ? ` · ${st.time}` : ""}`,
      "━━━━━━━━━━━━━━━━",
    ];
    if (items.length) {
      lines.push("📋 *تفاصيل الطلاب المحاسَب عنهم:*");
      items.forEach((it, i) => {
        const lm = settlementItemLessonMeta(teacher, st, it);
        lines.push(`${i + 1}. ${it.name}${lm.sessionType ? ` · ${lm.label}` : ""} — ${it.sessions} حصة × ${lm.rate} د = ${it.jd} دينار`);
      });
      lines.push("━━━━━━━━━━━━━━━━");
    }
    lines.push(`🔢 *إجمالي الحصص:* ${totSess} حصة`);
    if (dedJd > 0) {
      lines.push(`💵 *الإجمالي قبل الخصم:* ${grossJd} دينار`);
      lines.push(`➖ *الخصم:* ${dedJd} دينار${st.deductionNote ? ` (${st.deductionNote})` : ""}`);
    }
    lines.push(`💰 *الصافي المحوّل:* ${totJd} دينار أردني`);
    if (cliqTxt) {
      lines.push(`✅ تم التحويل يوم ${dayDate} على ${cliqTxt}`);
    } else if (st.note) {
      lines.push(`📝 ${st.note}`);
    }
    lines.push("━━━━━━━━━━━━━━━━");
    lines.push("بارك الله في جهودكم 🌿 — إدارة أكاديمية اقرأ");
    return lines.join("\n");
  }

  function openPayrollHistoryModal(teacher) {
    const isSpec = isSpecialPrepayTeacher(teacher);
    const defRate = isSpec ? 2 : 1.5;
    const list = Array.isArray(teacher.settlements) ? [...teacher.settlements] : [];
    const totalCount = list.length;
    const sumSessions = list.reduce((acc, st) => acc + (Number(st.settledSessions) || 0), 0);
    const sumJod = Math.round(list.reduce((acc, st) => acc + (st.totalJod !== undefined ? Number(st.totalJod) : Math.round((Number(st.settledSessions) || 0) * defRate * 100) / 100), 0) * 100) / 100;
    const teacherWaBase = toWaHref(teacher.phone);

    openModal(`
      <div class="modal-head" style="${isSpec ? "background:linear-gradient(135deg,#0B4435 0%,#145E48 100%);border-bottom:3px solid #D4AF37;" : ""}">
        <div>
          <h3 class="modal-title" style="${isSpec ? "color:#FFFFFF;" : ""}">${isSpec ? `🌟 سجل الحوالات المسبقة — ${esc(teacher.name)}` : `📜 سجل المحاسبات — ${esc(teacher.name)}`}</h3>
          <div class="field-hint" style="${isSpec ? "color:#FEF3C7;" : ""}">${isSpec ? "سجل دفعات الدفع المسبق الخاصة (٢ د.أ/حصة بدون خصم نسبة) باليوم والتاريخ وتفاصيل الطالبات" : "الأرشيف الكامل لكشوفات الحساب باليوم والتاريخ وتفاصيل الطلاب مع الإرسال المباشر على واتساب"}</div>
        </div>
        <button class="modal-close" data-close-modal aria-label="إغلاق">×</button>
      </div>
      <div class="modal-body" style="padding:12px;">
        ${totalCount ? `
          <div class="sdm-summary" style="margin-bottom:12px;">
            <span>🧾 مرات المحاسبة: <strong>${totalCount}</strong></span>
            <span>🔢 إجمالي الحصص: <strong>${sumSessions} حصة</strong></span>
            <span>💰 إجمالي المحوّل: <strong>${sumJod} دينار</strong></span>
          </div>
        ` : ""}
        ${!list.length ? `
          <div class="empty-state">📜 لا توجد محاسبات مسجّلة لـ «${esc(teacher.name)}» حتى الآن — وبمجرد إتمام أي محاسبة ستُحفظ هنا تلقائياً باليوم والتاريخ وتفاصيل الطلاب.</div>
        ` : list.map((st, idx) => {
          const items = Array.isArray(st.items) ? st.items : [];
          const totSess = Number(st.settledSessions) || items.reduce((s, x) => s + (Number(x.sessions) || 0), 0);
          const isSpecSt = st.kind === "special-prepay" || isSpec;
          const totJd = st.totalJod !== undefined ? Number(st.totalJod) : Math.round(totSess * (isSpecSt ? 2 : 1.5) * 100) / 100;
          const dayDate = st.date ? formatArabicDayDate(st.date) : (st.date || "");
          const waTxt = buildSettlementArchiveWaText(teacher, st);
          const waUrl = teacherWaBase ? `${teacherWaBase}?text=${encodeURIComponent(waTxt)}` : `https://wa.me/?text=${encodeURIComponent(waTxt)}`;
          const cliqShow = st.cliq || teacher.cliq || "";
          return `
            <div style="border:1.5px solid ${isSpecSt ? "#D4AF37" : "#A7F3D0"};background:${isSpecSt ? "linear-gradient(180deg,#FFFDF5 0%,#F0FDF4 100%)" : "#F0FDF4"};border-radius:14px;padding:12px;margin-bottom:12px;">
              <div style="margin-bottom:8px;">
                <div style="font-weight:900;color:#0D4A3A;font-size:15px;">${isSpecSt ? "🌟 حوالة مسبقة" : "✅ محاسبة"} #${totalCount - idx} · ${esc(dayDate)} ${st.time ? `<span style="font-weight:700;font-size:12.5px;color:#065F46;">(${esc(st.time)})</span>` : ""}</div>
                <div class="field-hint" style="color:#065F46;margin-top:4px;line-height:1.6;">
                  الحصص: <strong>${totSess} حصة</strong> • الصافي: <strong>${totJd} دينار</strong>${st.deductionJd > 0 ? ` <span style="color:#B91C1C;font-weight:700;">(بعد خصم ${st.deductionJd} د${st.deductionNote ? ` — ${esc(st.deductionNote)}` : ""})</span>` : ""}${cliqShow ? ` • 💳 ${esc(cliqShow)}` : ""}
                </div>
              </div>
              ${items.length ? `
                <div style="background:#FFFFFF;border:1px solid #DCE7E1;border-radius:10px;overflow:hidden;margin-bottom:9px;">
                  <table style="width:100%;border-collapse:collapse;font-size:13px;">
                    <thead>
                      <tr style="background:#0D4A3A;color:#fff;">
                        <th style="padding:6px 6px;text-align:center;width:28px;">#</th>
                        <th style="padding:6px 8px;text-align:right;">الطالب</th>
                        <th style="padding:6px 8px;text-align:center;">النوع · المُدّة</th>
                        <th style="padding:6px 6px;text-align:center;">الحصص</th>
                        <th style="padding:6px 6px;text-align:center;">سعر الحصة</th>
                        <th style="padding:6px 8px;text-align:center;">المبلغ</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${items.map((it, rIdx) => { const lm = settlementItemLessonMeta(teacher, st, it); return `
                        <tr style="border-top:1px solid #EEF2F0;">
                          <td style="padding:6px 6px;text-align:center;color:#64748B;font-weight:700;">${rIdx + 1}</td>
                          <td style="padding:6px 8px;font-weight:700;color:#0F2B23;">${esc(it.name)}</td>
                          <td style="padding:6px 8px;text-align:center;font-weight:700;color:#334155;font-size:12px;">${esc(lm.label)}</td>
                          <td style="padding:6px 6px;text-align:center;font-weight:800;">${it.sessions}</td>
                          <td style="padding:6px 6px;text-align:center;font-weight:800;color:#7C5808;">${lm.rate} د</td>
                          <td style="padding:6px 8px;text-align:center;font-weight:800;color:#0D4A3A;">${it.jd} د</td>
                        </tr>
                      `; }).join("")}
                    </tbody>
                  </table>
                </div>
              ` : `<div class="field-hint" style="margin-bottom:8px;">دفعة إجمالية (${totSess} حصة)</div>`}
              <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
                <a href="${waUrl}" target="_blank" rel="noopener" class="btn sdm-wa-btn btn-sm" data-wa-payroll-idx="${idx}" style="flex:1;min-width:165px;text-decoration:none;padding:7px 10px !important;font-size:13px !important;">📲 إرسال كشف الحساب واتساب</a>
                <button type="button" class="btn btn-outline btn-sm" data-copy-payroll-idx="${idx}">📋 نسخ</button>
                <button type="button" class="btn btn-primary btn-sm" data-dl-payroll-idx="${idx}">📄 PDF</button>
              </div>
            </div>
          `;
        }).join("")}
      </div>
      <div class="modal-foot" style="justify-content:flex-end;">
        <button type="button" class="btn btn-primary btn-sm" data-close-modal>إغلاق</button>
      </div>
    `);
    document.querySelectorAll("[data-dl-payroll-idx]").forEach(btn => {
      btn.addEventListener("click", () => {
        const stObj = list[parseInt(btn.dataset.dlPayrollIdx, 10)];
        if (stObj) downloadPayrollReceiptPdf(teacher, stObj);
      });
    });
    document.querySelectorAll("[data-copy-payroll-idx]").forEach(btn => {
      btn.addEventListener("click", async () => {
        const stObj = list[parseInt(btn.dataset.copyPayrollIdx, 10)];
        if (!stObj) return;
        const txt = buildSettlementArchiveWaText(teacher, stObj);
        try {
          await navigator.clipboard.writeText(txt);
          toast("✅ تم نسخ كشف الحساب — جاهز للإرسال على واتساب");
        } catch (_) {
          toast("استخدم زر إرسال واتساب المباشر", true);
        }
      });
    });
  }


  function openSpecialPrepaySettleModal(teacher) {
    if (!teacher || !isSpecialPrepayTeacher(teacher)) return;
    const activeStudents = sortStudentsForView((teacher.students || []).filter(s => s.status !== "transferred"));
    const presets = [0, 4, 8, 12, 16, 20, 24];

    const rowsHtml = activeStudents.map((s, idx) => {
      const unp = Number(s.unpaid) || 0;
      const unpHtml = unp < 0
        ? `<span class="sp-prepaid-tag">💚 رصيد مسبق ${Math.abs(unp)} حصة</span>`
        : (unp > 0 ? `<span class="sp-due-tag">غير محاسب: ${unp}</span>` : `<span class="sp-zero-tag">متوازن (0)</span>`);
      return `
        <div class="sp-student-row" data-sp-row="${esc(s.id)}">
          <div class="sp-row-top">
            <div class="sp-row-info">
              <div class="sp-row-name"><span class="fs-idx">${idx + 1}.</span> ${esc(s.name)}</div>
              <div class="sp-row-meta">
                <span>${esc(s.schedule || "حصتان/أسبوع")}</span>
                <span>· الكلي: <strong>${s.total || 0}</strong></span>
                <span>· محاسب: <strong>${s.paid || 0}</strong></span>
                <span>· ${unpHtml}</span>
              </div>
              ${renderLastSessionBadgeHtml(s)}
            </div>
            <div class="sp-row-jd" data-sp-row-jd="${esc(s.id)}">0 د.أ</div>
          </div>
          <div class="sp-row-controls">
            <div class="sp-presets">
              ${presets.map(n => `<button type="button" class="sp-chip ${n === 0 ? "is-active" : ""}" data-sp-quick="${n}" data-sp-sid="${esc(s.id)}">${n === 0 ? "0" : `+${n}`}</button>`).join("")}
            </div>
            <input type="number" min="0" max="500" value="0" inputmode="numeric" class="text-input sp-num-in" data-sp-input="${esc(s.id)}" data-sp-name="${esc(s.name)}" aria-label="عدد الحصص للطالبة ${esc(s.name)}" />
          </div>
        </div>
      `;
    }).join("");

    openModal(`
      <div class="modal-head" style="background:linear-gradient(135deg,#0B4435 0%,#145E48 70%,#1E6E56 100%);border-bottom:3px solid #D4AF37;">
        <div>
          <h3 class="modal-title" style="color:#FFFFFF;">🌟 دفعة مسبقة خاصة — ${esc(teacher.name)}</h3>
          <div class="field-hint" style="color:#FEF3C7;">٢ دينار أردني لكل حصة · بدون خصم نسبة · دفع مسبق متكرر في أي وقت (معزولة عن المحاسبة العادية)</div>
        </div>
        <button type="button" class="icon-close" data-close-modal aria-label="إغلاق" style="color:#FFFFFF;">✕</button>
      </div>
      <div class="modal-body" style="padding:12px;display:flex;flex-direction:column;gap:10px;">
        <div class="sp-rate-banner">
          <span>💎 <strong>سعر الحصة الثابت:</strong> ${SPECIAL_PREPAY_RATE} د.أ/حصة (0% نسبة للأكاديمية)</span>
          ${teacher.cliq ? `<span>💳 ${esc(teacher.cliq)}</span>` : ""}
        </div>

        <div class="sp-rows-list">
          ${rowsHtml || `<div class="empty-state">لا توجد طالبات نشطات في الكشف حالياً</div>`}
        </div>

        <div class="sp-summary-box">
          <div class="sp-summary-line">
            إجمالي الحصص: <strong id="sp-total-sessions">0</strong> حصة · إجمالي المبلغ: <strong id="sp-total-jod">0</strong> د.أ — ٢ د/حصة بدون خصم
          </div>
          <div class="sp-summary-sub" id="sp-selected-count">اختر عدد الحصص لطالبة واحدة أو أكثر من القائمة أعلاه</div>
        </div>

        <div>
          <label class="field-label" for="sp-note-input">📝 ملاحظة اختيارية للحوالة</label>
          <input type="text" id="sp-note-input" class="text-input" placeholder="مثال: دفعة مسبقة لاشتراكات الطالبات — تحويل زين كاش" />
        </div>
      </div>
      <div class="modal-foot" style="flex-wrap:wrap;gap:8px;justify-content:space-between;">
        <button type="button" class="btn btn-special-prepay" id="btn-sp-submit" style="flex:1;min-width:200px;">🌟 اعتماد وتسجيل الدفعة المسبقة</button>
        <button type="button" class="btn btn-outline btn-sm" id="btn-sp-back-sheet">📋 فتح الكشف</button>
        <button type="button" class="btn btn-outline btn-sm" data-close-modal>إلغاء</button>
      </div>
    `);

    const syncSpecialTotals = () => {
      let totSessions = 0;
      let selStudents = 0;
      $modalRoot.querySelectorAll("[data-sp-input]").forEach(inp => {
        const sid = inp.dataset.spInput;
        const val = Math.max(0, Math.min(500, parseInt(inp.value, 10) || 0));
        const jd = Math.round(val * SPECIAL_PREPAY_RATE * 100) / 100;
        totSessions += val;
        if (val > 0) selStudents++;
        const rowEl = $modalRoot.querySelector(`[data-sp-row="${CSS.escape(sid)}"]`);
        if (rowEl) rowEl.classList.toggle("has-value", val > 0);
        const jdEl = $modalRoot.querySelector(`[data-sp-row-jd="${CSS.escape(sid)}"]`);
        if (jdEl) jdEl.textContent = `${jd} د.أ`;
        $modalRoot.querySelectorAll(`[data-sp-quick][data-sp-sid="${CSS.escape(sid)}"]`).forEach(chip => {
          chip.classList.toggle("is-active", Number(chip.dataset.spQuick) === val);
        });
      });
      const totJd = Math.round(totSessions * SPECIAL_PREPAY_RATE * 100) / 100;
      const tsEl = document.getElementById("sp-total-sessions");
      const tjEl = document.getElementById("sp-total-jod");
      const scEl = document.getElementById("sp-selected-count");
      if (tsEl) tsEl.textContent = String(totSessions);
      if (tjEl) tjEl.textContent = String(totJd);
      if (scEl) {
        scEl.textContent = selStudents > 0
          ? `تم تحديد ${selStudents} ${selStudents === 1 ? "طالبة" : (selStudents === 2 ? "طالبتين" : (selStudents <= 10 ? "طالبات" : "طالبة"))} — سيُضاف المبلغ فوراً لسجل الحوالات المسبقة بدون أي قفل شهري`
          : "اختر عدد الحصص لطالبة واحدة أو أكثر من القائمة أعلاه";
      }
    };

    $modalRoot.querySelectorAll("[data-sp-quick]").forEach(chip => {
      chip.addEventListener("click", () => {
        const sid = chip.dataset.spSid;
        const inp = $modalRoot.querySelector(`[data-sp-input="${CSS.escape(sid)}"]`);
        if (inp) {
          inp.value = chip.dataset.spQuick;
          syncSpecialTotals();
        }
      });
    });
    $modalRoot.querySelectorAll("[data-sp-input]").forEach(inp => {
      inp.addEventListener("input", syncSpecialTotals);
    });
    syncSpecialTotals();

    document.getElementById("btn-sp-back-sheet")?.addEventListener("click", () => openFullSheetModal(teacher));

    document.getElementById("btn-sp-submit")?.addEventListener("click", async () => {
      const items = [];
      $modalRoot.querySelectorAll("[data-sp-input]").forEach(inp => {
        const sessions = Math.max(0, Math.min(500, parseInt(inp.value, 10) || 0));
        if (sessions > 0) items.push({ id: inp.dataset.spInput, sessions });
      });
      if (!items.length) {
        toast("يرجى اختيار عدد الحصص لطالبة واحدة على الأقل", true);
        return;
      }
      const note = (document.getElementById("sp-note-input")?.value || "").trim();
      const submitBtn = document.getElementById("btn-sp-submit");
      if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = "⏳ جارٍ تسجيل الحوالة المسبقة…"; }
      try {
        const res = await apiFetch("/api/admin/special-prepay/settle", {
          method: "POST",
          body: { teacherId: teacher.id, expectedSettlementCount: teacher.settlementCount ?? teacher.settlements?.length, items, note },
        });
        const updTeacher = res.teacher || teacher;
        const stRec = res.settlement;
        state.specialPrepayFull = updTeacher;
        const idxT = (state.adminTeachers || []).findIndex(x => x.id === updTeacher.id);
        if (idxT >= 0) state.adminTeachers[idxT] = { ...state.adminTeachers[idxT], ...updTeacher };
        renderAdminView();

        const waTxt = buildSettlementArchiveWaText(updTeacher, stRec);
        const waBase = toWaHref(updTeacher.phone);
        const waHref = waBase ? `${waBase}?text=${encodeURIComponent(waTxt)}` : `https://wa.me/?text=${encodeURIComponent(waTxt)}`;
        const itemsHtml = (stRec.items || []).map((it, i) => `
          <tr>
            <td style="padding:7px 8px;border-top:1px solid #E5EFE9;font-weight:700;">${i + 1}. ${esc(it.name)}</td>
            <td style="padding:7px 8px;border-top:1px solid #E5EFE9;text-align:center;">${it.sessions} حصة</td>
            <td style="padding:7px 8px;border-top:1px solid #E5EFE9;text-align:center;font-weight:800;color:#0D4A3A;">${it.jd} د.أ</td>
          </tr>
        `).join("");

        openModal(`
          <div class="modal-head" style="background:linear-gradient(135deg,#0B4435 0%,#145E48 100%);border-bottom:3px solid #D4AF37;">
            <div>
              <h3 class="modal-title" style="color:#FFFFFF;">✅ تم تسجيل الدفعة المسبقة بنجاح</h3>
              <div class="field-hint" style="color:#FEF3C7;">${esc(updTeacher.name)} · ${esc(stRec.atAmman || stRec.date || "")}</div>
            </div>
            <button type="button" class="icon-close" data-close-modal aria-label="إغلاق" style="color:#FFFFFF;">✕</button>
          </div>
          <div class="modal-body" style="padding:14px;display:flex;flex-direction:column;gap:12px;">
            <div class="sp-summary-box">
              <div class="sp-summary-line">إجمالي الحصص: <strong>${stRec.settledSessions} حصة</strong> · إجمالي الحوالة: <strong>${stRec.totalJod} د.أ</strong> (٢ د/حصة بدون خصم)</div>
              ${stRec.note ? `<div class="sp-summary-sub">📝 ${esc(stRec.note)}</div>` : ""}
            </div>
            <div style="border:1px solid #DCE7E1;border-radius:10px;overflow:hidden;background:#FFFFFF;">
              <table style="width:100%;border-collapse:collapse;font-size:13px;">
                <thead>
                  <tr style="background:#ECFDF5;color:#0D4A3A;">
                    <th style="padding:7px 8px;text-align:right;">الطالبة</th>
                    <th style="padding:7px 8px;text-align:center;">الحصص</th>
                    <th style="padding:7px 8px;text-align:center;">المبلغ</th>
                  </tr>
                </thead>
                <tbody>${itemsHtml}</tbody>
              </table>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <a href="${waHref}" target="_blank" rel="noopener" class="btn sdm-wa-btn" style="flex:1;justify-content:center;text-decoration:none;">📲 إرسال تفاصيل الحوالة واتساب</a>
              <button type="button" id="btn-sp-copy-wa" class="btn btn-outline btn-sm">📋 نسخ</button>
            </div>
          </div>
          <div class="modal-foot" style="justify-content:space-between;">
            <button type="button" id="btn-sp-open-updated" class="btn btn-primary btn-sm">📊 فتح الكشف المحدّث</button>
            <button type="button" class="btn btn-outline btn-sm" data-close-modal>إغلاق</button>
          </div>
        `);
        document.getElementById("btn-sp-copy-wa")?.addEventListener("click", () => copyText(waTxt, "✅ تم نسخ تفاصيل الحوالة"));
        document.getElementById("btn-sp-open-updated")?.addEventListener("click", () => openFullSheetModal(updTeacher));
        toast(`✅ تم تسجيل دفعة مسبقة (${stRec.settledSessions} حصة = ${stRec.totalJod} د.أ)`);
      } catch (err) {
        toast(err.message || "تعذّر تسجيل الدفعة المسبقة", true);
        if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = "🌟 اعتماد وتسجيل الدفعة المسبقة"; }
      }
    });
  }

  function openAdminAutoSettleModal(teacher) {
    try { localStorage.setItem("iqra_pending_settle_v113", JSON.stringify({ id: teacher.id, at: Date.now() })); } catch {}
    const activeStudents = (teacher.students || []).filter(s => !s.transferred);
    const prep = teacher.preparedPayroll && Array.isArray(teacher.preparedPayroll.items) && teacher.preparedPayroll.items.length
      ? teacher.preparedPayroll : null;
    const prepMap = new Map();
    if (prep) {
      for (const it of prep.items) prepMap.set(it.id, Number(it.sessions) || 0);
    }
    const rawGNote = String(teacher.generalNote || "").trim();
    const isNoteResolved = Boolean(rawGNote && teacher.generalNoteResolved && teacher.generalNoteResolved.text === rawGNote);
    const gNote = isNoteResolved ? "" : rawGNote;
    const autoDed = isNoteResolved ? { amount: 0, reason: "" } : parseNoteDeduction(gNote);

    const rowsData = activeStudents.map(s => ({
      s,
      defVal: prep ? (prepMap.get(s.id) || 0) : defaultCycleSessions(s),
      rate: getClientSessionRate(s.sessionType, s, teacher),
      stopK: getStopKind(s),
    }));
    const payableList = rowsData.filter(r => r.defVal > 0);
    const deferredList = rowsData.filter(r => r.defVal <= 0);

    const renderRow = ({ s, defVal, rate, stopK }) => `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 10px;background:${defVal > 0 ? "#FFFBEB" : "#FAFBF9"};border:1.5px solid ${defVal > 0 ? "#D4A13E" : "var(--border)"};border-radius:11px;">
        <div style="flex:1;min-width:0;">
          <div style="font-weight:800;font-size:14px;">${esc(s.name)} ${stopK === "full" ? `<span style="color:#B91C1C;font-size:11.5px;">(متوقف)</span>` : ""} ${(Number(s.customRate) > 0 || Number(s.customCycle) >= 1 || rate !== 1.5) ? `<span style="display:inline-block;background:#FEF3C7;color:#92400E;border:1px solid #F59E0B;border-radius:6px;padding:1px 6px;font-size:11px;font-weight:800;margin-right:4px;">⭐ ${rate} د${Number(s.customCycle) >= 1 ? ` · كل ${s.customCycle} حصص` : ""}</span>` : ""}</div>
          <div class="field-hint">${esc(s.schedule || "")} • غير محاسب: <strong>${fmtSignedHtml(s.unpaid)}</strong> • <span id="as-jd-${esc(s.id)}" style="color:#0D4A3A;font-weight:800;"></span></div>
        </div>
        <input type="number" min="0" class="text-input as-inp" data-as-sid="${esc(s.id)}" data-as-name="${esc(s.name)}" data-as-rate="${rate}" value="${defVal}" style="width:68px;text-align:center;font-weight:800;font-size:16px;padding:6px;" />
      </div>
    `;

    const collectCurrentItems = () => {
      const items = [];
      let totSess = 0, grossJd = 0;
      document.querySelectorAll(".as-inp").forEach(inp => {
        const cnt = Math.max(0, parseInt(inp.value, 10) || 0);
        const rate = parseFloat(inp.dataset.asRate || "1.5") || 1.5;
        const jd = Math.round(cnt * rate * 100) / 100;
        const subEl = document.getElementById(`as-jd-${inp.dataset.asSid}`);
        if (subEl) subEl.textContent = cnt > 0 ? `${jd} د` : "—";
        if (cnt > 0) {
          totSess += cnt;
          grossJd += jd;
          items.push({ id: inp.dataset.asSid, name: inp.dataset.asName, sessions: cnt, rate, jd });
        }
      });
      grossJd = Math.round(grossJd * 100) / 100;
      const dedRaw = String(document.getElementById("as-ded-jd")?.value || "").replace(/[٠-٩]/g, ch => String("٠١٢٣٤٥٦٧٨٩".indexOf(ch)));
      const dedJd = Math.max(0, Math.round((parseFloat(dedRaw) || 0) * 100) / 100);
      const dedNote = String(document.getElementById("as-ded-note")?.value || "").trim();
      const netJd = Math.round(Math.max(0, grossJd - dedJd) * 100) / 100;
      return { items, totSess, grossJd, dedJd, dedNote, netJd };
    };
    const calcSum = () => {
      const { totSess, grossJd, dedJd, netJd } = collectCurrentItems();
      const el = document.getElementById("as-live-total");
      const sub = document.getElementById("as-live-sub");
      if (el) el.textContent = `${netJd} دينار`;
      if (sub) {
        sub.textContent = dedJd > 0
          ? `${totSess} حصة (${grossJd} د) − خصم ${dedJd} د`
          : `${totSess} حصة`;
      }
    };

    openModal(`
      <div class="modal-head">
        <div>
          <h3 class="modal-title">📄 كشف المستحقات — ${esc(teacher.name)}</h3>
          <div class="field-hint">${teacher.cliq ? `💳 ${esc(teacher.cliq)}` : "أرسل كشف الـ PDF أولاً ثم اضغط تمت المحاسبة للتفريغ"}</div>
        </div>
        <button class="modal-close" data-close-modal aria-label="إغلاق">×</button>
      </div>
      <form id="admin-autosettle-form" style="display:flex;flex-direction:column;flex:1 1 auto;min-height:0;overflow:hidden;">
        <div class="modal-body" style="padding:10px 12px;overflow-y:auto;flex:1;">
          ${gNote ? `
            <div style="background:#FEF2F2;border:1.5px solid #F87171;border-radius:12px;padding:9px 11px;margin-bottom:9px;color:#991B1B;font-size:13px;line-height:1.5;">
              <strong>⚠️ ملاحظة مسجّلة في الجدول:</strong> ${esc(gNote)}
            </div>
          ` : ""}

          ${payableList.length ? `
            <div style="font-weight:800;color:#0D4A3A;font-size:13.5px;margin-bottom:6px;">✅ الطلاب المستحقون للمحاسبة الآن (${payableList.length}):</div>
            <div style="display:flex;flex-direction:column;gap:7px;">
              ${payableList.map(renderRow).join("")}
            </div>
          ` : `<div class="empty-state" style="padding:14px;">لا يوجد طلاب أتمّوا الدورة المستحقة بعد.</div>`}

          ${deferredList.length ? `
            <details style="margin-top:9px;border:1px solid var(--border);border-radius:11px;padding:7px 10px;background:#FAFBF9;">
              <summary style="cursor:pointer;font-weight:700;font-size:13px;color:#475569;">+ عرض الطلاب غير المستحقين (${deferredList.length}) للتعديل إن لزم</summary>
              <div style="display:flex;flex-direction:column;gap:7px;margin-top:8px;">
                ${deferredList.map(renderRow).join("")}
              </div>
            </details>
          ` : ""}

          ${(gNote || autoDed.amount > 0) ? `
          <div style="margin-top:10px;padding:9px 10px;border-radius:12px;background:#FFF7ED;border:1.5px solid #FDBA74;">
            <div style="font-weight:800;font-size:12.5px;color:#9A3412;margin-bottom:6px;">➖ خصم / سلفة خارجية (لا يؤثر على تفريغ الحصص):</div>
            <div style="display:flex;gap:6px;">
              <input type="text" inputmode="decimal" dir="ltr" id="as-ded-jd" class="text-input" value="${autoDed.amount > 0 ? autoDed.amount : ""}" placeholder="المبلغ (د)" style="width:96px;text-align:center;font-weight:800;padding:7px;" />
              <input type="text" id="as-ded-note" class="text-input" value="${esc(autoDed.reason || "")}" placeholder="السبب (مثلاً: خصم للزيت / سلفة)" style="flex:1;padding:7px;" />
            </div>
          </div>
          ` : ""}
        </div>

        <div style="flex-shrink:0;padding:10px 12px calc(12px + env(safe-area-inset-bottom, 0px));border-top:1.5px solid #DCE7E1;background:var(--bg, #F6FAF8);">
          <div style="display:flex;justify-content:space-between;align-items:center;background:#ECFDF5;border:1.5px solid #0D4A3A;border-radius:11px;padding:8px 12px;color:#0D4A3A;margin-bottom:9px;">
            <div>
              <div style="font-weight:900;font-size:14px;">الصافي المستحق للتحويل:</div>
              <div id="as-live-sub" style="font-size:12px;font-weight:700;color:#065F46;">0 حصة</div>
            </div>
            <span id="as-live-total" style="font-size:19px;font-weight:900;">0 دينار</span>
          </div>
          <div style="display:flex;flex-direction:column;gap:7px;">
            <div style="display:flex;gap:5px;width:100%;">
              <button type="button" id="as-wa-text-btn" class="btn btn-gold" style="flex:1.25;font-size:13px;padding:10px 5px;font-weight:900;">📤 إرسال واتساب ✅</button>
              <button type="button" id="as-print-pdf-btn" class="btn btn-soft-green" style="flex:1;font-size:12.5px;padding:10px 5px;font-weight:800;">📥 تنزيل PDF</button>
              <button type="button" id="as-save-pdf-btn" class="btn btn-outline" style="padding:10px 7px;font-size:12px;white-space:nowrap;font-weight:800;">🖼️ حفظ صورة</button>
            </div>
            <button type="submit" id="as-submit-btn" class="btn btn-primary btn-block" style="font-size:15px;">✅ تمت المحاسبة (حفظ وتفريغ)</button>
          </div>
        </div>
      </form>
    `);
    let preBuiltFiles = null;
    let preBuildKey = "";
    let preBuildTimer = null;
    const makeCurrentSt = () => {
      const { items, totSess, grossJd, dedJd, dedNote, netJd } = collectCurrentItems();
      return {
        items,
        st: {
          date: state.today || "",
          settledSessions: totSess,
          grossJod: grossJd,
          deductionJd: dedJd,
          deductionNote: dedNote,
          totalJod: netJd,
          cliq: teacher.cliq || "",
          note: teacher.cliq ? `تم التحويل على: ${teacher.cliq}` : "",
          items,
        },
        key: JSON.stringify([items.map(x => [x.name, x.sessions, x.jd]), dedJd, dedNote]),
      };
    };
    const warmPreBuild = () => {
      clearTimeout(preBuildTimer);
      preBuildTimer = setTimeout(async () => {
        try {
          const cur = makeCurrentSt();
          if (!cur.items.length || cur.key === preBuildKey) return;
          const built = await downloadPayrollReceiptPdf(teacher, cur.st, { returnFilesOnly: true });
          if (built && built.pdfFile) {
            preBuiltFiles = built;
            preBuildKey = cur.key;
          }
        } catch {}
      }, 120);
    };
    calcSum();
    warmPreBuild();
    const onAsChange = () => { calcSum(); preBuiltFiles = null; preBuildKey = ""; warmPreBuild(); };
    document.querySelectorAll(".as-inp").forEach(inp => inp.addEventListener("input", onAsChange));
    document.getElementById("as-ded-jd")?.addEventListener("input", onAsChange);
    document.getElementById("as-ded-note")?.addEventListener("input", onAsChange);
    document.getElementById("as-print-pdf-btn")?.addEventListener("click", () => {
      const cur = makeCurrentSt();
      if (!cur.items.length) return toast("لا توجد حصص مستحقة لطباعتها في الكشف", true);
      if (preBuiltFiles && preBuildKey === cur.key && preBuiltFiles.pdfBytes) {
        const dlUrl = URL.createObjectURL(new Blob([preBuiltFiles.pdfBytes], { type: "application/pdf" }));
        const aEl = document.createElement("a");
        aEl.href = dlUrl; aEl.download = preBuiltFiles.pdfFname;
        document.body.appendChild(aEl); aEl.click(); aEl.remove();
        setTimeout(() => URL.revokeObjectURL(dlUrl), 6000);
        toast("✅ تم حفظ ملف الـ PDF بجهازك — اضغط «فتح» أو أرفقه بواتساب!");
        return;
      }
      downloadPayrollReceiptPdf(teacher, cur.st, { forceDownload: true });
    });
    document.getElementById("as-wa-text-btn")?.addEventListener("click", () => {
      const { items, totSess, grossJd, dedJd, dedNote, netJd } = collectCurrentItems();
      if (!items.length) return toast("لا توجد حصص مستحقة لإرسالها", true);
      shareOfficialReceiptOnWhatsApp(teacher, {
        date: state.today || "",
        settledSessions: totSess,
        grossJod: grossJd,
        deductionJd: dedJd,
        deductionNote: dedNote,
        totalJod: netJd,
        cliq: teacher.cliq || "",
        note: teacher.cliq ? `تم التحويل على: ${teacher.cliq}` : "",
        items,
      });
    });
    document.getElementById("as-save-pdf-btn")?.addEventListener("click", () => {
      const cur = makeCurrentSt();
      if (!cur.items.length) return toast("لا توجد حصص مستحقة لطباعتها في الكشف", true);
      if (preBuiltFiles && preBuildKey === cur.key && preBuiltFiles.imgFiles?.length) {
        preBuiltFiles.imgFiles.forEach(f => {
          const dlUrl = URL.createObjectURL(f);
          const aEl = document.createElement("a");
          aEl.href = dlUrl; aEl.download = f.name;
          document.body.appendChild(aEl); aEl.click(); aEl.remove();
          setTimeout(() => URL.revokeObjectURL(dlUrl), 6000);
        });
        toast("✅ تم حفظ صورة الكشف بالمعرض/التنزيلات مباشرة!");
        return;
      }
      downloadPayrollReceiptPdf(teacher, cur.st, { imgDownload: true });
    });
    document.getElementById("admin-autosettle-form")?.addEventListener("submit", async e => {
      e.preventDefault();
      const { items, totSess, grossJd, dedJd, dedNote, netJd } = collectCurrentItems();
      const settlements = items.map(it => ({ studentId: it.id, name: it.name, payCount: it.sessions }));
      if (!settlements.length) return toast("اختر حصة واحدة على الأقل للتفريغ", true);
      const dedMsg = dedJd > 0 ? ` (بعد خصم ${dedJd} د — الصافي ${netJd} دينار)` : ` (${netJd} دينار)`;
      if (!confirm(`تأكيد تمت المحاسبة وتفريغ ${totSess} حصة${dedMsg} من كشف (${teacher.name})؟`)) return;
      const btn = document.getElementById("as-submit-btn");
      btn.disabled = true; btn.textContent = "جاري التفريغ…";
      try {
        const note = teacher.cliq ? `تم التحويل على: ${teacher.cliq}` : "تم تحويل المستحقات وتفريغ الكشف";
        const data = await apiFetch("/api/admin/teacher/settle", {
          method: "POST",
          body: { teacherId: teacher.id, expectedSettlementCount: teacher.settlementCount ?? teacher.settlements?.length, settlements, note, deductionJd: dedJd, deductionNote: dedNote },
        });
        closeModal();
        if (data.teacher) applyFreshTeacherLocally(data.teacher);
        toast(`✅ تم تفريغ ${data.settledTotal || totSess} حصة وحفظ الكشف في سجل المحاسبة!`);
        setTimeout(() => { refreshAdminData(false).catch(() => {}); }, 2500);
      } catch (err) {
        btn.disabled = false; btn.textContent = "✅ تمت المحاسبة (حفظ وتفريغ)";
        toast(err.message, true);
      }
    });
  }

  async function openAdminTrashModal() {
    openModal(`
      <div class="modal-head">
        <h3 class="modal-title">♻️ سلة المحذوفات والاسترجاع (٩٠ يوماً)</h3>
        <button class="modal-close" data-close-modal aria-label="إغلاق">×</button>
      </div>
      <div class="modal-body" id="trash-modal-body">
        <div class="empty-state">⏳ جاري تحميل سلة المحذوفات…</div>
      </div>
      <div class="modal-foot" style="justify-content:flex-end;">
        <button type="button" class="btn btn-primary btn-sm" data-close-modal>إغلاق</button>
      </div>
    `);
    try {
      const res = await apiFetch("/api/admin/trash");
      const items = res.items || [];
      const bodyEl = document.getElementById("trash-modal-body");
      if (!bodyEl) return;
      if (!items.length) {
        bodyEl.innerHTML = `<div class="empty-state">سلة المحذوفات فارغة حالياً — أي طالب أو كشف يُحذف يُحفظ هنا تلقائياً لمدة ٩٠ يوماً لحمايته من الفقدان 🛡️</div>`;
        return;
      }
      bodyEl.innerHTML = `
        <div class="field-hint" style="margin-bottom:10px;">يُحفظ هنا تلقائياً كل معلم أو طالب تم حذفه لمدة ٩٠ يوماً — اضغط «استرجاع» لإعادته بكامل حصصه وسجله:</div>
        <div style="display:flex;flex-direction:column;gap:8px;">
          ${items.map(it => `
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:10px 12px;background:#FAFBF9;border:1px solid var(--border);border-radius:12px;">
              <div>
                <div style="font-weight:800;font-size:14px;">${it.kind === "teacher" ? "👤 كشف معلم:" : "🎓 طالب:"} ${esc(it.label)}</div>
                <div class="field-hint">حُذف بتاريخ: ${esc(it.atAmman || "")} • بواسطة: ${esc(it.byWho || "النظام")}</div>
              </div>
              <button type="button" class="btn btn-primary btn-sm" data-restore-trash="${esc(it.id)}" style="white-space:nowrap;">♻️ استرجاع</button>
            </div>
          `).join("")}
        </div>
      `;
      bodyEl.querySelectorAll("[data-restore-trash]").forEach(btn => {
        btn.addEventListener("click", async () => {
          btn.disabled = true;
          btn.textContent = "⏳…";
          try {
            const r = await apiFetch("/api/admin/trash/restore", { method: "POST", body: { id: btn.dataset.restoreTrash } });
            toast(`✅ تم استرجاع «${r.restored}» بنجاح!`);
            closeModal();
            await refreshAdminData(true);
          } catch (err) {
            toast(err.message || "تعذّر الاسترجاع", true);
            btn.disabled = false;
            btn.textContent = "♻️ استرجاع";
          }
        });
      });
    } catch (err) {
      const bodyEl = document.getElementById("trash-modal-body");
      if (bodyEl) bodyEl.innerHTML = `<div class="empty-state">${esc(err.message || "تعذّر التحميل")}</div>`;
    }
  }



  function openAdminMonthlyPayrollModal() {
    const sum = state.adminSummary || {};
    const curMonth = sum.monthlyPaidMonth || (state.today || "").slice(0, 7);
    const settledList = (state.adminTeachers || [])
      .filter(t => {
        if (isExcludedFromPayroll(t)) return false;
        const lpd = String(t.lastPaidDate || "").slice(0, 10);
        const lpm = t.lastPaidMonth || (lpd ? lpd.slice(0, 7) : "");
        return lpm === curMonth && (Number(t.lastPaidSessions) || 0) > 0;
      })
      .sort((a, b) => (Number(b.lastPaidJod) || 0) - (Number(a.lastPaidJod) || 0));
    const maleCnt = settledList.filter(t => t.gender === "male").length;
    const femaleCnt = settledList.filter(t => t.gender === "female").length;
    const rangeLabel = (sum.monthlyPaidFrom && sum.monthlyPaidTo)
      ? (sum.monthlyPaidFrom === sum.monthlyPaidTo ? `تاريخ: ${sum.monthlyPaidFrom}` : `من ${sum.monthlyPaidFrom} إلى ${sum.monthlyPaidTo}`)
      : `شهر ${curMonth}`;

    openModal(`
      <div class="modal-head">
        <div>
          <h3 class="modal-title">💳 ملخص المحاسبة للشهر (${esc(curMonth)})</h3>
          <div class="field-hint">${esc(rangeLabel)} — يتصفّر تلقائياً بداية كل شهر جديد</div>
        </div>
        <button type="button" class="icon-close" data-close-modal aria-label="إغلاق">✕</button>
      </div>
      <div class="modal-body" style="padding:12px;display:flex;flex-direction:column;gap:10px;">
        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;text-align:center;">
          <div style="background:#ECFDF5;border:1px solid #A7F3D0;border-radius:12px;padding:10px 6px;">
            <div style="font-size:11px;color:#065F46;font-weight:700;">المعلمون المصروفون</div>
            <div style="font-size:20px;font-weight:900;color:#0D4A3A;">${settledList.length}</div>
            <div style="font-size:10.5px;color:#047857;">👨‍🏫 ${maleCnt} · 👩‍🏫 ${femaleCnt}</div>
          </div>
          <div style="background:#F0F9FF;border:1px solid #BAE6FD;border-radius:12px;padding:10px 6px;">
            <div style="font-size:11px;color:#0369A1;font-weight:700;">إجمالي الحصص</div>
            <div style="font-size:20px;font-weight:900;color:#0C4A6E;">${Number(sum.monthlyPaidSessions || 0).toLocaleString("en-US")}</div>
            <div style="font-size:10.5px;color:#0369A1;">حصة محاسب عليها</div>
          </div>
          <div style="background:#FFFBEB;border:1px solid #FDE68A;border-radius:12px;padding:10px 6px;">
            <div style="font-size:11px;color:#92400E;font-weight:700;">القيمة الإجمالية</div>
            <div style="font-size:20px;font-weight:900;color:#78350F;">${Number(sum.monthlyPaidJod || 0).toLocaleString("en-US")}</div>
            <div style="font-size:10.5px;color:#92400E;">دينار أردني</div>
          </div>
        </div>
        <input type="search" id="mp-search-in" class="text-input" placeholder="ابحث باسم معلم أو معلمة…" />
        <div id="mp-list-wrap" style="display:flex;flex-direction:column;gap:7px;max-height:52vh;overflow:auto;">
          ${settledList.length ? settledList.map((t, i) => `
            <div class="mp-item-row" data-mp-name="${esc(String(t.name || "").toLowerCase())}" style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:9px 11px;background:#FAFBF9;border:1px solid var(--border);border-radius:11px;">
              <div>
                <div style="font-weight:800;font-size:13.5px;color:#0F2B23;">${i + 1}. ${t.gender === "female" ? "👩‍🏫" : "👨‍🏫"} ${esc(t.name)}</div>
                <div class="field-hint" style="margin:2px 0 0;">📅 ${esc(t.lastPaidDate || "")} · <strong>${t.lastPaidSessions || 0} حصة</strong> · <strong style="color:#92400E;">${t.lastPaidJod || 0} دينار</strong></div>
              </div>
              <button type="button" class="btn btn-outline btn-sm" data-mp-open-sheet="${esc(t.id)}" style="white-space:nowrap;">📄 الكشف</button>
            </div>
          `).join("") : `<div class="empty-state">لم تتم محاسبة أي معلم أو معلمة في هذا الشهر بعد.</div>`}
        </div>
      </div>
      <div class="modal-foot" style="justify-content:flex-end;">
        <button type="button" class="btn btn-primary btn-sm" data-close-modal>إغلاق</button>
      </div>
    `);
    document.getElementById("mp-search-in")?.addEventListener("input", (e) => {
      const q = String(e.target.value || "").trim().toLowerCase();
      document.querySelectorAll(".mp-item-row").forEach(row => {
        row.style.display = (!q || (row.dataset.mpName || "").includes(q)) ? "flex" : "none";
      });
    });
    document.querySelectorAll("[data-mp-open-sheet]").forEach(btn => {
      btn.addEventListener("click", () => {
        const t = state.adminTeachers.find(x => x.id === btn.dataset.mpOpenSheet);
        if (!t) return;
        ensureFullTeacher(t).then(full => openFullSheetModal(full, "paid")).catch(err => toast(err.message, true));
      });
    });
  }

  async function openAdminLiveActivityModal(initialTab = "today") {
    let currentTab = initialTab || "today";
    let searchQuery = "";
    const scopeCache = { today: null, week: null };
    const normDigits = (s) => String(s || "")
      .replace(/[٠-٩]/g, ch => String("٠١٢٣٤٥٦٧٨٩".indexOf(ch)))
      .replace(/\D+/g, "");

    openModal(`
      <div class="modal-head">
        <div>
          <h3 class="modal-title">📊 متابعة النشاط والحصص والالتزام</h3>
          <div class="field-hint">تفاصيل المعلمين والطلاب النشطين اليوم وخلال الأسبوع (${esc(state.today)})</div>
        </div>
        <button type="button" class="icon-close" data-close-modal aria-label="إغلاق">✕</button>
      </div>
      <div class="modal-scroll-stage">
        <div class="modal-body act-modal-body" id="adm-act-modal-body">
          <div id="adm-act-tabs-wrap">
            <div class="triple-sheet-tabs act-sheet-tabs">
              <button type="button" class="ds-tab ${currentTab === "today" ? "active" : ""}" data-act-tab="today">🔥 اليوم<span class="act-tab-sub">(…)</span></button>
              <button type="button" class="ds-tab ${currentTab === "stars" ? "active" : ""}" data-act-tab="stars">⭐ الملتزمون<span class="act-tab-sub">(…)</span></button>
              <button type="button" class="ds-tab ${currentTab === "inactive" ? "active" : ""}" data-act-tab="inactive">⚠️ بلا نشاط<span class="act-tab-sub">(…)</span></button>
            </div>
          </div>
          <div class="act-search-shell">
            <div class="act-search-wrap">
              <span class="act-search-icon" aria-hidden="true">🔍</span>
              <input
                type="search"
                id="adm-act-search-in"
                class="act-search-input"
                placeholder="بحث سريع بالمعلم/ة أو الطالب/ة أو الهاتف…"
                autocomplete="off"
                autocorrect="off"
                spellcheck="false"
                aria-label="بحث سريع في متابعة النشاط"
              />
              <button type="button" id="adm-act-search-clear" class="act-search-clear" style="display:none;" aria-label="مسح البحث">✕</button>
            </div>
            <div id="adm-act-search-meta" class="act-search-meta" style="display:none;"></div>
          </div>
          <div id="adm-act-list-wrap" class="act-list-flow">
            <div class="empty-state">⏳ جارٍ تحميل تفاصيل المعلمين والطلاب النشطين…</div>
          </div>
        </div>
        <div id="adm-act-scroll-cue" class="modal-scroll-cue" aria-hidden="true">
          <button type="button" id="adm-act-scroll-cue-btn" class="modal-scroll-cue-pill">
            <span class="cue-arrow" aria-hidden="true">⬇️</span>
            <span id="adm-act-scroll-cue-text">يوجد تكملة بالأسفل · مرّر للأسفل</span>
          </button>
        </div>
      </div>
      <div class="modal-foot" style="justify-content:flex-end;">
        <button type="button" class="btn btn-primary btn-sm" data-close-modal>إغلاق</button>
      </div>
    `);

    const modalBody = document.getElementById("adm-act-modal-body");
    const searchIn = document.getElementById("adm-act-search-in");
    const clearBtn = document.getElementById("adm-act-search-clear");
    const metaEl = document.getElementById("adm-act-search-meta");
    const tabsWrap = document.getElementById("adm-act-tabs-wrap");
    const listWrap = document.getElementById("adm-act-list-wrap");
    const scrollCue = document.getElementById("adm-act-scroll-cue");
    const scrollCueBtn = document.getElementById("adm-act-scroll-cue-btn");
    const scrollCueText = document.getElementById("adm-act-scroll-cue-text");

    const tabMetaLabel = {
      today: "🔥 اليوم",
      stars: "⭐ الملتزمون",
      inactive: "⚠️ بلا نشاط",
    };

    const updateScrollCue = () => {
      if (!modalBody || !scrollCue) return;
      if (!document.body.contains(modalBody)) {
        window.removeEventListener("resize", updateScrollCue);
        return;
      }
      const remainingPx = modalBody.scrollHeight - modalBody.scrollTop - modalBody.clientHeight;
      const hasMore = remainingPx > 12;
      if (hasMore) {
        let hiddenBelow = 0;
        const bodyRect = modalBody.getBoundingClientRect();
        modalBody.querySelectorAll("[data-act-card]").forEach(card => {
          const r = card.getBoundingClientRect();
          if (r.bottom > bodyRect.bottom + 14) hiddenBelow++;
        });
        if (scrollCueText) {
          scrollCueText.textContent = hiddenBelow > 0
            ? `يوجد تكملة بالأسفل (${hiddenBelow} متبقي) · مرّر للأسفل`
            : "يوجد تكملة بالأسفل · مرّر للأسفل";
        }
        scrollCue.classList.add("is-visible");
        scrollCue.setAttribute("aria-hidden", "false");
      } else {
        scrollCue.classList.remove("is-visible");
        scrollCue.setAttribute("aria-hidden", "true");
      }
    };

    const scheduleCueUpdate = () => {
      requestAnimationFrame(() => {
        updateScrollCue();
        requestAnimationFrame(updateScrollCue);
      });
    };

    if (modalBody) {
      modalBody.addEventListener("scroll", updateScrollCue, { passive: true });
      window.addEventListener("resize", updateScrollCue, { passive: true });
    }
    if (scrollCueBtn && modalBody) {
      scrollCueBtn.addEventListener("click", () => {
        const step = Math.max(220, Math.round(modalBody.clientHeight * 0.68));
        modalBody.scrollBy({ top: step, behavior: "smooth" });
      });
    }

    const renderTabsBar = (data) => {
      if (!tabsWrap || !data) return;
      const todaySessionsTotal = typeof data.totalTodaySessions === "number"
        ? data.totalTodaySessions
        : (scopeCache.today?.detailed || data.detailed || []).reduce((acc, t) => acc + (Number(t.todaySessions) || 0), 0);
      tabsWrap.innerHTML = `
        <div class="triple-sheet-tabs act-sheet-tabs">
          <button type="button" class="ds-tab ${currentTab === "today" ? "active" : ""}" data-act-tab="today">🔥 اليوم<span class="act-tab-sub">(${data.activeTodayCount || 0} معلم/ة · ${todaySessionsTotal} حصة)</span></button>
          <button type="button" class="ds-tab ${currentTab === "stars" ? "active" : ""}" data-act-tab="stars">⭐ الملتزمون<span class="act-tab-sub">(${data.activeWeekCount || 0} هالأسبوع)</span></button>
          <button type="button" class="ds-tab ${currentTab === "inactive" ? "active" : ""}" data-act-tab="inactive">⚠️ بلا نشاط<span class="act-tab-sub">(${data.inactiveWeekCount || 0} هالأسبوع)</span></button>
        </div>
      `;
      tabsWrap.querySelectorAll("[data-act-tab]").forEach(btn => {
        btn.addEventListener("click", () => {
          const nextTab = btn.dataset.actTab;
          if (nextTab && nextTab !== currentTab) loadAndRenderTab(nextTab);
        });
      });
    };

    const renderEmptySearch = () => {
      const otherTabs = ["today", "stars", "inactive"].filter(k => k !== currentTab);
      return `
        <div class="empty-state" style="padding:20px 14px;">
          <div style="font-size:22px;margin-bottom:5px;">🔍</div>
          <div style="font-weight:800;color:#0F2B23;">لا توجد نتائج مطابقة لـ «${esc(searchQuery.trim())}» في هذا التبويب</div>
          <div class="field-hint" style="margin-top:4px;">جرّب التبديل للتبويب الآخر بنفس البحث:</div>
          <div class="act-empty-switch">
            ${otherTabs.map(k => `<button type="button" class="btn btn-outline btn-sm" data-act-jump="${k}">${tabMetaLabel[k]}</button>`).join("")}
          </div>
        </div>
      `;
    };

    const renderListOnly = () => {
      if (!listWrap) return;
      const scope = currentTab === "today" ? "today" : "week";
      const data = scopeCache[scope];
      if (!data) return;

      const detailed = data.detailed || [];
      const stars = data.starStudents || [];
      const inactive = data.inactiveTeachers || [];

      const qRaw = searchQuery.trim();
      const q = normAr(qRaw);
      const qd = normDigits(qRaw);
      const isFiltering = Boolean(q || qd);

      if (clearBtn) clearBtn.style.display = qRaw ? "inline-flex" : "none";

      const matchesTeacher = (t, checkStudents) => {
        if (!isFiltering) return true;
        if (q && normAr(t.name).includes(q)) return true;
        if (qd.length >= 2 && normDigits(t.phone).includes(qd)) return true;
        if (checkStudents && q && Array.isArray(t.students)) {
          if (t.students.some(s => normAr(s.name).includes(q))) return true;
        }
        return false;
      };

      const isStudentMatch = (sName) => Boolean(q && normAr(sName).includes(q));

      let paneHtml = "";
      let matchSummaryText = "";
      let matchZero = false;

      if (currentTab === "today") {
        const filtered = detailed.filter(t => matchesTeacher(t, true));
        const totalFilteredToday = filtered.reduce((acc, t) => acc + (Number(t.todaySessions) || 0), 0);
        let matchedStuTotal = 0;
        if (isFiltering && q) {
          for (const t of filtered) {
            for (const s of (t.students || [])) {
              if (isStudentMatch(s.name)) matchedStuTotal++;
            }
          }
        }
        matchZero = isFiltering && filtered.length === 0;
        matchSummaryText = `النتائج: ${filtered.length} من ${detailed.length} معلم/ة` + (matchedStuTotal ? ` · ${matchedStuTotal} طالب/ة` : "");

        paneHtml = filtered.length ? `
          <div class="act-summary-strip">
            <span>📋 عرض <strong>${filtered.length}</strong> معلم/ة · إجمالي <strong>${totalFilteredToday} حصة</strong> اليوم</span>
            ${filtered.length > 1 ? `<span class="act-summary-hint">مرّر للأسفل للتكملة</span>` : ""}
          </div>
          ${filtered.map((t, idx) => `
            <div data-act-card="1" style="background:#FAFBF9;border:1px solid #D1FAE5;border-radius:12px;padding:10px 12px;margin-bottom:8px;">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                <div>
                  <div style="font-weight:800;font-size:14px;color:#0F2B23;"><span class="act-idx-badge">${idx + 1} / ${filtered.length}</span>${t.gender === "female" ? "👩‍🏫" : "👨‍🏫"} ${esc(t.name)} ${t.isStarTeacher ? `<span class="pill-tag gold" style="font-size:10.5px;">⭐ ملتزم</span>` : ""}</div>
                  <div class="field-hint" style="margin:2px 0 0;">اليوم: <strong style="color:#059669;">${t.todaySessions} حصة</strong> · هالأسبوع: <strong>${t.weekSessions}</strong></div>
                </div>
                <button type="button" class="btn btn-outline btn-sm" data-act-open-t="${esc(t.id)}">📊 الكشف</button>
              </div>
              ${t.students && t.students.length ? `
                <div style="display:flex;flex-wrap:wrap;gap:5px;margin-top:8px;">
                  ${t.students.map(s => `<span class="${isStudentMatch(s.name) ? "act-stu-match" : ""}" style="background:#ECFDF5;color:#065F46;border:1px solid #A7F3D0;border-radius:999px;padding:3px 9px;font-size:11.5px;font-weight:700;">🎓 ${esc(s.name)} (${s.todayCount})</span>`).join("")}
                </div>
              ` : ""}
            </div>
          `).join("")}
        ` : (isFiltering ? renderEmptySearch() : `<div class="empty-state">لم يُسجّل أي معلم حصصاً اليوم بعد.</div>`);
      } else if (currentTab === "stars") {
        const filtered = detailed.filter(t => matchesTeacher(t, true));
        const totalFilteredWeek = filtered.reduce((acc, t) => acc + (Number(t.weekSessions) || 0), 0);
        const filteredStars = isFiltering
          ? stars.filter(s => (q && (normAr(s.name).includes(q) || normAr(s.teacherName).includes(q))))
          : stars.slice(0, 30);
        let matchedStuTotal = 0;
        if (isFiltering && q) {
          for (const t of filtered) {
            for (const s of (t.students || [])) {
              if (isStudentMatch(s.name)) matchedStuTotal++;
            }
          }
        }
        matchZero = isFiltering && filtered.length === 0 && filteredStars.length === 0;
        matchSummaryText = `النتائج: ${filtered.length} من ${detailed.length} معلم/ة` + (matchedStuTotal ? ` · ${matchedStuTotal} طالب/ة` : "");

        if (matchZero) {
          paneHtml = renderEmptySearch();
        } else {
          paneHtml = `
            <div class="act-summary-strip">
              <span>🏆 عرض <strong>${filtered.length}</strong> معلم/ة · إجمالي <strong>${totalFilteredWeek} حصة</strong> (منذ ${esc(data.weekStart || "")})</span>
            </div>
            ${filtered.length ? filtered.map((t, idx) => `
              <div data-act-card="1" style="background:${!isFiltering && idx < 5 ? "#FFFDF4" : "#FAFBF9"};border:1px solid ${!isFiltering && idx < 5 ? "#FDE68A" : "var(--border)"};border-radius:12px;padding:10px 12px;margin-bottom:8px;">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                  <div>
                    <div style="font-weight:800;font-size:13.5px;color:#0F2B23;"><span class="act-idx-badge">${idx + 1} / ${filtered.length}</span>${t.gender === "female" ? "👩‍🏫" : "👨‍🏫"} ${esc(t.name)} ${t.weekSessions >= 5 ? `<span class="pill-tag gold" style="font-size:10.5px;">⭐ متميز</span>` : `<span class="pill-tag green" style="font-size:10.5px;">✅ نشط</span>`}</div>
                    <div class="field-hint" style="margin:2px 0 0;">هالأسبوع: <strong style="color:#0D4A3A;">${t.weekSessions} حصة</strong> · اليوم: <strong>${t.todaySessions}</strong> · طلاب نشطون: ${t.students.length}</div>
                  </div>
                  <button type="button" class="btn btn-outline btn-sm" data-act-open-t="${esc(t.id)}">📊 الكشف</button>
                </div>
                ${t.students && t.students.length ? `
                  <div style="display:flex;flex-wrap:wrap;gap:5px;margin-top:7px;">
                    ${t.students.map(s => `<span class="${isStudentMatch(s.name) ? "act-stu-match" : ""}" style="background:${s.isStar ? "#FEF3C7" : "#F0FDF4"};color:${s.isStar ? "#92400E" : "#065F46"};border:1px solid ${s.isStar ? "#FCD34D" : "#BBF7D0"};border-radius:999px;padding:2px 8px;font-size:11px;font-weight:700;">${s.isStar ? "🌟" : "🎓"} ${esc(s.name)} (${s.weekCount})</span>`).join("")}
                  </div>
                ` : ""}
              </div>
            `).join("") : `<div class="empty-state">لا توجد حصص مسجلة هذا الأسبوع بعد.</div>`}
            ${filteredStars.length ? `
              <div style="font-weight:800;font-size:13px;color:#92400E;margin:12px 0 7px;">🌟 أبرز الطلاب المستمرين والملتزمين هذا الأسبوع (${isFiltering ? filteredStars.length : stars.length}):</div>
              <div style="display:flex;flex-wrap:wrap;gap:6px;">
                ${filteredStars.map(s => `<span class="${isStudentMatch(s.name) ? "act-stu-match" : ""}" style="background:#FFFBEB;color:#78350F;border:1px solid #FDE68A;border-radius:10px;padding:4px 9px;font-size:11.5px;font-weight:700;">🌟 ${esc(s.name)} (${s.weekCount} حصص · ${esc(s.teacherName)})</span>`).join("")}
              </div>
            ` : ""}
          `;
        }
      } else {
        const filtered = inactive.filter(t => matchesTeacher(t, false));
        matchZero = isFiltering && filtered.length === 0;
        matchSummaryText = `النتائج: ${filtered.length} من ${inactive.length} معلم/ة`;

        paneHtml = `
          ${!matchZero && filtered.length ? `
            <div class="act-summary-strip is-warn">
              <span>⚠️ عرض <strong>${filtered.length}</strong> معلم/ة بلا نشاط منذ ${esc(data.weekStart || "")}</span>
            </div>
          ` : ""}
          ${filtered.length ? filtered.map((t, idx) => `
            <div data-act-card="1" style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:9px 11px;background:#FFF7F7;border:1px solid #FECACA;border-radius:11px;margin-bottom:7px;">
              <div>
                <div style="font-weight:800;font-size:13.5px;color:#7F1D1D;"><span class="act-idx-badge is-warn">${idx + 1} / ${filtered.length}</span>${t.gender === "female" ? "👩‍🏫" : "👨‍🏫"} ${esc(t.name)}</div>
                <div class="field-hint" style="margin:2px 0 0;">الطلاب: ${t.studentCount} · آخر حفظ: ${esc(t.lastSavedAtAmman || "غير محدد")}</div>
              </div>
              <div style="display:flex;gap:5px;">
                ${toWaHref(t.phone) ? `<a href="${toWaHref(t.phone)}" target="_blank" rel="noopener" class="btn btn-soft-green btn-sm" style="text-decoration:none;">💬</a>` : ""}
                <button type="button" class="btn btn-outline btn-sm" data-act-open-t="${esc(t.id)}">📊</button>
              </div>
            </div>
          `).join("") : (isFiltering ? renderEmptySearch() : `<div class="empty-state">🎉 ما شاء الله — جميع المعلمين والمعلمات نشطون هذا الأسبوع!</div>`)}
        `;
      }

      if (metaEl) {
        if (isFiltering) {
          metaEl.style.display = "flex";
          metaEl.innerHTML = `<span class="act-search-count-chip ${matchZero ? "is-zero" : ""}">${esc(matchSummaryText)}</span><span class="field-hint" style="margin:0;">يبقى البحث عند تبديل التبويب</span>`;
        } else {
          metaEl.style.display = "none";
          metaEl.innerHTML = "";
        }
      }

      listWrap.innerHTML = paneHtml;
      listWrap.querySelectorAll("[data-act-open-t]").forEach(btn => {
        btn.addEventListener("click", () => {
          const t = state.adminTeachers.find(x => x.id === btn.dataset.actOpenT);
          if (!t) return;
          ensureFullTeacher(t).then(full => openFullSheetModal(full, "post")).catch(err => toast(err.message, true));
        });
      });
      listWrap.querySelectorAll("[data-act-jump]").forEach(btn => {
        btn.addEventListener("click", () => {
          const nextTab = btn.dataset.actJump;
          if (nextTab) loadAndRenderTab(nextTab);
        });
      });
      scheduleCueUpdate();
    };

    const loadAndRenderTab = async (tab) => {
      currentTab = tab;
      if (modalBody) modalBody.scrollTop = 0;
      const scope = tab === "today" ? "today" : "week";
      if (scopeCache[scope]) {
        renderTabsBar(scopeCache[scope]);
        renderListOnly();
        return;
      }
      if (listWrap) listWrap.innerHTML = `<div class="empty-state">⏳ جارٍ التحديث…</div>`;
      if (scrollCue) scrollCue.classList.remove("is-visible");
      try {
        const data = await apiFetch(`/api/admin/activity-detail?scope=${scope}`);
        scopeCache[scope] = data;
        // Guard against race if user switched tab while fetching
        if (currentTab !== tab) return;
        renderTabsBar(data);
        renderListOnly();
      } catch (err) {
        if (listWrap) listWrap.innerHTML = `<div class="empty-state">${esc(err.message || "تعذّر تحميل التفاصيل")}</div>`;
        scheduleCueUpdate();
      }
    };

    if (searchIn) {
      searchIn.addEventListener("input", () => {
        searchQuery = searchIn.value || "";
        renderListOnly();
      });
    }
    if (clearBtn) {
      clearBtn.addEventListener("click", () => {
        searchQuery = "";
        if (searchIn) {
          searchIn.value = "";
          searchIn.focus();
        }
        renderListOnly();
      });
    }

    loadAndRenderTab(currentTab);
  }

  function openAdminEditIdentityModal(teacher, opts = {}) {
    if (!ADMIN_TOKEN || !teacher) return;
    const link = teacherPrivateUrl(teacher.token);
    const returnTo = opts.returnTo || "";
    openModal(`
      <div class="modal-head">
        <div>
          <h3 class="modal-title">🪪 تعديل هوية وبيانات ${teacher.gender === "female" ? "المعلمة" : "المعلم"}</h3>
          <div class="field-hint">${esc(teacher.name)} — صلاحية الإدارة الكاملة لتعديل جميع البيانات</div>
        </div>
        <button type="button" class="icon-close" data-close-modal aria-label="إغلاق">✕</button>
      </div>
      <form id="admin-edit-identity-form" class="modal-body" style="display:flex;flex-direction:column;gap:12px;">
        <div>
          <label class="field-label">الاسم الكامل للمعلم / المعلمة *</label>
          <input type="text" id="aid-name" class="text-input" value="${esc(teacher.name || "")}" required placeholder="الاسم الكامل كما يظهر في الكشوفات" />
        </div>
        <div class="form-grid-2">
          <div>
            <label class="field-label">القسم</label>
            <select id="aid-gender" class="select-input">
              <option value="male" ${teacher.gender === "male" ? "selected" : ""}>👨‍🏫 المعلمون</option>
              <option value="female" ${teacher.gender === "female" ? "selected" : ""}>👩‍🏫 المعلمات</option>
            </select>
          </div>
          <div>
            <label class="field-label">حالة الجاهزية للمحاسبة</label>
            <select id="aid-ready" class="select-input">
              <option value="false" ${!teacher.payoutReady ? "selected" : ""}>⏳ غير جاهز للمحاسبة</option>
              <option value="true" ${teacher.payoutReady ? "selected" : ""}>✅ جاهز للمحاسبة</option>
            </select>
          </div>
        </div>
        <div class="form-grid-2">
          <div>
            <label class="field-label">رقم الهاتف (واتساب)</label>
            <input type="tel" id="aid-phone" class="text-input" dir="ltr" value="${esc(teacher.phone || "")}" placeholder="مثال: 078xxxxxxx" />
          </div>
          <div>
            <label class="field-label">حساب كليك / المحفظة</label>
            <input type="text" id="aid-cliq" class="text-input" value="${esc(teacher.cliq || "")}" placeholder="رقم الهاتف أو الاسم المستعار" />
          </div>
        </div>
        <div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
            <label class="field-label" style="margin:0;">الرمز السري (PIN — ٤ إلى ٦ أرقام)</label>
            <button type="button" id="aid-clear-pin" style="background:#FFF1F0;color:#B42318;border:1px solid #F5C2C0;border-radius:8px;padding:3px 9px;font-size:11.5px;font-weight:700;font-family:inherit;cursor:pointer;">🔓 مسح الرمز</button>
          </div>
          <input type="text" id="aid-pin" class="text-input" dir="ltr" inputmode="numeric" maxlength="6" value="${esc(teacher.pin || "")}" placeholder="اتركه فارغاً لإلغاء الرمز (يختار المعلم رمزاً جديداً)" />
        </div>
        <div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
            <label class="field-label" style="margin:0;">ملاحظة عامة / خصم ثابت</label>
            <button type="button" id="aid-clear-note" style="background:#FFF1F0;color:#B42318;border:1px solid #F5C2C0;border-radius:8px;padding:3px 9px;font-size:11.5px;font-weight:700;font-family:inherit;cursor:pointer;${teacher.generalNote ? "" : "display:none;"}">✕ مسح الملاحظة</button>
          </div>
          <textarea id="aid-note" class="textarea-input" style="min-height:62px;" placeholder="مثال: خصم 20 دينار تبرع أو أي ملاحظة إدارية…">${esc(teacher.generalNote || "")}</textarea>
        </div>
        <div style="background:#F8FAFC;border:1px solid #E2E8F0;border-radius:12px;padding:10px 12px;display:flex;flex-direction:column;gap:8px;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
            <span style="font-size:12px;font-weight:800;color:#0F2B23;">🔗 الرابط الخاص للمعلم/ة</span>
            <button type="button" id="aid-copy-link" class="btn btn-outline btn-sm" style="padding:4px 10px;font-size:11.5px;">نسخ الرابط</button>
          </div>
          <div style="font-size:11px;color:#475569;word-break:break-all;direction:ltr;text-align:left;">${esc(link)}</div>
          <label style="display:flex;align-items:center;gap:7px;font-size:12px;color:#9A3412;font-weight:700;cursor:pointer;">
            <input type="checkbox" id="aid-regen-token" />
            <span>🔄 إصدار رابط خاص جديد (يُلغي الرابط القديم فوراً)</span>
          </label>
        </div>
        <div class="modal-foot" style="justify-content:space-between;">
          <button type="submit" id="aid-save-btn" class="btn btn-primary" style="flex:1;min-width:165px;">💾 حفظ كل التعديلات</button>
          <button type="button" id="aid-del-btn" class="btn btn-soft-red btn-sm">🗑️ حذف الكشف</button>
          <button type="button" id="aid-cancel-btn" class="btn btn-outline btn-sm">${returnTo === "fullsheet" ? "↩ رجوع" : "إلغاء"}</button>
        </div>
      </form>
    `);

    const pinIn = document.getElementById("aid-pin");
    const noteIn = document.getElementById("aid-note");
    const clrNoteBtn = document.getElementById("aid-clear-note");
    document.getElementById("aid-clear-pin")?.addEventListener("click", () => {
      if (pinIn) { pinIn.value = ""; pinIn.focus(); }
      toast("🔓 تم مسح الرمز — اضغط «حفظ كل التعديلات» لتأكيده");
    });
    clrNoteBtn?.addEventListener("click", () => {
      if (noteIn) { noteIn.value = ""; noteIn.focus(); }
      clrNoteBtn.style.display = "none";
    });
    noteIn?.addEventListener("input", () => {
      if (clrNoteBtn) clrNoteBtn.style.display = noteIn.value.trim() ? "" : "none";
    });
    document.getElementById("aid-copy-link")?.addEventListener("click", () => copyText(link, "✅ تم نسخ الرابط الخاص"));
    document.getElementById("aid-cancel-btn")?.addEventListener("click", () => {
      if (returnTo === "fullsheet") openFullSheetModal(teacher);
      else closeModal();
    });
    document.getElementById("aid-del-btn")?.addEventListener("click", async () => {
      if (!confirm(`هل تريد حذف كشف «${teacher.name}» بالكامل؟ (يُحفظ في سلة المحذوفات ٩٠ يوماً)`)) return;
      try {
        await apiFetch("/api/admin/teacher/delete", { method: "POST", body: { id: teacher.id } });
        closeModal();
        toast("✅ تم حذف الكشف ونقله لسلة المحذوفات");
        await refreshAdminData(true);
      } catch (err) {
        toast(err.message || "تعذّر الحذف", true);
      }
    });
    document.getElementById("admin-edit-identity-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = (document.getElementById("aid-name")?.value || "").trim();
      if (!name) { toast("يرجى كتابة اسم المعلم أو المعلمة", true); return; }
      const regen = !!document.getElementById("aid-regen-token")?.checked;
      if (regen && !confirm("هل أنت متأكد من إصدار رابط خاص جديد؟ الرابط القديم سيتوقف عن العمل.")) return;
      const saveBtn = document.getElementById("aid-save-btn");
      if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = "⏳ جارٍ الحفظ…"; }
      try {
        const res = await apiFetch("/api/admin/teacher/upsert", {
          method: "POST",
          body: {
            id: teacher.id,
            name,
            gender: document.getElementById("aid-gender")?.value || teacher.gender,
            phone: (document.getElementById("aid-phone")?.value || "").trim(),
            cliq: (document.getElementById("aid-cliq")?.value || "").trim(),
            pin: (document.getElementById("aid-pin")?.value || "").trim(),
            generalNote: (document.getElementById("aid-note")?.value || "").trim(),
            payoutReady: document.getElementById("aid-ready")?.value === "true",
            regenerateToken: regen,
          },
        });
        toast("✅ تم حفظ تعديلات هوية وبيانات المعلم بنجاح!");
        await refreshAdminData(true);
        const fresh = res?.teacher || state.adminTeachers.find(x => x.id === teacher.id);
        if (returnTo === "fullsheet" && fresh) {
          openFullSheetModal(fresh);
        } else {
          closeModal();
        }
      } catch (err) {
        toast(err.message || "تعذّر حفظ التعديلات", true);
        if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = "💾 حفظ كل التعديلات"; }
      }
    });
  }

  function openFullSheetModal(teacher, initialTab = "post") {
    const isDirFs = isDirectorTeacher(teacher);
    const isSpecFs = isSpecialPrepayTeacher(teacher);
    const isFem = teacher.gender === "female";
    const roleLabel = isDirFs ? "👑 المدير — نظام الدفع المسبق" : (isSpecFs ? "🌟 وضع خاص — أم المديرة · ٢ د.أ/حصة · دفع مسبق" : (isFem ? "المعلمة" : "المعلم"));
    const students = sortStudentsForView(teacher.students || []);
    const totalAll = students.reduce((s, x) => s + (x.total || 0), 0);
    const totalPaid = students.reduce((s, x) => s + (x.paid || 0), 0);
    const totalUnpaid = students.reduce((s, x) => s + (x.unpaid || 0), 0);
    const totalToday = students.reduce((s, x) => s + (Number(x.todayCount) || 0), 0);
    const wsFs = state.weekStart || (state.today ? getWeekStartSatForIso(state.today) : "");
    const tdFs = state.today || "9999-99-99";
    const totalWeek = students.reduce((acc, x) => {
      const logArr = Array.isArray(x.log) ? x.log : [];
      const w = wsFs ? logArr.filter(d => d >= wsFs && d <= tdFs).length : (Number(x.weekCount) || 0);
      return acc + Math.max(w, Number(x.todayCount) || 0);
    }, 0);

    // v164: Reset to compact default when opening a different teacher; preserve mode on same-teacher round-trip
    if (state.fsLastTeacherId !== teacher.id) {
      state.fsLastTeacherId = teacher.id;
      state.fsCompactMode = true;
      state.fsCompactFilter = "all";
    }

    const isAdminView = !!ADMIN_TOKEN;
    const effectiveCompact = isAdminView ? state.fsCompactMode : true;
    const latestSt = (Array.isArray(teacher.settlements) && teacher.settlements.length) ? teacher.settlements[0] : null;
    const isPaidCurMonth = getTeacherPayBucket(teacher) === "paid";
    const rawTab = (initialTab === "pre" || initialTab === "paid" || initialTab === "post") ? initialTab : (initialTab === true ? "paid" : "post");
    const activeTab = isAdminView ? rawTab : (latestSt && rawTab === "paid" ? "paid" : "post");
    const preStudents = (isAdminView && latestSt) ? buildPreSettlementStudents(teacher, latestSt) : [];
    const preTotalAll = preStudents.reduce((s, x) => s + (x.total || 0), 0);
    const preTotalPaid = preStudents.reduce((s, x) => s + (x.paid || 0), 0);
    const preTotalUnpaid = preStudents.reduce((s, x) => s + (x.unpaid || 0), 0);

    // v171: Spacious compact row builder — Admin clicks name to edit student immediately + clean last session date underneath
    const renderCompactRow = (s, idx, opts = {}) => {
      const isPreSnap = !!opts.isPre;
      const canEditName = isAdminView && !isPreSnap;
      const stopK = getStopKind(s);
      const isTrans = s.status === "transferred";
      const rowCls = stopK === "full" ? "row-stopped" : (stopK === "temp" ? "row-temp-stopped" : (isTrans ? "row-transferred" : (s.unpaid < 0 ? "row-prepaid" : "")));
      let inlineTag = "";
      if (stopK === "full") inlineTag = ` <span class="fs-c-tag red">🔴 متوقف</span>`;
      else if (stopK === "temp") inlineTag = ` <span class="fs-c-tag green">🟢 مؤقت</span>`;
      else if (isTrans) inlineTag = ` <span class="fs-c-tag amber">منقول</span>`;
      const uVal = Number(s.unpaid) || 0;
      const unpaidTd = uVal < 0
        ? `<td class="fs-c-num prepaid"><span class="fs-c-prepaid-pill">💚 مسبق ${Math.abs(uVal)}</span></td>`
        : (uVal > 0
          ? `<td class="fs-c-num unpaid-pos">${uVal}</td>`
          : `<td class="fs-c-num zero">0</td>`);

      // v171: Resolve latest recorded session date from s.log and s.lastSessionDate
      const logArr = Array.isArray(s?.log)
        ? s.log.filter(d => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d)).sort()
        : [];
      const fallbackD = (typeof s?.lastSessionDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s.lastSessionDate.trim()))
        ? s.lastSessionDate.trim()
        : "";
      // CLIENT_04: the latest session label must be the latest ACTUAL recorded
      // session. Prefer the session log (exactly like getStudentLastSessionInfo in
      // the teacher portal); fall back to the stored date only when no log exists.
      // The previous max(log, storedDate) could show the save/submission date
      // instead of the real last session (e.g. a backdated make-up session).
      const lastLogD = logArr.length ? logArr[logArr.length - 1] : "";
      const lastD = lastLogD || fallbackD;
      const isLastToday = !!(lastD && state.today && lastD === state.today);
      const lastDateText = lastD
        ? (isLastToday ? `🕒 آخر حصة: اليوم (${esc(lastD)})` : `🕒 آخر حصة: ${esc(formatArabicDayDate(lastD))}`)
        : "🕒 آخر حصة: غير مسجلة بالتاريخ";
      const lastDateCls = lastD ? (isLastToday ? "fs-c-last-date is-today" : "fs-c-last-date") : "fs-c-last-date empty";
      const lastDateHtml = isPreSnap
        ? `<div class="${lastDateCls}">${lastDateText}</div>`
        : `<button type="button" class="${lastDateCls}" data-fs-dates-stu="${esc(s.id)}" title="اضغط لعرض كل تواريخ حصص الطالب">${lastDateText}</button>`;

      const nameBtnHtml = canEditName
        ? `<button type="button" class="fs-c-stu-btn is-admin-edit" data-fs-edit-stu="${esc(s.id)}" title="اضغط لتعديل اسم وبيانات الطالب">${esc(s.name)} <span class="fs-c-edit-ico" aria-hidden="true">✏️</span></button>`
        : `<button type="button" class="fs-c-stu-btn" data-fs-dates-stu="${esc(s.id)}" title="اضغط لعرض تواريخ حصص الطالب">${esc(s.name)}</button>`;

      return `
        <tr class="${rowCls}">
          <td class="fs-c-name">
            <div class="fs-c-name-row">
              <span class="fs-c-idx">${idx + 1}.</span>
              ${nameBtnHtml}${isAdminView ? getCompactExceptionTagHtml(s, teacher) : ""}${inlineTag}
            </div>
            ${lastDateHtml}
          </td>
          <td class="fs-c-num bold">${Number(s.total) || 0}</td>
          <td class="fs-c-num muted">${Number(s.paid) || 0}</td>
          ${unpaidTd}
        </tr>
      `;
    };

    const preCompactRowsHtml = preStudents.map((s, idx) => renderCompactRow(s, idx, { isPre: true })).join("");

    const paidItemsHtml = latestSt ? (latestSt.items || []).map((it, idx) => `
      <tr>
        <td class="fs-c-name"><span class="fs-c-idx">${idx + 1}.</span> <strong>${esc(it.name || "")}</strong>${it.note ? `<div class="fs-sub-line" style="font-size:10.5px;">${esc(it.note)}</div>` : ""}</td>
        <td class="fs-c-num bold">${it.sessions || 0}</td>
        <td class="fs-c-num muted">${it.rate || 1.5}</td>
        <td class="fs-c-num" style="color:#065F46;font-weight:900;">${(it.jod ?? it.amount ?? Math.round((it.sessions || 0) * (it.rate || 1.5) * 100) / 100)} د</td>
      </tr>
    `).join("") : "";

    // Detailed / Edit & Manage rows (full v163 feature set intact)
    const buildDetailedRowsHtml = (list) => list.map((s, idx) => {
      const stLabel = s.status === "transferred" ? "منقول" : (s.subscriptionStatus || "نشط");
      const stopK = getStopKind(s);
      const subParts = [];
      if (stopK === "full") subParts.push(`<span class="mini-chip red">🔴 متوقف</span>`);
      else if (stopK === "temp") subParts.push(`<span class="mini-chip green">🟢 متوقف مؤقتاً</span>`);
      subParts.push(`<span class="mini-chip">⏱️ ${esc(s.schedule || "غير محدد")}</span>`);
      const stChip = sessionTypeChip(s.sessionType, s, teacher);
      if (stChip) subParts.push(stChip);
      const jCnt = s.hifz && Array.isArray(s.hifz.completedJuz) ? s.hifz.completedJuz.length : 0;
      if (jCnt > 0) subParts.push(`<span class="mini-chip gold">📖 ${jCnt} ${jCnt === 1 ? "جزء" : (jCnt === 2 ? "جزآن" : (jCnt <= 10 ? "أجزاء" : "جزءاً"))}</span>`);
      surahProgressChipsText(s.hifz).slice(0, 2).forEach(txt => subParts.push(`<span class="mini-chip green">${esc(txt)}</span>`));
      if (s.hifz && s.hifz.currentSpot) subParts.push(`<span class="mini-chip">📍 ${esc(s.hifz.currentSpot.slice(0, 26))}</span>`);
      if (s.todayCount > 0) subParts.push(`<span class="mini-chip green">اليوم +${s.todayCount}</span>`);
      if (ADMIN_TOKEN && Array.isArray(s.alerts) && s.alerts.length) {
        for (const al of s.alerts) {
          const alCls = al.kind === "extra" ? "red" : (al.kind === "inactive" ? "purple" : "amber");
          subParts.push(`<span class="mini-chip ${alCls}">${esc(al.label)}</span>`);
        }
      }
      if (stLabel && stLabel !== "نشط" && !(stopK === "full" && stLabel === "متوقف") && !(stopK === "temp" && (stLabel === "متوقف مؤقتاً" || stLabel === "مجمّد"))) {
        subParts.push(`<span class="mini-chip ${subBadgeClass(stLabel)}">${esc(stLabel)}</span>`);
      }
      const rowCls = stopK === "full" ? "row-stopped" : (stopK === "temp" ? "row-temp-stopped" : (s.status === "transferred" ? "row-transferred" : ""));
      return `
        <tr class="${rowCls}">
          <td class="fs-name">
            <div class="fs-name-main"><span class="fs-idx">${idx + 1}.</span> <button type="button" class="student-name-btn" ${isAdminView ? `data-fs-edit-stu="${esc(s.id)}" title="اضغط لتعديل اسم وبيانات الطالب"` : `data-fs-dates-stu="${esc(s.id)}" title="عرض وإرسال جدول حصص الطالب على واتساب"`} style="font-size:inherit;">${esc(s.name)}</button>${isAdminView ? getCompactExceptionTagHtml(s, teacher) : ""} ${renderAllDatesBtnHtml(s, "data-fs-dates-stu")}${((isDirFs || isSpecFs) && ADMIN_TOKEN) ? ` <button type="button" class="fs-prepay-btn" data-fs-prepay-stu="${esc(s.id)}" title="تسجيل دفعة طالب">💳 +دفعة</button>` : ""}${ADMIN_TOKEN ? ` <button type="button" class="fs-edit-btn" data-fs-scard-stu="${esc(s.id)}" title="بطاقة الحصة اليومية للأهل" style="background:#D1FAE5;border-color:#059669;color:#065F46;font-weight:800;">📖${(Array.isArray(s.sessionCards) && s.sessionCards.length) ? ` ${s.sessionCards.length}` : ""}</button> <button type="button" class="fs-edit-btn" data-fs-hifz-stu="${esc(s.id)}" title="الإنجاز ومميزات الطالب" style="background:#ECFDF5;border-color:#0D4A3A;color:#0D4A3A;font-weight:800;">🏆</button> <button type="button" class="fs-edit-btn" data-fs-certs-stu="${esc(s.id)}" title="شهادات الطالب" style="background:#FFFBEB;border-color:#D4AF37;color:#92400E;font-weight:800;">🏅${(Array.isArray(s.certificates) && s.certificates.length) ? ` ${s.certificates.length}` : ""}</button> <button type="button" class="fs-edit-btn" data-fs-edit-stu="${esc(s.id)}" title="تعديل بيانات الطالب">✏️</button> <button type="button" class="fs-edit-btn" data-fs-transfer-stu="${esc(s.id)}" title="نقل الطالب لمعلم/ة آخر" style="background:#EFF6FF;border-color:#93C5FD;color:#1D4ED8;">🔄</button> <button type="button" class="fs-edit-btn" data-fs-del-stu="${esc(s.id)}" title="${s.unpaid === 0 ? "حذف الطالب (حسابه متصفّر)" : "حذف الطالب"}" style="background:#FEF2F2;border-color:#FECACA;color:#B91C1C;">🗑️</button>` : ""}</div>
            <div class="fs-sub">${subParts.join(" ")}</div>
            ${renderLastSessionBadgeHtml(s)}
            ${s.note ? `<div class="fs-note">${esc(s.note)}</div>` : ""}
          </td>
          <td class="fs-num bold">${s.total}</td>
          <td class="fs-num">${s.paid}</td>
          <td class="fs-num bold ${s.unpaid < 0 ? "prepaid-cell" : "unpaid-cell"}">${(isSpecFs && s.unpaid < 0) ? `<span class="sp-prepaid-cell-lbl">💚 رصيد مسبق ${Math.abs(s.unpaid)}</span>` : fmtSignedHtml(s.unpaid)}</td>
        </tr>
      `;
    }).join("");

    // Quick filter counts for compact sheet
    const cntUnpaid = students.filter(s => (Number(s.unpaid) || 0) > 0).length;
    const cntPrepaid = students.filter(s => (Number(s.unpaid) || 0) < 0).length;
    const cntStopped = students.filter(s => getStopKind(s) === "full").length;
    const cntTemp = students.filter(s => getStopKind(s) === "temp").length;

    const filterStudentsForCompact = (flt) => {
      if (flt === "unpaid") return students.filter(s => (Number(s.unpaid) || 0) > 0);
      if (flt === "prepaid") return students.filter(s => (Number(s.unpaid) || 0) < 0);
      if (flt === "stopped") return students.filter(s => getStopKind(s) === "full");
      if (flt === "temp") return students.filter(s => getStopKind(s) === "temp");
      return students;
    };

    const buildPostTableHtml = (compactMode, flt) => {
      const activeFlt = compactMode ? (flt || "all") : "all";
      const list = filterStudentsForCompact(activeFlt);
      const fAll = list.reduce((s, x) => s + (Number(x.total) || 0), 0);
      const fPaid = list.reduce((s, x) => s + (Number(x.paid) || 0), 0);
      const fUnpaid = list.reduce((s, x) => s + (Number(x.unpaid) || 0), 0);
      const fUnpaidLbl = fUnpaid < 0 ? `<span class="fs-c-prepaid-pill">💚 مسبق ${Math.abs(fUnpaid)}</span>` : String(fUnpaid);
      const totalLabel = activeFlt !== "all" ? `المجموع (${list.length} من ${students.length})` : `المجموع (${list.length} طالب)`;

      if (compactMode) {
        const cRows = list.map((s, idx) => renderCompactRow(s, idx)).join("");
        return `
          <div class="fs-mobile-wrap fs-compact-wrap">
            <table class="fs-mobile-table fs-compact-table">
              <thead>
                <tr>
                  <th class="fs-th-name">الطالب</th>
                  <th class="fs-th-num">الكلي</th>
                  <th class="fs-th-num">محاسب</th>
                  <th class="fs-th-num">غير محاسب</th>
                </tr>
              </thead>
              <tbody>
                ${cRows || `<tr><td colspan="4" style="text-align:center;padding:16px;color:#64748B;font-size:12.5px;">لا يوجد طلاب مطابقون لهذا التصنيف</td></tr>`}
              </tbody>
              <tfoot>
                <tr>
                  <td><strong>${totalLabel}</strong></td>
                  <td class="fs-c-num"><strong>${fAll}</strong></td>
                  <td class="fs-c-num"><strong>${fPaid}</strong></td>
                  <td class="fs-c-num"><strong>${fUnpaidLbl}</strong></td>
                </tr>
              </tfoot>
            </table>
          </div>
        `;
      }
      return `
        <div class="fs-mobile-wrap">
          <table class="fs-mobile-table">
            <thead>
              <tr>
                <th class="fs-th-name">الطالب</th>
                <th class="fs-th-num">الكلي</th>
                <th class="fs-th-num">محاسب</th>
                <th class="fs-th-num">غير محاسب</th>
              </tr>
            </thead>
            <tbody>
              ${buildDetailedRowsHtml(students) || `<tr><td colspan="4" style="text-align:center;padding:18px;color:#667;">لا يوجد طلاب مضافون بعد</td></tr>`}
            </tbody>
            <tfoot>
              <tr>
                <td><strong>المجموع (${students.length} طالب)</strong></td>
                <td class="fs-num"><strong>${totalAll}</strong></td>
                <td class="fs-num"><strong>${totalPaid}</strong></td>
                <td class="fs-num"><strong>${totalUnpaid < 0 ? fmtSignedHtml(totalUnpaid) : totalUnpaid}</strong></td>
              </tr>
            </tfoot>
          </table>
        </div>
      `;
    };

    const buildFilterStripHtml = (compactMode, flt) => {
      if (!compactMode || !students.length) return "";
      const pills = [
        { k: "all", lbl: `الكل (${students.length})` },
      ];
      if (cntUnpaid > 0) pills.push({ k: "unpaid", lbl: `غير محاسب (${cntUnpaid})` });
      if (cntPrepaid > 0) pills.push({ k: "prepaid", lbl: `💚 مسبق (${cntPrepaid})` });
      if (cntStopped > 0) pills.push({ k: "stopped", lbl: `🔴 متوقف (${cntStopped})` });
      if (cntTemp > 0) pills.push({ k: "temp", lbl: `🟢 مؤقت (${cntTemp})` });
      if (pills.length <= 1) return "";
      return `
        <div class="fs-filter-strip" id="fs-filter-strip" role="tablist" aria-label="تصفية سريعة للطلاب">
          ${pills.map(p => `<button type="button" class="fs-flt-pill ${flt === p.k ? "active" : ""}" data-fs-flt="${p.k}">${p.lbl}</button>`).join("")}
        </div>
      `;
    };

    const postTabTitle = latestSt ? "📊 بعد التفريغ" : "📊 الكشف الحالي";
    const postTabSub = `${students.length} طالب · ${totalUnpaid < 0 ? `💚 مسبق ${Math.abs(totalUnpaid)}` : `${totalUnpaid} متبقي`}`;
    const paidTabSub = latestSt ? `${latestSt.settledSessions || latestSt.totalMoved || 0} حصة · ${latestSt.totalJod || 0} د` : "لم يُحاسَب بعد";
    const preTabSub = latestSt ? `${preStudents.length} طالب · ${preTotalUnpaid} حصة` : "بعد أول محاسبة";
    const preUnpaidFoot = preTotalUnpaid < 0 ? `<span class="fs-c-prepaid-pill">💚 مسبق ${Math.abs(preTotalUnpaid)}</span>` : String(preTotalUnpaid);

    openModal(`
      <div class="modal-head fs-modal-head" style="${(isDirFs || isSpecFs) ? "background:linear-gradient(135deg,#0A3A2C 0%,#125A45 100%);border-bottom:3px solid #D4AF37;" : ""}">
        <div>
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <h3 class="modal-title" style="${(isDirFs || isSpecFs) ? "color:#FFFFFF;" : ""}">${isDirFs ? `👑 جدول المدير الخاص — ${esc(teacher.name)}` : (isSpecFs ? `🌟 كشف خاص — ${esc(teacher.name)}` : (isAdminView ? `📋 كشوفات ${esc(teacher.name)}` : (latestSt ? `📊 كشوفات ${esc(teacher.name)}` : `📊 كشف ${esc(teacher.name)}`)))}</h3>
            ${renderKpiPillHtml(teacher.kpi, { clickable: true, teacherId: teacher.id, onDark: isDirFs || isSpecFs, isTeacherSelf: !ADMIN_TOKEN })}
          </div>
          <div class="field-hint" style="${(isDirFs || isSpecFs) ? "color:#FEF3C7;" : ""}">${isDirFs ? `نظام الدفع المسبق · بدون محاسبة شهرية · اليوم: ${totalToday} حصة` : (isSpecFs ? `🌟 وضع خاص — أم المديرة · ٢ د.أ/حصة · دفع مسبق · اليوم: ${totalToday} حصة` : `${roleLabel}${teacher.phone ? ` · 📱 ${esc(teacher.phone)}` : ""}${teacher.cliq ? ` · 💳 ${esc(teacher.cliq)}` : ""} · اليوم: ${totalToday}`)}</div>
        </div>
        <button type="button" class="icon-close" data-close-modal aria-label="إغلاق">✕</button>
      </div>
      <div class="modal-body fs-modal-body" style="padding:10px 10px 12px;">
        <div class="fs-period-strip" aria-label="عرض طلاب حصص اليوم والأسبوع">
          <button type="button" class="fs-period-pill ${totalToday > 0 ? "has-val" : ""}" id="btn-fs-today-students">📅 حصص اليوم <strong>(${totalToday})</strong> ◂</button>
          <button type="button" class="fs-period-pill ${totalWeek > 0 ? "has-val" : ""}" id="btn-fs-week-students">📆 حصص الأسبوع <strong>(${totalWeek})</strong> ◂</button>
        </div>

        ${isDirFs ? `
          <div class="dir-summary-strip">
            <div class="dss-item"><span>العدد الكلي</span><strong>${totalAll}</strong></div>
            <div class="dss-item"><span>المحاسب عليه</span><strong>${totalPaid}</strong></div>
            <div class="dss-item is-pre"><span>${totalUnpaid < 0 ? "💚 دفع مسبق" : "غير المحاسب عليه"}</span><strong>${fmtSignedHtml(totalUnpaid)}</strong></div>
          </div>
          <div id="ds-pane-post" class="ds-pane">
        ` : (isAdminView || latestSt) ? `
          <div class="${isAdminView ? "triple-sheet-tabs" : "dual-sheet-tabs"}" id="dual-sheet-tabs" role="tablist" aria-label="${isAdminView ? "كشوفات المعلم الثلاثة" : "كشف المحاسبة والكشف بعد التفريغ"}">
            <button type="button" class="ds-tab ${activeTab === "post" ? "active" : ""}" data-ds-tab="post">${postTabTitle}<br><span class="ds-tab-sub">(${postTabSub})</span></button>
            <button type="button" class="ds-tab ${activeTab === "paid" ? "active" : ""}" data-ds-tab="paid">📄 كشف المحاسبة<br><span class="ds-tab-sub">(${paidTabSub})</span></button>
            ${isAdminView ? `<button type="button" class="ds-tab ${activeTab === "pre" ? "active" : ""}" data-ds-tab="pre">📋 قبل المحاسبة<br><span class="ds-tab-sub">(${preTabSub})</span></button>` : ""}
          </div>

          <div id="ds-pane-paid" class="ds-pane" style="display:${activeTab === "paid" ? "block" : "none"};">
            ${latestSt ? `
              <div class="ds-paid-summary">
                <div><strong>✅ كشف المحاسبة المصروف بتاريخ ${esc(latestSt.date || "")}</strong></div>
                <div style="font-size:12.5px;color:#047857;margin-top:3px;">
                  ${latestSt.settledSessions || 0} حصة${latestSt.deductionJod > 0 ? ` · الإجمالي ${latestSt.grossJod} د − خصم ${latestSt.deductionJod} د` : ""} · الصافي: <strong>${latestSt.totalJod || 0} دينار</strong>
                </div>
                ${latestSt.deductionNote ? `<div style="font-size:11.5px;color:#991B1B;margin-top:2px;">➖ ${esc(latestSt.deductionNote)}</div>` : ""}
                <div style="margin-top:8px;">
                  <div style="display:flex;gap:5px;"><button type="button" id="ds-btn-send-paid-pdf" class="btn btn-gold btn-sm" style="flex:1.2;">📤 مشاركة (صورة / PDF)</button><button type="button" id="ds-btn-wa-paid-txt" class="btn btn-soft-green btn-sm" style="flex:1;font-weight:800;">💬 نص مباشر</button><button type="button" id="ds-btn-dl-paid-pdf" class="btn btn-outline btn-sm" style="white-space:nowrap;">📥 حفظ</button></div>
                </div>
              </div>
              <div class="fs-mobile-wrap fs-compact-wrap" style="margin-top:8px;">
                <table class="fs-mobile-table fs-compact-table">
                  <thead>
                    <tr>
                      <th class="fs-th-name">الطالب (المُحاسب عنه)</th>
                      <th class="fs-th-num">الحصص</th>
                      <th class="fs-th-num">السعر</th>
                      <th class="fs-th-num">المبلغ</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${paidItemsHtml || `<tr><td colspan="4" style="text-align:center;padding:14px;color:#667;">لا توجد تفاصيل مسجّلة</td></tr>`}
                  </tbody>
                  <tfoot>
                    ${latestSt.deductionJod > 0 ? `
                      <tr class="ds-paid-ded-row" style="background:#FEF2F2;color:#991B1B;font-weight:800;">
                        <td colspan="3" style="padding:7px 9px;text-align:right;font-size:12px;">➖ ${esc(latestSt.deductionNote || "خصم / سلفة خارجية")}</td>
                        <td style="padding:7px 4px;text-align:center;font-size:12px;">−${latestSt.deductionJod} د</td>
                      </tr>
                    ` : ""}
                    <tr class="ds-paid-total-row" style="background:#0D4A3A;color:#FFFFFF;font-weight:900;">
                      <td style="padding:8px 9px;text-align:right;font-size:12.5px;color:#FFFFFF;">المجموع الصافي</td>
                      <td style="padding:8px 4px;text-align:center;font-size:12.5px;color:#FFFFFF;">${latestSt.settledSessions || 0}</td>
                      <td style="padding:8px 4px;text-align:center;font-size:11.5px;color:#CBD5E1;">—</td>
                      <td style="padding:8px 4px;text-align:center;font-size:13px;color:#FDE68A;">${latestSt.totalJod || 0} د</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
              <div style="margin-top:8px;padding:8px 10px;border-radius:10px;background:#FFFBEB;border:1px solid #FDE68A;color:#92400E;font-size:12px;font-weight:800;text-align:center;">
                💳 تم التحويل بتاريخ ${esc(latestSt.date || "")}${teacher.cliq ? ` على: ${esc(teacher.cliq)}` : ""}
              </div>
            ` : `
              <div class="ds-empty-card">
                <div class="ds-empty-icon">📄</div>
                <div class="ds-empty-title">لا يوجد كشف محاسبة مسجّل بعد</div>
                <p class="ds-empty-text">لم تُسجَّل محاسبة ${isFem ? "لهذه المعلمة" : "لهذا المعلم"} على المنصة بعد — سيظهر كشف المحاسبة هنا تلقائياً عند أول عملية محاسبة ✅</p>
                <div class="ds-empty-actions">
                  ${(isAdminView && !isSpecFs) ? `<button type="button" class="btn btn-gold btn-sm" id="ds-empty-goto-settle">💸 تسجيل المحاسبة</button>` : ""}
                  <button type="button" class="btn btn-outline btn-sm ds-empty-goto-post">📊 العودة للكشف الحالي</button>
                </div>
              </div>
            `}
          </div>

          ${isAdminView ? `
          <div id="ds-pane-pre" class="ds-pane" style="display:${activeTab === "pre" ? "block" : "none"};">
            ${latestSt ? `
              <div class="fs-strip-bar is-amber">
                <span>📋 قبل المحاسبة (${esc(latestSt.date || "")}) · الكلي: <strong>${preTotalAll}</strong> · محاسب: <strong>${preTotalPaid}</strong> · غير محاسب: <strong>${preTotalUnpaid}</strong></span>
                <div style="display:flex;gap:5px;flex-wrap:wrap;"><button type="button" id="ds-btn-pre-pdf" class="btn btn-gold btn-sm" style="padding:4px 9px;font-size:11px;">📥 PDF</button><button type="button" id="ds-btn-pre-wa" class="btn btn-soft-green btn-sm" style="padding:4px 9px;font-size:11px;font-weight:800;">💬 واتساب</button></div>
              </div>
              <div class="fs-mobile-wrap fs-compact-wrap">
                <table class="fs-mobile-table fs-compact-table">
                  <thead>
                    <tr>
                      <th class="fs-th-name">الطالب (قبل التفريغ)</th>
                      <th class="fs-th-num">الكلي</th>
                      <th class="fs-th-num">محاسب</th>
                      <th class="fs-th-num">غير محاسب</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${preCompactRowsHtml || `<tr><td colspan="4" style="text-align:center;padding:18px;color:#667;">لا توجد بيانات قبل المحاسبة</td></tr>`}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td><strong>المجموع (${preStudents.length} طالب)</strong></td>
                      <td class="fs-c-num"><strong>${preTotalAll}</strong></td>
                      <td class="fs-c-num"><strong>${preTotalPaid}</strong></td>
                      <td class="fs-c-num"><strong>${preUnpaidFoot}</strong></td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            ` : `
              <div class="ds-empty-card">
                <div class="ds-empty-icon">📋</div>
                <div class="ds-empty-title">كشف ما قبل المحاسبة غير متوفر بعد</div>
                <p class="ds-empty-text">سيظهر كشف ما قبل المحاسبة هنا تلقائياً عند أول عملية محاسبة لحفظ صورة أرصدة الطلاب قبل التفريغ ✅</p>
                <div class="ds-empty-actions">
                  <button type="button" class="btn btn-outline btn-sm ds-empty-goto-post">📊 العودة للكشف الحالي</button>
                </div>
              </div>
            `}
          </div>
          ` : ""}

          <div id="ds-pane-post" class="ds-pane" style="display:${activeTab === "post" ? "block" : "none"};">
        ` : `
          <div id="ds-pane-post" class="ds-pane">
        `}

          <div class="fs-strip-bar">
            <span>${latestSt ? "📊 بعد التفريغ" : "📊 الكشف الحالي"} · الكلي: <strong>${totalAll}</strong> · محاسب: <strong>${totalPaid}</strong> · ${totalUnpaid < 0 ? `<strong style="color:#065F46;">💚 مسبق ${Math.abs(totalUnpaid)}</strong>` : `غير محاسب: <strong>${totalUnpaid}</strong>`}</span>
            <div style="display:flex;gap:5px;flex-wrap:wrap;">
              <button type="button" id="ds-btn-post-pdf" class="btn btn-primary btn-sm" style="padding:4px 9px;font-size:11px;">📥 PDF</button>
              <button type="button" id="ds-btn-post-wa" class="btn btn-soft-green btn-sm" style="padding:4px 9px;font-size:11px;font-weight:800;">💬 واتساب</button>
            </div>
          </div>

          ${isAdminView ? `
          <div class="fs-mode-switch" role="tablist" aria-label="طريقة عرض قائمة الطلاب">
            <button type="button" class="fs-mode-btn ${effectiveCompact ? "active" : ""}" id="btn-fs-mode-compact">📋 عرض الكل (مضغوط)</button>
            <button type="button" class="fs-mode-btn ${!effectiveCompact ? "active" : ""}" id="btn-fs-mode-manage">⚙️ تعديل وإدارة الطلاب</button>
          </div>
          ` : ""}

          <div id="fs-filter-slot">${buildFilterStripHtml(effectiveCompact, state.fsCompactFilter)}</div>

          <div id="fs-post-table-slot">
            ${buildPostTableHtml(effectiveCompact, state.fsCompactFilter)}
          </div>

          ${teacher.generalNote ? (teacher.generalNoteResolved && teacher.generalNoteResolved.text === teacher.generalNote.trim() ? `<div class="panel-card" style="margin-top:10px;padding:10px;font-size:13px;background:#F1F5F9;border-color:#CBD5E1;color:#64748B;"><strong style="color:#475569;">✅ تم خصم وتسوية الملاحظة (${esc(teacher.generalNoteResolved.date || "")}):</strong> <span style="text-decoration:line-through;">${esc(teacher.generalNote)}</span></div>` : `<div class="panel-card" style="margin-top:10px;padding:10px;font-size:13px;"><strong>📝 ملاحظة عامة:</strong> ${esc(teacher.generalNote)}</div>`) : ""}
        </div>
      </div>
      <div class="modal-foot fs-modal-foot" style="flex-wrap:wrap;gap:6px;">
        ${ADMIN_TOKEN ? (isDirFs ? `
          <button type="button" class="btn btn-primary btn-sm" id="btn-fullsheet-pdf" style="flex:1;min-width:140px;">📄 تصدير PDF</button>
          <button type="button" class="btn btn-outline btn-sm" id="btn-fs-reset-pin">${teacher.pin ? `🔒 الرمز: ${esc(teacher.pin)}` : "🔓 بلا رمز"}</button>
          <button type="button" class="btn btn-outline btn-sm" data-close-modal>إغلاق</button>
        ` : isSpecFs ? `
          <button type="button" class="btn btn-special-prepay btn-sm" id="btn-fs-special-settle" style="flex:1;min-width:200px;">🌟 إرسال دفعة مسبقة (٢ د/حصة)</button>
          <button type="button" class="btn btn-outline btn-sm" id="btn-fs-payroll-hist">📋 سجل الدفعات</button>
          <button type="button" class="btn btn-primary btn-sm" id="btn-fullsheet-pdf">📄 PDF</button>
          <button type="button" class="btn btn-outline btn-sm" id="btn-fs-edit-identity" style="border-color:#C9A44C;color:#7C5808;background:#FFFDF6;font-weight:800;">🪪 الهوية</button>
          <button type="button" class="btn btn-outline btn-sm" id="btn-fs-reset-pin">${teacher.pin ? `🔒 ${esc(teacher.pin)}` : "🔓 بلا رمز"}</button>
          <button type="button" class="btn btn-outline btn-sm" data-close-modal>إغلاق</button>
        ` : `
          ${isPaidCurMonth ? `<span class="badge-paid-month" style="flex:1;min-width:170px;text-align:center;padding:7px 10px;border-radius:10px;background:#ECFDF5;color:#065F46;font-weight:900;font-size:12.5px;border:1px solid #A7F3D0;">✅ تمت المحاسبة لهذا الشهر</span>` : `<button type="button" class="btn btn-gold btn-sm" id="btn-fs-mark-paid" style="flex:1;min-width:185px;">📄 كشف المستحقات و تمت المحاسبة</button>`}
          <button type="button" class="btn btn-outline btn-sm" id="btn-fs-edit-identity" style="border-color:#C9A44C;color:#7C5808;background:#FFFDF6;font-weight:800;">🪪 الهوية</button>
          <button type="button" class="btn btn-outline btn-sm" id="btn-fs-payroll-hist">📋 السجل</button>
          <button type="button" class="btn btn-outline btn-sm" id="btn-fs-reset-pin">${teacher.pin ? `🔒 ${esc(teacher.pin)}` : "🔓 بلا رمز"}</button>
          <button type="button" class="btn btn-outline btn-sm" data-close-modal>إغلاق</button>
        `) : `
          <button type="button" class="btn btn-primary btn-sm" id="btn-fullsheet-pdf">📄 تحميل / مشاركة PDF</button>
          <button type="button" class="btn btn-soft-green btn-sm" id="btn-fullsheet-sharelink">🔗 إرسال رابط الكشف واتساب</button>
          <button type="button" class="btn btn-outline btn-sm" data-close-modal>إغلاق</button>
        `}
      </div>
    `);

    // CLIENT_04 — live registration synchronisation: remember which teacher
    // statement is open (and on which tab) so the admin's live change stream can
    // silently refresh it when the teacher registers a new session.
    state.fsOpenTeacherId = isAdminView ? teacher.id : null;
    state.fsOpenTab = activeTab;

    const bindStudentRowHandlers = (rootEl) => {
      if (!rootEl) return;
      rootEl.querySelectorAll("[data-fs-dates-stu]").forEach(btn => {
        btn.addEventListener("click", () => {
          openStudentDatesModal(btn.dataset.fsDatesStu, teacher, true);
        });
      });
      rootEl.querySelectorAll("[data-fs-scard-stu]").forEach(btn => {
        btn.addEventListener("click", () => {
          const stu = (teacher.students || []).find(x => x.id === btn.dataset.fsScardStu);
          if (stu) openSessionCardModal(stu, true, teacher.id);
        });
      });
      rootEl.querySelectorAll("[data-fs-hifz-stu]").forEach(btn => {
        btn.addEventListener("click", () => {
          const stu = (teacher.students || []).find(x => x.id === btn.dataset.fsHifzStu);
          if (stu) openStudentHifzModal(stu, true, teacher.id, "hifz");
        });
      });
      rootEl.querySelectorAll("[data-fs-certs-stu]").forEach(btn => {
        btn.addEventListener("click", () => {
          const stu = (teacher.students || []).find(x => x.id === btn.dataset.fsCertsStu);
          if (stu) openStudentHifzModal(stu, true, teacher.id, "certs");
        });
      });
      rootEl.querySelectorAll("[data-fs-transfer-stu]").forEach(btn => {
        btn.addEventListener("click", () => {
          const stu = (teacher.students || []).find(x => x.id === btn.dataset.fsTransferStu);
          if (stu) openTransferStudentModal(teacher, stu);
        });
      });
      rootEl.querySelectorAll("[data-fs-del-stu]").forEach(btn => {
        btn.addEventListener("click", () => {
          const stu = (teacher.students || []).find(x => x.id === btn.dataset.fsDelStu);
          if (stu) confirmAdminDeleteStudent(teacher, stu, (freshT) => { if (freshT) openFullSheetModal(freshT); });
        });
      });
      rootEl.querySelectorAll("[data-fs-prepay-stu]").forEach(btn => {
        btn.addEventListener("click", () => {
          const stu = (teacher.students || []).find(x => x.id === btn.dataset.fsPrepayStu);
          if (stu) openDirectorPrepayModal(stu, { adminTeacherId: teacher.id, reopenFullSheet: true });
        });
      });
      rootEl.querySelectorAll("[data-fs-edit-stu]").forEach(btn => {
        btn.addEventListener("click", () => {
          const sid = btn.dataset.fsEditStu;
          const stu = (teacher.students || []).find(x => x.id === sid);
          if (!stu) return;
          openModal(`
            <div class="modal-head">
              <div>
                <h3 class="modal-title">✏️ تعديل طالب — ${esc(stu.name)}</h3>
                <div class="field-hint">${esc(teacher.name)}</div>
              </div>
              <button type="button" class="icon-close" data-close-modal aria-label="إغلاق">✕</button>
            </div>
            <form id="admin-fs-edit-form" class="modal-body">
              <div class="field">
                <label class="field-label" for="afs-name">اسم الطالب</label>
                <input id="afs-name" type="text" class="text-input" value="${esc(stu.name)}" required />
              </div>
              <div class="field">
                <label class="field-label" for="afs-sched">نظام الحصص (الجدول)</label>
                <input id="afs-sched" type="text" class="text-input" value="${esc(stu.schedule || "")}" placeholder="مثال: مرتين أسبوعياً" />
              </div>
              <div class="field">
                <label class="field-label" for="afs-stype">⏱️ نوع الحصة وسعرها</label>
                <select id="afs-stype" class="select-input">
                  ${(() => {
                    const curTp = stu.sessionType || "قرآن ٣٠ دقيقة";
                    const tpList = allSessionTypeOptions(curTp);
                    return tpList.map(tp => `<option value="${esc(tp)}" ${curTp === tp ? "selected" : ""}>${esc(sessionTypeOptionLabel(tp))}</option>`).join("");
                  })()}
                </select>
              </div>
              <div class="field">
                <label class="field-label" for="afs-sub">حالة الاشتراك</label>
                <select id="afs-sub" class="select-input">
                  ${(() => {
                    const curSub = stu.subscriptionStatus || "نشط";
                    const subList = SUB_STATUSES.includes(curSub) ? SUB_STATUSES : [curSub, ...SUB_STATUSES];
                    return subList.map(st => `<option value="${esc(st)}" ${curSub === st ? "selected" : ""}>${esc(st)}</option>`).join("");
                  })()}
                </select>
              </div>
              <div class="grid-3">
                <div class="field">
                  <label class="field-label" for="afs-total">العدد الكلي</label>
                  <input id="afs-total" type="number" min="0" class="text-input" value="${stu.total}" required />
                </div>
                <div class="field">
                  <label class="field-label" for="afs-paid">المحاسب عليه</label>
                  <input id="afs-paid" type="number" min="0" class="text-input" value="${stu.paid}" required />
                </div>
                <div class="field">
                  <label class="field-label" for="afs-unpaid">غير المحاسب</label>
                  <input id="afs-unpaid" type="number" class="text-input" value="${stu.unpaid}" required />
                </div>
              </div>
              <div class="field">
                <label class="field-label" for="afs-note">ملاحظة</label>
                <input id="afs-note" type="text" class="text-input" value="${esc(stu.note || "")}" />
              </div>
              <div class="modal-foot">
                <button type="button" class="btn btn-outline" id="afs-back">← رجوع للكشف</button>
                <button type="submit" class="btn btn-primary" id="afs-save">💾 حفظ التعديل</button>
              </div>
            </form>
          `);
          setTimeout(() => {
            const nameEl = document.getElementById("afs-name");
            if (nameEl) {
              nameEl.focus();
              try { const len = nameEl.value.length; nameEl.setSelectionRange(len, len); } catch {}
            }
          }, 50);
          const tEl = document.getElementById("afs-total");
          const pEl = document.getElementById("afs-paid");
          const uEl = document.getElementById("afs-unpaid");
          pEl.addEventListener("input", () => { uEl.value = (parseInt(tEl.value, 10) || 0) - (parseInt(pEl.value, 10) || 0); });
          tEl.addEventListener("input", () => { uEl.value = (parseInt(tEl.value, 10) || 0) - (parseInt(pEl.value, 10) || 0); });
          document.getElementById("afs-back")?.addEventListener("click", () => openFullSheetModal(teacher));
          document.getElementById("admin-fs-edit-form")?.addEventListener("submit", async (e) => {
            e.preventDefault();
            const btnSave = document.getElementById("afs-save");
            btnSave.disabled = true; btnSave.textContent = "جاري الحفظ…";
            const nameVal = document.getElementById("afs-name").value.trim();
            if (!nameVal) {
              btnSave.disabled = false; btnSave.textContent = "💾 حفظ التعديل";
              toast("يرجى كتابة اسم الطالب قبل الحفظ", true);
              return;
            }
            const schedVal = document.getElementById("afs-sched").value.trim() || stu.schedule || "حصتان/أسبوع";
            const stypeVal = document.getElementById("afs-stype").value;
            const subVal = document.getElementById("afs-sub").value;
            const paidVal = parseInt(pEl.value, 10) || 0;
            const unpaidVal = parseInt(uEl.value, 10) || 0;
            const noteVal = document.getElementById("afs-note").value.trim();
            try {
              const res = await apiFetch("/api/admin/student/upsert", {
                method: "POST",
                body: {
                  teacherId: teacher.id,
                  student: {
                    id: stu.id,
                    expectedBalance: { paid: stu.paid, unpaid: stu.unpaid },
                    name: nameVal,
                    schedule: schedVal,
                    sessionType: stypeVal,
                    subscriptionStatus: subVal,
                    paid: paidVal,
                    unpaid: unpaidVal,
                    note: noteVal,
                  },
                },
              });
              const updatedT = res.teacher || teacher;
              const idxT = state.adminTeachers.findIndex(x => x.id === teacher.id);
              if (idxT !== -1) state.adminTeachers[idxT] = updatedT;
              // CLIENT_04: the corrected name must be instantly reflected in the
              // global instant search as well (previously it stayed stale).
              patchAllStudentsIndex(stu.id, {
                studentName: nameVal, schedule: schedVal, paid: paidVal, unpaid: unpaidVal,
                total: paidVal + unpaidVal, subscriptionStatus: subVal, note: noteVal,
              });
              renderAdminView();
              toast("✅ تم تعديل بيانات الطالب وحفظها بنجاح");
              openFullSheetModal(updatedT);
            } catch (err) {
              btnSave.disabled = false; btnSave.textContent = "💾 حفظ التعديل";
              toast(err.message || "تعذّر الحفظ", true);
            }
          });
        });
      });
    };

    const bindFilterPills = () => {
      const strip = document.getElementById("fs-filter-strip");
      if (!strip) return;
      strip.querySelectorAll("[data-fs-flt]").forEach(btn => {
        btn.addEventListener("click", () => {
          state.fsCompactFilter = btn.dataset.fsFlt || "all";
          strip.querySelectorAll("[data-fs-flt]").forEach(b => b.classList.toggle("active", b === btn));
          const slot = document.getElementById("fs-post-table-slot");
          if (slot) {
            slot.innerHTML = buildPostTableHtml(true, state.fsCompactFilter);
            bindStudentRowHandlers(slot);
          }
        });
      });
    };

    const applyPostMode = (isCompact) => {
      state.fsCompactMode = !!isCompact;
      const bComp = document.getElementById("btn-fs-mode-compact");
      const bMgmt = document.getElementById("btn-fs-mode-manage");
      if (bComp) bComp.classList.toggle("active", state.fsCompactMode);
      if (bMgmt) bMgmt.classList.toggle("active", !state.fsCompactMode);
      const fSlot = document.getElementById("fs-filter-slot");
      if (fSlot) {
        fSlot.innerHTML = buildFilterStripHtml(state.fsCompactMode, state.fsCompactFilter);
        bindFilterPills();
      }
      const slot = document.getElementById("fs-post-table-slot");
      if (slot) {
        slot.innerHTML = buildPostTableHtml(state.fsCompactMode, state.fsCompactFilter);
        bindStudentRowHandlers(slot);
      }
    };

    document.getElementById("btn-fs-mode-compact")?.addEventListener("click", () => applyPostMode(true));
    document.getElementById("btn-fs-mode-manage")?.addEventListener("click", () => applyPostMode(false));

    // Bind initial row handlers for both post and pre panes
    bindStudentRowHandlers(document.getElementById("fs-post-table-slot"));
    bindStudentRowHandlers(document.getElementById("ds-pane-pre"));
    bindFilterPills();

    $modalRoot.querySelectorAll("[data-open-kpi-board]").forEach(btn => {
      btn.addEventListener("click", () => openAdminKpiBoardModal(btn.dataset.openKpiBoard || ""));
    });
    $modalRoot.querySelector("#btn-teacher-kpi-info")?.addEventListener("click", () => openTeacherKpiInfoModal(teacher));
    document.getElementById("btn-fs-today-students")?.addEventListener("click", () => {
      openTeacherSessionsPeriodModal(teacher, "today", true);
    });
    document.getElementById("btn-fs-week-students")?.addEventListener("click", () => {
      openTeacherSessionsPeriodModal(teacher, "week", true);
    });
    document.getElementById("btn-fs-mark-paid")?.addEventListener("click", () => openAdminAutoSettleModal(teacher));
    document.getElementById("btn-fs-special-settle")?.addEventListener("click", () => openSpecialPrepaySettleModal(teacher));
    document.getElementById("btn-fs-edit-identity")?.addEventListener("click", () => openAdminEditIdentityModal(teacher, { returnTo: "fullsheet" }));
    document.getElementById("btn-fs-payroll-hist")?.addEventListener("click", () => openPayrollHistoryModal(teacher));
    document.getElementById("btn-fs-reset-pin")?.addEventListener("click", async () => {
      if (!teacher.pin) { toast("هذا المعلم لم يعيّن رمزاً سرياً بعد"); return; }
      if (!confirm(`هل تريد تصفير الرمز السري لـ «${teacher.name}» ليتمكن من الدخول وتعيين رمز جديد؟`)) return;
      try {
        const res = await apiFetch("/api/admin/teacher/reset-pin", { method: "POST", body: { id: teacher.id, pin: "" } });
        const upd = res.teacher || teacher;
        const iT = state.adminTeachers.findIndex(x => x.id === teacher.id);
        if (iT !== -1) state.adminTeachers[iT] = upd;
        toast("✅ تم تصفير الرمز السري بنجاح");
        openFullSheetModal(upd);
      } catch (err) {
        toast(err.message || "تعذّر تصفير الرمز", true);
      }
    });

    // Always bind the unified 3-tab switcher for all non-director teachers
    const switchDsTab = (which) => {
      document.querySelectorAll("#dual-sheet-tabs .ds-tab").forEach(b => b.classList.toggle("active", b.dataset.dsTab === which));
      const pPre = document.getElementById("ds-pane-pre");
      const pPaid = document.getElementById("ds-pane-paid");
      const pPost = document.getElementById("ds-pane-post");
      if (pPre) pPre.style.display = which === "pre" ? "block" : "none";
      if (pPaid) pPaid.style.display = which === "paid" ? "block" : "none";
      if (pPost) pPost.style.display = which === "post" ? "block" : "none";
    };
    document.querySelectorAll("#dual-sheet-tabs .ds-tab").forEach(btn => {
      btn.addEventListener("click", () => switchDsTab(btn.dataset.dsTab));
    });
    document.querySelectorAll(".ds-empty-goto-post").forEach(btn => {
      btn.addEventListener("click", () => switchDsTab("post"));
    });
    document.getElementById("ds-empty-goto-settle")?.addEventListener("click", () => openAdminAutoSettleModal(teacher));

    document.getElementById("ds-btn-post-pdf")?.addEventListener("click", () => {
      triggerPdfExport(teacher, { forceDownload: true });
    });
    document.getElementById("ds-btn-post-wa")?.addEventListener("click", () => {
      sendPostSheetDirectWhatsApp(teacher);
    });
    if (latestSt) {
      if (isAdminView) {
        document.getElementById("ds-btn-pre-pdf")?.addEventListener("click", () => {
          triggerPdfExport({ ...teacher, students: preStudents, sheetDate: latestSt.date, name: `${teacher.name} — قبل المحاسبة (${latestSt.date || ""})` }, { forceDownload: true });
        });
        document.getElementById("ds-btn-pre-wa")?.addEventListener("click", () => {
          sendPreSheetDirectWhatsApp(teacher, latestSt, preStudents);
        });
      }
      document.getElementById("ds-btn-send-paid-pdf")?.addEventListener("click", () => {
        downloadPayrollReceiptPdf(teacher, latestSt, { preview: true });
      });
      document.getElementById("ds-btn-wa-paid-txt")?.addEventListener("click", () => {
        sendPayrollDirectWhatsApp(teacher, latestSt);
      });
      document.getElementById("ds-btn-dl-paid-pdf")?.addEventListener("click", () => {
        downloadPayrollReceiptPdf(teacher, latestSt, { forceDownload: true });
      });
    }
    const pdfBtn = document.getElementById("btn-fullsheet-pdf");
    if (pdfBtn) pdfBtn.addEventListener("click", () => triggerPdfExport(teacher));
    const slBtn = document.getElementById("btn-fullsheet-sharelink");
    if (slBtn) slBtn.addEventListener("click", () => shareStatementLink(teacher));
  }
  // =========================================================================
  // TEACHER SETTLE MODAL (تفريغ المستحقات بعد استلام الراتب)
  // =========================================================================
  function openTeacherSettleModal() {
    const t = state.teacher;
    const unpaidStudents = (t.students || []).filter(s => !s.transferred);
    if (!unpaidStudents.length) {
      toast("لا توجد حصص غير محاسب عليها حالياً");
      return;
    }
    openModal(`
      <div class="modal-head">
        <div>
          <h3 class="modal-title">💰 تفريغ المستحقات (بعد استلام الراتب)</h3>
          <div class="field-hint">اضغط العدد الجاهز أو اكتبه ليتم تحويله فوراً إلى «المحاسب عليها»</div>
        </div>
        <button type="button" class="icon-close" data-close-modal aria-label="إغلاق">✕</button>
      </div>
      <form id="teacher-settle-form" class="modal-body" style="padding:12px;">
        <div style="margin-bottom:10px;display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" id="ts-fill-all" class="btn btn-soft-green btn-sm">✅ تفريغ الكل بضغطة واحدة</button>
          <button type="button" id="ts-clear-all" class="btn btn-outline btn-sm">مسح الخانات</button>
        </div>
        <div class="settle-cards">
          ${unpaidStudents.map(s => {
            const presets = [4, 8, 12].filter(n => n < s.unpaid);
            return `
              <div class="settle-row-card">
                <div class="settle-row-top">
                  <div>
                    <div class="settle-sname">${esc(s.name)}</div>
                    <div class="field-hint">غير المحاسب عليها حالياً: <strong style="color:#9A5B0B;">${s.unpaid}</strong></div>
                  </div>
                  <input type="text" inputmode="numeric" class="text-input ts-inp" data-sid="${esc(s.id)}" data-max="10000" value="" placeholder="0" style="width:76px;padding:8px 6px;text-align:center;font-weight:800;font-size:16px;" />
                </div>
                <div class="settle-chips">
                  ${presets.map(n => `<button type="button" class="qchip" data-fill-sid="${esc(s.id)}" data-val="${n}">تفريغ ${n}</button>`).join("")}
                  ${s.unpaid > 0 ? `<button type="button" class="qchip qchip-all" data-fill-sid="${esc(s.id)}" data-val="${s.unpaid}">الكل (${s.unpaid})</button>` : `<button type="button" class="qchip" data-fill-sid="${esc(s.id)}" data-val="4">٤</button>`}
                </div>
              </div>
            `;
          }).join("")}
        </div>
        <div class="modal-foot">
          <button type="submit" id="ts-submit" class="btn btn-primary" style="flex:1;justify-content:center;">✅ تأكيد التفريغ وحفظ</button>
          <button type="button" class="btn btn-outline" data-close-modal>إلغاء</button>
        </div>
      </form>
    `);
    document.querySelectorAll("[data-fill-sid]").forEach(btn => {
      btn.addEventListener("click", () => {
        const inp = document.querySelector(`.ts-inp[data-sid="${btn.dataset.fillSid}"]`);
        if (inp) inp.value = btn.dataset.val;
      });
    });
    document.getElementById("ts-fill-all")?.addEventListener("click", () => {
      document.querySelectorAll(".ts-inp").forEach(inp => { inp.value = inp.dataset.max; });
    });
    document.getElementById("ts-clear-all")?.addEventListener("click", () => {
      document.querySelectorAll(".ts-inp").forEach(inp => { inp.value = ""; });
    });
    document.getElementById("teacher-settle-form")?.addEventListener("submit", async e => {
      e.preventDefault();
      const items = [];
      document.querySelectorAll(".ts-inp").forEach(inp => {
        const val = parseArNum(inp.value);
        if (val > 0) items.push({ id: inp.dataset.sid, sessions: val });
      });
      if (!items.length) {
        toast("اضغط العدد الجاهز أو اكتب عدد الحصص أولاً", true);
        return;
      }
      const btn = document.getElementById("ts-submit");
      if (btn) { btn.disabled = true; btn.textContent = "⏳ جاري التفريغ والحفظ…"; }
      try {
        const res = await apiFetch("/api/teacher/settle", {
          method: "POST",
          body: { items, expectedSettlementCount: t.settlements.length },
        });
        state.teacher = res.teacher;
        state.dirty = false;
        closeModal();
        renderTeacherView();
        const remMsg = (res.removedStopped && res.removedStopped.length) ? ` • وتم حذف المتوقف المُصفّر: ${res.removedStopped.join("، ")}` : "";
        toast(`✅ تم تفريغ ${res.movedTotal} حصة وحفظها فوراً${remMsg}`);
      } catch (err) {
        toast(err.message || "تعذّر التفريغ", true);
        if (btn) { btn.disabled = false; btn.textContent = "✅ تأكيد التفريغ وحفظ"; }
      }
    });
  }

  function openTeacherEditStudentModal(student, focusField = "") {
    openModal(`
      <div class="modal-head">
        <h3 class="modal-title">✏️ تعديل بيانات الطالب</h3>
        <button type="button" class="icon-close" data-close-modal aria-label="إغلاق">✕</button>
      </div>
      <form id="teacher-edit-student-form" class="modal-body" style="display:flex;flex-direction:column;gap:12px;">
        <div class="modal-last-session-row">${renderLastSessionBadgeHtml(student)}</div>
        <div>
          <label class="field-label">اسم الطالب *</label>
          <input type="text" name="name" class="text-input" required value="${esc(student.name)}" />
        </div>
        <div>
          <label class="field-label">البرنامج الأسبوعي</label>
          <select name="schedule" class="select-input">
            ${SCHEDULES.map(sc => `<option value="${esc(sc)}" ${sc === student.schedule ? "selected" : ""}>${esc(sc)}</option>`).join("")}
          </select>
        </div>
        <div>
          <label class="field-label">نوع الحصة / السعر</label>
          <select name="sessionType" class="select-input">
            ${getTeacherSessionTypes(state.teacher, student).map(tp => `<option value="${esc(tp)}" ${(student.sessionType || "قرآن ٣٠ دقيقة") === tp ? "selected" : ""}>${esc(sessionTypeOptionLabel(tp))}</option>`).join("")}
          </select>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
          <div>
            <label class="field-label">العدد الكلي للحصص</label>
            <input type="text" inputmode="numeric" id="te-total-in" name="total" class="text-input" value="${student.total ?? ((Number(student.paid) || 0) + (Number(student.unpaid) || 0))}" placeholder="0" />
          </div>
          <div>
            <label class="field-label">المحاسب عليها</label>
            <input type="text" inputmode="numeric" id="te-paid-in" name="paid" class="text-input" value="${student.paid}" placeholder="0" />
          </div>
        </div>
        <div class="field-hint" style="background:#F7FAF8;border:1px solid #DCE7E1;border-radius:10px;padding:7px 10px;display:flex;justify-content:space-between;align-items:center;">
          <span>غير المحاسب عليها (تُحسب تلقائياً):</span>
          <strong id="te-unpaid-prev" style="font-size:15px;">${fmtSignedHtml(student.unpaid)}</strong>
        </div>
        <div>
          <label class="field-label">حالة الطالب</label>
          <select name="subscriptionStatus" class="select-input">
            <option value="نشط" ${!getStopKind(student) && !isTransferredLeaving(student) ? "selected" : ""}>✅ نشط (مستمر)</option>
            <option value="متوقف مؤقتاً" ${getStopKind(student) === "temp" ? "selected" : ""}>🟢 متوقف مؤقتاً (امتحانات / سفر — يؤجّل حتى يكتمل رصيده)</option>
            <option value="متوقف" ${getStopKind(student) === "full" ? "selected" : ""}>🔴 متوقف بشكل كامل (يُحاسَب عن كامل حصصه ويُحذف بعد التصفير)</option>
            <option value="منقول" ${isTransferredLeaving(student) ? "selected" : ""}>🔄 منقول لمعلم/ة آخر (يُحاسَب عن كامل حصصه عند الحساب)</option>
          </select>
        </div>
        <div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
            <label class="field-label" style="margin:0;">ملاحظة</label>
            <button type="button" id="te-clear-note-btn" style="background:#FFF1F0;color:#B42318;border:1px solid #F5C2C0;border-radius:8px;padding:3px 9px;font-size:11.5px;font-weight:700;font-family:inherit;cursor:pointer;${student.note ? "" : "display:none;"}">✕ مسح الملاحظة</button>
          </div>
          <input type="text" id="te-note-in" name="note" class="text-input" value="${esc(student.note || "")}" placeholder="ملاحظة عن الطالب (اتركها فارغة لإلغاء الملاحظة)" />
        </div>
        <div class="modal-foot" style="justify-content:space-between;">
          <button type="submit" id="te-save-btn" class="btn btn-primary">💾 حفظ التعديل</button>
          <button type="button" id="te-del-btn" class="btn btn-outline" style="color:#B42318;border-color:#F5C2C0;">🗑️ حذف الطالب</button>
        </div>
      </form>
    `);
    const updTePrev = () => {
      const tV = parseArNum(document.getElementById("te-total-in")?.value);
      const pV = parseArNum(document.getElementById("te-paid-in")?.value);
      const pv = document.getElementById("te-unpaid-prev");
      if (pv) pv.innerHTML = fmtSignedHtml(tV - pV);
    };
    document.getElementById("te-total-in")?.addEventListener("input", updTePrev);
    document.getElementById("te-paid-in")?.addEventListener("input", updTePrev);
    const teNoteIn = document.getElementById("te-note-in");
    const teClearBtn = document.getElementById("te-clear-note-btn");
    teClearBtn?.addEventListener("click", () => {
      if (teNoteIn) { teNoteIn.value = ""; teNoteIn.focus(); }
      teClearBtn.style.display = "none";
    });
    teNoteIn?.addEventListener("input", () => {
      if (teClearBtn) teClearBtn.style.display = teNoteIn.value.trim() ? "" : "none";
    });
    if (focusField === "total" || focusField === "paid") {
      const targetEl = document.getElementById(focusField === "total" ? "te-total-in" : "te-paid-in");
      if (targetEl) { setTimeout(() => { targetEl.focus(); try { targetEl.select(); } catch (_) {} }, 50); }
    }
    document.getElementById("teacher-edit-student-form")?.addEventListener("submit", async e => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const btn = document.getElementById("te-save-btn");
      if (btn) { btn.disabled = true; btn.textContent = "⏳ جاري الحفظ…"; }
      try {
        if (state.dirty && state.teacher) {
          try { await saveTeacherSheet({ silent: true, skipRender: true }); } catch (_) {}
        }
        const res = await apiFetch("/api/teacher/student/edit", {
          method: "POST",
          body: {
            id: student.id,
            name: fd.get("name"),
            schedule: fd.get("schedule"),
            sessionType: fd.get("sessionType") || "قرآن ٣٠ دقيقة",
            paid: parseArNum(fd.get("paid")),
            unpaid: parseArNum(fd.get("total")) - parseArNum(fd.get("paid")),
            note: fd.get("note") || "",
            subscriptionStatus: fd.get("subscriptionStatus") || "نشط",
          },
        });
        state.teacher = res.teacher;
        state.dirty = false;
        closeModal();
        renderTeacherView();
        if (Array.isArray(res.reactivated) && res.reactivated.length) {
          toast(`✅ تم حفظ الحصص وتحويل «${res.reactivated[0].studentName}» تلقائياً إلى «نشط» وإشعار الإدارة`);
        } else {
          toast("✅ تم حفظ تعديلات الطالب");
        }
      } catch (err) {
        toast(err.message || "تعذّر الحفظ", true);
        if (btn) { btn.disabled = false; btn.textContent = "💾 حفظ التعديل"; }
      }
    });
    document.getElementById("te-del-btn")?.addEventListener("click", async () => {
      if (!confirm(`هل تريد حذف الطالب «${student.name}» من كشفك؟`)) return;
      try {
        const res = await apiFetch("/api/teacher/student/delete", {
          method: "POST",
          body: { id: student.id },
        });
        if (state.teacherActiveStudentId === student.id) state.teacherActiveStudentId = null;
        state.teacher = res.teacher;
        state.dirty = false;
        closeModal();
        renderTeacherView();
        toast("🗑️ تم حذف الطالب وحفظ الكشف");
      } catch (err) {
        toast(err.message || "تعذّر الحذف", true);
      }
    });
  }

  // =========================================================================
  // TEACHER ADD STUDENT MODAL (SELF-SERVICE INSIDE TEACHER LINK)
  // =========================================================================
  function openTeacherAddStudentModal() {
    openModal(`
      <div class="modal-head">
        <h3 class="modal-title">➕ إضافة طالب جديد إلى كشفك</h3>
        <button type="button" class="icon-close" data-close-modal aria-label="إغلاق">✕</button>
      </div>
      <form id="teacher-add-student-form" class="modal-body" style="display:flex;flex-direction:column;gap:12px;">
        <div>
          <label class="field-label">اسم الطالب * (مقطعين على الأقل)</label>
          <input type="text" name="name" class="text-input" required placeholder="مثال: أحمد الخطيب (الاسم والعائلة)" />
        </div>
        <div>
          <label class="field-label">عدد الحصص الأسبوعية *</label>
          <select name="schedule" class="select-input" required>
            <option value="" disabled selected>— اختر عدد الحصص الأسبوعية (إجباري) —</option>
            ${SCHEDULES.map(sc => `<option value="${esc(sc)}">${esc(sc)}</option>`).join("")}
          </select>
        </div>
        <div>
          <label class="field-label">نوع الحصة / السعر</label>
          <select name="sessionType" class="select-input">
            ${getTeacherSessionTypes(state.teacher, null).map(tp => `<option value="${esc(tp)}">${esc(sessionTypeOptionLabel(tp))}</option>`).join("")}
          </select>
        </div>
        <div>
          <label class="field-label">حالة الطالب الحالية</label>
          <select name="subscriptionStatus" class="select-input">
            <option value="نشط" selected>🟢 نشط (مستمر)</option>
            <option value="متوقف مؤقتاً">🟡 متوقف مؤقتاً (امتحانات / سفر / إجازة)</option>
            <option value="متوقف نهائياً">🔴 متوقف نهائياً (للمحاسبة فقط)</option>
            <option value="منقول">🔄 منقول لمعلم/ة آخر</option>
          </select>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
          <div>
            <label class="field-label">العدد الكلي للحصص</label>
            <input type="text" inputmode="numeric" id="ta-total-in" name="total" class="text-input" min="0" value="" placeholder="0" />
          </div>
          <div>
            <label class="field-label">المحاسب عليها</label>
            <input type="text" inputmode="numeric" id="ta-paid-in" name="paid" class="text-input" min="0" value="" placeholder="0" />
          </div>
        </div>
        <div class="field-hint" style="background:#F7FAF8;border:1px solid #DCE7E1;border-radius:10px;padding:7px 10px;display:flex;justify-content:space-between;align-items:center;">
          <span>غير المحاسب عليها (تُحسب تلقائياً):</span>
          <strong id="ta-unpaid-prev" style="font-size:15px;">0</strong>
        </div>
        <div>
          <label class="field-label">ملاحظة (اختياري)</label>
          <input type="text" name="note" class="text-input" placeholder="مثال: يقرأ جزء عمّ" />
        </div>
        <div class="modal-foot">
          <button type="submit" class="btn btn-primary" style="flex:1;font-weight:900;">💾 حفظ الطالب وإضافته للكشف ✅</button>
          <button type="button" class="btn btn-outline" data-close-modal>إلغاء</button>
        </div>
      </form>
    `);
    const updTaPrev = () => {
      const tV = parseArNum(document.getElementById("ta-total-in")?.value);
      const pV = parseArNum(document.getElementById("ta-paid-in")?.value);
      const pv = document.getElementById("ta-unpaid-prev");
      if (pv) pv.innerHTML = fmtSignedHtml(tV - pV);
    };
    document.getElementById("ta-total-in")?.addEventListener("input", updTaPrev);
    document.getElementById("ta-paid-in")?.addEventListener("input", updTaPrev);
    const form = document.getElementById("teacher-add-student-form");
    if (form) {
      form.addEventListener("submit", async e => {
        e.preventDefault();
        const fd = new FormData(form);
        if (!hasTwoWords(fd.get("name"))) {
          toast("يرجى كتابة اسم الطالب من مقطعين على الأقل (الاسم + العائلة)", true);
          return;
        }
        try {
          const res = await apiFetch("/api/teacher/student/add", {
            method: "POST",
            body: {
              name: fd.get("name"),
              schedule: fd.get("schedule"),
              sessionType: fd.get("sessionType") || "قرآن ٣٠ دقيقة",
              subscriptionStatus: fd.get("subscriptionStatus") || "نشط",
              paid: parseArNum(fd.get("paid")),
              unpaid: parseArNum(fd.get("total")) - parseArNum(fd.get("paid")),
              note: fd.get("note") || "",
            },
          });
          state.teacher = res.teacher;
          state.dirty = false;
          closeModal();
          renderTeacherView();
          toast("✅ تم إضافة الطالب وحفظه في كشفك");
        } catch (err) {
          toast(err.message || "تعذّر إضافة الطالب", true);
        }
      });
    }
  }

  // =========================================================================
  // ADMIN FULL EXCEL/CSV BACKUP DOWNLOAD
  // =========================================================================
  async function ensureFullTeacher(teacher) {
    if (!teacher) return teacher;
    const res = await apiFetch(`/api/admin/teacher?id=${encodeURIComponent(teacher.id)}`);
    if (res && res.teacher) {
      const idx = state.adminTeachers.findIndex(x => x.id === teacher.id);
      if (idx !== -1) state.adminTeachers[idx] = res.teacher;
      return res.teacher;
    }
    return teacher;
  }

  async function downloadAdminBackupCsv() {
    try {
      toast("⏳ جاري تجهيز النسخة الاحتياطية الكاملة…");
      const allTeachers = [];
      let page = 0;
      let todayStamp = state.today || "export";
      while (page < 50) {
        const res = await apiFetch(`/api/admin/export-backup?page=${page}`);
        if (res.today) todayStamp = res.today;
        allTeachers.push(...(res.teachers || []));
        if (!res.hasMore) break;
        page++;
      }
      const rows = [["المعلم/المعلمة", "الفئة", "رقم الهاتف", "الكليك/المحفظة", "آخر دخول", "آخر تحديث", "اسم الطالب", "البرنامج", "نوع الحصة", "العدد الكلي", "المحاسب عليها", "غير المحاسب عليها", "حصص اليوم", "حالة الاشتراك", "ملاحظة الطالب"]];
      for (const t of allTeachers) {
        const g = t.gender === "female" ? "معلمة" : "معلم";
        const sts = t.students || [];
        if (!sts.length) {
          rows.push([t.name, g, t.phone || "", t.cliq || "", t.lastVisitedAtAmman || "", t.lastUpdatedAtAmman || "", "(لا يوجد طلاب)", "", "", 0, 0, 0, 0, "", ""]);
        } else {
          for (const s of sts) {
            rows.push([t.name, g, t.phone || "", t.cliq || "", t.lastVisitedAtAmman || "", t.lastUpdatedAtAmman || "", s.name, s.schedule, s.sessionType || "قرآن ٣٠ دقيقة", s.total, s.paid, s.unpaid, s.todayCount, s.subscriptionStatus || "نشط", s.note || ""]);
          }
        }
      }
      const csv = "\uFEFF" + rows.map(r => r.map(v => `"${String(v ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const aEl = document.createElement("a");
      aEl.href = url;
      aEl.download = `Iqra-Sessions-Backup-${todayStamp}.csv`;
      document.body.appendChild(aEl);
      aEl.click();
      aEl.remove();
      URL.revokeObjectURL(url);
      toast("✅ تم تحميل النسخة الاحتياطية الكاملة (Excel/CSV)");
    } catch (err) {
      toast(err.message || "تعذّر تحميل النسخة الاحتياطية", true);
    }
  }

  // =========================================================================
  // UNIFIED TEACHER SELF-REGISTRATION & LOGIN SCREEN (?join=male | ?join=female)
  // =========================================================================
  function renderJoinScreen(defaultGender = "male") {
    state.mode = "join";
    const isFemale = defaultGender === "female";
    const isLockedGender = defaultGender === "male" || defaultGender === "female";
    document.title = isFemale ? "بوابة المعلمات — أكاديمية اقرأ التعليمية" : "بوابة المعلمين — أكاديمية اقرأ التعليمية";

    let savedLocal = null;
    try {
      savedLocal = JSON.parse(localStorage.getItem("iqra_teacher_saved") || "null");
    } catch (_) {}

    let activeTab = "register"; // register | login
    let draftStudents = [
      { name: "", schedule: "", sessionType: "قرآن ٣٠ دقيقة", total: "", paid: "", note: "" },
    ];

    function paint() {
      const subtitle = isLockedGender
        ? (isFemale ? "بوابة تسجيل ومتابعة الحصص — قسم المعلمات" : "بوابة تسجيل ومتابعة الحصص — قسم المعلمين")
        : "بوابة تسجيل ومتابعة الحصص — أكاديمية اقرأ التعليمية";

      $app.innerHTML = `
        <main class="join-screen">
          <div class="join-card">
            <div class="join-head">
              <div class="logo-ring lg" style="margin:0 auto 10px;">
                <img src="/logo-clean.png" alt="أكاديمية اقرأ التعليمية" width="72" height="72" />
              </div>
              <h1>أكاديمية اقرأ التعليمية</h1>
              <p class="join-sub">${esc(subtitle)}</p>
            </div>

            ${savedLocal && savedLocal.token ? `
              <div class="saved-shortcut">
                <div style="font-weight:700;color:#0D4A3A;margin-bottom:6px;">مرحباً بعودتك، ${esc(savedLocal.name || "أستاذنا")} 🌿</div>
                <a class="btn btn-primary" style="width:100%;text-decoration:none;justify-content:center;" href="/?t=${encodeURIComponent(savedLocal.token)}">🔓 فتح كشفي مباشرة</a>
              </div>
            ` : ""}

            <div class="join-tabs" role="tablist">
              <button type="button" class="join-tab ${activeTab === "register" ? "active" : ""}" data-jtab="register">🆕 تسجيل أول مرة</button>
              <button type="button" class="join-tab ${activeTab === "login" ? "active" : ""}" data-jtab="login">🔑 دخول مسجّل مسبقاً</button>
            </div>

            ${activeTab === "register" ? `
              <form id="join-register-form" class="join-form">
                <div>
                  <label class="field-label">${isFemale ? "اسم المعلمة الكامل *" : "اسم المعلم الكامل *"}</label>
                  <input type="text" id="jr-name" class="text-input" required placeholder="${isFemale ? "مثال: المعلمة سارة أحمد..." : "مثال: الشيخ أحمد محمد..."}" />
                </div>
                ${!isLockedGender ? `
                  <div>
                    <label class="field-label">الفئة *</label>
                    <select id="jr-gender" class="select-input">
                      <option value="male">معلم</option>
                      <option value="female">معلمة</option>
                    </select>
                  </div>
                ` : `<input type="hidden" id="jr-gender" value="${isFemale ? "female" : "male"}" />`}
                <div class="join-phone-cliq-grid">
                  <div>
                    <label class="field-label">رقم الواتساب للتواصل *</label>
                    <input type="tel" id="jr-phone" class="text-input" dir="ltr" required placeholder="078xxxxxxx" />
                  </div>
                  <div>
                    <label class="field-label">حساب كليك / المحفظة *</label>
                    <input type="text" id="jr-cliq" class="text-input" required placeholder="رقم الهاتف أو الاسم المستعار" />
                  </div>
                </div>
                <div>
                  <label class="field-label">🔒 اختر رمزاً سرياً (٤ أرقام لحماية كشفك) *</label>
                  <input type="tel" id="jr-pin" class="text-input" dir="ltr" inputmode="numeric" maxlength="6" required placeholder="مثال: 1995 (٤ أرقام)" />
                </div>

                <div class="join-students-box">
                  <div class="join-stu-hdr">
                    <strong>🎓 طلابك وأعداد حصصهم الحالية</strong>
                    <span class="field-hint">تقدر تضيف الباقي بعد الدخول</span>
                  </div>
                  <div id="jr-students-list">
                    ${draftStudents.map((st, idx) => `
                      <div class="jr-stu-row" data-ridx="${idx}">
                        <input type="text" class="text-input jr-sname" value="${esc(st.name)}" placeholder="اسم الطالب #${idx + 1} (الاسم والعائلة)" />
                        <div class="jr-stu-nums">
                          <select class="select-input jr-ssched">
                            <option value="" disabled ${!st.schedule ? "selected" : ""}>— اختر عدد الحصص الأسبوعية (إجباري) —</option>
                            ${SCHEDULES.map(sc => `<option value="${esc(sc)}" ${st.schedule === sc ? "selected" : ""}>${esc(sc)}</option>`).join("")}
                          </select>
                          <label class="mini-num"><span>العدد الكلي</span><input type="text" inputmode="numeric" class="text-input jr-stotal" value="${st.total === 0 || st.total === "" || st.total === undefined ? "" : st.total}" placeholder="0" /></label>
                          <label class="mini-num"><span>المحاسب عليها</span><input type="text" inputmode="numeric" class="text-input jr-spaid" value="${st.paid === 0 || st.paid === "" ? "" : st.paid}" placeholder="0" /></label>
                          <select class="select-input jr-stype" style="grid-column:1/-1;">
                            ${getTeacherSessionTypes(null, { sessionType: st.sessionType }).map(tp => `<option value="${esc(tp)}" ${(st.sessionType || "قرآن ٣٠ دقيقة") === tp ? "selected" : ""}>نوع الحصة: ${esc(sessionTypeOptionLabel(tp))}</option>`).join("")}
                          </select>
                          <select class="select-input jr-sstatus" style="grid-column:1/-1;">
                            <option value="نشط" ${(!st.subscriptionStatus || st.subscriptionStatus === "نشط") ? "selected" : ""}>الحالة: 🟢 نشط (مستمر)</option>
                            <option value="متوقف مؤقتاً" ${st.subscriptionStatus === "متوقف مؤقتاً" ? "selected" : ""}>الحالة: 🟡 متوقف مؤقتاً</option>
                            <option value="متوقف نهائياً" ${st.subscriptionStatus === "متوقف نهائياً" ? "selected" : ""}>الحالة: 🔴 متوقف نهائياً (للمحاسبة)</option>
                            <option value="منقول" ${st.subscriptionStatus === "منقول" ? "selected" : ""}>الحالة: 🔄 منقول لمعلم/ة آخر</option>
                          </select>
                        </div>
                        <input type="text" class="text-input jr-snote" value="${esc(st.note || "")}" placeholder="ملاحظات الطالب (مثال: متوقف، إخوة، تجريبية مجانية…)" />
                      </div>
                    `).join("")}
                  </div>
                  <button type="button" id="jr-add-row" class="btn btn-outline btn-sm" style="margin-top:8px;">➕ إضافة طالب آخر</button>
                </div>

                <button type="submit" id="jr-submit" class="btn btn-primary" style="width:100%;margin-top:6px;">✅ إنشاء كشفي والدخول الآن</button>
              </form>
            ` : `
              <form id="join-login-form" class="join-form">
                <p class="field-hint" style="margin:0;">أدخل رقم هاتفك المسجّل والرمز السري الخاص بك (٤ أرقام) للدخول إلى كشفك مباشرة:</p>
                <div>
                  <label class="field-label">رقم الواتساب / الهاتف المسجّل *</label>
                  <input type="tel" id="jl-phone" class="text-input" dir="ltr" required placeholder="07xxxxxxxx" />
                </div>
                <div>
                  <label class="field-label">🔒 الرمز السري (٤ أرقام)</label>
                  <input type="password" id="jl-pin" class="text-input" dir="ltr" inputmode="numeric" maxlength="6" placeholder="أدخل رمزك السري (أو اتركه فارغاً إذا لم تعيّنه بعد)" />
                </div>
                <button type="submit" id="jl-submit" class="btn btn-primary" style="width:100%;">🔓 دخول إلى كشفي</button>
              </form>
            `}

            <div class="lock-footer" style="margin-top:16px;">
              🔒 خصوصية تامة: كل معلم يرى كشفه وطلابه فقط — الإدارة: 0782402029
            </div>
          </div>
        </main>
      `;

      $app.querySelectorAll("[data-jtab]").forEach(btn => {
        btn.addEventListener("click", () => {
          activeTab = btn.dataset.jtab;
          paint();
        });
      });

      const addRowBtn = document.getElementById("jr-add-row");
      if (addRowBtn) {
        addRowBtn.addEventListener("click", () => {
          syncDraft();
          const last = draftStudents[draftStudents.length - 1];
          if (last && !hasTwoWords(last.name)) {
            toast("يرجى كتابة اسم الطالب الحالي من مقطعين على الأقل (الاسم + العائلة) أولاً", true);
            $app.querySelectorAll(".jr-sname")[draftStudents.length - 1]?.focus();
            return;
          }
          if (last && !last.schedule) {
            toast("اختر عدد الحصص الأسبوعية للطالب أولاً قبل الانتقال للطالب التالي", true);
            $app.querySelectorAll(".jr-ssched")[draftStudents.length - 1]?.focus();
            return;
          }
          draftStudents.push({ name: "", schedule: "", sessionType: "قرآن ٣٠ دقيقة", total: "", paid: "", note: "" });
          paint();
        });
      }

      const regForm = document.getElementById("join-register-form");
      if (regForm) {
        regForm.addEventListener("submit", async e => {
          e.preventDefault();
          syncDraft();
          const tNameVal = document.getElementById("jr-name").value.trim();
          const tCliqVal = document.getElementById("jr-cliq").value.trim();
          if (!hasTwoWords(tNameVal)) {
            toast("يرجى كتابة اسم المعلم أو المعلمة الكامل (مقطعين على الأقل)", true);
            document.getElementById("jr-name")?.focus();
            return;
          }
          if (!tCliqVal || tCliqVal.length < 3) {
            toast("يرجى إدخال رقم الكليك أو المحفظة (حقل إجباري)", true);
            document.getElementById("jr-cliq")?.focus();
            return;
          }
          for (let i = 0; i < draftStudents.length; i++) {
            const ds = draftStudents[i];
            if (ds.name.trim() && !hasTwoWords(ds.name)) {
              toast(`يرجى كتابة اسم الطالب «${ds.name.trim()}» من مقطعين على الأقل (الاسم + العائلة)`, true);
              $app.querySelectorAll(".jr-sname")[i]?.focus();
              return;
            }
            if (ds.name.trim() && !ds.schedule) {
              toast(`يرجى اختيار عدد الحصص الأسبوعية للطالب «${ds.name.trim()}» أولاً`, true);
              $app.querySelectorAll(".jr-ssched")[i]?.focus();
              return;
            }
          }
          const btn = document.getElementById("jr-submit");
          if (btn) { btn.disabled = true; btn.textContent = "⏳ جاري إنشاء الكشف…"; }
          try {
            const payload = {
              name: document.getElementById("jr-name").value.trim(),
              gender: document.getElementById("jr-gender").value,
              phone: document.getElementById("jr-phone").value.trim(),
              pin: (document.getElementById("jr-pin")?.value || "").trim(),
                cliq: document.getElementById("jr-cliq").value.trim(),
              students: draftStudents.filter(s => s.name.trim()).map(s => { const p = parseArNum(s.paid); const tot = parseArNum(s.total); return { ...s, paid: p, unpaid: tot - p }; }),
            };
            const res = await fetch("/api/public/register", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(payload),
            });
            const data = await res.json();
            if (!res.ok || !data.ok) throw new Error(data.error || "تعذّر التسجيل");
            try {
              localStorage.setItem("iqra_teacher_saved", JSON.stringify({ token: data.token, name: payload.name }));
              if (data.pinToken) localStorage.setItem(`iqra_pin_tok_${data.token}`, data.pinToken);
            } catch (_) {}
            window.location.href = `/?t=${encodeURIComponent(data.token)}`;
          } catch (err) {
            toast(err.message || "حدث خطأ، حاول مرة أخرى", true);
            if (btn) { btn.disabled = false; btn.textContent = "✅ إنشاء كشفي والدخول الآن"; }
          }
        });
      }

      const loginForm = document.getElementById("join-login-form");
      if (loginForm) {
        loginForm.addEventListener("submit", async e => {
          e.preventDefault();
          const btn = document.getElementById("jl-submit");
          if (btn) { btn.disabled = true; btn.textContent = "⏳ جاري الدخول…"; }
          try {
            const res = await fetch("/api/public/login", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ phone: document.getElementById("jl-phone").value.trim(), pin: (document.getElementById("jl-pin")?.value || "").trim() }),
            });
            const data = await res.json();
            if (!res.ok || !data.ok) throw new Error(data.error || "تعذّر الدخول");
            try {
              localStorage.setItem("iqra_teacher_saved", JSON.stringify({ token: data.token, name: data.name || "" }));
              if (data.pinToken) localStorage.setItem(`iqra_pin_tok_${data.token}`, data.pinToken);
            } catch (_) {}
            window.location.href = `/?t=${encodeURIComponent(data.token)}`;
          } catch (err) {
            toast(err.message || "لم نجد الرقم", true);
            if (btn) { btn.disabled = false; btn.textContent = "🔓 دخول إلى كشفي"; }
          }
        });
      }
    }

    function syncDraft() {
      const rows = $app.querySelectorAll(".jr-stu-row");
      if (!rows.length) return;
      draftStudents = Array.from(rows).map(r => ({
        name: r.querySelector(".jr-sname")?.value || "",
        schedule: r.querySelector(".jr-ssched")?.value || "",
        sessionType: r.querySelector(".jr-stype")?.value || "قرآن ٣٠ دقيقة",
        subscriptionStatus: r.querySelector(".jr-sstatus")?.value || "نشط",
        total: r.querySelector(".jr-stotal")?.value ?? "",
        paid: r.querySelector(".jr-spaid")?.value ?? "",
        note: r.querySelector(".jr-snote")?.value || "",
      }));
    }

    paint();
  }


  // =========================================================================
  // INSTANT REAL A4 ARABIC RTL PDF GENERATOR (ZERO PRINT DIALOG!)
  // =========================================================================
  function isInAppWebView() {
    const ua = String(navigator.userAgent || "");
    return /WhatsApp|FBAN|FBAV|Instagram|Line\/|MicroMessenger|wv\)/i.test(ua);
  }
  function isIosDevice() {
    const ua = String(navigator.userAgent || "");
    return /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  }
  function uint8ToBase64(bytes) {
    let bin = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  }
  const _hostedReportCache = new WeakMap();
  async function ensureHostedReportUrl(fileObj, rawBytes, filename, mimeType = "application/pdf") {
    if (fileObj && _hostedReportCache.has(fileObj)) {
      return _hostedReportCache.get(fileObj);
    }
    const p = (async () => {
      let bytes = rawBytes;
      if (!bytes && fileObj && typeof fileObj.arrayBuffer === "function") {
        bytes = new Uint8Array(await fileObj.arrayBuffer());
      }
      if (!bytes || !bytes.length) throw new Error("لا توجد بيانات للملف");
      const dataBase64 = uint8ToBase64(bytes);
      const res = await apiFetch("/api/report-pdf", {
        method: "POST",
        body: { dataBase64, filename, mimeType, ...(state.mode === "snapshot" && SNAP_PARAM ? { snapId: SNAP_PARAM } : {}) },
      });
      const origin = window.location.origin;
      return {
        id: res.id,
        absUrl: `${origin}${res.url}`,
        absDlUrl: `${origin}${res.dlUrl}`,
      };
    })();
    if (fileObj) _hostedReportCache.set(fileObj, p);
    return p;
  }
  function triggerDirectBlobOrServerDl(blob, name, hostedDlUrl, msg) {
    if (hostedDlUrl && (isInAppWebView() || isIosDevice())) {
      const a = document.createElement("a");
      a.href = hostedDlUrl;
      if (!isIosDevice()) a.download = name;
      else a.target = "_blank";
      a.rel = "noopener";
      document.body.appendChild(a);
      a.click();
      a.remove();
      toast(isIosDevice()
        ? "✅ تم فتح الملف — على الآيفون احفظه عبر زر المشاركة ⬆️ ثم «حفظ في الملفات» أو أرسله مباشرة لواتساب"
        : msg);
      return;
    }
    const dlUrl = hostedDlUrl || URL.createObjectURL(blob);
    const aEl = document.createElement("a");
    aEl.href = dlUrl;
    aEl.download = name;
    document.body.appendChild(aEl);
    aEl.click();
    aEl.remove();
    if (!hostedDlUrl) setTimeout(() => URL.revokeObjectURL(dlUrl), 10000);
    toast(msg);
  }

  function buildPdfFromJpegs(pages, landscape = false) {
    // pages: [{ bytes: Uint8Array, widthPx, heightPx }] -> A4 595.28 x 841.89 pt (or 841.89 x 595.28 landscape)
    const enc = new TextEncoder();
    const chunks = [];
    let offset = 0;
    const offsets = [0];
    const pushStr = s => { const b = enc.encode(s); chunks.push(b); offset += b.length; };
    const pushBytes = b => { chunks.push(b); offset += b.length; };

    pushStr("%PDF-1.4\n%\xFF\xFF\xFF\xFF\n");
    const n = pages.length;
    // Object numbering:
    // 1: Catalog, 2: Pages
    // For page i (0..n-1): PageObj = 3 + i*3, ImgObj = 4 + i*3, ContentObj = 5 + i*3
    const pageObjIds = [];
    for (let i = 0; i < n; i++) pageObjIds.push(3 + i * 3);

    // Obj 1: Catalog
    offsets.push(offset);
    pushStr("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");

    // Obj 2: Pages
    offsets.push(offset);
    pushStr(`2 0 obj\n<< /Type /Pages /Kids [${pageObjIds.map(id => id + " 0 R").join(" ")}] /Count ${n} >>\nendobj\n`);

    const W = landscape ? 841.89 : 595.28, H = landscape ? 595.28 : 841.89;
    for (let i = 0; i < n; i++) {
      const pg = pages[i];
      const pId = 3 + i * 3;
      const imId = 4 + i * 3;
      const cId = 5 + i * 3;

      // Page obj
      offsets.push(offset);
      pushStr(`${pId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 ${imId} 0 R >> >> /Contents ${cId} 0 R >>\nendobj\n`);

      // Image XObject
      offsets.push(offset);
      pushStr(`${imId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${pg.widthPx} /Height ${pg.heightPx} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${pg.bytes.length} >>\nstream\n`);
      pushBytes(pg.bytes);
      pushStr("\nendstream\nendobj\n");

      // Content stream drawing image full-bleed A4
      const streamStr = `q\n${W} 0 0 ${H} 0 0 cm\n/Im0 Do\nQ\n`;
      const streamBytes = enc.encode(streamStr);
      offsets.push(offset);
      pushStr(`${cId} 0 obj\n<< /Length ${streamBytes.length} >>\nstream\n`);
      pushBytes(streamBytes);
      pushStr("endstream\nendobj\n");
    }

    const xrefPos = offset;
    const totalObjs = 2 + n * 3;
    pushStr(`xref\n0 ${totalObjs + 1}\n0000000000 65535 f \n`);
    for (let i = 1; i <= totalObjs; i++) {
      pushStr(String(offsets[i]).padStart(10, "0") + " 00000 n \n");
    }
    pushStr(`trailer\n<< /Size ${totalObjs + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`);

    const out = new Uint8Array(offset);
    let pos = 0;
    for (const ch of chunks) { out.set(ch, pos); pos += ch.length; }
    return out;
  }

  function dataUrlToUint8(dataUrl) {
    const b64 = dataUrl.split(",")[1];
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return arr;
  }

  function loadImg(src) {
    return new Promise(resolve => {
      const im = new Image();
      im.crossOrigin = "anonymous";
      im.onload = () => resolve(im);
      im.onerror = () => resolve(null);
      im.src = src;
    });
  }

  async function generateBrandedPdfFile(teacher) {
    try { if (document.fonts && document.fonts.ready) await document.fonts.ready; } catch (_) {}
    const logoImg = await loadImg("/logo-clean.png");
    const students = teacher.students || [];
    const totalAll = students.reduce((s, x) => s + (x.total || 0), 0);
    const totalPaid = students.reduce((s, x) => s + (x.paid || 0), 0);
    const totalUnpaid = students.reduce((s, x) => s + (x.unpaid || 0), 0);
    const roleLabel = teacher.gender === "female" ? "المعلمة" : "المعلم";
    const dateStr = teacher.sheetDate || state.today || new Date().toISOString().slice(0, 10);

    const W = 1240, H = 1754; // A4 @ 150 DPI
    const ROWS_PER_PAGE = 22;
    const totalPages = Math.max(1, Math.ceil(students.length / ROWS_PER_PAGE));
    const jpegPages = [];

    for (let p = 0; p < totalPages; p++) {
      const canvas = document.createElement("canvas");
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext("2d");
      ctx.direction = "rtl";

      // Clean ivory/white page background
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, W, H);

      // Emerald Header Banner
      const grad = ctx.createLinearGradient(0, 0, W, 220);
      grad.addColorStop(0, "#093629");
      grad.addColorStop(1, "#115946");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, 210);

      // Gold accent bar under header
      ctx.fillStyle = "#C79B46";
      ctx.fillRect(0, 210, W, 8);

      // Circular Logo on right side (RTL)
      if (logoImg) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(W - 125, 105, 68, 0, Math.PI * 2);
        ctx.fillStyle = "#FFFFFF";
        ctx.fill();
        ctx.lineWidth = 4;
        ctx.strokeStyle = "#C79B46";
        ctx.stroke();
        ctx.clip();
        ctx.drawImage(logoImg, W - 183, 47, 116, 116);
        ctx.restore();
      }

      // Header Arabic titles
      ctx.textAlign = "right";
      ctx.fillStyle = "#E8C882";
      ctx.font = "700 24px Tajawal, sans-serif";
      ctx.fillText("أكاديمية اقرأ التعليمية — كشف الدوام والحصص الرسمي", W - 215, 76);

      ctx.fillStyle = "#FFFFFF";
      ctx.font = "800 38px Tajawal, sans-serif";
      ctx.fillText(`${roleLabel}: ${teacher.name || ""}`, W - 215, 132);

      ctx.fillStyle = "#D4EDE4";
      ctx.font = "500 22px Tajawal, sans-serif";
      const metaLine = `التاريخ: ${dateStr}${teacher.cliq ? `   •   الكليك/المحفظة: ${teacher.cliq}` : ""}`;
      ctx.fillText(metaLine, W - 215, 178);

      // Page number badge on left
      ctx.textAlign = "left";
      ctx.fillStyle = "rgba(255,255,255,0.85)";
      ctx.font = "600 20px Tajawal, sans-serif";
      ctx.fillText(`صفحة ${p + 1} من ${totalPages}`, 52, 178);

      // Summary KPI strip on page 1
      let y = 248;
      if (p === 0) {
        const kpis = [
          { lbl: "عدد الطلاب", val: String(students.length), bg: "#F4F8F6", col: "#0D4A3A" },
          { lbl: "إجمالي الحصص", val: String(totalAll), bg: "#F4F8F6", col: "#0D4A3A" },
          { lbl: "المحاسب عليها", val: String(totalPaid), bg: "#ECF7F1", col: "#0D6B44" },
          { lbl: "غير المحاسب عليها", val: String(totalUnpaid), bg: "#FEF6E6", col: "#9A5B0B" },
        ];
        const kw = 268, kh = 92, gap = 20;
        for (let k = 0; k < 4; k++) {
          const kx = W - 52 - (k + 1) * kw - k * gap;
          ctx.fillStyle = kpis[k].bg;
          ctx.strokeStyle = "#DCE7E1";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.roundRect(kx, y, kw, kh, 14);
          ctx.fill();
          ctx.stroke();

          ctx.textAlign = "center";
          ctx.fillStyle = "#52665E";
          ctx.font = "600 20px Tajawal, sans-serif";
          ctx.fillText(kpis[k].lbl, kx + kw / 2, y + 34);
          ctx.fillStyle = kpis[k].col;
          ctx.font = "800 36px Tajawal, sans-serif";
          ctx.fillText(kpis[k].val, kx + kw / 2, y + 76);
        }
        y += 120;
      }

      // RTL Table Layout (x from right W-52 to left 52 -> total width 1136)
      const tX = 52, tW = W - 104;
      // Columns right-to-left:
      // # (64), اسم الطالب (380), البرنامج (180), الكلي (115), المحاسب (115), غير المحاسب (125), الحالة/ملاحظة (157)
      const cols = [
        { title: "#", w: 54, align: "center" },
        { title: "اسم الطالب", w: 290, align: "right" },
        { title: "البرنامج", w: 164, align: "center" },
        { title: "الكلي", w: 94, align: "center" },
        { title: "المحاسب", w: 102, align: "center" },
        { title: "غير المحاسب", w: 122, align: "center" },
        { title: "الحالة / ملاحظة", w: 310, align: "right" },
      ];

      // Table Header Row
      const hdrH = 54;
      ctx.fillStyle = "#0D4A3A";
      ctx.beginPath();
      ctx.roundRect(tX, y, tW, hdrH, [12, 12, 0, 0]);
      ctx.fill();

      let curR = W - 52;
      ctx.fillStyle = "#FFFFFF";
      ctx.font = "700 22px Tajawal, sans-serif";
      for (const col of cols) {
        const cx = curR - col.w / 2;
        ctx.textAlign = col.align === "right" ? "right" : "center";
        ctx.fillText(col.title, col.align === "right" ? curR - 12 : cx, y + 35, col.w - 16);
        curR -= col.w;
      }
      y += hdrH;

      // Rows
      const slice = students.slice(p * ROWS_PER_PAGE, (p + 1) * ROWS_PER_PAGE);
      const rowH = 50;
      for (let r = 0; r < slice.length; r++) {
        const s = slice[r];
        const gIdx = p * ROWS_PER_PAGE + r + 1;
        const rowStopK = getStopKind(s);
        const rowStopped = rowStopK === "full";
        ctx.fillStyle = rowStopped ? "#FDECEC" : (rowStopK === "temp" ? "#E8F8EE" : (r % 2 === 0 ? "#FFFFFF" : "#F6FAF8"));
        ctx.fillRect(tX, y, tW, rowH);
        ctx.strokeStyle = "#E1EBE5";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(tX, y + rowH);
        ctx.lineTo(tX + tW, y + rowH);
        ctx.stroke();

        const tpShort = Number(s.customRate) > 0
          ? `استثناء (${s.customRate} د${Number(s.customCycle) >= 1 ? "/كل " + s.customCycle : ""})`
          : s.sessionType ? lessonCellLabel(s.sessionType) : "";
        const stLbl = [rowStopped ? "متوقف" : (rowStopK === "temp" ? "متوقف مؤقتاً" : ""), tpShort, s.note ? String(s.note).trim() : (s.status === "transferred" ? "منقول" : (s.subscriptionStatus && s.subscriptionStatus !== "نشط" && s.subscriptionStatus !== "متوقف" ? s.subscriptionStatus : (!rowStopped && rowStopK !== "temp" ? "نشط" : "")))].filter(Boolean).join(" • ").slice(0, 44);
        const vals = [
          String(gIdx),
          String(s.name || "").slice(0, 34),
          String(s.schedule || "حصتان/أسبوع"),
          String(s.total ?? ((s.paid || 0) + (s.unpaid || 0))),
          String(s.paid || 0),
          (Number(s.unpaid || 0) < 0 ? `\u200E${s.unpaid}` : String(s.unpaid || 0)),
          stLbl,
        ];
        curR = W - 52;
        for (let ci = 0; ci < cols.length; ci++) {
          const col = cols[ci];
          const cx = curR - col.w / 2;
          ctx.textAlign = col.align === "right" ? "right" : "center";
          if (ci === 1) { ctx.fillStyle = "#102820"; ctx.font = "700 22px Tajawal, sans-serif"; }
          else if (ci === 5) { ctx.fillStyle = (s.unpaid < 0 ? "#1D4ED8" : (s.unpaid > 0 ? "#9A5B0B" : "#556860")); ctx.font = "800 22px Tajawal, sans-serif"; }
          else if (ci === 3) { ctx.fillStyle = "#0D4A3A"; ctx.font = "800 23px Tajawal, sans-serif"; }
          else if (ci === 6 && rowStopped) { ctx.fillStyle = "#B42318"; ctx.font = "800 21px Tajawal, sans-serif"; }
          else { ctx.fillStyle = "#2E433B"; ctx.font = "600 20px Tajawal, sans-serif"; }
          ctx.fillText(vals[ci], col.align === "right" ? curR - 12 : cx, y + 33, col.w - 16);
          curR -= col.w;
        }
        y += rowH;
      }

      // Totals Footer Row on final page
      if (p === totalPages - 1) {
        const fH = 56;
        ctx.fillStyle = "#E8F4EE";
        ctx.fillRect(tX, y, tW, fH);
        ctx.strokeStyle = "#0D4A3A";
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(tX, y);
        ctx.lineTo(tX + tW, y);
        ctx.stroke();

        curR = W - 52;
        const totVals = ["", `المجموع الكلي (${students.length} طلاب)`, "", String(totalAll), String(totalPaid), String(totalUnpaid), ""];
        ctx.fillStyle = "#093629";
        ctx.font = "800 23px Tajawal, sans-serif";
        for (let ci = 0; ci < cols.length; ci++) {
          const col = cols[ci];
          const cx = curR - col.w / 2;
          ctx.textAlign = col.align === "right" ? "right" : "center";
          if (totVals[ci]) ctx.fillText(totVals[ci], col.align === "right" ? curR - 14 : cx, y + 36);
          curR -= col.w;
        }
        y += fH + 22;

        if (teacher.generalNote) {
          ctx.textAlign = "right";
          ctx.fillStyle = "#3E524B";
          ctx.font = "600 20px Tajawal, sans-serif";
          ctx.fillText(`ملاحظات عامة: ${String(teacher.generalNote).slice(0, 95)}`, W - 52, y + 18);
        }
      }

      // Outer border around table
      ctx.strokeStyle = "#CBD9D2";
      ctx.lineWidth = 2;
      ctx.strokeRect(tX, p === 0 ? 368 : 248, tW, y - (p === 0 ? 368 : 248) - (p === totalPages - 1 ? 22 : 0));

      // Official Footer
      ctx.strokeStyle = "#DCE6E1";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(52, H - 72);
      ctx.lineTo(W - 52, H - 72);
      ctx.stroke();

      ctx.textAlign = "right";
      ctx.fillStyle = "#5B6F67";
      ctx.font = "600 19px Tajawal, sans-serif";
      ctx.fillText("أكاديمية اقرأ التعليمية • بوابة الدوام والحصص الإلكترونية", W - 52, H - 36);
      ctx.textAlign = "left";
      ctx.fillText("واتساب الإدارة: 0782402029", 52, H - 36);

      const jpgDataUrl = canvas.toDataURL("image/jpeg", 0.92);
      jpegPages.push({ bytes: dataUrlToUint8(jpgDataUrl), widthPx: W, heightPx: H });
    }

    const pdfBytes = buildPdfFromJpegs(jpegPages);
    const _iTag = String(teacher.id || "t").replace(/[^a-zA-Z0-9]/g, "").slice(-6) || "iqra";
    const fname = `Iqra-Sheet-${String(dateStr || "latest").replace(/[^0-9-]/g, "")}-${_iTag}.pdf`;
    return new File([pdfBytes], fname, { type: "application/pdf" });
  }

  async function shareStatementLink(teacher) {
    try {
      toast("⏳ جاري تجهيز رابط الكشف للمشاركة…");
      const res = await apiFetch("/api/snapshot/create", {
        method: "POST",
        body: { teacherId: teacher.id },
      });
      const fullUrl = `${window.location.origin}${res.url}`;
      const text = `كشف حصص ${teacher.gender === "female" ? "المعلمة" : "المعلم"} *${teacher.name}* — أكاديمية اقرأ التعليمية (${state.today}):\n${fullUrl}\n(يفتح الكشف الكامل مع زر تحميل PDF بضغطة واحدة ✅)`;
      // Copy link too for convenience
      try { await navigator.clipboard.writeText(fullUrl); } catch (_) {}
      window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener");
      toast("✅ تم تجهيز رابط الكشف وفتح واتساب (تم نسخه أيضاً)");
    } catch (err) {
      toast(err.message || "تعذّر إنشاء رابط الكشف", true);
    }
  }

  function renderSnapshotView(snap) {
    state.mode = "snapshot";
    state.today = snap.today || "";
    const t = snap.teacher;
    document.title = `كشف ${t.name} — أكاديمية اقرأ التعليمية`;
    const roleLabel = isDirectorTeacher(t) ? "👑 المدير — جدول خاص" : (isSpecialPrepayTeacher(t) ? "🌟 وضع خاص — دفع مسبق (٢ د/حصة)" : (t.gender === "female" ? "المعلمة" : "المعلم"));
    const students = t.students || [];
    const totalAll = students.reduce((s, x) => s + (x.total || 0), 0);
    const totalPaid = students.reduce((s, x) => s + (x.paid || 0), 0);
    const totalUnpaid = students.reduce((s, x) => s + (x.unpaid || 0), 0);

    $app.innerHTML = `
      <header class="brand-header">
        <div class="header-inner">
          <div class="header-top">
            <div class="brand-identity">
              <div class="logo-ring"><img src="/logo-clean.png" alt="أكاديمية اقرأ التعليمية" width="46" height="46" /></div>
              <div class="brand-titles">
                <div class="academy-eyebrow"><span>أكاديمية اقرأ التعليمية</span><span class="role-pill">كشف رسمي للقراءة فقط</span></div>
                <h1 class="page-title">${esc(t.name)}</h1>
              </div>
            </div>
            
          </div>
          <div class="header-meta">
            <span class="date-chip">⏱️ ${esc(snap.todayLabel || snap.today)}</span>
            ${t.cliq ? `<span class="sync-chip">💳 ${esc(t.cliq)}</span>` : ""}
          </div>
        </div>
      </header>
      <main class="page-main">
        <div style="display:flex;gap:8px;margin-bottom:14px;flex-wrap:wrap;">
          <button type="button" id="btn-snap-pdf" class="btn btn-primary" style="flex:1;justify-content:center;">📄 تحميل / مشاركة ملف PDF</button>
        </div>
        <div class="fs-mobile-wrap">
          <table class="fs-mobile-table">
            <thead>
              <tr>
                <th class="fs-th-name">الطالب</th>
                <th class="fs-th-num">الكلي</th>
                <th class="fs-th-num">محاسب</th>
                <th class="fs-th-num">غير محاسب</th>
              </tr>
            </thead>
            <tbody>
              ${students.map((s, idx) => `
                <tr class="${getStopKind(s) === "full" ? "row-stopped" : (getStopKind(s) === "temp" ? "row-temp-stopped" : "")}">
                  <td class="fs-name"><div class="fs-name-main"><span class="fs-idx">${idx + 1}.</span> ${esc(s.name)}</div><div class="fs-sub">${getStopKind(s) === "full" ? `<span class="mini-chip red">🔴 متوقف</span> ` : (getStopKind(s) === "temp" ? `<span class="mini-chip green">🟢 متوقف مؤقتاً</span> ` : "")}<span class="mini-chip">⏱️ ${esc(s.schedule || "غير محدد")}</span> ${sessionTypeChip(s.sessionType, s, t)}</div>${renderLastSessionBadgeHtml(s)}${s.note ? `<div class="fs-note">${esc(s.note)}</div>` : ""}</td>
                  <td class="fs-num bold">${s.total}</td>
                  <td class="fs-num">${s.paid}</td>
                  <td class="fs-num bold ${s.unpaid < 0 ? "prepaid-cell" : "unpaid-cell"}">${fmtSignedHtml(s.unpaid)}</td>
                </tr>
              `).join("")}
            </tbody>
            <tfoot>
              <tr>
                <td><strong>المجموع (${students.length})</strong></td>
                <td class="fs-num"><strong>${totalAll}</strong></td>
                <td class="fs-num"><strong>${totalPaid}</strong></td>
                <td class="fs-num"><strong>${totalUnpaid}</strong></td>
              </tr>
            </tfoot>
          </table>
        </div>
        ${t.generalNote ? `<div class="panel-card" style="margin-top:12px;"><strong>📝 ملاحظات:</strong> ${esc(t.generalNote)}</div>` : ""}
      </main>
    `;
    document.getElementById("btn-snap-pdf")?.addEventListener("click", () => triggerPdfExport(t));
  }


  // =========================================================================
  // BANK-GRADE 3-FACTOR ADMIN LOGIN VAULT (MUSTAFA ALSOOS & ALAA AL-SHOAIBI ONLY)
  // =========================================================================
  function getSavedAdminName() {
    try { return localStorage.getItem("iqra_admin_name") || ""; } catch (_) { return ""; }
  }

  async function adminLogout() {
    try { await apiFetch("/api/admin-auth/logout", { method: "POST" }); } catch (_) {}
    stopAdminLiveUpdates();
    try {
      localStorage.removeItem("iqra_admin_session");
      localStorage.removeItem("iqra_admin_name");
    } catch (_) {}
    toast("🔒 تم تسجيل الخروج من لوحة الإدارة بأمان");
    renderAdminLoginScreen();
  }

  function renderAdminLoginScreen(errMsg = "") {
    state.mode = "admin-login";
    document.title = "دخول الإدارة — أكاديمية اقرأ التعليمية";
    $app.innerHTML = `
      <main class="join-screen">
        <div class="join-card" style="max-width:440px;">
          <div class="join-head">
            <div class="logo-ring lg" style="margin:0 auto 10px;">
              <img src="/logo-clean.png" alt="أكاديمية اقرأ التعليمية" width="72" height="72" />
            </div>
            <span class="lock-badge" style="margin-bottom:8px;">🛡️ منطقة إدارية محمية بـ ٣ مستويات أمان</span>
            <h1>دخول إدارة أكاديمية اقرأ</h1>
            <p class="join-sub">الدخول مقتصر فقط على الإدارة العليا (أ. مصطفى الصوص · أ. آلاء الشعيبي)</p>
          </div>

          ${errMsg ? `<div class="lock-msg error" style="margin-bottom:12px;">${esc(errMsg)}</div>` : ""}

          <form id="admin-vault-form" class="join-form" autocomplete="off">
            <div>
              <label class="field-label">👤 اسم المستخدم</label>
              <input type="text" id="av-user" class="text-input" dir="ltr" required autocapitalize="none" spellcheck="false" placeholder="Username" />
            </div>
            <div>
              <label class="field-label">🔑 كلمة المرور</label>
              <input type="password" id="av-pass" class="text-input" dir="ltr" required placeholder="••••••••••••" />
            </div>
            <div>
              <label class="field-label">🔢 الرقم السري الإضافي</label>
              <input type="password" id="av-pin" class="text-input" dir="ltr" inputmode="numeric" maxlength="10" required placeholder="أدخل الرقم السري" />
            </div>
            <label style="display:flex;align-items:center;gap:8px;font-size:13px;color:#476058;cursor:pointer;user-select:none;">
              <input type="checkbox" id="av-show-pw" />
              <span>👁️ إظهار كلمة المرور والرقم السري أثناء الكتابة</span>
            </label>
            <button type="submit" id="av-submit" class="btn btn-primary" style="width:100%;justify-content:center;padding:13px;font-size:15px;">🔓 التحقق والدخول إلى لوحة الإدارة</button>
          </form>

          <div class="lock-footer" style="margin-top:16px;">
            🔒 محمي بالتشفير والقفل التلقائي بعد ٥ محاولات خاطئة
          </div>
        </div>
      </main>
    `;

    document.getElementById("av-show-pw")?.addEventListener("change", e => {
      const t = e.target.checked ? "text" : "password";
      const p1 = document.getElementById("av-pass");
      const p2 = document.getElementById("av-pin");
      if (p1) p1.type = t;
      if (p2) p2.type = t;
    });
    document.getElementById("admin-vault-form")?.addEventListener("submit", async e => {
      e.preventDefault();
      const btn = document.getElementById("av-submit");
      if (btn) { btn.disabled = true; btn.textContent = "⏳ جاري التحقق الأمني…"; }
      try {
        const res = await apiFetch("/api/admin-auth/login", {
          method: "POST",
          body: {
            username: document.getElementById("av-user").value.trim(),
            password: document.getElementById("av-pass").value.trim(),
            pin: document.getElementById("av-pin").value.trim(),
          },
        });
        try {
          localStorage.setItem("iqra_admin_session", res.sessionToken);
          localStorage.setItem("iqra_admin_name", res.admin?.displayName || "الإدارة");
        } catch (_) {}
        toast(`✅ أهلاً ${res.admin?.displayName || "بك"} — تم التحقق والدخول`);
        await refreshAdminData(true);
        try { await loadPlatformSettings(); renderAdminView(); } catch (_) {}
      } catch (err) {
        renderAdminLoginScreen(err.message || "بيانات الدخول غير صحيحة");
      }
    });
  }


  // =========================================================================
  // STUDENT HIFZ & ACHIEVEMENTS MODAL (30-JUZ TRACKER + TRANSFER-SAFE HISTORY)
  // =========================================================================

  function openCertLightbox(cert, studentName = "") {
    if (!cert || !cert.imageUrl) return;
    let ov = document.getElementById("iqra-cert-lightbox");
    if (ov) ov.remove();
    ov = document.createElement("div");
    ov.id = "iqra-cert-lightbox";
    ov.className = "cert-lightbox-overlay";
    const cleanCertId = String(cert.id || "cert").replace(/[^a-zA-Z0-9_-]+/g, "_") || "cert";
    const rawImgUrl = String(cert.imageUrl || "");
    const absImgUrl = rawImgUrl.startsWith("http") ? rawImgUrl : `${window.location.origin}${rawImgUrl}`;
    const absImgDlUrl = `${absImgUrl}${absImgUrl.includes("?") ? "&" : "?"}dl=1`;

    let readyPdfUrl = cert._cachedPdfUrl || cert.pdfUrl || "";
    let readyPdfDlUrl = cert._cachedPdfDlUrl || cert.pdfDlUrl || "";
    let readyPdfBytes = null;
    let readyPdfFile = null;
    let readyOrigBlob = null;
    let readyOrigName = `Iqra-Certificate-${cleanCertId}.png`;
    const pdfFname = `Iqra-Certificate-${cleanCertId}.pdf`;

    function renderCertJpegBytes(imgEl) {
      const maxW = 2000;
      const nw = imgEl.naturalWidth || imgEl.width || 1600;
      const nh = imgEl.naturalHeight || imgEl.height || 1131;
      const scale = nw > maxW ? (maxW / nw) : 1;
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(nw * scale));
      c.height = Math.max(1, Math.round(nh * scale));
      const ctx = c.getContext("2d");
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(imgEl, 0, 0, c.width, c.height);
      const dataUrl = c.toDataURL("image/jpeg", 0.92);
      return { bytes: dataUrlToUint8(dataUrl), widthPx: c.width, heightPx: c.height };
    }

    ov.innerHTML = `
      <div class="cert-lightbox-card">
        <div class="cert-lightbox-head">
          <div>
            <strong>🎖️ ${esc(cert.title || "شهادة تقدير")}</strong>
            ${cert.date ? `<div style="font-size:11.5px;color:#D7EFE6;">📅 ${esc(cert.date)}</div>` : ""}
          </div>
          <button type="button" id="clb-close-x" class="icon-close" aria-label="إغلاق">✕</button>
        </div>
        <div class="cert-lightbox-imgwrap">
          <img id="clb-preview-img" src="${esc(cert.imageUrl)}" alt="${esc(cert.title || "شهادة")}" />
        </div>
        ${cert.achievement ? `<div class="cert-lightbox-desc">${esc(cert.achievement)}</div>` : ""}
        <div class="cert-lightbox-foot" style="flex-direction:column;gap:8px;">
          <button type="button" id="clb-share-wa" class="btn btn-sm" disabled style="width:100%;background:#16A34A;color:#FFFFFF;border:none;font-weight:900;padding:11px 14px;font-size:14px;border-radius:12px;opacity:0.75;">⏳ جارٍ تجهيز رابط الشهادة (PDF)…</button>
          <div style="display:flex;gap:8px;width:100%;flex-wrap:wrap;">
            <button type="button" id="clb-download-pdf" class="btn btn-primary btn-sm" style="flex:1;min-width:110px;">📄 حفظ PDF</button>
            <button type="button" id="clb-download" class="btn btn-outline btn-sm" style="flex:1;min-width:110px;">🖼️ حفظ صورة</button>
            <button type="button" id="clb-close-btn" class="btn btn-outline btn-sm">إغلاق</button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(ov);
    const closeLb = () => ov.remove();
    document.getElementById("clb-close-x")?.addEventListener("click", closeLb);
    document.getElementById("clb-close-btn")?.addEventListener("click", closeLb);
    ov.addEventListener("click", (e) => { if (e.target === ov) closeLb(); });

    const shareBtn = document.getElementById("clb-share-wa");
    const previewImg = document.getElementById("clb-preview-img");
    const enableShareBtn = () => {
      if (!shareBtn) return;
      shareBtn.disabled = false;
      shareBtn.style.opacity = "1";
      shareBtn.textContent = "📲 إرسال رابط الشهادة (PDF) على واتساب";
    };

    const prepPromise = (async () => {
      try {
        if (previewImg && !previewImg.complete) {
          await new Promise((res, rej) => {
            previewImg.addEventListener("load", res, { once: true });
            previewImg.addEventListener("error", rej, { once: true });
          });
        }
        if (previewImg && previewImg.naturalWidth > 0) {
          const jpg = renderCertJpegBytes(previewImg);
          readyPdfBytes = buildPdfFromJpegs([jpg], jpg.widthPx >= jpg.heightPx);
          readyPdfFile = new File([readyPdfBytes], pdfFname, { type: "application/pdf" });
          if (!readyPdfUrl) {
            const dataBase64 = uint8ToBase64(readyPdfBytes);
            const up = await apiFetch("/api/cert-pdf", {
              method: "POST",
              body: { certId: cleanCertId, dataBase64 },
            });
            if (up?.pdfUrl) {
              readyPdfUrl = up.pdfUrl.startsWith("http") ? up.pdfUrl : `${window.location.origin}${up.pdfUrl}`;
              readyPdfDlUrl = up.dlUrl ? (up.dlUrl.startsWith("http") ? up.dlUrl : `${window.location.origin}${up.dlUrl}`) : `${readyPdfUrl}?dl=1`;
              cert._cachedPdfUrl = readyPdfUrl;
              cert._cachedPdfDlUrl = readyPdfDlUrl;
            }
          }
        }
      } catch (_) {}
      enableShareBtn();
      try {
        const resp = await fetch(cert.imageUrl);
        if (resp.ok) {
          const rawBlob = await resp.blob();
          readyOrigBlob = rawBlob;
          const rawMime = String(rawBlob.type || "image/png").split(";")[0].trim().toLowerCase();
          const mime = /^image\/(jpe?g|png|webp)$/.test(rawMime) ? rawMime : "image/png";
          const ext = (mime === "image/jpeg" || mime === "image/jpg") ? "jpg" : (mime === "image/webp" ? "webp" : "png");
          readyOrigName = `Iqra-Certificate-${cleanCertId}.${ext}`;
        }
      } catch (_) {}
    })();

    shareBtn?.addEventListener("click", async () => {
      if (!readyPdfUrl) await prepPromise;
      const targetUrl = readyPdfUrl || absImgUrl;
      const waMsg = [
        `🏅 *${cert.title || "شهادة تقدير وإنجاز"}*`,
        studentName ? `👤 الطالب/ة: *${studentName}*` : "",
        cert.achievement ? `✨ ${cert.achievement}` : "",
        `أكاديمية اقرأ التعليمية 🌿`,
        "",
        `📄 *رابط عرض وتحميل الشهادة (PDF):*`,
        targetUrl,
      ].filter(Boolean).join("\n");
      const waHref = `https://wa.me/?text=${encodeURIComponent(waMsg)}`;
      const w = window.open(waHref, "_blank", "noopener");
      if (!w) window.location.href = waHref;
      toast("✅ تم فتح واتساب مع رابط الشهادة (PDF) — اختر المحادثة وأرسلها");
    });

    document.getElementById("clb-download-pdf")?.addEventListener("click", async () => {
      const btn = document.getElementById("clb-download-pdf");
      if (btn) { btn.disabled = true; btn.textContent = "⏳ جارٍ الحفظ…"; }
      try {
        await prepPromise;
        if (readyPdfFile) {
          triggerDirectBlobOrServerDl(readyPdfFile, pdfFname, readyPdfDlUrl || "", "✅ تم حفظ الشهادة بصيغة PDF على جهازك");
          return;
        }
        toast("تعذّر تجهيز PDF — جرّب حفظ الصورة", true);
      } catch (_) {
        toast("تعذّر حفظ PDF — جرّب حفظ الصورة", true);
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = "📄 حفظ PDF"; }
      }
    });

    document.getElementById("clb-download")?.addEventListener("click", async () => {
      const btn = document.getElementById("clb-download");
      if (btn) { btn.disabled = true; btn.textContent = "⏳ جارٍ الحفظ…"; }
      try {
        await prepPromise;
        if (readyOrigBlob) {
          triggerDirectBlobOrServerDl(readyOrigBlob, readyOrigName, absImgDlUrl, "✅ تم حفظ صورة الشهادة على جهازك");
          return;
        }
        const a = document.createElement("a");
        a.href = absImgDlUrl;
        a.download = readyOrigName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        toast("✅ تم حفظ صورة الشهادة على جهازك");
      } catch (_) {
        toast("تعذّر الحفظ — يمكنك تصوير الشاشة مباشرة", true);
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = "🖼️ حفظ صورة"; }
      }
    });
  }

  function buildStudentAchievementWhatsAppText(student, liveData, teacherObj) {
    const ld = liveData || {};
    const track = String(ld.track || "حفظ القرآن الكريم").trim();
    const currentSpot = String(ld.currentSpot || "").trim();
    const juzCompleted = Array.from(new Set(
      (Array.isArray(ld.juzCompleted) ? ld.juzCompleted : [])
        .map(Number)
        .filter(n => Number.isFinite(n) && n >= 1 && n <= 30)
    )).sort((x, y) => x - y);
    const traits = (Array.isArray(ld.traits) ? ld.traits : []).map(x => String(x || "").trim()).filter(Boolean);
    const newMilestone = String(ld.newMilestone || "").trim();
    const savedMilestones = Array.isArray(ld.milestones) ? ld.milestones.filter(m => m && m.label) : [];
    const notes = String(ld.notes || "").trim();

    const isFem = teacherObj?.gender === "female";
    const rawTN = String(teacherObj?.name || "").trim();
    const tLabel = rawTN
      ? (/^(?:المعلمة|المعلم|الأستاذة|الأستاذ)\s+/.test(rawTN) ? rawTN : `${isFem ? "المعلمة" : "المعلم"}: ${rawTN}`)
      : "";
    const dateNice = state.today ? formatArabicDayDate(state.today) : "";

    const lines = [
      "السلام عليكم ورحمة الله وبركاته 🌿",
      `🏆 تقرير إنجاز الطالب/ة: *${String(student?.name || "").trim()}*`,
      "أكاديمية اقرأ لتعليم القرآن الكريم واللغة العربية",
    ];
    if (dateNice) lines.push(`📅 ${dateNice}`);
    if (tLabel) lines.push(`👤 ${tLabel}`);
    lines.push("━━━━━━━━━━━━━━━━");
    if (track) lines.push(`📘 *المسار:* ${track}`);
    if (currentSpot) lines.push(`📍 *ما تم الوصول إليه:* ${currentSpot}`);

    if (newMilestone) {
      lines.push(`✨ *الإنجاز:* ${newMilestone}`);
    } else if (savedMilestones.length) {
      const latest = savedMilestones.slice(-3).reverse();
      if (latest.length === 1) {
        const m = latest[0];
        lines.push(`✨ *الإنجاز:* ${m.label}${m.date ? ` (${m.date})` : ""}`);
      } else {
        lines.push("✨ *أحدث الإنجازات:*");
        latest.forEach(m => {
          lines.push(`• ${m.label}${m.date ? ` (${m.date})` : ""}`);
        });
      }
    }

    if (juzCompleted.length) {
      const cnt = juzCompleted.length;
      const unit = cnt === 1 ? "جزء" : (cnt === 2 ? "جزءان" : (cnt <= 10 ? "أجزاء" : "جزء"));
      lines.push(`🏅 *الأجزاء المنجزة:* ${cnt} ${unit} (${juzCompleted.join("، ")})`);
    }
    const surahSum = buildSurahProgressSummary(ld.completedSurahs, juzCompleted);
    if (surahSum.length) {
      lines.push("📖 *السور المنجزة:*");
      surahSum.forEach(s => lines.push(`• ${s}`));
    }
    if (traits.length) {
      lines.push(`⭐ *التميّز والالتزام:* ${traits.join(" · ")}`);
    }
    const sessActs = (Array.isArray(ld.sessionActivities) ? ld.sessionActivities : []).map(x => String(x || "").trim()).filter(Boolean);
    if (sessActs.length) {
      lines.push("🎯 *أنشطة ومهارات إضافية في الحصص:*");
      sessActs.forEach(a => lines.push(`• ${a}`));
    }
    if (notes) {
      lines.push(`📝 *ملاحظة ${isFem ? "المعلمة" : "المعلم"}:* ${notes}`);
    }
    lines.push("━━━━━━━━━━━━━━━━");
    lines.push("🤝 للمتابعة والاستفسار يُرجى التواصل مع إدارة أكاديمية اقرأ");
    lines.push("بارك الله فيهم وزادهم علماً وإتقاناً 🤍");
    return lines.join("\n");
  }

  function wrapCanvasTextLines(ctx, text, maxWidth, maxLines = 8) {
    const raw = String(text || "").trim();
    if (!raw) return [];
    const paras = raw.split(/\n+/);
    const out = [];
    for (const para of paras) {
      const words = para.trim().split(/\s+/).filter(Boolean);
      if (!words.length) continue;
      let line = "";
      for (const w of words) {
        const test = line ? `${line} ${w}` : w;
        if (ctx.measureText(test).width <= maxWidth || !line) {
          line = test;
        } else {
          out.push(line);
          if (out.length >= maxLines) return out;
          line = w;
        }
      }
      if (line) {
        out.push(line);
        if (out.length >= maxLines) return out;
      }
    }
    return out;
  }

  function drawRoundedRectPath(ctx, x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.lineTo(x + w - rad, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
    ctx.lineTo(x + w, y + h - rad);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
    ctx.lineTo(x + rad, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
    ctx.lineTo(x, y + rad);
    ctx.quadraticCurveTo(x, y, x + rad, y);
    ctx.closePath();
  }

  async function generateStudentAchievementPdf(student, liveData, teacherObj) {
    if (document.fonts && document.fonts.ready) {
      try { await document.fonts.ready; } catch (_) {}
    }
    const ld = liveData || {};
    const track = String(ld.track || "حفظ القرآن الكريم").trim();
    const currentSpot = String(ld.currentSpot || "").trim();
    const juzCompleted = Array.from(new Set(
      (Array.isArray(ld.juzCompleted) ? ld.juzCompleted : [])
        .map(Number)
        .filter(n => Number.isFinite(n) && n >= 1 && n <= 30)
    )).sort((x, y) => x - y);
    const juzSet = new Set(juzCompleted);
    const pdfSurahText = buildSurahProgressSummary(ld.completedSurahs, juzCompleted).join("  ·  ");
    const traits = (Array.isArray(ld.traits) ? ld.traits : []).map(x => String(x || "").trim()).filter(Boolean);
    const newMilestone = String(ld.newMilestone || "").trim();
    const savedMilestones = (Array.isArray(ld.milestones) ? ld.milestones : []).filter(m => m && m.label);
    const notes = String(ld.notes || "").trim();

    const allMilestones = [];
    if (newMilestone) {
      allMilestones.push({ label: newMilestone, date: state.today || "اليوم", isFresh: true });
    }
    for (const m of savedMilestones.slice().reverse()) {
      if (allMilestones.length >= 5) break;
      if (newMilestone && m.label === newMilestone && m.date === state.today) continue;
      allMilestones.push({ label: m.label, date: m.date || "", isFresh: false });
    }

    const isFem = teacherObj?.gender === "female";
    const rawTN = String(teacherObj?.name || "").trim();
    const tRole = isFem ? "المعلمة" : "المعلم";
    const tNameClean = rawTN.replace(/^(?:المعلمة|المعلم)\s+/, "").trim() || rawTN || "أكاديمية اقرأ";
    const dateNice = state.today ? formatArabicDayDate(state.today) : "";

    const loadImg = src => new Promise(res => {
      const im = new Image();
      im.crossOrigin = "anonymous";
      im.onload = () => res(im);
      im.onerror = () => res(null);
      im.src = src;
    });
    const [logoImg, sealImg] = await Promise.all([loadImg("/logo-clean.png"), loadImg("/seal-clean.png")]);

    const W = 1240, H = 1754;
    const cv = document.createElement("canvas");
    cv.width = W; cv.height = H;
    const ctx = cv.getContext("2d");

    // Background
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, W, H);

    // Outer Executive Double Frame
    ctx.strokeStyle = "#0D4A3A";
    ctx.lineWidth = 4;
    ctx.strokeRect(24, 24, W - 48, H - 48);
    ctx.strokeStyle = "#C79B46";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(34, 34, W - 68, H - 68);

    // Header Band
    ctx.fillStyle = "#0D4A3A";
    ctx.fillRect(36, 36, W - 72, 198);
    ctx.fillStyle = "#C79B46";
    ctx.fillRect(36, 234, W - 72, 8);

    if (logoImg) {
      ctx.save();
      ctx.beginPath(); ctx.arc(W - 122, 135, 62, 0, Math.PI * 2); ctx.closePath();
      ctx.fillStyle = "#FFFFFF"; ctx.fill(); ctx.clip();
      ctx.drawImage(logoImg, W - 180, 77, 116, 116);
      ctx.restore();
    }

    ctx.direction = "rtl";
    ctx.textAlign = "right";
    ctx.fillStyle = "#FFFFFF";
    ctx.font = "900 40px Tajawal, sans-serif";
    ctx.fillText("تقرير الإنجاز والمستوى التعليمي", W - 208, 118);
    ctx.fillStyle = "#F5E2B8";
    ctx.font = "700 25px Tajawal, sans-serif";
    ctx.fillText("أكاديمية اقرأ لتعليم القرآن الكريم واللغة العربية", W - 208, 165);
    ctx.fillStyle = "#D5EDE4";
    ctx.font = "600 21px Tajawal, sans-serif";
    ctx.fillText("تقرير تربوي تفصيلي لمتابعة مستوى الطالب مع ولي الأمر والإدارة", W - 208, 206);

    // Date pill on top-left of header
    if (dateNice) {
      drawRoundedRectPath(ctx, 64, 88, 290, 56, 14);
      ctx.fillStyle = "rgba(255,255,255,0.13)";
      ctx.fill();
      ctx.strokeStyle = "rgba(245,226,184,0.55)";
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = "#F5E2B8";
      ctx.font = "700 21px Tajawal, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(dateNice, 64 + 145, 124, 270);
    }

    const PAD = 64;
    const CW = W - PAD * 2;
    let y = 268;

    // 1) Student & Teacher Identity Card
    const idH = 148;
    drawRoundedRectPath(ctx, PAD, y, CW, idH, 16);
    ctx.fillStyle = "#F4F9F6";
    ctx.fill();
    ctx.strokeStyle = "#C7DFD3";
    ctx.lineWidth = 2;
    ctx.stroke();
    // Right emerald accent stripe
    ctx.fillStyle = "#0D4A3A";
    drawRoundedRectPath(ctx, PAD + CW - 10, y + 14, 10, idH - 28, 5);
    ctx.fill();

    ctx.textAlign = "right";
    ctx.fillStyle = "#52665E";
    ctx.font = "700 20px Tajawal, sans-serif";
    ctx.fillText("اسم الطالب/ة", PAD + CW - 34, y + 40);
    ctx.fillStyle = "#0D4A3A";
    ctx.font = "900 32px Tajawal, sans-serif";
    ctx.fillText(String(student?.name || ""), PAD + CW - 34, y + 82, CW * 0.56);

    ctx.fillStyle = "#1F4A3D";
    ctx.font = "700 22px Tajawal, sans-serif";
    ctx.fillText(`${tRole}: ${tNameClean}`, PAD + CW - 34, y + 124, CW * 0.56);

    // Track pill on left side of Identity Card
    const trackBoxW = 380;
    drawRoundedRectPath(ctx, PAD + 26, y + 32, trackBoxW, 84, 14);
    ctx.fillStyle = "#FFFFFF";
    ctx.fill();
    ctx.strokeStyle = "#DFC47B";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.textAlign = "center";
    ctx.fillStyle = "#8A6216";
    ctx.font = "700 18px Tajawal, sans-serif";
    ctx.fillText("المسار التعليمي", PAD + 26 + trackBoxW / 2, y + 62);
    ctx.fillStyle = "#0D4A3A";
    ctx.font = "800 24px Tajawal, sans-serif";
    ctx.fillText(track, PAD + 26 + trackBoxW / 2, y + 98, trackBoxW - 24);

    y += idH + 22;

    // 2) Current Spot Card
    ctx.font = "700 24px Tajawal, sans-serif";
    const spotText = currentSpot || "يسير الطالب/ة بانتظام ضمن المنهج المقرّر في المسار التعليمي";
    const spotLines = wrapCanvasTextLines(ctx, spotText, CW - 60, 3);
    const spotH = 66 + spotLines.length * 36 + 18;
    drawRoundedRectPath(ctx, PAD, y, CW, spotH, 14);
    ctx.fillStyle = "#FFFFFF";
    ctx.fill();
    ctx.strokeStyle = "#D6E6DE";
    ctx.lineWidth = 1.8;
    ctx.stroke();

    ctx.textAlign = "right";
    ctx.fillStyle = "#0D4A3A";
    ctx.font = "800 23px Tajawal, sans-serif";
    ctx.fillText("ما تم الوصول إليه حالياً في المنهج", PAD + CW - 28, y + 40);
    ctx.fillStyle = "#163028";
    ctx.font = "700 24px Tajawal, sans-serif";
    spotLines.forEach((ln, idx) => {
      ctx.fillText(ln, PAD + CW - 28, y + 82 + idx * 36, CW - 56);
    });
    y += spotH + 20;

    // 3) Completed Juz Visual Progress Map (1..30)
    const juzCardH = 228;
    drawRoundedRectPath(ctx, PAD, y, CW, juzCardH, 14);
    ctx.fillStyle = "#FAFDFB";
    ctx.fill();
    ctx.strokeStyle = "#D6E6DE";
    ctx.lineWidth = 1.8;
    ctx.stroke();

    ctx.textAlign = "right";
    ctx.fillStyle = "#0D4A3A";
    ctx.font = "800 23px Tajawal, sans-serif";
    ctx.fillText("الأجزاء المنجزة في القرآن الكريم", PAD + CW - 28, y + 40);

    // Count chip on left
    const pct = Math.round((juzCompleted.length / 30) * 100);
    const chipLabel = `${juzCompleted.length} / 30 جزء (${pct}%)`;
    drawRoundedRectPath(ctx, PAD + 26, y + 14, 240, 38, 19);
    ctx.fillStyle = juzCompleted.length ? "#FEF3C7" : "#F1F5F9";
    ctx.fill();
    ctx.strokeStyle = juzCompleted.length ? "#D4AF37" : "#CBD5E1";
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.textAlign = "center";
    ctx.fillStyle = juzCompleted.length ? "#92400E" : "#64748B";
    ctx.font = "800 20px Tajawal, sans-serif";
    ctx.fillText(chipLabel, PAD + 26 + 120, y + 40);

    // Progress bar
    const pbX = PAD + 28, pbY = y + 62, pbW = CW - 56, pbH = 14;
    drawRoundedRectPath(ctx, pbX, pbY, pbW, pbH, 7);
    ctx.fillStyle = "#E2ECE7";
    ctx.fill();
    if (juzCompleted.length > 0) {
      const fillW = Math.max(18, Math.round((juzCompleted.length / 30) * pbW));
      drawRoundedRectPath(ctx, pbX + pbW - fillW, pbY, fillW, pbH, 7);
      ctx.fillStyle = "#0D4A3A";
      ctx.fill();
    }

    // 2 rows x 15 pills (RTL: 1..15 right-to-left on row 1, 16..30 on row 2)
    const colsJ = 15;
    const gapJ = 8;
    const cellW = Math.floor((pbW - gapJ * (colsJ - 1)) / colsJ);
    const cellH = 54;
    for (let j = 1; j <= 30; j++) {
      const row = j <= 15 ? 0 : 1;
      const col = (j - 1) % 15;
      const cx = pbX + pbW - (col + 1) * cellW - col * gapJ;
      const cy = y + 92 + row * (cellH + 10);
      const done = juzSet.has(j);
      drawRoundedRectPath(ctx, cx, cy, cellW, cellH, 10);
      ctx.fillStyle = done ? "#0D4A3A" : "#F1F5F9";
      ctx.fill();
      ctx.strokeStyle = done ? "#C79B46" : "#DCE4E0";
      ctx.lineWidth = done ? 2 : 1.2;
      ctx.stroke();
      ctx.textAlign = "center";
      ctx.fillStyle = done ? "#FFFFFF" : "#64748B";
      ctx.font = done ? "900 21px Tajawal, sans-serif" : "700 20px Tajawal, sans-serif";
      ctx.fillText(done ? `✓${j}` : String(j), cx + cellW / 2, cy + 35);
    }
    y += juzCardH + 20;

    // 3b) v161: Surahs memorized inside each Juz (partial progress)
    if (pdfSurahText) {
      ctx.font = "700 21px Tajawal, sans-serif";
      const sLines = wrapCanvasTextLines(ctx, pdfSurahText, CW - 64, 2);
      const sCardH = 58 + sLines.length * 34 + 12;
      drawRoundedRectPath(ctx, PAD, y, CW, sCardH, 14);
      ctx.fillStyle = "#F4FBF7";
      ctx.fill();
      ctx.strokeStyle = "#BFE3D0";
      ctx.lineWidth = 1.8;
      ctx.stroke();
      ctx.textAlign = "right";
      ctx.fillStyle = "#0D4A3A";
      ctx.font = "800 23px Tajawal, sans-serif";
      ctx.fillText("السور المنجزة داخل الأجزاء", PAD + CW - 28, y + 40);
      ctx.fillStyle = "#163028";
      ctx.font = "700 21px Tajawal, sans-serif";
      sLines.forEach((ln, idx) => ctx.fillText(ln, PAD + CW - 28, y + 78 + idx * 34, CW - 56));
      y += sCardH + 20;
    }

    // 4) Traits & Strengths Section (if any)
    if (traits.length) {
      ctx.font = "800 20px Tajawal, sans-serif";
      const chipRows = [];
      let curRow = [];
      let curW = 0;
      const maxRowW = CW - 56;
      for (const tr of traits) {
        const lbl = `★ ${tr}`;
        const tw = Math.min(maxRowW, Math.ceil(ctx.measureText(lbl).width) + 34);
        if (curRow.length && curW + tw + 10 > maxRowW) {
          chipRows.push(curRow);
          curRow = [];
          curW = 0;
        }
        curRow.push({ lbl, tw });
        curW += tw + 10;
      }
      if (curRow.length) chipRows.push(curRow);
      const visibleRows = chipRows.slice(0, pdfSurahText ? 2 : 3);
      const trCardH = 62 + visibleRows.length * 50 + 14;
      drawRoundedRectPath(ctx, PAD, y, CW, trCardH, 14);
      ctx.fillStyle = "#FFFFFF";
      ctx.fill();
      ctx.strokeStyle = "#E9D8A6";
      ctx.lineWidth = 1.8;
      ctx.stroke();

      ctx.textAlign = "right";
      ctx.fillStyle = "#92400E";
      ctx.font = "800 23px Tajawal, sans-serif";
      ctx.fillText("صفات التميّز والالتزام والأخلاق", PAD + CW - 28, y + 40);

      visibleRows.forEach((row, rIdx) => {
        let rx = PAD + CW - 28;
        const ry = y + 58 + rIdx * 50;
        row.forEach(ch => {
          rx -= ch.tw;
          drawRoundedRectPath(ctx, rx, ry, ch.tw, 40, 20);
          ctx.fillStyle = "#FFFBEB";
          ctx.fill();
          ctx.strokeStyle = "#D4AF37";
          ctx.lineWidth = 1.6;
          ctx.stroke();
          ctx.textAlign = "center";
          ctx.fillStyle = "#78350F";
          ctx.font = "800 19px Tajawal, sans-serif";
          ctx.fillText(ch.lbl, rx + ch.tw / 2, ry + 27, ch.tw - 14);
          rx -= 10;
        });
      });
      y += trCardH + 20;
    }

    // 5) Milestones / Key Achievements Section
    if (allMilestones.length) {
      const shownM = allMilestones.slice(0, pdfSurahText ? 3 : 4);
      const mCardH = 62 + shownM.length * 46 + 14;
      drawRoundedRectPath(ctx, PAD, y, CW, mCardH, 14);
      ctx.fillStyle = "#FFFFFF";
      ctx.fill();
      ctx.strokeStyle = "#D6E6DE";
      ctx.lineWidth = 1.8;
      ctx.stroke();

      ctx.textAlign = "right";
      ctx.fillStyle = "#0D4A3A";
      ctx.font = "800 23px Tajawal, sans-serif";
      ctx.fillText("أبرز الإنجازات والمحطات المميّزة", PAD + CW - 28, y + 40);

      shownM.forEach((m, idx) => {
        const my = y + 60 + idx * 46;
        drawRoundedRectPath(ctx, PAD + 24, my, CW - 48, 38, 10);
        ctx.fillStyle = idx === 0 ? "#ECFDF5" : "#F8FAF9";
        ctx.fill();
        ctx.textAlign = "right";
        ctx.fillStyle = "#0F2B23";
        ctx.font = idx === 0 ? "800 21px Tajawal, sans-serif" : "700 20px Tajawal, sans-serif";
        ctx.fillText(`✦  ${m.label}`, PAD + CW - 40, my + 26, CW - 230);
        if (m.date) {
          ctx.textAlign = "left";
          ctx.fillStyle = "#64748B";
          ctx.font = "700 18px Tajawal, sans-serif";
          ctx.fillText(m.date, PAD + 40, my + 26);
        }
      });
      y += mCardH + 20;
    }

    // 6) Detailed Teacher Notes Box (fills comfortably above footer)
    const footerTopY = H - 305;
    const availForNotes = footerTopY - y - 18;
    const sessActs = (Array.isArray(ld.sessionActivities) ? ld.sessionActivities : []).map(x => String(x || "").trim()).filter(Boolean);
    const actsLine = sessActs.length ? `أنشطة ومهارات مضافة: ${sessActs.join(" · ")}` : "";
    const baseNotesText = notes || (sessActs.length ? "يسير الطالب/ة بخطى طيبة وموفّقة بحمد الله، مع تفعيل الأنشطة التعليمية الداعمة في الحصة." : "يسير الطالب/ة بخطى طيبة وموفّقة بحمد الله، ونشكر لولي الأمر حرصه ومتابعته الكريمة. نسأل الله دوام التوفيق والثبات والإتقان.");
    const notesText = actsLine ? `${actsLine}\n${baseNotesText}` : baseNotesText;
    ctx.font = "700 22px Tajawal, sans-serif";
    const maxNoteLines = Math.max(2, Math.min(6, Math.floor((availForNotes - 76) / 34)));
    const noteLines = wrapCanvasTextLines(ctx, notesText, CW - 70, maxNoteLines);
    const notesH = Math.min(Math.max(124, 66 + noteLines.length * 34 + 22), Math.max(124, availForNotes));

    drawRoundedRectPath(ctx, PAD, y, CW, notesH, 14);
    ctx.fillStyle = "#FFFDF7";
    ctx.fill();
    ctx.strokeStyle = "#E5D3A3";
    ctx.lineWidth = 1.8;
    ctx.stroke();
    ctx.fillStyle = "#C79B46";
    drawRoundedRectPath(ctx, PAD + CW - 10, y + 14, 10, notesH - 28, 5);
    ctx.fill();

    ctx.textAlign = "right";
    ctx.fillStyle = "#8A6216";
    ctx.font = "800 23px Tajawal, sans-serif";
    ctx.fillText(`تقرير وملاحظات ${tRole} حول وضع الطالب ومستواه`, PAD + CW - 32, y + 40);
    ctx.fillStyle = "#1E293B";
    ctx.font = "700 22px Tajawal, sans-serif";
    noteLines.forEach((ln, idx) => {
      ctx.fillText(ln, PAD + CW - 32, y + 80 + idx * 34, CW - 64);
    });

    // 7) Management Follow-up Banner + Seal + Signature
    const bannerY = H - 295;
    drawRoundedRectPath(ctx, PAD, bannerY, CW, 62, 12);
    ctx.fillStyle = "#ECFDF5";
    ctx.fill();
    ctx.strokeStyle = "#A7F3D0";
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.textAlign = "center";
    ctx.fillStyle = "#0D4A3A";
    ctx.font = "800 21px Tajawal, sans-serif";
    ctx.fillText("للمتابعة والاستفسار حول مستوى الطالب وتقدّمه، يسعدنا تواصلكم مع إدارة أكاديمية اقرأ التعليمية", W / 2, bannerY + 39, CW - 36);

    const sigY = bannerY + 78;
    if (sealImg) {
      ctx.drawImage(sealImg, PAD + 26, sigY, 132, 132);
    }
    ctx.textAlign = "right";
    ctx.fillStyle = "#0D4A3A";
    ctx.font = "900 26px Tajawal, sans-serif";
    ctx.fillText("إدارة أكاديمية اقرأ التعليمية", PAD + CW - 20, sigY + 56);
    ctx.fillStyle = "#52665E";
    ctx.font = "700 21px Tajawal, sans-serif";
    ctx.fillText("بارك الله فيهم وزادهم علماً وإتقاناً وثباتاً", PAD + CW - 20, sigY + 96);

    // Bottom micro-footer
    ctx.textAlign = "center";
    ctx.fillStyle = "#64748B";
    ctx.font = "600 18px Tajawal, sans-serif";
    ctx.fillText("أكاديمية اقرأ لتعليم القرآن الكريم واللغة العربية • تقرير إنجاز تربوي خاص بولي الأمر", W / 2, H - 52);

    const jpgDataUrl = cv.toDataURL("image/jpeg", 0.92);
    const jpgBytes = dataUrlToUint8(jpgDataUrl);
    const pdfBytes = buildPdfFromJpegs([{ bytes: jpgBytes, widthPx: W, heightPx: H }]);
    const dateTag = String(state.today || "latest").replace(/[^0-9-]/g, "");
    const sidTag = String(student?.id || "stu").replace(/[^a-zA-Z0-9]/g, "").slice(-6) || "iqra";
    const pdfFname = `Iqra-Achievement-${dateTag}-${sidTag}.pdf`;
    const imgFname = `Iqra-Achievement-${dateTag}-${sidTag}.jpg`;
    const pdfFile = new File([pdfBytes], pdfFname, { type: "application/pdf" });
    const imgFile = new File([jpgBytes], imgFname, { type: "image/jpeg" });
    const previewUrl = URL.createObjectURL(new Blob([jpgBytes], { type: "image/jpeg" }));
    return { pdfFile, pdfBytes, pdfFname, imgFile, imgFname, previewUrl };
  }

  function openStudentAchievementPdfPreview(student, liveData, teacherObj, onBack = null) {
    const waTextBase = buildStudentAchievementWhatsAppText(student, liveData, teacherObj);
    toast("⏳ جاري تجهيز تقرير إنجاز الطالب PDF…");
    generateStudentAchievementPdf(student, liveData, teacherObj).then(({ pdfFile, pdfBytes, pdfFname, imgFile, imgFname, previewUrl }) => {
      let hostedInfo = null;
      const hostPromise = ensureHostedReportUrl(pdfFile, pdfBytes, pdfFname, "application/pdf")
        .then(info => { hostedInfo = info; return info; })
        .catch(() => null);
      const getHosted = () => hostedInfo ? Promise.resolve(hostedInfo) : hostPromise;
      const inApp = isInAppWebView();
      const savedPhone = String(student?.parentPhone || "").trim();
      const buildWaUrlWithPdf = (info) => {
        const rawP = (document.getElementById("hf-pdf-parent-phone")?.value || "").trim();
        const digits = normalizeWaPhoneDigits(rawP);
        const fullText = info && info.absUrl
          ? `${waTextBase}\n\n📄 *نسخة التقرير الرسمي (PDF):*\n${info.absUrl}`
          : waTextBase;
        return digits && digits.length >= 8
          ? `https://wa.me/${digits}?text=${encodeURIComponent(fullText)}`
          : `https://wa.me/?text=${encodeURIComponent(fullText)}`;
      };
      const openWaHref = (url) => {
        const w = window.open(url, "_blank", "noopener");
        if (!w) window.location.href = url;
      };

      openModal(`
        <div class="modal-head">
          <div>
            <h3 class="modal-title">📄 تقرير إنجاز الطالب PDF — ${esc(student.name)}</h3>
            <div class="field-hint">تقرير رسمي للأهل بدون ذكر الحصص أو الاشتراكات — إرسال فوري عبر واتساب</div>
          </div>
          <button type="button" class="icon-close" data-close-modal aria-label="إغلاق">✕</button>
        </div>
        <div class="modal-body" style="padding:12px;display:flex;flex-direction:column;gap:10px;">
          ${inApp ? `<div style="background:#FFFBEB;border:1px solid #FDE68A;color:#92400E;border-radius:10px;padding:8px 10px;font-size:12.5px;line-height:1.55;">💡 فاتح المنصة من داخل متصفح الواتساب؟ اضغط <strong>«💬 إرسال نسخة PDF على واتساب فوراً»</strong> وسيصل التقرير مباشرة لولي الأمر (أو افتح الصفحة في Chrome/Safari لإرفاق الملف نفسه).</div>` : ""}
          <div style="background:#F8FAFC;border:1px solid #E2E8F0;border-radius:10px;padding:8px 10px;">
            <label for="hf-pdf-parent-phone" style="display:block;font-size:12.5px;font-weight:800;color:#0D4A3A;margin-bottom:4px;">📱 رقم واتساب ولي الأمر (اختياري)</label>
            <input type="tel" id="hf-pdf-parent-phone" dir="ltr" value="${esc(savedPhone)}" placeholder="07XXXXXXXX أو اتركه فارغاً للاختيار من واتساب" style="width:100%;padding:8px 10px;border:1px solid #CBD5E1;border-radius:8px;font-size:14px;background:#fff;" />
          </div>
          <div style="display:flex;flex-direction:column;gap:7px;">
            <button type="button" id="hf-pdf-share-wa" class="btn sdm-wa-btn btn-block" style="font-size:14.5px;padding:12px 10px;font-weight:900;">📤 إرسال ملف PDF على واتساب فوراً</button>
            <button type="button" id="hf-pdf-wa-link" class="btn btn-gold btn-block" style="font-size:13.5px;padding:10px;font-weight:800;">💬 إرسال رابط PDF مباشرة لواتساب (يعمل في كل الأجهزة)</button>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:7px;">
              <button type="button" id="hf-pdf-dl" class="btn btn-primary btn-sm" style="justify-content:center;padding:9px 8px;">📥 تنزيل PDF على الجهاز</button>
              <button type="button" id="hf-pdf-img" class="btn btn-soft-green btn-sm" style="justify-content:center;padding:9px 8px;">🖼️ مشاركة / حفظ كصورة</button>
            </div>
          </div>
          <div style="background:#F1F5F9;border:1px solid #CBD5E1;border-radius:12px;padding:8px;">
            <img src="${previewUrl}" alt="معاينة تقرير إنجاز الطالب" style="width:100%;height:auto;border-radius:8px;box-shadow:0 2px 10px rgba(0,0,0,.12);display:block;" />
          </div>
          <div class="modal-foot">
            ${onBack ? `<button type="button" id="hf-pdf-back" class="btn btn-outline" style="flex:1;justify-content:center;">↩️ رجوع لتعديل الإنجاز</button>` : ""}
            <button type="button" class="btn btn-primary" data-close-modal>إغلاق</button>
          </div>
        </div>
      `);

      document.getElementById("hf-pdf-share-wa")?.addEventListener("click", async () => {
        const caption = `تقرير إنجاز الطالب/ة ${student.name} — أكاديمية اقرأ التعليمية 🌿`;
        if (!inApp && navigator.share && navigator.canShare && navigator.canShare({ files: [pdfFile] })) {
          try {
            await navigator.share({ files: [pdfFile], title: `تقرير إنجاز ${student.name}`, text: caption });
            toast("✅ تمت مشاركة ملف التقرير PDF بنجاح!");
            return;
          } catch (e) {
            if (e && e.name === "AbortError") return;
          }
        }
        const info = await getHosted();
        if (info && info.absUrl) {
          openWaHref(buildWaUrlWithPdf(info));
          toast("✅ تم إنشاء نسخة PDF وفتح واتساب للإرسال فوراً!");
        } else {
          openWaHref(buildWaUrlWithPdf(null));
          triggerDirectBlobOrServerDl(pdfFile, pdfFname, "", "⚠️ تعذّر رفع رابط مباشر — تم فتح واتساب بالملخص ومحاولة تنزيل الملف");
        }
      });

      document.getElementById("hf-pdf-wa-link")?.addEventListener("click", async () => {
        const btn = document.getElementById("hf-pdf-wa-link");
        if (hostedInfo && hostedInfo.absUrl) {
          openWaHref(buildWaUrlWithPdf(hostedInfo));
          toast("✅ تم فتح واتساب بنسخة PDF جاهزة للإرسال!");
          return;
        }
        if (btn) { btn.disabled = true; btn.textContent = "⏳ جاري تجهيز رابط التقرير…"; }
        const info = await getHosted();
        if (btn) { btn.disabled = false; btn.textContent = "💬 إرسال رابط PDF مباشرة لواتساب (يعمل في كل الأجهزة)"; }
        if (info && info.absUrl) {
          openWaHref(buildWaUrlWithPdf(info));
          toast("✅ تم فتح واتساب بنسخة PDF جاهزة للإرسال!");
        } else {
          toast("تعذّر تجهيز رابط التقرير، يرجى المحاولة مرة أخرى", true);
        }
      });

      document.getElementById("hf-pdf-dl")?.addEventListener("click", async () => {
        const info = await getHosted();
        if (info && info.absDlUrl) {
          triggerDirectBlobOrServerDl(pdfFile, pdfFname, info.absDlUrl, "✅ جاري تنزيل ملف التقرير PDF على جهازك (مجلد التنزيلات)!");
        } else if (!inApp) {
          triggerDirectBlobOrServerDl(pdfFile, pdfFname, "", "✅ جاري تنزيل ملف التقرير PDF على جهازك!");
        } else {
          toast("لتنزيل الملف على الهاتف افتح الصفحة في Chrome/Safari أو استخدم زر واتساب أعلاه", true);
        }
      });

      document.getElementById("hf-pdf-img")?.addEventListener("click", async () => {
        if (!inApp && navigator.share && navigator.canShare && navigator.canShare({ files: [imgFile] })) {
          try {
            await navigator.share({ files: [imgFile], title: `تقرير إنجاز ${student.name}` });
            toast("✅ تمت مشاركة صورة التقرير بنجاح!");
            return;
          } catch (e) {
            if (e && e.name === "AbortError") return;
          }
        }
        let imgHosted = "";
        if (inApp || isIosDevice()) {
          try {
            const h = await ensureHostedReportUrl(imgFile, null, imgFname, "image/jpeg");
            imgHosted = h.absDlUrl;
          } catch (_) {}
        }
        triggerDirectBlobOrServerDl(imgFile, imgFname, imgHosted, "✅ تم حفظ صورة التقرير — جاهزة للإرسال على واتساب!");
      });

      document.getElementById("hf-pdf-back")?.addEventListener("click", () => {
        if (typeof onBack === "function") onBack();
      });
    }).catch(err => {
      toast(err?.message || "تعذّر تجهيز تقرير الـ PDF", true);
    });
  }

  // === v163: Daily Quran Session Card for Parents (بطاقة الحصة اليومية للأهل) ===
  // CLIENT_02 — structured Tajweed topics taught in the session. The list is the
  // academy's common syllabus set (الإظهار، الإدغام، الإقلاب، الإخفاء، أحكام الميم
  // الساكنة، المدود، القلقلة…); free-text notes remain available for anything else.
  const TAJWEED_TOPICS = [
    { key: "izhar", val: "أحكام النون الساكنة والتنوين: الإظهار" },
    { key: "idgham", val: "أحكام النون الساكنة والتنوين: الإدغام" },
    { key: "iqlab", val: "أحكام النون الساكنة والتنوين: الإقلاب" },
    { key: "ikhfa", val: "أحكام النون الساكنة والتنوين: الإخفاء" },
    { key: "meem", val: "أحكام الميم الساكنة (إخفاء وإدغام وإظهار شفوي)" },
    { key: "madd", val: "المدود (المد الطبيعي والمتصل والمنفصل والعارض واللازم)" },
    { key: "qalqala", val: "القلقلة" },
    { key: "ghunna", val: "الغنة" },
    { key: "tafkhim", val: "التفخيم والترقيق" },
    { key: "waqf", val: "الوقف والابتداء" },
    { key: "makharij", val: "مخارج الحروف وصفاتها" },
    { key: "lun", val: "أحكام لام التعريف واللامات" },
  ];
  const SESSION_CARD_ACTIVITIES = [
    { key: "games", val: "تم إعطاء ألعاب تفاعلية", lbl: "🎮 ألعاب تفاعلية", detailLabel: "🎮 تفاصيل اللعبة التفاعلية (اختياري):", placeholder: "مثال: XO / متشابهات / مسابقة…" },
    { key: "stories", val: "تم إعطاء قصص قرآنية وتربوية", lbl: "📖 قصص قرآنية وتربوية", detailLabel: "📖 عنوان أو موضوع القصة (اختياري):", placeholder: "مثال: قصة أصحاب الكهف / قصة نبي…" },
    { key: "tafsir", val: "تم شرح وتفسير الآيات", lbl: "💡 شرح وتفسير الآيات", detailLabel: "💡 الآيات أو موضوع التفسير (اختياري):", placeholder: "مثال: تفسير سورة الملك ١–٥ / معاني المفردات…" },
    { key: "tajweed", val: "تم شرح أحكام التجويد", lbl: "🎙️ شرح أحكام التجويد", detailLabel: "🎙️ موضوع أحكام التجويد (اختياري):", placeholder: "مثال: أحكام النون الساكنة والتنوين / المد المتصل / القلقلة…" },
    { key: "review", val: "تمت مراجعة وتثبيت الحفظ السابق", lbl: "🔄 مراجعة وتثبيت الحفظ", detailLabel: "🔄 تفاصيل المراجعة والتثبيت (اختياري):", placeholder: "مثال: مراجعة آخر ٣ صفحات / تثبيت السور القصيرة…" },
    { key: "adhkar", val: "تم تعليم أذكار وآداب إسلامية", lbl: "🤲 أذكار وآداب إسلامية", detailLabel: "🤲 الأذكار أو الآداب المُعطاة (اختياري):", placeholder: "مثال: حفظنا آداب الطعام / أذكار بعد الصلاة…" },
    { key: "reading", val: "تدريب قراءة وتهجئة", lbl: "✍️ قراءة وتهجئة", detailLabel: "✍️ تفاصيل القراءة والتهجئة (اختياري):", placeholder: "مثال: القاعدة النورانية / تهجئة الحركات…" },
    { key: "challenge", val: "مسابقة وتشجيع وتحفيز", lbl: "🏆 تشجيع وتحفيز", detailLabel: "🏆 تفاصيل التشجيع أو المسابقة (اختياري):", placeholder: "مثال: نجمة التميز / مسابقة حفظ سريع…" },
  ];

  function collectStudentSessionActivities(student) {
    const cards = Array.isArray(student?.sessionCards) ? student.sessionCards : [];
    const out = [];
    const seen = new Set();
    for (const c of cards.slice(0, 8)) {
      const acts = Array.isArray(c?.activities) ? c.activities : [];
      for (const a of acts) {
        const s = String(a || "").trim();
        if (!s || seen.has(s)) continue;
        seen.add(s);
        out.push(s);
        if (out.length >= 8) return out;
      }
    }
    return out;
  }
  function formatQuranRangeAr(item) {
    if (!item || !(Number(item.surah) >= 1 && Number(item.surah) <= 114)) return "";
    const sn = Number(item.surah);
    const name = surahNameAr(sn);
    const maxA = surahAyahCount(sn);
    const f = item.fromAyah ? Number(item.fromAyah) : null;
    const t = item.toAyah ? Number(item.toAyah) : null;
    if (f && t) {
      if (f === 1 && t === maxA) {
        return `سورة ${name} كاملة`;
      }
      if (f === t) return `سورة ${name} — الآية ${AR_DIG(f)}`;
      return `سورة ${name} — من الآية ${AR_DIG(f)} إلى الآية ${AR_DIG(t)}`;
    }
    return `سورة ${name}`;
  }

  function normalizeWaPhoneDigits(raw) {
    const arMap = { "٠":"0","١":"1","٢":"2","٣":"3","٤":"4","٥":"5","٦":"6","٧":"7","٨":"8","٩":"9" };
    let s = String(raw || "").replace(/[٠-٩]/g, d => arMap[d] || d).trim();
    s = s.replace(/[^\d+]/g, "");
    if (s.startsWith("+")) s = s.slice(1);
    if (s.startsWith("00")) s = s.slice(2);
    s = s.replace(/\D/g, "");
    if (/^07\d{8}$/.test(s)) return "962" + s.slice(1);
    return s;
  }

  function buildSessionCardWhatsAppText(card, studentName, teacherObj) {
    const roleLabel = teacherObj?.gender === "female" ? "المعلمة" : "المعلم";
    const tName = teacherObj?.name || card?.teacherName || "";
    const dateStr = card?.date || state.today || "";
    const dateNice = dateStr ? formatArabicDayDate(dateStr) : "";
    const lines = [
      `📖 *بطاقة إنجاز الحصة اليومية — أكاديمية اقرأ التعليمية*`,
      `━━━━━━━━━━━━━━`,
      `👤 *الطالب/ة:* ${studentName || ""}`,
    ];
    if (tName) lines.push(`🎓 *${roleLabel}:* ${tName}`);
    if (dateNice) lines.push(`📅 *التاريخ:* ${dateNice}`);
    const revs = Array.isArray(card?.reviewAchievements) ? card.reviewAchievements.map(formatQuranRangeAr).filter(Boolean) : [];
    const news = Array.isArray(card?.newHifzAchievements) ? card.newHifzAchievements.map(formatQuranRangeAr).filter(Boolean) : [];
    const achs = (!revs.length && !news.length && Array.isArray(card?.achievements)) ? card.achievements.map(formatQuranRangeAr).filter(Boolean) : [];
    if (revs.length || news.length) {
      lines.push("", `✅ *إنجاز اليوم:*`);
      if (revs.length) {
        lines.push(`🔁 *تسميع ومراجعة:*`);
        revs.forEach(txt => lines.push(`• ${txt}`));
      }
      if (news.length) {
        lines.push(`✨ *حفظ جديد:*`);
        news.forEach(txt => lines.push(`• ${txt}`));
      }
    } else if (achs.length) {
      lines.push("", `✅ *إنجاز اليوم (القرآن الكريم):*`);
      achs.forEach(txt => lines.push(`• ${txt}`));
    }
    if (card?.rating) {
      const rEmoji = card.rating === "ممتاز" ? "⭐" : (card.rating === "جيد جداً" ? "👍" : (card.rating === "جيد" ? "👌" : "📖"));
      lines.push("", `${rEmoji} *تقييم الحصة:* ${card.rating}`);
    }
    const acts = Array.isArray(card?.activities) ? card.activities.map(x => String(x || "").trim()).filter(Boolean) : [];
    if (acts.length) {
      lines.push("", `🎯 *أنشطة ومهارات الحصة:*`);
      acts.forEach(a => lines.push(`• ${a}`));
    }
    const hws = Array.isArray(card?.homeworkItems) ? card.homeworkItems.map(formatQuranRangeAr).filter(Boolean) : [];
    const hwTxt = String(card?.homeworkText || "").trim();
    if (hws.length || hwTxt) {
      lines.push("", `📌 *واجب الحصة القادمة:*`);
      if (hws.length) {
        lines.push(`🔁 *مراجعة وتثبيت:*`);
        hws.forEach(txt => lines.push(`• ${txt}`));
      }
      if (hwTxt) lines.push(`• ${hwTxt}`);
    }
    const noteTxt = String(card?.notes || "").trim();
    if (noteTxt) {
      lines.push("", `📝 *ملاحظات ${roleLabel}:*`, noteTxt);
    }
    lines.push("", `━━━━━━━━━━━━━━`, `نسأل الله لأبنائنا دوام التوفيق والثبات والإتقان 🌿`);
    return lines.join("\n");
  }

  function drawCanvasStar(ctx, cx, cy, outerR, innerR, fill, stroke) {
    ctx.save();
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const r = i % 2 === 0 ? outerR : innerR;
      const angle = (Math.PI / 5) * i - Math.PI / 2;
      const x = cx + Math.cos(angle) * r;
      const y = cy + Math.sin(angle) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1.5; ctx.stroke(); }
    ctx.restore();
  }

  function drawCanvasDiamond(ctx, cx, cy, r, fill) {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(cx, cy - r);
    ctx.lineTo(cx + r, cy);
    ctx.lineTo(cx, cy + r);
    ctx.lineTo(cx - r, cy);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.restore();
  }

  async function renderSessionCardPng(card, studentName, teacherObj) {
    try { if (document.fonts && document.fonts.ready) await document.fonts.ready; } catch (_) {}
    const [logoImg, sealImg] = await Promise.all([loadImg("/logo-clean.png"), loadImg("/seal-clean.png")]);

    const roleLabel = teacherObj?.gender === "female" ? "المعلمة" : "المعلم";
    const teacherName = teacherObj?.name || card?.teacherName || "";
    const dateStr = card?.date || state.today || new Date().toISOString().slice(0, 10);
    const dateNice = formatArabicDayDate(dateStr) || dateStr;
    const revs = (Array.isArray(card?.reviewAchievements) ? card.reviewAchievements : []).map(formatQuranRangeAr).filter(Boolean);
    const news = (Array.isArray(card?.newHifzAchievements) ? card.newHifzAchievements : []).map(formatQuranRangeAr).filter(Boolean);
    const achs = (!revs.length && !news.length && Array.isArray(card?.achievements)) ? card.achievements.map(formatQuranRangeAr).filter(Boolean) : [];
    const acts = (Array.isArray(card?.activities) ? card.activities : []).map(x => String(x || "").trim()).filter(Boolean);
    const hws = (Array.isArray(card?.homeworkItems) ? card.homeworkItems : []).map(formatQuranRangeAr).filter(Boolean);
    const hwText = String(card?.homeworkText || "").trim();
    const notesText = String(card?.notes || "").trim();
    const rating = String(card?.rating || "").trim();

    const W = 1080;
    const M = 28; // outer margin
    const PAD = 60; // content horizontal padding
    const CW = W - PAD * 2;

    // Pre-measure wrapped lines cleanly on an offscreen measure canvas
    const mCv = document.createElement("canvas");
    const mCtx = mCv.getContext("2d");
    mCtx.font = "700 24px Tajawal, sans-serif";
    const revWrapped = revs.map(txt => wrapCanvasTextLines(mCtx, txt, CW - 118, 2));
    const newWrapped = news.map(txt => wrapCanvasTextLines(mCtx, txt, CW - 118, 2));
    const achWrapped = achs.map(txt => wrapCanvasTextLines(mCtx, txt, CW - 118, 2));
    mCtx.font = "700 22px Tajawal, sans-serif";
    const actWrapped = acts.map(txt => wrapCanvasTextLines(mCtx, txt, CW - 114, 4));
    mCtx.font = "700 24px Tajawal, sans-serif";
    const hwWrapped = hws.map(txt => wrapCanvasTextLines(mCtx, txt, CW - 108, 2));
    mCtx.font = "700 22px Tajawal, sans-serif";
    const hwExtraLines = hwText ? wrapCanvasTextLines(mCtx, hwText, CW - 76, 4) : [];
    mCtx.font = "600 23px Tajawal, sans-serif";
    const noteLines = notesText ? wrapCanvasTextLines(mCtx, notesText, CW - 76, 9) : [];

    // Calculate dynamic card heights so content ALWAYS fits generously without overflow
    const HEADER_H = 248;
    const ID_H = 132;
    const RATING_H = rating ? 74 : 0;

    let achCardH = 0;
    if (revWrapped.length || newWrapped.length) {
      let innerH = 0;
      if (revWrapped.length) {
        innerH += 44 + revWrapped.reduce((sum, ls) => sum + (ls.length > 1 ? 76 : 54) + 10, 0);
      }
      if (newWrapped.length) {
        if (revWrapped.length) innerH += 12;
        innerH += 44 + newWrapped.reduce((sum, ls) => sum + (ls.length > 1 ? 76 : 54) + 10, 0);
      }
      achCardH = 72 + innerH + 16;
    } else if (achWrapped.length) {
      const rowsH = achWrapped.reduce((sum, ls) => sum + (ls.length > 1 ? 78 : 56) + 12, 0);
      achCardH = 74 + rowsH + 16;
    }

    let actCardH = 0;
    if (actWrapped.length) {
      const rowsH = actWrapped.reduce((sum, ls) => sum + (ls.length <= 1 ? 50 : 22 + ls.length * 30) + 10, 0);
      actCardH = 74 + rowsH + 16;
    }

    let hwCardH = 0;
    if (hwWrapped.length || hwExtraLines.length) {
      const subH = hwWrapped.length ? 44 : 0;
      const rowsH = hwWrapped.reduce((sum, ls) => sum + (ls.length > 1 ? 74 : 54) + 12, 0);
      const extraH = hwExtraLines.length ? (hwExtraLines.length * 34 + 20) : 0;
      hwCardH = 72 + subH + rowsH + extraH + 16;
    }

    let noteCardH = 0;
    if (noteLines.length) {
      noteCardH = 74 + noteLines.length * 36 + 24;
    }

    const FOOTER_H = 176;
    const GAP = 22;

    let totalH = M + HEADER_H + 8 + 26 + ID_H;
    if (RATING_H) totalH += GAP + RATING_H;
    if (achCardH) totalH += GAP + achCardH;
    if (actCardH) totalH += GAP + actCardH;
    if (hwCardH) totalH += GAP + hwCardH;
    if (noteCardH) totalH += GAP + noteCardH;
    totalH += 26 + FOOTER_H + M;
    const H = Math.max(920, Math.round(totalH));

    const cv = document.createElement("canvas");
    cv.width = W;
    cv.height = H;
    const ctx = cv.getContext("2d");
    ctx.direction = "rtl";

    // Outer warm ivory background
    ctx.fillStyle = "#FBF8F1";
    ctx.fillRect(0, 0, W, H);

    // Subtle outer gold double border
    drawRoundedRectPath(ctx, M, M, W - M * 2, H - M * 2, 28);
    ctx.fillStyle = "#FFFDF9";
    ctx.fill();
    ctx.strokeStyle = "#C79B46";
    ctx.lineWidth = 4;
    ctx.stroke();

    drawRoundedRectPath(ctx, M + 10, M + 10, W - (M + 10) * 2, H - (M + 10) * 2, 22);
    ctx.strokeStyle = "rgba(199, 155, 70, 0.35)";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Emerald Hero Header clipped to top rounded corners of inner frame
    ctx.save();
    drawRoundedRectPath(ctx, M + 2, M + 2, W - (M + 2) * 2, H - (M + 2) * 2, 26);
    ctx.clip();

    const hGrad = ctx.createLinearGradient(0, M, W, M + HEADER_H);
    hGrad.addColorStop(0, "#062A20");
    hGrad.addColorStop(0.55, "#0D4A3A");
    hGrad.addColorStop(1, "#146650");
    ctx.fillStyle = hGrad;
    ctx.fillRect(M, M, W - M * 2, HEADER_H);

    // Subtle geometric lattice accent in header
    ctx.save();
    ctx.strokeStyle = "rgba(255, 248, 230, 0.05)";
    ctx.lineWidth = 1.2;
    for (let gx = M - 40; gx < W; gx += 54) {
      ctx.beginPath();
      ctx.moveTo(gx, M);
      ctx.lineTo(gx + 120, M + HEADER_H);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(gx + 120, M);
      ctx.lineTo(gx, M + HEADER_H);
      ctx.stroke();
    }
    ctx.restore();

    // Shimmering gold ribbon under header
    const gRibbon = ctx.createLinearGradient(M, 0, W - M, 0);
    gRibbon.addColorStop(0, "#A97D2A");
    gRibbon.addColorStop(0.5, "#F3D78B");
    gRibbon.addColorStop(1, "#A97D2A");
    ctx.fillStyle = gRibbon;
    ctx.fillRect(M, M + HEADER_H, W - M * 2, 8);
    ctx.restore();

    // Circular Academy Logo medallion on right side (RTL)
    const logoCx = W - M - 94;
    const logoCy = M + HEADER_H / 2;
    if (logoImg) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(logoCx, logoCy, 68, 0, Math.PI * 2);
      ctx.fillStyle = "#FFFFFF";
      ctx.fill();
      ctx.lineWidth = 5;
      ctx.strokeStyle = "#E4C06E";
      ctx.stroke();
      ctx.clip();
      ctx.drawImage(logoImg, logoCx - 51, logoCy - 51, 102, 102);
      ctx.restore();
    }

    // Header Arabic Typography
    const hdrTextRight = logoCx - 86;
    ctx.textAlign = "right";
    ctx.fillStyle = "#F5D98E";
    ctx.font = "800 24px Tajawal, sans-serif";
    ctx.fillText("أكاديمية اقرأ التعليمية", hdrTextRight, M + 74);

    ctx.fillStyle = "#FFFFFF";
    ctx.font = "700 44px Amiri, Tajawal, serif";
    ctx.fillText("بطاقة إنجاز الحصة اليومية", hdrTextRight, M + 144);

    ctx.fillStyle = "#CDEAE0";
    ctx.font = "600 20px Tajawal, sans-serif";
    ctx.fillText("لتعليم القرآن الكريم واللغة العربية  •  متابعة يومية للأهل", hdrTextRight, M + 196);

    // Date pill on far-left of header
    const pillW = 248, pillH = 54, pillX = M + 28, pillY = M + 42;
    drawRoundedRectPath(ctx, pillX, pillY, pillW, pillH, 14);
    ctx.fillStyle = "rgba(255, 255, 255, 0.13)";
    ctx.fill();
    ctx.strokeStyle = "rgba(245, 217, 142, 0.58)";
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.textAlign = "center";
    ctx.fillStyle = "#FFF4D2";
    ctx.font = "700 19px Tajawal, sans-serif";
    ctx.fillText(AR_DIG(dateNice), pillX + pillW / 2, pillY + 34, pillW - 18);

    let y = M + HEADER_H + 8 + 26;

    // 1) Student & Teacher Identity Card
    ctx.save();
    ctx.shadowColor = "rgba(13, 74, 58, 0.07)";
    ctx.shadowBlur = 16;
    ctx.shadowOffsetY = 4;
    drawRoundedRectPath(ctx, PAD, y, CW, ID_H, 18);
    ctx.fillStyle = "#FFFFFF";
    ctx.fill();
    ctx.restore();
    drawRoundedRectPath(ctx, PAD, y, CW, ID_H, 18);
    ctx.strokeStyle = "#D5E4DD";
    ctx.lineWidth = 1.8;
    ctx.stroke();

    // Vertical center gold divider
    const midX = PAD + CW / 2;
    ctx.strokeStyle = "#E8D5A5";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(midX, y + 22);
    ctx.lineTo(midX, y + ID_H - 22);
    ctx.stroke();

    // Right column: Student Name
    ctx.textAlign = "right";
    ctx.fillStyle = "#64748B";
    ctx.font = "700 19px Tajawal, sans-serif";
    ctx.fillText("الطالب / الطالبة", PAD + CW - 28, y + 46);
    ctx.fillStyle = "#0B3F31";
    ctx.font = "800 32px Tajawal, sans-serif";
    ctx.fillText(studentName || "طالب الأكاديمية", PAD + CW - 28, y + 96, CW / 2 - 48);

    // Left column: Teacher Name
    ctx.textAlign = "right";
    ctx.fillStyle = "#64748B";
    ctx.font = "700 19px Tajawal, sans-serif";
    ctx.fillText(roleLabel, midX - 28, y + 46);
    ctx.fillStyle = "#1E293B";
    ctx.font = "800 28px Tajawal, sans-serif";
    ctx.fillText(teacherName || "كادر أكاديمية اقرأ", midX - 28, y + 96, CW / 2 - 48);

    y += ID_H;

    // 2) Evaluation Banner (if present)
    if (rating) {
      y += GAP;
      let rBg = "#ECFDF5", rBorder = "#0D4A3A", rText = "#065F46", starCount = 5;
      if (rating === "جيد جداً") { rBg = "#F0FDF4"; rBorder = "#10B981"; rText = "#065F46"; starCount = 4; }
      else if (rating === "جيد") { rBg = "#EFF6FF"; rBorder = "#3B82F6"; rText = "#1E40AF"; starCount = 3; }
      else if (rating === "يحتاج متابعة") { rBg = "#FFFBEB"; rBorder = "#D97706"; rText = "#92400E"; starCount = 0; }

      drawRoundedRectPath(ctx, PAD, y, CW, RATING_H, 16);
      ctx.fillStyle = rBg;
      ctx.fill();
      ctx.strokeStyle = rBorder;
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.textAlign = "right";
      ctx.fillStyle = rText;
      ctx.font = "800 25px Tajawal, sans-serif";
      ctx.fillText(`تقييم الحصة:   ${rating}`, PAD + CW - 30, y + 46);

      if (starCount > 0) {
        const startX = PAD + 44;
        for (let si = 0; si < 5; si++) {
          const filled = si < starCount;
          drawCanvasStar(ctx, startX + si * 34, y + RATING_H / 2, 13, 5.5, filled ? "#D4AF37" : "#E2E8F0", filled ? "#A88120" : "#CBD5E1");
        }
      } else {
        ctx.textAlign = "left";
        ctx.fillStyle = "#B45309";
        ctx.font = "700 20px Tajawal, sans-serif";
        ctx.fillText("يُرجى المراجعة والتكرار مع ولي الأمر", PAD + 28, y + 45);
      }
      y += RATING_H;
    }

    // 3) Quran Session Achievements Block (تسميع ومراجعة + حفظ جديد + legacy fallback)
    if (revWrapped.length || newWrapped.length || achWrapped.length) {
      y += GAP;
      drawRoundedRectPath(ctx, PAD, y, CW, achCardH, 18);
      ctx.fillStyle = "#FFFFFF";
      ctx.fill();
      ctx.strokeStyle = "#CBE0D7";
      ctx.lineWidth = 1.8;
      ctx.stroke();

      // Right emerald accent bar
      drawRoundedRectPath(ctx, PAD + CW - 10, y + 14, 10, achCardH - 28, 5);
      ctx.fillStyle = "#0D4A3A";
      ctx.fill();

      ctx.textAlign = "right";
      ctx.fillStyle = "#0D4A3A";
      ctx.font = "800 25px Tajawal, sans-serif";
      ctx.fillText("إنجاز اليوم  —  القرآن الكريم", PAD + CW - 30, y + 46);

      const drawAchGroupRows = (wrappedList, ryStart, rowBg, rowBorder, badgeBg, badgeFg) => {
        let ryCur = ryStart;
        wrappedList.forEach((lines, idx) => {
          const rowH = lines.length > 1 ? 76 : 54;
          drawRoundedRectPath(ctx, PAD + 22, ryCur, CW - 54, rowH, 12);
          ctx.fillStyle = rowBg;
          ctx.fill();
          ctx.strokeStyle = rowBorder;
          ctx.lineWidth = 1.2;
          ctx.stroke();

          const bx = PAD + CW - 56;
          const by = ryCur + rowH / 2;
          ctx.beginPath();
          ctx.arc(bx, by, 16, 0, Math.PI * 2);
          ctx.fillStyle = badgeBg;
          ctx.fill();
          ctx.textAlign = "center";
          ctx.fillStyle = badgeFg;
          ctx.font = "800 17px Tajawal, sans-serif";
          ctx.fillText(AR_DIG(idx + 1), bx, by + 6);

          ctx.textAlign = "right";
          ctx.fillStyle = "#0F172A";
          ctx.font = "700 24px Tajawal, sans-serif";
          if (lines.length === 1) {
            ctx.fillText(lines[0], bx - 28, ryCur + 35, CW - 122);
          } else {
            ctx.fillText(lines[0], bx - 28, ryCur + 31, CW - 122);
            ctx.fillText(lines[1], bx - 28, ryCur + 62, CW - 122);
          }
          ryCur += rowH + 10;
        });
        return ryCur;
      };

      const drawSubPill = (label, ryTop, bg, border, fg, pillW = 210) => {
        drawRoundedRectPath(ctx, PAD + CW - 30 - pillW, ryTop, pillW, 34, 17);
        ctx.fillStyle = bg;
        ctx.fill();
        ctx.strokeStyle = border;
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.textAlign = "center";
        ctx.fillStyle = fg;
        ctx.font = "800 19px Tajawal, sans-serif";
        ctx.fillText(label, PAD + CW - 30 - pillW / 2, ryTop + 23);
        return ryTop + 44;
      };

      let ry = y + 72;
      if (revWrapped.length || newWrapped.length) {
        if (revWrapped.length) {
          ry = drawSubPill("تسميع ومراجعة :", ry, "#E6F4EE", "#B4DFCA", "#0D4A3A", 216);
          ry = drawAchGroupRows(revWrapped, ry, "#F2FAF6", "#D4EAE0", "#0D4A3A", "#F5D98E");
        }
        if (newWrapped.length) {
          if (revWrapped.length) ry += 12;
          ry = drawSubPill("حفظ جديد :", ry, "#E0F7F1", "#93D9C7", "#0F766E", 168);
          ry = drawAchGroupRows(newWrapped, ry, "#F0FDF9", "#BEECE0", "#0F766E", "#FFFFFF");
        }
      } else {
        ry = drawAchGroupRows(achWrapped, ry, "#F2FAF6", "#D4EAE0", "#0D4A3A", "#F5D98E");
      }
      y += achCardH;
    }

    // 3b) Extra Session Activities & Skills Block
    if (actWrapped.length) {
      y += GAP;
      drawRoundedRectPath(ctx, PAD, y, CW, actCardH, 18);
      ctx.fillStyle = "#FFFFFF";
      ctx.fill();
      ctx.strokeStyle = "#99D5C3";
      ctx.lineWidth = 1.8;
      ctx.stroke();

      drawRoundedRectPath(ctx, PAD + CW - 10, y + 14, 10, actCardH - 28, 5);
      ctx.fillStyle = "#0F766E";
      ctx.fill();

      ctx.textAlign = "right";
      ctx.fillStyle = "#0F766E";
      ctx.font = "800 25px Tajawal, sans-serif";
      ctx.fillText("أنشطة ومهارات تم إعطاؤها في الحصة", PAD + CW - 30, y + 46);

      let ry = y + 74;
      actWrapped.forEach((lines) => {
        const rowH = lines.length <= 1 ? 50 : 22 + lines.length * 30;
        drawRoundedRectPath(ctx, PAD + 22, ry, CW - 54, rowH, 12);
        ctx.fillStyle = "#F0FDF9";
        ctx.fill();
        ctx.strokeStyle = "#B8E6D8";
        ctx.lineWidth = 1.2;
        ctx.stroke();

        const bx = PAD + CW - 54;
        const by = ry + rowH / 2;
        ctx.beginPath();
        ctx.arc(bx, by, 14, 0, Math.PI * 2);
        ctx.fillStyle = "#0F766E";
        ctx.fill();
        ctx.textAlign = "center";
        ctx.fillStyle = "#FFFFFF";
        ctx.font = "800 17px Tajawal, sans-serif";
        ctx.fillText("✓", bx, by + 6);

        ctx.textAlign = "right";
        ctx.fillStyle = "#0F172A";
        ctx.font = "700 22px Tajawal, sans-serif";
        if (lines.length <= 1) {
          ctx.fillText(lines[0] || "", bx - 24, ry + 33, CW - 114);
        } else {
          lines.forEach((ln, li) => {
            ctx.fillText(ln, bx - 24, ry + 30 + li * 30, CW - 114);
          });
        }
        ry += rowH + 10;
      });
      y += actCardH;
    }

    // 4) Next-Session Homework Block
    if (hwWrapped.length || hwExtraLines.length) {
      y += GAP;
      drawRoundedRectPath(ctx, PAD, y, CW, hwCardH, 18);
      ctx.fillStyle = "#FFFDF6";
      ctx.fill();
      ctx.strokeStyle = "#E8D5A5";
      ctx.lineWidth = 1.8;
      ctx.stroke();

      // Right gold accent bar
      drawRoundedRectPath(ctx, PAD + CW - 10, y + 14, 10, hwCardH - 28, 5);
      ctx.fillStyle = "#C79B46";
      ctx.fill();

      ctx.textAlign = "right";
      ctx.fillStyle = "#8A5E10";
      ctx.font = "800 25px Tajawal, sans-serif";
      ctx.fillText("واجب الحصة القادمة", PAD + CW - 30, y + 46);

      let ry = y + 72;
      if (hwWrapped.length) {
        const hwPillW = 200;
        drawRoundedRectPath(ctx, PAD + CW - 30 - hwPillW, ry, hwPillW, 34, 17);
        ctx.fillStyle = "#FEF3C7";
        ctx.fill();
        ctx.strokeStyle = "#E8C468";
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.textAlign = "center";
        ctx.fillStyle = "#8A5E10";
        ctx.font = "800 19px Tajawal, sans-serif";
        ctx.fillText("مراجعة وتثبيت :", PAD + CW - 30 - hwPillW / 2, ry + 23);
        ry += 44;
      }
      hwWrapped.forEach((lines) => {
        const rowH = lines.length > 1 ? 74 : 54;
        drawRoundedRectPath(ctx, PAD + 22, ry, CW - 54, rowH, 12);
        ctx.fillStyle = "#FDF6E3";
        ctx.fill();
        ctx.strokeStyle = "#EAD6A2";
        ctx.lineWidth = 1.2;
        ctx.stroke();

        drawCanvasDiamond(ctx, PAD + CW - 52, ry + rowH / 2, 7, "#C79B46");

        ctx.textAlign = "right";
        ctx.fillStyle = "#1E293B";
        ctx.font = "700 24px Tajawal, sans-serif";
        if (lines.length === 1) {
          ctx.fillText(lines[0], PAD + CW - 72, ry + 35, CW - 110);
        } else {
          ctx.fillText(lines[0], PAD + CW - 72, ry + 31, CW - 110);
          ctx.fillText(lines[1], PAD + CW - 72, ry + 61, CW - 110);
        }
        ry += rowH + 12;
      });

      if (hwExtraLines.length) {
        ry += 4;
        ctx.textAlign = "right";
        ctx.fillStyle = "#475569";
        ctx.font = "700 22px Tajawal, sans-serif";
        hwExtraLines.forEach((ln, idx) => {
          ctx.fillText(ln, PAD + CW - 30, ry + 24 + idx * 34, CW - 66);
        });
      }
      y += hwCardH;
    }

    // 5) Free Teacher Notes Block (optional)
    if (noteLines.length) {
      y += GAP;
      drawRoundedRectPath(ctx, PAD, y, CW, noteCardH, 18);
      ctx.fillStyle = "#F8FAFC";
      ctx.fill();
      ctx.strokeStyle = "#CBD5E1";
      ctx.lineWidth = 1.6;
      ctx.stroke();

      drawRoundedRectPath(ctx, PAD + CW - 10, y + 14, 10, noteCardH - 28, 5);
      ctx.fillStyle = "#146650";
      ctx.fill();

      ctx.textAlign = "right";
      ctx.fillStyle = "#0D4A3A";
      ctx.font = "800 24px Tajawal, sans-serif";
      ctx.fillText(`ملاحظات ${roleLabel} للأهل`, PAD + CW - 30, y + 46);

      ctx.fillStyle = "#1E293B";
      ctx.font = "600 23px Tajawal, sans-serif";
      noteLines.forEach((ln, idx) => {
        ctx.fillText(ln, PAD + CW - 30, y + 84 + idx * 36, CW - 66);
      });
      y += noteCardH;
    }

    // 6) Official Academy Footer with Seal & Identity
    y += 26;
    ctx.strokeStyle = "#E5D29F";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(PAD, y);
    ctx.lineTo(W - PAD, y);
    ctx.stroke();
    drawCanvasDiamond(ctx, W / 2, y, 7, "#C79B46");

    const fY = y + 24;
    if (sealImg) {
      ctx.drawImage(sealImg, PAD + 14, fY + 4, 114, 114);
    }

    ctx.textAlign = "right";
    ctx.fillStyle = "#0D4A3A";
    ctx.font = "800 26px Tajawal, sans-serif";
    ctx.fillText("أكاديمية اقرأ التعليمية", PAD + CW - 8, fY + 40);

    ctx.fillStyle = "#8A5E10";
    ctx.font = "700 21px Tajawal, sans-serif";
    ctx.fillText("نسأل الله لأبنائنا دوام التوفيق والثبات والإتقان", PAD + CW - 8, fY + 78);

    ctx.fillStyle = "#64748B";
    ctx.font = "600 18px Tajawal, sans-serif";
    ctx.fillText("للمتابعة والاستفسار يسعدنا تواصلكم مع إدارة أكاديمية اقرأ التعليمية", PAD + CW - 8, fY + 114);

    const dataUrl = cv.toDataURL("image/png");
    const pngBlob = await new Promise(resolve => cv.toBlob(b => resolve(b), "image/png"));
    const safeTag = String(studentName || "student").replace(/[^a-zA-Z0-9]+/g, "").slice(0, 14) || "student";
    const fileName = `Iqra-Session-Card-${dateStr}-${safeTag}.png`;
    const pngFile = pngBlob ? new File([pngBlob], fileName, { type: "image/png" }) : null;
    return { pngFile, pngBlob, dataUrl, fileName };
  }

  function openSessionCardModal(student, isAdminMode = false, teacherId = "") {
    if (!student) return;
    const teacherObj = isAdminMode
      ? ((state.adminTeachers || []).find(x => x.id === teacherId) || (state.directorFull && state.directorFull.id === teacherId ? state.directorFull : null))
      : state.teacher;
    const roleLabel = teacherObj?.gender === "female" ? "المعلمة" : "المعلم";
    const todayIso = state.today || new Date().toISOString().slice(0, 10);
    const prevCards = Array.isArray(student.sessionCards) ? student.sessionCards : [];
    const latestCard = prevCards[0] || null;

    // Build initial form rows
    let revRows = [{ surah: 0, fromAyah: "", toAyah: "", q: "" }];
    let newRows = [{ surah: 0, fromAyah: "", toAyah: "", q: "" }];
    let hwRows = [{ surah: 0, fromAyah: "", toAyah: "", q: "" }];
    let selectedRating = "ممتاز";
    const selectedPresetKeys = new Set();
    const presetDetails = {};
    const selectedTajweed = new Set();
    const customActivities = [];
    let filterJuz = "all";
    let filterSearch = "";
    let lastRendered = null;
    let lastCardData = null;

    // Pre-fill previous homework summary if exists
    let prevHwSummary = "";
    if (latestCard) {
      const pHws = (latestCard.homeworkItems || []).map(formatQuranRangeAr).filter(Boolean);
      if (latestCard.homeworkText) pHws.push(latestCard.homeworkText);
      prevHwSummary = pHws.join(" • ");
    }

    const juzFilterOpts = [
      `<option value="all">كل السور (١١٤)</option>`,
      `<option value="30">جزء عمّ (الجزء ٣٠)</option>`,
      `<option value="29">جزء تبارك (الجزء ٢٩)</option>`,
      ...Array.from({ length: 28 }, (_, i) => {
        const j = 28 - i;
        return `<option value="${j}">الجزء ${AR_DIG(j)}</option>`;
      }),
    ].join("");

    const ratingsDef = [
      { val: "ممتاز", lbl: "⭐ ممتاز" },
      { val: "جيد جداً", lbl: "👍 جيد جداً" },
      { val: "جيد", lbl: "👌 جيد" },
      { val: "يحتاج متابعة", lbl: "📖 يحتاج متابعة" },
    ];

    const rawTeacherName = String(teacherObj?.name || "").trim();
    const cleanTeacherSub = /^(المعلمة|المعلم|الأستاذة|الأستاذ)\s*[:：]/.test(rawTeacherName)
      ? rawTeacherName
      : (rawTeacherName ? `${roleLabel}: ${rawTeacherName}` : roleLabel);

    openModal(`
      <div class="modal-head" style="background:linear-gradient(135deg,#073326 0%,#125D48 100%);border-bottom:3px solid #D4AF37;">
        <div>
          <h3 class="modal-title" style="color:#FFFFFF;">📖 بطاقة الحصة للأهل — <span class="scard-head-student">${esc(student.name)}</span></h3>
          <p class="modal-sub" style="color:#D2EFE4;">${esc(cleanTeacherSub)}</p>
        </div>
        <button type="button" class="modal-close" data-close-modal style="color:#FFF8E6;">✕</button>
      </div>
      <div class="modal-body" id="scard-modal-body">
        ${latestCard ? `
          <div class="scard-prev-banner">
            <div class="scard-prev-head">
              <strong>📌 آخر بطاقة (${esc(latestCard.date || "")})</strong>
              <button type="button" id="scard-toggle-history" class="scard-history-toggle">عرض البطاقات السابقة (${AR_DIG(prevCards.length)})</button>
            </div>
            <div>${prevHwSummary ? `<strong>الواجب السابق:</strong> ${esc(prevHwSummary)}` : "لا يوجد واجب مسجل في آخر بطاقة."}</div>
            <div id="scard-history-list" class="scard-history-list">
              ${prevCards.slice(0, 12).map((pc, pi) => {
                const prevRev = (pc.reviewAchievements || []).map(formatQuranRangeAr).filter(Boolean).join("، ");
                const prevNew = (pc.newHifzAchievements || []).map(formatQuranRangeAr).filter(Boolean).join("، ");
                const pa = (!prevRev && !prevNew) ? (pc.achievements || []).map(formatQuranRangeAr).filter(Boolean).join("، ") : "";
                const pact = (Array.isArray(pc.activities) ? pc.activities : []).filter(Boolean).join(" · ");
                const ph = [...(pc.homeworkItems || []).map(formatQuranRangeAr).filter(Boolean), pc.homeworkText || ""].filter(Boolean).join("، ");
                return `
                  <div class="scard-hist-item">
                    <div class="scard-hist-top">
                      <span>📅 ${esc(pc.date || "")}${pc.rating ? ` · ${esc(pc.rating)}` : ""}</span>
                      <div style="display:flex;gap:5px;align-items:center;">
                        <button type="button" class="scard-history-toggle" data-scard-reopen="${pi}">🖼️ عرض الصورة</button>
                        ${pc.id ? `<button type="button" class="scard-history-toggle" data-scard-del-card="${esc(pc.id)}" style="border-color:#FCA5A5;color:#B91C1C;background:#FEF2F2;">🗑️</button>` : ""}
                      </div>
                    </div>
                    ${prevRev ? `<div><strong>تسميع ومراجعة:</strong> ${esc(prevRev)}</div>` : ""}
                    ${prevNew ? `<div><strong>حفظ جديد:</strong> ${esc(prevNew)}</div>` : ""}
                    ${pa ? `<div><strong>الإنجاز:</strong> ${esc(pa)}</div>` : ""}
                    ${pact ? `<div><strong>الأنشطة:</strong> ${esc(pact)}</div>` : ""}
                    ${ph ? `<div><strong>واجب (مراجعة وتثبيت):</strong> ${esc(ph)}</div>` : ""}
                    ${pc.notes ? `<div><strong>ملاحظة:</strong> ${esc(pc.notes)}</div>` : ""}
                  </div>
                `;
              }).join("")}
            </div>
          </div>
        ` : ""}

        <div class="scard-section">
          <div class="scard-section-title">
            <span>📖 القرآن الكريم والواجب</span>
            <select id="scard-juz-filter" class="scard-juz-pill" aria-label="تصفية حسب الجزء">${juzFilterOpts}</select>
          </div>
          <div id="scard-rev-block" class="scard-subgroup">
            <div class="scard-subgroup-head">
              <span class="scard-subgroup-badge">١. 🔁 مراجعة بداية الحصة</span>
              <span class="scard-subgroup-hint">ما تم مراجعته في بداية الحصة · اختياري</span>
            </div>
            <div id="scard-rev-rows" class="scard-rows"></div>
            <button type="button" id="scard-add-rev" class="scard-add-row-btn">+ إضافة سورة للمراجعة</button>
          </div>
          <div id="scard-new-block" class="scard-subgroup new-hifz">
            <div class="scard-subgroup-head">
              <span class="scard-subgroup-badge">٢. ✨ الحفظ الجديد</span>
              <span class="scard-subgroup-hint">ما تم حفظه خلال هذه الحصة · اختياري</span>
            </div>
            <div id="scard-new-rows" class="scard-rows"></div>
            <button type="button" id="scard-add-new" class="scard-add-row-btn">+ إضافة سورة للحفظ الجديد</button>
          </div>
          <div id="scard-hw-block" class="scard-subgroup hw-group">
            <div class="scard-subgroup-head">
              <span class="scard-subgroup-badge hw-badge">٣. 📌 واجب الحصة القادمة (مراجعة وتثبيت)</span>
              <span class="scard-subgroup-hint">اختياري</span>
            </div>
            <div id="scard-hw-rows" class="scard-rows"></div>
            <button type="button" id="scard-add-hw" class="scard-add-row-btn hw-add-btn">+ إضافة سورة للواجب</button>
            <div style="margin-top:8px;">
              <input type="text" id="scard-hw-text" class="scard-hw-extra-input" maxlength="240" placeholder="تفصيل إضافي للواجب (اختياري، مثل: حفظ جديد، قراءة وتكرار…)" />
            </div>
          </div>
        </div>

        <div class="scard-section"${pcShow("activities") ? "" : ` style="display:none;"`}>
          <div class="scard-section-title">
            <span>🎯 أنشطة ومهارات إضافية في الحصة (اختياري)</span>
            <span class="scard-section-subhint">اضغط على أي نشاط لكتابة تفاصيله</span>
          </div>
          <div id="scard-act-pills" class="scard-act-pills">
            ${SESSION_CARD_ACTIVITIES.map(a => `<button type="button" class="scard-act-pill" data-act-key="${esc(a.key)}">${esc(a.lbl)}</button>`).join("")}
          </div>
          <div id="scard-act-subboxes" class="scard-act-subboxes" style="display:none;"></div>
          <div style="display:flex;gap:6px;margin-top:8px;">
            <input type="text" id="scard-custom-act-input" maxlength="90" placeholder="＋ نشاط إضافي آخر (اختياري)…" style="flex:1;padding:7px 10px;border:1px solid #C8DCD3;border-radius:9px;font-family:inherit;font-size:12.5px;background:#FFFFFF;" />
            <button type="button" id="scard-custom-act-add" class="btn btn-outline btn-sm" style="white-space:nowrap;border-color:#0F766E;color:#0F766E;font-weight:800;">＋ إضافة</button>
          </div>
          <div id="scard-selected-acts" class="scard-act-selected-wrap" style="display:none;"></div>
        </div>

        <div class="scard-section" id="scard-tajweed-section"${pcShow("tajweed") ? "" : ` style="display:none;"`}>
          <div class="scard-section-title">
            <span>🎙️ أحكام التجويد المشروحة في الحصة (اختياري)</span>
            <span class="scard-section-subhint">اختر الأحكام التي تم شرحها — يمكن اختيار أكثر من حكم</span>
          </div>
          <div id="scard-tajweed-pills" class="scard-act-pills">
            ${TAJWEED_TOPICS.map(t => `<button type="button" class="scard-act-pill" data-tajweed-key="${esc(t.key)}">${esc(t.val)}</button>`).join("")}
          </div>
          <div style="margin-top:8px;">
            <input type="text" id="scard-tajweed-extra" maxlength="120" placeholder="＋ حكم أو ملاحظة تجويد إضافية (اختياري)…" style="width:100%;padding:7px 10px;border:1px solid #C8DCD3;border-radius:9px;font-family:inherit;font-size:12.5px;background:#FFFFFF;" />
          </div>
        </div>

        <div class="scard-section"${pcShow("notes") ? "" : ` style="display:none;"`}>
          <div class="scard-section-title">
            <span>⭐ التقييم وملاحظات ${esc(roleLabel)} للأهل</span>
          </div>
          <div id="scard-rating-pills" class="scard-rating-pills">
            ${ratingsDef.map(r => `<button type="button" class="scard-rating-pill${r.val === selectedRating ? " active" : ""}" data-rating="${esc(r.val)}">${r.lbl}</button>`).join("")}
          </div>
          <div style="margin-top:10px;">
            <label for="scard-notes" class="scard-notes-lbl">📝 ملاحظات ${esc(roleLabel)} للأهل (مساحة حرة · اختياري)</label>
            <textarea id="scard-notes" rows="4" maxlength="600" placeholder="اكتب أي تفاصيل أو ملاحظة تربوية تناسب الطالب (قراءة، تجويد، تفسير، تشجيع، أو متابعة للأهل)…" class="scard-notes-textarea"></textarea>
          </div>
        </div>

        ${pcQuickChipsHtml()}

        <div class="scard-section scard-phone-card">
          <div class="scard-section-title" style="margin-bottom:6px;">
            <span>📱 رقم واتساب ولي الأمر (اختياري)</span>
          </div>
          <div class="scard-phone-row">
            <input type="tel" id="scard-parent-phone" class="scard-phone-input" dir="ltr" value="${esc(student.parentPhone || "")}" placeholder="0791234567 — أو اتركه فارغاً للمشاركة المباشرة" title="اختياري: يمكنك تركه فارغاً والمشاركة مباشرة عبر واتساب" autocomplete="tel" />
            <button type="button" id="sc-pick-contact-btn" class="scard-pick-contact-btn" aria-label="اختيار رقم ولي الأمر من جهات الاتصال">📇 الأسماء</button>
          </div>
          <div id="sc-contact-hint" class="scard-contact-hint" style="display:none;" role="status" aria-live="polite"></div>
          <label class="scard-save-phone-lbl">
            <input type="checkbox" id="scard-save-phone" checked />
            <span>حفظ الرقم عند الطالب للمرات القادمة</span>
          </label>
        </div>

        <div class="scard-primary-actions">
          <button type="button" id="scard-generate-save-btn" class="btn btn-primary scard-btn-main">✨ حفظ وإنشاء بطاقة الحصة</button>
          <button type="button" id="scard-preview-only-btn" class="scard-btn-subtle-link">👁️ معاينة سريعة دون حفظ</button>
        </div>

        <div id="scard-preview-wrap" class="scard-preview-wrap" style="display:none;">
          <div class="scard-preview-frame">
            <img id="scard-preview-img" class="scard-preview-img" alt="بطاقة إنجاز الحصة اليومية — أكاديمية اقرأ التعليمية" />
          </div>
          <div class="scard-share-grid">
            <button type="button" id="scard-share-wa-btn" class="scard-share-btn-wa">📤 مشاركة الصورة على واتساب</button>
            <button type="button" id="scard-send-direct-btn" class="scard-share-btn-direct">💬 فتح واتساب للرقم المحفوظ</button>
            <div class="scard-share-row2">
              <button type="button" id="scard-download-btn" class="btn btn-outline scard-share-btn-minor">📥 حفظ الصورة بالمعرض</button>
              <button type="button" id="scard-copy-txt-btn" class="btn btn-outline scard-share-btn-minor scard-share-btn-copy">📋 نسخ النص</button>
            </div>
          </div>
          <div class="hf-share-privacy-note" style="margin-top:8px;">🔒 بطاقة تربوية خاصة بالأهل — خالية تماماً من أرقام الحصص أو الاشتراكات أو المستحقات</div>
        </div>
      </div>
      <div class="modal-foot">
        <button type="button" class="btn btn-outline" data-close-modal style="width:100%;justify-content:center;">إغلاق</button>
      </div>
    `);

    function getFilteredSurahNumbers(keepSurah) {
      let list = filterJuz === "all"
        ? Array.from({ length: 114 }, (_, i) => i + 1)
        : juzSurahList(Number(filterJuz));
      const q = normArSearch(filterSearch);
      if (q) {
        list = list.filter(n => normArSearch(surahNameAr(n)).includes(q) || String(n) === q);
      }
      if (keepSurah && keepSurah >= 1 && keepSurah <= 114 && !list.includes(keepSurah)) {
        list = [keepSurah, ...list];
      }
      return list;
    }

    function buildRowHitsHtml(qRaw, kind, idx) {
      const q = normArSearch(qRaw || "");
      if (!q) return "";
      const baseList = getFilteredSurahNumbers(0);
      const matches = baseList.filter(n => normArSearch(surahNameAr(n)).includes(q) || String(n) === q).slice(0, 10);
      if (!matches.length) {
        return `<span class="scard-row-hit-empty">لا توجد سورة مطابقة لـ «${esc(qRaw)}»</span>`;
      }
      return matches.map(n => `<button type="button" class="scard-row-hit" data-scard-pick="${kind}:${idx}:${n}">${AR_DIG(n)}. سورة ${esc(surahNameAr(n))} (${AR_DIG(surahAyahCount(n))})</button>`).join("");
    }

    function renderRangeRows(containerId, rowsArr, kind) {
      const el = document.getElementById(containerId);
      if (!el) return;
      el.innerHTML = rowsArr.map((row, idx) => {
        const sn = Number(row.surah) || 0;
        const maxA = sn ? surahAyahCount(sn) : 286;
        const surahNums = getFilteredSurahNumbers(sn);
        const opts = [
          `<option value="0">— أو اختر من القائمة —</option>`,
          ...surahNums.map(n => `<option value="${n}"${n === sn ? " selected" : ""}>${AR_DIG(n)}. سورة ${esc(surahNameAr(n))} (${AR_DIG(surahAyahCount(n))} آية)</option>`),
        ].join("");
        const hitsHtml = buildRowHitsHtml(row.q, kind, idx);
        return `
          <div class="scard-range-row" data-kind="${kind}" data-idx="${idx}">
            <div class="scard-row-search-wrap">
              <input type="search" class="scard-row-search" data-scard-rsearch="${kind}:${idx}" value="${esc(row.q || "")}" placeholder="🔍 اكتب اسم السورة للبحث الفوري (مثل: الصف، النبأ...)" autocomplete="off" />
              <div class="scard-row-hits" data-scard-hits="${kind}:${idx}" style="${hitsHtml ? "display:flex;" : "display:none;"}">${hitsHtml}</div>
            </div>
            <div class="scard-range-top">
              <select class="scard-surah-sel" data-scard-surah="${kind}:${idx}" aria-label="اختيار السورة">${opts}</select>
              ${(rowsArr.length > 1 || sn > 0 || (row.q || "")) ? `<button type="button" class="scard-row-del" data-scard-del="${kind}:${idx}" title="حذف أو تفريغ السورة">✕</button>` : ""}
            </div>
            <div class="scard-range-ayahs">
              <label class="scard-ayah-field">
                <span>من آية</span>
                <input type="number" inputmode="numeric" min="1" max="${maxA}" value="${esc(row.fromAyah)}" placeholder="١" data-scard-from="${kind}:${idx}" />
              </label>
              <label class="scard-ayah-field">
                <span>إلى آية</span>
                <input type="number" inputmode="numeric" min="1" max="${maxA}" value="${esc(row.toAyah)}" placeholder="${sn ? maxA : ""}" data-scard-to="${kind}:${idx}" />
              </label>
              <button type="button" class="scard-full-surah-btn" data-scard-full="${kind}:${idx}" ${sn ? "" : "disabled"}>السورة كاملة</button>
              ${sn ? `<span class="scard-ayah-max">(أقصى: ${AR_DIG(maxA)})</span>` : ""}
            </div>
          </div>
        `;
      }).join("");

      const applySurahSelect = (i, val, focusFrom = false) => {
        rowsArr[i].surah = val;
        rowsArr[i].q = "";
        if (val) {
          const maxA = surahAyahCount(val);
          if (rowsArr[i].fromAyah && Number(rowsArr[i].fromAyah) > maxA) rowsArr[i].fromAyah = String(maxA);
          if (rowsArr[i].toAyah && Number(rowsArr[i].toAyah) > maxA) rowsArr[i].toAyah = String(maxA);
        } else {
          rowsArr[i].fromAyah = "";
          rowsArr[i].toAyah = "";
        }
        renderRangeRows(containerId, rowsArr, kind);
        if (focusFrom && val) {
          setTimeout(() => el.querySelector(`[data-scard-from="${kind}:${i}"]`)?.focus(), 20);
        }
      };

      const wirePickButtons = (scopeEl, i) => {
        scopeEl.querySelectorAll("[data-scard-pick]").forEach(btn => {
          btn.addEventListener("click", () => {
            const parts = btn.dataset.scardPick.split(":");
            const snPicked = Number(parts[2]) || 0;
            applySurahSelect(i, snPicked, true);
          });
        });
      };

      el.querySelectorAll("[data-scard-hits]").forEach(hBox => {
        const i = Number(hBox.dataset.scardHits.split(":")[1]);
        wirePickButtons(hBox, i);
      });

      el.querySelectorAll("[data-scard-rsearch]").forEach(inp => {
        inp.addEventListener("input", () => {
          const i = Number(inp.dataset.scardRsearch.split(":")[1]);
          rowsArr[i].q = inp.value;
          const hBox = el.querySelector(`[data-scard-hits="${kind}:${i}"]`);
          if (hBox) {
            const html = buildRowHitsHtml(inp.value, kind, i);
            hBox.innerHTML = html;
            hBox.style.display = html ? "flex" : "none";
            wirePickButtons(hBox, i);
          }
        });
      });

      el.querySelectorAll("[data-scard-surah]").forEach(sel => {
        sel.addEventListener("change", () => {
          const i = Number(sel.dataset.scardSurah.split(":")[1]);
          const val = Number(sel.value) || 0;
          applySurahSelect(i, val, Boolean(val));
        });
      });

      el.querySelectorAll("[data-scard-from]").forEach(inp => {
        inp.addEventListener("input", () => {
          const i = Number(inp.dataset.scardFrom.split(":")[1]);
          const sn = Number(rowsArr[i].surah) || 0;
          const maxA = sn ? surahAyahCount(sn) : 286;
          let v = inp.value.replace(/[^\d]/g, "");
          if (v && Number(v) > maxA) { v = String(maxA); inp.value = v; }
          rowsArr[i].fromAyah = v;
        });
      });

      el.querySelectorAll("[data-scard-to]").forEach(inp => {
        inp.addEventListener("input", () => {
          const i = Number(inp.dataset.scardTo.split(":")[1]);
          const sn = Number(rowsArr[i].surah) || 0;
          const maxA = sn ? surahAyahCount(sn) : 286;
          let v = inp.value.replace(/[^\d]/g, "");
          if (v && Number(v) > maxA) { v = String(maxA); inp.value = v; }
          rowsArr[i].toAyah = v;
        });
      });

      el.querySelectorAll("[data-scard-full]").forEach(btn => {
        btn.addEventListener("click", () => {
          const i = Number(btn.dataset.scardFull.split(":")[1]);
          const sn = Number(rowsArr[i].surah) || 0;
          if (!sn) return;
          rowsArr[i].fromAyah = "1";
          rowsArr[i].toAyah = String(surahAyahCount(sn));
          renderRangeRows(containerId, rowsArr, kind);
        });
      });

      el.querySelectorAll("[data-scard-del]").forEach(btn => {
        btn.addEventListener("click", () => {
          const i = Number(btn.dataset.scardDel.split(":")[1]);
          rowsArr.splice(i, 1);
          if (!rowsArr.length) rowsArr.push({ surah: 0, fromAyah: "", toAyah: "", q: "" });
          renderRangeRows(containerId, rowsArr, kind);
        });
      });
    }

    function collectRangeItems(rowsArr) {
      const out = [];
      for (const r of rowsArr) {
        const sn = Number(r.surah) || 0;
        if (!(sn >= 1 && sn <= 114)) continue;
        const maxA = surahAyahCount(sn);
        let f = r.fromAyah ? Math.min(maxA, Math.max(1, Number(r.fromAyah))) : null;
        let t = r.toAyah ? Math.min(maxA, Math.max(1, Number(r.toAyah))) : null;
        if (f && t && f > t) { const tmp = f; f = t; t = tmp; }
        if (f && !t) t = f;
        if (!f && t) f = 1;
        out.push({ surah: sn, fromAyah: f, toAyah: t });
      }
      return out;
    }

    function formatPresetActivityItem(a) {
      const det = String(presetDetails[a.key] || "").trim().replace(/[()]/g, "");
      return det ? `${a.val} (${det})` : a.val;
    }

    function buildSelectedActivitiesList() {
      const out = [];
      for (const a of SESSION_CARD_ACTIVITIES) {
        if (!selectedPresetKeys.has(a.key)) continue;
        out.push(formatPresetActivityItem(a));
      }
      for (const c of customActivities) {
        const s = String(c || "").trim();
        if (s && !out.includes(s)) out.push(s);
      }
      return out.slice(0, 12);
    }

    function renderActivitySubboxes() {
      const subWrap = document.getElementById("scard-act-subboxes");
      if (!subWrap) return;
      const activePresets = SESSION_CARD_ACTIVITIES.filter(a => selectedPresetKeys.has(a.key));
      if (!activePresets.length) {
        subWrap.style.display = "none";
        subWrap.innerHTML = "";
        return;
      }
      subWrap.style.display = "flex";
      subWrap.innerHTML = activePresets.map(a => `
        <div class="scard-act-subbox">
          <div class="scard-act-subbox-head">
            <label for="scard-act-detail-${esc(a.key)}" class="scard-act-subbox-lbl">${esc(a.detailLabel)}</label>
            <button type="button" class="scard-act-chip-del" data-del-preset="${esc(a.key)}" aria-label="إزالة النشاط">✕</button>
          </div>
          <input type="text" id="scard-act-detail-${esc(a.key)}" class="scard-act-detail-input" data-act-detail="${esc(a.key)}" maxlength="90" placeholder="${esc(a.placeholder)}" value="${esc(presetDetails[a.key] || "")}" />
        </div>
      `).join("");
      subWrap.querySelectorAll("[data-act-detail]").forEach(inp => {
        inp.addEventListener("input", (e) => {
          const k = inp.dataset.actDetail;
          if (!k) return;
          presetDetails[k] = String(e.target?.value || "").slice(0, 90);
        });
      });
      subWrap.querySelectorAll("[data-del-preset]").forEach(btn => {
        btn.addEventListener("click", () => {
          const k = btn.dataset.delPreset;
          selectedPresetKeys.delete(k);
          delete presetDetails[k];
          renderActivitySubboxes();
          renderSelectedActivitiesBar();
        });
      });
    }

    function renderSelectedActivitiesBar() {
      const wrap = document.getElementById("scard-selected-acts");
      document.querySelectorAll("#scard-act-pills .scard-act-pill").forEach(b => {
        b.classList.toggle("active", selectedPresetKeys.has(b.dataset.actKey));
      });
      if (!wrap) return;
      if (!customActivities.length) {
        wrap.style.display = "none";
        wrap.innerHTML = "";
        return;
      }
      wrap.style.display = "flex";
      const custTags = customActivities.map((c, ci) =>
        `<span class="scard-act-chip">${esc(c)} <button type="button" class="scard-act-chip-del" data-del-cust="${ci}" aria-label="حذف">✕</button></span>`
      );
      wrap.innerHTML = `${custTags.join("")}<button type="button" id="scard-clear-acts" class="scard-act-clear">🗑️ حذف الكل</button>`;

      wrap.querySelectorAll("[data-del-cust]").forEach(btn => {
        btn.addEventListener("click", () => {
          const idx = Number(btn.dataset.delCust);
          if (Number.isFinite(idx)) customActivities.splice(idx, 1);
          renderSelectedActivitiesBar();
        });
      });
      document.getElementById("scard-clear-acts")?.addEventListener("click", () => {
        customActivities.length = 0;
        renderSelectedActivitiesBar();
      });
    }

    function collectTajweedTopics() {
      const out = [...selectedTajweed].map(k => (TAJWEED_TOPICS.find(t => t.key === k) || {}).val).filter(Boolean);
      const extra = String(document.getElementById("scard-tajweed-extra")?.value || "").trim().slice(0, 120);
      if (extra && !out.includes(extra)) out.push(extra);
      return out;
    }

    function buildFormCardPayload() {
      const taj = collectTajweedTopics();
      const baseActs = buildSelectedActivitiesList();
      // The structured Tajweed topics are surfaced on the card as a single clear
      // line, so the parent sees the rules taught; the full topic list is also
      // persisted separately for structured filtering.
      const acts = taj.length ? [...baseActs, `🎙️ أحكام التجويد: ${taj.join("، ")}`] : baseActs;
      return {
        date: todayIso,
        teacherName: teacherObj?.name || "",
        achievements: [],
        reviewAchievements: collectRangeItems(revRows),
        newHifzAchievements: collectRangeItems(newRows),
        rating: selectedRating,
        activities: acts,
        tajweedTopics: taj,
        homeworkItems: collectRangeItems(hwRows),
        homeworkText: (document.getElementById("scard-hw-text")?.value || "").trim(),
        notes: (document.getElementById("scard-notes")?.value || "").trim(),
        parentPhone: (document.getElementById("scard-parent-phone")?.value || "").trim(),
        saveParentPhone: Boolean(document.getElementById("scard-save-phone")?.checked),
      };
    }

    async function showRenderedCard(cardObj) {
      lastCardData = cardObj;
      lastRendered = await renderSessionCardPng(cardObj, student.name, teacherObj);
      const wrap = document.getElementById("scard-preview-wrap");
      const img = document.getElementById("scard-preview-img");
      if (img) img.src = lastRendered.dataUrl;
      if (wrap) {
        wrap.style.display = "block";
        wrap.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
    }

    async function triggerPngDownload(msg = "📥 تم حفظ صورة بطاقة الحصة على جهازك ✅") {
      if (!lastRendered) return;
      let hostedDl = "";
      if (lastRendered.pngFile && (isInAppWebView() || isIosDevice())) {
        try {
          const h = await ensureHostedReportUrl(lastRendered.pngFile, null, lastRendered.fileName, "image/png");
          hostedDl = h.absDlUrl;
        } catch (_) {}
      }
      if (hostedDl) {
        triggerDirectBlobOrServerDl(lastRendered.pngBlob, lastRendered.fileName, hostedDl, msg);
        return;
      }
      const a = document.createElement("a");
      a.href = lastRendered.dataUrl;
      a.download = lastRendered.fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      if (msg) toast(msg);
    }

    renderRangeRows("scard-rev-rows", revRows, "rev");
    renderRangeRows("scard-new-rows", newRows, "new");
    renderRangeRows("scard-hw-rows", hwRows, "hw");

    document.getElementById("scard-juz-filter")?.addEventListener("change", e => {
      filterJuz = e.target.value;
      renderRangeRows("scard-rev-rows", revRows, "rev");
      renderRangeRows("scard-new-rows", newRows, "new");
      renderRangeRows("scard-hw-rows", hwRows, "hw");
    });
    document.getElementById("scard-surah-search")?.addEventListener("input", e => {
      filterSearch = e.target.value;
      renderRangeRows("scard-rev-rows", revRows, "rev");
      renderRangeRows("scard-new-rows", newRows, "new");
      renderRangeRows("scard-hw-rows", hwRows, "hw");
    });

    document.getElementById("scard-add-rev")?.addEventListener("click", () => {
      if (revRows.length >= 10) return toast("الحد الأقصى ١٠ سور للتسميع والمراجعة");
      revRows.push({ surah: 0, fromAyah: "", toAyah: "", q: "" });
      renderRangeRows("scard-rev-rows", revRows, "rev");
    });
    document.getElementById("scard-add-new")?.addEventListener("click", () => {
      if (newRows.length >= 10) return toast("الحد الأقصى ١٠ سور للحفظ الجديد");
      newRows.push({ surah: 0, fromAyah: "", toAyah: "", q: "" });
      renderRangeRows("scard-new-rows", newRows, "new");
    });
    document.getElementById("scard-add-hw")?.addEventListener("click", () => {
      if (hwRows.length >= 8) return toast("الحد الأقصى ٨ سور للواجب");
      hwRows.push({ surah: 0, fromAyah: "", toAyah: "", q: "" });
      renderRangeRows("scard-hw-rows", hwRows, "hw");
    });

    document.querySelectorAll("#scard-rating-pills .scard-rating-pill").forEach(btn => {
      btn.addEventListener("click", () => {
        const val = btn.dataset.rating;
        selectedRating = selectedRating === val ? "" : val;
        document.querySelectorAll("#scard-rating-pills .scard-rating-pill").forEach(b => {
          b.classList.toggle("active", b.dataset.rating === selectedRating);
        });
      });
    });

    document.querySelectorAll("#scard-act-pills .scard-act-pill").forEach(btn => {
      btn.addEventListener("click", () => {
        const k = btn.dataset.actKey;
        if (!k) return;
        if (selectedPresetKeys.has(k)) {
          selectedPresetKeys.delete(k);
          delete presetDetails[k];
          renderActivitySubboxes();
          renderSelectedActivitiesBar();
        } else {
          selectedPresetKeys.add(k);
          renderActivitySubboxes();
          renderSelectedActivitiesBar();
          setTimeout(() => document.querySelector(`[data-act-detail="${k}"]`)?.focus(), 40);
        }
      });
    });
    document.querySelectorAll("#scard-tajweed-pills .scard-act-pill").forEach(btn => {
      btn.addEventListener("click", () => {
        const k = btn.dataset.tajweedKey;
        if (!k) return;
        if (selectedTajweed.has(k)) { selectedTajweed.delete(k); btn.classList.remove("active"); }
        else { selectedTajweed.add(k); btn.classList.add("active"); }
      });
    });

    const addCustomActivityFn = () => {
      const inp = document.getElementById("scard-custom-act-input");
      const val = String(inp?.value || "").trim().slice(0, 90);
      if (!val) return;
      if (buildSelectedActivitiesList().length >= 12) return toast("الحد الأقصى ١٢ نشاطاً في البطاقة الواحدة");
      if (!customActivities.includes(val)) customActivities.push(val);
      if (inp) inp.value = "";
      renderSelectedActivitiesBar();
    };
    document.getElementById("scard-custom-act-add")?.addEventListener("click", addCustomActivityFn);
    document.getElementById("scard-custom-act-input")?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); addCustomActivityFn(); }
    });

    document.getElementById("sc-pick-contact-btn")?.addEventListener("click", async () => {
      const hintEl = document.getElementById("sc-contact-hint");
      const phoneInput = document.getElementById("scard-parent-phone");
      const saveChk = document.getElementById("scard-save-phone");

      const showContactHint = (msg, isSuccess = false) => {
        if (!hintEl) return;
        hintEl.textContent = msg;
        hintEl.classList.toggle("success", Boolean(isSuccess));
        hintEl.style.display = "block";
      };

      const hasContactsApi = ("contacts" in navigator) && typeof navigator.contacts?.select === "function";
      if (!hasContactsApi) {
        showContactHint('ميزة اختيار الرقم من جهات الاتصال تدعم متصفحات أندرويد (Chrome / Samsung Internet) — هنا اترك الخانة فارغة واضغط «📤 مشاركة الصورة على واتساب» لاختيار ولي الأمر مباشرة ✅', false);
        return;
      }

      try {
        const picked = await navigator.contacts.select(["name", "tel"], { multiple: false });
        if (!Array.isArray(picked) || !picked.length) return;
        const contact = picked[0] || {};
        const contactName = (Array.isArray(contact.name) ? contact.name[0] : contact.name || "").trim();
        const rawTels = Array.isArray(contact.tel) ? contact.tel : (contact.tel ? [contact.tel] : []);
        const cleanedList = rawTels
          .map(t => normalizeWaPhoneDigits(t))
          .filter(d => d && d.length >= 7);

        if (!cleanedList.length) {
          showContactHint(
            contactName
              ? `لم يُعثر على رقم هاتف محفوظ لجهة الاتصال «${contactName}» — يمكنك كتابته يدوياً أو ترك الخانة فارغة والمشاركة مباشرة.`
              : "لم يُعثر على رقم هاتف في جهة الاتصال المختارة.",
            false
          );
          return;
        }

        const chosen = cleanedList[0];
        if (phoneInput) {
          phoneInput.value = chosen;
          phoneInput.dispatchEvent(new Event("input", { bubbles: true }));
        }
        if (saveChk) saveChk.checked = true;
        const okMsg = contactName
          ? `تم اختيار رقم ${contactName} ✅`
          : "تم اختيار الرقم من جهات الاتصال ✅";
        showContactHint(okMsg, true);
        toast(okMsg);
      } catch (err) {
        if (err && (err.name === "AbortError" || err.name === "NotAllowedError")) return;
        showContactHint('تعذّر فتح جهات الاتصال في هذا المتصفح — يمكنك ترك الخانة فارغة والضغط على «📤 مشاركة الصورة على واتساب» لاختيار ولي الأمر مباشرة ✅', false);
      }
    });

    document.getElementById("scard-toggle-history")?.addEventListener("click", () => {
      const hl = document.getElementById("scard-history-list");
      if (hl) hl.classList.toggle("open");
    });

    document.querySelectorAll("[data-scard-reopen]").forEach(btn => {
      btn.addEventListener("click", async () => {
        const pc = prevCards[Number(btn.dataset.scardReopen)];
        if (!pc) return;
        toast("⏳ جاري تجهيز صورة البطاقة…");
        await showRenderedCard(pc);
      });
    });

    document.querySelectorAll("[data-scard-del-card]").forEach(btn => {
      btn.addEventListener("click", async () => {
        const cardId = btn.dataset.scardDelCard;
        if (!cardId) return;
        if (!confirm("هل تريد حذف هذه البطاقة السابقة من سجل الطالب؟")) return;
        try {
          if (isAdminMode) {
            const res = await apiFetch("/api/admin/session-card", {
              method: "POST",
              body: { action: "delete", teacherId, studentId: student.id, cardId },
            });
            if (res.teacher) {
              const idx = (state.adminTeachers || []).findIndex(x => x.id === teacherId);
              if (idx !== -1) state.adminTeachers[idx] = res.teacher;
              if (state.directorFull && state.directorFull.id === teacherId) state.directorFull = res.teacher;
              const freshStu = (res.teacher.students || []).find(x => x.id === student.id);
              if (freshStu) Object.assign(student, freshStu);
            }
          } else {
            const res = await apiFetch("/api/teacher/session-card", {
              method: "POST",
              body: { action: "delete", id: student.id, cardId },
            });
            if (res.teacher) {
              state.teacher = res.teacher;
              const freshStu = (res.teacher.students || []).find(x => x.id === student.id);
              if (freshStu) Object.assign(student, freshStu);
              renderTeacherView();
            }
          }
          toast("🗑️ تم حذف البطاقة السابقة");
          openSessionCardModal(student, isAdminMode, teacherId);
        } catch (err) {
          toast(err.message || "تعذّر حذف البطاقة", true);
        }
      });
    });

    document.getElementById("scard-preview-only-btn")?.addEventListener("click", async () => {
      const payload = buildFormCardPayload();
      if (!payload.reviewAchievements.length && !payload.newHifzAchievements.length && !payload.achievements.length && !payload.activities.length && !payload.homeworkItems.length && !payload.homeworkText && !payload.notes && !payload.rating) {
        return toast("يرجى اختيار سورة أو نشاط أو كتابة واجب أو ملاحظة أولاً", true);
      }
      toast("⏳ جاري تجهيز معاينة البطاقة…");
      await showRenderedCard(payload);
    });

    document.getElementById("scard-generate-save-btn")?.addEventListener("click", async () => {
      const payload = buildFormCardPayload();
      if (!payload.reviewAchievements.length && !payload.newHifzAchievements.length && !payload.achievements.length && !payload.activities.length && !payload.homeworkItems.length && !payload.homeworkText && !payload.notes) {
        return toast("يرجى اختيار سورة للإنجاز أو نشاط أو كتابة واجب أو الملاحظة قبل إنشاء البطاقة", true);
      }
      const btn = document.getElementById("scard-generate-save-btn");
      if (btn) { btn.disabled = true; btn.textContent = "⏳ جاري الحفظ وتجهيز البطاقة…"; }
      try {
        let savedCard = payload;
        if (isAdminMode) {
          const res = await apiFetch("/api/admin/session-card", {
            method: "POST",
            body: { teacherId, studentId: student.id, ...payload },
          });
          if (res.card) savedCard = res.card;
          if (res.teacher) {
            const idx = (state.adminTeachers || []).findIndex(x => x.id === teacherId);
            if (idx !== -1) state.adminTeachers[idx] = res.teacher;
            if (state.directorFull && state.directorFull.id === teacherId) state.directorFull = res.teacher;
            const freshStu = (res.teacher.students || []).find(x => x.id === student.id);
            if (freshStu) Object.assign(student, freshStu);
          }
        } else {
          if (state.dirty && state.teacher) {
            try { await saveTeacherSheet({ silent: true, skipRender: true }); } catch (_) {}
          }
          const res = await apiFetch("/api/teacher/session-card", {
            method: "POST",
            body: { id: student.id, ...payload },
          });
          if (res.card) savedCard = res.card;
          if (res.teacher) {
            state.teacher = res.teacher;
            state.dirty = false;
            const freshStu = (res.teacher.students || []).find(x => x.id === student.id);
            if (freshStu) Object.assign(student, freshStu);
            renderTeacherView();
          }
        }
        await showRenderedCard(savedCard);
        toast("✅ تم حفظ وتجهيز بطاقة الحصة بنجاح — جاهزة للإرسال للأهل!");
      } catch (err) {
        toast(err.message || "تعذّر حفظ بطاقة الحصة", true);
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = "✨ حفظ وإنشاء بطاقة الحصة"; }
      }
    });

    document.getElementById("scard-share-wa-btn")?.addEventListener("click", async () => {
      if (!lastRendered || !lastCardData) return;
      const waText = buildSessionCardWhatsAppText(lastCardData, student.name, teacherObj);
      try {
        if (navigator.share && lastRendered.pngFile && (!navigator.canShare || navigator.canShare({ files: [lastRendered.pngFile] }))) {
          await navigator.share({
            files: [lastRendered.pngFile],
            title: `بطاقة الحصة — ${student.name}`,
            text: waText,
          });
          toast("✅ تمت مشاركة بطاقة الحصة بنجاح");
          return;
        }
      } catch (err) {
        if (err && err.name === "AbortError") return;
      }
      // Fallback for desktop / browsers without file Web Share
      triggerPngDownload();
      const rawPhone = (document.getElementById("scard-parent-phone")?.value || "").trim();
      const digits = normalizeWaPhoneDigits(rawPhone);
      const waUrl = digits
        ? `https://wa.me/${digits}?text=${encodeURIComponent(waText)}`
        : `https://wa.me/?text=${encodeURIComponent(waText)}`;
      window.open(waUrl, "_blank", "noopener");
      toast("📥 تم تنزيل صورة البطاقة وفتح واتساب — أرفق الصورة مباشرة بالمحادثة ✅");
    });

    document.getElementById("scard-send-direct-btn")?.addEventListener("click", () => {
      if (!lastRendered || !lastCardData) return;
      const phoneInput = document.getElementById("scard-parent-phone");
      const rawPhone = (phoneInput?.value || "").trim();
      const digits = normalizeWaPhoneDigits(rawPhone);
      if (!digits || digits.length < 8) {
        toast("يرجى إدخال رقم واتساب ولي الأمر في خانة الرقم أعلاه أولاً 📱", true);
        phoneInput?.focus();
        return;
      }
      triggerPngDownload();
      const waText = buildSessionCardWhatsAppText(lastCardData, student.name, teacherObj);
      window.open(`https://wa.me/${digits}?text=${encodeURIComponent(waText)}`, "_blank", "noopener");
      toast("📥 تم حفظ الصورة وفتح محادثة واتساب لولي الأمر — أرفق الصورة وأرسلها ✅");
    });

    document.getElementById("scard-download-btn")?.addEventListener("click", () => {
      if (!lastRendered) return;
      triggerPngDownload("📥 تم حفظ صورة بطاقة الحصة على جهازك ✅");
    });

    document.getElementById("scard-copy-txt-btn")?.addEventListener("click", async () => {
      if (!lastCardData) return;
      const txt = buildSessionCardWhatsAppText(lastCardData, student.name, teacherObj);
      try {
        await navigator.clipboard.writeText(txt);
        toast("📋 تم نسخ نص بطاقة الحصة");
      } catch (_) {
        toast("تعذّر النسخ التلقائي", true);
      }
    });
  }

  function openStudentHifzModal(student, isAdminMode = false, teacherId = "", initialTab = "hifz") {
    let activeSubTab = initialTab === "certs" ? "certs" : "hifz";
    const h = student.hifz || { track: "حفظ القرآن الكريم", currentSpot: "", completedJuz: [], completedSurahs: {}, traits: [], milestones: [], notes: "" };
    const selectedJuz = new Set(Array.isArray(h.completedJuz) ? h.completedJuz.map(Number) : []);
    const reportActivities = collectStudentSessionActivities(student);
    let includeReportActs = reportActivities.length > 0;
    // v161: Surah progress inside each Juz — { "30": Set([78, 79]) }
    const selectedSurahs = {};
    const initCs = normCompletedSurahs(h.completedSurahs);
    Object.keys(initCs).forEach(k => { selectedSurahs[k] = new Set(initCs[k]); });
    const surahSetOf = j => (selectedSurahs[String(j)] || (selectedSurahs[String(j)] = new Set()));
    const surahsDoneCount = j => selectedJuz.has(j) ? juzSurahList(j).length : (selectedSurahs[String(j)] ? selectedSurahs[String(j)].size : 0);
    const getCompletedSurahsObj = () => {
      const out = {};
      Object.keys(selectedSurahs).forEach(k => {
        const arr = Array.from(selectedSurahs[k]).sort((a, b) => a - b);
        if (arr.length) out[k] = arr;
      });
      return out;
    };
    let activeJuz = (() => {
      const partial = Object.keys(initCs).map(Number).filter(j => !selectedJuz.has(j) && initCs[String(j)].length < juzSurahList(j).length);
      return partial.length ? Math.max(...partial) : 30;
    })();
    const selectedTraits = new Set(Array.isArray(h.traits) ? h.traits : []);
    const teacherObj = isAdminMode
      ? ((state.directorFull && state.directorFull.id === teacherId)
          ? state.directorFull
          : ((state.adminTeachers || []).find(x => x.id === teacherId) || null))
      : state.teacher;
    const initWaText = buildStudentAchievementWhatsAppText(student, {
      track: h.track || "حفظ القرآن الكريم",
      currentSpot: h.currentSpot || "",
      juzCompleted: Array.from(selectedJuz).sort((x, y) => x - y),
      completedSurahs: getCompletedSurahsObj(),
      traits: Array.from(selectedTraits),
      newMilestone: "",
      milestones: Array.isArray(h.milestones) ? h.milestones : [],
      notes: h.notes || "",
    }, teacherObj);
    const initWaHref = `https://wa.me/?text=${encodeURIComponent(initWaText)}`;
    const tracks = ["حفظ القرآن الكريم", "تحسين تلاوة وتجويد", "تأسيس وقراءة"];
    const traitOptions = [
      { id: "الالتزام بالحضور", icon: "⏰" },
      { id: "أخلاق الطالب", icon: "🌟" },
      { id: "سرعة الحفظ", icon: "⚡" },
      { id: "المراجعة المستمرة", icon: "🔄" },
      { id: "متابعة الأهل", icon: "👨‍👩‍👧" },
      { id: "حرص الأهل وحضورهم الحصة", icon: "💬" },
      { id: "إتقان التلاوة والتجويد", icon: "📖" },
      { id: "انضباط الطالب", icon: "🎯" },
    ];
    const builtinIds = new Set(traitOptions.map(x => x.id));

    function renderGridHtml() {
      let out = "";
      for (let j = 1; j <= 30; j++) {
        const done = selectedJuz.has(j);
        const tot = juzSurahList(j).length;
        const cnt = surahsDoneCount(j);
        const partial = !done && cnt > 0;
        const cls = `juz-pill${done ? " done" : ""}${partial ? " partial" : ""}${j === activeJuz ? " active" : ""}`;
        const sub = done ? "مكتمل" : (partial ? `${AR_DIG(cnt)}/${AR_DIG(tot)}` : (j === 30 ? "عمّ" : (j === 29 ? "تبارك" : "")));
        out += `<button type="button" class="${cls}" data-juz="${j}" aria-pressed="${j === activeJuz}" title="${esc(juzLabelAr(j))} — اضغط لعرض سوره">`
          + `<span class="jp-num">${done ? "✓ " : ""}${AR_DIG(j)}</span>${sub ? `<span class="jp-sub">${sub}</span>` : ""}</button>`;
      }
      return out;
    }

    function renderSurahPanelHtml() {
      const j = activeJuz;
      const list = juzSurahList(j);
      const done = selectedJuz.has(j);
      const set = selectedSurahs[String(j)] || new Set();
      const cnt = surahsDoneCount(j);
      const chips = list.map(n => {
        const on = done || set.has(n);
        return `<button type="button" class="surah-chip${on ? " done" : ""}" data-surah="${n}" aria-pressed="${on}">${on ? "✓ " : ""}${esc(surahNameAr(n))}</button>`;
      }).join("");
      const spanNote = list.length <= 3 ? `<div class="field-hint" style="margin-top:6px;">ℹ️ تمتد السور الطويلة على أكثر من جزء — حدّد السورة هنا عند إتمام الطالب للمقطع الواقع داخل هذا الجزء.</div>` : "";
      return `
        <div class="sp-head">
          <strong>📖 سور ${esc(juzLabelAr(j))}</strong>
          <span class="mini-chip ${done ? "green" : (cnt ? "gold" : "")}" id="sp-count">${done ? "✓ الجزء مكتمل" : `أتمّ الطالب ${AR_DIG(cnt)} من ${AR_DIG(list.length)} سورة`}</span>
        </div>
        <div class="sp-actions">
          <button type="button" class="btn btn-primary btn-xs" data-sp-action="complete" ${done ? "disabled" : ""}>✅ إتمام الجزء كاملاً</button>
          <button type="button" class="btn btn-outline btn-xs" data-sp-action="clear" ${(!done && !cnt) ? "disabled" : ""}>إلغاء التحديد</button>
        </div>
        <div class="surah-chips-grid">${chips}</div>
        ${spanNote}
      `;
    }

    function renderTraitsHtml() {
      const builtHtml = traitOptions.map(tr => {
        const on = selectedTraits.has(tr.id);
        return `<button type="button" class="trait-chip ${on ? "done" : ""}" data-trait="${esc(tr.id)}">${on ? "✓ " : ""}${tr.icon} ${esc(tr.id)}</button>`;
      }).join("");
      const customHtml = Array.from(selectedTraits)
        .filter(id => !builtinIds.has(id))
        .map(id => `<button type="button" class="trait-chip done" data-trait="${esc(id)}" title="اضغط للإزالة">✓ ✨ ${esc(id)} ×</button>`)
        .join("");
      return builtHtml + customHtml;
    }

    const certs = Array.isArray(student.certificates) ? student.certificates : [];
    const canIssue = Boolean(isAdminMode && ADMIN_TOKEN);
    const issueBoxHtml = canIssue ? `
      <div class="cert-issue-box" id="cert-issue-box" style="background:#F4FBF8;border:1px dashed #9FC5B5;border-radius:12px;padding:11px 12px;display:flex;flex-direction:column;gap:8px;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
          <strong style="color:#0D4A3A;font-size:13.5px;">🎖️ إصدار شهادة جديدة (محلياً)</strong>
          <button type="button" id="cert-issue-toggle" class="btn btn-primary btn-sm">➕ إصدار شهادة</button>
        </div>
        <div class="field-hint" style="font-size:11.5px;line-height:1.6;">
          تُولَّد الشهادة داخل الخادم من أصول الأكاديمية نفسها (بدون أي خدمة خارجية) وتُحفظ دائماً في ملف الطالب.
        </div>
        <div id="cert-issue-form" style="display:none;flex-direction:column;gap:8px;">
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <div style="flex:1;min-width:150px;">
              <label class="field-label">الجزء المُنجَز (يُولّد العنوان والوصف تلقائياً)</label>
              <select id="ci-juz" class="select-input">
                <option value="">— اختر الجزء (اختياري) —</option>
                ${Array.from({ length: 30 }, (_, i) => i + 1).map(j => `<option value="${j}">${esc(j === 30 ? "جزء عمّ (٣٠)" : j === 29 ? "جزء تبارك (٢٩)" : `الجزء ${AR_DIG(j)}`)}</option>`).join("")}
              </select>
            </div>
            <div style="flex:0 0 168px;">
              <label class="field-label">قالب الشهادة</label>
              <select id="ci-template" class="select-input">
                <option value="">تلقائي (حسب جنس الطالب)</option>
                <option value="female">قالب الطالبات</option>
                <option value="male">قالب الطلاب</option>
              </select>
            </div>
          </div>
          <div>
            <label class="field-label">عنوان الشهادة</label>
            <input type="text" id="ci-title" class="text-input" placeholder="مثال: شهادة إتمام حفظ الجزء الثلاثين (جزء عمّ)" />
          </div>
          <div>
            <label class="field-label">وصف الإنجاز (يُطبع كما هو على الشهادة)</label>
            <input type="text" id="ci-achievement" class="text-input" placeholder="مثال: إتمام حفظ الجزء الثلاثين من القرآن الكريم بإتقان وتميّز" />
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <div style="flex:1;min-width:150px;">
              <label class="field-label">اسم المعلم كما يظهر على الشهادة</label>
              <input type="text" id="ci-teacher" class="text-input" placeholder="اتركه فارغاً لاستخدام اسم المعلم المسجّل" />
            </div>
            <div style="flex:0 0 132px;">
              <label class="field-label">تاريخ الإصدار</label>
              <input type="date" id="ci-date" class="text-input" />
            </div>
          </div>
          <div>
            <label class="field-label">صيغة المخاطبة على الشهادة</label>
            <select id="ci-gender" class="select-input">
              <option value="auto">تلقائي (حسب تسجيل الطالب)</option>
              <option value="female">للطالبة</option>
              <option value="male">للطالب</option>
            </select>
          </div>
          <div style="display:flex;gap:8px;">
            <button type="button" id="ci-issue-confirm" class="btn btn-gold btn-sm" style="flex:1;">🎖️ توليد الشهادة وإصدارها</button>
            <button type="button" id="ci-issue-cancel" class="btn btn-outline btn-sm">إلغاء</button>
          </div>
          <div id="ci-issue-status" class="field-hint" style="font-size:11.5px;"></div>
        </div>
      </div>
    ` : "";
    const certsHtml = certs.length ? `
      <div class="cert-vault-box">
        <div class="cert-vault-hdr">
          <strong>🏅 شهادات وتكريمات الأكاديمية (${certs.length})</strong>
          <span class="mini-chip gold">محفوظة دائماً في ملف الطالب</span>
        </div>
        <div class="cert-cards-grid">
          ${certs.map(c => `
            <div class="cert-mini-card">
              ${c.imageUrl ? `
                <button type="button" class="cert-thumb-link" data-view-cert="${esc(c.id)}" title="اضغط لعرض الشهادة بالحجم الكامل" style="padding:0;cursor:pointer;">
                  <img src="${esc(c.imageUrl)}" alt="${esc(c.title)}" loading="lazy" />
                </button>
              ` : ""}
              <div class="cert-mini-body">
                <div class="cert-mini-title">🎖️ ${esc(c.title)}</div>
                ${c.achievement ? `<div class="cert-mini-sub">${esc(c.achievement)}</div>` : ""}
                ${c.issuedAt ? `<div class="cert-mini-sub" style="font-size:11px;">🗓️ صادرة: ${esc(String(c.issuedAt).slice(0, 10))}</div>` : ""}
                <div class="cert-mini-meta">
                  <span>📅 ${esc(c.date || "")}</span>
                  <div style="display:flex;gap:5px;">
                    ${c.imageUrl ? `<button type="button" class="btn btn-primary btn-xs" data-view-cert="${esc(c.id)}">👁️ عرض / حفظ</button>` : ""}
                    ${(isAdminMode && ADMIN_TOKEN) ? `<button type="button" class="btn btn-outline btn-xs" style="color:#B42318;border-color:#FECACA;" data-del-cert="${esc(c.id)}">🗑️</button>` : ""}
                  </div>
                </div>
              </div>
            </div>
          `).join("")}
        </div>
        ${issueBoxHtml}
      </div>
    ` : `
      <div class="cert-vault-empty">
        <span>🏅</span>
        <div>
          <strong>قسم الشهادات والتكريمات</strong>
          <div class="field-hint">تُحفظ هنا تلقائياً كل شهادة تقدير أو تكريم يصدرها الأستاذ مصطفى للطالب من الأكاديمية 🌿</div>
          ${canIssue ? `<div class="field-hint" style="margin-top:6px;">➕ يمكنك كذلك إصدار شهادة لهذا الطالب محلياً من الزر أدناه.</div>` : ""}
        </div>
      </div>
      ${issueBoxHtml}
    `;

    const histHtml = (h.milestones || []).slice().reverse().map(m =>
      `<div class="hifz-log-item"><span>🏆 ${esc(m.label)}</span><span class="field-hint">${esc(m.date || "")}${m.teacher ? ` · ${esc(m.teacher)}` : ""}</span></div>`
    ).join("");

    openModal(`
      <div class="modal-head">
        <div>
          <h3 class="modal-title">🏆 الإنجاز والشهادات — ${esc(student.name)}</h3>
          <div class="field-hint">تُحفظ هذه البيانات تلقائياً وتنتقل مع الطالب إذا نُقل لمعلم آخر</div>
        </div>
        <button type="button" class="icon-close" data-close-modal aria-label="إغلاق">✕</button>
      </div>
      <div class="modal-student-verify-pill" style="margin:10px 14px 2px;flex-shrink:0;">
        <span>👤 ملف الإنجاز والشهادات للطالب:</span>
        <strong>${esc(student.name)}</strong>
      </div>
      <div class="hf-subtabs-bar" style="display:flex;gap:6px;padding:10px 14px 0;background:#F8FBF9;border-bottom:1px solid #E2ECE7;flex-shrink:0;">
        <button type="button" class="hf-subtab-btn ${activeSubTab === "hifz" ? "active" : ""}" data-hf-subtab="hifz">🏆 الإنجاز ومميزات الطالب</button>
        <button type="button" class="hf-subtab-btn ${activeSubTab === "certs" ? "active" : ""}" data-hf-subtab="certs">🏅 الشهادات والتكريم (${certs.length})</button>
      </div>
      <div id="hf-pane-certs" class="modal-body" style="display:${activeSubTab === "certs" ? "flex" : "none"};flex-direction:column;gap:12px;">
        ${certsHtml}
        <div class="modal-foot">
          <button type="button" class="btn btn-outline" style="flex:1;justify-content:center;" data-hf-subtab="hifz">🏆 الانتقال إلى الإنجاز ومميزات الطالب</button>
          <button type="button" class="btn btn-primary" data-close-modal>إغلاق</button>
        </div>
      </div>
      <form id="student-hifz-form" class="modal-body" style="display:${activeSubTab === "hifz" ? "flex" : "none"};flex-direction:column;gap:12px;">
        <div>
          <label class="field-label">⭐ صفات ومميزات الطالب (اضغط للاختيار — وتظهر للإدارة فوراً)</label>
          <div id="hf-traits-grid" class="traits-grid">${renderTraitsHtml()}</div>
          <div style="display:flex;gap:6px;margin-top:8px;">
            <input type="text" id="hf-custom-trait-input" class="text-input" style="flex:1;padding:8px 10px;font-size:13px;" placeholder="➕ أضف أي صفة خاصة بالطالب (مثال: صوت جميل بالتلاوة / مبادر ومجتهد)…" />
            <button type="button" id="hf-add-custom-trait" class="btn btn-outline btn-sm" style="white-space:nowrap;border-color:#0D4A3A;color:#0D4A3A;font-weight:800;">➕ إضافة</button>
          </div>
        </div>
        <div>
          <label class="field-label">المسار التعليمي</label>
          <select id="hf-track" class="select-input">
            ${tracks.map(tr => `<option value="${esc(tr)}" ${(h.track || tracks[0]) === tr ? "selected" : ""}>${esc(tr)}</option>`).join("")}
          </select>
        </div>
        <div>
          <label class="field-label">📍 أين وصل الطالب حالياً (السورة / الآية / الصفحة)</label>
          <input type="text" id="hf-spot" class="text-input" value="${esc(h.currentSpot || "")}" placeholder="مثال: سورة البقرة — آية ١٤٢" />
        </div>
        <div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <label class="field-label" style="margin:0;">🏅 الأجزاء (اضغط على أي جزء لعرض سوره وتحديد ما أتمّه الطالب)</label>
            <span id="hf-juz-count" class="mini-chip gold">${AR_DIG(selectedJuz.size)} / ٣٠ جزء</span>
          </div>
          <div id="hf-juz-grid" class="juz-grid">${renderGridHtml()}</div>
          <div class="surah-panel" id="hf-surah-panel" aria-live="polite">
            <div class="sp-title">📖 السور المنجزة داخل الجزء</div>
            <div id="hf-surah-panel-body">${renderSurahPanelHtml()}</div>
          </div>
        </div>
        <div>
          <label class="field-label">✨ إضافة إنجاز أو تميّز خاص (اختياري)</label>
          <input type="text" id="hf-milestone" class="text-input" placeholder="مثال: متفوّق في أحكام التجويد / أتمّ سورة يس بإتقان" />
        </div>
        <div id="hf-acts-report-sec" style="background:#F4FBF8;border:1px solid #CBE0D7;border-radius:10px;padding:9px 10px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
            <label style="display:flex;align-items:center;gap:6px;font-size:12.5px;font-weight:800;color:#0D4A3A;cursor:pointer;">
              <input type="checkbox" id="hf-include-acts" ${includeReportActs ? "checked" : ""} />
              <span>🎯 تضمين أنشطة الحصص في تقرير الأهل (اختياري)</span>
            </label>
            <button type="button" id="hf-clear-acts" class="scard-act-clear" style="display:${reportActivities.length ? "inline-block" : "none"};">🗑️ حذف الكل</button>
          </div>
          <div id="hf-acts-chips" style="display:${reportActivities.length ? "flex" : "none"};flex-wrap:wrap;gap:6px;margin-top:7px;"></div>
          <div style="display:flex;gap:6px;margin-top:7px;">
            <input type="text" id="hf-add-act-input" maxlength="90" class="text-input" style="flex:1;padding:6px 9px;font-size:12.5px;" placeholder="＋ أضف نشاطاً للتقرير (ألعاب تفاعلية، قصص، شرح آيات/تجويد)…" />
            <button type="button" id="hf-add-act-btn" class="btn btn-outline btn-sm" style="white-space:nowrap;border-color:#0F766E;color:#0F766E;font-weight:800;">＋ إضافة</button>
          </div>
        </div>
        <div>
          <label class="field-label">📝 ملاحظات إضافية عن المستوى والأداء</label>
          <textarea id="hf-notes" class="textarea-input" style="min-height:62px;" placeholder="أي تفاصيل إضافية تفيد الإدارة أو المعلم القادم…">${esc(h.notes || "")}</textarea>
        </div>
        ${histHtml ? `
          <div class="panel-card" style="padding:10px;">
            <strong style="display:block;margin-bottom:6px;color:#0D4A3A;">📜 سجل إنجازات الطالب (${h.milestones.length})</strong>
            <div class="hifz-log-list">${histHtml}</div>
          </div>
        ` : ""}
        <div class="hf-wa-share-bar">
          <button type="button" id="hf-pdf-report-btn" class="btn btn-gold hf-pdf-btn">📄 إنشاء وإرسال تقرير مفصّل PDF للأهل</button>
          <div class="hf-wa-share-row">
            <a href="${initWaHref}" target="_blank" rel="noopener" id="hf-wa-send-btn" class="btn sdm-wa-btn" style="flex:1;text-decoration:none;text-align:center;">📲 إرسال الإنجاز للأهل واتساب</a>
            <button type="button" id="hf-wa-copy-btn" class="btn btn-outline hf-wa-copy-btn">📋 نسخ</button>
          </div>
          <div class="hf-share-privacy-note">🔒 تقرير تربوي خاص بالأهل — بدون أي ذكر لعدد الحصص أو الاشتراكات، ويُحفظ تلقائياً لمتابعة الإدارة</div>
        </div>
        <div class="modal-foot">
          <button type="submit" id="hf-save-btn" class="btn btn-primary" style="flex:1;justify-content:center;">💾 اعتماد وتحديث إنجاز الطالب</button>
          <button type="button" class="btn btn-outline" data-close-modal>إغلاق</button>
        </div>
      </form>
    `);

    document.querySelectorAll("[data-view-cert]").forEach(btn => {
      btn.addEventListener("click", () => {
        const cert = certs.find(x => x.id === btn.dataset.viewCert);
        if (cert) openCertLightbox(cert, student.name);
      });
    });
    // ── LOCAL certificate issuance (admin-authorised, proposed replacement) ──
    const issueToggle = document.getElementById("cert-issue-toggle");
    if (issueToggle) {
      const issueForm = document.getElementById("cert-issue-form");
      const statusEl = document.getElementById("ci-issue-status");
      const teacherInput = document.getElementById("ci-teacher");
      const genderSel = document.getElementById("ci-gender");
      const dateInput = document.getElementById("ci-date");
      const juzSel = document.getElementById("ci-juz");
      const templateSel = document.getElementById("ci-template");
      const titleInput = document.getElementById("ci-title");
      const achievementInput = document.getElementById("ci-achievement");
      const defaultTeacherName = "";
      if (teacherInput) teacherInput.value = defaultTeacherName;
      if (genderSel) genderSel.value = "auto";
      if (dateInput) dateInput.value = state.today || new Date().toISOString().slice(0, 10);
      // One idempotency key per opened form: a retry (double submit / reload of the
      // same attempt) reuses it, so the server returns the already-issued record.
      const issuanceRequestId = "crq_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 10);
      const setStatus = (msg, isErr) => {
        if (!statusEl) return;
        statusEl.textContent = msg || "";
        statusEl.style.color = isErr ? "#B42318" : "#0D4A3A";
      };
      // Selecting a Juz auto-composes the title + achievement (no manual design).
      juzSel?.addEventListener("change", () => {
        const j = Number(juzSel.value) || 0;
        if (!j) return;
        const ord = juzOrdinalAr(j);
        const nm = j === 30 ? " (جزء عمّ)" : j === 29 ? " (جزء تبارك)" : "";
        if (titleInput) titleInput.value = `شهادة إتمام حفظ الجزء ${ord}${nm}`;
        if (achievementInput) achievementInput.value = `إتمام حفظ الجزء ${ord}${nm} من القرآن الكريم بإتقان وتميّز`;
        setStatus(`تم توليد نص الجزء ${AR_DIG(j)} تلقائياً — يمكنك تعديله قبل الإصدار.`);
      });
      issueToggle.addEventListener("click", () => {
        const open = issueForm.style.display === "flex";
        issueForm.style.display = open ? "none" : "flex";
        issueToggle.textContent = open ? "➕ إصدار شهادة" : "✕ إغلاق النموذج";
        setStatus("");
      });
      document.getElementById("ci-issue-cancel")?.addEventListener("click", () => {
        issueForm.style.display = "none";
        issueToggle.textContent = "➕ إصدار شهادة";
        setStatus("");
      });
      document.getElementById("ci-issue-confirm")?.addEventListener("click", async (ev) => {
        const btn = ev.currentTarget;
        const title = String(titleInput?.value || "").trim();
        const achievement = String(achievementInput?.value || "").trim();
        const juz = juzSel && juzSel.value ? Number(juzSel.value) : null;
        if (!title && !juz) return setStatus("يرجى إدخال عنوان الشهادة أو اختيار الجزء", true);
        if (!achievement && !juz) return setStatus("يرجى إدخال وصف الإنجاز أو اختيار الجزء", true);
        btn.disabled = true;
        setStatus("⏳ جارٍ توليد الشهادة محلياً (صورة عالية الدقة + PDF)…");
        try {
          const res = await apiFetch("/api/admin/student/certificate/issue", {
            method: "POST",
            body: {
              teacherId, studentId: student.id, title, achievement,
              juz,
              certTemplate: String(templateSel?.value || ""),
              requestId: issuanceRequestId,
              teacherName: String(teacherInput?.value || "").trim(),
              date: String(dateInput?.value || "").trim(),
              studentGender: String(genderSel?.value || "auto"),
            },
          });
          const freshStu = (res.teacher?.students || []).find(x => x.id === student.id);
          if (state.directorFull && state.directorFull.id === teacherId && res.teacher) state.directorFull = res.teacher;
          toast(res.deduped ? "🎖️ الشهادة مُصدَرة مسبقاً — تم تجنّب التكرار" : "🎖️ تم إصدار الشهادة وحفظها في ملف الطالب");
          if (freshStu) openStudentHifzModal(freshStu, true, teacherId, "certs");
          else closeModal();
        } catch (err) {
          btn.disabled = false;
          setStatus(err.message || "تعذّر إصدار الشهادة", true);
        }
      });
    }
    document.querySelectorAll("[data-del-cert]").forEach(btn => {
      btn.addEventListener("click", async () => {
        if (!confirm("هل تريد حذف هذه الشهادة من ملف الطالب؟")) return;
        try {
          const res = await apiFetch("/api/admin/student/certificate/delete", {
            method: "POST",
            body: { teacherId, studentId: student.id, certId: btn.dataset.delCert },
          });
          toast("🗑️ تم حذف الشهادة");
          const freshStu = (res.teacher?.students || []).find(x => x.id === student.id);
          if (state.directorFull && state.directorFull.id === teacherId && res.teacher) state.directorFull = res.teacher;
          if (freshStu) openStudentHifzModal(freshStu, true, teacherId);
          else closeModal();
        } catch (err) {
          toast(err.message || "تعذّر حذف الشهادة", true);
        }
      });
    });
    document.querySelectorAll("[data-hf-subtab]").forEach(btn => {
      btn.addEventListener("click", () => {
        activeSubTab = btn.dataset.hfSubtab === "certs" ? "certs" : "hifz";
        document.querySelectorAll(".hf-subtab-btn").forEach(b => b.classList.toggle("active", b.dataset.hfSubtab === activeSubTab));
        const pCerts = document.getElementById("hf-pane-certs");
        const pHifz = document.getElementById("student-hifz-form");
        if (pCerts) pCerts.style.display = activeSubTab === "certs" ? "flex" : "none";
        if (pHifz) pHifz.style.display = activeSubTab === "hifz" ? "flex" : "none";
      });
    });
    const getLiveHifzData = () => ({
      track: document.getElementById("hf-track")?.value || h.track || "حفظ القرآن الكريم",
      currentSpot: String(document.getElementById("hf-spot")?.value || "").trim(),
      juzCompleted: Array.from(selectedJuz).sort((x, y) => x - y),
      completedSurahs: getCompletedSurahsObj(),
      traits: Array.from(selectedTraits),
      newMilestone: String(document.getElementById("hf-milestone")?.value || "").trim(),
      milestones: Array.isArray(h.milestones) ? h.milestones : [],
      sessionActivities: includeReportActs ? reportActivities.slice() : [],
      notes: String(document.getElementById("hf-notes")?.value || "").trim(),
    });
    const getLiveHifzSnap = () => {
      const d = getLiveHifzData();
      return JSON.stringify({
        track: d.track,
        currentSpot: d.currentSpot,
        juzCompleted: d.juzCompleted,
        completedSurahs: d.completedSurahs,
        traits: [...d.traits].sort(),
        newMilestone: d.newMilestone,
        notes: d.notes,
      });
    };
    let lastSavedSnap = getLiveHifzSnap();
    let silentSaveInFlight = false;

    const syncHifzWaHref = () => {
      const waText = buildStudentAchievementWhatsAppText(student, getLiveHifzData(), teacherObj);
      const sendBtn = document.getElementById("hf-wa-send-btn");
      if (sendBtn) sendBtn.setAttribute("href", `https://wa.me/?text=${encodeURIComponent(waText)}`);
      return waText;
    };

    const silentSaveHifzInBg = (reportAction = "", forceLog = false) => {
      const curSnap = getLiveHifzSnap();
      const hasChanges = curSnap !== lastSavedSnap;
      if (!hasChanges && !forceLog) return;
      if (silentSaveInFlight) return;
      silentSaveInFlight = true;
      const d = getLiveHifzData();
      const payload = {
        track: d.track,
        currentSpot: d.currentSpot,
        completedJuz: d.juzCompleted,
        completedSurahs: d.completedSurahs,
        traits: d.traits,
        newMilestone: d.newMilestone,
        notes: d.notes,
        ...(reportAction ? { reportAction } : {}),
      };
      (async () => {
        try {
          if (isAdminMode && teacherId) {
            const res = await apiFetch("/api/admin/student/hifz", {
              method: "POST",
              body: { teacherId, studentId: student.id, ...payload },
            });
            if (res?.teacher) {
              const idx = state.adminTeachers.findIndex(x => x.id === teacherId);
              if (idx !== -1) state.adminTeachers[idx] = res.teacher;
              if (state.directorFull && state.directorFull.id === teacherId) state.directorFull = res.teacher;
              const freshStu = (res.teacher.students || []).find(x => x.id === student.id);
              if (freshStu?.hifz) {
                h.milestones = freshStu.hifz.milestones || h.milestones;
                student.hifz = freshStu.hifz;
              }
            }
          } else if (!isAdminMode) {
            if (state.dirty && state.teacher) {
              try { await saveTeacherSheet({ silent: true, skipRender: true }); } catch (_) {}
            }
            const res = await apiFetch("/api/teacher/student/hifz", {
              method: "POST",
              body: { id: student.id, ...payload },
            });
            if (res?.teacher) {
              state.teacher = res.teacher;
              state.dirty = false;
              const freshStu = (res.teacher.students || []).find(x => x.id === student.id);
              if (freshStu?.hifz) {
                h.milestones = freshStu.hifz.milestones || h.milestones;
                student.hifz = freshStu.hifz;
              }
            }
          }
          const msInp = document.getElementById("hf-milestone");
          if (msInp && d.newMilestone) msInp.value = "";
          lastSavedSnap = getLiveHifzSnap();
          syncHifzWaHref();
        } catch (_) {} finally {
          silentSaveInFlight = false;
        }
      })();
    };

    ["hf-track", "hf-spot", "hf-milestone", "hf-notes"].forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener("input", syncHifzWaHref);
      el.addEventListener("change", syncHifzWaHref);
    });

    const renderHfReportActs = () => {
      const wrap = document.getElementById("hf-acts-chips");
      const clr = document.getElementById("hf-clear-acts");
      const chk = document.getElementById("hf-include-acts");
      if (chk) chk.checked = includeReportActs;
      if (clr) clr.style.display = reportActivities.length ? "inline-block" : "none";
      if (!wrap) return;
      if (!reportActivities.length) {
        wrap.style.display = "none";
        wrap.innerHTML = "";
        syncHifzWaHref();
        return;
      }
      wrap.style.display = "flex";
      wrap.innerHTML = reportActivities.map((a, idx) =>
        `<span class="scard-act-chip" style="opacity:${includeReportActs ? "1" : "0.45"};">${esc(a)} <button type="button" class="scard-act-chip-del" data-hf-del-act="${idx}" aria-label="حذف">✕</button></span>`
      ).join("");
      wrap.querySelectorAll("[data-hf-del-act]").forEach(b => {
        b.addEventListener("click", () => {
          const i = Number(b.dataset.hfDelAct);
          if (Number.isFinite(i)) reportActivities.splice(i, 1);
          if (!reportActivities.length) includeReportActs = false;
          renderHfReportActs();
        });
      });
      syncHifzWaHref();
    };
    renderHfReportActs();
    document.getElementById("hf-include-acts")?.addEventListener("change", (e) => {
      includeReportActs = Boolean(e.target?.checked);
      renderHfReportActs();
    });
    document.getElementById("hf-clear-acts")?.addEventListener("click", () => {
      reportActivities.length = 0;
      includeReportActs = false;
      renderHfReportActs();
    });
    const addHfReportAct = () => {
      const inp = document.getElementById("hf-add-act-input");
      const val = String(inp?.value || "").trim().slice(0, 90);
      if (!val) return;
      if (!reportActivities.includes(val)) reportActivities.push(val);
      includeReportActs = true;
      if (inp) inp.value = "";
      renderHfReportActs();
    };
    document.getElementById("hf-add-act-btn")?.addEventListener("click", addHfReportAct);
    document.getElementById("hf-add-act-input")?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); addHfReportAct(); }
    });

    const addCustomTrait = () => {
      const inp = document.getElementById("hf-custom-trait-input");
      const val = String(inp?.value || "").trim().slice(0, 60);
      if (!val) return;
      selectedTraits.add(val);
      if (inp) inp.value = "";
      const g = document.getElementById("hf-traits-grid");
      if (g) g.innerHTML = renderTraitsHtml();
      syncHifzWaHref();
      toast(`✨ تمت إضافة الصفة: ${val} (اضغط اعتماد وحفظ لتثبيتها)`);
    };
    document.getElementById("hf-add-custom-trait")?.addEventListener("click", addCustomTrait);
    document.getElementById("hf-custom-trait-input")?.addEventListener("keydown", e => {
      if (e.key === "Enter") { e.preventDefault(); addCustomTrait(); }
    });
    document.getElementById("hf-traits-grid")?.addEventListener("click", e => {
      const btn = e.target.closest("[data-trait]");
      if (!btn) return;
      const tid = btn.dataset.trait;
      if (selectedTraits.has(tid)) selectedTraits.delete(tid); else selectedTraits.add(tid);
      const opt = traitOptions.find(o => o.id === tid);
      btn.classList.toggle("done", selectedTraits.has(tid));
      btn.textContent = `${selectedTraits.has(tid) ? "✓ " : ""}${opt ? opt.icon + " " : ""}${tid}`;
      syncHifzWaHref();
    });

    const gridEl = document.getElementById("hf-juz-grid");
    const cntEl = document.getElementById("hf-juz-count");
    const spBody = document.getElementById("hf-surah-panel-body");
    const rerenderJuzUi = () => {
      if (gridEl) gridEl.innerHTML = renderGridHtml();
      if (spBody) spBody.innerHTML = renderSurahPanelHtml();
      if (cntEl) cntEl.textContent = `${AR_DIG(selectedJuz.size)} / ٣٠ جزء`;
      syncHifzWaHref();
    };
    if (gridEl) {
      // v161: tapping a Juz only OPENS its Surah list (never toggles the whole Juz by accident)
      gridEl.addEventListener("click", e => {
        const btn = e.target.closest("[data-juz]");
        if (!btn) return;
        activeJuz = Number(btn.dataset.juz);
        rerenderJuzUi();
        document.getElementById("hf-surah-panel")?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      });
    }
    if (spBody) {
      spBody.addEventListener("click", e => {
        const j = activeJuz;
        const list = juzSurahList(j);
        const act = e.target.closest("[data-sp-action]");
        if (act) {
          if (act.dataset.spAction === "complete") {
            selectedSurahs[String(j)] = new Set(list);
            selectedJuz.add(j);
          } else if (act.dataset.spAction === "clear") {
            if (selectedJuz.has(j) && !confirm(`هل تريد إلغاء إتمام ${juzLabelAr(j)} وكل سوره المحددة؟`)) return;
            delete selectedSurahs[String(j)];
            selectedJuz.delete(j);
          }
          rerenderJuzUi();
          return;
        }
        const chip = e.target.closest("[data-surah]");
        if (!chip) return;
        const n = Number(chip.dataset.surah);
        const set = surahSetOf(j);
        if (selectedJuz.has(j)) {
          // Juz was fully completed (possibly before v161 with no Surah detail): expand then uncheck this one
          list.forEach(x => set.add(x));
          selectedJuz.delete(j);
          set.delete(n);
        } else if (set.has(n)) {
          set.delete(n);
        } else {
          set.add(n);
          if (list.every(x => set.has(x))) {
            selectedJuz.add(j);
            toast(`🎉 اكتملت كل سور ${juzLabelAr(j)} — تم تسجيل إتمام الجزء`);
          }
        }
        rerenderJuzUi();
      });
    }

    // Ensure initial href is synced
    syncHifzWaHref();

    document.getElementById("hf-wa-send-btn")?.addEventListener("click", () => {
      syncHifzWaHref();
      const changed = getLiveHifzSnap() !== lastSavedSnap;
      silentSaveHifzInBg("whatsapp", true);
      if (changed) toast("📲 تم فتح واتساب وحفظ الإنجاز تلقائياً للمتابعة ✅");
    });

    document.getElementById("hf-wa-copy-btn")?.addEventListener("click", async () => {
      const txt = syncHifzWaHref();
      try {
        await navigator.clipboard.writeText(txt);
        toast("✅ تم نسخ تقرير إنجاز الطالب — جاهز للإرسال على واتساب");
      } catch (_) {
        try {
          const ta = document.createElement("textarea");
          ta.value = txt;
          ta.style.position = "fixed";
          ta.style.opacity = "0";
          document.body.appendChild(ta);
          ta.select();
          document.execCommand("copy");
          ta.remove();
          toast("✅ تم نسخ تقرير إنجاز الطالب — جاهز للإرسال على واتساب");
        } catch (__) {
          toast("تعذّر النسخ التلقائي، استخدم زر واتساب المباشر", true);
        }
      }
    });

    document.getElementById("hf-pdf-report-btn")?.addEventListener("click", () => {
      const liveSnapshot = getLiveHifzData();
      silentSaveHifzInBg("pdf", true);
      openStudentAchievementPdfPreview(student, liveSnapshot, teacherObj, () => {
        openStudentHifzModal(student, isAdminMode, teacherId, "hifz");
      });
    });

    document.getElementById("student-hifz-form")?.addEventListener("submit", async e => {
      e.preventDefault();
      const btn = document.getElementById("hf-save-btn");
      if (btn) { btn.disabled = true; btn.textContent = "⏳ جاري التحديث…"; }
      try {
        const payload = {
          track: document.getElementById("hf-track").value,
          currentSpot: document.getElementById("hf-spot").value.trim(),
          completedJuz: Array.from(selectedJuz).sort((x, y) => x - y),
          completedSurahs: getCompletedSurahsObj(),
          traits: Array.from(selectedTraits),
          newMilestone: document.getElementById("hf-milestone").value.trim(),
          notes: document.getElementById("hf-notes").value.trim(),
        };
        if (isAdminMode) {
          const res = await apiFetch("/api/admin/student/hifz", {
            method: "POST",
            body: { teacherId, studentId: student.id, ...payload },
          });
          const idx = state.adminTeachers.findIndex(x => x.id === teacherId);
          if (idx !== -1 && res.teacher) state.adminTeachers[idx] = res.teacher;
          if (state.directorFull && state.directorFull.id === teacherId && res.teacher) state.directorFull = res.teacher;
          closeModal();
          toast("✅ تم تحديث إنجاز الطالب بنجاح");
        } else {
          if (state.dirty && state.teacher) {
            try { await saveTeacherSheet({ silent: true, skipRender: true }); } catch (_) {}
          }
          const res = await apiFetch("/api/teacher/student/hifz", {
            method: "POST",
            body: { id: student.id, ...payload },
          });
          state.teacher = res.teacher;
          state.dirty = false;
          closeModal();
          renderTeacherView();
          toast("✅ تم تحديث إنجاز الطالب وإرساله للوحة الإدارة");
        }
      } catch (err) {
        toast(err.message || "تعذّر تحديث إنجاز الطالب", true);
        if (btn) { btn.disabled = false; btn.textContent = "💾 اعتماد وتحديث إنجاز الطالب"; }
      }
    });
  }


  // =========================================================================
  // PWA 1-TAP INSTALL / HOME SCREEN ICON HELPER (SEPARATE ADMIN & TEACHER ICONS)
  // =========================================================================
  let deferredInstallPrompt = null;
  const isStandaloneApp = () =>
    window.matchMedia?.("(display-mode: standalone)")?.matches || window.navigator.standalone === true;

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }
  window.addEventListener("beforeinstallprompt", e => {
    e.preventDefault();
    deferredInstallPrompt = e;
    document.querySelectorAll("[data-install-app]").forEach(b => b.classList.add("ready-native"));
  });

  async function triggerInstallApp(mode) {
    const isAdm = mode === "admin";
    const appName = isAdm ? "إدارة اقرأ" : "أكاديمية اقرأ";
    const iconUrl = isAdm ? "/icon-admin-512.png" : "/icon-teacher-512.png";
    if (deferredInstallPrompt) {
      try {
        deferredInstallPrompt.prompt();
        const choice = await deferredInstallPrompt.userChoice;
        deferredInstallPrompt = null;
        if (choice && choice.outcome === "accepted") {
          toast(`✅ جاري تثبيت أيقونة «${appName}» على شاشتك الرئيسية!`);
          return;
        }
      } catch (_) {}
    }
    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent);
    openModal(`
      <div class="modal-head">
        <h3 class="modal-title">📲 تثبيت أيقونة «${esc(appName)}»</h3>
        <button type="button" class="icon-close" data-close-modal aria-label="إغلاق">✕</button>
      </div>
      <div class="modal-body" style="display:flex;flex-direction:column;gap:12px;text-align:center;">
        <div style="display:flex;flex-direction:column;align-items:center;gap:8px;padding:6px 0;">
          <img src="${iconUrl}" alt="${esc(appName)}" width="84" height="84" style="border-radius:20px;box-shadow:0 8px 22px rgba(13,74,58,0.2);" />
          <strong style="font-size:16px;color:#0D4A3A;">${esc(appName)}</strong>
          <span class="field-hint">${isAdm ? "أيقونة الإدارة الخاصة (خضراء بالتاج الذهبي) — منفصلة تماماً عن أيقونة المعلمين" : "أيقونة المعلمين والمعلمات — تفتح كشفك مباشرة بضغطة واحدة"}</span>
        </div>
        <div class="panel-card" style="text-align:right;padding:12px;display:flex;flex-direction:column;gap:8px;">
          ${isIOS ? `
            <div style="font-weight:800;color:#0D4A3A;">📱 خطوات التثبيت على الآيفون (Safari):</div>
            <div>١) اضغط على زر المشاركة <strong>⬆️</strong> في أسفل الشاشة.</div>
            <div>٢) اختر <strong>«إضافة إلى الشاشة الرئيسية»</strong> ثم اضغط <strong>«إضافة»</strong>.</div>
          ` : `
            <div style="font-weight:800;color:#0D4A3A;">📱 خطوات التثبيت على الأندرويد (خطوتان فقط):</div>
            <div>١) اضغط على قائمة المتصفح (<strong>⋮</strong> بالأعلى أو <strong>☰</strong> بالأسفل).</div>
            <div>٢) اختر <strong>«التثبيت وإنشاء اختصار»</strong> أو <strong>«تثبيت التطبيق»</strong> ← ثم <strong>«تثبيت»</strong> (Install / Add to Home screen).</div>
          `}
        </div>
        <div class="modal-foot">
          <button type="button" class="btn btn-primary" style="width:100%;justify-content:center;" data-close-modal>تمام، فهمت ✅</button>
        </div>
      </div>
    `);
  }

  document.addEventListener("click", e => {
    const btn = e.target.closest("[data-install-app]");
    if (btn) triggerInstallApp(btn.dataset.installApp || "teacher");
  });

  // =========================================================================
  // LOCK SCREEN
  // =========================================================================
  function renderLockScreen(errorMsg = "") {
    state.mode = "lock";
    document.title = "أكاديمية اقرأ";
    $app.innerHTML = `
      <main class="lock-screen">
        <div class="lock-card">
          <div class="logo-ring lg">
            <img src="/logo-clean.png" alt="شعار أكاديمية اقرأ التعليمية" width="76" height="76" />
          </div>
          <span class="lock-badge">🔒 بوابة خاصة بكادر الأكاديمية</span>
          <h1>بوابة الدوام والحصص</h1>
          <p class="lock-subtitle">أكاديمية اقرأ التعليمية</p>
          ${errorMsg ? `<p class="lock-msg error">${esc(errorMsg)}</p>` : ""}
          <form id="lock-phone-login-form" style="margin:14px 0;text-align:right;display:flex;flex-direction:column;gap:10px;">
            <label class="field-label" style="text-align:right;margin:0;">📱 أدخل رقم الواتساب/الهاتف المسجّل به لفتح كشفك:</label>
            <input type="tel" id="lock-phone-input" class="text-input" dir="ltr" required placeholder="07xxxxxxxx" autocomplete="tel" />
            <label class="field-label" style="text-align:right;margin:0;">🔒 الرمز السري (٤ أرقام):</label>
            <input type="password" id="lock-pin-input" class="text-input" dir="ltr" inputmode="numeric" maxlength="6" placeholder="أدخل رمزك السري (اتركه فارغاً إن لم تعيّنه بعد)" />
            <button type="submit" id="lock-phone-submit" class="btn btn-primary" style="width:100%;justify-content:center;padding:12px;">دخول إلى كشفي ✅</button>
            <div class="field-hint" style="text-align:center;">يُطلب الرقم مرة واحدة فقط على هذا التطبيق — وبعدها يفتح كشفك مباشرة تلقائياً 🌿</div>
          </form>
          <div class="lock-footer">
            إدارة أكاديمية اقرأ التعليمية • للاستفسار عبر واتساب: 0782402029
          </div>
        </div>
      </main>
    `;
    document.getElementById("lock-phone-login-form")?.addEventListener("submit", async e => {
      e.preventDefault();
      const phone = document.getElementById("lock-phone-input").value.trim();
      const btn = document.getElementById("lock-phone-submit");
      if (!phone) return;
      if (btn) { btn.disabled = true; btn.textContent = "⏳ جاري فتح كشفك…"; }
      try {
        const pinVal = (document.getElementById("lock-pin-input")?.value || "").trim();
        const res = await apiFetch("/api/public/login", { method: "POST", body: { phone, pin: pinVal } });
        try {
          localStorage.setItem("iqra_teacher_token", res.token);
          localStorage.setItem("iqra_teacher_saved", JSON.stringify({ token: res.token, name: res.name || "" }));
        } catch (_) {}
        location.replace("/?t=" + encodeURIComponent(res.token));
      } catch (err) {
        toast(err.message || "لم نجد حساباً بهذا الرقم — تأكد من الرقم أو سجّل من رابط المجموعة", true);
        if (btn) { btn.disabled = false; btn.textContent = "دخول إلى كشفي ✅"; }
      }
    });
  }

  // =========================================================================
  // OFFICIAL A4 PRINT / PDF STATEMENT BUILDER
  // =========================================================================
  function buildPrintSheet(teacher) {
    const students = teacher.students || [];
    let sumTotal = 0, sumPaid = 0, sumUnpaid = 0, sumToday = 0;
    const rowsHtml = students.map((s, idx) => {
      const paid = Number(s.paid) || 0;
      const unpaid = Number(s.unpaid) || 0;
      const total = paid + unpaid;
      const todayCnt = Number(s.todayCount) || 0;
      sumTotal += total;
      sumPaid += paid;
      sumUnpaid += unpaid;
      sumToday += todayCnt;
      const noteParts = [];
      if (todayCnt > 0) noteParts.push(`حصص اليوم: ${todayCnt}`);
      if (s.note) noteParts.push(s.note);
      return `
        <tr>
          <td>${idx + 1}</td>
          <td class="right"><strong>${esc(s.name)}</strong>${s.status === "transferred" ? ` <span style="color:#99711E;font-size:0.82em;">(منقول)</span>` : ""}</td>
          <td>${esc(s.schedule || "حصتان/أسبوع")}</td>
          <td><strong>${total}</strong></td>
          <td>${paid}</td>
          <td><strong>${fmtSignedHtml(unpaid)}</strong></td>
          <td class="right">${esc(noteParts.join(" — ") || "—")}</td>
        </tr>
      `;
    }).join("");

    const roleLabel = teacher.gender === "female" ? "المعلمة" : "المعلم";
    $print.innerHTML = `
      <header class="ps-header">
        <div class="ps-brand">
          <img class="ps-logo" src="/logo-clean.png" alt="أكاديمية اقرأ التعليمية" />
          <div>
            <div class="ps-academy">أكاديمية اقرأ التعليمية</div>
            <div class="ps-doc-title">كشف الدوام والحصص المدقّق والمراجع</div>
          </div>
        </div>
        <div class="ps-date-box">
          <div><strong>التاريخ:</strong> ${esc(state.today)}</div>
          <div>${esc(state.todayLabel)}</div>
        </div>
      </header>

      <div class="ps-meta-grid">
        <div class="ps-meta-item"><strong>اسم ${roleLabel}:</strong> ${esc(teacher.name)}</div>
        <div class="ps-meta-item"><strong>رقم الكليك / المحفظة:</strong> ${esc(teacher.cliq || "غير محدد")}</div>
        <div class="ps-meta-item"><strong>عدد الطلاب المسجلين:</strong> ${students.length}</div>
        <div class="ps-meta-item"><strong>إجمالي الحصص غير المحاسب عليها:</strong> ${sumUnpaid} حصة</div>
      </div>

      <table class="ps-table">
        <thead>
          <tr>
            <th style="width: 36px;">#</th>
            <th class="right">اسم الطالب</th>
            <th>البرنامج الأسبوعي</th>
            <th>العدد الكلي</th>
            <th>المحاسب عليها</th>
            <th>غير المحاسب عليها</th>
            <th class="right">ملاحظات</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml || `<tr><td colspan="7">لا يوجد طلاب مسجلون حالياً</td></tr>`}
        </tbody>
        <tfoot>
          <tr>
            <td colspan="3" class="right">المجموع الكلي (${students.length} طلاب)</td>
            <td>${sumTotal}</td>
            <td>${sumPaid}</td>
            <td>${sumUnpaid}</td>
            <td class="right">${sumToday > 0 ? `حصص اليوم: ${sumToday}` : "حساب تلقائي مدقّق ١٠٠٪"}</td>
          </tr>
        </tfoot>
      </table>

      <div class="ps-notes">
        <div class="ps-notes-title">ملاحظات عامة للإدارة:</div>
        <div>${esc(teacher.generalNote || "لا توجد ملاحظات إضافية.")}</div>
      </div>

      <footer class="ps-footer">
        <span>كشف مدقّق ومراجع إلكترونياً — إدارة أكاديمية اقرأ التعليمية</span>
        <span>واتساب الإدارة: <span dir="ltr">0782402029</span> • <span dir="ltr">@_iqra_academy</span></span>
      </footer>
    `;
  }

  async function triggerPdfExport(teacher, opts = {}) {
    try {
      toast("⏳ جاري تجهيز ملف PDF الرسمي…");
      const pdfFile = await generateBrandedPdfFile(teacher);
      const inApp = isInAppWebView();
      let hostedPromise = null;
      const getHosted = () => {
        if (!hostedPromise) hostedPromise = ensureHostedReportUrl(pdfFile, null, pdfFile.name, "application/pdf").catch(() => null);
        return hostedPromise;
      };
      if (!opts.forceDownload && !inApp && navigator.share && navigator.canShare && navigator.canShare({ files: [pdfFile] })) {
        try {
          await navigator.share({ files: [pdfFile] });
          toast("✅ تم تجهيز ملف PDF للمشاركة");
          return;
        } catch (shareErr) {
          if (shareErr && shareErr.name === "AbortError") return;
          // User-gesture activation expired during async PDF build: show instant 1-tap share/WhatsApp/download modal
          const info = await getHosted();
          openModal(`
            <div class="modal-head">
              <div>
                <h3 class="modal-title">📄 ملف PDF جاهز — ${esc(teacher.name || "")}</h3>
                <div class="field-hint">اختر إرسال الملف مباشرة عبر واتساب أو تنزيله على جهازك</div>
              </div>
              <button type="button" class="icon-close" data-close-modal aria-label="إغلاق">✕</button>
            </div>
            <div class="modal-body" style="padding:12px;display:flex;flex-direction:column;gap:8px;">
              <button type="button" id="tpdf-share-btn" class="btn sdm-wa-btn btn-block" style="font-size:14.5px;padding:11px;">📤 مشاركة ملف PDF على واتساب</button>
              ${info?.absUrl ? `<a href="https://wa.me/?text=${encodeURIComponent(`كشف حصص ${teacher.name || ""} — أكاديمية اقرأ التعليمية 🌿\n📄 رابط ملف PDF:\n${info.absUrl}`)}" target="_blank" rel="noopener" class="btn btn-gold btn-block" style="justify-content:center;text-decoration:none;padding:10px;">💬 إرسال رابط PDF مباشرة لواتساب</a>` : ""}
              <button type="button" id="tpdf-dl-btn" class="btn btn-primary btn-block" style="padding:10px;">📥 تنزيل ملف PDF على الجهاز</button>
            </div>
          `);
          document.getElementById("tpdf-share-btn")?.addEventListener("click", async () => {
            try {
              await navigator.share({ files: [pdfFile] });
              toast("✅ تمت مشاركة ملف PDF بنجاح");
            } catch (e) {
              if (e && e.name === "AbortError") return;
              if (info?.absDlUrl) triggerDirectBlobOrServerDl(pdfFile, pdfFile.name, info.absDlUrl, "✅ جاري تنزيل ملف PDF!");
            }
          });
          document.getElementById("tpdf-dl-btn")?.addEventListener("click", () => {
            triggerDirectBlobOrServerDl(pdfFile, pdfFile.name, info?.absDlUrl || "", "✅ جاري تنزيل ملف PDF على جهازك!");
          });
          return;
        }
      }
      const info = (inApp || isIosDevice()) ? await getHosted() : null;
      if (inApp && info?.absUrl && !opts.forceDownload) {
        openModal(`
          <div class="modal-head">
            <div>
              <h3 class="modal-title">📄 ملف PDF جاهز</h3>
              <div class="field-hint">متصفح الواتساب الداخلي يمنع حفظ الملفات المؤقتة — استخدم الإرسال المباشر أو التنزيل الآمن أدناه</div>
            </div>
            <button type="button" class="icon-close" data-close-modal aria-label="إغلاق">✕</button>
          </div>
          <div class="modal-body" style="padding:12px;display:flex;flex-direction:column;gap:8px;">
            <a href="https://wa.me/?text=${encodeURIComponent(`كشف ${teacher.name || ""} — أكاديمية اقرأ التعليمية 🌿\n📄 رابط ملف PDF:\n${info.absUrl}`)}" target="_blank" rel="noopener" class="btn sdm-wa-btn btn-block" style="justify-content:center;text-decoration:none;padding:11px;font-weight:800;">💬 إرسال رابط PDF مباشرة على واتساب</a>
            <button type="button" id="tpdf-inapp-dl" class="btn btn-primary btn-block" style="padding:10px;">📥 تنزيل ملف PDF على الجهاز</button>
          </div>
        `);
        document.getElementById("tpdf-inapp-dl")?.addEventListener("click", () => {
          triggerDirectBlobOrServerDl(pdfFile, pdfFile.name, info.absDlUrl, "✅ جاري تنزيل ملف PDF على جهازك!");
        });
        return;
      }
      triggerDirectBlobOrServerDl(pdfFile, pdfFile.name, info?.absDlUrl || "", "✅ تم تحميل ملف PDF مباشرة على جهازك");
    } catch (err) {
      toast(err.message || "تعذّر إنشاء ملف PDF", true);
    }
  }

  // =========================================================================
  // TEACHER VIEW
  // =========================================================================
  function recomputeTeacherTotals(t) {
    let todaySessions = 0, weekSessions = 0, totalUnpaid = 0, totalPaid = 0;
    const ws = state.weekStart || (state.today ? getWeekStartSatForIso(state.today) : "");
    const td = state.today || "9999-99-99";
    for (const s of t.students) {
      s.total = (Number(s.paid) || 0) + (Number(s.unpaid) || 0);
      const logArr = Array.isArray(s.log) ? s.log : [];
      const curToday = Number(s.todayCount) || 0;
      if (ws) {
        const logWeek = logArr.filter(d => d >= ws && d <= td).length;
        s.weekCount = Math.max(logWeek, curToday);
      }
      todaySessions += curToday;
      weekSessions += Number(s.weekCount) || 0;
      totalUnpaid += Number(s.unpaid) || 0;
      totalPaid += Number(s.paid) || 0;
    }
    t.todaySessions = todaySessions;
    t.weekSessions = weekSessions;
    t.totalUnpaid = totalUnpaid;
    t.totalPaid = totalPaid;
    t.studentCount = t.students.length;
  }

  function confirmAndAdjustStudentToday(studentId, delta) {
    if (delta <= 0) {
      adjustStudentTodayLocal(studentId, delta);
      return;
    }
    const t = state.teacher;
    if (!t) return;
    const s = t.students.find(x => x.id === studentId);
    if (!s) return;
    const curToday = Number(s.todayCount) || 0;
    if (curToday >= 5) {
      toast("الحد الأقصى ٥ حصص لنفس الطالب في اليوم الواحد", true);
      return;
    }
    const ws = state.weekStart || "";
    const td = state.today || "";
    const logArr = Array.isArray(s.log) ? s.log : [];
    const curWeekDates = ws ? logArr.filter(d => d >= ws && d <= (td || "9999-99-99")) : [];
    const curWeek = ws ? curWeekDates.length : (Number(s.weekCount) || 0);
    const quota = getWeeklyScheduleQuota(s.schedule);
    const isExtraSameDay = curToday >= 1;
    const isOverWeekly = quota > 0 && (curWeek + 1) > quota;

    if (!isExtraSameDay && !isOverWeekly) {
      adjustStudentTodayLocal(studentId, +1);
      return;
    }

    const todayNice = formatArabicDayDate(td);
    const quotaWord = formatQuotaSessionsAr(quota);
    const weekGrouped = groupLogDatesWithCounts(curWeekDates);
    const weekDatesHtml = weekGrouped.length
      ? `<div class="sess-warn-dates"><strong>تواريخ حصص هذا الأسبوع المسجّلة:</strong> ${weekGrouped.map(g => `<span class="sess-warn-date-pill">${esc(formatArabicDayShort(g.date))}${g.count > 1 ? ` ×${g.count}` : ""}</span>`).join(" ")}</div>`
      : "";

    let title = "";
    let pointsHtml = "";
    let question = "";
    let confirmBtnText = "✅ نعم، أضف الحصة";

    if (isExtraSameDay && isOverWeekly) {
      title = "⚠️ تنبيه: حصة إضافية وتجاوز للحصص الأسبوعية";
      pointsHtml = `
        <div class="sess-warn-box">
          <div>• تم إضافة <strong>${curToday === 1 ? "حصة اليوم مسبقاً" : `${curToday} حصص اليوم مسبقاً`}</strong> بتاريخ <strong>${esc(todayNice)}</strong>.</div>
          <div style="margin-top:6px;">• برنامج الطالب <strong>«${esc(s.schedule || "غير محدد")}»</strong> (المحدد: ${quotaWord} أسبوعياً)، وبإضافة هذه الحصة سيصبح لديه <strong>${curWeek + 1} حصص</strong> هذا الأسبوع.</div>
        </div>
        ${weekDatesHtml}
      `;
      question = `هل هذه حصة إضافية أخذها الطالب «${esc(s.name)}» اليوم فعلاً (أكثر من ${quotaWord} هذا الأسبوع)؟`;
      confirmBtnText = "✅ نعم، تأكيد إضافة الحصة الإضافية";
    } else if (isExtraSameDay) {
      title = "⚠️ تنبيه: تم إضافة حصة اليوم مسبقاً";
      pointsHtml = `
        <div class="sess-warn-box">
          لقد تم تسجيل <strong>${curToday === 1 ? "حصة واحدة" : `${curToday} حصص`}</strong> للطالب <strong>«${esc(s.name)}»</strong> اليوم (<strong>${esc(todayNice)}</strong>).
        </div>
        ${weekDatesHtml}
      `;
      question = "هل هذه حصة إضافية بجانب الحصة التي تمت إضافتها اليوم؟";
      confirmBtnText = "✅ نعم، أضفها كحصة إضافية";
    } else {
      title = "⚠️ تنبيه: تجاوز الحصص الأسبوعية المحددة";
      pointsHtml = `
        <div class="sess-warn-box">
          برنامج الطالب <strong>«${esc(s.name)}»</strong> هو <strong>«${esc(s.schedule || "")}»</strong> (المحدد: <strong>${quotaWord}</strong> أسبوعياً)، وقد تم تسجيل <strong>${curWeek} ${curWeek === 2 ? "حصتين" : (curWeek === 1 ? "حصة" : "حصص")}</strong> له هذا الأسبوع.
        </div>
        ${weekDatesHtml}
      `;
      question = `هل أخذ الطالب هذا الأسبوع أكثر من ${quotaWord} فعلاً؟`;
      confirmBtnText = `✅ نعم، أضف الحصة (${curWeek + 1} هذا الأسبوع)`;
    }

    openModal(`
      <div class="sess-warn-modal">
        <div class="sess-warn-head">${title}</div>
        <div class="modal-last-session-row">${renderLastSessionBadgeHtml(s)}</div>
        ${pointsHtml}
        <div class="sess-warn-question">${question}</div>
        <div class="sess-warn-actions">
          <button type="button" class="btn btn-primary" id="btn-confirm-extra-sess" style="flex:1;">${confirmBtnText}</button>
          <button type="button" class="btn btn-outline" id="btn-cancel-extra-sess">إلغاء</button>
        </div>
      </div>
    `);
    document.getElementById("btn-confirm-extra-sess")?.addEventListener("click", () => {
      closeModal();
      adjustStudentTodayLocal(studentId, +1);
    });
    document.getElementById("btn-cancel-extra-sess")?.addEventListener("click", () => {
      closeModal();
    });
  }

  function buildStudentScheduleWhatsAppText(teacher, s, grouped, weekCnt, quota) {
    const isFem = teacher?.gender === "female";
    const rawTN = String(teacher?.name || "").trim();
    const tLabel = /^(?:المعلمة|المعلم)\s+/.test(rawTN) ? rawTN : `${isFem ? "المعلمة" : "المعلم"}: ${rawTN}`;
    const totalAll = (Number(s.paid) || 0) + (Number(s.unpaid) || 0);
    const totalLogged = (Array.isArray(s.log) ? s.log.length : 0);
    const lines = [
      "🌿 *أكاديمية اقرأ التعليمية*",
      `📅 *جدول سجل حصص الطالب:* ${s.name}`,
      `👤 ${tLabel}`,
      `📋 *البرنامج الأسبوعي:* ${s.schedule || "غير محدد"}`,
      "━━━━━━━━━━━━━━━━",
      "📌 *ملخص الحصص:*",
      `• إجمالي الحصص الكلي: ${totalAll} حصة`,
      `• حصص هذا الأسبوع: ${weekCnt} من ${quota}`,
      `• الحصص الموثّقة باليوم والتاريخ: ${totalLogged} حصة`,
      "━━━━━━━━━━━━━━━━",
    ];
    if (grouped.length) {
      lines.push("🗓️ *تفاصيل أيام وتواريخ الحصص:*");
      grouped.forEach((g, idx) => {
        const p = parseIsoYmd(g.date);
        const wd = p ? (AR_WEEKDAYS[new Date(Date.UTC(p.y, p.mo - 1, p.d)).getUTCDay()] || "") : "";
        const ymd = p ? `${p.y}/${String(p.mo).padStart(2, "0")}/${String(p.d).padStart(2, "0")}` : g.date;
        const cntTxt = g.count === 1 ? "حصة واحدة" : `${g.count} حصص`;
        lines.push(`${idx + 1}. ${wd} — ${ymd} (${cntTxt})`);
      });
    } else {
      lines.push("🗓️ لم تُوثّق حصص بتاريخ بعد عبر البوابة.");
    }
    lines.push("━━━━━━━━━━━━━━━━");
    lines.push("مع أطيب التمنيات بالتوفيق والتميّز 🌿");
    lines.push("أكاديمية اقرأ التعليمية · 00962782402029");
    return lines.join("\n");
  }

  function openStudentDatesModal(studentId, teacherOverride = null, fromFullSheet = false) {
    const t = teacherOverride || state.teacher;
    if (!t) return;
    const s = (t.students || []).find(x => x.id === studentId);
    if (!s) return;
    const td = state.today || "";
    const ws = state.weekStart || "";
    const logArr = Array.isArray(s.log) ? [...s.log].sort().reverse() : [];
    const grouped = groupLogDatesWithCounts(logArr);
    const weekCnt = ws ? logArr.filter(d => d >= ws && d <= (td || "9999-99-99")).length : (Number(s.weekCount) || 0);
    const quota = getWeeklyScheduleQuota(s.schedule);
    const waText = buildStudentScheduleWhatsAppText(t, s, grouped, weekCnt, quota);
    const waHref = `https://wa.me/?text=${encodeURIComponent(waText)}`;
    const canPickDate = !teacherOverride && !fromFullSheet;

    const rowsHtml = grouped.length
      ? grouped.map((g, i) => {
          const p = parseIsoYmd(g.date);
          const wd = p ? (AR_WEEKDAYS[new Date(Date.UTC(p.y, p.mo - 1, p.d)).getUTCDay()] || "") : "";
          const ymd = p ? `${p.y}/${String(p.mo).padStart(2, "0")}/${String(p.d).padStart(2, "0")}` : g.date;
          const isToday = g.date === td;
          const isThisWeek = ws && g.date >= ws && g.date <= (td || "9999-99-99");
          return `
            <div class="sdm-row ${isToday ? "is-today" : ""}">
              <div class="sdm-num">${i + 1}</div>
              <div class="sdm-main">
                <div class="sdm-day">${esc(wd)}${isToday ? ` <span class="sdm-badge-today">اليوم</span>` : (isThisWeek ? ` <span class="sdm-badge-wk">هذا الأسبوع</span>` : "")}</div>
                <div class="sdm-date">${esc(ymd)}</div>
              </div>
              <div class="sdm-cnt">${g.count === 1 ? "حصة واحدة" : `${g.count} حصص`}</div>
            </div>
          `;
        }).join("")
      : `<div class="empty-state" style="padding:18px 12px;">📅 لم تُسجَّل أي حصة بتاريخ بعد — بمجرد إضافة أي حصة للطالب ابتداءً من اليوم سيظهر يومها وتاريخها هنا تلقائياً</div>`;

    openModal(`
      <div class="sdm-wrap">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;margin-bottom:10px;">
          <div>
            <h3 style="margin:0;font-size:17px;color:#0D4A3A;">📅 سجل أيام وتواريخ الحصص</h3>
            <div style="font-size:14.5px;font-weight:800;color:#0F2B23;margin-top:3px;">${esc(s.name)}</div>
            <div class="modal-last-session-row">${renderLastSessionBadgeHtml(s)}</div>
          </div>
          <button type="button" class="btn btn-outline btn-sm" id="sdm-close-top">✕</button>
        </div>
        <div class="sdm-summary">
          <span>📋 البرنامج: <strong>${esc(s.schedule || "غير محدد")}</strong></span>
          <span>📆 هذا الأسبوع: <strong>${weekCnt} / ${quota}</strong></span>
          <span>🔢 المسجّل بالتاريخ: <strong>${logArr.length} حصة</strong></span>
        </div>
        <div class="sdm-list">${rowsHtml}</div>
      </div>
      <div class="modal-foot" style="flex-direction:column;align-items:stretch;gap:8px;">
        <div class="sdm-share-bar" style="margin:0;">
          <a href="${waHref}" target="_blank" rel="noopener" id="sdm-wa-btn" class="btn sdm-wa-btn" style="flex:1;text-decoration:none;text-align:center;">📲 إرسال جدول الحصص على واتساب</a>
          <button type="button" class="btn btn-outline btn-sm" id="sdm-copy-btn">📋 نسخ</button>
        </div>
        <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;">
          ${canPickDate ? `<button type="button" class="btn btn-soft-green btn-sm" id="sdm-pick-date-btn">📅 ＋ إضافة حصة بيوم/تاريخ محدد</button>` : (fromFullSheet ? `<button type="button" class="btn btn-outline btn-sm" id="sdm-back-fs-btn">↩️ رجوع للكشف</button>` : `<span></span>`)}
          <button type="button" class="btn btn-primary btn-sm" id="sdm-close-btn">إغلاق</button>
        </div>
      </div>
    `);
    const doClose = () => {
      if (fromFullSheet === "adminTeacherModal" && teacherOverride) {
        renderAdminTeacherModal(teacherOverride);
      } else if (fromFullSheet && teacherOverride) {
        openFullSheetModal(teacherOverride);
      } else {
        closeModal();
      }
    };
    document.getElementById("sdm-close-top")?.addEventListener("click", doClose);
    document.getElementById("sdm-close-btn")?.addEventListener("click", doClose);
    document.getElementById("sdm-back-fs-btn")?.addEventListener("click", doClose);
    document.getElementById("sdm-copy-btn")?.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(waText);
        toast("✅ تم نسخ جدول حصص الطالب — جاهز للإرسال على واتساب");
      } catch (_) {
        toast("تعذّر النسخ التلقائي، استخدم زر واتساب المباشر", true);
      }
    });
    document.getElementById("sdm-pick-date-btn")?.addEventListener("click", () => {
      closeModal();
      openPickSessionDateModal(studentId);
    });
  }

  function openTeacherSessionsPeriodModal(teacher, initialTab = "today", returnToFullSheet = false) {
    if (!teacher) return;
    const students = Array.isArray(teacher.students) ? teacher.students : [];
    const td = state.today || "";
    const ws = state.weekStart || (td ? getWeekStartSatForIso(td) : "");
    const todayNice = td ? formatArabicDayDate(td) : "";
    const weekStartNice = ws ? formatArabicDayDate(ws) : "";
    const isDir = isDirectorTeacher(teacher);
    const roleLabel = isDir ? "👑 جدول المدير الخاص" : (isSpecialPrepayTeacher(teacher) ? "🌟 حساب خاص — دفع مسبق" : (teacher.gender === "female" ? "المعلمة" : "المعلم"));
    const lastUpdTeacher = teacher.lastUpdatedAtAmman || teacher.lastSavedAtAmman || "";

    const todayList = [];
    const weekList = [];
    for (const s of students) {
      const logArr = Array.isArray(s.log) ? s.log : [];
      const todayCnt = Number(s.todayCount) || 0;
      if (todayCnt > 0) {
        todayList.push({
          student: s,
          todayCnt,
          lastUpdated: s.lastUpdated || lastUpdTeacher || "",
        });
      }
      const weekDates = ws ? logArr.filter(d => d >= ws && d <= (td || "9999-99-99")) : [];
      const weekCnt = Math.max(weekDates.length, Number(s.weekCount) || 0, todayCnt);
      if (weekCnt > 0) {
        const groupedWeek = groupLogDatesWithCounts(weekDates).sort((a, b) => b.date.localeCompare(a.date));
        const quota = getWeeklyScheduleQuota(s.schedule);
        weekList.push({
          student: s,
          weekCnt,
          todayCnt,
          quota,
          groupedWeek,
        });
      }
    }

    todayList.sort((a, b) => b.todayCnt - a.todayCnt || String(a.student.name || "").localeCompare(String(b.student.name || ""), "ar"));
    weekList.sort((a, b) => b.weekCnt - a.weekCnt || b.todayCnt - a.todayCnt || String(a.student.name || "").localeCompare(String(b.student.name || ""), "ar"));

    const todayTotal = todayList.reduce((acc, x) => acc + x.todayCnt, 0);
    const weekTotal = weekList.reduce((acc, x) => acc + x.weekCnt, 0);
    let activeTab = initialTab === "week" ? "week" : "today";

    function fmtTodayCountAr(n) {
      if (n === 1) return "حصة واحدة اليوم";
      if (n === 2) return "حصتان اليوم";
      return `${n} حصص اليوم`;
    }

    function buildSummaryText(tab) {
      const lines = ["📖 *أكاديمية اقرأ التعليمية*"];
      if (tab === "today") {
        lines.push(`📅 *ملخص حصص اليوم — ${todayNice || td}*`);
        lines.push(`${isDir ? "👑" : (teacher.gender === "female" ? "👩‍🏫" : "👨‍🏫")} ${roleLabel}: *${teacher.name}*`);
        lines.push(`👥 عدد الطلاب: ${todayList.length} · إجمالي الحصص: ${todayTotal}`);
        lines.push("");
        if (!todayList.length) {
          lines.push("لم تُسجّل حصص اليوم حتى الآن.");
        } else {
          todayList.forEach((item, idx) => {
            const sc = item.student.schedule ? ` (${item.student.schedule})` : "";
            lines.push(`${idx + 1}. ${item.student.name}${sc} — ${fmtTodayCountAr(item.todayCnt)}`);
          });
        }
      } else {
        lines.push(`📆 *ملخص الحصص الأسبوعية* (منذ ${weekStartNice || ws})`);
        lines.push(`${isDir ? "👑" : (teacher.gender === "female" ? "👩‍🏫" : "👨‍🏫")} ${roleLabel}: *${teacher.name}*`);
        lines.push(`👥 عدد الطلاب: ${weekList.length} · إجمالي الحصص: ${weekTotal}`);
        lines.push("");
        if (!weekList.length) {
          lines.push("لم تُسجّل حصص هذا الأسبوع حتى الآن.");
        } else {
          weekList.forEach((item, idx) => {
            const pillsTxt = item.groupedWeek.length
              ? item.groupedWeek.map(g => `${formatArabicDayShort(g.date)}${g.count > 1 ? ` ×${g.count}` : ""}`).join("، ")
              : `${item.weekCnt} حصة`;
            lines.push(`${idx + 1}. ${item.student.name} (${item.weekCnt}/${item.quota}) — ${pillsTxt}`);
          });
        }
      }
      return lines.join("\n");
    }

    function renderTodayPane() {
      const strip = `
        <div class="spm-summary-strip">
          <span>👥 الطلاب اليوم: <strong>${todayList.length}</strong></span>
          <span>✅ إجمالي الحصص: <strong>${todayTotal}</strong></span>
          ${lastUpdTeacher ? `<span>🕒 آخر تحديث: <strong>${esc(lastUpdTeacher)}</strong></span>` : ""}
        </div>
      `;
      if (!todayList.length) {
        return `
          ${strip}
          <div class="spm-empty">
            <div class="spm-empty-ico">📅</div>
            <div class="spm-empty-title">لم تُسجّل أي حصص اليوم بعد</div>
            <div class="spm-empty-sub">${esc(todayNice || td)}</div>
          </div>
        `;
      }
      const rows = todayList.map((item, idx) => {
        const s = item.student;
        return `
          <div class="spm-row is-today">
            <div class="spm-num">${idx + 1}</div>
            <div class="spm-main">
              <div class="spm-stu-line">
                <span class="spm-stu-name">${esc(s.name)}</span>
                ${s.schedule ? `<span class="spm-sched-chip">${esc(s.schedule)}</span>` : ""}
              </div>
              <div class="spm-meta-pills">
                <span class="spm-date-pill is-today">📅 ${esc(todayNice || td)}</span>
                ${item.lastUpdated ? `<span class="spm-time-pill">🕒 ${esc(item.lastUpdated)}</span>` : ""}
              </div>
            </div>
            <div class="spm-cnt-badge is-today">${esc(fmtTodayCountAr(item.todayCnt))}</div>
          </div>
        `;
      }).join("");
      return `${strip}<div class="spm-list">${rows}</div>`;
    }

    function renderWeekPane() {
      const strip = `
        <div class="spm-summary-strip">
          <span>👥 طلاب الأسبوع: <strong>${weekList.length}</strong></span>
          <span>📆 إجمالي الحصص: <strong>${weekTotal}</strong></span>
          <span>🗓️ منذ: <strong>${esc(weekStartNice || ws)}</strong></span>
        </div>
      `;
      if (!weekList.length) {
        return `
          ${strip}
          <div class="spm-empty">
            <div class="spm-empty-ico">📆</div>
            <div class="spm-empty-title">لم تُسجّل أي حصص هذا الأسبوع بعد</div>
            <div class="spm-empty-sub">بداية الأسبوع: ${esc(weekStartNice || ws)}</div>
          </div>
        `;
      }
      const rows = weekList.map((item, idx) => {
        const s = item.student;
        const progCls = item.weekCnt > item.quota ? "is-over" : (item.weekCnt >= item.quota ? "is-done" : "is-prog");
        const datePills = item.groupedWeek.length
          ? item.groupedWeek.map(g => `<span class="spm-date-pill ${g.date === td ? "is-today" : ""}">${esc(formatArabicDayShort(g.date))}${g.count > 1 ? ` ×${g.count}` : ""}</span>`).join("")
          : `<span class="spm-date-pill">${item.weekCnt} حصة هذا الأسبوع</span>`;
        return `
          <div class="spm-row ${item.todayCnt > 0 ? "is-today" : ""}">
            <div class="spm-num">${idx + 1}</div>
            <div class="spm-main">
              <div class="spm-stu-line">
                <span class="spm-stu-name">${esc(s.name)}</span>
                ${s.schedule ? `<span class="spm-sched-chip">${esc(s.schedule)}</span>` : ""}
              </div>
              <div class="spm-meta-pills">${datePills}</div>
            </div>
            <div class="spm-prog-badge ${progCls}" title="حصص هذا الأسبوع من البرنامج الأسبوعي">${item.weekCnt} / ${item.quota}</div>
          </div>
        `;
      }).join("");
      return `${strip}<div class="spm-list">${rows}</div>`;
    }

    function renderModalContent() {
      const summaryText = buildSummaryText(activeTab);
      const waHref = `https://wa.me/?text=${encodeURIComponent(summaryText)}`;
      const waBtnLabel = activeTab === "today" ? "📲 مشاركة ملخص اليوم واتساب" : "📲 مشاركة ملخص الأسبوع واتساب";

      openModal(`
        <div class="modal-head" style="background:linear-gradient(135deg,#0A3A2C 0%,#146951 100%);border-bottom:3px solid #D4AF37;">
          <div>
            <h3 class="modal-title" style="color:#FFFFFF;">${activeTab === "today" ? "📅 طلاب حصص اليوم" : "📆 طلاب الحصص الأسبوعية"} — ${esc(teacher.name)}</h3>
            <div class="field-hint" style="color:rgba(255,248,230,0.88);margin-top:3px;">${esc(roleLabel)} · اليوم: ${esc(todayNice || td)} · الأسبوع منذ: ${esc(weekStartNice || ws)}</div>
          </div>
          <button type="button" class="icon-close" id="spm-close-top" aria-label="إغلاق" style="color:#FFF8E6;border-color:rgba(255,255,255,0.28);background:rgba(255,255,255,0.12);">✕</button>
        </div>
        <div class="modal-body spm-wrap" style="padding:12px;">
          <div class="spm-tabs" role="tablist" aria-label="اختر الفترة">
            <button type="button" role="tab" aria-selected="${activeTab === "today" ? "true" : "false"}" class="spm-tab ${activeTab === "today" ? "active" : ""}" data-spm-tab="today">
              <span>📅 حصص اليوم</span>
              <span class="spm-tab-cnt">${todayTotal}</span>
            </button>
            <button type="button" role="tab" aria-selected="${activeTab === "week" ? "true" : "false"}" class="spm-tab ${activeTab === "week" ? "active" : ""}" data-spm-tab="week">
              <span>📆 الحصص الأسبوعية</span>
              <span class="spm-tab-cnt">${weekTotal}</span>
            </button>
          </div>
          <div id="spm-pane-content">
            ${activeTab === "today" ? renderTodayPane() : renderWeekPane()}
          </div>
        </div>
        <div class="modal-foot" style="flex-direction:column;align-items:stretch;gap:8px;">
          <div class="sdm-share-bar" style="margin:0;">
            <a href="${waHref}" target="_blank" rel="noopener" id="spm-wa-btn" class="btn sdm-wa-btn" style="flex:1;text-decoration:none;text-align:center;">${waBtnLabel}</a>
            <button type="button" class="btn btn-outline btn-sm" id="spm-copy-btn">📋 نسخ</button>
          </div>
          <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;">
            ${returnToFullSheet ? `<button type="button" class="btn btn-outline btn-sm" id="spm-back-fs-btn">↩️ رجوع للكشف</button>` : `<span></span>`}
            <button type="button" class="btn btn-primary btn-sm" id="spm-close-btn">إغلاق</button>
          </div>
        </div>
      `);

      document.querySelectorAll("[data-spm-tab]").forEach(btn => {
        btn.addEventListener("click", () => {
          const next = btn.dataset.spmTab === "week" ? "week" : "today";
          if (next === activeTab) return;
          activeTab = next;
          renderModalContent();
        });
      });

      document.getElementById("spm-copy-btn")?.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(summaryText);
          toast("✅ تم نسخ ملخص الحصص بنجاح");
        } catch (_) {
          toast("تعذّر النسخ التلقائي، استخدم زر واتساب المباشر", true);
        }
      });

      document.getElementById("spm-back-fs-btn")?.addEventListener("click", () => {
        openFullSheetModal(teacher);
      });
      document.getElementById("spm-close-top")?.addEventListener("click", closeModal);
      document.getElementById("spm-close-btn")?.addEventListener("click", closeModal);
    }

    renderModalContent();
  }

  function addStudentSessionOnDateLocal(studentId, chosenDate) {
    const t = state.teacher;
    if (!t) return;
    const s = (t.students || []).find(x => x.id === studentId);
    if (!s) return;
    const td = state.today || "";
    if (!chosenDate || chosenDate === td) {
      adjustStudentTodayLocal(studentId, +1);
      return;
    }
    if (s._origLastSessionDate === undefined) s._origLastSessionDate = s.lastSessionDate || null;
    s.unpaid = (Number(s.unpaid) || 0) + 1;
    s.log = [...(s.log || []), chosenDate].sort();
    s.lastSessionDate = s.log.length ? s.log[s.log.length - 1] : (s._origLastSessionDate || null);
    if (!Array.isArray(s._pendingAddDates)) s._pendingAddDates = [];
    s._pendingAddDates.push(chosenDate);
    state.dirty = true;
    recomputeTeacherTotals(t);
    renderTeacherView();
    toast(`✅ تمت إضافة حصة بتاريخ ${formatArabicDayDate(chosenDate)} — اضغط «حفظ التعديلات» للتثبيت`);
  }

  function openPickSessionDateModal(studentId) {
    const t = state.teacher;
    if (!t) return;
    const s = (t.students || []).find(x => x.id === studentId);
    if (!s) return;
    const td = state.today || "";
    const recentDays = [0, -1, -2, -3, -4].map(off => ({
      iso: shiftIsoDate(td, off),
      tag: off === 0 ? "اليوم" : (off === -1 ? "أمس" : formatArabicDayShort(shiftIsoDate(td, off))),
    }));

    openModal(`
      <div class="sdm-wrap">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;margin-bottom:10px;">
          <div>
            <h3 style="margin:0;font-size:17px;color:#0D4A3A;">📅 اختيار يوم وتاريخ الحصة</h3>
            <div style="font-size:14px;font-weight:800;color:#0F2B23;margin-top:3px;">${esc(s.name)} · <span style="color:#527065;font-weight:600;">${esc(s.schedule || "")}</span></div>
            <div class="modal-last-session-row">${renderLastSessionBadgeHtml(s)}</div>
          </div>
          <button type="button" class="btn btn-outline btn-sm" id="psd-close-x">✕</button>
        </div>

        <div class="field-hint" style="margin-bottom:7px;">اختر بسرعة من الأيام الأخيرة أو حدد أي تاريخ من التقويم:</div>
        <div class="psd-quick-row">
          ${recentDays.map((d, idx) => `<button type="button" class="psd-qchip ${idx === 0 ? "active" : ""}" data-psd-iso="${esc(d.iso)}">${esc(d.tag)}<span class="psd-qsub">${esc(d.iso.slice(5).replace("-", "/"))}</span></button>`).join("")}
        </div>

        <div style="margin-top:10px;">
          <label class="field-label" for="psd-date-inp">تاريخ الحصة:</label>
          <input type="date" id="psd-date-inp" class="text-input" value="${esc(td)}" max="${esc(td)}" min="2024-01-01" style="font-weight:800;font-size:15px;" />
          <div id="psd-day-preview" class="psd-preview">اليوم المختار: <strong>${esc(formatArabicDayDate(td))}</strong></div>
        </div>

        <div id="psd-warn-area" style="margin-top:9px;"></div>
      </div>
      <div class="modal-foot">
        <button type="button" class="btn btn-primary" id="psd-confirm-btn" style="flex:1;font-weight:900;">✅ إضافة الحصة بهذا التاريخ</button>
        <button type="button" class="btn btn-outline" id="psd-cancel-btn" data-close-modal>إلغاء</button>
      </div>
    `);

    const inp = document.getElementById("psd-date-inp");
    const prevEl = document.getElementById("psd-day-preview");
    const warnEl = document.getElementById("psd-warn-area");
    const confirmBtn = document.getElementById("psd-confirm-btn");

    const updatePreviewAndWarn = (isoVal) => {
      const iso = String(isoVal || td).trim();
      if (prevEl) prevEl.innerHTML = `اليوم المختار: <strong>${esc(formatArabicDayDate(iso))}</strong>`;
      document.querySelectorAll(".psd-qchip").forEach(ch => {
        ch.classList.toggle("active", ch.dataset.psdIso === iso);
      });
      const logArr = Array.isArray(s.log) ? s.log : [];
      const sameDayCnt = logArr.filter(d => d === iso).length;
      const wkStart = getWeekStartSatForIso(iso);
      const wkEnd = shiftIsoDate(wkStart, 6);
      const wkCnt = wkStart ? logArr.filter(d => d >= wkStart && d <= wkEnd).length : 0;
      const quota = getWeeklyScheduleQuota(s.schedule);
      const quotaWord = formatQuotaSessionsAr(quota);
      const warns = [];
      if (sameDayCnt >= 1) {
        warns.push(`• تم تسجيل <strong>${sameDayCnt === 1 ? "حصة مسبقاً" : `${sameDayCnt} حصص مسبقاً`}</strong> في هذا اليوم (${esc(formatArabicDayDate(iso))}) — هل هذه حصة إضافية؟`);
      }
      if (quota > 0 && (wkCnt + 1) > quota) {
        warns.push(`• برنامج الطالب «${esc(s.schedule || "")}» (${quotaWord}/أسبوع) — بإضافة هذه الحصة سيصبح لديه <strong>${wkCnt + 1} حصص</strong> في ذلك الأسبوع.`);
      }
      if (warnEl) {
        warnEl.innerHTML = warns.length
          ? `<div class="sess-warn-box" style="margin:0;font-size:13px;"><div style="font-weight:900;color:#B45309;margin-bottom:4px;">⚠️ تنبيه قبل الإضافة:</div>${warns.map(w => `<div>${w}</div>`).join("")}</div>`
          : "";
      }
      if (confirmBtn) {
        confirmBtn.textContent = warns.length ? "✅ نعم، تأكيد إضافة الحصة الإضافية" : "✅ إضافة الحصة بهذا التاريخ";
      }
    };

    updatePreviewAndWarn(td);
    inp?.addEventListener("change", () => updatePreviewAndWarn(inp.value));
    document.querySelectorAll(".psd-qchip").forEach(ch => {
      ch.addEventListener("click", () => {
        if (inp) inp.value = ch.dataset.psdIso;
        updatePreviewAndWarn(ch.dataset.psdIso);
      });
    });
    document.getElementById("psd-close-x")?.addEventListener("click", closeModal);
    document.getElementById("psd-cancel-btn")?.addEventListener("click", closeModal);
    confirmBtn?.addEventListener("click", () => {
      const chosen = String(inp?.value || td).trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(chosen) || (td && chosen > td)) {
        toast("يرجى اختيار تاريخ صحيح (اليوم أو تاريخ سابق)", true);
        return;
      }
      const sameDayCnt = (s.log || []).filter(d => d === chosen).length;
      if (sameDayCnt >= 5) {
        toast("الحد الأقصى ٥ حصص لنفس الطالب في اليوم الواحد", true);
        return;
      }
      closeModal();
      addStudentSessionOnDateLocal(studentId, chosen);
    });
  }

  function adjustStudentTodayLocal(studentId, delta) {
    const t = state.teacher;
    if (!t) return;
    const s = t.students.find(x => x.id === studentId);
    if (!s) return;
    const curToday = Number(s.todayCount) || 0;
    if (delta > 0) {
      if (curToday >= 5) {
        toast("الحد الأقصى ٥ حصص لنفس الطالب في اليوم الواحد", true);
        return;
      }
      if (s._origLastSessionDate === undefined) s._origLastSessionDate = s.lastSessionDate || null;
      s.todayCount = curToday + 1;
      s.unpaid = (Number(s.unpaid) || 0) + 1;
      s.log = [...(s.log || []), state.today].sort();
      s.lastSessionDate = s.log.length ? s.log[s.log.length - 1] : (s._origLastSessionDate || null);
    } else if (delta < 0) {
      if (curToday <= 0) return;
      if (s._origLastSessionDate === undefined) s._origLastSessionDate = s.lastSessionDate || null;
      s.todayCount = curToday - 1;
      s.unpaid = (Number(s.unpaid) || 0) - 1;
      const idx = s.log.lastIndexOf(state.today);
      if (idx !== -1) s.log.splice(idx, 1);
      s.lastSessionDate = s.log.length ? s.log[s.log.length - 1] : (s._origLastSessionDate || null);
    }
    state.dirty = true;
    recomputeTeacherTotals(t);
    renderTeacherView();
  }

  function markTeacherDirty() {
    if (!state.dirty) {
      state.dirty = true;
      updateTeacherStickyBar();
    }
  }

  function updateTeacherStickyBar() {
    const statusEl = document.getElementById("teacher-save-status");
    const saveBtn = document.getElementById("btn-teacher-save");
    if (!statusEl || !saveBtn) return;
    if (state.saving) {
      statusEl.className = "save-status-line";
      statusEl.textContent = "⏳ جارٍ الحفظ والمزامنة مع الإدارة…";
      saveBtn.disabled = true;
      return;
    }
    saveBtn.disabled = false;
    if (state.dirty) {
      statusEl.className = "save-status-line dirty dirty-banner";
      statusEl.textContent = "⚠️ لديك تعديلات لم تُحفظ — اضغط حفظ";
      saveBtn.className = "btn btn-primary pulse-dirty btn-save-loud";
      saveBtn.textContent = "💾 حفظ التعديلات الآن ✅";
    } else if (state.lastSaveMsg) {
      statusEl.className = "save-status-line saved";
      statusEl.textContent = state.lastSaveMsg;
      saveBtn.className = "btn btn-primary";
      saveBtn.textContent = "💾 حفظ التعديلات";
    } else {
      statusEl.className = "save-status-line";
      statusEl.textContent = "الحساب تلقائي • المزامنة فورية عند الحفظ";
      saveBtn.className = "btn btn-primary";
      saveBtn.textContent = "💾 حفظ التعديلات";
    }
  }

  async function saveTeacherSheet(opts = {}) {
    const t = state.teacher;
    if (!t || state.saving) return;
    state.saving = true;
    updateTeacherStickyBar();
    try {
      const payload = {
        sheetDate: state.today,
        cliq: t.cliq || "",
        generalNote: t.generalNote || "",
        students: t.students.map(s => ({
          id: s.id,
          schedule: s.schedule,
          note: s.note || "",
          todayCount: Number(s.todayCount) || 0,
          expectedTodayCount: s.savedTodayCount,
          ...(Array.isArray(s._pendingAddDates) && s._pendingAddDates.length ? { addDates: s._pendingAddDates } : {}),
        })),
      };
      const res = await apiFetch("/api/teacher/save", { method: "POST", body: payload });
      state.teacher = res.teacher;
      state.today = res.today;
      state.todayLabel = res.todayLabel;
      state.dirty = false;
      // Drop the consumed backdated/makeup dates so a later save never re-sends them
      // (idempotency at the client, matching the server-side guard).
      for (const s of (t.students || [])) { if (Array.isArray(s._pendingAddDates)) s._pendingAddDates = []; }
      const reactList = Array.isArray(res.reactivated) ? res.reactivated : [];
      if (reactList.length) {
        const rNames = reactList.map(r => r.studentName).join("، ");
        state.lastSaveMsg = `✅ تم تسجيل الحصة وتحويل «${rNames}» تلقائياً إلى «نشط» مع إشعار الإدارة`;
        toast(state.lastSaveMsg);
      } else {
        state.lastSaveMsg = `✅ تم الحفظ والمزامنة مع الإدارة — الساعة ${res.savedAt}`;
        if (!opts.silent) toast(opts.toastMsg || state.lastSaveMsg);
      }
    } catch (err) {
      if (!opts.silent) toast(err.message || "حدث خطأ أثناء الحفظ، حاول مرة أخرى", true);
    } finally {
      state.saving = false;
      if (!opts.skipRender) renderTeacherView();
    }
  }

  
  function maybeShowTeacherSettlementCelebration(teacher) {
    if (!teacher || ADMIN_TOKEN || !teacher.hasPin) return;
    const notice = teacher.lastSettlementNotice;
    const latest = teacher.latestSettlement;
    if (!notice || !notice.date) return;
    const keyId = (latest && latest.id) ? latest.id : `${notice.date}_${notice.time || ""}_${notice.settledSessions || 0}`;
    const lsKey = `iqra_seen_settle_${teacher.id}`;
    try {
      if (localStorage.getItem(lsKey) === keyId) return;
    } catch (_) {}

    const items = (latest && Array.isArray(latest.items)) ? latest.items : [];
    const totSess = Number(latest?.settledSessions ?? notice.settledSessions) || 0;
    const netJd = latest?.totalJod !== undefined ? Number(latest.totalJod) : Math.round(totSess * 1.5 * 100) / 100;
    const dedJd = Number(latest?.deductionJd) || 0;
    const dedNote = latest?.deductionNote || "";
    const isFem = teacher.gender === "female";

    openModal(`
      <div class="settle-celeb-wrap">
        <div class="settle-stars" aria-hidden="true">
          <span>✨</span><span>🌟</span><span>⭐</span><span>✨</span><span>🌟</span><span>⭐</span>
        </div>
        <div class="settle-celeb-badge">🎉 تمت المحاسبة بنجاح 🎉</div>
        <h3 class="settle-celeb-title">تمت المحاسبة وتفريغ الحصص المستحقة!</h3>
        <p class="settle-celeb-sub">
          ${isFem ? "تم تحويل مستحقاتك وتفريغ حصص الطلاب المستحقين تلقائياً من قِبل الإدارة — يرجى مراجعة الأرقام في كشفك للتأكد 🌿" : "تم تحويل مستحقاتك وتفريغ حصص الطلاب المستحقين تلقائياً من قِبل الإدارة — يرجى مراجعة الأرقام في كشفك للتأكد 🌿"}
        </p>

        <div class="settle-celeb-stats">
          <div>
            <div class="scs-lbl">الحصص المحاسب عليها</div>
            <div class="scs-val">${totSess} حصة</div>
          </div>
          <div>
            <div class="scs-lbl">${dedJd > 0 ? "الصافي المحوّل" : "المبلغ المحوّل"}</div>
            <div class="scs-val gold">${netJd} دينار</div>
          </div>
        </div>

        ${dedJd > 0 ? `
          <div style="background:#FEF2F2;border:1px solid #FECACA;border-radius:10px;padding:7px 10px;margin-bottom:10px;font-size:12.5px;color:#991B1B;font-weight:700;">
            تم خصم ${dedJd} دينار ${dedNote ? `(${esc(dedNote)})` : ""} من إجمالي الحصص
          </div>
        ` : ""}

        <div style="font-size:12px;color:#065F46;font-weight:700;margin-bottom:8px;">
          🗓️ بتاريخ: ${esc(notice.atAmman || notice.date)}
        </div>

        ${items.length ? `
          <div class="settle-celeb-list">
            <div style="font-weight:800;font-size:12.5px;color:#0D4A3A;margin-bottom:5px;">الطلاب الذين تمت محاسبتهم (${items.length}):</div>
            ${items.map(it => `
              <div style="display:flex;justify-content:space-between;font-size:12.5px;padding:3px 0;border-bottom:1px dashed #D1E7DD;">
                <span style="font-weight:700;color:#0F2B23;">${esc(it.name)}</span>
                <span style="font-weight:800;color:#0D4A3A;">${it.sessions} حصة · ${it.jd} د</span>
              </div>
            `).join("")}
          </div>
        ` : ""}

        <button type="button" id="btn-ack-settle-celeb" class="btn btn-primary btn-block" style="margin-top:12px;font-size:15px;">✅ تم الاطّلاع — مراجعة الكشف</button>
      </div>
    `);
    const markSeen = () => {
      try { localStorage.setItem(lsKey, keyId); } catch (_) {}
      closeModal();
    };
    document.getElementById("btn-ack-settle-celeb")?.addEventListener("click", markSeen);
  }

  

  function renderPinUnlockGate(t) {
    const isFem = t.gender === "female";
    $app.innerHTML = `
      <div class="pin-mandatory-page">
        <div class="pin-mandatory-card">
          <img src="/logo-clean.png" alt="أكاديمية اقرأ التعليمية" class="pin-m-logo" />
          <div class="pin-m-badge">🛡️ كشف محمي بالرمز السري</div>
          <h1 class="pin-m-title">${isFem ? "أهلاً بكِ يا" : "أهلاً بك يا"} ${esc(t.name)}</h1>
          <p class="pin-m-desc">
            لحماية خصوصية كشفك وبيانات طلابك على هذا الجهاز، يرجى إدخال <strong>رمزك السري (٤ أرقام)</strong> لفتح الكشف.
            <br/><span style="font-size:12px;color:#64748B;">(يُطلب مرة واحدة فقط على جهازك الشخصي، وبعدها يفتح تلقائياً)</span>
          </p>
          <form id="pin-unlock-form" style="display:flex;flex-direction:column;gap:12px;margin-top:10px;">
            <input type="password" inputmode="numeric" maxlength="6" id="pin-unlock-input" class="text-input" dir="ltr" required autocomplete="one-time-code" placeholder="أدخل الرمز (٤ أرقام)" style="text-align:center;font-size:19px;letter-spacing:3px;font-weight:900;padding:13px;" />
            <div id="pin-unlock-err" style="display:none;color:#B91C1C;background:#FEF2F2;border:1px solid #FECACA;border-radius:10px;padding:9px 12px;font-size:13px;font-weight:700;"></div>
            <button type="submit" id="pin-unlock-btn" class="btn btn-primary" style="width:100%;padding:13px;font-size:15.5px;font-weight:900;">🔓 فتح كشفي الآن ✅</button>
          </form>
          <div style="margin-top:14px;font-size:12px;color:#64748B;">
            نسيت الرمز السري؟ تواصل مع إدارة أكاديمية اقرأ لمساعدتك فوراً 🌿
          </div>
        </div>
      </div>
    `;
    document.getElementById("pin-unlock-input")?.focus();
    document.getElementById("pin-unlock-form")?.addEventListener("submit", async e => {
      e.preventDefault();
      const inp = document.getElementById("pin-unlock-input");
      const btn = document.getElementById("pin-unlock-btn");
      const errEl = document.getElementById("pin-unlock-err");
      const pv = String(inp?.value || "").replace(/[٠-٩]/g, ch => String("٠١٢٣٤٥٦٧٨٩".indexOf(ch))).replace(/\D/g, "");
      if (pv.length < 4) {
        if (errEl) { errEl.textContent = "يرجى إدخال ٤ أرقام على الأقل"; errEl.style.display = "block"; }
        return;
      }
      if (errEl) errEl.style.display = "none";
      if (btn) { btn.disabled = true; btn.textContent = "⏳ جاري التحقق…"; }
      try {
        const res = await apiFetch("/api/teacher/verify-pin", { method: "POST", body: { pin: pv } });
        if (res.pinToken && TEACHER_TOKEN) {
          try { localStorage.setItem(`iqra_pin_tok_${TEACHER_TOKEN}`, res.pinToken); } catch (_) {}
        }
        state.today = res.today;
        state.todayLabel = res.todayLabel;
        state.weekStart = res.weekStart;
        state.teacher = res.teacher;
        renderTeacherView();
        toast("🔓 تم فتح كشفك بأمان — أهلاً بك! ✅");
        setTimeout(() => maybeShowTeacherSettlementCelebration(state.teacher), 300);
      } catch (err) {
        if (btn) { btn.disabled = false; btn.textContent = "🔓 فتح كشفي الآن ✅"; }
        if (errEl) { errEl.textContent = err.message || "الرمز السري غير صحيح"; errEl.style.display = "block"; }
        if (inp) { inp.value = ""; inp.focus(); }
      }
    });
  }

  function renderMandatoryPinSetup(t) {
    const isFem = t.gender === "female";
    $app.innerHTML = `
      <div class="pin-mandatory-page">
        <div class="pin-mandatory-card">
          <img src="/logo-clean.png" alt="أكاديمية اقرأ التعليمية" class="pin-m-logo" />
          <div class="pin-m-badge">🔒 حماية كشف الحصص</div>
          <h1 class="pin-m-title">${isFem ? "أهلاً بكِ يا" : "أهلاً بك يا"} ${esc(t.name)}</h1>
          <p class="pin-m-desc">
            لحماية خصوصية كشفك ومنع أي جهاز آخر من الدخول، يرجى الآن إنشاء <strong>رمز سري خاص بك من ٤ أرقام</strong> تختاره بنفسك (لمرة واحدة فقط) ثم الضغط على زر <strong>«حفظ الرمز»</strong> 👇
          </p>

          <form id="mandatory-pin-form" style="margin-top:16px;">
            <label for="mandatory-pin-input" style="display:block;font-weight:800;font-size:14px;color:#0D4A3A;margin-bottom:8px;">
              أدخل الرمز السري الجديد (٤ أرقام فقط):
            </label>
            <input
              type="tel"
              id="mandatory-pin-input"
              class="pin-m-input"
              maxlength="4"
              inputmode="numeric"
              autocomplete="off"
              dir="ltr"
              placeholder="••••"
              required
            />
            <div id="mandatory-pin-err" class="pin-m-err" style="display:none;"></div>
            <button type="submit" id="mandatory-pin-submit" class="btn btn-primary btn-block pin-m-btn">
              💾 حفظ الرمز والدخول لكشفك ✅
            </button>
          </form>

          <div class="pin-m-hint">
            💡 احتفظ بهذا الرمز لديك — ستحتاجه فقط إذا فتحت كشفك من جهاز جديد لاحقاً.
          </div>
        </div>
      </div>
    `;

    const inp = document.getElementById("mandatory-pin-input");
    const errEl = document.getElementById("mandatory-pin-err");
    const btn = document.getElementById("mandatory-pin-submit");
    if (inp) {
      inp.focus();
      inp.addEventListener("input", () => {
        // Normalize Arabic-Indic digits to Western digits automatically!
        const norm = inp.value
          .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660))
          .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06F0))
          .replace(/\D/g, "")
          .slice(0, 4);
        if (inp.value !== norm) inp.value = norm;
        if (errEl) errEl.style.display = "none";
      });
    }

    document.getElementById("mandatory-pin-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const pv = (inp?.value || "").trim();
      if (!/^\d{4}$/.test(pv)) {
        if (errEl) {
          errEl.textContent = "يرجى كتابة رمز سري مكوّن من ٤ أرقام بالضبط (مثال: 1995)";
          errEl.style.display = "block";
        }
        inp?.focus();
        return;
      }
      try {
        btn.disabled = true;
        btn.textContent = "⏳ جاري حفظ الرمز…";
        const res = await apiFetch("/api/teacher/pin", { method: "POST", body: { pin: pv } });
        if (res.pinToken && TEACHER_TOKEN) { try { localStorage.setItem(`iqra_pin_tok_${TEACHER_TOKEN}`, res.pinToken); } catch (_) {} }
        state.teacher = res.teacher;
        renderTeacherView();
        toast("🔒 تم حفظ رمزك السري بنجاح! مرحباً بك في كشفك ✅");
        setTimeout(() => maybeShowTeacherSettlementCelebration(state.teacher), 350);
      } catch (err) {
        btn.disabled = false;
        btn.textContent = "💾 حفظ الرمز والدخول لكشفك ✅";
        if (errEl) {
          errEl.textContent = err.message || "تعذر حفظ الرمز، حاول مرة أخرى";
          errEl.style.display = "block";
        }
      }
    });
  }

  
  function openEditTeacherProfileModal(t) {
    openModal(`
      <div class="modal-head">
        <h3>✏️ تعديل بياناتي الشخصية</h3>
        <button type="button" class="modal-close" id="ep-close" data-close-modal aria-label="إغلاق">✕</button>
      </div>
      <form id="teacher-edit-profile-form" class="modal-body" style="display:flex;flex-direction:column;gap:11px;padding:14px;">
        <div style="background:#ECFDF5;border:1px solid #86EFAC;border-radius:11px;padding:9px 11px;font-size:12.5px;color:#065F46;font-weight:700;line-height:1.55;">
          🔒 تعديل الاسم أو الهاتف أو الكليك <strong>لا يؤثر نهائياً</strong> على طلابك أو حصصك أو كشوفاتك السابقة أو رمزك السري.
        </div>
        <div>
          <label class="field-label" for="ep-name">الاسم الكامل *</label>
          <input type="text" id="ep-name" class="text-input" required value="${esc(t.name || "")}" placeholder="الاسم الكامل (مثال: محمود أحمد منصور)" />
        </div>
        <div>
          <label class="field-label" for="ep-phone">رقم الواتساب / الهاتف *</label>
          <input type="tel" id="ep-phone" class="text-input" dir="ltr" inputmode="tel" required value="${esc(t.phone || "")}" placeholder="07xxxxxxxx" />
        </div>
        <div>
          <label class="field-label" for="ep-cliq">رقم الكليك أو الاسم المستعار *</label>
          <input type="text" id="ep-cliq" class="text-input" required value="${esc(t.cliq || "")}" placeholder="رقم الكليك أو المحفظة أو الاسم المستعار" />
        </div>
        <div id="ep-err" style="display:none;background:#FEF2F2;border:1px solid #FECACA;border-radius:10px;padding:8px 10px;color:#B91C1C;font-size:12.5px;font-weight:700;"></div>
        <div class="modal-foot">
          <button type="submit" id="ep-save-btn" class="btn btn-primary" style="flex:1;padding:11px;font-size:15px;font-weight:900;">💾 حفظ التعديلات ✅</button>
          <button type="button" class="btn btn-outline" data-close-modal>إلغاء</button>
        </div>
      </form>
    `);
    document.getElementById("ep-close")?.addEventListener("click", closeModal);
    const form = document.getElementById("teacher-edit-profile-form");
    const errEl = document.getElementById("ep-err");
    const btn = document.getElementById("ep-save-btn");
    form?.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (errEl) errEl.style.display = "none";
      const name = (document.getElementById("ep-name")?.value || "").trim();
      const phone = (document.getElementById("ep-phone")?.value || "").trim();
      const cliq = (document.getElementById("ep-cliq")?.value || "").trim();
      try {
        btn.disabled = true;
        btn.textContent = "⏳ جاري حفظ التعديلات…";
        const res = await apiFetch("/api/teacher/profile", {
          method: "POST",
          body: { name, phone, cliq },
        });
        state.teacher = res.teacher;
        try {
          localStorage.setItem("iqra_teacher_last", JSON.stringify({ token: TEACHER_TOKEN, name: res.teacher.name }));
        } catch (_) {}
        closeModal();
        renderTeacherView();
        toast("✅ تم تحديث بياناتك بنجاح مع بقاء جميع حصصك وطلابك محفوظين 🌿");
      } catch (err) {
        btn.disabled = false;
        btn.textContent = "💾 حفظ التعديلات ✅";
        if (errEl) {
          errEl.textContent = err.message || "تعذر حفظ التعديلات، يرجى التأكد من البيانات";
          errEl.style.display = "block";
        }
      }
    });
  }


  function openDirectorPrepayModal(student, opts = {}) {
    if (!student) return;
    openModal(`
      <div class="modal-head">
        <div>
          <h3 class="modal-title">💳 تسجيل دفعة طالب — ${esc(student.name)}</h3>
          <div class="field-hint">الكلي: ${student.total} · المحاسب عليه: ${student.paid} · غير المحاسب: ${student.unpaid}</div>
          <div class="modal-last-session-row">${renderLastSessionBadgeHtml(student)}</div>
        </div>
        <button type="button" class="icon-close" data-close-modal aria-label="إغلاق">✕</button>
      </div>
      <form id="dir-prepay-form" class="modal-body" style="display:flex;flex-direction:column;gap:12px;">
        <div>
          <label class="field-label">اختر عدد الحصص المدفوعة (أو اكتبه):</label>
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px;">
            ${[4, 8, 12, 16, 20, 24].map(n => `<button type="button" class="btn btn-outline btn-sm" data-dp-quick="${n}" style="font-weight:800;">+${n} حصة</button>`).join("")}
          </div>
          <input type="number" id="dp-count" class="text-input" min="1" max="500" required value="12" style="text-align:center;font-size:18px;font-weight:800;" />
        </div>
        <div id="dp-preview" style="background:#ECFDF5;border:1px solid #A7F3D0;border-radius:11px;padding:10px 12px;font-size:13px;color:#065F46;font-weight:700;"></div>
        <div class="modal-foot" style="justify-content:space-between;">
          <button type="submit" id="dp-save-btn" class="btn btn-primary" style="flex:1;">✅ تفريغ وتسجيل الدفعة</button>
          <button type="button" class="btn btn-outline" data-close-modal>إلغاء</button>
        </div>
      </form>
    `);
    const cntIn = document.getElementById("dp-count");
    const prevEl = document.getElementById("dp-preview");
    const updPrev = () => {
      const n = Math.max(0, parseInt(cntIn?.value || "0", 10) || 0);
      const np = (Number(student.paid) || 0) + n;
      const nu = (Number(student.unpaid) || 0) - n;
      const isSpecTarget = isSpecialPrepayTeacher(opts.adminTeacherId);
      if (prevEl) {
        prevEl.innerHTML = `بعد تسجيل <strong>${n} حصة</strong>${isSpecTarget ? ` (<strong style="color:#0D4A3A;">${Math.round(n * 2 * 100) / 100} د.أ</strong> · ٢ د/حصة بدون نسبة)` : ""}:<br>المحاسب عليه: <strong>${np}</strong> · ${nu < 0 ? `💚 رصيد مسبق: <strong>${Math.abs(nu)} حصة</strong>` : `غير المحاسب عليه: <strong>${nu}</strong>`} · الكلي يبقى: <strong>${student.total}</strong>`;
      }
    };
    document.querySelectorAll("[data-dp-quick]").forEach(btn => {
      btn.addEventListener("click", () => {
        if (cntIn) cntIn.value = btn.dataset.dpQuick;
        updPrev();
      });
    });
    cntIn?.addEventListener("input", updPrev);
    updPrev();

    document.getElementById("dir-prepay-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const sessions = Math.max(0, parseInt(cntIn?.value || "0", 10) || 0);
      if (!sessions) { toast("يرجى إدخال عدد حصص صحيح", true); return; }
      const btn = document.getElementById("dp-save-btn");
      if (btn) { btn.disabled = true; btn.textContent = "⏳ جارٍ التفريغ…"; }
      try {
        if (opts.adminTeacherId) {
          const res = await apiFetch("/api/admin/student/prepay", {
            method: "POST",
            body: { teacherId: opts.adminTeacherId, studentId: student.id, sessions },
          });
          if (res.teacher) {
            if (isDirectorTeacher(res.teacher)) state.directorFull = res.teacher;
            if (isSpecialPrepayTeacher(res.teacher)) state.specialPrepayFull = res.teacher;
            const i = (state.adminTeachers || []).findIndex(x => x.id === res.teacher.id);
            if (i >= 0) state.adminTeachers[i] = { ...state.adminTeachers[i], ...res.teacher };
          }
          closeModal();
          if (opts.reopenFullSheet && res.teacher) {
            openFullSheetModal(res.teacher);
          } else {
            renderAdminView();
          }
          toast(`✅ تم تفريغ ${sessions} حصة لـ «${student.name}» — الرصيد الآن: ${res.unpaid}`);
        } else {
          await flushDirtyTeacherEdits();
          const res = await apiFetch("/api/teacher/student/prepay", {
            method: "POST",
            body: { studentId: student.id, sessions },
          });
          state.teacher = res.teacher;
          closeModal();
          renderTeacherView();
          toast(`✅ تم تفريغ ${sessions} حصة لـ «${student.name}» — الرصيد الآن: ${res.unpaid}`);
        }
      } catch (err) {
        toast(err.message || "تعذّر تسجيل الدفعة", true);
        if (btn) { btn.disabled = false; btn.textContent = "✅ تفريغ وتسجيل الدفعة"; }
      }
    });
  }

  function renderTeacherView() {
    state.mode = "teacher";
    stopAdminLiveUpdates();
    const t = state.teacher;
    const isDirector = isDirectorTeacher(t);
    const isSpecialPrepay = isSpecialPrepayTeacher(t);
    if (t && !ADMIN_TOKEN && !t.hasPin) {
      renderMandatoryPinSetup(t);
      return;
    }
    recomputeTeacherTotals(t);
    const roleLabel = t.gender === "female" ? "معلمة" : "معلم";
    document.title = "أكاديمية اقرأ";
    if (t && t.token) {
      const mEl = document.querySelector('link[rel="manifest"]');
      if (mEl) mEl.setAttribute("href", `/api/manifest?mode=teacher&start=${encodeURIComponent("/?t=" + t.token)}`);
    }

    const sortedStudents = sortStudentsForView(t.students || []);
    const activeStudentIdx = state.teacherActiveStudentId
      ? sortedStudents.findIndex(x => x.id === state.teacherActiveStudentId)
      : -1;
    if (state.teacherActiveStudentId && activeStudentIdx === -1) {
      state.teacherActiveStudentId = null;
    }
    const activeStudent = activeStudentIdx !== -1 ? sortedStudents[activeStudentIdx] : null;

    if (activeStudent) {
      const s = activeStudent;
      const todayCnt = Number(s.todayCount) || 0;
      const isLogged = todayCnt > 0;
      const logArr = Array.isArray(s.log) ? s.log : [];
      const uniqueLog = groupLogDatesWithCounts([...logArr].reverse());
      const lastSessInfo = getStudentLastSessionInfo(s);
      const ws = state.weekStart || "";
      const td = state.today || "";
      const weekDatesList = ws ? logArr.filter(d => d >= ws && d <= (td || "9999-99-99")) : [];
      const weekCnt = ws ? weekDatesList.length : (Number(s.weekCount) || 0);
      const weekQuota = getWeeklyScheduleQuota(s.schedule);
      const weekGrouped = groupLogDatesWithCounts(weekDatesList);
      const todayFullLabel = formatArabicDayDate(td);
      const lastDateLabel = lastSessInfo.formatted || "";
      const isOverQuotaNow = weekQuota > 0 && weekCnt > weekQuota;
      const isFullQuotaNow = weekQuota > 0 && weekCnt === weekQuota;
      const scheduleOptions = SCHEDULES.includes(s.schedule)
        ? SCHEDULES
        : [s.schedule, ...SCHEDULES];
      const isTransferred = s.status === "transferred";
      const stopKind = getStopKind(s);
      const scards = Array.isArray(s.sessionCards) ? s.sessionCards : [];
      const latestScard = scards[0] || null;
      const hifzCount = (s.hifz?.completedJuz?.length || 0) + (s.hifz?.traits?.length || 0);
      const surahChips = surahProgressChipsText(s.hifz).slice(0, 2);
      const certsCount = Array.isArray(s.certificates) ? s.certificates.length : 0;

      $app.innerHTML = `
        <header class="brand-header">
          <div class="header-inner">
            <div class="header-top">
              <div class="brand-identity">
                <div class="logo-ring">
                  <img src="/logo-clean.png" alt="أكاديمية اقرأ التعليمية" width="46" height="46" />
                </div>
                <div class="brand-titles">
                  <div class="academy-eyebrow">
                    <span>أكاديمية اقرأ التعليمية</span>
                    <span class="role-pill">${roleLabel}</span>
                  </div>
                  <h1 class="page-title">${esc(t.name)}</h1>
                </div>
              </div>
            </div>
            <div class="header-meta">
              <span class="date-chip">⏱️ ${esc(state.todayLabel)} (${esc(state.today)})</span>
              <span class="sync-chip">${t.lastSavedAtAmman ? `آخر حفظ: ${esc(t.lastSavedAtAmman)}` : "🔒 صفحة طالب مستقلة"}</span>
            </div>
          </div>
        </header>

        <main class="page-main student-page-main">
          <div class="sp-topbar">
            <button type="button" id="btn-back-to-student-list" class="sp-back-btn" data-back-to-list>→ رجوع لقائمة الطلاب</button>
            <span class="sp-pos-pill">طالب ${AR_DIG(activeStudentIdx + 1)} من ${AR_DIG(sortedStudents.length)}</span>
          </div>

          <section class="sp-hero-card ${stopKind === "full" ? "is-stopped" : (stopKind === "temp" ? "is-temp-stopped" : "")}">
            <div class="sp-hero-eyebrow">👤 صفحة الطالب الخاصة</div>
            <h2 class="sp-hero-name">${esc(s.name)}</h2>
            <div class="sp-hero-badges">
              <span class="sp-badge sp-badge-sched">🗓️ ${esc(s.schedule || "غير محدد")}</span>
              ${isLogged ? `<span class="sp-badge sp-badge-today">✅ ${todayCnt === 1 ? "مسجّلة اليوم" : `${todayCnt} حصص اليوم`}</span>` : ""}
              ${stopKind === "full" ? `<span class="sp-badge sp-badge-red">🔴 متوقف</span>` : (stopKind === "temp" ? `<span class="sp-badge sp-badge-temp">🟢 متوقف مؤقتاً</span>` : "")}
              ${isTransferred ? `<span class="sp-badge sp-badge-gold">🔄 منقول</span>` : ""}
              ${isSpecialPrepay ? `<span class="sp-badge sp-badge-gold">🌟 سعر خاص: ٢ د/حصة</span>` : ""}
              ${(isSpecialPrepay && s.unpaid < 0) ? `<span class="sp-badge sp-badge-today">💚 رصيد مسبق: ${Math.abs(s.unpaid)} حصة</span>` : ""}
            </div>
          </section>

          ${isTransferred ? `
            <div class="transferred-banner" style="margin-bottom:10px;">
              🔄 تم نقل هذا الطالب — تبقى الحصص غير المحاسب عليها (${s.unpaid}) في رصيدك حتى تسوية الراتب (وعند إضافة حصة يُعاد تفعيله تلقائياً كـ «نشط» مع إشعار الإدارة)
            </div>
          ` : ""}

          <section class="sp-card">
            <div class="sp-card-title">⏱️ تسجيل الحصص والرصيد</div>
            <div class="student-date-strip ${lastSessInfo.isToday ? "is-today" : (lastSessInfo.hasDate ? "has-date" : "no-date")}">
              <div class="sds-top">
                <span class="sds-last ${lastSessInfo.isToday ? "is-today" : (lastSessInfo.hasDate ? "has-date" : "no-date")}">${lastSessInfo.hasDate ? (lastSessInfo.isToday ? `✅ آخر حصة أُضيفت: <strong>اليوم (${esc(lastDateLabel)})</strong>` : `📅 آخر حصة أُضيفت: <strong>${esc(lastDateLabel)}</strong>`) : `📅 ${esc(lastSessInfo.text)}`}</span>
                <span class="sds-week ${isOverQuotaNow ? "over" : (isFullQuotaNow ? "full" : "")}">📆 الأسبوع: ${weekCnt} / ${weekQuota}</span>
              </div>
              ${weekGrouped.length ? `
                <div class="sds-days">
                  <span class="sds-days-lbl">حصص هذا الأسبوع:</span>
                  ${weekGrouped.map(g => `<span class="sds-day-pill ${g.date === td ? "is-today" : ""}">${esc(formatArabicDayShort(g.date))}${g.count > 1 ? ` ×${g.count}` : ""}</span>`).join("")}
                </div>
              ` : ""}
            </div>

            <div class="session-action-row">
              ${!isLogged ? `
                <button type="button" class="btn-log-today" data-action="inc-today" data-id="${esc(s.id)}">
                  <span>＋١ حصة اليوم (${esc(formatArabicDayShort(td))})</span>
                </button>
                <button type="button" class="btn-mini-step pick-date-btn" title="اختيار يوم وتاريخ محدد لإضافة الحصة" data-action="pick-date" data-id="${esc(s.id)}">📅 تاريخ آخر</button>
              ` : `
                <div class="today-logged-banner">
                  <span>✅ ${todayCnt === 1 ? "تم تسجيل حصة اليوم" : `تم تسجيل ${todayCnt} حصص اليوم`} · ${esc(todayFullLabel)}</span>
                </div>
                <button type="button" class="btn-mini-step add-clear" title="إضافة حصة أخرى لنفس الطالب اليوم" data-action="inc-today" data-id="${esc(s.id)}">＋ حصة إضافية</button>
                <button type="button" class="btn-mini-step pick-date-btn" title="اختيار يوم وتاريخ محدد لإضافة الحصة" data-action="pick-date" data-id="${esc(s.id)}">📅 تاريخ آخر</button>
                <button type="button" class="btn-mini-step undo-clear" title="تراجع عن آخر حصة اليوم" data-action="dec-today" data-id="${esc(s.id)}">↩️ تراجع</button>
              `}
            </div>

            <div class="metrics-strip">
              <button type="button" class="metric-box metric-editable" data-quick-edit="${esc(s.id)}" data-focus="total" title="اضغط لتعديل العدد الكلي">
                <span class="m-label">✏️ العدد الكلي</span>
                <span class="m-val">${s.total}</span>
              </button>
              <button type="button" class="metric-box metric-editable" data-quick-edit="${esc(s.id)}" data-focus="paid" title="اضغط لتعديل المحاسب عليها">
                <span class="m-label">✏️ المحاسب عليها</span>
                <span class="m-val">${s.paid}</span>
              </button>
              <div class="metric-box ${s.unpaid < 0 ? "prepaid" : "unpaid"}" title="تُحسب تلقائياً (العدد الكلي − المحاسب عليها)">
                <span class="m-label">${s.unpaid < 0 ? (isSpecialPrepay ? "💚 رصيد مسبق" : "💚 دفع مسبق") : "🔒 غير المحاسب عليها"}</span>
                <span class="m-val">${(isSpecialPrepay && s.unpaid < 0) ? `${Math.abs(s.unpaid)} حصة` : fmtSignedHtml(s.unpaid)}</span>
              </div>
            </div>

            <div class="sp-schedule-row">
              <label class="sp-sched-label" for="sp-schedule-select">🗓️ البرنامج الأسبوعي:</label>
              <select id="sp-schedule-select" class="schedule-select sp-schedule-select" ${isTransferred ? "disabled" : ""} aria-label="البرنامج الأسبوعي للطالب ${esc(s.name)}" data-action="schedule" data-id="${esc(s.id)}">
                ${scheduleOptions.map(opt => `<option value="${esc(opt)}" ${opt === s.schedule ? "selected" : ""}>${esc(opt)}</option>`).join("")}
              </select>
            </div>
          </section>

          <section class="sp-card sp-tools-card">
            <div class="sp-card-title">🎯 أدوات الطالب — ${esc(s.name)}</div>
            <button type="button" class="sp-tool-btn sp-tool-primary" data-teacher-scard-stu="${esc(s.id)}">
              <div class="sp-tool-main">
                <span class="sp-tool-ico">📖</span>
                <div class="sp-tool-text">
                  <strong>بطاقة الحصة للأهل${scards.length ? ` (${AR_DIG(scards.length)})` : ""}</strong>
                  <span>${latestScard ? `آخر بطاقة محفوظة: ${esc(latestScard.date || "")} · اضغط لإنشاء وإرسال بطاقة اليوم` : "إنشاء صورة إنجاز اليوم وإرسالها للأهل عبر واتساب"}</span>
                </div>
              </div>
              <span class="sp-tool-arrow">◂</span>
            </button>

            <div class="sp-tools-grid${isDirector ? " sp-tools-grid-4" : ""}">
              <button type="button" class="sp-tool-btn sp-tool-hifz" data-teacher-hifz-stu="${esc(s.id)}">
                <span class="sp-tool-ico">🏆</span>
                <strong>الإنجاز${hifzCount ? ` (${AR_DIG(hifzCount)})` : ""}</strong>
                ${surahChips.length ? `<span class="sp-tool-chip">${esc(surahChips[0])}</span>` : `<span class="sp-tool-sub">الأجزاء والسور</span>`}
              </button>

              <button type="button" class="sp-tool-btn sp-tool-certs" data-teacher-certs-stu="${esc(s.id)}">
                <span class="sp-tool-ico">🏅</span>
                <strong>الشهادات${certsCount ? ` (${AR_DIG(certsCount)})` : ""}</strong>
                <span class="sp-tool-sub">للأهل والواتساب</span>
              </button>

              <button type="button" class="sp-tool-btn sp-tool-edit" data-teacher-edit-stu="${esc(s.id)}">
                <span class="sp-tool-ico">✏️</span>
                <strong>تعديل الطالب</strong>
                <span class="sp-tool-sub">الاسم · الأعداد · الحالة</span>
              </button>

              ${isDirector ? `
                <button type="button" class="sp-tool-btn sp-tool-prepay" data-director-prepay="${esc(s.id)}">
                  <span class="sp-tool-ico">💳</span>
                  <strong>دفعة مسبقة</strong>
                  <span class="sp-tool-sub">إضافة رصيد مسبق</span>
                </button>
              ` : ""}
            </div>
          </section>

          <section class="sp-card">
            <div class="sp-card-title">📝 ملاحظة الطالب وتواريخ الحصص</div>
            <input
              type="text"
              class="note-input-sm sp-note-input"
              placeholder="ملاحظة الطالب (مثال: أتم حفظ جزء / غاب بعذر)…"
              value="${esc(s.note || "")}"
              data-action="student-note"
              data-id="${esc(s.id)}"
            />
            <div class="sp-log-head">
              <span>🕒 آخر التواريخ</span>
              <button type="button" class="sp-log-manage-btn" data-action="open-dates-modal" data-id="${esc(s.id)}">📅 كل التواريخ (${AR_DIG(uniqueLog.length)})</button>
            </div>
            <div class="history-dates sp-history-dates">
              ${uniqueLog.length
                ? uniqueLog.slice(0, 30).map(g => `<span class="date-tag ${g.date === state.today ? "is-today" : ""}">${esc(formatArabicDayDate(g.date))}${g.count > 1 ? ` (×${g.count})` : ""}</span>`).join("")
                : `<span class="field-hint">لم تُسجّل حصص عبر البوابة بعد</span>`
              }
            </div>
          </section>

          <div class="sp-bottom-back">
            <button type="button" class="sp-back-btn sp-back-btn-full" data-back-to-list>→ رجوع لقائمة الطلاب</button>
          </div>
        </main>

        <div class="sticky-bar" role="region" aria-label="أزرار الحفظ والتصدير">
          <div class="sticky-bar-inner">
            <div id="teacher-save-status" class="save-status-line"></div>
            <div class="sticky-buttons">
              <button type="button" id="btn-teacher-save" class="btn btn-primary">💾 حفظ التعديلات</button>
              <button type="button" id="btn-teacher-pdf" class="btn btn-outline">📄 تصدير PDF</button>
            </div>
          </div>
        </div>
      `;

      updateTeacherStickyBar();
      bindTeacherEvents();
      return;
    }

    const studentsHtml = sortedStudents.map((s, idx) => {
      const todayCnt = Number(s.todayCount) || 0;
      const isLogged = todayCnt > 0;
      const td = state.today || "";
      const isTransferred = s.status === "transferred";
      const stopKind = getStopKind(s);
      const unpaidNum = Number(s.unpaid) || 0;
      const unpaidPillHtml = unpaidNum < 0
        ? `<span class="slc-stat slc-stat-prepaid">💚 مسبق <strong>${Math.abs(unpaidNum)}</strong></span>`
        : `<span class="slc-stat ${unpaidNum > 0 ? "slc-stat-due" : "slc-stat-zero"}">غير محاسب <strong>${unpaidNum}</strong></span>`;

      return `
        <article class="student-card student-list-card ${stopKind === "full" ? "card-stopped " : (stopKind === "temp" ? "card-temp-stopped " : "")}${isTransferred ? "is-transferred" : (isLogged ? "logged-today" : "")}" data-student-id="${esc(s.id)}">
          <button type="button" class="slc-header-btn" data-open-student-page="${esc(s.id)}" title="اضغط لفتح صفحة الطالب الخاصة">
            <span class="student-num">${idx + 1}</span>
            <span class="slc-title-wrap">
              <span class="slc-name">${esc(s.name)}</span>
              <span class="slc-chips">
                ${isLogged ? `<span class="mini-chip green">✓ ${todayCnt === 1 ? "حصة اليوم" : `${todayCnt} حصص اليوم`}</span>` : ""}
                ${stopKind === "full" ? `<span class="mini-chip red">🔴 متوقف</span>` : (stopKind === "temp" ? `<span class="mini-chip green">🟢 مؤقت</span>` : "")}
                ${isTransferred ? `<span class="pill-tag gold">🔄 منقول</span>` : ""}
              </span>
            </span>
            <span class="slc-chevron" aria-hidden="true">◂</span>
          </button>

          <div class="slc-stats-row">
            <span class="slc-stat">الكلي <strong>${s.total}</strong></span>
            <span class="slc-stat-sep">·</span>
            <span class="slc-stat">محاسب <strong>${s.paid}</strong></span>
            <span class="slc-stat-sep">·</span>
            ${unpaidPillHtml}
          </div>

          <div class="slc-actions-row">
            ${!isLogged ? `
              <button type="button" class="slc-btn-today" data-action="inc-today" data-id="${esc(s.id)}">＋ حصة اليوم</button>
            ` : `
              <button type="button" class="slc-btn-today is-logged" data-action="inc-today" data-id="${esc(s.id)}">＋ حصة إضافية</button>
              <button type="button" class="slc-btn-undo" data-action="dec-today" data-id="${esc(s.id)}" title="تراجع عن حصة اليوم">↩️ تراجع</button>
            `}
            <button type="button" class="slc-btn-open" data-open-student-page="${esc(s.id)}">📂 فتح صفحة الطالب ◂</button>
          </div>
        </article>
      `;
    }).join("");

    $app.innerHTML = `
      <header class="brand-header">
        <div class="header-inner">
          <div class="header-top">
            <div class="brand-identity">
              <div class="logo-ring">
                <img data-brand-logo src="${esc((state.platformBranding && state.platformBranding.logoUrl) || "/logo-clean.png")}" alt="${esc(brandName())}" width="46" height="46" />
              </div>
              <div class="brand-titles">
                <div class="academy-eyebrow">
                  <span data-brand-name>${esc(brandName())}</span>
                  <span class="role-pill">${roleLabel}</span>
                </div>
                <h1 class="page-title">${esc(t.name)}</h1>
                <div class="teacher-header-kpi-row">
                  ${renderKpiPillHtml(t.kpi, { clickable: true, onDark: true, isTeacherSelf: true })}
                  <span class="th-kpi-hint">مؤشر الأداء الشهري · للتفاصيل ◂</span>
                </div>
              </div>
            </div>
          </div>
          <div class="header-meta">
            <span class="date-chip">⏱️ ${esc(state.todayLabel)} (${esc(state.today)})</span>
            <span class="sync-chip">${t.lastSavedAtAmman ? `آخر حفظ: ${esc(t.lastSavedAtAmman)}` : "🔒 رابط خاص بك فقط"}</span>
            <button type="button" id="btn-teacher-edit-profile" style="background:rgba(255,248,230,0.16);color:#FFF8E6;border:1px solid rgba(218,175,82,0.7);border-radius:999px;padding:5px 11px;font-family:inherit;font-size:12px;font-weight:800;cursor:pointer;">✏️ تعديل بياناتي (الاسم · الهاتف · الكليك)</button> <button type="button" id="btn-teacher-lock-device" style="background:rgba(255,255,255,0.12);color:#FFF8E6;border:1px solid rgba(255,255,255,0.32);border-radius:10px;padding:6px 10px;font-size:12px;font-weight:800;cursor:pointer;font-family:inherit;" title="قفل الكشف على هذا الجهاز">🔒 قفل</button>
          </div>
        </div>
      </header>

      <main class="page-main">
        ${!isStandaloneApp() ? `
          <div class="install-app-banner">
            <img src="/icon-teacher-192.png" alt="أكاديمية اقرأ" width="44" height="44" class="install-app-thumb" />
            <div style="flex:1;min-width:0;">
              <div style="font-weight:800;color:#0D4A3A;font-size:14px;">📲 ثبّت أيقونة «أكاديمية اقرأ» على شاشتك</div>
              <div class="field-hint" style="margin:0;">افتح كشفك يومياً بضغطة واحدة زي أي تطبيق</div>
            </div>
            <button type="button" class="btn btn-primary btn-sm" data-install-app="teacher" style="white-space:nowrap;">تثبيت الأيقونة</button>
          </div>
        ` : ""}
        ${!t.hasPin ? `
          <form id="teacher-pin-setup-form" class="pin-setup-banner">
            <div style="font-weight:800;color:#7A4B06;font-size:14px;margin-bottom:4px;">🔒 احمِ كشفك الآن برمز سري خاص بك (٤ أرقام)</div>
            <div class="field-hint" style="color:#6E5630;margin-bottom:8px;">يمنع أي شخص من فتح كشفك برقمك من جهاز آخر — ولا يُطلب يومياً من جهازك!</div>
            <div style="display:flex;gap:8px;align-items:center;">
              <input type="tel" id="tp-pin-input" class="text-input" dir="ltr" inputmode="numeric" maxlength="6" required placeholder="مثال: 1995 (٤ أرقام)" style="flex:1;background:#fff;" />
              <button type="submit" id="tp-pin-save" class="btn btn-primary btn-sm" style="white-space:nowrap;">حفظ الرمز 🔒</button>
            </div>
          </form>
        ` : ""}
        <section class="kpi-grid cols-4" aria-label="ملخص الحصص">
          <button type="button" id="btn-teacher-kpi-today" class="kpi-card kpi-clickable ${t.todaySessions > 0 ? "highlight-green" : ""}" data-teacher-period="today">
            <span class="kpi-label">📅 حصص اليوم</span>
            <span class="kpi-value">${t.todaySessions}</span>
            <span class="kpi-sub kpi-tap-hint">اضغط للتفاصيل ◂</span>
          </button>
          <button type="button" id="btn-teacher-kpi-week" class="kpi-card kpi-clickable ${t.weekSessions > 0 ? "highlight-green" : ""}" data-teacher-period="week">
            <span class="kpi-label">📆 حصص الأسبوع</span>
            <span class="kpi-value">${t.weekSessions}</span>
            <span class="kpi-sub kpi-tap-hint">اضغط للتفاصيل ◂</span>
          </button>
          <div class="kpi-card highlight-gold">
            <span class="kpi-label">${(isDirector || isSpecialPrepay) ? (t.totalUnpaid < 0 ? "💚 رصيد الدفع المسبق" : "غير المحاسب عليها") : "غير المحاسب عليها"}</span>
            <span class="kpi-value">${(isSpecialPrepay && t.totalUnpaid < 0) ? `<span class="prepaid-num">${Math.abs(t.totalUnpaid)} حصة</span>` : fmtSignedHtml(t.totalUnpaid)}</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">عدد الطلاب</span>
            <span class="kpi-value">${t.studentCount}</span>
          </div>
        </section>
        ${(() => {
          const ink = normalizeIntakeClient(t.intake);
          const isReady = ink.ready && ink.slots > 0;
          return `
            <button type="button" id="btn-teacher-intake" class="teacher-intake-card ${isReady ? "is-ready" : ""}">
              <div class="tic-icon" aria-hidden="true">${isReady ? "🟢" : "🎓"}</div>
              <div class="tic-body">
                ${isReady ? `
                  <div class="tic-title">جاهز لاستقبال ${esc(formatIntakeSlots(ink.slots))}</div>
                  <div class="tic-meta">
                    <span class="tic-age-chip">🎂 ${esc(formatIntakeAgeRange(ink))}</span>
                    ${ink.days.length ? `<span class="tic-age-chip">📅 ${esc(formatIntakeDays(ink))}</span>` : ""}
                    ${ink.times.length ? `<span class="tic-age-chip">⏰ ${esc(formatIntakeTimes(ink))}</span>` : ""}
                    <span class="tic-privacy-chip">🔒 ظاهر للإدارة العليا فقط</span>
                  </div>
                  ${ink.note ? `<div class="tic-note">📝 ${esc(ink.note)}</div>` : ""}
                ` : `
                  <div class="tic-title">استقبال طلاب جدد</div>
                  <div class="tic-sub">أخبر الإدارة سراً باستعدادك لاستقبال طلاب جدد (العدد والأعمار)</div>
                `}
              </div>
              <span class="tic-cta">${isReady ? "تعديل" : "تحديد الاستعداد"} ◂</span>
            </button>
          `;
        })()}
        ${isDirector ? `
          <div style="background:linear-gradient(135deg,#ECFDF5 0%,#FFFBEB 100%);border:1.5px solid #C9A44C;border-radius:14px;padding:10px 13px;margin:10px 0 12px;">
            <div style="font-weight:900;color:#0D4A3A;font-size:13.5px;">👑 جدول المدير الخاص — نظام الدفع المسبق</div>
            <div class="field-hint" style="color:#475569;margin-top:3px;">الرصيد السالب (−) يعني حصصاً مدفوعة مسبقاً لم تُعطَ بعد. سجّل أي دفعة بزر <strong>💳 دفعة</strong> أو أرسلها لتّاب لتفريغها تلقائياً 🌿</div>
          </div>
        ` : isSpecialPrepay ? `
          <div class="special-prepay-teacher-banner">
            <div class="sptb-title">🌟 حساب خاص — دفع مسبق (٢ د.أ/حصة · بدون خصم نسبة)</div>
            <div class="sptb-desc">تُحوَّل مستحقات الطالبات مسبقاً عبر الإدارة فور استلام اشتراكاتهنّ — ولا يلزم إرسال طلب محاسبة.</div>
            ${(Array.isArray(t.settlements) && t.settlements.length > 0) ? `
              <div style="margin-top:9px;">
                <button type="button" id="btn-teacher-special-history" class="btn btn-outline btn-sm" style="background:#FFFFFF;border-color:#C9A44C;color:#7C5808;font-weight:800;">📜 سجل الحوالات المسبقة (${t.settlements.length})</button>
              </div>
            ` : ""}
          </div>
        ` : `
        ${(Array.isArray(t.settlements) && t.settlements.length) ? (() => {
          const _lst = t.settlements[0];
          return `
            <div class="teacher-dual-bar" aria-label="كشف المحاسبة والكشف بعد التفريغ">
              <button type="button" class="teacher-triple-btn" data-teacher-sheet-tab="paid">
                <span>📄 كشف المحاسبة</span>
                <span class="ttb-sub">${_lst.settledSessions || _lst.totalMoved || 0} حصة · ${_lst.totalJod || 0} د</span>
              </button>
              <button type="button" class="teacher-triple-btn is-live" data-teacher-sheet-tab="post">
                <span>📊 بعد التفريغ</span>
                <span class="ttb-sub">الحي · ${t.totalUnpaid < 0 ? `💚 مسبق ${Math.abs(t.totalUnpaid)}` : `${t.totalUnpaid} متبقي`}</span>
              </button>
            </div>
          `;
        })() : ""}

        <section class="panel-card">
          <label class="field-label" for="teacher-cliq-input">
            <span>💳 رقم الكليك أو الاسم المستعار</span>
            <span class="field-hint">يظهر في الكشف المصدّر</span>
          </label>
          <input
            id="teacher-cliq-input"
            type="text"
            class="text-input"
            placeholder="مثال: كليك 079xxxxxxx أو الاسم المستعار"
            value="${esc(t.cliq || "")}"
          />
        </section>
        `}

        <div class="section-bar">
          <h2 class="section-title">
            <span>قائمة الطلاب وتسجيل حصص اليوم</span>
            <span class="count-badge">${t.studentCount}</span>
          </h2>
        </div>
        <div class="slc-guide-hint">📂 اضغط على اسم أي طالب لفتح صفحته الخاصة (بطاقة الحصة، الإنجاز، الشهادات، التواريخ والتعديل) بدون أي تداخل.</div>
        <div class="teacher-quick-bar" style="flex-direction:column;gap:8px;">
          <button type="button" id="btn-teacher-table-top" class="btn btn-primary" style="width:100%;justify-content:center;font-size:15px;padding:12px 14px;border:2px solid #C79B46;">📊 إظهار الكشف الكامل (وحفظه / إرساله PDF)</button>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;width:100%;">
            <button type="button" id="btn-teacher-add-stu" class="btn btn-soft-green btn-sm" style="justify-content:center;">➕ إضافة طالب جديد</button>
            
          </div>
          ${!isDirector && !isSpecialPrepay && t.lastSettlementNotice && !t.payoutReady ? `
            <div class="settlement-receipt-banner">
              <div style="font-weight:800;color:#0D4A3A;font-size:13.5px;">✅ تمت المحاسبة وتفريغ ${t.lastSettlementNotice.settledSessions} حصة تلقائياً من الإدارة</div>
              <div class="field-hint" style="color:#2D594B;margin-top:2px;">بتاريخ ${esc(t.lastSettlementNotice.atAmman || t.lastSettlementNotice.date || "")}${t.lastSettlementNotice.note ? ` • ${esc(t.lastSettlementNotice.note)}` : ""}</div>
            </div>
          ` : ""}
          ${(isDirector || isSpecialPrepay) ? "" : (() => {
            const pw = t.payoutWindow || null;
            const hasPayableDue = (t.students || []).some(s => !s.transferred && defaultCycleSessions(s) > 0);
            const isFem = t.gender === "female";
            const toArNum = v => String(v ?? "").replace(/\d/g, d => "٠١٢٣٤٥٦٧٨٩"[Number(d)]);
            const labelsJoined = (pw && Array.isArray(pw.windowDateLabelsAr) && pw.windowDateLabelsAr.length)
              ? pw.windowDateLabelsAr.join("، ")
              : "";
            const nextLabelsJoined = (pw && Array.isArray(pw.nextWindowDateLabelsAr) && pw.nextWindowDateLabelsAr.length)
              ? pw.nextWindowDateLabelsAr.join("، ")
              : "";
            const carryoverText = isFem
              ? "ومن لم ترفع كشفها خلال هذه الأيام تُرحَّل مستحقاتها للشهر القادم"
              : "ومن لم يرفع جدوله خلال هذه الأيام تُرحَّل مستحقاته للشهر القادم";

            let scheduleBannerHtml = "";
            if (pw && pw.state !== "exempt") {
              if (pw.state === "open") {
                const remTxt = pw.remainingLabelAr || `${toArNum(pw.hoursRemaining || 0)} ساعة`;
                scheduleBannerHtml = `
                  <div class="payout-window-alert is-open" role="status">
                    <div class="pwa-head">
                      <span class="pwa-pill">🟢 مفعّل الآن · ٧٢ ساعة</span>
                      <span class="pwa-rem">⏳ متبقٍّ: ${esc(remTxt)}</span>
                    </div>
                    <div class="pwa-body">
                      <strong>🔔 تنبيه هام:</strong> فُتح الآن موعد رفع كشف المستحقات (٧٢ ساعة) — يرجى مراجعة حصصك والضغط على زر «جاهز لاستقبال المستحقات» ليتم إرسال مستحقاتك من الإدارة · <strong>متبقٍّ: ${esc(remTxt)}</strong>
                    </div>
                    <div class="pwa-sub">📅 أيام المحاسبة هذا الشهر: ${esc(labelsJoined)} (يُغلق ${esc(pw.endsAtLabelAr || "")})</div>
                  </div>
                `;
              } else if (pw.state === "closed") {
                scheduleBannerHtml = `
                  <div class="payout-window-card is-closed">
                    <div class="pwc-text">
                      📅 انتهت نافذة رفع كشف المستحقات لهذا الشهر (${esc(labelsJoined)}) — وتُرحَّل المستحقات تلقائياً للموعد القادم: <strong>${esc(pw.nextWindowSummaryAr || "")}</strong>
                    </div>
                  </div>
                `;
              } else if (pw.decFemalePreLaunch) {
                scheduleBannerHtml = `
                  <div class="payout-window-card is-upcoming">
                    <div class="pwc-text">
                      📅 <strong>موعد رفع كشف المستحقات القادم (بدء تطبيق النظام الشهري للمعلمات):</strong> ${esc(labelsJoined || nextLabelsJoined)} (٧٢ ساعة) — ${carryoverText}.
                    </div>
                    <div class="pwc-sub">تمت محاسبة شهر ديسمبر على النظام الاعتيادي، وابتداءً من <strong>يناير ٢٠٢٧</strong> يُفعَّل زر «جاهز لاستقبال المستحقات» أيام ١٣ و١٤ و١٥ من كل شهر ميلادي فقط 🌿</div>
                  </div>
                `;
              } else {
                scheduleBannerHtml = `
                  <div class="payout-window-card is-upcoming">
                    <div class="pwc-text">
                      📅 <strong>موعد رفع كشف المستحقات هذا الشهر:</strong> ${esc(labelsJoined)} (٧٢ ساعة) — ${carryoverText}.
                    </div>
                  </div>
                `;
              }
            }

            let actionHtml = "";
            if (t.paidThisMonth) {
              actionHtml = `
                <div class="payout-ready-banner is-paid-locked" style="flex-direction:column;align-items:stretch;gap:8px;">
                  <div>
                    <div style="font-weight:900;color:#065F46;font-size:14.5px;">✅ تمت محاسبتك لهذا الشهر (${esc(t.lastPaidDate || "")})</div>
                    <div class="field-hint" style="color:#047857;margin-top:3px;">تم تفريغ الحصص المحاسب عليها — وأي حصص أو طلاب جدد تُرصَد تلقائياً لمحاسبة الشهر القادم 🌿</div>
                  </div>
                  ${t.latestSettlement ? `<button type="button" id="btn-teacher-view-receipt" class="btn btn-outline btn-sm" style="border-color:#10B981;color:#065F46;font-weight:800;background:#fff;">📄 عرض كشف المحاسبة المصروف (${t.latestSettlement.settledSessions || 0} حصة · ${t.latestSettlement.totalJod || 0} دينار)</button>` : ""}
                </div>
              `;
            } else if (t.payoutReady) {
              actionHtml = `
                <div class="payout-ready-banner">
                  <div style="flex:1;">
                    <div style="font-weight:800;color:#0D4A3A;font-size:14px;">✅ تم إرسال طلب المحاسبة للإدارة</div>
                    <div class="field-hint" style="color:#2D594B;">الكشف جاهز لصرف المستحقات (${esc(t.payoutReadyAtAmman || "")})</div>
                  </div>
                  <button type="button" id="btn-payout-cancel" class="btn btn-outline btn-sm">إلغاء الطلب</button>
                </div>
              `;
            } else if (pw && pw.enforcedNow && !pw.isDateInWindow) {
              const lockTitle = pw.state === "closed"
                ? "🔒 انتهى موعد رفع كشف هذا الشهر (زر جاهز لاستقبال المستحقات مغلق)"
                : "🔒 زر «جاهز لاستقبال المستحقات» مغلق حالياً";
              const lockHint = pw.state === "closed"
                ? `الموعد القادم لتفعيل الزر (٧٢ ساعة): ${pw.nextWindowSummaryAr || ""} — وحصصك محفوظة بالكامل وتُرحَّل تلقائياً للشهر القادم 🌿`
                : (pw.decFemalePreLaunch
                  ? `تمت محاسبة شهر ديسمبر، ويُفعَّل الزر تلقائياً لمدة ٧٢ ساعة ابتداءً من ${pw.opensAtLabelAr || ""} وحتى ${pw.endsAtLabelAr || ""} (أيام ١٣ و١٤ و١٥ من كل شهر ميلادي) — ${carryoverText} 🌿`
                  : `يُفعَّل تلقائياً لمدة ٧٢ ساعة من ${pw.opensAtLabelAr || ""} وحتى ${pw.endsAtLabelAr || ""} — ${carryoverText} 🌿`);
              actionHtml = `
                <div class="payout-locked-box">
                  <button type="button" id="btn-payout-ready" class="btn-payout-ready-cta is-window-locked" disabled aria-disabled="true">${esc(lockTitle)}</button>
                  <div class="payout-locked-hint">${esc(lockHint)}</div>
                </div>
              `;
            } else if (hasPayableDue) {
              const openCls = (pw && pw.state === "open") ? " is-window-open" : "";
              actionHtml = `
                <button type="button" id="btn-payout-ready" class="btn-payout-ready-cta${openCls}">✅ الكشف جاهز للمحاسبة (طلب صرف المستحقات)</button>
              `;
            } else {
              actionHtml = `
                <div class="payout-ready-banner" style="background:#F8FAFC;border:1.5px dashed #CBD5E1;color:#475569;">
                  <div style="flex:1;">
                    <div style="font-weight:800;color:#334155;font-size:13.5px;">⏳ لا توجد حصص مستحقة للصرف حالياً</div>
                    <div class="field-hint" style="color:#64748B;">يُفعَّل زر «الكشف جاهز للمحاسبة» تلقائياً فور إنهاء أي طالب لدورته الكاملة أو توقفه نهائياً — وحصصك الحالية محفوظة وتُرحَّل تلقائياً للشهر القادم 🌿</div>
                  </div>
                </div>
              `;
            }

            return scheduleBannerHtml + actionHtml;
          })()}
        </div>

        <section class="students-list" aria-label="كشف الطلاب">
          ${studentsHtml || `<div class="empty-state">لا يوجد طلاب مضافون حالياً — يرجى التواصل مع الإدارة.</div>`}
        </section>

        <section class="panel-card">
          <label class="field-label" for="teacher-general-note">
            <span>📝 ملاحظات عامة للإدارة</span>
            <span class="field-hint">اختياري</span>
          </label>
          ${(t.generalNote && t.generalNoteResolved && t.generalNoteResolved.text === String(t.generalNote).trim()) ? `
            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;background:#F1F5F9;border:1.5px solid #CBD5E1;border-radius:11px;padding:9px 11px;margin-bottom:8px;color:#475569;font-size:13px;">
              <div>
                <strong>✅ تم خصم وتسوية هذه الملاحظة</strong> (${esc(t.generalNoteResolved.date || "")}${t.generalNoteResolved.deductionJd ? ` · ${t.generalNoteResolved.deductionJd} دينار` : ""}) — يمكنك حذفها الآن.
              </div>
              <button type="button" id="btn-clear-resolved-note" class="btn btn-outline btn-sm" style="background:#FFFFFF;">🗑️ حذف الملاحظة</button>
            </div>
          ` : ""}
          <textarea
            id="teacher-general-note"
            class="textarea-input" style="${(t.generalNote && t.generalNoteResolved && t.generalNoteResolved.text === String(t.generalNote).trim()) ? 'background:#F1F5F9;color:#64748B;text-decoration:line-through;' : ''}"
            placeholder="أي ملاحظة حول الطلاب المتوقفين، التعديلات، أو التواصل مع الإدارة…"
          >${esc(t.generalNote || "")}</textarea>
        </section>
      </main>

      <div class="sticky-bar" role="region" aria-label="أزرار الحفظ والتصدير">
        <div class="sticky-bar-inner">
          <div id="teacher-save-status" class="save-status-line"></div>
          <div class="sticky-buttons">
            <button type="button" id="btn-teacher-save" class="btn btn-primary">💾 حفظ التعديلات</button>
            <button type="button" id="btn-teacher-pdf" class="btn btn-outline">📄 تصدير PDF</button>
          </div>
        </div>
      </div>
    `;

    updateTeacherStickyBar();
    bindTeacherEvents();
  }

  function bindTeacherEvents() {
    const cliqEl = document.getElementById("teacher-cliq-input");
    if (cliqEl) {
      cliqEl.addEventListener("input", e => {
        state.teacher.cliq = e.target.value;
        markTeacherDirty();
      });
    }
    const noteEl = document.getElementById("teacher-general-note");
    if (noteEl) {
      noteEl.addEventListener("input", e => {
        state.teacher.generalNote = e.target.value;
        markTeacherDirty();
      });
      document.getElementById("btn-clear-resolved-note")?.addEventListener("click", async () => {
        if (!confirm("حذف هذه الملاحظة بعد تسويتها؟")) return;
        state.teacher.generalNote = "";
        state.teacher.generalNoteResolved = null;
        if (noteEl) noteEl.value = "";
        await saveTeacherSheet(false);
        renderTeacherView();
        toast("✅ تم حذف الملاحظة بنجاح");
      });
    }
    const saveBtn = document.getElementById("btn-teacher-save");
    if (saveBtn) saveBtn.addEventListener("click", saveTeacherSheet);

    const addStuBtn = document.getElementById("btn-teacher-add-stu");
    if (addStuBtn) addStuBtn.addEventListener("click", openTeacherAddStudentModal);
    const tblTopBtn = document.getElementById("btn-teacher-table-top");
    if (tblTopBtn) tblTopBtn.addEventListener("click", () => openFullSheetModal(state.teacher));
    const settleBtn = document.getElementById("btn-teacher-settle");
    if (settleBtn) settleBtn.addEventListener("click", openTeacherSettleModal);
    document.getElementById("teacher-pin-setup-form")?.addEventListener("submit", async ev => {
      ev.preventDefault();
      const pv = (document.getElementById("tp-pin-input")?.value || "").trim();
      const sb = document.getElementById("tp-pin-save");
      if (sb) { sb.disabled = true; sb.textContent = "⏳…"; }
      try {
        const res = await apiFetch("/api/teacher/pin", { method: "POST", body: { pin: pv } });
        state.teacher = res.teacher;
        renderTeacherView();
        toast("🔒 تم حماية كشفك برمزك السري بنجاح!");
      } catch (err) {
        toast(err.message || "يرجى إدخال ٤ أرقام على الأقل", true);
        if (sb) { sb.disabled = false; sb.textContent = "حفظ الرمز 🔒"; }
      }
    });
    document.getElementById("btn-teacher-edit-profile")?.addEventListener("click", () => openEditTeacherProfileModal(state.teacher));
    document.getElementById("btn-teacher-kpi-info")?.addEventListener("click", () => openTeacherKpiInfoModal(state.teacher));
    document.getElementById("btn-teacher-intake")?.addEventListener("click", openTeacherIntakeModal);
    $app.querySelectorAll("[data-teacher-sheet-tab]").forEach(btn => btn.addEventListener("click", () => openFullSheetModal(state.teacher, btn.dataset.teacherSheetTab || "post")));
    $app.querySelectorAll("[data-teacher-period]").forEach(btn => btn.addEventListener("click", () => openTeacherSessionsPeriodModal(state.teacher, btn.dataset.teacherPeriod || "today", false)));
    document.getElementById("btn-teacher-lock-device")?.addEventListener("click", () => {
      if (!confirm("هل تريد قفل كشفك على هذا الجهاز؟ (سيتطلب رمزك السري عند الفتح القادم)")) return;
      try { if (TEACHER_TOKEN) localStorage.removeItem(`iqra_pin_tok_${TEACHER_TOKEN}`); } catch (_) {}
      window.location.reload();
    });
    document.getElementById("btn-teacher-view-receipt")?.addEventListener("click", () => {
      if (state.teacher && state.teacher.latestSettlement) {
        openPayrollHistoryModal(state.teacher);
      }
    });
    document.getElementById("btn-teacher-special-history")?.addEventListener("click", () => {
      if (state.teacher) openPayrollHistoryModal(state.teacher);
    });
    document.getElementById("btn-payout-ready")?.addEventListener("click", async (ev) => {
      if (ev.currentTarget?.disabled) return;
      if (state.dirty) {
        toast("يرجى الضغط على «💾 حفظ التعديلات» أولاً قبل إرسال طلب المحاسبة", true);
        return;
      }
      if (!confirm("هل أنهيت تحديث حصص جميع طلابك والكشف جاهز الآن لصرف المستحقات؟")) return;
      const btn = document.getElementById("btn-payout-ready");
      if (btn) { btn.disabled = true; btn.textContent = "⏳ جاري إرسال الطلب للإدارة…"; }
      try {
        const res = await apiFetch("/api/teacher/payout-ready", { method: "POST", body: { ready: true } });
        state.teacher = res.teacher;
        renderTeacherView();
        toast("✅ تم إشعار الإدارة بأن كشفك جاهز لصرف المستحقات!");
      } catch (err) {
        toast(err.message || "تعذّر إرسال طلب المحاسبة", true);
        if (btn) { btn.disabled = false; btn.textContent = "✅ الكشف جاهز للمحاسبة (طلب صرف المستحقات)"; }
      }
    });
    document.getElementById("btn-payout-cancel")?.addEventListener("click", async () => {
      try {
        const res = await apiFetch("/api/teacher/payout-ready", { method: "POST", body: { ready: false } });
        state.teacher = res.teacher;
        renderTeacherView();
        toast("تم إلغاء طلب المحاسبة — يمكنك التعديل ثم إعادة الضغط عند الجهوزية");
      } catch (err) {
        toast(err.message || "تعذّر إلغاء الطلب", true);
      }
    });
    document.querySelectorAll("[data-teacher-scard-stu]").forEach(btn => {
      btn.addEventListener("click", () => {
        const stu = (state.teacher.students || []).find(x => x.id === btn.dataset.teacherScardStu);
        if (stu) openSessionCardModal(stu, false, "");
      });
    });
    document.querySelectorAll("[data-teacher-hifz-stu]").forEach(btn => {
      btn.addEventListener("click", () => {
        const stu = (state.teacher.students || []).find(x => x.id === btn.dataset.teacherHifzStu);
        if (stu) openStudentHifzModal(stu, false, "", "hifz");
      });
    });
    document.querySelectorAll("[data-teacher-certs-stu]").forEach(btn => {
      btn.addEventListener("click", () => {
        const stu = (state.teacher.students || []).find(x => x.id === btn.dataset.teacherCertsStu);
        if (stu) openStudentHifzModal(stu, false, "", "certs");
      });
    });
    document.querySelectorAll("[data-director-prepay]").forEach(btn => {
      btn.addEventListener("click", () => {
        const s = (state.teacher?.students || []).find(x => x.id === btn.dataset.directorPrepay);
        if (s) openDirectorPrepayModal(s);
      });
    });
    document.querySelectorAll("[data-teacher-edit-stu]").forEach(btn => {
      btn.addEventListener("click", () => {
        const stu = (state.teacher.students || []).find(x => x.id === btn.dataset.teacherEditStu);
        if (stu) openTeacherEditStudentModal(stu);
      });
    });
    $app.querySelectorAll("[data-quick-edit]").forEach(btn => {
      btn.addEventListener("click", () => {
        const sid = btn.dataset.quickEdit;
        const focusField = btn.dataset.focus || "";
        const st = (state.teacher?.students || []).find(x => x.id === sid);
        if (st) openTeacherEditStudentModal(st, focusField);
      });
    });
    const fsBtn = document.getElementById("btn-teacher-fullsheet");
    if (fsBtn) fsBtn.addEventListener("click", () => openFullSheetModal(state.teacher));
    const pdfBtn = document.getElementById("btn-teacher-pdf");
    if (pdfBtn) {
      pdfBtn.addEventListener("click", () => {
        if (state.dirty) {
          toast("تنبيه: يفضّل الضغط على «حفظ التعديلات» أولاً لمزامنتها مع الإدارة");
        }
        triggerPdfExport(state.teacher);
      });
    }

    $app.querySelectorAll("[data-action='inc-today']").forEach(btn => {
      btn.addEventListener("click", () => confirmAndAdjustStudentToday(btn.dataset.id, +1));
    });
    $app.querySelectorAll("[data-action='dec-today']").forEach(btn => {
      btn.addEventListener("click", () => adjustStudentTodayLocal(btn.dataset.id, -1));
    });
    $app.querySelectorAll("[data-action='schedule']").forEach(sel => {
      sel.addEventListener("change", e => {
        const s = state.teacher.students.find(x => x.id === sel.dataset.id);
        if (s) {
          s.schedule = e.target.value;
          markTeacherDirty();
        }
      });
    });
    $app.querySelectorAll("[data-action='student-note']").forEach(inp => {
      inp.addEventListener("input", e => {
        const s = state.teacher.students.find(x => x.id === inp.dataset.id);
        if (s) {
          s.note = e.target.value;
          markTeacherDirty();
        }
      });
      inp.addEventListener("change", () => {
        if (state.dirty && !state.saving) {
          saveTeacherSheet({ toastMsg: "✅ تم حفظ الملاحظة تلقائياً", skipRender: true });
        }
      });
    });
    $app.querySelectorAll("[data-action='open-dates-modal']").forEach(btn => {
      btn.addEventListener("click", () => openStudentDatesModal(btn.dataset.id));
    });
    $app.querySelectorAll("[data-action='pick-date']").forEach(btn => {
      btn.addEventListener("click", () => openPickSessionDateModal(btn.dataset.id));
    });
    $app.querySelectorAll("[data-open-student-page]").forEach(btn => {
      btn.addEventListener("click", () => {
        const sid = btn.dataset.openStudentPage;
        if (!sid) return;
        state.teacherActiveStudentId = sid;
        try {
          if (!history.state || history.state.iqraStudentPage !== sid) {
            history.pushState({ iqraStudentPage: sid }, "");
          }
        } catch (_) {}
        renderTeacherView();
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    });
    $app.querySelectorAll("[data-back-to-list]").forEach(btn => {
      btn.addEventListener("click", () => {
        state.teacherActiveStudentId = null;
        try {
          if (history.state && history.state.iqraStudentPage) {
            history.replaceState(null, "");
          }
        } catch (_) {}
        renderTeacherView();
        window.scrollTo({ top: 0, behavior: "instant" });
      });
    });
    $app.querySelectorAll("[data-action='toggle-log']").forEach(btn => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.id;
        if (state.expandedLogs.has(id)) state.expandedLogs.delete(id);
        else state.expandedLogs.add(id);
        renderTeacherView();
      });
    });
  }

  window.addEventListener("popstate", () => {
    if (state.mode === "teacher" && state.teacherActiveStudentId) {
      state.teacherActiveStudentId = null;
      renderTeacherView();
      window.scrollTo({ top: 0, behavior: "instant" });
    }
  });

  // =========================================================================
  // ADMIN DASHBOARD VIEW
  // =========================================================================
    function getResolvedAlertsGuard() {
    try {
      const m = JSON.parse(localStorage.getItem("iqra_resolved_alerts_v116") || "{}");
      const now = Date.now(), out = {};
      for (const [k, ts] of Object.entries(m)) { if (now - Number(ts) < 1800000) out[k] = ts; }
      return out;
    } catch { return {}; }
  }
  function addResolvedAlertsGuard(items) {
    try {
      const m = getResolvedAlertsGuard();
      const now = Date.now();
      for (const it of (items || [])) {
        if (it?.flagId) m["f:" + it.flagId] = now;
        if (it?.alertKey) m["k:" + it.alertKey] = now;
      }
      localStorage.setItem("iqra_resolved_alerts_v116", JSON.stringify(m));
    } catch {}
  }
  function filterResolvedAlerts(items) {
    const m = getResolvedAlertsGuard();
    if (!Object.keys(m).length) return items || [];
    return (items || []).filter(it => {
      if (it?.flagId && m["f:" + it.flagId]) return false;
      if (it?.alertKey && m["k:" + it.alertKey]) return false;
      return true;
    });
  }


  async function loadAllStudentsIndexSilent() {
    try {
      const res = await apiFetch("/api/admin/student-index-all");
      if (res && res.map && typeof res.map === "object") {
        const flat = [];
        for (const [tid, entry] of Object.entries(res.map)) {
          if (!entry || !Array.isArray(entry.st)) continue;
          const tName = entry.n || "";
          const tGender = entry.g === "female" ? "female" : "male";
          const tPhone = entry.ph || "";
          for (const s of entry.st) {
            const sName = s[1] || "";
            const paid = Number(s[3]) || 0;
            const unpaid = Number(s[4]) || 0;
            flat.push({
              studentId: s[0],
              studentName: sName,
              studentNameNorm: normAr(sName),
              schedule: s[2] || "حصتان/أسبوع",
              paid,
              unpaid,
              total: paid + unpaid,
              subscriptionStatus: s[5] || "نشط",
              note: s[6] || "",
              status: s[7] || "active",
              zeroedStoppedAt: s[8] || "",
              archivedStopped: s[9] === 1 || s[7] === "archived_stopped",
              teacherId: tid,
              teacherName: tName,
              teacherGender: tGender,
              teacherPhone: tPhone,
            });
          }
        }
        state.adminAllStudents = flat;
        const inp = document.getElementById("admin-uni-search");
        if (inp && inp.value.trim()) updateUniSearchDropdown(inp.value);
      }
    } catch (_) {}
  }

  // CLIENT_04 — keep the global instant-search index in lock-step with an edited
  // student. Without this, renaming a student from the statement left the search
  // results pointing at the OLD name until a full refresh. Patches the in-memory
  // entry (no extra request) and re-runs the open dropdown if one is showing.
  function patchAllStudentsIndex(studentId, patch) {
    if (!studentId || !patch) return;
    const list = state.adminAllStudents;
    if (!Array.isArray(list) || !list.length) return;
    const i = list.findIndex((s) => s.studentId === studentId);
    if (i === -1) return;
    const next = { ...list[i], ...patch };
    if (patch.studentName !== undefined) next.studentNameNorm = normAr(patch.studentName);
    list[i] = next;
    const inp = document.getElementById("admin-uni-search");
    if (inp && inp.value.trim()) updateUniSearchDropdown(inp.value);
  }

  function updateUniSearchDropdown(rawVal) {
    const drop = document.getElementById("admin-uni-dropdown");
    const clr = document.getElementById("btn-uni-clear");
    if (clr) clr.style.display = rawVal ? "inline-flex" : "none";
    if (!drop) return;
    const qRaw = String(rawVal || "").trim();
    const q = normAr(qRaw);
    if (!q) {
      drop.style.display = "none";
      drop.innerHTML = "";
      return;
    }
    const teachers = (state.adminTeachers || []).filter(t => {
      const nm = normAr(t.name);
      return nm.includes(q) || (t.phone || "").includes(qRaw) || (t.cliq || "").includes(qRaw);
    }).sort((x, y) => {
      const xs = normAr(x.name).startsWith(q) ? 0 : 1;
      const ys = normAr(y.name).startsWith(q) ? 0 : 1;
      if (xs !== ys) return xs - ys;
      return (x.name || "").localeCompare(y.name || "", "ar");
    });

    const allStus = Array.isArray(state.adminAllStudents) ? state.adminAllStudents : [];
    const students = allStus.filter(s => s.studentNameNorm.includes(q)).sort((x, y) => {
      const xs = x.studentNameNorm.startsWith(q) ? 0 : 1;
      const ys = y.studentNameNorm.startsWith(q) ? 0 : 1;
      if (xs !== ys) return xs - ys;
      return (x.studentName || "").localeCompare(y.studentName || "", "ar");
    });

    const showT = teachers.slice(0, 8);
    const showS = students.slice(0, 15);
    const totalFound = teachers.length + students.length;

    if (!totalFound) {
      drop.innerHTML = `<div class="uni-empty">لا توجد نتائج مطابقة لـ «${esc(qRaw)}»</div>`;
      drop.style.display = "block";
      return;
    }

    drop.innerHTML = `
      <div class="uni-summary-bar">
        <span>⚡ نتائج فورية لـ «<strong>${esc(qRaw)}</strong>»: <strong>${teachers.length}</strong> معلم/ة · <strong>${students.length}</strong> طالب/ة</span>
        <button type="button" class="uni-close-mini" id="btn-uni-hide">إخفاء ✕</button>
      </div>
      ${showT.length ? `
        <div class="uni-group-hdr">👨‍🏫👩‍🏫 المعلمون والمعلمات (${teachers.length})</div>
        ${showT.map(t => {
          const ico = isDirectorTeacher(t) ? "👑" : (t.gender === "female" ? "👩‍🏫" : "👨‍🏫");
          const lbl = isDirectorTeacher(t) ? "المدير" : (t.gender === "female" ? "معلمة" : "معلم");
          return `
            <div class="uni-item uni-teacher-row" data-uni-open-teacher="${esc(t.id)}">
              <div class="uni-item-main">
                <div class="uni-item-title">${ico} ${esc(t.name)} <span class="uni-role-pill">${lbl}</span></div>
                <div class="uni-item-sub">${t.studentCount || 0} طالب · غير محاسب: <strong>${t.totalUnpaid || 0}</strong>${t.todaySessions ? ` · ✅ ${t.todaySessions} اليوم` : ""}</div>
              </div>
              <span class="uni-go-chip">فتح الكشف ◂</span>
            </div>
          `;
        }).join("")}
      ` : ""}
      ${showS.length ? `
        <div class="uni-group-hdr">🎓 الطلاب والطالبات (${students.length}${students.length > showS.length ? ` — يعرض أول ${showS.length}، اكتب حرفاً إضافياً للتضييق` : ""})</div>
        ${showS.map(r => {
          const roleLbl = r.teacherGender === "female" ? "👩‍🏫 عند المعلمة:" : "👨‍🏫 عند المعلم:";
          const unpClr = r.unpaid < 0 ? "#1D4ED8" : (r.unpaid === 0 ? "#059669" : "#B45309");
          const stTxt = String(r.subscriptionStatus || "");
          const isArch = !!r.archivedStopped;
          const isTempStop = /مؤقت/.test(stTxt);
          const isFullStop = !isTempStop && (r.status === "stopped" || /متوقف|منسحب|انتهى|مغادر/.test(stTxt) || /متوقف|منسحب/.test(r.note || ""));
          const isTrans = r.status === "transferred" || /منقول|انتقل|منتقل/.test(stTxt) || /منقول/.test(r.note || "");
          let stPill = "";
          if (isArch) {
            stPill = `<span class="uni-st-pill arch">📦 متوقف/منقول سابقاً (${esc(r.zeroedStoppedAt || "مؤرشف")})</span>`;
          } else if (isTrans) {
            stPill = `<span class="uni-st-pill trans">🔄 منقول${r.zeroedStoppedAt ? " · محفوظ 30 يوم" : ""}</span>`;
          } else if (isTempStop) {
            stPill = `<span class="uni-st-pill temp">⏸️ متوقف مؤقتاً</span>`;
          } else if (isFullStop) {
            stPill = `<span class="uni-st-pill stop">⏸️ متوقف${r.zeroedStoppedAt ? " · محفوظ 30 يوم" : ""}</span>`;
          }
          return `
            <div class="uni-item uni-student-row ${isArch ? "is-arch-row" : (isFullStop ? "is-stop-row" : "")}">
              <div class="uni-item-main" data-uni-open-teacher="${esc(r.teacherId)}" style="cursor:pointer;">
                <div class="uni-item-title">🎓 ${esc(r.studentName)} ${stPill}</div>
                <div class="uni-item-sub" style="color:#0D4A3A;font-weight:800;">${roleLbl} ${esc(r.teacherName)}</div>
                <div class="uni-item-sub">الكلي: ${r.total} · محاسب: ${r.paid} · <strong style="color:${unpClr};">غير محاسب: ${r.unpaid}</strong>${r.note ? ` · 📝 ${esc(r.note.slice(0, 60))}` : ""}</div>
              </div>
              <div class="uni-stu-btns">
                <button type="button" class="btn btn-primary btn-xs" data-uni-open-teacher="${esc(r.teacherId)}" title="فتح كشف المعلم">📊 الكشف</button>
                ${!isArch ? `
                  <button type="button" class="btn btn-gold btn-xs" data-uni-transfer="${esc(r.teacherId)}" data-uni-sid="${esc(r.studentId)}" title="نقل الطالب">🔄 نقل</button>
                  <button type="button" class="btn btn-outline btn-xs" style="color:#B42318;border-color:#FECACA;" data-uni-del="${esc(r.teacherId)}" data-uni-sid="${esc(r.studentId)}" title="حذف الطالب">🗑️</button>
                ` : ""}
              </div>
            </div>
          `;
        }).join("")}
      ` : ""}
    `;
    drop.style.display = "block";

    document.getElementById("btn-uni-hide")?.addEventListener("click", () => { drop.style.display = "none"; });
    drop.querySelectorAll("[data-uni-open-teacher]").forEach(el => {
      el.addEventListener("click", async () => {
        const tSum = (state.adminTeachers || []).find(x => x.id === el.dataset.uniOpenTeacher);
        if (!tSum) return;
        drop.style.display = "none";
        const full = await ensureFullTeacher(tSum);
        openFullSheetModal(full);
      });
    });
    drop.querySelectorAll("[data-uni-transfer]").forEach(btn => {
      btn.addEventListener("click", async () => {
        const tSum = (state.adminTeachers || []).find(x => x.id === btn.dataset.uniTransfer);
        if (!tSum) return;
        drop.style.display = "none";
        const full = await ensureFullTeacher(tSum);
        const stu = (full.students || []).find(x => x.id === btn.dataset.uniSid);
        if (stu) openTransferStudentModal(full, stu);
      });
    });
    drop.querySelectorAll("[data-uni-del]").forEach(btn => {
      btn.addEventListener("click", async () => {
        const tSum = (state.adminTeachers || []).find(x => x.id === btn.dataset.uniDel);
        if (!tSum) return;
        const full = await ensureFullTeacher(tSum);
        const stu = (full.students || []).find(x => x.id === btn.dataset.uniSid);
        if (stu) confirmAdminDeleteStudent(full, stu, () => {
          loadAllStudentsIndexSilent();
        });
      });
    });
  }

  // CLIENT_06 — administrator lesson-catalogue manager. Adding a lesson type or a
  // new duration is a CONFIGURATION change (stored in `settings`), never a code
  // change: the very same catalogue then drives the teacher registration dropdown
  // and the financial resolution of every new settlement.
  // ═══════════════════════════════════════════════════════════════════════════
  // CLIENT_07 — OWNER SELF-SERVICE PLATFORM SETTINGS
  // A single, clearly-organised administration surface where the academy owner
  // manages branding, the dashboard, the menus, lesson/accounting configuration,
  // certificate templates, the parent card and the notification/KPI settings —
  // without a developer and without any raw DB / source / secrets surface.
  // The browser may only ever send values from the server-defined catalogues.
  // ═══════════════════════════════════════════════════════════════════════════

  function adminAuthHeaders() {
    const h = { "Content-Type": "application/json" };
    if (ADMIN_TOKEN) {
      h["X-Admin-Token"] = ADMIN_TOKEN;
      try { const s = localStorage.getItem("iqra_admin_session") || ""; if (s) h["X-Admin-Session"] = s; } catch (_) {}
    }
    return h;
  }
  function uiCfg() { return state.uiConfig || state.uiDefaults || null; }
  function brandName() { const b = state.platformBranding; return (b && b.academyName) || "أكاديمية اقرأ التعليمية"; }

  function applyPlatformBranding(branding) {
    if (!branding || typeof branding !== "object") return;
    state.platformBranding = branding;
    const root = document.documentElement;
    const vars = branding.cssVars || {};
    for (const k of Object.keys(vars)) { try { root.style.setProperty(k, vars[k]); } catch (_) {} }
    root.style.setProperty("--font-heading", `'${String(branding.headingFont || "Tajawal")}', 'Tajawal', 'Amiri', serif`);
    try {
      const mt = document.querySelector('meta[name="theme-color"]');
      if (mt && branding.primaryColor) mt.setAttribute("content", branding.primaryColor);
    } catch (_) {}
    // Repaint any already-rendered brand markers (name + logo) so a saved change
    // is visible immediately, on desktop and on mobile, without a reload.
    document.querySelectorAll("[data-brand-name]").forEach(el => { el.textContent = brandName(); });
    document.querySelectorAll("[data-brand-logo]").forEach(img => { try { img.src = (branding.logoUrl || "/logo-clean.png"); } catch (_) {} });
  }

  // Public-safe branding is fetched on every boot so both portals + the PWA show
  // the owner's saved appearance even before anyone logs in.
  async function loadPublicConfig() {
    try {
      const r = await fetch("/api/public/config", { cache: "no-store" });
      if (!r.ok) return null;
      const d = await r.json();
      if (d && d.ok && d.public && d.public.branding) {
        applyPlatformBranding(d.public.branding);
        state.platformParentCard = d.public.parentCard || null;
        return d.public.branding;
      }
    } catch (_) {}
    return null;
  }

  async function loadPlatformSettings() {
    const res = await apiFetch("/api/admin/settings");
    applyAdminUiConfig(res);
    return res;
  }
  function applyAdminUiConfig(res) {
    if (!res || typeof res !== "object") return null;
    state.uiConfig = res.config || null;
    state.uiDefaults = res.defaults || null;
    state.uiMeta = {
      categories: res.categories || [],
      widgets: res.widgets || [],
      menuTabs: res.menuTabs || [],
      fonts: res.fonts || [],
      certTemplates: res.certTemplates || [],
      kpiMeta: res.kpiMeta || null,
      history: Array.isArray(res.history) ? res.history : [],
      version: Number(res.version || 0),
      lessons: res.lessons || null,
    };
    if (res.public) applyPlatformBranding(res.public.branding);
    return res;
  }

  const PS_ICONS = { branding: "🎨", dashboard: "🧩", menu: "🧭", lessons: "📚", finance: "💳", certificates: "🏅", parentCard: "👨‍👩‍👧", kpi: "⭐", data: "🗄️" };

  function psMetricHidden(cat, id) {
    const cfg = uiCfg() || {};
    const hidden = ((cfg[cat] && cfg[cat].hidden) || []);
    return hidden.includes(id);
  }
  function psMetricEssential(cat, id) {
    const list = cat === "dashboard" ? (state.uiMeta?.widgets || []) : (state.uiMeta?.menuTabs || []);
    const it = list.find(x => x.id === id);
    return Boolean(it && it.essential);
  }

  function psField(label, inner, hint) {
    return `<label class="ps-field"><span class="ps-field-label">${esc(label)}</span>${inner}${hint ? `<span class="field-hint">${esc(hint)}</span>` : ""}</label>`;
  }

  // Client-side WCAG contrast helper (mirrors the server rule so the owner sees
  // the same verdict before saving). The SERVER remains the authority.
  function psContrast(hex1, hex2) {
    const lum = (h) => {
      h = String(h).replace("#", "");
      const c = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(v => v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
      return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    };
    const l1 = lum(hex1), l2 = lum(hex2);
    const hi = Math.max(l1, l2), lo = Math.min(l1, l2);
    return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
  }

  function renderPlatformSettingsModal(catId) {
    const cats = (state.uiMeta && state.uiMeta.categories && state.uiMeta.categories.length)
      ? state.uiMeta.categories
      : Object.keys(PS_ICONS).map(id => ({ id, label: id, icon: PS_ICONS[id] }));
    const active = catId || state.uiSettingsCat || "branding";
    state.uiSettingsCat = active;
    openModal(`
      <div class="modal-head ps-head">
        <div>
          <h3 class="modal-title">⚙️ إعدادات المنصة والتخصيص</h3>
          <div class="field-hint">تخصيص آمن ومُتحقَّق منه — دون أي تعديل على قاعدة البيانات أو الشيفرة. التغييرات تُطبَّق فوراً وتُحفظ بنسخة قابلة للاسترجاع.</div>
        </div>
        <button type="button" class="icon-close" data-close-modal aria-label="إغلاق">✕</button>
      </div>
      <div class="ps-layout">
        <nav class="ps-nav" aria-label="أقسام الإعدادات">
          ${cats.map(c => `<button type="button" class="ps-nav-btn ${c.id === active ? "active" : ""}" data-ps-cat="${esc(c.id)}"><span class="ps-nav-icon">${c.icon || PS_ICONS[c.id] || "•"}</span><span>${esc(c.label)}</span></button>`).join("")}
        </nav>
        <div class="ps-body" id="ps-body"></div>
      </div>
      <div class="modal-foot ps-foot">
        <div class="ps-foot-left">
          <button type="button" class="btn btn-outline btn-sm" id="ps-reset-cat">↩️ استرجاع الافتراضي لهذا القسم</button>
          <button type="button" class="btn btn-outline btn-sm" id="ps-restore">🕘 استرجاع نسخة سابقة</button>
        </div>
        <span class="field-hint" id="ps-version-chip"></span>
        <button type="button" class="btn btn-outline btn-sm" data-close-modal>إغلاق</button>
      </div>
    `);
    document.querySelectorAll("[data-ps-cat]").forEach(b => b.addEventListener("click", () => {
      state.uiSettingsCat = b.dataset.psCat;
      renderPlatformSettingsModal(b.dataset.psCat);
    }));
    document.getElementById("ps-reset-cat")?.addEventListener("click", () => psResetCategory(active));
    document.getElementById("ps-restore")?.addEventListener("click", () => psRestoreVersionDialog());
    renderPlatformCategory(active);
  }

  function psVersionChip() {
    const el = document.getElementById("ps-version-chip");
    if (!el) return;
    const v = (state.uiMeta && state.uiMeta.version) || 0;
    el.textContent = v ? `النسخة الحالية: ${AR_DIG(v)} · عدد التغييرات المحفوظة: ${AR_DIG((state.uiMeta.history || []).length)}` : "لا توجد تغييرات محفوظة بعد (الوضع الافتراضي).";
  }

  async function psSave(category, values, opts = {}) {
    const payload = { category, values };
    if (opts.confirm) payload.confirm = true;
    let res;
    try {
      res = await apiFetch("/api/admin/settings/save", { method: "POST", body: payload });
    } catch (err) {
      // Surface the server's validation message (e.g. contrast / confirmation)
      // instead of letting the promise reject silently.
      toast(err.message || "تعذّر حفظ الإعدادات", true);
      return false;
    }
    state.uiConfig = res.config || state.uiConfig;
    if (res.public) applyPlatformBranding(res.public.branding);
    if (state.uiMeta) state.uiMeta.version = res.version || state.uiMeta.version;
    await psRefreshMeta();
    if (Array.isArray(res.warnings) && res.warnings.length) res.warnings.forEach(w => toast(w, false));
    toast(opts.msg || "✅ تم حفظ الإعدادات");
    renderPlatformSettingsModal(category);
    if (state.mode === "admin") renderAdminView();
    return true;
  }

  async function psRefreshMeta() {
    try {
      const res = await apiFetch("/api/admin/settings");
      state.uiConfig = res.config || state.uiConfig;
      if (state.uiMeta) { state.uiMeta.history = res.history || []; state.uiMeta.version = res.version || 0; }
    } catch (_) {}
  }

  async function psResetCategory(category) {
    if (!confirm("استرجاع الوضع الافتراضي لهذا القسم؟ لن تتأثر بيانات الطلاب أو الحصص أو الكشوف.")) return;
    try {
      const res = await apiFetch("/api/admin/settings/reset", { method: "POST", body: { category } });
      state.uiConfig = res.config || state.uiConfig;
      if (res.public) applyPlatformBranding(res.public.branding);
      await psRefreshMeta();
      toast("↩️ تم استرجاع الوضع الافتراضي للقسم");
      renderPlatformSettingsModal(category);
      if (state.mode === "admin") renderAdminView();
    } catch (err) { toast(err.message || "تعذّر الاسترجاع", true); }
  }

  async function psRestoreVersionDialog() {
    await psRefreshMeta();
    const hist = ((state.uiMeta && state.uiMeta.history) || []).slice().reverse();
    openModal(`
      <div class="modal-head"><div><h3 class="modal-title">🕘 استرجاع نسخة سابقة من الإعدادات</h3>
        <div class="field-hint">يُسترجع الإعداد فقط — لا تُمسّ الحصص أو المحاسبة أو الشهادات أو البطاقات الصادرة سابقاً.</div></div>
        <button type="button" class="icon-close" data-close-modal>✕</button></div>
      <div class="modal-body" style="display:flex;flex-direction:column;gap:8px;max-height:60vh;overflow-y:auto;">
        ${hist.length ? hist.map(h => `
          <div class="ps-hist-row">
            <div><strong>نسخة ${AR_DIG(h.v)}</strong> · ${esc(psCatLabel(h.category))} · <span class="field-hint">${esc(psActionLabel(h.action))}</span></div>
            <div class="field-hint">${esc(String(h.at || "").slice(0, 16).replace("T", " "))} · بواسطة ${esc(h.by || "الإدارة")}</div>
            <button type="button" class="btn btn-outline btn-sm" data-ps-restore-v="${AR_DIG(h.v)}">استرجاع</button>
          </div>`).join("") : `<div class="empty-state">لا توجد نسخ محفوظة.</div>`}
      </div>
      <div class="modal-foot"><button type="button" class="btn btn-outline" data-close-modal>إغلاق</button></div>
    `);
    document.querySelectorAll("[data-ps-restore-v]").forEach(b => b.addEventListener("click", async () => {
      const version = Number(String(b.dataset.psRestoreV).replace(/[٠-٩]/g, ch => String("٠١٢٣٤٥٦٧٨٩".indexOf(ch))));
      if (!confirm("استرجاع هذه النسخة من الإعدادات؟")) return;
      try {
        const res = await apiFetch("/api/admin/settings/restore", { method: "POST", body: { version } });
        state.uiConfig = res.config || state.uiConfig;
        if (res.public) applyPlatformBranding(res.public.branding);
        await psRefreshMeta();
        toast("✅ تم استرجاع النسخة السابقة");
        renderPlatformSettingsModal(state.uiSettingsCat);
        if (state.mode === "admin") renderAdminView();
      } catch (err) { toast(err.message || "تعذّر الاسترجاع", true); }
    }));
  }

  function psCatLabel(id) {
    const c = (state.uiMeta?.categories || []).find(x => x.id === id);
    return c ? c.label : (id === "all" ? "كل الإعدادات" : id);
  }
  function psActionLabel(a) { return ({ save: "حفظ", reset: "استرجاع الافتراضي", restore: "استرجاع نسخة", import: "استيراد ملف" })[a] || a; }

  // ── Per-category forms ──────────────────────────────────────────────────────

  function renderPlatformCategory(cat) {
    const body = document.getElementById("ps-body");
    if (!body) return;
    psVersionChip();
    if (cat === "branding") return psRenderBranding(body);
    if (cat === "dashboard") return psRenderOrder(body, "dashboard");
    if (cat === "menu") return psRenderOrder(body, "menu");
    if (cat === "lessons") return psRenderLessons(body);
    if (cat === "finance") return psRenderFinance(body);
    if (cat === "certificates") return psRenderCertificates(body);
    if (cat === "parentCard") return psRenderParentCard(body);
    if (cat === "kpi") return psRenderKpi(body);
    if (cat === "data") return psRenderData(body);
    body.innerHTML = `<div class="empty-state">قسم غير معروف</div>`;
  }

  // ── Branding ────────────────────────────────────────────────────────────────
  function psRenderBranding(body) {
    const c = uiCfg().branding;
    const fonts = state.uiMeta?.fonts || [{ id: "Tajawal", label: "طجوال (الافتراضي)" }];
    body.innerHTML = `
      <div class="ps-cat-title">🎨 الهوية والمظهر</div>
      <p class="field-hint">اسم الأكاديمية، الشعار، الألوان وزر الشريط — مع معاينة مباشرة وفحص تباين قبل الحفظ.</p>
      <div class="ps-grid-2">
        <div class="ps-col">
          ${psField("اسم الأكاديمية (الكامل)", `<input type="text" id="ps-brand-name" class="text-input" maxlength="80" value="${esc(c.academyName)}" />`)}
          ${psField("الاسم المختصر", `<input type="text" id="ps-brand-short" class="text-input" maxlength="40" value="${esc(c.shortName || "")}" />`)}
          <div class="ps-field"><span class="ps-field-label">الشعار (PNG / JPEG / WEBP · حتى ١.٥ م.ب)</span>
            <input type="file" id="ps-brand-logo-file" accept="image/png,image/jpeg,image/webp" class="text-input" />
            <input type="hidden" id="ps-brand-logo-asset" value="${esc(c.logoAsset || "")}" />
            <div class="ps-logo-preview"><img id="ps-brand-logo-img" alt="معاينة الشعار" src="${esc(c.logoAsset ? `/api/branding/${c.logoAsset}` : "/logo-clean.png")}" /></div>
          </div>
          <div class="ps-colors">
            ${psField("اللون الأساسي (الأخضر)", `<input type="color" id="ps-brand-primary" class="ps-color" value="${esc(c.primaryColor)}" />`)}
            ${psField("اللون الثانوي (الذهبي)", `<input type="color" id="ps-brand-secondary" class="ps-color" value="${esc(c.secondaryColor)}" />`)}
            ${psField("لون التمييز", `<input type="color" id="ps-brand-accent" class="ps-color" value="${esc(c.accentColor)}" />`)}
          </div>
          ${psField("خط العناوين", `<select id="ps-brand-font" class="select-input">${fonts.map(f => `<option value="${esc(f.id)}" ${f.id === c.headingFont ? "selected" : ""}>${esc(f.label)}</option>`).join("")}</select>`)}
          ${psField("نص ترحيبي (اختياري)", `<textarea id="ps-brand-welcome" class="text-input" maxlength="160" rows="2">${esc(c.welcomeText || "")}</textarea>`, "يظهر أعلى الصفحة الرئيسية إن وُضع.")}
        </div>
        <div class="ps-col">
          <div class="ps-preview" id="ps-brand-preview">
            <div class="ps-preview-head" id="ps-preview-head">
              <img id="ps-preview-logo" src="${esc(c.logoAsset ? `/api/branding/${c.logoAsset}` : "/logo-clean.png")}" alt="" />
              <div>
                <div class="ps-preview-name" id="ps-preview-name">${esc(c.academyName)}</div>
                <div class="ps-preview-role">لوحة الإدارة</div>
              </div>
            </div>
            <button type="button" class="ps-preview-btn" id="ps-preview-btn">زر أساسي (نص أبيض)</button>
            <div class="field-hint" id="ps-contrast-hint"></div>
          </div>
          <div class="ps-actions">
            <button type="button" class="btn btn-primary" id="ps-brand-save">💾 حفظ المظهر</button>
            <button type="button" class="btn btn-outline" id="ps-brand-preview-live">🔍 تحديث المعاينة</button>
          </div>
        </div>
      </div>
    `;
    const $ = id => document.getElementById(id);
    const livePreview = () => {
      const name = $("ps-brand-name").value.trim() || "أكاديمية اقرأ التعليمية";
      const prim = $("ps-brand-primary").value;
      const sec = $("ps-brand-secondary").value;
      const logo = $("ps-brand-logo-asset").value;
      const head = $("ps-preview-head");
      head.style.background = `linear-gradient(135deg, ${psShade(prim, 0.55)} 0%, ${prim} 65%, ${psLighten(prim, 0.12)} 100%)`;
      head.style.borderBottom = `3px solid ${sec}`;
      $("ps-preview-name").textContent = name;
      $("ps-preview-btn").style.background = prim;
      $("ps-preview-btn").style.borderColor = sec;
      $("ps-preview-logo").src = logo ? `/api/branding/${logo}` : "/logo-clean.png";
      const cr = psContrast(prim, "#FFFFFF");
      const h = $("ps-contrast-hint");
      h.textContent = `تباين النص الأبيض على اللون الأساسي: ${AR_DIG(cr)}:١ — ${cr >= 4.5 ? "ممتاز ✅" : cr >= 3 ? "مقبول، يُفضّل أغمق ⚠️" : "غير مقروء ❌"}`;
    };
    ["ps-brand-name", "ps-brand-primary", "ps-brand-secondary", "ps-brand-accent"].forEach(id => $(id).addEventListener("input", livePreview));
    livePreview();
    $("ps-brand-logo-file").addEventListener("change", async (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      try {
        const asset = await psUploadAsset("logo", f);
        $("ps-brand-logo-asset").value = asset;
        livePreview();
        toast("✅ تم رفع الشعار — اضغط «حفظ المظهر» لتثبيته");
      } catch (err) { toast(err.message || "تعذّر رفع الشعار", true); }
    });
    $("ps-brand-save").addEventListener("click", () => {
      psSave("branding", {
        academyName: $("ps-brand-name").value,
        shortName: $("ps-brand-short").value,
        logoAsset: $("ps-brand-logo-asset").value,
        primaryColor: $("ps-brand-primary").value,
        secondaryColor: $("ps-brand-secondary").value,
        accentColor: $("ps-brand-accent").value,
        headingFont: $("ps-brand-font").value,
        welcomeText: $("ps-brand-welcome").value,
      }, { msg: "✅ تم حفظ المظهر وتطبيقه على البوابات" });
    });
  }

  function psShade(hex, r) { return psMix(hex, "#000000", r); }
  function psLighten(hex, r) { return psMix(hex, "#FFFFFF", r); }
  function psMix(hex, target, ratio) {
    const h = String(hex).replace("#", "");
    const a = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16));
    const b = String(target).replace("#", "");
    const t = [0, 2, 4].map(i => parseInt(b.slice(i, i + 2), 16));
    return "#" + a.map((v, i) => Math.max(0, Math.min(255, Math.round(v + (t[i] - v) * ratio))).toString(16).padStart(2, "0")).join("").toUpperCase();
  }

  // ── Dashboard / Menu order + visibility ─────────────────────────────────────
  function psRenderOrder(body, cat) {
    const cfg = uiCfg()[cat];
    const list = cat === "dashboard" ? (state.uiMeta?.widgets || []) : (state.uiMeta?.menuTabs || []);
    const byId = new Map(list.map(x => [x.id, x]));
    const order = (cfg.order || list.map(x => x.id)).filter(id => byId.has(id));
    for (const x of list) if (!order.includes(x.id)) order.push(x.id);
    const hidden = new Set(cfg.hidden || []);
    const title = cat === "dashboard" ? "🧩 الصفحة الرئيسية" : "🧭 القوائم والأقسام";
    const desc = cat === "dashboard"
      ? "رتّب بطاقات اللوحة التفصيلية أو أخفِ غير الضروري منها. الإخفاء يُخفي البطاقة فقط ولا يعطّل الإحصائيات ولا أمن النظام، ولا يمكن إخفاء المؤشرات المالية الحسّاسة."
      : "رتّب تبويبات الإدارة أو أخفِ غير الضروري. هذا «تنظيم عرض» فقط ولا يمنح أي صلاحية، ولا يمكن إخفاء «المحاسبة الشهرية» أو «التنبيهات».";
    body.innerHTML = `
      <div class="ps-cat-title">${title}</div>
      <p class="field-hint">${desc}</p>
      <div class="ps-order-list">
        ${order.map((id, idx) => {
          const it = byId.get(id);
          const isEss = Boolean(it && it.essential);
          const isHidden = hidden.has(id);
          return `<div class="ps-order-row ${isHidden ? "is-hidden" : ""}" data-ps-item="${esc(id)}">
            <span class="ps-order-pos">${AR_DIG(idx + 1)}</span>
            <span class="ps-order-label">${esc(it ? it.label : id)}${isEss ? ` <span class="ps-ess">أساسي</span>` : ""}</span>
            <span class="ps-order-actions">
              <button type="button" class="ps-mini" data-ps-move="up" data-ps-target="${esc(id)}" aria-label="أعلى">▲</button>
              <button type="button" class="ps-mini" data-ps-move="down" data-ps-target="${esc(id)}" aria-label="أسفل">▼</button>
              ${isEss ? "" : `<button type="button" class="ps-mini ${isHidden ? "is-off" : ""}" data-ps-toggle="${esc(id)}">${isHidden ? "إظهار" : "إخفاء"}</button>`}
            </span>
          </div>`;
        }).join("")}
      </div>
      <div class="ps-actions">
        <button type="button" class="btn btn-primary" id="ps-order-save">💾 حفظ الترتيب</button>
      </div>
    `;
    const cur = () => {
      const ids = [...body.querySelectorAll("[data-ps-item]")].map(r => r.dataset.psItem);
      const hid = [...body.querySelectorAll("[data-ps-item]")].filter(r => r.classList.contains("is-hidden")).map(r => r.dataset.psItem);
      return { ids, hid };
    };
    body.querySelectorAll("[data-ps-move]").forEach(b => b.addEventListener("click", () => {
      const row = b.closest("[data-ps-item]");
      const dir = b.dataset.psMove;
      if (dir === "up" && row.previousElementSibling) row.parentNode.insertBefore(row, row.previousElementSibling);
      else if (dir === "down" && row.nextElementSibling) row.parentNode.insertBefore(row.nextElementSibling, row);
      psRenumber(body);
    }));
    body.querySelectorAll("[data-ps-toggle]").forEach(b => b.addEventListener("click", () => {
      const row = b.closest("[data-ps-item]");
      row.classList.toggle("is-hidden");
      b.classList.toggle("is-off");
      b.textContent = row.classList.contains("is-hidden") ? "إظهار" : "إخفاء";
    }));
    document.getElementById("ps-order-save").addEventListener("click", () => {
      const { ids, hid } = cur();
      psSave(cat, { order: ids, hidden: hid }, { msg: "✅ تم حفظ الترتيب والظهور" });
    });
  }
  function psRenumber(body) {
    [...body.querySelectorAll("[data-ps-item]")].forEach((r, i) => { const p = r.querySelector(".ps-order-pos"); if (p) p.textContent = AR_DIG(i + 1); });
  }

  // ── Lessons (read-through to CLIENT_05/06 — no duplication) ─────────────────
  function psRenderLessons(body) {
    const cat = state.uiMeta?.lessons?.catalog || [];
    body.innerHTML = `
      <div class="ps-cat-title">📚 إعدادات الحصص</div>
      <p class="field-hint">أنواع الحصص والمُدد والأجور تُدار من نافذة «أنواع الحصص والأسعار» المخصّصة (لا تكرار للإعدادات). التعديل يسري على الحسابات الجديدة فقط ولا يمسّ الكشوف المكتملة.</p>
      <div class="ps-list">${cat.map(it => `<div class="ps-row"><strong>${esc(it.name)}</strong><span class="field-hint">${it.durationMin ? `${AR_DIG(it.durationMin)} دقيقة` : ""} · ${esc(it.rate)} د${it.active === false ? " · ⛔ معطّل" : ""}</span></div>`).join("") || `<div class="empty-state">لا توجد أنواع</div>`}</div>
      <div class="ps-actions"><button type="button" class="btn btn-primary" id="ps-open-catalog">📚 فتح نافذة أنواع الحصص والأسعار</button></div>
    `;
    document.getElementById("ps-open-catalog").addEventListener("click", () => renderLessonCatalogModal());
  }

  // ── Finance ─────────────────────────────────────────────────────────────────
  function psRenderFinance(body) {
    const c = uiCfg().finance;
    body.innerHTML = `
      <div class="ps-cat-title">💳 المحاسبة والمستحقات</div>
      <p class="field-hint">سياسة المحاسبة والمستحقات. <strong>لا تتغيّر الكشوف المكتملة والمُعتمدة تاريخياً عند تعديل هذه القيم.</strong></p>
      <div class="ps-grid-2">
        <div class="ps-col">
          ${psField("أيام كشف مستحقات المعلمين (أرقام مفصولة بفاصلة)", `<input type="text" id="ps-fin-male" class="text-input" value="${esc((c.payoutWindowDays.male || []).join(", "))}" />`, "مثال: 27, 28, 29")}
          ${psField("أيام كشف مستحقات المعلمات", `<input type="text" id="ps-fin-female" class="text-input" value="${esc((c.payoutWindowDays.female || []).join(", "))}" />`, "مثال: 13, 14, 15")}
          ${psField("أجر الدفع المسبق الخاص (دينار للحصة)", `<input type="text" inputmode="decimal" id="ps-fin-rate" class="text-input" value="${esc(c.specialPrepayRate)}" />`)}
        </div>
        <div class="ps-col">
          <div class="ps-warn">⚠️ تعديل سياسة المحاسبة يؤثر على الكشوف الجديدة فقط. الكشوف المكتملة سابقاً محفوظة ولا تتغيّر.</div>
          <label class="ps-confirm"><input type="checkbox" id="ps-fin-confirm" /> أُقرّ بأنني أرغب بتعديل إعدادات محاسبية (مطلوب للحفظ)</label>
          <div class="ps-actions"><button type="button" class="btn btn-primary" id="ps-fin-save">💾 حفظ إعدادات المحاسبة</button></div>
        </div>
      </div>
    `;
    const parseDays = v => String(v).split(/[،,\s]+/).map(x => parseInt(String(x).replace(/[٠-٩]/g, ch => String("٠١٢٣٤٥٦٧٨٩".indexOf(ch))), 10)).filter(n => Number.isFinite(n));
    document.getElementById("ps-fin-save").addEventListener("click", () => {
      if (!document.getElementById("ps-fin-confirm").checked) { toast("يرجى تأكيد التعديل المحاسبي أولاً", true); return; }
      const rate = parseFloat(String(document.getElementById("ps-fin-rate").value).replace(/[٠-٩]/g, ch => String("٠١٢٣٤٥٦٧٨٩".indexOf(ch))));
      psSave("finance", {
        payoutWindowDays: { male: parseDays(document.getElementById("ps-fin-male").value), female: parseDays(document.getElementById("ps-fin-female").value) },
        specialPrepayRate: rate,
      }, { confirm: true, msg: "✅ تم حفظ إعدادات المحاسبة — تسري على الكشوف الجديدة فقط" });
    });
  }

  // ── Certificates ────────────────────────────────────────────────────────────
  function psRenderCertificates(body) {
    const cfg = uiCfg().certificates;
    const ids = state.uiMeta?.certTemplates || ["female", "male"];
    body.innerHTML = `
      <div class="ps-cat-title">🏅 الشهادات</div>
      <p class="field-hint">قالب الشهادات: اللون، النص الترويسي، سطر التوقيع، والخلفية المعتمدة. التغيير يسري على الشهادات الجديدة فقط؛ الشهادات الصادرة سابقاً تبقى كما هي.</p>
      ${ids.map(id => {
        const t = cfg[id] || {};
        const genderLabel = id === "male" ? "الطلاب" : "الطالبات";
        return `<div class="ps-cert-block" data-ps-cert="${esc(id)}">
          <div class="ps-cert-head">قالب ${genderLabel} (${esc(id)})</div>
          <div class="ps-grid-2">
            <div class="ps-col">
              ${psField("اسم القالب", `<input type="text" class="text-input" data-cert="${esc(id)}" data-certf="labelAr" maxlength="60" value="${esc(t.labelAr || "")}" />`)}
              ${psField("لون القالب", `<input type="color" class="ps-color" data-cert="${esc(id)}" data-certf="accent" value="${esc(t.accent || "#0D4A3A")}" />`)}
              ${psField("نص الترويسة (اختياري)", `<input type="text" class="text-input" data-cert="${esc(id)}" data-certf="headerText" maxlength="120" value="${esc(t.headerText || "")}" />`)}
              ${psField("سطر التوقيع / التصديق (اختياري)", `<input type="text" class="text-input" data-cert="${esc(id)}" data-certf="signatureText" maxlength="80" value="${esc(t.signatureText || "")}" />`)}
              <div class="ps-field"><span class="ps-field-label">خلفية الشهادة المعتمدة (اختياري)</span>
                <input type="file" class="text-input" data-cert="${esc(id)}" data-certfile="1" accept="image/png,image/jpeg,image/webp" />
                <input type="hidden" data-cert="${esc(id)}" data-certf="backgroundAsset" value="${esc(t.backgroundAsset || "")}" />
                <div class="field-hint">PNG / JPEG / WEBP · حتى ١.٥ م.ب.</div>
              </div>
            </div>
            <div class="ps-col">
              <div class="ps-actions">
                <button type="button" class="btn btn-outline btn-sm" data-cert-preview="${esc(id)}">👁️ معاينة الشهادة</button>
              </div>
              <div class="ps-cert-preview-wrap" id="ps-cert-preview-${esc(id)}"></div>
            </div>
          </div>
        </div>`;
      }).join("")}
      <label class="ps-confirm"><input type="checkbox" id="ps-cert-confirm" /> أُقرّ بتعديل قوالب الشهادات (مطلوب للحفظ)</label>
      <div class="ps-actions"><button type="button" class="btn btn-primary" id="ps-cert-save">💾 حفظ قوالب الشهادات</button></div>
    `;
    body.querySelectorAll("[data-certfile]").forEach(inp => inp.addEventListener("change", async (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      const id = e.target.dataset.cert;
      try {
        const asset = await psUploadAsset("cert-background", f);
        body.querySelector(`[data-cert="${id}"][data-certf="backgroundAsset"]`).value = asset;
        toast("✅ تم رفع خلفية الشهادة — اضغط «حفظ» لتثبيتها");
      } catch (err) { toast(err.message || "تعذّر رفع الخلفية", true); }
    }));
    body.querySelectorAll("[data-cert-preview]").forEach(b => b.addEventListener("click", async () => {
      const id = b.dataset.certPreview;
      const wrap = document.getElementById(`ps-cert-preview-${id}`);
      wrap.innerHTML = `<div class="field-hint" style="padding:10px;">⏳ جارٍ توليد معاينة الشهادة…</div>`;
      try {
        // Preview the SAVED template (server renders with the current config).
        const r = await fetch(`/api/admin/settings/cert-preview?template=${encodeURIComponent(id)}&_=${Date.now()}`, { headers: adminAuthHeaders(), cache: "no-store" });
        if (!r.ok) throw new Error("تعذّر توليد المعاينة (قد يكون مُصيِّر الشهادات غير متوفر)");
        const blob = await r.blob();
        const url = URL.createObjectURL(blob);
        wrap.innerHTML = `<img class="ps-cert-preview-img" alt="معاينة الشهادة" src="${url}" />`;
      } catch (err) { wrap.innerHTML = `<div class="empty-state">${esc(err.message || "تعذّر المعاينة")}</div>`; }
    }));
    document.getElementById("ps-cert-save").addEventListener("click", () => {
      if (!document.getElementById("ps-cert-confirm").checked) { toast("يرجى تأكيد تعديل قوالب الشهادات أولاً", true); return; }
      const values = {};
      for (const id of ids) {
        const get = f => (body.querySelector(`[data-cert="${id}"][data-certf="${f}"]`) || {}).value || "";
        values[id] = { labelAr: get("labelAr"), accent: get("accent"), headerText: get("headerText"), signatureText: get("signatureText"), backgroundAsset: get("backgroundAsset") };
      }
      psSave("certificates", values, { confirm: true, msg: "✅ تم حفظ قوالب الشهادات — تسري على الإصدارات الجديدة" });
    });
  }

  // ── Parent card ─────────────────────────────────────────────────────────────
  function psRenderParentCard(body) {
    const c = uiCfg().parentCard;
    const secDefs = [
      ["quran", "قسم القرآن والحفظ"], ["tajweed", "قسم التجويد"], ["activities", "قسم الأنشطة"],
      ["homework", "قسم الواجب"], ["notes", "قسم الملاحظات"], ["prayer", "الدعاء"], 
    ];
    body.innerHTML = `
      <div class="ps-cat-title">👨‍👩‍👧 بطاقة الأهل والإنجازات</div>
      <p class="field-hint">فئات الإنجاز، عبارات التشجيع، الملاحظات الجاهزة والدعاء المعتمد، مع إظهار/إخفاء أقسام البطاقة. البطاقات الصادرة سابقاً تُحفظ كما هي، والإخفاء لا يحذف أي إنجاز مسجّل.</p>
      <div class="ps-grid-2">
        <div class="ps-col">
          ${psField("فئات الإنجاز (سطر لكل فئة)", `<textarea id="ps-pc-ach" class="text-input" rows="6">${esc((c.achievementCategories || []).join("\n"))}</textarea>`, "حتى ٣٠ فئة، كل فئة ≤ ٦٠ حرفاً.")}
          ${psField("عبارات التشجيع المعتمدة", `<textarea id="ps-pc-enc" class="text-input" rows="5">${esc((c.encouragementMessages || []).join("\n"))}</textarea>`)}
        </div>
        <div class="ps-col">
          ${psField("قوالب الملاحظات الجاهزة", `<textarea id="ps-pc-notes" class="text-input" rows="5">${esc((c.noteTemplates || []).join("\n"))}</textarea>`)}
          ${psField("نص الدعاء المعتمد", `<textarea id="ps-pc-prayer" class="text-input" rows="2" maxlength="200">${esc(c.prayerText || "")}</textarea>`)}
          <div class="ps-field"><span class="ps-field-label">أقسام البطاقة الظاهرة</span>
            <div class="ps-checks">
              ${secDefs.map(([k, lbl]) => `<label class="ps-check"><input type="checkbox" data-pc-sec="${k}" ${c.showSections && c.showSections[k] !== false ? "checked" : ""} /> ${esc(lbl)}</label>`).join("")}
            </div>
          </div>
        </div>
      </div>
      <div class="ps-actions"><button type="button" class="btn btn-primary" id="ps-pc-save">💾 حفظ إعدادات البطاقة</button></div>
    `;
    const lines = id => String(document.getElementById(id).value || "").split("\n").map(s => s.trim()).filter(Boolean);
    document.getElementById("ps-pc-save").addEventListener("click", () => {
      const showSections = {};
      document.querySelectorAll("[data-pc-sec]").forEach(cb => { showSections[cb.dataset.pcSec] = cb.checked; });
      psSave("parentCard", {
        achievementCategories: lines("ps-pc-ach"),
        encouragementMessages: lines("ps-pc-enc"),
        noteTemplates: lines("ps-pc-notes"),
        prayerText: document.getElementById("ps-pc-prayer").value,
        showSections,
      }, { msg: "✅ تم حفظ إعدادات بطاقة الأهل" });
    });
  }

  // ── KPI / notifications ─────────────────────────────────────────────────────
  function psRenderKpi(body) {
    const c = uiCfg().kpi;
    const meta = state.uiMeta?.kpiMeta;
    body.innerHTML = `
      <div class="ps-cat-title">⭐ التقييم والتنبيهات</div>
      <p class="field-hint">حدود التنبيهات ومدى ظهورها. أوزان مؤشر الأداء (KPI) تظهر للقراءة فقط لأن النموذج الأصلي لم يُسترد بالكامل وغير مُفعَّل — لا يتم تفعيل أي نموذج تجريبي تلقائياً.</p>
      <div class="ps-grid-2">
        <div class="ps-col">
          ${psField("حد «نشط» (أيام)", `<input type="number" id="ps-kpi-act" class="text-input" min="0" max="30" value="${esc(c.reminderActiveDays)}" />`, "معلم سجّل خلال هذه الأيام يُعدّ نشطاً.")}
          ${psField("حد «غير نشط» (أيام)", `<input type="number" id="ps-kpi-inact" class="text-input" min="1" max="90" value="${esc(c.reminderInactiveDays)}" />`, "يجب أن يكون أكبر من حد «نشط».")}
          <div class="ps-field"><span class="ps-field-label">ظهور التنبيهات</span>
            <label class="ps-check"><input type="radio" name="ps-kpi-vis" value="admin" ${c.notificationVisibility !== "admin_teacher" ? "checked" : ""} /> للإدارة فقط</label>
            <label class="ps-check"><input type="radio" name="ps-kpi-vis" value="admin_teacher" ${c.notificationVisibility === "admin_teacher" ? "checked" : ""} /> للإدارة والمعلمين</label>
          </div>
        </div>
        <div class="ps-col">
          <div class="ps-readonly">
            <div class="ps-field-label">أوزان مؤشر الأداء (KPI) — للقراءة فقط</div>
            <div class="field-hint">الإصدار ${AR_DIG(meta ? meta.weightsVer : (c.weightsVer || 0))} · النموذج الأصلي غير مؤكَّد.</div>
            <div class="ps-weights">${Object.entries(c.weights || {}).map(([k, v]) => `<span class="ps-weight-chip">${esc(k)}: ${esc(String(v))}</span>`).join("")}</div>
          </div>
          <div class="ps-actions"><button type="button" class="btn btn-primary" id="ps-kpi-save">💾 حفظ إعدادات التقييم والتنبيهات</button></div>
        </div>
      </div>
    `;
    document.getElementById("ps-kpi-save").addEventListener("click", () => {
      const vis = (document.querySelector('input[name="ps-kpi-vis"]:checked') || {}).value || "admin";
      psSave("kpi", {
        reminderActiveDays: Number(document.getElementById("ps-kpi-act").value),
        reminderInactiveDays: Number(document.getElementById("ps-kpi-inact").value),
        notificationVisibility: vis,
      }, { msg: "✅ تم حفظ إعدادات التنبيهات" });
    });
  }

  // ── Data management ─────────────────────────────────────────────────────────
  function psRenderData(body) {
    body.innerHTML = `
      <div class="ps-cat-title">🗄️ إدارة البيانات</div>
      <p class="field-hint">تصدير/استيراد ملف الإعدادات الآمن، والاطلاع على سجل التغييرات. لا يتضمّن الملف أي كلمات مرور أو أسرار أو بيانات شخصية للطلاب.</p>
      <div class="ps-grid-2">
        <div class="ps-col">
          <div class="ps-field-label">تصدير الإعدادات</div>
          <div class="field-hint">ملف JSON يحتوي الإعدادات الحالية (النسخة ${AR_DIG((uiCfg().schemaVersion) || 1)}).</div>
          <div class="ps-actions">
            <button type="button" class="btn btn-outline" id="ps-export">⬇️ تنزيل ملف الإعدادات</button>
            <label class="btn btn-outline" style="cursor:pointer;">⬆️ استيراد ملف الإعدادات<input type="file" id="ps-import" accept="application/json,.json" style="display:none;" /></label>
          </div>
        </div>
        <div class="ps-col">
          <div class="ps-field-label">استرجاع</div>
          <div class="field-hint">استرجاع الإعداد الافتراضي لكل الأقسام، أو استرجاع نسخة سابقة.</div>
          <div class="ps-actions">
            <button type="button" class="btn btn-outline" id="ps-restore2">🕘 استرجاع نسخة سابقة</button>
            <button type="button" class="btn btn-outline" id="ps-reset-all" style="border-color:#F59E0B;color:#92400E;">↩️ استرجاع الوضع الافتراضي (كل الأقسام)</button>
          </div>
        </div>
      </div>
      <div class="ps-field-label" style="margin-top:5px;">سجل التغييرات</div>
      <div class="ps-list">${((state.uiMeta?.history) || []).slice().reverse().slice(0, 30).map(h => `<div class="ps-row"><strong>نسخة ${AR_DIG(h.v)}</strong><span class="field-hint">${esc(psCatLabel(h.category))} · ${esc(psActionLabel(h.action))} · ${esc(String(h.at || "").slice(0, 16).replace("T", " "))}</span></div>`).join("") || `<div class="empty-state">لا يوجد سجل بعد.</div>`}</div>
    `;
    document.getElementById("ps-export").addEventListener("click", async () => {
      try {
        const r = await fetch("/api/admin/settings/export", { headers: adminAuthHeaders(), cache: "no-store" });
        if (!r.ok) throw new Error("تعذّر التصدير");
        const blob = await r.blob();
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = `iqra-settings-${new Date().toISOString().slice(0, 10)}.json`;
        document.body.appendChild(a); a.click(); a.remove();
        toast("⬇️ تم تنزيل ملف الإعدادات");
      } catch (err) { toast(err.message || "تعذّر التصدير", true); }
    });
    document.getElementById("ps-import").addEventListener("change", async (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      try {
        const text = await f.text();
        const parsed = JSON.parse(text);
        if (!confirm("استيراد الإعدادات من الملف؟ سيُستبدل الإعداد الحالي.")) return;
        const res = await apiFetch("/api/admin/settings/import", { method: "POST", body: { config: parsed } });
        state.uiConfig = res.config || state.uiConfig;
        if (res.public) applyPlatformBranding(res.public.branding);
        await psRefreshMeta();
        toast("✅ تم استيراد الإعدادات");
        renderPlatformSettingsModal("data");
        if (state.mode === "admin") renderAdminView();
      } catch (err) { toast(err.message || "ملف الإعدادات غير صالح", true); }
    });
    document.getElementById("ps-restore2").addEventListener("click", () => psRestoreVersionDialog());
    document.getElementById("ps-reset-all").addEventListener("click", () => psResetCategory("all"));
  }

  // ── Parent-card configuration hooks (used by the session-card editor) ───────
  // In the admin portal the full config is loaded (uiCfg); in the teacher portal
  // only the public, owner-customised parent-card content is delivered.
  function pcCfg() { return (uiCfg() && uiCfg().parentCard) || state.platformParentCard || {}; }
  function pcShow(key) { const s = pcCfg().showSections || {}; return s[key] !== false; }
  // The ready-made phrase chips only appear once the owner has actually
  // customised the parent card — so the client-approved default appearance of the
  // session card is preserved until a change is saved.
  function pcConfigured() {
    if (state.platformParentCard) return true;
    try {
      const cur = state.uiConfig && state.uiConfig.parentCard;
      const def = state.uiDefaults && state.uiDefaults.parentCard;
      if (!cur || !def) return false;
      return JSON.stringify(cur) !== JSON.stringify(def);
    } catch (_) { return false; }
  }
  function pcQuickChipsHtml() {
    if (!pcConfigured()) return "";
    const c = pcCfg();
    const short = (s, n) => { const t = String(s); return t.length > n ? t.slice(0, n) + "…" : t; };
    const ach = (c.achievementCategories || []).map(x => `<button type="button" class="scard-act-pill" data-pc-quick="${esc(x)}">🏅 ${esc(short(x, 24))}</button>`);
    const enc = (c.encouragementMessages || []).map(x => `<button type="button" class="scard-act-pill" data-pc-quick="${esc(x)}">🌟 ${esc(short(x, 24))}</button>`);
    const notes = (c.noteTemplates || []).map(x => `<button type="button" class="scard-act-pill" data-pc-quick="${esc(x)}">📝 ${esc(short(x, 24))}</button>`);
    if (!ach.length && !enc.length && !notes.length) return "";
    return `
      <div class="scard-quick-wrap">
        <div class="scard-section-subhint">📋 عبارات جاهزة (من إعدادات المنصة) — اضغط لإضافتها إلى الملاحظات</div>
        <div class="scard-act-pills">${[...ach, ...enc, ...notes].join("")}</div>
      </div>`;
  }
  // Insert a configured quick phrase into the free-text notes area.
  document.addEventListener("click", e => {
    const b = e.target && e.target.closest ? e.target.closest("[data-pc-quick]") : null;
    if (!b) return;
    const ta = document.getElementById("scard-notes") || document.getElementById("hf-notes") || document.getElementById("scard-notes-input");
    if (!ta) return;
    const txt = b.dataset.pcQuick || "";
    if (!txt) return;
    ta.value = ta.value ? `${ta.value}\n${txt}` : txt;
    try { ta.focus(); } catch (_) {}
  });


  // ── Asset upload (validated server-side; preview-first) ──────────────────────
  async function psUploadAsset(kind, file) {
    if (!file) throw new Error("لم يتم اختيار ملف");
    if (file.size > 1_500_000) throw new Error("حجم الصورة كبير جداً (الحد ١.٥ ميجابايت)");
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error("صيغة غير مدعومة (PNG/JPEG/WEBP فقط)");
    const dataUrl = await new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result || ""));
      fr.onerror = () => reject(new Error("تعذّر قراءة الملف"));
      fr.readAsDataURL(file);
    });
    const res = await apiFetch("/api/admin/settings/asset", { method: "POST", body: { kind, dataUrl } });
    return res.asset;
  }

  function renderLessonCatalogModal(editEntry = null) {
    const list = (state.adminLessonCatalog && state.adminLessonCatalog.length ? state.adminLessonCatalog : LESSON_CATALOG);
    const e = editEntry || null;
    const rowsHtml = list.map(it => {
      const rate = Number(it.rate);
      const active = it.active !== false;
      return `
        <div class="lc-row ${active ? "" : "lc-inactive"}" data-lc-id="${esc(it.id)}">
          <div class="lc-main">
            <strong>${esc(it.name)}</strong>
            <div class="field-hint">${esc(lessonKindLabel(it.kind))} · ⏱️ ${AR_DIG(it.durationMin)} دقيقة · 💵 ${esc(rate)} د · ${active ? "✅ مُفعّل" : "⛔ معطّل"}</div>
          </div>
          <div class="lc-actions">
            <button type="button" class="btn btn-outline btn-sm" data-lc-edit="${esc(it.id)}">✏️ تعديل</button>
            <button type="button" class="btn btn-outline btn-sm" data-lc-toggle="${esc(it.id)}">${active ? "⛔ إيقاف" : "✅ تفعيل"}</button>
          </div>
        </div>`;
    }).join("");
    openModal(`
      <div class="modal-head">
        <div>
          <h3 class="modal-title">📚 أنواع الحصص والأسعار (كتالوج المحاسبة)</h3>
          <div class="field-hint">أجر المعلمة لكل حصة يُحدَّد بنوع الحصة <strong>ومُدّتها</strong> معاً — لا تُحدِّد المُدّة وحدها السعر. التعديل يسري على الحسابات الجديدة فقط ولا يمسّ الكشوف المكتملة.</div>
        </div>
        <button type="button" class="icon-close" data-close-modal aria-label="إغلاق">✕</button>
      </div>
      <div class="modal-body" style="display:flex;flex-direction:column;gap:12px;">
        <div class="lc-list">${rowsHtml || `<div class="empty-state">لا توجد أنواع حصص</div>`}</div>
        <form id="lc-upsert-form" style="background:#FFFBEB;border:1px solid #FDE68A;border-radius:12px;padding:11px;display:flex;flex-direction:column;gap:9px;">
          <strong style="color:#92400E;font-size:13px;">${e ? "✏️ تعديل نوع حصة" : "➕ إضافة نوع حصة / مُدّة جديدة"}</strong>
          <input type="hidden" name="id" value="${esc(e?.id || "")}" />
          <div class="form-grid-2">
            <div>
              <label class="field-hint">اسم نوع الحصة (بالعربية)</label>
              <input type="text" name="name" required class="text-input" value="${esc(e?.name || "")}" placeholder="مثال: قرآن ٦٠ دقيقة" />
            </div>
            <div>
              <label class="field-hint">نوع المادة</label>
              <select name="kind" class="select-input">
                ${["quran", "arabic", "islamic", "custom"].map(k => `<option value="${k}" ${(e?.kind || "quran") === k ? "selected" : ""}>${esc(lessonKindLabel(k))}</option>`).join("")}
              </select>
            </div>
          </div>
          <div class="form-grid-2">
            <div>
              <label class="field-hint">المُدّة (دقيقة)</label>
              <input type="number" name="durationMin" min="1" max="600" required class="text-input" value="${e ? Number(e.durationMin) : ""}" placeholder="مثال: 30" />
            </div>
            <div>
              <label class="field-hint">أجر المعلمة / الحصة (دينار)</label>
              <input type="text" inputmode="decimal" name="rate" required class="text-input" value="${e ? Number(e.rate) : ""}" placeholder="مثال: 1.5" />
            </div>
          </div>
          <div class="modal-foot" style="justify-content:space-between;">
            <button type="submit" class="btn btn-primary">💾 حفظ النوع</button>
            ${e ? `<button type="button" id="lc-cancel-edit" class="btn btn-outline">إلغاء التعديل</button>` : ""}
          </div>
        </form>
      </div>
    `);
    const form = document.getElementById("lc-upsert-form");
    const saveCatalogue = async (payload, msg) => {
      try {
        const res = await apiFetch("/api/admin/lesson-catalog/upsert", { method: "POST", body: payload });
        state.adminLessonCatalog = res.catalog || [];

        applyLessonCatalog(res.catalog);
        toast(msg);
        renderLessonCatalogModal();
      } catch (err) {
        toast(err.message || "تعذّر حفظ نوع الحصة", true);
      }
    };
    form?.addEventListener("submit", (ev) => {
      ev.preventDefault();
      const fd = new FormData(form);
      saveCatalogue({
        id: String(fd.get("id") || ""), name: String(fd.get("name") || ""), kind: String(fd.get("kind") || "custom"),
        durationMin: Number(fd.get("durationMin")), rate: Number(String(fd.get("rate") || "").replace(/[٠-٩]/g, ch => String("٠١٢٣٤٥٦٧٨٩".indexOf(ch)))),
      }, "✅ تم حفظ نوع الحصة — أصبح متاحاً للتسجيل فوراً");
    });
    document.getElementById("lc-cancel-edit")?.addEventListener("click", () => renderLessonCatalogModal());
    document.querySelectorAll("[data-lc-edit]").forEach(btn => btn.addEventListener("click", () => {
      const entry = list.find(x => x.id === btn.dataset.lcEdit);
      if (entry) renderLessonCatalogModal(entry);
    }));
    document.querySelectorAll("[data-lc-toggle]").forEach(btn => btn.addEventListener("click", () => {
      const entry = list.find(x => x.id === btn.dataset.lcToggle);
      if (!entry) return;
      saveCatalogue({ ...entry, active: entry.active === false }, entry.active === false ? "✅ تم تفعيل نوع الحصة" : "⛔ تم إيقاف نوع الحصة (الكشوف التاريخية محفوظة)");
    }));
  }

  async function refreshAdminData(silent = false, live = false) {
    const [res, hRes, alRes, dRes, cfgRes] = await Promise.all([
      apiFetch("/api/admin/overview"),
      apiFetch("/api/admin/hifz-board").catch(err => { if (live) throw err; return { items: [] }; }),
      apiFetch("/api/admin/alerts").catch(err => { if (live) throw err; return { items: [] }; }),
      apiFetch("/api/admin/dashboard-stats").catch(err => { if (live) throw err; return null; }),
      apiFetch("/api/admin/settings").catch(() => null),
    ]);
    // A user can open an editor or start typing while these requests are in flight.
    if (live && adminLiveEditorActive()) throw new Error("Live refresh deferred while editing");
    applyAdminUiConfig(cfgRes);
    state.adminHifzItems = Array.isArray(hRes?.items) ? hRes.items : [];
    state.adminHifzUpdates = Array.isArray(hRes?.updates) ? hRes.updates : [];
    state.adminAlerts = filterResolvedAlerts(Array.isArray(alRes?.items) ? alRes.items : []);
    if (dRes) {
      state.adminDashStats = dRes;
      const ctl = state.adminLive; if (!live && ctl && dRes.version) ctl.lastVersion = dRes.version;
    }
    state.today = res.today;
    state.todayLabel = res.todayLabel;
    state.weekStart = res.weekStart;
    state.adminSummary = res.summary;
    state.adminPayoutWindows = res.payoutWindows || null;
    applyExceptionConfig(res.exceptions);
    applyLessonCatalog(res.lessonCatalog);
    state.adminLessonCatalog = Array.isArray(res.lessonCatalog) ? res.lessonCatalog : null;
    state.adminTeachers = mergeFreshOverrides(res.teachers || []);
    state.adminTransfers = res.transfers || [];
    renderAdminView(live);
    loadAllStudentsIndexSilent();
    if (!live && state.activeModalTeacherId) {
      const updated = state.adminTeachers.find(t => t.id === state.activeModalTeacherId);
      if (updated) renderAdminTeacherModal(updated);
      else closeModal();
    }
    if (!silent) toast("✅ تم تحديث البيانات بنجاح");
  }

  function normAr(s) {
    return String(s || "")
      .toLowerCase()
      .replace(/[أإآ]/g, "ا")
      .replace(/ة/g, "ه")
      .replace(/ى/g, "ي")
      .replace(/[\u064B-\u065F]/g, "")
      .trim();
  }

  function renderTransfersSectionHtml() {
    const list = state.adminTransfers || [];
    if (!list.length) {
      return `<div class="empty-state">لا توجد تنقلات طلاب مسجّلة حتى الآن.<br /><span class="field-hint">يمكنك نقل أي طالب من داخل «عرض / تعديل الكشف» عبر زر 🔄 نقل.</span></div>`;
    }
    return `
      <section style="display:flex;flex-direction:column;gap:11px;" aria-label="سجل تنقلات الطلاب">
        ${list.map(tr => `
          <article class="transfer-card">
            <div class="hit-top">
              <div>
                <div class="hit-student">🎓 ${esc(tr.studentName)}</div>
                <div class="field-hint">⏱️ ${esc(tr.date)}${tr.time ? ` · ${esc(tr.time)}` : ""} • ${esc(tr.schedule || "")}</div>
              </div>
              <span class="pill-tag gold">مستحق للمعلم السابق: ${Number(tr.owedUnpaidToOld) || 0} حصة</span>
            </div>
            <div class="transfer-route">
              <span class="pill-tag">من: ${esc(tr.fromTeacherName)}</span>
              <span class="transfer-arrow">←</span>
              <span class="pill-tag green">إلى: ${esc(tr.toTeacherName)}</span>
            </div>
            ${tr.financialNote ? `<div class="tc-note-preview">💳 رصيد / ملاحظة مالية: ${esc(tr.financialNote)}</div>` : ""}
            <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;justify-content:space-between;">
              <span class="field-hint">${tr.keepOldRecord ? "✅ محفوظ كـ (متوقف نهائياً) عند المعلم السابق حتى التسوية" : "تمت إزالته من كشف المعلم السابق"}</span>
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                <button type="button" class="btn btn-outline btn-sm" data-admin-action="open-teacher" data-id="${esc(tr.fromTeacherId)}">كشف السابق</button>
                <button type="button" class="btn btn-outline btn-sm" data-admin-action="open-teacher" data-id="${esc(tr.toTeacherId)}">كشف الجديد</button>
              </div>
            </div>
          </article>
        `).join("")}
      </section>
    `;
  }

  // ── CLIENT_02: live, drill-downable dashboard statistics ─────────────────
  // Every figure below comes straight from the authoritative records via
  // /api/admin/dashboard-stats (never a stale denormalised counter), and every
  // number is a button that opens the underlying teachers/students/sessions.
  function dashNum(n) { return Number(n || 0).toLocaleString("en-US"); }

  function dashMiniChip(gender) {
    return gender === "female" ? `<span class="mini-chip" style="background:#FDE7F1;color:#9D174D;">👩‍🏫 معلمة</span>`
      : `<span class="mini-chip" style="background:#E0F2FE;color:#075985;">👨‍🏫 معلم</span>`;
  }

  function renderDashPanel() {
    const el = document.getElementById("admin-dash-live");
    if (!el) return;
    const d = state.adminDashStats;
    if (!d) { el.innerHTML = `<div class="field-hint" style="padding:10px;">⏳ جارٍ تحميل الإحصائيات التفصيلية…</div>`; return; }
    const s = d.sessions || {}, tt = d.teachers || {}, o = d.outstanding || {};
    const rec = (tt.recordingToday || { count: 0, list: [] });
    const occ = (tt.occurringToday || { count: 0, list: [] });
    const topM = tt.topMaleMonth, topF = tt.topFemaleMonth;
    const a = d.alerts || {};
    const cell = (metric, label, num, sub) => `
      <button type="button" class="dash-cell" data-dash-metric="${esc(metric)}" data-dash-label="${esc(label)}">
        <span class="dash-cell-label">${esc(label)}</span>
        <span class="dash-cell-num">${esc(num)}</span>
        <span class="dash-cell-sub">${sub}</span>
      </button>`;
    // CLIENT_07 — widget definitions keyed by the STABLE server widget ids. The
    // owner may reorder / hide non-essential widgets; hidden tiles disappear but
    // the statistics behind them stay live and the trusted figures stay identical.
    const cellDefs = {
      "sessions-recorded-today": ["sessions-recorded-today", "حصص مُسجّلة اليوم (وقت التسجيل)", dashNum(s.today?.recorded), `<span class="field-hint">سُجّلت اليوم · ${esc(d.todayLabel || d.today || "")}</span>`],
      "sessions-today": ["sessions-today", "حصص اليوم (تاريخ وقوع الحصة)", dashNum(s.today?.occurrence), `<span class="field-hint">وقعت فعلياً اليوم</span>`],
      "teachers-recording-today": ["teachers-recording-today", "معلمون سجّلوا اليوم", dashNum(rec.count), `<span class="field-hint">سجّلوا ولو حصة واحدة</span>`],
      "teachers-occurring-today": ["teachers-occurring-today", "معلمون عندهم حصص اليوم", dashNum(occ.count), `<span class="field-hint">بغض النظر عن وقت التسجيل</span>`],
      "sessions-week": ["sessions-week", "حصص الأسبوع", dashNum(s.week?.occurrence), `<span class="field-hint">ذكور ${dashNum(s.week?.byGender?.male)} · إناث ${dashNum(s.week?.byGender?.female)}</span>`],
      "sessions-month": ["sessions-month", "حصص الشهر (" + esc(d.monthLabel || "") + ")", dashNum(s.month?.occurrence), `<span class="field-hint">ذكور ${dashNum(s.month?.byGender?.male)} · إناث ${dashNum(s.month?.byGender?.female)}</span>`],
      "ranking-top-male": ["rankings-month", "أعلى معلم هذا الشهر", topM ? dashNum(topM.sessions) : "—", topM ? `${dashMiniChip("male")} ${esc(topM.name)}` : `<span class="field-hint">لا بيانات</span>`],
      "ranking-top-female": ["rankings-month", "أعلى معلمة هذا الشهر", topF ? dashNum(topF.sessions) : "—", topF ? `${dashMiniChip("female")} ${esc(topF.name)}` : `<span class="field-hint">لا بيانات</span>`],
      "outstanding-month": ["outstanding-month", "غير محاسَب هذا الشهر", dashNum(o.currentMonth), `<span class="field-hint">ذكور ${dashNum(o.byGender?.male)} · إناث ${dashNum(o.byGender?.female)}</span>`],
      "outstanding-total": ["outstanding", "إجمالي غير المحاسَب", dashNum(o.total), `<span class="field-hint">المُرحَّل سابقاً: ${dashNum(o.historical)}</span>`],
    };
    const dc = (uiCfg() && uiCfg().dashboard) || {};
    const dHidden = new Set(dc.hidden || []);
    const dOrder = (dc.order && dc.order.length ? dc.order : Object.keys(cellDefs)).filter(id => cellDefs[id]);
    for (const id of Object.keys(cellDefs)) if (!dOrder.includes(id)) dOrder.push(id);
    const essentialWidgets = new Set(((state.uiMeta && state.uiMeta.widgets) || []).filter(w => w.essential).map(w => w.id));
    const dashCells = dOrder.filter(id => !dHidden.has(id) || essentialWidgets.has(id))
      .map(id => cell(cellDefs[id][0], cellDefs[id][1], cellDefs[id][2], cellDefs[id][3])).join("");
    el.innerHTML = `
      <div class="section-bar">
        <h2 class="section-title"><span>📈 لوحة الإحصائيات التفصيلية (حيّة)</span><span class="count-badge">🟢 تحديث فوري</span></h2>
        <span class="field-hint">كل رقم قابل للنقر لعرض التفاصيل الكاملة من السجلات الفعلية.</span>
      </div>
      <div class="dash-grid">
        ${dashCells}
      </div>
      <div class="dash-note field-hint">
        🔎 تعريف «غير محاسَب هذا الشهر»: اتباع ترتيب زمني (FIFO) — تُحسَب أولى حصص الطالب المُسجّلة ضمن المحاسبة، ويُوزَّع الباقي على الشهر الحالي/المرحّل. العدد الخام من سجل الطلاب يُعرض دائماً للمطابقة (<strong>${dashNum(o.total)}</strong>).
        ${a.subAlerts ? ` · ⚠️ ${dashNum(a.subAlerts)} تنبيه اشتراك` : ""}${a.stoppedStudents ? ` · ⏸️ ${dashNum(a.stoppedStudents)} طالب موقوف` : ""}
      </div>
    `;
    el.querySelectorAll("[data-dash-metric]").forEach(btn => {
      btn.addEventListener("click", () => openDashDrilldown(btn.dataset.dashMetric, btn.dataset.dashLabel));
    });
  }

  async function openDashDrilldown(metric, label) {
    openModal(`
      <div class="modal-head" style="background:linear-gradient(135deg,#0A3A2C 0%,#146951 100%);border-bottom:3px solid #D4AF37;">
        <div>
          <h3 class="modal-title" style="color:#fff;">📊 ${esc(label || "تفاصيل الإحصائية")}</h3>
          <div class="field-hint" style="color:#D7EFE6;">بيانات مباشرة من السجلات الفعلية — قابلة للمطابقة مع ملفات المعلمين والطلاب.</div>
        </div>
        <button type="button" class="icon-close" data-close-modal aria-label="إغلاق">✕</button>
      </div>
      <div class="modal-body" style="padding:14px;display:flex;flex-direction:column;gap:9px;max-height:64vh;overflow-y:auto;" id="dash-drill-body">
        <div class="field-hint" style="text-align:center;padding:22px 10px;">⏳ جارٍ تحميل التفاصيل…</div>
      </div>
      <div class="modal-foot"><button type="button" class="btn btn-outline btn-sm" data-close-modal>إغلاق</button></div>
    `);
    const box = document.getElementById("dash-drill-body");
    try {
      const res = await apiFetch(`/api/admin/dashboard-detail?metric=${encodeURIComponent(metric)}`);
      const rows = Array.isArray(res.rows) ? res.rows : [];
      if (!rows.length) { box.innerHTML = `<div class="empty-state" style="padding:20px;">لا توجد تفاصيل مطابقة.</div>`; return; }
      const isSession = /^sessions-/.test(metric);
      const isTeacher = /teachers-|rankings-/.test(metric);
      const isOutstanding = /outstanding/.test(metric);
      if (isSession) {
        box.innerHTML = `<div style="font-size:12px;font-weight:800;color:#0D4A3A;">✅ ${dashNum(rows.length)} سجل حصة:</div>` +
          rows.slice(0, 400).map(r => `
            <div class="dash-drill-row">
              <div><strong>${esc(r.studentName)}</strong> <span class="field-hint">${dashMiniChip(r.gender)} ${esc(r.teacherName)}</span></div>
              <div class="field-hint">حصة: ${esc(r.date)} · سُجّلت: ${esc((r.recordedAt || "").slice(0, 16).replace("T", " "))}</div>
            </div>`).join("");
      } else if (isTeacher) {
        box.innerHTML = `<div style="font-size:12px;font-weight:800;color:#0D4A3A;">✅ ${dashNum(rows.length)} معلم/معلمة:</div>` +
          rows.map(r => `
            <div class="dash-drill-row">
              <div><strong>${esc(r.name)}</strong> ${dashMiniChip(r.gender)}</div>
              <div class="field-hint">الحصص: <strong>${dashNum(r.sessions)}</strong></div>
            </div>`).join("");
      } else if (isOutstanding) {
        box.innerHTML = `<div style="font-size:12px;font-weight:800;color:#0D4A3A;">✅ ${dashNum(rows.length)} طالب عليهم غير محاسَب:</div>` +
          rows.map(r => `
            <div class="dash-drill-row">
              <div><strong>${esc(r.studentName)}</strong> <span class="field-hint">${dashMiniChip(r.gender)} ${esc(r.teacherName)}</span></div>
              <div class="field-hint">غير محاسَب: <strong>${dashNum(r.unpaid)}</strong> · محاسَب: ${dashNum(r.paid)}</div>
            </div>`).join("");
      } else {
        box.innerHTML = `<pre style="font-size:12px;white-space:pre-wrap;">${esc(JSON.stringify(rows.slice(0, 200), null, 1))}</pre>`;
      }
    } catch (e) {
      box.innerHTML = `<div class="empty-state" style="padding:20px;">${esc(e.message || "تعذّر التحميل")}</div>`;
    }
  }

  // ── CLIENT_02: live dashboard updates over SSE ────────────────────────────
  // The admin tab keeps a long-lived /api/admin/events stream open; whenever the
  // server detects that any session/settlement/roster record changed it pings us
  // and we refresh the statistics WITHOUT a full page reload or a manual refresh.
  // A lightweight version poll is the fallback if SSE cannot connect.
  // CLIENT_04 — when the teacher registers a session (or anything the live
  // fingerprint watches changes), silently refresh the statement modal that is
  // currently open so the totals, unaccounted counter and «آخر حصة» date are
  // live — no manual refresh. Skipped while a nested editor is open or while the
  // admin is typing, and the scroll position + tab + filter are preserved.
  async function refreshOpenStatementLive() {
    const tid = state.fsOpenTeacherId;
    if (!tid) return null;
    if (!document.getElementById("fs-post-table-slot")) return null;
    const ae = document.activeElement;
    if (ae && /^(INPUT|SELECT|TEXTAREA)$/.test(ae.tagName) && ae.closest && ae.closest("#modal-root")) return null;
    const body = document.querySelector(".fs-modal-body");
    const scroll = body ? body.scrollTop : 0;
    const tab = state.fsOpenTab || "post";
    try {
      const res = await apiFetch(`/api/admin/teacher?id=${encodeURIComponent(tid)}`);
      if (!res || !res.teacher) return null;
      if (state.fsOpenTeacherId !== tid) return null; // closed or switched meanwhile
      const idx = state.adminTeachers.findIndex(x => x.id === tid);
      if (idx !== -1) state.adminTeachers[idx] = res.teacher;
      openFullSheetModal(res.teacher, tab);
      const body2 = document.querySelector(".fs-modal-body");
      if (body2) body2.scrollTop = scroll;
      return res.teacher;
    } catch { return null; }
  }

  function startAdminLiveUpdates() {
    if (state.adminLive && state.adminLive.started) return;
    const ctl = { started: true, es: null, ctrl: null, pollTimer: null, lastVersion: null, refreshing: false };
    state.adminLive = ctl;
    const onVersion = async (version) => {
      if (state.adminLive !== ctl || !version) return;
      if (ctl.refreshing) { ctl.pending = version; return; }
      if (version === ctl.lastVersion) return;
      ctl.lastVersion = version;
      ctl.refreshing = true;
      try {
        // Avoid replacing an active editor. The version poll retries when focus leaves it.
        if (adminLiveEditorActive()) {
          ctl.lastVersion = null;
          return;
        }
        await refreshAdminData(true, true);
        await refreshOpenStatementLive();
      } catch {
        ctl.lastVersion = null;
      } finally {
        setTimeout(() => {
          ctl.refreshing = false;
          const pending = ctl.pending;
          ctl.pending = null;
          if (pending) onVersion(pending);
        }, 400);
      }
    };
    const connectSSE = () => {
      if (!ADMIN_TOKEN || state.adminLive !== ctl) return;
      try {
        ctl.ctrl = new AbortController();
        fetch(`/api/admin/events`, {
          headers: { "X-Admin-Token": ADMIN_TOKEN, "X-Admin-Session": localStorage.getItem("iqra_admin_session") || "" },
          signal: ctl.ctrl.signal, cache: "no-store",
        }).then(res => {
          if (!res.ok || !res.body) throw new Error("no-stream");
          const reader = res.body.getReader();
          const dec = new TextDecoder();
          let buf = "";
          const pump = () => reader.read().then(({ done, value }) => {
            if (done) throw new Error("closed");
            buf += dec.decode(value, { stream: true });
            const parts = buf.split("\n\n");
            buf = parts.pop();
            for (const part of parts) {
              const dataLine = part.split("\n").find(l => l.startsWith("data:"));
              if (!dataLine) continue;
              try { const j = JSON.parse(dataLine.slice(5).trim()); onVersion(j.version); } catch {}
            }
            return pump();
          });
          return pump();
        }).catch(() => { if (state.adminLive === ctl) ctl.reconnect = setTimeout(connectSSE, 4000); });
      } catch { if (state.adminLive === ctl) ctl.reconnect = setTimeout(connectSSE, 4000); }
    };
    connectSSE();
    // Fallback poll (also covers browsers that buffer the stream).
    ctl.pollTimer = setInterval(async () => {
      try {
        const r = await apiFetch("/api/admin/live-version");
        onVersion(r?.version);
      } catch {}
    }, 8000);
  }

  function adminLiveEditorActive() {
    return Boolean(document.activeElement?.matches("input, textarea, select") ||
      (document.querySelector("#modal-root.open") && !state.fsOpenTeacherId));
  }

  function stopAdminLiveUpdates() {
    const ctl = state.adminLive;
    if (!ctl) return;
    try { ctl.ctrl?.abort(); } catch {}
    if (ctl.pollTimer) clearInterval(ctl.pollTimer);
    clearTimeout(ctl.reconnect);
    state.adminLive = null;
  }

  async function refreshAdminDashStats() {
    try {
      const res = await apiFetch("/api/admin/dashboard-stats");
      state.adminDashStats = res;
      if (res && res.version) { const ctl = state.adminLive; if (ctl) ctl.lastVersion = res.version; }
      renderDashPanel();
      return true;
    } catch { /* keep the last good figures on a transient error */ }
  }

  function renderAdminView(preserveTools = false) {
    const toolsOpen = preserveTools && document.getElementById("btn-admin-tools-toggle")?.getAttribute("aria-expanded") === "true";
    try { localStorage.setItem("iqra_admin_nav_v113", JSON.stringify({ tab: state.adminTab, bkt: state.adminPayBucket, at: Date.now() })); } catch {}
    state.mode = "admin";
    document.title = "لوحة إدارة الدوام والحصص — أكاديمية اقرأ التعليمية";
    const sum = state.adminSummary || {
      todaySessions: 0, activeTeachersToday: 0, weekSessions: 0,
      totalUnpaid: 0, totalTeachers: 0, maleTeachers: 0, femaleTeachers: 0,
    };

    const q = normAr(state.adminSearch);

    // Search student hits across ALL teachers (male & female)
    const studentHits = [];
    if (q.length >= 1) {
      for (const t of state.adminTeachers) {
        for (const s of (t.students || [])) {
          if (normAr(s.name).includes(q)) {
            studentHits.push({ teacher: t, student: s });
          }
        }
      }
    }

    // Filter teachers list
    const filteredTeachers = state.adminTeachers.filter(t => {
      if (!q && t.gender !== state.adminTab) return false;
      
      if (!q && state.adminPayBucket && state.adminPayBucket !== "all" && getTeacherPayBucket(t) !== state.adminPayBucket) return false;
      if (!q) return true;
      if (normAr(t.name).includes(q) || normAr(t.cliq).includes(q)) return true;
      return (t.students || []).some(s => normAr(s.name).includes(q));
    });

    const studentHitsHtml = studentHits.length ? `
      <section class="student-search-box" aria-label="نتائج البحث في الطلاب">
        <div class="section-bar">
          <h2 class="section-title">
            <span>🎓 نتائج البحث في الطلاب</span>
            <span class="count-badge">${studentHits.length}</span>
          </h2>
        </div>
        ${studentHits.map(({ teacher, student }) => {
          const recentDates = [...(student.log || [])].reverse().slice(0, 6);
          return `
            <div class="student-search-hit">
              <div class="hit-top">
                <div>
                  <div class="hit-student">${esc(student.name)}</div>
                  <div class="hit-teacher">${teacher.gender === "female" ? "المعلمة" : "المعلم"}: ${esc(teacher.name)} • ${esc(student.schedule)}</div>
                </div>
                <button type="button" class="btn btn-outline btn-sm" data-admin-action="open-teacher" data-id="${esc(teacher.id)}">فتح الكشف</button>
              </div>
              <div class="hit-stats">
                <span class="pill-tag ${subBadgeClass(student.subscriptionStatus)}">${esc(student.subscriptionStatus || "نشط")}</span>
                <span class="pill-tag">الكلي: ${student.total}</span>
                <span class="pill-tag">المحاسب: ${student.paid}</span>
                <span class="pill-tag gold">غير المحاسب: ${student.unpaid}</span>
                <span class="pill-tag ${student.todayCount > 0 ? "green" : "muted"}">${student.todayCount > 0 ? `✅ اليوم: ${student.todayCount}` : "اليوم: ٠"}</span>
                <span class="pill-tag">هذا الأسبوع: ${student.weekCount}</span>
              </div>
              ${recentDates.length ? `
                <div class="history-dates">
                  ${recentDates.map(d => `<span class="date-tag ${d === state.today ? "is-today" : ""}">${esc(d)}</span>`).join("")}
                </div>
              ` : ""}
              ${student.note ? `<div class="field-hint">ملاحظة: ${esc(student.note)}</div>` : ""}
            </div>
          `;
        }).join("")}
      </section>
    ` : "";

    const visibleTeachers = filteredTeachers.slice(0, state.adminPageLimit || 30);
    const remainingCount = Math.max(0, filteredTeachers.length - visibleTeachers.length);
    const teacherCardsHtml = visibleTeachers.map(t => {
      const isActive = t.todaySessions > 0;
      return `
        <article class="teacher-admin-card ${isDirectorTeacher(t) ? "director-admin-card " : (isSpecialPrepayTeacher(t) ? "special-prepay-admin-card " : "")}${isActive ? "active-today" : ""} ${isExcludedFromPayroll(t) ? "" : (getTeacherPayBucket(t) === "paid" ? "tc-paid-month" : (getTeacherPayBucket(t) === "ready" ? "tc-ready-month" : ""))}">
          <div class="tc-head">
            <div>
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <h3 class="tc-name" style="margin:0;">${esc(t.name)}</h3>
                ${renderKpiPillHtml(t.kpi, { clickable: true, teacherId: t.id })}
                ${t.pin
                  ? `<span class="admin-pin-chip" title="الرمز السري (ظاهر للإدارة فقط)">🔑 <b dir="ltr">${esc(t.pin)}</b></span>`
                  : `<span class="admin-pin-chip unset" title="لم يُنشئ رمزاً سرياً بعد">🔓 بدون رمز</span>`
                }
              </div>
              ${isDirectorTeacher(t) ? `<div class="tc-cliq" style="color:#92400E;font-weight:800;">👑 جدول المدير الخاص · نظام الدفع المسبق</div>` : isSpecialPrepayTeacher(t) ? `<div class="special-prepay-card-badge">🌟 وضع خاص — أم المديرة · ٢ د.أ/حصة · بدون نسبة · دفع مسبق (معزولة عن المحاسبة العادية)</div><div class="tc-cliq">💳 ${esc(t.cliq || "لم يُضف رقم كليك/محفظة بعد")}</div>` : `<div class="tc-cliq">💳 ${esc(t.cliq || "لم يُضف رقم كليك/محفظة بعد")}</div>`}
              ${(() => {
                const v = relArTime(t.lastVisitedAt, t.lastVisitedAtAmman, "لم يدخل بعد");
                const u = relArTime(t.lastUpdatedAt, t.lastUpdatedAtAmman, "لم يحدّث بعد");
                const uCls = u.stale ? "red" : (t.lastUpdatedAt ? "green" : "muted");
                return `<div class="tc-activity" style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px;">
                  ${(!isExcludedFromPayroll(t) && t.payoutReady) ? `<span class="payout-admin-badge">💰 جاهز للمحاسبة${t.payoutReadyAtAmman ? ` (${esc(t.payoutReadyAtAmman)})` : ""}</span>` : ""}
                  ${(!isExcludedFromPayroll(t) && t.lastPaidMonth && state.today && t.lastPaidMonth === state.today.slice(0, 7)) ? `<span class="paid-month-badge">✅ تمت محاسبته هذا الشهر (${t.lastPaidSessions || 0} حصة · ${esc(t.lastPaidDate || "")})</span>` : ""}
                  ${(isSpecialPrepayTeacher(t) && (t.settlementCount || 0) > 0) ? `<span class="pill-tag gold" style="font-size:11.5px;">🌟 حوالات مسبقة: ${t.settlementCount}</span>` : ""}
                  <span class="pill-tag ${t.lastVisitedAt ? "" : "muted"}" style="font-size:11.5px;">👁️ آخر دخول: ${esc(v.text)}</span>
                  <span class="pill-tag ${uCls}" style="font-size:11.5px;">📝 آخر تحديث: ${esc(u.text)}</span>
                </div>`;
              })()}
            </div>
            <span class="pill-tag ${isActive ? "green" : "muted"}">
              ${isActive ? `✅ ${t.todaySessions} اليوم` : "لم يسجّل اليوم"}
            </span>
          </div>

          <div class="tc-metrics">
            <div class="tc-metric">
              <span class="k">الطلاب</span>
              <span class="v">${t.studentCount}</span>
            </div>
            <button type="button" class="tc-metric tc-metric-btn ${isActive ? "green" : ""}" data-admin-action="today-students" data-id="${esc(t.id)}" title="عرض أسماء طلاب حصص اليوم">
              <span class="k">اليوم ◂</span>
              <span class="v">${t.todaySessions}</span>
            </button>
            <button type="button" class="tc-metric tc-metric-btn ${t.weekSessions > 0 ? "week-active" : ""}" data-admin-action="week-students" data-id="${esc(t.id)}" title="عرض أسماء طلاب حصص الأسبوع">
              <span class="k">الأسبوع ◂</span>
              <span class="v">${t.weekSessions}</span>
            </button>
            <div class="tc-metric ${(isDirectorTeacher(t) || isSpecialPrepayTeacher(t)) && t.totalUnpaid < 0 ? "prepaid" : "gold"}">
              <span class="k">${(isDirectorTeacher(t) || isSpecialPrepayTeacher(t)) && t.totalUnpaid < 0 ? (isSpecialPrepayTeacher(t) ? "💚 رصيد مسبق" : "💚 دفع مسبق") : "غير محاسب"}</span>
              <span class="v">${(isSpecialPrepayTeacher(t) && t.totalUnpaid < 0) ? `${Math.abs(t.totalUnpaid)} حصة` : fmtSignedHtml(t.totalUnpaid)}</span>
            </div>
          </div>

          ${(() => {
            const dueCnt = (t.students || []).filter(s => s.subscriptionStatus === "خلص اشتراكه وعليه دفع").length;
            const soonCnt = (t.students || []).filter(s => s.subscriptionStatus === "قارب ينتهي").length;
            const badges = [];
            if (dueCnt > 0) badges.push(`<span class="pill-tag red">⚠️ ${dueCnt} عليه دفع</span>`);
            if (soonCnt > 0) badges.push(`<span class="pill-tag amber">⏳ ${soonCnt} قارب ينتهي</span>`);
            return badges.length ? `<div style="display:flex;gap:6px;flex-wrap:wrap;">${badges.join("")}</div>` : "";
          })()}
          ${t.generalNote ? `<div class="tc-note-preview">📝 ${esc(t.generalNote)}</div>` : ""}

          <div class="field-hint">
            ${t.lastSavedAtAmman ? `آخر تحديث: ${esc(t.lastSavedAtAmman)}` : "جاهز للإرسال للمعلم"}
          </div>

          <div class="tc-actions">
            ${isDirectorTeacher(t) ? `
              <button type="button" class="btn btn-primary btn-sm" data-admin-action="full-sheet" data-id="${esc(t.id)}" style="background:linear-gradient(135deg,#0D4A3A,#146951);border:1.5px solid #D4AF37;">👑 فتح جدول المدير</button>
              <button type="button" class="btn btn-outline btn-sm" data-admin-action="open-teacher" data-id="${esc(t.id)}">✏️ إدارة الطلاب</button>
              <button type="button" class="btn btn-outline btn-sm" data-admin-action="copy-link" data-id="${esc(t.id)}">🔗 رابطي الخاص</button>
              <button type="button" class="btn btn-outline btn-sm" data-admin-action="pdf-teacher" data-id="${esc(t.id)}">📄 PDF</button>
            ` : isSpecialPrepayTeacher(t) ? `
              <button type="button" class="btn btn-special-prepay btn-sm" data-admin-action="special-prepay-settle" data-id="${esc(t.id)}">🌟 محاسبة مسبقة خاصة</button>
              <button type="button" class="btn btn-primary btn-sm" data-admin-action="full-sheet" data-id="${esc(t.id)}">📋 عرض الكشوفات</button>
              <button type="button" class="btn btn-outline btn-sm" data-admin-action="settle-archive" data-id="${esc(t.id)}" style="border-color:#C9A44C;color:#7C5808;background:#FFFDF6;font-weight:800;">📜 الحوالات المسبقة${t.settlementCount ? ` (${t.settlementCount})` : ""}</button>
              <button type="button" class="btn btn-outline btn-sm" data-admin-action="open-teacher" data-id="${esc(t.id)}">✏️ إدارة / نقل</button>
              <button type="button" class="btn btn-outline btn-sm" data-admin-action="copy-link" data-id="${esc(t.id)}">🔗 نسخ الرابط</button>
              ${toWaHref(t.phone) ? `<a href="${toWaHref(t.phone)}" target="_blank" rel="noopener" class="btn btn-soft-green btn-sm" style="text-decoration:none;justify-content:center;">💬 تواصل واتساب</a>` : `<button type="button" class="btn btn-soft-green btn-sm" data-admin-action="wa-link" data-id="${esc(t.id)}">💬 واتساب</button>`}
              <button type="button" class="btn btn-outline btn-sm" data-admin-action="pdf-teacher" data-id="${esc(t.id)}">📄 PDF</button>
            ` : `
              <button type="button" class="btn btn-primary btn-sm" data-admin-action="full-sheet" data-id="${esc(t.id)}">📋 عرض الكشوفات</button>
              ${getTeacherPayBucket(t) === "paid" ? `
                <button type="button" class="btn btn-gold btn-sm" data-admin-action="payroll-history" data-id="${esc(t.id)}">📄 كشف المحاسبة</button>
                <button type="button" class="btn btn-outline btn-sm" data-admin-action="pre-sheet" data-id="${esc(t.id)}" style="border-color:#F59E0B;color:#92400E;background:#FFFBEB;font-weight:800;">📋 قبل المحاسبة</button>
              ` : `
                <button type="button" class="btn btn-gold btn-sm" data-admin-action="mark-paid" data-id="${esc(t.id)}">💸 تمت المحاسبة</button>
              `}
              <button type="button" class="btn btn-outline btn-sm" data-admin-action="settle-archive" data-id="${esc(t.id)}" style="border-color:#059669;color:#065F46;background:#ECFDF5;font-weight:800;">📜 سجل المحاسبات${t.settlementCount ? ` (${t.settlementCount})` : ""}</button>
              <button type="button" class="btn btn-outline btn-sm" data-admin-action="edit-identity" data-id="${esc(t.id)}" style="border-color:#C9A44C;color:#7C5808;background:#FFFDF6;font-weight:800;">🪪 تعديل الهوية</button>
              <button type="button" class="btn btn-outline btn-sm" data-admin-action="open-teacher" data-id="${esc(t.id)}">✏️ إدارة / نقل</button>
              <button type="button" class="btn btn-outline btn-sm" data-admin-action="copy-link" data-id="${esc(t.id)}">🔗 نسخ الرابط</button>
              ${toWaHref(t.phone) ? `<a href="${toWaHref(t.phone)}" target="_blank" rel="noopener" class="btn btn-soft-green btn-sm" style="text-decoration:none;justify-content:center;">💬 تواصل واتساب</a>` : `<button type="button" class="btn btn-soft-green btn-sm" data-admin-action="wa-link" data-id="${esc(t.id)}">💬 واتساب</button>`}
              <button type="button" class="btn btn-outline btn-sm" data-admin-action="pdf-teacher" data-id="${esc(t.id)}">📄 PDF</button>
            `}
          </div>
        </article>
      `;
    }).join("");

    $app.innerHTML = `
      <header class="brand-header">
        <div class="header-inner">
          <div class="header-top">
            <div class="brand-identity">
              <div class="logo-ring">
                <img data-brand-logo src="${esc((state.platformBranding && state.platformBranding.logoUrl) || "/logo-clean.png")}" alt="${esc(brandName())}" width="46" height="46" />
              </div>
              <div class="brand-titles">
                <div class="academy-eyebrow">
                  <span data-brand-name>${esc(brandName())}</span>
                  <span class="role-pill">لوحة الإدارة</span>
                </div>
                <h1 class="page-title">متابعة الدوام والحصص</h1>
              </div>
            </div>
            <div class="header-actions">
              <button type="button" id="btn-admin-add-teacher" class="btn btn-gold btn-sm">＋ إضافة معلم/ة</button>
              <button type="button" id="btn-admin-refresh" class="btn btn-ghost-light btn-sm">🔄 تحديث</button>
              <button type="button" id="btn-admin-tools-toggle" class="btn btn-ghost-light btn-sm" aria-expanded="${toolsOpen ? "true" : "false"}">${toolsOpen ? "⚙️ إخفاء الأدوات ▴" : "⚙️ أدوات الإدارة ▾"}</button>
            </div>
            <div id="admin-tools-drawer" class="admin-tools-drawer" style="display:${toolsOpen ? "flex" : "none"};">
              ${!isStandaloneApp() ? `<button type="button" class="btn btn-ghost-light btn-sm" data-install-app="admin">📲 أيقونة الإدارة</button>` : ""}
              <button type="button" id="btn-platform-settings" class="btn btn-outline btn-sm" style="background:rgba(255,255,255,0.2);color:#fff;border-color:rgba(255,255,255,0.5);font-weight:800;">⚙️ إعدادات المنصة والتخصيص</button>
              <button type="button" id="btn-admin-backup" class="btn btn-outline btn-sm" style="background:rgba(255,255,255,0.14);color:#fff;border-color:rgba(255,255,255,0.35);">💾 نسخة Excel</button>
              <button type="button" id="btn-admin-backup-json" class="btn btn-outline btn-sm" style="background:rgba(255,255,255,0.14);color:#fff;border-color:rgba(255,255,255,0.35);">🗄️ نسخة JSON</button>
              <button type="button" id="btn-admin-trash" class="btn btn-outline btn-sm" style="background:rgba(255,255,255,0.14);color:#fff;border-color:rgba(255,255,255,0.35);">♻️ سلة المحذوفات</button>
              <button type="button" id="btn-admin-logout" class="btn btn-outline btn-sm" style="background:rgba(180,35,24,0.35);color:#fff;border-color:rgba(255,255,255,0.35);">🔒 خروج (${esc(getSavedAdminName() || "الإدارة")})</button>
            </div>
          </div>
          <div class="header-meta">
            <span class="date-chip">⏱️ ${esc(state.todayLabel)} (${esc(state.today)})</span>
            <span class="sync-chip">الأسبوع الحالي يبدأ: ${esc(state.weekStart)}</span>
          </div>
        </div>
      </header>

      <main class="page-main admin-main">
        <section class="uni-search-box-top" aria-label="بحث فوري عن معلم أو طالب">
          <div class="uni-input-shell">
            <span class="uni-icon" aria-hidden="true">🔍</span>
            <input
              id="admin-uni-search"
              type="search"
              class="uni-input"
              placeholder="ابحث فوراً باسم أي معلم أو معلمة أو طالب أو طالبة…"
              value="${esc(state.uniSearchQuery || "")}"
              autocomplete="off"
            />
            <button type="button" id="btn-uni-clear" class="uni-clear-btn" style="display:${state.uniSearchQuery ? "inline-flex" : "none"};" aria-label="مسح">×</button>
          </div>
          <div id="admin-uni-dropdown" class="uni-dropdown" style="display:none;"></div>
        </section>

        <section class="kpi-grid cols-4" aria-label="مؤشرات الأداء اليومية">
          <button type="button" id="kpi-card-sessions" class="kpi-card kpi-clickable ${sum.todaySessions > 0 ? "highlight-green" : ""}">
            <span class="kpi-label">حصص اليوم / الأسبوع</span>
            <span class="kpi-value kpi-split-pair">
              <span class="kpi-split-cell">
                <strong class="kpi-split-num is-today">${Number(sum.todaySessions || 0).toLocaleString("en-US")}</strong>
                <span class="kpi-split-unit">اليوم</span>
              </span>
              <span class="kpi-split-div" aria-hidden="true"></span>
              <span class="kpi-split-cell">
                <strong class="kpi-split-num is-week">${Number(sum.weekSessions || 0).toLocaleString("en-US")}</strong>
                <span class="kpi-split-unit">أسبوع</span>
              </span>
            </span>
            <span class="kpi-sub">منذ ${esc(state.weekStart)} · <strong style="color:#0D4A3A;">عرض التفاصيل ◂</strong></span>
          </button>
          <button type="button" id="kpi-card-active" class="kpi-card kpi-clickable ${sum.activeTeachersToday > 0 ? "highlight-green" : ""}">
            <span class="kpi-label">المعلمون النشطون اليوم</span>
            <span class="kpi-value">${sum.activeTeachersToday} / ${sum.totalTeachers}</span>
            <span class="kpi-sub">سجّلوا اليوم · <strong style="color:#0D4A3A;">النشطون والمتميزون ◂</strong></span>
          </button>
          <button type="button" id="kpi-card-monthly-payroll" class="kpi-card kpi-clickable highlight-payroll">
            <span class="kpi-label">المحاسبة هذا الشهر (${esc(sum.monthlyPaidMonth || (state.today || "").slice(0, 7))})</span>
            <span class="kpi-value" style="font-size:1.15rem;line-height:1.35;">
              ${Number(sum.monthlyPaidSessions || 0).toLocaleString("en-US")} <span style="font-size:12px;font-weight:700;">حصة</span>
              <div style="font-size:1.15rem;color:#92400E;margin-top:2px;">${Number(sum.monthlyPaidJod || 0).toLocaleString("en-US")} <span style="font-size:12px;font-weight:800;">دينار</span></div>
            </span>
            <span class="kpi-sub">${sum.monthlyPaidCount ? `${sum.monthlyPaidCount} معلم/ة · ${esc((sum.monthlyPaidFrom || "").slice(5))} ← ${esc((sum.monthlyPaidTo || "").slice(5))} ◂` : "بانتظار بدء محاسبة الشهر"}</span>
          </button>
          <button type="button" id="kpi-card-unpaid" class="kpi-card kpi-clickable highlight-gold">
            <span class="kpi-label">إجمالي غير المحاسب عليها</span>
            <span class="kpi-value">${Number(sum.totalUnpaid || 0).toLocaleString("en-US")}</span>
            <span class="kpi-sub">إجمالي الطلاب: ${Number(sum.totalStudents || 0).toLocaleString("en-US")} ◂</span>
          </button>
        </section>

        <section id="admin-dash-live" class="admin-dash-live" aria-label="لوحة الإحصائيات التفصيلية الحيّة">
          <div class="field-hint" style="padding:10px;">⏳ جارٍ تحميل الإحصائيات التفصيلية…</div>
        </section>
        ${(() => {
          const readyList = (state.adminTeachers || []).filter(x => x.intake && x.intake.ready && Number(x.intake.slots) > 0);
          const rCnt = readyList.length;
          const rSlots = readyList.reduce((acc, x) => acc + (Number(x.intake.slots) || 0), 0);
          const rMale = readyList.filter(x => x.gender !== "female").length;
          const rFemale = readyList.filter(x => x.gender === "female").length;
          return `
            <button type="button" id="btn-admin-intake" class="admin-intake-banner ${rCnt > 0 ? "has-ready" : ""}">
              <div class="aib-icon" aria-hidden="true">🎓</div>
              <div class="aib-body">
                <div class="aib-title">معلمون مستعدون لاستقبال طلاب</div>
                <div class="aib-status">
                  ${rCnt > 0 ? `
                    <span class="aib-count-pill">🟢 ${rCnt} معلم/ة · ${rSlots} مقعد متاح</span>
                    <span class="aib-breakdown">(${rMale} معلم · ${rFemale} معلمة)</span>
                  ` : `
                    <span class="aib-empty">لا يوجد معلمون متاحون حالياً</span>
                  `}
                </div>
              </div>
              <span class="aib-cta">القائمة والفلترة ◂</span>
            </button>
          `;
        })()}
        ${(() => {
          const allT = state.adminTeachers || [];
          const rated = allT.filter(x => x.kpi && !x.kpi.isNew && typeof x.kpi.score === "number");
          const topList = rated.filter(x => (x.kpi.stars || 0) >= 4);
          const avg = rated.length ? Math.round(rated.reduce((s, x) => s + (Number(x.kpi.score) || 0), 0) / rated.length) : 0;
          return `
            <button type="button" id="btn-admin-kpi-board" class="admin-kpi-banner">
              <div class="akb-icon" aria-hidden="true">🏆</div>
              <div class="akb-body">
                <div class="akb-title">مؤشر الأداء (KPI) وتقييم النجوم</div>
                <div class="akb-status">
                  <span class="akb-count-pill">⭐ ${topList.length} متميز (4–5 نجوم) · متوسط ${avg}%</span>
                  <span class="akb-cycle-pill">📅 يبدأ التقييم الرسمي الشهر المقبل</span>
                </div>
              </div>
              <span class="akb-cta">لوحة المتميزين ◂</span>
            </button>
          `;
        })()}

        <section class="admin-controls">

          <div class="tabs-row">
            <div class="segmented-tabs cols-3" role="tablist">
              ${(() => {
                // CLIENT_07 — the admin tabs are rendered in the owner's configured
                // order; hidden optional tabs are omitted. This is NAVIGATION only:
                // every permission is still enforced server-side, and the financial
                // (المحاسبة) + alerts tabs can never be hidden.
                const TAB_DEFS = {
                  director: () => `<button type="button" role="tab" aria-selected="${state.adminTab === "director"}" class="tab-btn director-tab-btn ${state.adminTab === "director" ? "active" : ""}" data-tab="director"><span>👑 جدولي (المدير)</span></button>`,
                  male: () => `<button type="button" role="tab" aria-selected="${state.adminTab === "male"}" class="tab-btn ${state.adminTab === "male" ? "active" : ""}" data-tab="male"><span>المعلمون</span><span class="count-badge">${sum.maleTeachers}</span></button>`,
                  female: () => `<button type="button" role="tab" aria-selected="${state.adminTab === "female"}" class="tab-btn ${state.adminTab === "female" ? "active" : ""}" data-tab="female"><span>المعلمات</span><span class="count-badge">${sum.femaleTeachers}</span></button>`,
                  payroll: () => `<button type="button" role="tab" aria-selected="${state.adminTab === "payroll"}" class="tab-btn ${state.adminTab === "payroll" ? "active" : ""}" data-tab="payroll"><span>💳 المحاسبة الشهرية</span><span class="tab-count">${state.adminTeachers.filter(x => !isExcludedFromPayroll(x) && x.lastPaidMonth && state.today && x.lastPaidMonth === state.today.slice(0, 7)).length}/${state.adminTeachers.filter(x => !isExcludedFromPayroll(x)).length}</span></button>`,
                  activity: () => `<button type="button" role="tab" aria-selected="${state.adminTab === "activity"}" class="tab-btn ${state.adminTab === "activity" ? "active" : ""}" data-tab="activity"><span>📊 الإحصائيات والالتزام</span><span class="tab-count">${state.adminTeachers.filter(x => getTeacherCommitmentInfo(x).tier === "red").length > 0 ? "🔴 " + state.adminTeachers.filter(x => getTeacherCommitmentInfo(x).tier === "red").length : "✅"}</span></button>`,
                  transfers: () => `<button type="button" role="tab" aria-selected="${state.adminTab === "transfers"}" class="tab-btn ${state.adminTab === "transfers" ? "active" : ""}" data-tab="transfers"><span>🔄 التنقلات</span><span class="count-badge">${state.adminTransfers.length}</span></button>`,
                  hifz: () => `<button type="button" role="tab" aria-selected="${state.adminTab === "hifz"}" class="tab-btn ${state.adminTab === "hifz" ? "active" : ""}" data-tab="hifz"><span>🏆 الإنجاز والمميزون</span><span class="count-badge">${state.adminHifzItems.length}</span></button>`,
                  alerts: () => `<button type="button" role="tab" aria-selected="${state.adminTab === "alerts"}" class="tab-btn ${state.adminTab === "alerts" ? "active" : ""}" data-tab="alerts"><span>🔔 التنبيهات</span><span class="count-badge" style="${state.adminAlerts.length ? "background:#D92D20;color:#fff;" : ""}">${state.adminAlerts.length}</span></button>`,
                };
                const mc = (uiCfg() && uiCfg().menu) || {};
                const mHidden = new Set(mc.hidden || []);
                const essTabs = new Set(((state.uiMeta && state.uiMeta.menuTabs) || []).filter(x => x.essential).map(x => x.id));
                const order = (mc.order && mc.order.length ? mc.order : Object.keys(TAB_DEFS)).filter(id => TAB_DEFS[id]);
                for (const id of Object.keys(TAB_DEFS)) if (!order.includes(id)) order.push(id);
                const visible = order.filter(id => !mHidden.has(id) || essTabs.has(id));
                if (!visible.includes(state.adminTab)) state.adminTab = visible[0] || "male";
                return visible.map(id => TAB_DEFS[id]()).join("");
              })()}
            </div>

            <button type="button" id="btn-lesson-catalog" class="btn btn-outline btn-sm" style="border-color:#C9A44C;color:#7C5808;background:#FFFDF6;font-weight:800;">📚 أنواع الحصص والأسعار</button>

            ${(state.adminTab === "male" || state.adminTab === "female") ? `
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                ${(() => {
                  const genAll = state.adminTeachers.filter(x => x.gender === state.adminTab);
                  const cPaid = genAll.filter(x => getTeacherPayBucket(x) === "paid").length;
                  const cReady = genAll.filter(x => getTeacherPayBucket(x) === "ready").length;
                  const cNot = genAll.filter(x => getTeacherPayBucket(x) === "not_ready").length;
                  const bk = state.adminPayBucket || "all";
                  return `
                    <div class="pay-bucket-strip">
                      <button type="button" class="pb-btn ${bk === "all" ? "active" : ""}" data-pbkt="all">الكل (${genAll.length})</button>
                      <button type="button" class="pb-btn pb-paid ${bk === "paid" ? "active" : ""}" data-pbkt="paid">✅ تمت المحاسبة (${cPaid})</button>
                      <button type="button" class="pb-btn pb-ready ${bk === "ready" ? "active" : ""}" data-pbkt="ready">💰 جاهزون للمحاسبة (${cReady})</button>
                      <button type="button" class="pb-btn pb-wait ${bk === "not_ready" ? "active" : ""}" data-pbkt="not_ready">⏳ غير جاهزين (${cNot})</button>
                    </div>
                  `;
                })()}
                
              </div>
            ` : ""}
          </div>
        </section>

        ${studentHitsHtml}

        ${state.adminTab === "director" ? (() => {
            const dirSum = (state.adminTeachers || []).find(x => isDirectorTeacher(x));
            if (!dirSum) return `<div class="empty-state">لم يتم العثور على جدول المدير</div>`;
            const dirFull = (state.directorFull && state.directorFull.id === dirSum.id) ? state.directorFull : (Array.isArray(dirSum.students) && dirSum.students.length > 0 ? dirSum : null);
            if (!dirFull) {
              if (!state.directorLoading) {
                state.directorLoading = true;
                ensureFullTeacher(dirSum).then(full => {
                  state.directorFull = full;
                  state.directorLoading = false;
                  if (state.adminTab === "director") renderAdminView();
                }).catch(() => { state.directorLoading = false; });
              }
              return `<div class="panel-card" style="padding:26px;text-align:center;">⏳ جارٍ تحميل جدول المدير الخاص…</div>`;
            }
            const stus = sortStudentsForView(dirFull.students || []);
            const totAll = stus.reduce((s, x) => s + (x.total || 0), 0);
            const totPaid = stus.reduce((s, x) => s + (x.paid || 0), 0);
            const totUnp = stus.reduce((s, x) => s + (x.unpaid || 0), 0);
            const dirRows = stus.map((s, idx) => {
              const stopK = getStopKind(s);
              const badge = stopK === "full" ? `<span class="mini-chip red">متوقف</span>` : (stopK === "temp" ? `<span class="mini-chip green">متوقف مؤقتاً</span>` : "");
              const unpCls = s.unpaid < 0 ? "dir-cell-prepaid" : (s.unpaid === 0 ? "dir-cell-zero" : "dir-cell-owed");
              return `
                <tr class="${stopK === "full" ? "row-stopped" : (stopK === "temp" ? "row-temp-stopped" : "")}">
                  <td class="fs-name">
                    <div class="fs-name-main">
                      <span class="fs-idx">${idx + 1}.</span>
                      <button type="button" class="student-name-btn" data-dir-tab-dates="${esc(s.id)}" title="عرض سجل أيام وتواريخ جميع حصص الطالب" style="font-size:inherit;">${esc(s.name)}</button>
                      ${renderAllDatesBtnHtml(s, "data-dir-tab-dates")}
                      ${badge}
                    </div>
                    ${renderLastSessionBadgeHtml(s)}
                    <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:4px;">
                      <button type="button" class="fs-prepay-btn" data-dir-tab-prepay="${esc(s.id)}">💳 +تسجيل دفعة</button>
                      <button type="button" class="fs-edit-btn" data-dir-tab-scard="${esc(s.id)}" style="background:#D1FAE5;border-color:#059669;color:#065F46;font-weight:800;">📖 بطاقة الحصة</button><button type="button" class="fs-edit-btn" data-dir-tab-hifz="${esc(s.id)}" style="background:#ECFDF5;border-color:#0D4A3A;color:#0D4A3A;font-weight:800;">🏆 الإنجاز</button><button type="button" class="fs-edit-btn" data-dir-tab-certs="${esc(s.id)}" style="background:#FFFBEB;border-color:#D4AF37;color:#92400E;font-weight:800;">🏅 الشهادات${(Array.isArray(s.certificates) && s.certificates.length) ? ` (${s.certificates.length})` : ""}</button><button type="button" class="fs-edit-btn" data-dir-tab-edit="${esc(s.id)}">✏️ تعديل</button>
                    </div>
                  </td>
                  <td class="fs-num bold">${s.total}</td>
                  <td class="fs-num">${s.paid}</td>
                  <td class="fs-num bold ${unpCls}">${fmtSignedHtml(s.unpaid)}<div style="font-size:10px;font-weight:700;opacity:.85;">${s.unpaid < 0 ? "دفع مسبق" : (s.unpaid === 0 ? "متوازن" : "غير محاسب")}</div></td>
                </tr>
              `;
            }).join("");
            return `
              <section class="director-sheet-panel">
                <div class="dir-panel-hero">
                  <div>
                    <div class="dir-eyebrow">👑 جدول المدير الخاص · منفصل عن محاسبة المعلمين</div>
                    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                      <h2 style="margin:0;">الأستاذ ${esc(dirFull.name)}</h2>
                      ${renderKpiPillHtml(dirFull.kpi || dirSum.kpi, { clickable: true, teacherId: dirFull.id, onDark: true })}
                    </div>
                    <p>الرصيد السالب (−) يعني حصصاً مدفوعة مسبقاً لم تُعطَ بعد · عند دفع أي طالب أرسل لتّاب أو اضغط «💳 +تسجيل دفعة»</p>
                  </div>
                  <div class="dir-hero-actions">
                    <button type="button" class="btn btn-gold btn-sm" data-admin-action="open-teacher" data-id="${esc(dirFull.id)}">➕ إضافة / إدارة طالب</button>
                    <button type="button" class="btn btn-outline btn-sm" style="background:#fff;" data-admin-action="pdf-teacher" data-id="${esc(dirFull.id)}">📄 تصدير PDF</button>
                    <a href="/?t=${encodeURIComponent(dirFull.token)}" target="_blank" class="btn btn-outline btn-sm" style="background:#fff;text-decoration:none;">📱 فتح صفحتي</a>
                  </div>
                </div>
                <div class="dir-summary-strip" style="margin:12px 0;">
                  <div class="dss-item"><span>العدد الكلي للحصص</span><strong>${totAll}</strong></div>
                  <div class="dss-item"><span>المحاسب عليه (المدفوع)</span><strong>${totPaid}</strong></div>
                  <div class="dss-item is-pre"><span>${totUnp < 0 ? "💚 رصيد الدفع المسبق" : "غير المحاسب عليه"}</span><strong>${fmtSignedHtml(totUnp)}</strong></div>
                </div>
                <div class="fs-mobile-wrap">
                  <table class="fs-mobile-table">
                    <thead>
                      <tr>
                        <th class="fs-th-name">الطالب (${stus.length})</th>
                        <th class="fs-th-num">الكلي</th>
                        <th class="fs-th-num">محاسب</th>
                        <th class="fs-th-num">غير محاسب</th>
                      </tr>
                    </thead>
                    <tbody>${dirRows}</tbody>
                    <tfoot>
                      <tr>
                        <td><strong>المجموع (${stus.length} طالب)</strong></td>
                        <td class="fs-num"><strong>${totAll}</strong></td>
                        <td class="fs-num"><strong>${totPaid}</strong></td>
                        <td class="fs-num"><strong>${fmtSignedHtml(totUnp)}</strong></td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </section>
              ${(() => {
                const specSum = (state.adminTeachers || []).find(x => isSpecialPrepayTeacher(x));
                if (!specSum) return "";
                return `
                  <section class="special-prepay-shortcut-card" aria-label="الحساب الخاص — المعلمة نجاح الشعيبي">
                    <div class="spsc-head">
                      <div>
                        <div class="spsc-eyebrow">🌟 حساب خاص — المعلمة نجاح الشعيبي (أم المديرة)</div>
                        <h3 class="spsc-title">${esc(specSum.name)}</h3>
                        <div class="spsc-sub">٢ د.أ/حصة · بدون خصم نسبة · دفع مسبق متكرر (معزولة تماماً عن المحاسبة الشهرية العادية)</div>
                        <div class="spsc-meta">
                          <span>👩‍🎓 ${specSum.studentCount || 0} طالبة</span>
                          <span>· اليوم: ${specSum.todaySessions || 0}</span>
                          <span>· الأسبوع: ${specSum.weekSessions || 0}</span>
                          <span>· ${specSum.totalUnpaid < 0 ? `💚 رصيد مسبق: ${Math.abs(specSum.totalUnpaid)} حصة` : `غير محاسب: ${specSum.totalUnpaid}`}</span>
                        </div>
                      </div>
                      <div class="spsc-actions">
                        <button type="button" class="btn btn-special-prepay btn-sm" data-admin-action="special-prepay-settle" data-id="${esc(specSum.id)}">🌟 محاسبة مسبقة خاصة</button>
                        <button type="button" class="btn btn-primary btn-sm" data-admin-action="full-sheet" data-id="${esc(specSum.id)}">📋 فتح الكشف الكامل</button>
                      </div>
                    </div>
                  </section>
                `;
              })()}
            `;
          })() : state.adminTab === "activity" ? (() => {
            const allT = state.adminTeachers || [];
            const qf = normAr(state.adminSearch);
            const gFlt = state.adminActGender || "all"; // all | male | female
            const tFlt = state.adminActTier || "all"; // all | active | grey | red

            const baseList = allT.filter(t => {
              if (gFlt !== "all" && t.gender !== gFlt) return false;
              if (qf && !normAr(t.name).includes(qf) && !(t.phone || "").includes(qf)) return false;
              return true;
            }).map(t => ({ t, c: getTeacherCommitmentInfo(t) }));

            const activeList = baseList.filter(x => x.c.tier === "active").sort((a, b) => (b.c.score - a.c.score) || (b.c.lastMs - a.c.lastMs));
            const greyList   = baseList.filter(x => x.c.tier === "grey").sort((a, b) => b.c.daysInactive - a.c.daysInactive);
            const redList    = baseList.filter(x => x.c.tier === "red").sort((a, b) => b.c.daysInactive - a.c.daysInactive);

            const renderActRow = ({ t, c }) => {
              const waMsg = c.tier === "red"
                ? `السلام عليكم ${t.gender === "female" ? "معلمتنا الفاضلة" : "شيخنا الفاضل"} ${t.name}، نرجو منكم الدخول إلى منصة الحصص لتحديث كشف طلابكم لهذا الأسبوع 🌿`
                : c.tier === "grey"
                ? `السلام عليكم ${t.gender === "female" ? "معلمتنا" : "شيخنا"} ${t.name}، تذكير لطيف بتحديث حصص طلابكم على المنصة 🌿`
                : "";
              const waUrl = toWaHref(t.phone, waMsg);
              const roleIcon = t.gender === "female" ? "👩‍🏫" : "👨‍🏫";
              return `
                <div class="act-row tier-${c.tier}">
                  <div class="act-row-top">
                    <div class="act-name-wrap">
                      <span class="act-name">${roleIcon} ${esc(t.name)}</span>
                      ${c.isStar ? `<span class="act-badge star">⭐ مميّز ونشط</span>` : ""}
                      ${c.tier === "red" ? `<span class="act-badge red">🔴 ${esc(c.daysLabel)}</span>` : ""}
                      ${c.tier === "grey" ? `<span class="act-badge grey">⚪ ${esc(c.daysLabel)}</span>` : ""}
                      ${c.tier === "active" && !c.isStar ? `<span class="act-badge green">🟢 ${esc(c.daysLabel)}</span>` : ""}
                    </div>
                    <div class="act-meta">
                      <span>اليوم: <strong>${c.todayS}</strong> · الأسبوع: <strong>${c.weekS}</strong> · الطلاب: <strong>${t.studentCount || 0}</strong></span>
                      ${c.lastAmman ? `<span> · آخر نشاط: ${esc(c.lastAmman)}</span>` : ""}
                    </div>
                  </div>
                  <div class="act-row-btns">
                    <button type="button" class="btn btn-outline btn-sm" data-admin-action="full-sheet" data-id="${esc(t.id)}">📊 الكشف</button>
                    ${waUrl ? `<a href="${waUrl}" target="_blank" rel="noopener" class="btn btn-soft-green btn-sm" style="text-decoration:none;">💬 ${c.tier === "active" ? "واتساب" : "تذكير واتساب"}</a>` : ""}
                  </div>
                </div>
              `;
            };

            const secHtml = (tierKey, title, sub, list) => {
              if (tFlt !== "all" && tFlt !== tierKey) return "";
              return `
                <section class="act-section tier-${tierKey}">
                  <div class="act-sec-head tier-${tierKey}">
                    <div>
                      <div class="act-sec-title">${title} (${list.length})</div>
                      <div class="act-sec-sub">${sub}</div>
                    </div>
                  </div>
                  <div class="act-sec-list">
                    ${list.length ? list.map(renderActRow).join("") : `<div class="empty-state" style="padding:14px;font-size:13px;">لا يوجد معلمون في هذه القائمة حالياً 🌿</div>`}
                  </div>
                </section>
              `;
            };

            const curM = (state.today || "").slice(0, 7);
            const curMLabel = getArMonthLabel(curM);
            const mList = allT.filter(x => x.gender === "male");
            const fList = allT.filter(x => x.gender === "female");
            const sumF = (arr, fn) => arr.reduce((acc, x) => acc + (Number(fn(x)) || 0), 0);
            const mDay = sumF(mList, x => x.todaySessions);
            const fDay = sumF(fList, x => x.todaySessions);
            const mWk  = sumF(mList, x => x.weekSessions);
            const fWk  = sumF(fList, x => x.weekSessions);
            const mMo  = sumF(mList, x => Math.max(x.monthSessions || 0, x.weekSessions || 0));
            const fMo  = sumF(fList, x => Math.max(x.monthSessions || 0, x.weekSessions || 0));
            const mPaidMo = sumF(mList, x => x.lastPaidMonth === curM ? (x.lastPaidSessions || 0) : 0);
            const fPaidMo = sumF(fList, x => x.lastPaidMonth === curM ? (x.lastPaidSessions || 0) : 0);

            const subMode = state.adminActSubMode || "stats"; // stats | commitment
            const statsGender = (state.adminStatsGender === "male" || state.adminStatsGender === "female") ? state.adminStatsGender : "all";
            const statsList = allT.filter(t => {
              if (statsGender !== "all" && t.gender !== statsGender) return false;
              if (qf && !normAr(t.name).includes(qf) && !(t.phone || "").includes(qf)) return false;
              return true;
            }).map(t => {
              const td = Number(t.todaySessions) || 0;
              const wk = Number(t.weekSessions) || 0;
              const moLog = Math.max(Number(t.monthSessions) || 0, wk);
              const moPaid = (t.lastPaidMonth === curM) ? (Number(t.lastPaidSessions) || 0) : 0;
              const moTot = Math.max(moLog, moPaid);
              return { t, td, wk, moTot, moPaid };
            }).sort((a, b) => (b.moTot - a.moTot) || (b.wk - a.wk) || (b.td - a.td));

            const stSumDay = statsList.reduce((acc, x) => acc + x.td, 0);
            const stSumWk  = statsList.reduce((acc, x) => acc + x.wk, 0);
            const stSumMo  = statsList.reduce((acc, x) => acc + x.moTot, 0);

            const mMoTot = sumF(mList, x => Math.max(x.monthSessions || 0, x.weekSessions || 0, x.lastPaidMonth === curM ? (x.lastPaidSessions || 0) : 0));
            const fMoTot = sumF(fList, x => Math.max(x.monthSessions || 0, x.weekSessions || 0, x.lastPaidMonth === curM ? (x.lastPaidSessions || 0) : 0));

            return `
              <div class="act-wrap">
                <section class="sess-stats-card">
                  <div class="sess-stats-head">
                    <span>📈 إجمالي حصص الأكاديمية</span>
                    <span class="sess-stats-sub">${esc(curMLabel)}</span>
                  </div>
                  <div class="sess-stats-grid">
                    <div class="ss-box">
                      <div class="ss-lbl">حصص اليوم</div>
                      <div class="ss-big">${mDay + fDay}</div>
                      <div class="ss-split">👨‍🏫 ${mDay} · 👩‍🏫 ${fDay}</div>
                    </div>
                    <div class="ss-box">
                      <div class="ss-lbl">هذا الأسبوع</div>
                      <div class="ss-big">${mWk + fWk}</div>
                      <div class="ss-split">👨‍🏫 ${mWk} · 👩‍🏫 ${fWk}</div>
                    </div>
                    <div class="ss-box gold">
                      <div class="ss-lbl">هذا الشهر</div>
                      <div class="ss-big">${mMoTot + fMoTot}</div>
                      <div class="ss-split">👨‍🏫 ${mMoTot} · 👩‍🏫 ${fMoTot}</div>
                    </div>
                  </div>
                </section>

                <div class="dual-sheet-tabs" style="position:static;margin:0;">
                  <button type="button" class="ds-tab ${subMode === "stats" ? "active" : ""}" data-act-sub="stats">📈 حصص كل معلم ومعلمة</button>
                  <button type="button" class="ds-tab ${subMode === "commitment" ? "active" : ""}" data-act-sub="commitment">🎯 الالتزام والغياب (${redList.length ? "🔴 " + redList.length : "✅"})</button>
                </div>

                ${subMode === "stats" ? `
                  <div class="act-gender-pills">
                    <button type="button" class="act-gpill ${statsGender === "all" ? "active" : ""}" data-stats-gender="all">الكل (${allT.length})</button>
                    <button type="button" class="act-gpill ${statsGender === "male" ? "active" : ""}" data-stats-gender="male">👨‍🏫 المعلمون (${mList.length})</button>
                    <button type="button" class="act-gpill ${statsGender === "female" ? "active" : ""}" data-stats-gender="female">👩‍🏫 المعلمات (${fList.length})</button>
                  </div>
                  <section class="panel-card" style="padding:10px;overflow:hidden;">
                    <div style="font-size:12px;color:#475569;margin-bottom:8px;font-weight:700;">
                      اضغط على اسم أي معلم/ة لعرض تفاصيل حصص كل طالب خلال الشهر:
                    </div>
                    <div class="fs-mobile-wrap">
                      <table class="fs-mobile-table">
                        <thead>
                          <tr>
                            <th class="fs-th-name">المعلم / المعلمة</th>
                            <th class="fs-th-num">اليوم</th>
                            <th class="fs-th-num">الأسبوع</th>
                            <th class="fs-th-num">الشهر</th>
                          </tr>
                        </thead>
                        <tbody>
                          ${statsList.map(({ t, td, wk, moTot }, idx) => `
                            <tr data-admin-action="full-sheet" data-id="${esc(t.id)}" style="cursor:pointer;">
                              <td class="fs-td-name">
                                <span style="color:#94A3B8;font-size:11px;">${idx + 1}.</span>
                                <strong>${t.gender === "female" ? "👩‍🏫" : "👨‍🏫"} ${esc(t.name)}</strong>
                                <div class="fs-sub-line">${t.studentCount || 0} طلاب · غير محاسب: ${t.totalUnpaid || 0}</div>
                              </td>
                              <td class="fs-td-num" style="${td > 0 ? "color:#059669;font-weight:900;" : "color:#94A3B8;"}">${td}</td>
                              <td class="fs-td-num" style="${wk > 0 ? "color:#0D4A3A;font-weight:800;" : "color:#94A3B8;"}">${wk}</td>
                              <td class="fs-td-num" style="color:#92400E;font-weight:900;">${moTot}</td>
                            </tr>
                          `).join("") || `<tr><td colspan="4" style="text-align:center;padding:16px;color:#64748B;">لا توجد نتائج</td></tr>`}
                        </tbody>
                        <tfoot>
                          <tr style="background:#0D4A3A;color:#FFFFFF;font-weight:900;">
                            <td style="padding:9px 10px;text-align:right;font-size:13px;">المجموع (${statsList.length})</td>
                            <td style="padding:9px 6px;text-align:center;font-size:13px;">${stSumDay}</td>
                            <td style="padding:9px 6px;text-align:center;font-size:13px;">${stSumWk}</td>
                            <td style="padding:9px 6px;text-align:center;font-size:13.5px;color:#FDE68A;">${stSumMo}</td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  </section>
                ` : `
                  <div class="act-gender-pills">
                    <button type="button" class="act-gpill ${gFlt === "all" ? "active" : ""}" data-act-gender="all">الكل (${allT.length})</button>
                    <button type="button" class="act-gpill ${gFlt === "male" ? "active" : ""}" data-act-gender="male">👨‍🏫 المعلمون (${mList.length})</button>
                    <button type="button" class="act-gpill ${gFlt === "female" ? "active" : ""}" data-act-gender="female">👩‍🏫 المعلمات (${fList.length})</button>
                  </div>

                  <div class="act-kpi-trio">
                    <button type="button" class="act-kpi green ${tFlt === "active" ? "active" : ""}" data-act-tier="${tFlt === "active" ? "all" : "active"}">
                      <span class="act-kpi-num">${activeList.length}</span>
                      <span class="act-kpi-lbl">🟢 ملتزمون ونشطون</span>
                    </button>
                    <button type="button" class="act-kpi grey ${tFlt === "grey" ? "active" : ""}" data-act-tier="${tFlt === "grey" ? "all" : "grey"}">
                      <span class="act-kpi-num">${greyList.length}</span>
                      <span class="act-kpi-lbl">⚪ غياب ٢–٦ أيام</span>
                    </button>
                    <button type="button" class="act-kpi red ${tFlt === "red" ? "active" : ""}" data-act-tier="${tFlt === "red" ? "all" : "red"}">
                      <span class="act-kpi-num">${redList.length}</span>
                      <span class="act-kpi-lbl">🔴 غياب ٧+ أيام</span>
                    </button>
                  </div>

                  ${secHtml("red", "🔴 غير ملتزمين — غياب ٧ أيام فأكثر", "لم يدخلوا المنصة ولم يسجلوا أو يعدّلوا حصصاً منذ أسبوع أو أكثر", redList)}
                  ${secHtml("grey", "⚪ متقطعون — غياب من يومين إلى ٦ أيام", "بحاجة لمتابعة أو تذكير لطيف لتحديث الحصص باستمرار", greyList)}
                  ${secHtml("active", "🟢 الملتزمون والأكثر تفاعلاً ونشاطاً", "دخول وتحديث يومي مستمر لحصص الطلاب (مرتّبون حسب الأكثر نشاطاً ⭐)", activeList)}
                `}
              </div>
            `;
          })() : state.adminTab === "payroll" ? (() => {
            const curMonth = (state.today || "").slice(0, 7);
            const monthLabel = getArMonthLabel(curMonth);
            const allT = (state.adminTeachers || []).filter(t => !isExcludedFromPayroll(t));
            const qf = normAr(state.adminSearch);
            const pg = (state.adminPayrollGender === "male" || state.adminPayrollGender === "female") ? state.adminPayrollGender : "female";
            const ps = state.adminPayrollStatus || "all"; // all | paid | ready | not_ready

            const malesAll = allT.filter(t => t.gender === "male");
            const femalesAll = allT.filter(t => t.gender === "female");
            const scopeT = pg === "male" ? malesAll : femalesAll;

            const paidScope = scopeT.filter(t => getTeacherPayBucket(t) === "paid");
            const readyScope = scopeT.filter(t => getTeacherPayBucket(t) === "ready");
            const waitScope = scopeT.filter(t => getTeacherPayBucket(t) === "not_ready");

            const matchQ = t => !qf || (t.name || "").toLowerCase().includes(qf) || (t.phone || "").includes(qf);
            const listPaid = (ps === "all" || ps === "paid") ? paidScope.filter(matchQ) : [];
            const listReady = (ps === "all" || ps === "ready") ? readyScope.filter(matchQ) : [];
            const listWait = (ps === "all" || ps === "not_ready") ? waitScope.filter(matchQ) : [];

            return `
              <section class="panel-card" style="padding:14px;">
                <div style="margin-bottom:10px;">
                  <h2 style="margin:0;font-size:17px;color:#0D4A3A;">💳 المحاسبة الشهرية — ${esc(monthLabel)}</h2>
                  <div class="field-hint">مقسّمة إلى ٣ قوائم واضحة بدون تداخل: تمت المحاسبة · جاهزون للمحاسبة · غير جاهزين بعد</div>
                </div>

                <div class="payroll-gender-switch">
                  <button type="button" class="pgs-btn ${pg === "male" ? "active" : ""}" data-pgen="male">
                    <span>👨‍🏫 المعلمون</span>
                    <span class="pgs-sub">حوسب: ${malesAll.filter(t => getTeacherPayBucket(t) === "paid").length} من ${malesAll.length}</span>
                  </button>
                  <button type="button" class="pgs-btn ${pg === "female" ? "active" : ""}" data-pgen="female">
                    <span>👩‍🏫 المعلمات</span>
                    <span class="pgs-sub">حوسبت: ${femalesAll.filter(t => getTeacherPayBucket(t) === "paid").length} من ${femalesAll.length}</span>
                  </button>
                </div>

                ${(() => {
                  const pws = state.adminPayoutWindows || {};
                  const mWin = pws.male || null;
                  const fWin = pws.female || null;
                  const pillFor = (label, w) => {
                    if (!w) return "";
                    if (w.state === "open") {
                      return `<span class="payroll-win-pill is-open">🟢 ${label}: مفتوحة الآن (متبقٍّ ${esc(w.remainingLabelAr || "")})</span>`;
                    }
                    if (w.state === "closed") {
                      return `<span class="payroll-win-pill is-closed">🔒 ${label}: انتهت نافذة الشهر (القادم ${esc(w.nextWindowMonthNameAr || "")})</span>`;
                    }
                    const openDateTxt = w.firstDateFullLabelAr || (w.windowDateLabelsAr && w.windowDateLabelsAr[0]) || "";
                    return `<span class="payroll-win-pill is-upcoming">🔒 ${label}: مغلق حتى ${esc(openDateTxt)}</span>`;
                  };
                  const curW = pg === "male" ? mWin : fWin;
                  const curDatesTxt = (curW && Array.isArray(curW.windowDateLabelsAr)) ? curW.windowDateLabelsAr.join("، ") : "";
                  return `
                    <div class="payroll-schedule-card">
                      <div class="payroll-win-pills">
                        ${pillFor("المعلمون", mWin)}
                        ${pillFor("المعلمات", fWin)}
                      </div>
                      <div style="font-size:13px;color:#1F4A3D;line-height:1.65;margin-top:6px;">
                        ${pg === "male"
                          ? `<strong>🗓️ نافذة رفع كشوف المعلمين (٧٢ ساعة):</strong> أيام <strong>٢٧ و٢٨ و٢٩</strong> من كل شهر ميلادي (وفي شهر فبراير: <strong>٢٦ و٢٧ و٢٨</strong>)${curDatesTxt ? ` · هذا الشهر: <strong>${esc(curDatesTxt)}</strong>` : ""}. ومن لم يرفع جدوله خلالها تُرحَّل مستحقاته للشهر القادم.`
                          : `<strong>🗓️ نافذة رفع كشوف المعلمات (٧٢ ساعة):</strong> أيام <strong>١٣ و١٤ و١٥</strong> من كل شهر ميلادي${curW && curW.decFemalePreLaunch ? ` — <strong>الزر مغلق حالياً لجميع المعلمات</strong> (تمت محاسبة ديسمبر) ويفتح أول موعد في <strong>يناير ٢٠٢٧</strong>: <strong>${esc(curDatesTxt)}</strong>` : (curDatesTxt ? ` · هذا الشهر: <strong>${esc(curDatesTxt)}</strong>` : "")}. ومن لم ترفع كشفها خلالها تُرحَّل مستحقاتها للشهر القادم.`
                        }
                      </div>
                    </div>
                  `;
                })()}

                <div class="payroll-kpi-trio">
                  <button type="button" class="payroll-kpi paid ${ps === "paid" ? "kpi-selected" : ""}" data-pstat="${ps === "paid" ? "all" : "paid"}">
                    <div class="pk-title">✅ تمت المحاسبة</div>
                    <div class="pk-num">${paidScope.length}</div>
                    <div class="pk-sub">من ${scopeT.length}</div>
                  </button>
                  <button type="button" class="payroll-kpi ready ${ps === "ready" ? "kpi-selected" : ""}" data-pstat="${ps === "ready" ? "all" : "ready"}">
                    <div class="pk-title">💰 جاهزون</div>
                    <div class="pk-num">${readyScope.length}</div>
                    <div class="pk-sub">بانتظار الصرف</div>
                  </button>
                  <button type="button" class="payroll-kpi wait ${ps === "not_ready" ? "kpi-selected" : ""}" data-pstat="${ps === "not_ready" ? "all" : "not_ready"}">
                    <div class="pk-title">⏳ غير جاهزين</div>
                    <div class="pk-num">${waitScope.length}</div>
                    <div class="pk-sub">لم يضغطوا جاهز</div>
                  </button>
                </div>

                ${ps !== "all" ? `
                  <div style="margin-bottom:10px;">
                    <button type="button" class="btn btn-outline btn-sm" data-pstat="all">📋 عرض القوائم الثلاث معاً (${scopeT.length})</button>
                  </div>
                ` : ""}

                ${listReady.length ? `
                  <div style="margin-bottom:14px;">
                    <div style="font-weight:800;color:#9A5B0B;font-size:14px;margin-bottom:8px;">💰 جاهزون للمحاسبة الآن — بانتظار الصرف (${listReady.length})</div>
                    <div style="display:flex;flex-direction:column;gap:8px;">
                      ${listReady.map(t => `
                        <div class="payroll-row unpaid">
                          <div>
                            <div style="font-weight:800;font-size:15px;color:#0F2B23;">
                              ${t.gender === "female" ? "👩‍🏫" : "👨‍🏫"} ${esc(t.name)}
                              <span class="mini-chip gold" style="margin-right:4px;">💰 جاهز</span>
                            </div>
                            <div class="field-hint" style="margin-top:2px;">الطلاب: ${t.studentCount} · غير محاسب: <strong style="color:#9A5B0B;">${fmtSignedHtml(t.totalUnpaid)}</strong>${t.cliq ? ` · ${esc(t.cliq)}` : ""}</div>
                          </div>
                          <div style="display:flex;gap:6px;flex-wrap:wrap;">
                            <button type="button" class="btn btn-gold btn-sm" data-admin-action="mark-paid" data-id="${esc(t.id)}">📄 كشف المستحقات و المحاسبة</button>
                            <button type="button" class="btn btn-outline btn-sm" data-admin-action="settle-archive" data-id="${esc(t.id)}" style="border-color:#059669;color:#065F46;">📜 سجل المحاسبات</button>
                            <button type="button" class="btn btn-outline btn-sm" data-admin-action="full-sheet" data-id="${esc(t.id)}">📊 الكشف الأساسي</button>
                          </div>
                        </div>
                      `).join("")}
                    </div>
                  </div>
                ` : ""}

                ${listPaid.length ? `
                  <div style="margin-bottom:14px;">
                    <div style="font-weight:800;color:#065F46;font-size:14px;margin-bottom:8px;">✅ تمت المحاسبة خلال ${esc(monthLabel)} (${listPaid.length})</div>
                    <div style="display:flex;flex-direction:column;gap:8px;">
                      ${listPaid.map(t => `
                        <div class="payroll-row paid">
                          <div>
                            <div style="font-weight:800;font-size:15px;color:#065F46;">✅ ${esc(t.name)}</div>
                            <div class="field-hint" style="color:#065F46;margin-top:2px;">تمت المحاسبة بتاريخ ${esc(t.lastPaidDate || "")} · <strong>${t.lastPaidSessions || 0} حصة</strong> · متبقي غير محاسب: ${fmtSignedHtml(t.totalUnpaid)}</div>
                          </div>
                          <div style="display:flex;gap:6px;flex-wrap:wrap;">
                            <button type="button" class="btn btn-primary btn-sm" data-admin-action="settle-archive" data-id="${esc(t.id)}">📜 سجل المحاسبات وواتساب</button>
                            <button type="button" class="btn btn-outline btn-sm" data-admin-action="payroll-history" data-id="${esc(t.id)}">📄 كشف المحاسبة</button>
                            <button type="button" class="btn btn-outline btn-sm" data-admin-action="full-sheet" data-id="${esc(t.id)}">📊 الكشف الأساسي</button>
                          </div>
                        </div>
                      `).join("")}
                    </div>
                  </div>
                ` : ""}

                ${listWait.length ? `
                  <div>
                    <div style="font-weight:800;color:#475569;font-size:14px;margin-bottom:8px;">⏳ غير جاهزين للمحاسبة بعد (${listWait.length})</div>
                    <div style="display:flex;flex-direction:column;gap:8px;">
                      ${listWait.map(t => `
                        <div class="payroll-row wait">
                          <div>
                            <div style="font-weight:800;font-size:15px;color:#0F2B23;">${t.gender === "female" ? "👩‍🏫" : "👨‍🏫"} ${esc(t.name)}</div>
                            <div class="field-hint" style="margin-top:2px;">الطلاب: ${t.studentCount} · غير محاسب: <strong>${fmtSignedHtml(t.totalUnpaid)}</strong>${t.cliq ? ` · ${esc(t.cliq)}` : ""}</div>
                          </div>
                          <div style="display:flex;gap:6px;flex-wrap:wrap;">
                            <button type="button" class="btn btn-outline btn-sm" data-admin-action="mark-paid" data-id="${esc(t.id)}">📄 كشف المستحقات</button>
                            <button type="button" class="btn btn-outline btn-sm" data-admin-action="full-sheet" data-id="${esc(t.id)}">📊 الكشف الأساسي</button>
                          </div>
                        </div>
                      `).join("")}
                    </div>
                  </div>
                ` : ""}

                ${(!listPaid.length && !listReady.length && !listWait.length) ? `<div class="empty-state">لا توجد أسماء في هذه القائمة حالياً.</div>` : ""}
              </section>
            `;
          })() : state.adminTab === "alerts" ? (() => {
            const af = state.adminAlertFilter || "all";
            const qf = normAr(state.adminSearch);
            const cReact = state.adminAlerts.filter(x => x.kind === "reactivated").length;
            const cTamper = state.adminAlerts.filter(x => x.kind === "tamper").length;
            const cExtra = state.adminAlerts.filter(x => x.kind === "extra").length;
            const cNote = state.adminAlerts.filter(x => x.kind === "note").length;
            const cInact = state.adminAlerts.filter(x => x.kind === "inactive").length;
            const cSlow = state.adminAlerts.filter(x => x.kind === "slow").length;
            const list = state.adminAlerts.filter(it => {
              if (af !== "all" && it.kind !== af) return false;
              if (qf && !(normAr(it.studentName).includes(qf) || normAr(it.teacherName).includes(qf))) return false;
              return true;
            });
            return `
              <section class="panel-card" style="margin-bottom:12px;">
                <div style="margin-bottom:10px;">
                  <h2 style="margin:0;font-size:16px;color:#0D4A3A;">🔔 التنبيهات الذكية والرقابة (للإدارة فقط)</h2>
                  <div class="field-hint">كشف تلقائي لاستئناف الطلاب المتوقفين، التدقيق، زيادة الحصص، وملاحظات المعلمين — اضغط «✅ تم حل الملاحظة» بعد المتابعة لحذفها</div>
                </div>
                <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px;">
                  <button type="button" class="btn btn-sm ${af === "all" ? "btn-primary" : "btn-outline"}" data-alfilter="all">الكل (${state.adminAlerts.length})</button>
                  <button type="button" class="btn btn-sm ${af === "reactivated" ? "btn-primary" : "btn-outline"}" data-alfilter="reactivated" style="${cReact && af !== "reactivated" ? "border-color:#059669;color:#047857;background:#ECFDF5;font-weight:800;" : ""}">🔄 استئناف طالب متوقف (${cReact})</button>
                  <button type="button" class="btn btn-sm ${af === "tamper" ? "btn-primary" : "btn-outline"}" data-alfilter="tamper" style="${cTamper && af !== "tamper" ? "border-color:#EF4444;color:#B91C1C;" : ""}">🚨 تدقيق وحذف حصص (${cTamper})</button>
                  <button type="button" class="btn btn-sm ${af === "extra" ? "btn-primary" : "btn-outline"}" data-alfilter="extra">⚡ زيادة حصص (${cExtra})</button>
                  <button type="button" class="btn btn-sm ${af === "note" ? "btn-primary" : "btn-outline"}" data-alfilter="note">📝 ملاحظات المعلمين (${cNote})</button>
                  <button type="button" class="btn btn-sm ${af === "inactive" ? "btn-primary" : "btn-outline"}" data-alfilter="inactive">🔕 بدون حصص ولا ملاحظة (${cInact})</button>
                  <button type="button" class="btn btn-sm ${af === "slow" ? "btn-primary" : "btn-outline"}" data-alfilter="slow">🐢 بطء/ضعف التزام (${cSlow})</button>
                </div>
                ${list.length ? `
                  ${list.length > 1 ? `
                    <div style="margin-bottom:10px;display:flex;justify-content:flex-end;">
                      <button type="button" id="btn-resolve-all-alerts" class="btn btn-soft-green btn-sm" style="font-weight:800;">✅ حل جميع الملاحظات الظاهرة (${list.length})</button>
                    </div>
                  ` : ""}
                  <div class="alerts-board-list">
                    ${list.map(it => {
                      const alLabel = it.label || it.title || "📝 ملاحظة";
                      const alDetail = it.detail || it.message || "";
                      const alTime = it.schedule || it.atAmman || it.date || "";
                      const alKey = it.alertKey || it.id || "";
                      const rawTN = String(it.teacherName || "").trim();
                      const tPrefix = /^(?:المعلمة|المعلم)\s+/.test(rawTN) ? "" : `${it.gender === "female" ? "المعلمة" : "المعلم"}: `;
                      return `
                      <div class="alert-card alert-${esc(it.kind)}">
                        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;flex-wrap:wrap;">
                          <div style="min-width:0;flex:1;">
                            <div style="font-weight:800;color:#0F2B23;font-size:15px;">${esc(it.studentName)}</div>
                            <div class="field-hint">${tPrefix}${esc(rawTN)}${alTime ? ` · ⏱️ ${esc(alTime)}` : ""}</div>
                          </div>
                        </div>
                        <div style="margin-top:8px;"><span class="mini-chip ${it.kind === "reactivated" ? "green" : (it.kind === "extra" || it.kind === "tamper" ? "red" : (it.kind === "inactive" ? "purple" : "amber"))}" style="white-space:normal;line-height:1.45;">${esc(alLabel)}</span></div>
                        ${alDetail ? `<div style="margin-top:7px;font-size:13.5px;line-height:1.65;color:#1F2937;font-weight:600;background:rgba(255,255,255,0.72);border:1px solid rgba(15,43,35,0.08);border-radius:9px;padding:8px 10px;">${esc(alDetail)}</div>` : ""}
                        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:10px;">
                          ${(() => { const tObj = state.adminTeachers.find(x => x.id === it.teacherId); const wh = tObj ? toWaHref(tObj.phone) : ""; return wh ? `<a href="${wh}" target="_blank" rel="noopener" class="btn btn-soft-green btn-sm" style="text-decoration:none;">💬 واتساب</a>` : ""; })()}
                          <button type="button" class="btn btn-outline btn-sm" data-resolve-alert="1" data-tid="${esc(it.teacherId || "")}" data-fid="${esc(it.flagId || "")}" data-akey="${esc(alKey)}" data-kind="${esc(it.kind || "")}" data-sid="${esc(it.studentId || "")}" data-sname="${esc(it.studentName || "")}" style="border-color:#10B981;color:#065F46;font-weight:800;">✅ تم حل الملاحظة</button>
                          <button type="button" class="btn btn-outline btn-sm" data-alert-open-teacher="${esc(it.teacherId)}">📊 فتح الكشف</button>
                        </div>
                      </div>
                    `; }).join("")}
                  </div>
                ` : `<div class="empty-state">✅ ممتاز — لا توجد تنبيهات مخالفة حالياً ضمن هذا الفلتر!</div>`}
              </section>
            `;
          })() : state.adminTab === "hifz" ? (() => {
            const hf = state.adminHifzFilter || "all";
            const qf = normAr(state.adminSearch);
            const list = (state.adminHifzItems || []).filter(it => {
              if (hf === "male" && it.gender !== "male") return false;
              if (hf === "female" && it.gender !== "female") return false;
              if (qf && !(normAr(it.studentName).includes(qf) || normAr(it.teacherName).includes(qf) || String(it.currentSpot || "").toLowerCase().includes(qf))) return false;
              return true;
            });
            const recentUpdates = (state.adminHifzUpdates || []).filter(u => {
              if (hf === "male" && u.gender !== "male") return false;
              if (hf === "female" && u.gender !== "female") return false;
              return true;
            }).slice(0, 15);
            return `
              ${recentUpdates.length ? `
                <section class="panel-card" style="margin-bottom:12px;border:1.5px solid #D4AF37;background:linear-gradient(135deg,#FFFDF6 0%,#ECFDF5 100%);">
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;">
                    <strong style="color:#0D4A3A;font-size:14.5px;">🌟 آخر تحديثات وملاحظات المعلمين عن الطلاب المميزين (${recentUpdates.length})</strong>
                    <span class="mini-chip gold">مباشر</span>
                  </div>
                  <div style="display:flex;flex-direction:column;gap:7px;max-height:240px;overflow-y:auto;">
                    ${recentUpdates.map(u => `
                      <div style="background:#FFFFFF;border:1px solid #DFC47B;border-radius:10px;padding:8px 10px;font-size:12.5px;">
                        <div style="display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap;">
                          <strong style="color:#0D4A3A;">🎓 ${esc(u.studentName)} <span style="font-weight:600;color:#64748B;">(${u.gender === "female" ? "المعلمة" : "المعلم"}: ${esc(u.teacherName)})</span></strong>
                          <span style="font-size:11px;color:#64748B;">${esc(u.atAmman || u.date || "")}</span>
                        </div>
                        <div style="color:#1F4A3D;margin-top:3px;font-weight:700;">✨ ${esc(u.summary)}</div>
                      </div>
                    `).join("")}
                  </div>
                </section>
              ` : ""}
              <section class="panel-card" style="margin-bottom:12px;">
                <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px;">
                  <div>
                    <h2 style="margin:0;font-size:16px;color:#0D4A3A;">🏆 لوحة شرف المميزين وإنجاز الطلاب</h2>
                    <div class="field-hint">تقييم الإنجاز والأجزاء والالتزام والأخلاق (طلاب وطالبات) للتكريم والشهادات</div>
                  </div>
                  <div style="display:flex;gap:6px;">
                    <button type="button" class="btn btn-sm ${hf === "all" ? "btn-primary" : "btn-outline"}" data-hfilter="all">الكل (${state.adminHifzItems.length})</button>
                    <button type="button" class="btn btn-sm ${hf === "male" ? "btn-primary" : "btn-outline"}" data-hfilter="male">الطلاب</button>
                    <button type="button" class="btn btn-sm ${hf === "female" ? "btn-primary" : "btn-outline"}" data-hfilter="female">الطالبات</button>
                  </div>
                </div>
                ${list.length ? `
                  <div class="hifz-board-list">
                    ${list.map((it, idx) => `
                      <div class="hifz-board-card">
                        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
                          <div>
                            <div style="font-weight:800;color:#0F2B23;font-size:15px;">${idx < 3 ? ["🥇", "🥈", "🥉"][idx] + " " : `${idx + 1}. `}${esc(it.studentName)}</div>
                            <div class="field-hint">${it.gender === "female" ? "المعلمة" : "المعلم"}: ${esc(it.teacherName)} · ${esc(it.track || "حفظ")}</div>
                          </div>
                          <div style="display:flex;gap:5px;flex-wrap:wrap;"><span class="mini-chip gold" style="font-size:12px;padding:3px 8px;">📖 ${it.juzCount || 0} جزء</span>${it.certsCount ? `<span class="mini-chip green" style="font-size:12px;padding:3px 8px;">🏅 ${it.certsCount} شهادة</span>` : ""}${it.reportCount ? `<span class="mini-chip green" style="font-size:12px;padding:3px 8px;">📄 ${it.reportCount} تقرير للأهل</span>` : ""}</div>
                        </div>
                        ${it.currentSpot ? `<div style="margin-top:6px;font-size:13px;color:#1F4A3D;">📍 <strong>وصل إلى:</strong> ${esc(it.currentSpot)}</div>` : ""}
                        ${(it.completedJuz && it.completedJuz.length) ? `<div style="margin-top:6px;display:flex;flex-wrap:wrap;gap:4px;">${it.completedJuz.map(j => `<span class="mini-chip green">جزء ${j}</span>`).join("")}</div>` : ""}
                        ${surahProgressChipsText(it).length ? `<div style="margin-top:6px;display:flex;flex-wrap:wrap;gap:4px;">${surahProgressChipsText(it).map(txt => `<span class="mini-chip gold">${esc(txt)}</span>`).join("")}</div>` : ""}
                        ${(it.traits && it.traits.length) ? `<div style="margin-top:6px;display:flex;flex-wrap:wrap;gap:4px;">${it.traits.map(tr => `<span class="mini-chip gold">⭐ ${esc(tr)}</span>`).join("")}</div>` : ""}
                        ${it.totalSessions ? `<div class="field-hint" style="margin-top:5px;">📊 إجمالي الحصص المسجّلة: <strong>${it.totalSessions}</strong> حصة</div>` : ""}
                        ${it.latestMilestone ? `<div class="field-hint" style="margin-top:6px;">✨ آخر إنجاز: ${esc(it.latestMilestone.label)} (${esc(it.latestMilestone.date || "")})</div>` : ""}
                        ${it.notes ? `<div class="field-hint" style="margin-top:3px;">📝 ${esc(it.notes)}</div>` : ""}
                        ${it.lastReportSentAt ? `<div class="field-hint" style="margin-top:4px;color:#0D4A3A;font-weight:700;">📤 آخر تقرير مُعدّ للأهل: ${esc(it.lastReportSentAt)}</div>` : ""}
                        <div class="hb-card-actions">
                          <button type="button" class="btn btn-gold btn-xs" data-hb-pdf="${esc(it.teacherId)}" data-hb-sid="${esc(it.studentId)}">📄 تقرير PDF للأهل</button>
                          <button type="button" class="btn btn-outline btn-xs" data-hb-open="${esc(it.teacherId)}" data-hb-sid="${esc(it.studentId)}">🏆 فتح / متابعة الإنجاز</button>
                        </div>
                      </div>
                    `).join("")}
                  </div>
                ` : `<div class="empty-state">لم يُسجّل المعلمون أو المعلمات إنجازات حفظ بعد — بمجرد أن يضغط أي معلم على زر «🏆 الإنجاز» بجانب أي طالب ويحدّد الأجزاء سيظهر الطالب المميز هنا فوراً! 🌟</div>`}
              </section>
            `;
          })() : state.adminTab === "transfers" && !q ? renderTransfersSectionHtml() : `
          <section class="teachers-grid" aria-label="قائمة المعلمين والمعلمات">
            ${teacherCardsHtml ? teacherCardsHtml + (remainingCount > 0 ? `<div style="grid-column:1/-1;text-align:center;padding:8px 0;"><button type="button" id="btn-admin-load-more" class="btn btn-outline" style="min-width:220px;justify-content:center;">⬇️ عرض المزيد (باقي ${remainingCount})</button></div>` : "") : `<div class="empty-state">لا توجد نتائج مطابقة للبحث أو الفلتر الحالي.</div>`}
          </section>
        `}
      </main>
    `;

    bindAdminEvents();
    renderDashPanel();
    startAdminLiveUpdates();
  }

  function bindAdminEvents() {
    document.getElementById("kpi-card-sessions")?.addEventListener("click", () => openAdminLiveActivityModal("today"));
    document.getElementById("kpi-card-active")?.addEventListener("click", () => openAdminLiveActivityModal("stars"));
    document.getElementById("kpi-card-monthly-payroll")?.addEventListener("click", () => openAdminMonthlyPayrollModal());
    document.getElementById("kpi-card-unpaid")?.addEventListener("click", () => { state.adminTab = "payroll"; renderAdminView(); });
    document.getElementById("btn-admin-intake")?.addEventListener("click", openAdminIntakeModal);
    document.getElementById("btn-admin-kpi-board")?.addEventListener("click", () => openAdminKpiBoardModal());
    $app.querySelectorAll("[data-open-kpi-board]").forEach(btn => {
      btn.addEventListener("click", e => {
        e.stopPropagation();
        openAdminKpiBoardModal(btn.dataset.openKpiBoard || "");
      });
    });
    document.getElementById("btn-admin-tools-toggle")?.addEventListener("click", (ev) => {
      const dr = document.getElementById("admin-tools-drawer");
      if (!dr) return;
      const open = dr.style.display === "none";
      dr.style.display = open ? "flex" : "none";
      ev.currentTarget.setAttribute("aria-expanded", open ? "true" : "false");
      ev.currentTarget.textContent = open ? "⚙️ إخفاء الأدوات ▴" : "⚙️ أدوات الإدارة ▾";
    });
    const refreshBtn = document.getElementById("btn-admin-refresh");
    if (refreshBtn) refreshBtn.addEventListener("click", () => refreshAdminData(false));

    const moreBtn = document.getElementById("btn-admin-load-more");
    if (moreBtn) moreBtn.addEventListener("click", () => { state.adminPageLimit = (state.adminPageLimit || 30) + 30; renderAdminView(); });
    const lcBtn = document.getElementById("btn-lesson-catalog");
    if (lcBtn) lcBtn.addEventListener("click", () => renderLessonCatalogModal());
    document.getElementById("btn-platform-settings")?.addEventListener("click", async () => {
      try {
        await loadPlatformSettings();
        renderPlatformSettingsModal(state.uiSettingsCat || "branding");
      } catch (err) { toast(err.message || "تعذّر تحميل الإعدادات", true); }
    });
    const loBtn = document.getElementById("btn-admin-logout");
    if (loBtn) loBtn.addEventListener("click", adminLogout);
    document.querySelectorAll("[data-resolve-alert]").forEach(btn => {
      btn.addEventListener("click", async () => {
        const teacherId = btn.dataset.tid || "";
        const flagId = btn.dataset.fid || "";
        const alertKey = btn.dataset.akey || "";
        const kind = btn.dataset.kind || "";
        const studentId = btn.dataset.sid || "";
        const studentName = btn.dataset.sname || "";
        const itemObj = { teacherId, flagId, alertKey, kind, studentId, studentName };
        btn.disabled = true;
        btn.textContent = "⏳…";
        try {
          await apiFetch("/api/admin/alert/resolve", { method: "POST", body: itemObj });
          addResolvedAlertsGuard([itemObj]);
          state.adminAlerts = filterResolvedAlerts(state.adminAlerts);
          toast("✅ تم حل الملاحظة وحذفها نهائياً");
          renderAdminView();
        } catch (err) {
          btn.disabled = false;
          btn.textContent = "✅ تم حل الملاحظة";
          toast(err.message || "تعذّر حذف الملاحظة", true);
        }
      });
    });
    document.getElementById("btn-resolve-all-alerts")?.addEventListener("click", async e => {
      const btn = e.currentTarget;
      const af = state.adminAlertFilter || "all";
      const qf = normAr(state.adminSearch);
      const visible = state.adminAlerts.filter(it => {
        if (af !== "all" && it.kind !== af) return false;
        if (qf && !(normAr(it.studentName).includes(qf) || normAr(it.teacherName).includes(qf))) return false;
        return true;
      });
      if (!visible.length) return;
      btn.disabled = true;
      btn.textContent = "⏳ جاري الحل…";
      try {
        await apiFetch("/api/admin/alerts/resolve-all", { method: "POST", body: { items: visible } });
        addResolvedAlertsGuard(visible);
        state.adminAlerts = filterResolvedAlerts(state.adminAlerts);
        toast(`✅ تم حل وحذف ${visible.length} ملاحظة نهائياً!`);
        renderAdminView();
      } catch (err) {
        btn.disabled = false;
        btn.textContent = "✅ حل جميع الملاحظات الظاهرة";
        toast(err.message || "تعذّر حل الملاحظات", true);
      }
    });
    document.querySelectorAll("[data-alfilter]").forEach(btn => { btn.addEventListener("click", () => { state.adminAlertFilter = btn.dataset.alfilter; renderAdminView(); }); });
    document.querySelectorAll("[data-alert-open-teacher]").forEach(btn => {
      btn.addEventListener("click", async () => {
        const tObj = state.adminTeachers.find(x => x.id === btn.dataset.alertOpenTeacher);
        if (!tObj) return;
        const fullT = await ensureFullTeacher(tObj);
        if (fullT) openFullSheetModal(fullT, true);
      });
    });
    document.querySelectorAll("[data-hfilter]").forEach(btn => { btn.addEventListener("click", () => { state.adminHifzFilter = btn.dataset.hfilter; renderAdminView(); }); });
    document.querySelectorAll("[data-hb-open]").forEach(btn => {
      btn.addEventListener("click", async () => {
        const tSum = (state.adminTeachers || []).find(x => x.id === btn.dataset.hbOpen);
        if (!tSum) return;
        const fullT = await ensureFullTeacher(tSum);
        const stu = (fullT?.students || []).find(x => x.id === btn.dataset.hbSid);
        if (stu) openStudentHifzModal(stu, true, fullT.id, "hifz");
        else toast("الطالب غير موجود في كشف هذا المعلم", true);
      });
    });
    document.querySelectorAll("[data-hb-pdf]").forEach(btn => {
      btn.addEventListener("click", async () => {
        const tSum = (state.adminTeachers || []).find(x => x.id === btn.dataset.hbPdf);
        if (!tSum) return;
        const fullT = await ensureFullTeacher(tSum);
        const stu = (fullT?.students || []).find(x => x.id === btn.dataset.hbSid);
        if (!stu) { toast("الطالب غير موجود في كشف هذا المعلم", true); return; }
        const h = stu.hifz || {};
        openStudentAchievementPdfPreview(stu, {
          track: h.track || "حفظ القرآن الكريم",
          currentSpot: h.currentSpot || "",
          juzCompleted: Array.isArray(h.completedJuz) ? h.completedJuz : [],
          completedSurahs: h.completedSurahs || {},
          traits: Array.isArray(h.traits) ? h.traits : [],
          newMilestone: "",
          milestones: Array.isArray(h.milestones) ? h.milestones : [],
          notes: h.notes || "",
        }, fullT, () => openStudentHifzModal(stu, true, fullT.id, "hifz"));
      });
    });
    document.getElementById("btn-admin-backup-json")?.addEventListener("click", async () => {
      try {
        toast("⏳ جاري تجهيز النسخة الاحتياطية الكاملة…");
        const r = await fetch("/api/admin/download-backup", {
          headers: { "X-Admin-Token": ADMIN_TOKEN, "X-Admin-Session": ADMIN_SESSION },
        });
        if (!r.ok) throw new Error("تعذّر تحميل النسخة الاحتياطية");
        const blob = await r.blob();
        const url = URL.createObjectURL(blob);
        const aEl = document.createElement("a");
        aEl.href = url;
        aEl.download = `Iqra-Academy-Backup-${state.today || "latest"}.json`;
        document.body.appendChild(aEl);
        aEl.click();
        aEl.remove();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
        toast("✅ تم حفظ النسخة الاحتياطية الكاملة (JSON) على جهازك!");
      } catch (err) {
        toast(err.message || "تعذّر تحميل النسخة الاحتياطية", true);
      }
    });
    document.getElementById("btn-admin-trash")?.addEventListener("click", openAdminTrashModal);
    const bkpBtn = document.getElementById("btn-admin-backup");
    if (bkpBtn) bkpBtn.addEventListener("click", downloadAdminBackupCsv);
    const addBtn = document.getElementById("btn-admin-add-teacher");
    if (addBtn) addBtn.addEventListener("click", openAddTeacherModal);

    const uniInp = document.getElementById("admin-uni-search");
    if (uniInp) {
      if (!Array.isArray(state.adminAllStudents) || !state.adminAllStudents.length) loadAllStudentsIndexSilent();
      uniInp.addEventListener("input", (e) => {
        state.uniSearchQuery = e.target.value;
        updateUniSearchDropdown(e.target.value);
      });
      uniInp.addEventListener("focus", () => {
        if (uniInp.value.trim()) updateUniSearchDropdown(uniInp.value);
      });
      if (state.uniSearchQuery) updateUniSearchDropdown(state.uniSearchQuery);
    }
    document.getElementById("btn-uni-clear")?.addEventListener("click", () => {
      state.uniSearchQuery = "";
      const u = document.getElementById("admin-uni-search");
      if (u) { u.value = ""; u.focus(); }
      updateUniSearchDropdown("");
    });

    const searchInp = document.getElementById("admin-search-input");
    if (searchInp) {
      searchInp.addEventListener("input", e => {
        state.adminSearch = e.target.value;
        const pos = e.target.selectionStart;
        renderAdminView();
        const nextInp = document.getElementById("admin-search-input");
        if (nextInp) {
          nextInp.focus();
          try { nextInp.setSelectionRange(pos, pos); } catch (_) {}
        }
      });
    }

    const clearBtn = document.getElementById("btn-clear-search");
    if (clearBtn) {
      clearBtn.addEventListener("click", () => {
        state.adminSearch = "";
        renderAdminView();
      });
    }

            $app.querySelectorAll("[data-act-sub]").forEach(btn => {
      btn.addEventListener("click", () => {
        state.adminActSubMode = btn.dataset.actSub || "stats";
        renderAdminView();
      });
    });
    $app.querySelectorAll("[data-stats-gender]").forEach(btn => {
      btn.addEventListener("click", () => {
        state.adminStatsGender = btn.dataset.statsGender || "all";
        renderAdminView();
      });
    });
    $app.querySelectorAll("[data-act-gender]").forEach(btn => {
      btn.addEventListener("click", () => {
        state.adminActGender = btn.dataset.actGender || "all";
        renderAdminView();
      });
    });
    $app.querySelectorAll("[data-act-tier]").forEach(btn => {
      btn.addEventListener("click", () => {
        state.adminActTier = btn.dataset.actTier || "all";
        renderAdminView();
      });
    });
    $app.querySelectorAll("[data-pbkt]").forEach(btn => {
      btn.addEventListener("click", () => {
        state.adminPayBucket = btn.dataset.pbkt;
        state.adminPageLimit = 30;
        renderAdminView();
      });
    });
    $app.querySelectorAll("[data-pgen]").forEach(btn => {
      btn.addEventListener("click", () => {
        state.adminPayrollGender = btn.dataset.pgen;
        renderAdminView();
      });
    });
    $app.querySelectorAll("[data-pstat]").forEach(btn => {
      btn.addEventListener("click", () => {
        state.adminPayrollStatus = btn.dataset.pstat;
        renderAdminView();
      });
    });
    $app.querySelectorAll("[data-dir-tab-dates]").forEach(btn => {
      btn.addEventListener("click", () => {
        const dirFull = state.directorFull || (state.adminTeachers || []).find(x => isDirectorTeacher(x));
        if (dirFull) openStudentDatesModal(btn.dataset.dirTabDates, dirFull, false);
      });
    });
    $app.querySelectorAll("[data-dir-tab-prepay]").forEach(btn => {
      btn.addEventListener("click", () => {
        const dirFull = state.directorFull || (state.adminTeachers || []).find(x => isDirectorTeacher(x));
        const stu = (dirFull?.students || []).find(x => x.id === btn.dataset.dirTabPrepay);
        if (stu) openDirectorPrepayModal(stu, { adminTeacherId: dirFull.id, reopenFullSheet: false });
      });
    });
    $app.querySelectorAll("[data-dir-tab-scard]").forEach(btn => {
      btn.addEventListener("click", () => {
        const dirFull = state.directorFull || (state.adminTeachers || []).find(x => isDirectorTeacher(x));
        const stu = (dirFull?.students || []).find(x => x.id === btn.dataset.dirTabScard);
        if (stu) openSessionCardModal(stu, true, dirFull.id);
      });
    });
    $app.querySelectorAll("[data-dir-tab-hifz]").forEach(btn => {
      btn.addEventListener("click", () => {
        const dirFull = state.directorFull || (state.adminTeachers || []).find(x => isDirectorTeacher(x));
        const stu = (dirFull?.students || []).find(x => x.id === btn.dataset.dirTabHifz);
        if (stu) openStudentHifzModal(stu, true, dirFull.id, "hifz");
      });
    });
    $app.querySelectorAll("[data-dir-tab-certs]").forEach(btn => {
      btn.addEventListener("click", () => {
        const dirFull = state.directorFull || (state.adminTeachers || []).find(x => isDirectorTeacher(x));
        const stu = (dirFull?.students || []).find(x => x.id === btn.dataset.dirTabCerts);
        if (stu) openStudentHifzModal(stu, true, dirFull.id, "certs");
      });
    });
    $app.querySelectorAll("[data-dir-tab-edit]").forEach(btn => {
      btn.addEventListener("click", () => {
        const dirFull = state.directorFull || (state.adminTeachers || []).find(x => isDirectorTeacher(x));
        if (dirFull) openFullSheetModal(dirFull);
      });
    });
    document.getElementById("btn-open-student-lookup")?.addEventListener("click", () => {
      openStudentLookupModal(state.adminSearch || "");
    });
    $app.querySelectorAll("[data-tab]").forEach(btn => {
      btn.addEventListener("click", () => {
        state.adminTab = btn.dataset.tab;
        renderAdminView();
      });
    });

    const filterToday = document.getElementById("btn-filter-today");
    if (filterToday) {
      filterToday.addEventListener("click", () => {
        state.adminOnlyActiveToday = !state.adminOnlyActiveToday;
        renderAdminView();
      });
    }

    $app.querySelectorAll("[data-admin-action]").forEach(btn => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.id;
        const action = btn.dataset.adminAction;
        const teacher = state.adminTeachers.find(t => t.id === id);
        if (!teacher) return;
        if (action === "today-students") {
          ensureFullTeacher(teacher).then(full => openTeacherSessionsPeriodModal(full, "today", false)).catch(e => toast(e.message, true));
        } else if (action === "week-students") {
          ensureFullTeacher(teacher).then(full => openTeacherSessionsPeriodModal(full, "week", false)).catch(e => toast(e.message, true));
        } else if (action === "pre-sheet") {
          ensureFullTeacher(teacher).then(full => openFullSheetModal(full, "pre")).catch(e => toast(e.message, true));
        } else if (action === "settle-archive") {
          ensureFullTeacher(teacher).then(full => openPayrollHistoryModal(full)).catch(e => toast(e.message, true));
        } else if (action === "payroll-history") {
          ensureFullTeacher(teacher).then(full => openFullSheetModal(full, "paid")).catch(e => toast(e.message, true));
        } else if (action === "special-prepay-settle") {
          ensureFullTeacher(teacher).then(full => openSpecialPrepaySettleModal(full)).catch(e => toast(e.message, true));
        } else if (action === "mark-paid") {
          ensureFullTeacher(teacher).then(full => openAdminAutoSettleModal(full)).catch(e => toast(e.message, true));
        } else if (action === "full-sheet") {
          ensureFullTeacher(teacher).then(full => openFullSheetModal(full, "post")).catch(e => toast(e.message, true));
        } else if (action === "edit-identity") {
          ensureFullTeacher(teacher).then(full => openAdminEditIdentityModal(full)).catch(e => toast(e.message, true));
        } else if (action === "open-teacher") {
          ensureFullTeacher(teacher).then(full => {
            state.activeModalTeacherId = full.id;
            state.showSettlePanel = false;
            renderAdminTeacherModal(full);
          }).catch(e => toast(e.message, true));
        } else if (action === "copy-link") {
          copyText(teacherPrivateUrl(teacher.token), `✅ تم نسخ الرابط الخاص بـ ${teacher.name}`);
        } else if (action === "wa-link") {
          openWhatsAppShare(teacher);
        } else if (action === "pdf-teacher") {
          ensureFullTeacher(teacher).then(full => triggerPdfExport(full)).catch(e => toast(e.message, true));
        }
      });
    });
  }

  // =========================================================================
  // MODALS (ADMIN)
  // =========================================================================
  function openModal(html) {
    state.fsOpenTeacherId = null;
    $modalRoot.innerHTML = `<div class="modal-box" role="dialog" aria-modal="true">${html}</div>`;
    $modalRoot.classList.add("open");
    $modalRoot.setAttribute("aria-hidden", "false");
    document.body.style.overflow = "hidden";
    $modalRoot.onclick = e => {
      if (e.target === $modalRoot || (e.target && e.target.closest && e.target.closest("[data-close-modal]"))) closeModal();
    };
  }

  function closeModal() {
    try { localStorage.removeItem("iqra_pending_settle_v113"); } catch {}
    state.activeModalTeacherId = null;
    state.showSettlePanel = false;
    $modalRoot.classList.remove("open");
    $modalRoot.setAttribute("aria-hidden", "true");
    $modalRoot.innerHTML = "";
    document.body.style.overflow = "";
  }

  function openAddTeacherModal() {
    openModal(`
      <div class="modal-head">
        <h2>＋ إضافة معلم / معلمة جديد</h2>
        <button type="button" class="modal-close" data-close-modal aria-label="إغلاق">×</button>
      </div>
      <div class="modal-body" id="add-teacher-body">
        <div class="panel-card" style="display:flex;flex-direction:column;gap:11px;">
          <div>
            <label class="field-label" for="new-t-name">الاسم الكامل</label>
            <input id="new-t-name" class="text-input" type="text" placeholder="مثال: الشيخ أحمد الخطيب أو المعلمة سها يونس" />
          </div>
          <div class="form-grid-2">
            <div>
              <label class="field-label" for="new-t-gender">القسم</label>
              <select id="new-t-gender" class="select-input">
                <option value="male" ${state.adminTab === "male" ? "selected" : ""}>المعلمون</option>
                <option value="female" ${state.adminTab === "female" ? "selected" : ""}>المعلمات</option>
              </select>
            </div>
            <div>
              <label class="field-label" for="new-t-sched">البرنامج الافتراضي للطلاب</label>
              <select id="new-t-sched" class="select-input">
                ${SCHEDULES.map(sc => `<option value="${esc(sc)}" ${sc === "حصتان/أسبوع" ? "selected" : ""}>${esc(sc)}</option>`).join("")}
              </select>
            </div>
          </div>
          <div>
            <label class="field-label" for="new-t-cliq">رقم الكليك / المحفظة (اختياري)</label>
            <input id="new-t-cliq" class="text-input" type="text" placeholder="مثال: كليك 079xxxxxxx" />
          </div>
          <div>
            <label class="field-label" for="new-t-students">
              <span>أسماء الطلاب (كل طالب في سطر)</span>
              <span class="field-hint">يمكنك التعديل لاحقاً</span>
            </label>
            <textarea id="new-t-students" class="textarea-input" placeholder="محمد أحمد&#10;يوسف خالد&#10;عمر علي"></textarea>
          </div>
        </div>
      </div>
      <div class="modal-foot" id="add-teacher-foot">
        <button type="button" id="btn-submit-new-teacher" class="btn btn-primary" style="flex:1;font-weight:900;">✅ إنشاء الكشف وتوليد الرابط الخاص</button>
        <button type="button" class="btn btn-outline" data-close-modal>إغلاق</button>
      </div>
    `);

    const submitBtn = document.getElementById("btn-submit-new-teacher");
    submitBtn.addEventListener("click", async () => {
      const name = document.getElementById("new-t-name").value.trim();
      const gender = document.getElementById("new-t-gender").value;
      const defaultSchedule = document.getElementById("new-t-sched").value;
      const cliq = document.getElementById("new-t-cliq").value.trim();
      const rawLines = document.getElementById("new-t-students").value
        .split(/\r?\n/)
        .map(x => x.trim())
        .filter(Boolean);

      if (!name) {
        toast("يرجى كتابة اسم المعلم أو المعلمة", true);
        return;
      }
      submitBtn.disabled = true;
      submitBtn.textContent = "⏳ جارٍ الإنشاء…";
      try {
        const res = await apiFetch("/api/admin/teacher/upsert", {
          method: "POST",
          body: { name, gender, cliq, defaultSchedule, students: rawLines },
        });
        const created = res.teacher;
        state.adminTab = created.gender;
        await refreshAdminData(true);
        const link = teacherPrivateUrl(created.token);
        const footEl = document.getElementById("add-teacher-foot");
        if (footEl) footEl.innerHTML = `<button type="button" class="btn btn-primary" style="flex:1;" data-close-modal>إغلاق</button>`;
        const bodyEl = document.getElementById("add-teacher-body");
        if (bodyEl) {
          bodyEl.innerHTML = `
            <div class="panel-card" style="display:flex;flex-direction:column;gap:12px;text-align:center;">
              <div style="font-size:2rem;">🎉</div>
              <h3 style="color:var(--emerald-900);font-size:1.15rem;">تم إنشاء كشف ${esc(created.name)} بنجاح!</h3>
              <p class="field-hint">الرابط السري الخاص به (يمكنك نسخه أو إرساله مباشرة على واتساب):</p>
              <div class="link-box">${esc(link)}</div>
              <div class="form-grid-2">
                <button type="button" id="btn-copy-created" class="btn btn-primary">🔗 نسخ الرابط الخاص</button>
                <button type="button" id="btn-wa-created" class="btn btn-soft-green">💬 إرسال عبر واتساب</button>
              </div>
              <button type="button" class="btn btn-outline" data-close-modal>إغلاق</button>
            </div>
          `;
          document.getElementById("btn-copy-created").addEventListener("click", () => copyText(link));
          document.getElementById("btn-wa-created").addEventListener("click", () => openWhatsAppShare(created));
          bodyEl.querySelector("[data-close-modal]").addEventListener("click", closeModal);
        }
        toast("✅ تمت إضافة المعلم بنجاح");
      } catch (err) {
        toast(err.message || "تعذّر إضافة المعلم", true);
        submitBtn.disabled = false;
        submitBtn.textContent = "✅ إنشاء الكشف وتوليد الرابط الخاص";
      }
    });
  }

  function renderAdminTeacherModal(teacher) {
    const link = teacherPrivateUrl(teacher.token);
    const unpaidStudents = (teacher.students || []).filter(s => !s.transferred);

    const settlePanelHtml = state.showSettlePanel ? `
      <div class="settle-box">
        <div class="section-bar">
          <strong style="color:var(--emerald-900);">💰 تسوية / تصفير الحصص بعد دفع الراتب</strong>
          <button type="button" id="btn-close-settle" class="btn btn-outline btn-sm">إخفاء</button>
        </div>
        <p class="field-hint">عند التنفيذ، تُنقل الحصص المسوّاة تلقائياً من «غير المحاسب عليها» إلى «المحاسب عليها» دون فقدان السجل.</p>
        ${unpaidStudents.length ? `
          <div style="display:flex;flex-direction:column;gap:7px;">
            ${unpaidStudents.map(s => `
              <div class="settle-row">
                <div>
                  <strong style="font-size:0.9rem;">${esc(s.name)}</strong>
                  <div class="field-hint">غير المحاسب عليها: ${fmtSignedHtml(s.unpaid)} حصة</div>
                </div>
                <div style="display:flex;align-items:center;gap:6px;">
                  <span class="field-hint">تسوية:</span>
                  <input type="number" min="0" value="${s.unpaid > 0 ? s.unpaid : 0}" class="settle-input" data-settle-sid="${esc(s.id)}" />
                </div>
              </div>
            `).join("")}
          </div>
          <input id="settle-note-input" type="text" class="text-input" placeholder="ملاحظة التسوية (مثال: تم التحويل بتاريخ اليوم)…" />
          <div id="settle-summary-preview" class="field-hint" style="font-weight:800;color:var(--emerald-900);"></div>
          <div class="form-grid-2">
            <button type="button" id="btn-exec-settle-custom" class="btn btn-primary">✅ تنفيذ التسوية المحددة</button>
            <button type="button" id="btn-exec-settle-all" class="btn btn-gold">تصفير كامل غير المحاسب (${teacher.totalUnpaid})</button>
          </div>
        ` : `<p class="field-hint">لا توجد حصص غير محاسب عليها حالياً لهذا المعلم ✅</p>`}
      </div>
    ` : "";

    const studentsHtml = (teacher.students || []).map((s, i) => `
      <div class="admin-student-row" data-adm-sid="${esc(s.id)}">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;margin-bottom:6px;">${renderLastSessionBadgeHtml(s)}${renderAllDatesBtnHtml(s, "data-adm-dates-stu")}</div>
        <div class="form-grid-2">
          <div>
            <label class="field-hint">اسم الطالب (${i + 1})</label>
            <input type="text" class="text-input" data-f="name" value="${esc(s.name)}" />
          </div>
          <div>
            <label class="field-hint">البرنامج الأسبوعي</label>
            <select class="select-input" data-f="schedule">
              ${(SCHEDULES.includes(s.schedule) ? SCHEDULES : [s.schedule, ...SCHEDULES])
                .map(sc => `<option value="${esc(sc)}" ${sc === s.schedule ? "selected" : ""}>${esc(sc)}</option>`).join("")}
            </select>
          </div>
        </div>
        <div class="form-grid-2">
          <div>
            <label class="field-hint">نوع الحصة</label>
            <select class="select-input" data-f="sessionType">
              ${allSessionTypeOptions(s.sessionType)
                .map(tp => `<option value="${esc(tp)}" ${(s.sessionType || "قرآن ٣٠ دقيقة") === tp ? "selected" : ""}>${esc(sessionTypeOptionLabel(tp))}</option>`).join("")}
            </select>
          </div>
          <div>
            <label class="field-hint">حالة الاشتراك (للإدارة)</label>
            <select class="select-input" data-f="subscriptionStatus">
              ${SUB_STATUSES.map(st => `<option value="${esc(st)}" ${(s.subscriptionStatus || "نشط") === st ? "selected" : ""}>${esc(st)}</option>`).join("")}
            </select>
          </div>
        </div>
        <div class="form-grid-2" style="background:#FFFBEB;border:1px solid #FDE68A;border-radius:10px;padding:7px 9px;">
          <div>
            <label class="field-hint" style="color:#92400E;font-weight:700;">⭐ سعر خاص للحصة (د)</label>
            <input type="text" inputmode="decimal" dir="ltr" class="text-input" data-f="customRate" placeholder="افتراضي (حسب النوع)" value="${s.customRate ? esc(String(s.customRate)) : ""}" />
          </div>
          <div>
            <label class="field-hint" style="color:#92400E;font-weight:700;">🔁 دورة المحاسبة (عدد الحصص)</label>
            <input type="number" min="1" max="100" dir="ltr" class="text-input" data-f="customCycle" placeholder="افتراضي (مثلاً: 9)" value="${s.customCycle ? esc(String(s.customCycle)) : ""}" />
          </div>
        </div>
        <div class="admin-student-nums cols-4">
          <div class="num-field">
            <label>العدد الكلي</label>
            <input type="number" readonly data-f="total" value="${s.total}" />
          </div>
          <div class="num-field">
            <label>المحاسب عليها</label>
            <input type="number" min="0" data-f="paid" value="${s.paid}" />
          </div>
          <div class="num-field">
            <label>غير المحاسب عليها</label>
            <input type="number" min="-1000" dir="ltr" data-f="unpaid" value="${s.unpaid}" />
          </div>
          <div class="num-field">
            <label>حصص اليوم</label>
            <input type="number" min="0" max="5" data-f="todayCount" value="${s.todayCount}" />
          </div>
        </div>
        <input type="text" class="note-input-sm" data-f="note" placeholder="ملاحظة الطالب…" value="${esc(s.note || "")}" />
        ${s.log && s.log.length ? `
          <div class="history-dates">
            ${[...s.log].reverse().slice(0, 10).map(d => `<span class="date-tag ${d === state.today ? "is-today" : ""}">${esc(d)}</span>`).join("")}
          </div>
        ` : ""}
        <div style="display:flex;gap:8px;justify-content:space-between;flex-wrap:wrap;align-items:center;">
          <div style="display:flex;gap:7px;flex-wrap:wrap;align-items:center;">
            <button type="button" class="btn btn-primary btn-sm" data-save-student="${esc(s.id)}">💾 حفظ</button>
            ${s.status !== "transferred"
              ? `<button type="button" class="btn btn-soft-gold btn-sm" data-transfer-student="${esc(s.id)}">🔄 نقل</button>`
              : `<span class="pill-tag gold">🔄 منقول (بانتظار التسوية)</span>`
            }
          </div>
          <button type="button" class="btn btn-soft-red btn-sm" data-del-student="${esc(s.id)}">حذف</button>
        </div>
      </div>
    `).join("");

    openModal(`
      <div class="modal-head">
        <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap;">
          <h2 style="margin:0;">📋 ${esc(teacher.name)}</h2>
          ${renderKpiPillHtml(teacher.kpi, { clickable: true, teacherId: teacher.id })}
        </div>
        <button type="button" class="modal-close" data-close-modal aria-label="إغلاق">×</button>
      </div>
      <div class="modal-body">
        <div class="panel-card" style="display:flex;flex-direction:column;gap:9px;">
          <div class="field-label"><span>🔗 رابط المعلم السري الخاص</span></div>
          <div class="link-box">${esc(link)}</div>
          <div style="display:flex;gap:7px;flex-wrap:wrap;">
            <button type="button" id="m-copy-link" class="btn btn-outline btn-sm">🔗 نسخ الرابط</button>
            <button type="button" id="m-wa-link" class="btn btn-soft-green btn-sm">💬 إرسال واتساب</button>
            <a href="${esc(link)}" target="_blank" rel="noopener" class="btn btn-outline btn-sm">👁️ فتح كمعلم</a>
            <button type="button" id="m-pdf" class="btn btn-outline btn-sm">📄 PDF مدقّق</button>
            <button type="button" id="m-toggle-settle" class="btn btn-gold btn-sm">💰 تسوية / تصفير الراتب</button>
          </div>
        </div>

        ${settlePanelHtml}

        <div class="panel-card" style="display:flex;flex-direction:column;gap:10px;">
          <strong style="color:var(--emerald-900);">بيانات المعلم / المعلمة</strong>
          <div class="form-grid-2">
            <div>
              <label class="field-hint">الاسم</label>
              <input id="m-t-name" class="text-input" type="text" value="${esc(teacher.name)}" />
            </div>
            <div>
              <label class="field-hint">القسم</label>
              <select id="m-t-gender" class="select-input">
                <option value="male" ${teacher.gender === "male" ? "selected" : ""}>المعلمون</option>
                <option value="female" ${teacher.gender === "female" ? "selected" : ""}>المعلمات</option>
              </select>
            </div>
          </div>
          <div class="form-grid-2">
            <div>
              <label class="field-hint">رقم الهاتف (واتساب)</label>
              <input id="m-t-phone" class="text-input" dir="ltr" type="tel" value="${esc(teacher.phone || "")}" placeholder="078xxxxxxx" />
            </div>
            <div>
              <label class="field-hint">الرمز السري (PIN)</label>
              <input id="m-t-pin" class="text-input" dir="ltr" inputmode="numeric" maxlength="6" type="text" value="${esc(teacher.pin || "")}" placeholder="بلا رمز" />
            </div>
          </div>
          <div>
            <label class="field-hint">رقم الكليك / المحفظة</label>
            <input id="m-t-cliq" class="text-input" type="text" value="${esc(teacher.cliq || "")}" />
          </div>
          <div>
            <label class="field-hint">ملاحظات عامة</label>
            <textarea id="m-t-note" class="textarea-input" style="min-height:66px;">${esc(teacher.generalNote || "")}</textarea>
          </div>
          <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;">
            <button type="button" id="m-save-teacher-info" class="btn btn-primary btn-sm">💾 حفظ بيانات المعلم</button>
            <button type="button" id="m-delete-teacher" class="btn btn-soft-red btn-sm">🗑️ حذف المعلم</button>
          </div>
        </div>

        <div class="panel-card" style="display:flex;flex-direction:column;gap:10px;">
          <strong style="color:var(--emerald-900);">＋ إضافة طالب جديد لهذا الكشف</strong>
          <div class="form-grid-2">
            <input id="m-add-sname" class="text-input" type="text" placeholder="اسم الطالب الجديد…" />
            <select id="m-add-ssched" class="select-input">
              ${SCHEDULES.map(sc => `<option value="${esc(sc)}" ${sc === "حصتان/أسبوع" ? "selected" : ""}>${esc(sc)}</option>`).join("")}
            </select>
          </div>
          <div class="form-grid-2">
            <input id="m-add-stotal" class="text-input" type="number" min="0" placeholder="العدد الكلي للحصص (٠)" />
            <input id="m-add-spaid" class="text-input" type="number" min="0" placeholder="المحاسب عليها (٠)" />
          </div>
          <button type="button" id="m-btn-add-student" class="btn btn-outline">＋ إضافة الطالب للكشف</button>
        </div>

        <div class="section-bar">
          <h3 class="section-title">الطلاب (${teacher.studentCount})</h3>
          <span class="field-hint">الكلي: ${teacher.totalSessions} · غير محاسب: ${teacher.totalUnpaid}</span>
        </div>

        <div style="display:flex;flex-direction:column;gap:10px;">
          ${studentsHtml || `<div class="empty-state">لا يوجد طلاب حالياً.</div>`}
        </div>
      </div>
    `);

    // Bind Modal Events
    $modalRoot.querySelectorAll("[data-adm-dates-stu]").forEach(btn => {
      btn.addEventListener("click", () => {
        openStudentDatesModal(btn.dataset.admDatesStu, teacher, "adminTeacherModal");
      });
    });
    $modalRoot.querySelectorAll("[data-open-kpi-board]").forEach(btn => {
      btn.addEventListener("click", () => openAdminKpiBoardModal(btn.dataset.openKpiBoard || ""));
    });
    document.getElementById("m-copy-link").addEventListener("click", () => copyText(link));
    document.getElementById("m-wa-link").addEventListener("click", () => openWhatsAppShare(teacher));
    document.getElementById("m-pdf").addEventListener("click", () => triggerPdfExport(teacher));
    document.getElementById("m-toggle-settle").addEventListener("click", () => {
      state.showSettlePanel = !state.showSettlePanel;
      renderAdminTeacherModal(teacher);
    });

    const closeSettle = document.getElementById("btn-close-settle");
    if (closeSettle) {
      closeSettle.addEventListener("click", () => {
        state.showSettlePanel = false;
        renderAdminTeacherModal(teacher);
      });
    }

    const updateSettlePreview = () => {
      const prevEl = document.getElementById("settle-summary-preview");
      if (!prevEl) return;
      let total = 0, estJd = 0;
      const stMap = new Map((teacher.students || []).map(x => [x.id, x]));
      $modalRoot.querySelectorAll("[data-settle-sid]").forEach(inp => {
        const cnt = Math.max(0, parseInt(inp.value, 10) || 0);
        total += cnt;
        const stObj = stMap.get(inp.dataset.settleSid);
        estJd += cnt * getClientSessionRate(stObj?.sessionType, stObj, teacher);
      });
      prevEl.textContent = `إجمالي الحصص المحددة للتسوية: ${total} حصة (تقديري: ${(Math.round(estJd * 100) / 100)} دينار)`;
    };
    $modalRoot.querySelectorAll("[data-settle-sid]").forEach(inp => inp.addEventListener("input", updateSettlePreview));
    updateSettlePreview();

    const execCustom = document.getElementById("btn-exec-settle-custom");
    if (execCustom) {
      execCustom.addEventListener("click", async () => {
        const settlements = [];
        $modalRoot.querySelectorAll("[data-settle-sid]").forEach(inp => {
          settlements.push({ studentId: inp.dataset.settleSid, payCount: Math.max(0, parseInt(inp.value, 10) || 0) });
        });
        const note = (document.getElementById("settle-note-input")?.value || "").trim();
        try {
          const res = await apiFetch("/api/admin/teacher/settle", {
            method: "POST",
            body: { teacherId: teacher.id, expectedSettlementCount: teacher.settlementCount ?? teacher.settlements?.length, settlements, note },
          });
          state.showSettlePanel = false;
          toast(`✅ تمت تسوية ${res.settledSessions} حصة بنجاح`);
          await refreshAdminData(true);
        } catch (err) {
          toast(err.message, true);
        }
      });
    }

    const execAll = document.getElementById("btn-exec-settle-all");
    if (execAll) {
      execAll.addEventListener("click", async () => {
        if (!confirm(`هل أنت متأكد من تصفير جميع الحصص غير المحاسب عليها (${teacher.totalUnpaid} حصة) ونقلها للمحاسب عليها؟`)) return;
        const note = (document.getElementById("settle-note-input")?.value || "").trim();
        try {
          const res = await apiFetch("/api/admin/teacher/settle", {
            method: "POST",
            body: { teacherId: teacher.id, expectedSettlementCount: teacher.settlementCount ?? teacher.settlements?.length, settleAll: true, note },
          });
          state.showSettlePanel = false;
          toast(`✅ تم تصفير ${res.settledSessions} حصة بنجاح`);
          await refreshAdminData(true);
        } catch (err) {
          toast(err.message, true);
        }
      });
    }

    document.getElementById("m-save-teacher-info").addEventListener("click", async () => {
      try {
        await apiFetch("/api/admin/teacher/upsert", {
          method: "POST",
          body: {
            id: teacher.id,
            name: document.getElementById("m-t-name").value.trim(),
            gender: document.getElementById("m-t-gender").value,
            phone: (document.getElementById("m-t-phone")?.value || "").trim(),
            pin: (document.getElementById("m-t-pin")?.value || "").trim(),
            cliq: document.getElementById("m-t-cliq").value.trim(),
            generalNote: document.getElementById("m-t-note").value.trim(),
          },
        });
        toast("✅ تم حفظ بيانات المعلم");
        await refreshAdminData(true);
      } catch (err) {
        toast(err.message, true);
      }
    });

    document.getElementById("m-delete-teacher").addEventListener("click", async () => {
      if (!confirm(`هل تريد حذف كشف «${teacher.name}» بالكامل؟ لا يمكن التراجع عن هذه الخطوة.`)) return;
      try {
        await apiFetch("/api/admin/teacher/delete", { method: "POST", body: { id: teacher.id } });
        closeModal();
        toast("✅ تم حذف الكشف");
        await refreshAdminData(true);
      } catch (err) {
        toast(err.message, true);
      }
    });

    document.getElementById("m-btn-add-student").addEventListener("click", async () => {
      const name = document.getElementById("m-add-sname").value.trim();
      if (!name) {
        toast("يرجى كتابة اسم الطالب", true);
        return;
      }
      const schedule = document.getElementById("m-add-ssched").value;
      const paid = parseInt(document.getElementById("m-add-spaid").value, 10) || 0;
      const totalIn = parseInt(document.getElementById("m-add-stotal").value, 10) || 0;
          const unpaid = totalIn - paid;
      try {
        await apiFetch("/api/admin/student/upsert", {
          method: "POST",
          body: { teacherId: teacher.id, student: { name, schedule, paid, unpaid } },
        });
        toast(`✅ تمت إضافة الطالب ${name}`);
        await refreshAdminData(true);
      } catch (err) {
        toast(err.message, true);
      }
    });

    $modalRoot.querySelectorAll("[data-save-student]").forEach(btn => {
      btn.addEventListener("click", async () => {
        const sid = btn.dataset.saveStudent;
        const row = $modalRoot.querySelector(`.admin-student-row[data-adm-sid="${CSS.escape(sid)}"]`);
        if (!row) return;
        const original = teacher.students.find(s => s.id === sid);
        const payload = {
          id: sid,
          expectedBalance: { paid: original.paid, unpaid: original.unpaid },
          name: row.querySelector("[data-f='name']").value.trim(),
          schedule: row.querySelector("[data-f='schedule']").value,
          sessionType: row.querySelector("[data-f='sessionType']")?.value || "قرآن ٣٠ دقيقة",
          customRate: row.querySelector("[data-f='customRate']")?.value.trim() || null,
          customCycle: row.querySelector("[data-f='customCycle']")?.value.trim() || null,
          paid: parseInt(row.querySelector("[data-f='paid']").value, 10) || 0,
          unpaid: parseInt(row.querySelector("[data-f='unpaid']").value, 10) || 0,
          todayCount: parseInt(row.querySelector("[data-f='todayCount']").value, 10) || 0,
          subscriptionStatus: row.querySelector("[data-f='subscriptionStatus']").value,
          note: row.querySelector("[data-f='note']").value.trim(),
        };
        try {
          await apiFetch("/api/admin/student/upsert", {
            method: "POST",
            body: { teacherId: teacher.id, student: payload },
          });
          toast("✅ تم حفظ تعديلات الطالب");
          await refreshAdminData(true);
        } catch (err) {
          toast(err.message, true);
        }
      });
    });

    $modalRoot.querySelectorAll("[data-transfer-student]").forEach(btn => {
      btn.addEventListener("click", () => {
        const sid = btn.dataset.transferStudent;
        const st = (teacher.students || []).find(x => x.id === sid);
        if (st) openTransferStudentModal(teacher, st);
      });
    });

    $modalRoot.querySelectorAll("[data-del-student]").forEach(btn => {
      btn.addEventListener("click", async () => {
        const sid = btn.dataset.delStudent;
        if (!confirm("هل تريد حذف هذا الطالب من الكشف؟")) return;
        try {
          await apiFetch("/api/admin/student/delete", {
            method: "POST",
            body: { teacherId: teacher.id, studentId: sid },
          });
          toast("✅ تم حذف الطالب");
          await refreshAdminData(true);
        } catch (err) {
          toast(err.message, true);
        }
      });
    });
  }



  async function confirmAdminDeleteStudent(teacher, student, onAfter) {
    if (!teacher || !student) return;
    const unp = Number(student.unpaid) || 0;
    const msg = unp === 0
      ? `حساب الطالب «${student.name}» متصفّر (٠ حصص غير محاسب عليها).\nهل تريد حذفه من جدول ${teacher.name} نهائياً؟ (يمكن استعادته من سلة المحذوفات)`
      : `⚠️ تنبيه: للطالب «${student.name}» رصيد غير محاسب عليه (${unp} حصة) عند ${teacher.name}.\nهل أنت متأكد من حذفه بدلاً من نقله؟`;
    if (!confirm(msg)) return;
    try {
      const res = await apiFetch("/api/admin/student/delete", {
        method: "POST",
        body: { teacherId: teacher.id, studentId: student.id },
      });
      toast(`🗑️ تم حذف الطالب «${student.name}» من جدول ${teacher.name}`);
      if (state.directorFull && state.directorFull.id === teacher.id && res.teacher) {
        state.directorFull = res.teacher;
      }
      await refreshAdminData(true);
      if (typeof onAfter === "function") onAfter(res.teacher);
    } catch (err) {
      toast(err.message || "تعذّر حذف الطالب", true);
    }
  }

  function openStudentLookupModal(initialQuery = "") {
    openModal(`
      <div class="modal-head" style="background:linear-gradient(135deg,#0A3A2C 0%,#146951 100%);border-bottom:3px solid #D4AF37;">
        <div>
          <h3 class="modal-title" style="color:#fff;">🎓 بحث سريع عن طالب — عند أي معلم؟</h3>
          <div class="field-hint" style="color:#D7EFE6;">ابحث في جميع طلاب الأكاديمية (${state.adminSummary?.totalStudents || 1280}+ طالب) فوراً</div>
        </div>
        <button type="button" class="icon-close" data-close-modal aria-label="إغلاق">✕</button>
      </div>
      <div class="modal-body" style="padding:14px;display:flex;flex-direction:column;gap:12px;">
        <div style="display:flex;gap:8px;">
          <input
            type="search"
            id="stu-lookup-input"
            class="text-input"
            style="flex:1;font-size:15px;font-weight:700;"
            placeholder="اكتب اسم الطالب أو جزء منه (مثال: سلطان قمحاوي)…"
            value="${esc(initialQuery)}"
            autocomplete="off"
          />
          <button type="button" id="stu-lookup-go" class="btn btn-primary btn-sm" style="white-space:nowrap;">🔍 بحث</button>
        </div>
        <div id="stu-lookup-results" style="display:flex;flex-direction:column;gap:9px;min-height:110px;max-height:58vh;overflow-y:auto;">
          <div class="field-hint" style="text-align:center;padding:22px 10px;">اكتب حرفين على الأقل للبحث الفوري في جداول جميع المعلمين والمعلمات 🌿</div>
        </div>
      </div>
      <div class="modal-foot">
        <button type="button" class="btn btn-outline btn-sm" data-close-modal>إغلاق</button>
      </div>
    `);

    const inp = document.getElementById("stu-lookup-input");
    const box = document.getElementById("stu-lookup-results");
    let timer = null;
    let lastReq = 0;

    async function runSearch() {
      const q = (inp?.value || "").trim();
      if (q.length < 2) {
        box.innerHTML = `<div class="field-hint" style="text-align:center;padding:22px 10px;">اكتب حرفين على الأقل للبحث الفوري في جداول جميع المعلمين والمعلمات 🌿</div>`;
        return;
      }
      const reqId = ++lastReq;
      box.innerHTML = `<div class="field-hint" style="text-align:center;padding:22px 10px;">⏳ جارٍ البحث في جميع الجداول عن «${esc(q)}»…</div>`;
      try {
        const res = await apiFetch(`/api/admin/student-search?q=${encodeURIComponent(q)}`);
        if (reqId !== lastReq) return;
        const rows = res.results || [];
        if (!rows.length) {
          box.innerHTML = `<div class="empty-state" style="padding:20px;">لم يتم العثور على أي طالب مطابق لـ «${esc(q)}»</div>`;
          return;
        }
        box.innerHTML = `
          <div style="font-size:12px;font-weight:800;color:#0D4A3A;">✅ تم العثور على ${res.totalMatched} نتيجة:</div>
          ${rows.map(r => {
            const roleBadge = r.teacherGender === "female" ? "👩‍🏫 المعلمة" : "👨‍🏫 المعلم";
            const unpColor = r.unpaid < 0 ? "#1D4ED8" : (r.unpaid === 0 ? "#059669" : "#B45309");
            return `
              <div class="stu-lookup-card">
                <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;flex-wrap:wrap;">
                  <div>
                    <div style="font-size:15px;font-weight:900;color:#0F2B23;">🎓 ${esc(r.studentName)}</div>
                    <div style="font-size:13px;font-weight:800;color:#0D4A3A;margin-top:2px;">${roleBadge}: ${esc(r.teacherName)}</div>
                    <div class="field-hint" style="margin-top:2px;">${esc(r.schedule)} · ${esc(r.subscriptionStatus)}${r.note ? ` · 📝 ${esc(r.note)}` : ""}</div>
                  </div>
                  <div style="display:flex;gap:5px;flex-wrap:wrap;font-size:12px;font-weight:800;">
                    <span class="pill-tag muted">الكلي: ${r.total}</span>
                    <span class="pill-tag green">محاسب: ${r.paid}</span>
                    <span class="pill-tag gold" style="color:${unpColor};">غير محاسب: ${r.unpaid}</span>
                  </div>
                </div>
                <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;">
                  <button type="button" class="fs-dates-btn" style="padding:5px 10px;font-size:12px;" data-sl-dates="${esc(r.teacherId)}" data-sl-sid="${esc(r.studentId)}">📅 كل التواريخ</button>
                  <button type="button" class="btn btn-primary btn-sm" data-sl-open="${esc(r.teacherId)}">📊 كشف المعلم</button>
                  <button type="button" class="btn btn-gold btn-sm" data-sl-transfer="${esc(r.teacherId)}" data-sl-sid="${esc(r.studentId)}">🔄 نقل الطالب</button>
                  <button type="button" class="btn btn-outline btn-sm" style="color:#B42318;border-color:#FECACA;" data-sl-del="${esc(r.teacherId)}" data-sl-sid="${esc(r.studentId)}">🗑️ ${r.unpaid === 0 ? "حذف (متصفّر)" : "حذف"}</button>
                </div>
              </div>
            `;
          }).join("")}
        `;
        box.querySelectorAll("[data-sl-dates]").forEach(btn => {
          btn.addEventListener("click", async () => {
            const tSum = (state.adminTeachers || []).find(x => x.id === btn.dataset.slDates);
            if (!tSum) return;
            const full = await ensureFullTeacher(tSum);
            openStudentDatesModal(btn.dataset.slSid, full, false);
          });
        });
        box.querySelectorAll("[data-sl-open]").forEach(btn => {
          btn.addEventListener("click", async () => {
            const tSum = (state.adminTeachers || []).find(x => x.id === btn.dataset.slOpen);
            if (!tSum) return;
            const full = await ensureFullTeacher(tSum);
            openFullSheetModal(full);
          });
        });
        box.querySelectorAll("[data-sl-transfer]").forEach(btn => {
          btn.addEventListener("click", async () => {
            const tSum = (state.adminTeachers || []).find(x => x.id === btn.dataset.slTransfer);
            if (!tSum) return;
            const full = await ensureFullTeacher(tSum);
            const stu = (full.students || []).find(x => x.id === btn.dataset.slSid);
            if (stu) openTransferStudentModal(full, stu);
          });
        });
        box.querySelectorAll("[data-sl-del]").forEach(btn => {
          btn.addEventListener("click", async () => {
            const tSum = (state.adminTeachers || []).find(x => x.id === btn.dataset.slDel);
            if (!tSum) return;
            const full = await ensureFullTeacher(tSum);
            const stu = (full.students || []).find(x => x.id === btn.dataset.slSid);
            if (stu) confirmAdminDeleteStudent(full, stu, () => runSearch());
          });
        });
      } catch (err) {
        if (reqId !== lastReq) return;
        box.innerHTML = `<div class="empty-state" style="color:#B42318;">${esc(err.message || "تعذّر البحث")}</div>`;
      }
    }

    inp?.addEventListener("input", () => {
      clearTimeout(timer);
      timer = setTimeout(runSearch, 300);
    });
    inp?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); clearTimeout(timer); runSearch(); }
    });
    document.getElementById("stu-lookup-go")?.addEventListener("click", () => { clearTimeout(timer); runSearch(); });
    setTimeout(() => inp?.focus(), 60);
    if ((initialQuery || "").trim().length >= 2) runSearch();
  }

  function openTransferStudentModal(fromTeacher, student) {
    const others = (state.adminTeachers || [])
      .filter(t => t.id !== fromTeacher.id)
      .slice()
      .sort((x, y) => (x.name || "").localeCompare(y.name || "", "ar"));
    const curTotal = (Number(student.paid) || 0) + (Number(student.unpaid) || 0);
    const isZero = (Number(student.unpaid) || 0) === 0;
    let selectedTeacherId = "";

    function getFilteredTeachers(rawQ = "") {
      const qRaw = String(rawQ || "").trim();
      const qn = normAr(qRaw);
      if (!qn) return others;
      const scored = [];
      for (const t of others) {
        const nameNorm = normAr(t.name);
        const words = nameNorm.split(/\s+/).filter(Boolean);
        let rank = 99;
        if (nameNorm.startsWith(qn)) rank = 0;
        else if (words.some(w => w.startsWith(qn))) rank = 1;
        else if (nameNorm.includes(qn)) rank = 2;
        else if (qRaw && String(t.phone || "").includes(qRaw)) rank = 3;
        if (rank < 99) scored.push({ t, rank });
      }
      scored.sort((a, b) => {
        if (a.rank !== b.rank) return a.rank - b.rank;
        return (a.t.name || "").localeCompare(b.t.name || "", "ar");
      });
      return scored.map(x => x.t);
    }

    function buildResultsHtml(list) {
      if (!list.length) {
        return `<div class="tr-empty-res">لا توجد نتائج مطابقة — جرّب كتابة حرف آخر من الاسم</div>`;
      }
      return list.map(t => {
        const isFemale = t.gender === "female";
        const icon = isFemale ? "👩‍🏫" : "👨‍🏫";
        const isSel = t.id === selectedTeacherId;
        return `
          <button type="button" class="tr-teacher-item${isSel ? " selected" : ""}" data-tr-teacher-id="${esc(t.id)}">
            <span class="tr-teacher-main">
              <span class="tr-teacher-icon" aria-hidden="true">${icon}</span>
              <span class="tr-teacher-name">${esc(t.name)}</span>
            </span>
            <span class="tr-teacher-meta">
              <span class="tr-teacher-count">(${t.studentCount || 0})</span>
              ${isSel ? `<span class="tr-teacher-check" aria-hidden="true">✓</span>` : ""}
            </span>
          </button>
        `;
      }).join("");
    }

    openModal(`
      <div class="modal-head">
        <h2>🔄 نقل طالب</h2>
        <button type="button" class="modal-close" data-close-modal aria-label="إغلاق">×</button>
      </div>
      <div class="modal-body tr-modal-body">
        <div class="panel-card tr-student-summary">
          <div class="tr-student-row">
            <strong class="tr-student-name">🎓 ${esc(student.name)}</strong>
            <span class="pill-tag gold">الكلي: ${curTotal} · محاسب: ${student.paid || 0} · غير محاسب: ${student.unpaid || 0}</span>
          </div>
          <div class="field-hint">الحالي: <strong>${esc(fromTeacher.name)}</strong> (${fromTeacher.gender === "female" ? "معلمة" : "معلم"})${student.schedule ? ` • ${esc(student.schedule)}` : ""}</div>
        </div>

        <div class="panel-card tr-search-card">
          <label class="field-label tr-search-label" for="tr-teacher-filter">🔎 اختر المعلم أو المعلمة المنقول إليه:</label>
          <input
            type="search"
            id="tr-teacher-filter"
            class="text-input tr-search-input"
            placeholder="🔎 اكتب أول حرف من اسم المعلم أو المعلمة..."
            autocomplete="off"
            autocorrect="off"
            spellcheck="false"
          />

          <div id="tr-selected-banner" class="tr-selected-banner" hidden></div>

          <div class="tr-results-meta" id="tr-results-meta">جميع المعلمين والمعلمات (${others.length})</div>
          <div id="tr-teacher-results" class="tr-teacher-results" role="listbox" aria-label="قائمة المعلمين والمعلمات">
            ${buildResultsHtml(others)}
          </div>
        </div>

        <div class="tr-rule-pill">
          ${isZero
            ? `ℹ️ حساب الطالب متصفّر (٠) — ينتقل للجديد برصيد (٠) ويُزال من المعلم السابق تلقائياً.`
            : `ℹ️ يبقى الطالب عند المعلم السابق بحالة «متوقف نهائياً» إذا له حصص حتى التسوية، وينتقل للجديد برصيد (٠).`
          }
        </div>

        <div class="tr-note-wrap">
          <input
            id="tr-fin-note"
            type="text"
            class="text-input tr-note-input"
            placeholder="ملاحظة اختيارية (تظهر عند المعلم الجديد وفي سجل التنقلات)…"
          />
        </div>
      </div>
      <div class="modal-foot">
        <button type="button" id="btn-confirm-transfer" class="btn btn-primary" style="flex:1;font-weight:900;" disabled>🔄 تأكيد النقل الآن</button>
        <button type="button" id="btn-back-to-teacher" class="btn btn-outline">رجوع</button>
      </div>
    `);

    const filtIn = document.getElementById("tr-teacher-filter");
    const resultsEl = document.getElementById("tr-teacher-results");
    const metaEl = document.getElementById("tr-results-meta");
    const bannerEl = document.getElementById("tr-selected-banner");
    const confirmBtn = document.getElementById("btn-confirm-transfer");

    function updateSelectedUi() {
      const picked = selectedTeacherId ? others.find(t => t.id === selectedTeacherId) : null;
      if (picked) {
        const icon = picked.gender === "female" ? "👩‍🏫" : "👨‍🏫";
        bannerEl.hidden = false;
        bannerEl.innerHTML = `
          <span class="tr-selected-text">✅ المختار للنقل: ${icon} <strong>${esc(picked.name)}</strong></span>
          <button type="button" id="tr-clear-selection" class="tr-change-btn">تغيير</button>
        `;
        confirmBtn.disabled = false;
        bannerEl.querySelector("#tr-clear-selection")?.addEventListener("click", () => {
          selectedTeacherId = "";
          updateSelectedUi();
          renderResults();
          filtIn?.focus();
        });
      } else {
        bannerEl.hidden = true;
        bannerEl.innerHTML = "";
        confirmBtn.disabled = true;
      }
    }

    function renderResults() {
      const q = filtIn ? filtIn.value : "";
      const matched = getFilteredTeachers(q);
      if (metaEl) {
        metaEl.textContent = q.trim()
          ? `نتائج البحث: ${matched.length} من ${others.length}`
          : `جميع المعلمين والمعلمات (${others.length})`;
      }
      if (resultsEl) {
        resultsEl.innerHTML = buildResultsHtml(matched);
      }
    }

    resultsEl?.addEventListener("click", e => {
      const btn = e.target.closest("[data-tr-teacher-id]");
      if (!btn) return;
      selectedTeacherId = btn.getAttribute("data-tr-teacher-id") || "";
      updateSelectedUi();
      renderResults();
    });

    filtIn?.addEventListener("input", () => {
      renderResults();
    });

    setTimeout(() => {
      try { filtIn?.focus(); } catch {}
    }, 60);

    document.getElementById("btn-back-to-teacher").addEventListener("click", () => {
      openFullSheetModal(fromTeacher);
    });

    confirmBtn.addEventListener("click", async () => {
      const toTeacherId = selectedTeacherId;
      const financialNote = (document.getElementById("tr-fin-note")?.value || "").trim();

      if (!toTeacherId) {
        toast("يرجى اختيار المعلم أو المعلمة المنقول إليه", true);
        filtIn?.focus();
        return;
      }
      confirmBtn.disabled = true;
      confirmBtn.textContent = "⏳ جارٍ تنفيذ النقل…";
      try {
        const res = await apiFetch("/api/admin/student/transfer", {
          method: "POST",
          body: {
            fromTeacherId: fromTeacher.id,
            studentId: student.id,
            toTeacherId,
            carryAccount: false,
            keepOldRecord: true,
            financialNote,
          },
        });
        const msg = !isZero
          ? `✅ تم نقل «${student.name}» إلى ${res.transfer.toTeacherName} برصيد (٠) وبقي «متوقف نهائياً» عند ${fromTeacher.name} حتى التسوية`
          : `✅ تم نقل الطالب «${student.name}» إلى ${res.transfer.toTeacherName} بنجاح`;
        toast(msg);
        closeModal();
        await refreshAdminData(true);
      } catch (err) {
        toast(err.message || "تعذّر إتمام النقل", true);
        confirmBtn.disabled = false;
        confirmBtn.textContent = "🔄 تأكيد النقل الآن";
      }
    });
  }

  // Warn before leaving if teacher has unsaved changes
  window.addEventListener("beforeunload", e => {
    if (state.mode === "teacher" && state.dirty) {
      e.preventDefault();
      e.returnValue = "";
    }
  });

  // =========================================================================
  // BOOTSTRAP
  // =========================================================================
  async function boot() {
    // CLIENT_07 — apply the owner's saved branding first so every portal opens
    // with the configured name/colours/logo (public, non-sensitive endpoint).
    await loadPublicConfig();
    if (ADMIN_TOKEN) {
      try {
        try {
          const nav = JSON.parse(localStorage.getItem("iqra_admin_nav_v113") || "null");
          if (nav && (Date.now() - (nav.at || 0)) < 1800000) {
            if (nav.tab) state.adminTab = nav.tab;
            if (nav.bkt) state.adminPayBucket = nav.bkt;
          }
        } catch {}
        await refreshAdminData(true);
        try { await loadPlatformSettings(); renderAdminView(); } catch (_) {}
        try {
          const pend = JSON.parse(localStorage.getItem("iqra_pending_settle_v113") || "null");
          if (pend && pend.id && (Date.now() - (pend.at || 0)) < 1200000) {
            const tSummary = (state.adminTeachers || []).find(x => x.id === pend.id);
            const curM = (state.today || "").slice(0, 7);
            if (tSummary && tSummary.lastPaidMonth !== curM) {
              const fullT = await ensureFullTeacher(tSummary);
              if (fullT) openAdminAutoSettleModal(fullT);
            } else {
              localStorage.removeItem("iqra_pending_settle_v113");
            }
          }
        } catch {}
        return;
      } catch (err) {
        if (err.status === 401) {
          renderAdminLoginScreen();
          return;
        }
        renderLockScreen(err.status === 403 ? "رابط الإدارة غير صالح أو غير مصرّح به." : err.message);
        return;
      }
    }

    if (TEACHER_TOKEN) {
      try {
        const res = await apiFetch("/api/teacher");
        state.today = res.today;
        state.todayLabel = res.todayLabel;
        state.weekStart = res.weekStart;
        applyExceptionConfig(res.exceptions);
        applyLessonCatalog(res.lessonCatalog);
        state.teacher = res.teacher;
        if (res.pinLocked || res.teacher?.pinLocked) {
          renderPinUnlockGate(res.teacher);
          return;
        }
        try { localStorage.setItem("iqra_teacher_saved", JSON.stringify({ token: TEACHER_TOKEN, name: res.teacher.name })); } catch (_) {}
        renderTeacherView();
        setTimeout(() => maybeShowTeacherSettlementCelebration(state.teacher), 250);
        // Support print-preview query param for automated print verification
        if (params.get("printPreview") === "1") {
          buildPrintSheet(state.teacher);
          document.body.classList.add("print-preview-mode");
        }
        return;
      } catch (err) {
        renderLockScreen(err.status === 403 ? "الرابط غير صالح أو تم تحديثه — يرجى التواصل مع إدارة الأكاديمية." : err.message);
        return;
      }
    }

    if (SNAP_PARAM) {
      try {
        const res = await apiFetch(`/api/public/snapshot?id=${encodeURIComponent(SNAP_PARAM)}`);
        renderSnapshotView(res.snapshot);
      } catch (err) {
        renderLockScreen(err.message || "رابط الكشف غير صالح أو لم يعد متوفراً.");
      }
      return;
    }

    if (JOIN_PARAM) {
      renderJoinScreen(JOIN_PARAM === "female" ? "female" : (JOIN_PARAM === "male" ? "male" : ""));
      return;
    }

    // If opened from installed Home Screen icon at bare "/" and teacher previously logged in, auto-open their sheet!
    let savedHomeTok = "";
    try {
      savedHomeTok = localStorage.getItem("iqra_teacher_token") || "";
      if (!savedHomeTok) {
        const sv = JSON.parse(localStorage.getItem("iqra_teacher_saved") || "null");
        if (sv && sv.token) savedHomeTok = sv.token;
      }
    } catch (_) {}
    if (savedHomeTok) {
      location.replace("/?t=" + encodeURIComponent(savedHomeTok));
      return;
    }

    renderLockScreen();
  }


  // Auto-self-update for installed Home Screen icons (no reinstall ever needed!)
  const IQRA_APP_VER = 179;

  const freshTeacherOverrides = new Map();
  const SETTLED_GUARD_KEY = "iqra_settled_guard_v103";
  function loadSettledGuard() {
    try {
      const raw = JSON.parse(localStorage.getItem(SETTLED_GUARD_KEY) || "{}");
      const now = Date.now();
      const clean = {};
      for (const [k, v] of Object.entries(raw || {})) {
        if (v && (now - (v.at || 0)) < 600000) clean[k] = v;
      }
      return clean;
    } catch { return {}; }
  }
  function saveSettledGuardEntry(upd) {
    if (!upd || !upd.id || !upd.lastPaidMonth) return;
    try {
      const g = loadSettledGuard();
      g[upd.id] = {
        at: Date.now(),
        lastPaidMonth: upd.lastPaidMonth,
        lastPaidDate: upd.lastPaidDate || upd.lastPaidAt || "",
        lastPaidSessions: upd.lastPaidSessions || 0,
        lastPaidJod: upd.lastPaidJod || 0,
        payoutReady: false,
        totalUnpaid: typeof upd.totalUnpaid === "number" ? upd.totalUnpaid : undefined,
        studentCount: typeof upd.studentCount === "number" ? upd.studentCount : undefined,
      };
      localStorage.setItem(SETTLED_GUARD_KEY, JSON.stringify(g));
    } catch {}
  }
  function applyFreshTeacherLocally(upd) {
    if (!upd || !upd.id) return;
    freshTeacherOverrides.set(upd.id, { view: upd, at: Date.now() });
    if (upd.lastPaidMonth && upd.payoutReady === false) saveSettledGuardEntry(upd);
    if (Array.isArray(state.adminTeachers)) {
      const idx = state.adminTeachers.findIndex(x => x.id === upd.id);
      if (idx >= 0) {
        state.adminTeachers[idx] = { ...state.adminTeachers[idx], ...upd };
      } else {
        state.adminTeachers.unshift(upd);
      }
    }
    if (state.adminTab) renderAdminView();
  }
  function mergeFreshOverrides(list) {
    if (!Array.isArray(list)) return list;
    const now = Date.now();
    for (const [k, v] of freshTeacherOverrides.entries()) {
      if (now - v.at > 90000) freshTeacherOverrides.delete(k);
    }
    if (!freshTeacherOverrides.size) return list;
    const guard = loadSettledGuard();
    return list.map(t => {
      const ov = freshTeacherOverrides.get(t.id);
      const gd = guard[t.id];
      let out = t;
      if (gd && (!out.lastPaidMonth || out.payoutReady)) {
        out = {
          ...out,
          lastPaidMonth: gd.lastPaidMonth,
          lastPaidDate: gd.lastPaidDate || out.lastPaidDate,
          lastPaidSessions: gd.lastPaidSessions,
          lastPaidJod: gd.lastPaidJod,
          payoutReady: false,
          ...(typeof gd.totalUnpaid === "number" ? { totalUnpaid: Math.min(out.totalUnpaid || 0, gd.totalUnpaid) } : {}),
          ...(typeof gd.studentCount === "number" ? { studentCount: gd.studentCount } : {}),
        };
      }
      if (ov) out = { ...out, ...ov.view };
      return out;
    });
  }


  // Global smart tap-to-type UX for phones, CliQ, PINs & session counts (zero manual backspacing!)
  document.addEventListener("focusin", e => {
    const el = e.target;
    if (!el || el.tagName !== "INPUT" || el.readOnly || el.disabled) return;
    const isNum = el.type === "number" || el.getAttribute("inputmode") === "numeric";
    const isTel = el.type === "tel" || el.getAttribute("inputmode") === "tel";
    if (isNum) {
      const v = String(el.value || "").trim();
      if (v === "0" || v === "٠") {
        el.dataset.wasZero = "1";
        el.value = "";
        return;
      }
      setTimeout(() => { try { el.select(); } catch (_) {} }, 0);
    } else if (isTel || /cliq|pin/i.test(el.id || "")) {
      setTimeout(() => { try { el.select(); } catch (_) {} }, 0);
    }
  });
  document.addEventListener("focusout", e => {
    const el = e.target;
    if (!el || el.tagName !== "INPUT") return;
    if (el.dataset.wasZero === "1") {
      delete el.dataset.wasZero;
      if (String(el.value || "").trim() === "") el.value = "0";
    }
  });

  async function checkPortalAutoUpdate() {
    try {
      if ("serviceWorker" in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        regs.forEach(r => r.update().catch(() => {}));
      }
      const r = await fetch("/api/version?_=" + Date.now(), { cache: "no-store" });
      if (!r.ok) return;
      const d = await r.json();
      if (d && Number(d.version) > IQRA_APP_VER) {
        if (!sessionStorage.getItem("iq_reloaded_" + d.version)) {
          sessionStorage.setItem("iq_reloaded_" + d.version, "1");
          location.reload();
        }
      }
    } catch (_) {}
  }
  setTimeout(checkPortalAutoUpdate, 1500);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") checkPortalAutoUpdate();
  });

  boot();
})();
