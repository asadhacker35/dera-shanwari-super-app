package com.derashanwari.counter.data.local;

import androidx.annotation.NonNull;
import androidx.room.Entity;
import androidx.room.Index;
import androidx.room.PrimaryKey;

/**
 * Full offline menu item including variants JSON (Half/Full/KG/Regular/Large),
 * remote imageUrl, and locally cached disk image path for offline POS display.
 */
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
    public String variantsJson; // JSONArray of {id, label, pricePkr}
    public String department;   // kitchen | bbq | tandoor | drinks | counter
    public String imageUrl;
    public String localImagePath;
    public boolean available;
    public int sortOrder;
    public long updatedAtMs;
}
