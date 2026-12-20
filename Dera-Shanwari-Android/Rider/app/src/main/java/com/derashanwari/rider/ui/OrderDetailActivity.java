package com.derashanwari.rider.ui;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.widget.Toast;

import androidx.appcompat.app.AppCompatActivity;

import com.derashanwari.rider.databinding.ActivityOrderDetailBinding;
import com.derashanwari.rider.repository.RiderRepository;

import java.util.Locale;

public class OrderDetailActivity extends AppCompatActivity {

    private ActivityOrderDetailBinding binding;
    private RiderRepository repository;

    private String orderId;
    private String customerPhone;
    private String deliveryAddress;
    private double totalPkr;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        binding = ActivityOrderDetailBinding.inflate(getLayoutInflater());
        setContentView(binding.getRoot());

        repository = new RiderRepository();

        orderId = getIntent().getStringExtra("orderId");
        String orderNumber = getIntent().getStringExtra("orderNumber");
        String customerName = getIntent().getStringExtra("customerName");
        customerPhone = getIntent().getStringExtra("customerPhone");
        deliveryAddress = getIntent().getStringExtra("deliveryAddress");
        String itemsSummary = getIntent().getStringExtra("itemsSummary");
        totalPkr = getIntent().getDoubleExtra("totalPkr", 0);
        String status = getIntent().getStringExtra("status");
        String codStatus = getIntent().getStringExtra("codStatus");

        binding.tvDetailTitle.setText("Order #" + (orderNumber != null ? orderNumber : orderId));
        binding.tvDetailCustomer.setText(customerName != null ? customerName : "Customer");
        binding.tvDetailPhone.setText(customerPhone != null && !customerPhone.isEmpty() ? customerPhone : "No phone");
        binding.tvDetailAddress.setText(deliveryAddress != null ? deliveryAddress : "No address");
        binding.tvDetailItems.setText(itemsSummary != null ? itemsSummary : "");
        binding.tvDetailCod.setText(String.format(Locale.US, "COD Amount: Rs. %,.0f", totalPkr));
        binding.tvDetailStatus.setText("Status: " + (status != null ? status.toUpperCase(Locale.US) : "ASSIGNED")
                + " · COD: " + (codStatus != null ? codStatus : "pending"));

        binding.btnDetailBack.setOnClickListener(v -> finish());

        binding.btnCallCustomer.setOnClickListener(v -> {
            if (customerPhone == null || customerPhone.trim().isEmpty()) {
                Toast.makeText(this, "Customer phone not provided", Toast.LENGTH_SHORT).show();
                return;
            }
            startActivity(new Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + customerPhone.trim())));
        });

        binding.btnNavigateMaps.setOnClickListener(v -> {
            String query = deliveryAddress != null ? deliveryAddress : "Dera Shanwari Restaurant";
            Uri uri = Uri.parse("google.navigation:q=" + Uri.encode(query));
            Intent mapIntent = new Intent(Intent.ACTION_VIEW, uri);
            mapIntent.setPackage("com.google.android.apps.maps");
            try {
                startActivity(mapIntent);
            } catch (Exception e) {
                startActivity(new Intent(Intent.ACTION_VIEW,
                        Uri.parse("https://maps.google.com/?q=" + Uri.encode(query))));
            }
        });

        binding.btnActionPickup.setOnClickListener(v -> {
            if (orderId == null) return;
            repository.markPickedUp(orderId)
                    .addOnSuccessListener(u -> {
                        binding.tvDetailStatus.setText("Status: OUT FOR DELIVERY");
                        Toast.makeText(this, "Pickup confirmed — out for delivery", Toast.LENGTH_SHORT).show();
                    });
        });

        binding.btnActionDelivered.setOnClickListener(v -> {
            if (orderId == null) return;
            repository.markDelivered(orderId)
                    .addOnSuccessListener(u -> {
                        binding.tvDetailStatus.setText("Status: DELIVERED");
                        Toast.makeText(this, "Order marked delivered", Toast.LENGTH_SHORT).show();
                    });
        });

        binding.btnActionCollectCod.setOnClickListener(v -> {
            if (orderId == null) return;
            repository.confirmCodCollected(orderId, totalPkr)
                    .addOnSuccessListener(u -> {
                        binding.tvDetailStatus.setText("COD Status: COLLECTED BY RIDER");
                        Toast.makeText(this, "COD Cash collected recorded", Toast.LENGTH_SHORT).show();
                    });
        });

        binding.btnActionHandover.setOnClickListener(v -> {
            if (orderId == null) return;
            repository.submitCodHandover(orderId, totalPkr)
                    .addOnSuccessListener(u -> {
                        binding.tvDetailStatus.setText("COD Status: SUBMITTED TO COUNTER");
                        Toast.makeText(this, "Cash handover submitted to Counter", Toast.LENGTH_SHORT).show();
                    });
        });
    }
}
