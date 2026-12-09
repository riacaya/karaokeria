package com.riacaya.karaoke;

import android.content.Context;
import android.net.wifi.WifiManager;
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
    }

    private void dispatch(String event, String detail) {
        final String script = "window.dispatchEvent(new CustomEvent('" + event + "',{detail:" + detail + "}))";
        webView.post(() -> webView.evaluateJavascript(script, null));
    }

    private String localIp() {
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
                        byte[] data = presencePayload(ip).getBytes("UTF-8");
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
                        if (!obj.optString("room").isEmpty()) {
                            obj.put("host", host);
                            obj.put("ip", host);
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
                    dispatch("rk-lan-close", "{\"role\":\"client\"}");
                }

                @Override
                public void onError(Exception ex) {
                    Log.w(TAG, "client error", ex);
                }
            };
            ws.connect();
            client = ws;
            return true;
        } catch (Exception e) {
            Log.w(TAG, "connect gagal", e);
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
            if (target != null && target.isOpen()) {
                target.send(message);
                return true;
            }
            boolean sent = false;
            synchronized (peersByCh) {
                for (WebSocket p : peers) {
                    if (p.isOpen()) { p.send(message); sent = true; }
                }
            }
            if (!sent && client != null && client.isOpen()) {
                client.send(message);
                sent = true;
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
