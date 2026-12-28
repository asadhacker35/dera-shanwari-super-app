package com.shanwari.admin.models;

import java.util.LinkedHashMap;
import java.util.Map;

public class MenuItem {
    public String id = "";
    public String name = "";
    public String categoryId = "";
    public String categoryName = "";
    public String primaryCategory = "Pakistani Food";
    public String department = "Pakistani Food";
    public String description = "";
    public String imageUrl = "";
    public double pricePkr = 0;
    public double halfPricePkr = 0;
    public double fullPricePkr = 0;
    public double kgPricePkr = 0;
    public boolean available = true;
    public Map<String, Double> variants = new LinkedHashMap<>();
}
