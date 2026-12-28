package com.derashanwari.waiter.data.local;

import androidx.annotation.NonNull;
import androidx.room.Entity;
import androidx.room.Index;
import androidx.room.PrimaryKey;

@Entity(
    tableName = "dining_tables",
    indices = {
        @Index(value = {"status"}),
        @Index(value = {"floorId"})
    }
)
public class DiningTableEntity {

    @PrimaryKey
    @NonNull
    public String id = "";

    public int tableNumber;
    public String label;
    public String floorId;
    public String floorName;
    public int seats;
    public String status;             // free | occupied | reserved | cleaning
    public String activeOrderId;
    public int guestCount;
    public String serverName;
    public String assignedWaiterEmail;
    public long occupiedSinceMs;
    public boolean hasLocalPendingChange;
    public boolean hasConflict;
    public String conflictMessage;
    public long serverUpdatedAtMs;
    public long localUpdatedAtMs;
}
