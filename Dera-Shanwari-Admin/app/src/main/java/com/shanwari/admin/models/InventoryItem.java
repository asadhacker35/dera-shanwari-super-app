package com.shanwari.admin.models;

public class InventoryItem {
    public String id = "";
    public String name = "";
    public String category = "Kitchen Stock";
    public String unit = "kg";
    public double currentStock = 0;
    public double minThreshold = 2;
    public double costPerUnitPkr = 0;
    public String updatedAt = "";

    public boolean isLowStock() {
        return currentStock <= minThreshold;
    }
}
