package com.derashanwari.customer.ui.theme

import androidx.compose.ui.graphics.Color

// Light Palette (Gustov Ember + Smart QR Bento)
val DsBg = Color(0xFFF7F8FA)
val DsSurface = Color(0xFFFFFFFF)
val DsSurface2 = Color(0xFFF1F5F9)
val DsBorder = Color(0xFFE2E8F0)
val DsText = Color(0xFF0F172A)
val DsTextMuted = Color(0xFF475569)
val OnBrandPrimaryLight = Color(0xFFFFFFFF)

// Dark Palette (Obsidian Slate)
val DsBgDark = Color(0xFF0B1120)
val DsSurfaceDark = Color(0xFF111827)
val DsSurface2Dark = Color(0xFF1E293B)
val DsElevatedDark = Color(0xFF172033)
val DsBorderDark = Color(0xFF1E293B)
val DsTextDark = Color(0xFFF8FAFC)
val DsTextMutedDark = Color(0xFF94A3B8)
val OnBrandPrimaryDark = Color(0xFF0B101B)

// 4 Workspace Accents
val AccentEmber = Color(0xFFEA580C)
val AccentEmerald = Color(0xFF059669)
val AccentRoyal = Color(0xFF2563EB)
val AccentGold = Color(0xFFB48324)

// Semantic Status
val StatusSuccess = Color(0xFF059669)
val StatusWarning = Color(0xFFD97706)
val StatusDanger = Color(0xFFDC2626)
val StatusInfo = Color(0xFF2563EB)

enum class ThemeMode(val label: String) {
    SYSTEM("System"),
    LIGHT("Light"),
    DARK("Dark")
}

enum class AccentPreset(val label: String, val color: Color) {
    EMBER("Ember", AccentEmber),
    EMERALD("Emerald", AccentEmerald),
    ROYAL("Royal", AccentRoyal),
    GOLD("Gold", AccentGold)
}
