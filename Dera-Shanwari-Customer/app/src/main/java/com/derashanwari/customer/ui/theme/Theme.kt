package com.derashanwari.customer.ui.theme

import android.app.Activity
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.unit.dp
import androidx.core.view.WindowCompat

val DsControlRadius = 12.dp
val DsCardRadius = 16.dp

val DsShapes = Shapes(
    small = RoundedCornerShape(DsControlRadius),
    medium = RoundedCornerShape(DsControlRadius),
    large = RoundedCornerShape(DsCardRadius),
    extraLarge = RoundedCornerShape(20.dp)
)

@Immutable
data class DsExtraColors(
    val bg: Color,
    val surface: Color,
    val surface2: Color,
    val elevated: Color,
    val border: Color,
    val text: Color,
    val textMuted: Color,
    val accent: Color,
    val onBrandPrimary: Color,
    val isDark: Boolean
)

val LocalDsColors = staticCompositionLocalOf {
    DsExtraColors(
        bg = DsBg,
        surface = DsSurface,
        surface2 = DsSurface2,
        elevated = DsSurface,
        border = DsBorder,
        text = DsText,
        textMuted = DsTextMuted,
        accent = AccentEmber,
        onBrandPrimary = OnBrandPrimaryLight,
        isDark = false
    )
}

@Composable
fun DeraShanwariTheme(
    themeMode: ThemeMode = ThemeMode.SYSTEM,
    accentPreset: AccentPreset = AccentPreset.EMBER,
    content: @Composable () -> Unit
) {
    val isDark = when (themeMode) {
        ThemeMode.SYSTEM -> isSystemInDarkTheme()
        ThemeMode.LIGHT -> false
        ThemeMode.DARK -> true
    }

    val accent = accentPreset.color
    val onPrimary = if (isDark) OnBrandPrimaryDark else OnBrandPrimaryLight

    val colorScheme = if (isDark) {
        darkColorScheme(
            primary = accent,
            onPrimary = onPrimary,
            secondary = AccentEmerald,
            onSecondary = OnBrandPrimaryDark,
            tertiary = AccentGold,
            background = DsBgDark,
            onBackground = DsTextDark,
            surface = DsSurfaceDark,
            onSurface = DsTextDark,
            surfaceVariant = DsSurface2Dark,
            onSurfaceVariant = DsTextMutedDark,
            outline = DsBorderDark,
            error = StatusDanger,
            onError = Color.White
        )
    } else {
        lightColorScheme(
            primary = accent,
            onPrimary = onPrimary,
            secondary = AccentEmerald,
            onSecondary = OnBrandPrimaryLight,
            tertiary = AccentGold,
            background = DsBg,
            onBackground = DsText,
            surface = DsSurface,
            onSurface = DsText,
            surfaceVariant = DsSurface2,
            onSurfaceVariant = DsTextMuted,
            outline = DsBorder,
            error = StatusDanger,
            onError = Color.White
        )
    }

    val extra = if (isDark) {
        DsExtraColors(
            bg = DsBgDark,
            surface = DsSurfaceDark,
            surface2 = DsSurface2Dark,
            elevated = DsElevatedDark,
            border = DsBorderDark,
            text = DsTextDark,
            textMuted = DsTextMutedDark,
            accent = accent,
            onBrandPrimary = OnBrandPrimaryDark,
            isDark = true
        )
    } else {
        DsExtraColors(
            bg = DsBg,
            surface = DsSurface,
            surface2 = DsSurface2,
            elevated = DsSurface,
            border = DsBorder,
            text = DsText,
            textMuted = DsTextMuted,
            accent = accent,
            onBrandPrimary = OnBrandPrimaryLight,
            isDark = false
        )
    }

    val view = LocalView.current
    if (!view.isInEditMode) {
        SideEffect {
            val window = (view.context as? Activity)?.window ?: return@SideEffect
            window.statusBarColor = extra.bg.toArgb()
            window.navigationBarColor = extra.surface.toArgb()
            WindowCompat.getInsetsController(window, view).apply {
                isAppearanceLightStatusBars = !isDark
                isAppearanceLightNavigationBars = !isDark
            }
        }
    }

    CompositionLocalProvider(LocalDsColors provides extra) {
        MaterialTheme(
            colorScheme = colorScheme,
            typography = DsTypography,
            shapes = DsShapes,
            content = content
        )
    }
}
