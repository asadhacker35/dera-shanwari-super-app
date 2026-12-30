package com.derashanwari.waiter.ui.theme

import android.app.Activity
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalView
import androidx.core.view.WindowCompat

@Composable
fun DeraShanwariWaiterTheme(
    themeMode: ThemeMode = ThemeMode.SYSTEM,
    accent: WorkspaceAccent = WorkspaceAccent.EMBER,
    content: @Composable () -> Unit
) {
    val isDark = when (themeMode) {
        ThemeMode.SYSTEM -> isSystemInDarkTheme()
        ThemeMode.LIGHT -> false
        ThemeMode.DARK -> true
    }

    val colorScheme = if (isDark) {
        darkColorScheme(
            primary = accent.color,
            onPrimary = DarkOnBrandPrimary,
            secondary = AccentEmerald,
            onSecondary = DarkOnBrandPrimary,
            tertiary = AccentGold,
            background = DarkBgCanvas,
            onBackground = DarkTextPrimary,
            surface = DarkBgSurface,
            onSurface = DarkTextPrimary,
            surfaceVariant = DarkBgSurfaceMuted,
            onSurfaceVariant = DarkTextSecondary,
            outline = DarkBorderSubtle,
            outlineVariant = DarkBorderSubtle,
            error = StatusError,
            onError = DarkTextPrimary
        )
    } else {
        lightColorScheme(
            primary = accent.color,
            onPrimary = LightOnBrandPrimary,
            secondary = AccentEmerald,
            onSecondary = LightOnBrandPrimary,
            tertiary = AccentGold,
            background = LightBgCanvas,
            onBackground = LightTextPrimary,
            surface = LightBgSurface,
            onSurface = LightTextPrimary,
            surfaceVariant = LightBgSurfaceMuted,
            onSurfaceVariant = LightTextSecondary,
            outline = LightBorderSubtle,
            outlineVariant = LightBorderSubtle,
            error = StatusError,
            onError = LightOnBrandPrimary
        )
    }

    val view = LocalView.current
    if (!view.isInEditMode) {
        SideEffect {
            val window = (view.context as? Activity)?.window
            if (window != null) {
                window.statusBarColor = colorScheme.background.toArgb()
                window.navigationBarColor = colorScheme.surface.toArgb()
                WindowCompat.getInsetsController(window, view).apply {
                    isAppearanceLightStatusBars = !isDark
                    isAppearanceLightNavigationBars = !isDark
                }
            }
        }
    }

    MaterialTheme(
        colorScheme = colorScheme,
        typography = WaiterTypography,
        content = content
    )
}
