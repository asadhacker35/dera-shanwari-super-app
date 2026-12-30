package com.derashanwari.counter.ui.theme

import android.app.Activity
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.unit.dp
import androidx.core.view.WindowCompat

val CounterShapes = Shapes(
    small = RoundedCornerShape(12.dp),
    medium = RoundedCornerShape(12.dp),
    large = RoundedCornerShape(16.dp),
    extraLarge = RoundedCornerShape(20.dp)
)

data class CounterColors(
    val canvas: Color,
    val surface: Color,
    val surfaceMuted: Color,
    val border: Color,
    val textPrimary: Color,
    val textSecondary: Color,
    val onBrandPrimary: Color,
    val accent: Color,
    val isDark: Boolean
)

val LocalCounterColors = staticCompositionLocalOf {
    CounterColors(
        canvas = LightCanvas,
        surface = LightSurface,
        surfaceMuted = LightSurfaceMuted,
        border = LightBorder,
        textPrimary = LightTextPrimary,
        textSecondary = LightTextSecondary,
        onBrandPrimary = LightOnBrandPrimary,
        accent = AccentEmber,
        isDark = false
    )
}

@Composable
fun DeraShanwariCounterTheme(
    themeMode: ThemeMode = ThemeMode.SYSTEM,
    accent: WorkspaceAccent = WorkspaceAccent.EMBER,
    content: @Composable () -> Unit
) {
    val darkTheme = when (themeMode) {
        ThemeMode.LIGHT -> false
        ThemeMode.DARK -> true
        ThemeMode.SYSTEM -> isSystemInDarkTheme()
    }

    val colorScheme = if (darkTheme) {
        darkColorScheme(
            primary = accent.color,
            onPrimary = DarkOnBrandPrimary,
            secondary = accent.color.copy(alpha = 0.85f),
            onSecondary = DarkOnBrandPrimary,
            background = DarkCanvas,
            onBackground = DarkTextPrimary,
            surface = DarkSurface,
            onSurface = DarkTextPrimary,
            surfaceVariant = DarkSurfaceMuted,
            onSurfaceVariant = DarkTextSecondary,
            outline = DarkBorder,
            outlineVariant = DarkBorder,
            error = StatusError,
            onError = Color.White
        )
    } else {
        lightColorScheme(
            primary = accent.color,
            onPrimary = LightOnBrandPrimary,
            secondary = accent.color.copy(alpha = 0.85f),
            onSecondary = LightOnBrandPrimary,
            background = LightCanvas,
            onBackground = LightTextPrimary,
            surface = LightSurface,
            onSurface = LightTextPrimary,
            surfaceVariant = LightSurfaceMuted,
            onSurfaceVariant = LightTextSecondary,
            outline = LightBorder,
            outlineVariant = LightBorder,
            error = StatusError,
            onError = Color.White
        )
    }

    val counterColors = if (darkTheme) {
        CounterColors(
            canvas = DarkCanvas,
            surface = DarkSurface,
            surfaceMuted = DarkSurfaceMuted,
            border = DarkBorder,
            textPrimary = DarkTextPrimary,
            textSecondary = DarkTextSecondary,
            onBrandPrimary = DarkOnBrandPrimary,
            accent = accent.color,
            isDark = true
        )
    } else {
        CounterColors(
            canvas = LightCanvas,
            surface = LightSurface,
            surfaceMuted = LightSurfaceMuted,
            border = LightBorder,
            textPrimary = LightTextPrimary,
            textSecondary = LightTextSecondary,
            onBrandPrimary = LightOnBrandPrimary,
            accent = accent.color,
            isDark = false
        )
    }

    val view = LocalView.current
    if (!view.isInEditMode) {
        SideEffect {
            val window = (view.context as? Activity)?.window ?: return@SideEffect
            window.statusBarColor = counterColors.canvas.toArgb()
            window.navigationBarColor = counterColors.surface.toArgb()
            val controller = WindowCompat.getInsetsController(window, view)
            controller.isAppearanceLightStatusBars = !darkTheme
            controller.isAppearanceLightNavigationBars = !darkTheme
        }
    }

    CompositionLocalProvider(LocalCounterColors provides counterColors) {
        MaterialTheme(
            colorScheme = colorScheme,
            typography = CounterTypography,
            shapes = CounterShapes,
            content = content
        )
    }
}
