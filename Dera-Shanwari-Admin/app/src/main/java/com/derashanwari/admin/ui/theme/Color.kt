package com.derashanwari.admin.ui.theme

import androidx.compose.ui.graphics.Color

// Workspace Accents (Gustov Ember + Smart QR Bento)
val AccentEmber = Color(0xFFEA580C)
val AccentEmerald = Color(0xFF059669)
val AccentRoyal = Color(0xFF2563EB)
val AccentGold = Color(0xFFB48324)

// Light Palette
val LightBackground = Color(0xFFF7F8FA)
val LightSurface = Color(0xFFFFFFFF)
val LightSurfaceVariant = Color(0xFFF1F5F9)
val LightBorder = Color(0xFFE2E8F0)
val LightText = Color(0xFF0F172A)
val LightTextMuted = Color(0xFF475569)
val LightOnBrandPrimary = Color(0xFFFFFFFF)

// Dark Palette
val DarkBackground = Color(0xFF0B1120)
val DarkSurface = Color(0xFF111827)
val DarkSurfaceVariant = Color(0xFF1E293B)
val DarkBorder = Color(0xFF1E293B)
val DarkText = Color(0xFFF8FAFC)
val DarkTextMuted = Color(0xFF94A3B8)
val DarkOnBrandPrimary = Color(0xFF0B101B)

// Semantic Status Colors
val StatusSuccess = Color(0xFF059669)
val StatusWarning = Color(0xFFD97706)
val StatusError = Color(0xFFDC2626)
val StatusInfo = Color(0xFF2563EB)

enum class WorkspaceAccent(val label: String, val primary: Color, val darkPrimary: Color) {
    EMBER("Ember", AccentEmber, Color(0xFFFB923C)),
    EMERALD("Emerald", AccentEmerald, Color(0xFF34D399)),
    ROYAL("Royal", AccentRoyal, Color(0xFF60A5FA)),
    GOLD("Gold", AccentGold, Color(0xFFEAB308));

    companion object {
        fun fromKey(key: String?): WorkspaceAccent =
            entries.firstOrNull { it.name.equals(key, ignoreCase = true) } ?: EMBER
    }
}

enum class ThemeMode(val label: String) {
    SYSTEM("System"),
    LIGHT("Light"),
    DARK("Dark");

    companion object {
        fun fromKey(key: String?): ThemeMode =
            entries.firstOrNull { it.name.equals(key, ignoreCase = true) } ?: SYSTEM
    }
}
