package com.shanwari.admin.fragments;

import android.os.Bundle;
import android.text.InputType;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.appcompat.app.AlertDialog;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.Fragment;
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout;

import com.shanwari.admin.R;
import com.shanwari.admin.activities.MainActivity;
import com.shanwari.admin.auth.AuthSessionManager;
import com.shanwari.admin.models.ExpenseRecord;
import com.shanwari.admin.models.FinancialSummary;
import com.shanwari.admin.repositories.FinanceRepository;
import com.shanwari.admin.services.RolePermissionHelper;
import com.shanwari.admin.utils.FormatUtils;
import com.shanwari.admin.views.SimpleBarChartView;

import java.util.Arrays;
import java.util.List;

public class FinanceFragment extends Fragment implements MainActivity.RefreshableFragment {
    private final FinanceRepository financeRepo = new FinanceRepository();
    private SwipeRefreshLayout swipe;
    private TextView txtNet, txtBreakdown;
    private SimpleBarChartView chartPayments;
    private LinearLayout layoutExpenses;
    private String period = "today";

    @Nullable
    @Override
    public View onCreateView(@NonNull LayoutInflater inflater, @Nullable ViewGroup container, @Nullable Bundle savedInstanceState) {
        if (!RolePermissionHelper.canViewFinance(AuthSessionManager.getVerifiedRole(), AuthSessionManager.isVerifiedOwner())) {
            TextView denied = new TextView(requireContext());
            denied.setPadding(48, 96, 48, 48);
            denied.setText("Access restricted: Only authorized Admin/Owner or Accountant accounts can view financial reports.");
            return denied;
        }
        View v = inflater.inflate(R.layout.fragment_finance, container, false);
        swipe = v.findViewById(R.id.swipeFinance);
        txtNet = v.findViewById(R.id.txtFinNet);
        txtBreakdown = v.findViewById(R.id.txtFinBreakdown);
        chartPayments = v.findViewById(R.id.chartPayments);
        layoutExpenses = v.findViewById(R.id.layoutExpenses);

        v.findViewById(R.id.chipToday).setOnClickListener(c -> { period = "today"; loadFinance(); });
        v.findViewById(R.id.chipAll).setOnClickListener(c -> { period = "all"; loadFinance(); });
        v.findViewById(R.id.btnAddExpense).setOnClickListener(c -> openAddExpenseDialog());

        swipe.setOnRefreshListener(this::loadFinance);
        loadFinance();
        return v;
    }

    @Override
    public void onRefreshRequested() { loadFinance(); }

    private void loadFinance() {
        if (!isAdded()) return;
        swipe.setRefreshing(true);
        financeRepo.loadFinanceData(requireContext(), period, new FinanceRepository.FinanceCallback() {
            @Override
            public void onSuccess(FinancialSummary s, List<ExpenseRecord> expenses) {
                if (!isAdded()) return;
                swipe.setRefreshing(false);
                txtNet.setText(FormatUtils.formatPkr(s.getNetProfitPkr()));
                txtBreakdown.setText("Revenue: " + FormatUtils.formatPkr(s.totalRevenuePkr)
                        + "  ·  Expenses: " + FormatUtils.formatPkr(s.totalExpensesPkr)
                        + "\nOrders: " + s.totalOrders + " (" + s.completedOrders + " completed, " + s.cancelledOrders + " cancelled)");
                chartPayments.setEntries(Arrays.asList(
                        new SimpleBarChartView.BarEntry("Cash / COD", (float) s.codTotalPkr, FormatUtils.formatPkr(s.codTotalPkr), ContextCompat.getColor(requireContext(), R.color.brand_primary)),
                        new SimpleBarChartView.BarEntry("JazzCash", (float) s.jazzCashTotalPkr, FormatUtils.formatPkr(s.jazzCashTotalPkr), ContextCompat.getColor(requireContext(), R.color.status_warning)),
                        new SimpleBarChartView.BarEntry("Easypaisa", (float) s.easypaisaTotalPkr, FormatUtils.formatPkr(s.easypaisaTotalPkr), ContextCompat.getColor(requireContext(), R.color.status_success)),
                        new SimpleBarChartView.BarEntry("Card / Bank", (float) s.cardOrBankTotalPkr, FormatUtils.formatPkr(s.cardOrBankTotalPkr), ContextCompat.getColor(requireContext(), R.color.status_info))
                ));
                layoutExpenses.removeAllViews();
                for (ExpenseRecord e : expenses) {
                    TextView row = new TextView(requireContext());
                    row.setText(e.title + " (" + e.category + ") — " + FormatUtils.formatPkr(e.amountPkr));
                    row.setTextColor(ContextCompat.getColor(requireContext(), R.color.ds_text));
                    row.setPadding(12, 16, 12, 16);
                    row.setBackgroundResource(R.drawable.bg_input_outline);
                    LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
                    lp.bottomMargin = 10;
                    row.setLayoutParams(lp);
                    layoutExpenses.addView(row);
                }
            }
            @Override
            public void onError(String message) {
                if (!isAdded()) return;
                swipe.setRefreshing(false);
                Toast.makeText(getContext(), message, Toast.LENGTH_SHORT).show();
            }
        });
    }

    private void openAddExpenseDialog() {
        LinearLayout form = new LinearLayout(requireContext());
        form.setOrientation(LinearLayout.VERTICAL);
        form.setPadding(48, 24, 48, 8);
        EditText edtTitle = new EditText(requireContext()); edtTitle.setHint("Expense title");
        EditText edtCat = new EditText(requireContext()); edtCat.setHint("Category (Kitchen, Gas, Staff)"); edtCat.setText("Kitchen");
        EditText edtAmt = new EditText(requireContext()); edtAmt.setHint("Amount (PKR)"); edtAmt.setInputType(InputType.TYPE_CLASS_NUMBER);
        form.addView(edtTitle); form.addView(edtCat); form.addView(edtAmt);
        new AlertDialog.Builder(requireContext())
                .setTitle("Add Expense")
                .setView(form)
                .setPositiveButton("Save", (d, w) -> {
                    ExpenseRecord er = new ExpenseRecord();
                    er.title = edtTitle.getText().toString().trim();
                    er.category = edtCat.getText().toString().trim();
                    try { er.amountPkr = Double.parseDouble(edtAmt.getText().toString().trim()); } catch (Exception ignored) {}
                    if (er.title.isEmpty() || er.amountPkr <= 0) return;
                    financeRepo.addExpense(er, new FinanceRepository.SaveCallback() {
                        @Override public void onSuccess() { loadFinance(); }
                        @Override public void onError(String message) {
                            Toast.makeText(getContext(), message, Toast.LENGTH_SHORT).show();
                        }
                    });
                })
                .setNegativeButton("Cancel", null)
                .show();
    }
}
