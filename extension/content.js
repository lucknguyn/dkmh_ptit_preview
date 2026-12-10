(() => {
  const STORAGE_KEY = "ptit_dkmh_helper_v2";
  const LEGACY_KEY = "ptit_dkmh_helper_v1";
  const TICK_DELAY_MS = 350;

  const DAY_MAP = {
    "thứ 2": 0,
    "thứ 3": 1,
    "thứ 4": 2,
    "thứ 5": 3,
    "thứ 6": 4,
    "thứ 7": 5,
    "chủ nhật": 6,
    cn: 6,
  };

  // Same schedule format as dkmh_ptit_preview/convert.py:
  // "Thứ 2, tiết 13 → 16, GV N.H.Cương, 12/04/27 (TH)"
  const SLOT_RE =
    /^(Thứ \d|Chủ nhật|CN)\s*,\s*tiết\s*(\d+)\s*(?:->|→|-)\s*(\d+)\s*,\s*(?:GV\s+([^,]+?)\s*,\s*)?(.+)$/i;

  const state = {
    // [{ code: "INT1303", options: [{ group, subGroup, lecturer, schedule }, ...] }]
    courses: [],
    filterOnlyMatches: false,
    autoTick: false,
    skipConflicts: true,
    panelOpen: true,
  };

  let isTickingBatch = false;

  function normalizeText(str) {
    if (!str) return "";
    return str
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/g, "d")
      .replace(/\s+/g, " ")
      .trim();
  }

  function addOptionToCourses(codeRaw, option) {
    const code = (codeRaw || "").trim().toUpperCase() || "(CHUNG)";
    let course = state.courses.find(
      (c) => normalizeText(c.code) === normalizeText(code)
    );
    if (!course) {
      course = { code, options: [] };
      state.courses.push(course);
    }
    course.options.push({
      group: (option.group || "").trim(),
      subGroup: (option.subGroup || "").trim(),
      lecturer: (option.lecturer || "").trim(),
      schedule: (option.schedule || "").trim(),
    });
  }

  function loadState() {
    return new Promise((resolve) => {
      chrome.storage.local.get([STORAGE_KEY, LEGACY_KEY], (res) => {
        if (res[STORAGE_KEY]) {
          Object.assign(state, res[STORAGE_KEY]);
        } else if (res[LEGACY_KEY]) {
          // Migrate v1 flat targets -> v2 grouped courses
          const old = res[LEGACY_KEY];
          state.filterOnlyMatches = !!old.filterOnlyMatches;
          state.autoTick = !!old.autoTick;
          state.skipConflicts = old.skipConflicts !== false;
          state.panelOpen = old.panelOpen !== false;
          state.courses = [];
          if (Array.isArray(old.targets)) {
            for (const t of old.targets) {
              addOptionToCourses(t.courseCode, t);
            }
          }
          saveState();
        }
        resolve();
      });
    });
  }

  function saveState() {
    chrome.storage.local.set({ [STORAGE_KEY]: state });
  }

  // --- Schedule & Conflict logic (mapped from dkmh_ptit_preview) ---
  function parseDateISO(s) {
    if (!s) return null;
    const m = s.trim().match(/(\d{2})\/(\d{2})\/(\d{2,4})/);
    if (!m) return null;
    const d = m[1];
    const mo = m[2];
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${y}-${mo}-${d}`;
  }

  function parseSlotLine(line) {
    const m = line.trim().match(SLOT_RE);
    if (!m) return null;
    const [, dayLabel, startStr, endStr, teacher, restRaw] = m;
    const day = DAY_MAP[dayLabel.toLowerCase()];
    if (day === undefined) return null;

    let rest = (restRaw || "").replace(/\s*\(TH\)/gi, "").trim();
    let dateStart = null;
    let dateEnd = null;
    if (/\s+đến\s+/i.test(rest)) {
      const [a, b] = rest.split(/\s+đến\s+/i);
      dateStart = parseDateISO(a);
      dateEnd = parseDateISO(b);
    } else {
      dateStart = dateEnd = parseDateISO(rest);
    }

    return {
      day,
      dayLabel,
      start: parseInt(startStr, 10),
      end: parseInt(endStr, 10),
      teacher: (teacher || "").trim(),
      dateStart,
      dateEnd,
    };
  }

  function parseSlotsFromText(text) {
    if (!text) return [];
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const slots = [];
    for (const line of lines) {
      const s = parseSlotLine(line);
      if (s) slots.push(s);
    }
    return slots;
  }

  function periodsOverlap(a, b) {
    return a.start <= b.end && b.start <= a.end;
  }

  function datesOverlap(a, b) {
    if (!a.dateStart || !b.dateStart) return true;
    const as = a.dateStart;
    const ae = a.dateEnd || a.dateStart;
    const bs = b.dateStart;
    const be = b.dateEnd || b.dateStart;
    return as <= be && bs <= ae;
  }

  function slotsConflict(s1, s2) {
    return s1.day === s2.day && periodsOverlap(s1, s2) && datesOverlap(s1, s2);
  }

  function rowsConflict(rowA, rowB) {
    if (!rowA || !rowB || rowA === rowB) return false;
    if (!rowA.slots.length || !rowB.slots.length) return false;
    for (const sa of rowA.slots) {
      for (const sb of rowB.slots) {
        if (slotsConflict(sa, sb)) return true;
      }
    }
    return false;
  }

  function findConflictWithOccupied(candidateRow, occupiedRows) {
    for (const occ of occupiedRows) {
      if (occ === candidateRow) continue;
      if (
        occ.courseCodeCell &&
        candidateRow.courseCodeCell &&
        occ.courseCodeCell === candidateRow.courseCodeCell
      ) {
        continue;
      }
      if (rowsConflict(candidateRow, occ)) {
        return occ;
      }
    }
    return null;
  }

  // --- DOM Table Parsing ---
  function getColumnMap(table) {
    const map = {
      courseCode: -1,
      group: -1,
      subGroup: -1,
      remaining: -1,
      schedule: -1,
    };
    const headerRow = table.querySelector("thead tr");
    if (!headerRow) return map;

    const ths = Array.from(headerRow.querySelectorAll("th, td"));
    ths.forEach((th, idx) => {
      const text = normalizeText(th.innerText);
      if (text.includes("ma mh") || text.includes("ma mon")) {
        map.courseCode = idx;
      } else if (text === "nhom" || text.startsWith("nhom ")) {
        map.group = idx;
      } else if (text === "to" || text.startsWith("to ")) {
        map.subGroup = idx;
      } else if (text.includes("con lai")) {
        map.remaining = idx;
      } else if (text.includes("thoi khoa bieu") || text.includes("tkb")) {
        map.schedule = idx;
      }
    });
    return map;
  }

  function getCourseRows() {
    const tables = Array.from(document.querySelectorAll("table"));
    const rows = [];

    for (const table of tables) {
      const colMap = getColumnMap(table);
      const trs = Array.from(table.querySelectorAll("tbody tr"));

      for (const tr of trs) {
        const checkbox = tr.querySelector('input[type="checkbox"]');
        if (!checkbox) continue;

        const cells = Array.from(tr.querySelectorAll("td"));
        const getCellText = (idx) =>
          idx >= 0 && idx < cells.length ? cells[idx].innerText : "";
        const getCellNorm = (idx) => normalizeText(getCellText(idx));

        const courseCodeCell = getCellNorm(colMap.courseCode);
        const groupCell = getCellNorm(colMap.group);
        const subGroupCell = getCellNorm(colMap.subGroup);
        const remainingRaw = getCellNorm(colMap.remaining);
        const remainingCount =
          remainingRaw !== "" && /^\d+$/.test(remainingRaw)
            ? parseInt(remainingRaw, 10)
            : null;

        const scheduleText =
          colMap.schedule >= 0 ? getCellText(colMap.schedule) : tr.innerText;
        const slots = parseSlotsFromText(scheduleText);
        const teachers = [
          ...new Set(slots.map((s) => s.teacher).filter(Boolean)),
        ];
        const teachersNorm = teachers.map(normalizeText);

        rows.push({
          tr,
          checkbox,
          rowTextNorm: normalizeText(tr.innerText),
          courseCodeCell,
          groupCell,
          subGroupCell,
          remainingCount,
          slots,
          teachers,
          teachersNorm,
        });
      }
    }
    return rows;
  }

  function isRowUnavailable(row) {
    const { tr, checkbox, remainingCount } = row;
    if (checkbox.disabled) return true;
    if (checkbox.getAttribute("aria-disabled") === "true") return true;
    if (tr.classList.contains("disabled")) return true;
    if (checkbox.closest('[class*="disabled"]')) return true;
    if (remainingCount !== null && remainingCount <= 0) return true;
    return false;
  }

  function sameGroupValue(cellVal, targetVal) {
    if (cellVal === targetVal) return true;
    if (/^\d+$/.test(cellVal) && /^\d+$/.test(targetVal)) {
      return parseInt(cellVal, 10) === parseInt(targetVal, 10);
    }
    return false;
  }

  function rowMatchesOption(row, courseCode, option) {
    const code = courseCode === "(CHUNG)" ? "" : normalizeText(courseCode);
    const group = normalizeText(option.group);
    const subGroup = normalizeText(option.subGroup);
    const lecturer = normalizeText(option.lecturer);
    const schedule = normalizeText(option.schedule);

    if (!code && !group && !subGroup && !lecturer && !schedule) return false;

    if (code) {
      if (row.courseCodeCell) {
        if (row.courseCodeCell !== code && !row.courseCodeCell.includes(code)) {
          return false;
        }
      } else if (!row.rowTextNorm.includes(code)) {
        return false;
      }
    }

    if (group) {
      if (row.groupCell) {
        if (!sameGroupValue(row.groupCell, group)) return false;
      } else if (!row.rowTextNorm.includes(group)) {
        return false;
      }
    }

    if (subGroup) {
      if (row.subGroupCell) {
        if (!sameGroupValue(row.subGroupCell, subGroup)) return false;
      } else if (!row.rowTextNorm.includes(subGroup)) {
        return false;
      }
    }

    if (lecturer) {
      const teacherMatched =
        row.teachersNorm.some((t) => t.includes(lecturer)) ||
        row.rowTextNorm.includes(lecturer);
      if (!teacherMatched) return false;
    }

    if (schedule && !row.rowTextNorm.includes(schedule)) return false;

    return true;
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function tickRowsSequentially(rowsToTick) {
    if (isTickingBatch || rowsToTick.length === 0) return 0;
    isTickingBatch = true;
    let tickedCount = 0;

    try {
      for (const row of rowsToTick) {
        if (!document.body.contains(row.checkbox)) continue;
        if (row.checkbox.checked || isRowUnavailable(row)) continue;

        row.checkbox.click();
        tickedCount++;

        if (tickedCount < rowsToTick.length) {
          await sleep(TICK_DELAY_MS);
        }
      }
    } finally {
      isTickingBatch = false;
    }
    return tickedCount;
  }

  async function scanAndApply({ triggerTick = false } = {}) {
    const rows = getCourseRows();
    let matchedCount = 0;
    let conflictCount = 0;

    // 1. Collect courses already checked on the page (occupying timetable)
    const occupiedRows = [];
    const checkedCourseCodes = new Set();
    for (const row of rows) {
      if (row.checkbox.checked) {
        occupiedRows.push(row);
        if (row.courseCodeCell) checkedCourseCodes.add(row.courseCodeCell);
      }
    }

    // 2. Match each row against grouped courses & options (keyed by "courseIdx:nvIdx")
    const availableByKey = new Map();
    const hasAnyTarget = state.courses.some((c) => c.options.length > 0);

    for (const row of rows) {
      const { tr } = row;
      tr.classList.remove(
        "ptit-helper-match",
        "ptit-helper-match-disabled",
        "ptit-helper-conflict",
        "ptit-helper-hidden"
      );

      let matchedKey = null;
      outer: for (let ci = 0; ci < state.courses.length; ci++) {
        const c = state.courses[ci];
        for (let oi = 0; oi < c.options.length; oi++) {
          if (rowMatchesOption(row, c.code, c.options[oi])) {
            matchedKey = `${ci}:${oi}`;
            break outer;
          }
        }
      }

      if (matchedKey !== null) {
        matchedCount++;
        const conflictWith = state.skipConflicts
          ? findConflictWithOccupied(row, occupiedRows)
          : null;

        if (conflictWith && !row.checkbox.checked) {
          conflictCount++;
          tr.classList.add("ptit-helper-conflict");
          tr.title = `Trùng lịch với ${conflictWith.courseCodeCell.toUpperCase()} nhóm ${conflictWith.groupCell}`;
        } else if (isRowUnavailable(row)) {
          tr.classList.add("ptit-helper-match-disabled");
        } else {
          tr.classList.add("ptit-helper-match");
          if (!availableByKey.has(matchedKey)) {
            availableByKey.set(matchedKey, []);
          }
          availableByKey.get(matchedKey).push(row);
        }
      } else if (state.filterOnlyMatches && hasAnyTarget) {
        tr.classList.add("ptit-helper-hidden");
      }
    }

    // 3. Tick round-by-round: NV1 of all courses first, then NV2 of remaining, then NV3...
    const rowsToTick = [];
    if (triggerTick || state.autoTick) {
      const plannedOccupied = [...occupiedRows];
      const maxNv = state.courses.reduce(
        (m, c) => Math.max(m, c.options.length),
        0
      );

      for (let oi = 0; oi < maxNv; oi++) {
        for (let ci = 0; ci < state.courses.length; ci++) {
          const course = state.courses[ci];
          if (oi >= course.options.length) continue;

          const key = `${ci}:${oi}`;
          const candidates = availableByKey.get(key) || [];
          for (const row of candidates) {
            if (row.checkbox.checked) continue;
            const codeKey =
              row.courseCodeCell || normalizeText(course.code) || `__c_${ci}`;
            if (checkedCourseCodes.has(codeKey)) continue;

            if (
              state.skipConflicts &&
              findConflictWithOccupied(row, plannedOccupied)
            ) {
              row.tr.classList.remove("ptit-helper-match");
              row.tr.classList.add("ptit-helper-conflict");
              conflictCount++;
              continue;
            }

            checkedCourseCodes.add(codeKey);
            plannedOccupied.push(row);
            rowsToTick.push(row);
            break;
          }
        }
      }
    }

    updateStatus(
      `Quét ${rows.length} dòng • Khớp ${matchedCount}` +
        (occupiedRows.length > 0 ? ` • Đã tick ${occupiedRows.length}` : "") +
        (conflictCount > 0 ? ` • Trùng lịch ${conflictCount}` : "") +
        (rowsToTick.length > 0 ? ` • Đang tick ${rowsToTick.length}...` : "")
    );

    if (rowsToTick.length > 0) {
      const ticked = await tickRowsSequentially(rowsToTick);
      updateStatus(
        `Quét ${rows.length} dòng • Khớp ${matchedCount} • Vừa tick ${ticked} lớp` +
          (conflictCount > 0 ? ` • Bỏ qua ${conflictCount} lớp trùng lịch` : "")
      );
    }
  }

  function updateStatus(msg) {
    const el = document.getElementById("ph-status");
    if (el) el.textContent = msg;
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function renderList() {
    const listEl = document.getElementById("ph-list");
    if (!listEl) return;
    listEl.innerHTML = "";

    if (state.courses.length === 0) {
      listEl.innerHTML =
        '<div style="color:#6b7280;font-size:12px;text-align:center;padding:8px;">Chưa có môn nào. Thêm thủ công hoặc dán danh sách từ dkmh_ptit_preview.</div>';
      return;
    }

    state.courses.forEach((course, ci) => {
      const card = document.createElement("div");
      card.className = "ph-course-card";

      const header = document.createElement("div");
      header.className = "ph-course-header";
      header.innerHTML = `
        <span class="ph-course-code">${escapeHtml(course.code)} <small>(${course.options.length} NV)</small></span>
        <div class="ph-item-actions">
          <button class="ph-item-move ph-course-add" title="Điền sẵn mã môn để thêm NV">+ NV</button>
          <button class="ph-item-move ph-course-up" title="Ưu tiên môn lên trên" ${ci === 0 ? "disabled" : ""}>↑</button>
          <button class="ph-item-move ph-course-down" title="Đẩy môn xuống dưới" ${ci === state.courses.length - 1 ? "disabled" : ""}>↓</button>
          <button class="ph-item-del ph-course-del" title="Xóa môn này">✕</button>
        </div>
      `;

      header.querySelector(".ph-course-add").addEventListener("click", () => {
        const courseInput = document.getElementById("ph-course");
        const groupInput = document.getElementById("ph-group");
        if (courseInput) {
          courseInput.value = course.code === "(CHUNG)" ? "" : course.code;
        }
        if (groupInput) groupInput.focus();
      });

      header.querySelector(".ph-course-up").addEventListener("click", () => {
        if (ci === 0) return;
        [state.courses[ci - 1], state.courses[ci]] = [
          state.courses[ci],
          state.courses[ci - 1],
        ];
        saveState();
        renderList();
        scanAndApply();
      });

      header.querySelector(".ph-course-down").addEventListener("click", () => {
        if (ci >= state.courses.length - 1) return;
        [state.courses[ci + 1], state.courses[ci]] = [
          state.courses[ci],
          state.courses[ci + 1],
        ];
        saveState();
        renderList();
        scanAndApply();
      });

      header.querySelector(".ph-course-del").addEventListener("click", () => {
        state.courses.splice(ci, 1);
        saveState();
        renderList();
        scanAndApply();
      });

      card.appendChild(header);

      const optsWrap = document.createElement("div");
      optsWrap.className = "ph-course-options";

      course.options.forEach((opt, oi) => {
        const row = document.createElement("div");
        row.className = "ph-opt-row";

        const metaParts = [];
        if (opt.group) metaParts.push(`Nhóm ${opt.group}`);
        if (opt.subGroup) metaParts.push(`Tổ ${opt.subGroup}`);
        if (opt.lecturer) metaParts.push(`GV ${opt.lecturer}`);
        if (opt.schedule) metaParts.push(opt.schedule);
        const metaText =
          metaParts.join(" • ") || "Bất kỳ nhóm còn chỗ & không trùng lịch";

        row.innerHTML = `
          <div class="ph-opt-main" title="${escapeHtml(metaText)}">
            <span class="ph-nv-badge ${oi === 0 ? "nv1" : ""}">NV${oi + 1}</span>
            <span class="ph-opt-meta">${escapeHtml(metaText)}</span>
          </div>
          <div class="ph-item-actions">
            <button class="ph-item-move ph-opt-up" title="Tăng thứ tự NV" ${oi === 0 ? "disabled" : ""}>↑</button>
            <button class="ph-item-move ph-opt-down" title="Giảm thứ tự NV" ${oi === course.options.length - 1 ? "disabled" : ""}>↓</button>
            <button class="ph-item-del ph-opt-del" title="Xóa NV này">✕</button>
          </div>
        `;

        row.querySelector(".ph-opt-up").addEventListener("click", () => {
          if (oi === 0) return;
          [course.options[oi - 1], course.options[oi]] = [
            course.options[oi],
            course.options[oi - 1],
          ];
          saveState();
          renderList();
          scanAndApply();
        });

        row.querySelector(".ph-opt-down").addEventListener("click", () => {
          if (oi >= course.options.length - 1) return;
          [course.options[oi + 1], course.options[oi]] = [
            course.options[oi],
            course.options[oi + 1],
          ];
          saveState();
          renderList();
          scanAndApply();
        });

        row.querySelector(".ph-opt-del").addEventListener("click", () => {
          course.options.splice(oi, 1);
          if (course.options.length === 0) {
            state.courses.splice(ci, 1);
          }
          saveState();
          renderList();
          scanAndApply();
        });

        optsWrap.appendChild(row);
      });

      card.appendChild(optsWrap);
      listEl.appendChild(card);
    });
  }

  function parseBulkLines(raw) {
    const lines = raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const parsed = [];

    for (const line of lines) {
      if (/^m[aã]\s*mh/i.test(line)) continue;

      // Format 1: Tab-separated Export TXT from dkmh_ptit_preview
      if (line.includes("\t")) {
        const cols = line.split("\t").map((c) => c.trim());
        const courseCode = (cols[0] || "").toUpperCase();
        if (!/^[A-Z]{2,5}\d{3,5}$/.test(courseCode)) continue;
        parsed.push({
          courseCode,
          group: cols[2] || "",
          subGroup: cols[3] || "",
          lecturer: cols[4] || "",
          schedule: "",
        });
        continue;
      }

      // Format 2: Copy from dkmh_ptit_preview "Môn đã chọn" or shorthand
      const codeMatch = line.match(/^([A-Za-z]{2,5}\d{3,5})/);
      if (!codeMatch) continue;
      const courseCode = codeMatch[1].toUpperCase();

      const nhomMatch = line.match(/nh[oó]m\s*(\d+)/i);
      const toMatch = line.match(/t[oổ]\s*(\d+|-)/i);
      const gvMatch = line.match(/GV\s*[:\s]\s*([^·|—\n]+)/i);

      let group = nhomMatch ? nhomMatch[1] : "";
      let subGroup = toMatch ? toMatch[1] : "";
      let lecturer = gvMatch ? gvMatch[1].trim() : "";

      if (!nhomMatch && !toMatch && !gvMatch) {
        const parts = line
          .slice(courseCode.length)
          .trim()
          .split(/[\s,|]+/)
          .filter(Boolean);
        if (parts[0]) group = parts[0];
        if (parts[1]) subGroup = parts[1];
      }

      parsed.push({
        courseCode,
        group,
        subGroup,
        lecturer,
        schedule: "",
      });
    }
    return parsed;
  }

  function mountUI() {
    if (document.getElementById("ptit-helper-root")) return;

    const root = document.createElement("div");
    root.id = "ptit-helper-root";
    root.innerHTML = `
      <button id="ptit-helper-toggle" title="Mở/đóng PTIT DKMH Helper">
        🎓 DKMH Helper
      </button>
      <div id="ptit-helper-panel" class="${state.panelOpen ? "" : "hidden"}">
        <div class="ph-header">
          <span>PTIT DKMH Helper</span>
          <button id="ph-close" title="Thu gọn">✕</button>
        </div>
        <div class="ph-body">
          <form class="ph-form" id="ph-form">
            <input id="ph-course" placeholder="Mã MH (INT1303)" />
            <input id="ph-group" placeholder="Nhóm (01)" />
            <input id="ph-subgroup" placeholder="Tổ (01 hoặc -)" />
            <input id="ph-lecturer" class="ph-full" placeholder="Giảng viên (VD: N.H.Cương)" />
            <input id="ph-schedule" class="ph-full" placeholder="Thứ / Tiết / Phòng (tùy chọn)" />
            <button type="submit" class="ph-btn ph-btn-primary ph-full">+ Thêm nguyện vọng vào môn</button>
            <textarea id="ph-bulk" class="ph-full" rows="3" placeholder="Dán file Export TXT từ dkmh_ptit_preview hoặc:&#10;INT1303 02 01&#10;INT1303 GV: N.H.Cương"></textarea>
            <button type="button" id="ph-btn-bulk" class="ph-btn ph-btn-secondary ph-full">Nhập nhanh danh sách trên</button>
          </form>

          <div class="ph-options">
            <label>
              <input type="checkbox" id="ph-opt-conflict" ${state.skipConflicts ? "checked" : ""} />
              Tự động tránh trùng lịch với môn đã tick
            </label>
            <label>
              <input type="checkbox" id="ph-opt-filter" ${state.filterOnlyMatches ? "checked" : ""} />
              Chỉ hiện các lớp khớp danh sách
            </label>
            <label>
              <input type="checkbox" id="ph-opt-autotick" ${state.autoTick ? "checked" : ""} />
              Tự động tick ngay khi mở đăng ký
            </label>
          </div>

          <div class="ph-legend">
            <span><i class="ph-dot" style="background:#16a34a"></i>Sẵn sàng</span>
            <span><i class="ph-dot" style="background:#d97706"></i>Hết slot/Khóa</span>
            <span><i class="ph-dot" style="background:#dc2626"></i>Trùng lịch</span>
          </div>

          <div class="ph-actions">
            <button id="ph-btn-scan" class="ph-btn ph-btn-secondary">Quét lại</button>
            <button id="ph-btn-tick" class="ph-btn ph-btn-success">Tick lớp khớp</button>
          </div>

          <div id="ph-status" class="ph-status">Sẵn sàng...</div>
          <div id="ph-list" class="ph-list"></div>
        </div>
      </div>
    `;

    document.body.appendChild(root);

    const panel = document.getElementById("ptit-helper-panel");
    const toggleBtn = document.getElementById("ptit-helper-toggle");
    const closeBtn = document.getElementById("ph-close");

    const togglePanel = () => {
      state.panelOpen = !state.panelOpen;
      panel.classList.toggle("hidden", !state.panelOpen);
      saveState();
    };

    toggleBtn.addEventListener("click", togglePanel);
    closeBtn.addEventListener("click", togglePanel);

    document.getElementById("ph-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const courseCode = document.getElementById("ph-course").value.trim();
      const group = document.getElementById("ph-group").value.trim();
      const subGroup = document.getElementById("ph-subgroup").value.trim();
      const lecturer = document.getElementById("ph-lecturer").value.trim();
      const schedule = document.getElementById("ph-schedule").value.trim();

      if (!courseCode && !group && !subGroup && !lecturer && !schedule) return;

      addOptionToCourses(courseCode, { group, subGroup, lecturer, schedule });
      saveState();
      e.target.reset();
      renderList();
      scanAndApply();
    });

    document.getElementById("ph-btn-bulk").addEventListener("click", () => {
      const raw = document.getElementById("ph-bulk").value;
      const items = parseBulkLines(raw);
      if (items.length > 0) {
        for (const it of items) {
          addOptionToCourses(it.courseCode, it);
        }
        document.getElementById("ph-bulk").value = "";
        saveState();
        renderList();
        scanAndApply();
      }
    });

    document.getElementById("ph-opt-conflict").addEventListener("change", (e) => {
      state.skipConflicts = e.target.checked;
      saveState();
      scanAndApply();
    });

    document.getElementById("ph-opt-filter").addEventListener("change", (e) => {
      state.filterOnlyMatches = e.target.checked;
      saveState();
      scanAndApply();
    });

    document.getElementById("ph-opt-autotick").addEventListener("change", (e) => {
      state.autoTick = e.target.checked;
      saveState();
      scanAndApply();
    });

    document.getElementById("ph-btn-scan").addEventListener("click", () => {
      scanAndApply({ triggerTick: false });
    });

    document.getElementById("ph-btn-tick").addEventListener("click", () => {
      scanAndApply({ triggerTick: true });
    });

    renderList();
  }

  let debounceTimer = null;
  function observeDOM() {
    const observer = new MutationObserver(() => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        scanAndApply();
      }, 250);
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }

  async function init() {
    await loadState();
    mountUI();
    observeDOM();
    scanAndApply();
  }

  init();
})();
