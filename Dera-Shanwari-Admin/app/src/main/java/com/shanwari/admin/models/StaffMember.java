package com.shanwari.admin.models;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public class StaffMember {
    public String id = ""; // email docId or uid
    public String uid = "";
    public String email = "";
    public String name = "";
    public String phone = "";
    public String role = "counter";
    public List<String> roles = new ArrayList<>();
    public boolean active = true;
    public String status = "active";
    public String type = "staff"; // staff | waiter | rider
    public boolean canManageOffers = false;
    public boolean canReleaseTables = false;
    public Map<String, Boolean> permissions = new LinkedHashMap<>();
}
