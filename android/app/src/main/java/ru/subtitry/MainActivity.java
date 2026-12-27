package ru.subtitry;

import android.app.Activity;
import android.app.DownloadManager;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Environment;
import android.webkit.CookieManager;
import android.webkit.DownloadListener;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import java.io.UnsupportedEncodingException;
import java.net.URLDecoder;

/**
 * «Субтитры» — бесплатное Android-приложение.
 * Открывает веб-версию сервиса (GitHub Pages), поддерживает скачивание
 * файлов (TXT/SRT/VTT) через DownloadManager, кнопку «Назад» и офлайн-заглушку.
 *
 * Если сайт переедет на другой адрес — поменяйте только SITE_URL ниже.
 */
public class MainActivity extends Activity {

    // TODO: заменить на ваш публичный адрес сайта после публикации на GitHub Pages.
    private static final String SITE_URL = "https://simakmuslim-source.github.io/Transcription-YouTube-site-sub/";

    private WebView webView;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        webView = new WebView(this);
        setContentView(webView);

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setBuiltInZoomControls(true);
        s.setDisplayZoomControls(false);
        s.setSupportZoom(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);

        CookieManager.getInstance().setAcceptCookie(true);

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                // Ссылки на YouTube открываем в браузере, остальное — внутри приложения
                if (url.contains("youtube.com") || url.contains("youtu.be")) {
                    Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                    startActivity(intent);
                    return true;
                }
                return false;
            }

            @Override
            public void onReceivedError(WebView view, int errorCode, String description, String failingUrl) {
                view.loadDataWithBaseURL(null,
                        "<html><body style=\"font-family:sans-serif;padding:24px;background:#0f0f12;color:#f5f5f7\">" +
                        "<h2>Нет соединения</h2><p>Проверьте интернет и попробуйте снова.</p>" +
                        "<button onclick=\"location.reload()\" style=\"padding:12px 20px;border-radius:12px;border:0;background:#ff2d55;color:#fff;font-weight:bold\">Обновить</button>" +
                        "</body></html>", "text/html", "UTF-8", null);
            }
        });
        webView.setWebChromeClient(new WebChromeClient());

        webView.setDownloadListener(new DownloadListener() {
            @Override
            public void onDownloadStart(String url, String userAgent, String contentDisposition,
                                        String mimeType, long contentLength) {
                String fileName = guessFileName(url, contentDisposition, mimeType);
                try {
                    DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url));
                    req.setMimeType(mimeType);
                    req.setTitle(fileName);
                    req.setDescription("Субтитры");
                    req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                    req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName);
                    String cookies = CookieManager.getInstance().getCookie(url);
                    if (cookies != null) req.addRequestHeader("Cookie", cookies);
                    req.addRequestHeader("User-Agent", userAgent);
                    DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
                    dm.enqueue(req);
                    Toast.makeText(MainActivity.this, "Скачивание: " + fileName, Toast.LENGTH_LONG).show();
                } catch (Exception e) {
                    Toast.makeText(MainActivity.this, "Не удалось скачать файл", Toast.LENGTH_LONG).show();
                }
            }
        });

        if (savedInstanceState == null) {
            webView.loadUrl(SITE_URL);
        } else {
            webView.restoreState(savedInstanceState);
        }
    }

    private String guessFileName(String url, String contentDisposition, String mimeType) {
        String name = "subtitles.txt";
        if (contentDisposition != null) {
            int idx = contentDisposition.indexOf("filename=");
            if (idx >= 0) {
                name = contentDisposition.substring(idx + 9).replace("\"", "").trim();
            }
        } else if (url != null) {
            String path = Uri.parse(url).getLastPathSegment();
            if (path != null && path.contains(".")) name = path;
        }
        try {
            name = URLDecoder.decode(name, "UTF-8");
        } catch (UnsupportedEncodingException ignored) {
        }
        name = name.replaceAll("[\\\\/:*?\"<>|]", "-").trim();
        if (name.isEmpty()) name = "subtitles.txt";
        if (!name.contains(".") && mimeType != null) {
            if (mimeType.contains("vtt")) name += ".vtt";
            else if (mimeType.contains("srt")) name += ".srt";
            else name += ".txt";
        }
        return name;
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        if (webView != null) webView.saveState(outState);
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.destroy();
        }
        super.onDestroy();
    }
}
