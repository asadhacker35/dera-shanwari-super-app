package com.shanwari.rider.activities;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.widget.EditText;
import android.widget.TextView;
import android.widget.Toast;

import androidx.appcompat.app.AlertDialog;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.content.ContextCompat;

import com.google.android.material.button.MaterialButton;
import com.shanwari.rider.R;
import com.shanwari.rider.data.RiderRepository;
import com.shanwari.rider.data.local.DeliveryAssignmentEntity;
import com.shanwari.rider.utils.DeliveryStateMachine;
import com.shanwari.rider.utils.FormatUtils;
import com.shanwari.rider.utils.LocationNavigationUtils;

import java.util.Locale;

/**
 * Full native Delivery Detail screen:
 * - 4-step live delivery timeline
 * - Privacy-gated Customer name, phone, address, instructions, and GPS coordinates (unlocked after Accept)
 * - Native Call, WhatsApp, and Google Maps navigation intents
 * - Sirf baqi COD dikhta hai, bill/total sale/payment data kabhi nahi
 * - Offline-safe Accept, Arrived at Restaurant, Picked Up (On Way), Arrived at Customer,
 *   Mark Delivered, Decline, and Report Delivery Issue actions
 */
public class DeliveryDetailActivity extends AppCompatActivity {
    public static final String EXTRA_ASSIGNMENT_ID = "assignment_id";
    public static final String EXTRA_ORDER_ID = "order_id";

    private TextView tvOrderNumber;
    private TextView tvStatusBadge;
    private TextView tvPendingBadge;
    private TextView tvStep1;
    private TextView tvStep2;
    private TextView tvStep3;
    private TextView tvStep4;
    private TextView tvPrivacyLock;
    private View layoutCustomerUnlocked;
    private TextView tvCustomerName;
    private TextView tvCustomerPhone;
    private TextView tvAddress;
    private TextView tvInstructions;
    private TextView tvCoords;
    private TextView tvCodDue;
    private TextView tvItems;
    private TextView tvTimestamps;

    private MaterialButton btnCall;
    private MaterialButton btnWhatsapp;
    private MaterialButton btnMaps;
    private MaterialButton btnPrimaryAction;
    private MaterialButton btnSecondaryAction;
    private MaterialButton btnDeclineOrIssue;

    private DeliveryAssignmentEntity currentAssignment;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_delivery_detail);

        bindViews();
        String assignmentId = getIntent().getStringExtra(EXTRA_ASSIGNMENT_ID);
        if (assignmentId == null || assignmentId.trim().isEmpty()) {
            Toast.makeText(this, R.string.java_assignment_not_found, Toast.LENGTH_SHORT).show();
            finish();
            return;
        }

        RiderRepository.getInstance(this).observeAssignmentById(assignmentId).observe(this, entity -> {
            if (entity == null) return;
            currentAssignment = entity;
            renderAssignment(entity);
        });
    }

    private void bindViews() {
        findViewById(R.id.btnDetailBack).setOnClickListener(v -> finish());
        tvOrderNumber = findViewById(R.id.tvDetailOrderNumber);
        tvStatusBadge = findViewById(R.id.tvDetailStatusBadge);
        tvPendingBadge = findViewById(R.id.tvDetailPendingBadge);
        tvStep1 = findViewById(R.id.tvStep1);
        tvStep2 = findViewById(R.id.tvStep2);
        tvStep3 = findViewById(R.id.tvStep3);
        tvStep4 = findViewById(R.id.tvStep4);
        tvPrivacyLock = findViewById(R.id.tvDetailPrivacyLock);
        layoutCustomerUnlocked = findViewById(R.id.layoutCustomerUnlocked);
        tvCustomerName = findViewById(R.id.tvDetailCustomerName);
        tvCustomerPhone = findViewById(R.id.tvDetailCustomerPhone);
        tvAddress = findViewById(R.id.tvDetailAddress);
        tvInstructions = findViewById(R.id.tvDetailInstructions);
        tvCoords = findViewById(R.id.tvDetailCoords);
        tvCodDue = findViewById(R.id.tvDetailCodDue);
        tvItems = findViewById(R.id.tvDetailItems);
        tvTimestamps = findViewById(R.id.tvDetailTimestamps);

        btnCall = findViewById(R.id.btnCallCustomer);
        btnWhatsapp = findViewById(R.id.btnWhatsappCustomer);
        btnMaps = findViewById(R.id.btnNavigateMaps);
        btnPrimaryAction = findViewById(R.id.btnPrimaryWorkflowAction);
        btnSecondaryAction = findViewById(R.id.btnSecondaryWorkflowAction);
        btnDeclineOrIssue = findViewById(R.id.btnDeclineOrIssue);
    }

    private void renderAssignment(DeliveryAssignmentEntity d) {
        String effective = DeliveryStateMachine.normalizeStatus(d.getEffectiveStatus());
        boolean unlocked = DeliveryStateMachine.isAuthorizedForCustomerDetails(effective);

        tvOrderNumber.setText(tvOrderNumber.getContext().getString(R.string.java_order, FormatUtils.safeText(d.orderNumber, d.orderId)));
        // Sirf baqi paisa jo customer se lena hai, total sale kabhi nahi.
        tvCodDue.setText(d.codDuePkr > 0
                ? getString(R.string.cod_collect_cash, String.format(Locale.US, "%,d", d.codDuePkr))
                : getString(R.string.cod_paid_online));
        tvStatusBadge.setText(DeliveryStateMachine.humanLabel(this, effective));
        tvPendingBadge.setVisibility(d.hasPendingSync ? View.VISIBLE : View.GONE);

        renderTimeline(DeliveryStateMachine.timelineStepIndex(effective));

        if (!unlocked) {
            tvPrivacyLock.setVisibility(View.VISIBLE);
            layoutCustomerUnlocked.setVisibility(View.GONE);
        } else {
            tvPrivacyLock.setVisibility(View.GONE);
            layoutCustomerUnlocked.setVisibility(View.VISIBLE);
            tvCustomerName.setText(FormatUtils.safeText(d.customerName, tvCustomerName.getContext().getString(R.string.ui_customer)));
            String phone = FormatUtils.safeText(d.customerPhone, "");
            tvCustomerPhone.setText((phone.isEmpty() ? tvCustomerPhone.getContext().getString(R.string.java_phone_not_provided) : phone));
            tvAddress.setText(FormatUtils.safeText(d.deliveryAddress, tvAddress.getContext().getString(R.string.java_address_not_specified)));

            if (d.deliveryInstructions != null && !d.deliveryInstructions.trim().isEmpty()) {
                tvInstructions.setVisibility(View.VISIBLE);
                tvInstructions.setText(tvInstructions.getContext().getString(R.string.java_note, d.deliveryInstructions.trim()));
            } else {
                tvInstructions.setVisibility(View.GONE);
            }

            if (d.hasValidDeliveryCoords()) {
                tvCoords.setText(tvCoords.getContext().getString(R.string.java_gps_pin, LocationNavigationUtils.formatCoordinates(d.deliveryLat, d.deliveryLng)));
            } else {
                tvCoords.setText(R.string.java_gps_pin_using_delivery_address);
            }

            btnCall.setEnabled(!phone.isEmpty());
            btnCall.setOnClickListener(v -> dialCustomer(phone));
            btnWhatsapp.setEnabled(!phone.isEmpty());
            btnWhatsapp.setOnClickListener(v -> openWhatsApp(d));
            btnMaps.setOnClickListener(v -> openMapsNavigation(d));
        }

        tvItems.setText(FormatUtils.safeText(d.itemsSummary, tvItems.getContext().getString(R.string.java_standard_dera_shanwari_delivery_order)));

        StringBuilder ts = new StringBuilder();
        ts.append("Assigned: ").append(FormatUtils.formatKarachiShort(d.assignedAt));
        if (!d.acceptedAt.isEmpty()) ts.append("\nAccepted: ").append(FormatUtils.formatKarachiShort(d.acceptedAt));
        if (!d.pickedUpAt.isEmpty()) ts.append("\nPicked Up: ").append(FormatUtils.formatKarachiShort(d.pickedUpAt));
        if (!d.deliveredAt.isEmpty()) ts.append("\nDelivered: ").append(FormatUtils.formatKarachiShort(d.deliveredAt));
        if (!d.failureReason.isEmpty()) ts.append("\nIssue: ").append(d.failureReason);
        if (!d.declineReason.isEmpty()) ts.append("\nDeclined: ").append(d.declineReason);
        tvTimestamps.setText(ts.toString());

        bindWorkflowButtons(d, effective);
    }

    private void renderTimeline(int stepIndex) {
        TextView[] steps = new TextView[]{tvStep1, tvStep2, tvStep3, tvStep4};
        int activeColor = ContextCompat.getColor(this, R.color.brand_emerald);
        int mutedColor = ContextCompat.getColor(this, R.color.text_muted);
        for (int i = 0; i < steps.length; i++) {
            steps[i].setTextColor(i <= stepIndex ? activeColor : mutedColor);
        }
    }

    private void bindWorkflowButtons(DeliveryAssignmentEntity d, String effective) {
        btnPrimaryAction.setVisibility(View.GONE);
        btnSecondaryAction.setVisibility(View.GONE);
        btnDeclineOrIssue.setVisibility(View.GONE);

        if (DeliveryStateMachine.isTerminal(effective)) {
            return;
        }

        if (DeliveryStateMachine.STATUS_ASSIGNED.equals(effective)) {
            btnPrimaryAction.setVisibility(View.VISIBLE);
            btnPrimaryAction.setText(R.string.action_accept);
            btnPrimaryAction.setOnClickListener(v -> transition(d, DeliveryStateMachine.STATUS_ACCEPTED, ""));

            btnDeclineOrIssue.setVisibility(View.VISIBLE);
            btnDeclineOrIssue.setText(R.string.action_decline);
            btnDeclineOrIssue.setOnClickListener(v -> promptReasonAndTransition(
                    d, DeliveryStateMachine.STATUS_DECLINED, "Decline Delivery", "Reason for declining"));
        } else if (DeliveryStateMachine.STATUS_ACCEPTED.equals(effective)) {
            btnPrimaryAction.setVisibility(View.VISIBLE);
            btnPrimaryAction.setText(R.string.action_picked_up);
            btnPrimaryAction.setOnClickListener(v -> transition(d, DeliveryStateMachine.STATUS_PICKED_UP, ""));

            btnSecondaryAction.setVisibility(View.VISIBLE);
            btnSecondaryAction.setText(R.string.action_arrived_restaurant);
            btnSecondaryAction.setOnClickListener(v -> transition(d, DeliveryStateMachine.STATUS_ARRIVED_RESTAURANT, ""));

            btnDeclineOrIssue.setVisibility(View.VISIBLE);
            btnDeclineOrIssue.setText(R.string.action_report_issue);
            btnDeclineOrIssue.setOnClickListener(v -> promptReasonAndTransition(
                    d, DeliveryStateMachine.STATUS_FAILED, "Report Delivery Issue", "Describe delivery issue"));
        } else if (DeliveryStateMachine.STATUS_ARRIVED_RESTAURANT.equals(effective)) {
            btnPrimaryAction.setVisibility(View.VISIBLE);
            btnPrimaryAction.setText(R.string.action_picked_up);
            btnPrimaryAction.setOnClickListener(v -> transition(d, DeliveryStateMachine.STATUS_PICKED_UP, ""));

            btnDeclineOrIssue.setVisibility(View.VISIBLE);
            btnDeclineOrIssue.setText(R.string.action_report_issue);
            btnDeclineOrIssue.setOnClickListener(v -> promptReasonAndTransition(
                    d, DeliveryStateMachine.STATUS_FAILED, "Report Delivery Issue", "Describe delivery issue"));
        } else if (DeliveryStateMachine.STATUS_PICKED_UP.equals(effective)) {
            btnPrimaryAction.setVisibility(View.VISIBLE);
            btnPrimaryAction.setText(R.string.action_mark_delivered);
            btnPrimaryAction.setOnClickListener(v -> confirmDelivered(d));

            btnSecondaryAction.setVisibility(View.VISIBLE);
            btnSecondaryAction.setText(R.string.action_arrived_customer);
            btnSecondaryAction.setOnClickListener(v -> transition(d, DeliveryStateMachine.STATUS_ARRIVED_CUSTOMER, ""));

            btnDeclineOrIssue.setVisibility(View.VISIBLE);
            btnDeclineOrIssue.setText(R.string.action_report_issue);
            btnDeclineOrIssue.setOnClickListener(v -> promptReasonAndTransition(
                    d, DeliveryStateMachine.STATUS_FAILED, "Report Delivery Issue", "Describe delivery issue"));
        } else if (DeliveryStateMachine.STATUS_ARRIVED_CUSTOMER.equals(effective)) {
            btnPrimaryAction.setVisibility(View.VISIBLE);
            btnPrimaryAction.setText(R.string.action_mark_delivered);
            btnPrimaryAction.setOnClickListener(v -> confirmDelivered(d));

            btnDeclineOrIssue.setVisibility(View.VISIBLE);
            btnDeclineOrIssue.setText(R.string.action_report_issue);
            btnDeclineOrIssue.setOnClickListener(v -> promptReasonAndTransition(
                    d, DeliveryStateMachine.STATUS_FAILED, "Report Delivery Issue", "Describe delivery issue"));
        }
    }

    private void confirmDelivered(DeliveryAssignmentEntity d) {
        new AlertDialog.Builder(this)
                .setTitle(R.string.dlg_confirm_delivery)
                .setMessage(getString(R.string.dlg_mark_order_delivered, FormatUtils.safeText(d.orderNumber, d.orderId)))
                .setPositiveButton(R.string.dlg_mark_delivered, (dialog, which) ->
                        transition(d, DeliveryStateMachine.STATUS_DELIVERED, ""))
                .setNegativeButton(R.string.dlg_cancel, null)
                .show();
    }

    private void promptReasonAndTransition(DeliveryAssignmentEntity d, String targetStatus, String title, String hint) {
        EditText input = new EditText(this);
        input.setHint(hint);
        int pad = (int) (16 * getResources().getDisplayMetrics().density);
        input.setPadding(pad, pad, pad, pad);

        new AlertDialog.Builder(this)
                .setTitle(title)
                .setView(input)
                .setPositiveButton(R.string.dlg_confirm, (dialog, which) -> {
                    String reason = input.getText() != null ? input.getText().toString().trim() : "";
                    if (reason.isEmpty()) reason = "Reported by Rider";
                    transition(d, targetStatus, reason);
                })
                .setNegativeButton(R.string.dlg_cancel, null)
                .show();
    }

    private void transition(DeliveryAssignmentEntity d, String targetStatus, String reason) {
        RiderRepository.getInstance(this).queueDeliveryStatusTransition(d, targetStatus, reason, (ok, msg) ->
                Toast.makeText(this, msg, Toast.LENGTH_SHORT).show());
    }

    private void dialCustomer(String phone) {
        String clean = LocationNavigationUtils.normalizePkPhone(phone);
        if (clean.isEmpty()) return;
        startActivity(new Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + clean)));
    }

    private void openWhatsApp(DeliveryAssignmentEntity d) {
        String url = LocationNavigationUtils.buildWhatsAppDeliveryUrl(
                d.customerPhone, d.customerName, d.riderName, d.orderNumber);
        if (url == null) {
            Toast.makeText(this, R.string.java_valid_customer_phone_number_not_available, Toast.LENGTH_SHORT).show();
            return;
        }
        startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
    }

    private void openMapsNavigation(DeliveryAssignmentEntity d) {
        String navUri = LocationNavigationUtils.buildNavigationUri(d.deliveryLat, d.deliveryLng, d.deliveryAddress);
        if (navUri != null) {
            Intent navIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(navUri));
            navIntent.setPackage("com.google.android.apps.maps");
            if (navIntent.resolveActivity(getPackageManager()) != null) {
                startActivity(navIntent);
                return;
            }
        }
        String geoFallback = LocationNavigationUtils.buildGeoFallbackUri(
                d.deliveryLat, d.deliveryLng, d.customerName, d.deliveryAddress);
        if (geoFallback != null) {
            Intent geoIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(geoFallback));
            if (geoIntent.resolveActivity(getPackageManager()) != null) {
                startActivity(geoIntent);
                return;
            }
        }
        if (FormatUtils.isSafeHttpsUrl(d.locationMapUrl)) {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(d.locationMapUrl)));
            return;
        }
        String webUrl = LocationNavigationUtils.buildGoogleMapsWebUrl(d.deliveryLat, d.deliveryLng);
        if (webUrl != null) {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(webUrl)));
            return;
        }
        Toast.makeText(this, R.string.java_no_coordinates_or_delivery_address_available_to_navigate, Toast.LENGTH_SHORT).show();
    }
}
