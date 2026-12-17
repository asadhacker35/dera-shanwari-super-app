package com.shanwari.rider.model;

import androidx.annotation.Nullable;

public class QueuedSyncEvent {
    public String eventId;
    public String kind; // "assignment_status" | "sos_create" | "sos_resolve"
    public String targetId; // assignmentId or sosId
    public String orderId;
    public String nextStatus;
    public String reason;
    public String note;
    @Nullable public Double collectedCashPkr;
    @Nullable public Double lat;
    @Nullable public Double lng;
    public String clientTimestampIso;

    public QueuedSyncEvent() {}
}
