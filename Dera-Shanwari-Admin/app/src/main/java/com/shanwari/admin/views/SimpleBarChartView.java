package com.shanwari.admin.views;

import android.animation.ValueAnimator;
import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.RectF;
import android.util.AttributeSet;
import android.view.View;
import android.view.animation.DecelerateInterpolator;

import androidx.annotation.Nullable;
import androidx.core.content.ContextCompat;

import com.shanwari.admin.R;
import com.shanwari.admin.utils.AnimationUtilsHelper;

import java.util.ArrayList;
import java.util.List;

/**
 * Lightweight native animated horizontal bar chart for Dashboard & Financial Breakdown.
 */
public class SimpleBarChartView extends View {
    public static class BarEntry {
        public final String label;
        public final float value;
        public final String displayValue;
        public final int color;

        public BarEntry(String label, float value, String displayValue, int color) {
            this.label = label;
            this.value = Math.max(0f, value);
            this.displayValue = displayValue;
            this.color = color;
        }
    }

    private final List<BarEntry> entries = new ArrayList<>();
    private final Paint labelPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint valuePaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint trackPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint barPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final RectF rect = new RectF();
    private float progress = 1f;

    public SimpleBarChartView(Context context) {
        super(context);
        init(context);
    }

    public SimpleBarChartView(Context context, @Nullable AttributeSet attrs) {
        super(context, attrs);
        init(context);
    }

    private void init(Context context) {
        float dp = context.getResources().getDisplayMetrics().density;
        labelPaint.setColor(ContextCompat.getColor(context, R.color.ds_text));
        labelPaint.setTextSize(12f * dp);
        valuePaint.setColor(ContextCompat.getColor(context, R.color.ds_text_muted));
        valuePaint.setTextSize(11f * dp);
        valuePaint.setTextAlign(Paint.Align.RIGHT);
        trackPaint.setColor(ContextCompat.getColor(context, R.color.ds_surface_alt));
    }

    public void setEntries(List<BarEntry> next) {
        entries.clear();
        if (next != null) entries.addAll(next);
        if (AnimationUtilsHelper.isReduceMotionEnabled(getContext())) {
            progress = 1f;
            invalidate();
        } else {
            ValueAnimator anim = ValueAnimator.ofFloat(0f, 1f);
            anim.setDuration(420);
            anim.setInterpolator(new DecelerateInterpolator());
            anim.addUpdateListener(a -> {
                progress = (float) a.getAnimatedValue();
                invalidate();
            });
            anim.start();
        }
        requestLayout();
    }

    @Override
    protected void onMeasure(int widthMeasureSpec, int heightMeasureSpec) {
        float dp = getResources().getDisplayMetrics().density;
        int rowHeight = (int) (34f * dp);
        int desiredH = Math.max((int) (48f * dp), entries.size() * rowHeight + (int) (8f * dp));
        setMeasuredDimension(MeasureSpec.getSize(widthMeasureSpec), resolveSize(desiredH, heightMeasureSpec));
    }

    @Override
    protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        if (entries.isEmpty()) return;
        float dp = getResources().getDisplayMetrics().density;
        float max = 1f;
        for (BarEntry e : entries) {
            if (e.value > max) max = e.value;
        }
        float rowH = 34f * dp;
        float barH = 8f * dp;
        float radius = 4f * dp;
        float width = getWidth();
        float y = 14f * dp;
        for (BarEntry e : entries) {
            canvas.drawText(e.label, 0, y, labelPaint);
            canvas.drawText(e.displayValue, width, y, valuePaint);
            float top = y + 6f * dp;
            rect.set(0, top, width, top + barH);
            canvas.drawRoundRect(rect, radius, radius, trackPaint);
            float barW = Math.max(0f, (e.value / max) * width * progress);
            if (barW > 0f) {
                barPaint.setColor(e.color);
                rect.set(0, top, Math.max(barH, barW), top + barH);
                canvas.drawRoundRect(rect, radius, radius, barPaint);
            }
            y += rowH;
        }
    }
}
