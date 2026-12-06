// Cisco Packet Tracer 8.2.2 Script Module - Script Engine (ES5.1)
// Bridge antara EmailClient/EmailServer di Packet Tracer dan Go WebSocket Relay.

var BRIDGE_WINDOW_TITLE = "PT Mail Relay Bridge";
var BRIDGE_INTERFACE_URL = "this-sm:bridge.html";
var DEFAULT_MAIL_SERVER = "mail.binus.ac.id";
var OP_TIMEOUT_MS = 11000;
var SIM_OP_TIMEOUT_MS = 13500;
var POP3_IDLE_SETTLE_MS = 2000;
var SIM_POP3_IDLE_SETTLE_MS = 6000;
var POP3_SUCCESS_SETTLE_MS = 300;
var POP3_MAIL_SETTLE_MS = 550;

var bridgeWebView = null;
var extMenu = null;
var menuItem = null;
var menuItemUuid = null;
var activeOp = null;
var autoPlaySimEnabled = true;
var userInboxCache = {};

function main() {
    installMenuItem();
    openBridgeWindow();
    logDebug("SYS", "PT Mail Relay Bridge Script Engine aktif.");
}

function cleanUp() {
    clearActiveOp("Script Module dihentikan");
    closeBridgeWindow();
    removeMenuItem();
    logDebug("SYS", "PT Mail Relay Bridge Script Engine berhenti.");
}

function getWebViewManagerSafe() {
    if (typeof webViewManager !== "undefined" && webViewManager) {
        return webViewManager;
    }
    try {
        return ipc.appWindow().getWebViewManager();
    } catch (e) {
        return null;
    }
}

function installMenuItem() {
    try {
        extMenu = ipc.appWindow().getMenuBar().getExtensionsPopupMenu();
        if (!extMenu) {
            return;
        }
        menuItemUuid = extMenu.insertItem("", BRIDGE_WINDOW_TITLE);
        menuItem = extMenu.getMenuItemByUuid(menuItemUuid);
        if (menuItem && typeof menuItem.registerEvent === "function") {
            menuItem.registerEvent("onClicked", null, openBridgeWindow);
        }
    } catch (e) {
        logDebug("WARN", "Menu Extensions gagal dipasang: " + errMessage(e));
    }
}

function removeMenuItem() {
    try {
        if (menuItem && typeof menuItem.unregisterEvent === "function") {
            menuItem.unregisterEvent("onClicked", null, openBridgeWindow);
        }
    } catch (e) {
        // Ignore cleanup errors
    }
    try {
        if (extMenu && menuItemUuid) {
            extMenu.removeItemUuid(menuItemUuid);
        } else if (menuItem && typeof menuItem.removeItem === "function") {
            menuItem.removeItem();
        }
    } catch (e2) {
        // Ignore cleanup errors
    }
    menuItem = null;
    menuItemUuid = null;
    extMenu = null;
}

function onBridgeWindowClosed() {
    bridgeWebView = null;
}

function openBridgeWindow() {
    if (bridgeWebView) {
        try {
            bridgeWebView.show();
            if (typeof bridgeWebView.raise === "function") {
                bridgeWebView.raise();
            }
            return;
        } catch (e) {
            bridgeWebView = null;
        }
    }

    var wvm = getWebViewManagerSafe();
    if (!wvm) {
        logDebug("ERR", "WebViewManager tidak tersedia.");
        return;
    }

    try {
        bridgeWebView = wvm.createWebView(BRIDGE_WINDOW_TITLE, BRIDGE_INTERFACE_URL, 540, 640);
        allowExternalHosts(bridgeWebView);
        if (typeof bridgeWebView.registerEvent === "function") {
            bridgeWebView.registerEvent("closed", null, onBridgeWindowClosed);
        }
        bridgeWebView.show();
    } catch (e2) {
        bridgeWebView = null;
        logDebug("ERR", "Gagal membuka jendela Bridge WebView: " + errMessage(e2));
    }
}

function closeBridgeWindow() {
    if (!bridgeWebView) {
        return;
    }
    try {
        if (typeof bridgeWebView.unregisterEvent === "function") {
            bridgeWebView.unregisterEvent("closed", null, onBridgeWindowClosed);
        }
        if (typeof bridgeWebView.close === "function") {
            bridgeWebView.close();
        }
    } catch (e) {
        // Ignore close errors
    }
    bridgeWebView = null;
}

function allowExternalHosts(wv) {
    if (!wv || typeof wv.addAllowedExternalFilter !== "function") {
        return;
    }
    var filters = [
        "*",
        "wss://pkt-mail.fazrilsh.com/*",
        "https://pkt-mail.fazrilsh.com/*"
    ];
    for (var i = 0; i < filters.length; i++) {
        try {
            wv.addAllowedExternalFilter(filters[i]);
        } catch (e) {
            // Best effort per filter
        }
    }
}

function errMessage(e) {
    if (!e) {
        return "Unknown error";
    }
    if (typeof e === "string") {
        return e;
    }
    if (e.message) {
        return String(e.message);
    }
    return String(e);
}

function trimStr(s) {
    return String(s || "").replace(/^\s+|\s+$/g, "");
}

function notifyWebView(fnName, payload) {
    if (!bridgeWebView || typeof bridgeWebView.evaluateJavaScriptAsync !== "function") {
        return;
    }
    try {
        var script = "if (window." + fnName + ") { window." + fnName + "(" + JSON.stringify(payload) + "); }";
        bridgeWebView.evaluateJavaScriptAsync(script);
    } catch (e) {
        if (typeof dprint === "function") {
            dprint("[ERR] evaluateJavaScriptAsync gagal: " + errMessage(e));
        }
    }
}

function logDebug(level, msg) {
    if (typeof dprint === "function") {
        try {
            dprint("[" + level + "] " + msg);
        } catch (e) {
            // Ignore debug print failures
        }
    }
    notifyWebView("onPtLog", {
        level: level,
        message: String(msg || "")
    });
}

function sendResult(obj) {
    obj.type = "result";
    notifyWebView("onPtResult", obj);
}

function safeUnregister(target, eventName, fn) {
    if (!target || !fn || typeof target.unregisterEvent !== "function") {
        return;
    }
    try {
        target.unregisterEvent(eventName, null, fn);
    } catch (e) {
        // Ignore duplicate unregister
    }
}

function clearActiveOp(reason) {
    if (!activeOp) {
        return;
    }
    var op = activeOp;
    activeOp = null;
    if (typeof op.abort === "function") {
        try {
            op.abort(reason || "Dibatalkan oleh operasi baru");
        } catch (e) {
            // Ignore abort failure
        }
    } else if (typeof op.cleanup === "function") {
        try {
            op.cleanup();
        } catch (e2) {
            // Ignore cleanup failure
        }
    }
}

function baseFileName(pathStr) {
    var s = trimStr(pathStr);
    if (!s) {
        return "";
    }
    var normalized = s.replace(/\\/g, "/");
    var idx = normalized.lastIndexOf("/");
    if (idx !== -1) {
        return normalized.substring(idx + 1);
    }
    return normalized;
}

function getDeviceIP(dev) {
    if (!dev || typeof dev.getPortCount !== "function") {
        return "";
    }
    var count = 0;
    try {
        count = dev.getPortCount();
    } catch (e) {
        return "";
    }

    var apipaFallback = "";
    for (var i = 0; i < count; i++) {
        var port = null;
        try {
            port = dev.getPortAt(i);
        } catch (e2) {
            port = null;
        }
        if (!port || typeof port.getIpAddress !== "function") {
            continue;
        }
        var ip = trimStr(port.getIpAddress());
        if (!ip || ip === "0.0.0.0") {
            continue;
        }
        if (ip.indexOf("169.254.") === 0) {
            if (!apipaFallback) {
                apipaFallback = ip;
            }
            continue;
        }
        return ip;
    }
    return apipaFallback;
}

function isUsableIP(ip) {
    var clean = trimStr(ip);
    if (!clean || clean === "0.0.0.0" || clean.indexOf("169.254.") === 0) {
        return false;
    }
    return true;
}

function getEmailClient(dev) {
    if (!dev || typeof dev.getProcess !== "function") {
        return null;
    }
    try {
        return dev.getProcess("EmailClient");
    } catch (e) {
        return null;
    }
}

function findEmailServer() {
    var net = null;
    var count = 0;
    try {
        net = ipc.network();
        count = net.getDeviceCount();
    } catch (e) {
        return null;
    }

    var fallback = null;
    for (var i = 0; i < count; i++) {
        var dev = null;
        var proc = null;
        try {
            dev = net.getDeviceAt(i);
            if (!dev) {
                continue;
            }
            proc = dev.getProcess("EmailServer");
        } catch (e2) {
            proc = null;
        }
        if (!proc) {
            continue;
        }
        var dName = "";
        try {
            dName = String(dev.getName() || "");
        } catch (e3) {
            dName = "SRV-MAIL";
        }
        var candidate = {
            device: dev,
            name: dName || "SRV-MAIL",
            server: proc
        };
        if (candidate.name.toUpperCase() === "SRV-MAIL") {
            return candidate;
        }
        if (!fallback) {
            fallback = candidate;
        }
    }
    return fallback;
}

function verifyAccountOnServer(username, password) {
    var srv = findEmailServer();
    if (!srv || !srv.server || typeof srv.server.getAllEmailAcctAsStrings !== "function") {
        return { checked: false, ok: true };
    }

    var accounts = [];
    try {
        accounts = srv.server.getAllEmailAcctAsStrings() || [];
    } catch (e) {
        return { checked: false, ok: true };
    }

    var targetUser = trimStr(username).toLowerCase();
    var targetPass = String(password || "");
    var foundUser = false;

    for (var i = 0; i < accounts.length; i++) {
        var entry = String(accounts[i] || "");
        var sep = entry.indexOf(":");
        if (sep <= 0) {
            continue;
        }
        var acctUser = trimStr(entry.substring(0, sep)).toLowerCase();
        var acctPass = entry.substring(sep + 1);
        if (acctUser === targetUser) {
            foundUser = true;
            if (acctPass === targetPass) {
                return { checked: true, ok: true, serverName: srv.name };
            }
        }
    }

    if (foundUser) {
        return {
            checked: true,
            ok: false,
            error: "Password salah untuk akun '" + targetUser + "' di Cisco " + srv.name
        };
    }

    return {
        checked: true,
        ok: false,
        error: "Akun '" + targetUser + "' tidak terdaftar di Cisco " + srv.name
    };
}

function clearMailBox(emailUser) {
    if (!emailUser || typeof emailUser.getMailBox !== "function") {
        return;
    }
    var mb = emailUser.getMailBox();
    if (!mb || typeof mb.getMails !== "function" || typeof mb.deleteMailAt !== "function") {
        return;
    }
    var guard = 0;
    while (guard < 500) {
        var list = mb.getMails();
        if (!list || list.length === 0) {
            break;
        }
        mb.deleteMailAt(0);
        guard++;
    }
}

function splitDateTime(raw) {
    var text = trimStr(raw);
    if (!text) {
        return { date: "", time: "" };
    }
    var match = /^(.*?)\s+(\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]M)?)$/i.exec(text);
    if (match) {
        return {
            date: trimStr(match[1]),
            time: trimStr(match[2])
        };
    }
    return { date: text, time: "" };
}

function readMailBox(emailUser) {
    var items = [];
    if (!emailUser || typeof emailUser.getMailBox !== "function") {
        return items;
    }
    var mb = emailUser.getMailBox();
    if (!mb || typeof mb.getMails !== "function") {
        return items;
    }
    var list = mb.getMails() || [];
    for (var i = 0; i < list.length; i++) {
        var m = list[i] || {};
        var dt = splitDateTime(m.dateTime);
        items.push({
            index: i,
            from: String(m.from || ""),
            to: String(m.rcpt || ""),
            subject: String(m.subject || ""),
            body: String(m.content || ""),
            date: dt.date,
            time: dt.time
        });
    }
    return items;
}

function mailFingerprint(item) {
    return [
        String(item.from || ""),
        String(item.to || ""),
        String(item.subject || ""),
        String(item.date || ""),
        String(item.time || ""),
        String(item.body || "")
    ].join("|");
}

function addMailToUserCache(emailAddr, mailItem) {
    var key = trimStr(emailAddr).toLowerCase();
    if (!key || !mailItem) {
        return;
    }
    if (!userInboxCache[key]) {
        userInboxCache[key] = [];
    }
    var list = userInboxCache[key];
    var fp = mailFingerprint(mailItem);
    for (var i = 0; i < list.length; i++) {
        if (mailFingerprint(list[i]) === fp) {
            return;
        }
    }
    list.push({
        index: list.length,
        from: String(mailItem.from || ""),
        to: String(mailItem.to || key),
        subject: String(mailItem.subject || ""),
        body: String(mailItem.body || ""),
        date: String(mailItem.date || ""),
        time: String(mailItem.time || "")
    });
}

function getMergedInbox(emailUser, emailAddr) {
    var key = trimStr(emailAddr).toLowerCase();
    var boxMails = readMailBox(emailUser);
    var cached = (key && userInboxCache[key]) ? userInboxCache[key] : [];
    var merged = [];
    var seen = {};

    function pushUnique(m) {
        var copy = {
            index: merged.length,
            from: String(m.from || ""),
            to: String(m.to || key),
            subject: String(m.subject || ""),
            body: String(m.body || ""),
            date: String(m.date || ""),
            time: String(m.time || "")
        };
        var fp = mailFingerprint(copy);
        if (seen[fp]) {
            return;
        }
        seen[fp] = true;
        merged.push(copy);
    }

    var i;
    for (i = 0; i < cached.length; i++) {
        pushUnique(cached[i]);
    }
    for (i = 0; i < boxMails.length; i++) {
        pushUnique(boxMails[i]);
    }
    return merged;
}

function parsePop3MailEvent(args, recipientEmail) {
    if (!args || typeof args !== "object") {
        return null;
    }
    var sender = trimStr(args.sender || args.from || "");
    var subject = String(args.subject !== undefined && args.subject !== null ? args.subject : "");
    var rawDate = String(args.dateTime !== undefined && args.dateTime !== null ? args.dateTime : "");
    var body = String(args.body !== undefined && args.body !== null ? args.body : (args.content || ""));

    if (!sender && !subject && !body) {
        return null;
    }
    var dt = splitDateTime(rawDate);
    return {
        index: 0,
        from: sender,
        to: trimStr(recipientEmail).toLowerCase(),
        subject: subject,
        body: body,
        date: dt.date,
        time: dt.time
    };
}

function extractResponseCode(args) {
    if (typeof args === "number") {
        return args;
    }
    if (!args || typeof args !== "object") {
        return 0;
    }
    if (typeof args.responseType === "number") {
        return args.responseType;
    }
    for (var k in args) {
        if (Object.prototype.hasOwnProperty.call(args, k) && typeof args[k] === "number") {
            return args[k];
        }
    }
    return 0;
}

function describeSmtpError(code) {
    switch (code) {
        case 4:
            return "Alamat email tujuan tidak ditemukan di Cisco SRV-MAIL";
        case 5:
            return "SMTP server menolak pengiriman (periksa akun/password)";
        case 6:
            return "Timeout koneksi SMTP ke SRV-MAIL";
        case 7:
            return "Koneksi SMTP di-reset oleh server";
        case 8:
            return "DNS server tidak ditemukan pada PC ini";
        case 9:
            return "Hostname mail.binus.ac.id gagal di-resolve oleh DNS";
        case 10:
            return "SMTP protocol error";
        case 11:
            return "User pengirim tidak ditemukan di SRV-MAIL";
        case 12:
            return "Domain email tidak sesuai konfigurasi SRV-MAIL";
        case 13:
            return "Mail server tidak ditemukan";
        default:
            return "Pengiriman SMTP gagal (kode " + code + ")";
    }
}

function describePop3Error(code) {
    switch (code) {
        case 3:
            return "Login POP3 ditolak oleh SRV-MAIL (username atau password salah)";
        case 4:
            return "Timeout koneksi POP3 ke SRV-MAIL";
        case 5:
            return "Koneksi POP3 di-reset oleh server";
        case 6:
            return "DNS server tidak ditemukan pada PC ini";
        case 7:
            return "Hostname mail.binus.ac.id gagal di-resolve oleh DNS";
        case 8:
            return "POP3 protocol error";
        case 9:
            return "Username tidak ditemukan di Cisco SRV-MAIL";
        default:
            return "Pengambilan inbox POP3 gagal (kode " + code + ")";
    }
}

function isSimulationModeSafe() {
    try {
        var sim = ipc.simulation();
        if (sim && typeof sim.isSimulationMode === "function") {
            return Boolean(sim.isSimulationMode());
        }
    } catch (e) {
        // Fallback to AppWindow check
    }
    try {
        var app = ipc.appWindow();
        if (app && typeof app.isSimulationMode === "function") {
            return Boolean(app.isSimulationMode());
        }
    } catch (e2) {
        // Ignore
    }
    return false;
}

function getOperationTimeoutMs() {
    return isSimulationModeSafe() ? SIM_OP_TIMEOUT_MS : OP_TIMEOUT_MS;
}

function ensureSimulationAutoPlay() {
    if (!autoPlaySimEnabled || !isSimulationModeSafe()) {
        return;
    }
    try {
        var app = ipc.appWindow();
        if (!app || typeof app.getSimulationPanel !== "function") {
            return;
        }
        var simPanel = app.getSimulationPanel();
        if (!simPanel) {
            return;
        }
        if (typeof simPanel.isPlaying === "function" && simPanel.isPlaying()) {
            return;
        }
        if (typeof simPanel.play === "function") {
            simPanel.play();
            logDebug("SYS", "Simulation Mode aktif: otomatis menjalankan Auto Capture / Play.");
        }
    } catch (e) {
        logDebug("WARN", "Auto-Play Simulation gagal (cek privilege Simulation): " + errMessage(e));
    }
}

function setAutoPlaySim(enabled) {
    autoPlaySimEnabled = Boolean(enabled);
    logDebug("SYS", "Auto-Play Simulation: " + (autoPlaySimEnabled ? "ON" : "OFF"));
    if (autoPlaySimEnabled && isSimulationModeSafe()) {
        ensureSimulationAutoPlay();
    }
}

function toggleSimulationMode() {
    var nextSim = !isSimulationModeSafe();
    var switched = false;
    try {
        var sim = ipc.simulation();
        if (sim && typeof sim.setSimulationMode === "function") {
            sim.setSimulationMode(nextSim);
            switched = true;
        }
    } catch (e) {
        switched = false;
    }
    if (!switched) {
        try {
            var app = ipc.appWindow();
            var rs = app && typeof app.getRSSwitch === "function" ? app.getRSSwitch() : null;
            if (rs) {
                if (nextSim && typeof rs.showSimulationMode === "function") {
                    rs.showSimulationMode();
                    switched = true;
                } else if (!nextSim && typeof rs.showRealtimeMode === "function") {
                    rs.showRealtimeMode();
                    switched = true;
                }
            }
        } catch (e2) {
            logDebug("ERR", "Gagal mengubah mode Realtime/Simulation (cek privilege Simulation): " + errMessage(e2));
            return;
        }
    }
    if (!switched) {
        logDebug("WARN", "API pergantian Simulation Mode tidak tersedia (cek privilege Simulation & Change User Interface).");
    } else {
        logDebug("SYS", "Mode Packet Tracer diubah ke: " + (nextSim ? "Simulation" : "Realtime"));
        if (nextSim && autoPlaySimEnabled) {
            ensureSimulationAutoPlay();
        }
    }
    requestMeta();
}

function collectMeta() {
    var ptVersion = "";
    var fileName = "";
    var deviceCount = 0;
    var mailServerName = "";
    var mailAccountCount = 0;

    try {
        var app = ipc.appWindow();
        if (app) {
            if (typeof app.getVersion === "function") {
                ptVersion = String(app.getVersion() || "");
            }
            if (typeof app.getActiveFile === "function") {
                var af = app.getActiveFile();
                if (af && typeof af.getSavedFilename === "function") {
                    fileName = baseFileName(af.getSavedFilename());
                }
            }
        }
    } catch (e) {
        // Ignore app metadata read errors
    }

    try {
        deviceCount = ipc.network().getDeviceCount();
    } catch (e2) {
        deviceCount = 0;
    }

    var srv = findEmailServer();
    if (srv) {
        mailServerName = srv.name;
        try {
            var accts = srv.server.getAllEmailAcctAsStrings() || [];
            mailAccountCount = accts.length;
        } catch (e3) {
            mailAccountCount = 0;
        }
    }

    return {
        pt_version: ptVersion,
        file_name: fileName,
        device_count: deviceCount,
        mail_server_name: mailServerName,
        mail_account_count: mailAccountCount,
        sim_mode: isSimulationModeSafe() ? "simulation" : "realtime"
    };
}

function requestMeta() {
    var meta = collectMeta();
    notifyWebView("onPtMeta", meta);
    return meta;
}

function runSelfTest() {
    var meta = requestMeta();
    logDebug("SYS", "Self-test topologi PT: total device=" + meta.device_count +
        ", file=" + (meta.file_name || "(belum disimpan)") +
        ", PT=" + (meta.pt_version || "unknown"));

    if (meta.mail_server_name) {
        logDebug("SYS", "EmailServer ditemukan: " + meta.mail_server_name +
            " (" + meta.mail_account_count + " akun terdaftar)");
    } else {
        logDebug("ERR", "EmailServer (SRV-MAIL) tidak ditemukan di topologi!");
    }

    try {
        var pc301 = ipc.network().getDevice("PC-301");
        if (!pc301) {
            logDebug("WARN", "Sample device PC-301 tidak ditemukan di topologi aktif.");
        } else {
            var ip = getDeviceIP(pc301);
            var ec = getEmailClient(pc301);
            logDebug("SYS", "Sample PC-301: IP=" + (ip || "0.0.0.0") +
                ", EmailClient=" + (ec ? "OK" : "TIDAK ADA"));
        }
    } catch (e) {
        logDebug("ERR", "Gagal memeriksa sample PC-301: " + errMessage(e));
    }
}

function onBridgeCommand(rawJson) {
    var cmd = null;
    try {
        cmd = JSON.parse(rawJson);
    } catch (e) {
        logDebug("ERR", "Payload command JSON tidak valid: " + errMessage(e));
        return;
    }
    if (!cmd || !cmd.action) {
        return;
    }

    var reqId = String(cmd.request_id || "");
    var action = String(cmd.action || "");
    var deviceName = trimStr(cmd.device);

    if (action === "ping") {
        notifyWebView("onPtResult", {
            type: "pong",
            request_id: reqId
        });
        return;
    }

    clearActiveOp("Tergantikan oleh command " + action);

    var dev = null;
    try {
        dev = ipc.network().getDevice(deviceName);
    } catch (e2) {
        dev = null;
    }
    if (!dev) {
        sendResult({
            request_id: reqId,
            ok: false,
            device: deviceName,
            error: "Perangkat '" + deviceName + "' tidak ditemukan di topologi Packet Tracer"
        });
        return;
    }

    var deviceIP = getDeviceIP(dev);

    if (action === "get_device_info") {
        sendResult({
            request_id: reqId,
            ok: true,
            device: deviceName,
            device_ip: deviceIP
        });
        return;
    }

    if (!isUsableIP(deviceIP)) {
        sendResult({
            request_id: reqId,
            ok: false,
            device: deviceName,
            device_ip: deviceIP,
            error: "PC " + deviceName + " belum mendapatkan IP DHCP (IP: " + (deviceIP || "0.0.0.0") + "). Pastikan simulasi Realtime berjalan."
        });
        return;
    }

    var emailClient = getEmailClient(dev);
    if (!emailClient) {
        sendResult({
            request_id: reqId,
            ok: false,
            device: deviceName,
            device_ip: deviceIP,
            error: "Proses EmailClient tidak ditemukan pada " + deviceName
        });
        return;
    }

    var emailUser = emailClient.getEmailUser();
    var pop3Client = emailClient.getPop3Client();
    var smtpClient = emailClient.getSmtpClient();
    if (!emailUser) {
        sendResult({
            request_id: reqId,
            ok: false,
            device: deviceName,
            device_ip: deviceIP,
            error: "EmailUser tidak tersedia pada " + deviceName
        });
        return;
    }

    var mailServer = trimStr(cmd.mail_server) || DEFAULT_MAIL_SERVER;
    var emailAddr = trimStr(cmd.email).toLowerCase();
    var username = trimStr(cmd.username).toLowerCase();
    var displayName = trimStr(cmd.name) || username;
    var password = String(cmd.password || "");

    if (action === "configure_mail") {
        if (!pop3Client) {
            sendResult({
                request_id: reqId,
                ok: false,
                device: deviceName,
                device_ip: deviceIP,
                error: "Pop3Client tidak tersedia pada " + deviceName
            });
            return;
        }
        var ver = verifyAccountOnServer(username, password);
        if (!ver.ok) {
            sendResult({
                request_id: reqId,
                ok: false,
                device: deviceName,
                device_ip: deviceIP,
                error: ver.error
            });
            return;
        }
        applyEmailUserConfig(emailUser, displayName, emailAddr, username, password, mailServer);
        ensureSimulationAutoPlay();
        runPop3Receive(pop3Client, emailUser, emailAddr, deviceName, deviceIP, reqId);
        return;
    }

    if (action === "receive_mail") {
        if (!pop3Client) {
            sendResult({
                request_id: reqId,
                ok: false,
                device: deviceName,
                device_ip: deviceIP,
                error: "Pop3Client tidak tersedia pada " + deviceName
            });
            return;
        }
        applyEmailUserConfig(emailUser, displayName, emailAddr, username, password, mailServer);
        ensureSimulationAutoPlay();
        runPop3Receive(pop3Client, emailUser, emailAddr, deviceName, deviceIP, reqId);
        return;
    }

    if (action === "send_mail") {
        if (!smtpClient) {
            sendResult({
                request_id: reqId,
                ok: false,
                device: deviceName,
                device_ip: deviceIP,
                error: "SmtpClient tidak tersedia pada " + deviceName
            });
            return;
        }
        applyEmailUserConfig(emailUser, displayName, emailAddr, username, password, mailServer);
        ensureSimulationAutoPlay();
        runSmtpSend(smtpClient, deviceName, deviceIP, reqId, emailAddr, trimStr(cmd.to).toLowerCase(), cmd.subject, cmd.body, password, mailServer);
        return;
    }

    sendResult({
        request_id: reqId,
        ok: false,
        device: deviceName,
        device_ip: deviceIP,
        error: "Action tidak dikenal: " + action
    });
}

function applyEmailUserConfig(emailUser, displayName, emailAddr, username, password, mailServer) {
    var prevMailId = "";
    var prevUser = "";
    try {
        prevMailId = trimStr(emailUser.getMailId()).toLowerCase();
        prevUser = trimStr(emailUser.getUser()).toLowerCase();
    } catch (e) {
        prevMailId = "";
        prevUser = "";
    }

    if ((prevMailId && prevMailId !== emailAddr) || (prevUser && prevUser !== username)) {
        clearMailBox(emailUser);
    }

    emailUser.setName(displayName);
    emailUser.setMailId(emailAddr);
    emailUser.setSmtpServer(mailServer);
    emailUser.setPop3Server(mailServer);
    emailUser.setUser(username);
    emailUser.setPassword(password);
}

function runPop3Receive(pop3Client, emailUser, emailAddr, deviceName, deviceIP, reqId) {
    var done = false;
    var hardTimer = null;
    var settleTimer = null;
    var idleTimer = null;
    var idleSettleMs = isSimulationModeSafe() ? SIM_POP3_IDLE_SETTLE_MS : POP3_IDLE_SETTLE_MS;

    function clearTimers() {
        if (hardTimer !== null) {
            clearTimeout(hardTimer);
            hardTimer = null;
        }
        if (settleTimer !== null) {
            clearTimeout(settleTimer);
            settleTimer = null;
        }
        if (idleTimer !== null) {
            clearTimeout(idleTimer);
            idleTimer = null;
        }
    }

    function cleanupListeners() {
        clearTimers();
        safeUnregister(pop3Client, "mailReceived", onMailReceived);
        safeUnregister(pop3Client, "errorReceivingMail", onErrorReceivingMail);
    }

    function finish(ok, errMsg) {
        if (done) {
            return;
        }
        done = true;
        cleanupListeners();
        if (activeOp && activeOp.reqId === reqId) {
            activeOp = null;
        }
        if (ok) {
            sendResult({
                request_id: reqId,
                ok: true,
                device: deviceName,
                device_ip: deviceIP,
                mails: getMergedInbox(emailUser, emailAddr)
            });
        } else {
            sendResult({
                request_id: reqId,
                ok: false,
                device: deviceName,
                device_ip: deviceIP,
                error: errMsg || "Pengambilan inbox POP3 gagal"
            });
        }
    }

    function scheduleSettle(delayMs) {
        if (done) {
            return;
        }
        if (idleTimer !== null) {
            clearTimeout(idleTimer);
            idleTimer = null;
        }
        if (settleTimer !== null) {
            clearTimeout(settleTimer);
        }
        settleTimer = setTimeout(function () {
            finish(true, "");
        }, delayMs);
    }

    function onMailReceived(src, args) {
        var parsed = parsePop3MailEvent(args, emailAddr);
        if (parsed) {
            addMailToUserCache(emailAddr, parsed);
            logDebug("SYS", "POP3 mail diterima untuk " + emailAddr + " dari " + (parsed.from || "-") + ": " + (parsed.subject || "(Tanpa Subjek)"));
        } else {
            try {
                logDebug("WARN", "POP3 mailReceived tanpa field standar: " + JSON.stringify(args));
            } catch (e) {
                // Ignore stringify failure
            }
        }
        scheduleSettle(POP3_MAIL_SETTLE_MS);
    }

    function onErrorReceivingMail(src, args) {
        if (done) {
            return;
        }
        var code = extractResponseCode(args);
        if (code === 2) {
            scheduleSettle(POP3_SUCCESS_SETTLE_MS);
            return;
        }
        if (code === 1) {
            return;
        }
        finish(false, describePop3Error(code));
    }

    activeOp = {
        reqId: reqId,
        cleanup: cleanupListeners,
        abort: function (reason) {
            if (done) {
                return;
            }
            done = true;
            cleanupListeners();
            try {
                if (typeof pop3Client.cancelReceive === "function") {
                    pop3Client.cancelReceive();
                }
            } catch (e) {
                // Ignore cancel failure
            }
            sendResult({
                request_id: reqId,
                ok: false,
                device: deviceName,
                device_ip: deviceIP,
                error: reason || "Operasi POP3 dibatalkan"
            });
        }
    };

    pop3Client.registerEvent("mailReceived", null, onMailReceived);
    pop3Client.registerEvent("errorReceivingMail", null, onErrorReceivingMail);

    idleTimer = setTimeout(function () {
        finish(true, "");
    }, idleSettleMs);

    hardTimer = setTimeout(function () {
        try {
            if (typeof pop3Client.cancelReceive === "function") {
                pop3Client.cancelReceive();
            }
        } catch (e) {
            // Ignore cancel failure
        }
        finish(false, "Timeout mengambil inbox POP3 dari SRV-MAIL");
    }, getOperationTimeoutMs());

    var started = true;
    try {
        started = pop3Client.getMailIpc();
    } catch (e2) {
        finish(false, "Gagal memanggil Pop3Client.getMailIpc(): " + errMessage(e2));
        return;
    }
    if (started === false) {
        finish(false, "Pop3Client pada " + deviceName + " menolak memulai penarikan inbox");
    }
}

function runSmtpSend(smtpClient, deviceName, deviceIP, reqId, fromEmail, toEmail, subject, body, password, mailServer) {
    var done = false;
    var hardTimer = null;

    function cleanupListeners() {
        if (hardTimer !== null) {
            clearTimeout(hardTimer);
            hardTimer = null;
        }
        safeUnregister(smtpClient, "mailSent", onMailSent);
    }

    function finish(ok, errMsg) {
        if (done) {
            return;
        }
        done = true;
        cleanupListeners();
        if (activeOp && activeOp.reqId === reqId) {
            activeOp = null;
        }
        if (ok) {
            sendResult({
                request_id: reqId,
                ok: true,
                device: deviceName,
                device_ip: deviceIP
            });
        } else {
            sendResult({
                request_id: reqId,
                ok: false,
                device: deviceName,
                device_ip: deviceIP,
                error: errMsg || "Pengiriman email SMTP gagal"
            });
        }
    }

    function onMailSent(src, args) {
        if (done) {
            return;
        }
        var code = extractResponseCode(args);
        if (code === 2) {
            finish(true, "");
            return;
        }
        if (code === 1 || code === 3) {
            return;
        }
        finish(false, describeSmtpError(code));
    }

    activeOp = {
        reqId: reqId,
        cleanup: cleanupListeners,
        abort: function (reason) {
            if (done) {
                return;
            }
            done = true;
            cleanupListeners();
            try {
                if (typeof smtpClient.cancelSend === "function") {
                    smtpClient.cancelSend();
                }
            } catch (e) {
                // Ignore cancel failure
            }
            sendResult({
                request_id: reqId,
                ok: false,
                device: deviceName,
                device_ip: deviceIP,
                error: reason || "Operasi SMTP dibatalkan"
            });
        }
    };

    smtpClient.registerEvent("mailSent", null, onMailSent);

    hardTimer = setTimeout(function () {
        try {
            if (typeof smtpClient.cancelSend === "function") {
                smtpClient.cancelSend();
            }
        } catch (e) {
            // Ignore cancel failure
        }
        finish(false, "Timeout mengirim email SMTP ke SRV-MAIL");
    }, getOperationTimeoutMs());

    var started = true;
    try {
        started = smtpClient.sendMail(
            fromEmail,
            toEmail,
            String(subject || "(Tanpa Subjek)"),
            String(body || ""),
            String(password || ""),
            mailServer
        );
    } catch (e2) {
        finish(false, "Gagal memanggil SmtpClient.sendMail(): " + errMessage(e2));
        return;
    }

    if (started === false) {
        finish(false, "SmtpClient pada " + deviceName + " menolak memulai pengiriman");
    }
}

if (typeof module !== "undefined" && module.exports) {
    module.exports = {
        main: main,
        cleanUp: cleanUp,
        openBridgeWindow: openBridgeWindow,
        requestMeta: requestMeta,
        runSelfTest: runSelfTest,
        setAutoPlaySim: setAutoPlaySim,
        toggleSimulationMode: toggleSimulationMode,
        ensureSimulationAutoPlay: ensureSimulationAutoPlay,
        onBridgeCommand: onBridgeCommand,
        getDeviceIP: getDeviceIP,
        verifyAccountOnServer: verifyAccountOnServer,
        readMailBox: readMailBox,
        parsePop3MailEvent: parsePop3MailEvent,
        getMergedInbox: getMergedInbox,
        clearMailBox: clearMailBox,
        describeSmtpError: describeSmtpError,
        describePop3Error: describePop3Error
    };
}
