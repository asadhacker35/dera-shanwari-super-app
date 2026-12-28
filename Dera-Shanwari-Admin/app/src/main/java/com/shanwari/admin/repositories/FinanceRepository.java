package com.shanwari.admin.repositories;

import android.content.Context;

import com.google.firebase.firestore.DocumentSnapshot;
import com.google.firebase.firestore.FirebaseFirestore;
import com.shanwari.admin.AdminApp;
import com.shanwari.admin.models.ExpenseRecord;
import com.shanwari.admin.models.FinancialSummary;
import com.shanwari.admin.models.Order;
import com.shanwari.admin.utils.FormatUtils;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Computes financial summaries from authorized OrderRepository records + Firestore expenses.
 */
public class FinanceRepository {
    public interface FinanceCallback {
        void onSuccess(FinancialSummary summary, List<ExpenseRecord> expenses);
        void onError(String message);
    }

    public interface SaveCallback {
        void onSuccess();
        void onError(String message);
    }

    private final OrderRepository orderRepo = new OrderRepository();

    public void loadFinanceData(Context context, String period, FinanceCallback cb) {
        orderRepo.fetchOrders(context, 200, new OrderRepository.OrdersCallback() {
            @Override
            public void onSuccess(List<Order> orders) {
                FinancialSummary summary = computeSummary(orders, period);
                fetchExpenses(summary, cb);
            }

            @Override
            public void onError(String message) {
                cb.onError(message);
            }
        });
    }

    private void fetchExpenses(FinancialSummary summary, FinanceCallback cb) {
        FirebaseFirestore db = AdminApp.getInstance().getFirestore();
        if (db == null) {
            cb.onSuccess(summary, new ArrayList<>());
            return;
        }
        db.collection("expenses").limit(100).get()
                .addOnSuccessListener(snap -> {
                    List<ExpenseRecord> expenses = new ArrayList<>();
                    double totalExp = 0;
                    for (DocumentSnapshot d : snap.getDocuments()) {
                        ExpenseRecord er = new ExpenseRecord();
                        er.id = d.getId();
                        er.title = d.getString("title") != null ? d.getString("title") : d.getString("description");
                        if (er.title == null) er.title = "Expense";
                        er.category = d.getString("category") != null ? d.getString("category") : "General";
                        Double amt = d.getDouble("amountPkr");
                        if (amt == null) amt = d.getDouble("amount");
                        er.amountPkr = amt != null ? amt : 0;
                        er.paymentMethod = d.getString("paymentMethod") != null ? d.getString("paymentMethod") : "Cash";
                        er.dateKey = d.getString("dateKey") != null ? d.getString("dateKey") : "";
                        er.notes = d.getString("notes") != null ? d.getString("notes") : "";
                        expenses.add(er);
                        totalExp += er.amountPkr;
                    }
                    summary.totalExpensesPkr = totalExp;
                    cb.onSuccess(summary, expenses);
                })
                .addOnFailureListener(e -> cb.onSuccess(summary, new ArrayList<>()));
    }

    public void addExpense(ExpenseRecord expense, SaveCallback cb) {
        FirebaseFirestore db = AdminApp.getInstance().getFirestore();
        if (db == null) { cb.onError("Firebase not configured."); return; }
        String id = "exp_" + System.currentTimeMillis();
        Map<String, Object> map = new HashMap<>();
        map.put("id", id);
        map.put("title", expense.title.trim());
        map.put("category", expense.category);
        map.put("amountPkr", expense.amountPkr);
        map.put("paymentMethod", expense.paymentMethod);
        map.put("dateKey", FormatUtils.todayKarachiKey());
        map.put("notes", expense.notes);
        db.collection("expenses").document(id)
                .set(map)
                .addOnSuccessListener(v -> cb.onSuccess())
                .addOnFailureListener(e -> cb.onError("Failed to save expense."));
    }

    private FinancialSummary computeSummary(List<Order> orders, String period) {
        FinancialSummary s = new FinancialSummary();
        String today = FormatUtils.todayKarachiKey();
        for (Order o : orders) {
            if ("today".equals(period) && o.createdAt != null && !o.createdAt.startsWith(today)) {
                continue;
            }
            s.totalOrders += 1;
            String st = o.status == null ? "" : o.status.toLowerCase(Locale.US);
            if ("cancelled".equals(st)) {
                s.cancelledOrders += 1;
                continue;
            }
            if ("completed".equals(st) || "delivered".equals(st)) {
                s.completedOrders += 1;
            }
            s.totalRevenuePkr += o.totalPkr;
            String pm = o.paymentMethod == null ? "cash" : o.paymentMethod.toLowerCase(Locale.US);
            if (pm.contains("jazz")) s.jazzCashTotalPkr += o.totalPkr;
            else if (pm.contains("easy")) s.easypaisaTotalPkr += o.totalPkr;
            else if (pm.contains("card") || pm.contains("bank")) s.cardOrBankTotalPkr += o.totalPkr;
            else s.codTotalPkr += o.totalPkr;
        }
        return s;
    }
}
