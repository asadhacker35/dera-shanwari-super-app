package com.derashanwari.waiter.data.preferences

import android.content.Context
import com.derashanwari.waiter.data.model.PaperWidth
import com.derashanwari.waiter.ui.theme.ThemeMode
import com.derashanwari.waiter.ui.theme.WorkspaceAccent
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

class WaiterPreferences(context: Context) {
    private val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    private val _themeMode = MutableStateFlow(ThemeMode.fromKey(prefs.getString(KEY_THEME_MODE, null)))
    val themeMode: StateFlow<ThemeMode> = _themeMode.asStateFlow()

    private val _accent = MutableStateFlow(WorkspaceAccent.fromKey(prefs.getString(KEY_ACCENT, null)))
    val accent: StateFlow<WorkspaceAccent> = _accent.asStateFlow()

    private val _paperWidth = MutableStateFlow(PaperWidth.fromKey(prefs.getString(KEY_PAPER_WIDTH, null)))
    val paperWidth: StateFlow<PaperWidth> = _paperWidth.asStateFlow()

    fun setThemeMode(mode: ThemeMode) {
        prefs.edit().putString(KEY_THEME_MODE, mode.storageKey).apply()
        _themeMode.value = mode
    }

    fun setAccent(accent: WorkspaceAccent) {
        prefs.edit().putString(KEY_ACCENT, accent.storageKey).apply()
        _accent.value = accent
    }

    fun setPaperWidth(width: PaperWidth) {
        prefs.edit().putString(KEY_PAPER_WIDTH, width.storageKey).apply()
        _paperWidth.value = width
    }

    companion object {
        private const val PREFS_NAME = "dera_waiter_prefs"
        private const val KEY_THEME_MODE = "theme_mode"
        private const val KEY_ACCENT = "workspace_accent"
        private const val KEY_PAPER_WIDTH = "paper_width"
    }
}
