import Cocoa
import UniformTypeIdentifiers
import WebKit

typealias Obj = [String: Any]
let fm = FileManager.default
let resources = Bundle.main.resourceURL!
let webFolder = resources.appendingPathComponent("Web")
let defaultRoot = fm.homeDirectoryForCurrentUser.appendingPathComponent(
  "Documents/Codex/Context Garden")
let userKey = "ContextGardenRepository"
let app = NSApplication.shared

final class TitleDrag: NSView {
  override func mouseDown(with event: NSEvent) {
    if event.clickCount == 2 { window?.zoom(nil) } else { window?.performDrag(with: event) }
  }
  override var acceptsFirstResponder: Bool { false }
}

final class GardenApp: NSObject, NSApplicationDelegate, WKScriptMessageHandler,
  WKNavigationDelegate, NSWindowDelegate
{
  var web: WKWebView!
  var window: NSWindow!
  var status: NSStatusItem!
  var root =
    UserDefaults.standard.string(forKey: userKey).map(URL.init(fileURLWithPath:)) ?? defaultRoot
  var selected: [String: URL] = [:]
  let work = DispatchQueue(label: "garden.worker", qos: .userInitiated)
  var active = 0
  var finishing = false
  var ready = false
  var pendingAction: String?
  var newCount = 0
  var paused = false
  var autoNew = false
  var watching = 0

  func applicationDidFinishLaunching(_ notification: Notification) {
    NSApp.appearance = NSAppearance(named: .aqua)
    let conf = WKWebViewConfiguration()
    conf.websiteDataStore = .nonPersistent()
    conf.userContentController.add(self, name: "garden")
    conf.defaultWebpagePreferences.allowsContentJavaScript = true
    web = WKWebView(frame: .zero, configuration: conf)
    web.navigationDelegate = self
    web.allowsBackForwardNavigationGestures = false
    let size = NSScreen.main?.visibleFrame.size ?? NSSize(width: 1280, height: 840)
    let content = NSRect(
      x: 0, y: 0, width: min(1200, size.width - 42), height: min(810, size.height - 64))
    window = NSWindow(
      contentRect: content,
      styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
      backing: .buffered, defer: false)
    window.title = "Context Garden"
    window.titleVisibility = .hidden
    window.titlebarAppearsTransparent = true
    window.isMovableByWindowBackground = true
    window.isReleasedWhenClosed = false
    window.minSize = NSSize(width: 900, height: 635)
    window.backgroundColor = NSColor(calibratedRed: 0.988, green: 0.984, blue: 0.966, alpha: 1)
    let container = NSView(frame: content)
    window.contentView = container
    web.frame = container.bounds
    web.autoresizingMask = [.width, .height]
    container.addSubview(web)
    let drag = TitleDrag(
      frame: NSRect(
        x: 0, y: container.bounds.height - 28, width: container.bounds.width, height: 28))
    drag.autoresizingMask = [.width, .minYMargin]
    container.addSubview(drag)
    window.delegate = self
    window.center()
    if !window.setFrameUsingName("GardenWindow") { window.center() }
    window.setFrameAutosaveName("GardenWindow")
    menu()
    status = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
    status.button?.image = NSImage(
      systemSymbolName: "camera.macro", accessibilityDescription: "Context Garden")
    refreshStatus()
    web.loadFileURL(webFolder.appendingPathComponent("index.html"), allowingReadAccessTo: webFolder)
    present()
    Timer.scheduledTimer(withTimeInterval: 25, repeats: true) { [weak self] _ in
      guard let self = self, self.ready, self.active == 0, !self.paused, !self.finishing else {
        return
      }
      // Keep the scan running after the window closes, even when WebKit is suspended.
      self.submit(["op": "tick"], id: -1, op: "tick", repo: self.root)
    }.tolerance = 3
  }

  func webView(
    _ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    guard let u = action.request.url, u.isFileURL,
      u.standardizedFileURL.path
        == webFolder.appendingPathComponent("index.html").standardizedFileURL.path,
      action.targetFrame?.isMainFrame == true
    else {
      decisionHandler(.cancel)
      return
    }
    decisionHandler(.allow)
  }
  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    ready = false
    webView.reload()
  }
  func applicationDidBecomeActive(_ notification: Notification) {
    if ready && active == 0 && !finishing {
      web.evaluateJavaScript("window.reloadSettings?.()")
    }
  }
  func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool
  {
    present()
    return true
  }
  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }
  func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
    guard active > 0 else { return .terminateNow }
    finishing = true
    // Keep the main queue live for worker completions. The final callback
    // retries termination immediately after the last pending write finishes.
    return .terminateCancel
  }
  func windowWillClose(_ notification: Notification) {
    if ready { web.evaluateJavaScript("window.windowHidden?.()") }
  }
  @objc func present() {
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
    if ready { web.evaluateJavaScript("window.windowShown?.()") }
  }
  @objc func sendMenu(_ sender: NSMenuItem) {
    let action = sender.representedObject as? String ?? "home"
    present()
    if ready {
      web.evaluateJavaScript("window.navigateNative?.('\(action)')")
    } else {
      pendingAction = action
    }
  }
  func add(_ menu: NSMenu, _ title: String, _ action: String, _ key: String = "") {
    let item = menu.addItem(withTitle: title, action: #selector(sendMenu(_:)), keyEquivalent: key)
    item.target = self
    item.representedObject = action
  }
  func menu() {
    let main = NSMenu()
    func sub(_ title: String) -> NSMenu {
      let menu = NSMenu(title: title)
      let parent = NSMenuItem()
      parent.title = title
      main.addItem(parent)
      parent.submenu = menu
      return menu
    }
    let first = sub("Context Garden")
    first.addItem(
      withTitle: "关于 Context Garden",
      action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
    add(first, "设置…", "settings", ",")
    first.addItem(.separator())
    first.addItem(
      withTitle: "隐藏 Context Garden", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
    first.addItem(
      withTitle: "退出 Context Garden", action: #selector(NSApplication.terminate(_:)),
      keyEquivalent: "q")
    let file = sub("花园")
    add(file, "我的侧写", "home", "0")
    add(file, "记忆库", "library", "1")
    add(file, "复盘", "review", "2")
    add(file, "给 AI", "export", "3")
    add(file, "问记忆", "ask", "j")
    add(file, "记一笔", "new", "n")
    add(file, "搜索记忆", "find", "k")
    add(file, "检查更新内容", "sync", "r")
    add(file, "管理 Codex 跟踪…", "sources")
    file.addItem(.separator())
    file.addItem(
      withTitle: "关闭窗口", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
    let edit = sub("编辑")
    for (t, a, k) in [
      ("撤销", "undo:", "z"), ("重做", "redo:", "Z"), ("剪切", "cut:", "x"), ("复制", "copy:", "c"),
      ("粘贴", "paste:", "v"), ("全选", "selectAll:", "a"),
    ] {
      edit.addItem(withTitle: t, action: NSSelectorFromString(a), keyEquivalent: k)
    }
    let win = sub("窗口")
    win.addItem(
      withTitle: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
    win.addItem(withTitle: "缩放", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
    NSApp.mainMenu = main
  }
  func refreshStatus() {
    let m = NSMenu()
    let label = m.addItem(
      withTitle: paused ? "Context Garden · 已暂停" : "Context Garden · 已收录 \(newCount)", action: nil,
      keyEquivalent: "")
    label.isEnabled = false
    m.addItem(
      withTitle: "Codex · 跟踪 \(watching) 个对话" + (autoNew ? " · 自动加入新对话" : ""), action: nil,
      keyEquivalent: ""
    ).isEnabled = false
    m.addItem(.separator())
    add(m, "我的侧写", "home")
    add(m, "问记忆", "ask")
    add(m, "记忆库", "library")
    add(m, "给 AI", "export")
    add(m, "记一笔", "new")
    add(m, "个人复盘", "review")
    add(m, paused ? "恢复自动采集" : "暂停自动采集", "pause")
    add(m, "管理跟踪与排除…", "sources")
    m.addItem(.separator())
    m.addItem(withTitle: "退出", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
    status.menu = m
    status.button?.toolTip = label.title
  }
  func reply(_ id: Int, _ obj: Obj) {
    if let data = obj["data"] as? Obj {
      paused = data["paused"] as? Bool ?? false
      autoNew = data["autoNew"] as? Bool ?? false
      watching = (data["watch"] as? [Obj] ?? []).count
      newCount =
        (data["memories"] as? [Obj] ?? []).filter { $0["status"] as? String == "confirmed" && $0["archived"] as? Bool != true }.count
      refreshStatus()
      ready = true
    }
    guard let blob = try? JSONSerialization.data(withJSONObject: obj) else { return }
    web.evaluateJavaScript("window.gardenReply(\(id),'\(blob.base64EncodedString())')")
    if ready, let action = pendingAction {
      pendingAction = nil
      web.evaluateJavaScript("window.navigateNative?.('\(action)')")
    }
  }

  func choose(_ type: String) -> URL? {
    let panel = NSOpenPanel()
    panel.allowsMultipleSelection = false
    if type == "root" {
      panel.canChooseFiles = false
      panel.canChooseDirectories = true
      panel.canCreateDirectories = true
      panel.directoryURL = root
      panel.message = "选择空目录或已有花园。原仓库保留在原处，数据不会自动复制。"
    } else {
      let exts =
        type == "chat"
        ? ["json", "zip"] : type == "session" ? ["jsonl"] : ["md", "txt", "markdown"]
      panel.allowedContentTypes = exts.compactMap { UTType(filenameExtension: $0) }
      if type == "session" {
        panel.directoryURL = fm.homeDirectoryForCurrentUser.appendingPathComponent(
          ".codex/sessions")
        panel.showsHiddenFiles = true
      }
    }
    panel.prompt = "选择"
    return panel.runModal() == .OK ? panel.url : nil
  }
  func userContentController(
    _ userContentController: WKUserContentController, didReceive message: WKScriptMessage
  ) {
    guard message.frameInfo.isMainFrame, let msg = message.body as? Obj, let id = msg["id"] as? Int,
      var req = msg["body"] as? Obj, let op = req["op"] as? String
    else { return }
    req.removeValue(forKey: "path")
    var destination = root
    switch op {
    case "folderAccess":
      // macOS may wait for an answer to a Documents prompt for several minutes.
      // Probe only the vault marker. Never queue a writer or block quitting while
      // waiting. Opening a different folder invalidates this reply in the UI.
      let marker = root.appendingPathComponent("GARDEN.md")
      DispatchQueue.global(qos: .userInitiated).async {
        let fd = Darwin.open(marker.path, O_RDONLY | O_NOFOLLOW | O_CLOEXEC | O_NONBLOCK)
        let problem = fd < 0 ? errno : 0
        if fd >= 0 { Darwin.close(fd) }
        DispatchQueue.main.async {
          if problem == EPERM || problem == EACCES {
            self.reply(id, ["error": "请重新选择保存记忆的文件夹，或在 macOS 中允许访问。"])
          } else {
            // No marker is expected when creating a new garden. Leave all other
            // validation (including symlinks) to the regular repository code.
            self.reply(id, [:])
          }
        }
      }
      return
    case "config":
      let url = fm.homeDirectoryForCurrentUser.appendingPathComponent(
        "Library/Application Support/Context Garden/config.ini")
      let editor = URL(fileURLWithPath: "/System/Applications/TextEdit.app")
      guard fm.fileExists(atPath: url.path),
        url.resolvingSymlinksInPath().standardizedFileURL == url.standardizedFileURL
      else {
        reply(id, ["error": "配置文件不可用，请检查目录。"])
        return
      }
      NSWorkspace.shared.open(
        [url], withApplicationAt: editor, configuration: NSWorkspace.OpenConfiguration()
      ) { _, error in
        DispatchQueue.main.async {
          self.reply(id, error == nil ? ["msg": "保存配置后会自动生效"] : ["error": "请用文本编辑打开 config.ini"])
        }
      }
      return
    case "reveal":
      let target = req["which"] as? String ?? ""
      if target == "context" {
        NSWorkspace.shared.activateFileViewerSelecting([root.appendingPathComponent("CONTEXT.md")])
      } else if target == "extension" {
        NSWorkspace.shared.open(
          fm.homeDirectoryForCurrentUser.appendingPathComponent(
            "Library/Application Support/Context Garden/Chrome/Extension"))
      } else if target == "review" {
        NSWorkspace.shared.open(root.appendingPathComponent("复盘"))
      } else {
        NSWorkspace.shared.open(root)
      }
      reply(id, [:])
      return
    case "copy":
      let board = NSPasteboard.general
      board.clearContents()
      let ok = board.setString(req["text"] as? String ?? "", forType: .string)
      reply(id, ok ? ["msg": "已复制到剪贴板"] : ["error": "无法写入剪贴板"])
      return
    case "saveFile":
      let panel = NSSavePanel()
      panel.nameFieldStringValue =
        (req["format"] as? String == "json") ? "context.json" : "My-Context.md"
      guard panel.runModal() == .OK, let url = panel.url else {
        reply(id, ["cancelled": true])
        return
      }
      do {
        try (req["text"] as? String ?? "").write(to: url, atomically: true, encoding: .utf8)
        reply(id, ["msg": "已保存导出文件"])
      } catch { reply(id, ["error": "写入失败，请换一个目录。"]) }
      return
    case "pick":
      let type = req["type"] as? String ?? ""
      guard let url = choose(type) else {
        reply(id, ["cancelled": true])
        return
      }
      if type == "root" {
        destination = url
        req = ["op": "load"]
      } else if type == "session" {
        let base =
          fm.homeDirectoryForCurrentUser.appendingPathComponent(".codex/sessions").path + "/"
        guard url.path.hasPrefix(base) else {
          reply(id, ["error": "请选择 Codex sessions 内的文件。"])
          return
        }
        reply(id, ["rel": String(url.path.dropFirst(base.count))])
        return
      } else {
        let token = UUID().uuidString
        selected = [token: url]
        reply(id, ["token": token, "name": url.lastPathComponent])
        return
      }
    default: break
    }
    if let token = req["token"] as? String, let url = selected[token] { req["path"] = url.path }
    submit(req, id: id, op: op, repo: destination)
  }
  func submit(_ req: Obj, id: Int, op: String, repo: URL) {
    guard !finishing else {
      reply(id, ["error": "正在退出，未开始新操作。"])
      return
    }
    guard let input = try? JSONSerialization.data(withJSONObject: req) else {
      reply(id, ["error": "无效请求"])
      return
    }
    active += 1
    work.async {
      let task = Process()
      let out = Pipe()
      let stdin = Pipe()
      task.executableURL = URL(fileURLWithPath: "/usr/bin/python3")
      task.arguments = [
        "-IB", resources.appendingPathComponent("Sources/garden.py").path, repo.path,
      ]
      task.standardInput = stdin
      task.standardOutput = out
      task.standardError = FileHandle.nullDevice
      var result: Obj
      do {
        try task.run()
        try stdin.fileHandleForWriting.write(contentsOf: input)
        try stdin.fileHandleForWriting.close()
        let data = out.fileHandleForReading.readDataToEndOfFile()
        task.waitUntilExit()
        result = (try JSONSerialization.jsonObject(with: data) as? Obj) ?? ["error": "本机服务未返回结果。"]
      } catch { result = ["error": "无法运行本机服务，请确认系统 Python 3 与命令行工具可用。"] }
      if var state = result["data"] as? Obj {
        state["name"] = NSUserName().capitalized
        result["data"] = state
      }
      let response = result
      DispatchQueue.main.async {
        self.active -= 1
        if op == "pick", response["data"] != nil {
          self.root = repo
          UserDefaults.standard.set(repo.path, forKey: userKey)
        }
        self.reply(id, response)
        if self.finishing {
          let failedSave = op == "save" && response["error"] != nil
          if failedSave || self.active == 0 {
            self.finishing = false
            if !failedSave { NSApp.terminate(nil) }
          }
        }
      }
    }
  }
}
signal(SIGPIPE, SIG_IGN)
let delegate = GardenApp()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
