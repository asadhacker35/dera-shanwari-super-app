package com.derashanwari.waiter.ui.theme

import androidx.compose.ui.graphics.Color

// Light mode — Gustov Ember + Smart QR Bento
val LightBgCanvas = Color(0xFFF7F8FA)
val LightBgSurface = Color(0xFFFFFFFF)
val LightBgSurfaceMuted = Color(0xFFF1F5F9)
val LightBorderSubtle = Color(0xFFE2E8F0)
val LightTextPrimary = Color(0xFF0F172A)
val LightTextSecondary = Color(0xFF475569)
val LightOnBrandPrimary = Color(0xFFFFFFFF)

// Dark mode — Obsidian Slate
val DarkBgCanvas = Color(0xFF0B1120)
val DarkBgSurface = Color(0xFF111827)
val DarkBgSurfaceMuted = Color(0xFF1E293B)
val DarkBorderSubtle = Color(0xFF172033)
val DarkTextPrimary = Color(0xFFF8FAFC)
val DarkTextSecondary = Color(0xFF94A3B8)
val DarkOnBrandPrimary = Color(0xFF0B101B)

// 4 Workspace Accents
val AccentEmber = Color(0xFFEA580C)
val AccentEmerald = Color(0xFF059669)
val AccentRoyal = Color(0xFF2563EB)
val AccentGold = Color(0xFFB48324)

// Semantic status tones
val StatusAvailable = Color(0xFF059669)
val StatusOccupied = Color(0xFFEA580C)
val StatusReserved = Color(0xFF2563EB)
val StatusBilling = Color(0xFFB48324)
val StatusError = Color(0xFFDC2626)

enum class ThemeMode(val label: String, val storageKey: String) {
    SYSTEM("System", "system"),
    LIGHT("Light", "light"),
    DARK("Dark", "dark");

    companion object {
        fun fromKey(key: String?): ThemeMode =
            entries.firstOrNull { it.storageKey.equals(key, ignoreCase = true) } ?: SYSTEM
    }
}

enum class WorkspaceAccent(val label: String, val storageKey: String, val color: Color) {
    EMBER("Ember", "ember", AccentEmber),
    EMERALD("Emerald", "emerald", AccentEmerald),
    ROYAL("Royal", "royal", AccentRoyal),
    GOLD("Gold", "gold", AccentGold);

    companion object {
        fun fromKey(key: String?): WorkspaceAccent =
            entries.firstOrNull { it.storageKey.equals(key, ignoreCase = true) } ?: EMBER
    }
}
