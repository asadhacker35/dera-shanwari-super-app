package com.derashanwari.counter.data.local;

import androidx.annotation.NonNull;
import androidx.room.Entity;
import androidx.room.PrimaryKey;

@Entity(tableName = "menu_categories")
public class MenuCategoryEntity {

    @PrimaryKey
    @NonNull
    public String id = "";

    public String name;
    public String description;
    public int sortOrder;
    public boolean active;
    public long updatedAtMs;
}
