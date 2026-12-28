package com.shanwari.admin.models;

public class DailyOffer {
    public String id = "";
    public String title = "";
    public String description = "";
    public String bannerUrl = "";
    public String discountType = "percent"; // percent | fixed
    public double discountValue = 0;
    public boolean active = true;
    public String validFrom = "";
    public String validUntil = "";
}
