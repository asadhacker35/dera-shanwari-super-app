package com.derashanwari.admin.repositories

import android.content.Context
import com.derashanwari.admin.data.local.AdminLocalDb
import com.derashanwari.admin.data.models.DailyOffer
import com.derashanwari.admin.services.FirebaseProvider
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.tasks.await
import kotlin.math.roundToInt

class OfferRepository(
    private val context: Context,
    private val localDb: AdminLocalDb
) {
    private val _offers = MutableStateFlow<List<DailyOffer>>(emptyList())
    val offers: StateFlow<List<DailyOffer>> = _offers.asStateFlow()

    suspend fun fetchOffers(): Result<List<DailyOffer>> = runCatching {
        val snapshot = FirebaseProvider.firestore(context)
            .collection("dailyOffers")
            .get()
            .await()

        val list = snapshot.documents.map { doc ->
            val data = doc.data ?: emptyMap()
            val original = (data["originalPricePkr"] as? Number)?.toDouble() ?: 0.0
            val discounted = (data["discountedPricePkr"] as? Number)?.toDouble() ?: original
            val percent = (data["discountPercent"] as? Number)?.toInt()
                ?: if (original > 0) (((original - discounted) / original) * 100).roundToInt().coerceIn(0, 99) else 0
            DailyOffer(
                id = doc.id,
                title = (data["title"] as? String) ?: "Daily Offer",
                description = (data["description"] as? String) ?: "",
                originalPricePkr = original,
                discountedPricePkr = discounted,
                discountPercent = percent,
                published = (data["published"] as? Boolean) ?: false,
                category = (data["category"] as? String) ?: "Chef Special",
                updatedAt = (data["updatedAt"] as? Number)?.toLong() ?: System.currentTimeMillis()
            )
        }.sortedByDescending { it.updatedAt }

        _offers.value = list
        localDb.cacheOffers(list)
        list
    }

    suspend fun saveOffer(offer: DailyOffer): Result<DailyOffer> = runCatching {
        val db = FirebaseProvider.firestore(context)
        val docRef = if (offer.id.isBlank()) db.collection("dailyOffers").document()
        else db.collection("dailyOffers").document(offer.id)

        val now = System.currentTimeMillis()
        val payload = hashMapOf(
            "title" to offer.title,
            "description" to offer.description,
            "originalPricePkr" to offer.originalPricePkr,
            "discountedPricePkr" to offer.discountedPricePkr,
            "discountPercent" to offer.discountPercent,
            "published" to offer.published,
            "category" to offer.category,
            "updatedAt" to now
        )
        docRef.set(payload).await()

        val saved = offer.copy(id = docRef.id, updatedAt = now)
        val exists = _offers.value.any { it.id == saved.id }
        val next = if (exists) {
            _offers.value.map { if (it.id == saved.id) saved else it }
        } else {
            listOf(saved) + _offers.value
        }
        _offers.value = next
        localDb.cacheOffers(next)
        saved
    }

    suspend fun togglePublished(offerId: String, published: Boolean): Result<Unit> = runCatching {
        val now = System.currentTimeMillis()
        FirebaseProvider.firestore(context)
            .collection("dailyOffers")
            .document(offerId)
            .update(mapOf("published" to published, "updatedAt" to now))
            .await()

        val next = _offers.value.map {
            if (it.id == offerId) it.copy(published = published, updatedAt = now) else it
        }
        _offers.value = next
        localDb.cacheOffers(next)
    }

    suspend fun deleteOffer(offerId: String): Result<Unit> = runCatching {
        FirebaseProvider.firestore(context)
            .collection("dailyOffers")
            .document(offerId)
            .delete()
            .await()

        val next = _offers.value.filterNot { it.id == offerId }
        _offers.value = next
        localDb.cacheOffers(next)
    }
}
