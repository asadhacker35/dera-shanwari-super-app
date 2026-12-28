package com.shanwari.admin.models;

public class DiningTable {
    public String id = "";
    public String tableCode = "";
    public String label = "";
    public String floorName = "Main Hall";
    public int seats = 4;
    public String status = "free";
    public String activeOrderId = "";
    public String activeOrderNumber = "";
    public double activeBillPkr = 0;

    public boolean isOccupied() {
        return "occupied".equalsIgnoreCase(status) || (activeOrderId != null && !activeOrderId.trim().isEmpty());
    }
}
