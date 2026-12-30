package com.derashanwari.counter.ui.theme

import androidx.compose.ui.graphics.Color

// Light Surface System (Gustov Ember + Smart QR Bento)
val LightCanvas = Color(0xFFF7F8FA)
val LightSurface = Color(0xFFFFFFFF)
val LightSurfaceMuted = Color(0xFFF1F5F9)
val LightBorder = Color(0xFFE2E8F0)
val LightTextPrimary = Color(0xFF0F172A)
val LightTextSecondary = Color(0xFF475569)
val LightOnBrandPrimary = Color(0xFFFFFFFF)

// Dark Obsidian Slate Surface System
val DarkCanvas = Color(0xFF0B1120)
val DarkSurface = Color(0xFF111827)
val DarkSurfaceMuted = Color(0xFF1E293B)
val DarkBorder = Color(0xFF172033)
val DarkTextPrimary = Color(0xFFF8FAFC)
val DarkTextSecondary = Color(0xFF94A3B8)
val DarkOnBrandPrimary = Color(0xFF0B101B)

// 4 Workspace Accents
val AccentEmber = Color(0xFFEA580C)
val AccentEmerald = Color(0xFF059669)
val AccentRoyal = Color(0xFF2563EB)
val AccentGold = Color(0xFFB48324)

// Semantic Status Colors
val StatusSuccess = Color(0xFF059669)
val StatusWarning = Color(0xFFD97706)
val StatusError = Color(0xFFDC2626)
val StatusInfo = Color(0xFF2563EB)

enum class WorkspaceAccent(val label: String, val color: Color) {
    EMBER("Ember", AccentEmber),
    EMERALD("Emerald", AccentEmerald),
    ROYAL("Royal", AccentRoyal),
    GOLD("Gold", AccentGold)
}

enum class ThemeMode(val label: String) {
    LIGHT("Light"),
    DARK("Dark"),
    SYSTEM("System")
}
