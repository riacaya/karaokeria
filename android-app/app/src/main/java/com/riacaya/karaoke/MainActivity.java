package com.riacaya.karaoke;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Insets;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import org.json.JSONObject;

import androidx.webkit.WebViewAssetLoader;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

public class MainActivity extends Activity {

    private static final String APP_BASE = "https://riacaya.github.io/karaokeria/";
    private static final String LOCAL_URL = "https://appassets.androidplatform.net/assets/web/index.html";
    private static final int REQ_PERMISSIONS = 71;
    private static final int REQ_FILE = 72;
    private static final String[] REQUIRED = new String[] {
            Manifest.permission.RECORD_AUDIO,
            Manifest.permission.CAMERA,
            Manifest.permission.ACCESS_FINE_LOCATION,
            Manifest.permission.ACCESS_COARSE_LOCATION
    };

    private WebView web;
    private FrameLayout root;
    private View customView;
    private WebChromeClient.CustomViewCallback customViewCallback;
    private ValueCallback<Uri[]> fileCallback;
    private WebViewAssetLoader assetLoader;
    private LanBridge lanBridge;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setRequestedOrientation(android.content.pm.ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        root = new FrameLayout(this);
        root.setId(View.generateViewId());
        setContentView(root);
        applyEdgeToEdgeInsets();

        web = new WebView(this);
        root.addView(web, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        assetLoader = new WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
                .build();

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        s.setSupportMultipleWindows(false);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        s.setUserAgentString(s.getUserAgentString() + " RiaKaraokeApp/1.0");
        web.clearCache(true);

        lanBridge = new LanBridge(this, web);
        web.addJavascriptInterface(lanBridge, "RKLAN");
        web.addJavascriptInterface(new AudioRouteBridge(this), "RKAudioRoute");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                try {
                    WebResourceResponse r = assetLoader.shouldInterceptRequest(request.getUrl());
                    if (r != null) return r;
                } catch (Exception ignored) {}
                return super.shouldInterceptRequest(view, request);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return handleUrl(request.getUrl());
            }

            @Override
            @SuppressWarnings("deprecation")
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return handleUrl(Uri.parse(url));
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(() -> {
                    String origin = request.getOrigin() == null ? "" : request.getOrigin().toString();
                    boolean allowed = origin.startsWith("https://appassets.androidplatform.net/")
                            || origin.startsWith("https://riacaya.github.io/")
                            || origin.startsWith("http://127.0.0.1")
                            || origin.startsWith("http://localhost")
                            || origin.startsWith("http://");
                    if (!allowed || request.getResources() == null) {
                        request.deny();
                        return;
                    }
                    List<String> granted = new ArrayList<>();
                    for (String resource : request.getResources()) {
                        if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resource)) {
                            if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                                granted.add(resource);
                            }
                        } else if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resource)) {
                            if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                                granted.add(resource);
                            }
                        } else {
                            granted.add(resource);
                        }
                    }
                    if (!granted.isEmpty()) request.grant(granted.toArray(new String[0]));
                    else {
                        request.deny();
                        askMediaPermissions();
                    }
                });
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                             FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;
                try {
                    Intent intent = params.createIntent();
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    startActivityForResult(intent, REQ_FILE);
                } catch (Exception e) {
                    fileCallback = null;
                    return false;
                }
                return true;
            }

            @Override
            public void onShowCustomView(View view, CustomViewCallback callback) {
                if (customView != null) {
                    callback.onCustomViewHidden();
                    return;
                }
                customView = view;
                customViewCallback = callback;
                root.addView(customView, new FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
                web.setVisibility(View.GONE);
                setRequestedOrientation(android.content.pm.ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
            }

            @Override
            public void onHideCustomView() {
                if (customView == null) return;
                root.removeView(customView);
                customView = null;
                web.setVisibility(View.VISIBLE);
                setRequestedOrientation(android.content.pm.ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
                if (customViewCallback != null) {
                    customViewCallback.onCustomViewHidden();
                    customViewCallback = null;
                }
            }
        });

        askMediaPermissions();
        web.loadUrl(localUrl(getIntent()));
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (intent == null) return;
        setIntent(intent);
        String url = localUrl(intent);
        if (web != null && !url.equals(web.getUrl())) web.loadUrl(url);
    }

    private String localUrl(Intent intent) {
        Uri data = intent == null ? null : intent.getData();
        if (data == null) return LOCAL_URL;
        String dataString = data.toString();
        if (!dataString.startsWith(APP_BASE)) return LOCAL_URL;

        List<String> params = new ArrayList<>();
        addParam(params, data, "mic");
        addParam(params, data, "ch");
        addParam(params, data, "host");
        addParam(params, data, "lan");
        addParam(params, data, "mode");
        return params.isEmpty() ? LOCAL_URL : (LOCAL_URL + "?" + String.join("&", params));
    }

    private void addParam(List<String> params, Uri data, String key) {
        String value = data.getQueryParameter(key);
        if (value != null && !value.trim().isEmpty()) {
            params.add(Uri.encode(key) + "=" + Uri.encode(value));
        }
    }

    private boolean handleUrl(Uri uri) {
        if (uri == null) return false;
        String u = uri.toString();
        if (u.startsWith(LOCAL_URL) || u.startsWith("https://appassets.androidplatform.net/")) return false;
        if (u.startsWith(APP_BASE) || u.startsWith("about:")) return false;
        if (u.startsWith("http://") || u.startsWith("https://")) {
            try { startActivity(new Intent(Intent.ACTION_VIEW, uri)); } catch (Exception ignored) { }
            return true;
        }
        return false;
    }

    private void askMediaPermissions() {
        if (Build.VERSION.SDK_INT < 23) return;
        List<String> required = new ArrayList<>(Arrays.asList(REQUIRED));
        // Wi-Fi Direct discovery: Android 13+ pakai NEARBY_WIFI_DEVICES.
        if (Build.VERSION.SDK_INT >= 33) {
            required.add(Manifest.permission.NEARBY_WIFI_DEVICES);
        }
        List<String> missing = new ArrayList<>();
        for (String permission : required) {
            if (checkSelfPermission(permission) != PackageManager.PERMISSION_GRANTED) {
                missing.add(permission);
            }
        }
        if (!missing.isEmpty()) {
            requestPermissions(missing.toArray(new String[0]), REQ_PERMISSIONS);
        }
    }

    /**
     * Android 11+ (dan wajib di Android 15/targetSdk 35): konten bisa mengalir
     * di belakang bar status & navigasi. Beri padding sesuai inset sistem agar
     * UI tidak menabrak bar atas/bawah.
     */
    private void applyEdgeToEdgeInsets() {
        if (Build.VERSION.SDK_INT < 30) return;
        getWindow().setDecorFitsSystemWindows(false);
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            return insets;
        });
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(requestCode, permissions, results);
        // Jangan reload WebView; reload memutus koneksi/proses yang sedang berjalan.
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQ_FILE) {
            if (fileCallback != null) {
                Uri[] result = null;
                if (resultCode == RESULT_OK && data != null && data.getDataString() != null) {
                    result = new Uri[]{Uri.parse(data.getDataString())};
                }
                fileCallback.onReceiveValue(result);
                fileCallback = null;
            }
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) web.onResume();
    }

    @Override
    protected void onPause() {
        if (web != null) web.onPause();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        if (lanBridge != null) {
            try { lanBridge.stop(); } catch (Exception ignored) {}
        }
        if (web != null) {
            try { web.destroy(); } catch (Exception ignored) {}
            web = null;
        }
        super.onDestroy();
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_BACK) {
            if (customView != null) {
                customViewCallbackCustomHide();
                return true;
            }
            if (web != null && web.canGoBack()) {
                web.goBack();
                return true;
            }
        }
        return super.onKeyDown(keyCode, event);
    }

    private void customViewCallbackCustomHide() {
        if (customViewCallback != null) customViewCallback.onCustomViewHidden();
        if (customView != null) {
            root.removeView(customView);
            customView = null;
        }
        if (web != null) web.setVisibility(View.VISIBLE);
        customViewCallback = null;
    }

    public static class AudioRouteBridge {
        private final Context context;

        AudioRouteBridge(Context context) {
            this.context = context.getApplicationContext();
        }

        @JavascriptInterface
        public String getRouteInfo() {
            try {
                AudioManager am = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
                JSONObject o = new JSONObject();
                boolean wired = false;
                boolean btOut = false;
                boolean btSco = false;
                boolean btA2dp = false;
                if (am != null) {
                    if (Build.VERSION.SDK_INT >= 23) {
                        AudioDeviceInfo[] outs = am.getDevices(AudioManager.GET_DEVICES_OUTPUTS);
                        for (AudioDeviceInfo d : outs) {
                            int t = d.getType();
                            if (t == AudioDeviceInfo.TYPE_WIRED_HEADPHONES
                                    || t == AudioDeviceInfo.TYPE_WIRED_HEADSET
                                    || t == AudioDeviceInfo.TYPE_USB_HEADSET) {
                                wired = true;
                            }
                            if (t == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP) {
                                btOut = true;
                                btA2dp = true;
                            }
                            if (t == AudioDeviceInfo.TYPE_BLUETOOTH_SCO
                                    || t == AudioDeviceInfo.TYPE_BLE_HEADSET
                                    || t == AudioDeviceInfo.TYPE_BLE_SPEAKER
                                    || t == AudioDeviceInfo.TYPE_HEARING_AID) {
                                btOut = true;
                            }
                            if (t == AudioDeviceInfo.TYPE_BLUETOOTH_SCO || t == AudioDeviceInfo.TYPE_BLE_HEADSET) {
                                btSco = true;
                            }
                        }
                    } else {
                        //noinspection deprecation
                        wired = am.isWiredHeadsetOn();
                        //noinspection deprecation
                        btA2dp = am.isBluetoothA2dpOn();
                        //noinspection deprecation
                        btSco = am.isBluetoothScoOn();
                        btOut = btA2dp || btSco;
                    }
                    try {
                        //noinspection deprecation
                        if (!btA2dp) btA2dp = am.isBluetoothA2dpOn();
                    } catch (Exception ignored) {}
                }
                o.put("wiredHeadset", wired);
                o.put("bluetoothOutput", btOut);
                o.put("bluetoothA2dp", btA2dp);
                o.put("bluetoothSco", btSco);
                o.put("sdk", Build.VERSION.SDK_INT);
                return o.toString();
            } catch (Exception e) {
                return "{\"error\":\"" + String.valueOf(e.getMessage()).replace("\"", "'") + "\"}";
            }
        }

        @JavascriptInterface
        public void openBluetoothSettings() {
            try {
                Intent i = new Intent(Settings.ACTION_BLUETOOTH_SETTINGS);
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(i);
            } catch (Exception ignored) {}
        }

        @JavascriptInterface
        public void openSoundSettings() {
            try {
                Intent i = new Intent(Settings.ACTION_SOUND_SETTINGS);
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(i);
            } catch (Exception ignored) {}
        }
    }

}
