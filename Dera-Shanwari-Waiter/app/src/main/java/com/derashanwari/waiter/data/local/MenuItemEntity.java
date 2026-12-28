package com.derashanwari.waiter.data.local;

import androidx.annotation.NonNull;
import androidx.room.Entity;
import androidx.room.Index;
import androidx.room.PrimaryKey;

@Entity(
    tableName = "menu_items",
    indices = {
        @Index(value = {"categoryId"}),
        @Index(value = {"available"})
    }
)
public class MenuItemEntity {

    @PrimaryKey
    @NonNull
    public String id = "";

    public String categoryId;
    public String categoryName;
    public String name;
    public String description;
    public double pricePkr;
    public String variantsJson;   // JSONArray of {id, label, pricePkr}
    public String department;     // kitchen | bbq | tandoor | drinks | counter
    public String imageUrl;
    public String localImagePath; // Persistent local disk file path for offline display
    public boolean available;
    public int sortOrder;
    public long updatedAtMs;
}
