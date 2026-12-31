package local.epub.reader;

import android.Manifest;
import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.Settings;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.*;
import android.widget.Toast;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;

/** Local assets only. No INTERNET permission; phone-library files are served locally through shouldInterceptRequest. */
public class MainActivity extends Activity {
    private WebView web;
    private boolean lightPage;
    private ValueCallback<Uri[]> picker;
    private static final String PHONE_BOOK_HOST = "phone-books.local";
    private volatile boolean destroyed = false;
    private final java.util.concurrent.atomic.AtomicInteger scanGen = new java.util.concurrent.atomic.AtomicInteger();

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        web = new WebView(this);
        setContentView(web);
        getWindow().setStatusBarColor(Color.BLACK);
        getWindow().setNavigationBarColor(Color.BLACK);
        web.setBackgroundColor(Color.BLACK);
        if (Build.VERSION.SDK_INT >= 30) {
            // Pad the WebView past a display cutout/notch, then consume the cutout inset so the page's
            // CSS env(safe-area-inset-*) does not pad the same gap a second time. The padding strip is
            // painted with the WebView background colour, which the page keeps in sync with its theme.
            web.setOnApplyWindowInsetsListener((v, insets) -> {
                android.graphics.Insets cut = insets.getInsets(WindowInsets.Type.displayCutout());
                v.setPadding(cut.left, cut.top, cut.right, cut.bottom);
                return new WindowInsets.Builder(insets)
                    .setInsets(WindowInsets.Type.displayCutout(), android.graphics.Insets.NONE)
                    .setInsets(WindowInsets.Type.systemBars(), android.graphics.Insets.NONE)
                    .build();
            });
        }
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setAllowFileAccessFromFileURLs(false);
        s.setAllowUniversalAccessFromFileURLs(false);
        s.setBuiltInZoomControls(false);
        s.setTextZoom(100);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView w, String url) { return true; }
            @Override public WebResourceResponse shouldInterceptRequest(WebView w, String url) {
                if (url != null && url.startsWith("https://" + PHONE_BOOK_HOST + "/book")) return phoneBookResponse(url);
                if (url != null && (url.startsWith("https:") || url.startsWith("http:")))
                    return new WebResourceResponse("text/plain", "UTF-8", new ByteArrayInputStream(new byte[0]));
                return null;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView w, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (picker != null) picker.onReceiveValue(null);
                picker = callback;
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                boolean epubPicker = false;
                for (String type : params.getAcceptTypes()) {
                    if ("application/epub+zip".equals(type) || ".epub".equals(type)) epubPicker = true;
                }
                intent.setType(epubPicker ? "application/epub+zip" : "*/*");
                intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
                try { startActivityForResult(intent, 40); }
                catch(Exception e) { picker.onReceiveValue(null); picker=null; Toast.makeText(MainActivity.this,"Install a file picker to open books.",Toast.LENGTH_LONG).show(); }
                return true;
            }
        });
        web.addJavascriptInterface(new LibraryBridge(), "AndroidLibrary");
        web.loadUrl("file:///android_asset/index.html");
        applyImmersive();
    }

    /** Full-screen reading: status and navigation bars stay hidden and appear transiently on an edge swipe. */
    private void applyImmersive() {
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            WindowInsetsController controller = getWindow().getInsetsController();
            if (controller != null) {
                controller.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                controller.setSystemBarsAppearance(
                    lightPage ? WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS : 0,
                    WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS);
                controller.hide(WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars());
            }
        } else {
            getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | (lightPage && Build.VERSION.SDK_INT >= 23 ? View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR : 0)
                | (lightPage && Build.VERSION.SDK_INT >= 26 ? View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR : 0)
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_FULLSCREEN
                | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
        }
    }

    @Override public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) applyImmersive();
    }

    @Override protected void onResume() {
        super.onResume();
        if (web != null) web.post(() -> web.evaluateJavascript("window.__androidAccessChanged&&window.__androidAccessChanged()", null));
    }

    @Override protected void onPause() {
        if (web != null) web.evaluateJavascript("window.__saveReadingPosition&&window.__saveReadingPosition()", null);
        super.onPause();
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request,result,data);
        if(request!=40 || picker==null)return;
        ArrayList<Uri> uris = new ArrayList<>();
        if(result==RESULT_OK && data!=null) {
            ClipData clip=data.getClipData();
            if(clip!=null)for(int i=0;i<clip.getItemCount();i++)uris.add(clip.getItemAt(i).getUri());
            else if(data.getData()!=null)uris.add(data.getData());
        }
        picker.onReceiveValue(uris.isEmpty()?null:uris.toArray(new Uri[0]));picker=null;
    }

    @Override public void onRequestPermissionsResult(int request, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(request, permissions, grantResults);
        if (request == 41) postJs("window.__androidAccessChanged&&window.__androidAccessChanged()");
    }

    @Override public void onBackPressed(){
        web.evaluateJavascript("(function(){if(!document.getElementById('overlay').hidden){document.getElementById('close').click();return true;}var m=document.getElementById('meaning');if(!m.hidden){m.dispatchEvent(new Event('dismiss'));return true;}if(window.innerWidth<=900&&document.body.classList.contains('expanded')){document.body.classList.remove('expanded');return true;}return false;})()", result->{if(!"true".equals(result))finish();});
    }

    @Override protected void onDestroy(){destroyed=true;scanGen.incrementAndGet();if(picker!=null)picker.onReceiveValue(null);web.destroy();super.onDestroy();}

    private boolean hasStorageAccess() {
        if (Build.VERSION.SDK_INT >= 30) return Environment.isExternalStorageManager();
        if (Build.VERSION.SDK_INT >= 23) return checkSelfPermission(Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED;
        return true;
    }

    private void postJs(String js) {
        if (destroyed) return;
        runOnUiThread(() -> { if (!destroyed && web != null) web.evaluateJavascript(js, null); });
    }

    /** Local-only bridge for the "On this phone" books section. */
    private class LibraryBridge {
        @JavascriptInterface public boolean granted() { return hasStorageAccess(); }

        /** Keeps the native WebView background (visible in the notch padding strip) in step with the page theme. */
        @JavascriptInterface public void setPageColor(String color) {
            final int bg;
            try { bg = Color.parseColor(color); } catch (Exception e) { return; }
            runOnUiThread(() -> {
                if (destroyed || web == null) return;
                lightPage = bg == Color.WHITE;
                web.setBackgroundColor(bg);
                getWindow().setStatusBarColor(Build.VERSION.SDK_INT >= 23 ? bg : Color.BLACK);
                getWindow().setNavigationBarColor(Build.VERSION.SDK_INT >= 26 ? bg : Color.BLACK);
                applyImmersive();
            });
        }

        @JavascriptInterface public void requestAccess() {
            runOnUiThread(() -> {
                if (Build.VERSION.SDK_INT >= 30) {
                    try {
                        startActivity(new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:" + getPackageName())));
                    } catch (Exception e) {
                        try { startActivity(new Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION)); }
                        catch (Exception ignored) { Toast.makeText(MainActivity.this, "Open Settings > Apps > epub-reader > Permissions to allow file access.", Toast.LENGTH_LONG).show(); }
                    }
                } else if (Build.VERSION.SDK_INT >= 23) {
                    requestPermissions(new String[]{Manifest.permission.READ_EXTERNAL_STORAGE}, 41);
                }
            });
        }

        @JavascriptInterface public void listBooks() {
            if (!hasStorageAccess()) { postJs("window.__phoneBooksError&&window.__phoneBooksError('permission')"); return; }
            final int gen = scanGen.incrementAndGet();
            new Thread(() -> {
                try {
                    String json = scanBooksJson();
                    if (!destroyed && gen == scanGen.get()) postJs("window.__phoneBooks&&window.__phoneBooks(" + JSONObject.quote(json) + ")");
                } catch (Exception e) {
                    if (!destroyed && gen == scanGen.get()) postJs("window.__phoneBooksError&&window.__phoneBooksError(" + JSONObject.quote(String.valueOf(e.getMessage())) + ")");
                }
            }).start();
        }
    }

    private String scanBooksJson() {
        File root = Environment.getExternalStorageDirectory();
        ArrayList<File> found = new ArrayList<>();
        long deadline = System.currentTimeMillis() + 8000;
        walk(root, 0, found, deadline);
        Collections.sort(found, (a, b) -> Long.compare(b.lastModified(), a.lastModified()));
        JSONArray arr = new JSONArray();
        String base = root.getAbsolutePath();
        for (File f : found) {
            try {
                JSONObject o = new JSONObject();
                o.put("path", f.getAbsolutePath());
                o.put("name", f.getName());
                o.put("title", f.getName().replaceAll("(?i)\\.epub$", ""));
                o.put("size", f.length());
                o.put("modified", f.lastModified());
                String parent = f.getParent();
                String folder = "Internal storage";
                if (parent != null && parent.startsWith(base) && parent.length() > base.length()) folder = parent.substring(base.length() + 1);
                o.put("folder", folder);
                arr.put(o);
            } catch (Exception ignored) {}
        }
        return arr.toString();
    }

    private void walk(File dir, int depth, ArrayList<File> out, long deadline) {
        if (dir == null || depth > 6 || out.size() >= 500 || System.currentTimeMillis() > deadline) return;
        File[] files = dir.listFiles();
        if (files == null) return;
        for (File f : files) {
            if (f.getName().startsWith(".")) continue;
            if (f.isDirectory()) {
                if (depth == 0 && (f.getName().equals("Android") || f.getName().equals("data") || f.getName().equals("obb"))) continue;
                walk(f, depth + 1, out, deadline);
            } else if (f.isFile() && f.getName().toLowerCase(Locale.ROOT).endsWith(".epub") && f.length() > 0) {
                out.add(f);
            }
            if (out.size() >= 500 || System.currentTimeMillis() > deadline) return;
        }
    }

    private WebResourceResponse phoneBookResponse(String url) {
        try {
            String path = Uri.parse(url).getQueryParameter("path");
            File root = Environment.getExternalStorageDirectory();
            File file = path == null ? null : new File(path);
            if (file != null && file.isFile() && file.getName().toLowerCase(Locale.ROOT).endsWith(".epub") && hasStorageAccess()) {
                String canonical = file.getCanonicalPath(), base = root.getCanonicalPath();
                if (canonical.startsWith(base + File.separator)) {
                    WebResourceResponse response = new WebResourceResponse("application/epub+zip", null, new FileInputStream(file));
                    Map<String, String> headers = new HashMap<>();
                    headers.put("Access-Control-Allow-Origin", "*");
                    headers.put("Cache-Control", "no-store");
                    response.setResponseHeaders(headers);
                    return response;
                }
            }
        } catch (Exception ignored) {}
        Map<String, String> headers = new HashMap<>();
        headers.put("Access-Control-Allow-Origin", "*");
        return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", headers, new ByteArrayInputStream(new byte[0]));
    }
}
