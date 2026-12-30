package com.derashanwari.admin.repositories

import android.content.Context
import com.derashanwari.admin.data.models.MenuItem
import com.derashanwari.admin.data.models.MenuVariant
import com.derashanwari.admin.services.FirebaseProvider
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.tasks.await

class MenuRepository(private val context: Context) {
    private val _menuItems = MutableStateFlow<List<MenuItem>>(emptyList())
    val menuItems: StateFlow<List<MenuItem>> = _menuItems.asStateFlow()

    suspend fun fetchMenu(): Result<List<MenuItem>> = runCatching {
        val snapshot = FirebaseProvider.firestore(context)
            .collection("menuItems")
            .get()
            .await()

        val items = snapshot.documents.map { doc ->
            val data = doc.data ?: emptyMap()
            val vObj = data["variants"]
            val variants = parseVariants(vObj)
            MenuItem(
                id = doc.id,
                name = (data["name"] as? String) ?: "Untitled Dish",
                category = (data["category"] as? String) ?: "General",
                description = (data["description"] as? String) ?: "",
                pricePkr = (data["pricePkr"] as? Number)?.toDouble()
                    ?: (data["price"] as? Number)?.toDouble()
                    ?: variants.firstOrNull()?.pricePkr
                    ?: 0.0,
                available = (data["available"] as? Boolean) ?: true,
                variants = variants
            )
        }.sortedWith(compareBy({ it.category }, { it.name }))

        _menuItems.value = items
        items
    }

    /**
     * Supports both Firestore List-based variants and Map-based variants.
     */
    fun parseVariants(vObj: Any?): List<MenuVariant> {
        val parsed = mutableListOf<MenuVariant>()
        when {
            vObj is List<*> -> {
                for (entry in vObj) {
                    if (entry is Map<*, *>) {
                        val label = (entry["label"] ?: entry["name"] ?: entry["size"] ?: "Standard").toString()
                        val price = (entry["pricePkr"] as? Number)?.toDouble()
                            ?: (entry["price"] as? Number)?.toDouble()
                            ?: 0.0
                        parsed.add(MenuVariant(label = label, pricePkr = price))
                    }
                }
            }
            vObj is Map<*, *> -> {
                for ((k, v) in vObj) {
                    val label = k?.toString() ?: "Standard"
                    val price = when (v) {
                        is Number -> v.toDouble()
                        is Map<*, *> -> (v["pricePkr"] as? Number)?.toDouble()
                            ?: (v["price"] as? Number)?.toDouble()
                            ?: 0.0
                        else -> v?.toString()?.toDoubleOrNull() ?: 0.0
                    }
                    parsed.add(MenuVariant(label = label, pricePkr = price))
                }
            }
        }
        return parsed
    }

    suspend fun toggleAvailability(itemId: String, available: Boolean): Result<Unit> = runCatching {
        FirebaseProvider.firestore(context)
            .collection("menuItems")
            .document(itemId)
            .update("available", available)
            .await()
        _menuItems.value = _menuItems.value.map {
            if (it.id == itemId) it.copy(available = available) else it
        }
    }

    suspend fun upsertMenuItem(item: MenuItem): Result<MenuItem> = runCatching {
        val db = FirebaseProvider.firestore(context)
        val docRef = if (item.id.isBlank()) db.collection("menuItems").document()
        else db.collection("menuItems").document(item.id)

        val variantsList = item.variants.map {
            mapOf("label" to it.label, "pricePkr" to it.pricePkr)
        }
        val payload = mapOf(
            "name" to item.name,
            "category" to item.category,
            "description" to item.description,
            "pricePkr" to item.pricePkr,
            "available" to item.available,
            "variants" to variantsList,
            "updatedAt" to System.currentTimeMillis()
        )
        docRef.set(payload).await()
        val saved = item.copy(id = docRef.id)
        val exists = _menuItems.value.any { it.id == saved.id }
        _menuItems.value = if (exists) {
            _menuItems.value.map { if (it.id == saved.id) saved else it }
        } else {
            (_menuItems.value + saved).sortedWith(compareBy({ it.category }, { it.name }))
        }
        saved
    }
}
