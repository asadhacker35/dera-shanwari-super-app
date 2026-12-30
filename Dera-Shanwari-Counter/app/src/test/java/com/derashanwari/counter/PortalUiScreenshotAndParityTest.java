package com.derashanwari.counter;

import android.app.Activity;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.view.LayoutInflater;
import android.view.View;

import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;
import org.robolectric.annotation.GraphicsMode;

import java.io.File;
import java.io.FileOutputStream;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34, qualifiers = "w412dp-h915dp-xxhdpi", application = android.app.Application.class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
public class PortalUiScreenshotAndParityTest {

    private void renderAndSave(int layoutRes, String fileName) throws Exception {
        Activity activity = Robolectric.buildActivity(Activity.class).setup().get();
        activity.setTheme(R.style.Theme_DeraShanwariCounter);
        View view = LayoutInflater.from(activity).inflate(layoutRes, null, false);
        int width = 412 * 3;
        int height = 915 * 3;
        view.measure(
                View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY)
        );
        view.layout(0, 0, width, height);
        Bitmap bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(bitmap);
        view.draw(canvas);
        File outDir = new File("build/screenshots");
        outDir.mkdirs();
        try (FileOutputStream fos = new FileOutputStream(new File(outDir, fileName))) {
            bitmap.compress(Bitmap.CompressFormat.PNG, 95, fos);
        }
        bitmap.recycle();
    }

    @Test
    public void captureCounterPortalScreens() throws Exception {
        renderAndSave(R.layout.activity_login, "counter_login.png");
        renderAndSave(R.layout.activity_main, "counter_main_shell.png");
        renderAndSave(R.layout.fragment_orders_queue, "counter_orders_queue.png");
        renderAndSave(R.layout.fragment_pos_menu, "counter_pos_menu.png");
        renderAndSave(R.layout.fragment_tables, "counter_tables.png");
        renderAndSave(R.layout.fragment_offers, "counter_offers.png");
        renderAndSave(R.layout.fragment_ai_chat, "counter_ai_chat.png");
    }
}
