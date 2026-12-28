package com.derashanwari.counter.cache;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.Handler;
import android.os.Looper;
import android.util.LruCache;
import android.widget.ImageView;

import com.derashanwari.counter.R;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;

/**
 * Persistent local disk + memory image cache for menu product images.
 * Downloads product images on first online sync so POS Menu renders product photos
 * instantly even in 100% offline / Airplane mode.
 */
public class ImageDiskCache {

    private static volatile ImageDiskCache INSTANCE;

    private final File cacheDir;
    private final LruCache<String, Bitmap> memoryCache;
    private final ExecutorService executor = Executors.newFixedThreadPool(3);
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final OkHttpClient httpClient = new OkHttpClient();

    private ImageDiskCache(Context context) {
        this.cacheDir = new File(context.getApplicationContext().getFilesDir(), "menu_images");
        if (!cacheDir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            cacheDir.mkdirs();
        }
        int maxMemKb = (int) (Runtime.getRuntime().maxMemory() / 1024);
        int cacheSizeKb = Math.min(maxMemKb / 8, 16 * 1024);
        this.memoryCache = new LruCache<String, Bitmap>(cacheSizeKb) {
            @Override
            protected int sizeOf(String key, Bitmap value) {
                return value.getByteCount() / 1024;
            }
        };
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

    public File getLocalFileForUrl(String url) {
        if (url == null || url.trim().isEmpty()) return null;
        return new File(cacheDir, hashUrl(url.trim()) + ".img");
    }

    /**
     * Prefetches a product image to persistent app storage if not already cached locally.
     * Returns the absolute local file path if available.
     */
    public String prefetchBlocking(String url) {
        if (url == null || !url.trim().startsWith("https://")) return null;
        File target = getLocalFileForUrl(url);
        if (target == null) return null;
        if (target.exists() && target.length() > 100) {
            return target.getAbsolutePath();
        }
        Request req = new Request.Builder().url(url.trim()).build();
        try (Response resp = httpClient.newCall(req).execute()) {
            if (!resp.isSuccessful() || resp.body() == null) return null;
            byte[] bytes = resp.body().bytes();
            if (bytes.length < 100) return null;
            File tmp = new File(cacheDir, target.getName() + ".tmp");
            try (FileOutputStream fos = new FileOutputStream(tmp)) {
                fos.write(bytes);
            }
            if (tmp.renameTo(target)) {
                return target.getAbsolutePath();
            }
            return target.exists() ? target.getAbsolutePath() : null;
        } catch (Exception e) {
            return null;
        }
    }

    public void loadInto(ImageView imageView, String localPath, String remoteUrl) {
        String tag = (localPath != null && !localPath.isEmpty()) ? localPath : (remoteUrl != null ? remoteUrl : "");
        imageView.setTag(tag);

        if (tag.isEmpty()) {
            imageView.setImageResource(R.drawable.ic_pos_menu);
            return;
        }

        Bitmap cached = memoryCache.get(tag);
        if (cached != null) {
            imageView.setImageBitmap(cached);
            return;
        }

        imageView.setImageResource(R.drawable.ic_pos_menu);
        executor.execute(() -> {
            Bitmap bmp = null;
            if (localPath != null && !localPath.isEmpty()) {
                File f = new File(localPath);
                if (f.exists()) {
                    bmp = decodeSampledFile(f, 240, 240);
                }
            }
            if (bmp == null && remoteUrl != null && remoteUrl.startsWith("https://")) {
                File f = getLocalFileForUrl(remoteUrl);
                if (f != null && f.exists()) {
                    bmp = decodeSampledFile(f, 240, 240);
                } else {
                    String downloaded = prefetchBlocking(remoteUrl);
                    if (downloaded != null) {
                        bmp = decodeSampledFile(new File(downloaded), 240, 240);
                    }
                }
            }

            if (bmp != null) {
                memoryCache.put(tag, bmp);
                final Bitmap finalBmp = bmp;
                mainHandler.post(() -> {
                    if (tag.equals(imageView.getTag())) {
                        imageView.setImageBitmap(finalBmp);
                    }
                });
            }
        });
    }

    private Bitmap decodeSampledFile(File file, int reqWidth, int reqHeight) {
        try {
            BitmapFactory.Options options = new BitmapFactory.Options();
            options.inJustDecodeBounds = true;
            BitmapFactory.decodeFile(file.getAbsolutePath(), options);
            options.inSampleSize = calculateInSampleSize(options, reqWidth, reqHeight);
            options.inJustDecodeBounds = false;
            return BitmapFactory.decodeFile(file.getAbsolutePath(), options);
        } catch (Exception e) {
            return null;
        }
    }

    private int calculateInSampleSize(BitmapFactory.Options options, int reqWidth, int reqHeight) {
        int height = options.outHeight;
        int width = options.outWidth;
        int inSampleSize = 1;
        if (height > reqHeight || width > reqWidth) {
            int halfHeight = height / 2;
            int halfWidth = width / 2;
            while ((halfHeight / inSampleSize) >= reqHeight && (halfWidth / inSampleSize) >= reqWidth) {
                inSampleSize *= 2;
            }
        }
        return inSampleSize;
    }

    private String hashUrl(String url) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] digest = md.digest(url.getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < 12 && i < digest.length; i++) {
                sb.append(String.format(Locale.US, "%02x", digest[i]));
            }
            return sb.toString();
        } catch (Exception e) {
            return Integer.toHexString(url.hashCode());
        }
    }
}
