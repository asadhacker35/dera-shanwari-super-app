package com.shanwari.rider.adapters;

import android.content.Context;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import androidx.recyclerview.widget.RecyclerView;

import com.google.android.material.button.MaterialButton;
import com.shanwari.rider.R;
import com.shanwari.rider.data.local.DeliveryAssignmentEntity;
import com.shanwari.rider.utils.DeliveryStateMachine;
import com.shanwari.rider.utils.FormatUtils;

import java.util.ArrayList;
import java.util.List;

/**
 * RecyclerView adapter for delivery assignment cards.
 * Enforces privacy masking of customer phone & full address until Accepted,
 * explicitly renders "Pending Sync" badge whenever local offline mutations are queued,
 * and displays ZERO financial fields.
 */
public class DeliveryAdapter extends RecyclerView.Adapter<DeliveryAdapter.VH> {
    public interface Listener {
        void onOpenDetail(DeliveryAssignmentEntity assignment);
        void onQuickAction(DeliveryAssignmentEntity assignment, String nextTargetStatus);
    }

    private final List<DeliveryAssignmentEntity> items = new ArrayList<>();
    private final Listener listener;

    public DeliveryAdapter(Listener listener) {
        this.listener = listener;
    }

    public void submitList(List<DeliveryAssignmentEntity> list) {
        items.clear();
        if (list != null) {
            items.addAll(list);
        }
        notifyDataSetChanged();
    }

    @NonNull
    @Override
    public VH onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
        View v = LayoutInflater.from(parent.getContext()).inflate(R.layout.item_delivery_card, parent, false);
        return new VH(v);
    }

    @Override
    public void onBindViewHolder(@NonNull VH h, int position) {
        DeliveryAssignmentEntity d = items.get(position);
        Context ctx = h.itemView.getContext();
        String effective = DeliveryStateMachine.normalizeStatus(d.getEffectiveStatus());
        boolean unlocked = DeliveryStateMachine.isAuthorizedForCustomerDetails(effective);

        h.tvOrderNumber.setText(h.tvOrderNumber.getContext().getString(R.string.java_order, FormatUtils.safeText(d.orderNumber, d.orderId)));
        h.tvStatus.setText(DeliveryStateMachine.humanLabel(h.tvStatus.getContext(), effective));
        h.tvPending.setVisibility(d.hasPendingSync ? View.VISIBLE : View.GONE);

        int statusColor;
        if (DeliveryStateMachine.STATUS_DELIVERED.equals(effective)) {
            statusColor = ContextCompat.getColor(ctx, R.color.status_success);
        } else if (DeliveryStateMachine.STATUS_FAILED.equals(effective)
                || DeliveryStateMachine.STATUS_CANCELLED.equals(effective)
                || DeliveryStateMachine.STATUS_DECLINED.equals(effective)) {
            statusColor = ContextCompat.getColor(ctx, R.color.status_danger);
        } else if (DeliveryStateMachine.STATUS_ASSIGNED.equals(effective)) {
            statusColor = ContextCompat.getColor(ctx, R.color.brand_amber);
        } else {
            statusColor = ContextCompat.getColor(ctx, R.color.brand_emerald_dark);
        }
        h.tvStatus.setTextColor(statusColor);

        if (unlocked) {
            String name = FormatUtils.safeText(d.customerName, "Customer");
            String phone = FormatUtils.safeText(d.customerPhone, "");
            h.tvCustomer.setText(phone.isEmpty() ? name : name + " • " + phone);
            h.tvAddress.setText(FormatUtils.safeText(d.deliveryAddress, h.tvAddress.getContext().getString(R.string.java_address_provided_in_order)));
        } else {
            h.tvCustomer.setText(R.string.java_customer_details_unlock_after_accept);
            h.tvAddress.setText(R.string.java_pickup_dera_shanwari_kitchen_drop_off_masked_until);
        }

        h.tvItems.setText(FormatUtils.safeText(d.itemsSummary, h.tvItems.getContext().getString(R.string.java_standard_delivery_package)));
        h.tvTime.setText(h.tvTime.getContext().getString(R.string.java_updated, FormatUtils.formatKarachiShort(
                !d.updatedAt.isEmpty() ? d.updatedAt : d.assignedAt)));

        // Contextual one-tap quick workflow action
        final String nextTarget;
        final String actionLabel;
        if (DeliveryStateMachine.STATUS_ASSIGNED.equals(effective)) {
            nextTarget = DeliveryStateMachine.STATUS_ACCEPTED;
            actionLabel = "Accept";
        } else if (DeliveryStateMachine.STATUS_ACCEPTED.equals(effective)
                || DeliveryStateMachine.STATUS_ARRIVED_RESTAURANT.equals(effective)) {
            nextTarget = DeliveryStateMachine.STATUS_PICKED_UP;
            actionLabel = "Pick Up";
        } else if (DeliveryStateMachine.STATUS_PICKED_UP.equals(effective)
                || DeliveryStateMachine.STATUS_ARRIVED_CUSTOMER.equals(effective)) {
            nextTarget = DeliveryStateMachine.STATUS_DELIVERED;
            actionLabel = "Deliver";
        } else {
            nextTarget = null;
            actionLabel = null;
        }

        if (nextTarget != null) {
            h.btnQuickAction.setVisibility(View.VISIBLE);
            h.btnQuickAction.setText(actionLabel);
            h.btnQuickAction.setOnClickListener(v -> {
                if (listener != null) listener.onQuickAction(d, nextTarget);
            });
        } else {
            h.btnQuickAction.setVisibility(View.GONE);
            h.btnQuickAction.setOnClickListener(null);
        }

        h.itemView.setOnClickListener(v -> {
            if (listener != null) listener.onOpenDetail(d);
        });
    }

    @Override
    public int getItemCount() {
        return items.size();
    }

    static class VH extends RecyclerView.ViewHolder {
        final TextView tvOrderNumber;
        final TextView tvPending;
        final TextView tvStatus;
        final TextView tvCustomer;
        final TextView tvAddress;
        final TextView tvItems;
        final TextView tvTime;
        final MaterialButton btnQuickAction;

        VH(@NonNull View itemView) {
            super(itemView);
            tvOrderNumber = itemView.findViewById(R.id.tvCardOrderNumber);
            tvPending = itemView.findViewById(R.id.tvCardPendingSync);
            tvStatus = itemView.findViewById(R.id.tvCardStatus);
            tvCustomer = itemView.findViewById(R.id.tvCardCustomer);
            tvAddress = itemView.findViewById(R.id.tvCardAddress);
            tvItems = itemView.findViewById(R.id.tvCardItems);
            tvTime = itemView.findViewById(R.id.tvCardTime);
            btnQuickAction = itemView.findViewById(R.id.btnCardQuickAction);
        }
    }
}
