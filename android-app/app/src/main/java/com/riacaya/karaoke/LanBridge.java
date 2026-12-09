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

import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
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

    private final Context context;
    private final WebView webView;
    private WebSocketServer server;
    private WebSocketClient client;
    private final LinkedHashMap<Integer, WebSocket> peersByCh = new LinkedHashMap<>();
    private final LinkedHashSet<WebSocket> peers = new LinkedHashSet<>();
    private WifiManager.MulticastLock multicastLock;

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
    public String startServer() {
        String ip = localIp();
        if (server != null) {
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
        return "{\"ok\":true,\"port\":" + PORT + ",\"ip\":" + JSONObject.quote(ip) + "}";
    }

    @JavascriptInterface
    public boolean discover() {
        // Manual IP di UI; discovery otomatis tidak diperlukan.
        return false;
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
        try { if (server != null) server.stop(); } catch (Exception ignored) {}
        server = null;
        synchronized (peersByCh) { peers.clear(); peersByCh.clear(); }
        try { if (client != null) client.close(); } catch (Exception ignored) {}
        client = null;
        try { if (multicastLock != null) multicastLock.release(); } catch (Exception ignored) {}
        multicastLock = null;
    }
}
