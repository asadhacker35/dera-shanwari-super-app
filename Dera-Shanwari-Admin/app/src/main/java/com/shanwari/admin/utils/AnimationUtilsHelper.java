package com.shanwari.admin.utils;

import android.content.Context;
import android.provider.Settings;
import android.view.View;
import android.view.animation.Animation;
import android.view.animation.AnimationUtils;

import com.shanwari.admin.R;

public final class AnimationUtilsHelper {
    private AnimationUtilsHelper() {}

    public static boolean isReduceMotionEnabled(Context context) {
        try {
            float scale = Settings.Global.getFloat(
                    context.getContentResolver(),
                    Settings.Global.ANIMATOR_DURATION_SCALE,
                    1.0f
            );
            return scale <= 0.05f;
        } catch (Throwable ignored) {
            return false;
        }
    }

    public static void animateCardEnter(View view, int delayMs) {
        if (view == null || view.getContext() == null) return;
        if (isReduceMotionEnabled(view.getContext())) {
            view.setAlpha(1f);
            view.setTranslationY(0f);
            return;
        }
        Animation anim = AnimationUtils.loadAnimation(view.getContext(), R.anim.card_enter);
        anim.setStartOffset(Math.max(0, Math.min(delayMs, 280)));
        view.startAnimation(anim);
    }

    public static void animateStatusPulse(View view) {
        if (view == null || isReduceMotionEnabled(view.getContext())) return;
        view.animate()
                .scaleX(1.06f)
                .scaleY(1.06f)
                .setDuration(120)
                .withEndAction(() -> view.animate().scaleX(1f).scaleY(1f).setDuration(120).start())
                .start();
    }
}
