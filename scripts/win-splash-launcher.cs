using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Effects;
using System.Windows.Media.Imaging;
using System.Threading;
using System.Windows.Threading;
using Microsoft.Win32;

namespace AntigravitySkinLauncher
{
    internal static class NativeMethods
    {
        public const int GWL_EXSTYLE = -20;
        public const int WS_EX_TOPMOST = 0x00000008;
        public const int WS_EX_TOOLWINDOW = 0x00000080;
        public const int WS_EX_NOACTIVATE = 0x08000000;
        public const int WS_EX_LAYERED = 0x00080000;
        public const int LWA_ALPHA = 0x00000002;

        public static readonly IntPtr HWND_TOP = IntPtr.Zero;
        public static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
        public static readonly IntPtr HWND_NOTOPMOST = new IntPtr(-2);

        public const uint SWP_NOSIZE = 0x0001;
        public const uint SWP_NOMOVE = 0x0002;
        public const uint SWP_NOZORDER = 0x0004;
        public const uint SWP_NOACTIVATE = 0x0010;
        public const uint SWP_SHOWWINDOW = 0x0040;
        public const uint SWP_NOOWNERZORDER = 0x0200;

        public const uint GW_HWNDPREV = 3;

        public const int DWMWA_EXTENDED_FRAME_BOUNDS = 9;
        public const int DWMWA_WINDOW_CORNER_PREFERENCE = 33;
        public const int DWMWCP_DONOTROUND = 1;
        public const int DWMWCP_ROUND = 2;

        public const uint MONITOR_DEFAULTTONEAREST = 2;
        public const int MDT_EFFECTIVE_DPI = 0;

        public const int SW_HIDE = 0;
        public const int SW_SHOWNA = 8;
        public const int SW_RESTORE = 9;

        public const uint EVENT_SYSTEM_FOREGROUND = 0x0003;
        public const uint EVENT_SYSTEM_MINIMIZESTART = 0x0016;
        public const uint EVENT_SYSTEM_MINIMIZEEND = 0x0017;
        public const uint EVENT_OBJECT_SHOW = 0x8002;
        public const uint EVENT_OBJECT_HIDE = 0x8003;
        public const uint EVENT_OBJECT_LOCATIONCHANGE = 0x800B;
        public const uint WINEVENT_OUTOFCONTEXT = 0x0000;
        public const uint WINEVENT_SKIPOWNPROCESS = 0x0002;

        [StructLayout(LayoutKind.Sequential)]
        public struct RECT
        {
            public int Left;
            public int Top;
            public int Right;
            public int Bottom;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct POINT
        {
            public int X;
            public int Y;
            public POINT(int x, int y) { X = x; Y = y; }
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Auto)]
        public struct MONITORINFO
        {
            public int cbSize;
            public RECT rcMonitor;
            public RECT rcWork;
            public uint dwFlags;
        }

        public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
        public delegate void WinEventDelegate(IntPtr hWinEventHook, uint eventType, IntPtr hwnd, int idObject, int idChild, uint dwEventThread, uint dwmsEventTime);

        [DllImport("user32.dll")]
        public static extern bool GetCursorPos(out POINT lpPoint);

        [DllImport("user32.dll")]
        public static extern IntPtr SetWinEventHook(uint eventMin, uint eventMax, IntPtr hmodWinEventProc, WinEventDelegate lpfnWinEventProc, uint idProcess, uint idThread, uint dwFlags);

        [DllImport("user32.dll")]
        public static extern bool UnhookWinEvent(IntPtr hWinEventHook);

        [DllImport("user32.dll")]
        public static extern bool SetProcessDPIAware();

        [DllImport("user32.dll")]
        public static extern IntPtr SetProcessDpiAwarenessContext(IntPtr dpiContext);

        [DllImport("user32.dll")]
        public static extern int GetWindowLong(IntPtr hWnd, int nIndex);

        [DllImport("user32.dll")]
        public static extern int SetWindowLong(IntPtr hWnd, int nIndex, int dwNewLong);

        [DllImport("user32.dll")]
        public static extern bool SetLayeredWindowAttributes(IntPtr hwnd, uint crKey, byte bAlpha, uint dwFlags);

        [DllImport("user32.dll")]
        public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

        [DllImport("user32.dll")]
        public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

        [DllImport("user32.dll")]
        public static extern bool IsWindowVisible(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool IsIconic(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern IntPtr GetWindow(IntPtr hWnd, uint uCmd);

        [DllImport("user32.dll")]
        public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("user32.dll")]
        public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

        [DllImport("user32.dll")]
        public static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        public static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll")]
        public static extern IntPtr MonitorFromPoint(POINT pt, uint dwFlags);

        [DllImport("user32.dll")]
        public static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint dwFlags);

        [DllImport("user32.dll", CharSet = CharSet.Auto)]
        public static extern bool GetMonitorInfo(IntPtr hMonitor, ref MONITORINFO lpmi);

        [DllImport("shcore.dll")]
        public static extern int GetDpiForMonitor(IntPtr hmonitor, int dpiType, out uint dpiX, out uint dpiY);

        [DllImport("dwmapi.dll")]
        public static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out RECT pvAttribute, int cbAttribute);

        [DllImport("dwmapi.dll")]
        public static extern int DwmSetWindowAttribute(IntPtr hwnd, int dwAttribute, ref int pvAttribute, int cbAttribute);

        public static void EnablePerMonitorDpi()
        {
            try
            {
                // DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = -4
                if (SetProcessDpiAwarenessContext(new IntPtr(-4)) != IntPtr.Zero) return;
            }
            catch { }
            try { SetProcessDPIAware(); } catch { }
        }

        public static double GetMonitorScale(IntPtr hMon)
        {
            try
            {
                uint dpiX, dpiY;
                if (hMon != IntPtr.Zero && GetDpiForMonitor(hMon, MDT_EFFECTIVE_DPI, out dpiX, out dpiY) == 0 && dpiX >= 72)
                {
                    return dpiX / 96.0;
                }
            }
            catch { }
            return 1.0;
        }
    }

    internal sealed class LauncherApp
    {
        private readonly string[] _cliArgs;
        private readonly JavaScriptSerializer _json = new JavaScriptSerializer();
        private readonly string _homeDir;
        private readonly string _pluginRoot;
        private readonly string _splashStatePath;
        private readonly string _devToolsPortPath;
        private readonly string _windowStatePath;
        private readonly string _launchToken = Guid.NewGuid().ToString("N");
        private readonly DateTime _startedAt = DateTime.UtcNow;

        private string _realExePath;
        private Process _launchedProc;
        private Window _window;
        private IntPtr _splashHwnd = IntPtr.Zero;
        private MediaElement _mediaElement;
        private Border _pillBorder;
        private StackPanel _pillContent;
        private TextBlock _pillText;
        private Grid _spinnerGrid;
        private System.Windows.Shapes.Ellipse _readyDot;
        private TranslateTransform _pillHoverTransform;
        private TranslateTransform _pillShakeTransform;

        private bool _isPluginEnabled = true;
        private bool _isBootAnimationMode = false;
        private bool _splashMaskOnly = false;
        private int _autoEnterDelay = 3;
        private bool _isReadySignaled = false;
        private bool _isDismissing = false;
        private int _countdownLeft = 0;

        private DispatcherTimer _pollTimer;
        private DispatcherTimer _syncTimer;
        private DispatcherTimer _fallbackTimer;
        private DispatcherTimer _countdownTimer;
        private DispatcherTimer _fadeTimer;
        private DateTime _fadeStart;
        private bool _isTopMost = false;
        private bool _isSplashVisible = true;
        private bool _hasSeenRealWindow = false;
        private DateTime? _missingRealWindowSince = null;
        private bool _isPointerDown = false;
        private bool _isUserDragging = false;
        private NativeMethods.POINT _dragStartCursor;
        private NativeMethods.RECT _dragStartSplashRect;
        private NativeMethods.RECT _dragStartRealWinRect;
        private bool _hasDragStartRealWinRect = false;
        private IntPtr _dragRealHwnd = IntPtr.Zero;
        private bool _hasUserOverrideBounds = false;
        private int _userOverrideLeft = 0;
        private int _userOverrideTop = 0;
        private IntPtr _winEventHookSystem = IntPtr.Zero;
        private IntPtr _winEventHookObject = IntPtr.Zero;
        private NativeMethods.WinEventDelegate _winEventDelegate;
        private NativeMethods.RECT _lastBounds;
        private bool _hasLastBounds = false;

        private const int EdgePaddingDip = 0;

        [STAThread]
        public static int Main(string[] args)
        {
            NativeMethods.EnablePerMonitorDpi();
            var runner = new LauncherApp(args ?? new string[0]);
            return runner.Run();
        }

        public LauncherApp(string[] args)
        {
            _cliArgs = args;
            _homeDir = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
            _pluginRoot = Path.Combine(_homeDir, ".gemini", "config", "plugins", "antigravity-skin");
            _splashStatePath = Path.Combine(_homeDir, ".gemini", "antigravity", "sidecar_data", "antigravity-skin", "launcher-splash-state.json");

            string appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
            string agUserData = Path.Combine(appData, "Antigravity");
            _devToolsPortPath = Path.Combine(agUserData, "DevToolsActivePort");
            _windowStatePath = Path.Combine(agUserData, "window_state.json");
        }

        private int Run()
        {
            LoadLauncherConfig();
            _realExePath = FindRealExePath();
            if (string.IsNullOrEmpty(_realExePath) || !File.Exists(_realExePath))
            {
                MessageBox.Show(
                    "未找到 Antigravity 官方主程序，请重新运行插件安装或检查快捷方式配置。",
                    "Antigravity Skin",
                    MessageBoxButton.OK,
                    MessageBoxImage.Warning
                );
                return 1;
            }

            // CLI 查询类参数或热启动直接透传，不弹遮罩
            if (HasPassthroughOnlyCliArg() || IsRealAntigravityRunning())
            {
                LaunchRealApp(activate: true);
                return 0;
            }

            // 读取插件配置或鉴定 app.asar 是否为注入版：注入版自带主进程开屏，不需要启动器遮罩，直接透传启动
            Dictionary<string, object> pluginCfg = ReadPluginConfig();
            Dictionary<string, object> features = GetDict(pluginCfg, "features");
            if (GetBool(features, "kernelInjection", false) || IsAsarKernelInjected(_realExePath))
            {
                LaunchRealApp(activate: true);
                return 0;
            }

            bool createdNew;
            using (Mutex singleSplash = new Mutex(true, "Local\\AntigravitySkinLauncherSplash", out createdNew))
            {
                if (!createdNew)
                {
                    return 0;
                }

                bool enabled = GetBool(pluginCfg, "enabled", true);
                bool themeStyles = GetBool(features, "themeStyles", true);
                bool bootAnimation = GetBool(features, "bootAnimation", false);
                Dictionary<string, object> bootCfg = GetDict(features, "bootAnimationConfig");
                _autoEnterDelay = Math.Max(0, Math.Min(10, GetInt(bootCfg, "autoEnterDelay", 3)));
                _isPluginEnabled = enabled && themeStyles;

                Application app = new Application();
                app.ShutdownMode = ShutdownMode.OnExplicitShutdown;

                PrepareAndShowSplash(app, bootAnimation, bootCfg);
                LaunchRealApp(activate: false);
                StartReadinessAndSyncLoops();

                app.Run();
                return 0;
            }
        }

        private void LoadLauncherConfig()
        {
            try
            {
                string exeDir = Path.GetDirectoryName(Process.GetCurrentProcess().MainModule.FileName);
                string cfgFile = Path.Combine(exeDir, "launcher-config.json");
                if (!File.Exists(cfgFile)) return;
                Dictionary<string, object> obj = _json.Deserialize<Dictionary<string, object>>(File.ReadAllText(cfgFile, Encoding.UTF8));
                if (obj != null)
                {
                    string exe = GetString(obj, "realExePath");
                    if (!string.IsNullOrEmpty(exe)) _realExePath = exe;
                }
            }
            catch { }
        }

        private string FindRealExePath()
        {
            if (!string.IsNullOrEmpty(_realExePath) && File.Exists(_realExePath))
            {
                return _realExePath;
            }
            string localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            string pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
            string pfx86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);
            string[] candidates = new string[]
            {
                Path.Combine(localAppData, "Programs", "antigravity", "Antigravity.exe"),
                Path.Combine(localAppData, "Programs", "Antigravity", "Antigravity.exe"),
                Path.Combine(localAppData, "Programs", "Antigravity IDE", "Antigravity IDE.exe"),
                Path.Combine(localAppData, "Programs", "Antigravity IDE", "Antigravity.exe"),
                Path.Combine(pf, "Antigravity", "Antigravity.exe"),
                Path.Combine(pf, "Antigravity IDE", "Antigravity IDE.exe"),
                Path.Combine(pfx86, "Antigravity", "Antigravity.exe"),
                @"D:\soft\Antigravity IDE\Antigravity IDE.exe",
                @"D:\soft\Antigravity IDE\Antigravity.exe"
            };
            foreach (string cand in candidates)
            {
                if (File.Exists(cand)) return cand;
            }
            return null;
        }

        private bool HasPassthroughOnlyCliArg()
        {
            foreach (string raw in _cliArgs)
            {
                if (string.IsNullOrEmpty(raw)) continue;
                string a = raw.Trim().ToLowerInvariant();
                if (a == "-v" || a == "--version" || a == "-h" || a == "--help" || a == "-s" || a == "--status" || a == "--list-extensions")
                {
                    return true;
                }
            }
            return false;
        }

        private bool IsRealAntigravityRunning()
        {
            try
            {
                string targetName = Path.GetFileNameWithoutExtension(_realExePath);
                Process[] procs = Process.GetProcessesByName(targetName);
                foreach (Process p in procs)
                {
                    try
                    {
                        if (!p.HasExited) return true;
                    }
                    catch { }
                }
                if (!string.Equals(targetName, "Antigravity", StringComparison.OrdinalIgnoreCase))
                {
                    foreach (Process p in Process.GetProcessesByName("Antigravity"))
                    {
                        try { if (!p.HasExited) return true; } catch { }
                    }
                }
            }
            catch { }
            return false;
        }

        private void LaunchRealApp(bool activate)
        {
            try
            {
                List<string> args = new List<string>();
                bool hasCdp = false;
                foreach (string a in _cliArgs)
                {
                    if (!string.IsNullOrEmpty(a) && a.IndexOf("remote-debugging-port", StringComparison.OrdinalIgnoreCase) >= 0)
                    {
                        hasCdp = true;
                    }
                    args.Add(QuoteArg(a));
                }
                if (!hasCdp)
                {
                    args.Insert(0, "--remote-debugging-port=0");
                }

                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = _realExePath;
                psi.Arguments = string.Join(" ", args.ToArray());
                psi.WorkingDirectory = Path.GetDirectoryName(_realExePath);
                psi.UseShellExecute = false;
                if (!activate)
                {
                    psi.WindowStyle = ProcessWindowStyle.Normal;
                }
                _launchedProc = Process.Start(psi);
            }
            catch { }
        }

        private static string QuoteArg(string arg)
        {
            if (string.IsNullOrEmpty(arg)) return "\"\"";
            if (arg.IndexOfAny(new char[] { ' ', '\t', '"' }) < 0) return arg;
            return "\"" + arg.Replace("\"", "\\\"") + "\"";
        }

        private static bool IsAsarKernelInjected(string realExePath)
        {
            try
            {
                if (string.IsNullOrEmpty(realExePath)) return false;
                string asarPath = Path.Combine(Path.GetDirectoryName(realExePath), "resources", "app.asar");
                if (!File.Exists(asarPath)) return false;
                byte[] needle = Encoding.ASCII.GetBytes("agy-video-boot-host");
                int overlap = needle.Length - 1;
                byte[] buf = new byte[1024 * 1024 + overlap];
                using (FileStream fs = new FileStream(asarPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
                {
                    int carry = 0;
                    int read;
                    while ((read = fs.Read(buf, carry, buf.Length - carry)) > 0)
                    {
                        int total = carry + read;
                        if (IndexOfBytes(buf, total, needle) >= 0) return true;
                        if (total >= overlap)
                        {
                            Buffer.BlockCopy(buf, total - overlap, buf, 0, overlap);
                            carry = overlap;
                        }
                        else
                        {
                            carry = total;
                        }
                    }
                }
            }
            catch { }
            return false;
        }

        private static int IndexOfBytes(byte[] haystack, int length, byte[] needle)
        {
            int limit = length - needle.Length;
            byte first = needle[0];
            for (int i = 0; i <= limit; i++)
            {
                if (haystack[i] != first) continue;
                bool match = true;
                for (int j = 1; j < needle.Length; j++)
                {
                    if (haystack[i + j] != needle[j]) { match = false; break; }
                }
                if (match) return i;
            }
            return -1;
        }

        private Dictionary<string, object> ReadPluginConfig()
        {
            string[] paths = new string[]
            {
                Path.Combine(_pluginRoot, "config", "config.json"),
                Path.Combine(_pluginRoot, "config.default.json")
            };
            foreach (string p in paths)
            {
                try
                {
                    if (!File.Exists(p)) continue;
                    string raw = File.ReadAllText(p, Encoding.UTF8);
                    Dictionary<string, object> parsed = _json.Deserialize<Dictionary<string, object>>(raw);
                    if (parsed != null) return parsed;
                }
                catch { }
            }
            return new Dictionary<string, object>();
        }

        private string ResolveAssetPath(string raw, string subDir)
        {
            if (string.IsNullOrEmpty(raw)) return null;
            string trimmed = raw.Trim();
            if (string.IsNullOrEmpty(trimmed)) return null;
            try
            {
                if (Path.IsPathRooted(trimmed) && File.Exists(trimmed)) return trimmed;
                string rel = Path.Combine(_pluginRoot, trimmed.Replace('/', Path.DirectorySeparatorChar));
                if (File.Exists(rel)) return rel;
                string baseName = Path.GetFileName(trimmed);
                if (subDir == "videos")
                {
                    string inBoot = Path.Combine(_pluginRoot, "assets", "videos", "boot", baseName);
                    if (File.Exists(inBoot)) return inBoot;
                    string inWp = Path.Combine(_pluginRoot, "assets", "videos", "wallpaper", baseName);
                    if (File.Exists(inWp)) return inWp;
                }
                string inSub = Path.Combine(_pluginRoot, "assets", subDir, baseName);
                if (File.Exists(inSub)) return inSub;
            }
            catch { }
            return null;
        }

        private void PrepareAndShowSplash(Application app, bool bootAnimation, Dictionary<string, object> bootCfg)
        {
            string mode = "official";
            string mediaPath = null;

            if (_isPluginEnabled && bootAnimation)
            {
                string type = (GetString(bootCfg, "type") ?? "video").ToLowerInvariant();
                if (type == "video")
                {
                    string v = ResolveAssetPath(GetString(bootCfg, "videoPath"), "videos");
                    if (!string.IsNullOrEmpty(v))
                    {
                        string ext = Path.GetExtension(v).ToLowerInvariant();
                        if (ext == ".mp4" || ext == ".mov" || ext == ".m4v" || ext == ".wmv" || ext == ".avi")
                        {
                            mode = "video";
                            mediaPath = v;
                        }
                        else
                        {
                            mode = "mask";
                        }
                    }
                }
                else if (type == "code")
                {
                    string codePath = GetString(bootCfg, "customCodePath") ?? "";
                    if (string.IsNullOrEmpty(codePath) || codePath.EndsWith("default-boot.js", StringComparison.OrdinalIgnoreCase))
                    {
                        mode = "geek";
                    }
                    else
                    {
                        mode = "mask";
                    }
                }
                else if (type == "scene" || type == "web")
                {
                    string preview = GetString(bootCfg, "previewFile");
                    string dir = GetString(bootCfg, "wallpaperDir");
                    if (!string.IsNullOrEmpty(preview) && !string.IsNullOrEmpty(dir))
                    {
                        string pFull = Path.IsPathRooted(preview) ? preview : Path.Combine(dir, preview);
                        if (File.Exists(pFull))
                        {
                            string ext = Path.GetExtension(pFull).ToLowerInvariant();
                            if (ext == ".png" || ext == ".jpg" || ext == ".jpeg" || ext == ".bmp")
                            {
                                mode = "image";
                                mediaPath = pFull;
                            }
                            else
                            {
                                mode = "mask";
                            }
                        }
                        else
                        {
                            mode = "mask";
                        }
                    }
                    else
                    {
                        mode = "mask";
                    }
                }
            }

            _isBootAnimationMode = (mode == "video" || mode == "image" || mode == "geek");
            _splashMaskOnly = (mode == "mask");

            WriteSplashState(ready: false);

            NativeMethods.RECT initialBounds = ComputeInitialWindowBounds();
            _lastBounds = initialBounds;
            _hasLastBounds = true;

            Window win = new Window();
            win.WindowStyle = WindowStyle.None;
            win.ResizeMode = ResizeMode.NoResize;
            win.ShowInTaskbar = false;
            win.ShowActivated = false;
            win.Topmost = false;
            bool darkTheme = IsSystemDarkTheme();
            win.Background = new SolidColorBrush(mode == "official" ? (darkTheme ? Color.FromRgb(0x13, 0x13, 0x13) : Color.FromRgb(0xFA, 0xFA, 0xFA)) : Colors.Black);

            Border frameBorder = new Border();
            frameBorder.BorderThickness = new Thickness(1);
            frameBorder.BorderBrush = new SolidColorBrush(
                (mode == "official" && !darkTheme)
                    ? Color.FromArgb(20, 0, 0, 0)
                    : Color.FromArgb(26, 255, 255, 255)
            );
            Grid root = new Grid();
            frameBorder.Child = root;
            win.Content = frameBorder;

            if (mode == "official")
            {
                BuildOfficialPulseContent(root);
            }
            else if (mode == "video" && !string.IsNullOrEmpty(mediaPath))
            {
                BuildVideoContent(root, mediaPath, bootCfg);
                BuildStatusPill(root);
            }
            else if (mode == "image" && !string.IsNullOrEmpty(mediaPath))
            {
                BuildImageContent(root, mediaPath, bootCfg);
                BuildStatusPill(root);
            }
            else if (mode == "geek")
            {
                BuildGeekBootContent(root);
                BuildStatusPill(root);
            }
            else
            {
                BuildMaskOnlyContent(root);
            }

            win.MouseLeftButtonDown += OnWindowMouseDown;
            win.MouseMove += OnWindowMouseMove;
            win.MouseLeftButtonUp += OnWindowMouseUp;
            win.LostMouseCapture += OnWindowLostMouseCapture;
            win.PreviewKeyDown += OnWindowKeyDown;

            win.SourceInitialized += delegate
            {
                WindowInteropHelper helper = new WindowInteropHelper(win);
                _splashHwnd = helper.Handle;

                int exStyle = NativeMethods.GetWindowLong(_splashHwnd, NativeMethods.GWL_EXSTYLE);
                exStyle |= NativeMethods.WS_EX_TOOLWINDOW | NativeMethods.WS_EX_NOACTIVATE;
                NativeMethods.SetWindowLong(_splashHwnd, NativeMethods.GWL_EXSTYLE, exStyle);

                int cornerPref = NativeMethods.DWMWCP_ROUND;
                try { NativeMethods.DwmSetWindowAttribute(_splashHwnd, NativeMethods.DWMWA_WINDOW_CORNER_PREFERENCE, ref cornerPref, sizeof(int)); } catch { }

                NativeMethods.SetWindowPos(
                    _splashHwnd,
                    NativeMethods.HWND_TOP,
                    initialBounds.Left,
                    initialBounds.Top,
                    initialBounds.Right - initialBounds.Left,
                    initialBounds.Bottom - initialBounds.Top,
                    NativeMethods.SWP_NOACTIVATE | NativeMethods.SWP_SHOWWINDOW
                );
                _isSplashVisible = true;
            };

            _window = win;
            app.MainWindow = win;
            win.Show();
        }

        private void BuildOfficialPulseContent(Grid root)
        {
            bool dark = IsSystemDarkTheme();
            Color bg = dark ? Color.FromRgb(0x13, 0x13, 0x13) : Color.FromRgb(0xFA, 0xFA, 0xFA);
            Color fg = dark ? Color.FromRgb(0xFA, 0xFA, 0xFA) : Color.FromRgb(0x38, 0x3A, 0x42);
            root.Background = new SolidColorBrush(bg);

            Viewbox vb = new Viewbox();
            vb.Width = 64;
            vb.Height = 64;
            vb.HorizontalAlignment = HorizontalAlignment.Center;
            vb.VerticalAlignment = VerticalAlignment.Center;

            System.Windows.Shapes.Path logo = new System.Windows.Shapes.Path();
            logo.Width = 180;
            logo.Height = 180;
            logo.Fill = new SolidColorBrush(fg);
            logo.Data = Geometry.Parse("M144.248 149.062C151.748 154.688 162.998 150.938 152.685 140.625C121.748 110.625 128.31 28.125 89.8727 28.125C51.4352 28.125 57.9977 110.625 27.0602 140.625C15.8102 151.875 27.9977 154.688 35.4977 149.062C64.5602 129.375 62.6852 94.6875 89.8727 94.6875C117.06 94.6875 115.185 129.375 144.248 149.062Z");

            DoubleAnimation pulse = new DoubleAnimation(0.25, 0.50, TimeSpan.FromSeconds(1.1));
            pulse.AutoReverse = true;
            pulse.RepeatBehavior = RepeatBehavior.Forever;
            pulse.EasingFunction = new SineEase { EasingMode = EasingMode.EaseInOut };
            logo.BeginAnimation(UIElement.OpacityProperty, pulse);

            vb.Child = logo;
            root.Children.Add(vb);
        }

        private void BuildVideoContent(Grid root, string mediaPath, Dictionary<string, object> bootCfg)
        {
            root.Background = Brushes.Black;
            MediaElement me = new MediaElement();
            me.LoadedBehavior = MediaState.Manual;
            me.UnloadedBehavior = MediaState.Close;
            me.IsMuted = true;
            me.Volume = 0;
            me.Stretch = MapStretch(GetString(bootCfg, "fit"));
            me.HorizontalAlignment = HorizontalAlignment.Stretch;
            me.VerticalAlignment = VerticalAlignment.Stretch;
            me.Source = new Uri(mediaPath, UriKind.Absolute);
            me.MediaEnded += delegate
            {
                try
                {
                    me.Position = TimeSpan.Zero;
                    me.Play();
                }
                catch { }
            };
            me.MediaFailed += delegate
            {
                try
                {
                    me.Visibility = Visibility.Collapsed;
                    _isBootAnimationMode = false;
                    _splashMaskOnly = true;
                    WriteSplashState(ready: false);
                }
                catch { }
            };
            _mediaElement = me;
            root.Children.Add(me);

            double brightness = GetDouble(bootCfg, "brightness", 1.0);
            if (brightness < 0.99)
            {
                double dimAlpha = Math.Max(0.0, Math.Min(0.85, 1.0 - brightness));
                Border dimOverlay = new Border();
                dimOverlay.Background = new SolidColorBrush(Color.FromArgb((byte)(dimAlpha * 255), 0, 0, 0));
                dimOverlay.IsHitTestVisible = false;
                root.Children.Add(dimOverlay);
            }

            try { me.Play(); } catch { }
        }

        private void BuildImageContent(Grid root, string mediaPath, Dictionary<string, object> bootCfg)
        {
            root.Background = Brushes.Black;
            Image img = new Image();
            img.Stretch = MapStretch(GetString(bootCfg, "fit"));
            BitmapImage bmp = new BitmapImage();
            bmp.BeginInit();
            bmp.CacheOption = BitmapCacheOption.OnLoad;
            bmp.UriSource = new Uri(mediaPath, UriKind.Absolute);
            bmp.EndInit();
            img.Source = bmp;
            root.Children.Add(img);

            double brightness = GetDouble(bootCfg, "brightness", 1.0);
            if (brightness < 0.99)
            {
                double dimAlpha = Math.Max(0.0, Math.Min(0.85, 1.0 - brightness));
                Border dimOverlay = new Border();
                dimOverlay.Background = new SolidColorBrush(Color.FromArgb((byte)(dimAlpha * 255), 0, 0, 0));
                dimOverlay.IsHitTestVisible = false;
                root.Children.Add(dimOverlay);
            }
        }

        private void BuildGeekBootContent(Grid root)
        {
            root.Background = new SolidColorBrush(Color.FromRgb(0x04, 0x07, 0x11));
            StackPanel sp = new StackPanel();
            sp.HorizontalAlignment = HorizontalAlignment.Center;
            sp.VerticalAlignment = VerticalAlignment.Center;

            Grid ringHost = new Grid();
            ringHost.Width = 72;
            ringHost.Height = 72;
            ringHost.HorizontalAlignment = HorizontalAlignment.Center;

            System.Windows.Shapes.Ellipse outer = new System.Windows.Shapes.Ellipse();
            outer.Width = 72;
            outer.Height = 72;
            outer.StrokeThickness = 2;
            outer.Stroke = new SolidColorBrush(Color.FromArgb(80, 56, 189, 248));
            ringHost.Children.Add(outer);

            System.Windows.Shapes.Ellipse spinRing = new System.Windows.Shapes.Ellipse();
            spinRing.Width = 72;
            spinRing.Height = 72;
            spinRing.StrokeThickness = 2.5;
            spinRing.StrokeDashArray = new DoubleCollection(new double[] { 18, 28 });
            spinRing.Stroke = new SolidColorBrush(Color.FromRgb(0x38, 0xBD, 0xF8));
            RotateTransform rt = new RotateTransform(0, 36, 36);
            spinRing.RenderTransform = rt;
            DoubleAnimation spinAnim = new DoubleAnimation(0, 360, TimeSpan.FromSeconds(1.8));
            spinAnim.RepeatBehavior = RepeatBehavior.Forever;
            rt.BeginAnimation(RotateTransform.AngleProperty, spinAnim);
            ringHost.Children.Add(spinRing);

            sp.Children.Add(ringHost);

            TextBlock title = new TextBlock();
            title.Text = "ANTIGRAVITY";
            title.FontFamily = new FontFamily("Segoe UI");
            title.FontSize = 22;
            title.FontWeight = FontWeights.Bold;
            title.Foreground = new SolidColorBrush(Color.FromRgb(0xF8, 0xFA, 0xFC));
            title.HorizontalAlignment = HorizontalAlignment.Center;
            title.Margin = new Thickness(0, 18, 0, 4);
            sp.Children.Add(title);

            TextBlock sub = new TextBlock();
            sub.Text = "AI ASSISTED AGENTIC ENVIRONMENT";
            sub.FontFamily = new FontFamily("Segoe UI");
            sub.FontSize = 11;
            sub.Foreground = new SolidColorBrush(Color.FromArgb(210, 148, 163, 184));
            sub.HorizontalAlignment = HorizontalAlignment.Center;
            sp.Children.Add(sub);

            root.Children.Add(sp);
        }

        private void BuildMaskOnlyContent(Grid root)
        {
            root.Background = Brushes.Black;
            BuildStatusPill(root);
        }

        private void BuildStatusPill(Grid root)
        {
            Border border = new Border();
            border.HorizontalAlignment = HorizontalAlignment.Right;
            border.VerticalAlignment = VerticalAlignment.Bottom;
            border.Margin = new Thickness(0, 0, 28, 26);
            border.Padding = new Thickness(18, 8, 18, 8);
            border.CornerRadius = new CornerRadius(18);
            border.Background = new SolidColorBrush(Color.FromArgb(210, 15, 23, 42));
            border.BorderBrush = new SolidColorBrush(Color.FromArgb(41, 255, 255, 255));
            border.BorderThickness = new Thickness(1);
            border.Cursor = Cursors.Hand;
            border.Effect = new DropShadowEffect
            {
                Color = Colors.Black,
                Direction = 270,
                ShadowDepth = 6,
                BlurRadius = 24,
                Opacity = 0.45
            };

            TransformGroup tg = new TransformGroup();
            _pillShakeTransform = new TranslateTransform(0, 0);
            _pillHoverTransform = new TranslateTransform(0, 0);
            tg.Children.Add(_pillShakeTransform);
            tg.Children.Add(_pillHoverTransform);
            border.RenderTransform = tg;

            border.MouseEnter += delegate
            {
                if (_isReadySignaled)
                {
                    border.BorderBrush = new SolidColorBrush(Color.FromArgb(230, 52, 211, 153));
                    if (_pillHoverTransform != null) _pillHoverTransform.Y = -1;
                }
            };
            border.MouseLeave += delegate
            {
                if (_isReadySignaled)
                {
                    border.BorderBrush = new SolidColorBrush(Color.FromArgb(140, 52, 211, 153));
                }
                if (_pillHoverTransform != null) _pillHoverTransform.Y = 0;
            };
            border.MouseLeftButtonDown += delegate(object sender, MouseButtonEventArgs e)
            {
                e.Handled = true;
                TryEnterFromUser();
            };

            StackPanel stack = new StackPanel();
            stack.Orientation = Orientation.Horizontal;
            stack.VerticalAlignment = VerticalAlignment.Center;

            // 14x14 加载环：浅青底环 + 90度亮青色弧线旋转，1:1 对齐 macOS / 内置样式
            Grid spinGrid = new Grid();
            spinGrid.Width = 14;
            spinGrid.Height = 14;
            spinGrid.Margin = new Thickness(0, 0, 10, 0);
            spinGrid.VerticalAlignment = VerticalAlignment.Center;

            System.Windows.Shapes.Ellipse track = new System.Windows.Shapes.Ellipse();
            track.Width = 14;
            track.Height = 14;
            track.StrokeThickness = 2;
            track.Stroke = new SolidColorBrush(Color.FromArgb(64, 56, 189, 248));
            spinGrid.Children.Add(track);

            System.Windows.Shapes.Path arc = new System.Windows.Shapes.Path();
            arc.Width = 14;
            arc.Height = 14;
            arc.StrokeThickness = 2;
            arc.StrokeStartLineCap = PenLineCap.Round;
            arc.StrokeEndLineCap = PenLineCap.Round;
            arc.Stroke = new SolidColorBrush(Color.FromRgb(0x38, 0xBD, 0xF8));
            arc.Data = Geometry.Parse("M 7,1 A 6,6 0 0 1 13,7");
            RotateTransform srt = new RotateTransform(0, 7, 7);
            arc.RenderTransform = srt;
            DoubleAnimation sa = new DoubleAnimation(0, 360, TimeSpan.FromSeconds(0.8));
            sa.RepeatBehavior = RepeatBehavior.Forever;
            srt.BeginAnimation(RotateTransform.AngleProperty, sa);
            spinGrid.Children.Add(arc);

            // 8x8 就绪发光绿点（初始隐藏）
            System.Windows.Shapes.Ellipse readyDot = new System.Windows.Shapes.Ellipse();
            readyDot.Width = 8;
            readyDot.Height = 8;
            readyDot.Margin = new Thickness(0, 0, 10, 0);
            readyDot.VerticalAlignment = VerticalAlignment.Center;
            readyDot.Fill = new SolidColorBrush(Color.FromRgb(0x34, 0xD3, 0x99));
            readyDot.Visibility = Visibility.Collapsed;
            readyDot.Effect = new DropShadowEffect
            {
                Color = Color.FromRgb(0x34, 0xD3, 0x99),
                ShadowDepth = 0,
                BlurRadius = 10,
                Opacity = 0.95
            };

            TextBlock txt = new TextBlock();
            txt.Text = "后台准备中…";
            txt.Foreground = new SolidColorBrush(Color.FromArgb(230, 255, 255, 255));
            txt.FontFamily = new FontFamily("Microsoft YaHei UI, Segoe UI");
            txt.FontSize = 13;
            txt.VerticalAlignment = VerticalAlignment.Center;

            stack.Children.Add(spinGrid);
            stack.Children.Add(readyDot);
            stack.Children.Add(txt);
            border.Child = stack;

            _pillBorder = border;
            _pillContent = stack;
            _spinnerGrid = spinGrid;
            _readyDot = readyDot;
            _pillText = txt;

            root.Children.Add(border);
        }

        private void OnWindowMouseDown(object sender, MouseButtonEventArgs e)
        {
            if (_isDismissing || _splashHwnd == IntPtr.Zero || _window == null) return;
            NativeMethods.POINT pt;
            if (!NativeMethods.GetCursorPos(out pt)) return;
            NativeMethods.RECT splashRect;
            if (!NativeMethods.GetWindowRect(_splashHwnd, out splashRect)) return;

            _dragStartCursor = pt;
            _dragStartSplashRect = splashRect;
            NativeMethods.RECT extRect;
            _dragRealHwnd = FindBestAntigravityWindow(out extRect);
            _hasDragStartRealWinRect = false;
            if (_dragRealHwnd != IntPtr.Zero)
            {
                if (NativeMethods.GetWindowRect(_dragRealHwnd, out _dragStartRealWinRect))
                {
                    _hasDragStartRealWinRect = true;
                }
                NativeMethods.SetWindowPos(
                    _dragRealHwnd,
                    NativeMethods.HWND_TOP,
                    0, 0, 0, 0,
                    NativeMethods.SWP_NOMOVE | NativeMethods.SWP_NOSIZE | NativeMethods.SWP_NOACTIVATE
                );
                NativeMethods.SetWindowPos(
                    _splashHwnd,
                    NativeMethods.HWND_TOP,
                    0, 0, 0, 0,
                    NativeMethods.SWP_NOMOVE | NativeMethods.SWP_NOSIZE | NativeMethods.SWP_NOACTIVATE
                );
            }

            _isPointerDown = true;
            _isUserDragging = false;
            _window.CaptureMouse();
        }

        private void OnWindowMouseMove(object sender, MouseEventArgs e)
        {
            if (!_isPointerDown || _isDismissing || _splashHwnd == IntPtr.Zero) return;
            if (e.LeftButton != MouseButtonState.Pressed)
            {
                EndWindowDrag(allowClickDismiss: false);
                return;
            }
            NativeMethods.POINT cur;
            if (!NativeMethods.GetCursorPos(out cur)) return;
            int dx = cur.X - _dragStartCursor.X;
            int dy = cur.Y - _dragStartCursor.Y;

            if (!_isUserDragging)
            {
                if (Math.Abs(dx) < 4 && Math.Abs(dy) < 4) return;
                _isUserDragging = true;
            }

            int newSplashX = _dragStartSplashRect.Left + dx;
            int newSplashY = _dragStartSplashRect.Top + dy;
            NativeMethods.SetWindowPos(
                _splashHwnd,
                IntPtr.Zero,
                newSplashX,
                newSplashY,
                0,
                0,
                NativeMethods.SWP_NOSIZE | NativeMethods.SWP_NOZORDER | NativeMethods.SWP_NOACTIVATE
            );

            if (_dragRealHwnd != IntPtr.Zero && _hasDragStartRealWinRect)
            {
                NativeMethods.SetWindowPos(
                    _dragRealHwnd,
                    IntPtr.Zero,
                    _dragStartRealWinRect.Left + dx,
                    _dragStartRealWinRect.Top + dy,
                    0,
                    0,
                    NativeMethods.SWP_NOSIZE | NativeMethods.SWP_NOZORDER | NativeMethods.SWP_NOACTIVATE
                );
                _hasUserOverrideBounds = false;
            }
            else
            {
                _userOverrideLeft = newSplashX;
                _userOverrideTop = newSplashY;
                _hasUserOverrideBounds = true;
            }
        }

        private void OnWindowMouseUp(object sender, MouseButtonEventArgs e)
        {
            if (!_isPointerDown) return;
            EndWindowDrag(allowClickDismiss: true);
        }

        private void OnWindowLostMouseCapture(object sender, MouseEventArgs e)
        {
            if (!_isPointerDown) return;
            EndWindowDrag(allowClickDismiss: false);
        }

        private void EndWindowDrag(bool allowClickDismiss)
        {
            bool wasDragging = _isUserDragging;
            _isPointerDown = false;
            _isUserDragging = false;
            _dragRealHwnd = IntPtr.Zero;
            _hasDragStartRealWinRect = false;
            try
            {
                if (_window != null && _window.IsMouseCaptured) _window.ReleaseMouseCapture();
            }
            catch { }

            if (!wasDragging && allowClickDismiss && _isReadySignaled)
            {
                DismissSplashAndRevealApp(activateTarget: true);
                return;
            }
            if (allowClickDismiss)
            {
                NativeMethods.RECT rFg;
                IntPtr fgReal = FindBestAntigravityWindow(out rFg);
                if (fgReal != IntPtr.Zero)
                {
                    NativeMethods.SetForegroundWindow(fgReal);
                }
            }
            if (wasDragging)
            {
                SyncWindowToRealAntigravity();
            }
        }

        private void OnWindowKeyDown(object sender, KeyEventArgs e)
        {
            if (!_isReadySignaled) return;
            if (e.Key == Key.Enter || e.Key == Key.Space || e.Key == Key.Escape)
            {
                DismissSplashAndRevealApp(activateTarget: true);
            }
        }

        private void TryEnterFromUser()
        {
            if (_isReadySignaled)
            {
                DismissSplashAndRevealApp(activateTarget: true);
                return;
            }
            NativeMethods.RECT rFg;
            IntPtr fgReal = FindBestAntigravityWindow(out rFg);
            if (fgReal != IntPtr.Zero)
            {
                NativeMethods.SetForegroundWindow(fgReal);
            }
            if (_pillShakeTransform != null)
            {
                DoubleAnimationUsingKeyFrames kf = new DoubleAnimationUsingKeyFrames();
                kf.Duration = TimeSpan.FromMilliseconds(320);
                kf.KeyFrames.Add(new LinearDoubleKeyFrame(-4, KeyTime.FromPercent(0.25)));
                kf.KeyFrames.Add(new LinearDoubleKeyFrame(4, KeyTime.FromPercent(0.50)));
                kf.KeyFrames.Add(new LinearDoubleKeyFrame(-4, KeyTime.FromPercent(0.75)));
                kf.KeyFrames.Add(new LinearDoubleKeyFrame(0, KeyTime.FromPercent(1.0)));
                _pillShakeTransform.BeginAnimation(TranslateTransform.XProperty, kf);
            }
        }

        private static Stretch MapStretch(string fit)
        {
            if (string.Equals(fit, "contain", StringComparison.OrdinalIgnoreCase)) return Stretch.Uniform;
            if (string.Equals(fit, "fill", StringComparison.OrdinalIgnoreCase)) return Stretch.Fill;
            return Stretch.UniformToFill;
        }

        private static bool IsSystemDarkTheme()
        {
            try
            {
                object val = Registry.GetValue(@"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize", "AppsUseLightTheme", 0);
                if (val is int) return ((int)val) == 0;
            }
            catch { }
            return true;
        }

        private NativeMethods.RECT ComputeInitialWindowBounds()
        {
            NativeMethods.POINT zeroPt = new NativeMethods.POINT(0, 0);
            IntPtr primaryMon = NativeMethods.MonitorFromPoint(zeroPt, NativeMethods.MONITOR_DEFAULTTONEAREST);
            NativeMethods.MONITORINFO primaryInfo = new NativeMethods.MONITORINFO();
            primaryInfo.cbSize = Marshal.SizeOf(typeof(NativeMethods.MONITORINFO));
            NativeMethods.GetMonitorInfo(primaryMon, ref primaryInfo);
            double primaryScale = NativeMethods.GetMonitorScale(primaryMon);

            int defW = (int)Math.Min(1280 * primaryScale, (primaryInfo.rcWork.Right - primaryInfo.rcWork.Left) * 0.8);
            int defH = (int)Math.Min(820 * primaryScale, (primaryInfo.rcWork.Bottom - primaryInfo.rcWork.Top) * 0.8);
            int defX = primaryInfo.rcWork.Left + ((primaryInfo.rcWork.Right - primaryInfo.rcWork.Left) - defW) / 2;
            int defY = primaryInfo.rcWork.Top + ((primaryInfo.rcWork.Bottom - primaryInfo.rcWork.Top) - defH) / 2;
            NativeMethods.RECT fallback = new NativeMethods.RECT { Left = defX, Top = defY, Right = defX + defW, Bottom = defY + defH };

            try
            {
                if (!File.Exists(_windowStatePath)) return ExpandRectSafely(fallback, primaryMon, primaryScale);
                Dictionary<string, object> json = _json.Deserialize<Dictionary<string, object>>(File.ReadAllText(_windowStatePath, Encoding.UTF8));
                if (json == null) return ExpandRectSafely(fallback, primaryMon, primaryScale);

                bool isFull = GetBool(json, "isFullScreen", false);
                bool isMax = GetBool(json, "isMaximized", false);

                double xDip = GetDouble(json, "x", double.NaN);
                double yDip = GetDouble(json, "y", double.NaN);
                double wDip = GetDouble(json, "width", double.NaN);
                double hDip = GetDouble(json, "height", double.NaN);

                IntPtr targetMon = primaryMon;
                if (!double.IsNaN(xDip) && !double.IsNaN(yDip) && !double.IsNaN(wDip) && !double.IsNaN(hDip))
                {
                    NativeMethods.POINT centerDip = new NativeMethods.POINT((int)((xDip + wDip / 2.0) * primaryScale), (int)((yDip + hDip / 2.0) * primaryScale));
                    targetMon = NativeMethods.MonitorFromPoint(centerDip, NativeMethods.MONITOR_DEFAULTTONEAREST);
                }

                NativeMethods.MONITORINFO monInfo = new NativeMethods.MONITORINFO();
                monInfo.cbSize = Marshal.SizeOf(typeof(NativeMethods.MONITORINFO));
                NativeMethods.GetMonitorInfo(targetMon, ref monInfo);
                double scale = NativeMethods.GetMonitorScale(targetMon);

                if (isFull) return monInfo.rcMonitor;
                if (isMax) return ExpandRectSafely(monInfo.rcWork, targetMon, scale);

                if (double.IsNaN(xDip) || double.IsNaN(yDip) || double.IsNaN(wDip) || double.IsNaN(hDip) || wDip < 200 || hDip < 200)
                {
                    return ExpandRectSafely(fallback, primaryMon, primaryScale);
                }

                int px = (int)Math.Round(xDip * scale);
                int py = (int)Math.Round(yDip * scale);
                int pw = (int)Math.Round(wDip * scale);
                int ph = (int)Math.Round(hDip * scale);
                NativeMethods.RECT cand = new NativeMethods.RECT { Left = px, Top = py, Right = px + pw, Bottom = py + ph };
                return ExpandRectSafely(cand, targetMon, scale);
            }
            catch
            {
                return ExpandRectSafely(fallback, primaryMon, primaryScale);
            }
        }

        private NativeMethods.RECT ExpandRectSafely(NativeMethods.RECT rect, IntPtr hMon, double scale)
        {
            int pad = EdgePaddingDip <= 0 ? 0 : Math.Max(1, (int)Math.Round(EdgePaddingDip * scale));
            NativeMethods.MONITORINFO mi = new NativeMethods.MONITORINFO();
            mi.cbSize = Marshal.SizeOf(typeof(NativeMethods.MONITORINFO));
            if (hMon == IntPtr.Zero || !NativeMethods.GetMonitorInfo(hMon, ref mi))
            {
                return new NativeMethods.RECT
                {
                    Left = rect.Left - pad,
                    Top = rect.Top - pad,
                    Right = rect.Right + pad,
                    Bottom = rect.Bottom + pad
                };
            }
            int left = Math.Max(mi.rcMonitor.Left, rect.Left - pad);
            int top = Math.Max(mi.rcMonitor.Top, rect.Top - pad);
            int right = Math.Min(mi.rcMonitor.Right, rect.Right + pad);
            int bottom = Math.Min(mi.rcMonitor.Bottom, rect.Bottom + pad);
            return new NativeMethods.RECT { Left = left, Top = top, Right = right, Bottom = bottom };
        }

        private void WriteSplashState(bool ready)
        {
            try
            {
                string dir = Path.GetDirectoryName(_splashStatePath);
                if (!Directory.Exists(dir)) Directory.CreateDirectory(dir);
                long startedMs = (long)(_startedAt - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds;
                Dictionary<string, object> payload = new Dictionary<string, object>();
                payload["launchToken"] = _launchToken;
                payload["launcherPid"] = Process.GetCurrentProcess().Id;
                payload["startedAt"] = startedMs;
                payload["bootHandledByLauncher"] = _isPluginEnabled && !_splashMaskOnly;
                payload["bootAnimationActive"] = _isBootAnimationMode;
                payload["splashMaskOnly"] = _splashMaskOnly;
                payload["ready"] = ready;
                string tmp = _splashStatePath + ".tmp." + Process.GetCurrentProcess().Id;
                File.WriteAllText(tmp, _json.Serialize(payload), new UTF8Encoding(false));
                if (File.Exists(_splashStatePath)) File.Delete(_splashStatePath);
                File.Move(tmp, _splashStatePath);
            }
            catch { }
        }

        private void StartReadinessAndSyncLoops()
        {
            double maxWaitSec = _isPluginEnabled ? 12.0 : 3.5;
            _fallbackTimer = new DispatcherTimer();
            _fallbackTimer.Interval = TimeSpan.FromSeconds(maxWaitSec);
            _fallbackTimer.Tick += delegate
            {
                if (_fallbackTimer != null) _fallbackTimer.Stop();
                MarkReady();
            };
            _fallbackTimer.Start();

            _pollTimer = new DispatcherTimer();
            _pollTimer.Interval = TimeSpan.FromMilliseconds(80);
            _pollTimer.Tick += delegate { CheckReadiness(); };
            _pollTimer.Start();

            _syncTimer = new DispatcherTimer();
            _syncTimer.Interval = TimeSpan.FromMilliseconds(20);
            _syncTimer.Tick += delegate { SyncWindowToRealAntigravity(); };
            _syncTimer.Start();

            InstallWinEventHooks();
        }

        private void InstallWinEventHooks()
        {
            try
            {
                _winEventDelegate = new NativeMethods.WinEventDelegate(OnWinEvent);
                uint flags = NativeMethods.WINEVENT_OUTOFCONTEXT | NativeMethods.WINEVENT_SKIPOWNPROCESS;
                _winEventHookSystem = NativeMethods.SetWinEventHook(
                    NativeMethods.EVENT_SYSTEM_FOREGROUND,
                    NativeMethods.EVENT_SYSTEM_MINIMIZEEND,
                    IntPtr.Zero,
                    _winEventDelegate,
                    0,
                    0,
                    flags
                );
                _winEventHookObject = NativeMethods.SetWinEventHook(
                    NativeMethods.EVENT_OBJECT_SHOW,
                    NativeMethods.EVENT_OBJECT_LOCATIONCHANGE,
                    IntPtr.Zero,
                    _winEventDelegate,
                    0,
                    0,
                    flags
                );
            }
            catch { }
        }

        private void UninstallWinEventHooks()
        {
            try
            {
                if (_winEventHookSystem != IntPtr.Zero)
                {
                    NativeMethods.UnhookWinEvent(_winEventHookSystem);
                    _winEventHookSystem = IntPtr.Zero;
                }
            }
            catch { }
            try
            {
                if (_winEventHookObject != IntPtr.Zero)
                {
                    NativeMethods.UnhookWinEvent(_winEventHookObject);
                    _winEventHookObject = IntPtr.Zero;
                }
            }
            catch { }
        }

        private void OnWinEvent(IntPtr hWinEventHook, uint eventType, IntPtr hwnd, int idObject, int idChild, uint dwEventThread, uint dwmsEventTime)
        {
            if (_isDismissing || _splashHwnd == IntPtr.Zero) return;
            if (eventType >= NativeMethods.EVENT_OBJECT_SHOW && idObject != 0) return;
            if (hwnd == _splashHwnd) return;
            if (eventType != NativeMethods.EVENT_SYSTEM_FOREGROUND && hwnd != IntPtr.Zero)
            {
                uint pid;
                NativeMethods.GetWindowThreadProcessId(hwnd, out pid);
                if (!GetRealAntigravityPids().Contains(pid)) return;
                if (eventType == NativeMethods.EVENT_SYSTEM_MINIMIZESTART || eventType == NativeMethods.EVENT_OBJECT_HIDE)
                {
                    _missingRealWindowSince = DateTime.UtcNow.AddSeconds(-1);
                }
            }
            SyncWindowToRealAntigravity();
        }

        private HashSet<uint> GetRealAntigravityPids()
        {
            HashSet<uint> pids = new HashSet<uint>();
            if (_launchedProc != null)
            {
                try { if (!_launchedProc.HasExited) pids.Add((uint)_launchedProc.Id); } catch { }
            }
            try
            {
                string targetName = Path.GetFileNameWithoutExtension(_realExePath);
                foreach (Process p in Process.GetProcessesByName(targetName))
                {
                    try { if (!p.HasExited) pids.Add((uint)p.Id); } catch { }
                }
                if (!string.Equals(targetName, "Antigravity", StringComparison.OrdinalIgnoreCase))
                {
                    foreach (Process p in Process.GetProcessesByName("Antigravity"))
                    {
                        try { if (!p.HasExited) pids.Add((uint)p.Id); } catch { }
                    }
                }
            }
            catch { }
            return pids;
        }

        private IntPtr FindBestAntigravityWindow(out NativeMethods.RECT bestRect)
        {
            bestRect = new NativeMethods.RECT();
            HashSet<uint> pids = GetRealAntigravityPids();
            if (pids.Count == 0) return IntPtr.Zero;

            IntPtr bestHwnd = IntPtr.Zero;
            long bestArea = 0;
            NativeMethods.RECT foundRect = new NativeMethods.RECT();

            NativeMethods.EnumWindows(delegate(IntPtr hWnd, IntPtr lParam)
            {
                if (hWnd == _splashHwnd) return true;
                if (!NativeMethods.IsWindowVisible(hWnd) || NativeMethods.IsIconic(hWnd)) return true;

                uint pid;
                NativeMethods.GetWindowThreadProcessId(hWnd, out pid);
                if (!pids.Contains(pid)) return true;

                int exStyle = NativeMethods.GetWindowLong(hWnd, NativeMethods.GWL_EXSTYLE);
                if ((exStyle & NativeMethods.WS_EX_TOOLWINDOW) != 0) return true;

                NativeMethods.RECT r;
                if (NativeMethods.DwmGetWindowAttribute(hWnd, NativeMethods.DWMWA_EXTENDED_FRAME_BOUNDS, out r, Marshal.SizeOf(typeof(NativeMethods.RECT))) != 0)
                {
                    if (!NativeMethods.GetWindowRect(hWnd, out r)) return true;
                }

                int w = r.Right - r.Left;
                int h = r.Bottom - r.Top;
                if (w < 200 || h < 200) return true;

                long area = (long)w * (long)h;
                if (area > bestArea)
                {
                    bestArea = area;
                    bestHwnd = hWnd;
                    foundRect = r;
                }
                return true;
            }, IntPtr.Zero);

            bestRect = foundRect;
            return bestHwnd;
        }

        private IntPtr ResolveInsertAfterForRealWindow(IntPtr realHwnd)
        {
            IntPtr cur = NativeMethods.GetWindow(realHwnd, NativeMethods.GW_HWNDPREV);
            int guard = 0;
            while (cur != IntPtr.Zero && guard++ < 64)
            {
                if (cur != _splashHwnd)
                {
                    int ex = NativeMethods.GetWindowLong(cur, NativeMethods.GWL_EXSTYLE);
                    if ((ex & NativeMethods.WS_EX_TOPMOST) == 0)
                    {
                        return cur;
                    }
                }
                cur = NativeMethods.GetWindow(cur, NativeMethods.GW_HWNDPREV);
            }
            return NativeMethods.HWND_NOTOPMOST;
        }

        private void SyncWindowToRealAntigravity()
        {
            if (_isDismissing || _splashHwnd == IntPtr.Zero) return;

            // 若后台进程已彻底退出且窗口未就绪，立即自毁防止卡屏
            if ((DateTime.UtcNow - _startedAt).TotalSeconds > 1.5 && GetRealAntigravityPids().Count == 0)
            {
                DismissSplashAndRevealApp(activateTarget: false);
                return;
            }

            NativeMethods.RECT rawRect;
            IntPtr realHwnd = FindBestAntigravityWindow(out rawRect);

            if (realHwnd == IntPtr.Zero)
            {
                if (_hasSeenRealWindow)
                {
                    if (!_missingRealWindowSince.HasValue)
                    {
                        _missingRealWindowSince = DateTime.UtcNow;
                    }
                    if ((DateTime.UtcNow - _missingRealWindowSince.Value).TotalMilliseconds >= 60)
                    {
                        if (_isSplashVisible)
                        {
                            NativeMethods.ShowWindow(_splashHwnd, NativeMethods.SW_HIDE);
                            _isSplashVisible = false;
                        }
                    }
                }
                else
                {
                    IntPtr fg = NativeMethods.GetForegroundWindow();
                    if (fg != IntPtr.Zero && fg != _splashHwnd)
                    {
                        uint fgPid;
                        NativeMethods.GetWindowThreadProcessId(fg, out fgPid);
                        if (!GetRealAntigravityPids().Contains(fgPid))
                        {
                            if (_isSplashVisible)
                            {
                                NativeMethods.ShowWindow(_splashHwnd, NativeMethods.SW_HIDE);
                                _isSplashVisible = false;
                            }
                            return;
                        }
                    }
                    if (!_isSplashVisible && !_isUserDragging)
                    {
                        NativeMethods.ShowWindow(_splashHwnd, NativeMethods.SW_SHOWNA);
                        _isSplashVisible = true;
                    }
                }
                return;
            }

            _hasSeenRealWindow = true;
            _missingRealWindowSince = null;

            if (_hasUserOverrideBounds && !_isUserDragging)
            {
                NativeMethods.RECT curWinRect;
                if (NativeMethods.GetWindowRect(realHwnd, out curWinRect))
                {
                    int borderLeft = rawRect.Left - curWinRect.Left;
                    int borderTop = rawRect.Top - curWinRect.Top;
                    NativeMethods.SetWindowPos(
                        realHwnd,
                        IntPtr.Zero,
                        _userOverrideLeft - borderLeft,
                        _userOverrideTop - borderTop,
                        0,
                        0,
                        NativeMethods.SWP_NOSIZE | NativeMethods.SWP_NOZORDER | NativeMethods.SWP_NOACTIVATE
                    );
                    FindBestAntigravityWindow(out rawRect);
                }
                _hasUserOverrideBounds = false;
            }

            if (!_isSplashVisible)
            {
                NativeMethods.ShowWindow(_splashHwnd, NativeMethods.SW_SHOWNA);
                _isSplashVisible = true;
            }

            IntPtr insertAfter = ResolveInsertAfterForRealWindow(realHwnd);
            bool zOrderNeedsSync = _isTopMost || (NativeMethods.GetWindow(realHwnd, NativeMethods.GW_HWNDPREV) != _splashHwnd);

            if (_isUserDragging)
            {
                if (zOrderNeedsSync)
                {
                    _isTopMost = false;
                    NativeMethods.SetWindowPos(
                        _splashHwnd,
                        insertAfter,
                        0, 0, 0, 0,
                        NativeMethods.SWP_NOMOVE | NativeMethods.SWP_NOSIZE | NativeMethods.SWP_NOACTIVATE | NativeMethods.SWP_NOOWNERZORDER
                    );
                }
                return;
            }

            IntPtr hMon = NativeMethods.MonitorFromWindow(realHwnd, NativeMethods.MONITOR_DEFAULTTONEAREST);
            double scale = NativeMethods.GetMonitorScale(hMon);
            NativeMethods.RECT target = ExpandRectSafely(rawRect, hMon, scale);

            bool boundsChanged = !_hasLastBounds ||
                Math.Abs(_lastBounds.Left - target.Left) > 1 ||
                Math.Abs(_lastBounds.Top - target.Top) > 1 ||
                Math.Abs(_lastBounds.Right - target.Right) > 1 ||
                Math.Abs(_lastBounds.Bottom - target.Bottom) > 1;

            if (boundsChanged || zOrderNeedsSync)
            {
                _lastBounds = target;
                _hasLastBounds = true;
                _isTopMost = false;

                uint flags = NativeMethods.SWP_NOACTIVATE | NativeMethods.SWP_NOOWNERZORDER;
                if (!zOrderNeedsSync) flags |= NativeMethods.SWP_NOZORDER;
                if (!boundsChanged) flags |= NativeMethods.SWP_NOMOVE | NativeMethods.SWP_NOSIZE;

                NativeMethods.SetWindowPos(
                    _splashHwnd,
                    insertAfter,
                    target.Left,
                    target.Top,
                    target.Right - target.Left,
                    target.Bottom - target.Top,
                    flags
                );
            }
        }

        private void CheckReadiness()
        {
            if (_isReadySignaled) return;
            double elapsed = (DateTime.UtcNow - _startedAt).TotalSeconds;

            if (!_isPluginEnabled)
            {
                if (elapsed > 1.2 && File.Exists(_devToolsPortPath) && GetRealAntigravityPids().Count > 0)
                {
                    DispatcherTimer delayOnce = new DispatcherTimer();
                    delayOnce.Interval = TimeSpan.FromMilliseconds(450);
                    delayOnce.Tick += delegate
                    {
                        delayOnce.Stop();
                        MarkReady();
                    };
                    delayOnce.Start();
                }
                return;
            }

            try
            {
                if (!File.Exists(_splashStatePath)) return;
                Dictionary<string, object> json = _json.Deserialize<Dictionary<string, object>>(File.ReadAllText(_splashStatePath, Encoding.UTF8));
                if (json == null) return;
                string token = GetString(json, "launchToken");
                bool ready = GetBool(json, "ready", false);
                if (string.Equals(token, _launchToken, StringComparison.Ordinal) && ready)
                {
                    MarkReady();
                }
            }
            catch { }
        }

        private void MarkReady()
        {
            if (_isReadySignaled) return;
            _isReadySignaled = true;
            if (_pollTimer != null) { _pollTimer.Stop(); _pollTimer = null; }
            if (_fallbackTimer != null) { _fallbackTimer.Stop(); _fallbackTimer = null; }

            NativeMethods.RECT rCheck;
            bool hiddenOrMinimized = _hasSeenRealWindow && FindBestAntigravityWindow(out rCheck) == IntPtr.Zero;
            if (hiddenOrMinimized)
            {
                DismissSplashAndRevealApp(activateTarget: false);
                return;
            }

            if (!_isBootAnimationMode)
            {
                DismissSplashAndRevealApp(activateTarget: true);
                return;
            }

            if (_pillBorder != null && _pillText != null)
            {
                _pillBorder.BorderBrush = new SolidColorBrush(Color.FromArgb(140, 52, 211, 153));
                _pillBorder.Background = new SolidColorBrush(Color.FromArgb(235, 15, 23, 42));

                if (_spinnerGrid != null) _spinnerGrid.Visibility = Visibility.Collapsed;
                if (_readyDot != null)
                {
                    _readyDot.Visibility = Visibility.Visible;
                    DoubleAnimation dotPulse = new DoubleAnimation(1.0, 0.55, TimeSpan.FromSeconds(1.0));
                    dotPulse.AutoReverse = true;
                    dotPulse.RepeatBehavior = RepeatBehavior.Forever;
                    dotPulse.EasingFunction = new SineEase { EasingMode = EasingMode.EaseInOut };
                    _readyDot.BeginAnimation(UIElement.OpacityProperty, dotPulse);
                }

                if (_autoEnterDelay <= 0)
                {
                    _pillText.Text = "后台已就绪 · 点击进入";
                }
                else
                {
                    _countdownLeft = _autoEnterDelay;
                    _pillText.Text = "后台已就绪 · 点击进入 (" + _countdownLeft + "s)";
                    _countdownTimer = new DispatcherTimer();
                    _countdownTimer.Interval = TimeSpan.FromSeconds(1);
                    _countdownTimer.Tick += delegate
                    {
                        _countdownLeft -= 1;
                        if (_countdownLeft <= 0)
                        {
                            if (_countdownTimer != null) _countdownTimer.Stop();
                            DismissSplashAndRevealApp(activateTarget: true);
                        }
                        else
                        {
                            _pillText.Text = "后台已就绪 · 点击进入 (" + _countdownLeft + "s)";
                        }
                    };
                    _countdownTimer.Start();
                }
            }
            else
            {
                DismissSplashAndRevealApp(activateTarget: true);
            }
        }

        private void DismissSplashAndRevealApp(bool activateTarget)
        {
            if (_isDismissing) return;
            _isDismissing = true;

            if (_pollTimer != null) { _pollTimer.Stop(); _pollTimer = null; }
            if (_syncTimer != null) { _syncTimer.Stop(); _syncTimer = null; }
            if (_fallbackTimer != null) { _fallbackTimer.Stop(); _fallbackTimer = null; }
            if (_countdownTimer != null) { _countdownTimer.Stop(); _countdownTimer = null; }

            if (activateTarget)
            {
                NativeMethods.RECT r;
                IntPtr realHwnd = FindBestAntigravityWindow(out r);
                if (realHwnd != IntPtr.Zero)
                {
                    if (NativeMethods.IsIconic(realHwnd)) NativeMethods.ShowWindow(realHwnd, NativeMethods.SW_RESTORE);
                    NativeMethods.SetForegroundWindow(realHwnd);
                }
            }

            if (_splashHwnd == IntPtr.Zero || _window == null || !_isSplashVisible)
            {
                FinalizeTeardown();
                return;
            }

            int exStyle = NativeMethods.GetWindowLong(_splashHwnd, NativeMethods.GWL_EXSTYLE);
            NativeMethods.SetWindowLong(_splashHwnd, NativeMethods.GWL_EXSTYLE, exStyle | NativeMethods.WS_EX_LAYERED);
            NativeMethods.SetLayeredWindowAttributes(_splashHwnd, 0, 255, NativeMethods.LWA_ALPHA);

            _fadeStart = DateTime.UtcNow;
            _fadeTimer = new DispatcherTimer();
            _fadeTimer.Interval = TimeSpan.FromMilliseconds(16);
            _fadeTimer.Tick += delegate
            {
                double progress = (DateTime.UtcNow - _fadeStart).TotalMilliseconds / 180.0;
                if (progress >= 1.0)
                {
                    _fadeTimer.Stop();
                    FinalizeTeardown();
                }
                else
                {
                    byte alpha = (byte)Math.Max(0, Math.Min(255, (int)Math.Round(255.0 * (1.0 - progress))));
                    NativeMethods.SetLayeredWindowAttributes(_splashHwnd, 0, alpha, NativeMethods.LWA_ALPHA);
                }
            };
            _fadeTimer.Start();
        }

        private void FinalizeTeardown()
        {
            UninstallWinEventHooks();
            try
            {
                if (_mediaElement != null)
                {
                    _mediaElement.Stop();
                    _mediaElement.Close();
                    _mediaElement.Source = null;
                }
            }
            catch { }
            try
            {
                if (_window != null) _window.Close();
            }
            catch { }
            try
            {
                if (Application.Current != null) Application.Current.Shutdown();
            }
            catch { }
        }

        private static Dictionary<string, object> GetDict(Dictionary<string, object> parent, string key)
        {
            if (parent == null || !parent.ContainsKey(key)) return new Dictionary<string, object>();
            Dictionary<string, object> d = parent[key] as Dictionary<string, object>;
            return d != null ? d : new Dictionary<string, object>();
        }

        private static bool GetBool(Dictionary<string, object> dict, string key, bool defVal)
        {
            if (dict == null || !dict.ContainsKey(key) || dict[key] == null) return defVal;
            object v = dict[key];
            if (v is bool) return (bool)v;
            bool b;
            return bool.TryParse(v.ToString(), out b) ? b : defVal;
        }

        private static int GetInt(Dictionary<string, object> dict, string key, int defVal)
        {
            if (dict == null || !dict.ContainsKey(key) || dict[key] == null) return defVal;
            try { return Convert.ToInt32(dict[key]); } catch { return defVal; }
        }

        private static double GetDouble(Dictionary<string, object> dict, string key, double defVal)
        {
            if (dict == null || !dict.ContainsKey(key) || dict[key] == null) return defVal;
            try { return Convert.ToDouble(dict[key]); } catch { return defVal; }
        }

        private static string GetString(Dictionary<string, object> dict, string key)
        {
            if (dict == null || !dict.ContainsKey(key) || dict[key] == null) return "";
            return dict[key].ToString();
        }
    }
}
