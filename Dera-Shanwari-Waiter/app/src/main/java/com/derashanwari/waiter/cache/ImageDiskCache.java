package com.derashanwari.waiter.cache;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.Handler;
import android.os.Looper;
import android.util.LruCache;
import android.widget.ImageView;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.ResponseBody;

/**
 * Persistent local disk + memory image cache so dining menu photos remain visible
 * offline across app restarts and airplane mode.
 */
public class ImageDiskCache {

    private static volatile ImageDiskCache INSTANCE;

    private final File cacheDir;
    private final LruCache<String, Bitmap> memoryCache;
    private final OkHttpClient httpClient;
    private final ExecutorService executor = Executors.newFixedThreadPool(3);
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private ImageDiskCache(Context context) {
        this.cacheDir = new File(context.getApplicationContext().getFilesDir(), "waiter_menu_images");
        if (!cacheDir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            cacheDir.mkdirs();
        }
        int maxMemKb = (int) (Runtime.getRuntime().maxMemory() / 1024L);
        int cacheSizeKb = Math.max(4096, maxMemKb / 10);
        this.memoryCache = new LruCache<String, Bitmap>(cacheSizeKb) {
            @Override
            protected int sizeOf(String key, Bitmap value) {
                return value.getByteCount() / 1024;
            }
        };
        this.httpClient = new OkHttpClient();
    }

    public static ImageDiskCache getInstance(Context context) {
        if (INSTANCE == null) {
            synchronized (ImageDiskCache.class) {
                if (INSTANCE == null) {
                    INSTANCE = new ImageDiskCache(context);
                }
            }
        }
        return INSTANCE;
    }

    public File fileForUrl(String url) {
        return new File(cacheDir, sha256Hex(url) + ".img");
    }

    public String downloadToDiskSync(String url) {
        if (url == null || url.trim().isEmpty()) return null;
        if (!url.startsWith("http://") && !url.startsWith("https://")) return null;
        File target = fileForUrl(url);
        if (target.exists() && target.length() > 128) {
            return target.getAbsolutePath();
        }
        try {
            Request req = new Request.Builder().url(url).get().build();
            try (Response resp = httpClient.newCall(req).execute()) {
                if (!resp.isSuccessful()) return null;
                ResponseBody body = resp.body();
                if (body == null) return null;
                try (InputStream is = body.byteStream(); FileOutputStream fos = new FileOutputStream(target)) {
                    byte[] buf = new byte[8192];
                    int read;
                    while ((read = is.read(buf)) != -1) {
                        fos.write(buf, 0, read);
                    }
                    fos.flush();
                }
                return target.exists() && target.length() > 128 ? target.getAbsolutePath() : null;
            }
        } catch (Exception e) {
            return null;
        }
    }

    public void loadInto(ImageView view, String localPath, String remoteUrl, int placeholderResId) {
        String key = (localPath != null && !localPath.isEmpty()) ? localPath : (remoteUrl != null ? remoteUrl : "");
        view.setTag(key);
        if (key.isEmpty()) {
            view.setImageResource(placeholderResId);
            return;
        }
        Bitmap cached = memoryCache.get(key);
        if (cached != null) {
            view.setImageBitmap(cached);
            return;
        }
        view.setImageResource(placeholderResId);
        executor.execute(() -> {
            Bitmap bmp = null;
            if (localPath != null && !localPath.isEmpty()) {
                File f = new File(localPath);
                if (f.exists()) {
                    bmp = decodeSampled(f.getAbsolutePath());
                }
            }
            if (bmp == null && remoteUrl != null && !remoteUrl.isEmpty()) {
                File f = fileForUrl(remoteUrl);
                if (!f.exists()) {
                    String saved = downloadToDiskSync(remoteUrl);
                    if (saved != null) f = new File(saved);
                }
                if (f.exists()) {
                    bmp = decodeSampled(f.getAbsolutePath());
                }
            }
            if (bmp != null) {
                memoryCache.put(key, bmp);
                final Bitmap finalBmp = bmp;
                mainHandler.post(() -> {
                    if (key.equals(view.getTag())) {
                        view.setImageBitmap(finalBmp);
                    }
                });
            }
        });
    }

    private Bitmap decodeSampled(String path) {
        try {
            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inJustDecodeBounds = true;
            BitmapFactory.decodeFile(path, opts);
            int inSampleSize = 1;
            int maxDim = 320;
            while ((opts.outWidth / inSampleSize) > maxDim || (opts.outHeight / inSampleSize) > maxDim) {
                inSampleSize *= 2;
            }
            opts.inJustDecodeBounds = false;
            opts.inSampleSize = inSampleSize;
            return BitmapFactory.decodeFile(path, opts);
        } catch (Exception e) {
            return null;
        }
    }

    private static String sha256Hex(String input) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] digest = md.digest((input == null ? "" : input).getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder(digest.length * 2);
            for (byte b : digest) {
                sb.append(String.format("%02x", b & 0xFF));
            }
            return sb.toString();
        } catch (Exception e) {
            return String.valueOf((input == null ? "" : input).hashCode());
        }
    }
}
