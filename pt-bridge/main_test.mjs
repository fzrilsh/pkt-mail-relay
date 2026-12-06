import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const mainJsPath = path.join(__dirname, "main.js");
const bridgeHtmlPath = path.join(__dirname, "bridge.html");
const require = createRequire(import.meta.url);

function stripCommentsAndStrings(code) {
    return code
        .replace(/\/\*[\s\S]*?\*\//g, " ")
        .replace(/\/\/[^\n]*/g, " ")
        .replace(/"(?:\\.|[^"\\])*"/g, '""')
        .replace(/'(?:\\.|[^'\\])*'/g, "''");
}

function createMockPTEnv() {
    const logs = [];
    const results = [];
    const metas = [];
    let webViewClosedHandler = null;
    let menuClickHandler = null;
    let menuRemoved = false;
    let webViewClosed = false;
    const allowedFilters = [];

    const mockWebView = {
        addAllowedExternalFilter(f) {
            allowedFilters.push(f);
            return true;
        },
        registerEvent(ev, _obj, fn) {
            if (ev === "closed") {
                webViewClosedHandler = fn;
            }
        },
        unregisterEvent(ev, _obj, fn) {
            if (ev === "closed" && webViewClosedHandler === fn) {
                webViewClosedHandler = null;
            }
        },
        show() {},
        raise() {},
        close() {
            webViewClosed = true;
        },
        evaluateJavaScriptAsync(script) {
            const ctx = {
                window: {
                    onPtResult(obj) { results.push(JSON.parse(JSON.stringify(obj))); },
                    onPtMeta(obj) { metas.push(JSON.parse(JSON.stringify(obj))); },
                    onPtLog(obj) { logs.push(JSON.parse(JSON.stringify(obj))); }
                }
            };
            vm.runInNewContext(script, ctx);
        }
    };

    const mockMenuItem = {
        registerEvent(ev, _obj, fn) {
            if (ev === "onClicked") {
                menuClickHandler = fn;
            }
        },
        unregisterEvent(ev, _obj, fn) {
            if (ev === "onClicked" && menuClickHandler === fn) {
                menuClickHandler = null;
            }
        },
        removeItem() {
            menuRemoved = true;
        }
    };

    const mockExtMenu = {
        inserted: [],
        insertItem(_before, label) {
            this.inserted.push(label);
            return "uuid-menu-1";
        },
        getMenuItemByUuid(uuid) {
            return uuid === "uuid-menu-1" ? mockMenuItem : null;
        },
        removeItemUuid(uuid) {
            if (uuid === "uuid-menu-1") {
                menuRemoved = true;
            }
        }
    };

    const accounts = ["fazril.hillaby:rahasia123", "rooney.liu:pass456"];

    function makeMockWorkstation(name, ip, initialMails) {
        let state = {
            name: "",
            mailId: "",
            smtpServer: "",
            pop3Server: "",
            user: "",
            password: ""
        };
        let mails = initialMails.slice();
        const smtpEvents = {};
        const pop3Events = {};
        const sendCalls = [];
        let deletedCount = 0;
        let pop3Hook = null;
        let smtpHook = null;

        const mailBox = {
            getMails() {
                return mails.slice();
            },
            deleteMailAt(idx) {
                mails.splice(idx, 1);
                deletedCount += 1;
            },
            _pushMail(m) {
                mails.push(m);
            }
        };

        const emailUser = {
            setName(v) { state.name = v; },
            getName() { return state.name; },
            setMailId(v) { state.mailId = v; },
            getMailId() { return state.mailId; },
            setSmtpServer(v) { state.smtpServer = v; },
            getSmtpServer() { return state.smtpServer; },
            setPop3Server(v) { state.pop3Server = v; },
            getPop3Server() { return state.pop3Server; },
            setUser(v) { state.user = v; },
            getUser() { return state.user; },
            setPassword(v) { state.password = v; },
            getPassword() { return state.password; },
            getMailBox() { return mailBox; }
        };

        const pop3Client = {
            registerEvent(ev, _obj, fn) {
                pop3Events[ev] = fn;
            },
            unregisterEvent(ev, _obj, fn) {
                if (pop3Events[ev] === fn) {
                    delete pop3Events[ev];
                }
            },
            getMailIpc() {
                if (pop3Hook) {
                    pop3Hook({ events: pop3Events, mailBox });
                }
                return true;
            },
            cancelReceive() {}
        };

        const smtpClient = {
            registerEvent(ev, _obj, fn) {
                smtpEvents[ev] = fn;
            },
            unregisterEvent(ev, _obj, fn) {
                if (smtpEvents[ev] === fn) {
                    delete smtpEvents[ev];
                }
            },
            sendMail(fromEmail, toEmail, subject, body, password, serverHost) {
                sendCalls.push({ fromEmail, toEmail, subject, body, password, serverHost });
                if (smtpHook) {
                    smtpHook({ events: smtpEvents });
                }
                return true;
            },
            cancelSend() {}
        };

        const emailClient = {
            getEmailUser() { return emailUser; },
            getPop3Client() { return pop3Client; },
            getSmtpClient() { return smtpClient; }
        };

        const port = {
            getIpAddress() { return ip; }
        };

        return {
            getName() { return name; },
            getPortCount() { return 1; },
            getPortAt(idx) { return idx === 0 ? port : null; },
            getProcess(procName) {
                if (procName === "EmailClient") {
                    return emailClient;
                }
                return null;
            },
            _state: state,
            _sendCalls: sendCalls,
            _getDeletedCount() { return deletedCount; },
            _setPop3Hook(fn) { pop3Hook = fn; },
            _setSmtpHook(fn) { smtpHook = fn; },
            _getMailBox() { return mailBox; },
            _getEventCounts() {
                return {
                    smtp: Object.keys(smtpEvents).length,
                    pop3: Object.keys(pop3Events).length
                };
            }
        };
    }

    const emailServerProc = {
        getAllEmailAcctAsStrings() {
            return accounts.slice();
        }
    };

    const srvMail = {
        getName() { return "SRV-MAIL"; },
        getPortCount() { return 1; },
        getPortAt() { return { getIpAddress() { return "10.10.11.131"; } }; },
        getProcess(procName) {
            return procName === "EmailServer" ? emailServerProc : null;
        }
    };

    const pc301 = makeMockWorkstation("PC-301", "10.10.6.11", [
        {
            from: "olduser@binus.ac.id",
            rcpt: "prev@binus.ac.id",
            subject: "Old cached message",
            content: "Should be cleared when user switches",
            dateTime: "Sun Dec 6 2026 20:00:00"
        }
    ]);
    pc301._state.mailId = "prev@binus.ac.id";
    pc301._state.user = "prev";

    const pcNoDhcp = makeMockWorkstation("PC-302", "0.0.0.0", []);

    const devices = [srvMail, pc301, pcNoDhcp];
    const deviceMap = {
        "SRV-MAIL": srvMail,
        "PC-301": pc301,
        "PC-302": pcNoDhcp
    };

    let simMode = false;
    let simPlaying = false;
    let simPlayCalls = 0;

    const mockSimPanel = {
        isPlaying() { return simPlaying; },
        play() {
            simPlaying = !simPlaying;
            simPlayCalls += 1;
        }
    };

    globalThis.ipc = {
        appWindow() {
            return {
                getVersion() { return "8.2.2.0400"; },
                getActiveFile() {
                    return {
                        getSavedFilename() { return "/Users/whm/Downloads/Main-AOL-Rapih.pkt"; }
                    };
                },
                getMenuBar() {
                    return {
                        getExtensionsPopupMenu() { return mockExtMenu; }
                    };
                },
                getWebViewManager() {
                    return globalThis.webViewManager;
                },
                getSimulationPanel() {
                    return mockSimPanel;
                },
                isSimulationMode() {
                    return simMode;
                }
            };
        },
        simulation() {
            return {
                isSimulationMode() { return simMode; },
                setSimulationMode(v) { simMode = Boolean(v); }
            };
        },
        network() {
            return {
                getDeviceCount() { return devices.length; },
                getDeviceAt(i) { return devices[i] || null; },
                getDevice(name) { return deviceMap[name] || null; }
            };
        }
    };

    globalThis.webViewManager = {
        createWebView() {
            webViewClosed = false;
            return mockWebView;
        }
    };

    globalThis.dprint = () => {};

    // Clear require cache so each test gets fresh module state
    delete require.cache[require.resolve(mainJsPath)];
    const bridge = require(mainJsPath);

    return {
        bridge,
        logs,
        results,
        metas,
        allowedFilters,
        mockExtMenu,
        pc301,
        pcNoDhcp,
        getSimState: () => ({ simMode, simPlaying, simPlayCalls }),
        setSimState: (mode, playing) => { simMode = mode; simPlaying = playing; },
        isMenuRemoved: () => menuRemoved,
        isWebViewClosed: () => webViewClosed
    };
}

function waitFor(predFn, timeoutMs = 3500) {
    return new Promise((resolve, reject) => {
        const start = Date.now();
        const timer = setInterval(() => {
            if (predFn()) {
                clearInterval(timer);
                resolve();
            } else if (Date.now() - start > timeoutMs) {
                clearInterval(timer);
                reject(new Error("Timed out waiting for condition"));
            }
        }, 20);
    });
}

test("main.js adheres strictly to ES5 syntax and compiles cleanly", () => {
    const raw = fs.readFileSync(mainJsPath, "utf8");
    new vm.Script(raw, { filename: "main.js" });

    const stripped = stripCommentsAndStrings(raw);
    assert.equal(/\blet\b/.test(stripped), false, "ES6 let is forbidden in QtScript");
    assert.equal(/\bconst\b/.test(stripped), false, "ES6 const is forbidden in QtScript");
    assert.equal(/=>/.test(stripped), false, "Arrow functions are forbidden in QtScript");
    assert.equal(/`/.test(raw), false, "Template literals are forbidden in QtScript");
    assert.equal(/\basync\b|\bawait\b/.test(stripped), false, "async/await is forbidden in QtScript");
    assert.equal(/\.includes\s*\(/.test(stripped), false, "Array/String.prototype.includes is ES2015+, use indexOf");
});

test("bridge.html inline script parses cleanly", () => {
    const html = fs.readFileSync(bridgeHtmlPath, "utf8");
    const m = /<script>([\s\S]*?)<\/script>/i.exec(html);
    assert.ok(m, "bridge.html must contain an inline <script> block");
    new vm.Script(m[1], { filename: "bridge.html" });
    assert.equal(/[\u2013\u2014]/.test(html), false, "bridge.html must not contain em/en dashes");
});

test("lifecycle main(), requestMeta(), and cleanUp() work cleanly", () => {
    const env = createMockPTEnv();
    env.bridge.main();

    assert.deepEqual(env.mockExtMenu.inserted, ["PT Mail Relay Bridge"]);
    assert.ok(env.allowedFilters.indexOf("*") !== -1);
    assert.ok(env.allowedFilters.indexOf("wss://pkt-mail.fazrilsh.com/*") !== -1);

    const meta = env.bridge.requestMeta();
    assert.equal(meta.pt_version, "8.2.2.0400");
    assert.equal(meta.file_name, "Main-AOL-Rapih.pkt");
    assert.equal(meta.device_count, 3);
    assert.equal(meta.mail_server_name, "SRV-MAIL");
    assert.equal(meta.mail_account_count, 2);
    assert.equal(env.metas.length, 1);

    env.bridge.cleanUp();
    assert.equal(env.isWebViewClosed(), true);
    assert.equal(env.isMenuRemoved(), true);
});

test("ping returns pong and rejects PC with 0.0.0.0 DHCP IP", () => {
    const env = createMockPTEnv();
    env.bridge.main();

    env.bridge.onBridgeCommand(JSON.stringify({
        type: "command",
        request_id: "req-ping-1",
        action: "ping",
        device: ""
    }));
    assert.deepEqual(env.results.at(-1), {
        type: "pong",
        request_id: "req-ping-1"
    });

    env.bridge.onBridgeCommand(JSON.stringify({
        type: "command",
        request_id: "req-nodhcp",
        action: "configure_mail",
        device: "PC-302",
        email: "fazril.hillaby@binus.ac.id",
        username: "fazril.hillaby",
        password: "rahasia123",
        mail_server: "mail.binus.ac.id"
    }));
    const res = env.results.at(-1);
    assert.equal(res.ok, false);
    assert.equal(res.device, "PC-302");
    assert.match(res.error, /DHCP/);

    env.bridge.cleanUp();
});

test("configure_mail validates against SRV-MAIL, clears old mailbox, sets EmailUser, and pulls POP3 inbox", async () => {
    const env = createMockPTEnv();
    env.bridge.main();

    // 1. Wrong password rejected immediately
    env.bridge.onBridgeCommand(JSON.stringify({
        type: "command",
        request_id: "req-badpass",
        action: "configure_mail",
        device: "PC-301",
        name: "fazril.hillaby",
        email: "fazril.hillaby@binus.ac.id",
        username: "fazril.hillaby",
        password: "wrong",
        mail_server: "mail.binus.ac.id"
    }));
    assert.equal(env.results.at(-1).ok, false);
    assert.match(env.results.at(-1).error, /Password salah/);

    // 2. Unknown user rejected immediately
    env.bridge.onBridgeCommand(JSON.stringify({
        type: "command",
        request_id: "req-nouser",
        action: "configure_mail",
        device: "PC-301",
        name: "ghost",
        email: "ghost@binus.ac.id",
        username: "ghost",
        password: "123",
        mail_server: "mail.binus.ac.id"
    }));
    assert.equal(env.results.at(-1).ok, false);
    assert.match(env.results.at(-1).error, /tidak terdaftar/);

    // 3. Valid login clears old mailbox, configures EmailUser, emits mailReceived + code 2
    env.pc301._setPop3Hook(({ events, mailBox }) => {
        setTimeout(() => {
            mailBox._pushMail({
                from: "rooney.liu@binus.ac.id",
                rcpt: "fazril.hillaby@binus.ac.id",
                subject: "Tes Presentasi",
                content: "Halo dari Lantai 4!",
                dateTime: "Sun Dec 6 2026 22:30:00"
            });
            if (events.mailReceived) {
                events.mailReceived({}, {});
            }
            if (events.errorReceivingMail) {
                events.errorReceivingMail({}, { responseType: 2 });
            }
        }, 30);
    });

    env.bridge.onBridgeCommand(JSON.stringify({
        type: "command",
        request_id: "req-cfg-ok",
        action: "configure_mail",
        device: "PC-301",
        name: "Fazril Hillaby",
        email: "fazril.hillaby@binus.ac.id",
        username: "fazril.hillaby",
        password: "rahasia123",
        mail_server: "mail.binus.ac.id"
    }));

    await waitFor(() => env.results.some((r) => r.request_id === "req-cfg-ok"));
    const okRes = env.results.find((r) => r.request_id === "req-cfg-ok");
    assert.equal(okRes.type, "result");
    assert.equal(okRes.ok, true);
    assert.equal(okRes.device, "PC-301");
    assert.equal(okRes.device_ip, "10.10.6.11");
    assert.equal(env.pc301._getDeletedCount(), 1);
    assert.deepEqual(env.pc301._state, {
        name: "Fazril Hillaby",
        mailId: "fazril.hillaby@binus.ac.id",
        smtpServer: "mail.binus.ac.id",
        pop3Server: "mail.binus.ac.id",
        user: "fazril.hillaby",
        password: "rahasia123"
    });
    assert.equal(okRes.mails.length, 1);
    assert.deepEqual(okRes.mails[0], {
        index: 0,
        from: "rooney.liu@binus.ac.id",
        to: "fazril.hillaby@binus.ac.id",
        subject: "Tes Presentasi",
        body: "Halo dari Lantai 4!",
        date: "Sun Dec 6 2026",
        time: "22:30:00"
    });
    assert.deepEqual(env.pc301._getEventCounts(), { smtp: 0, pop3: 0 });

    env.bridge.cleanUp();
});

test("send_mail dispatches 6-arg sendMail, ignores code 1, handles code 2 success and code 4/9 errors", async () => {
    const env = createMockPTEnv();
    env.bridge.main();

    env.pc301._setSmtpHook(({ events }) => {
        setTimeout(() => events.mailSent({}, { responseType: 1 }), 10);
        setTimeout(() => events.mailSent({}, { responseType: 2 }), 35);
    });

    env.bridge.onBridgeCommand(JSON.stringify({
        type: "command",
        request_id: "req-send-ok",
        action: "send_mail",
        device: "PC-301",
        name: "fazril.hillaby",
        email: "fazril.hillaby@binus.ac.id",
        username: "fazril.hillaby",
        password: "rahasia123",
        mail_server: "mail.binus.ac.id",
        to: "rooney.liu@binus.ac.id",
        subject: "Halo Rooney",
        body: "Kirim dari PC-301!"
    }));

    await waitFor(() => env.results.some((r) => r.request_id === "req-send-ok"));
    const sendOk = env.results.find((r) => r.request_id === "req-send-ok");
    assert.equal(sendOk.ok, true);
    assert.equal(env.pc301._sendCalls.length, 1);
    assert.deepEqual(env.pc301._sendCalls[0], {
        fromEmail: "fazril.hillaby@binus.ac.id",
        toEmail: "rooney.liu@binus.ac.id",
        subject: "Halo Rooney",
        body: "Kirim dari PC-301!",
        password: "rahasia123",
        serverHost: "mail.binus.ac.id"
    });

    // Recipient does not exist (code 4)
    env.pc301._setSmtpHook(({ events }) => {
        setTimeout(() => events.mailSent({}, { responseType: 4 }), 15);
    });
    env.bridge.onBridgeCommand(JSON.stringify({
        type: "command",
        request_id: "req-send-404",
        action: "send_mail",
        device: "PC-301",
        email: "fazril.hillaby@binus.ac.id",
        username: "fazril.hillaby",
        password: "rahasia123",
        mail_server: "mail.binus.ac.id",
        to: "nobody@binus.ac.id",
        subject: "Test",
        body: "Body"
    }));
    await waitFor(() => env.results.some((r) => r.request_id === "req-send-404"));
    const sendErr = env.results.find((r) => r.request_id === "req-send-404");
    assert.equal(sendErr.ok, false);
    assert.match(sendErr.error, /tujuan tidak ditemukan/);

    // DNS unresolved (code 9)
    env.pc301._setSmtpHook(({ events }) => {
        setTimeout(() => events.mailSent({}, { responseType: 9 }), 15);
    });
    env.bridge.onBridgeCommand(JSON.stringify({
        type: "command",
        request_id: "req-send-dns",
        action: "send_mail",
        device: "PC-301",
        email: "fazril.hillaby@binus.ac.id",
        username: "fazril.hillaby",
        password: "rahasia123",
        mail_server: "mail.binus.ac.id",
        to: "rooney.liu@binus.ac.id",
        subject: "Test",
        body: "Body"
    }));
    await waitFor(() => env.results.some((r) => r.request_id === "req-send-dns"));
    const sendDns = env.results.find((r) => r.request_id === "req-send-dns");
    assert.equal(sendDns.ok, false);
    assert.match(sendDns.error, /DNS/);

    env.bridge.cleanUp();
});

test("receive_mail handles idle empty inbox settle and POP3 auth error code 3", async () => {
    const env = createMockPTEnv();
    env.bridge.main();

    // Clear existing cached mail first by configuring as fazril
    env.pc301._setPop3Hook(() => {
        // Deliberately emit no events to verify 2000ms idle empty-inbox settle
    });

    env.bridge.onBridgeCommand(JSON.stringify({
        type: "command",
        request_id: "req-recv-idle",
        action: "receive_mail",
        device: "PC-301",
        name: "fazril.hillaby",
        email: "fazril.hillaby@binus.ac.id",
        username: "fazril.hillaby",
        password: "rahasia123",
        mail_server: "mail.binus.ac.id"
    }));

    await waitFor(() => env.results.some((r) => r.request_id === "req-recv-idle"), 3500);
    const idleRes = env.results.find((r) => r.request_id === "req-recv-idle");
    assert.equal(idleRes.ok, true);
    assert.deepEqual(idleRes.mails, []);

    // POP3 auth error code 3
    env.pc301._setPop3Hook(({ events }) => {
        setTimeout(() => events.errorReceivingMail({}, { responseType: 3 }), 15);
    });
    env.bridge.onBridgeCommand(JSON.stringify({
        type: "command",
        request_id: "req-recv-err3",
        action: "receive_mail",
        device: "PC-301",
        name: "fazril.hillaby",
        email: "fazril.hillaby@binus.ac.id",
        username: "fazril.hillaby",
        password: "wrong",
        mail_server: "mail.binus.ac.id"
    }));
    await waitFor(() => env.results.some((r) => r.request_id === "req-recv-err3"));
    const errRes = env.results.find((r) => r.request_id === "req-recv-err3");
    assert.equal(errRes.ok, false);
    assert.match(errRes.error, /Login POP3 ditolak/);

    env.bridge.cleanUp();
});

test("simulation mode toggle and Auto-Play Simulation behavior work cleanly", async () => {
    const env = createMockPTEnv();
    env.bridge.main();

    assert.equal(env.bridge.requestMeta().sim_mode, "realtime");

    // Toggle to simulation mode triggers Auto-Play automatically
    env.bridge.toggleSimulationMode();
    assert.deepEqual(env.getSimState(), { simMode: true, simPlaying: true, simPlayCalls: 1 });
    assert.equal(env.metas.at(-1).sim_mode, "simulation");

    // If paused in simulation mode, incoming send_mail triggers simPanel.play()
    env.setSimState(true, false);
    env.pc301._setSmtpHook(({ events }) => {
        setTimeout(() => events.mailSent({}, { responseType: 2 }), 15);
    });
    env.bridge.onBridgeCommand(JSON.stringify({
        type: "command",
        request_id: "req-sim-autoplay",
        action: "send_mail",
        device: "PC-301",
        email: "fazril.hillaby@binus.ac.id",
        username: "fazril.hillaby",
        password: "rahasia123",
        mail_server: "mail.binus.ac.id",
        to: "rooney.liu@binus.ac.id",
        subject: "Sim Test",
        body: "Body"
    }));
    await waitFor(() => env.results.some((r) => r.request_id === "req-sim-autoplay"));
    assert.equal(env.getSimState().simPlaying, true);
    assert.equal(env.getSimState().simPlayCalls, 2);

    // Disabling Auto-Play Simulation prevents triggering play()
    env.bridge.setAutoPlaySim(false);
    env.setSimState(true, false);
    env.bridge.onBridgeCommand(JSON.stringify({
        type: "command",
        request_id: "req-sim-noautoplay",
        action: "send_mail",
        device: "PC-301",
        email: "fazril.hillaby@binus.ac.id",
        username: "fazril.hillaby",
        password: "rahasia123",
        mail_server: "mail.binus.ac.id",
        to: "rooney.liu@binus.ac.id",
        subject: "Sim Test 2",
        body: "Body"
    }));
    await waitFor(() => env.results.some((r) => r.request_id === "req-sim-noautoplay"));
    assert.equal(env.getSimState().simPlaying, false);
    assert.equal(env.getSimState().simPlayCalls, 2);

    env.bridge.cleanUp();
});

test("real PT getMailIpc() emits mailReceived without populating MailBox and caches inbox per user", async () => {
    const env = createMockPTEnv();
    env.bridge.main();

    // First pull: simulate real PT 8.2.2 getMailIpc() where MailBox remains untouched
    // and only Ipc::Event::mailReceived carries sender, subject, dateTime, body.
    env.pc301._setPop3Hook(({ events }) => {
        setTimeout(() => {
            events.mailReceived({}, {
                sender: "sam.nixon@binus.ac.id",
                subject: "test cok",
                dateTime: "Sun Dec 6 2026 23:39:44",
                body: "halo bro"
            });
        }, 20);
    });

    env.bridge.onBridgeCommand(JSON.stringify({
        type: "command",
        request_id: "req-ipc-event-1",
        action: "receive_mail",
        device: "PC-301",
        name: "fazril.hillaby",
        email: "fazril.hillaby@binus.ac.id",
        username: "fazril.hillaby",
        password: "rahasia123",
        mail_server: "mail.binus.ac.id"
    }));

    await waitFor(() => env.results.some((r) => r.request_id === "req-ipc-event-1"));
    const first = env.results.find((r) => r.request_id === "req-ipc-event-1");
    assert.equal(first.ok, true);
    assert.deepEqual(first.mails, [
        {
            index: 0,
            from: "sam.nixon@binus.ac.id",
            to: "fazril.hillaby@binus.ac.id",
            subject: "test cok",
            body: "halo bro",
            date: "Sun Dec 6 2026",
            time: "23:39:44"
        }
    ]);

    // Second pull for same user: SRV-MAIL already deleted server copy via POP3, so PT emits nothing.
    // Bridge must still return the cached mail for fazril.hillaby@binus.ac.id.
    env.pc301._setPop3Hook(() => {});
    env.bridge.onBridgeCommand(JSON.stringify({
        type: "command",
        request_id: "req-ipc-event-2",
        action: "receive_mail",
        device: "PC-301",
        name: "fazril.hillaby",
        email: "fazril.hillaby@binus.ac.id",
        username: "fazril.hillaby",
        password: "rahasia123",
        mail_server: "mail.binus.ac.id"
    }));
    await waitFor(() => env.results.some((r) => r.request_id === "req-ipc-event-2"), 3500);
    const second = env.results.find((r) => r.request_id === "req-ipc-event-2");
    assert.equal(second.ok, true);
    assert.equal(second.mails.length, 1);
    assert.equal(second.mails[0].subject, "test cok");

    // Different user on same PC must NOT see fazril's cached mails
    env.bridge.onBridgeCommand(JSON.stringify({
        type: "command",
        request_id: "req-ipc-event-3",
        action: "receive_mail",
        device: "PC-301",
        name: "rooney.liu",
        email: "rooney.liu@binus.ac.id",
        username: "rooney.liu",
        password: "pass456",
        mail_server: "mail.binus.ac.id"
    }));
    await waitFor(() => env.results.some((r) => r.request_id === "req-ipc-event-3"), 3500);
    const third = env.results.find((r) => r.request_id === "req-ipc-event-3");
    assert.equal(third.ok, true);
    assert.deepEqual(third.mails, []);

    env.bridge.cleanUp();
});
