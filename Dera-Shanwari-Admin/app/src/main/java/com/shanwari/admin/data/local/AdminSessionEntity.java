package com.shanwari.admin.data.local;

import androidx.annotation.NonNull;
import androidx.room.Entity;
import androidx.room.PrimaryKey;

@Entity(tableName = "admin_session")
public class AdminSessionEntity {
    @PrimaryKey
    @NonNull
    public String uid = "";
    public String email = "";
    public String displayName = "";
    public String role = "";
    public boolean isOwner = false;
    public boolean active = false;
    public long verifiedAtMs = 0L;
}
