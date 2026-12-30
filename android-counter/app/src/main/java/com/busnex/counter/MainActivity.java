package com.busnex.counter;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageInfo;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.Settings;
import android.view.Gravity;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.core.content.FileProvider;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;

public class MainActivity extends Activity {
    private static final String APP_URL = "https://busnex.vercel.app/counter-app/";
    private static final String RELEASE_API = "https://api.github.com/repos/targachcounter111-spec/BUSNEX/releases/latest";
    private static final String APK_NAME = "BUSNEX-Counter.apk";
    private WebView webView;
    private LinearLayout errorView;
    private long pendingDownloadId = -1L;
    private BroadcastReceiver downloadReceiver;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setStatusBarColor(Color.rgb(13, 96, 52));
        getWindow().setNavigationBarColor(Color.rgb(13, 96, 52));

        webView = new WebView(this);
        webView.setBackgroundColor(Color.WHITE);
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setLoadsImagesAutomatically(true);
        settings.setJavaScriptCanOpenWindowsAutomatically(true);
        settings.setSupportMultipleWindows(false);
        settings.setMediaPlaybackRequiresUserGesture(true);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) settings.setSafeBrowsingEnabled(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);

        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(webView, true);

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return routeUrl(request.getUrl().toString());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return routeUrl(url);
            }

            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                showWebView();
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) showError();
            }
        });

        webView.setWebChromeClient(new WebChromeClient());
        setContentView(webView);
        registerDownloadReceiver();
        if (savedInstanceState == null) webView.loadUrl(APP_URL);
        else webView.restoreState(savedInstanceState);
        checkForAppUpdate();
    }

    private void checkForAppUpdate() {
        new Thread(() -> {
            HttpURLConnection connection = null;
            try {
                connection = (HttpURLConnection) new URL(RELEASE_API).openConnection();
                connection.setRequestMethod("GET");
                connection.setConnectTimeout(7000);
                connection.setReadTimeout(7000);
                connection.setRequestProperty("Accept", "application/vnd.github+json");
                connection.setRequestProperty("X-GitHub-Api-Version", "2022-11-28");
                if (connection.getResponseCode() != 200) return;
                BufferedReader reader = new BufferedReader(new InputStreamReader(connection.getInputStream()));
                StringBuilder jsonText = new StringBuilder();
                String line;
                while ((line = reader.readLine()) != null) jsonText.append(line);
                reader.close();

                JSONObject release = new JSONObject(jsonText.toString());
                String body = release.optString("body", "");
                String marker = "BUSNEX_VERSION_CODE=";
                int markerIndex = body.indexOf(marker);
                if (markerIndex < 0) return;
                int end = markerIndex + marker.length();
                while (end < body.length() && Character.isDigit(body.charAt(end))) end++;
                int latestCode = Integer.parseInt(body.substring(markerIndex + marker.length(), end));
                int currentCode = getCurrentVersionCode();
                if (latestCode <= currentCode) return;

                String apkUrl = null;
                org.json.JSONArray assets = release.optJSONArray("assets");
                if (assets != null) {
                    for (int i = 0; i < assets.length(); i++) {
                        JSONObject asset = assets.optJSONObject(i);
                        if (asset != null && APK_NAME.equals(asset.optString("name"))) {
                            apkUrl = asset.optString("browser_download_url");
                            break;
                        }
                    }
                }
                if (apkUrl == null || apkUrl.isEmpty()) return;
                final String downloadUrl = apkUrl;
                final String version = release.optString("tag_name", "নতুন সংস্করণ");
                runOnUiThread(() -> showUpdateDialog(version, downloadUrl));
            } catch (Exception ignored) {
                // Update checks are best-effort and must never block app startup.
            } finally {
                if (connection != null) connection.disconnect();
            }
        }).start();
    }

    private int getCurrentVersionCode() {
        try {
            PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
            if (Build.VERSION.SDK_INT >= 28) return (int) info.getLongVersionCode();
            return info.versionCode;
        } catch (Exception ignored) {
            return 1;
        }
    }

    private void showUpdateDialog(String version, String apkUrl) {
        if (isFinishing()) return;
        new AlertDialog.Builder(this)
                .setTitle("BUSNEX-এর নতুন আপডেট")
                .setMessage(version + " সংস্করণ পাওয়া গেছে। এখন ডাউনলোড করে আপডেট করবেন?")
                .setNegativeButton("পরে", (dialog, which) -> dialog.dismiss())
                .setPositiveButton("আপডেট", (dialog, which) -> downloadUpdate(apkUrl))
                .show();
    }

    private void downloadUpdate(String apkUrl) {
        try {
            DownloadManager manager = (DownloadManager) getSystemService(DOWNLOAD_SERVICE);
            DownloadManager.Request request = new DownloadManager.Request(Uri.parse(apkUrl));
            request.setTitle("BUSNEX Android Update");
            request.setDescription("BUSNEX-এর নতুন সংস্করণ ডাউনলোড হচ্ছে");
            request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            request.setDestinationInExternalFilesDir(this, Environment.DIRECTORY_DOWNLOADS, APK_NAME);
            pendingDownloadId = manager.enqueue(request);
        } catch (Exception error) {
            new AlertDialog.Builder(this).setMessage("আপডেট ডাউনলোড করা যায়নি। পরে আবার চেষ্টা করুন।")
                    .setPositiveButton("ঠিক আছে", null).show();
        }
    }

    private void registerDownloadReceiver() {
        downloadReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                long id = intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1L);
                if (id == pendingDownloadId) installDownloadedUpdate();
            }
        };
        IntentFilter filter = new IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE);
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(downloadReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
        else registerReceiver(downloadReceiver, filter);
    }

    private void installDownloadedUpdate() {
        File apk = new File(getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), APK_NAME);
        if (!apk.exists()) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !getPackageManager().canRequestPackageInstalls()) {
            new AlertDialog.Builder(this)
                    .setTitle("Install permission প্রয়োজন")
                    .setMessage("BUSNEX আপডেট ইনস্টল করতে এই অ্যাপের জন্য Install unknown apps অনুমতি চালু করুন।")
                    .setNegativeButton("পরে", null)
                    .setPositiveButton("Settings", (dialog, which) -> {
                        Intent settingsIntent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                                Uri.parse("package:" + getPackageName()));
                        startActivity(settingsIntent);
                    }).show();
            return;
        }
        try {
            Uri contentUri = FileProvider.getUriForFile(this, getPackageName() + ".fileprovider", apk);
            Intent install = new Intent(Intent.ACTION_VIEW);
            install.setDataAndType(contentUri, "application/vnd.android.package-archive");
            install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(install);
        } catch (Exception ignored) {
            new AlertDialog.Builder(this).setMessage("আপডেট ইনস্টল শুরু করা যায়নি। Downloads থেকে APK ফাইলটি খুলুন।")
                    .setPositiveButton("ঠিক আছে", null).show();
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (pendingDownloadId != -1L && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                && getPackageManager().canRequestPackageInstalls()) installDownloadedUpdate();
    }

    private boolean routeUrl(String rawUrl) {
        Uri uri = Uri.parse(rawUrl);
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase();
        String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase();
        if ("https".equals(scheme) && ("busnex.vercel.app".equals(host) || host.endsWith(".busnex.vercel.app"))) return false;
        if ("tel".equals(scheme) || "mailto".equals(scheme) || "sms".equals(scheme)
                || "whatsapp".equals(scheme) || "intent".equals(scheme) || "market".equals(scheme)) {
            try {
                Intent intent = "intent".equals(scheme) ? Intent.parseUri(rawUrl, Intent.URI_INTENT_SCHEME)
                        : new Intent(Intent.ACTION_VIEW, uri);
                startActivity(intent);
            } catch (Exception ignored) { }
            return true;
        }
        if ("https".equals(scheme) || "http".equals(scheme)) {
            try { startActivity(new Intent(Intent.ACTION_VIEW, uri)); }
            catch (ActivityNotFoundException ignored) { }
            return true;
        }
        return true;
    }

    private void showWebView() {
        if (webView != null) webView.setVisibility(View.VISIBLE);
        if (errorView != null) errorView.setVisibility(View.GONE);
    }

    private void showError() {
        if (errorView == null) {
            errorView = new LinearLayout(this);
            errorView.setOrientation(LinearLayout.VERTICAL);
            errorView.setGravity(Gravity.CENTER);
            errorView.setPadding(36, 36, 36, 36);
            errorView.setBackgroundColor(Color.WHITE);
            TextView title = new TextView(this);
            title.setText("BUSNEX সংযোগ পাওয়া যাচ্ছে না");
            title.setTextColor(Color.rgb(13, 96, 52));
            title.setTextSize(21);
            title.setGravity(Gravity.CENTER);
            errorView.addView(title);
            TextView message = new TextView(this);
            message.setText("ইন্টারনেট সংযোগ পরীক্ষা করে আবার চেষ্টা করুন।");
            message.setTextColor(Color.DKGRAY);
            message.setTextSize(15);
            message.setGravity(Gravity.CENTER);
            LinearLayout.LayoutParams messageParams = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
            messageParams.topMargin = 14;
            errorView.addView(message, messageParams);
            Button retry = new Button(this);
            retry.setText("আবার চেষ্টা করুন");
            retry.setOnClickListener(v -> { showWebView(); webView.loadUrl(APP_URL); });
            LinearLayout.LayoutParams buttonParams = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
            buttonParams.topMargin = 22;
            errorView.addView(retry, buttonParams);
        }
        ((android.view.ViewGroup) webView.getParent()).addView(errorView);
        webView.setVisibility(View.GONE);
        errorView.setVisibility(View.VISIBLE);
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        if (webView != null) webView.saveState(outState);
        super.onSaveInstanceState(outState);
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) webView.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        if (downloadReceiver != null) {
            try { unregisterReceiver(downloadReceiver); } catch (Exception ignored) { }
        }
        if (webView != null) {
            webView.stopLoading();
            webView.setWebViewClient(null);
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
