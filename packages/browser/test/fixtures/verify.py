from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import shutil
from pathlib import Path
import socket
import subprocess
import sys
import threading
import time
import tempfile
from urllib.request import Request, urlopen
from urllib.error import HTTPError, URLError

root = Path(sys.argv[1]).resolve()
class Site(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

with socket.socket() as sock:
    sock.bind(("127.0.0.1", 0))
    driver_port = sock.getsockname()[1]
site = ThreadingHTTPServer(("127.0.0.1", 0), partial(Site, directory=str(root / "site")))
site_url = "http://127.0.0.1:" + str(site.server_port)
driver_url = "http://127.0.0.1:" + str(driver_port)
threading.Thread(target=site.serve_forever, daemon=True).start()
shutdown = False
sid = None

def request(tail, payload=None, method=None):
    data = None if payload is None else json.dumps(payload).encode()
    req = Request(driver_url + tail, data=data, method=method, headers={"Content-Type": "application/json"})
    try:
        with urlopen(req, timeout=45) as response:
            return json.load(response)["value"]
    except HTTPError as error:
        raise RuntimeError(error.read().decode()[:3000]) from error

def command(path, data):
    return request("/session/" + sid + path, data)

def js(expr, *args):
    reply = command("/execute/async", {"script": "const done=arguments[arguments.length-1];(async()=>(" + expr + "))().then(v=>done({ok:true,v}),e=>done({ok:false,error:String(e.stack||e)}));", "args": list(args)})
    if not reply.get("ok"):
        raise RuntimeError(reply)
    return reply.get("v")

def call(index, name, value=None):
    return js("window.call(arguments[0],arguments[1],arguments[2])", index, name, value)

def case_cursors(snapshot):
    return {"document": snapshot["document"]["cursor"], "taskDocument": snapshot["taskDocument"]["cursor"], "tree": snapshot["tree"]["cursor"]}

def assert_case_waiting(snapshot, ids):
    assert snapshot["owned"] == [snapshot["assigned"]["conversationId"]], snapshot
    note = snapshot["document"]["value"]
    scratch = snapshot["taskDocument"]["value"]
    assert note["value"] == {"text": "Committed before reload", "approved": False} and note["version"] == 1, note
    assert scratch["value"] == {"stage": "waiting for approval"} and not scratch["retired"], scratch
    assert scratch["incarnation"] == ids["case"]["taskIncarnation"], scratch
    tree = snapshot["tree"]["value"]
    nodes = {node["runId"]: node for node in tree["nodes"]}
    assert not tree["missing"] and nodes[ids["case"]["rootRunId"]]["status"] == "completing", tree
    assert nodes[ids["case"]["childRunId"]]["status"] == "suspended", tree
    assert any(reason["kind"] == "children" and ids["case"]["childRunId"] in reason["runIds"] for reason in nodes[ids["case"]["rootRunId"]]["blocked"]), tree
    assert any(reason["kind"] == "signal" and {"signal": "case.approve", "key": "case-17"} in reason["subscriptions"] for reason in nodes[ids["case"]["childRunId"]]["blocked"]), tree
    assert snapshot["immutable"], snapshot

def assert_case_terminal(snapshot, ids):
    assert snapshot["owned"] == [snapshot["assigned"]["conversationId"]], snapshot
    assert snapshot["document"]["value"]["value"] == {"text": "Approved after offline reopen", "approved": True}, snapshot
    scratch = snapshot["taskDocument"]["value"]
    assert scratch["retired"] and scratch["incarnation"] == ids["case"]["taskIncarnation"], scratch
    assert scratch["value"] == {"stage": "waiting for approval"}, scratch
    nodes = {node["runId"]: node for node in snapshot["tree"]["value"]["nodes"]}
    assert nodes[ids["case"]["rootRunId"]]["status"] == "completed", nodes
    assert nodes[ids["case"]["childRunId"]]["status"] == "completed", nodes
    assert snapshot["immutable"], snapshot

def assert_continuous(before, after):
    for kind in ["document", "taskDocument", "tree"]:
        assert after[kind]["continuity"] == "continuous", after[kind]
        assert after[kind]["cursor"]["source"] == before[kind]["cursor"]["source"], after[kind]
        assert after[kind]["cursor"]["revision"] >= before[kind]["cursor"]["revision"], after[kind]

with tempfile.TemporaryDirectory(prefix="profile-", dir=root) as profile, (root / "driver.log").open("w") as driverlog:
    driver_binary = shutil.which("chromedriver")
    if not driver_binary:
        raise RuntimeError("ChromeDriver is required on PATH; install the driver matching Chromium")
    driver = subprocess.Popen([driver_binary, "--port=" + str(driver_port), "--allowed-ips=127.0.0.1"], stdout=driverlog, stderr=subprocess.STDOUT)
    try:
        for _ in range(150):
            try:
                if request("/status")["ready"]:
                    break
            except (URLError, ConnectionError):
                pass
            time.sleep(.05)
        binary = os.environ.get("TOME_BROWSER_PATH") or shutil.which("chromium") or shutil.which("chromium-browser")
        if not binary:
            raise RuntimeError("Chromium is required on PATH")
        caps = {"browserName": "chrome", "goog:chromeOptions": {"binary": binary, "args": [
            "--headless", "--no-sandbox", "--disable-dev-shm-usage", "--no-first-run", "--disable-background-networking", "--disable-component-update", "--no-proxy-server", "--user-data-dir=" + profile
        ]}}
        start = request("/session", {"capabilities": {"alwaysMatch": caps}})
        sid = start["sessionId"]
        command("/timeouts", {"script": 30000, "pageLoad": 30000})
        command("/url", {"url": site_url + "/"})
        cached = js("window.prepareOffline()")
        assert {"/", "/worker.mjs", "/sqlite3.wasm"} <= set(cached), cached
        command("/goog/cdp/execute", {"cmd": "Network.enable", "params": {}})
        command("/goog/cdp/execute", {"cmd": "Network.emulateNetworkConditions", "params": {"offline": True, "latency": 0, "downloadThroughput": 0, "uploadThroughput": 0}})
        site.shutdown()
        site.server_close()
        shutdown = True
        command("/refresh", {})
        offline = js("Promise.all([navigator.onLine,fetch('/uncached-control',{cache:'no-store'}).then(()=>false,()=>true),Promise.resolve(!!navigator.serviceWorker.controller)])")
        assert offline == [False, True, True], offline
        artifact = json.loads((root / "artifact.json").read_text())
        def check_storage(storage):
            assert js("window.startWorker()") == 0
            call(0, "open", {"storage": storage})
            conformance = call(0, "conformance", storage)
            assert len(conformance) == len(set(conformance)), conformance
            assert sorted(conformance) == sorted(artifact["expectedCases"]), conformance
            application = call(0, "application", storage)
            assert application == {"queued": True, "duplicate": False, "value": "ISSUE RECEIPT",
                                   "fromFetch": "ISSUE RECEIPT", "denied": 401, "restored": "ISSUE RECEIPT",
                                   "synced": "ISSUE RECEIPT"}, application
            adapter = call(0, "adapter", storage)
            assert adapter == {"rolledBack": True, "staleRejected": True, "blob": [5, 6], "large": "9007199254740993", "count": 1}, adapter
            isolation = call(0, "cancellation")
            assert isolation["normalAborted"] and isolation["protectedCalls"] == 1 and isolation["outcome"]["status"] == "cancelled", isolation
            read_only_options = call(0, "readOnlyOptions")
            assert read_only_options["rejected"] and read_only_options["openedPools"] == 0 and read_only_options["name"] == "TypeError", read_only_options
            legacy = call(0, "legacy")
            assert legacy["status"] == "failed" and "requires Node async context" in legacy["error"]["message"], legacy
            ids = call(0, "seed")
            before = call(0, "read", ids)
            assert before["current"] == {"text": "approved"} and before["historical"] == {"text": "draft"} and before["status"] == "suspended", before
            cross_before = call(0, "crossRead", {"ids": ids})
            assert_case_waiting(cross_before, ids)
            assert js("window.startWorker()") == 1
            competing = js("window.call(1,'open',{storage:arguments[0]}).then(()=>({rejected:false}),error=>({rejected:true,error:String(error)}))", storage)
            assert competing["rejected"] and "Another worker owns" in competing["error"], competing
            command("/refresh", {}) # kill the parked owner without any close call
            assert js("window.startWorker()") == 0
            call(0, "open", {"resumed": True, "storage": storage})
            after = call(0, "read", ids)
            assert after == before, after
            cross_after = call(0, "crossRead", {"ids": ids, "after": case_cursors(cross_before)})
            assert_case_waiting(cross_after, ids)
            assert_continuous(cross_before, cross_after)
            completed = call(0, "approve", ids)
            assert completed["status"] == "completed" and completed["effects"] == 1, completed
            assert "Review completed offline." in json.dumps(completed["view"]), completed
            cross_completed = call(0, "crossFinish", ids)
            assert cross_completed["outcome"]["status"] == "completed" and cross_completed["expiredHandleRejected"], cross_completed
            assert "expired" in cross_completed["expiredHandleError"] or "not live" in cross_completed["expiredHandleError"], cross_completed
            assert cross_completed["observedTerminal"]["taskDocument"]["value"]["retired"], cross_completed
            assert_case_terminal(cross_completed["snapshot"], ids)
            assert js("window.startWorker()") == 1
            js("(window.waiting=window.call(1,'open',{resumed:true,lock:'wait',storage:arguments[0]}).then(()=>window.ownerReady=true),true)", storage)
            assert js("new Promise(resolve=>setTimeout(()=>resolve(window.ownerReady!==true),100))")
            call(0, "close")
            assert js("window.waiting.then(()=>window.ownerReady)")
            takeover = call(1, "read", ids)
            assert takeover["status"] == "completed", takeover
            call(1, "close")
            call(0, "open", {"resumed": True, "storage": storage})
            reopened = call(0, "read", ids)
            assert reopened["status"] == "completed" and reopened["current"] == before["current"], reopened
            cross_reopened = call(0, "crossRead", {"ids": ids, "after": case_cursors(cross_completed["snapshot"])})
            assert_case_terminal(cross_reopened, ids)
            assert_continuous(cross_completed["snapshot"], cross_reopened)
            window = call(0, "reconnectTranscript")
            assert window == {"initial": [5, 6], "rows": list(range(3, 12))}, window
            call(0, "close")
            return {"storage": storage,
                "browser": start["capabilities"]["browserVersion"], "platform": start["capabilities"]["platformName"],
                "transcript": window, "installedBrowserBuild": "passed", "originServerStopped": shutdown, "offline": offline,
                "conformance": conformance, "adapter": adapter, "application": application, "cancellationIsolation": isolation, "readOnlyOptions": read_only_options, "legacyCallbackRejected": legacy,
                "competingWriter": competing, "beforeOwnerDeath": before, "afterOfflineReopen": after,
                "agentOutcome": {"status": completed["status"], "effects": completed["effects"], "reports": completed["reports"]},
                "afterGracefulReopen": reopened, "queuedWriterTakeover": takeover,
                "crossFeature": {"beforeOwnerDeath": cross_before, "afterOfflineReopen": cross_after, "completed": cross_completed, "afterTerminalReopen": cross_reopened},
                "scope": f"Installed full tome runtime with deterministic provider, durable tool approval, typed documents, supervised task tree and public committed observation on SQLite with {storage} storage. No real-model inference, browser eviction, other browser engines or mid-effect remote exactly-once claim."}
        result = {**artifact, **check_storage("opfs")}
        command("/refresh", {})
        result["indexedDb"] = check_storage("indexeddb")
        failure = call(0, "verifyIndexedDb")
        assert failure == {"failed": True, "sealed": True, "malformed": True, "restored": [{"name": "saved", "size": 180000}], "compact": [{"name": "returned", "size": 100}]}, failure
        result["indexedDb"]["failedWrite"] = failure
        (root / "result.json").write_text(json.dumps(result, indent=2) + "\n")
        print(json.dumps(result, indent=2))
    finally:
        if not shutdown:
            site.shutdown()
            site.server_close()
        if sid:
            try:
                request("/session/" + sid, method="DELETE")
            except Exception:
                pass
        driver.terminate()
        driver.wait(timeout=10)
