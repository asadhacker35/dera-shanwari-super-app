package com.shanwari.admin.services;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.Handler;
import android.os.Looper;
import android.util.LruCache;
import android.widget.ImageView;

import com.shanwari.admin.utils.FormatUtils;

import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Lightweight image loader with in-memory LruCache and background thread decoding.
 */
public final class ImageLoader {
    private static final int CACHE_KB = (int) (Runtime.getRuntime().maxMemory() / 1024 / 8);
    private static final LruCache<String, Bitmap> MEMORY_CACHE = new LruCache<String, Bitmap>(Math.max(4096, CACHE_KB)) {
        @Override
        protected int sizeOf(String key, Bitmap value) {
            return value.getByteCount() / 1024;
        }
    };
    private static final ExecutorService EXEC = Executors.newFixedThreadPool(3);
    private static final Handler MAIN = new Handler(Looper.getMainLooper());

    private ImageLoader() {}

    public static void load(ImageView target, String url, int placeholderResId) {
        if (target == null) return;
        target.setImageResource(placeholderResId);
        if (!FormatUtils.isSafeHttpUrl(url)) {
            target.setTag(null);
            return;
        }
        String cleanUrl = url.trim();
        target.setTag(cleanUrl);
        Bitmap cached = MEMORY_CACHE.get(cleanUrl);
        if (cached != null) {
            target.setImageBitmap(cached);
            return;
        }
        EXEC.execute(() -> {
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL(cleanUrl).openConnection();
                conn.setConnectTimeout(8000);
                conn.setReadTimeout(8000);
                conn.setDoInput(true);
                conn.connect();
                try (InputStream is = conn.getInputStream()) {
                    Bitmap bmp = BitmapFactory.decodeStream(is);
                    if (bmp != null) {
                        MEMORY_CACHE.put(cleanUrl, bmp);
                        MAIN.post(() -> {
                            Object tag = target.getTag();
                            if (cleanUrl.equals(tag)) {
                                target.setImageBitmap(bmp);
                            }
                        });
                    }
                }
            } catch (Throwable ignored) {
                // Keep placeholder safely on error
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }
}
