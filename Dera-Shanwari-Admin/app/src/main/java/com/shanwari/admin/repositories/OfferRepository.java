package com.shanwari.admin.repositories;

import com.google.firebase.firestore.DocumentSnapshot;
import com.google.firebase.firestore.FirebaseFirestore;
import com.google.firebase.firestore.SetOptions;
import com.shanwari.admin.AdminApp;
import com.shanwari.admin.models.DailyOffer;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

public class OfferRepository {
    public interface OffersCallback {
        void onSuccess(List<DailyOffer> offers);
        void onError(String message);
    }

    public interface SaveCallback {
        void onSuccess();
        void onError(String message);
    }

    public void fetchOffers(OffersCallback cb) {
        FirebaseFirestore db = AdminApp.getInstance().getFirestore();
        if (db == null) { cb.onError("Firebase not configured."); return; }
        db.collection("dailyOffers").limit(100).get()
                .addOnSuccessListener(snap -> {
                    List<DailyOffer> list = new ArrayList<>();
                    for (DocumentSnapshot d : snap.getDocuments()) {
                        DailyOffer o = new DailyOffer();
                        o.id = d.getId();
                        o.title = d.getString("title") != null ? d.getString("title") : "Offer";
                        o.description = d.getString("description") != null ? d.getString("description") : "";
                        o.bannerUrl = d.getString("bannerUrl") != null ? d.getString("bannerUrl") : "";
                        o.discountType = d.getString("discountType") != null ? d.getString("discountType") : "percent";
                        Object valObj = d.get("discountedPricePkr") != null ? d.get("discountedPricePkr") : d.get("discountValue");
                        o.discountValue = valObj instanceof Number ? ((Number) valObj).doubleValue() : 0;
                        Boolean act = d.getBoolean("published");
                        if (act == null) act = d.getBoolean("active");
                        o.active = act == null || act;
                        o.validFrom = d.getString("validFrom") != null ? d.getString("validFrom") : "";
                        o.validUntil = d.getString("validUntil") != null ? d.getString("validUntil") : "";
                        list.add(o);
                    }
                    cb.onSuccess(list);
                })
                .addOnFailureListener(e -> cb.onError("Unable to load offers."));
    }

    public void saveOffer(DailyOffer offer, SaveCallback cb) {
        FirebaseFirestore db = AdminApp.getInstance().getFirestore();
        if (db == null) { cb.onError("Firebase not configured."); return; }
        String docId = (offer.id == null || offer.id.trim().isEmpty())
                ? "offer_" + System.currentTimeMillis()
                : offer.id.trim();
        Map<String, Object> map = new HashMap<>();
        map.put("id", docId);
        map.put("title", offer.title.trim());
        map.put("description", offer.description);
        map.put("bannerUrl", offer.bannerUrl);
        map.put("discountType", offer.discountType);
        map.put("discountValue", offer.discountValue);
        map.put("discountedPricePkr", Math.max(0, offer.discountValue));
        map.put("active", offer.active);
        map.put("published", offer.active);
        map.put("available", offer.active);
        map.put("validUntil", offer.validUntil);
        db.collection("dailyOffers").document(docId)
                .set(map, SetOptions.merge())
                .addOnSuccessListener(v -> cb.onSuccess())
                .addOnFailureListener(e -> cb.onError("Failed to save offer."));
    }

    public void toggleActive(String offerId, boolean active, SaveCallback cb) {
        FirebaseFirestore db = AdminApp.getInstance().getFirestore();
        if (db == null) { cb.onError("Firebase not configured."); return; }
        db.collection("dailyOffers").document(offerId)
                .update("active", active)
                .addOnSuccessListener(v -> cb.onSuccess())
                .addOnFailureListener(e -> cb.onError("Failed to toggle offer."));
    }
}
