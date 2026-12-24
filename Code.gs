/**
 * Hệ thống điểm danh nhân viên bằng QR + selfie + GPS + đồng bộ PMCC
 * Công Ty Cổ Phần Liwayway VN
 */

var TZ = 'Asia/Ho_Chi_Minh';
var SHEET_LOG = 'ChamCong';
var SHEET_STAFF = 'NhanVien';
var SHEET_CANCEL = 'DaHuy';
var SHEET_SQLQ = 'HangDoiSQL';
var FOLDER_NAME = 'DiemDanh_Anh';
var SPREADSHEET_ID = ''; // Để trống nếu script gắn trực tiếp vào Sheet

// --- Đa công ty ---
var SHEET_COMPANY = 'CongTy';
var CO_HEADERS = ['Mã công ty', 'Tên công ty', 'Link Google Sheet', 'Link thư mục Drive ảnh', 'Tài khoản admin', 'Mật khẩu (đã băm)',
  'Vị trí riêng (CO/KHONG)', 'Vĩ độ riêng', 'Kinh độ riêng', 'Đẩy SQL/PMCC (CO/KHONG)', 'Nhóm SQL', 'Trạng thái (BAT/TAT)', 'Kết quả kiểm tra gần nhất'];
var CTX_ = null;          // công ty đang xử lý trong lượt gọi hiện tại (null = chế độ một công ty / Spreadsheet chính)
var SESSION_ = null;      // phiên admin của lượt gọi hiện tại
var DATA_SS_MEMO_ = {};   // nhớ Spreadsheet đã mở trong lượt gọi

var STALE_SECONDS = 180;
var MIN_GAP_SECONDS = 60;
var MAX_SHIFT_HOURS = 16;
var BREAK_MINUTES = 0;
var SHIFT_START_TIME = '08:00';
var GEOFENCE_RADIUS_M = 100;

var C = {
  DATE:1, CODE:2, NAME:3, IN:4, OUT:5, HOURS:6, PHOTO_IN:7, PHOTO_OUT:8, WARN:9,
  DEV_IN:10, DEV_OUT:11, LAT:12, LNG:13, ACCURACY:14, DISTANCE:15,
  LAT_IN:16, LNG_IN:17, ACC_IN:18, DIST_IN:19, LAT_OUT:20, LNG_OUT:21, ACC_OUT:22, DIST_OUT:23
};
var HEADERS = [
  'Ngày','Mã NV','Họ tên','Giờ vào','Giờ ra','Số giờ','Ảnh vào','Ảnh ra','Cảnh báo',
  'Thiết bị vào','Thiết bị ra','Vĩ độ gần nhất','Kinh độ gần nhất','Sai số GPS gần nhất (m)','Khoảng cách gần nhất (m)',
  'Vĩ độ vào','Kinh độ vào','Sai số GPS vào (m)','Khoảng cách vào (m)',
  'Vĩ độ ra','Kinh độ ra','Sai số GPS ra (m)','Khoảng cách ra (m)'
];
var SQLQ_HEADERS = ['EventId', 'Thời điểm', 'Loại', 'Dữ liệu (JSON)', 'Trạng thái', 'Số lần thử', 'Lỗi gần nhất', 'Gửi lúc'];
var SQL_BATCH = 20, SQL_MAX_BATCHES = 5, SQL_MAX_ATTEMPTS = 20, SQL_KEEP_DAYS = 3;

// Khuyên chạy setAdminCredentials() một lần để lưu thông tin thật trong ScriptProperties
const ADMIN_CONFIG = { username: "admin", password: "Admin123" };

function getSS_() {
  var id = SPREADSHEET_ID || PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  if (id) return SpreadsheetApp.openById(String(id).trim());
  var active = SpreadsheetApp.getActiveSpreadsheet();
  if (!active) throw new Error('Chưa cấu hình SPREADSHEET_ID trong Code.gs.');
  return active;
}

function cacheJson_(key, ttlSec, loader) {
  var cache = CacheService.getScriptCache();
  var hit = cache.get(key);
  if (hit) {
    try { return JSON.parse(hit); } catch (e) {}
  }
  var val = loader();
  if (val !== null && val !== undefined) {
    try {
      var s = JSON.stringify(val);
      if (s.length < 90000) cache.put(key, s, ttlSec);
    } catch (e) {}
  }
  return val;
}

function doGet(e) {
  var p = (e && e.parameter) || {};
  var action = String(p.action || '');
  var callback = String(p.callback || 'callback').replace(/[^\w.$]/g, '');
  var result;
  try {
    if (action === 'getName') result = getName(p.code, p.company);
    else if (action === 'getCompanies') result = getCompaniesPublic_();
    else if (action === 'getPublicConfig') result = getPublicConfig(p.company, p.scope);
    else if (action === 'health') result = { ok: true, service: 'attendance-api' };
    else result = { success: false, message: 'API action không hợp lệ.' };
  } catch (err) { result = { success: false, message: String(err) }; }
  return ContentService.createTextOutput(callback + '(' + JSON.stringify(result) + ');')
    .setMimeType(ContentService.MimeType.JAVASCRIPT);
}

function doPost(e) {
  var payload = {}, nonce = '';
  try {
    var rawPayload = '';
    if (e && e.parameter && e.parameter.payload) rawPayload = e.parameter.payload;
    else if (e && e.postData && e.postData.contents) {
      rawPayload = e.postData.contents.indexOf('payload=') === 0
        ? decodeURIComponent(e.postData.contents.substring(8))
        : e.postData.contents;
    }
    payload = JSON.parse(rawPayload || '{}');
    nonce = String(payload.nonce || '');
    var action = String(payload.action || '');

    if (action === 'sqlPull' || action === 'sqlAck') {
      return ContentService.createTextOutput(JSON.stringify(sqlAgentApi_(action, payload)))
        .setMimeType(ContentService.MimeType.JSON);
    }

    var d = payload.data || {}, result;
    if (action === 'checkAdminLogin') result = checkAdminLogin(d.username, d.password);
    else if (action === 'logoutAdmin') result = logoutAdmin(d.token);
    else if (action === 'getAdminDashboardData') result = getAdminDashboardData(d.token, d.date, d.company);
    else if (action === 'submitCheckin') result = submitCheckin(d);
    else if (action === 'getName') result = getName(d.code, d.company);
    else if (action === 'getPhoto') result = getPhoto(d.token, d.fileId, d.company);
    else if (action === 'getThumbs') result = getThumbs(d.token, d.ids, d.company);
    else if (action === 'cancelAttendance') result = cancelAttendance(d);
    else if (action === 'saveGeofence') result = saveGeofence(d.token, d.lat, d.lng, d.radius, d.company, d.scope);
    else if (action === 'exportPmcc') result = exportPmcc(d.token, d.from, d.to, d.skipWarned, d.company);
    else if (action === 'exportAttlogDat') result = exportAttlogDat_(d.token, d.from, d.to, d.skipWarned, d.company);
    else if (action === 'getPresentEmployees') result = getPresentEmployees_(d.token, d.date, d.mode, d.company);
    else if (action === 'setReviewDriveFolder') result = setReviewDriveFolder_(d.token, d.folderId, d.company);
    else if (action === 'getImageAuditData') result = getImageAuditData_(d.token, d.date, d.company);
    else if (action === 'saveImageAuditDecision') result = saveImageAuditDecision_(d);
    else if (action === 'getAuditBatch') result = getAuditBatch_(d.token, d.from, d.to, d.withRefs, d.company);
    else if (action === 'saveImageAuditBatch') result = saveImageAuditBatch_(d);
    else if (action === 'repairFormulas') result = repairFormulas_(d.token, d.company);
    else if (action === 'setReviewPhotoSheet') result = setReviewPhotoSheet_(d.token, d.sheetUrl, d.company);
    else if (action === 'getReviewDrivePhoto') result = getPhoto(d.token, d.fileId, d.company);
    else if (action === 'saListCompanies') result = saListCompanies(d.token);
    else if (action === 'saSaveCompany') result = saSaveCompany(d);
    else if (action === 'saCheckCompany') result = saCheckCompany(d.token, d.id);
    else if (action === 'saOverview') result = saOverview(d.token, d.date);
    else if (action === 'changeMyPassword') result = changeMyPassword(d.token, d.oldPassword, d.newPassword);
    else result = { success: false, ok: false, message: 'API action không hợp lệ.' };

    return postMessageHtml_(nonce, result);
  } catch (err) {
    return postMessageHtml_(nonce, { success: false, ok: false, message: 'Lỗi hệ thống: ' + err.toString() });
  }
}

function postMessageHtml_(nonce, result) {
  var html = '<!doctype html><meta charset="utf-8"><body><script>' +
    'var m={type:"DD_API_RESULT",nonce:' + JSON.stringify(nonce) + ',result:' + JSON.stringify(result).replace(/</g, '\\u003c') + '};' +
    'try{window.top.postMessage(m,"*")}catch(e){}' +
    'try{window.parent.postMessage(m,"*")}catch(e){}' +
    '<\/script></body>';
  return HtmlService.createHtmlOutput(html).setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function getAdminCredentials_() {
  var props = PropertiesService.getScriptProperties();
  return {
    username: props.getProperty('ADMIN_USERNAME') || ADMIN_CONFIG.username,
    password: props.getProperty('ADMIN_PASSWORD') || ADMIN_CONFIG.password
  };
}

function checkAdminLogin(username, password) {
  username = String(username || '').trim().slice(0, 60);
  password = String(password || '').slice(0, 200);
  var cache = CacheService.getScriptCache(), tkey = 'login:' + normHeader_(username).slice(0, 40);
  if (Number(cache.get(tkey) || 0) >= 8) return { success: false, message: 'Đăng nhập sai quá nhiều lần. Hãy thử lại sau 15 phút.' };
  var session = null, tenant = tenantMode_(), c = getAdminCredentials_();
  if (username === c.username && sqlSafeEq_(password, c.password)) {
    if (tenant && !PropertiesService.getScriptProperties().getProperty('ADMIN_PASSWORD'))
      return { success: false, message: 'Chế độ nhiều công ty không cho dùng mật khẩu super admin mặc định. Hãy sửa rồi chạy setAdminCredentials() trong Apps Script.' };
    session = { role: 'super', user: c.username, company: '' };
  } else if (tenant) {
    var all = getCompanies_();
    Object.keys(all).forEach(function (id) {
      var co = all[id];
      if (session || !co.active || !co.adminUser || !co.adminHash) return;
      if (co.adminUser.toLowerCase() === username.toLowerCase() && verifyPw_(password, co.adminHash))
        session = { role: 'company', user: co.adminUser, company: id };
    });
  }
  if (!session) { loginFail_(tkey); Utilities.sleep(500); return { success: false, message: 'Sai tài khoản hoặc mật khẩu!' }; }
  cache.remove(tkey);
  var token = Utilities.getUuid() + Utilities.getUuid().replace(/-/g, '');
  cache.put('admin:' + token, JSON.stringify(session), 21600);
  return { success: true, token: token, role: session.role, user: session.user, company: session.company, tenant: tenant, companies: companyList_(session) };
}

function isAdminTokenValid_(token) {
  return !!adminSession_(token);
}

function logoutAdmin(token) {
  if (token) CacheService.getScriptCache().remove('admin:' + String(token));
  return { success: true };
}

function setAdminCredentials() {
  var username = 'admin';
  var password = 'THAY_BANG_MAT_KHAU_MOI_DAI_VA_KHO_DOAN';
  if (!username || !password || password === 'THAY_BANG_MAT_KHAU_MOI_DAI_VA_KHO_DOAN' || password.length < 6) {
    throw new Error('Hãy sửa username/password trong setAdminCredentials(); mật khẩu cần ít nhất 6 ký tự.');
  }
  PropertiesService.getScriptProperties().setProperties({ ADMIN_USERNAME: username, ADMIN_PASSWORD: password }, false);
  return 'Đã cập nhật thông tin đăng nhập Admin.';
}

function setup() {
  getSS_().setSpreadsheetTimeZone(TZ);
  getLogSheet_();
  getStaffSheet_();
  getFolder_();
  registrySheet_();
  return 'Đã sẵn sàng';
}

function getLogSheet_() {
  var ss = getDataSS_(), sh = ss.getSheetByName(SHEET_LOG);
  if (!sh) {
    sh = ss.insertSheet(SHEET_LOG);
    sh.appendRow(HEADERS);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, HEADERS.length).setFontWeight('bold');
    sh.getRange('A:A').setNumberFormat('dd/MM/yyyy');
    sh.getRange('D:E').setNumberFormat('dd/MM/yyyy HH:mm:ss');
    sh.getRange('F:F').setNumberFormat('0.00');
    sh.setColumnWidth(C.NAME, 180);
    sh.setColumnWidth(C.IN, 150);
    sh.setColumnWidth(C.OUT, 150);
    sh.setColumnWidth(C.WARN, 280);
  }
  return sh;
}

function getStaffSheet_() {
  var ss = getDataSS_(), sh = ss.getSheetByName(SHEET_STAFF);
  if (!sh) {
    sh = ss.insertSheet(SHEET_STAFF);
    sh.appendRow(['Mã NV', 'Họ tên', 'Phòng ban', 'Bộ phận', 'Chức vụ', 'Mã AC']);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, 6).setFontWeight('bold');
  }
  return sh;
}

function getCancelSheet_() {
  var ss = getDataSS_(), sh = ss.getSheetByName(SHEET_CANCEL);
  if (!sh) {
    sh = ss.insertSheet(SHEET_CANCEL);
    sh.appendRow(['Thời điểm hủy', 'Người hủy', 'Loại hủy', 'Lý do'].concat(HEADERS));
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, HEADERS.length + 4).setFontWeight('bold');
    sh.getRange('A:A').setNumberFormat('dd/MM/yyyy HH:mm:ss');
  }
  return sh;
}

function getFolder_() {
  if (CTX_) {
    if (!CTX_.folderId) throw new Error('Công ty ' + CTX_.id + ' chưa có thư mục Drive lưu ảnh.');
    try { return DriveApp.getFolderById(CTX_.folderId); }
    catch (e) { throw new Error('Không mở được thư mục Drive ảnh của công ty ' + CTX_.id + '. Công ty cần chia sẻ quyền Chỉnh sửa cho tài khoản chạy Apps Script.'); }
  }
  var props = PropertiesService.getScriptProperties(), id = props.getProperty('FOLDER_ID');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) {} }
  var folder = DriveApp.createFolder(FOLDER_NAME);
  props.setProperty('FOLDER_ID', folder.getId());
  return folder;
}

function normHeader_(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/[^a-z0-9]/g, '');
}

function staffColumns_(sh) {
  var lastCol = Math.max(sh.getLastColumn(), 5);
  var head = sh.getRange(1, 1, 1, lastCol).getValues()[0].map(normHeader_);
  function find(names, def) {
    for (var i = 0; i < head.length; i++) if (names.indexOf(head[i]) !== -1) return i;
    return def;
  }
  return {
    code: find(['manv', 'manhanvien', 'ma'], 0),
    name: find(['hoten', 'hovaten', 'ten'], 1),
    phongban: find(['phongban'], 2),
    bophan: find(['bophan'], 3),
    chucvu: find(['chucvu'], 4),
    ac: find(['maac', 'ac', 'acno', 'acid', 'macc', 'machamcong'], 5),
    photo: find(['anh', 'hinhanh', 'linkanh', 'anhhoso', 'anhnhanvien', 'photo', 'avatar'], -1),
    status: find(['trangthai', 'tinhtrang', 'nghiviec', 'status'], -1),
    leaveDate: find(['ngaynghi', 'ngaynghiviec', 'ngaythoiviec', 'ngaythoiviecnghi'], -1)
  };
}

function loadAllStaff_() {
  return cacheBig_(ckey_('staff:all:v3'), 600, function () {
    var sh = getStaffSheet_(), last = sh.getLastRow();
    if (last < 2) return null;
    var cols = staffColumns_(sh);
    var width = Math.min(Math.max(sh.getLastColumn(), cols.ac + 1, 5), sh.getMaxColumns());
    var rows = sh.getRange(2, 1, last - 1, width).getValues();
    var cell = function (r, i) { return i < r.length && r[i] !== undefined && r[i] !== null ? String(r[i]).trim() : ''; };
    var out = {};
    rows.forEach(function (r) {
      var code = cell(r, cols.code).toUpperCase();
      if (!code) return;
      out[code] = {
        id: code,
        name: cell(r, cols.name),
        phongban: cell(r, cols.phongban),
        bophan: cell(r, cols.bophan),
        chucvu: cell(r, cols.chucvu),
        ac: cell(r, cols.ac),
        photo: cols.photo >= 0 ? cell(r, cols.photo) : '',
        status: cols.status >= 0 ? cell(r, cols.status) : '',
        leaveDate: cols.leaveDate >= 0 ? cell(r, cols.leaveDate) : ''
      };
    });
    return Object.keys(out).length ? out : null;
  });
}

function staffMap_() {
  return cacheBig_(ckey_('staff:names:v1'), 600, function () {
    var all = loadAllStaff_();
    if (!all) return null;
    var map = {};
    Object.keys(all).forEach(function (k) { map[k] = all[k].name; });
    return map;
  });
}

function staffAcMap_() {
  var all = loadAllStaff_(), map = {};
  if (!all) return map;
  Object.keys(all).forEach(function (k) { if (all[k].ac) map[k] = all[k].ac; });
  return map;
}

function staffAcCode_(code) {
  var map = staffAcMap_();
  return map[String(code || '').trim().toUpperCase()] || '';
}

function getGeofence_() {
  if (CTX_ && CTX_.geoOwn && CTX_.lat !== null && CTX_.lng !== null)
    return { lat: CTX_.lat, lng: CTX_.lng, radius: GEOFENCE_RADIUS_M, own: true };
  return globalGeofence_();
}

function globalGeofence_() {
  return cacheJson_('cfg:geofence', 1800, function () {
    var sh = getSS_().getSheetByName('CauHinh'), out = { lat: null, lng: null, radius: GEOFENCE_RADIUS_M };
    if (!sh || sh.getLastRow() < 1) return out;
    sh.getRange(1, 1, sh.getLastRow(), 2).getValues().forEach(function (r) {
      var key = String(r[0] || '').trim(), raw = r[1];
      if (key === 'GEOFENCE_LAT') out.lat = raw === '' || raw === null ? null : Number(raw);
      if (key === 'GEOFENCE_LNG') out.lng = raw === '' || raw === null ? null : Number(raw);
    });
    if (out.lat === null || !isFinite(out.lat) || out.lat < -90 || out.lat > 90) out.lat = null;
    if (out.lng === null || !isFinite(out.lng) || out.lng < -180 || out.lng > 180) out.lng = null;
    out.radius = GEOFENCE_RADIUS_M;
    return out;
  });
}

function getPublicConfig(company, scope) {
  CTX_ = null;
  if (scope !== 'global' && company && String(company).toUpperCase() !== 'ALL' && tenantMode_()) {
    try { useCompany_(company); } catch (e) { return { success: false, message: String(e.message || e) }; }
  }
  var g = scope === 'global' ? globalGeofence_() : getGeofence_();
  return { success: true, scope: g.own ? 'company' : 'global', geofence: { lat: g.lat, lng: g.lng, radius: g.radius, enabled: g.lat !== null && g.lng !== null } };
}

// scope = 'global' (chỉ super admin): lưu vị trí chung. Còn lại: lưu vị trí riêng của công ty đang chọn.
function saveGeofence(token, lat, lng, radius, company, scope) {
  var s0 = adminSession_(token);
  if (!s0) return expiredMsg_();
  var tenant = tenantMode_(), toGlobal = !tenant || (s0.role === 'super' && scope === 'global');
  if (toGlobal) {
    if (s0.role !== 'super') return failMsg_('Chỉ super admin được đổi vị trí chung.');
    SESSION_ = s0; CTX_ = null;
  } else {
    var g = guard_(token, company); if (g) return g;
    if (s0.role !== 'super' && !CTX_.geoOwn) return failMsg_('Công ty của bạn đang dùng vị trí điểm danh chung do super admin cài đặt. Hãy nhờ super admin bật "vị trí riêng" nếu cần.');
  }
  lat = Number(lat); lng = Number(lng); radius = Number(radius);
  if (!isFinite(lat) || lat < -90 || lat > 90 || !isFinite(lng) || lng < -180 || lng > 180 || radius !== GEOFENCE_RADIUS_M)
    return failMsg_('Tọa độ không hợp lệ. Bán kính hệ thống cố định ' + GEOFENCE_RADIUS_M + ' m.');
  if (toGlobal) {
    var ss = getSS_(), sh = ss.getSheetByName('CauHinh') || ss.insertSheet('CauHinh');
    sh.clearContents();
    sh.getRange(1, 1, 3, 2).setValues([['GEOFENCE_LAT', lat], ['GEOFENCE_LNG', lng], ['GEOFENCE_RADIUS', radius]]);
    CacheService.getScriptCache().remove('cfg:geofence');
  } else {
    if (!writeCompanyGeo_(CTX_.id, lat, lng, s0.role === 'super')) return failMsg_('Không lưu được vị trí riêng của công ty.');
  }
  return { success: true, message: toGlobal ? 'Đã lưu vị trí chung (áp dụng cho các công ty không dùng vị trí riêng).' : 'Đã lưu vị trí riêng của công ty ' + CTX_.id + '.',
    scope: toGlobal ? 'global' : 'company', geofence: { lat: lat, lng: lng, radius: radius, enabled: true } };
}

function distanceMeters_(lat1, lon1, lat2, lon2) {
  var R = 6371000, rad = Math.PI / 180;
  var p1 = Number(lat1) * rad, p2 = Number(lat2) * rad;
  var dp = (Number(lat2) - Number(lat1)) * rad, dl = (Number(lon2) - Number(lon1)) * rad;
  var a = Math.sin(dp / 2) * Math.sin(dp / 2) + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) * Math.sin(dl / 2);
  a = Math.max(0, Math.min(1, a));
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function isDate_(v) { return v instanceof Date && !isNaN(v.getTime()); }
function fmt_(d, f) { return Utilities.formatDate(d, TZ, f); }
function rowDateIso_(v) {
  if (isDate_(v)) return fmt_(v, 'yyyy-MM-dd');
  var p = String(v || '').split('/');
  return p.length === 3 ? (p[2] + '-' + p[1].padStart(2, '0') + '-' + p[0].padStart(2, '0')) : '';
}

// ---------- Công thức tương thích mọi ngôn ngữ/khu vực của Google Sheet ----------
// Sheet đặt khu vực dùng dấu ";" (và "," làm dấu thập phân) có thể báo #ERROR! với công thức viết dấu ",".
// setFormulaSafe_ ghi công thức, kiểm tra kết quả; nếu lỗi thì tự thử cú pháp còn lại và nhớ cách đúng cho từng Sheet.
function toSemicolonFormula_(f) {
  var out = '', inQ = false;
  for (var i = 0; i < f.length; i++) {
    var ch = f.charAt(i);
    if (ch === '"') inQ = !inQ;
    out += (ch === ',' && !inQ) ? ';' : ch;
  }
  return out;
}
function isFormulaError_(v) { return typeof v === 'string' && /^#(ERROR|NAME|VALUE|REF|DIV|N\/A)/i.test(v); }
function setFormulasSafe_(range, formulas) {
  var ssId = range.getSheet().getParent().getId(), props = PropertiesService.getScriptProperties(), cache = CacheService.getScriptCache();
  var mode = props.getProperty('FSEP:' + ssId) || ',';
  var conv = function (m) { return formulas.map(function (r) { return r.map(function (f) { return m === ';' ? toSemicolonFormula_(String(f)) : f; }); }); };
  var anyError = function () { return range.getValues().some(function (r) { return r.some(isFormulaError_); }); };
  range.setFormulas(conv(mode));
  if (cache.get('FSEP_OK:' + ssId) === mode) return range;
  if (anyError()) {
    var other = mode === ';' ? ',' : ';';
    range.setFormulas(conv(other));
    if (anyError()) return range; // vẫn lỗi: không đổi chế độ, không ghi nhớ
    props.setProperty('FSEP:' + ssId, other); mode = other;
  }
  cache.put('FSEP_OK:' + ssId, mode, 21600);
  return range;
}
function setFormulaSafe_(range, formula) { return setFormulasSafe_(range, [[formula]]); }

// Định dạng cột sổ chấm công chỉ cần đặt một lần cho cả cột (không đặt lại trên từng lượt điểm danh).
function ensureLogFormats_(sh) {
  var props = PropertiesService.getScriptProperties(), key = 'FMT:' + sh.getParent().getId() + ':' + sh.getName();
  if (props.getProperty(key)) return;
  sh.getRange('A:A').setNumberFormat('dd/MM/yyyy');
  sh.getRange('D:E').setNumberFormat('dd/MM/yyyy HH:mm:ss');
  sh.getRange('F:F').setNumberFormat('0.00');
  props.setProperty(key, '1');
}

// Sửa các ô Số giờ / Ảnh vào / Ảnh ra đang báo lỗi công thức (#ERROR!...) hoặc Số giờ sai do công thức trộn dấu trong sheet chấm công của công ty hiện tại.
function repairFormulasCurrent_() {
  var sh = getLogSheet_(), last = sh.getLastRow();
  if (last < 2) return { fixed: 0, remaining: 0, rows: 0 };
  var width = Math.max(C.PHOTO_OUT, C.IN);
  var rng = sh.getRange(2, 1, last - 1, width), vals = rng.getValues(), forms = rng.getFormulas();
  var fixed = 0, remaining = 0, started = Date.now();
  for (var i = 0; i < vals.length; i++) {
    var row = i + 2;
    var jobs = [];
    var hv = vals[i][C.HOURS - 1], vin = vals[i][C.IN - 1], vout = vals[i][C.OUT - 1];
    if (isFormulaError_(hv) && isDate_(vin)) jobs.push([C.HOURS, hoursFormula_(row)]);
    else if (isDate_(vin) && isDate_(vout)) {
      // Công thức trộn dấu (vd "..;ROUND(x,2)") không báo lỗi nhưng cho kết quả sai: so với số giờ tính lại từ Giờ vào/Giờ ra.
      var expected = Math.max(0, Math.round(((vout - vin) / 3600000 - BREAK_MINUTES / 60) * 100) / 100);
      if (typeof hv !== 'number' || Math.abs(hv - expected) > 0.011) jobs.push([C.HOURS, hoursFormula_(row)]);
    }
    [C.PHOTO_IN, C.PHOTO_OUT].forEach(function (col) {
      if (!isFormulaError_(vals[i][col - 1])) return;
      var m = String(forms[i][col - 1] || '').match(/HYPERLINK\s*\(\s*"([^"]+)"/i);
      if (m) jobs.push([col, '=HYPERLINK("' + m[1] + '","Xem ảnh")']);
    });
    for (var j = 0; j < jobs.length; j++) {
      if (Date.now() - started > 240000) { remaining++; continue; }
      var cell = sh.getRange(row, jobs[j][0]);
      setFormulaSafe_(cell, jobs[j][1]);
      if (jobs[j][0] === C.HOURS) cell.setNumberFormat('0.00');
      fixed++;
    }
  }
  return { fixed: fixed, remaining: remaining, rows: vals.length };
}

function repairFormulas_(token, company) {
  var g = guard_(token, company); if (g) return g;
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var r = repairFormulasCurrent_();
    return { success: true, fixed: r.fixed, remaining: r.remaining, message: r.fixed ? ('Đã sửa ' + r.fixed + ' ô công thức bị lỗi.' + (r.remaining ? ' Còn ' + r.remaining + ' ô, hãy chạy lại.' : '')) : 'Không có ô công thức nào bị lỗi.' };
  } finally { lock.releaseLock(); }
}

// Chạy tay trong trình soạn thảo Apps Script: sửa lỗi công thức cho TẤT CẢ công ty (hoặc sheet chính nếu chưa dùng nhiều công ty).
function suaCongThucTatCaCongTy() {
  var out = [];
  var all = getCompanies_(), ids = Object.keys(all).filter(function (k) { return all[k].active && all[k].sheetId; });
  if (!ids.length) { CTX_ = null; var r0 = repairFormulasCurrent_(); out.push('Sheet chính: sửa ' + r0.fixed + ' ô'); }
  ids.forEach(function (id) {
    try { useCompany_(id); var r = repairFormulasCurrent_(); out.push(id + ': sửa ' + r.fixed + ' ô' + (r.remaining ? ' (còn ' + r.remaining + ', chạy lại)' : '')); }
    catch (e) { out.push(id + ': lỗi - ' + e.message); }
  });
  Logger.log(out.join('\n'));
  return out.join('\n');
}

function hoursFormula_(row) {
  return '=IF(AND(ISNUMBER(D' + row + '),ISNUMBER(E' + row + ')),MAX(0,ROUND((E' + row + '-D' + row + ')*24-' + BREAK_MINUTES + '/60,2)),"")';
}

function addWarn_(sh, row, text) {
  var cell = sh.getRange(row, C.WARN), old = String(cell.getValue() || '').trim();
  cell.setValue(old ? old + '; ' + text : text);
  sh.getRange(row, 1, 1, HEADERS.length).setBackground('#fde8dc');
}

function getName(code, company) {
  if (tenantMode_()) {
    if (!company) return { listed: false, name: '', needCompany: true };
    try { useCompany_(company); } catch (e) { return { listed: false, name: '', error: String(e.message || e) }; }
  } else CTX_ = null;
  var map = staffMap_(), key = String(code || '').trim().toUpperCase();
  var res = map ? { listed: true, name: map[key] || '' } : { listed: false, name: '' };
  if (key && (!map || map[key])) res.shift = shiftState_(key);
  return res;
}

function shiftState_(code) {
  var sh = getLogSheet_(), last = sh.getLastRow();
  if (last < 2) return { state: 'none' };
  var n = Math.min(last - 1, 1000);
  var rows = sh.getRange(last - n + 1, 1, n, C.OUT).getValues();
  var now = new Date();
  for (var i = rows.length - 1; i >= 0; i--) {
    if (String(rows[i][C.CODE - 1]).toUpperCase() !== code) continue;
    var rin = isDate_(rows[i][C.IN - 1]) ? rows[i][C.IN - 1] : null;
    var rout = isDate_(rows[i][C.OUT - 1]) ? rows[i][C.OUT - 1] : null;
    var out = {
      state: 'none',
      timeIn: rin ? fmt_(rin, 'HH:mm') : '', dateIn: rin ? fmt_(rin, 'dd/MM') : '',
      timeOut: rout ? fmt_(rout, 'HH:mm') : '', dateOut: rout ? fmt_(rout, 'dd/MM') : ''
    };
    if (rin && !rout) {
      var h = (now - rin) / 3600000;
      out.state = h >= MAX_SHIFT_HOURS ? 'stale' : 'open';
      out.hours = Math.round(h * 10) / 10;
    } else if (rin && rout) out.state = 'done';
    return out;
  }
  return { state: 'none' };
}

// ==================== ĐIỂM DANH: chịu tải nhiều người cùng lúc ====================
// - Ảnh Drive tạo ngoài khóa (có thử lại); trong khóa chỉ đọc 5 cột và ghi vài lệnh gộp.
// - reqId: gửi lại cùng yêu cầu không ghi trùng (trả lại kết quả cũ).
// - Khóa bận quá LOCK_WAIT_MS: lượt điểm danh vào "HangDoiGhi" (không mất), được ghi sổ sau bởi trigger/lượt kế tiếp.
var LOCK_WAIT_MS = 8000;
var PENDING_SHEET = 'HangDoiGhi';
var PENDING_HEADERS = ['Mã sự kiện', 'Nhận lúc', 'Công ty', 'Mã NV', 'Họ tên', 'Loại', 'Thiết bị', 'Tuổi ảnh (s)', 'Lat', 'Lng', 'Sai số (m)', 'Khoảng cách (m)', 'Ảnh ID', 'Ảnh URL', 'Trạng thái', 'Kết quả', 'Xử lý lúc'];

function submitCheckin(data) {
  data = data || {};
  var rid = String(data.reqId || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40), cache = CacheService.getScriptCache(), key = rid ? 'req:' + rid : '';
  if (key) {
    var hit = cache.get(key);
    if (hit === 'P') return { ok: false, pending: true, retry: true, message: 'Yêu cầu của bạn đang được xử lý, vui lòng đợi...' };
    if (hit) { try { return JSON.parse(hit); } catch (e) {} }
    cache.put(key, 'P', 120);
  }
  var res;
  try { res = submitCheckinCore_(data); }
  catch (e) { if (key) cache.remove(key); throw e; }
  if (key) { if (res && res.retry) cache.remove(key); else cache.put(key, JSON.stringify(res), 600); }
  return res;
}

function createPhotoFile_(blob) {
  var lastErr;
  for (var i = 0; i < 3; i++) {
    try { return getFolder_().createFile(blob); }
    catch (e) { lastErr = e; if (i < 2) Utilities.sleep(400 * (i + 1) + Math.floor(Math.random() * 300)); }
  }
  throw lastErr;
}

function submitCheckinCore_(data) {
  try {
    if (tenantMode_()) {
      if (!data.company) return { ok: false, message: 'Hãy chọn công ty của bạn.' };
      useCompany_(data.company);
    } else CTX_ = null;
  } catch (e) { return { ok: false, message: String(e.message || e) }; }
  var code = String(data.code || '').trim().toUpperCase().slice(0, 30);
  var name = String(data.name || '').trim().slice(0, 80);
  var isOut = data.type === 'out';
  var device = String(data.device || '').replace(/[^A-Za-z0-9-]/g, '').slice(0, 40);
  var age = Math.max(0, Math.min(Number(data.photoAgeSec) || 0, 31536000));
  var photo = String(data.photo || '');
  if (!code || !name) return { ok: false, message: 'Hãy nhập họ tên và mã nhân viên.' };

  var m = photo.match(/^data:image\/jpeg;base64,([A-Za-z0-9+\/=]+)$/);
  if (!m) return { ok: false, message: 'Chưa có ảnh selfie hợp lệ. Hãy chụp lại.' };
  if (m[1].length > 600000) return { ok: false, message: 'Ảnh quá lớn. Hãy chụp lại.' };

  var gps = data.location || {};
  var lat = Number(gps.lat), lng = Number(gps.lng), accuracy = Number(gps.accuracy);
  if (!isFinite(lat) || lat < -90 || lat > 90 || !isFinite(lng) || lng < -180 || lng > 180)
    return { ok: false, message: 'Không lấy được vị trí GPS. Hãy bật quyền vị trí và thử lại.' };
  if (!isFinite(accuracy) || accuracy <= 0 || accuracy > 100)
    return { ok: false, message: 'Độ chính xác GPS chưa đạt (cần sai số không quá 100 m). Hãy thử lại ngoài trời.' };

  var fence = getGeofence_();
  if (fence.lat === null || fence.lng === null)
    return { ok: false, message: 'Admin chưa cấu hình vị trí và bán kính điểm danh.' };
  var distance = Math.round(distanceMeters_(lat, lng, fence.lat, fence.lng));
  if (distance > fence.radius)
    return { ok: false, message: 'Bạn đang cách điểm danh ' + distance + ' m, vượt bán kính cho phép ' + fence.radius + ' m.' };

  var map = staffMap_();
  if (map) {
    if (!map[code]) return { ok: false, message: 'Mã nhân viên không có trong danh sách. Hãy kiểm tra lại mã.' };
    name = map[code];
  }

  // Tạo ảnh Drive ngoài ScriptLock để giảm thời gian giữ khóa lúc cao điểm
  var received = new Date();
  var fileName = fmt_(received, 'yyyyMMdd_HHmmss') + '_' + code + '_' + (isOut ? 'ra' : 'vao') + '.jpg';
  var blob = Utilities.newBlob(Utilities.base64Decode(m[1]), 'image/jpeg', fileName);
  var pfile;
  try { pfile = createPhotoFile_(blob); }
  catch (e) { return { ok: false, retry: true, message: String(e.message || e) }; }
  var ev = {
    code: code, name: name, isOut: isOut, device: device, age: age, lat: lat, lng: lng, accuracy: accuracy, distance: distance,
    now: received, file: { id: pfile.getId(), url: pfile.getUrl() },
    trash: function () { try { pfile.setTrashed(true); } catch (e) {} }
  };

  var lock = LockService.getScriptLock();
  try { lock.waitLock(LOCK_WAIT_MS); }
  catch (e) {
    if (bufferCheckin_(ev)) {
      return { ok: true, queued: true, name: name, message: 'Hệ thống đang đông nên lượt ' + (isOut ? 'ra ca' : 'vào ca') + ' lúc ' + fmt_(received, 'HH:mm:ss') + ' của bạn đã được ghi nhận và sẽ cập nhật vào bảng chấm công trong ít phút. Không cần gửi lại.' };
    }
    ev.trash();
    return { ok: false, retry: true, message: 'Hệ thống đang bận, vui lòng thử lại sau vài giây.' };
  }
  var out, savedCtx = CTX_;
  try {
    ev.now = new Date();
    out = commitCheckinLocked_(ev);
    var cache = CacheService.getScriptCache();
    if (cache.get('pend:flag')) {  // tranh thủ ghi sổ vài lượt đang chờ
      try { if (flushPending_(4000, 5) === 0) cache.remove('pend:flag'); } catch (e) {}
      CTX_ = savedCtx;
    }
  } finally { lock.releaseLock(); }
  if (out.after) { try { out.after(); } catch (e) {} }   // đẩy hàng đợi SQL ngoài khóa
  return out.result;
}

// Phần ghi sổ — luôn gọi khi đang giữ ScriptLock. Trả { result, after }.
function commitCheckinLocked_(ev) {
  var code = ev.code, name = ev.name, isOut = ev.isOut, device = ev.device, age = ev.age;
  var lat = ev.lat, lng = ev.lng, accuracy = ev.accuracy, distance = ev.distance, now = ev.now;
  var rej = function (res) { ev.trash(); return { result: res }; };
  var sh = getLogSheet_();
  var nowTxt = fmt_(now, 'HH:mm:ss'), today = fmt_(now, 'dd/MM/yyyy');
  var last = sh.getLastRow();
  var start = last >= 2 ? Math.max(2, last - 1199) : 2;
  var rows = last >= 2 ? sh.getRange(start, 1, last - start + 1, C.OUT).getValues() : [];   // chỉ đọc 5 cột đầu

  var idx = -1;
  for (var i = rows.length - 1; i >= 0; i--) {
    if (String(rows[i][C.CODE - 1]).toUpperCase() === code) { idx = i; break; }
  }
  var prev = idx >= 0 ? rows[idx] : null;
  var prevRow = idx >= 0 ? start + idx : 0;
  var prevIn = prev && isDate_(prev[C.IN - 1]) ? prev[C.IN - 1] : null;
  var prevOut = prev && isDate_(prev[C.OUT - 1]) ? prev[C.OUT - 1] : null;
  var open = !!prevIn && !prevOut;
  var openHours = open ? (now - prevIn) / 3600000 : 0;
  var lastEvent = prevOut || prevIn;

  if (lastEvent && (now - lastEvent) / 1000 < MIN_GAP_SECONDS)
    return rej({ ok: false, message: 'Bạn vừa điểm danh xong. Vui lòng đợi ' + MIN_GAP_SECONDS + ' giây nếu cần gửi lại.' });
  if (!isOut && open && openHours < MAX_SHIFT_HOURS)
    return rej({ ok: false, message: 'Bạn đã vào ca lúc ' + fmt_(prevIn, 'HH:mm') + ' ngày ' + fmt_(prevIn, 'dd/MM') + ' và chưa ra ca. Muốn kết thúc ca thì chọn "Ra ca".' });
  if (isOut && !open && prevIn && prevOut && (now - prevOut) / 3600000 < 2)
    return rej({ ok: false, message: 'Bạn đã ra ca lúc ' + fmt_(prevOut, 'HH:mm') + '. Không cần điểm danh ra ca lần nữa.' });
  if (isOut && !(open && openHours <= MAX_SHIFT_HOURS)) {
    if (open && openHours > MAX_SHIFT_HOURS) addWarn_(sh, prevRow, 'Quên điểm danh ra ca');
    return rej({ ok: false, name: name, message: 'Không tìm thấy lượt vào ca hợp lệ. Vui lòng chọn VÀO CA trước khi chọn RA CA.' });
  }

  var warns = [];
  if (age > STALE_SECONDS) warns.push((isOut ? 'Ảnh ra' : 'Ảnh vào') + ' cũ ' + Math.round(age / 60) + ' phút');
  // Cảnh báo "một thiết bị – nhiều mã": lưu theo ngày trong bộ nhớ đệm thay vì quét lại sổ chấm công.
  var cache = CacheService.getScriptCache(), devKey = device ? ckey_('dev:' + fmt_(now, 'yyyyMMdd') + ':' + device) : '', devCodes = '';
  if (devKey) {
    devCodes = cache.get(devKey) || '';
    var n = devCodes ? devCodes.split(',').filter(function (c) { return c && c !== code; }).length : 0;
    if (n > 0) warns.push('Thiết bị này đã điểm danh cho ' + n + ' mã khác hôm nay');
  }
  var rememberDevice = function () {
    if (!devKey) return;
    var list = devCodes ? devCodes.split(',') : [];
    if (list.indexOf(code) < 0 && devCodes.length < 1500) { list.push(code); cache.put(devKey, list.join(','), 21600); }
  };

  ensureLogFormats_(sh);
  var url = ev.file.url, link = '=HYPERLINK("' + url + '","Xem ảnh")';
  if (!isOut) {
    if (open && openHours >= MAX_SHIFT_HOURS) addWarn_(sh, prevRow, 'Quên điểm danh ra ca');
    var row = sh.getLastRow() + 1;
    if (row > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), 500);
    sh.getRange(row, 1, 1, C.OUT).setValues([[now, code, name, now, '']]);
    setFormulasSafe_(sh.getRange(row, C.HOURS, 1, 3), [[hoursFormula_(row), link, '']]);
    sh.getRange(row, C.WARN, 1, HEADERS.length - C.WARN + 1).setValues([[warns.join('; '), device, '', lat, lng, accuracy, distance, lat, lng, accuracy, distance, '', '', '', '']]);
    if (warns.length) sh.getRange(row, 1, 1, HEADERS.length).setBackground('#fde8dc');
    rememberDevice();
    return {
      result: { ok: true, name: name, message: 'Đã vào ca lúc ' + nowTxt + ' ngày ' + today + '.' },
      after: function () { sqlEnqueueCheckin_('IN', now, fmt_(now, 'yyyy-MM-dd'), code, name, device, ev.file.id, url, lat, lng, accuracy, distance, warns); }
    };
  }

  sh.getRange(prevRow, C.OUT).setValue(now);
  setFormulasSafe_(sh.getRange(prevRow, C.HOURS), [[hoursFormula_(prevRow)]]);
  setFormulasSafe_(sh.getRange(prevRow, C.PHOTO_OUT), [[link]]);
  sh.getRange(prevRow, C.DEV_OUT).setValue(device);
  sh.getRange(prevRow, C.LAT, 1, 4).setValues([[lat, lng, accuracy, distance]]);
  sh.getRange(prevRow, C.LAT_OUT, 1, 4).setValues([[lat, lng, accuracy, distance]]);
  if (warns.length) {
    var wc = sh.getRange(prevRow, C.WARN), old = String(wc.getValue() || '').trim();
    wc.setValue(old ? old + '; ' + warns.join('; ') : warns.join('; '));
    sh.getRange(prevRow, 1, 1, HEADERS.length).setBackground('#fde8dc');
  }
  rememberDevice();
  var worked = Math.max(0, openHours - BREAK_MINUTES / 60);
  var hh = Math.floor(worked), mm = Math.round((worked - hh) * 60);
  if (mm === 60) { hh += 1; mm = 0; }
  return {
    result: { ok: true, name: name, message: 'Đã ra ca lúc ' + nowTxt + '. Hôm nay bạn làm ' + hh + ' giờ ' + mm + ' phút.' },
    after: function () { sqlEnqueueCheckin_('OUT', now, fmt_(prevIn, 'yyyy-MM-dd'), code, name, device, ev.file.id, url, lat, lng, accuracy, distance, warns); }
  };
}

// ---------- Hàng đợi dự phòng khi khóa quá bận ----------
function getPendingSheet_() {
  var ss = getSS_(), sh = ss.getSheetByName(PENDING_SHEET);
  if (sh) return sh;
  try {
    sh = ss.insertSheet(PENDING_SHEET);
    sh.appendRow(PENDING_HEADERS);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, PENDING_HEADERS.length).setFontWeight('bold');
  } catch (e) { sh = ss.getSheetByName(PENDING_SHEET); if (!sh) throw e; }
  return sh;
}

function bufferCheckin_(ev) {
  try {
    getPendingSheet_().appendRow([Utilities.getUuid(), ev.now, CTX_ ? CTX_.id : '', ev.code, ev.name, ev.isOut ? 'out' : 'in', ev.device, ev.age, ev.lat, ev.lng, ev.accuracy, ev.distance, ev.file.id, ev.file.url, 'PENDING', '', '']);
    CacheService.getScriptCache().put('pend:flag', '1', 3600);
    return true;
  } catch (e) { return false; }
}

// Ghi sổ các lượt đang chờ. Gọi khi đang giữ ScriptLock. Trả số lượt đã xử lý.
function flushPending_(maxMs, maxEvents) {
  var sh = getSS_().getSheetByName(PENDING_SHEET);
  if (!sh || sh.getLastRow() < 2) return 0;
  var rows = sh.getRange(2, 1, sh.getLastRow() - 1, PENDING_HEADERS.length).getValues(), done = 0, t0 = Date.now();
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (r[14] !== 'PENDING') continue;
    if (done >= maxEvents || Date.now() - t0 > maxMs) break;
    var fileId = String(r[12] || '');
    var ev = {
      code: String(r[3]), name: String(r[4]), isOut: r[5] === 'out', device: String(r[6] || ''), age: Number(r[7]) || 0,
      lat: Number(r[8]), lng: Number(r[9]), accuracy: Number(r[10]), distance: Number(r[11]),
      now: isDate_(r[1]) ? r[1] : new Date(), file: { id: fileId, url: String(r[13] || '') },
      trash: function () { try { DriveApp.getFileById(fileId).setTrashed(true); } catch (e) {} }
    };
    var res;
    try {
      if (r[2]) useCompany_(r[2]); else CTX_ = null;
      res = commitCheckinLocked_(ev);
    } catch (e) { res = { result: { ok: false, message: String(e.message || e) } }; }
    sh.getRange(i + 2, 15, 1, 3).setValues([[res.result.ok ? 'DONE' : 'REJECTED', String(res.result.message || '').slice(0, 300), new Date()]]);
    if (res.after) { try { res.after(); } catch (e) {} }
    done++;
  }
  if (!done) { // dọn các dòng đã xử lý quá 2 ngày
    var cutoff = Date.now() - 2 * 86400000, removed = 0;
    for (var j = rows.length - 1; j >= 0 && removed < 100; j--) {
      if (rows[j][14] !== 'PENDING' && isDate_(rows[j][16]) && rows[j][16].getTime() < cutoff) { sh.deleteRow(j + 2); removed++; }
    }
  }
  return done;
}

// Trigger mỗi phút: ghi sổ các lượt đang chờ. Cài bằng setupTriggers().
function flushPendingTrigger() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return;
  var savedCtx = CTX_;
  try {
    var t0 = Date.now(), n;
    do { n = flushPending_(60000, 50); } while (n > 0 && Date.now() - t0 < 200000);
    if (n === 0) CacheService.getScriptCache().remove('pend:flag');
  } finally { CTX_ = savedCtx; lock.releaseLock(); }
}

// Chạy một lần trong trình soạn thảo Apps Script để bật trigger ghi sổ hàng đợi (mỗi phút).
function setupTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'flushPendingTrigger') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('flushPendingTrigger').timeBased().everyMinutes(1).create();
  return 'Đã bật trigger ghi sổ hàng đợi điểm danh (mỗi phút).';
}

function getAdminDashboardData(token, targetDateStr, company) {
  var g = guard_(token, company); if (g) return g;
  return dashboardCore_(targetDateStr);
}

function dashboardCore_(targetDateStr) {
  try {
    var sheetDD = getLogSheet_(), allEmployees = loadAllStaff_() || {};
    var filterDateStr = targetDateStr || fmt_(new Date(), 'yyyy-MM-dd');
    var records = [], checkedInCodes = {}, countIn = 0, countOut = 0, countWarn = 0, countLate = 0;

    var lastRowDD = sheetDD.getLastRow();
    if (lastRowDD >= 2) {
      var dateCol = sheetDD.getRange(2, C.DATE, lastRowDD - 1, 1).getValues();
      var minIdx = -1, maxIdx = -1;
      for (var i = 0; i < dateCol.length; i++) {
        if (rowDateIso_(dateCol[i][0]) === filterDateStr) {
          if (minIdx === -1) minIdx = i;
          maxIdx = i;
        }
      }
      if (minIdx !== -1) {
        var ddRange = sheetDD.getRange(2 + minIdx, 1, maxIdx - minIdx + 1, HEADERS.length);
        var ddData = ddRange.getValues(), ddFormulas = ddRange.getFormulas();
        var shiftParts = SHIFT_START_TIME.split(':');
        var shiftMinutes = Number(shiftParts[0]) * 60 + Number(shiftParts[1]);

        ddData.forEach(function (row, idx) {
          if (rowDateIso_(row[C.DATE - 1]) !== filterDateStr) return;
          var code = String(row[C.CODE - 1] || '').toUpperCase().trim();
          if (!code) return;
          checkedInCodes[code] = true;

          var timeInStr = '--:--', timeOutStr = '--:--', status = 'Đúng giờ';
          if (isDate_(row[C.IN - 1])) {
            timeInStr = fmt_(row[C.IN - 1], 'HH:mm');
            countIn++;
            var tp = timeInStr.split(':');
            if (Number(tp[0]) * 60 + Number(tp[1]) > shiftMinutes) { status = 'Đi trễ'; countLate++; }
          } else status = 'Thiếu giờ vào';

          if (isDate_(row[C.OUT - 1])) {
            timeOutStr = fmt_(row[C.OUT - 1], 'HH:mm');
            countOut++;
            status += ' · Đã ra ca';
          } else if (isDate_(row[C.IN - 1])) status += ' · Đang trong ca';

          var warningText = String(row[C.WARN - 1] || '').trim();
          if (warningText) { countWarn++; status += ' (Có cảnh báo)'; }

          var emp = allEmployees[code];
          var rawIn = ddFormulas[idx][C.PHOTO_IN - 1] || row[C.PHOTO_IN - 1];
          var rawOut = ddFormulas[idx][C.PHOTO_OUT - 1] || row[C.PHOTO_OUT - 1];

          records.push({
            row: 2 + minIdx + idx,
            id: code,
            name: row[C.NAME - 1] || (emp ? emp.name : ''),
            dept: emp ? emp.phongban : 'Nhân sự ngoài danh sách',
            bophan: emp ? emp.bophan : '',
            chucvu: emp ? emp.chucvu : '',
            date: filterDateStr,
            timeIn: timeInStr,
            timeOut: timeOutStr,
            hours: row[C.HOURS - 1] ? Number(row[C.HOURS - 1]).toFixed(2) : '0.00',
            photoIn: driveImageUrl_(rawIn),
            photoOut: driveImageUrl_(rawOut),
            photoInId: driveFileId_(rawIn),
            photoOutId: driveFileId_(rawOut),
            warning: warningText,
            lat: row[C.LAT - 1] || null, lng: row[C.LNG - 1] || null,
            accuracy: row[C.ACCURACY - 1] || null, distance: row[C.DISTANCE - 1] || null,
            latIn: row[C.LAT_IN - 1] || row[C.LAT - 1] || null, lngIn: row[C.LNG_IN - 1] || row[C.LNG - 1] || null,
            accuracyIn: row[C.ACC_IN - 1] || row[C.ACCURACY - 1] || null, distanceIn: row[C.DIST_IN - 1] || row[C.DISTANCE - 1] || null,
            latOut: row[C.LAT_OUT - 1] || null, lngOut: row[C.LNG_OUT - 1] || null,
            accuracyOut: row[C.ACC_OUT - 1] || null, distanceOut: row[C.DIST_OUT - 1] || null,
            status: status
          });
        });
      }
    }

    var allCodes = Object.keys(allEmployees), absentCount = 0;
    allCodes.forEach(function (code) {
      if (!checkedInCodes[code]) {
        absentCount++;
        var emp = allEmployees[code];
        records.push({
          id: code, name: emp.name, dept: emp.phongban, bophan: emp.bophan, chucvu: emp.chucvu,
          date: filterDateStr, timeIn: '--:--', timeOut: '--:--', hours: '0.00',
          photoIn: '', photoOut: '', warning: '', status: 'Vắng mặt'
        });
      }
    });

    var checkedCount = Object.keys(checkedInCodes).length;
    return {
      success: true,
      summary: {
        totalEmployees: allCodes.length || checkedCount,
        totalCheckedIn: checkedCount,
        totalInCa: Math.max(0, countIn - countOut),
        totalLate: countLate,
        totalAbsent: absentCount,
        totalWarning: countWarn
      },
      detailRecords: records
    };
  } catch (error) {
    return { success: false, message: error.toString() };
  }
}

function parseDriveUrl_(cellValue) {
  var value = String(cellValue || '').trim();
  if (!value) return '';
  if (value.charAt(0) === '=' || /HYPERLINK/i.test(value)) {
    var match = value.match(/HYPERLINK\s*\(\s*"([^"]+)"/i);
    if (match && match[1]) return match[1];
  }
  return /^https?:\/\//i.test(value) ? value : '';
}

function driveFileId_(cellValue) {
  var url = parseDriveUrl_(cellValue);
  if (!url) return '';
  var match = url.match(/(?:[?&]id=|\/d\/|\/file\/d\/)([A-Za-z0-9_-]+)/);
  return match ? match[1] : '';
}

function driveImageUrl_(cellValue) {
  var id = driveFileId_(cellValue);
  return id ? 'https://drive.google.com/thumbnail?id=' + encodeURIComponent(id) + '&sz=w1000' : '';
}

function getPhoto(token, fileId, company) {
  var g = guard_(token, company); if (g) return g;
  fileId = String(fileId || '');
  if (!/^[A-Za-z0-9_-]{10,}$/.test(fileId)) return { success: false, message: 'Mã ảnh không hợp lệ.' };
  if (!canReadFile_(fileId)) return { success: false, message: 'Ảnh không thuộc thư mục của công ty này.' };
  try {
    var blob = DriveApp.getFileById(fileId).getBlob(), mime = blob.getContentType();
    if (!/^image\/(jpeg|png|webp)$/.test(mime)) return { success: false, message: 'Tệp không phải ảnh hợp lệ.' };
    return { success: true, dataUrl: 'data:' + mime + ';base64,' + Utilities.base64Encode(blob.getBytes()) };
  } catch (err) { return { success: false, message: 'Không đọc được ảnh. Kiểm tra quyền Drive.' }; }
}

function getThumbs(token, ids, company) {
  var g = guard_(token, company); if (g) return g;
  ids = (Array.isArray(ids) ? ids : []).slice(0, 8);
  var cache = CacheService.getScriptCache(), thumbs = {};
  ids.forEach(function (id) {
    id = String(id || '');
    if (!/^[A-Za-z0-9_-]{10,}$/.test(id)) return;
    if (!canReadFile_(id)) return;
    var key = 'thumb:' + id, hit = cache.get(key);
    if (hit) { thumbs[id] = hit; return; }
    try {
      var file = DriveApp.getFileById(id), blob = file.getThumbnail() || file.getBlob(), mime = blob.getContentType();
      if (!/^image\/(jpeg|png|webp)$/.test(mime)) return;
      var dataUrl = 'data:' + mime + ';base64,' + Utilities.base64Encode(blob.getBytes());
      thumbs[id] = dataUrl;
      if (dataUrl.length < 90000) cache.put(key, dataUrl, 21600);
    } catch (err) {}
  });
  return { success: true, thumbs: thumbs };
}

function cancelAttendance(d) {
  d = d || {};
  var g = guard_(d.token, d.company); if (g) return g;
  var row = Number(d.row), code = String(d.code || '').trim().toUpperCase();
  var kind = d.kind === 'out' ? 'out' : (d.kind === 'all' ? 'all' : '');
  var reason = String(d.reason || '').trim().slice(0, 200);
  if (!kind || !code || !isFinite(row) || row < 2) return { success: false, message: 'Yêu cầu hủy không hợp lệ.' };
  if (reason.length < 3) return { success: false, message: 'Hãy nhập lý do hủy.' };

  var actor = (SESSION_ && SESSION_.user) || getAdminCredentials_().username;
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var sh = getLogSheet_();
    if (row > sh.getLastRow()) return { success: false, message: 'Không tìm thấy dòng điểm danh. Hãy tải lại trang.' };
    var rng = sh.getRange(row, 1, 1, HEADERS.length);
    var vals = rng.getValues()[0], forms = rng.getFormulas()[0];
    var rin = isDate_(vals[C.IN - 1]) ? vals[C.IN - 1] : null;
    var rdate = rowDateIso_(vals[C.DATE - 1]);
    var timeIn = String(d.timeIn || '');
    if (String(vals[C.CODE - 1]).toUpperCase() !== code ||
        (d.date && rdate !== String(d.date)) ||
        (timeIn && timeIn !== '--:--' && (!rin || fmt_(rin, 'HH:mm') !== timeIn)))
      return { success: false, message: 'Dữ liệu đã thay đổi. Hãy tải lại trang rồi thử lại.' };
    if (kind === 'out' && !isDate_(vals[C.OUT - 1])) return { success: false, message: 'Dòng này chưa có lượt ra để hủy.' };

    var snap = vals.map(function (v, i) { return forms[i] || v; });
    snap[C.HOURS - 1] = vals[C.HOURS - 1];
    getCancelSheet_().appendRow([new Date(), actor, kind === 'out' ? 'Hủy lượt ra' : 'Hủy cả ca', reason].concat(snap));

    if (kind === 'all') sh.deleteRow(row);
    else {
      sh.getRange(row, C.OUT).clearContent();
      sh.getRange(row, C.PHOTO_OUT).clearContent();
      sh.getRange(row, C.DEV_OUT).clearContent();
      sh.getRange(row, C.LAT_OUT, 1, 4).clearContent();
      sh.getRange(row, C.LAT, 1, 4).setValues([[vals[C.LAT_IN - 1], vals[C.LNG_IN - 1], vals[C.ACC_IN - 1], vals[C.DIST_IN - 1]]]);
    }

    try {
      var evs = [];
      if (kind === 'all' && rin) evs.push({ eventType: 'IN', occurredAt: sqlIso_(rin) });
      if (isDate_(vals[C.OUT - 1])) evs.push({ eventType: 'OUT', occurredAt: sqlIso_(vals[C.OUT - 1]) });
      sqlEnqueue_(kind === 'out' ? 'CANCEL_OUT' : 'CANCEL_ALL', {
        employeeCode: code, workDate: rdate, cancelledEvents: evs,
        reason: reason, cancelledBy: actor, cancelledAt: sqlIso_(new Date())
      });
    } catch (e) { console.error('cancel->sql: ' + e); }

    return { success: true, message: kind === 'out' ? 'Đã hủy lượt ra. Nhân viên có thể ra ca lại.' : 'Đã hủy cả ca. Nhân viên có thể vào ca lại.' };
  } finally {
    lock.releaseLock();
  }
}

// ==================== ĐỒNG BỘ SQL SERVER (HangDoiSQL) ====================
function sqlCfg_() {
  var p = PropertiesService.getScriptProperties();
  var secret = p.getProperty('SQL_API_SECRET');
  if (!secret || p.getProperty('SQL_SYNC') === 'off') return null;
  if (p.getProperty('SQL_MODE') === 'pull') return { mode: 'pull', secret: secret };
  var url = p.getProperty('SQL_API_URL');
  return url ? { mode: 'push', url: url, secret: secret } : null;
}

function sqlIso_(d) { return fmt_(d, "yyyy-MM-dd'T'HH:mm:ssXXX"); }

function getSqlQueueSheet_() {
  var ss = getSS_(), sh = ss.getSheetByName(SHEET_SQLQ);
  if (!sh) {
    sh = ss.insertSheet(SHEET_SQLQ);
    sh.appendRow(SQLQ_HEADERS);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, SQLQ_HEADERS.length).setFontWeight('bold');
    sh.setColumnWidth(4, 420);
  }
  return sh;
}

function sqlEnqueue_(type, payload) {
  try {
    if (!sqlCfg_()) return;
    if (CTX_) {
      if (!CTX_.sql) return;   // công ty này không đẩy sang SQL/PMCC
      payload.companyId = CTX_.id;
      payload.sqlGroup = CTX_.sqlGroup;
    }
    var id = Utilities.getUuid();
    payload.eventId = id;
    payload.eventType = type;
    getSqlQueueSheet_().appendRow([id, new Date(), type, JSON.stringify(payload), 'PENDING', 0, '', '']);
  } catch (err) { console.error('sqlEnqueue_: ' + err); }
}

function sqlEnqueueCheckin_(type, now, workDate, code, name, device, fileId, url, lat, lng, accuracy, distance, warns) {
  if (!sqlCfg_()) return;
  var ac = '';
  try { ac = staffAcCode_(code); } catch (e) {}
  sqlEnqueue_(type, {
    occurredAt: sqlIso_(now), workDate: workDate, employeeCode: code, acCode: ac, employeeName: name,
    deviceId: device, photoFileId: fileId, photoUrl: url,
    latitude: lat, longitude: lng, gpsAccuracyM: accuracy, distanceM: distance, warning: (warns || []).join('; ')
  });
}

function sqlSign_(secret, ts, body) {
  var bytes = Utilities.computeHmacSha256Signature(ts + '.' + body, secret);
  return bytes.map(function (b) { return ('0' + (b < 0 ? b + 256 : b).toString(16)).slice(-2); }).join('');
}

function sqlPost_(cfg, body) {
  var ts = String(Math.floor(Date.now() / 1000));
  return UrlFetchApp.fetch(cfg.url, {
    method: 'post', contentType: 'application/json; charset=utf-8', payload: body,
    headers: { 'X-Timestamp': ts, 'X-Signature': sqlSign_(cfg.secret, ts, body) }, muteHttpExceptions: true
  });
}

function sqlSyncAcquire_() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(3000)) return false;
  try {
    var c = CacheService.getScriptCache();
    if (c.get('sqlsync:run')) return false;
    c.put('sqlsync:run', '1', 300);
    return true;
  } finally { lock.releaseLock(); }
}

function syncSqlQueue() {
  var cfg = sqlCfg_();
  if (!cfg || cfg.mode !== 'push') return;
  if (!sqlSyncAcquire_()) return;   // cờ riêng, KHÔNG giữ ScriptLock lúc gọi mạng để không chặn điểm danh
  try {
    var sh = getSqlQueueSheet_(), last = sh.getLastRow();
    if (last < 2) return;
    var rows = sh.getRange(2, 1, last - 1, SQLQ_HEADERS.length).getValues();
    var acCache = {}, next = 0;

    for (var b = 0; b < SQL_MAX_BATCHES; b++) {
      var idx = [], payloads = [];
      while (next < rows.length && idx.length < SQL_BATCH) {
        if (rows[next][4] === 'PENDING' || rows[next][4] === 'THIEU_AC') {
          try {
            var ev = JSON.parse(rows[next][3]);
            if (!ev.acCode && ev.employeeCode) ev.acCode = acForEvent_(ev, acCache);
            if (!ev.acCode) {
              if (rows[next][4] !== 'THIEU_AC') sh.getRange(next + 2, 5, 1, 3).setValues([['THIEU_AC', Number(rows[next][5]) || 0, 'Thiếu Mã chấm công']]);
            } else {
              idx.push(next);
              payloads.push(JSON.stringify(ev));
            }
          } catch (e) {
            sh.getRange(next + 2, 5, 1, 3).setValues([['FAILED', Number(rows[next][5]) || 0, 'JSON hỏng']]);
          }
        }
        next++;
      }
      if (!idx.length) break;

      var okMap = null, errAll = '';
      try {
        var resp = sqlPost_(cfg, '{"events":[' + payloads.join(',') + ']}'), http = resp.getResponseCode();
        if (http === 200) {
          okMap = {};
          (JSON.parse(resp.getContentText()).results || []).forEach(function (r) { okMap[r.eventId] = r; });
        } else errAll = 'HTTP ' + http + ': ' + resp.getContentText().slice(0, 150);
      } catch (err) { errAll = String(err).slice(0, 200); }

      var nowD = new Date();
      idx.forEach(function (i) {
        var id = rows[i][0], attempts = Number(rows[i][5]) || 0, r = okMap && okMap[id];
        var status, error = '', sent = '';
        if (r && r.ok) { status = 'SENT'; sent = nowD; }
        else {
          attempts++;
          error = r ? String(r.error || 'Lỗi không rõ').slice(0, 200) : (errAll || 'Không có phản hồi');
          status = attempts >= SQL_MAX_ATTEMPTS ? 'FAILED' : 'PENDING';
        }
        sh.getRange(i + 2, 5, 1, 4).setValues([[status, attempts, error, sent]]);
      });
      if (errAll) break;
    }

    var cutoff = Date.now() - SQL_KEEP_DAYS * 86400000, removed = 0;
    for (var j = rows.length - 1; j >= 0 && removed < 100; j--) {
      if (rows[j][4] === 'SENT' && isDate_(rows[j][7]) && rows[j][7].getTime() < cutoff) { sh.deleteRow(j + 2); removed++; }
    }
  } finally {
    CacheService.getScriptCache().remove('sqlsync:run');
  }
}

function setupSqlSync() {
  var url = 'https://api.congty.vn/api/attendance/events';
  var secret = 'THAY_BANG_CHUOI_BI_MAT_DAI_TU_24_KY_TU';
  if (!/^https:\/\//.test(url) || secret.length < 24 || secret.indexOf('THAY_BANG') === 0)
    throw new Error('Hãy sửa url (https) và secret (từ 24 ký tự) trong setupSqlSync() trước khi chạy.');
  PropertiesService.getScriptProperties().setProperties({ SQL_API_URL: url, SQL_API_SECRET: secret, SQL_MODE: 'push', SQL_SYNC: 'on' }, false);
  getSqlQueueSheet_();
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'syncSqlQueue') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('syncSqlQueue').timeBased().everyMinutes(1).create();
  return 'Đã bật đồng bộ SQL chế độ push.';
}

function setupSqlPull() {
  var p = PropertiesService.getScriptProperties(), secret = p.getProperty('SQL_API_SECRET');
  if (!secret || secret.length < 24 || p.getProperty('SQL_MODE') !== 'pull') secret = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  p.setProperties({ SQL_API_SECRET: secret, SQL_MODE: 'pull', SQL_SYNC: 'on' }, false);
  getSqlQueueSheet_();
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'syncSqlQueue') ScriptApp.deleteTrigger(t); });
  Logger.log('SECRET cho agent: ' + secret);
  return 'Đã bật chế độ pull. Xem SECRET trong Execution log và triển khai phiên bản mới Web App.';
}

function disableSqlSync() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'syncSqlQueue') ScriptApp.deleteTrigger(t); });
  PropertiesService.getScriptProperties().setProperty('SQL_SYNC', 'off');
  return 'Đã tắt đồng bộ SQL.';
}

function sqlSafeEq_(a, b) {
  a = String(a); b = String(b);
  if (a.length !== b.length) return false;
  var diff = 0;
  for (var i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function sqlCompanySecret_(master, companyId) { return sqlSign_(master, 'agent', companyId); }

// Chạy trong trình soạn Apps Script để lấy khóa riêng gửi từng công ty.
function inKhoaAgentCongTy() {
  var cfg = sqlCfg_();
  if (!cfg) throw new Error('Chưa bật đồng bộ SQL (chạy setupSqlPull).');
  Object.keys(getCompanies_()).forEach(function (id) {
    Logger.log(id + ' : ' + sqlCompanySecret_(cfg.secret, id.trim().toUpperCase()));
  });
}

function sqlAgentApi_(action, payload) {
  var cfg = sqlCfg_();
  if (!cfg || cfg.mode !== 'pull') return { ok: false, error: 'Chưa bật chế độ pull (chạy setupSqlPull).' };
  var ts = String(payload.ts || ''), dataStr = String(payload.data || '');
  if (!/^\d{9,12}$/.test(ts) || Math.abs(Date.now() / 1000 - Number(ts)) > 300) return { ok: false, error: 'Thời gian (ts) sai hoặc lệch quá 5 phút.' };
  var data;
  try { data = JSON.parse(dataStr || '{}') || {}; } catch (e) { return { ok: false, error: 'data không phải JSON.' }; }
  data.companyId = String(data.companyId || '').trim().toUpperCase();
  // Có companyId: phải ký bằng khóa riêng của công ty đó. Không có: khóa tổng.
  var key = data.companyId ? sqlCompanySecret_(cfg.secret, data.companyId) : cfg.secret;
  if (!sqlSafeEq_(sqlSign_(key, ts, action + '.' + dataStr), String(payload.sig || ''))) return { ok: false, error: 'Chữ ký không hợp lệ.' };
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { return action === 'sqlPull' ? sqlPull_(data) : sqlAck_(data); }
  finally { lock.releaseLock(); }
}

function sqlPull_(data) {
  var limit = Math.max(1, Math.min(Number(data.limit) || 50, 100));
  var sh = getSqlQueueSheet_(), last = sh.getLastRow();
  if (last < 2) return { ok: true, events: [] };
  var rows = sh.getRange(2, 1, last - 1, SQLQ_HEADERS.length).getValues();
  var acCache = {}, conflictCache = {}, companies = getCompanies_(), events = [];
  function mark(i, oldSt, st, msg) {
    if (oldSt !== st) sh.getRange(i + 2, 5, 1, 3).setValues([[st, Number(rows[i][5]) || 0, msg]]);
  }
  CTX_ = null;
  for (var i = 0; i < rows.length && events.length < limit; i++) {
    var st = rows[i][4];
    if (st !== 'PENDING' && st !== 'THIEU_AC' && st !== 'TRUNG_AC') continue;
    var ev;
    try { ev = JSON.parse(rows[i][3]); }
    catch (e) { mark(i, '', 'FAILED', 'Dữ liệu JSON hỏng'); continue; }
    var cid = String(ev.companyId || ''), co = cid ? companies[cid] : null;
    if (data.companyId && cid.toUpperCase() !== data.companyId) continue;
    if (cid && (!co || !co.active)) { mark(i, st, 'FAILED', 'Công ty ' + cid + ' không còn hoạt động'); continue; }
    if (co && !co.sql) { mark(i, st, 'TAT_SQL', 'Công ty ' + cid + ' đang tắt đẩy SQL'); continue; }
    var code = String(ev.employeeCode || '').trim();
    var ac = acForEvent_(ev, acCache);
    if (!ac) { mark(i, st, 'THIEU_AC', 'Mã NV ' + code + (cid ? ' (' + cid + ')' : '') + ' chưa có Mã chấm công'); continue; }
    if (co) {
      var cf = conflictCache[co.sqlGroup] || (conflictCache[co.sqlGroup] = acOwners_(co.sqlGroup));
      if (cf[ac] && cf[ac].indexOf(cid) >= 0) { mark(i, st, 'TRUNG_AC', 'Mã chấm công ' + ac + ' trùng giữa các công ty: ' + cf[ac].join(', ')); continue; }
    }
    if (st !== 'PENDING') sh.getRange(i + 2, 5, 1, 3).setValues([['PENDING', Number(rows[i][5]) || 0, '']]);
    events.push({
      eventId: String(rows[i][0]), eventType: ev.eventType, occurredAt: ev.occurredAt || '', workDate: ev.workDate || '',
      employeeCode: code, acCode: ac, cancelledEvents: ev.cancelledEvents || [],
      companyId: cid, sqlGroup: co ? co.sqlGroup : ''
    });
  }
  return { ok: true, events: events };
}

function sqlAck_(data) {
  var results = Array.isArray(data.results) ? data.results.slice(0, 200) : [];
  var sh = getSqlQueueSheet_(), last = sh.getLastRow();
  if (last < 2 || !results.length) return { ok: true, updated: 0 };
  var n = last - 1;
  var ids = sh.getRange(2, 1, n, 1).getValues();
  var st = sh.getRange(2, 5, n, 4).getValues();
  var pos = {};
  ids.forEach(function (r, i) { pos[String(r[0])] = i; });
  var now = new Date(), updated = 0;
  results.forEach(function (r) {
    var i = pos[String(r.eventId)];
    if (i === undefined) return;
    if (data.companyId) {
      var owner = '';
      try { owner = String(JSON.parse(sh.getRange(i + 2, 4).getValue()).companyId || '').toUpperCase(); } catch (e) {}
      if (owner !== data.companyId) return;
    }
    if (r.ok) st[i] = ['SENT', st[i][1], String(r.note || '').slice(0, 200), now];
    else {
      var attempts = (Number(st[i][1]) || 0) + 1;
      st[i] = [attempts >= SQL_MAX_ATTEMPTS ? 'FAILED' : 'PENDING', attempts, String(r.error || 'Lỗi không rõ').slice(0, 200), ''];
    }
    updated++;
  });
  sh.getRange(2, 5, n, 4).setValues(st);
  var cutoff = Date.now() - SQL_KEEP_DAYS * 86400000, removed = 0;
  for (var j = n - 1; j >= 0 && removed < 100; j--) {
    if (st[j][0] === 'SENT' && isDate_(st[j][3]) && st[j][3].getTime() < cutoff) { sh.deleteRow(j + 2); removed++; }
  }
  return { ok: true, updated: updated };
}

function retrySqlFailed() {
  var sh = getSqlQueueSheet_(), last = sh.getLastRow(), n = 0;
  if (last < 2) return 0;
  var st = sh.getRange(2, 5, last - 1, 2).getValues();
  st.forEach(function (r, i) { if (r[0] === 'FAILED' || r[0] === 'TAT_SQL') { sh.getRange(i + 2, 5, 1, 2).setValues([['PENDING', 0]]); n++; } });
  return 'Đã đặt lại ' + n + ' sự kiện.';
}

// ==================== XUẤT PMCC, ATTLOG.DAT & BỐC THĂM ====================
function exportPmcc(token, from, to, skipWarned, company) {
  return exportMulti_(token, from, to, skipWarned, company, exportPmccCore_);
}

function exportPmccCore_(from, to, skipWarned) {
  from = String(from || ''); to = String(to || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) return { success: false, message: 'Khoảng ngày không hợp lệ.' };
  if ((new Date(to) - new Date(from)) / 86400000 > 62) return { success: false, message: 'Chỉ xuất tối đa 62 ngày mỗi lần.' };

  var acMap = staffAcMap_(), punches = [], cancels = [], seen = {}, noAc = {}, badAc = {}, warned = 0, skipped = 0;
  function acOf(code, countMiss) {
    var ac = acMap[String(code).trim().toUpperCase()] || '';
    if (!ac) { if (countMiss) noAc[code] = (noAc[code] || 0) + 1; return ''; }
    if (!/^\d{1,9}$/.test(ac)) { if (countMiss) badAc[code] = ac; return ''; }
    return ac;
  }
  function workDay(dateCell, inCell) {
    return isDate_(dateCell) ? fmt_(dateCell, 'yyyy-MM-dd') : (isDate_(inCell) ? fmt_(inCell, 'yyyy-MM-dd') : '');
  }

  var sh = getLogSheet_(), last = sh.getLastRow();
  if (last >= 2) {
    sh.getRange(2, 1, last - 1, C.WARN).getValues().forEach(function (r) {
      var code = String(r[C.CODE - 1] || '').trim();
      if (!code) return;
      var wd = workDay(r[C.DATE - 1], r[C.IN - 1]);
      if (!wd || wd < from || wd > to) return;
      if (String(r[C.WARN - 1] || '').trim()) { warned++; if (skipWarned) { skipped++; return; } }
      var ac = acOf(code, true);
      if (!ac) return;
      [['IN', r[C.IN - 1]], ['OUT', r[C.OUT - 1]]].forEach(function (e) {
        if (!isDate_(e[1])) return;
        var t = fmt_(e[1], 'yyyyMMdd HH:mm:ss'), key = ac + '|' + t;
        if (seen[key]) return;
        seen[key] = 1;
        punches.push({ m: code, a: ac, t: t, k: e[0] });
      });
    });
  }

  var csh = getCancelSheet_(), cl = csh.getLastRow(), cseen = {};
  if (cl >= 2) {
    csh.getRange(2, 1, cl - 1, 4 + C.OUT).getValues().forEach(function (r) {
      var code = String(r[3 + C.CODE] || '').trim();
      if (!code) return;
      var wd = workDay(r[3 + C.DATE], r[3 + C.IN]);
      if (!wd || wd < from || wd > to) return;
      var ac = acOf(code, false);
      if (!ac) return;
      var all = String(r[2] || '').indexOf('cả ca') >= 0;
      [all ? r[3 + C.IN] : null, r[3 + C.OUT]].forEach(function (dt) {
        if (!isDate_(dt)) return;
        var t = fmt_(dt, 'yyyyMMdd HH:mm:ss'), key = ac + '|' + t;
        if (seen[key] || cseen[key]) return;
        cseen[key] = 1;
        cancels.push({ m: code, a: ac, t: t });
      });
    });
  }

  return {
    success: true, from: from, to: to, punches: punches, cancels: cancels,
    noAc: Object.keys(noAc).map(function (k) { return { m: k, n: noAc[k] }; }),
    badAc: Object.keys(badAc).map(function (k) { return { m: k, ac: badAc[k] }; }),
    warned: warned, skippedWarned: skipped
  };
}

function exportAttlogDat_(token, from, to, skipWarned, company) {
  return exportMulti_(token, from, to, skipWarned, company, exportAttlogCore_);
}

function exportAttlogCore_(from, to, skipWarned) {
  from = String(from || ''); to = String(to || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) return { success: false, message: 'Khoảng ngày không hợp lệ.' };
  if ((new Date(to) - new Date(from)) / 86400000 > 62) return { success: false, message: 'Chỉ xuất tối đa 62 ngày mỗi lần.' };

  var map = staffAcMap_(), sh = getLogSheet_(), last = sh.getLastRow();
  var records = [], missing = {}, invalid = {}, warned = 0, skipped = 0, seen = {};
  if (last >= 2) {
    sh.getRange(2, 1, last - 1, C.WARN).getValues().forEach(function (r) {
      var code = String(r[C.CODE - 1] || '').trim();
      if (!code) return;
      var day = isDate_(r[C.DATE - 1]) ? fmt_(r[C.DATE - 1], 'yyyy-MM-dd') : (isDate_(r[C.IN - 1]) ? fmt_(r[C.IN - 1], 'yyyy-MM-dd') : '');
      if (!day || day < from || day > to) return;
      if (String(r[C.WARN - 1] || '').trim()) { warned++; if (skipWarned) { skipped++; return; } }
      var ac = String(map[code.toUpperCase()] || '').trim();
      if (!ac) { missing[code] = (missing[code] || 0) + 1; return; }
      if (!/^\d{1,9}$/.test(ac)) { invalid[code] = ac; return; }
      [['IN', r[C.IN - 1], 0], ['OUT', r[C.OUT - 1], 1]].forEach(function (e) {
        if (!isDate_(e[1])) return;
        var dt = fmt_(e[1], 'yyyy-MM-dd HH:mm:ss'), key = ac + '|' + dt;
        if (seen[key]) return;
        seen[key] = 1;
        records.push({ ac: ac, datetime: dt, status: e[2], type: e[0], code: code });
      });
    });
  }
  records.sort(function (a, b) { return a.datetime.localeCompare(b.datetime) || Number(a.ac) - Number(b.ac) || a.status - b.status; });
  return {
    success: true, from: from, to: to, records: records,
    missing: Object.keys(missing).map(function (k) { return { code: k, count: missing[k] }; }),
    invalid: Object.keys(invalid).map(function (k) { return { code: k, ac: invalid[k] }; }),
    warned: warned, skippedWarned: skipped
  };
}

function getPresentEmployees_(token, date, mode, company) {
  var sc = scope_(token, company, true);
  if (sc.err) return sc.err;
  date = String(date || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { success: false, message: 'Ngày không hợp lệ.' };
  function tag(list, co) { (list || []).forEach(function (p) { p.company = co.id; p.companyName = co.name; }); return list; }
  if (!sc.all) {
    var one = presentCore_(date, mode);
    if (one && one.success && CTX_) tag(one.people, CTX_);
    return one;
  }
  var all = getCompanies_(), people = [], errors = [];
  Object.keys(all).forEach(function (id) {
    var co = all[id];
    if (!co.active) return;
    CTX_ = co;
    try {
      var r = presentCore_(date, mode);
      if (r && r.success) tag(r.people, co).forEach(function (p) { people.push(p); });
      else errors.push({ company: id, message: (r && r.message) || 'Lỗi không rõ' });
    } catch (e) { errors.push({ company: id, message: String(e.message || e) }); }
  });
  CTX_ = null;
  people.sort(function (a, b) { return a.company.localeCompare(b.company) || a.code.localeCompare(b.code, undefined, { numeric: true }); });
  return { success: true, date: date, mode: mode || 'onsite', people: people, errors: errors };
}

function presentCore_(date, mode) {

  var sh = getLogSheet_(), last = sh.getLastRow(), by = {}, cancelled = {};
  var cs = getCancelSheet_(), cl = cs.getLastRow();
  if (cl >= 2) {
    cs.getRange(2, 1, cl - 1, 4 + C.OUT).getValues().forEach(function (r) {
      var code = String(r[3 + C.CODE] || '').trim().toUpperCase();
      var all = String(r[2] || '').toLowerCase().indexOf('cả ca') >= 0;
      var tin = r[3 + C.IN], tout = r[3 + C.OUT];
      if (code) {
        if (all && isDate_(tin)) cancelled[code + '|' + tin.getTime()] = 1;
        if (isDate_(tout)) cancelled[code + '|' + tout.getTime()] = 1;
      }
    });
  }
  if (last >= 2) {
    sh.getRange(2, 1, last - 1, C.OUT).getValues().forEach(function (r) {
      var code = String(r[C.CODE - 1] || '').trim(), key = code.toUpperCase();
      if (!code) return;
      var day = isDate_(r[C.DATE - 1]) ? fmt_(r[C.DATE - 1], 'yyyy-MM-dd') : (isDate_(r[C.IN - 1]) ? fmt_(r[C.IN - 1], 'yyyy-MM-dd') : '');
      if (day !== date) return;
      var tin = r[C.IN - 1], tout = r[C.OUT - 1];
      if (isDate_(tin) && !cancelled[key + '|' + tin.getTime()]) {
        by[key] = {
          code: code, name: String(r[C.NAME - 1] || ''),
          inTime: fmt_(tin, 'HH:mm:ss'), outTime: isDate_(tout) ? fmt_(tout, 'HH:mm:ss') : '',
          present: !isDate_(tout)
        };
      }
    });
  }
  var people = Object.keys(by).map(function (k) { return by[k]; }).filter(function (x) { return mode === 'attended' || x.present; });
  people.sort(function (a, b) { return a.code.localeCompare(b.code, undefined, { numeric: true }); });
  return { success: true, date: date, mode: mode || 'onsite', people: people };
}


// ===== HẬU KIỂM ẢNH NHÂN VIÊN =====
var IMAGE_AUDIT_SHEET = 'HauKiemAnh';
var REVIEW_DRIVE_FOLDER_PROP = 'REVIEW_PHOTO_FOLDER_ID';

function setReviewDriveFolder_(token, folderId, company) {
  var g = guard_(token, company); if (g) return g;
  folderId = String(folderId || '').trim();
  if (!/^[A-Za-z0-9_-]{10,}$/.test(folderId)) return { success: false, message: 'Folder ID Google Drive không hợp lệ.' };
  try {
    var folder = DriveApp.getFolderById(folderId);
    // Force a read to verify current account has access.
    folder.getName();
    PropertiesService.getScriptProperties().setProperty(reviewFolderKey_(), folderId);
    CacheService.getScriptCache().remove(ckey_('review:drive:index:v2:n'));
    return { success: true, folderName: folder.getName(), message: 'Đã kết nối thư mục ảnh hồ sơ trên Google Drive.' };
  } catch (e) {
    return { success: false, message: 'Không truy cập được thư mục. Hãy kiểm tra Folder ID và quyền của tài khoản triển khai Apps Script.' };
  }
}

// Cache lớn: CacheService giới hạn ~100KB/khóa nên chia khúc để danh sách trên ~1000 nhân viên vẫn được cache.
function cacheBig_(key, ttlSec, loader) {
  var cache = CacheService.getScriptCache(), meta = cache.get(key + ':n');
  if (meta) {
    var n = Number(meta), keys = [], i;
    for (i = 0; i < n; i++) keys.push(key + ':' + i);
    var parts = cache.getAll(keys), txt = '';
    for (i = 0; i < n; i++) { if (parts[keys[i]] === undefined) { txt = null; break; } txt += parts[keys[i]]; }
    if (txt !== null) { try { return JSON.parse(txt); } catch (e) {} }
  }
  var val = loader();
  if (val === null || val === undefined) return val;
  try {
    var str = JSON.stringify(val), size = 80000, put = {}, cnt = 0;
    for (var o = 0; o < str.length; o += size) { put[key + ':' + cnt] = str.substr(o, size); cnt++; }
    if (cnt && cnt <= 40) { put[key + ':n'] = String(cnt); cache.putAll(put, ttlSec); }
  } catch (e) {}
  return val;
}

function cacheBigRemove_(key) {
  var c = CacheService.getScriptCache(), n = Number(c.get(key + ':n') || 0), ks = [key + ':n'];
  for (var i = 0; i < n; i++) ks.push(key + ':' + i);
  c.removeAll(ks);
}

function reviewSheetKey_() { return 'REVIEW_PHOTO_SHEET_ID' + (CTX_ ? ':' + CTX_.id : ''); }

function refFileIdFromCell_(v) {
  v = String(v || '').trim();
  if (!v) return '';
  var id = driveFileId_(v);
  if (id) return id;
  return /^[A-Za-z0-9_-]{25,}$/.test(v) ? v : '';
}

function getReviewDriveIndex_() {
  return cacheBig_(ckey_('review:drive:index:v2'), 300, function () {
    var id = reviewFolderId_();
    if (!id) return {};
    var out = {}, duplicates = {}, scanned = 0, MAX_FILES = 6000;
    var queue = [{ f: DriveApp.getFolderById(id), d: 0 }];
    while (queue.length && scanned < MAX_FILES) {
      var cur = queue.shift(), files = cur.f.getFiles();
      while (files.hasNext() && scanned < MAX_FILES) {
        var f = files.next(), name = f.getName(); scanned++;
        if (f.isTrashed()) continue;
        var base = name.replace(/\.[^.]+$/, '').trim().toUpperCase();
        // Chỉ nhận tên file trùng chính xác mã nhân viên để tránh ghép nhầm.
        if (!/^[A-Z0-9_-]{2,40}$/.test(base)) continue;
        if (!/^image\/(jpeg|png|webp)$/.test(f.getMimeType())) continue;
        if (out[base]) duplicates[base] = true;
        else out[base] = { fileId: f.getId(), name: name };
      }
      if (cur.d < 2 && typeof cur.f.getFolders === 'function') {
        var subs = cur.f.getFolders();
        while (subs.hasNext()) queue.push({ f: subs.next(), d: cur.d + 1 });
      }
    }
    Object.keys(duplicates).forEach(function (code) { delete out[code]; });
    return { byCode: out, duplicates: duplicates, truncated: scanned >= MAX_FILES };
  }) || {};
}

// Kết nối một Google Sheet riêng chứa danh sách ảnh hồ sơ (cột Mã NV + cột Link ảnh). Bỏ trống = gỡ kết nối.
function setReviewPhotoSheet_(token, sheetUrl, company) {
  var g = guard_(token, company); if (g) return g;
  var raw = String(sheetUrl || '').trim();
  if (!raw) {
    PropertiesService.getScriptProperties().deleteProperty(reviewSheetKey_());
    CacheService.getScriptCache().remove(ckey_('review:sheet:v1:n'));
    return { success: true, message: 'Đã gỡ Sheet ảnh hồ sơ riêng. Hệ thống dùng cột ảnh trong sheet NhanVien (nếu có).' };
  }
  var m = raw.match(/\/d\/([A-Za-z0-9_-]{20,})/), id = m ? m[1] : (/^[A-Za-z0-9_-]{20,}$/.test(raw) ? raw : '');
  if (!id) return { success: false, message: 'Link Google Sheet không hợp lệ.' };
  try {
    var ss = SpreadsheetApp.openById(id), sh = ss.getSheets()[0];
    var cols = refSheetColumns_(sh);
    if (cols.code < 0 || cols.link < 0) return { success: false, message: 'Sheet cần có tiêu đề cột "Mã NV" và "Link ảnh" (hoặc "Ảnh"/"Hình ảnh") ở dòng 1.' };
    PropertiesService.getScriptProperties().setProperty(reviewSheetKey_(), id);
    CacheService.getScriptCache().remove(ckey_('review:sheet:v1:n'));
    return { success: true, sheetName: ss.getName(), message: 'Đã kết nối Sheet ảnh hồ sơ: ' + ss.getName() };
  } catch (e) { return { success: false, message: 'Không mở được Google Sheet. Hãy chia sẻ quyền xem cho tài khoản triển khai Apps Script.' }; }
}

function refSheetColumns_(sh) {
  var lastCol = Math.max(sh.getLastColumn(), 1);
  var head = sh.getRange(1, 1, 1, lastCol).getValues()[0].map(normHeader_);
  function find(names) { for (var i = 0; i < head.length; i++) if (names.indexOf(head[i]) !== -1) return i; return -1; }
  return { code: find(['manv', 'manhanvien', 'ma']), link: find(['linkanh', 'anh', 'hinhanh', 'anhhoso', 'photo', 'link', 'url']) };
}

// Gộp nguồn ảnh hồ sơ theo mã NV. Ưu tiên: Sheet ảnh riêng > cột ảnh trong NhanVien > thư mục Drive.
function getReferenceMap_() {
  var drive = getReviewDriveIndex_() || {}, byCode = {}, source = {}, dup = drive.duplicates || {};
  var dBy = drive.byCode || {};
  Object.keys(dBy).forEach(function (c) { byCode[c] = { fileId: dBy[c].fileId, name: dBy[c].name, source: 'Google Drive' }; });
  var staff = loadAllStaff_() || {};
  Object.keys(staff).forEach(function (c) {
    var fid = refFileIdFromCell_(staff[c].photo);
    if (fid) { byCode[c] = { fileId: fid, name: c, source: 'Google Sheet' }; delete dup[c]; }
  });
  var sheetId = PropertiesService.getScriptProperties().getProperty(reviewSheetKey_());
  if (sheetId) {
    var rows = cacheBig_(ckey_('review:sheet:v1'), 300, function () {
      var res = {};
      try {
        var sh = SpreadsheetApp.openById(sheetId).getSheets()[0], cols = refSheetColumns_(sh), last = sh.getLastRow();
        if (last >= 2 && cols.code >= 0 && cols.link >= 0) {
          var w = Math.max(cols.code, cols.link) + 1, vals = sh.getRange(2, 1, last - 1, w).getValues();
          vals.forEach(function (r) {
            var c = String(r[cols.code] || '').trim().toUpperCase(), fid = refFileIdFromCell_(r[cols.link]);
            if (c && fid) res[c] = fid;
          });
        }
      } catch (e) {}
      return res;
    }) || {};
    Object.keys(rows).forEach(function (c) { byCode[c] = { fileId: rows[c], name: c, source: 'Google Sheet' }; delete dup[c]; });
  }
  return { byCode: byCode, duplicates: dup, truncated: !!drive.truncated };
}

function getImageAuditData_(token, dateStr, company) {
  var g = guard_(token, company); if (g) return g;
  dateStr = String(dateStr || fmt_(new Date(), 'yyyy-MM-dd'));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return { success: false, message: 'Ngày hậu kiểm không hợp lệ.' };
  try {
    var dashboard = dashboardCore_(dateStr);
    if (!dashboard || !dashboard.success) return dashboard || { success: false, message: 'Không tải được dữ liệu điểm danh.' };
    var driveIndex = getReferenceMap_(), index = driveIndex.byCode || {}, duplicates = driveIndex.duplicates || {}, staff = loadAllStaff_() || {};
    // Đọc nhật ký trước khi dựng rows. Bản trước tham chiếu auditMap trước khi khởi tạo,
    // gây lỗi TypeError khi tải danh sách hậu kiểm.
    var auditSh = getImageAuditSheet_(), auditMap = {};
    if (auditSh.getLastRow() > 1) {
      var auditValues = auditSh.getRange(2, 1, auditSh.getLastRow() - 1, Math.max(11, auditSh.getLastColumn())).getValues();
      auditValues.forEach(function (a) {
        var ad = String(a[1] || ''), ac = String(a[2] || '').trim().toUpperCase(), ae = String(a[4] || '');
        if (String(a[17] || '') === 'AI') return; // dòng do AI tự động ghi không thay thế quyết định của người hậu kiểm
        if (ad === dateStr && ac && ae) auditMap[ac + '|' + (ae === 'Ra' ? 'out' : 'in')] = { decision: String(a[5] || ''), note: String(a[6] || ''), reviewer: String(a[7] || ''), checkedAt: isDate_(a[0]) ? fmt_(a[0], 'yyyy-MM-dd HH:mm:ss') : '' };
      });
    }
    var people = (dashboard.detailRecords || []).filter(function (r) { return r && r.id && (r.photoInId || r.photoOutId || r.timeIn !== '--:--'); });
    var rows = people.map(function (r) {
      var code = String(r.id || '').trim().toUpperCase(), ref = index[code] || null;
      return {
        code: code, name: r.name || (staff[code] && staff[code].name) || '', dept: r.dept || '',
        date: dateStr, timeIn: r.timeIn || '', timeOut: r.timeOut || '',
        photoInId: r.photoInId || '', photoOutId: r.photoOutId || '',
        referencePhotoId: ref ? ref.fileId : '', referencePhotoName: ref ? ref.name : '', referenceSource: ref ? ref.source : '',
        driveReferenceAvailable: !!ref, referenceAmbiguous: !!duplicates[code],
        // GPS được thu tại thiết bị điểm danh bằng Geolocation API và đã được backend lưu trong ChamCong.
        latIn: r.latIn || null, lngIn: r.lngIn || null, accuracyIn: r.accuracyIn || null, distanceIn: r.distanceIn || null,
        latOut: r.latOut || null, lngOut: r.lngOut || null, accuracyOut: r.accuracyOut || null, distanceOut: r.distanceOut || null,
        warning: r.warning || '',
        auditIn: auditMap[code + '|in'] || null, auditOut: auditMap[code + '|out'] || null
      };
    });
    var folderId = reviewFolderId_();
    var folderName = '';
    if (folderId) { try { folderName = DriveApp.getFolderById(folderId).getName(); } catch (e) {} }
    return { success: true, date: dateStr, rows: rows, driveFolderConfigured: !!folderId, driveFolderName: folderName, count: rows.length, referenceCount: Object.keys(index).length, referenceTruncated: !!driveIndex.truncated };
  } catch (e) { return { success: false, message: 'Lỗi tải hậu kiểm: ' + e.toString() }; }
}

function getImageAuditSheet_() {
  var ss = getDataSS_(), sh = ss.getSheetByName(IMAGE_AUDIT_SHEET);
  var headers = ['Thời điểm','Ngày điểm danh','Mã NV','Họ tên','Lượt','Kết quả hậu kiểm','Ghi chú','Người hậu kiểm','ID ảnh selfie','ID ảnh hồ sơ','Nguồn ảnh hồ sơ','Vĩ độ điểm danh','Kinh độ điểm danh','Sai số GPS (m)','Khoảng cách vùng cho phép (m)','Điểm AI (%)','Kết quả AI','Nguồn đánh giá'];
  if (!sh) sh = ss.insertSheet(IMAGE_AUDIT_SHEET);
  if (sh.getLastRow() === 0) { sh.appendRow(headers); sh.setFrozenRows(1); }
  else if (sh.getLastColumn() < headers.length) sh.getRange(1, sh.getLastColumn() + 1, 1, headers.length - sh.getLastColumn()).setValues([headers.slice(sh.getLastColumn())]);
  sh.getRange(1,1,1,headers.length).setFontWeight('bold');
  return sh;
}

function saveImageAuditDecision_(d) {
  d = d || {};
  var g = guard_(d.token, d.company); if (g) return g;
  var date = String(d.date || ''), code = String(d.code || '').trim().toUpperCase();
  var event = d.event === 'out' ? 'Ra' : (d.event === 'in' ? 'Vào' : '');
  var decision = String(d.decision || '');
  var allowed = ['Khớp ảnh','Không khớp','Thiếu ảnh hồ sơ','Thiếu ảnh điểm danh','Cần kiểm tra lại'];
  var note = String(d.note || '').trim().slice(0, 500);
  var selfieId = String(d.selfieId || ''), referenceId = String(d.referenceId || '');
  var source = ['Máy tính','Google Drive','Google Sheet','Không có ảnh','Trùng mã'].indexOf(String(d.source || '')) >= 0 ? String(d.source) : 'Không có ảnh';
  var gps = d.gps || {}, lat = gps.lat === '' || gps.lat === null || gps.lat === undefined ? '' : Number(gps.lat), lng = gps.lng === '' || gps.lng === null || gps.lng === undefined ? '' : Number(gps.lng), accuracy = gps.accuracy === '' || gps.accuracy === null || gps.accuracy === undefined ? '' : Number(gps.accuracy), distance = gps.distance === '' || gps.distance === null || gps.distance === undefined ? '' : Number(gps.distance);
  if ((lat !== '' && (!isFinite(lat) || lat < -90 || lat > 90)) || (lng !== '' && (!isFinite(lng) || lng < -180 || lng > 180))) return { success: false, message: 'Tọa độ GPS không hợp lệ.' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^[A-Z0-9_-]{2,40}$/.test(code) || !event || allowed.indexOf(decision) < 0)
    return { success: false, message: 'Thông tin hậu kiểm không hợp lệ.' };
  if (note.length > 500) return { success: false, message: 'Ghi chú quá dài.' };
  var staff = (loadAllStaff_() || {})[code];
  if (!staff) return { success: false, message: 'Không tìm thấy mã nhân viên trong danh sách nhân sự.' };
  var lock = LockService.getScriptLock(); lock.waitLock(15000);
  try {
    var sh = getImageAuditSheet_();
    sh.appendRow([new Date(), date, code, staff.name || '', event, decision, note, ((SESSION_ && SESSION_.user) || getAdminCredentials_().username), selfieId, referenceId, source, lat, lng, accuracy, distance]);
    return { success: true, message: 'Đã lưu kết quả hậu kiểm.' };
  } finally { lock.releaseLock(); }
}

// Nhân viên đã nghỉ: có "Ngày nghỉ" hoặc cột Trạng thái/Tình trạng ghi nghỉ việc / thôi việc / resigned / inactive.
function isInactiveStaff_(st) {
  if (!st) return false;
  if (st.leaveDate) return true;
  var v = normHeader_(st.status);
  return !!v && /(nghi|thoiviec|resign|inactive|off|terminated)/.test(v) && !/(dangl|working|active$)/.test(v);
}

// ===== HẬU KIỂM AI HÀNG LOẠT (nhiều ngày) =====
function getAuditBatch_(token, from, to, withRefs, company) {
  var g = guard_(token, company); if (g) return g;
  from = String(from || ''); to = String(to || from || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) return { success: false, message: 'Khoảng ngày không hợp lệ.' };
  var d0 = new Date(from + 'T00:00:00+07:00'), d1 = new Date(to + 'T00:00:00+07:00');
  var days = Math.round((d1 - d0) / 86400000) + 1;
  if (days > 31) return { success: false, message: 'Mỗi lần chạy tối đa 31 ngày. Hãy chia nhỏ khoảng ngày.' };
  var started = Date.now(), rows = [], done = 0, meta = {};
  for (var i = 0; i < days; i++) {
    if (Date.now() - started > 270000) return { success: false, message: 'Quá thời gian xử lý ở ngày ' + fmt_(new Date(d0.getTime() + i * 86400000), 'yyyy-MM-dd') + '. Hãy chọn khoảng ngày ngắn hơn.' };
    var ds = fmt_(new Date(d0.getTime() + i * 86400000), 'yyyy-MM-dd');
    var r = getImageAuditData_(token, ds, company);
    if (!r || !r.success) return r || { success: false, message: 'Không tải được dữ liệu ngày ' + ds };
    rows = rows.concat(r.rows || []); done++; meta = r;
  }
  var out = { success: true, from: from, to: to, days: done, rows: rows, count: rows.length, referenceCount: meta.referenceCount || 0, referenceTruncated: !!meta.referenceTruncated };
  var allStaff = loadAllStaff_() || {}, activeCodes = [], inactiveCount = 0;
  Object.keys(allStaff).forEach(function (c) { if (isInactiveStaff_(allStaff[c])) inactiveCount++; else activeCodes.push(c); });
  out.activeCodes = activeCodes; out.inactiveCount = inactiveCount; out.staffTotal = Object.keys(allStaff).length;
  if (withRefs) {
    var map = getReferenceMap_(), staff = loadAllStaff_() || {}, refs = [];
    Object.keys(map.byCode).forEach(function (c) {
      if (map.duplicates && map.duplicates[c]) return;
      refs.push({ code: c, name: (staff[c] && staff[c].name) || '', fileId: map.byCode[c].fileId, source: map.byCode[c].source });
    });
    out.refs = refs;
  }
  return out;
}

function saveImageAuditBatch_(d) {
  d = d || {};
  var g = guard_(d.token, d.company); if (g) return g;
  var items = Array.isArray(d.items) ? d.items.slice(0, 200) : [];
  if (!items.length) return { success: false, message: 'Không có kết quả để lưu.' };
  var aiAllowed = ['Khớp cao', 'Cần xem', 'Không khớp (thấp)', 'Nghi chấm hộ', 'Không thấy mặt', 'Nhiều khuôn mặt', 'Thiếu ảnh hồ sơ', 'Thiếu ảnh điểm danh', 'Ảnh hồ sơ không dùng được', 'Lỗi xử lý'];
  var staff = loadAllStaff_() || {}, now = new Date(), user = ((SESSION_ && SESSION_.user) || getAdminCredentials_().username), rows = [], skipped = 0;
  items.forEach(function (it) {
    var date = String(it.date || ''), code = String(it.code || '').trim().toUpperCase();
    var event = it.event === 'out' ? 'Ra' : (it.event === 'in' ? 'Vào' : '');
    var ai = String(it.aiResult || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^[A-Z0-9_-]{2,40}$/.test(code) || !event || aiAllowed.indexOf(ai) < 0 || !staff[code]) { skipped++; return; }
    var score = it.score === '' || it.score === null || it.score === undefined ? '' : Math.max(0, Math.min(100, Number(it.score)));
    if (score !== '' && !isFinite(score)) score = '';
    var decision = ai === 'Thiếu ảnh hồ sơ' ? 'Thiếu ảnh hồ sơ' : (ai === 'Thiếu ảnh điểm danh' ? 'Thiếu ảnh điểm danh' : 'Cần kiểm tra lại');
    var source = ['Máy tính', 'Google Drive', 'Google Sheet', 'Không có ảnh', 'Trùng mã'].indexOf(String(it.source || '')) >= 0 ? String(it.source) : 'Không có ảnh';
    var note = String(it.note || '').slice(0, 480);
    rows.push([now, date, code, staff[code].name || '', event, decision, 'AI: ' + note, user, String(it.selfieId || '').slice(0, 80), String(it.referenceId || '').slice(0, 80), source, '', '', '', '', score, ai, 'AI']);
  });
  if (!rows.length) return { success: false, message: 'Không có dòng hợp lệ để lưu.' };
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var sh = getImageAuditSheet_(), start = sh.getLastRow() + 1;
    sh.getRange(start, 1, rows.length, rows[0].length).setValues(rows);
    return { success: true, saved: rows.length, skipped: skipped, message: 'Đã lưu ' + rows.length + ' kết quả AI vào sheet ' + IMAGE_AUDIT_SHEET + '.' };
  } finally { lock.releaseLock(); }
}

// =====================================================================
// ==================== ĐA CÔNG TY (MULTI-TENANT) ======================
// =====================================================================
// Chế độ nhiều công ty tự bật khi sheet "CongTy" (trong Spreadsheet chính) có ít nhất một công ty ở trạng thái BAT.
// Không có công ty nào -> hệ thống chạy như bản một công ty cũ (dữ liệu trong Spreadsheet chính).
//
// Mỗi công ty có: Google Sheet riêng (NhanVien, ChamCong, DaHuy, HauKiemAnh), thư mục Drive ảnh riêng,
// tài khoản admin riêng (chỉ thấy dữ liệu công ty mình). Super admin thấy tất cả.
// Khóa nhân viên luôn là (Mã công ty + Mã NV) vì mỗi công ty có Sheet riêng nên mã NV / họ tên / Mã chấm công
// trùng giữa các công ty không còn lẫn dữ liệu.
// Riêng Mã chấm công: nếu hai công ty cùng "Nhóm SQL" (cùng một database PMCC) thì Mã chấm công phải khác nhau,
// hệ thống tự phát hiện và chặn ghi các lượt trùng (trạng thái TRUNG_AC) thay vì ghi nhầm người.

function ckey_(k) { return (CTX_ ? 'co:' + CTX_.id + ':' : '') + k; }
function failMsg_(m) { return { success: false, ok: false, message: m }; }
function expiredMsg_() { return failMsg_('Phiên đăng nhập hết hạn. Vui lòng đăng nhập lại.'); }

function flag_(v, def) {
  var t = normHeader_(v);
  if (!t) return def;
  return ['co', 'yes', 'true', '1', 'bat', 'x', 'on'].indexOf(t) >= 0;
}

function extractDriveId_(s) {
  s = String(s || '').trim();
  var m = s.match(/\/(?:d|folders)\/([A-Za-z0-9_-]{10,})/) || s.match(/[?&]id=([A-Za-z0-9_-]{10,})/);
  if (m) return m[1];
  return /^[A-Za-z0-9_-]{10,}$/.test(s) ? s : '';
}

function finiteOrNull_(v, lo, hi) {
  if (v === '' || v === null || v === undefined) return null;
  v = Number(v);
  return isFinite(v) && v >= lo && v <= hi ? v : null;
}

function masterId_() { try { return getSS_().getId(); } catch (e) { return ''; } }

function registrySheet_() {
  var ss = getSS_(), sh = ss.getSheetByName(SHEET_COMPANY);
  if (!sh) {
    sh = ss.insertSheet(SHEET_COMPANY);
    sh.appendRow(CO_HEADERS);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, CO_HEADERS.length).setFontWeight('bold');
    sh.setColumnWidth(2, 220); sh.setColumnWidth(3, 320); sh.setColumnWidth(4, 320); sh.setColumnWidth(13, 360);
  }
  return sh;
}

function clearRegistryCache_() { CacheService.getScriptCache().remove('co:registry:v1'); }

function getCompanies_() {
  return cacheJson_('co:registry:v1', 120, function () {
    var sh = getSS_().getSheetByName(SHEET_COMPANY), out = {};
    if (!sh || sh.getLastRow() < 2) return out;
    var rows = sh.getRange(2, 1, sh.getLastRow() - 1, CO_HEADERS.length).getValues();
    rows.forEach(function (r) {
      var id = String(r[0] || '').trim().toUpperCase();
      if (!/^[A-Z0-9_-]{2,20}$/.test(id) || out[id]) return;
      out[id] = {
        id: id,
        name: String(r[1] || id).trim(),
        sheetId: extractDriveId_(r[2]),
        folderId: extractDriveId_(r[3]),
        adminUser: String(r[4] || '').trim(),
        adminHash: String(r[5] || '').trim(),
        geoOwn: flag_(r[6], false),
        lat: finiteOrNull_(r[7], -90, 90),
        lng: finiteOrNull_(r[8], -180, 180),
        sql: flag_(r[9], true),
        sqlGroup: String(r[10] || 'MAIN').trim().toUpperCase() || 'MAIN',
        active: flag_(r[11], true)
      };
    });
    return out;
  }) || {};
}

function tenantMode_() {
  var all = getCompanies_();
  return Object.keys(all).some(function (k) { return all[k].active; });
}

function useCompany_(id) {
  id = String(id || '').trim().toUpperCase();
  var co = getCompanies_()[id];
  if (!co || !co.active) throw new Error('Công ty không tồn tại hoặc đã tạm tắt.');
  if (!co.sheetId) throw new Error('Công ty ' + id + ' chưa có link Google Sheet.');
  CTX_ = co;
  return co;
}

function getDataSS_() {
  if (!CTX_) return getSS_();
  var id = CTX_.sheetId;
  if (id === masterId_()) return getSS_();
  if (!DATA_SS_MEMO_[id]) {
    try { DATA_SS_MEMO_[id] = SpreadsheetApp.openById(id); }
    catch (e) { throw new Error('Không mở được Google Sheet của công ty ' + CTX_.id + '. Công ty cần chia sẻ quyền Chỉnh sửa cho tài khoản chạy Apps Script.'); }
  }
  return DATA_SS_MEMO_[id];
}

// ---------- Phiên đăng nhập & phạm vi dữ liệu ----------
function hashPw_(pw, salt) {
  salt = salt || Utilities.getUuid().replace(/-/g, '').slice(0, 16);
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + ':' + pw, Utilities.Charset.UTF_8);
  return salt + '$' + Utilities.base64Encode(bytes);
}

function verifyPw_(pw, stored) {
  stored = String(stored || '');
  var i = stored.indexOf('$');
  if (i < 1) return false;
  return sqlSafeEq_(hashPw_(String(pw || ''), stored.slice(0, i)), stored);
}

function loginFail_(key) {
  var c = CacheService.getScriptCache();
  c.put(key, String(Number(c.get(key) || 0) + 1), 900);
}

function companyList_(s) {
  var all = getCompanies_(), list = [];
  Object.keys(all).forEach(function (id) {
    var c = all[id];
    if (s.role === 'company' && id !== s.company) return;
    list.push({ id: id, name: c.name, active: c.active, geoOwn: c.geoOwn, sql: c.sql });
  });
  list.sort(function (a, b) { return a.name.localeCompare(b.name, 'vi'); });
  return list;
}

function adminSession_(token) {
  if (!token) return null;
  var v = CacheService.getScriptCache().get('admin:' + String(token));
  if (!v) return null;
  if (v === '1') return { role: 'super', user: getAdminCredentials_().username, company: '' };
  try { var s = JSON.parse(v); return s && s.role ? s : null; } catch (e) { return null; }
}

// Kiểm tra phiên + chọn công ty. allowAll: cho phép company = 'ALL' (chỉ super admin).
function scope_(token, company, allowAll) {
  var s = adminSession_(token);
  if (!s) return { err: expiredMsg_() };
  SESSION_ = s; CTX_ = null;
  if (!tenantMode_()) return s.role === 'super' ? { all: false, session: s } : { err: expiredMsg_() };
  if (s.role === 'company') {
    try { useCompany_(s.company); } catch (e) { return { err: failMsg_(String(e.message || e)) }; }
    return { all: false, session: s };
  }
  var id = String(company || '').trim().toUpperCase();
  if (id === 'ALL') {
    if (!allowAll) return { err: failMsg_('Chức năng này cần chọn một công ty cụ thể (không dùng "Tất cả công ty").') };
    return { all: true, session: s };
  }
  if (!id) return { err: failMsg_('Hãy chọn công ty.') };
  try { useCompany_(id); } catch (e) { return { err: failMsg_(String(e.message || e)) }; }
  return { all: false, session: s };
}

function guard_(token, company) {
  var sc = scope_(token, company, false);
  return sc.err || null;
}

function canReadFile_(fileId) {
  if (!CTX_ || (SESSION_ && SESSION_.role === 'super')) return true;
  var cache = CacheService.getScriptCache(), key = 'own:' + CTX_.id + ':' + fileId, hit = cache.get(key);
  if (hit) return hit === '1';
  var ok = false;
  try {
    var allowed = {}, rf = reviewFolderId_();
    allowed[CTX_.folderId] = 1;
    if (rf) allowed[rf] = 1;
    // Đi ngược tối đa 3 cấp thư mục cha để nhận cả ảnh nằm trong thư mục con của thư mục được phép.
    var level = [DriveApp.getFileById(fileId)];
    for (var depth = 0; depth < 4 && !ok && level.length; depth++) {
      var next = [];
      for (var i = 0; i < level.length && !ok; i++) {
        var it = level[i].getParents();
        while (it.hasNext()) { var par = it.next(); if (allowed[par.getId()]) { ok = true; break; } next.push(par); }
      }
      level = next;
    }
  } catch (e) {}
  cache.put(key, ok ? '1' : '0', 21600);
  return ok;
}

function reviewFolderKey_() { return REVIEW_DRIVE_FOLDER_PROP + (CTX_ ? ':' + CTX_.id : ''); }
function reviewFolderId_() {
  var p = PropertiesService.getScriptProperties();
  return p.getProperty(reviewFolderKey_()) || (CTX_ && CTX_.sheetId === masterId_() ? (p.getProperty(REVIEW_DRIVE_FOLDER_PROP) || '') : '');
}

function getCompaniesPublic_() {
  var all = getCompanies_(), list = [];
  Object.keys(all).forEach(function (id) { if (all[id].active) list.push({ id: id, name: all[id].name }); });
  list.sort(function (a, b) { return a.name.localeCompare(b.name, 'vi'); });
  return { success: true, tenant: list.length > 0, companies: list };
}

function changeMyPassword(token, oldPw, newPw) {
  var s = adminSession_(token);
  if (!s) return expiredMsg_();
  if (s.role !== 'company') return failMsg_('Super admin đổi mật khẩu bằng hàm setAdminCredentials() trong Apps Script.');
  newPw = String(newPw || '');
  if (newPw.length < 8) return failMsg_('Mật khẩu mới cần ít nhất 8 ký tự.');
  var co = getCompanies_()[s.company];
  if (!co || !verifyPw_(oldPw, co.adminHash)) { Utilities.sleep(500); return failMsg_('Mật khẩu hiện tại không đúng.'); }
  var lock = LockService.getScriptLock(); lock.waitLock(15000);
  try {
    var row = registryRow_(s.company);
    if (!row) return failMsg_('Không tìm thấy công ty.');
    registrySheet_().getRange(row, 6).setValue(hashPw_(newPw));
    clearRegistryCache_();
    return { success: true, message: 'Đã đổi mật khẩu.' };
  } finally { lock.releaseLock(); }
}

function registryRow_(id) {
  var sh = registrySheet_(), last = sh.getLastRow();
  if (last < 2) return 0;
  var ids = sh.getRange(2, 1, last - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) if (String(ids[i][0] || '').trim().toUpperCase() === id) return i + 2;
  return 0;
}

// ---------- Vị trí điểm danh riêng của công ty ----------
function writeCompanyGeo_(id, lat, lng, enableOwn) {
  var lock = LockService.getScriptLock(); lock.waitLock(15000);
  try {
    var row = registryRow_(id);
    if (!row) return false;
    var sh = registrySheet_();
    if (enableOwn) sh.getRange(row, 7).setValue('CO');
    sh.getRange(row, 8, 1, 2).setValues([[lat, lng]]);
    clearRegistryCache_();
    return true;
  } finally { lock.releaseLock(); }
}

// ---------- Quản lý công ty (super admin) ----------
function companyRows_() {
  var sh = registrySheet_(), last = sh.getLastRow(), out = [];
  if (last < 2) return out;
  sh.getRange(2, 1, last - 1, CO_HEADERS.length).getValues().forEach(function (r) {
    var id = String(r[0] || '').trim().toUpperCase();
    if (!id) return;
    out.push({
      id: id, name: String(r[1] || ''), sheetUrl: String(r[2] || ''), folderUrl: String(r[3] || ''),
      adminUser: String(r[4] || ''), hasPass: !!r[5], geoOwn: flag_(r[6], false), lat: r[7], lng: r[8],
      sql: flag_(r[9], true), sqlGroup: String(r[10] || 'MAIN'), active: flag_(r[11], true), note: String(r[12] || '')
    });
  });
  return out;
}

function superOnly_(token) {
  var s = adminSession_(token);
  if (!s) return { err: expiredMsg_() };
  if (s.role !== 'super') return { err: failMsg_('Chỉ super admin được dùng chức năng này.') };
  SESSION_ = s; CTX_ = null;
  return { session: s };
}

function saListCompanies(token) {
  var g = superOnly_(token); if (g.err) return g.err;
  var mail = '';
  try { mail = Session.getEffectiveUser().getEmail(); } catch (e) {}
  return { success: true, companies: companyRows_(), shareWith: mail, masterSheetUrl: getSS_().getUrl() };
}

function saSaveCompany(d) {
  d = d || {};
  var g = superOnly_(d.token); if (g.err) return g.err;
  var id = String(d.id || '').trim().toUpperCase();
  if (!/^[A-Z0-9_-]{2,20}$/.test(id) || id === 'ALL' || id === 'GLOBAL') return failMsg_('Mã công ty gồm 2-20 ký tự A-Z, 0-9, _ hoặc - (không dùng ALL/GLOBAL).');
  var name = String(d.name || '').trim().slice(0, 80);
  if (!name) return failMsg_('Hãy nhập tên công ty.');
  var sheetId = extractDriveId_(d.sheetUrl), folderId = extractDriveId_(d.folderUrl);
  if (!sheetId) return failMsg_('Link Google Sheet không hợp lệ.');
  if (!folderId) return failMsg_('Link thư mục Drive lưu ảnh không hợp lệ.');
  var adminUser = String(d.adminUser || '').trim();
  if (adminUser && !/^[A-Za-z0-9._@-]{3,40}$/.test(adminUser)) return failMsg_('Tài khoản admin gồm 3-40 ký tự (chữ, số, . _ @ -).');
  if (adminUser && adminUser.toLowerCase() === String(getAdminCredentials_().username).toLowerCase()) return failMsg_('Tài khoản admin công ty không được trùng tài khoản super admin.');
  var sqlGroup = String(d.sqlGroup || 'MAIN').trim().toUpperCase();
  if (!/^[A-Z0-9_-]{1,20}$/.test(sqlGroup)) return failMsg_('Nhóm SQL gồm 1-20 ký tự A-Z, 0-9, _ hoặc -.');

  var others = getCompanies_(), conflict = '';
  Object.keys(others).forEach(function (k) {
    if (k === id) return;
    var o = others[k];
    if (o.sheetId === sheetId) conflict = 'Google Sheet này đã được gán cho công ty ' + k + '.';
    else if (o.folderId === folderId) conflict = 'Thư mục Drive này đã được gán cho công ty ' + k + '.';
    else if (adminUser && o.adminUser && o.adminUser.toLowerCase() === adminUser.toLowerCase()) conflict = 'Tài khoản admin đã được dùng ở công ty ' + k + '.';
  });
  if (conflict) return failMsg_(conflict);

  var lock = LockService.getScriptLock(); lock.waitLock(15000);
  try {
    var sh = registrySheet_(), row = registryRow_(id), old = row ? sh.getRange(row, 1, 1, CO_HEADERS.length).getValues()[0] : null;
    var hash = old ? String(old[5] || '') : '', newPass = String(d.adminPass || '');
    if (newPass) {
      if (newPass.length < 8) return failMsg_('Mật khẩu admin công ty cần ít nhất 8 ký tự.');
      hash = hashPw_(newPass);
    }
    if (adminUser && !hash) return failMsg_('Hãy đặt mật khẩu cho tài khoản admin của công ty.');
    if (!adminUser) hash = '';
    var vals = [
      id, name,
      'https://docs.google.com/spreadsheets/d/' + sheetId + '/edit',
      'https://drive.google.com/drive/folders/' + folderId,
      adminUser, hash, d.geoOwn ? 'CO' : 'KHONG',
      old ? old[7] : '', old ? old[8] : '',
      d.sql === false ? 'KHONG' : 'CO', sqlGroup, d.active === false ? 'TAT' : 'BAT', old ? old[12] : ''
    ];
    if (row) sh.getRange(row, 1, 1, CO_HEADERS.length).setValues([vals]);
    else sh.appendRow(vals);
    clearRegistryCache_();
  } finally { lock.releaseLock(); }
  var check = checkCompany_(id);
  return { success: true, message: 'Đã lưu công ty ' + id + '.', check: check, companies: companyRows_() };
}

function saCheckCompany(token, id) {
  var g = superOnly_(token); if (g.err) return g.err;
  id = String(id || '').trim().toUpperCase();
  if (!getCompanies_()[id]) { clearRegistryCache_(); if (!getCompanies_()[id]) return failMsg_('Không tìm thấy công ty.'); }
  return { success: true, check: checkCompany_(id), companies: companyRows_() };
}

function auditStaff_() {
  var sh = getStaffSheet_(), last = sh.getLastRow(), cols = staffColumns_(sh);
  var rep = { count: 0, dupCodes: [], dupAc: [], noAc: 0, badAc: [], noName: 0 };
  if (last < 2) return rep;
  var width = Math.min(Math.max(sh.getLastColumn(), cols.ac + 1, 5), sh.getMaxColumns());
  var rows = sh.getRange(2, 1, last - 1, width).getValues(), seenCode = {}, seenAc = {};
  var cell = function (r, i) { return i < r.length && r[i] !== undefined && r[i] !== null ? String(r[i]).trim() : ''; };
  rows.forEach(function (r) {
    var code = cell(r, cols.code).toUpperCase();
    if (!code) return;
    rep.count++;
    if (seenCode[code]) rep.dupCodes.push(code);
    seenCode[code] = 1;
    if (!cell(r, cols.name)) rep.noName++;
    var ac = cell(r, cols.ac);
    if (!ac) { rep.noAc++; return; }
    if (!/^\d{1,9}$/.test(ac)) rep.badAc.push(code + '=' + ac);
    if (seenAc[ac] && seenAc[ac] !== code) rep.dupAc.push(ac + ' (' + seenAc[ac] + ', ' + code + ')');
    seenAc[ac] = code;
  });
  return rep;
}

// Mã chấm công được những công ty nào dùng trong cùng một nhóm SQL. Chỉ trả về các mã bị trùng giữa >= 2 công ty.
function acOwners_(group) {
  return cacheJson_('co:acowners:' + group, 600, function () {
    var all = getCompanies_(), owners = {}, prev = CTX_;
    Object.keys(all).forEach(function (id) {
      var co = all[id];
      if (!co.active || !co.sql || co.sqlGroup !== group) return;
      try {
        CTX_ = co;
        var m = staffAcMap_();
        Object.keys(m).forEach(function (code) {
          var ac = m[code];
          owners[ac] = owners[ac] || [];
          if (owners[ac].indexOf(id) < 0) owners[ac].push(id);
        });
      } catch (e) {}
    });
    CTX_ = prev;
    var out = {};
    Object.keys(owners).forEach(function (ac) { if (owners[ac].length > 1) out[ac] = owners[ac]; });
    return out;
  }) || {};
}

function checkCompany_(id) {
  clearRegistryCache_();
  var rep = { id: id, ok: true, problems: [], warnings: [], staff: null };
  var co = getCompanies_()[id], prev = CTX_;
  if (!co) { rep.ok = false; rep.problems.push('Không tìm thấy công ty.'); return rep; }
  CTX_ = co;
  try {
    var ss = null;
    try { ss = getDataSS_(); ss.getName(); } catch (e) { rep.problems.push(String(e.message || e)); }
    if (ss) {
      try { ss.setSpreadsheetTimeZone(TZ); getLogSheet_(); getCancelSheet_(); getStaffSheet_(); }
      catch (e) { rep.problems.push('Không ghi được vào Google Sheet của công ty (cần quyền Chỉnh sửa): ' + e); }
      cacheBigRemove_(ckey_('staff:all:v3')); cacheBigRemove_(ckey_('staff:names:v1'));
      try {
        var a = auditStaff_(); rep.staff = a;
        if (!a.count) rep.warnings.push('Sheet NhanVien chưa có nhân viên nào (công ty cần tự nhập danh sách).');
        if (a.dupCodes.length) rep.problems.push('Mã NV bị trùng trong cùng công ty: ' + a.dupCodes.slice(0, 10).join(', ') + (a.dupCodes.length > 10 ? '…' : ''));
        if (a.dupAc.length) rep.problems.push('Mã chấm công bị trùng giữa các nhân viên cùng công ty: ' + a.dupAc.slice(0, 8).join('; ') + (a.dupAc.length > 8 ? '…' : ''));
        if (a.badAc.length) rep.warnings.push('Mã chấm công không phải số (không đưa được vào PMCC): ' + a.badAc.slice(0, 8).join(', '));
        if (co.sql && a.count && a.noAc) rep.warnings.push(a.noAc + ' nhân viên chưa có Mã chấm công: lượt điểm danh sẽ chờ ở trạng thái THIEU_AC.');
      } catch (e) { rep.problems.push('Không đọc được sheet NhanVien: ' + e); }
    }
    try { var f = getFolder_(); var t = f.createFile('kiemtra_ketnoi.txt', 'ok'); t.setTrashed(true); }
    catch (e) { rep.problems.push(String(e.message || e) + ' (cần quyền Chỉnh sửa trên thư mục ảnh)'); }
    if (co.sql) {
      CacheService.getScriptCache().remove('co:acowners:' + co.sqlGroup);
      var owners = acOwners_(co.sqlGroup), bad = [];
      Object.keys(owners).forEach(function (ac) { if (owners[ac].indexOf(id) >= 0) bad.push(ac + ' (' + owners[ac].join(' & ') + ')'); });
      if (bad.length) rep.problems.push('Mã chấm công trùng với công ty khác trong nhóm SQL ' + co.sqlGroup + ': ' + bad.slice(0, 8).join(', ') + (bad.length > 8 ? '…' : '') + '. Các lượt này sẽ KHÔNG được ghi vào PMCC cho đến khi sửa.');
    }
  } finally { CTX_ = prev; }
  rep.ok = rep.problems.length === 0;
  try {
    var row = registryRow_(id);
    if (row) registrySheet_().getRange(row, 13).setValue((fmt_(new Date(), 'dd/MM HH:mm') + ' · ' + (rep.ok ? 'OK' + (rep.staff ? ', ' + rep.staff.count + ' NV' : '') : 'CẦN XỬ LÝ: ' + rep.problems[0])).slice(0, 300));
  } catch (e) {}
  return rep;
}

function saOverview(token, date) {
  var g = superOnly_(token); if (g.err) return g.err;
  date = String(date || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) date = fmt_(new Date(), 'yyyy-MM-dd');
  var all = getCompanies_(), rows = [];
  Object.keys(all).forEach(function (id) {
    var co = all[id];
    if (!co.active) return;
    CTX_ = co;
    try {
      var r = dashboardCore_(date);
      if (!r || !r.success) throw new Error((r && r.message) || 'Không tải được dữ liệu');
      var s = r.summary;
      rows.push({ id: id, name: co.name, total: s.totalEmployees, checkedIn: s.totalCheckedIn, inShift: s.totalInCa, late: s.totalLate, absent: s.totalAbsent, warning: s.totalWarning });
    } catch (e) { rows.push({ id: id, name: co.name, error: String(e.message || e) }); }
  });
  CTX_ = null;
  return { success: true, date: date, companies: rows };
}

// ---------- Xuất PMCC / ATTLOG cho một công ty hoặc tất cả ----------
function conflictsFor_(groups, onlyId) {
  var out = [];
  Object.keys(groups).forEach(function (g) {
    var owners = acOwners_(g);
    Object.keys(owners).forEach(function (ac) {
      if (onlyId && owners[ac].indexOf(onlyId) < 0) return;
      out.push({ group: g, ac: ac, companies: owners[ac] });
    });
  });
  return out.slice(0, 30);
}

function exportMulti_(token, from, to, skipWarned, company, core) {
  var sc = scope_(token, company, true);
  if (sc.err) return sc.err;
  if (!sc.all) {
    var one = core(from, to, skipWarned);
    if (one && one.success && CTX_ && CTX_.sql) {
      var g1 = {}; g1[CTX_.sqlGroup] = 1;
      var cf = conflictsFor_(g1, CTX_.id);
      if (cf.length) one.conflicts = cf;
    }
    return one;
  }
  var all = getCompanies_(), ids = Object.keys(all).filter(function (id) { return all[id].active && all[id].sql; });
  if (!ids.length) return failMsg_('Chưa có công ty nào bật đẩy SQL/PMCC.');
  var ARR = ['punches', 'cancels', 'records', 'noAc', 'badAc', 'missing', 'invalid'];
  var merged = { success: true, from: from, to: to, companies: ids.length, warned: 0, skippedWarned: 0, errors: [] }, groups = {};
  ids.forEach(function (id) {
    var co = all[id], r;
    CTX_ = co; groups[co.sqlGroup] = 1;
    try { r = core(from, to, skipWarned); } catch (e) { r = failMsg_(String(e.message || e)); }
    if (!r || !r.success) { merged.errors.push({ company: id, message: (r && r.message) || 'Lỗi không rõ' }); return; }
    ARR.forEach(function (k) {
      if (!r[k]) return;
      merged[k] = merged[k] || [];
      r[k].forEach(function (x) {
        x.co = id;
        if ((k === 'noAc' || k === 'badAc') && x.m !== undefined) x.m = id + '/' + x.m;
        if ((k === 'missing' || k === 'invalid') && x.code !== undefined) x.code = id + '/' + x.code;
        merged[k].push(x);
      });
    });
    merged.warned += r.warned || 0;
    merged.skippedWarned += r.skippedWarned || 0;
  });
  CTX_ = null;
  if (merged.records) merged.records.sort(function (a, b) { return a.datetime.localeCompare(b.datetime) || Number(a.ac) - Number(b.ac) || a.status - b.status; });
  merged.groups = Object.keys(groups);
  var conflicts = conflictsFor_(groups, '');
  if (conflicts.length) merged.conflicts = conflicts;
  return merged;
}

// ---------- Mã chấm công cho từng sự kiện SQL (theo công ty của sự kiện) ----------
function acForEvent_(ev, cache) {
  var cid = String(ev.companyId || '');
  if (!(cid in cache)) {
    var prev = CTX_;
    try {
      var co = cid ? getCompanies_()[cid] : null;
      if (cid && (!co || !co.active)) cache[cid] = {};
      else { CTX_ = co || null; cache[cid] = staffAcMap_(); }
    } catch (e) { cache[cid] = {}; }
    finally { CTX_ = prev; }
  }
  return cache[cid][String(ev.employeeCode || '').trim().toUpperCase()] || '';
}
