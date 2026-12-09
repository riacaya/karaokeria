// RiaKaraokeShell.cs - cangkang Windows (WebView2) untuk Ria Karaoke
// Memuat UI dari GitHub Pages: https://riacaya.github.io/karaokeria/
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace RiaKaraokeShell
{
    internal static class Program
    {
        internal const string AppUrl = "https://riacaya.github.io/karaokeria/";
        internal const string AppName = "Ria Karaoke";
        private static string _logFile;

        [STAThread]
        static void Main()
        {
            bool created;
            using (var mutex = new Mutex(true, "Local\\RiaKaraokeShell-SingleInstance", out created))
            {
                if (!created) return;
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                try
                {
                    string dir = Path.Combine(
                        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                        "RiaKaraoke");
                    Directory.CreateDirectory(dir);
                    _logFile = Path.Combine(dir, "ria-karaoke-shell.log");
                    Log("Ria Karaoke Shell start " + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"));
                    Application.Run(new MainForm());
                }
                catch (Exception ex)
                {
                    MessageBox.Show("Ria Karaoke gagal dimulai:\n" + ex.Message, AppName,
                        MessageBoxButtons.OK, MessageBoxIcon.Error);
                }
            }
        }

        internal static void Log(string message)
        {
            try
            {
                if (string.IsNullOrEmpty(_logFile)) return;
                File.AppendAllText(_logFile, DateTime.Now.ToString("HH:mm:ss") + "  " + message + Environment.NewLine);
            }
            catch { }
        }
    }

    internal class MainForm : Form
    {
        private WebView2 _web;

        public MainForm()
        {
            Text = "Ria Karaoke";
            Width = 1280;
            Height = 800;
            MinimumSize = new Size(880, 560);
            StartPosition = FormStartPosition.CenterScreen;
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
            Load += async delegate { await InitWeb(); };
            FormClosed += delegate
            {
                try { if (_web != null) _web.Dispose(); } catch { }
            };
        }

        private async System.Threading.Tasks.Task InitWeb()
        {
            try
            {
                string profile = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "RiaKaraoke", "WebView2");
                var options = new CoreWebView2EnvironmentOptions("--autoplay-policy=no-user-gesture-required");
                var env = await CoreWebView2Environment.CreateAsync(null, profile, options);

                _web = new WebView2();
                _web.Dock = DockStyle.Fill;
                Controls.Add(_web);
                await _web.EnsureCoreWebView2Async(env);

                var core = _web.CoreWebView2;
                core.Settings.IsStatusBarEnabled = false;
                core.Settings.AreDefaultContextMenusEnabled = true;
                core.Settings.IsWebMessageEnabled = true;
                core.Settings.AreDevToolsEnabled = true;
                core.Settings.AreBrowserAcceleratorKeysEnabled = true;

                core.PermissionRequested += delegate (object s, CoreWebView2PermissionRequestedEventArgs e)
                {
                    if (e.PermissionKind == CoreWebView2PermissionKind.Microphone ||
                        e.PermissionKind == CoreWebView2PermissionKind.Camera ||
                        e.PermissionKind == CoreWebView2PermissionKind.Notifications)
                    {
                        string uri = e.Uri ?? "";
                        if (uri.StartsWith("https://riacaya.github.io/", StringComparison.OrdinalIgnoreCase))
                        {
                            e.State = CoreWebView2PermissionState.Allow;
                            e.Handled = true;
                        }
                    }
                };

                core.NewWindowRequested += delegate (object s, CoreWebView2NewWindowRequestedEventArgs e)
                {
                    e.Handled = true;
                    string uri = e.Uri ?? "";
                    if (uri.StartsWith("https://riacaya.github.io/", StringComparison.OrdinalIgnoreCase))
                    {
                        _web.CoreWebView2.Navigate(uri);
                    }
                    else if (!string.IsNullOrEmpty(uri))
                    {
                        try { Process.Start(new ProcessStartInfo(uri) { UseShellExecute = true }); } catch { }
                    }
                };

                core.Navigate(Program.AppUrl);
                Program.Log("Navigate " + Program.AppUrl);
            }
            catch (Exception ex)
            {
                Program.Log("WebView2 init failed: " + ex.Message);
                MessageBox.Show(
                    "Runtime Microsoft Edge WebView2 tidak tersedia.\n\n" +
                    "Unduh dan pasang:\nhttps://developer.microsoft.com/microsoft-edge/webview2/\n\nDetail: " + ex.Message,
                    Program.AppName, MessageBoxButtons.OK, MessageBoxIcon.Error);
                Close();
            }
        }
    }
}
