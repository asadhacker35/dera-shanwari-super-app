package com.shanwari.rider.data;

import android.content.Context;
import android.content.SharedPreferences;

import androidx.annotation.NonNull;

import com.shanwari.rider.model.QueuedSyncEvent;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

public class OfflineSyncQueue {
    private static final String PREFS = "dera_rider_sync_queue";
    private static final String KEY_EVENTS = "queued_events_v1";

    private final SharedPreferences prefs;

    public OfflineSyncQueue(@NonNull Context context) {
        this.prefs = context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    @NonNull
    public synchronized List<QueuedSyncEvent> getAll() {
        List<QueuedSyncEvent> list = new ArrayList<>();
        String raw = prefs.getString(KEY_EVENTS, "[]");
        try {
            JSONArray arr = new JSONArray(raw);
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.optJSONObject(i);
                if (o == null) continue;
                QueuedSyncEvent ev = new QueuedSyncEvent();
                ev.eventId = o.optString("eventId", "");
                ev.kind = o.optString("kind", "");
                ev.targetId = o.optString("targetId", "");
                ev.orderId = o.optString("orderId", "");
                ev.nextStatus = o.optString("nextStatus", "");
                ev.reason = o.optString("reason", "");
                ev.note = o.optString("note", "");
                if (o.has("collectedCashPkr") && !o.isNull("collectedCashPkr")) {
                    ev.collectedCashPkr = o.optDouble("collectedCashPkr");
                }
                if (o.has("lat") && !o.isNull("lat")) {
                    ev.lat = o.optDouble("lat");
                }
                if (o.has("lng") && !o.isNull("lng")) {
                    ev.lng = o.optDouble("lng");
                }
                ev.clientTimestampIso = o.optString("clientTimestampIso", "");
                if (!ev.eventId.isEmpty()) {
                    list.add(ev);
                }
            }
        } catch (JSONException ignored) {}
        return list;
    }

    public synchronized void enqueue(@NonNull QueuedSyncEvent event) {
        List<QueuedSyncEvent> current = getAll();
        for (QueuedSyncEvent existing : current) {
            if (existing.eventId.equals(event.eventId)) {
                return; // Idempotency guard
            }
            if ("assignment_status".equals(event.kind)
                    && "assignment_status".equals(existing.kind)
                    && existing.targetId.equals(event.targetId)
                    && existing.nextStatus.equals(event.nextStatus)) {
                return; // Duplicate transition guard
            }
        }
        current.add(event);
        saveList(current);
    }

    public synchronized void removeByEventId(@NonNull String eventId) {
        List<QueuedSyncEvent> current = getAll();
        List<QueuedSyncEvent> next = new ArrayList<>();
        for (QueuedSyncEvent e : current) {
            if (!eventId.equals(e.eventId)) {
                next.add(e);
            }
        }
        saveList(next);
    }

    public synchronized int size() {
        return getAll().size();
    }

    public synchronized void clear() {
        prefs.edit().remove(KEY_EVENTS).apply();
    }

    private void saveList(@NonNull List<QueuedSyncEvent> list) {
        JSONArray arr = new JSONArray();
        for (QueuedSyncEvent e : list) {
            try {
                JSONObject o = new JSONObject();
                o.put("eventId", e.eventId);
                o.put("kind", e.kind);
                o.put("targetId", e.targetId);
                o.put("orderId", e.orderId);
                o.put("nextStatus", e.nextStatus);
                o.put("reason", e.reason);
                o.put("note", e.note);
                if (e.collectedCashPkr != null) o.put("collectedCashPkr", e.collectedCashPkr);
                if (e.lat != null) o.put("lat", e.lat);
                if (e.lng != null) o.put("lng", e.lng);
                o.put("clientTimestampIso", e.clientTimestampIso);
                arr.put(o);
            } catch (JSONException ignored) {}
        }
        prefs.edit().putString(KEY_EVENTS, arr.toString()).apply();
    }
}
