package com.derashanwari.admin.ui.theme

import android.app.Activity
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalView
import androidx.core.view.WindowCompat

@Composable
fun DeraShanwariAdminTheme(
    themeMode: ThemeMode = ThemeMode.SYSTEM,
    accent: WorkspaceAccent = WorkspaceAccent.EMBER,
    content: @Composable () -> Unit
) {
    val useDark = when (themeMode) {
        ThemeMode.SYSTEM -> isSystemInDarkTheme()
        ThemeMode.LIGHT -> false
        ThemeMode.DARK -> true
    }

    val colorScheme = if (useDark) {
        darkColorScheme(
            primary = accent.darkPrimary,
            onPrimary = DarkOnBrandPrimary,
            primaryContainer = accent.primary.copy(alpha = 0.2f),
            onPrimaryContainer = accent.darkPrimary,
            secondary = StatusInfo,
            onSecondary = Color.White,
            background = DarkBackground,
            onBackground = DarkText,
            surface = DarkSurface,
            onSurface = DarkText,
            surfaceVariant = DarkSurfaceVariant,
            onSurfaceVariant = DarkTextMuted,
            outline = DarkBorder,
            error = StatusError,
            onError = Color.White
        )
    } else {
        lightColorScheme(
            primary = accent.primary,
            onPrimary = LightOnBrandPrimary,
            primaryContainer = accent.primary.copy(alpha = 0.12f),
            onPrimaryContainer = accent.primary,
            secondary = StatusInfo,
            onSecondary = Color.White,
            background = LightBackground,
            onBackground = LightText,
            surface = LightSurface,
            onSurface = LightText,
            surfaceVariant = LightSurfaceVariant,
            onSurfaceVariant = LightTextMuted,
            outline = LightBorder,
            error = StatusError,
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
                isAppearanceLightStatusBars = !useDark
                isAppearanceLightNavigationBars = !useDark
            }
        }
    }

    MaterialTheme(
        colorScheme = colorScheme,
        typography = DeraTypography,
        content = content
    )
}
