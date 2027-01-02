// RiaKaraokeShell.cs - cangkang Windows (WebView2) untuk Ria Karaoke
// Memuat UI lokal (folder web) atau GitHub Pages, dan menyediakan bridge LAN.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Net.WebSockets;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Windows.Devices.Enumeration;
using Windows.Devices.WiFiDirect;
using Windows.Networking;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace RiaKaraokeShell
{
    internal static class Program
    {
        internal const string AppUrl = "https://riacaya.github.io/karaokeria/";
        internal const string AppName = "Ria Karaoke";
        internal const int LanPort = 8765;
        private static string _logFile;

        [STAThread]
        static void Main(string[] args)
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
                    Log("start " + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"));
                    Application.Run(new MainForm());
                }
                catch (Exception ex)
                {
                    Log("fatal: " + ex);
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

    [ComVisible(true)]
    [ClassInterface(ClassInterfaceType.AutoDual)]
    public class LanHost
    {
        private readonly MainForm _form;
        public LanHost(MainForm form) { _form = form; }
        public string available() { return "true"; }
        public string startServer(string roomCode) { return _form.StartServer(roomCode); }
        public string send(string message) { return _form.SendToPeer(message) ? "true" : "false"; }
        public string discover() { return _form.Discover() ? "true" : "false"; }
        public string stopDiscovery() { _form.StopDiscovery(); return "true"; }
        public string connect(string host, int port) { return _form.ConnectPeer(host, port) ? "true" : "false"; }
        public string stop() { _form.StopLan(); return "true"; }
        public string startWifiDirect(string role) { return _form.StartWifiDirect(role) ? "true" : "false"; }
        public string stopWifiDirect() { _form.StopWifiDirect(); return "true"; }
        public string openSoundSettings() { _form.OpenSoundSettings(); return "true"; }
        public string openVolumeMixer() { _form.OpenVolumeMixer(); return "true"; }
    }

    public class MainForm : Form
    {
        private WebView2 _web;
        private LanServer _lan;
        private ClientWebSocket _client;
        private const int DiscoveryPort = 8766;
        private volatile bool _broadcasting = false;
        private volatile bool _discovering = false;
        private Thread _broadcastThread;
        private Thread _discoveryThread;
        private UdpClient _broadcastUdp;
        private UdpClient _discoveryUdp;

        /* Wi-Fi Direct native P2P; transport lokal tetap LAN + WebRTC, PeerJS/TURN di web fallback. */
        private WiFiDirectAdvertisementPublisher _wifiDirectPublisher;
        private WiFiDirectConnectionListener _wifiDirectListener;
        private WiFiDirectDevice _wifiDirectDevice;
        private volatile bool _wifiDirectActive = false;
        private volatile string _wifiDirectRole = "";

        public MainForm()
        {
            Text = Program.AppName;
            Width = 1280;
            Height = 800;
            MinimumSize = new Size(880, 560);
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.FromArgb(20, 17, 15);
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
            _web = new WebView2();
            _web.Dock = DockStyle.Fill;
            Controls.Add(_web);
            Load += async delegate { await InitWeb(); };
            FormClosed += delegate { StopLan(); try { if (_web != null) _web.Dispose(); } catch { } };
        }

        private async Task InitWeb()
        {
            try
            {
                string profile = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "RiaKaraoke", "WebView2");
                var options = new CoreWebView2EnvironmentOptions("--autoplay-policy=no-user-gesture-required");
                var env = await CoreWebView2Environment.CreateAsync(null, profile, options);
                await _web.EnsureCoreWebView2Async(env);

                var core = _web.CoreWebView2;
                core.AddHostObjectToScript("RKLAN", new LanHost(this));
                await core.AddScriptToExecuteOnDocumentCreatedAsync(ShimJs);
                core.Settings.IsStatusBarEnabled = false;
                core.Settings.AreDefaultContextMenusEnabled = true;
                core.Settings.IsWebMessageEnabled = true;
                core.Settings.AreDevToolsEnabled = true;

                core.PermissionRequested += delegate (object s, CoreWebView2PermissionRequestedEventArgs e)
                {
                    if (e.PermissionKind == CoreWebView2PermissionKind.Microphone ||
                        e.PermissionKind == CoreWebView2PermissionKind.Camera ||
                        e.PermissionKind == CoreWebView2PermissionKind.Notifications)
                    {
                        e.State = CoreWebView2PermissionState.Allow;
                        e.Handled = true;
                    }
                };
                core.NewWindowRequested += delegate (object s, CoreWebView2NewWindowRequestedEventArgs e)
                {
                    e.Handled = true;
                    string uri = e.Uri ?? "";
                    if (!string.IsNullOrEmpty(uri))
                    {
                        try { Process.Start(new ProcessStartInfo(uri) { UseShellExecute = true }); } catch { }
                    }
                };

                string localWeb = Path.Combine(Path.GetDirectoryName(Application.ExecutablePath) ?? ".", "web", "index.html");
                if (File.Exists(localWeb))
                {
                    string webRoot = Path.GetDirectoryName(localWeb);
                    core.SetVirtualHostNameToFolderMapping("app.local", webRoot, CoreWebView2HostResourceAccessKind.Allow);
                    Program.Log("load local web: " + localWeb);
                    core.Navigate("https://app.local/index.html");
                }
                else
                {
                    core.Navigate(Program.AppUrl);
                }
            }
            catch (Exception ex)
            {
                Program.Log("init failed: " + ex);
                MessageBox.Show(
                    "Runtime Microsoft Edge WebView2 tidak tersedia.\n\n" +
                    "Unduh dan pasang:\nhttps://developer.microsoft.com/microsoft-edge/webview2/\n\nDetail: " + ex.Message,
                    Program.AppName, MessageBoxButtons.OK, MessageBoxIcon.Error);
                Close();
            }
        }

        public string StartServer(string roomCode)
        {
            try
            {
                if (_lan == null)
                {
                    _lan = new LanServer(
                        delegate (string message) { Post("rk-lan-message", JsonQuote(message)); },
                        delegate (bool open) { Post(open ? "rk-lan-open" : "rk-lan-close", "{\"role\":\"server\"}"); });
                }
                _lan.Start(Program.LanPort);
                string ip = LocalIp();
                StartBroadcast(roomCode ?? "", ip, Program.LanPort);
                Program.Log("LAN server: " + ip + ":" + Program.LanPort);
                return "{\"ok\":true,\"ip\":" + JsonQuote(ip) + ",\"port\":" + Program.LanPort + "}";
            }
            catch (Exception ex)
            {
                Program.Log("startServer gagal: " + ex.Message);
                return "{\"ok\":false}";
            }
        }

        private void StartBroadcast(string roomCode, string ip, int port)
        {
            StopBroadcast();
            _broadcasting = true;
            _broadcastThread = new Thread(delegate ()
            {
                UdpClient udp = null;
                try
                {
                    udp = new UdpClient();
                    udp.EnableBroadcast = true;
                    _broadcastUdp = udp;
                    var remote = new IPEndPoint(IPAddress.Broadcast, DiscoveryPort);
                    string json =
                        "{\"app\":\"ria-karaoke\",\"role\":\"screen\"," +
                        "\"room\":" + JsonQuote(roomCode) + "," +
                        "\"host\":" + JsonQuote(ip) + ",\"ip\":" + JsonQuote(ip) + "," +
                        "\"port\":" + port + ",\"name\":\"Ria Karaoke\"}";
                    byte[] data = Encoding.UTF8.GetBytes(json);
                    while (_broadcasting)
                    {
                        try { udp.Send(data, data.Length, remote); } catch { }
                        Thread.Sleep(1000);
                    }
                }
                catch (Exception ex) { Program.Log("broadcast gagal: " + ex.Message); }
                finally
                {
                    try { if (udp != null) udp.Close(); } catch { }
                    _broadcastUdp = null;
                }
            });
            _broadcastThread.IsBackground = true;
            _broadcastThread.Start();
        }

        private void StopBroadcast()
        {
            _broadcasting = false;
            try { if (_broadcastUdp != null) _broadcastUdp.Close(); } catch { }
            _broadcastUdp = null;
            _broadcastThread = null;
        }

        public bool Discover()
        {
            return StartDiscovery();
        }

        private bool StartDiscovery()
        {
            if (_discovering) return true;
            _discovering = true;
            _discoveryThread = new Thread(delegate ()
            {
                UdpClient udp = null;
                try
                {
                    udp = new UdpClient(DiscoveryPort);
                    udp.EnableBroadcast = true;
                    udp.Client.ReceiveTimeout = 1000;
                    _discoveryUdp = udp;
                    var remote = new IPEndPoint(IPAddress.Any, 0);
                    while (_discovering)
                    {
                        try
                        {
                            byte[] data = udp.Receive(ref remote);
                            string message = Encoding.UTF8.GetString(data);
                            if (message.IndexOf("\"app\":\"ria-karaoke\"", StringComparison.OrdinalIgnoreCase) < 0) continue;
                            if (message.IndexOf("\"room\":\"\"", StringComparison.OrdinalIgnoreCase) >= 0) continue;
                            Post("rk-lan-discovered", message);
                        }
                        catch (SocketException)
                        {
                            // timeout
                        }
                        catch { }
                    }
                }
                catch (Exception ex) { Program.Log("discover gagal: " + ex.Message); }
                finally
                {
                    try { if (udp != null) udp.Close(); } catch { }
                    _discoveryUdp = null;
                }
            });
            _discoveryThread.IsBackground = true;
            _discoveryThread.Start();
            return true;
        }

        public void StopDiscovery()
        {
            _discovering = false;
            try { if (_discoveryUdp != null) _discoveryUdp.Close(); } catch { }
            _discoveryUdp = null;
            _discoveryThread = null;
        }

        /* ──────────────────── Windows Wi-Fi Direct ──────────────────── */
        public bool StartWifiDirect(string role)
        {
            string selectedRole = (role ?? "").Trim().ToLowerInvariant();
            if (selectedRole != "screen" && selectedRole != "mic")
            {
                DispatchP2pError(selectedRole, "bad-role");
                return false;
            }

            try
            {
                StopWifiDirect();
                _wifiDirectActive = true;
                _wifiDirectRole = selectedRole;
                if (selectedRole == "screen") return StartWifiDirectScreen();

                var micTask = StartWifiDirectMicAsync(); // async; JS menunggu event rk-p2p-ready / rk-p2p-error
                return true;
            }
            catch (Exception ex)
            {
                Program.Log("wifi-direct start gagal: " + ex.Message);
                DispatchP2pError(selectedRole, ex.Message);
                _wifiDirectActive = false;
                _wifiDirectRole = "";
                return false;
            }
        }

        private bool StartWifiDirectScreen()
        {
            _wifiDirectPublisher = new WiFiDirectAdvertisementPublisher();
            _wifiDirectPublisher.Advertisement.IsAutonomousGroupOwnerEnabled = true;

            _wifiDirectListener = new WiFiDirectConnectionListener();
            _wifiDirectListener.ConnectionRequested += OnWifiDirectConnectionRequested;

            _wifiDirectPublisher.Start();
            var screenTask = PollWifiDirectScreenAsync(30); // jangan tunggu peer; QR/discovery tetap bisa disiapkan
            return true;
        }

        private async Task PollWifiDirectScreenAsync(int attempts)
        {
            while (_wifiDirectActive && _wifiDirectRole == "screen" && attempts-- > 0)
            {
                string screenIp = DeviceEndpointIp(_wifiDirectDevice, false);
                if (string.IsNullOrEmpty(screenIp)) screenIp = PreferredLanIp();
                if (string.IsNullOrEmpty(screenIp)) screenIp = LocalP2pIp();
                if (!string.IsNullOrEmpty(screenIp))
                {
                    DispatchP2pReady("screen", screenIp);
                    return;
                }
                await Task.Delay(500);
            }
        }

        private async void OnWifiDirectConnectionRequested(WiFiDirectConnectionListener sender, WiFiDirectConnectionRequestedEventArgs args)
        {
            var request = args.GetConnectionRequest();
            try
            {
                if (!_wifiDirectActive || _wifiDirectRole != "screen") return;
                var peer = await WiFiDirectDevice.FromIdAsync(request.DeviceInformation.Id);
                if (!_wifiDirectActive || _wifiDirectRole != "screen") { try { peer.Dispose(); } catch { } return; }

                if (_wifiDirectDevice != null) { try { _wifiDirectDevice.Dispose(); } catch { } }
                _wifiDirectDevice = peer;
                string screenIp = DeviceEndpointIp(peer, false);
                if (string.IsNullOrEmpty(screenIp)) screenIp = PreferredLanIp();
                if (string.IsNullOrEmpty(screenIp)) screenIp = LocalP2pIp();
                if (string.IsNullOrEmpty(screenIp)) screenIp = LocalIp();
                DispatchP2pReady("screen", screenIp);
            }
            catch (Exception ex)
            {
                Program.Log("wifi-direct incoming gagal: " + ex.Message);
                DispatchP2pError("screen", ex.Message);
            }
            finally
            {
                try { request.Dispose(); } catch { }
            }
        }

        private async Task StartWifiDirectMicAsync()
        {
            int attempts = 24;
            string lastError = "";
            while (_wifiDirectActive && _wifiDirectRole == "mic" && attempts-- > 0)
            {
                try
                {
                    var devices = await DeviceInformation.FindAllAsync(WiFiDirectDevice.GetDeviceSelector());
                    if (_wifiDirectDevice != null) return; // event / attempt lain sudah terhubung

                    foreach (var info in devices)
                    {
                        if (info == null || string.IsNullOrEmpty(info.Id)) continue;
                        WiFiDirectDevice candidate = null;
                        try
                        {
                            candidate = await WiFiDirectDevice.FromIdAsync(info.Id);
                            if (!_wifiDirectActive || _wifiDirectRole != "mic") { candidate.Dispose(); return; }

                            string screenIp = DeviceEndpointIp(candidate, true);
                            if (!string.IsNullOrEmpty(screenIp))
                            {
                                _wifiDirectDevice = candidate;
                                candidate = null; // ownership pindah; di-dispose StopWifiDirect
                                DispatchP2pReady("mic", screenIp);
                                return;
                            }
                        }
                        catch (Exception ex) { lastError = ex.Message; }
                        finally { if (candidate != null) { try { candidate.Dispose(); } catch { } } }
                    }
                }
                catch (Exception ex) { lastError = ex.Message; }

                await Task.Delay(500);
            }

            if (_wifiDirectActive && _wifiDirectRole == "mic" && _wifiDirectDevice == null)
            {
                Program.Log("wifi-direct no-peers: " + lastError);
                DispatchP2pError("mic", string.IsNullOrEmpty(lastError) ? "no-peers" : lastError);
            }
        }

        private string DeviceEndpointIp(WiFiDirectDevice device, bool remote)
        {
            if (device == null) return "";
            try
            {
                foreach (var pair in device.GetConnectionEndpointPairs())
                {
                    HostName host = remote ? pair.RemoteHostName : pair.LocalHostName;
                    string ip = HostNameIp(host);
                    if (!string.IsNullOrEmpty(ip)) return ip;
                }
            }
            catch { }
            return "";
        }

        private string HostNameIp(HostName host)
        {
            if (host == null) return "";
            string value = host.DisplayName ?? "";
            IPAddress parsed;
            if (IPAddress.TryParse(value, out parsed) && parsed.AddressFamily == AddressFamily.InterNetwork) return value;
            value = host.CanonicalName ?? "";
            if (IPAddress.TryParse(value, out parsed) && parsed.AddressFamily == AddressFamily.InterNetwork) return value;
            return "";
        }

        private string PreferredLanIp()
        {
            string fallback = "";
            try
            {
                foreach (var ni in NetworkInterface.GetAllNetworkInterfaces())
                {
                    if (ni.OperationalStatus != OperationalStatus.Up) continue;
                    if (ni.NetworkInterfaceType == NetworkInterfaceType.Loopback) continue;
                    string name = ((ni.Name ?? "") + " " + (ni.Description ?? "")).ToLowerInvariant();
                    bool namedP2p = name.IndexOf("p2p", StringComparison.Ordinal) >= 0
                        || name.IndexOf("wi-fi direct", StringComparison.Ordinal) >= 0
                        || name.IndexOf("wifi direct", StringComparison.Ordinal) >= 0
                        || name.IndexOf("wireless direct", StringComparison.Ordinal) >= 0
                        || name.IndexOf("local area connection*", StringComparison.Ordinal) >= 0;
                    string ip = FirstIpv4(ni);
                    if (string.IsNullOrEmpty(ip)) continue;
                    bool hotspot = ip.StartsWith("192.168.137.") || ip.StartsWith("192.168.49.") || ip.StartsWith("192.168.173.");
                    if (!namedP2p && !hotspot) return ip; // LAN normal (Wi-Fi/Ethernet)
                    if (string.IsNullOrEmpty(fallback)) fallback = ip;
                }
            }
            catch { }
            return fallback;
        }

        private string LocalP2pIp()
        {
            var upInterfaces = new List<NetworkInterface>();
            try
            {
                foreach (var ni in NetworkInterface.GetAllNetworkInterfaces())
                {
                    if (ni.OperationalStatus != OperationalStatus.Up) continue;
                    if (ni.NetworkInterfaceType == NetworkInterfaceType.Loopback) continue;
                    upInterfaces.Add(ni);
                }
            }
            catch { return ""; }

            // Nama interface P2P / Wi-Fi Direct lebih dipercaya daripada IPv4 pertama.
            foreach (var ni in upInterfaces)
            {
                string name = ((ni.Name ?? "") + " " + (ni.Description ?? "")).ToLowerInvariant();
                bool namedP2p = name.IndexOf("p2p", StringComparison.OrdinalIgnoreCase) >= 0
                    || name.IndexOf("wi-fi direct", StringComparison.OrdinalIgnoreCase) >= 0
                    || name.IndexOf("wifi direct", StringComparison.OrdinalIgnoreCase) >= 0
                    || name.IndexOf("wireless direct", StringComparison.OrdinalIgnoreCase) >= 0;
                if (!namedP2p) continue;
                string ip = FirstIpv4(ni);
                if (!string.IsNullOrEmpty(ip)) return ip;
            }

            // Prefix umum Windows Mobile Hotspot / Wi-Fi Direct; daftar ini hanya fallback.
            string[] knownPrefixes = { "192.168.49.", "192.168.137.", "192.168.173." };
            foreach (var ni in upInterfaces)
            {
                string ip = FirstIpv4(ni);
                if (string.IsNullOrEmpty(ip)) continue;
                foreach (string prefix in knownPrefixes) if (ip.StartsWith(prefix)) return ip;
            }
            return "";
        }

        private string FirstIpv4(NetworkInterface ni)
        {
            try
            {
                foreach (var addr in ni.GetIPProperties().UnicastAddresses)
                {
                    if (addr.Address.AddressFamily == AddressFamily.InterNetwork && !IPAddress.IsLoopback(addr.Address))
                        return addr.Address.ToString();
                }
            }
            catch { }
            return "";
        }

        private void DispatchP2pReady(string role, string screenIp)
        {
            if (string.IsNullOrEmpty(screenIp)) return;
            string payload =
                "{\"role\":" + JsonQuote(role) +
                ",\"screenIp\":" + JsonQuote(screenIp) +
                ",\"host\":" + JsonQuote(screenIp) +
                ",\"ip\":" + JsonQuote(screenIp) +
                ",\"port\":" + Program.LanPort + "}";
            Post("rk-p2p-ready", payload);
        }

        private void DispatchP2pError(string role, string reason)
        {
            string payload = "{\"role\":" + JsonQuote(role ?? "") + ",\"reason\":" + JsonQuote(reason ?? "unknown") + ",\"message\":" + JsonQuote(reason ?? "unknown") + "}";
            Post("rk-p2p-error", payload);
        }

        public void StopWifiDirect()
        {
            _wifiDirectActive = false;
            _wifiDirectRole = "";

            if (_wifiDirectPublisher != null)
            {
                try { _wifiDirectPublisher.Stop(); } catch { }
                _wifiDirectPublisher = null;
            }
            if (_wifiDirectListener != null)
            {
                try { _wifiDirectListener.ConnectionRequested -= OnWifiDirectConnectionRequested; } catch { }
                _wifiDirectListener = null;
            }
            if (_wifiDirectDevice != null)
            {
                try { _wifiDirectDevice.Dispose(); } catch { }
                _wifiDirectDevice = null;
            }
        }

        public bool SendToPeer(string message)
        {
            if (_lan != null && _lan.Send(message)) return true;
            try
            {
                if (_client != null && _client.State == WebSocketState.Open)
                {
                    byte[] bytes = Encoding.UTF8.GetBytes(message);
                    _client.SendAsync(new ArraySegment<byte>(bytes), WebSocketMessageType.Text, true, CancellationToken.None).Wait(2000);
                    return true;
                }
            }
            catch (Exception ex) { Program.Log("send gagal: " + ex.Message); }
            return false;
        }

        public bool ConnectPeer(string host, int port)
        {
            try
            {
                if (_client != null) { try { _client.Dispose(); } catch { } _client = null; }
                var ws = new ClientWebSocket();
                _client = ws;
                var uri = new Uri("ws://" + host + ":" + port + "/ws");
                Task.Run(async delegate
                {
                    try
                    {
                        await ws.ConnectAsync(uri, CancellationToken.None);
                        Post("rk-lan-open", "{\"role\":\"client\"}");
                        var buffer = new byte[16384];
                        while (ws.State == WebSocketState.Open)
                        {
                            var result = await ws.ReceiveAsync(new ArraySegment<byte>(buffer), CancellationToken.None);
                            if (result.MessageType == WebSocketMessageType.Close) break;
                            string text = Encoding.UTF8.GetString(buffer, 0, result.Count);
                            Post("rk-lan-message", JsonQuote(text));
                        }
                    }
                    catch (Exception ex) { Program.Log("client LAN: " + ex.Message); }
                    finally { Post("rk-lan-close", "{\"role\":\"client\"}"); }
                });
                return true;
            }
            catch (Exception ex)
            {
                Program.Log("connect gagal: " + ex.Message);
                return false;
            }
        }

        internal void OpenSoundSettings()
        {
            try { Process.Start(new ProcessStartInfo("ms-settings:sound") { UseShellExecute = true }); }
            catch
            {
                try { Process.Start(new ProcessStartInfo("control", "mmsys.cpl sounds") { UseShellExecute = true }); } catch { }
            }
        }

        internal void OpenVolumeMixer()
        {
            try { Process.Start(new ProcessStartInfo("sndvol.exe") { UseShellExecute = true }); }
            catch
            {
                try { Process.Start(new ProcessStartInfo("ms-settings:apps-volume") { UseShellExecute = true }); } catch { }
            }
        }

        public void StopLan()
        {
            StopWifiDirect();
            StopBroadcast();
            StopDiscovery();
            try { if (_lan != null) _lan.Stop(); } catch { }
            _lan = null;
            try { if (_client != null) _client.Dispose(); } catch { }
            _client = null;
        }

        private void Post(string eventName, string detailJson)
        {
            try
            {
                if (InvokeRequired)
                {
                    BeginInvoke(new Action(delegate { Post(eventName, detailJson); }));
                    return;
                }
                var core = _web == null ? null : _web.CoreWebView2;
                if (core == null) return;
                string payload = "{\"event\":" + JsonQuote(eventName) + ",\"detail\":" + detailJson + "}";
                core.PostWebMessageAsJson(payload);
            }
            catch (Exception ex) { Program.Log("post gagal: " + ex.Message); }
        }

        internal static string LocalIp()
        {
            try
            {
                foreach (var ni in NetworkInterface.GetAllNetworkInterfaces())
                {
                    if (ni.OperationalStatus != OperationalStatus.Up) continue;
                    if (ni.NetworkInterfaceType == NetworkInterfaceType.Loopback) continue;
                    foreach (var addr in ni.GetIPProperties().UnicastAddresses)
                    {
                        if (addr.Address.AddressFamily == AddressFamily.InterNetwork && !IPAddress.IsLoopback(addr.Address))
                            return addr.Address.ToString();
                    }
                }
            }
            catch { }
            return "127.0.0.1";
        }

        internal static string JsonQuote(string value)
        {
            if (value == null) return "null";
            var sb = new StringBuilder("\"");
            foreach (char c in value)
            {
                switch (c)
                {
                    case '"': sb.Append("\\\""); break;
                    case '\\': sb.Append("\\\\"); break;
                    case '\n': sb.Append("\\n"); break;
                    case '\r': sb.Append("\\r"); break;
                    case '\t': sb.Append("\\t"); break;
                    default:
                        if (c < 0x20) sb.Append("\\u").Append(((int)c).ToString("x4"));
                        else sb.Append(c);
                        break;
                }
            }
            sb.Append("\"");
            return sb.ToString();
        }

        private const string ShimJs = @"
(function(){
  if(!window.chrome||!window.chrome.webview||!window.chrome.webview.hostObjects)return;
  var ho = window.chrome.webview.hostObjects;
  var host = ho.sync && ho.sync.RKLAN ? ho.sync.RKLAN : ho.RKLAN;
  if(!host)return;
  function call(name, args, fallback){
    try {
      var fn = host[name];
      if (typeof fn !== 'function') return fallback;
      return fn.apply(host, args || []);
    } catch(e) { return fallback; }
  }
  window.RKLAN={
    available:function(){return true;},
    startServer:function(room){ return call('startServer',[room||""""], ''); },
    send:function(m){ return call('send',[m], 'false') === 'true'; },
    discover:function(){ return call('discover',[], 'false') === 'true'; },
    stopDiscovery:function(){ call('stopDiscovery',[], 'false'); return true; },
    connect:function(h,p){ return call('connect',[h,p], 'false') === 'true'; },
    stop:function(){ call('stop',[], 'false'); },
    startWifiDirect:function(role){ return call('startWifiDirect',[role||""""], 'false') === 'true'; },
    stopWifiDirect:function(){ call('stopWifiDirect',[], 'false'); return true; },
    openSoundSettings:function(){ call('openSoundSettings',[], 'false'); return true; },
    openVolumeMixer:function(){ call('openVolumeMixer',[], 'false'); return true; }
  };
  window.chrome.webview.addEventListener('message',function(event){
    try{
      var data=typeof event.data==='string'?JSON.parse(event.data):event.data;
      if(!data||!data.event)return;
      window.dispatchEvent(new CustomEvent(data.event,{detail:data.detail}));
    }catch(e){}
  });
})();
";
    }

    internal class LanServer
    {
        private readonly Action<string> _onMessage;
        private readonly Action<bool> _onOpenClose;
        private TcpListener _listener;
        private Thread _thread;
        private volatile bool _running;
        private readonly List<TcpClient> _clients = new List<TcpClient>();
        private readonly Dictionary<TcpClient, NetworkStream> _streams = new Dictionary<TcpClient, NetworkStream>();
        private readonly Dictionary<int, TcpClient> _clientByCh = new Dictionary<int, TcpClient>();
        private readonly object _lock = new object();

        public LanServer(Action<string> onMessage, Action<bool> onOpenClose)
        {
            _onMessage = onMessage;
            _onOpenClose = onOpenClose;
        }

        public void Start(int port)
        {
            if (_running) return;
            _listener = new TcpListener(IPAddress.Any, port);
            _listener.Start();
            _running = true;
            _thread = new Thread(AcceptLoop);
            _thread.IsBackground = true;
            _thread.Start();
        }

        private void AcceptLoop()
        {
            while (_running)
            {
                try
                {
                    TcpClient client = _listener.AcceptTcpClient();
                    var worker = new Thread(delegate () { HandleClient(client); });
                    worker.IsBackground = true;
                    worker.Start();
                }
                catch
                {
                    if (_running) Thread.Sleep(120);
                }
            }
        }

        private void HandleClient(TcpClient client)
        {
            try
            {
                NetworkStream stream = client.GetStream();
                var reader = new StreamReader(stream, Encoding.ASCII, false, 1024, true);
                string line = reader.ReadLine();
                if (line == null || !line.StartsWith("GET")) { client.Close(); return; }
                string key = null;
                while (!string.IsNullOrEmpty(line = reader.ReadLine()))
                {
                    if (line.StartsWith("Sec-WebSocket-Key:", StringComparison.OrdinalIgnoreCase))
                        key = line.Substring(18).Trim();
                }
                if (key == null) { client.Close(); return; }
                string accept;
                using (var sha = SHA1.Create())
                {
                    accept = Convert.ToBase64String(sha.ComputeHash(
                        Encoding.ASCII.GetBytes(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")));
                }
                string response =
                    "HTTP/1.1 101 Switching Protocols\r\n" +
                    "Upgrade: websocket\r\n" +
                    "Connection: Upgrade\r\n" +
                    "Sec-WebSocket-Accept: " + accept + "\r\n\r\n";
                byte[] head = Encoding.ASCII.GetBytes(response);
                stream.Write(head, 0, head.Length);
                stream.Flush();

                lock (_lock) { _clients.Add(client); _streams[client] = stream; }
                _onOpenClose(true);
                ReadFrames(client, stream);
            }
            catch (Exception ex) { Program.Log("lan client: " + ex.Message); }
            finally
            {
                lock (_lock)
                {
                    _clients.Remove(client);
                    _streams.Remove(client);
                    var remove = new List<int>();
                    foreach (var kv in _clientByCh) if (kv.Value == client) remove.Add(kv.Key);
                    foreach (var k in remove) _clientByCh.Remove(k);
                }
                try { client.Close(); } catch { }
                _onOpenClose(false);
            }
        }

        private void ReadFrames(TcpClient client, NetworkStream stream)
        {
            byte[] header = new byte[2];
            while (_running)
            {
                ReadExact(stream, header, 2);
                int opcode = header[0] & 0x0F;
                bool masked = (header[1] & 0x80) != 0;
                long length = header[1] & 0x7F;
                if (length == 126)
                {
                    byte[] b = new byte[2]; ReadExact(stream, b, 2);
                    length = (b[0] << 8) | b[1];
                }
                else if (length == 127)
                {
                    byte[] b = new byte[8]; ReadExact(stream, b, 8);
                    length = 0; for (int i = 0; i < 8; i++) length = (length << 8) | b[i];
                }
                byte[] mask = new byte[4];
                if (masked) ReadExact(stream, mask, 4);
                byte[] payload = new byte[length];
                ReadExact(stream, payload, (int)length);
                if (masked) { for (int i = 0; i < payload.Length; i++) payload[i] ^= mask[i % 4]; }
                if (opcode == 0x8) return;
                if (opcode == 0x9) { SendFrame(stream, 0xA, payload); continue; }
                if (opcode == 0x1)
                {
                    string msg = Encoding.UTF8.GetString(payload);
                    BindChannel(client, msg);
                    _onMessage(msg);
                }
            }
        }

        private void BindChannel(TcpClient client, string message)
        {
            try
            {
                // parsing sederhana tanpa dependency JSON
                int ch = ExtractInt(message, "\"ch\"");
                string type = ExtractString(message, "\"type\"");
                string role = ExtractString(message, "\"role\"");
                if (ch >= 1 && ch <= 3 && (role == "mic" || type == "hello" || type == "offer" || type == "ice" || type == "pong" || type == "bye"))
                {
                    lock (_lock) { _clientByCh[ch] = client; }
                }
            }
            catch { }
        }

        private static int ExtractInt(string json, string key)
        {
            try
            {
                int i = json.IndexOf(key, StringComparison.Ordinal);
                if (i < 0) return 0;
                i = json.IndexOf(':', i); if (i < 0) return 0; i++;
                while (i < json.Length && (json[i] == ' ' || json[i] == '"')) i++;
                int j = i; while (j < json.Length && (char.IsDigit(json[j]) || json[j] == '-')) j++;
                int v; if (int.TryParse(json.Substring(i, j - i), out v)) return v;
            }
            catch { }
            return 0;
        }
        private static string ExtractString(string json, string key)
        {
            try
            {
                int i = json.IndexOf(key, StringComparison.Ordinal);
                if (i < 0) return null;
                i = json.IndexOf(':', i); if (i < 0) return null;
                i = json.IndexOf('"', i + 1); if (i < 0) return null;
                int j = json.IndexOf('"', i + 1); if (j < 0) return null;
                return json.Substring(i + 1, j - i - 1);
            }
            catch { }
            return null;
        }

        private static void ReadExact(Stream stream, byte[] buffer, int count)
        {
            int read = 0;
            while (read < count)
            {
                int n = stream.Read(buffer, read, count - read);
                if (n <= 0) throw new IOException("koneksi tertutup");
                read += n;
            }
        }

        public bool Send(string text)
        {
            try
            {
                int ch = ExtractInt(text, "\"ch\"");
                List<NetworkStream> targets = new List<NetworkStream>();
                lock (_lock)
                {
                    if (ch >= 1 && ch <= 3)
                    {
                        TcpClient c;
                        if (_clientByCh.TryGetValue(ch, out c))
                        {
                            NetworkStream s;
                            if (_streams.TryGetValue(c, out s)) targets.Add(s);
                        }
                    }
                    if (targets.Count == 0)
                    {
                        foreach (var s in _streams.Values) targets.Add(s);
                    }
                }
                if (targets.Count == 0) return false;
                byte[] payload = Encoding.UTF8.GetBytes(text);
                bool sent = false;
                foreach (var s in targets)
                {
                    try { lock (s) { SendFrame(s, 0x1, payload); } sent = true; }
                    catch (Exception ex) { Program.Log("send frame gagal: " + ex.Message); }
                }
                return sent;
            }
            catch (Exception ex) { Program.Log("send gagal: " + ex.Message); return false; }
        }

        private static void SendFrame(NetworkStream stream, int opcode, byte[] payload)
        {
            var header = new List<byte>();
            header.Add((byte)(0x80 | opcode));
            if (payload.Length < 126) header.Add((byte)payload.Length);
            else if (payload.Length <= 0xFFFF)
            {
                header.Add(126); header.Add((byte)(payload.Length >> 8)); header.Add((byte)(payload.Length & 0xFF));
            }
            else
            {
                header.Add(127);
                for (int i = 7; i >= 0; i--) header.Add((byte)((long)payload.Length >> (8 * i)));
            }
            stream.Write(header.ToArray(), 0, header.Count);
            stream.Write(payload, 0, payload.Length);
            stream.Flush();
        }

        public void Stop()
        {
            _running = false;
            try { _listener.Stop(); } catch { }
            lock (_lock)
            {
                foreach (var c in _clients) { try { c.Close(); } catch { } }
                _clients.Clear(); _streams.Clear(); _clientByCh.Clear();
            }
        }
    }
}
