// Duck Notes for Mac: a native window around the hosted notes app.
// Signs in once (password kept in the Keychain), adds Mac menus and shortcuts,
// opens outside links in the browser, and handles Export/Import with the usual panels.
import AppKit
import WebKit
import Security

// The notes server this app opens. Asked for on first launch (Duck Notes ▸ Server Address… changes it) and kept in
// user defaults. A build can also bake one in: `zsh mac/build.sh --url https://…` (Info.plist key NotesServerURL).
enum Server {
    static let key = "NotesServerURL"
    static var url: URL? {
        get { normalized(UserDefaults.standard.string(forKey: key) ?? (Bundle.main.object(forInfoDictionaryKey: key) as? String) ?? "") }
        set { UserDefaults.standard.set(newValue?.absoluteString, forKey: key) }
    }
    /// "notes.example.com" or "https://notes.example.com/anything" -> "https://notes.example.com/"
    static func normalized(_ text: String) -> URL? {
        var t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if t.isEmpty { return nil }
        if !t.contains("://") { t = "https://" + t }
        guard var c = URLComponents(string: t), let scheme = c.scheme?.lowercased(), scheme == "https" || scheme == "http",
              let host = c.host, !host.isEmpty else { return nil }
        c.path = "/"; c.query = nil; c.fragment = nil
        return c.url
    }
}
var appURL: URL { Server.url ?? URL(string: "about:blank")! }
var appHost: String { appURL.host ?? "" }

// MARK: - Keychain

enum Keychain {
    private static var base: [String: Any] { [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "Notes app password",
        kSecAttrAccount as String: appHost,
    ] }
    static func load() -> String? {
        var q = base
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: AnyObject?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let data = out as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }
    static func save(_ password: String) {
        delete()
        var q = base
        q[kSecValueData as String] = Data(password.utf8)
        SecItemAdd(q as CFDictionary, nil)
    }
    static func delete() { SecItemDelete(base as CFDictionary) }
}

// MARK: - Window

/// Invisible strip along the top so the window can be dragged (and double-clicked to zoom).
final class DragStrip: NSView {
    override func mouseDown(with event: NSEvent) {
        if event.clickCount == 2 { window?.zoom(nil) } else { window?.performDrag(with: event) }
    }
}

let warmBackground = NSColor(name: nil) { appearance in
    appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
        ? NSColor(srgbRed: 0x26 / 255, green: 0x25 / 255, blue: 0x23 / 255, alpha: 1)
        : NSColor(srgbRed: 0xF4 / 255, green: 0xF2 / 255, blue: 0xEE / 255, alpha: 1)
}

// Makes room for the window buttons and marks the page as running in the Mac app.
let injectedCSS = """
html.macapp .bar { height: 74px; padding-top: 28px; }
html.macapp .bar { -webkit-user-select: none; }
"""

final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    var window: NSWindow!
    var webView: WKWebView!
    private var askingPassword = false

    func applicationDidFinishLaunching(_ notification: Notification) {
        buildMenu()

        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        let js = """
        document.documentElement.classList.add('macapp');
        (function(){ var s = document.createElement('style'); s.textContent = \(jsString(injectedCSS));
          (document.head || document.documentElement).appendChild(s); })();
        """
        config.userContentController.addUserScript(WKUserScript(source: js, injectionTime: .atDocumentStart, forMainFrameOnly: true))

        webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsBackForwardNavigationGestures = false
        webView.underPageBackgroundColor = warmBackground
        webView.customUserAgent = nil

        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1180, height: 780),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
                          backing: .buffered, defer: false)
        window.title = "Duck Notes"
        window.titlebarAppearsTransparent = true
        window.titleVisibility = .hidden
        window.backgroundColor = warmBackground
        window.minSize = NSSize(width: 760, height: 520)
        window.isReleasedWhenClosed = false
        window.tabbingMode = .disallowed
        if !window.setFrameUsingName("NotesMainWindow") { window.center() }
        window.setFrameAutosaveName("NotesMainWindow")

        let container = NSView()
        webView.translatesAutoresizingMaskIntoConstraints = false
        let strip = DragStrip()
        strip.translatesAutoresizingMaskIntoConstraints = false
        container.addSubview(webView)
        container.addSubview(strip)
        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: container.topAnchor),
            webView.bottomAnchor.constraint(equalTo: container.bottomAnchor),
            webView.leadingAnchor.constraint(equalTo: container.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: container.trailingAnchor),
            strip.topAnchor.constraint(equalTo: container.topAnchor),
            strip.leadingAnchor.constraint(equalTo: container.leadingAnchor, constant: 80),  // leave the window buttons alone
            strip.trailingAnchor.constraint(equalTo: container.trailingAnchor),
            strip.heightAnchor.constraint(equalToConstant: 28),
        ])
        window.contentView = container
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)

        if Server.url == nil { askForServer(first: true) } else { webView.load(appRequest()) }
    }

    /// Ask which notes server to open (first launch, or Duck Notes ▸ Server Address…).
    func askForServer(first: Bool = false, problem: String? = nil) {
        let alert = NSAlert()
        alert.messageText = problem ?? (first ? "Where are your notes?" : "Notes server address")
        alert.informativeText = problem == nil
            ? "Paste the web address of your notes server, e.g. https://your-notes.up.railway.app. You only do this once."
            : "Use the full web address of your notes server, e.g. https://your-notes.up.railway.app."
        alert.addButton(withTitle: "Open")
        alert.addButton(withTitle: first ? "Quit" : "Cancel")
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 320, height: 24))
        field.placeholderString = "https://your-notes.up.railway.app"
        field.stringValue = Server.url?.absoluteString ?? ""
        alert.accessoryView = field
        alert.window.initialFirstResponder = field
        alert.beginSheetModal(for: window) { response in
            guard response == .alertFirstButtonReturn else { if first { NSApp.terminate(nil) }; return }
            guard let url = Server.normalized(field.stringValue) else {
                DispatchQueue.main.async { self.askForServer(first: first, problem: "That isn't a web address") }
                return
            }
            Server.url = url
            self.webView.load(self.appRequest())
        }
    }
    @objc func changeServer(_ sender: Any?) { askForServer() }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag { window.makeKeyAndOrderFront(nil) }
        return true
    }

    // MARK: Sign-in

    func webView(_ webView: WKWebView, didReceive challenge: URLAuthenticationChallenge,
                 completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        let space = challenge.protectionSpace
        guard space.authenticationMethod == NSURLAuthenticationMethodHTTPBasic, space.host == appHost else {
            completionHandler(.performDefaultHandling, nil)
            return
        }
        if challenge.previousFailureCount == 0, let saved = Keychain.load() {
            completionHandler(.useCredential, URLCredential(user: "notes", password: saved, persistence: .forSession))
            return
        }
        let failed = challenge.previousFailureCount > 0
        if failed { Keychain.delete() }
        askForPassword(failed: failed) { password in
            guard let password, !password.isEmpty else {
                completionHandler(.cancelAuthenticationChallenge, nil)
                self.showMessage(title: "Not signed in", body: "Choose Duck Notes ▸ Sign In… to try again.", retry: true)
                return
            }
            Keychain.save(password)
            completionHandler(.useCredential, URLCredential(user: "notes", password: password, persistence: .forSession))
        }
    }

    private func askForPassword(failed: Bool, done: @escaping (String?) -> Void) {
        guard !askingPassword else { done(nil); return }
        askingPassword = true
        let alert = NSAlert()
        alert.messageText = failed ? "That password didn't work" : "Sign in to Duck Notes"
        alert.informativeText = failed ? "Try the app password again." : "Enter your notes app password. It's kept in your Mac's Keychain, so you only do this once."
        alert.addButton(withTitle: "Sign In")
        alert.addButton(withTitle: "Cancel")
        let field = NSSecureTextField(frame: NSRect(x: 0, y: 0, width: 260, height: 24))
        field.placeholderString = "Password"
        alert.accessoryView = field
        alert.window.initialFirstResponder = field
        alert.beginSheetModal(for: window) { response in
            self.askingPassword = false
            done(response == .alertFirstButtonReturn ? field.stringValue : nil)
        }
    }

    @objc func signIn(_ sender: Any?) { webView.load(appRequest()) }

    @objc func signOut(_ sender: Any?) {
        Keychain.delete()
        URLCredentialStorage.shared.allCredentials.forEach { space, creds in
            creds.values.forEach { URLCredentialStorage.shared.remove($0, for: space) }
        }
        webView.load(URLRequest(url: appURL.appendingPathComponent("logout")))  // ends the session; shows the sign-in page
    }

    /// Loads the site, signing in with the password saved in the Keychain (if any). The server then keeps
    /// this Mac signed in with a cookie, so the sign-in page only appears when nothing is saved.
    private func appRequest() -> URLRequest {
        var request = URLRequest(url: appURL)
        if let saved = Keychain.load() {
            request.setValue("Basic " + Data("notes:\(saved)".utf8).base64EncodedString(), forHTTPHeaderField: "Authorization")
        }
        return request
    }

    // MARK: Links, pop-ups and errors

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if action.shouldPerformDownload { decisionHandler(.download); return }
        if let url = action.request.url, action.navigationType == .linkActivated, url.host != appHost,
           ["http", "https", "mailto"].contains(url.scheme ?? "") {
            NSWorkspace.shared.open(url)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    // target="_blank" links (product cards) open in the browser.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url, ["http", "https"].contains(url.scheme ?? "") { NSWorkspace.shared.open(url) }
        return nil
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let e = error as NSError
        if e.code == NSURLErrorCancelled || e.code == NSURLErrorUserCancelledAuthentication { return }
        showMessage(title: "Can't reach your notes", body: "Check your internet connection, then try again.", retry: true)
    }

    private func showMessage(title: String, body: String, retry: Bool) {
        let html = """
        <html><head><meta name="color-scheme" content="light dark"><style>
        body{font:15px -apple-system,system-ui;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;
          background:#fbfaf8;color:#37352f} @media (prefers-color-scheme:dark){body{background:#1f1e1c;color:#ebe9e4}}
        div{text-align:center;max-width:360px} h1{font-size:20px;margin:0 0 8px} p{opacity:.7;margin:0 0 18px}
        button{font:inherit;padding:7px 16px;border-radius:8px;border:1px solid #d8d4cc;background:#fff;color:#37352f;cursor:pointer}
        </style></head><body><div><h1>\(title)</h1><p>\(body)</p>\(retry ? "<button onclick=\"location.href='\(appURL.absoluteString)'\">Try again</button>" : "")</div></body></html>
        """
        webView.loadHTMLString(html, baseURL: nil)
    }

    // MARK: alert / confirm / prompt (used for delete confirmations and adding links)

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let a = NSAlert(); a.messageText = message; a.addButton(withTitle: "OK")
        a.beginSheetModal(for: window) { _ in completionHandler() }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let a = NSAlert(); a.messageText = message
        a.addButton(withTitle: "OK"); a.addButton(withTitle: "Cancel")
        a.beginSheetModal(for: window) { completionHandler($0 == .alertFirstButtonReturn) }
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        let a = NSAlert(); a.messageText = prompt
        a.addButton(withTitle: "OK"); a.addButton(withTitle: "Cancel")
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 300, height: 24))
        field.stringValue = defaultText ?? ""
        a.accessoryView = field
        a.window.initialFirstResponder = field
        a.beginSheetModal(for: window) { completionHandler($0 == .alertFirstButtonReturn ? field.stringValue : nil) }
    }

    // MARK: Import (file picker) and Export (download)

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = false
        panel.beginSheetModal(for: window) { completionHandler($0 == .OK ? panel.urls : nil) }
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String,
                  completionHandler: @escaping (URL?) -> Void) {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = suggestedFilename
        panel.directoryURL = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first
        panel.beginSheetModal(for: window) { response in
            guard response == .OK, let url = panel.url else { completionHandler(nil); return }
            try? FileManager.default.removeItem(at: url)
            completionHandler(url)
        }
    }

    // MARK: Menu actions

    private func run(_ js: String) { webView.evaluateJavaScript(js, completionHandler: nil) }
    @objc func newNote(_ sender: Any?) { run("window.notesApp && notesApp.newPage()") }
    @objc func newSection(_ sender: Any?) { run("window.notesApp && notesApp.newSection()") }
    @objc func findNotes(_ sender: Any?) { run("window.notesApp && notesApp.search()") }
    @objc func reload(_ sender: Any?) { webView.load(appRequest()) }
    @objc func goBack(_ sender: Any?) { run("history.back()") }
    @objc func goForward(_ sender: Any?) { run("history.forward()") }
    @objc func switchPage(_ sender: Any?) { run("window.notesApp && notesApp.switchPage && notesApp.switchPage(1)") }
    // Copy natively: WebKit won't let page JavaScript write the clipboard from a menu shortcut.
    @objc func copyPageLink(_ sender: Any?) {
        webView.evaluateJavaScript("window.notesApp && notesApp.pageLink ? notesApp.pageLink() : ''") { [weak self] value, _ in
            guard let self = self else { return }
            guard let link = value as? String, !link.isEmpty else {
                self.run("window.notesApp && notesApp.copyLink && notesApp.copyLink()")
                return
            }
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(link, forType: .string)
            self.run("window.notesApp && notesApp.linkCopied && notesApp.linkCopied()")
        }
    }
    @objc func openScratchpad(_ sender: Any?) { run("window.notesApp && notesApp.scratchpad && notesApp.scratchpad()") }
    @objc func toggleSplit(_ sender: Any?) { run("window.notesApp && notesApp.split && notesApp.split()") }
    @objc func focusMenu(_ sender: Any?) { run("window.notesApp && notesApp.focus && notesApp.focus()") }
    @objc func goHome(_ sender: Any?) { run("window.notesApp && notesApp.home && notesApp.home()") }
    @objc func openCalendar(_ sender: Any?) { run("window.notesApp && notesApp.calendar && notesApp.calendar()") }
    @objc func openSettings(_ sender: Any?) { run("window.notesApp && notesApp.settings && notesApp.settings()") }
    @objc func zoomIn(_ sender: Any?) { webView.pageZoom = min(webView.pageZoom + 0.1, 2.0) }
    @objc func zoomOut(_ sender: Any?) { webView.pageZoom = max(webView.pageZoom - 0.1, 0.6) }
    @objc func actualSize(_ sender: Any?) { webView.pageZoom = 1.0 }
    @objc func showMainWindow(_ sender: Any?) { window.makeKeyAndOrderFront(nil) }

    private func buildMenu() {
        let main = NSMenu()
        func item(_ title: String, _ action: Selector?, _ key: String = "", _ mods: NSEvent.ModifierFlags = .command,
                  target: AnyObject? = nil) -> NSMenuItem {
            let i = NSMenuItem(title: title, action: action, keyEquivalent: key)
            i.keyEquivalentModifierMask = mods
            i.target = target
            return i
        }
        func menu(_ title: String, _ items: [NSMenuItem]) -> NSMenuItem {
            let m = NSMenu(title: title)
            items.forEach { m.addItem($0) }
            let top = NSMenuItem(); top.submenu = m
            return top
        }

        main.addItem(menu("Duck Notes", [
            item("About Duck Notes", #selector(NSApplication.orderFrontStandardAboutPanel(_:)), target: NSApp),
            .separator(),
            item("Settings…", #selector(openSettings(_:)), ",", target: self),
            .separator(),
            item("Server Address…", #selector(changeServer(_:)), target: self),
            item("Sign In…", #selector(signIn(_:)), target: self),
            item("Sign Out", #selector(signOut(_:)), target: self),
            .separator(),
            item("Hide Duck Notes", #selector(NSApplication.hide(_:)), "h", target: NSApp),
            item("Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option], target: NSApp),
            item("Show All", #selector(NSApplication.unhideAllApplications(_:)), target: NSApp),
            .separator(),
            item("Quit Duck Notes", #selector(NSApplication.terminate(_:)), "q", target: NSApp),
        ]))
        main.addItem(menu("File", [
            item("New Page…", #selector(newNote(_:)), "n", target: self),
            item("New Section", #selector(newSection(_:)), "n", [.command, .shift], target: self),
            .separator(),
            item("Close Window", #selector(NSWindow.performClose(_:)), "w"),
        ]))
        main.addItem(menu("Edit", [
            item("Undo", Selector(("undo:")), "z"),
            item("Redo", Selector(("redo:")), "z", [.command, .shift]),
            .separator(),
            item("Cut", #selector(NSText.cut(_:)), "x"),
            item("Copy", #selector(NSText.copy(_:)), "c"),
            item("Paste", #selector(NSText.paste(_:)), "v"),
            item("Paste as Plain Text", #selector(NSTextView.pasteAsPlainText(_:)), "v", [.command, .shift, .option]),
            item("Select All", #selector(NSText.selectAll(_:)), "a"),
            .separator(),
            item("Search Notes", #selector(findNotes(_:)), "k", target: self),
            item("Copy Link to Page", #selector(copyPageLink(_:)), "c", [.command, .shift], target: self),
        ]))
        main.addItem(menu("View", [
            item("Home", #selector(goHome(_:)), "H", [.command, .shift], target: self),
            item("Scratchpad", #selector(openScratchpad(_:)), "j", target: self),
            item("Calendar", #selector(openCalendar(_:)), "C", [.command, .shift, .option], target: self),
            item("Split View", #selector(toggleSplit(_:)), "\\", target: self),
            item("Focus…", #selector(focusMenu(_:)), "F", [.command, .shift], target: self),
            .separator(),
            item("Back", #selector(goBack(_:)), "[", target: self),
            item("Forward", #selector(goForward(_:)), "]", target: self),
            item("Switch to Recent Page", #selector(switchPage(_:)), "\t", [.control], target: self),
            .separator(),
            // ⌘R is red text in the editor, so reloading is ⇧⌘R.
            item("Reload", #selector(reload(_:)), "r", [.command, .shift], target: self),
            .separator(),
            item("Actual Size", #selector(actualSize(_:)), "0", target: self),
            item("Zoom In", #selector(zoomIn(_:)), "+", target: self),
            item("Zoom Out", #selector(zoomOut(_:)), "-", target: self),
            .separator(),
            item("Enter Full Screen", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control]),
        ]))
        let windowMenu = menu("Window", [
            item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"),
            item("Zoom", #selector(NSWindow.performZoom(_:))),
            .separator(),
            item("Duck Notes", #selector(showMainWindow(_:)), "1", target: self),
        ])
        main.addItem(windowMenu)
        NSApp.mainMenu = main
        NSApp.windowsMenu = windowMenu.submenu
    }
}

private func jsString(_ s: String) -> String {
    let data = try! JSONSerialization.data(withJSONObject: [s])
    let arr = String(data: data, encoding: .utf8)!
    return String(arr.dropFirst().dropLast())
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
