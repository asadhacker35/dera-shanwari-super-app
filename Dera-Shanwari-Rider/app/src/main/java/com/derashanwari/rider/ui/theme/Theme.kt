package com.derashanwari.rider.ui.theme

import android.app.Activity
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalView
import androidx.core.view.WindowCompat
import com.derashanwari.rider.data.model.AccentPreset
import com.derashanwari.rider.data.model.ThemeMode

private fun accentColor(accent: AccentPreset): Color = when (accent) {
    AccentPreset.EMBER -> AccentEmber
    AccentPreset.EMERALD -> AccentEmerald
    AccentPreset.ROYAL -> AccentRoyal
    AccentPreset.GOLD -> AccentGold
}

@Composable
fun DeraShanwariRiderTheme(
    themeMode: ThemeMode = ThemeMode.DARK,
    accentPreset: AccentPreset = AccentPreset.EMBER,
    content: @Composable () -> Unit
) {
    val primary = accentColor(accentPreset)
    val darkTheme = themeMode == ThemeMode.DARK

    val colorScheme = if (darkTheme) {
        darkColorScheme(
            primary = primary,
            onPrimary = Color.White,
            secondary = AccentEmerald,
            onSecondary = Color.White,
            tertiary = AccentGold,
            background = ObsidianBg,
            onBackground = ObsidianText,
            surface = ObsidianSurface,
            onSurface = ObsidianText,
            surfaceVariant = ObsidianSurface2,
            onSurfaceVariant = ObsidianMuted,
            outline = ObsidianBorder,
            error = StatusDanger,
            onError = Color.White
        )
    } else {
        lightColorScheme(
            primary = primary,
            onPrimary = Color.White,
            secondary = AccentEmerald,
            onSecondary = Color.White,
            tertiary = AccentGold,
            background = LightBg,
            onBackground = LightText,
            surface = LightSurface,
            onSurface = LightText,
            surfaceVariant = LightSurface2,
            onSurfaceVariant = LightMuted,
            outline = LightBorder,
            error = StatusDanger,
            onError = Color.White
        )
    }

    val view = LocalView.current
    if (!view.isInEditMode) {
        SideEffect {
            val window = (view.context as? Activity)?.window ?: return@SideEffect
            window.statusBarColor = colorScheme.background.toArgb()
            window.navigationBarColor = colorScheme.surface.toArgb()
            WindowCompat.getInsetsController(window, view).apply {
                isAppearanceLightStatusBars = !darkTheme
                isAppearanceLightNavigationBars = !darkTheme
            }
        }
    }

    MaterialTheme(
        colorScheme = colorScheme,
        typography = RiderTypography,
        content = content
    )
}
