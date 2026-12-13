/**
 * Backend completo de la app "Relevamiento de Racks": guarda los PDF en Drive
 * (uno por rack + informes ejecutivos), registra todo en una planilla de
 * seguimiento, y además funciona como base de datos de la app (login,
 * correos autorizados, configuración y los relevamientos en sí), guardando
 * todo como archivos dentro de la carpeta principal. Esto permite publicar
 * la app como un sitio propio (fuera de Claude) sin perder nada de datos.
 *
 * Carpeta destino:
 * https://drive.google.com/drive/folders/1xRxDPpYK_28NGAY8ChwXHzoYDrp7SzrB
 */
var FOLDER_ID = "1xRxDPpYK_28NGAY8ChwXHzoYDrp7SzrB";
var TRACKING_SHEET_NAME = "Registro de Relevamientos - AVN";
var DATA_FOLDER_NAME = "Datos de la App (no borrar)";
var REPORTS_FOLDER_NAME = "Relevamientos (datos)";
var CONFIG_FILE_NAME = "config.json";

function doPost(e) {
  try {
    var data = JSON.parse(e.postData.contents);

    // Acciones de la capa de datos de la app (config y relevamientos)
    if (data.action) {
      return handleAction(data);
    }

    // Comportamiento por defecto: subir un PDF (informe de rack o ejecutivo)
    return handlePdfUpload(data);
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err) });
  }
}

function doGet(e) {
  return jsonResponse({ ok: true, message: "Servicio de guardado en Drive activo" });
}

/* ============ SUBIDA DE PDF (informes de rack / ejecutivos) ============ */
function handlePdfUpload(data) {
  var filename = data.filename || ("Informe_" + new Date().getTime() + ".pdf");
  var base64 = data.pdfBase64;

  if (!base64) {
    return jsonResponse({ ok: false, error: "Falta el PDF (pdfBase64)" });
  }

  var mainFolder = DriveApp.getFolderById(FOLDER_ID);
  var bytes = Utilities.base64Decode(base64);
  var blob = Utilities.newBlob(bytes, "application/pdf", filename);

  if (data.type === "executive") {
    // Informe ejecutivo entregable al cliente: se guarda en su propia carpeta
    var execFolder = getOrCreateSubfolder(mainFolder, "Informes Ejecutivos");
    var execFile = execFolder.createFile(blob);

    var sheetInfoExec = getOrCreateTrackingSheet(mainFolder);
    sheetInfoExec.sheet.appendRow([
      new Date(),
      "",
      data.usuario || "",
      data.rol || "",
      "",
      "(Informe Ejecutivo)",
      "",
      "",
      "",
      data.dateLabel || "",
      filename,
      execFile.getUrl(),
      execFolder.getUrl()
    ]);

    return jsonResponse({
      ok: true,
      fileId: execFile.getId(),
      url: execFile.getUrl(),
      filename: filename,
      rackFolderUrl: execFolder.getUrl(),
      trackingSheetUrl: sheetInfoExec.url
    });
  }

  // 1) Obtener (o crear) la subcarpeta con el nombre del rack
  var rackFolderName = (data.nombreRack || data.etiquetaRack || "SIN_NOMBRE").toString().trim() || "SIN_NOMBRE";
  var rackFolder = getOrCreateSubfolder(mainFolder, rackFolderName);

  // 2) Guardar el PDF dentro de esa subcarpeta
  var file = rackFolder.createFile(blob);

  // 3) Registrar el informe en la planilla de seguimiento (en la carpeta principal)
  var sheetInfo = getOrCreateTrackingSheet(mainFolder);
  sheetInfo.sheet.appendRow([
    new Date(),
    data.tecnico || "",
    data.usuario || "",
    data.rol || "",
    data.numeroControl || "",
    data.nombreRack || "",
    data.etiquetaRack || "",
    data.ubicacion || "",
    data.empresa || "",
    data.fechaInforme || "",
    filename,
    file.getUrl(),
    rackFolder.getUrl()
  ]);

  return jsonResponse({
    ok: true,
    fileId: file.getId(),
    url: file.getUrl(),
    filename: filename,
    rackFolderUrl: rackFolder.getUrl(),
    trackingSheetUrl: sheetInfo.url
  });
}

/* ============ CAPA DE DATOS DE LA APP (config + relevamientos) ============ */
function handleAction(data) {
  switch (data.action) {
    case "configGetAll":
      return jsonResponse({ ok: true, config: getAllConfig() });
    case "configGet":
      return jsonResponse({ ok: true, value: getConfigValue(data.key) });
    case "configSet":
      setConfigValue(data.key, data.value);
      return jsonResponse({ ok: true });
    case "reportsList":
      return jsonResponse({ ok: true, reports: listReportIndex() });
    case "reportGet":
      var full = getFullReport(data.id);
      if (!full) return jsonResponse({ ok: false, error: "Informe no encontrado" });
      return jsonResponse({ ok: true, report: full });
    case "reportSave":
      saveReportToDrive(data.id, data.json);
      return jsonResponse({ ok: true });
    case "reportDelete":
      deleteReportFromDrive(data.id);
      return jsonResponse({ ok: true });
    case "sendEmail":
      return sendReportEmail(data);
    default:
      return jsonResponse({ ok: false, error: "Acción desconocida: " + data.action });
  }
}

/**
 * Envía un informe por mail (PDF adjunto) con copia (CC).
 * Requiere autorizar el permiso de Gmail/MailApp al volver a implementar.
 */
function sendReportEmail(data) {
  if (!data.to) return jsonResponse({ ok: false, error: "Falta el destinatario" });
  if (!data.pdfBase64) return jsonResponse({ ok: false, error: "Falta el PDF adjunto" });
  var blob = Utilities.newBlob(Utilities.base64Decode(data.pdfBase64), "application/pdf", data.filename || "Informe.pdf");
  var opts = { attachments: [blob], name: "Relevamiento de Racks · PNC IT / Support QSS" };
  if (data.cc) opts.cc = data.cc;
  MailApp.sendEmail(data.to, data.subject || "Informe", data.body || "Se adjunta el informe.", opts);
  return jsonResponse({ ok: true });
}

function getDataFolder() {
  var main = DriveApp.getFolderById(FOLDER_ID);
  return getOrCreateSubfolder(main, DATA_FOLDER_NAME);
}

function getReportsFolder() {
  return getOrCreateSubfolder(getDataFolder(), REPORTS_FOLDER_NAME);
}

function getConfigFile() {
  var folder = getDataFolder();
  var it = folder.getFilesByName(CONFIG_FILE_NAME);
  if (it.hasNext()) return it.next();
  return folder.createFile(CONFIG_FILE_NAME, "{}", MimeType.PLAIN_TEXT);
}

function getAllConfig() {
  var file = getConfigFile();
  try { return JSON.parse(file.getBlob().getDataAsString() || "{}"); } catch (e) { return {}; }
}

function getConfigValue(key) {
  var obj = getAllConfig();
  return obj[key] !== undefined ? obj[key] : "";
}

function setConfigValue(key, value) {
  var file = getConfigFile();
  var obj = {};
  try { obj = JSON.parse(file.getBlob().getDataAsString() || "{}"); } catch (e) { obj = {}; }
  obj[key] = value;
  file.setContent(JSON.stringify(obj));
}

/**
 * ÍNDICE LIVIANO: un solo archivo JSON con todos los relevamientos SIN las
 * fotos (que son lo que más pesa). Listar el índice es una sola lectura de
 * Drive en vez de tener que abrir y leer cada informe completo — esto es lo
 * que hace que la lista de relevamientos y el informe ejecutivo carguen
 * rápido, sin importar cuántos relevamientos haya cargados.
 */
var INDEX_FILE_NAME = "indice.json";

function getIndexFile() {
  var folder = getDataFolder();
  var it = folder.getFilesByName(INDEX_FILE_NAME);
  if (it.hasNext()) return it.next();
  return folder.createFile(INDEX_FILE_NAME, "{}", MimeType.PLAIN_TEXT);
}

function readIndex() {
  var file = getIndexFile();
  try { return JSON.parse(file.getBlob().getDataAsString() || "{}"); } catch (e) { return {}; }
}

function writeIndex(idx) {
  getIndexFile().setContent(JSON.stringify(idx));
}

// Quita las fotos (arrays de base64) de un relevamiento y deja solo la cantidad.
function stripPhotos(report) {
  var copy = JSON.parse(JSON.stringify(report));
  var antesN = Array.isArray(copy.fotosAntes) ? copy.fotosAntes.length : (copy.fotosAntesCount || 0);
  var despuesN = Array.isArray(copy.fotosDespues) ? copy.fotosDespues.length : (copy.fotosDespuesCount || 0);
  delete copy.fotosAntes;
  delete copy.fotosDespues;
  copy.fotosAntesCount = antesN;
  copy.fotosDespuesCount = despuesN;
  return copy;
}

function listReportIndex() {
  var idx = readIndex();
  var ids = Object.keys(idx);
  if (ids.length === 0) {
    // Primera vez tras esta actualización (o índice vacío de verdad): lo
    // reconstruimos leyendo la carpeta una única vez. Después de esto, las
    // próximas listas ya salen del índice y son instantáneas.
    idx = rebuildIndexFromFolder();
    ids = Object.keys(idx);
  }
  return ids.map(function(id) { return idx[id]; });
}

function rebuildIndexFromFolder() {
  var folder = getReportsFolder();
  var files = folder.getFiles();
  var idx = {};
  while (files.hasNext()) {
    var f = files.next();
    try {
      var full = JSON.parse(f.getBlob().getDataAsString());
      if (full && full.id) idx[full.id] = stripPhotos(full);
    } catch (e) {
      // archivo corrupto o vacío: se ignora
    }
  }
  writeIndex(idx);
  return idx;
}

function getReportFileById(id) {
  var it = getReportsFolder().getFilesByName(id + ".json");
  return it.hasNext() ? it.next() : null;
}

function getFullReport(id) {
  var file = getReportFileById(id);
  if (!file) return null;
  try { return JSON.parse(file.getBlob().getDataAsString()); } catch (e) { return null; }
}

function saveReportToDrive(id, jsonStr) {
  var folder = getReportsFolder();
  var name = id + ".json";
  var it = folder.getFilesByName(name);
  if (it.hasNext()) {
    it.next().setContent(jsonStr);
  } else {
    folder.createFile(name, jsonStr, MimeType.PLAIN_TEXT);
  }

  // Mantener el índice liviano al día en el mismo paso, sin viajes extra.
  try {
    var full = JSON.parse(jsonStr);
    var idx = readIndex();
    idx[id] = stripPhotos(full);
    writeIndex(idx);
  } catch (e) {
    // si algo falla acá, el próximo listado reconstruye el índice solo
  }
}

function deleteReportFromDrive(id) {
  var file = getReportFileById(id);
  if (file) file.setTrashed(true);

  var idx = readIndex();
  if (idx[id] !== undefined) {
    delete idx[id];
    writeIndex(idx);
  }
}

/**
 * Busca una subcarpeta por nombre dentro de la carpeta dada; si no existe, la crea.
 */
function getOrCreateSubfolder(parentFolder, name) {
  var existing = parentFolder.getFoldersByName(name);
  if (existing.hasNext()) {
    return existing.next();
  }
  return parentFolder.createFolder(name);
}

/**
 * Busca la planilla de seguimiento dentro de la carpeta; si no existe,
 * la crea con encabezados y la mueve a la carpeta.
 */
function getOrCreateTrackingSheet(folder) {
  var files = folder.getFilesByName(TRACKING_SHEET_NAME);
  var ss;

  if (files.hasNext()) {
    var existingFile = files.next();
    ss = SpreadsheetApp.openById(existingFile.getId());
  } else {
    ss = SpreadsheetApp.create(TRACKING_SHEET_NAME);
    var newFile = DriveApp.getFileById(ss.getId());
    folder.addFile(newFile);
    // Google crea el archivo también en la raíz de "Mi unidad"; lo sacamos de ahí.
    var root = DriveApp.getRootFolder();
    if (root.getFilesByName(TRACKING_SHEET_NAME).hasNext()) {
      root.removeFile(newFile);
    }

    var sheet = ss.getSheets()[0];
    sheet.setName("Informes");
    sheet.appendRow([
      "Fecha de registro",
      "Técnico",
      "Usuario (login)",
      "Rol",
      "N° Control",
      "Nombre de Rack",
      "Etiqueta de Rack",
      "Ubicación",
      "Empresa",
      "Fecha del informe",
      "Archivo PDF",
      "Link al PDF",
      "Carpeta del Rack"
    ]);
    sheet.getRange(1, 1, 1, 13).setFontWeight("bold").setBackground("#0A0A0A").setFontColor("#FFFFFF");
    sheet.setFrozenRows(1);
    for (var c = 1; c <= 13; c++) sheet.autoResizeColumn(c);
  }

  return { sheet: ss.getSheets()[0], url: ss.getUrl() };
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/* =====================================================================
 * ENVÍO AUTOMÁTICO DEL INFORME GENERAL (días 15 y 30 de cada mes)
 * Lee los relevamientos desde Firestore (REST), arma el informe y lo envía
 * por mail (cuerpo HTML + PDF adjunto) a Daniela, con copia a Joseph.
 *  - Día 15: del 1° al 15 (incluye el 31 del mes anterior, si existió).
 *  - Día 30 (o último día si el mes es más corto): del 16 al 30.
 * Instalación: ejecutar UNA vez la función installInformeTriggers().
 * Prueba manual: ejecutar sendInformeGeneralNow().
 * ===================================================================== */
var INFORME_TO = "dberrueta@pncit.com.ar";
var INFORME_CC = "jcaldeon@supportqss.com";
var FIREBASE_PROJECT_ID = "appanv-35c48";
var APP_URL = "https://anv.supportqss.com/";
var TZ = "America/Argentina/Buenos_Aires";
var SERVICE_TARGET = 12;

var FERIADOS_AR = {
    "2025-01-01":"Año Nuevo", "2025-03-03":"Carnaval", "2025-03-04":"Carnaval", "2025-03-24":"Día de la Memoria",
    "2025-04-02":"Día del Veterano de Malvinas", "2025-04-17":"Jueves Santo (no laborable)", "2025-04-18":"Viernes Santo",
    "2025-05-01":"Día del Trabajo", "2025-05-02":"Día no laborable turístico", "2025-05-25":"Revolución de Mayo",
    "2025-06-16":"Paso a la Inmortalidad de Güemes", "2025-06-20":"Día de la Bandera (Belgrano)", "2025-07-09":"Día de la Independencia",
    "2025-08-15":"Día no laborable turístico", "2025-08-17":"Paso a la Inmortalidad de San Martín", "2025-10-10":"Día de la Diversidad Cultural (trasladado)",
    "2025-11-21":"Día no laborable turístico", "2025-11-24":"Día de la Soberanía Nacional (trasladado)", "2025-12-08":"Inmaculada Concepción", "2025-12-25":"Navidad",
    "2026-01-01":"Año Nuevo", "2026-02-16":"Carnaval", "2026-02-17":"Carnaval", "2026-03-23":"Día no laborable turístico", "2026-03-24":"Día de la Memoria",
    "2026-04-02":"Día del Veterano de Malvinas / Jueves Santo", "2026-04-03":"Viernes Santo", "2026-05-01":"Día del Trabajo", "2026-05-25":"Revolución de Mayo",
    "2026-06-15":"Paso a la Inmortalidad de Güemes (trasladado)", "2026-06-20":"Día de la Bandera (Belgrano)", "2026-07-09":"Día de la Independencia",
    "2026-07-10":"Día no laborable turístico", "2026-08-17":"Paso a la Inmortalidad de San Martín", "2026-10-12":"Día de la Diversidad Cultural",
    "2026-11-23":"Día de la Soberanía Nacional (trasladado)", "2026-12-07":"Día no laborable turístico", "2026-12-08":"Inmaculada Concepción", "2026-12-25":"Navidad",
    "2027-01-01":"Año Nuevo", "2027-02-08":"Carnaval", "2027-02-09":"Carnaval", "2027-03-24":"Día de la Memoria", "2027-03-26":"Viernes Santo",
    "2027-04-02":"Día del Veterano de Malvinas", "2027-05-25":"Revolución de Mayo", "2027-06-21":"Paso a la Inmortalidad de Güemes (trasladado)",
    "2027-07-09":"Día de la Independencia", "2027-08-16":"Paso a la Inmortalidad de San Martín (trasladado)", "2027-10-11":"Día de la Diversidad Cultural (trasladado)",
    "2027-12-08":"Inmaculada Concepción"
  };

function installInformeTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === "dailyInformeGeneral") ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger("dailyInformeGeneral").timeBased().everyDays(1).atHour(8).inTimezone(TZ).create();
  return "Trigger instalado: revisa todos los días a las 8:00 y envía los días 15 y 30.";
}

function dailyInformeGeneral() {
  var now = new Date();
  var d = parseInt(Utilities.formatDate(now, TZ, "d"), 10);
  var y = parseInt(Utilities.formatDate(now, TZ, "yyyy"), 10);
  var m = parseInt(Utilities.formatDate(now, TZ, "M"), 10);
  var lastDay = new Date(y, m, 0).getDate();
  var sendDay30 = Math.min(30, lastDay);
  var todayStr = Utilities.formatDate(now, TZ, "yyyy-MM-dd");
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty("lastInformeSent") === todayStr) return;

  var from, to;
  if (d === 15) {
    from = ymd(y, m, 1);
    var prevLast = new Date(y, m - 1, 0);
    if (prevLast.getDate() === 31) from = ymd(prevLast.getFullYear(), prevLast.getMonth() + 1, 31);
    to = ymd(y, m, 15);
  } else if (d === sendDay30) {
    from = ymd(y, m, 16);
    to = ymd(y, m, d);
  } else {
    return;
  }
  sendInformeGeneral(from, to);
  props.setProperty("lastInformeSent", todayStr);
}

function sendInformeGeneralNow() {
  // Prueba manual: informe del mes en curso hasta hoy.
  var now = new Date();
  var y = parseInt(Utilities.formatDate(now, TZ, "yyyy"), 10);
  var m = parseInt(Utilities.formatDate(now, TZ, "M"), 10);
  sendInformeGeneral(ymd(y, m, 1), Utilities.formatDate(now, TZ, "yyyy-MM-dd"));
}

function ymd(y, m, d) { return y + "-" + (m < 10 ? "0" : "") + m + "-" + (d < 10 ? "0" : "") + d; }
function dmy(s) { return s ? s.slice(8) + "/" + s.slice(5, 7) + "/" + s.slice(0, 4) : ""; }
function escH(x) { return String(x == null ? "" : x).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }

/* ---- Lectura de Firestore (REST, decodifica los valores) ---- */
function fsValue(v) {
  if (v.stringValue !== undefined) return v.stringValue;
  if (v.integerValue !== undefined) return parseInt(v.integerValue, 10);
  if (v.doubleValue !== undefined) return v.doubleValue;
  if (v.booleanValue !== undefined) return v.booleanValue;
  if (v.nullValue !== undefined) return null;
  if (v.mapValue) return fsFields(v.mapValue.fields || {});
  if (v.arrayValue) return (v.arrayValue.values || []).map(fsValue);
  if (v.timestampValue !== undefined) return v.timestampValue;
  return null;
}
function fsFields(f) { var o = {}; Object.keys(f).forEach(function (k) { o[k] = fsValue(f[k]); }); return o; }

function fsFetch(url) {
  var res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw new Error("Firestore " + res.getResponseCode() + ": " + res.getContentText().slice(0, 300));
  return JSON.parse(res.getContentText());
}

function fetchReportsInRange(from, to) {
  var url = "https://firestore.googleapis.com/v1/projects/" + FIREBASE_PROJECT_ID + "/databases/(default)/documents:runQuery";
  var body = { structuredQuery: {
    from: [{ collectionId: "reports" }],
    where: { compositeFilter: { op: "AND", filters: [
      { fieldFilter: { field: { fieldPath: "control.fecha" }, op: "GREATER_THAN_OR_EQUAL", value: { stringValue: from } } },
      { fieldFilter: { field: { fieldPath: "control.fecha" }, op: "LESS_THAN_OR_EQUAL", value: { stringValue: to } } }
    ] } },
    select: { fields: ["control", "exterior", "interior", "termico", "electrica", "networking", "mejoras", "responsable", "observaciones", "createdAt", "fotosAntes", "fotosDespues"].map(function (f) { return { fieldPath: f }; }) }
  } };
  var res = UrlFetchApp.fetch(url, { method: "post", contentType: "application/json", payload: JSON.stringify(body), muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw new Error("Firestore " + res.getResponseCode() + ": " + res.getContentText().slice(0, 300));
  var out = [];
  JSON.parse(res.getContentText()).forEach(function (row) { if (row.document) out.push(fsFields(row.document.fields || {})); });
  return out;
}

function fetchAppConfig() {
  try {
    var data = fsFetch("https://firestore.googleapis.com/v1/projects/" + FIREBASE_PROJECT_ID + "/databases/(default)/documents/config/app");
    return fsFields(data.fields || {});
  } catch (e) { return {}; }
}

/* ---- Cálculos (espejo de la app) ---- */
function rackStatus(r) {
  var worst = "BIEN";
  ["exterior", "interior", "termico", "electrica"].forEach(function (s) {
    var items = r[s] && r[s].items;
    if (items) Object.keys(items).forEach(function (k) {
      var e = items[k] && items[k].estado;
      if (e === "MAL") worst = "MAL"; else if (e === "REGULAR" && worst !== "MAL") worst = "REGULAR";
    });
  });
  if (r.networking && r.networking.devices) r.networking.devices.forEach(function (dv) {
    if (dv.warning === "Sí" && worst !== "MAL") worst = "REGULAR";
  });
  return worst;
}
function mejorasOf(r) {
  var items = r.mejoras && r.mejoras.items, list = [];
  if (items) Object.keys(items).forEach(function (k) {
    if (items[k] && items[k].checked) {
      var q = parseInt(items[k].cantidad, 10);
      list.push(k + (!isNaN(q) && q > 0 && (k === "Colocación de JACK - RJ45" || k === "Cambios de Patch Cord") ? " (" + q + ")" : ""));
    }
  });
  return list;
}
function countMap(arr, keyFn) { var m = {}; arr.forEach(function (x) { var k = keyFn(x); m[k] = (m[k] || 0) + 1; }); return m; }
function mapRows(m) {
  return Object.keys(m).sort(function (a, b) { return m[b] - m[a]; }).map(function (k) {
    return "<tr><td style='padding:4px 8px;border-bottom:1px solid #ddd'>" + escH(k) + "</td><td style='padding:4px 8px;border-bottom:1px solid #ddd;text-align:right;font-weight:bold'>" + m[k] + "</td></tr>";
  }).join("");
}

function serviceDaysSummary(from, to, reports, cfg) {
  var custom = cfg.customHolidays || {}, noWork = cfg.noWork || {}, rec = cfg.recoveries || {}, xt = cfg.extraTasks || {};
  var worked = {}; reports.forEach(function (r) { if (r.control.horasServicio !== "No") worked[r.control.fecha] = 1; });
  var prog = 0, hol = 0, trab = 0, inconv = [], sinReg = 0;
  var todayStr = Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd");
  var cur = new Date(parseInt(from.slice(0, 4), 10), parseInt(from.slice(5, 7), 10) - 1, parseInt(from.slice(8), 10));
  var end = new Date(parseInt(to.slice(0, 4), 10), parseInt(to.slice(5, 7), 10) - 1, parseInt(to.slice(8), 10));
  while (cur <= end) {
    var ds = ymd(cur.getFullYear(), cur.getMonth() + 1, cur.getDate()), wd = cur.getDay();
    var isHol = !!(FERIADOS_AR[ds] || custom[ds]);
    var isSvc = (wd === 1 || wd === 3 || wd === 5);
    if (isHol) { if (isSvc) hol++; }
    else if (rec[ds]) { trab++; }
    else if (isSvc) {
      prog++;
      if (worked[ds] || xt[ds]) trab++;
      else if (noWork[ds]) inconv.push(ds);
      else if (ds < todayStr) sinReg++;
    }
    cur.setDate(cur.getDate() + 1);
  }
  var recovered = {};
  Object.keys(rec).forEach(function (k) { if (rec[k] && rec[k].recupera) recovered[rec[k].recupera] = k; });
  var allRecovered = inconv.length > 0 && inconv.every(function (d) { return recovered[d]; });
  var nwInRange = Object.keys(noWork).filter(function (d) { return d >= from && d <= to; }).sort();
  var rcInRange = Object.keys(rec).filter(function (d) { return d >= from && d <= to; }).sort();
  return { prog: prog, hol: hol, trab: trab, sinReg: sinReg, nwInRange: nwInRange, rcInRange: rcInRange, noWork: noWork, rec: rec, recovered: recovered,
           allRecoveredOrNone: nwInRange.every(function (d) { return recovered[d]; }) };
}

/* ---- Armado y envío ---- */
function realPhotos(arr) { return (arr || []).filter(function (u) { return typeof u === "string" && /^https?:/.test(u); }); }

function buildInformeHtml(from, to, reports, cfg) {
  var xt = cfg.extraTasks || {};
  // Agrupar por rack (el último relevamiento define cómo quedó)
  var byRack = {};
  reports.forEach(function (r) { var n = r.control.nombreRack || "Rack sin nombre"; (byRack[n] = byRack[n] || []).push(r); });
  var rackNames = Object.keys(byRack);
  var culminados = 0, varias = [], totalMej = 0, racksMej = {}, evid = [];
  var st = { BIEN: 0, REGULAR: 0, MAL: 0 };
  rackNames.forEach(function (n) {
    var list = byRack[n].slice().sort(function (a, b) { return String(b.control.fecha).localeCompare(String(a.control.fecha)) || ((b.createdAt || 0) - (a.createdAt || 0)); });
    var latest = list[0], estado = rackStatus(latest), mej = 0, items = [];
    list.forEach(function (r) { var l = mejorasOf(r); mej += l.length; l.forEach(function (x) { if (items.indexOf(x) === -1) items.push(x); }); });
    totalMej += mej;
    st[estado]++;
    if (mej > 0) racksMej[n] = items;
    if (mej > 0 && estado === "BIEN") culminados++;
    if (list.length >= 2) varias.push({ rack: n, visitas: list.length, mejoras: mej, estado: estado, culminado: mej > 0 && estado === "BIEN" });
    // Evidencia antes/después (primer relevamiento con foto "después")
    for (var i = 0; i < list.length; i++) {
      var d = realPhotos(list[i].fotosDespues);
      if (d.length) { var a = realPhotos(list[i].fotosAntes); evid.push({ rack: n, antes: a[0] || "", despues: d[0], score: mej * 3 + (a.length ? 2 : 0) }); break; }
    }
  });
  evid.sort(function (x, y) { return y.score - x.score; });
  evid = evid.slice(0, 6);
  varias.sort(function (a, b) { return b.visitas - a.visitas; });
  var tecnico = countMap(reports, function (r) { return (r.responsable && r.responsable.nombre) || "Sin técnico asignado"; });
  var red = countMap(reports, function (r) { return (r.networking && r.networking.fibra) || "Sin red asignada"; });
  var sd = serviceDaysSummary(from, to, reports, cfg);
  var nMej = Object.keys(racksMej).length;

  var box = function (n, l, c) { return "<td style='width:25%;text-align:center;border:1px solid #bbb;padding:10px'><div style='font-size:26px;font-weight:bold;color:" + (c || "#000") + "'>" + n + "</div><div style='font-size:10px;color:#666'>" + l + "</div></td>"; };
  var h = "<div style='font-family:Arial,Helvetica,sans-serif;color:#111;max-width:760px'>"
    + "<h2 style='margin:0'>📋 Informe Ejecutivo de Mantenimiento</h2>"
    + "<div style='color:#666;margin-bottom:12px'>Período: " + dmy(from) + " al " + dmy(to) + " · PNC IT / Support QSS · AVN</div>"
    + "<p style='text-align:justify'>Durante el período se atendieron <b>" + rackNames.length + "</b> racks de comunicaciones en <b>" + reports.length + "</b> relevamientos técnicos, con <b>" + totalMej + "</b> mejoras y tareas realizadas en <b>" + nMej + "</b> de ellos"
    + (culminados ? ", de los cuales <b>" + culminados + "</b> quedaron culminados y en estado satisfactorio" : "")
    + (varias.length ? ". Además, <b>" + varias.length + "</b> racks fueron intervenidos más de una vez para asegurar su correcta puesta a punto" : "") + ".</p>"
    + "<table style='width:100%;border-collapse:collapse;margin:10px 0'><tr>"
    + box(rackNames.length, "RACKS ATENDIDOS") + box(culminados, "RACKS CULMINADOS", "#1E8E5A") + box(varias.length, "INTERVENIDOS VARIAS VECES", "#E85D04") + box(totalMej, "MEJORAS Y TAREAS")
    + "</tr></table>"
    + "<h3>📊 Estado final de los racks</h3><table style='border-collapse:collapse;width:100%'>" + mapRows({ "En buen estado": st.BIEN, "Requiere atención": st.REGULAR, "Necesita reparación": st.MAL }) + "</table>"
    + "<h3>⛓️ Racks por tipo de red</h3><table style='border-collapse:collapse;width:100%'>" + mapRows(red) + "</table>"
    + "<h3>🛠️ Mejoras y/o tareas realizadas — el antes y el después</h3>";
  if (!evid.length) h += "<p>Las fotos de evidencia están disponibles en la app.</p>";
  evid.forEach(function (e) {
    h += "<div style='border:1px solid #ccc;border-radius:4px;padding:8px;margin-bottom:8px'><b>⛓️ " + escH(e.rack) + "</b><br><span style='font-size:12px'>" + (racksMej[e.rack] || []).map(function (x) { return "✔ " + escH(x); }).join(" &nbsp; ") + "</span>"
      + "<table style='width:100%;margin-top:6px'><tr>"
      + (e.antes ? "<td style='width:50%;text-align:center'><img src='" + e.antes + "' style='width:98%;max-height:180px'><div style='font-size:10px;color:#777'>ANTES</div></td>" : "")
      + "<td style='text-align:center'><img src='" + e.despues + "' style='width:98%;max-height:180px'><div style='font-size:10px;color:#1E8E5A;font-weight:bold'>ASÍ QUEDÓ</div></td></tr></table></div>";
  });
  var otros = Object.keys(racksMej).filter(function (n) { return !evid.some(function (e) { return e.rack === n; }); });
  if (otros.length) {
    h += "<p style='font-weight:bold;margin-bottom:4px'>Otras mejoras realizadas</p>";
    otros.forEach(function (n) { h += "<div style='font-size:12px;margin-bottom:3px'><b>" + escH(n) + "</b> — " + racksMej[n].map(escH).join(", ") + "</div>"; });
  }
  if (varias.length) {
    h += "<h3>🔁 Racks intervenidos más de una vez</h3><p>💪 El equipo volvió sobre <b>" + varias.length + "</b> racks para completar y verificar las mejoras hasta dejarlos en condiciones.</p>"
      + "<table style='border-collapse:collapse;width:100%'><tr style='background:#111;color:#fff'><td style='padding:4px 8px'>RACK</td><td style='padding:4px 8px'>VISITAS</td><td style='padding:4px 8px'>MEJORAS</td><td style='padding:4px 8px'>ASÍ QUEDÓ</td></tr>"
      + varias.map(function (x) {
        return "<tr><td style='padding:4px 8px;border-bottom:1px solid #ddd'>" + escH(x.rack) + "</td><td style='padding:4px 8px;border-bottom:1px solid #ddd;text-align:center'>" + x.visitas + "</td><td style='padding:4px 8px;border-bottom:1px solid #ddd;text-align:center'>" + x.mejoras + "</td><td style='padding:4px 8px;border-bottom:1px solid #ddd;font-weight:bold'>" + (x.culminado ? "Culminado ✔" : (x.estado === "BIEN" ? "En buen estado" : (x.estado === "REGULAR" ? "Requiere atención" : "Necesita reparación"))) + "</td></tr>";
      }).join("") + "</table>";
  }

  // Días de servicio
  var nwAny = sd.nwInRange.length > 0;
  h += "<h3>🗓️ Días de servicio trabajados</h3><p>Días de servicio acordados (lunes, miércoles y viernes): <b>" + (sd.prog + sd.hol) + "</b>"
    + (sd.hol ? " · feriados sin servicio: <b>" + sd.hol + "</b>" : "") + " · días trabajados: <b>" + sd.trab + "</b>.</p>";
  if (sd.sinReg === 0 && sd.allRecoveredOrNone) {
    h += "<div style='background:#DDF3E7;border:1px solid #1E8E5A;padding:8px 10px;border-radius:4px'>✅ <b>Se trabajaron todos los días acordados" + (nwAny ? ", sin inconvenientes en la ejecución del servicio" : " sin inconvenientes") + ".</b> "
      + (sd.hol ? "Los feriados no se trabajan, según lo acordado. " : "") + (nwAny ? "Las jornadas que no pudieron realizarse en su fecha original fueron recuperadas." : "") + "</div>";
  } else {
    h += "<div style='background:#FFF3D6;border:1px solid #B9790B;padding:8px 10px;border-radius:4px'>📅 Se trabajaron <b>" + sd.trab + "</b> de los <b>" + sd.prog + "</b> días de servicio hábiles del período. El detalle se muestra a continuación.</div>";
  }
  sd.nwInRange.forEach(function (d) {
    var e = sd.noWork[d] || {}, rb = sd.recovered[d];
    h += "<p style='margin:4px 0'><b>" + dmy(d) + "</b> — Jornada no realizada: " + escH(e.motivo || "") + (e.tecnico ? " (Técnico: " + escH(e.tecnico) + ")" : "") + (rb ? ". <b>Recuperada el " + dmy(rb) + ".</b>" : ". Pendiente de recuperar.") + "</p>";
  });
  sd.rcInRange.forEach(function (d) {
    var e = sd.rec[d] || {};
    h += "<p style='margin:4px 0'><b>" + dmy(d) + "</b> — Jornada recuperada" + (e.recupera ? " (corresponde al " + dmy(e.recupera) + ")" : "") + (e.nota ? ": " + escH(e.nota) : "") + "</p>";
  });
  var xtList = Object.keys(xt).filter(function (d) { return d >= from && d <= to; }).sort();
  if (xtList.length) {
    h += "<h3>➕ Tareas adicionales realizadas</h3><p>Además de los relevamientos, el equipo dedicó <b>" + xtList.length + "</b> " + (xtList.length === 1 ? "día" : "días") + " del período a tareas adicionales del servicio.</p>";
    xtList.forEach(function (d) { h += "<p style='margin:3px 0'><b>" + dmy(d) + "</b> — " + escH(xt[d]) + "</p>"; });
  }
  h += "<h3>🔧 Racks revisados por técnico</h3><table style='border-collapse:collapse;width:100%'>" + mapRows(tecnico) + "</table>";
  h += "<hr><p style='font-size:11px;color:#666'>Informe generado automáticamente por la app de Relevamiento de Racks · " + APP_URL + " · " + Utilities.formatDate(new Date(), TZ, "d/M/yyyy, HH:mm") + "<br>Ante cualquier duda, contactar al equipo técnico de PNC IT / Support QSS.</p></div>";
  return h;
}

function sendInformeGeneral(from, to) {
  var reports = fetchReportsInRange(from, to);
  var cfg = fetchAppConfig();
  var html = buildInformeHtml(from, to, reports, cfg);
  var filename = "Informe_Ejecutivo_" + from + "_a_" + to + ".pdf";
  var pdf = Utilities.newBlob(html, "text/html", "informe.html").getAs("application/pdf").setName(filename);
  var subject = "Informe Ejecutivo de Mantenimiento — " + dmy(from) + " al " + dmy(to);
  MailApp.sendEmail(INFORME_TO, subject, "Se adjunta el informe ejecutivo (ver versión HTML).", {
    htmlBody: html, cc: INFORME_CC, attachments: [pdf], name: "Relevamiento de Racks · PNC IT / Support QSS"
  });
  try {
    var main = DriveApp.getFolderById(FOLDER_ID);
    getOrCreateSubfolder(main, "Informes Ejecutivos").createFile(pdf.copyBlob());
  } catch (e) {}
}
