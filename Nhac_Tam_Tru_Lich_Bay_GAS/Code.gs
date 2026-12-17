/**
 * TRAVEL RETURN / TEMPORARY RESIDENCE REMINDER
 * Google Sheets bound Apps Script. Version 1.0
 *
 * Source sheets expected: "Lich" and optionally "Danh_Sach".
 * Source headers are read by header names; current screenshot shows:
 * A=FULL NAME, D=ETD, E=ETR, G=Flight Requirements / Details, H=return flight details.
 *
 * Run setupTravelReminder() once while signed in to the Google account that
 * owns the destination (primary) Google Calendar. The HR email is invited to
 * each event when it differs from the executing account.
 */

const TR_CFG = Object.freeze({
  SOURCE_SHEET: 'Lich',
  EMPLOYEE_SHEET: 'Danh_Sach',
  TRACKING_SHEET: 'Tam_Tru',
  LOG_SHEET: 'Reminder_Log',
  HR_EMAIL: 'vutruongcong2010@gmail.com',
  TIMEZONE: 'Asia/Ho_Chi_Minh',
  DAILY_TRIGGER_HOUR: 7,
  // Reminder milestones: 1 day before ETR, ETR day, 1 day after ETR,
  // then one follow-up per day until HR marks the declaration complete.
  BEFORE_DAYS: 1,
  AFTER_DAYS: 1,
  MAX_DAILY_FOLLOWUPS_PER_RUN: 1,
  MENU_NAME: 'Nhắc tạm trú'
});

const TRACK_HEADERS = [
  'Trip Key', 'Source Row', 'FULL NAME', 'ETD', 'ETR',
  'Outbound Flight Details', 'Return Flight Details',
  'Arrival Status', 'Actual Arrival Date',
  'Temporary Residence Status', 'Declaration Date',
  'Responsible HR', 'Last Synced', 'Notes'
];
const LOG_HEADERS = [
  'Event Key', 'Trip Key', 'FULL NAME', 'Event Type', 'Event Date',
  'Calendar Event ID', 'Status', 'Last Updated', 'Message'
];

function onOpen() {
  SpreadsheetApp.getUi().createMenu(TR_CFG.MENU_NAME)
    .addItem('Thiết lập lần đầu', 'setupTravelReminder')
    .addItem('Đồng bộ lịch nhắc ngay', 'syncTravelReminders')
    .addItem('Kiểm tra cấu hình', 'showTravelReminderStatus')
    .addToUi();
}

/** Run once. Creates tracking tabs, installs a daily trigger and performs sync. */
function setupTravelReminder() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('Không tìm thấy Google Sheets. Hãy mở Apps Script từ Extensions > Apps Script trong bảng tính lịch bay.');
  const source = ss.getSheetByName(TR_CFG.SOURCE_SHEET);
  if (!source) throw new Error('Không tìm thấy sheet nguồn "' + TR_CFG.SOURCE_SHEET + '". Hãy kiểm tra đúng tên tab Lich.');
  ensureSheet_(ss, TR_CFG.TRACKING_SHEET, TRACK_HEADERS);
  ensureSheet_(ss, TR_CFG.LOG_SHEET, LOG_HEADERS);
  ensureDailyTrigger_();
  syncTravelReminders();
  SpreadsheetApp.getUi().alert(
    'Đã thiết lập hệ thống nhắc tạm trú.\n\n' +
    'HR nhận lời mời Calendar tại: ' + TR_CFG.HR_EMAIL + '\n' +
    'Hệ thống sẽ tự đồng bộ mỗi ngày khoảng ' + TR_CFG.DAILY_TRIGGER_HOUR + ':00.\n\n' +
    'Lưu ý: hãy kiểm tra email mời Google Calendar và bật thông báo Calendar trên điện thoại.'
  );
}

/** Daily trigger entry point; also usable from the custom menu. */
function syncTravelReminders() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return;
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) throw new Error('Không tìm thấy bảng tính đang liên kết.');
    const source = ss.getSheetByName(TR_CFG.SOURCE_SHEET);
    if (!source) throw new Error('Không tìm thấy sheet ' + TR_CFG.SOURCE_SHEET);
    const tracking = ensureSheet_(ss, TR_CFG.TRACKING_SHEET, TRACK_HEADERS);
    const log = ensureSheet_(ss, TR_CFG.LOG_SHEET, LOG_HEADERS);
    const trips = readTrips_(source);
    upsertTracking_(tracking, trips);
    const trackRows = readTracking_(tracking);
    const calendar = CalendarApp.getDefaultCalendar();
    const today = dateOnly_(new Date());
    let created = 0, updated = 0, skipped = 0;

    trackRows.forEach(trip => {
      if (!trip.tripKey || !trip.etr) return;
      const completed = isDeclarationComplete_(trip.declarationStatus);
      const milestones = buildMilestones_(trip, today, completed);
      milestones.forEach(m => {
        const result = upsertCalendarEvent_(calendar, log, trip, m);
        if (result === 'created') created++;
        else if (result === 'updated') updated++;
        else skipped++;
      });
    });

    appendLog_(log, '', '', '', 'SYNC', today, '', 'SUCCESS',
      'Đồng bộ xong. Chuyến đọc được: ' + trips.length + '; tạo mới: ' + created + '; cập nhật: ' + updated + '; bỏ qua/đã có: ' + skipped);
  } catch (err) {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    if (ss) {
      const log = ensureSheet_(ss, TR_CFG.LOG_SHEET, LOG_HEADERS);
      appendLog_(log, '', '', '', 'ERROR', dateOnly_(new Date()), '', 'ERROR', String(err && err.stack ? err.stack : err));
    }
    throw err;
  } finally {
    lock.releaseLock();
  }
}

function showTravelReminderStatus() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const source = ss.getSheetByName(TR_CFG.SOURCE_SHEET);
  const tracking = ss.getSheetByName(TR_CFG.TRACKING_SHEET);
  const log = ss.getSheetByName(TR_CFG.LOG_SHEET);
  const sourceRows = source ? Math.max(0, source.getLastRow() - 1) : 0;
  const trackingRows = tracking ? Math.max(0, tracking.getLastRow() - 1) : 0;
  SpreadsheetApp.getUi().alert(
    'CẤU HÌNH NHẮC TẠM TRÚ\n\n' +
    'Sheet nguồn: ' + TR_CFG.SOURCE_SHEET + '\n' +
    'Số dòng lịch bay: ' + sourceRows + '\n' +
    'Số chuyến theo dõi: ' + trackingRows + '\n' +
    'Email HR: ' + TR_CFG.HR_EMAIL + '\n' +
    'Calendar: lịch mặc định của tài khoản chạy Apps Script\n' +
    'Nhật ký: ' + (log ? 'đã tạo' : 'chưa tạo')
  );
}

/** Read source records using header aliases, with fallback to screenshot columns. */
function readTrips_(sheet) {
  const values = sheet.getDataRange().getValues();
  if (values.length < 2) return [];
  const headers = values[0].map(v => normalizeHeader_(v));
  const nameCol = findHeader_(headers, ['FULL NAME', 'FULLNAME', 'NAME', 'EMPLOYEE NAME'], 0);
  const etdCol = findHeader_(headers, ['ETD', 'DEPARTURE DATE', 'DATE DEPARTURE'], 3);
  const etrCol = findHeader_(headers, ['ETR', 'RETURN DATE', 'ARRIVAL DATE', 'DATE RETURN'], 4);
  const outboundCol = findHeader_(headers, ['FLIGHT REQUIREMENTS / DETAILS', 'FLIGHT DETAILS', 'OUTBOUND FLIGHT', 'DEPARTURE FLIGHT'], 6);
  const inboundCol = findHeader_(headers, ['RETURN FLIGHT DETAILS', 'RETURN FLIGHT', 'FLIGHT BACK', 'ARRIVAL FLIGHT'], 7);
  const out = [];
  for (let r = 1; r < values.length; r++) {
    const row = values[r];
    const name = clean_(row[nameCol]);
    const etr = parseDate_(row[etrCol]);
    if (!name || !etr) continue;
    const etd = parseDate_(row[etdCol]);
    const outbound = clean_(row[outboundCol]);
    const inbound = clean_(row[inboundCol]);
    const tripKey = makeTripKey_(name, etd, etr);
    out.push({ tripKey, sourceRow: r + 1, name, etd, etr, outbound, inbound });
  }
  return out;
}

function upsertTracking_(sheet, trips) {
  const data = sheet.getDataRange().getValues();
  const existing = new Map();
  for (let i = 1; i < data.length; i++) {
    const key = clean_(data[i][0]);
    if (key) existing.set(key, { row: i + 1, values: data[i] });
  }
  const now = new Date();
  trips.forEach(t => {
    const found = existing.get(t.tripKey);
    if (found) {
      const old = found.values;
      const newValues = [t.tripKey, t.sourceRow, t.name, t.etd || '', t.etr,
        t.outbound, t.inbound,
        old[7] || 'Chờ xác nhận nhập cảnh', old[8] || '',
        old[9] || 'Chưa khai báo', old[10] || '',
        old[11] || TR_CFG.HR_EMAIL, now, old[13] || ''];
      sheet.getRange(found.row, 1, 1, TRACK_HEADERS.length).setValues([newValues]);
    } else {
      sheet.appendRow([t.tripKey, t.sourceRow, t.name, t.etd || '', t.etr,
        t.outbound, t.inbound, 'Chờ xác nhận nhập cảnh', '', 'Chưa khai báo', '',
        TR_CFG.HR_EMAIL, now, '']);
    }
  });
  sheet.setFrozenRows(1);
  sheet.getRange(1, 1, 1, TRACK_HEADERS.length).setFontWeight('bold');
  if (sheet.getLastRow() > 1) {
    sheet.getRange(2, 4, sheet.getLastRow() - 1, 2).setNumberFormat('dd-mmm-yyyy');
    sheet.getRange(2, 9, sheet.getLastRow() - 1, 1).setNumberFormat('dd-mmm-yyyy');
    sheet.getRange(2, 11, sheet.getLastRow() - 1, 1).setNumberFormat('dd-mmm-yyyy');
  }
}

function readTracking_(sheet) {
  const values = sheet.getDataRange().getValues();
  return values.slice(1).filter(r => clean_(r[0]) && clean_(r[2]) && parseDate_(r[4]))
    .map(r => ({
      tripKey: clean_(r[0]), sourceRow: r[1], name: clean_(r[2]), etd: parseDate_(r[3]),
      etr: parseDate_(r[4]), outbound: clean_(r[5]), inbound: clean_(r[6]),
      arrivalStatus: clean_(r[7]), actualArrival: parseDate_(r[8]),
      declarationStatus: clean_(r[9]), declarationDate: parseDate_(r[10]),
      responsible: clean_(r[11]) || TR_CFG.HR_EMAIL
    }));
}

function buildMilestones_(trip, today, completed) {
  const result = [];
  const etr = dateOnly_(trip.etr);
  const before = addDays_(etr, -TR_CFG.BEFORE_DAYS);
  const after = addDays_(etr, TR_CFG.AFTER_DAYS);
  if (!completed) {
    if (before.getTime() >= today.getTime()) result.push({ type: 'PREPARE', date: before, label: 'Chuẩn bị khai báo tạm trú' });
    if (etr.getTime() >= today.getTime()) result.push({ type: 'RETURN', date: etr, label: 'Xác nhận nhân viên đã nhập cảnh' });
    if (after.getTime() >= today.getTime()) result.push({ type: 'FOLLOWUP', date: after, label: 'Kiểm tra hoàn tất khai báo tạm trú' });
    // One new follow-up event for today on each day after ETR until marked complete.
    if (today.getTime() > after.getTime()) result.push({ type: 'DAILY', date: today, label: 'Nhắc xử lý khai báo tạm trú (chưa hoàn tất)' });
  }
  return result;
}

function upsertCalendarEvent_(calendar, logSheet, trip, milestone) {
  const eventDate = dateOnly_(milestone.date);
  const eventKey = trip.tripKey + '|' + milestone.type + '|' + formatDateKey_(eventDate);
  const logData = logSheet.getDataRange().getValues();
  let logRow = -1, eventId = '';
  for (let i = 1; i < logData.length; i++) {
    if (clean_(logData[i][0]) === eventKey) {
      logRow = i + 1;
      eventId = clean_(logData[i][5]);
      break;
    }
  }
  const title = '[TẠM TRÚ] ' + milestone.label + ' – ' + trip.name;
  const description = buildEventDescription_(trip, milestone);
  let event = null;
  if (eventId) {
    try { event = calendar.getEventById(eventId); } catch (e) { event = null; }
  }
  if (event) {
    // Keep existing calendar item; refresh descriptive details in case source data changed.
    event.setTitle(title);
    event.setDescription(description);
    if (logRow > 0) logSheet.getRange(logRow, 8, 1, 2).setValues([[new Date(), 'Đã tồn tại; nội dung đã đồng bộ']]);
    return 'updated';
  }
  const options = { description: description };
  const executingEmail = (Session.getEffectiveUser().getEmail() || Session.getActiveUser().getEmail() || '').toLowerCase();
  if (executingEmail !== TR_CFG.HR_EMAIL.toLowerCase()) {
    options.guests = TR_CFG.HR_EMAIL;
    options.sendInvites = true;
  }
  event = calendar.createAllDayEvent(title, eventDate, options);
  event.setVisibility(CalendarApp.Visibility.PRIVATE);
  try { event.addPopupReminder(5); } catch (e) { /* Calendar account may restrict custom reminders. */ }
  const row = [eventKey, trip.tripKey, trip.name, milestone.type, eventDate,
    event.getId(), 'CREATED', new Date(), 'Đã tạo sự kiện và gửi lời mời nếu HR là khách mời'];
  if (logRow > 0) logSheet.getRange(logRow, 1, 1, LOG_HEADERS.length).setValues([row]);
  else logSheet.appendRow(row);
  return 'created';
}

function buildEventDescription_(trip, milestone) {
  return [
    'NHẮC VIỆC KHAI BÁO TẠM TRÚ – NGƯỜI NƯỚC NGOÀI',
    '', 'Nhân viên: ' + trip.name,
    'Ngày rời Việt Nam (ETD): ' + (trip.etd ? formatDate_(trip.etd) : 'Không có dữ liệu'),
    'Ngày dự kiến quay lại (ETR): ' + formatDate_(trip.etr),
    'Loại nhắc: ' + milestone.label,
    'Chuyến bay đi: ' + (trip.outbound || 'Không có dữ liệu'),
    'Chuyến bay về: ' + (trip.inbound || 'Không có dữ liệu'),
    '', 'HR cần xác nhận ngày nhập cảnh và nơi lưu trú thực tế.',
    'Sau khi hoàn tất, mở sheet "Tam_Tru" và đổi cột "Temporary Residence Status" thành "Đã khai báo".',
    'Khi trạng thái là "Đã khai báo", hệ thống sẽ dừng tạo nhắc nhở tiếp theo.',
    '', 'Email HR: ' + TR_CFG.HR_EMAIL,
    'Lưu ý: Ngày ETR là ngày dự kiến theo lịch bay, không thay thế xác nhận nhập cảnh thực tế.'
  ].join('\n');
}

function ensureDailyTrigger_() {
  const triggers = ScriptApp.getProjectTriggers();
  const exists = triggers.some(t => t.getHandlerFunction() === 'syncTravelReminders');
  if (!exists) {
    ScriptApp.newTrigger('syncTravelReminders').timeBased()
      .everyDays(1).atHour(TR_CFG.DAILY_TRIGGER_HOUR).create();
  }
}

function ensureSheet_(ss, name, headers) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) sheet = ss.insertSheet(name);
  if (sheet.getLastRow() === 0) sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  else {
    const current = sheet.getRange(1, 1, 1, Math.max(sheet.getLastColumn(), headers.length)).getValues()[0];
    headers.forEach((h, i) => { if (!current[i]) sheet.getRange(1, i + 1).setValue(h); });
  }
  sheet.setFrozenRows(1);
  sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
  return sheet;
}

function appendLog_(sheet, eventKey, tripKey, name, type, date, eventId, status, message) {
  // Signature compatibility for sync/error rows.
  sheet.appendRow([eventKey || '', tripKey || '', name || '', type || '', date || '', eventId || '', status || '', new Date(), message || '']);
}

function isDeclarationComplete_(status) {
  const s = normalizeHeader_(status);
  return ['DA KHAI BAO', 'HOAN TAT', 'COMPLETED', 'DONE', 'YES'].includes(s);
}
function makeTripKey_(name, etd, etr) {
  const raw = [normalizeHeader_(name), etd ? formatDateKey_(etd) : '', formatDateKey_(etr)].join('|');
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, raw, Utilities.Charset.UTF_8);
  return Utilities.base64EncodeWebSafe(bytes).replace(/=+$/g, '').slice(0, 22);
}
function findHeader_(headers, aliases, fallback) {
  for (const a of aliases) {
    const idx = headers.indexOf(normalizeHeader_(a));
    if (idx >= 0) return idx;
  }
  return fallback;
}
function normalizeHeader_(v) {
  return String(v == null ? '' : v).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd').replace(/Đ/g, 'D').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
}
function clean_(v) { return String(v == null ? '' : v).trim(); }
function parseDate_(v) {
  if (v instanceof Date && !isNaN(v.getTime())) return dateOnly_(v);
  if (typeof v === 'number' && isFinite(v)) return dateOnly_(new Date(Math.round((v - 25569) * 86400000)));
  const s = clean_(v);
  if (!s) return null;
  // Accept common formats: 19-Dec-26, 19/12/2026, 2026-12-19.
  let m = s.match(/^(\d{1,2})[-\/]([A-Za-z]{3})[-\/]?(\d{2,4})$/);
  if (m) {
    const months = { JAN:0,FEB:1,MAR:2,APR:3,MAY:4,JUN:5,JUL:6,AUG:7,SEP:8,OCT:9,NOV:10,DEC:11 };
    const y = Number(m[3].length === 2 ? '20' + m[3] : m[3]);
    if (months[m[2].toUpperCase()] != null) return new Date(y, months[m[2].toUpperCase()], Number(m[1]));
  }
  m = s.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})$/);
  if (m) { const y = Number(m[3].length === 2 ? '20' + m[3] : m[3]); return new Date(y, Number(m[2])-1, Number(m[1])); }
  m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return new Date(Number(m[1]), Number(m[2])-1, Number(m[3]));
  const parsed = new Date(s);
  return isNaN(parsed.getTime()) ? null : dateOnly_(parsed);
}
function dateOnly_(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
function addDays_(d, n) { const x = dateOnly_(d); x.setDate(x.getDate() + n); return x; }
function formatDateKey_(d) { return Utilities.formatDate(dateOnly_(d), TR_CFG.TIMEZONE, 'yyyyMMdd'); }
function formatDate_(d) { return Utilities.formatDate(dateOnly_(d), TR_CFG.TIMEZONE, 'dd/MM/yyyy'); }
