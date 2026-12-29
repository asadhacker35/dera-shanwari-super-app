package com.shanwari.admin.activities;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import androidx.appcompat.app.AlertDialog;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.content.ContextCompat;

import com.google.android.material.appbar.MaterialToolbar;
import com.google.android.material.button.MaterialButton;
import com.shanwari.admin.R;
import com.shanwari.admin.auth.AuthSessionManager;
import com.shanwari.admin.models.Order;
import com.shanwari.admin.models.OrderItem;
import com.shanwari.admin.models.StaffMember;
import com.shanwari.admin.repositories.OrderRepository;
import com.shanwari.admin.repositories.StaffRepository;
import com.shanwari.admin.services.OrderStateMachine;
import com.shanwari.admin.utils.AnimationUtilsHelper;
import com.shanwari.admin.utils.FormatUtils;

import java.util.List;

public class OrderDetailActivity extends AppCompatActivity {
    public static final String EXTRA_ORDER = "extra_order";
    public static final String EXTRA_ORDER_ID = "extra_order_id";

    private final OrderRepository orderRepo = new OrderRepository();
    private final StaffRepository staffRepo = new StaffRepository();
    private Order currentOrder;

    private TextView txtNum, txtStatus, txtMeta, txtCustomer, txtPhone, txtAddress, txtTotal, txtPayment;
    private LinearLayout layoutItems, layoutTransitions;
    private MaterialButton btnAssignRider;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_order_detail);

        MaterialToolbar toolbar = findViewById(R.id.detailToolbar);
        toolbar.setNavigationOnClickListener(v -> finish());

        txtNum = findViewById(R.id.txtDetailOrderNum);
        txtStatus = findViewById(R.id.txtDetailStatus);
        txtMeta = findViewById(R.id.txtDetailMeta);
        txtCustomer = findViewById(R.id.txtDetailCustomer);
        txtPhone = findViewById(R.id.txtDetailPhone);
        txtAddress = findViewById(R.id.txtDetailAddress);
        txtTotal = findViewById(R.id.txtDetailTotal);
        txtPayment = findViewById(R.id.txtDetailPayment);
        layoutItems = findViewById(R.id.layoutDetailItems);
        layoutTransitions = findViewById(R.id.layoutTransitionButtons);
        btnAssignRider = findViewById(R.id.btnAssignRider);

        Object serial = getIntent().getSerializableExtra(EXTRA_ORDER);
        if (serial instanceof Order) {
            currentOrder = (Order) serial;
            bindOrder(currentOrder);
        } else {
            String orderId = getIntent().getStringExtra(EXTRA_ORDER_ID);
            if (orderId != null && !orderId.isEmpty()) {
                orderRepo.fetchOrderById(this, orderId, new OrderRepository.SingleOrderCallback() {
                    @Override
                    public void onSuccess(Order order) {
                        currentOrder = order;
                        bindOrder(order);
                    }
                    @Override
                    public void onError(String message) {
                        Toast.makeText(OrderDetailActivity.this, message, Toast.LENGTH_LONG).show();
                        finish();
                    }
                });
            } else {
                finish();
            }
        }

        btnAssignRider.setOnClickListener(v -> openRiderPicker());
    }

    private void bindOrder(Order o) {
        txtNum.setText("#" + FormatUtils.safeText(o.orderNumber, o.id));
        txtStatus.setText(FormatUtils.humanStatus(this, o.status));
        AnimationUtilsHelper.animateStatusPulse(txtStatus);
        txtMeta.setText(FormatUtils.humanStatus(this, o.orderType) + " · " + FormatUtils.humanStatus(this, o.channel)
                + " · " + FormatUtils.formatIsoShort(o.createdAt));
        txtCustomer.setText(FormatUtils.safeText(o.customerName, txtCustomer.getContext().getString(R.string.java_walk_in_guest)));
        if (!o.customerPhone.isEmpty()) {
            txtPhone.setText(txtPhone.getContext().getString(R.string.java_tap_to_call, o.customerPhone));
            txtPhone.setOnClickListener(v -> {
                String clean = FormatUtils.sanitizePhone(o.customerPhone);
                if (!clean.isEmpty()) {
                    startActivity(new Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + clean)));
                }
            });
        } else {
            txtPhone.setText(R.string.java_no_phone_provided);
        }
        String addrText = o.deliveryAddress.isEmpty()
                ? (o.tableLabel.isEmpty() ? "Takeaway / Walk-in" : "Table: " + o.tableLabel)
                : o.deliveryAddress;
        if (!o.riderName.isEmpty()) addrText += "\nRider: " + o.riderName + (o.riderPhone.isEmpty() ? "" : " (" + o.riderPhone + ")");
        txtAddress.setText(addrText);

        layoutItems.removeAllViews();
        for (OrderItem line : o.items) {
            TextView tv = new TextView(this);
            String variant = (line.variantLabel != null && !line.variantLabel.isEmpty()) ? " (" + line.variantLabel + ")" : "";
            tv.setText(line.quantity + "× " + line.name + variant + "  —  " + FormatUtils.formatPkr(line.lineTotalPkr));
            tv.setTextColor(ContextCompat.getColor(this, R.color.ds_text));
            tv.setPadding(0, 6, 0, 6);
            layoutItems.addView(tv);
        }

        txtTotal.setText(txtTotal.getContext().getString(R.string.java_total, FormatUtils.formatPkr(o.totalPkr)));
        txtPayment.setText(txtPayment.getContext().getString(R.string.java_payment, o.paymentMethod, FormatUtils.humanStatus(txtPayment.getContext(), o.paymentStatus)));

        btnAssignRider.setVisibility("delivery".equalsIgnoreCase(o.orderType) && o.isActive() ? View.VISIBLE : View.GONE);

        layoutTransitions.removeAllViews();
        List<String> nextStatuses = OrderStateMachine.getNextAuthorizedStatuses(o.status, AuthSessionManager.isVerifiedOwner());
        for (String target : nextStatuses) {
            MaterialButton btn = new MaterialButton(this);
            btn.setText(OrderStateMachine.getActionLabel(this, target));
            btn.setAllCaps(false);
            if ("cancelled".equals(target)) {
                btn.setBackgroundColor(ContextCompat.getColor(this, R.color.status_danger));
            } else {
                btn.setBackgroundColor(ContextCompat.getColor(this, R.color.brand_primary));
            }
            btn.setTextColor(ContextCompat.getColor(this, R.color.on_brand_primary));
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
            lp.bottomMargin = 10;
            btn.setLayoutParams(lp);
            btn.setOnClickListener(v -> confirmTransition(target));
            layoutTransitions.addView(btn);
        }
    }

    private void confirmTransition(String targetStatus) {
        if (currentOrder == null) return;
        new AlertDialog.Builder(this)
                .setTitle(OrderStateMachine.getActionLabel(this, targetStatus))
                .setMessage(getString(R.string.dlg_update_order_to, currentOrder.orderNumber, FormatUtils.humanStatus(this, targetStatus)))
                .setPositiveButton(R.string.dlg_confirm, (d, w) -> orderRepo.transitionOrder(this, currentOrder.id, targetStatus, new OrderRepository.ActionCallback() {
                    @Override
                    public void onSuccess(String message) {
                        currentOrder.status = OrderStateMachine.normalizeStatus(targetStatus);
                        bindOrder(currentOrder);
                        Toast.makeText(OrderDetailActivity.this, message, Toast.LENGTH_SHORT).show();
                    }
                    @Override
                    public void onError(String message) {
                        Toast.makeText(OrderDetailActivity.this, message, Toast.LENGTH_LONG).show();
                    }
                }))
                .setNegativeButton(R.string.dlg_cancel, null)
                .show();
    }

    private void openRiderPicker() {
        if (currentOrder == null) return;
        staffRepo.fetchRiders(new StaffRepository.StaffListCallback() {
            @Override
            public void onSuccess(List<StaffMember> members) {
                if (members.isEmpty()) {
                    Toast.makeText(OrderDetailActivity.this, R.string.java_no_riders_found, Toast.LENGTH_SHORT).show();
                    return;
                }
                String[] names = new String[members.size()];
                for (int i = 0; i < members.size(); i++) {
                    StaffMember r = members.get(i);
                    names[i] = r.name + (r.phone.isEmpty() ? "" : " (" + r.phone + ")");
                }
                new AlertDialog.Builder(OrderDetailActivity.this)
                        .setTitle(R.string.dlg_assign_rider)
                        .setItems(names, (d, idx) -> {
                            StaffMember chosen = members.get(idx);
                            orderRepo.assignRider(OrderDetailActivity.this, currentOrder.id, chosen.uid, chosen.name, chosen.phone,
                                    new OrderRepository.ActionCallback() {
                                        @Override
                                        public void onSuccess(String message) {
                                            currentOrder.riderId = chosen.uid;
                                            currentOrder.riderName = chosen.name;
                                            currentOrder.riderPhone = chosen.phone;
                                            bindOrder(currentOrder);
                                            Toast.makeText(OrderDetailActivity.this, message, Toast.LENGTH_SHORT).show();
                                        }
                                        @Override
                                        public void onError(String message) {
                                            Toast.makeText(OrderDetailActivity.this, message, Toast.LENGTH_LONG).show();
                                        }
                                    });
                        })
                        .show();
            }
            @Override
            public void onError(String message) {
                Toast.makeText(OrderDetailActivity.this, message, Toast.LENGTH_SHORT).show();
            }
        });
    }
}
