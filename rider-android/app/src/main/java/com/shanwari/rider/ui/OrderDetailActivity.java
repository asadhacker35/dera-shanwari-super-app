package com.shanwari.rider.ui;

import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.text.InputType;
import android.view.View;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import androidx.appcompat.app.AlertDialog;

import com.google.android.material.button.MaterialButton;
import com.google.firebase.auth.FirebaseUser;
import com.google.firebase.firestore.ListenerRegistration;
import com.shanwari.rider.R;
import com.shanwari.rider.data.DeliveryTransitionValidator;
import com.shanwari.rider.data.FirebaseContract;
import com.shanwari.rider.data.PhoneUtils;
import com.shanwari.rider.data.RiderRepository;
import com.shanwari.rider.data.TimeUtils;
import com.shanwari.rider.model.OrderDetail;
import com.shanwari.rider.model.OrderLineItem;
import com.shanwari.rider.model.RestaurantInfo;
import com.shanwari.rider.model.RiderAssignment;

import java.util.Locale;

public class OrderDetailActivity extends BaseRiderActivity {
    public static final String EXTRA_ASSIGNMENT_ID = "extra_assignment_id";
    public static final String EXTRA_ORDER_ID = "extra_order_id";

    private RiderRepository repository;
    private ListenerRegistration assignReg;
    private ListenerRegistration orderReg;

    private String assignmentId = "";
    private String orderId = "";
    private RiderAssignment currentAssignment;
    private OrderDetail currentOrder;
    private RestaurantInfo restaurantInfo = new RestaurantInfo();

    private TextView txtOrderNum, txtStatusBadge, txtCancelledBanner;
    private TextView txtCustomerName, txtCustomerPhone, txtAddress, txtCoords, txtInstructions;
    private TextView txtPaymentInfo, txtCollectAmount, txtOrderItems, txtAssignedTime;
    private MaterialButton btnCall, btnWhatsApp, btnNavigate;
    private MaterialButton btnAccept, btnDecline, btnPrimaryStep, btnReportFailed, btnSubmitCashCounter;
    private LinearLayout containerWorkflowActions;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_order_detail);

        repository = new RiderRepository(this);
        assignmentId = getIntent() != null ? safe(getIntent().getStringExtra(EXTRA_ASSIGNMENT_ID)) : "";
        orderId = getIntent() != null ? safe(getIntent().getStringExtra(EXTRA_ORDER_ID)) : "";
        if (assignmentId.isEmpty() && !orderId.isEmpty()) {
            assignmentId = "assign_" + orderId;
        }
        if (assignmentId.isEmpty()) {
            Toast.makeText(this, "Missing delivery assignment reference.", Toast.LENGTH_SHORT).show();
            finish();
            return;
        }

        bindViews();
        repository.fetchRestaurantInfo(new RiderRepository.Callback<RestaurantInfo>() {
            @Override
            public void onSuccess(RestaurantInfo data) {
                if (isFinishing() || isDestroyed()) return;
                if (data != null) {
                    restaurantInfo = data;
                    renderUi();
                }
            }

            @Override
            public void onError(String message) {}
        });
    }

    private void bindViews() {
        findViewById(R.id.btnOrderBack).setOnClickListener(v -> finish());
        txtOrderNum = findViewById(R.id.txtDetailOrderNumber);
        txtStatusBadge = findViewById(R.id.txtDetailStatusBadge);
        txtCancelledBanner = findViewById(R.id.txtCancelledBanner);

        txtCustomerName = findViewById(R.id.txtDetailCustomerName);
        txtCustomerPhone = findViewById(R.id.txtDetailCustomerPhone);
        txtAddress = findViewById(R.id.txtDetailAddress);
        txtCoords = findViewById(R.id.txtDetailCoords);
        txtInstructions = findViewById(R.id.txtDetailInstructions);

        txtPaymentInfo = findViewById(R.id.txtDetailPaymentInfo);
        txtCollectAmount = findViewById(R.id.txtDetailCollectAmount);
        txtOrderItems = findViewById(R.id.txtDetailOrderItems);
        txtAssignedTime = findViewById(R.id.txtDetailAssignedTime);

        btnCall = findViewById(R.id.btnCallCustomer);
        btnWhatsApp = findViewById(R.id.btnWhatsAppCustomer);
        btnNavigate = findViewById(R.id.btnNavigate);

        containerWorkflowActions = findViewById(R.id.containerWorkflowActions);
        btnAccept = findViewById(R.id.btnAcceptOrder);
        btnDecline = findViewById(R.id.btnDeclineOrder);
        btnPrimaryStep = findViewById(R.id.btnPrimaryStep);
        btnReportFailed = findViewById(R.id.btnReportFailed);
        btnSubmitCashCounter = findViewById(R.id.btnSubmitCashCounter);

        btnCall.setOnClickListener(v -> launchDialer());
        btnWhatsApp.setOnClickListener(v -> launchWhatsApp());
        btnNavigate.setOnClickListener(v -> launchMapsNavigation());

        btnAccept.setOnClickListener(v -> confirmAndTransition(FirebaseContract.STATUS_ACCEPTED, null, null, null));
        btnDecline.setOnClickListener(v -> showDeclineDialog());
        btnPrimaryStep.setOnClickListener(v -> handlePrimaryStep());
        btnReportFailed.setOnClickListener(v -> showFailedDeliveryDialog());
        if (btnSubmitCashCounter != null) {
            btnSubmitCashCounter.setOnClickListener(v -> confirmCashHandover());
        }
    }

    @Override
    protected void onStart() {
        super.onStart();
        FirebaseUser user = repository.currentUser();
        if (user == null) {
            finish();
            return;
        }
        assignReg = repository.listenAssignment(assignmentId, new RiderRepository.Callback<RiderAssignment>() {
            @Override
            public void onSuccess(RiderAssignment assignment) {
                if (isFinishing() || isDestroyed() || assignment == null) return;
                if (!user.getUid().equals(assignment.riderId)) {
                    revokeAccessBanner("Reassigned by Admin — access to customer details revoked.");
                    return;
                }
                currentAssignment = assignment;
                if (orderId.isEmpty() && !assignment.orderId.isEmpty()) {
                    orderId = assignment.orderId;
                    attachOrderListener();
                }
                renderUi();
            }

            @Override
            public void onError(String message) {
                if (isFinishing() || isDestroyed()) return;
                revokeAccessBanner(message);
            }
        });
        attachOrderListener();
    }

    private void attachOrderListener() {
        if (orderId.isEmpty() || orderReg != null) return;
        orderReg = repository.listenOrderDetail(orderId, new RiderRepository.Callback<OrderDetail>() {
            @Override
            public void onSuccess(OrderDetail order) {
                if (isFinishing() || isDestroyed()) return;
                currentOrder = order;
                renderUi();
            }

            @Override
            public void onError(String message) {
                if (isFinishing() || isDestroyed()) return;
                currentOrder = null;
                renderUi();
            }
        });
    }

    @Override
    protected void onStop() {
        super.onStop();
        if (assignReg != null) { assignReg.remove(); assignReg = null; }
        if (orderReg != null) { orderReg.remove(); orderReg = null; }
    }

    private void revokeAccessBanner(String msg) {
        txtCancelledBanner.setText(msg);
        txtCancelledBanner.setVisibility(View.VISIBLE);
        containerWorkflowActions.setVisibility(View.GONE);
        btnCall.setEnabled(false);
        btnWhatsApp.setEnabled(false);
        btnNavigate.setEnabled(false);
    }

    private void renderUi() {
        if (currentAssignment == null) return;
        RiderAssignment a = currentAssignment;

        txtOrderNum.setText(a.orderNumber.isEmpty() ? a.orderId : a.orderNumber);
        txtStatusBadge.setText(a.status.replace("_", " ").toUpperCase(Locale.US));

        boolean isCancelled = FirebaseContract.STATUS_CANCELLED.equals(a.status)
                || (currentOrder != null && FirebaseContract.STATUS_CANCELLED.equals(currentOrder.status));
        if (isCancelled) {
            String reason = (currentOrder != null && !currentOrder.cancelReason.isEmpty())
                    ? " (" + currentOrder.cancelReason + ")"
                    : "";
            revokeAccessBanner(getString(R.string.order_cancelled_banner) + reason);
            return;
        } else {
            txtCancelledBanner.setVisibility(View.GONE);
        }

        String custName = firstNonEmpty(a.customerName, currentOrder != null ? currentOrder.customerName : "");
        String custPhone = firstNonEmpty(a.customerPhone, currentOrder != null ? currentOrder.customerPhone : "");
        String addr = firstNonEmpty(a.deliveryAddress, currentOrder != null ? currentOrder.deliveryAddress : "");
        String instr = firstNonEmpty(a.deliveryInstructions, currentOrder != null ? currentOrder.deliveryInstructions : "");

        txtCustomerName.setText(custName.isEmpty() ? getString(R.string.unavailable) : custName);
        txtCustomerPhone.setText(custPhone.isEmpty() ? getString(R.string.unavailable) : custPhone);
        txtAddress.setText(addr.isEmpty() ? getString(R.string.unavailable) : addr);

        Double lat = a.deliveryLat != null ? a.deliveryLat : (currentOrder != null ? currentOrder.deliveryLat : null);
        Double lng = a.deliveryLng != null ? a.deliveryLng : (currentOrder != null ? currentOrder.deliveryLng : null);
        if (lat != null && lng != null && !(lat == 0.0 && lng == 0.0)) {
            txtCoords.setText(String.format(Locale.US, "GPS Pin: %.5f, %.5f", lat, lng));
        } else {
            txtCoords.setText("GPS coordinates unavailable — address navigation will be used");
        }

        txtInstructions.setText(instr.isEmpty()
                ? "Instructions: None provided"
                : "Instructions: " + instr);

        String payMethod = firstNonEmpty(a.paymentMethod, currentOrder != null ? currentOrder.paymentMethod : "");
        String payStatus = firstNonEmpty(a.paymentStatus, currentOrder != null ? currentOrder.paymentStatus : "");
        txtPaymentInfo.setText(
                "Method: " + (payMethod.isEmpty() ? getString(R.string.unavailable) : payMethod)
                        + " · Status: " + (payStatus.isEmpty() ? getString(R.string.unavailable) : payStatus.toUpperCase(Locale.US))
        );

        boolean collectRequired = currentOrder != null
                ? currentOrder.amountDuePkr() > 0 && a.requiresCashCollection()
                : a.requiresCashCollection();
        double collectAmt = currentOrder != null ? currentOrder.amountDuePkr() : a.totalPkr;
        if (collectRequired && collectAmt > 0) {
            txtCollectAmount.setText("Collect COD Amount: Rs. " + Math.round(collectAmt));
        } else if ("paid".equalsIgnoreCase(payStatus)) {
            txtCollectAmount.setText("Already Paid Online (Collect Rs. 0)");
        } else {
            txtCollectAmount.setText("Order Total: Rs. " + Math.round(a.totalPkr));
        }

        if (currentOrder != null && !currentOrder.items.isEmpty()) {
            StringBuilder sb = new StringBuilder();
            for (OrderLineItem li : currentOrder.items) {
                sb.append("• ").append(li.quantity).append("x ").append(li.name)
                        .append(" — Rs. ").append(Math.round(li.lineTotalPkr));
                if (!li.note.isEmpty()) sb.append(" (").append(li.note).append(")");
                sb.append("\n");
            }
            if (!currentOrder.notes.isEmpty()) {
                sb.append("\nKitchen Note: ").append(currentOrder.notes);
            }
            txtOrderItems.setText(sb.toString().trim());
        } else if (a.itemsSummary != null && !a.itemsSummary.trim().isEmpty()) {
            String[] parts = a.itemsSummary.split("\\s*,\\s*");
            StringBuilder sb = new StringBuilder();
            for (String part : parts) {
                if (!part.trim().isEmpty()) {
                    sb.append("• ").append(part.trim()).append("\n");
                }
            }
            txtOrderItems.setText(sb.toString().trim());
        } else {
            txtOrderItems.setText("Order total Rs. " + Math.round(a.totalPkr) + " (verify items with kitchen counter)");
        }

        txtAssignedTime.setText("Assigned: " + TimeUtils.formatKarachiShort(a.assignedAt));

        btnCall.setEnabled(!custPhone.isEmpty());
        btnWhatsApp.setEnabled(!custPhone.isEmpty());
        btnNavigate.setEnabled((lat != null && lng != null) || !addr.isEmpty());

        boolean showCashHandover = FirebaseContract.STATUS_DELIVERED.equals(a.status)
                && "with_rider".equalsIgnoreCase(a.cashHandoverStatus);

        if (a.isTerminal()) {
            if (showCashHandover && btnSubmitCashCounter != null) {
                containerWorkflowActions.setVisibility(View.VISIBLE);
                btnAccept.setVisibility(View.GONE);
                btnDecline.setVisibility(View.GONE);
                btnPrimaryStep.setVisibility(View.GONE);
                btnReportFailed.setVisibility(View.GONE);
                btnSubmitCashCounter.setVisibility(View.VISIBLE);
            } else {
                containerWorkflowActions.setVisibility(View.GONE);
            }
            return;
        }
        containerWorkflowActions.setVisibility(View.VISIBLE);
        if (btnSubmitCashCounter != null) btnSubmitCashCounter.setVisibility(View.GONE);
        btnReportFailed.setVisibility(View.VISIBLE);

        boolean showAcceptDecline = restaurantInfo.riderCanAcceptDecline
                && FirebaseContract.STATUS_ASSIGNED.equals(a.status);
        btnAccept.setVisibility(showAcceptDecline ? View.VISIBLE : View.GONE);
        btnDecline.setVisibility(showAcceptDecline ? View.VISIBLE : View.GONE);
        btnPrimaryStep.setVisibility(showAcceptDecline ? View.GONE : View.VISIBLE);

        if (!showAcceptDecline) {
            String next = DeliveryTransitionValidator.nextPrimaryStatus(a.status, restaurantInfo.riderCanAcceptDecline);
            if (FirebaseContract.STATUS_ARRIVED_RESTAURANT.equals(next)) {
                btnPrimaryStep.setText(R.string.step_arrived_restaurant);
            } else if (FirebaseContract.STATUS_PICKED_UP.equals(next)) {
                btnPrimaryStep.setText(R.string.step_picked_up);
            } else if (FirebaseContract.STATUS_ARRIVED_CUSTOMER.equals(next)) {
                btnPrimaryStep.setText(R.string.step_arrived_customer);
            } else if (FirebaseContract.STATUS_DELIVERED.equals(next)) {
                btnPrimaryStep.setText(R.string.step_mark_delivered);
            }
        }
    }

    private void launchDialer() {
        try {
            String phone = currentAssignment != null
                    ? PhoneUtils.cleanDialNumber(firstNonEmpty(currentAssignment.customerPhone,
                    currentOrder != null ? currentOrder.customerPhone : ""))
                    : "";
            if (phone.isEmpty()) return;
            startActivity(new Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + phone)));
        } catch (Throwable ignored) {
            Toast.makeText(this, "No phone dialer app available.", Toast.LENGTH_SHORT).show();
        }
    }

    private void launchWhatsApp() {
        String rawPhone = currentAssignment != null
                ? firstNonEmpty(currentAssignment.customerPhone,
                currentOrder != null ? currentOrder.customerPhone : "")
                : "";
        String url = PhoneUtils.buildWhatsAppUrl(rawPhone);
        if (url.isEmpty()) return;
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            startActivity(intent);
        } catch (Throwable e) {
            if (isFinishing() || isDestroyed()) return;
            new AlertDialog.Builder(this)
                    .setTitle("WhatsApp Unavailable")
                    .setMessage("WhatsApp could not be opened on this device. You can dial or copy the customer's number.")
                    .setPositiveButton(R.string.btn_call_customer, (d, w) -> launchDialer())
                    .setNeutralButton(R.string.btn_copy_phone, (d, w) -> copyNumber(rawPhone))
                    .setNegativeButton(R.string.cancel, null)
                    .show();
        }
    }

    private void copyNumber(String phone) {
        try {
            ClipboardManager cm = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
            if (cm != null) {
                cm.setPrimaryClip(ClipData.newPlainText("Customer Phone", phone));
                Toast.makeText(this, "Number copied", Toast.LENGTH_SHORT).show();
            }
        } catch (Throwable ignored) {
        }
    }

    private void launchMapsNavigation() {
        if (currentAssignment == null) return;
        Double lat = currentAssignment.deliveryLat != null ? currentAssignment.deliveryLat
                : (currentOrder != null ? currentOrder.deliveryLat : null);
        Double lng = currentAssignment.deliveryLng != null ? currentAssignment.deliveryLng
                : (currentOrder != null ? currentOrder.deliveryLng : null);
        String addr = firstNonEmpty(currentAssignment.deliveryAddress,
                currentOrder != null ? currentOrder.deliveryAddress : "");

        String uriStr = PhoneUtils.buildMapsNavigationUri(lat, lng, addr);
        if (uriStr.isEmpty()) {
            Toast.makeText(this, "No coordinates or address available.", Toast.LENGTH_SHORT).show();
            return;
        }
        try {
            Intent mapIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(uriStr));
            startActivity(mapIntent);
        } catch (Throwable e) {
            if (lat != null && lng != null) {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW,
                            Uri.parse("https://maps.google.com/?q=" + lat + "," + lng)));
                    return;
                } catch (Throwable ignored) {}
            }
            Toast.makeText(this, "No maps app installed.", Toast.LENGTH_SHORT).show();
        }
    }

    private void handlePrimaryStep() {
        if (currentAssignment == null) return;
        String next = DeliveryTransitionValidator.nextPrimaryStatus(
                currentAssignment.status, restaurantInfo.riderCanAcceptDecline);
        if (next.isEmpty()) return;

        if (FirebaseContract.STATUS_DELIVERED.equals(next)) {
            showDeliveredConfirmationDialog();
        } else {
            confirmAndTransition(next, null, null, null);
        }
    }

    private void confirmAndTransition(
            String targetStatus,
            String reason,
            Double collectedCash,
            String mismatchNote
    ) {
        if (currentAssignment == null || isFinishing() || isDestroyed()) return;
        String label = targetStatus.replace("_", " ").toUpperCase(Locale.US);
        new AlertDialog.Builder(this)
                .setTitle("Confirm: " + label)
                .setMessage("Update order " + currentAssignment.orderNumber + " to " + label + "?")
                .setPositiveButton(R.string.confirm, (d, w) -> performTransition(
                        targetStatus, reason, collectedCash, mismatchNote))
                .setNegativeButton(R.string.cancel, null)
                .show();
    }

    private void showDeliveredConfirmationDialog() {
        if (currentAssignment == null || isFinishing() || isDestroyed()) return;
        boolean needCash = currentAssignment.requiresCashCollection();
        if (!needCash) {
            confirmAndTransition(FirebaseContract.STATUS_DELIVERED, null, null, null);
            return;
        }

        double expected = currentOrder != null ? currentOrder.amountDuePkr() : currentAssignment.totalPkr;
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        layout.setPadding(48, 24, 48, 8);

        final EditText edtCash = new EditText(this);
        edtCash.setInputType(InputType.TYPE_CLASS_NUMBER);
        edtCash.setHint("Cash Collected (Expected Rs. " + Math.round(expected) + ")");
        edtCash.setText(String.valueOf(Math.round(expected)));
        layout.addView(edtCash);

        final EditText edtMismatch = new EditText(this);
        edtMismatch.setHint("Cash mismatch note (optional)");
        layout.addView(edtMismatch);

        new AlertDialog.Builder(this)
                .setTitle("Confirm Delivery & Cash Collection")
                .setView(layout)
                .setPositiveButton(R.string.step_mark_delivered, (d, w) -> {
                    Double collected = null;
                    try {
                        collected = Double.parseDouble(edtCash.getText().toString().trim());
                    } catch (NumberFormatException ignored) {}
                    String note = edtMismatch.getText().toString().trim();
                    performTransition(FirebaseContract.STATUS_DELIVERED, null, collected, note);
                })
                .setNegativeButton(R.string.cancel, null)
                .show();
    }

    private void showDeclineDialog() {
        if (isFinishing() || isDestroyed()) return;
        final String[] reasons = {
                "Vehicle breakdown",
                "Already handling another delivery",
                "Area too far / unreachable",
                "Other"
        };
        new AlertDialog.Builder(this)
                .setTitle("Decline Reason")
                .setItems(reasons, (d, which) -> performTransition(
                        FirebaseContract.STATUS_DECLINED, reasons[which], null, null))
                .setNegativeButton(R.string.cancel, null)
                .show();
    }

    private void showFailedDeliveryDialog() {
        if (isFinishing() || isDestroyed()) return;
        final String[] reasons = {
                "Customer unavailable",
                "Wrong address",
                "Customer refused",
                "Phone unreachable",
                "Location mismatch",
                "Vehicle breakdown",
                "Other"
        };
        new AlertDialog.Builder(this)
                .setTitle("Report Delivery Issue")
                .setItems(reasons, (d, which) -> performTransition(
                        FirebaseContract.STATUS_FAILED, reasons[which], null, null))
                .setNegativeButton(R.string.cancel, null)
                .show();
    }

    private void setWorkflowButtonsEnabled(boolean enabled) {
        btnAccept.setEnabled(enabled);
        btnDecline.setEnabled(enabled);
        btnPrimaryStep.setEnabled(enabled);
        btnReportFailed.setEnabled(enabled);
        if (btnSubmitCashCounter != null) btnSubmitCashCounter.setEnabled(enabled);
    }

    private void confirmCashHandover() {
        if (currentAssignment == null || isFinishing() || isDestroyed()) return;
        double amt = currentAssignment.collectedCashPkr != null
                ? currentAssignment.collectedCashPkr
                : currentAssignment.totalPkr;
        new AlertDialog.Builder(this)
                .setTitle("Confirm Cash Handover")
                .setMessage("Mark Rs. " + Math.round(amt) + " as submitted to the Dera Shanwari counter?")
                .setPositiveButton(R.string.confirm, (d, w) -> {
                    setWorkflowButtonsEnabled(false);
                    repository.markCashSubmittedToCounter(currentAssignment, new RiderRepository.VoidCallback() {
                        @Override
                        public void onSuccess(boolean committedOnline) {
                            if (isFinishing() || isDestroyed()) return;
                            setWorkflowButtonsEnabled(true);
                            Toast.makeText(OrderDetailActivity.this, "Cash handover logged for Admin confirmation.", Toast.LENGTH_LONG).show();
                        }

                        @Override
                        public void onError(String message, boolean conflictCancelledByAdmin) {
                            if (isFinishing() || isDestroyed()) return;
                            setWorkflowButtonsEnabled(true);
                            Toast.makeText(OrderDetailActivity.this, message, Toast.LENGTH_LONG).show();
                        }
                    });
                })
                .setNegativeButton(R.string.cancel, null)
                .show();
    }

    private void performTransition(
            String targetStatus,
            String reason,
            Double collectedCash,
            String mismatchNote
    ) {
        if (currentAssignment == null) return;
        setWorkflowButtonsEnabled(false);
        repository.transitionAssignmentStatus(
                currentAssignment,
                targetStatus,
                reason,
                collectedCash,
                mismatchNote,
                restaurantInfo.riderCanAcceptDecline,
                new RiderRepository.VoidCallback() {
                    @Override
                    public void onSuccess(boolean committedOnline) {
                        if (isFinishing() || isDestroyed()) return;
                        setWorkflowButtonsEnabled(true);
                        String msg = committedOnline
                                ? "Synced with Admin: " + targetStatus.replace("_", " ")
                                : "Saved offline — queued to sync when online (awaiting server confirmation).";
                        Toast.makeText(OrderDetailActivity.this, msg, Toast.LENGTH_LONG).show();
                    }

                    @Override
                    public void onError(String message, boolean conflictCancelledByAdmin) {
                        if (isFinishing() || isDestroyed()) return;
                        setWorkflowButtonsEnabled(true);
                        Toast.makeText(OrderDetailActivity.this, message, Toast.LENGTH_LONG).show();
                    }
                }
        );
    }

    private static String firstNonEmpty(String a, String b) {
        if (a != null && !a.trim().isEmpty()) return a.trim();
        return b != null ? b.trim() : "";
    }

    private static String safe(String s) {
        return s != null ? s : "";
    }
}
