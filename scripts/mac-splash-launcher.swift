import AppKit
import CoreGraphics
import Darwin
import Foundation
import WebKit

struct LauncherConfig: Decodable {
  let realAppPath: String
  let pluginRoot: String?
}

final class SplashWindow: NSWindow {
  override var canBecomeKey: Bool { true }
  override var canBecomeMain: Bool { true }
}

final class AppDelegate: NSObject, NSApplicationDelegate, WKScriptMessageHandler, WKNavigationDelegate {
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
  private var pollTimer: Timer?
  private var syncTimer: Timer?
  private var fallbackTimer: Timer?
  private var launchToken = UUID().uuidString
  private var launchedApp: NSRunningApplication?
  private var startedAt = Date()
  private var currentHtmlURL: URL?
  private let edgePadding: CGFloat = 3.0
  private let agentBundleId = "com.antigravity-skin.agent"
  private let realBundleId = "com.google.antigravity"

  private var homeDir: String { NSHomeDirectory() }

  private var defaultPluginRoot: String {
    if let p = launcherCfg?.pluginRoot, !p.isEmpty { return p }
    return (homeDir as NSString).appendingPathComponent(".gemini/config/plugins/antigravity-skin")
  }

  private var splashStatePath: String {
    (homeDir as NSString).appendingPathComponent(".gemini/antigravity/sidecar_data/antigravity-skin/launcher-splash-state.json")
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

  private func resetSplashSessionState() {
    pollTimer?.invalidate()
    pollTimer = nil
    syncTimer?.invalidate()
    syncTimer = nil
    fallbackTimer?.invalidate()
    fallbackTimer = nil
    isReadySignaled = false
    isDismissing = false
    launchToken = UUID().uuidString
    startedAt = Date()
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

    writeSplashState(ready: false)
    showSplashWindow(bootAsset: resolvedAsset, bootCfg: bootCfg)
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
        existing.activate(options: [.activateAllWindows, .activateIgnoringOtherApps])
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
      styleMask: [.borderless, .fullSizeContentView],
      backing: .buffered,
      defer: false
    )
    win.isOpaque = false
    win.backgroundColor = .clear
    win.hasShadow = true
    win.level = .floating
    win.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
    win.isMovableByWindowBackground = false
    win.isMovable = false

    let content = NSView(frame: NSRect(origin: .zero, size: frame.size))
    content.wantsLayer = true
    content.layer?.cornerRadius = 10
    content.layer?.masksToBounds = true
    content.layer?.backgroundColor = NSColor(calibratedWhite: 0.075, alpha: 1.0).cgColor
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

    win.makeKeyAndOrderFront(nil)
    win.orderFrontRegardless()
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
      stageContent = "<video id=\"boot-vid\" src=\(jsonString(url.absoluteString)) autoplay loop muted playsinline></video>"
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
            } else {
              let left = delaySec;
              const render = () => {
                pill.innerHTML = '<div class="ready-dot"></div><span>后台已就绪 · 点击进入 (' + left + 's)</span>';
              };
              render();
              timer = setInterval(() => {
                left -= 1;
                if (left <= 0) { dismiss(); } else { render(); }
              }, 1000);
            }
          };

          function tryEnter() {
            if (ready) {
              dismiss();
            } else {
              pill.classList.remove('pill-shake');
              void pill.offsetWidth;
              pill.classList.add('pill-shake');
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

  private func writeSplashState(ready: Bool) {
    let dir = (splashStatePath as NSString).deletingLastPathComponent
    try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
    let payload: [String: Any] = [
      "launchToken": launchToken,
      "launcherPid": ProcessInfo.processInfo.processIdentifier,
      "startedAt": Int(startedAt.timeIntervalSince1970 * 1000),
      "bootHandledByLauncher": isPluginEnabled,
      "bootAnimationActive": isBootAnimationMode,
      "ready": ready
    ]
    if let data = try? JSONSerialization.data(withJSONObject: payload, options: [.prettyPrinted]) {
      try? data.write(to: URL(fileURLWithPath: splashStatePath), options: .atomic)
    }
  }

  private func observeWorkspaceEvents() {
    let nc = NSWorkspace.shared.notificationCenter

    nc.addObserver(
      forName: NSWorkspace.didActivateApplicationNotification,
      object: nil,
      queue: .main
    ) { [weak self] note in
      guard let self = self, !self.isDismissing, let win = self.window else { return }
      guard let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication else { return }
      if app.bundleIdentifier == self.realBundleId {
        win.level = .floating
        win.orderFrontRegardless()
      } else if app.bundleIdentifier != Bundle.main.bundleIdentifier {
        win.level = .normal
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

    if ownRelaunchWindow && hasCdp {
      launchedApp = app
      if pollTimer == nil || syncTimer == nil {
        startReadinessPolling()
      }
      window?.level = .floating
      window?.orderFrontRegardless()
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

    syncTimer = Timer.scheduledTimer(withTimeInterval: 0.02, repeats: true) { [weak self] _ in
      self?.syncWindowToRealAntigravity()
    }
  }

  private func syncWindowToRealAntigravity() {
    guard !isDismissing, let win = window, let primary = NSScreen.screens.first else { return }
    let apps = NSRunningApplication.runningApplications(withBundleIdentifier: realBundleId)
    var pids = Set(apps.filter { !$0.isTerminated }.map { $0.processIdentifier })
    if let app = launchedApp, !app.isTerminated {
      pids.insert(app.processIdentifier)
    }
    guard !pids.isEmpty else { return }

    guard let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else {
      return
    }

    var bestRect: NSRect?
    var bestArea: CGFloat = 0
    let primaryMaxY = primary.frame.origin.y + primary.frame.height

    for w in list {
      guard let ownerPid = w[kCGWindowOwnerPID as String] as? pid_t, pids.contains(ownerPid) else { continue }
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
      }
    }

    guard let targetRaw = bestRect else { return }
    let target = expandFrameSafely(targetRaw)
    let cur = win.frame
    if abs(cur.origin.x - target.origin.x) > 0.5 ||
       abs(cur.origin.y - target.origin.y) > 0.5 ||
       abs(cur.size.width - target.size.width) > 0.5 ||
       abs(cur.size.height - target.size.height) > 0.5 {
      win.setFrame(target, display: true, animate: false)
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
    webView?.evaluateJavaScript("window.__agyNativeSplashReady && window.__agyNativeSplashReady();", completionHandler: nil)
  }

  func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
    if let body = message.body as? String, body == "dismiss" {
      dismissSplashAndRevealApp()
    }
  }

  private func finalizeSplashTeardown() {
    if let wv = webView {
      wv.stopLoading()
      wv.configuration.userContentController.removeScriptMessageHandler(forName: "agySplash")
      wv.removeFromSuperview()
    }
    webView = nil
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
      launchedApp = nil
    } else {
      NSApp.terminate(nil)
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

    if activateTarget, let target = launchedApp ?? runningRealAntigravity() {
      target.activate(options: [.activateAllWindows, .activateIgnoringOtherApps])
    }

    guard let win = window else {
      finalizeSplashTeardown()
      return
    }

    NSAnimationContext.runAnimationGroup({ ctx in
      ctx.duration = 0.22
      win.animator().alphaValue = 0.0
    }, completionHandler: { [weak self] in
      self?.finalizeSplashTeardown()
    })
  }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.run()
