"""Keep the Windows resize frame while the WebView supplies the caption area."""
import ctypes
from ctypes import wintypes

from web.ai import ServiceError


def make_close_dialog():
    from System.Drawing import SystemFonts
    from System.Windows.Forms import (AutoScaleMode, AutoSizeMode, Button, DialogResult, FlowDirection,
                                      FlowLayoutPanel, Form, FormBorderStyle, FormStartPosition, Label, Padding)

    dialog = Form()
    dialog.Text = "关闭 Canvas Helper"
    dialog.FormBorderStyle = FormBorderStyle.FixedDialog
    dialog.StartPosition = FormStartPosition.CenterParent
    dialog.ShowInTaskbar = dialog.ShowIcon = dialog.MaximizeBox = dialog.MinimizeBox = False
    dialog.Font = SystemFonts.MessageBoxFont
    dialog.AutoScaleMode = AutoScaleMode.Font
    dialog.AutoSize = True
    dialog.AutoSizeMode = AutoSizeMode.GrowAndShrink

    content = FlowLayoutPanel()
    content.FlowDirection = FlowDirection.TopDown
    content.AutoSize = True
    content.WrapContents = False
    content.Padding = Padding(16)
    message = Label()
    message.AutoSize = True
    message.Margin = Padding(3, 3, 3, 14)
    message.Text = "最小化后，点击系统托盘图标即可回到当前页面。"
    content.Controls.Add(message)

    actions = FlowLayoutPanel()
    actions.AutoSize = True
    actions.WrapContents = False
    for name, title, result in (("tray", "最小化到系统托盘", DialogResult.No),
                                ("quit", "完全退出", DialogResult.Yes),
                                ("cancel", "取消", DialogResult.Cancel)):
        choice = Button()
        choice.Name = name
        choice.Text = title
        choice.AutoSize = True
        choice.Padding = Padding(6, 3, 6, 3)
        choice.DialogResult = result
        actions.Controls.Add(choice)
        if result == DialogResult.Cancel:
            dialog.CancelButton = choice
    content.Controls.Add(actions)
    dialog.Controls.Add(content)
    dialog.ActiveControl = dialog.CancelButton
    return dialog


class WindowFrame:
    def __init__(self, window, preferences, *, smoke=False):
        self.window = window
        self.preferences = preferences
        self.quitting = smoke
        self.hidden_forms = []
        self.native_drag = False
        window.events.before_show += self.prepare

    def prepare(self):
        # before_show runs on the WinForms UI thread, before the first navigation.
        form = self.window.native
        def resize_border(*_):
            if form.IsDisposed or not form.IsHandleCreated:
                return
            hwnd = wintypes.HWND(form.Handle.ToInt64())
            user32 = ctypes.windll.user32
            style = user32.GetWindowLongW(hwnd, -16)  # GWL_STYLE
            # A frameless WinForms Form can recreate its styles when shown/restored.
            # WS_THICKFRAME | WS_SYSMENU | WS_MAXIMIZEBOX | WS_MINIMIZEBOX
            flags = 0x000F0000
            if style & flags != flags:
                user32.SetWindowLongW(hwnd, -16, style | flags)
                user32.SetWindowPos(hwnd, None, 0, 0, 0, 0, 0x0037)

        form.HandleCreated += resize_border
        form.StyleChanged += resize_border
        form.VisibleChanged += resize_border
        form.Shown += resize_border
        resize_border()

        from System.Windows.Forms import (Application, CloseReason, ContextMenuStrip, DialogResult, MouseButtons,
                                          NotifyIcon, ToolStripItemDisplayStyle)

        def menu(choices):
            result = ContextMenuStrip()
            for title, callback in choices:
                item = result.Items.Add(title)
                item.DisplayStyle = ToolStripItemDisplayStyle.Text
                item.Click += callback
            return result

        self.close_dialog = make_close_dialog()
        self.tray = NotifyIcon()
        self.tray.Icon = form.Icon
        self.tray.Text = "Canvas Helper"
        self.tray.ContextMenuStrip = menu([("打开 Canvas Helper", self.show), ("完全退出", self.quit)])

        def tray_click(_sender, event):
            if event.Button == MouseButtons.Left:
                self.show()

        def closing(_sender, event):
            if event.Cancel:
                return
            if not self.quitting and event.CloseReason == CloseReason.UserClosing:
                action = self.preferences.closing
                if action == "ask":
                    if self.close_dialog.Visible:
                        event.Cancel = True
                        self.close_dialog.Activate()
                        return
                    result = self.close_dialog.ShowDialog(form)
                    if result not in (DialogResult.Yes, DialogResult.No):
                        event.Cancel = True
                        return
                    action = "tray" if result == DialogResult.No else "quit"
                if action == "tray":
                    event.Cancel = True
                    self.background()
                    return
            if not self.preferences.remember and form.webview.CoreWebView2:
                form.webview.CoreWebView2.CookieManager.DeleteAllCookies()
            self.quitting = True

        def closed(_sender, _event):
            self.tray.Visible = False
            self.tray.ContextMenuStrip.Dispose()
            self.tray.Dispose()
            self.close_dialog.Dispose()
            # A pending campus sign-in may own another WebView2 window.
            from System import Action
            for other in list(Application.OpenForms):
                if other != form and not other.IsDisposed:
                    other.BeginInvoke(Action(other.Close))

        self.tray.MouseClick += tray_click
        form.FormClosing += closing
        form.FormClosed += closed

        def enable_drag(view, _event=None):
            if not view.CoreWebView2:
                return
            if not self.preferences.remember:
                view.CoreWebView2.CookieManager.DeleteAllCookies()
            from System import NotImplementedException
            try:
                view.CoreWebView2.Settings.IsNonClientRegionSupportEnabled = True
                self.native_drag = True
            except (AttributeError, NotImplementedException):
                pass  # Older WebView2 runtimes use pywebview's drag region.

        if form.webview.CoreWebView2:
            enable_drag(form.webview)
        else:
            form.webview.CoreWebView2InitializationCompleted += enable_drag

    def background(self, *_):
        from System.Windows.Forms import Application
        form = self.window.native
        self.tray.Visible = True
        self.hidden_forms = [item for item in Application.OpenForms if item != form and item.Visible]
        for item in self.hidden_forms:
            item.Hide()
        form.Hide()

    def show(self, *_):
        from System.Windows.Forms import FormWindowState
        form = self.window.native
        if self.close_dialog.Visible:
            self.close_dialog.Activate()
            return
        form.Show()
        if form.WindowState == FormWindowState.Minimized:
            form.WindowState = FormWindowState.Normal
        form.Activate()
        self.tray.Visible = False
        for item in self.hidden_forms:
            if not item.IsDisposed:
                item.Show()
        self.hidden_forms.clear()

    def quit(self, *_):
        self.quitting = True
        self.window.native.Close()

    def command(self, action):
        from System import Action
        from System.Windows.Forms import FormWindowState

        if action not in ("state", "show", "minimize", "toggleMaximize", "close"):
            raise ServiceError(400, "窗口操作无效。")
        form = self.window.native
        result = {}

        def apply():
            if action == "show":
                self.show()
            elif action == "minimize":
                form.WindowState = FormWindowState.Minimized
            elif action == "toggleMaximize":
                form.WindowState = (FormWindowState.Normal if form.WindowState == FormWindowState.Maximized
                                    else FormWindowState.Maximized)
            elif action == "close":
                form.BeginInvoke(Action(form.Close))
            result.update(maximized=form.WindowState == FormWindowState.Maximized, nativeDrag=self.native_drag)

        form.Invoke(Action(apply))
        return result
