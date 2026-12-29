package com.shanwari.admin.repositories;

import android.content.Context;

import com.shanwari.admin.models.Order;
import com.shanwari.admin.models.OrderItem;
import com.shanwari.admin.services.ApiClient;
import com.shanwari.admin.services.OrderStateMachine;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * Authoritative Supabase-backed Order Repository via existing Express API routes.
 * Never writes orders to Firestore.
 */
public class OrderRepository {
    public interface OrdersCallback {
        void onSuccess(List<Order> orders);
        void onError(String message);
    }

    public interface SingleOrderCallback {
        void onSuccess(Order order);
        void onError(String message);
    }

    public interface ActionCallback {
        void onSuccess(String message);
        void onError(String message);
    }

    public void fetchOrders(Context context, int limit, OrdersCallback cb) {
        String path = "/api/sql/orders?limit=" + Math.max(10, Math.min(200, limit));
        ApiClient.request(context, "GET", path, null, true, new ApiClient.Callback() {
            @Override
            public void onSuccess(int code, String body) {
                try {
                    String trimmed = body == null ? "" : body.trim();
                    if (trimmed.isEmpty()) {
                        cb.onSuccess(new ArrayList<>());
                        return;
                    }
                    String lower = trimmed.toLowerCase();
                    if (lower.startsWith("<!doctype") || lower.startsWith("<html")) {
                        cb.onError("Server returned a web page instead of orders JSON. Check API URL in Settings.");
                        return;
                    }
                    JSONArray arr;
                    if (trimmed.startsWith("[")) {
                        arr = new JSONArray(trimmed);
                    } else {
                        JSONObject root = new JSONObject(trimmed);
                        if (root.has("ok") && !root.optBoolean("ok", true)) {
                            cb.onError(root.optString("error", "Failed to load orders."));
                            return;
                        }
                        arr = root.optJSONArray("orders");
                        if (arr == null) arr = root.optJSONArray("data");
                        if (arr == null) arr = root.optJSONArray("rows");
                    }
                    List<Order> list = new ArrayList<>();
                    if (arr != null) {
                        for (int i = 0; i < arr.length(); i++) {
                            JSONObject o = arr.optJSONObject(i);
                            if (o == null) continue;
                            try {
                                list.add(parseOrder(o));
                            } catch (Throwable ignoredRow) {
                                // Skip malformed single record without breaking entire list
                            }
                        }
                    }
                    cb.onSuccess(list);
                } catch (Throwable t) {
                    cb.onError("Unable to read orders from server. Please check API URL in Settings.");
                }
            }

            @Override
            public void onError(int code, String errorMessage) {
                cb.onError(errorMessage);
            }
        });
    }

    public void fetchOrderById(Context context, String orderId, SingleOrderCallback cb) {
        ApiClient.request(context, "GET", "/api/sql/orders/" + orderId, null, true, new ApiClient.Callback() {
            @Override
            public void onSuccess(int code, String body) {
                try {
                    JSONObject root = new JSONObject(body);
                    JSONObject o = root.optJSONObject("order");
                    if (o == null) o = root;
                    cb.onSuccess(parseOrder(o));
                } catch (Throwable t) {
                    cb.onError("Failed to load order details.");
                }
            }

            @Override
            public void onError(int code, String errorMessage) {
                cb.onError(errorMessage);
            }
        });
    }

    public void transitionOrder(Context context, String orderId, String targetStatus, ActionCallback cb) {
        try {
            String canonical = OrderStateMachine.normalizeStatus(targetStatus);
            JSONObject body = new JSONObject();
            body.put("status", canonical);
            ApiClient.request(context, "POST", "/api/supabase/orders/" + orderId + "/transition", body, true, new ApiClient.Callback() {
                @Override
                public void onSuccess(int code, String resp) {
                    cb.onSuccess("Order updated to " + canonical);
                }

                @Override
                public void onError(int code, String errorMessage) {
                    // Fallback to /api/sql/orders/:id PATCH only for non-permission errors (e.g. legacy route compatibility)
                    if (code == 401 || code == 403) {
                        cb.onError(errorMessage);
                        return;
                    }
                    try {
                        JSONObject patch = new JSONObject();
                        patch.put("status", canonical);
                        ApiClient.request(context, "PATCH", "/api/sql/orders/" + orderId, patch, true, new ApiClient.Callback() {
                            @Override
                            public void onSuccess(int c2, String r2) {
                                cb.onSuccess("Order updated to " + canonical);
                            }
                            @Override
                            public void onError(int c2, String m2) {
                                cb.onError(m2);
                            }
                        });
                    } catch (Throwable t) {
                        cb.onError(errorMessage);
                    }
                }
            });
        } catch (Throwable t) {
            cb.onError("Unable to build transition request.");
        }
    }

    public void assignRider(Context context, String orderId, String riderUid, String riderName, String riderPhone, ActionCallback cb) {
        try {
            JSONObject body = new JSONObject();
            body.put("riderUid", riderUid);
            body.put("riderName", riderName);
            body.put("riderPhone", riderPhone);
            ApiClient.request(context, "POST", "/api/supabase/orders/" + orderId + "/assign-rider", body, true, new ApiClient.Callback() {
                @Override
                public void onSuccess(int code, String resp) {
                    cb.onSuccess("Rider assigned: " + riderName);
                }
                @Override
                public void onError(int code, String errorMessage) {
                    cb.onError(errorMessage);
                }
            });
        } catch (Throwable t) {
            cb.onError("Unable to assign rider.");
        }
    }

    public static Order parseOrder(JSONObject o) {
        Order order = new Order();
        order.id = o.optString("id", o.optString("external_id", ""));
        order.supabaseId = o.optString("supabaseId", "");
        order.orderNumber = o.optString("orderNumber", o.optString("order_number", order.id));
        order.channel = o.optString("channel", o.optString("order_source", "customer_web"));
        order.orderType = o.optString("orderType", o.optString("order_type", "delivery"));
        order.status = OrderStateMachine.normalizeStatus(o.optString("status", "pending"));
        order.customerName = o.optString("customerName", o.optString("customer_name", "Walk-in Guest"));
        order.customerPhone = o.optString("customerPhone", o.optString("customer_phone", ""));
        order.deliveryAddress = o.optString("deliveryAddress", o.optString("delivery_address", ""));
        order.tableId = o.optString("tableId", o.optString("table_code", ""));
        order.tableLabel = o.optString("tableLabel", order.tableId);
        order.riderId = o.optString("riderId", o.optString("assigned_rider_uid", ""));
        order.riderName = o.optString("riderName", o.optString("assigned_rider_name", ""));
        order.riderPhone = o.optString("riderPhone", o.optString("assigned_rider_phone", ""));
        order.subtotalPkr = o.optDouble("subtotalPkr", o.optDouble("subtotal_pkr", 0));
        order.discountPkr = o.optDouble("discountPkr", o.optDouble("discount_pkr", 0));
        order.taxPkr = o.optDouble("taxPkr", o.optDouble("tax_pkr", 0));
        order.deliveryFeePkr = o.optDouble("deliveryFeePkr", o.optDouble("delivery_fee_pkr", 0));
        order.totalPkr = o.optDouble("totalPkr", o.optDouble("total_pkr", 0));
        order.paidPkr = o.optDouble("paidPkr", o.optDouble("paid_pkr", 0));
        order.paymentMethod = o.optString("paymentMethod", o.optString("payment_method", "Cash"));
        order.paymentStatus = o.optString("paymentStatus", o.optString("payment_status", "unpaid"));
        order.notes = o.optString("notes", "");
        order.createdAt = o.optString("createdAt", o.optString("created_at", ""));
        order.updatedAt = o.optString("updatedAt", o.optString("updated_at", ""));

        JSONArray itemsArr = o.optJSONArray("items");
        if (itemsArr != null) {
            for (int i = 0; i < itemsArr.length(); i++) {
                JSONObject it = itemsArr.optJSONObject(i);
                if (it == null) continue;
                OrderItem line = new OrderItem();
                line.itemId = it.optString("itemId", it.optString("id", ""));
                line.name = it.optString("name", "Dish");
                line.variantLabel = it.optString("variantLabel", it.optString("variant", ""));
                line.unitPricePkr = it.optDouble("unitPricePkr", it.optDouble("pricePkr", 0));
                line.quantity = Math.max(1, it.optInt("quantity", 1));
                line.lineTotalPkr = it.optDouble("lineTotalPkr", line.unitPricePkr * line.quantity);
                order.items.add(line);
            }
        }
        return order;
    }
}
