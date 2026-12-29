import AppKit
import ApplicationServices
import CoreGraphics
import Darwin
import Foundation
import WebKit

// Fast CLI helpers invoked strictly on explicit user action from Sidecar panel (never during normal startup)
func writeAxResultAndExit(_ json: String) -> Never {
  if let idx = CommandLine.arguments.firstIndex(of: "--ax-out"), idx + 1 < CommandLine.arguments.count {
    let outPath = CommandLine.arguments[idx + 1]
    let tmpPath = outPath + ".tmp"
    try? json.write(toFile: tmpPath, atomically: true, encoding: .utf8)
    _ = rename(tmpPath, outPath)
  }
  print(json)
  fflush(stdout)
  exit(0)
}

if CommandLine.arguments.contains("--check-accessibility") {
  let trusted = AXIsProcessTrusted()
  writeAxResultAndExit("{\"trusted\":\(trusted ? "true" : "false")}")
}
if CommandLine.arguments.contains("--request-accessibility") {
  let opts = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
  let trusted = AXIsProcessTrustedWithOptions(opts)
  if !trusted, let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility") {
    NSWorkspace.shared.open(url)
  }
  writeAxResultAndExit("{\"trusted\":\(trusted ? "true" : "false"),\"prompted\":true}")
}

struct LauncherConfig: Decodable {
  let realAppPath: String
  let pluginRoot: String?
}

final class SplashWindow: NSPanel {
  override var canBecomeKey: Bool { true }
  override var canBecomeMain: Bool { false }

  var allowsDirectDrag = false
  var isPointInInteractiveControl: ((NSPoint) -> Bool)?
  var onPointerDown: ((Bool) -> Void)?
  var onPointerUp: ((Bool) -> Void)?
  var onDirectDragMove: ((NSRect) -> Void)?
  var onDirectDragEnd: ((NSRect) -> Void)?
  var isReadyForClickDismiss: (() -> Bool)?
  var onReadyClickDismiss: (() -> Void)?
  var onWaitingClickFeedback: (() -> Void)?
  var onKeyCommand: ((NSEvent) -> Bool)?

  private var isTrackingBackgroundPress = false
  private var isDirectDragging = false
  private var mouseDownScreenLoc: NSPoint = .zero
  private var dragStartOrigin: NSPoint = .zero

  override func sendEvent(_ event: NSEvent) {
    switch event.type {
    case .leftMouseDown:
      let inPill = (isPointInInteractiveControl?(event.locationInWindow) == true)
      onPointerDown?(inPill)
      if inPill {
        isTrackingBackgroundPress = false
        isDirectDragging = false
        super.sendEvent(event)
        return
      }
      isTrackingBackgroundPress = true
      isDirectDragging = false
      mouseDownScreenLoc = NSEvent.mouseLocation
      dragStartOrigin = self.frame.origin
      return

    case .leftMouseDragged:
      if !isTrackingBackgroundPress {
        super.sendEvent(event)
        return
      }
      if allowsDirectDrag {
        let cur = NSEvent.mouseLocation
        let dx = cur.x - mouseDownScreenLoc.x
        let dy = cur.y - mouseDownScreenLoc.y
        if !isDirectDragging && (abs(dx) >= 4.0 || abs(dy) >= 4.0) {
          isDirectDragging = true
        }
        if isDirectDragging {
          var nextOrigin = NSPoint(x: dragStartOrigin.x + dx, y: dragStartOrigin.y + dy)
          if let scr = NSScreen.screens.first(where: { $0.frame.contains(cur) }) ?? NSScreen.screens.first {
            let maxAllowedY = scr.visibleFrame.maxY - self.frame.height
            if nextOrigin.y > maxAllowedY { nextOrigin.y = maxAllowedY }
          }
          self.setFrameOrigin(nextOrigin)
          onDirectDragMove?(self.frame)
        }
      }
      return

    case .leftMouseUp:
      if !isTrackingBackgroundPress {
        super.sendEvent(event)
        onPointerUp?(true)
        return
      }
      isTrackingBackgroundPress = false
      let wasDragging = isDirectDragging
      isDirectDragging = false
      if wasDragging {
        onDirectDragEnd?(self.frame)
        onPointerUp?(false)
        return
      }
      let cur = NSEvent.mouseLocation
      let moved = abs(cur.x - mouseDownScreenLoc.x) >= 6.0 || abs(cur.y - mouseDownScreenLoc.y) >= 6.0
      if !moved {
        if isReadyForClickDismiss?() == true {
          onReadyClickDismiss?()
          return
        }
        onWaitingClickFeedback?()
      }
      onPointerUp?(false)
      return

    default:
      super.sendEvent(event)
    }
  }

  override func performKeyEquivalent(with event: NSEvent) -> Bool {
    if onKeyCommand?(event) == true {
      return true
    }
    return super.performKeyEquivalent(with: event)
  }
}

final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKScriptMessageHandler, WKNavigationDelegate {
  private let isAgentMode = CommandLine.arguments.contains("--agent")
  private var window: SplashWindow?
  private var webView: WKWebView?
  private var launcherCfg: LauncherConfig?
  private var pendingFiles: [String] = []
  private var pendingURLs: [URL] = []
  private var hasStarted = false
  private var isBootAnimationMode = false
  private var autoEnterDelay: Int = 0
  private var isPluginEnabled = true
  private var isReadySignaled = false
  private var isDismissing = false
  private var isRelaunching = false
  private var relaunchStartedAt = Date.distantPast
  private var hasRelaunchedAppActivated = false
  private var pollTimer: Timer?
  private var syncTimer: Timer?
  private var fallbackTimer: Timer?
  private var launchToken = UUID().uuidString
  private var launchedApp: NSRunningApplication?
  private var startedAt = Date()
  private var currentHtmlURL: URL?
  private let edgePadding: CGFloat = 0.0
  private let agentBundleId = "com.antigravity-skin.agent"
  private let realBundleId = "com.google.antigravity"
  // Level +1 above normal windows (0), strictly below .floating (3) / Spotlight / Raycast / menus:
  // prevents Antigravity's white loading window from ever flashing above the splash while frontmost.
  private let splashActiveLevel = NSWindow.Level(rawValue: Int(CGWindowLevelForKey(.normalWindow)) + 1)

  private var hasSeenRealWindow = false
  private var missingRealWindowSince: Date?
  private var isRealAppHidden = false
  private var isMinimizedByUser = false
  private var hideRealAppOnAppear = false
  private var minimizeRealAppOnReady = false
  private var isPointerDownOnSplash = false
  private var wasOtherAppFrontOnPointerDown = false
  private var isActivatingRealAppUntil = Date.distantPast
  private var lastTuckedFrontPid: pid_t = -1
  private var lastTuckToRealAt = Date.distantPast
  private var pillRectInWebView: NSRect?
  private var latestRealWindowNumber: Int?
  private var globalMouseMonitor: Any?
  private var isPassthroughPointerDown = false
  private var passthroughDownScreenLoc: NSPoint = .zero
  private var passthroughDownWindowOrigin: NSPoint = .zero
  private var dragRealMoved = false
  private var dragMouseToOriginOffset: NSPoint = .zero
  private var lastDragMoveAt = Date.distantPast
  private var lastPressedLeftButton = false

  // Route A: early direct CDP pre-injector (connects at T~0.3s before skin-engine spawns)
  private var earlyCdpTimer: Timer?
  private var earlyCdpSockets: [String: URLSessionWebSocketTask] = [:]
  private var earlyCdpTargetUrls: [String: String] = [:]
  private var earlyCdpInjectedTargets = Set<String>()
  private var earlyCdpFetching = false
  private var earlyCdpMsgId = 1

  // Route B: opt-in single-window direct drag synced via Accessibility (strictly gated on config + trust)
  private var isSeamlessSingleWindowMode = false
  private var isDirectDraggingSplash = false
  private var directDragReleasedAt = Date.distantPast
  private var axDesiredAppKitOrigin: NSPoint?
  private let axQueue = DispatchQueue(label: "com.antigravity-skin.ax-drag", qos: .userInteractive)
  private var axMoveInFlight = false
  private var axPendingMove: (pid: pid_t, cgPoint: CGPoint)?

  private var homeDir: String { NSHomeDirectory() }

  private var defaultPluginRoot: String {
    if let p = launcherCfg?.pluginRoot, !p.isEmpty { return p }
    return (homeDir as NSString).appendingPathComponent(".gemini/config/plugins/antigravity-skin")
  }

  private var splashStatePath: String {
    (homeDir as NSString).appendingPathComponent(".gemini/antigravity/sidecar_data/antigravity-skin/launcher-splash-state.json")
  }

  private var skinEnginePortPath: String {
    (homeDir as NSString).appendingPathComponent(".gemini/antigravity/sidecar_data/antigravity-skin/skin-engine-port.json")
  }

  private var devToolsPortPath: String {
    (homeDir as NSString).appendingPathComponent("Library/Application Support/Antigravity/DevToolsActivePort")
  }

  private var windowStatePath: String {
    (homeDir as NSString).appendingPathComponent("Library/Application Support/Antigravity/window_state.json")
  }

  func application(_ sender: NSApplication, openFiles filenames: [String]) {
    pendingFiles.append(contentsOf: filenames)
    sender.reply(toOpenOrPrint: .success)
    if !isAgentMode && hasStarted { forwardToRunningApp() }
  }

  func application(_ application: NSApplication, open urls: [URL]) {
    pendingURLs.append(contentsOf: urls)
    if !isAgentMode && hasStarted { forwardToRunningApp() }
  }

  func applicationDidFinishLaunching(_ notification: Notification) {
    NSApp.setActivationPolicy(.accessory)
    launcherCfg = loadLauncherConfig()
    observeWorkspaceEvents()

    if isAgentMode {
      let myPid = ProcessInfo.processInfo.processIdentifier
      for peer in NSRunningApplication.runningApplications(withBundleIdentifier: agentBundleId) {
        if peer.processIdentifier != myPid && !peer.isTerminated {
          peer.forceTerminate()
        }
      }
      return
    }

    // Defer slightly so openFiles / openURLs delivered at launch time are collected first
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.04) { [weak self] in
      self?.startLaunchSequence()
    }
  }

  private func loadLauncherConfig() -> LauncherConfig? {
    guard let resURL = Bundle.main.resourceURL else { return nil }
    let cfgURL = resURL.appendingPathComponent("launcher-config.json")
    guard let data = try? Data(contentsOf: cfgURL) else { return nil }
    return try? JSONDecoder().decode(LauncherConfig.self, from: data)
  }

  private func findRealAppURL() -> URL? {
    if let path = launcherCfg?.realAppPath, !path.isEmpty, FileManager.default.fileExists(atPath: path) {
      return URL(fileURLWithPath: path)
    }
    for cand in [
      "/Applications/Antigravity.app",
      (homeDir as NSString).appendingPathComponent("Applications/Antigravity.app"),
      (homeDir as NSString).appendingPathComponent("Library/Application Support/AntigravitySkin.noindex/Antigravity.app")
    ] {
      let plist = (cand as NSString).appendingPathComponent("Contents/Info.plist")
      if FileManager.default.fileExists(atPath: cand),
         let str = try? String(contentsOfFile: plist, encoding: .utf8),
         !str.contains("com.antigravity-skin.launcher") {
        return URL(fileURLWithPath: cand)
      }
    }
    return nil
  }

  private func runningRealAntigravity(excludingPid: pid_t = -1) -> NSRunningApplication? {
    let apps = NSRunningApplication.runningApplications(withBundleIdentifier: realBundleId)
    return apps.first(where: { !$0.isTerminated && $0.processIdentifier != excludingPid })
  }

  private func readProcessArgs(pid: pid_t) -> [String] {
    var mib: [Int32] = [CTL_KERN, KERN_PROCARGS2, pid]
    var size: Int = 0
    if sysctl(&mib, 3, nil, &size, nil, 0) != 0 || size <= 4 { return [] }
    var buf = [UInt8](repeating: 0, count: size)
    if sysctl(&mib, 3, &buf, &size, nil, 0) != 0 { return [] }
    let argc = buf.withUnsafeBytes { $0.load(as: Int32.self) }
    var idx = 4
    while idx < size && buf[idx] != 0 { idx += 1 }
    while idx < size && buf[idx] == 0 { idx += 1 }
    var args: [String] = []
    while args.count < Int(argc) && idx < size {
      let start = idx
      while idx < size && buf[idx] != 0 { idx += 1 }
      if let s = String(bytes: buf[start..<idx], encoding: .utf8) {
        args.append(s)
      }
      idx += 1
    }
    return args
  }

  private func forwardToRunningApp() {
    guard let realURL = findRealAppURL() else {
      NSApp.terminate(nil)
      return
    }
    let config = NSWorkspace.OpenConfiguration()
    config.activates = true
    var args = ["--remote-debugging-port=0"]
    args.append(contentsOf: pendingFiles)
    args.append(contentsOf: pendingURLs.map { $0.absoluteString })
    config.arguments = args
    pendingFiles.removeAll()
    pendingURLs.removeAll()

    NSWorkspace.shared.openApplication(at: realURL, configuration: config) { _, _ in
      DispatchQueue.main.async {
        NSApp.terminate(nil)
      }
    }
  }

  private var isInRelaunchHandoff: Bool {
    isRelaunching && !hasRelaunchedAppActivated && Date().timeIntervalSince(relaunchStartedAt) < 4.5
  }

  private func resetSplashSessionState() {
    pollTimer?.invalidate()
    pollTimer = nil
    syncTimer?.invalidate()
    syncTimer = nil
    fallbackTimer?.invalidate()
    fallbackTimer = nil
    teardownEarlyCdpBridge(restoreClient: false)
    uninstallGlobalMouseMonitor()
    isReadySignaled = false
    isDismissing = false
    hasSeenRealWindow = false
    hasRelaunchedAppActivated = false
    missingRealWindowSince = nil
    isRealAppHidden = false
    isMinimizedByUser = false
    hideRealAppOnAppear = false
    minimizeRealAppOnReady = false
    isPointerDownOnSplash = false
    wasOtherAppFrontOnPointerDown = false
    isActivatingRealAppUntil = Date.distantPast
    lastTuckedFrontPid = -1
    lastTuckToRealAt = Date.distantPast
    pillRectInWebView = nil
    latestRealWindowNumber = nil
    isPassthroughPointerDown = false
    passthroughDownScreenLoc = .zero
    passthroughDownWindowOrigin = .zero
    dragRealMoved = false
    dragMouseToOriginOffset = .zero
    lastDragMoveAt = Date.distantPast
    lastPressedLeftButton = false
    isSeamlessSingleWindowMode = false
    isDirectDraggingSplash = false
    directDragReleasedAt = Date.distantPast
    axDesiredAppKitOrigin = nil
    axQueue.async { [weak self] in self?.axPendingMove = nil }
    launchToken = UUID().uuidString
    startedAt = Date()
  }

  // MARK: - Route B Opt-in Accessibility Window Sync (only called when macSplashSeamlessDrag && AXIsProcessTrusted)
  private func scheduleAxMoveRealWindow(appKitFrame: NSRect) {
    guard isSeamlessSingleWindowMode else { return }
    guard let primary = NSScreen.screens.first else { return }
    let realApp = (launchedApp != nil && !(launchedApp?.isTerminated ?? true))
      ? launchedApp
      : runningRealAntigravity()
    guard let pid = realApp?.processIdentifier, pid > 0 else { return }
    let primaryMaxY = primary.frame.origin.y + primary.frame.height
    let cgPt = CGPoint(x: round(appKitFrame.origin.x), y: round(primaryMaxY - appKitFrame.origin.y - appKitFrame.height))

    axQueue.async { [weak self] in
      guard let self = self else { return }
      self.axPendingMove = (pid, cgPt)
      if self.axMoveInFlight { return }
      self.drainAxMoveQueue()
    }
  }

  private func drainAxMoveQueue() {
    guard let next = axPendingMove else {
      axMoveInFlight = false
      return
    }
    axPendingMove = nil
    axMoveInFlight = true
    applyAxMoveSync(pid: next.pid, cgPoint: next.cgPoint)
    axQueue.async { [weak self] in
      self?.drainAxMoveQueue()
    }
  }

  private func applyAxMoveSync(pid: pid_t, cgPoint: CGPoint) {
    let appElem = AXUIElementCreateApplication(pid)
    var winRef: CFTypeRef?
    let err = AXUIElementCopyAttributeValue(appElem, kAXWindowsAttribute as CFString, &winRef)
    guard err == .success, let windows = winRef as? [AXUIElement], !windows.isEmpty else { return }

    var bestWin: AXUIElement = windows[0]
    var bestArea: CGFloat = -1
    for w in windows {
      var sizeVal: CFTypeRef?
      if AXUIElementCopyAttributeValue(w, kAXSizeAttribute as CFString, &sizeVal) == .success,
         let sv = sizeVal, CFGetTypeID(sv) == AXValueGetTypeID() {
        var sz = CGSize.zero
        if AXValueGetValue(sv as! AXValue, .cgSize, &sz) {
          let area = sz.width * sz.height
          if area > bestArea {
            bestArea = area
            bestWin = w
          }
        }
      }
    }

    var pt = cgPoint
    if let posVal = AXValueCreate(.cgPoint, &pt) {
      AXUIElementSetAttributeValue(bestWin, kAXPositionAttribute as CFString, posVal)
    }
  }

  // MARK: - Route A Early Direct CDP Pre-Injector (eliminates 1.5s white/undraggable wait before skin-engine spawns)
  private func isEligibleEarlyCdpTarget(url: String, type: String) -> Bool {
    guard type == "page" else { return false }
    let trimmed = url.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmed.isEmpty { return false }
    let lower = trimmed.lowercased()
    for blocked in ["devtools://", "vscode-webview://", "chrome-extension://", "plugin://", "about:", "blob:", "provisionsplash", "/webview/", "localhost"] {
      if lower.contains(blocked) { return false }
    }
    for authTok in ["/oauth", "/auth", "/login", "/signin", "/callback", "/sso"] {
      if lower.contains(authTok) { return false }
    }
    return lower.hasPrefix("data:") || lower.hasPrefix("https://127.0.0.1:") || lower.hasPrefix("http://127.0.0.1:")
  }

  private func buildEarlyDragProxyJs(isDataPage: Bool) -> String {
    let bg = isBootAnimationMode ? "#000000" : "transparent"
    let port = activeSkinEnginePort()
    let dataPatch = (isDataPage && isBootAnimationMode)
      ? "try{document.documentElement.style.background='#000000';if(document.body)document.body.style.background='#000000';const l=document.querySelector('.logo')||document.querySelector('svg');if(l)l.remove();}catch(_){}"
      : ""
    return """
    (() => {
      try {
        \(dataPatch)
        const rm = () => {
          try {
            window.__agyHostOverlayActive = false;
            if (window.__agyMacDragProxyTimer) { clearInterval(window.__agyMacDragProxyTimer); window.__agyMacDragProxyTimer = null; }
            const el = document.getElementById('agy-mac-drag-proxy');
            if (el) el.remove();
          } catch (_) {}
        };
        window.__agyRemoveMacDragProxy = rm;
        const mount = () => {
          const ex = document.getElementById('agy-mac-drag-proxy');
          if (ex) { ex.style.background = '\(bg)'; return; }
          const parent = document.body || document.documentElement;
          if (!parent) return;
          const d = document.createElement('div');
          d.id = 'agy-mac-drag-proxy';
          d.style.cssText = 'position:fixed;inset:0;z-index:2147483647;-webkit-app-region:drag;app-region:drag;background:\(bg);user-select:none;-webkit-user-select:none;';
          parent.appendChild(d);
        };
        mount();
        if (!document.body) {
          document.addEventListener('DOMContentLoaded', () => {
            const el = document.getElementById('agy-mac-drag-proxy');
            if (el && document.body && el.parentElement !== document.body) document.body.appendChild(el);
            else if (window.__agyMacDragProxyTimer) mount();
          }, { once: true });
        }
        if (!window.__agyMacDragProxyTimer) {
          window.__agyMacDragProxyTimer = setInterval(async () => {
            try {
              const r = await fetch('http://127.0.0.1:\(port)/api/launcher/splash-active', { cache: 'no-store' });
              if (!r.ok) return;
              const j = await r.json();
              if (!j || j.active !== true) rm();
            } catch (_) {}
          }, 1200);
        }
      } catch (_) {}
    })()
    """
  }

  private func sendEarlyCdp(_ task: URLSessionWebSocketTask, method: String, params: [String: Any] = [:]) {
    let callId = earlyCdpMsgId
    earlyCdpMsgId += 1
    let payload: [String: Any] = ["id": callId, "method": method, "params": params]
    guard let data = try? JSONSerialization.data(withJSONObject: payload),
          let str = String(data: data, encoding: .utf8) else { return }
    task.send(.string(str)) { _ in }
  }

  private func pumpEarlyCdpReceive(_ task: URLSessionWebSocketTask, targetId: String) {
    task.receive { [weak self] result in
      guard let self = self else { return }
      switch result {
      case .success:
        DispatchQueue.main.async {
          if self.earlyCdpSockets[targetId] === task && !self.isDismissing {
            self.pumpEarlyCdpReceive(task, targetId: targetId)
          }
        }
      case .failure:
        DispatchQueue.main.async {
          if self.earlyCdpSockets[targetId] === task {
            self.earlyCdpSockets.removeValue(forKey: targetId)
          }
        }
      }
    }
  }

  private func attachEarlyCdpTarget(id: String, wsUrlStr: String, pageUrl: String) {
    guard !isDismissing, earlyCdpSockets[id] == nil, let wsURL = URL(string: wsUrlStr) else { return }
    earlyCdpInjectedTargets.insert(id)
    earlyCdpTargetUrls[id] = pageUrl
    let task = URLSession.shared.webSocketTask(with: wsURL)
    earlyCdpSockets[id] = task
    task.resume()
    pumpEarlyCdpReceive(task, targetId: id)

    let isDataPage = pageUrl.trimmingCharacters(in: .whitespacesAndNewlines).lowercased().hasPrefix("data:")
    let js = buildEarlyDragProxyJs(isDataPage: isDataPage)
    if isBootAnimationMode {
      sendEarlyCdp(task, method: "Emulation.setDefaultBackgroundColorOverride", params: ["color": ["r": 0, "g": 0, "b": 0, "a": 1]])
    }
    sendEarlyCdp(task, method: "Runtime.evaluate", params: ["expression": js])
  }

  private func pollEarlyCdpTargets() {
    guard !isDismissing, !earlyCdpFetching else { return }
    guard let attrs = try? FileManager.default.attributesOfItem(atPath: devToolsPortPath),
          let mtime = attrs[.modificationDate] as? Date,
          mtime >= startedAt.addingTimeInterval(-1.5),
          let raw = try? String(contentsOfFile: devToolsPortPath, encoding: .utf8),
          let firstLine = raw.components(separatedBy: .newlines).first?.trimmingCharacters(in: .whitespacesAndNewlines),
          let port = Int(firstLine), port > 0 && port <= 65535,
          let listURL = URL(string: "http://127.0.0.1:\(port)/json/list") else {
      return
    }

    earlyCdpFetching = true
    var req = URLRequest(url: listURL, timeoutInterval: 0.25)
    req.cachePolicy = .reloadIgnoringLocalCacheData
    URLSession.shared.dataTask(with: req) { [weak self] data, _, _ in
      DispatchQueue.main.async {
        guard let self = self else { return }
        self.earlyCdpFetching = false
        guard !self.isDismissing, let data = data,
              let arr = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else { return }
        for item in arr {
          let tid = (item["id"] as? String) ?? ""
          let type = (item["type"] as? String) ?? ""
          let pageUrl = (item["url"] as? String) ?? ""
          let wsUrl = (item["webSocketDebuggerUrl"] as? String) ?? ""
          if tid.isEmpty || wsUrl.isEmpty { continue }
          if !wsUrl.hasPrefix("ws://127.0.0.1:\(port)/") { continue }
          if !self.isEligibleEarlyCdpTarget(url: pageUrl, type: type) { continue }
          if !self.earlyCdpInjectedTargets.contains(tid) {
            self.attachEarlyCdpTarget(id: tid, wsUrlStr: wsUrl, pageUrl: pageUrl)
          } else if self.earlyCdpTargetUrls[tid] != pageUrl, let existingTask = self.earlyCdpSockets[tid] {
            // Target navigated (e.g. data: loading screen -> workbench URL): re-inject black backing & drag proxy immediately
            self.earlyCdpTargetUrls[tid] = pageUrl
            let isData = pageUrl.trimmingCharacters(in: .whitespacesAndNewlines).lowercased().hasPrefix("data:")
            if self.isBootAnimationMode {
              self.sendEarlyCdp(existingTask, method: "Emulation.setDefaultBackgroundColorOverride", params: ["color": ["r": 0, "g": 0, "b": 0, "a": 1]])
            }
            self.sendEarlyCdp(existingTask, method: "Runtime.evaluate", params: ["expression": self.buildEarlyDragProxyJs(isDataPage: isData)])
          }
        }
      }
    }.resume()
  }

  private func startEarlyCdpBridge() {
    earlyCdpTimer?.invalidate()
    let t = Timer(timeInterval: 0.045, repeats: true) { [weak self] _ in
      self?.pollEarlyCdpTargets()
    }
    RunLoop.main.add(t, forMode: .common)
    earlyCdpTimer = t
    pollEarlyCdpTargets()
  }

  private func teardownEarlyCdpBridge(restoreClient: Bool) {
    earlyCdpTimer?.invalidate()
    earlyCdpTimer = nil
    earlyCdpFetching = false
    let sockets = Array(earlyCdpSockets.values)
    earlyCdpSockets.removeAll()
    earlyCdpTargetUrls.removeAll()
    earlyCdpInjectedTargets.removeAll()
    guard !sockets.isEmpty else { return }

    if restoreClient {
      let removeJs = "try{window.__agyRemoveMacDragProxy&&window.__agyRemoveMacDragProxy();const el=document.getElementById('agy-mac-drag-proxy');if(el)el.remove();}catch(_){}"
      for task in sockets {
        sendEarlyCdp(task, method: "Emulation.setDefaultBackgroundColorOverride", params: [:])
        sendEarlyCdp(task, method: "Runtime.evaluate", params: ["expression": removeJs])
      }
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.06) {
        for task in sockets {
          task.cancel(with: .normalClosure, reason: nil)
        }
      }
    } else {
      for task in sockets {
        task.cancel(with: .normalClosure, reason: nil)
      }
    }
  }

  private func setWindowLevelSafely(_ win: NSWindow, to targetLevel: NSWindow.Level, relativeTo realWinId: Int? = nil) {
    if win.level != targetLevel {
      win.level = targetLevel
      if targetLevel == .normal, let rid = realWinId ?? latestRealWindowNumber {
        win.order(.above, relativeTo: rid)
      }
    }
  }

  private func shakeStatusPill() {
    guard isBootAnimationMode, !isDismissing else { return }
    webView?.evaluateJavaScript("window.__agySplashShakePill && window.__agySplashShakePill();", completionHandler: nil)
  }

  private func isScreenPointInProtectedControl(_ screenPt: NSPoint, win: NSWindow) -> Bool {
    let frame = win.frame
    guard frame.contains(screenPt) else { return false }
    let localPt = NSPoint(x: screenPt.x - frame.origin.x, y: screenPt.y - frame.origin.y)
    // Protect macOS top-left traffic lights so drag/click pass-through never closes or minimizes Antigravity.
    if localPt.x < 96.0 && localPt.y > frame.height - 48.0 {
      return true
    }
    if let pill = pillRectInWebView, pill.insetBy(dx: -4.0, dy: -4.0).contains(localPt) {
      return true
    }
    if isBootAnimationMode && pillRectInWebView == nil {
      let fallbackRect = NSRect(x: max(0, frame.width - 260), y: 0, width: 260, height: 84)
      if fallbackRect.contains(localPt) { return true }
    }
    return false
  }

  private func updateMousePassthrough(win: NSWindow, isOtherAppFront: Bool) {
    if isSeamlessSingleWindowMode {
      if win.ignoresMouseEvents { win.ignoresMouseEvents = false }
      return
    }
    let canPassthrough = !isDismissing
      && hasSeenRealWindow
      && !isOtherAppFront
      && !isRealAppHidden
      && !isMinimizedByUser
      && win.isVisible
      && win.level == splashActiveLevel

    if !canPassthrough {
      if win.ignoresMouseEvents { win.ignoresMouseEvents = false }
      return
    }
    if isPassthroughPointerDown {
      if !win.ignoresMouseEvents { win.ignoresMouseEvents = true }
      return
    }
    let shouldIgnore = !isScreenPointInProtectedControl(NSEvent.mouseLocation, win: win)
    if win.ignoresMouseEvents != shouldIgnore {
      win.ignoresMouseEvents = shouldIgnore
    }
  }

  private func handlePassthroughMouseDown(at screenPt: NSPoint) {
    guard !isDismissing, let win = window, win.isVisible, win.ignoresMouseEvents else { return }
    guard win.frame.contains(screenPt), !isScreenPointInProtectedControl(screenPt, win: win) else { return }
    isPassthroughPointerDown = true
    passthroughDownScreenLoc = screenPt
    passthroughDownWindowOrigin = win.frame.origin
    dragRealMoved = false
    dragMouseToOriginOffset = NSPoint(x: win.frame.origin.x - screenPt.x, y: win.frame.origin.y - screenPt.y)
    lastDragMoveAt = Date.distantPast
  }

  private func handlePassthroughMouseDragged(at screenPt: NSPoint) {
    guard isPassthroughPointerDown, !isDismissing, let win = window, win.isVisible else { return }
    lastDragMoveAt = Date()
    if !dragRealMoved {
      // Immediately query WindowServer to lock onto the exact moment realWindow starts dragging
      syncWindowToRealAntigravity()
      return
    }
    var nextOrigin = NSPoint(
      x: screenPt.x + dragMouseToOriginOffset.x,
      y: screenPt.y + dragMouseToOriginOffset.y
    )
    if let scr = NSScreen.screens.first(where: { $0.frame.contains(screenPt) }) ?? NSScreen.screens.first {
      let maxAllowedY = scr.visibleFrame.maxY - win.frame.height
      if nextOrigin.y > maxAllowedY {
        nextOrigin.y = maxAllowedY
      }
    }
    let cur = win.frame.origin
    if abs(cur.x - nextOrigin.x) > 0.25 || abs(cur.y - nextOrigin.y) > 0.25 {
      win.setFrameOrigin(nextOrigin)
    }
  }

  private func handlePassthroughMouseUp(at screenPt: NSPoint) {
    guard isPassthroughPointerDown else { return }
    let wasDraggingReal = dragRealMoved
    isPassthroughPointerDown = false
    dragRealMoved = false
    guard !isDismissing, let win = window, win.isVisible else { return }
    let moved = abs(screenPt.x - passthroughDownScreenLoc.x) >= 6.0 || abs(screenPt.y - passthroughDownScreenLoc.y) >= 6.0
    if !moved && !wasDraggingReal && win.frame.contains(screenPt) {
      if isReadySignaled {
        dismissSplashAndRevealApp(activateTarget: true)
      } else {
        shakeStatusPill()
      }
      return
    }
    syncWindowToRealAntigravity()
  }

  private func installGlobalMouseMonitor() {
    uninstallGlobalMouseMonitor()
    globalMouseMonitor = NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown, .leftMouseDragged, .leftMouseUp]) { [weak self] event in
      guard let self = self else { return }
      let pt = NSEvent.mouseLocation
      switch event.type {
      case .leftMouseDown:
        self.lastPressedLeftButton = true
        self.handlePassthroughMouseDown(at: pt)
      case .leftMouseDragged:
        self.handlePassthroughMouseDragged(at: pt)
      case .leftMouseUp:
        self.lastPressedLeftButton = false
        self.handlePassthroughMouseUp(at: pt)
      default:
        break
      }
    }
  }

  private func uninstallGlobalMouseMonitor() {
    if let mon = globalMouseMonitor {
      NSEvent.removeMonitor(mon)
      globalMouseMonitor = nil
    }
  }

  private func prepareAndShowSplashFromConfig() {
    resetSplashSessionState()
    let pluginConfig = readPluginConfig()
    let enabled = (pluginConfig["enabled"] as? Bool) ?? true
    let features = (pluginConfig["features"] as? [String: Any]) ?? [:]
    let themeStyles = (features["themeStyles"] as? Bool) ?? true
    let bootAnimation = (features["bootAnimation"] as? Bool) ?? false
    let bootCfg = (features["bootAnimationConfig"] as? [String: Any]) ?? [:]
    let rawDelay = (bootCfg["autoEnterDelay"] as? NSNumber)?.intValue ?? 3
    autoEnterDelay = max(0, min(10, rawDelay))
    isPluginEnabled = enabled && themeStyles

    let resolvedAsset = isPluginEnabled && bootAnimation ? resolveBootAsset(bootCfg: bootCfg) : nil
    isBootAnimationMode = (resolvedAsset != nil)

    // Route B (opt-in only): never call Accessibility APIs unless the user explicitly enabled macSplashSeamlessDrag
    let wantSeamlessDrag = (features["macSplashSeamlessDrag"] as? Bool) ?? false
    isSeamlessSingleWindowMode = wantSeamlessDrag && AXIsProcessTrusted()

    writeSplashState(ready: false)
    showSplashWindow(bootAsset: resolvedAsset, bootCfg: bootCfg)
    startEarlyCdpBridge()
  }

  private func startLaunchSequence() {
    hasStarted = true
    guard let realURL = findRealAppURL() else {
      let alert = NSAlert()
      alert.messageText = "Antigravity Skin"
      alert.informativeText = "未找到 Antigravity 官方主程序，请重新运行插件安装脚本恢复。"
      alert.runModal()
      NSApp.terminate(nil)
      return
    }

    // Hot launch: Antigravity is already running — hand off immediately with zero splash
    if let existing = runningRealAntigravity() {
      if pendingFiles.isEmpty && pendingURLs.isEmpty {
        activateRunningApp(existing)
        NSApp.terminate(nil)
        return
      }
      forwardToRunningApp()
      return
    }

    // Kernel-injected client already embeds native loadingOverlay — launch directly with zero launcher splash
    if isInjectedHostApp(appURL: realURL) {
      forwardToRunningApp()
      return
    }

    prepareAndShowSplashFromConfig()
    launchRealAppInBackground(realURL: realURL)
    startReadinessPolling()
  }

  private func isInjectedHostApp(appURL: URL?) -> Bool {
    let cfg = readPluginConfig()
    let features = (cfg["features"] as? [String: Any]) ?? [:]
    if (features["kernelInjection"] as? Bool) == true { return true }
    guard let targetURL = appURL ?? findRealAppURL() else { return false }
    let asarURL = targetURL.appendingPathComponent("Contents/Resources/app.asar")
    guard FileManager.default.fileExists(atPath: asarURL.path),
          let data = try? Data(contentsOf: asarURL, options: .mappedIfSafe),
          let marker = "agy-video-boot-host".data(using: .utf8) else {
      return false
    }
    return data.range(of: marker) != nil
  }

  private func readPluginConfig() -> [String: Any] {
    let cfgPath = (defaultPluginRoot as NSString).appendingPathComponent("config/config.json")
    let defPath = (defaultPluginRoot as NSString).appendingPathComponent("config.default.json")
    for path in [cfgPath, defPath] {
      if let data = try? Data(contentsOf: URL(fileURLWithPath: path)),
         let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
        return json
      }
    }
    return [:]
  }

  private func resolveFilePath(_ raw: String, subDir: String) -> String? {
    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmed.isEmpty { return nil }
    let fm = FileManager.default
    if (trimmed as NSString).isAbsolutePath && fm.fileExists(atPath: trimmed) {
      return trimmed
    }
    let rel = (defaultPluginRoot as NSString).appendingPathComponent(trimmed)
    if fm.fileExists(atPath: rel) { return rel }
    let base = (trimmed as NSString).lastPathComponent
    if subDir == "videos" {
      let inBoot = (defaultPluginRoot as NSString).appendingPathComponent("assets/videos/boot/\(base)")
      if fm.fileExists(atPath: inBoot) { return inBoot }
      let inWp = (defaultPluginRoot as NSString).appendingPathComponent("assets/videos/wallpaper/\(base)")
      if fm.fileExists(atPath: inWp) { return inWp }
    }
    let inSub = (defaultPluginRoot as NSString).appendingPathComponent("assets/\(subDir)/\(base)")
    if fm.fileExists(atPath: inSub) { return inSub }
    return nil
  }

  private enum BootAsset {
    case video(url: URL)
    case web(url: URL, dir: URL)
    case image(url: URL)
    case code(url: URL)
  }

  private func resolveBootAsset(bootCfg: [String: Any]) -> BootAsset? {
    let type = (bootCfg["type"] as? String ?? "video").lowercased()
    let fm = FileManager.default

    if type == "video" {
      let raw = bootCfg["videoPath"] as? String ?? ""
      if let resolved = resolveFilePath(raw, subDir: "videos") {
        return .video(url: URL(fileURLWithPath: resolved))
      }
      return nil
    }

    if type == "scene" || type == "web" {
      let dirRaw = (bootCfg["wallpaperDir"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
      if !dirRaw.isEmpty, fm.fileExists(atPath: dirRaw) {
        let dirURL = URL(fileURLWithPath: dirRaw)
        let htmlCandidates = [
          bootCfg["entryFile"] as? String ?? "",
          "index.html"
        ].filter { !$0.isEmpty }
        for entry in htmlCandidates {
          let candidate = dirURL.appendingPathComponent(entry)
          if fm.fileExists(atPath: candidate.path) && candidate.pathExtension.lowercased().hasPrefix("htm") {
            return .web(url: candidate, dir: dirURL)
          }
        }
        let preview = (bootCfg["previewFile"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if !preview.isEmpty {
          let pURL = (preview as NSString).isAbsolutePath ? URL(fileURLWithPath: preview) : dirURL.appendingPathComponent(preview)
          if fm.fileExists(atPath: pURL.path) {
            let ext = pURL.pathExtension.lowercased()
            if ext == "mp4" || ext == "webm" || ext == "mov" {
              return .video(url: pURL)
            }
            return .image(url: pURL)
          }
        }
      }
      return nil
    }

    if type == "code" {
      let raw = bootCfg["customCodePath"] as? String ?? "assets/scripts/default-boot.js"
      if let resolved = resolveFilePath(raw.isEmpty ? "assets/scripts/default-boot.js" : raw, subDir: "scripts") {
        return .code(url: URL(fileURLWithPath: resolved))
      }
      let def = (defaultPluginRoot as NSString).appendingPathComponent("assets/scripts/default-boot.js")
      if fm.fileExists(atPath: def) {
        return .code(url: URL(fileURLWithPath: def))
      }
    }
    return nil
  }

  private func expandFrameSafely(_ rect: NSRect) -> NSRect {
    let expanded = rect.insetBy(dx: -edgePadding, dy: -edgePadding)
    if let scr = NSScreen.screens.first(where: { $0.frame.intersects(rect) }) ?? NSScreen.screens.first {
      let sFrame = scr.frame
      let clampedX = max(sFrame.minX, expanded.minX)
      let clampedY = max(sFrame.minY, expanded.minY)
      let maxW = sFrame.maxX - clampedX
      let maxH = sFrame.maxY - clampedY
      return NSRect(
        x: clampedX,
        y: clampedY,
        width: min(expanded.width, maxW),
        height: min(expanded.height, maxH)
      )
    }
    return expanded
  }

  private func computeWindowFrame() -> NSRect {
    let primary = NSScreen.screens.first ?? NSScreen.main
    let fallbackScreen = primary?.visibleFrame ?? NSRect(x: 100, y: 100, width: 1280, height: 800)
    let defaultW: CGFloat = min(1280, fallbackScreen.width * 0.8)
    let defaultH: CGFloat = min(820, fallbackScreen.height * 0.8)
    var frame = NSRect(
      x: fallbackScreen.midX - defaultW / 2,
      y: fallbackScreen.midY - defaultH / 2,
      width: defaultW,
      height: defaultH
    )

    guard let data = try? Data(contentsOf: URL(fileURLWithPath: windowStatePath)),
          let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
      return expandFrameSafely(frame)
    }

    let isFull = (json["isFullScreen"] as? Bool) ?? false
    let isMax = (json["isMaximized"] as? Bool) ?? false
    if isFull, let scr = primary {
      return scr.frame
    }
    if isMax, let scr = primary {
      return expandFrameSafely(scr.visibleFrame)
    }

    guard let ex = (json["x"] as? NSNumber)?.doubleValue,
          let ey = (json["y"] as? NSNumber)?.doubleValue,
          let ew = (json["width"] as? NSNumber)?.doubleValue,
          let eh = (json["height"] as? NSNumber)?.doubleValue,
          ew > 200, eh > 200,
          let primaryH = primary?.frame.height else {
      return expandFrameSafely(frame)
    }

    let primaryMaxY = (primary?.frame.origin.y ?? 0) + primaryH
    let appKitY = primaryMaxY - CGFloat(ey) - CGFloat(eh)
    let candidate = NSRect(x: CGFloat(ex), y: appKitY, width: CGFloat(ew), height: CGFloat(eh))
    for scr in NSScreen.screens {
      if scr.frame.intersects(candidate) {
        frame = candidate
        break
      }
    }
    return expandFrameSafely(frame)
  }

  private func showSplashWindow(bootAsset: BootAsset?, bootCfg: [String: Any]) {
    let frame = computeWindowFrame()
    let win = SplashWindow(
      contentRect: frame,
      styleMask: [.borderless, .fullSizeContentView, .nonactivatingPanel],
      backing: .buffered,
      defer: false
    )
    win.hidesOnDeactivate = false
    win.isFloatingPanel = false
    win.becomesKeyOnlyIfNeeded = true
    win.isOpaque = false
    win.backgroundColor = .clear
    win.hasShadow = true
    let frontId = NSWorkspace.shared.frontmostApplication?.bundleIdentifier
    let isOtherAppFront = (frontId != nil && frontId != realBundleId && frontId != Bundle.main.bundleIdentifier)
    win.level = (!isOtherAppFront || isInRelaunchHandoff) ? splashActiveLevel : .normal
    win.collectionBehavior = [.fullScreenAuxiliary]
    win.isMovableByWindowBackground = false
    win.isMovable = false
    win.allowsDirectDrag = isSeamlessSingleWindowMode
    win.delegate = self

    win.onDirectDragMove = { [weak self] newFrame in
      guard let self = self, !self.isDismissing else { return }
      self.isDirectDraggingSplash = true
      self.axDesiredAppKitOrigin = newFrame.origin
      self.scheduleAxMoveRealWindow(appKitFrame: newFrame)
    }
    win.onDirectDragEnd = { [weak self] finalFrame in
      guard let self = self else { return }
      self.isDirectDraggingSplash = false
      self.directDragReleasedAt = Date()
      self.axDesiredAppKitOrigin = finalFrame.origin
      self.scheduleAxMoveRealWindow(appKitFrame: finalFrame)
    }

    win.isPointInInteractiveControl = { [weak self] pt in
      guard let self = self, let content = self.window?.contentView else { return false }
      if let pill = self.pillRectInWebView, pill.contains(pt) {
        return true
      }
      if self.isBootAnimationMode && self.pillRectInWebView == nil {
        let fallbackRect = NSRect(x: max(0, content.bounds.width - 260), y: 0, width: 260, height: 84)
        if fallbackRect.contains(pt) { return true }
      }
      return false
    }
    win.onPointerDown = { [weak self] _ in
      guard let self = self, !self.isDismissing, let w = self.window else { return }
      self.isPointerDownOnSplash = true
      let frontId = NSWorkspace.shared.frontmostApplication?.bundleIdentifier
      self.wasOtherAppFrontOnPointerDown = (frontId != nil && frontId != self.realBundleId && frontId != Bundle.main.bundleIdentifier)
      self.setWindowLevelSafely(w, to: self.splashActiveLevel)
      if self.wasOtherAppFrontOnPointerDown {
        w.orderFrontRegardless()
      }
    }
    win.isReadyForClickDismiss = { [weak self] in
      return self?.isReadySignaled == true
    }
    win.onReadyClickDismiss = { [weak self] in
      guard let self = self else { return }
      self.isPointerDownOnSplash = false
      self.wasOtherAppFrontOnPointerDown = false
      self.dismissSplashAndRevealApp(activateTarget: true)
    }
    win.onWaitingClickFeedback = { [weak self] in
      self?.shakeStatusPill()
    }
    win.onPointerUp = { [weak self] inPill in
      guard let self = self else { return }
      self.isPointerDownOnSplash = false
      if self.isDismissing { return }
      if inPill && self.isReadySignaled {
        self.wasOtherAppFrontOnPointerDown = false
        self.dismissSplashAndRevealApp(activateTarget: true)
        return
      }
      if self.wasOtherAppFrontOnPointerDown {
        self.wasOtherAppFrontOnPointerDown = false
        self.bringRealAppToFrontBeneathSplash()
        return
      }
      if NSWorkspace.shared.frontmostApplication?.bundleIdentifier == Bundle.main.bundleIdentifier {
        self.bringRealAppToFrontBeneathSplash()
      }
    }
    win.onKeyCommand = { [weak self] event in
      return self?.handleSplashKeyEquivalent(event) ?? false
    }

    let isDark = NSApp.effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) != .aqua
    let contentBg: NSColor
    if bootAsset != nil {
      contentBg = NSColor(calibratedWhite: 0.0, alpha: 1.0)
    } else if isDark {
      contentBg = NSColor(calibratedRed: 0x13 / 255.0, green: 0x13 / 255.0, blue: 0x13 / 255.0, alpha: 1.0)
    } else {
      contentBg = NSColor(calibratedRed: 0xFA / 255.0, green: 0xFA / 255.0, blue: 0xFA / 255.0, alpha: 1.0)
    }

    let content = NSView(frame: NSRect(origin: .zero, size: frame.size))
    content.wantsLayer = true
    content.layer?.cornerRadius = 10
    content.layer?.masksToBounds = true
    content.layer?.backgroundColor = contentBg.cgColor
    content.layer?.borderWidth = bootAsset != nil ? 0.0 : 0.5
    content.layer?.borderColor = (isDark ? NSColor(white: 1.0, alpha: 0.10) : NSColor(white: 0.0, alpha: 0.08)).cgColor
    win.contentView = content

    let wkCfg = WKWebViewConfiguration()
    wkCfg.preferences.setValue(true, forKey: "allowFileAccessFromFileURLs")
    wkCfg.mediaTypesRequiringUserActionForPlayback = []
    wkCfg.userContentController.add(self, name: "agySplash")

    let wv = WKWebView(frame: content.bounds, configuration: wkCfg)
    wv.autoresizingMask = [.width, .height]
    wv.setValue(false, forKey: "drawsBackground")
    wv.navigationDelegate = self
    content.addSubview(wv)

    self.window?.orderOut(nil)
    self.window = win
    self.webView = wv

    let html = buildSplashHtml(bootAsset: bootAsset, bootCfg: bootCfg)
    let tmpHtml = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent("agy-splash-\(launchToken).html")
    currentHtmlURL = tmpHtml
    try? html.write(to: tmpHtml, atomically: true, encoding: .utf8)
    wv.loadFileURL(tmpHtml, allowingReadAccessTo: URL(fileURLWithPath: "/"))

    win.alphaValue = 0.0
    if let realWinId = latestRealWindowNumber, win.level == .normal {
      win.order(.above, relativeTo: realWinId)
    } else {
      win.orderFrontRegardless()
    }
    installGlobalMouseMonitor()
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) { [weak win] in
      if let win = win, win.alphaValue < 1.0 {
        win.alphaValue = 1.0
      }
    }
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    guard let win = self.window, !isDismissing else { return }
    if win.alphaValue < 1.0 {
      win.alphaValue = 1.0
    }
  }

  private func appIconDataUrl() -> String {
    guard let iconURL = Bundle.main.url(forResource: "icon", withExtension: "icns")
      ?? Bundle.main.urls(forResourcesWithExtension: "icns", subdirectory: nil)?.first,
      let img = NSImage(contentsOf: iconURL) else {
      return ""
    }
    let targetSize = NSSize(width: 128, height: 128)
    let resized = NSImage(size: targetSize)
    resized.lockFocus()
    img.draw(in: NSRect(origin: .zero, size: targetSize), from: .zero, operation: .copy, fraction: 1.0)
    resized.unlockFocus()
    guard let tiff = resized.tiffRepresentation,
          let rep = NSBitmapImageRep(data: tiff),
          let png = rep.representation(using: .png, properties: [:]) else {
      return ""
    }
    return "data:image/png;base64,\(png.base64EncodedString())"
  }

  private func jsonString(_ value: Any) -> String {
    guard let data = try? JSONSerialization.data(withJSONObject: [value], options: [.withoutEscapingSlashes]),
          let str = String(data: data, encoding: .utf8),
          str.count >= 2 else {
      return "\"\""
    }
    return String(str.dropFirst().dropLast())
  }

  private func buildSplashHtml(bootAsset: BootAsset?, bootCfg: [String: Any]) -> String {
    let fit = (bootCfg["fit"] as? String) ?? "cover"
    let fitPos = (bootCfg["fitPosition"] as? String) ?? "center"
    let brightness = (bootCfg["brightness"] as? NSNumber)?.doubleValue ?? 1.0
    let contrast = (bootCfg["contrast"] as? NSNumber)?.doubleValue ?? 1.0

    guard let asset = bootAsset else {
      return buildOfficialLoadingHtml()
    }

    var stageContent = ""
    var extraScript = ""

    switch asset {
    case .video(let url):
      stageContent = "<video id=\"boot-vid\" src=\(jsonString(url.absoluteString)) preload=\"auto\" autoplay loop muted playsinline></video>"
    case .image(let url):
      stageContent = "<img id=\"boot-img\" src=\(jsonString(url.absoluteString)) alt=\"\">"
    case .web(let url, _):
      stageContent = "<iframe id=\"boot-frame\" src=\(jsonString(url.absoluteString)) frameborder=\"0\"></iframe>"
    case .code(let url):
      extraScript = "<script src=\(jsonString(url.absoluteString))></script>"
    }

    let isCodeMode: Bool
    if case .code = asset { isCodeMode = true } else { isCodeMode = false }

    return """
    <!doctype html>
    <html>
    <head>
    <meta charset="utf-8">
    <style>
      * { margin: 0; padding: 0; box-sizing: border-box; outline: none; user-select: none; -webkit-user-select: none; }
      html, body { width: 100vw; height: 100vh; overflow: hidden; background: #000; font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif; }
      #boot-stage {
        position: fixed; inset: 0; width: 100vw; height: 100vh;
        background: #000; display: flex; align-items: center; justify-content: center;
      }
      #boot-vid, #boot-img, #boot-frame {
        width: 100%; height: 100%; border: 0;
        object-fit: \(fit); object-position: \(fitPos);
        filter: brightness(\(brightness)) contrast(\(contrast));
        pointer-events: none;
      }
      #boot-vid {
        opacity: 0;
        transition: opacity 140ms ease-out;
      }
      .status-pill {
        position: fixed; bottom: 26px; right: 28px; z-index: 99999;
        padding: 8px 18px; border-radius: 9999px;
        background: rgba(15, 23, 42, 0.82);
        -webkit-backdrop-filter: blur(14px);
        border: 1px solid rgba(255, 255, 255, 0.16);
        color: rgba(255, 255, 255, 0.9);
        font-size: 13px; display: flex; align-items: center; gap: 10px;
        box-shadow: 0 8px 32px rgba(0, 0, 0, 0.45);
        cursor: pointer; transition: all 240ms cubic-bezier(0.16, 1, 0.3, 1);
      }
      .spinner {
        width: 14px; height: 14px; border-radius: 50%;
        border: 2px solid rgba(56, 189, 248, 0.25); border-top-color: #38bdf8;
        animation: spin 0.8s linear infinite;
      }
      .status-ready {
        border-color: rgba(52, 211, 153, 0.55);
        background: rgba(15, 23, 42, 0.92);
      }
      .status-ready:hover {
        border-color: rgba(52, 211, 153, 0.9);
        transform: translateY(-1px);
        box-shadow: 0 10px 34px rgba(16, 185, 129, 0.3);
      }
      .ready-dot {
        width: 8px; height: 8px; border-radius: 50%;
        background: #34d399; box-shadow: 0 0 10px #34d399;
      }
      .pill-shake { animation: shake 0.36s ease-in-out; }
      @keyframes spin { to { transform: rotate(360deg); } }
      @keyframes shake {
        0%, 100% { transform: translateX(0); }
        25%, 75% { transform: translateX(-4px); }
        50% { transform: translateX(4px); }
      }
    </style>
    </head>
    <body>
      <div id="boot-stage">\(stageContent)</div>
      <div id="boot-status" class="status-pill">
        <div class="spinner"></div>
        <span id="boot-status-text">后台准备中…</span>
      </div>
      \(extraScript)
      <script>
        (function() {
          const pill = document.getElementById('boot-status');
          const stage = document.getElementById('boot-stage');
          const delaySec = \(autoEnterDelay);
          let ready = false;
          let dismissed = false;
          let timer = null;

          function reportPillRect() {
            try {
              const r = pill.getBoundingClientRect();
              window.webkit?.messageHandlers?.agySplash?.postMessage({
                type: 'pillRect',
                left: r.left,
                top: r.top,
                width: r.width,
                height: r.height
              });
            } catch (_) {}
          }

          function dismiss() {
            if (dismissed) return;
            dismissed = true;
            if (timer) { clearInterval(timer); timer = null; }
            window.webkit?.messageHandlers?.agySplash?.postMessage('dismiss');
          }

          if (\(isCodeMode ? "true" : "false") && typeof window.__customBootAnimation === 'function') {
            try { window.__customBootAnimation(stage, () => { if (ready) dismiss(); }); } catch (_) {}
          }

          window.__agyNativeSplashReady = function() {
            if (ready || dismissed) return;
            ready = true;
            pill.classList.add('status-ready');
            if (delaySec <= 0) {
              pill.innerHTML = '<div class="ready-dot"></div><span>后台已就绪 · 点击进入</span>';
              reportPillRect();
            } else {
              let left = delaySec;
              const render = () => {
                pill.innerHTML = '<div class="ready-dot"></div><span>后台已就绪 · 点击进入 (' + left + 's)</span>';
                reportPillRect();
              };
              render();
              timer = setInterval(() => {
                left -= 1;
                if (left <= 0) { dismiss(); } else { render(); }
              }, 1000);
            }
          };

          window.addEventListener('resize', reportPillRect);
          if (typeof ResizeObserver === 'function') {
            try { new ResizeObserver(reportPillRect).observe(pill); } catch (_) {}
          }
          requestAnimationFrame(reportPillRect);

          const vid = document.getElementById('boot-vid');
          if (vid) {
            const revealVid = () => { vid.style.opacity = '1'; };
            if (vid.readyState >= 2) {
              revealVid();
            } else {
              vid.addEventListener('loadeddata', revealVid, { once: true });
              vid.addEventListener('canplay', revealVid, { once: true });
              vid.addEventListener('playing', revealVid, { once: true });
              setTimeout(revealVid, 260);
            }
          }

          window.__agySplashShakePill = function() {
            if (ready || dismissed) return;
            pill.classList.remove('pill-shake');
            void pill.offsetWidth;
            pill.classList.add('pill-shake');
          };

          function tryEnter() {
            if (ready) {
              dismiss();
            } else {
              window.__agySplashShakePill();
            }
          }

          pill.addEventListener('click', (e) => { e.stopPropagation(); tryEnter(); });
          document.addEventListener('click', () => { if (ready) dismiss(); });
          document.addEventListener('keydown', (e) => {
            if (!ready) return;
            if (e.key === 'Enter' || e.key === ' ' || e.key === 'Escape') dismiss();
          });
        })();
      </script>
    </body>
    </html>
    """
  }

  private func buildOfficialLoadingHtml() -> String {
    let isDark = NSApp.effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) != .aqua
    let bg = isDark ? "#131313" : "#FAFAFA"
    let fg = isDark ? "#FAFAFA" : "#383A42"

    return """
    <!doctype html>
    <html>
    <head>
    <meta charset="utf-8">
    <style>
      body {
        margin: 0;
        padding: 0;
        background: \(bg);
        color: \(fg);
        font-family: system-ui, -apple-system, sans-serif;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        height: 100vh;
        overflow: hidden;
        -webkit-app-region: drag;
        -webkit-user-select: none;
        user-select: none;
      }
      .logo {
        width: 64px;
        height: 64px;
        color: \(fg);
        animation: logo-pulse 2.2s infinite ease-in-out;
      }
      @keyframes logo-pulse {
        0%, 100% { opacity: 0.25; }
        50% { opacity: 0.5; }
      }
    </style>
    </head>
    <body>
      <svg
        class="logo"
        viewBox="0 0 180 180"
        fill="none"
        xmlns="http://www.w3.org/2000/svg">
        <path
          d="M144.248 149.062C151.748 154.688 162.998 150.938 152.685 140.625C121.748 110.625 128.31 28.125 89.8727 28.125C51.4352 28.125 57.9977 110.625 27.0602 140.625C15.8102 151.875 27.9977 154.688 35.4977 149.062C64.5602 129.375 62.6852 94.6875 89.8727 94.6875C117.06 94.6875 115.185 129.375 144.248 149.062Z"
          fill="currentColor"
        />
      </svg>
      <script>
        window.__agyNativeSplashReady = function() {
          window.webkit?.messageHandlers?.agySplash?.postMessage('dismiss');
        };
      </script>
    </body>
    </html>
    """
  }

  private func writeSplashState(ready: Bool, dismissed: Bool = false) {
    let dir = (splashStatePath as NSString).deletingLastPathComponent
    try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
    let payload: [String: Any] = [
      "launchToken": launchToken,
      "launcherPid": ProcessInfo.processInfo.processIdentifier,
      "startedAt": Int(startedAt.timeIntervalSince1970 * 1000),
      "bootHandledByLauncher": isPluginEnabled,
      "bootAnimationActive": isBootAnimationMode,
      "ready": ready,
      "dismissed": dismissed
    ]
    if let data = try? JSONSerialization.data(withJSONObject: payload, options: [.prettyPrinted]) {
      try? data.write(to: URL(fileURLWithPath: splashStatePath), options: .atomic)
    }
  }

  private func activeSkinEnginePort() -> Int {
    if let data = try? Data(contentsOf: URL(fileURLWithPath: skinEnginePortPath)),
       let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
       let port = (json["port"] as? NSNumber)?.intValue,
       port > 0 && port <= 65535 {
      return port
    }
    return 59288
  }

  private func postToSkinEngine(path: String, payload: [String: Any]) {
    let port = activeSkinEnginePort()
    guard let url = URL(string: "http://127.0.0.1:\(port)\(path)"),
          let body = try? JSONSerialization.data(withJSONObject: payload) else {
      return
    }
    var req = URLRequest(url: url, timeoutInterval: 0.35)
    req.httpMethod = "POST"
    req.setValue("application/json", forHTTPHeaderField: "Content-Type")
    req.httpBody = body
    URLSession.shared.dataTask(with: req) { _, _, _ in }.resume()
  }

  private func handleSplashKeyEquivalent(_ event: NSEvent) -> Bool {
    let mods = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
    guard mods == [.command],
          let key = event.charactersIgnoringModifiers?.lowercased() else {
      return false
    }
    let realApp = launchedApp ?? runningRealAntigravity()
    if key == "h" {
      isRealAppHidden = true
      window?.orderOut(nil)
      if let realApp = realApp {
        realApp.hide()
      } else {
        hideRealAppOnAppear = true
      }
      return true
    }
    if key == "m" {
      isMinimizedByUser = true
      window?.orderOut(nil)
      if realApp != nil {
        postToSkinEngine(path: "/api/launcher/window-action", payload: ["launchToken": launchToken, "action": "minimize"])
      } else {
        minimizeRealAppOnReady = true
      }
      return true
    }
    if key == "w" {
      isMinimizedByUser = true
      window?.orderOut(nil)
      return true
    }
    if key == "q" {
      realApp?.terminate()
      dismissSplashAndRevealApp(activateTarget: false)
      return true
    }
    return false
  }

  private func bringRealAppToFrontBeneathSplash() {
    guard !isDismissing, let win = window else { return }
    guard let realApp = launchedApp ?? runningRealAntigravity(), !realApp.isTerminated else {
      return
    }
    setWindowLevelSafely(win, to: splashActiveLevel)
    win.orderFrontRegardless()
    if NSWorkspace.shared.frontmostApplication?.bundleIdentifier == realBundleId {
      updateMousePassthrough(win: win, isOtherAppFront: false)
      return
    }
    isActivatingRealAppUntil = Date().addingTimeInterval(0.35)
    activateRunningApp(realApp)
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.28) { [weak self] in
      guard let self = self, !self.isDismissing else { return }
      self.syncWindowToRealAntigravity()
    }
  }

  private func observeWorkspaceEvents() {
    let nc = NSWorkspace.shared.notificationCenter

    nc.addObserver(
      forName: NSWorkspace.didHideApplicationNotification,
      object: nil,
      queue: .main
    ) { [weak self] note in
      guard let self = self, !self.isDismissing,
            let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication,
            app.bundleIdentifier == self.realBundleId else { return }
      self.isRealAppHidden = true
      self.window?.orderOut(nil)
    }

    nc.addObserver(
      forName: NSWorkspace.didUnhideApplicationNotification,
      object: nil,
      queue: .main
    ) { [weak self] note in
      guard let self = self, !self.isDismissing,
            let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication,
            app.bundleIdentifier == self.realBundleId else { return }
      self.isRealAppHidden = false
      self.isMinimizedByUser = false
      self.syncWindowToRealAntigravity()
    }

    nc.addObserver(
      forName: NSWorkspace.didActivateApplicationNotification,
      object: nil,
      queue: .main
    ) { [weak self] note in
      guard let self = self, !self.isDismissing, let win = self.window else { return }
      guard let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication else { return }
      if app.bundleIdentifier == self.realBundleId {
        self.hasRelaunchedAppActivated = true
        self.isActivatingRealAppUntil = Date.distantPast
        self.lastTuckedFrontPid = -1
        self.isRealAppHidden = app.isHidden
        self.isMinimizedByUser = false
        self.setWindowLevelSafely(win, to: self.splashActiveLevel)
        if !self.isRealAppHidden {
          self.syncWindowToRealAntigravity()
        }
      } else if app.bundleIdentifier == Bundle.main.bundleIdentifier {
        if !self.isPointerDownOnSplash && Date() >= self.isActivatingRealAppUntil {
          self.bringRealAppToFrontBeneathSplash()
        }
      } else {
        if self.isInRelaunchHandoff {
          return
        }
        self.isActivatingRealAppUntil = Date.distantPast
        self.isPointerDownOnSplash = false
        self.isPassthroughPointerDown = false
        win.ignoresMouseEvents = false
        if !self.hasSeenRealWindow {
          self.setWindowLevelSafely(win, to: .normal)
          win.orderOut(nil)
        } else if let realWinId = self.latestRealWindowNumber {
          self.lastTuckedFrontPid = app.processIdentifier
          self.lastTuckToRealAt = Date()
          self.setWindowLevelSafely(win, to: .normal, relativeTo: realWinId)
          win.order(.above, relativeTo: realWinId)
        } else {
          self.setWindowLevelSafely(win, to: .normal)
        }
      }
    }

    if isAgentMode {
      nc.addObserver(
        forName: NSWorkspace.willLaunchApplicationNotification,
        object: nil,
        queue: .main
      ) { [weak self] note in
        guard let self = self,
              let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication else { return }
        self.handleAgentWillLaunch(app)
      }

      nc.addObserver(
        forName: NSWorkspace.didTerminateApplicationNotification,
        object: nil,
        queue: .main
      ) { [weak self] note in
        guard let self = self,
              let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication else { return }
        self.handleAgentDidTerminate(app)
      }
    }
  }

  private func handleAgentWillLaunch(_ app: NSRunningApplication) {
    guard app.bundleIdentifier == realBundleId else { return }
    let pid = app.processIdentifier
    if launchedApp?.processIdentifier == pid { return }

    let args = readProcessArgs(pid: pid)
    if args.contains(where: { $0.hasPrefix("--type=") }) { return }

    if isInjectedHostApp(appURL: app.bundleURL) { return }

    // Ignore secondary spawns if another main Antigravity process is already running cleanly
    if runningRealAntigravity(excludingPid: pid) != nil { return }

    let hasCdp = args.contains(where: { $0.contains("--remote-debugging-port") })
    let ownRelaunchWindow = isRelaunching && Date().timeIntervalSince(relaunchStartedAt) < 8.0

    if ownRelaunchWindow && (hasCdp || args.isEmpty) {
      launchedApp = app
      if pollTimer == nil || syncTimer == nil {
        startReadinessPolling()
      }
      syncWindowToRealAntigravity()
      return
    }

    if !hasCdp {
      if isRelaunching && Date().timeIntervalSince(relaunchStartedAt) < 1.5 {
        return
      }
      guard let realURL = app.bundleURL ?? findRealAppURL() else { return }

      let forwardedArgs = args.dropFirst().filter { !$0.hasPrefix("-psn_") }
      isRelaunching = true
      relaunchStartedAt = Date()
      hasRelaunchedAppActivated = false
      launchedApp = nil

      prepareAndShowSplashFromConfig()

      DispatchQueue.global(qos: .userInitiated).async { [weak self] in
        kill(pid, SIGKILL)
        let waitDeadline = Date().addingTimeInterval(0.45)
        while Date() < waitDeadline {
          if kill(pid, 0) != 0 { break }
          usleep(5000)
        }
        usleep(40000)

        DispatchQueue.main.async { [weak self] in
          guard let self = self else { return }
          let openCfg = NSWorkspace.OpenConfiguration()
          openCfg.activates = true
          openCfg.arguments = ["--remote-debugging-port=0"] + forwardedArgs
          NSWorkspace.shared.openApplication(at: realURL, configuration: openCfg) { [weak self] launched, err in
            DispatchQueue.main.async {
              guard let self = self else { return }
              if let launched = launched {
                self.launchedApp = launched
              } else if err != nil {
                self.dismissSplashAndRevealApp(activateTarget: false)
              }
            }
          }
          self.startReadinessPolling()
        }
      }
      return
    }

    // Direct launch with --remote-debugging-port=0 (e.g. CLI wrapper or external open)
    if window == nil || isDismissing {
      prepareAndShowSplashFromConfig()
      launchedApp = app
      startReadinessPolling()
    }
  }

  private func handleAgentDidTerminate(_ app: NSRunningApplication) {
    guard app.bundleIdentifier == realBundleId else { return }
    let pid = app.processIdentifier
    if isRelaunching && launchedApp?.processIdentifier != pid && Date().timeIntervalSince(relaunchStartedAt) < 3.0 {
      return
    }
    if runningRealAntigravity(excludingPid: pid) == nil && (window != nil || pollTimer != nil) {
      dismissSplashAndRevealApp(activateTarget: false)
    }
  }

  private func launchRealAppInBackground(realURL: URL) {
    let config = NSWorkspace.OpenConfiguration()
    config.activates = false
    var args = ["--remote-debugging-port=0"]
    args.append(contentsOf: pendingFiles)
    args.append(contentsOf: pendingURLs.map { $0.absoluteString })
    config.arguments = args
    pendingFiles.removeAll()
    pendingURLs.removeAll()

    NSWorkspace.shared.openApplication(at: realURL, configuration: config) { [weak self] app, _ in
      DispatchQueue.main.async {
        self?.launchedApp = app
      }
    }
  }

  private func startReadinessPolling() {
    pollTimer?.invalidate()
    syncTimer?.invalidate()
    fallbackTimer?.invalidate()

    let maxWait: TimeInterval = isPluginEnabled ? 12.0 : 3.5
    fallbackTimer = Timer.scheduledTimer(withTimeInterval: maxWait, repeats: false) { [weak self] _ in
      self?.markReady()
    }

    pollTimer = Timer.scheduledTimer(withTimeInterval: 0.08, repeats: true) { [weak self] _ in
      self?.checkReadiness()
    }

    let st = Timer(timeInterval: 0.008, repeats: true) { [weak self] _ in
      self?.syncWindowToRealAntigravity()
    }
    RunLoop.main.add(st, forMode: .common)
    syncTimer = st
  }

  private func syncWindowToRealAntigravity() {
    guard !isDismissing, let win = window, let primary = NSScreen.screens.first else { return }

    // Fallback pressedMouseButtons edge detector so pass-through clicks are captured even if global monitor misses one
    let leftPressedNow = (NSEvent.pressedMouseButtons & 1) != 0
    if leftPressedNow != lastPressedLeftButton {
      lastPressedLeftButton = leftPressedNow
      let pt = NSEvent.mouseLocation
      if leftPressedNow {
        handlePassthroughMouseDown(at: pt)
      } else {
        handlePassthroughMouseUp(at: pt)
      }
    }

    let apps = NSRunningApplication.runningApplications(withBundleIdentifier: realBundleId)
    var pids = Set(apps.filter { !$0.isTerminated }.map { $0.processIdentifier })
    if let app = launchedApp, !app.isTerminated {
      pids.insert(app.processIdentifier)
    }
    guard !pids.isEmpty else { return }

    let primaryRealApp = (launchedApp != nil && !(launchedApp?.isTerminated ?? true))
      ? launchedApp
      : apps.first(where: { !$0.isTerminated })

    if isRealAppHidden || isMinimizedByUser || (primaryRealApp?.isHidden == true) {
      win.ignoresMouseEvents = false
      if win.isVisible {
        win.orderOut(nil)
      }
      return
    }

    guard let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else {
      return
    }

    var bestRect: NSRect?
    var bestArea: CGFloat = 0
    var bestWinId: Int?
    var realIdx: Int?
    var ourSplashIdx: Int?
    let myPid = ProcessInfo.processInfo.processIdentifier
    let primaryMaxY = primary.frame.origin.y + primary.frame.height

    for (idx, w) in list.enumerated() {
      guard let ownerPid = w[kCGWindowOwnerPID as String] as? pid_t else { continue }
      let winNum = w[kCGWindowNumber as String] as? Int
      if ownerPid == myPid && winNum == win.windowNumber {
        ourSplashIdx = idx
        continue
      }
      guard pids.contains(ownerPid) else { continue }
      let layer = (w[kCGWindowLayer as String] as? Int) ?? -1
      guard layer == 0 else { continue }
      guard let boundsDict = w[kCGWindowBounds as String] as? [String: Any],
            let bx = (boundsDict["X"] as? NSNumber)?.doubleValue,
            let by = (boundsDict["Y"] as? NSNumber)?.doubleValue,
            let bw = (boundsDict["Width"] as? NSNumber)?.doubleValue,
            let bh = (boundsDict["Height"] as? NSNumber)?.doubleValue,
            bw >= 200, bh >= 200 else { continue }

      let appKitY = primaryMaxY - CGFloat(by) - CGFloat(bh)
      let rect = NSRect(x: CGFloat(bx), y: appKitY, width: CGFloat(bw), height: CGFloat(bh))
      let area = rect.width * rect.height
      if area > bestArea {
        bestArea = area
        bestRect = rect
        bestWinId = winNum
        realIdx = idx
      }
    }

    guard let targetRaw = bestRect, let realWinId = bestWinId else {
      latestRealWindowNumber = nil
      win.ignoresMouseEvents = false
      let inRelaunchHandoff = isInRelaunchHandoff
      let frontId = NSWorkspace.shared.frontmostApplication?.bundleIdentifier
      let isOtherAppFront = (frontId != nil && frontId != realBundleId && frontId != Bundle.main.bundleIdentifier)

      if hasSeenRealWindow {
        // Avoid blinking out during brief Electron window swaps in the first 4s before ready
        let allowHideForMissing = isReadySignaled || Date().timeIntervalSince(startedAt) >= 4.0 || (isOtherAppFront && !inRelaunchHandoff)
        if allowHideForMissing {
          if missingRealWindowSince == nil {
            missingRealWindowSince = Date()
          }
          if let since = missingRealWindowSince, Date().timeIntervalSince(since) >= 0.25 {
            if win.isVisible {
              win.orderOut(nil)
            }
          }
        }
      } else {
        if !inRelaunchHandoff && isOtherAppFront {
          if win.isVisible {
            win.orderOut(nil)
          }
        } else {
          setWindowLevelSafely(win, to: splashActiveLevel)
          if !win.isVisible {
            win.orderFrontRegardless()
          }
        }
      }
      return
    }

    hasSeenRealWindow = true
    missingRealWindowSince = nil
    latestRealWindowNumber = realWinId

    if hideRealAppOnAppear {
      hideRealAppOnAppear = false
      isRealAppHidden = true
      win.ignoresMouseEvents = false
      win.orderOut(nil)
      primaryRealApp?.hide()
      return
    }

    let isUserInteracting = isPointerDownOnSplash || Date() < isActivatingRealAppUntil
    let frontApp = NSWorkspace.shared.frontmostApplication
    let frontId = frontApp?.bundleIdentifier
    let frontPid = frontApp?.processIdentifier ?? -1
    let isOtherAppFront = (frontId != nil && frontId != realBundleId && frontId != Bundle.main.bundleIdentifier)

    // Keep SplashWindow strictly above Antigravity (splashActiveLevel = normal + 1) whenever Antigravity is frontmost;
    // drop to .normal (immediately ordered above realWinId) only when an unrelated app is frontmost.
    let desiredLevel: NSWindow.Level = (isUserInteracting || !isOtherAppFront || isInRelaunchHandoff) ? splashActiveLevel : .normal
    let levelChanged = (win.level != desiredLevel)
    if levelChanged {
      setWindowLevelSafely(win, to: desiredLevel, relativeTo: realWinId)
    }

    let needsOrderFix: Bool
    if !win.isVisible {
      needsOrderFix = true
    } else if levelChanged {
      needsOrderFix = true
    } else if let sIdx = ourSplashIdx, let rIdx = realIdx {
      if sIdx > rIdx {
        needsOrderFix = true
      } else if !isUserInteracting && isOtherAppFront && sIdx + 1 < rIdx {
        var overlappedByFrontApp = false
        let splashFrame = win.frame
        for i in (sIdx + 1)..<rIdx {
          let entry = list[i]
          let ownerPid = (entry[kCGWindowOwnerPID as String] as? pid_t) ?? -1
          let layer = (entry[kCGWindowLayer as String] as? Int) ?? -1
          if layer == 0 && ownerPid == frontPid {
            if let b = entry[kCGWindowBounds as String] as? [String: Any],
               let bx = (b["X"] as? NSNumber)?.doubleValue,
               let by = (b["Y"] as? NSNumber)?.doubleValue,
               let bw = (b["Width"] as? NSNumber)?.doubleValue,
               let bh = (b["Height"] as? NSNumber)?.doubleValue {
              let appKitY = primaryMaxY - CGFloat(by) - CGFloat(bh)
              let otherRect = NSRect(x: CGFloat(bx), y: appKitY, width: CGFloat(bw), height: CGFloat(bh))
              if otherRect.intersects(splashFrame) {
                overlappedByFrontApp = true
                break
              }
            }
          }
        }
        if overlappedByFrontApp && (lastTuckedFrontPid != frontPid || Date().timeIntervalSince(lastTuckToRealAt) >= 0.25) {
          lastTuckedFrontPid = frontPid
          lastTuckToRealAt = Date()
          needsOrderFix = true
        } else {
          needsOrderFix = false
        }
      } else {
        needsOrderFix = false
      }
    } else {
      needsOrderFix = !isUserInteracting
    }

    if needsOrderFix {
      if desiredLevel == splashActiveLevel {
        win.orderFrontRegardless()
      } else {
        win.order(.above, relativeTo: realWinId)
      }
    }

    updateMousePassthrough(win: win, isOtherAppFront: isOtherAppFront)

    let target = expandFrameSafely(targetRaw)
    let cur = win.frame
    let sizeChanged = abs(cur.size.width - target.size.width) > 0.5 || abs(cur.size.height - target.size.height) > 0.5
    let originChanged = abs(cur.origin.x - target.origin.x) > 0.5 || abs(cur.origin.y - target.origin.y) > 0.5

    if isSeamlessSingleWindowMode {
      if isDirectDraggingSplash || Date().timeIntervalSince(directDragReleasedAt) < 0.16 {
        return
      }
      if let desiredOrigin = axDesiredAppKitOrigin {
        let diffX = abs(target.origin.x - desiredOrigin.x)
        let diffY = abs(target.origin.y - desiredOrigin.y)
        if diffX > 2.0 || diffY > 2.0 {
          // Real window just spawned or hasn't settled at user's dragged position yet -> snap real window under splash
          let desiredFrame = NSRect(origin: desiredOrigin, size: target.size)
          if sizeChanged {
            win.setFrame(desiredFrame, display: true, animate: false)
          }
          scheduleAxMoveRealWindow(appKitFrame: desiredFrame)
          return
        } else {
          axDesiredAppKitOrigin = nil
        }
      }
    }

    if isPassthroughPointerDown && !sizeChanged {
      let curMouse = NSEvent.mouseLocation
      if !dragRealMoved {
        let movedFromStart = abs(target.origin.x - passthroughDownWindowOrigin.x) >= 1.0
          || abs(target.origin.y - passthroughDownWindowOrigin.y) >= 1.0
        if movedFromStart {
          dragRealMoved = true
          dragMouseToOriginOffset = NSPoint(x: target.origin.x - curMouse.x, y: target.origin.y - curMouse.y)
          win.setFrameOrigin(target.origin)
        }
      } else {
        // While mouse is actively dragging, let predictive .leftMouseDragged lead without snapping backward;
        // reconcile only when paused (>30ms since last drag event) or if WindowServer clamped the edge (>24px drift).
        let recentlyMoved = Date().timeIntervalSince(lastDragMoveAt) < 0.030
        let driftX = abs(cur.origin.x - target.origin.x)
        let driftY = abs(cur.origin.y - target.origin.y)
        if !recentlyMoved || driftX > 24.0 || driftY > 24.0 {
          dragMouseToOriginOffset = NSPoint(x: target.origin.x - curMouse.x, y: target.origin.y - curMouse.y)
          if originChanged {
            win.setFrameOrigin(target.origin)
          }
        }
      }
      return
    }

    if sizeChanged {
      win.setFrame(target, display: true, animate: false)
    } else if originChanged {
      win.setFrameOrigin(target.origin)
    }
  }

  private func checkReadiness() {
    guard !isReadySignaled else { return }
    let elapsed = Date().timeIntervalSince(startedAt)

    if !isPluginEnabled {
      if elapsed > 1.2 && FileManager.default.fileExists(atPath: devToolsPortPath) && runningRealAntigravity() != nil {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in
          self?.markReady()
        }
      }
      return
    }

    if let data = try? Data(contentsOf: URL(fileURLWithPath: splashStatePath)),
       let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
       let token = json["launchToken"] as? String, token == launchToken,
       let ready = json["ready"] as? Bool, ready == true {
      markReady()
    }
  }

  private func markReady() {
    guard !isReadySignaled else { return }
    isReadySignaled = true
    pollTimer?.invalidate()
    pollTimer = nil
    fallbackTimer?.invalidate()
    fallbackTimer = nil
    if minimizeRealAppOnReady {
      minimizeRealAppOnReady = false
      postToSkinEngine(path: "/api/launcher/window-action", payload: ["launchToken": launchToken, "action": "minimize"])
    }
    if hideRealAppOnAppear {
      hideRealAppOnAppear = false
      isRealAppHidden = true
      (launchedApp ?? runningRealAntigravity())?.hide()
    }
    if isRealAppHidden || isMinimizedByUser || (launchedApp ?? runningRealAntigravity())?.isHidden == true {
      dismissSplashAndRevealApp(activateTarget: false)
      return
    }
    webView?.evaluateJavaScript("window.__agyNativeSplashReady && window.__agyNativeSplashReady();", completionHandler: nil)
  }

  func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
    if let body = message.body as? String, body == "dismiss" {
      dismissSplashAndRevealApp()
      return
    }
    if let dict = message.body as? [String: Any],
       let type = dict["type"] as? String, type == "pillRect",
       let left = (dict["left"] as? NSNumber)?.doubleValue,
       let top = (dict["top"] as? NSNumber)?.doubleValue,
       let width = (dict["width"] as? NSNumber)?.doubleValue,
       let height = (dict["height"] as? NSNumber)?.doubleValue,
       let content = window?.contentView {
      let viewH = content.bounds.height
      let appKitY = viewH - CGFloat(top + height)
      pillRectInWebView = NSRect(
        x: CGFloat(left) - 6.0,
        y: appKitY - 6.0,
        width: CGFloat(width) + 12.0,
        height: CGFloat(height) + 12.0
      )
    }
  }

  private func finalizeSplashTeardown() {
    teardownEarlyCdpBridge(restoreClient: false)
    uninstallGlobalMouseMonitor()
    if let wv = webView {
      wv.stopLoading()
      wv.configuration.userContentController.removeScriptMessageHandler(forName: "agySplash")
      wv.removeFromSuperview()
    }
    webView = nil
    window?.delegate = nil
    window?.orderOut(nil)
    window = nil
    if let tmp = currentHtmlURL {
      try? FileManager.default.removeItem(at: tmp)
      currentHtmlURL = nil
    }
    if isAgentMode {
      try? FileManager.default.removeItem(atPath: splashStatePath)
      isDismissing = false
      isReadySignaled = false
      isBootAnimationMode = false
      isRelaunching = false
      hasRelaunchedAppActivated = false
      hasSeenRealWindow = false
      missingRealWindowSince = nil
      isRealAppHidden = false
      isMinimizedByUser = false
      hideRealAppOnAppear = false
      minimizeRealAppOnReady = false
      isPointerDownOnSplash = false
      wasOtherAppFrontOnPointerDown = false
      isActivatingRealAppUntil = Date.distantPast
      lastTuckedFrontPid = -1
      lastTuckToRealAt = Date.distantPast
      pillRectInWebView = nil
      latestRealWindowNumber = nil
      isPassthroughPointerDown = false
      passthroughDownScreenLoc = .zero
      passthroughDownWindowOrigin = .zero
      dragRealMoved = false
      dragMouseToOriginOffset = .zero
      lastDragMoveAt = Date.distantPast
      lastPressedLeftButton = false
      isSeamlessSingleWindowMode = false
      isDirectDraggingSplash = false
      directDragReleasedAt = Date.distantPast
      axDesiredAppKitOrigin = nil
      axQueue.async { [weak self] in self?.axPendingMove = nil }
      launchedApp = nil
    } else {
      NSApp.terminate(nil)
    }
  }

  private func activateRunningApp(_ app: NSRunningApplication) {
    if #available(macOS 14.0, *) {
      app.activate(options: [.activateAllWindows])
    } else {
      app.activate(options: [.activateAllWindows, .activateIgnoringOtherApps])
    }
  }

  private func dismissSplashAndRevealApp(activateTarget: Bool = true) {
    guard !isDismissing else { return }
    isDismissing = true
    pollTimer?.invalidate()
    pollTimer = nil
    syncTimer?.invalidate()
    syncTimer = nil
    fallbackTimer?.invalidate()
    fallbackTimer = nil
    uninstallGlobalMouseMonitor()
    isPassthroughPointerDown = false
    isDirectDraggingSplash = false

    // Remove the full-window renderer drag proxy immediately (~1ms via direct early CDP + ~2ms via skin-engine)
    teardownEarlyCdpBridge(restoreClient: true)
    writeSplashState(ready: true, dismissed: true)
    postToSkinEngine(path: "/api/launcher/splash-dismissed", payload: ["launchToken": launchToken])

    let targetApp = launchedApp ?? runningRealAntigravity()
    let appHidden = isRealAppHidden || isMinimizedByUser || (targetApp?.isHidden == true)

    guard let win = window, win.isVisible && !appHidden else {
      if activateTarget && !appHidden, let target = targetApp {
        activateRunningApp(target)
      }
      finalizeSplashTeardown()
      return
    }

    // Keep fading splash strictly above the target app so activating target never causes a 1-frame flash
    setWindowLevelSafely(win, to: splashActiveLevel)
    win.ignoresMouseEvents = true
    if activateTarget, let target = targetApp {
      activateRunningApp(target)
    }

    // Give /api/launcher/splash-dismissed (~2ms loopback) a brief 35ms head start so the black drag proxy
    // is removed before alphaValue begins fading, keeping the cross-dissolve directly into the live wallpaper.
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.035) { [weak self, weak win] in
      guard let self = self, let win = win else { return }
      NSAnimationContext.runAnimationGroup({ ctx in
        ctx.duration = 0.18
        win.animator().alphaValue = 0.0
      }, completionHandler: { [weak self] in
        self?.finalizeSplashTeardown()
      })
    }
  }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.run()
