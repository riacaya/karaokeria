package com.riacaya.karaoke;

import android.Manifest;
import android.content.Context;
import android.net.wifi.WifiManager;
import android.net.wifi.p2p.WifiP2pConfig;
import android.net.wifi.p2p.WifiP2pDevice;
import android.net.wifi.p2p.WifiP2pInfo;
import android.net.wifi.p2p.WifiP2pManager;
import android.os.Build;
import android.util.Log;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import org.java_websocket.WebSocket;
import org.java_websocket.client.WebSocketClient;
import org.java_websocket.handshake.ClientHandshake;
import org.java_websocket.handshake.ServerHandshake;
import org.java_websocket.server.WebSocketServer;
import org.json.JSONObject;

import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.SocketTimeoutException;
import java.net.URI;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;

/**
 * Jembatan LAN untuk Ria Karaoke.
 * - Host (layar) menjalankan WebSocket server lokal (port 8765).
 * - Mic tersambung via WS (app bridge / langsung ke host).
 * Pesan signaling WebRTC (offer/answer/ice) diteruskan ke JavaScript.
 */
public class LanBridge {
    private static final String TAG = "RKLAN";
    private static final int PORT = 8765;
    private static final int DISCOVERY_PORT = 8766;

    private final Context context;
    private final WebView webView;
    private WebSocketServer server;
    private WebSocketClient client;

    /* Wi-Fi Direct (P2P): grup + discovery; transport LAN di atasnya tetap sama. */
    private WifiP2pManager p2pManager;
    private WifiP2pManager.Channel p2pChannel;
    private volatile boolean p2pActive = false;
    private volatile boolean p2pConnectRequested = false;
    private volatile String p2pRole = "";
    private final LinkedHashMap<Integer, WebSocket> peersByCh = new LinkedHashMap<>();
    private final LinkedHashSet<WebSocket> peers = new LinkedHashSet<>();
    private WifiManager.MulticastLock multicastLock;
    private volatile boolean broadcasting = false;
    private volatile boolean discovering = false;
    private DatagramSocket broadcastSocket;
    private DatagramSocket discoverySocket;
    private Thread broadcastThread;
    private Thread discoveryThread;
    private volatile String roomCode = "";

    public LanBridge(Context context, WebView webView) {
        this.context = context;
        this.webView = webView;
        try {
            Context appContext = context.getApplicationContext();
            p2pManager = (WifiP2pManager) appContext.getSystemService(Context.WIFI_P2P_SERVICE);
            if (p2pManager != null) {
                p2pChannel = p2pManager.initialize(appContext, context.getMainLooper(), null);
            }
        } catch (Exception e) {
            Log.w(TAG, "Wi-Fi Direct init gagal", e);
            p2pManager = null;
            p2pChannel = null;
        }
    }

    private void dispatch(String event, String detail) {
        final String script = "window.dispatchEvent(new CustomEvent('" + event + "',{detail:" + detail + "}))";
        webView.post(() -> webView.evaluateJavascript(script, null));
    }

    /** Cari IPv4 P2P lebih dulu; perangkat sering punya Wi-Fi + cellular + P2P sekaligus. */
    private String localP2pIp(String peerAddress) {
        String peerPrefix = "";
        if (peerAddress != null) {
            int lastDot = peerAddress.lastIndexOf('.');
            if (lastDot > 0) peerPrefix = peerAddress.substring(0, lastDot + 1);
        }
        String prefixMatch = "";
        try {
            Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
            while (ifaces.hasMoreElements()) {
                NetworkInterface ni = ifaces.nextElement();
                if (!ni.isUp() || ni.isLoopback()) continue;
                String ifaceName = ni.getName() == null ? "" : ni.getName().toLowerCase();
                Enumeration<InetAddress> addrs = ni.getInetAddresses();
                while (addrs.hasMoreElements()) {
                    InetAddress a = addrs.nextElement();
                    if (!(a instanceof Inet4Address) || a.isLoopbackAddress()) continue;
                    String address = a.getHostAddress();
                    if (ifaceName.contains("p2p") || address.startsWith("192.168.49.")) return address;
                    if (!peerPrefix.isEmpty() && address.startsWith(peerPrefix)) prefixMatch = address;
                }
            }
        } catch (Exception ignored) {}
        return prefixMatch;
    }

    private String localIp() {
        String p2pIp = localP2pIp("");
        if (!p2pIp.isEmpty()) return p2pIp;
        try {
            Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
            while (ifaces.hasMoreElements()) {
                NetworkInterface ni = ifaces.nextElement();
                if (!ni.isUp() || ni.isLoopback()) continue;
                Enumeration<InetAddress> addrs = ni.getInetAddresses();
                while (addrs.hasMoreElements()) {
                    InetAddress a = addrs.nextElement();
                    if (a instanceof Inet4Address && !a.isLoopbackAddress()) {
                        return a.getHostAddress();
                    }
                }
            }
        } catch (Exception ignored) {}
        return "";
    }

    private void acquireMulticastLock() {
        if (multicastLock != null) return;
        try {
            WifiManager wifi = (WifiManager) context.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wifi != null) {
                multicastLock = wifi.createMulticastLock("rk-lan");
                multicastLock.setReferenceCounted(false);
                multicastLock.acquire();
            }
        } catch (Exception e) {
            Log.w(TAG, "multicast lock gagal", e);
        }
    }

    private void bindPeerChannel(WebSocket conn, String message) {
        try {
            JSONObject obj = new JSONObject(message);
            String type = obj.optString("type");
            String role = obj.optString("role");
            int ch = obj.optInt("ch", 0);
            if (ch >= 1 && ch <= 3) {
                if (("hello".equals(type) && "mic".equals(role)) || "offer".equals(type) || "ice".equals(type) || "pong".equals(type) || "bye".equals(type)) {
                    synchronized (peersByCh) { peersByCh.put(ch, conn); }
                }
            }
        } catch (Exception ignored) {}
    }

    private boolean hasPermission(String permission) {
        try {
            return Build.VERSION.SDK_INT < 23 || context.checkSelfPermission(permission) == android.content.pm.PackageManager.PERMISSION_GRANTED;
        } catch (Exception ignored) { return false; }
    }

    private boolean hasP2pPermissions() {
        String discoveryPermission = Build.VERSION.SDK_INT >= 33
                ? Manifest.permission.NEARBY_WIFI_DEVICES
                : Manifest.permission.ACCESS_FINE_LOCATION;
        return hasPermission(Manifest.permission.ACCESS_WIFI_STATE)
                && hasPermission(Manifest.permission.CHANGE_WIFI_STATE)
                && hasPermission(discoveryPermission);
    }

    @JavascriptInterface
    public boolean available() { return true; }

    @JavascriptInterface
    public String startServer(String roomCodeArg) {
        String ip = localIp();
        roomCode = roomCodeArg == null ? "" : roomCodeArg;
        if (server != null) {
            startBroadcast(ip);
            return "{\"ok\":true,\"port\":" + PORT + ",\"ip\":" + JSONObject.quote(ip) + "}";
        }
        WebSocketServer wsServer = new WebSocketServer(new InetSocketAddress("0.0.0.0", PORT)) {
            @Override
            public void onOpen(WebSocket conn, ClientHandshake handshake) {
                synchronized (peersByCh) { peers.add(conn); }
                dispatch("rk-lan-open", "{\"role\":\"server\"}");
            }

            @Override
            public void onClose(WebSocket conn, int code, String reason, boolean remote) {
                synchronized (peersByCh) {
                    peers.remove(conn);
                    List<Integer> remove = new ArrayList<>();
                    for (Map.Entry<Integer, WebSocket> e : peersByCh.entrySet()) {
                        if (e.getValue() == conn) remove.add(e.getKey());
                    }
                    for (Integer k : remove) peersByCh.remove(k);
                }
                dispatch("rk-lan-close", "{\"role\":\"server\"}");
            }

            @Override
            public void onMessage(WebSocket conn, String message) {
                bindPeerChannel(conn, message);
                dispatch("rk-lan-message", JSONObject.quote(message));
            }

            @Override
            public void onError(WebSocket conn, Exception ex) {
                Log.w(TAG, "server error", ex);
            }

            @Override
            public void onStart() {
                Log.i(TAG, "server siap di port " + PORT);
            }
        };
        server = wsServer;
        wsServer.start();
        acquireMulticastLock();
        startBroadcast(ip);
        return "{\"ok\":true,\"port\":" + PORT + ",\"ip\":" + JSONObject.quote(ip) + "}";
    }

    /* ──────────────────── Android Wi-Fi Direct ──────────────────── */
    private void dispatchP2pError(String role, String reason) {
        try {
            JSONObject obj = new JSONObject();
            obj.put("role", role == null ? "" : role);
            obj.put("reason", reason == null ? "unknown" : reason);
            obj.put("message", reason == null ? "unknown" : reason);
            dispatch("rk-p2p-error", obj.toString());
        } catch (Exception ignored) {}
    }

    private String p2pGroupOwnerAddress(WifiP2pInfo info) {
        if (info == null || info.groupOwnerAddress == null) return "";
        String address = info.groupOwnerAddress.getHostAddress();
        return address == null ? "" : address;
    }

    private String p2pScreenIp(WifiP2pInfo info, String role) {
        String groupOwnerAddress = p2pGroupOwnerAddress(info);
        if ("screen".equals(role)) {
            String localP2p = localP2pIp(groupOwnerAddress);
            return localP2p.isEmpty() ? localP2pIp("") : localP2p;
        }
        if (info != null && info.isGroupOwner) return localP2pIp(groupOwnerAddress);
        return groupOwnerAddress;
    }

    private void dispatchP2pReady(String role) {
        if (p2pManager == null || p2pChannel == null) { dispatchP2pError(role, "unsupported"); return; }
        p2pManager.requestConnectionInfo(p2pChannel, info -> {
            String groupOwnerAddress = p2pGroupOwnerAddress(info);
            String screenIp = p2pScreenIp(info, role);
            if (screenIp.isEmpty()) { dispatchP2pError(role, "ip-unavailable"); return; }
            try {
                JSONObject obj = new JSONObject();
                obj.put("role", role);
                obj.put("screenIp", screenIp);
                obj.put("host", screenIp);
                obj.put("ip", screenIp);
                obj.put("groupOwnerAddress", groupOwnerAddress);
                obj.put("groupOwner", info != null && info.isGroupOwner);
                obj.put("port", PORT);
                dispatch("rk-p2p-ready", obj.toString());
            } catch (Exception ignored) {}
        });
    }

    private void scheduleP2pPoll(Runnable runnable) {
        try { webView.postDelayed(runnable, 500); } catch (Exception ignored) {}
    }

    private void pollP2pConnection(final String role, final int attempts) {
        if (!p2pActive || p2pManager == null || p2pChannel == null) return;
        p2pManager.requestConnectionInfo(p2pChannel, info -> {
            if (!p2pActive) return;
            if (info != null && info.groupFormed) {
                String screenIp = p2pScreenIp(info, role);
                if (!screenIp.isEmpty()) { dispatchP2pReady(role); return; }
            }
            if (attempts > 0) scheduleP2pPoll(() -> pollP2pConnection(role, attempts - 1));
            else dispatchP2pError(role, "timeout");
        });
    }

    private void startWifiDirectScreen() {
        p2pActive = true;
        p2pRole = "screen";
        p2pConnectRequested = false;
        if (p2pManager == null || p2pChannel == null) { dispatchP2pError("screen", "unsupported"); return; }
        if (!hasP2pPermissions()) { dispatchP2pError("screen", "permission"); return; }
        try {
            p2pManager.createGroup(p2pChannel, new WifiP2pManager.ActionListener() {
                @Override public void onSuccess() { pollP2pConnection("screen", 40); }
                @Override public void onFailure(int reason) {
                    if (reason == WifiP2pManager.BUSY) pollP2pConnection("screen", 40);
                    else dispatchP2pError("screen", "createGroup-" + reason);
                }
            });
        } catch (Exception e) { dispatchP2pError("screen", e.getMessage()); }
    }

    private WifiP2pDevice choosePeer(java.util.Collection<WifiP2pDevice> devices) {
        if (devices == null) return null;
        WifiP2pDevice fallback = null;
        for (WifiP2pDevice device : devices) {
            if (device == null) continue;
            if (device.status == WifiP2pDevice.CONNECTED) return device;
            if (device.isGroupOwner()) return device;
            if (fallback == null && (device.status == WifiP2pDevice.AVAILABLE || device.status == WifiP2pDevice.INVITED)) fallback = device;
        }
        return fallback;
    }

    private void connectToPeer(WifiP2pDevice device) {
        if (device == null || p2pManager == null || p2pChannel == null || !p2pActive) return;
        if (p2pConnectRequested) return;
        p2pConnectRequested = true;
        WifiP2pConfig config = new WifiP2pConfig();
        config.deviceAddress = device.deviceAddress;
        config.groupOwnerIntent = 0; // perangkat layar yang jadi group owner
        try {
            p2pManager.connect(p2pChannel, config, new WifiP2pManager.ActionListener() {
                @Override public void onSuccess() { pollP2pConnection("mic", 40); }
                @Override public void onFailure(int reason) {
                    p2pConnectRequested = false;
                    if (reason == WifiP2pManager.BUSY) pollP2pConnection("mic", 40);
                    else dispatchP2pError("mic", "connect-" + reason);
                }
            });
        } catch (Exception e) {
            p2pConnectRequested = false;
            dispatchP2pError("mic", e.getMessage());
        }
    }

    private void findAndConnectPeer(final int attempts) {
        if (!p2pActive || p2pManager == null || p2pChannel == null) return;
        p2pManager.requestConnectionInfo(p2pChannel, info -> {
            if (!p2pActive) return;
            if (info != null && info.groupFormed) { dispatchP2pReady("mic"); return; }
            try {
                p2pManager.requestPeers(p2pChannel, peerList -> {
                    if (!p2pActive) return;
                    WifiP2pDevice device = choosePeer(peerList == null ? null : peerList.getDeviceList());
                    if (device != null) connectToPeer(device);
                    else if (attempts > 0) scheduleP2pPoll(() -> findAndConnectPeer(attempts - 1));
                    else dispatchP2pError("mic", "no-peers");
                });
            } catch (Exception e) { dispatchP2pError("mic", e.getMessage()); }
        });
    }

    private void startWifiDirectMic() {
        p2pActive = true;
        p2pRole = "mic";
        p2pConnectRequested = false;
        if (p2pManager == null || p2pChannel == null) { dispatchP2pError("mic", "unsupported"); return; }
        if (!hasP2pPermissions()) { dispatchP2pError("mic", "permission"); return; }
        try {
            p2pManager.discoverPeers(p2pChannel, new WifiP2pManager.ActionListener() {
                @Override public void onSuccess() { findAndConnectPeer(40); }
                @Override public void onFailure(int reason) {
                    if (reason == WifiP2pManager.BUSY) findAndConnectPeer(40);
                    else dispatchP2pError("mic", "discoverPeers-" + reason);
                }
            });
        } catch (Exception e) { dispatchP2pError("mic", e.getMessage()); }
    }

    @JavascriptInterface
    public boolean startWifiDirect(String role) {
        String selectedRole = role == null ? "" : role.trim().toLowerCase();
        if ("screen".equals(selectedRole)) { startWifiDirectScreen(); return true; }
        if ("mic".equals(selectedRole)) { startWifiDirectMic(); return true; }
        dispatchP2pError(selectedRole, "bad-role");
        return false;
    }

    @JavascriptInterface
    public void stopWifiDirect() {
        p2pActive = false;
        p2pConnectRequested = false;
        p2pRole = "";
        if (p2pManager == null || p2pChannel == null) return;
        try { p2pManager.stopPeerDiscovery(p2pChannel, null); } catch (Exception ignored) {}
        try { p2pManager.cancelConnect(p2pChannel, null); } catch (Exception ignored) {}
        try { p2pManager.removeGroup(p2pChannel, null); } catch (Exception ignored) {}
    }

    private String presencePayload(String ip) {
        try {
            JSONObject obj = new JSONObject();
            obj.put("app", "ria-karaoke");
            obj.put("role", "screen");
            obj.put("room", roomCode == null ? "" : roomCode);
            obj.put("host", ip == null ? "" : ip);
            obj.put("ip", ip == null ? "" : ip);
            obj.put("port", PORT);
            obj.put("name", "Ria Karaoke");
            return obj.toString();
        } catch (Exception e) { return "{}"; }
    }

    private void startBroadcast(String ip) {
        if (broadcasting) return;
        broadcasting = true;
        broadcastThread = new Thread(() -> {
            DatagramSocket socket = null;
            try {
                socket = new DatagramSocket();
                socket.setBroadcast(true);
                broadcastSocket = socket;
                InetAddress target = InetAddress.getByName("255.255.255.255");
                while (broadcasting) {
                    try {
                        String currentIp = localIp();
                        if (currentIp.isEmpty()) currentIp = ip;
                        byte[] data = presencePayload(currentIp).getBytes("UTF-8");
                        DatagramPacket packet = new DatagramPacket(data, data.length, target, DISCOVERY_PORT);
                        socket.send(packet);
                    } catch (Exception ignored) {}
                    try { Thread.sleep(1000); } catch (InterruptedException e) { break; }
                }
            } catch (Exception e) {
                Log.w(TAG, "broadcast gagal", e);
            } finally {
                if (socket != null) { try { socket.close(); } catch (Exception ignored) {} }
                if (broadcastSocket == socket) broadcastSocket = null;
            }
        });
        broadcastThread.setDaemon(true);
        broadcastThread.start();
    }

    private void stopBroadcast() {
        broadcasting = false;
        try { if (broadcastSocket != null) broadcastSocket.close(); } catch (Exception ignored) {}
        broadcastSocket = null;
        try { if (broadcastThread != null) broadcastThread.interrupt(); } catch (Exception ignored) {}
        broadcastThread = null;
    }

    @JavascriptInterface
    public boolean discover() {
        return startDiscovery();
    }

    private boolean startDiscovery() {
        if (discovering) return true;
        discovering = true;
        discoveryThread = new Thread(() -> {
            DatagramSocket socket = null;
            try {
                socket = new DatagramSocket(DISCOVERY_PORT);
                socket.setBroadcast(true);
                socket.setSoTimeout(1000);
                discoverySocket = socket;
                byte[] buf = new byte[8192];
                while (discovering) {
                    try {
                        DatagramPacket packet = new DatagramPacket(buf, buf.length);
                        socket.receive(packet);
                        String message = new String(packet.getData(), packet.getOffset(), packet.getLength(), "UTF-8");
                        JSONObject obj = new JSONObject(message);
                        if (!"ria-karaoke".equals(obj.optString("app"))) continue;
                        String role = obj.optString("role", "screen");
                        if (!role.isEmpty() && !"screen".equals(role)) continue;
                        String host = obj.optString("host", obj.optString("ip", ""));
                        if (host.isEmpty() && packet.getAddress() != null) host = packet.getAddress().getHostAddress();
                        obj.put("host", host);
                        obj.put("ip", host);
                        if (host != null && !host.isEmpty()) {
                            dispatch("rk-lan-discovered", obj.toString());
                        }
                    } catch (SocketTimeoutException timeout) {
                    } catch (Exception ignored) {}
                }
            } catch (Exception e) {
                Log.w(TAG, "discover gagal", e);
            } finally {
                if (socket != null) { try { socket.close(); } catch (Exception ignored) {} }
                if (discoverySocket == socket) discoverySocket = null;
            }
        });
        discoveryThread.setDaemon(true);
        discoveryThread.start();
        return true;
    }

    @JavascriptInterface
    public void stopDiscovery() {
        discovering = false;
        try { if (discoverySocket != null) discoverySocket.close(); } catch (Exception ignored) {}
        discoverySocket = null;
        try { if (discoveryThread != null) discoveryThread.interrupt(); } catch (Exception ignored) {}
        discoveryThread = null;
    }

    @JavascriptInterface
    public boolean connect(String host, int port) {
        try {
            if (client != null) {
                try { client.close(); } catch (Exception ignored) {}
                client = null;
            }
            URI uri = new URI("ws://" + host + ":" + port + "/ws");
            WebSocketClient ws = new WebSocketClient(uri) {
                @Override
                public void onOpen(ServerHandshake handshakedata) {
                    dispatch("rk-lan-open", "{\"role\":\"client\",\"host\":" + JSONObject.quote(host) + ",\"port\":" + port + "}");
                }

                @Override
                public void onMessage(String message) {
                    dispatch("rk-lan-message", JSONObject.quote(message));
                }

                @Override
                public void onClose(int code, String reason, boolean remote) {
                    if (client == this) client = null;
                    dispatch("rk-lan-close", "{\"role\":\"client\"}");
                }

                @Override
                public void onError(Exception ex) {
                    Log.w(TAG, "client error", ex);
                }
            };
            client = ws;
            ws.connect();
            return true;
        } catch (Exception e) {
            Log.w(TAG, "connect gagal", e);
            client = null;
            return false;
        }
    }

    @JavascriptInterface
    public boolean send(String message) {
        try {
            int ch = 0;
            try { ch = new JSONObject(message).optInt("ch", 0); } catch (Exception ignored) {}

            WebSocket target = null;
            synchronized (peersByCh) {
                if (ch >= 1 && ch <= 3) target = peersByCh.get(ch);
            }

            boolean sent = false;
            if (target != null && target.isOpen()) {
                try {
                    target.send(message);
                    sent = true;
                } catch (Exception ignored) {}
            }

            // Fallback: broadcast ke semua peer server (aman untuk 1-3 mic).
            if (!sent) {
                synchronized (peersByCh) {
                    for (WebSocket p : peers) {
                        if (p != null && p.isOpen()) {
                            try {
                                p.send(message);
                                sent = true;
                            } catch (Exception ignored) {}
                        }
                    }
                }
            }

            // Mode client: kirim ke server.
            if (!sent && client != null && client.isOpen()) {
                try {
                    client.send(message);
                    sent = true;
                } catch (Exception ignored) {}
            }
            return sent;
        } catch (Exception e) {
            Log.w(TAG, "send gagal", e);
            return false;
        }
    }

    @JavascriptInterface
    public void stop() {
        stopBroadcast();
        stopDiscovery();
        try { if (server != null) server.stop(); } catch (Exception ignored) {}
        server = null;
        synchronized (peersByCh) { peers.clear(); peersByCh.clear(); }
        try { if (client != null) client.close(); } catch (Exception ignored) {}
        client = null;
        try { if (multicastLock != null) multicastLock.release(); } catch (Exception ignored) {}
        multicastLock = null;
    }
}
