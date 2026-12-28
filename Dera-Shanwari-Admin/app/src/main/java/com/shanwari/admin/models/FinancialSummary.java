package com.shanwari.admin.models;

public class FinancialSummary {
    public int totalOrders = 0;
    public int completedOrders = 0;
    public int cancelledOrders = 0;
    public double totalRevenuePkr = 0;
    public double codTotalPkr = 0;
    public double jazzCashTotalPkr = 0;
    public double easypaisaTotalPkr = 0;
    public double cardOrBankTotalPkr = 0;
    public double totalExpensesPkr = 0;

    public double getNetProfitPkr() {
        return totalRevenuePkr - totalExpensesPkr;
    }
}
