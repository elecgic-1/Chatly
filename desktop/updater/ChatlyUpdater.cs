using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace ChatlyUpdater
{
    internal class UpdaterConfig
    {
        public string installerPath { get; set; }
        public string appExePath { get; set; }
        public string iconPath { get; set; }
        public string windowIconPath { get; set; }
        public int oldPid { get; set; }
        public bool isDark { get; set; }
        public string title { get; set; }
        public string subtitle { get; set; }
        public string statusClosing { get; set; }
        public string statusInstalling { get; set; }
        public string statusRelaunching { get; set; }
        public string statusError { get; set; }
        public string footer { get; set; }
        public string retryText { get; set; }
        public string closeText { get; set; }
    }

    internal static class UpdaterLogger
    {
        private static readonly object Sync = new object();
        private static readonly string LogPath = Path.Combine(Path.GetTempPath(), "chatly-updater.log");

        public static void Write(string message)
        {
            try
            {
                lock (Sync)
                {
                    string line = DateTime.UtcNow.ToString("o") + " [native] " + message + Environment.NewLine;
                    File.AppendAllText(LogPath, line, Encoding.UTF8);
                }
            }
            catch
            {
                // Ignore logging errors
            }
        }
    }

    internal class UpdaterForm : Form
    {
        [DllImport("user32.dll")]
        private static extern bool ReleaseCapture();

        [DllImport("user32.dll")]
        private static extern IntPtr SendMessage(IntPtr hWnd, int msg, int wParam, int lParam);

        [DllImport("user32.dll")]
        private static extern bool DestroyIcon(IntPtr handle);

        private const int WM_NCLBUTTONDOWN = 0xA1;
        private const int HT_CAPTION = 0x2;
        private const int WS_MINIMIZEBOX = 0x00020000;
        private const int CS_DROPSHADOW = 0x00020000;

        private readonly UpdaterConfig _cfg;
        private readonly string _uiDir;
        private readonly string _startedFlagPath;
        private readonly float _scale;
        private readonly Image _appIconImage;
        private readonly Icon _windowIcon;
        private readonly IntPtr _ownedHicon = IntPtr.Zero;
        private readonly System.Windows.Forms.Timer _uiTimer;

        private readonly RectangleF _minBtnRect;
        private readonly RectangleF _closeBtnRect;
        private readonly RectangleF _retryBtnRect;
        private bool _hoverMin;
        private bool _hoverClose;
        private bool _hoverRetry;

        private volatile string _phase = "closing";
        private volatile string _statusText;
        private volatile string _errorDetail = "";
        private volatile bool _workerRunning;
        private volatile bool _relaunchTriggered;
        private volatile bool _cleanupOnClose;

        private float _progress = 6f;
        private float _shimmerOffset = -0.3f;
        private DateTime _phaseStartedUtc = DateTime.UtcNow;

        // Palette
        private readonly Color _cardBg;
        private readonly Color _cardBorder;
        private readonly Color _titleColor;
        private readonly Color _subtitleColor;
        private readonly Color _statusColor;
        private readonly Color _trackBg;
        private readonly Color _footerColor;
        private readonly Color _accentColor;
        private readonly Color _accentLight;
        private readonly Color _iconBoxBg;
        private readonly Color _errorColor;
        private readonly Color _btnBg;
        private readonly Color _btnHoverBg;

        private int S(float px)
        {
            return (int)Math.Round(px * _scale);
        }

        private float SF(float px)
        {
            return px * _scale;
        }

        public UpdaterForm(UpdaterConfig cfg, string uiDir)
        {
            _cfg = cfg;
            _uiDir = uiDir;
            _startedFlagPath = Path.Combine(uiDir, "started.ok");

            using (Graphics g = CreateGraphics())
            {
                _scale = Math.Max(1.0f, Math.Min(2.5f, g.DpiX / 96f));
            }

            if (cfg.isDark)
            {
                _cardBg = Color.FromArgb(20, 20, 19);
                _cardBorder = Color.FromArgb(46, 46, 42);
                _titleColor = Color.FromArgb(245, 244, 240);
                _subtitleColor = Color.FromArgb(154, 154, 146);
                _statusColor = Color.FromArgb(204, 203, 196);
                _trackBg = Color.FromArgb(38, 38, 34);
                _footerColor = Color.FromArgb(127, 126, 119);
                _accentColor = Color.FromArgb(59, 130, 246);
                _accentLight = Color.FromArgb(96, 165, 250);
                _iconBoxBg = Color.FromArgb(28, 41, 68);
                _errorColor = Color.FromArgb(248, 113, 113);
                _btnBg = Color.FromArgb(36, 36, 33);
                _btnHoverBg = Color.FromArgb(48, 48, 44);
            }
            else
            {
                _cardBg = Color.FromArgb(255, 255, 255);
                _cardBorder = Color.FromArgb(218, 218, 212);
                _titleColor = Color.FromArgb(20, 20, 19);
                _subtitleColor = Color.FromArgb(110, 110, 104);
                _statusColor = Color.FromArgb(69, 69, 64);
                _trackBg = Color.FromArgb(234, 234, 229);
                _footerColor = Color.FromArgb(133, 132, 126);
                _accentColor = Color.FromArgb(37, 99, 235);
                _accentLight = Color.FromArgb(59, 130, 246);
                _iconBoxBg = Color.FromArgb(235, 242, 254);
                _errorColor = Color.FromArgb(220, 38, 38);
                _btnBg = Color.FromArgb(242, 242, 238);
                _btnHoverBg = Color.FromArgb(231, 231, 225);
            }

            _statusText = !string.IsNullOrWhiteSpace(cfg.statusClosing)
                ? cfg.statusClosing
                : "Closing EChatly...";

            if (!string.IsNullOrWhiteSpace(cfg.iconPath) && File.Exists(cfg.iconPath))
            {
                try
                {
                    byte[] bytes = File.ReadAllBytes(cfg.iconPath);
                    using (MemoryStream ms = new MemoryStream(bytes))
                    using (Image raw = Image.FromStream(ms))
                    {
                        _appIconImage = new Bitmap(raw);
                    }
                }
                catch
                {
                    _appIconImage = null;
                }
            }

            Text = !string.IsNullOrWhiteSpace(cfg.title) ? cfg.title : "Updating EChatly";
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.CenterScreen;
            ShowInTaskbar = true;
            TopMost = true;
            DoubleBuffered = true;
            AutoScaleMode = AutoScaleMode.None;
            ClientSize = new Size(S(424), S(196));
            BackColor = _cardBg;

            try
            {
                if (!string.IsNullOrWhiteSpace(cfg.windowIconPath) && File.Exists(cfg.windowIconPath))
                {
                    byte[] icoBytes = File.ReadAllBytes(cfg.windowIconPath);
                    using (MemoryStream msIco = new MemoryStream(icoBytes))
                    {
                        _windowIcon = new Icon(msIco);
                    }
                    Icon = _windowIcon;
                }
                else
                {
                    string selfExe = Application.ExecutablePath;
                    if (!string.IsNullOrEmpty(selfExe) && File.Exists(selfExe))
                    {
                        _windowIcon = Icon.ExtractAssociatedIcon(selfExe);
                        if (_windowIcon != null) Icon = _windowIcon;
                    }
                    if (_windowIcon == null && _appIconImage != null)
                    {
                        using (Bitmap bmp = new Bitmap(_appIconImage, new Size(64, 64)))
                        {
                            _ownedHicon = bmp.GetHicon();
                            _windowIcon = Icon.FromHandle(_ownedHicon);
                            Icon = _windowIcon;
                        }
                    }
                }
            }
            catch
            {
                // Ignore icon loading errors
            }

            _minBtnRect = new RectangleF(ClientSize.Width - S(12) - S(28), S(10), S(28), S(28));
            _closeBtnRect = new RectangleF(ClientSize.Width - S(24) - S(92), ClientSize.Height - S(20) - S(30), S(92), S(30));
            _retryBtnRect = new RectangleF(_closeBtnRect.Left - S(10) - S(98), _closeBtnRect.Top, S(98), S(30));

            ApplyRoundedRegion();
            CenterOnPrimaryScreen();

            _uiTimer = new System.Windows.Forms.Timer();
            _uiTimer.Interval = 40;
            _uiTimer.Tick += OnUiTick;
        }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.Style |= WS_MINIMIZEBOX;
                cp.ClassStyle |= CS_DROPSHADOW;
                return cp;
            }
        }

        private void CenterOnPrimaryScreen()
        {
            try
            {
                Rectangle area = Screen.PrimaryScreen.WorkingArea;
                int x = area.Left + (area.Width - Width) / 2;
                int y = area.Top + (area.Height - Height) / 2;
                Location = new Point(Math.Max(area.Left, x), Math.Max(area.Top, y));
            }
            catch
            {
                CenterToScreen();
            }
        }

        protected override void OnLoad(EventArgs e)
        {
            base.OnLoad(e);
            CenterOnPrimaryScreen();
        }

        private void ApplyRoundedRegion()
        {
            using (GraphicsPath path = CreateRoundedRect(new RectangleF(0, 0, Width, Height), SF(16)))
            {
                Region = new Region(path);
            }
        }

        protected override void OnShown(EventArgs e)
        {
            base.OnShown(e);
            try
            {
                File.WriteAllText(_startedFlagPath, "ok", Encoding.UTF8);
                UpdaterLogger.Write("Window shown and started.ok written");
            }
            catch (Exception ex)
            {
                UpdaterLogger.Write("Failed to write started.ok: " + ex.Message);
            }

            try
            {
                BringToFront();
                Activate();
            }
            catch
            {
                // Ignore activation errors
            }

            _uiTimer.Start();
            StartUpdateWorker();
        }

        private void StartUpdateWorker()
        {
            if (_workerRunning) return;
            _workerRunning = true;
            _phase = "closing";
            _phaseStartedUtc = DateTime.UtcNow;
            _statusText = !string.IsNullOrWhiteSpace(_cfg.statusClosing)
                ? _cfg.statusClosing
                : "Closing EChatly...";
            _errorDetail = "";

            Thread worker = new Thread(RunUpdatePipeline);
            worker.IsBackground = true;
            worker.Start();
        }

        private void RunUpdatePipeline()
        {
            try
            {
                UpdaterLogger.Write(
                    "Pipeline start: oldPid=" + _cfg.oldPid +
                    ", installer=" + _cfg.installerPath +
                    ", appExe=" + _cfg.appExePath
                );

                if (string.IsNullOrWhiteSpace(_cfg.installerPath) || !File.Exists(_cfg.installerPath))
                {
                    EnterError("Installer file not found.");
                    return;
                }

                // Phase 1: wait for old Chatly process (and helpers matching appExePath) to exit cleanly
                WaitForAppToExit();

                // Small settle pause so Windows releases file handles on app.asar / Chatly.exe
                Thread.Sleep(450);

                // Phase 2: launch NSIS silent installer (--updated /S --force-run)
                _phase = "installing";
                _phaseStartedUtc = DateTime.UtcNow;
                _statusText = !string.IsNullOrWhiteSpace(_cfg.statusInstalling)
                    ? _cfg.statusInstalling
                    : "Installing new version...";

                Process installerProc = StartInstaller(_cfg.installerPath);
                if (installerProc == null)
                {
                    EnterError("Could not start the installer package.");
                    return;
                }

                int exitCode = 0;
                try
                {
                    installerProc.WaitForExit();
                    exitCode = installerProc.ExitCode;
                }
                catch (Exception ex)
                {
                    UpdaterLogger.Write("WaitForExit exception: " + ex.Message);
                    exitCode = -1;
                }
                finally
                {
                    try { installerProc.Dispose(); } catch { }
                }

                UpdaterLogger.Write("Installer exited with code " + exitCode);

                // Check if installer failed AND app did not relaunch
                if (exitCode != 0 && exitCode != -1 && !IsNewAppRunning())
                {
                    EnterError("Installer exited with code " + exitCode + ".");
                    return;
                }

                // Phase 3: verify relaunch or start Chatly manually
                _phase = "relaunching";
                _phaseStartedUtc = DateTime.UtcNow;
                _statusText = !string.IsNullOrWhiteSpace(_cfg.statusRelaunching)
                    ? _cfg.statusRelaunching
                    : "Restarting EChatly...";

                DateTime relaunchStart = DateTime.UtcNow;
                bool seenRunning = false;
                while ((DateTime.UtcNow - relaunchStart).TotalMilliseconds < 4200)
                {
                    if (IsNewAppRunning())
                    {
                        seenRunning = true;
                        break;
                    }
                    if (!_relaunchTriggered && (DateTime.UtcNow - relaunchStart).TotalMilliseconds >= 1800)
                    {
                        _relaunchTriggered = true;
                        TryRelaunchApp();
                    }
                    Thread.Sleep(250);
                }

                UpdaterLogger.Write("Relaunch check finished: seenRunning=" + seenRunning);
                CleanupInstallerAndLog(true);
                _cleanupOnClose = true;
                Thread.Sleep(seenRunning ? 600 : 800);

                _phase = "done";
                if (!IsDisposed && IsHandleCreated)
                {
                    try
                    {
                        BeginInvoke((Action)(() =>
                        {
                            _uiTimer.Stop();
                            Close();
                        }));
                    }
                    catch
                    {
                        // Form may have closed concurrently
                    }
                }
            }
            catch (Exception ex)
            {
                UpdaterLogger.Write("Pipeline crash: " + ex.ToString());
                EnterError(ex.Message);
            }
            finally
            {
                _workerRunning = false;
            }
        }

        private void WaitForAppToExit()
        {
            DateTime deadline = DateTime.UtcNow.AddSeconds(10);
            string targetExeNorm = NormalizePath(_cfg.appExePath);

            while (DateTime.UtcNow < deadline)
            {
                bool anyAlive = false;

                if (_cfg.oldPid > 0)
                {
                    try
                    {
                        Process p = Process.GetProcessById(_cfg.oldPid);
                        if (p != null && !p.HasExited)
                        {
                            anyAlive = true;
                        }
                        if (p != null) p.Dispose();
                    }
                    catch
                    {
                        // Already exited
                    }
                }

                if (!anyAlive && !string.IsNullOrEmpty(targetExeNorm))
                {
                    string procName = Path.GetFileNameWithoutExtension(targetExeNorm);
                    try
                    {
                        Process[] matches = Process.GetProcessesByName(procName);
                        foreach (Process m in matches)
                        {
                            try
                            {
                                string path = NormalizePath(SafeMainModulePath(m));
                                if (!string.IsNullOrEmpty(path) && path == targetExeNorm)
                                {
                                    anyAlive = true;
                                }
                            }
                            finally
                            {
                                m.Dispose();
                            }
                        }
                    }
                    catch
                    {
                        // Ignore enumeration errors
                    }
                }

                if (!anyAlive)
                {
                    UpdaterLogger.Write("Old app exited cleanly");
                    return;
                }

                Thread.Sleep(200);
            }

            UpdaterLogger.Write("Timed out waiting for old app exit, proceeding");
        }

        private Process StartInstaller(string exePath)
        {
            const string args = "--updated /S --force-run";
            string workDir = Path.GetDirectoryName(exePath) ?? Path.GetTempPath();

            try
            {
                UpdaterLogger.Write("Starting installer directly: " + exePath + " " + args);
                ProcessStartInfo psi = new ProcessStartInfo
                {
                    FileName = exePath,
                    Arguments = args,
                    WorkingDirectory = workDir,
                    UseShellExecute = false,
                    CreateNoWindow = true
                };
                return Process.Start(psi);
            }
            catch (Exception ex)
            {
                UpdaterLogger.Write("Direct start failed (" + ex.Message + "), retrying via ShellExecute");
                try
                {
                    ProcessStartInfo psiFallback = new ProcessStartInfo
                    {
                        FileName = exePath,
                        Arguments = args,
                        WorkingDirectory = workDir,
                        UseShellExecute = true
                    };
                    return Process.Start(psiFallback);
                }
                catch (Exception ex2)
                {
                    UpdaterLogger.Write("ShellExecute start failed: " + ex2.Message);
                    return null;
                }
            }
        }

        private bool IsNewAppRunning()
        {
            string exePath = _cfg.appExePath;
            string procName = !string.IsNullOrWhiteSpace(exePath)
                ? Path.GetFileNameWithoutExtension(exePath)
                : "EChatly";
            try
            {
                Process[] procs = Process.GetProcessesByName(procName);
                bool found = false;
                foreach (Process p in procs)
                {
                    try
                    {
                        if (p.Id != _cfg.oldPid)
                        {
                            found = true;
                        }
                    }
                    finally
                    {
                        p.Dispose();
                    }
                }
                return found;
            }
            catch
            {
                return false;
            }
        }

        private void TryRelaunchApp()
        {
            string exePath = _cfg.appExePath;
            if (string.IsNullOrWhiteSpace(exePath) || !File.Exists(exePath))
            {
                UpdaterLogger.Write("Cannot relaunch; appExePath missing: " + exePath);
                return;
            }
            try
            {
                UpdaterLogger.Write("Relaunching app manually: " + exePath);
                ProcessStartInfo psi = new ProcessStartInfo
                {
                    FileName = exePath,
                    WorkingDirectory = Path.GetDirectoryName(exePath) ?? "",
                    UseShellExecute = true
                };
                Process.Start(psi);
            }
            catch (Exception ex)
            {
                UpdaterLogger.Write("Manual relaunch failed: " + ex.Message);
            }
        }

        private void EnterError(string detail)
        {
            _errorDetail = detail ?? "";
            _statusText = !string.IsNullOrWhiteSpace(_cfg.statusError)
                ? _cfg.statusError
                : "Update could not be completed.";
            _phase = "error";
            _phaseStartedUtc = DateTime.UtcNow;
            UpdaterLogger.Write("Entered error phase: " + _errorDetail);
        }

        private static string SafeMainModulePath(Process p)
        {
            try
            {
                return p.MainModule != null ? p.MainModule.FileName : "";
            }
            catch
            {
                return "";
            }
        }

        private static string NormalizePath(string raw)
        {
            if (string.IsNullOrWhiteSpace(raw)) return "";
            try
            {
                return Path.GetFullPath(raw.Trim()).ToLowerInvariant();
            }
            catch
            {
                return raw.Trim().ToLowerInvariant();
            }
        }

        private void OnUiTick(object sender, EventArgs e)
        {
            string phase = _phase;

            if (phase == "closing")
            {
                if (_progress < 18f) _progress = Math.Min(18f, _progress + 0.45f);
            }
            else if (phase == "installing")
            {
                float remaining = 92f - _progress;
                if (remaining > 0.15f)
                {
                    _progress += Math.Max(0.08f, remaining * 0.018f);
                }
            }
            else if (phase == "relaunching" || phase == "done")
            {
                _progress = 100f;
            }

            _shimmerOffset += 0.022f;
            if (_shimmerOffset > 1.3f) _shimmerOffset = -0.35f;

            Invalidate();
        }

        protected override void OnMouseDown(MouseEventArgs e)
        {
            base.OnMouseDown(e);
            if (e.Button != MouseButtons.Left) return;

            if (_minBtnRect.Contains(e.Location))
            {
                WindowState = FormWindowState.Minimized;
                return;
            }

            if (_phase == "error")
            {
                if (_closeBtnRect.Contains(e.Location))
                {
                    _cleanupOnClose = true;
                    CleanupInstallerAndLog(true);
                    Close();
                    return;
                }
                if (CanRetry() && _retryBtnRect.Contains(e.Location))
                {
                    _progress = 6f;
                    StartUpdateWorker();
                    Invalidate();
                    return;
                }
            }

            ReleaseCapture();
            SendMessage(Handle, WM_NCLBUTTONDOWN, HT_CAPTION, 0);
        }

        protected override void OnMouseMove(MouseEventArgs e)
        {
            base.OnMouseMove(e);
            bool m = _minBtnRect.Contains(e.Location);
            bool c = _phase == "error" && _closeBtnRect.Contains(e.Location);
            bool r = _phase == "error" && CanRetry() && _retryBtnRect.Contains(e.Location);
            if (m != _hoverMin || c != _hoverClose || r != _hoverRetry)
            {
                _hoverMin = m;
                _hoverClose = c;
                _hoverRetry = r;
                Cursor = (m || c || r) ? Cursors.Hand : Cursors.Default;
                Invalidate();
            }
        }

        protected override void OnMouseLeave(EventArgs e)
        {
            base.OnMouseLeave(e);
            if (_hoverMin || _hoverClose || _hoverRetry)
            {
                _hoverMin = false;
                _hoverClose = false;
                _hoverRetry = false;
                Cursor = Cursors.Default;
                Invalidate();
            }
        }

        private bool CanRetry()
        {
            return !string.IsNullOrWhiteSpace(_cfg.installerPath) && File.Exists(_cfg.installerPath);
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            Graphics g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.TextRenderingHint = TextRenderingHint.ClearTypeGridFit;
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;

            g.Clear(_cardBg);

            // Outer border
            using (GraphicsPath borderPath = CreateRoundedRect(new RectangleF(0.5f, 0.5f, Width - 1f, Height - 1f), SF(15.5f)))
            using (Pen borderPen = new Pen(_cardBorder, Math.Max(1f, SF(1.1f))))
            {
                g.DrawPath(borderPen, borderPath);
            }

            float padX = SF(24);
            float headerY = SF(22);

            // Icon container
            RectangleF iconBox = new RectangleF(padX, headerY, SF(44), SF(44));
            using (GraphicsPath iconPath = CreateRoundedRect(iconBox, SF(12)))
            using (SolidBrush iconBg = new SolidBrush(_iconBoxBg))
            {
                g.FillPath(iconBg, iconPath);
            }

            if (_appIconImage != null)
            {
                float inset = SF(5);
                g.DrawImage(_appIconImage, iconBox.X + inset, iconBox.Y + inset, iconBox.Width - inset * 2, iconBox.Height - inset * 2);
            }
            else
            {
                using (Font iconFont = new Font("Segoe UI", 18f, FontStyle.Bold, GraphicsUnit.Point))
                using (SolidBrush iconBrush = new SolidBrush(_accentColor))
                using (StringFormat center = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center })
                {
                    g.DrawString("C", iconFont, iconBrush, iconBox, center);
                }
            }

            // Top-right minimize button (-)
            if (_hoverMin)
            {
                using (GraphicsPath minBgPath = CreateRoundedRect(_minBtnRect, SF(7)))
                using (SolidBrush minBgBrush = new SolidBrush(_btnHoverBg))
                {
                    g.FillPath(minBgBrush, minBgPath);
                }
            }
            float minLineW = SF(11);
            float minLineX = _minBtnRect.X + (_minBtnRect.Width - minLineW) / 2f;
            float minLineY = _minBtnRect.Y + _minBtnRect.Height / 2f;
            using (Pen minPen = new Pen(_hoverMin ? _titleColor : _subtitleColor, Math.Max(1.5f, SF(1.6f))))
            {
                minPen.StartCap = LineCap.Round;
                minPen.EndCap = LineCap.Round;
                g.DrawLine(minPen, minLineX, minLineY, minLineX + minLineW, minLineY);
            }

            // Title & subtitle
            float textX = iconBox.Right + SF(14);
            float textWidth = Math.Max(SF(40), _minBtnRect.Left - textX - SF(8));
            bool hasSubtitle = !string.IsNullOrWhiteSpace(_cfg.subtitle);

            using (Font titleFont = new Font("Segoe UI", 12.25f, FontStyle.Bold, GraphicsUnit.Point))
            using (SolidBrush titleBrush = new SolidBrush(_titleColor))
            using (StringFormat sfTrim = new StringFormat { Trimming = StringTrimming.EllipsisCharacter, FormatFlags = StringFormatFlags.NoWrap })
            {
                float titleY = hasSubtitle ? headerY + SF(2) : headerY + SF(10);
                g.DrawString(
                    !string.IsNullOrWhiteSpace(_cfg.title) ? _cfg.title : "Updating EChatly",
                    titleFont,
                    titleBrush,
                    new RectangleF(textX, titleY, textWidth, SF(24)),
                    sfTrim
                );
            }

            if (hasSubtitle)
            {
                using (Font subFont = new Font("Consolas", 9.25f, FontStyle.Regular, GraphicsUnit.Point))
                using (SolidBrush subBrush = new SolidBrush(_subtitleColor))
                using (StringFormat sfTrim = new StringFormat { Trimming = StringTrimming.EllipsisCharacter, FormatFlags = StringFormatFlags.NoWrap })
                {
                    g.DrawString(
                        _cfg.subtitle,
                        subFont,
                        subBrush,
                        new RectangleF(textX, headerY + SF(25), textWidth, SF(18)),
                        sfTrim
                    );
                }
            }

            // Status row + percentage
            float statusY = SF(90);
            bool isError = _phase == "error";
            Color statusCol = isError ? _errorColor : _statusColor;

            using (Font statusFont = new Font("Segoe UI", 9.5f, FontStyle.Regular, GraphicsUnit.Point))
            using (SolidBrush statusBrush = new SolidBrush(statusCol))
            using (StringFormat sfTrim = new StringFormat { Trimming = StringTrimming.EllipsisCharacter, FormatFlags = StringFormatFlags.NoWrap })
            {
                float pctReserve = isError ? 0f : SF(52);
                g.DrawString(
                    _statusText ?? "",
                    statusFont,
                    statusBrush,
                    new RectangleF(padX, statusY, Width - padX * 2 - pctReserve, SF(20)),
                    sfTrim
                );
            }

            if (!isError)
            {
                string pctLabel = ((int)Math.Round(Math.Max(0f, Math.Min(100f, _progress)))) + "%";
                using (Font pctFont = new Font("Consolas", 9.5f, FontStyle.Bold, GraphicsUnit.Point))
                using (SolidBrush pctBrush = new SolidBrush(_accentColor))
                using (StringFormat sfRight = new StringFormat { Alignment = StringAlignment.Far, FormatFlags = StringFormatFlags.NoWrap })
                {
                    g.DrawString(pctLabel, pctFont, pctBrush, new RectangleF(Width - padX - SF(56), statusY, SF(56), SF(20)), sfRight);
                }
            }

            if (isError)
            {
                // Error detail line
                if (!string.IsNullOrWhiteSpace(_errorDetail))
                {
                    using (Font detailFont = new Font("Segoe UI", 8.5f, FontStyle.Regular, GraphicsUnit.Point))
                    using (SolidBrush detailBrush = new SolidBrush(_footerColor))
                    using (StringFormat sfTrim = new StringFormat { Trimming = StringTrimming.EllipsisCharacter })
                    {
                        g.DrawString(
                            _errorDetail,
                            detailFont,
                            detailBrush,
                            new RectangleF(padX, SF(116), Width - padX * 2, SF(30)),
                            sfTrim
                        );
                    }
                }

                // Action buttons
                if (CanRetry())
                {
                    DrawButton(g, _retryBtnRect, !string.IsNullOrWhiteSpace(_cfg.retryText) ? _cfg.retryText : "Retry", true, _hoverRetry);
                }
                DrawButton(g, _closeBtnRect, !string.IsNullOrWhiteSpace(_cfg.closeText) ? _cfg.closeText : "Close", false, _hoverClose);
            }
            else
            {
                // Progress track
                float barY = SF(118);
                float barW = Width - padX * 2;
                float barH = SF(8);
                RectangleF trackRect = new RectangleF(padX, barY, barW, barH);
                using (GraphicsPath trackPath = CreateRoundedRect(trackRect, barH / 2f))
                using (SolidBrush trackBrush = new SolidBrush(_trackBg))
                {
                    g.FillPath(trackBrush, trackPath);
                }

                // Progress fill with gradient + subtle shimmer
                float pctClamped = Math.Max(4f, Math.Min(100f, _progress));
                float fillW = Math.Max(barH, barW * (pctClamped / 100f));
                RectangleF fillRect = new RectangleF(padX, barY, fillW, barH);
                using (GraphicsPath fillPath = CreateRoundedRect(fillRect, barH / 2f))
                using (LinearGradientBrush fillBrush = new LinearGradientBrush(fillRect, _accentColor, _accentLight, LinearGradientMode.Horizontal))
                {
                    g.FillPath(fillBrush, fillPath);

                    if (_phase == "installing" || _phase == "closing")
                    {
                        GraphicsState clipState = g.Save();
                        g.SetClip(fillPath);
                        float shimmerW = Math.Max(SF(36), barW * 0.22f);
                        float shimmerX = padX + (_shimmerOffset * fillW);
                        RectangleF shimmerRect = new RectangleF(shimmerX, barY, shimmerW, barH);
                        using (LinearGradientBrush shimmer = new LinearGradientBrush(
                            shimmerRect,
                            Color.FromArgb(0, 255, 255, 255),
                            Color.FromArgb(95, 255, 255, 255),
                            LinearGradientMode.Horizontal))
                        {
                            ColorBlend blend = new ColorBlend
                            {
                                Positions = new[] { 0f, 0.5f, 1f },
                                Colors = new[]
                                {
                                    Color.FromArgb(0, 255, 255, 255),
                                    Color.FromArgb(100, 255, 255, 255),
                                    Color.FromArgb(0, 255, 255, 255)
                                }
                            };
                            shimmer.InterpolationColors = blend;
                            g.FillRectangle(shimmer, shimmerRect);
                        }
                        g.Restore(clipState);
                    }
                }

                // Footer text
                using (Font footerFont = new Font("Segoe UI", 8.75f, FontStyle.Regular, GraphicsUnit.Point))
                using (SolidBrush footerBrush = new SolidBrush(_footerColor))
                using (StringFormat sfTrim = new StringFormat { Trimming = StringTrimming.EllipsisCharacter, FormatFlags = StringFormatFlags.NoWrap })
                {
                    g.DrawString(
                        !string.IsNullOrWhiteSpace(_cfg.footer) ? _cfg.footer : "Please wait a moment. EChatly will reopen automatically.",
                        footerFont,
                        footerBrush,
                        new RectangleF(padX, SF(148), Width - padX * 2, SF(22)),
                        sfTrim
                    );
                }
            }
        }

        private void DrawButton(Graphics g, RectangleF rect, string label, bool primary, bool hover)
        {
            Color bg = primary
                ? (hover ? Color.FromArgb(29, 78, 216) : _accentColor)
                : (hover ? _btnHoverBg : _btnBg);
            Color fg = primary ? Color.White : _titleColor;

            using (GraphicsPath path = CreateRoundedRect(rect, SF(8)))
            using (SolidBrush bgBrush = new SolidBrush(bg))
            {
                g.FillPath(bgBrush, path);
                if (!primary)
                {
                    using (Pen pen = new Pen(_cardBorder, 1f))
                    {
                        g.DrawPath(pen, path);
                    }
                }
            }

            using (Font btnFont = new Font("Segoe UI", 8.75f, FontStyle.Bold, GraphicsUnit.Point))
            using (SolidBrush fgBrush = new SolidBrush(fg))
            using (StringFormat center = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center })
            {
                g.DrawString(label, btnFont, fgBrush, rect, center);
            }
        }

        private static GraphicsPath CreateRoundedRect(RectangleF bounds, float radius)
        {
            float d = radius * 2f;
            GraphicsPath path = new GraphicsPath();
            if (radius <= 0f)
            {
                path.AddRectangle(bounds);
                return path;
            }
            path.AddArc(bounds.X, bounds.Y, d, d, 180, 90);
            path.AddArc(bounds.Right - d, bounds.Y, d, d, 270, 90);
            path.AddArc(bounds.Right - d, bounds.Bottom - d, d, d, 0, 90);
            path.AddArc(bounds.X, bounds.Bottom - d, d, d, 90, 90);
            path.CloseFigure();
            return path;
        }

        private void CleanupInstallerAndLog(bool deleteLog)
        {
            string tempRoot = NormalizePath(Path.GetTempPath());

            if (!string.IsNullOrWhiteSpace(_cfg.installerPath))
            {
                string targetNorm = NormalizePath(_cfg.installerPath);
                if (!string.IsNullOrEmpty(targetNorm) && targetNorm.StartsWith(tempRoot))
                {
                    for (int attempt = 0; attempt < 6; attempt++)
                    {
                        try
                        {
                            if (!File.Exists(_cfg.installerPath)) break;
                            File.SetAttributes(_cfg.installerPath, FileAttributes.Normal);
                            File.Delete(_cfg.installerPath);
                            break;
                        }
                        catch
                        {
                            Thread.Sleep(350);
                        }
                    }
                }
            }

            try
            {
                string[] leftoverInstallers = Directory.GetFiles(Path.GetTempPath(), "Chatly-Setup-Update-*.exe");
                foreach (string f in leftoverInstallers)
                {
                    try
                    {
                        File.SetAttributes(f, FileAttributes.Normal);
                        File.Delete(f);
                    }
                    catch { }
                }
            }
            catch { }

            if (!string.IsNullOrWhiteSpace(_uiDir) && Directory.Exists(_uiDir))
            {
                string[] tempAssets = new[] { "config.json", "started.ok", "icon.png", "app.ico", "updater-window.ps1" };
                foreach (string name in tempAssets)
                {
                    try
                    {
                        string p = Path.Combine(_uiDir, name);
                        if (File.Exists(p))
                        {
                            File.SetAttributes(p, FileAttributes.Normal);
                            File.Delete(p);
                        }
                    }
                    catch { }
                }
            }

            if (deleteLog)
            {
                try
                {
                    string logPath = Path.Combine(Path.GetTempPath(), "chatly-updater.log");
                    if (File.Exists(logPath))
                    {
                        File.Delete(logPath);
                    }
                }
                catch { }
            }
        }

        private void ScheduleSelfCleanup()
        {
            try
            {
                string selfExe = Application.ExecutablePath ?? "";
                string tempRoot = NormalizePath(Path.GetTempPath());
                string uiDirNorm = NormalizePath(_uiDir);
                bool validUiDir = !string.IsNullOrEmpty(uiDirNorm)
                    && uiDirNorm.StartsWith(tempRoot)
                    && uiDirNorm.EndsWith("chatly-update-ui");

                if (!validUiDir) return;

                string cmdParts = "ping 127.0.0.1 -n 3 > nul";
                if (!string.IsNullOrWhiteSpace(_cfg.installerPath) && NormalizePath(_cfg.installerPath).StartsWith(tempRoot))
                {
                    cmdParts += " & del /f /q \"" + _cfg.installerPath.Replace("\"", "") + "\"";
                }
                if (!string.IsNullOrWhiteSpace(selfExe) && NormalizePath(selfExe).StartsWith(uiDirNorm))
                {
                    cmdParts += " & del /f /q \"" + selfExe.Replace("\"", "") + "\"";
                }
                cmdParts += " & rmdir /s /q \"" + _uiDir.Replace("\"", "") + "\"";
                string logPath = Path.Combine(Path.GetTempPath(), "chatly-updater.log");
                cmdParts += " & del /f /q \"" + logPath.Replace("\"", "") + "\"";

                ProcessStartInfo psi = new ProcessStartInfo
                {
                    FileName = "cmd.exe",
                    Arguments = "/c " + cmdParts,
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    WindowStyle = ProcessWindowStyle.Hidden
                };
                Process.Start(psi);
            }
            catch
            {
                // Best-effort self cleanup
            }
        }

        protected override void OnFormClosed(FormClosedEventArgs e)
        {
            if (_cleanupOnClose)
            {
                ScheduleSelfCleanup();
            }
            base.OnFormClosed(e);
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                try { _uiTimer.Stop(); } catch { }
                _uiTimer.Dispose();
                if (_appIconImage != null) _appIconImage.Dispose();
                if (_windowIcon != null) _windowIcon.Dispose();
                if (_ownedHicon != IntPtr.Zero)
                {
                    try { DestroyIcon(_ownedHicon); } catch { }
                }
            }
            base.Dispose(disposing);
        }
    }

    internal static class Program
    {
        [DllImport("user32.dll")]
        private static extern bool SetProcessDPIAware();

        [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
        private static extern int SetCurrentProcessExplicitAppUserModelID(string appId);

        [STAThread]
        private static int Main(string[] args)
        {
            try { SetProcessDPIAware(); } catch { }
            try { SetCurrentProcessExplicitAppUserModelID("com.chatly.desktop.updater"); } catch { }

            string configPath = null;
            for (int i = 0; i < args.Length; i++)
            {
                if (string.Equals(args[i], "--config", StringComparison.OrdinalIgnoreCase) && i + 1 < args.Length)
                {
                    configPath = args[i + 1];
                    break;
                }
                if (configPath == null && File.Exists(args[i]))
                {
                    configPath = args[i];
                }
            }

            if (string.IsNullOrWhiteSpace(configPath) || !File.Exists(configPath))
            {
                UpdaterLogger.Write("Config file missing: " + (configPath ?? "(null)"));
                return 1;
            }

            UpdaterConfig cfg;
            try
            {
                string raw = File.ReadAllText(configPath, Encoding.UTF8);
                JavaScriptSerializer ser = new JavaScriptSerializer();
                cfg = ser.Deserialize<UpdaterConfig>(raw);
            }
            catch (Exception ex)
            {
                UpdaterLogger.Write("Config parse failed: " + ex.Message);
                return 1;
            }

            if (cfg == null)
            {
                UpdaterLogger.Write("Config deserialized to null");
                return 1;
            }

            string uiDir = Path.GetDirectoryName(Path.GetFullPath(configPath)) ?? Path.GetTempPath();

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new UpdaterForm(cfg, uiDir));
            return 0;
        }
    }
}
