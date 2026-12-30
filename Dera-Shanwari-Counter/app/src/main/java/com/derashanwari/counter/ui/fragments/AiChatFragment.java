package com.derashanwari.counter.ui.fragments;

import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.EditText;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.fragment.app.Fragment;
import androidx.recyclerview.widget.LinearLayoutManager;
import androidx.recyclerview.widget.RecyclerView;

import com.derashanwari.counter.CounterApp;
import com.derashanwari.counter.R;
import com.derashanwari.counter.data.local.CounterOrderEntity;
import com.derashanwari.counter.data.local.DiningTableEntity;
import com.derashanwari.counter.data.repository.CounterRepository;
import com.derashanwari.counter.network.ApiClient;
import com.derashanwari.counter.ui.adapters.AiChatAdapter;
import com.derashanwari.counter.utils.CounterStateMachine;
import com.derashanwari.counter.utils.TableStateResolver;
import com.google.android.material.button.MaterialButton;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Counter AI Operations Assistant (Parity with Web PortalAiChatBot portal="counter").
 * Calls /api/ai/portal-chat with live Counter operational snapshot and falls back gracefully
 * to an instant local Room operational summary when offline.
 */
public class AiChatFragment extends Fragment {

    private CounterRepository repo;
    private AiChatAdapter adapter;
    private RecyclerView rvMessages;
    private EditText etMessage;
    private MaterialButton btnSend;

    private final List<CounterOrderEntity> latestOrders = new ArrayList<>();
    private final List<DiningTableEntity> latestTables = new ArrayList<>();
    private int pendingSyncCount = 0;

    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    @Nullable
    @Override
    public View onCreateView(@NonNull LayoutInflater inflater, @Nullable ViewGroup container, @Nullable Bundle savedInstanceState) {
        return inflater.inflate(R.layout.fragment_ai_chat, container, false);
    }

    @Override
    public void onViewCreated(@NonNull View view, @Nullable Bundle savedInstanceState) {
        super.onViewCreated(view, savedInstanceState);
        repo = CounterApp.getInstance().getRepository();

        rvMessages = view.findViewById(R.id.rvAiMessages);
        etMessage = view.findViewById(R.id.etAiMessage);
        btnSend = view.findViewById(R.id.btnAiSend);

        rvMessages.setLayoutManager(new LinearLayoutManager(requireContext()));
        adapter = new AiChatAdapter();
        rvMessages.setAdapter(adapter);

        adapter.addMessage(new AiChatAdapter.ChatMessage(
                "assistant",
                "Assalam-o-Alaikum! I am your Dera Shanwari Counter AI Assistant. Ask me about live orders, occupied tables, COD collections, or offline sync status."
        ));

        repo.observeOrders().observe(getViewLifecycleOwner(), list -> {
            latestOrders.clear();
            if (list != null) latestOrders.addAll(list);
        });
        repo.observeTables().observe(getViewLifecycleOwner(), list -> {
            latestTables.clear();
            if (list != null) latestTables.addAll(list);
        });
        repo.observePendingOpsCount().observe(getViewLifecycleOwner(), count ->
                pendingSyncCount = count != null ? count : 0);

        view.findViewById(R.id.btnAiPromptActiveOrders).setOnClickListener(v ->
                sendPrompt("Give me a quick summary of all active orders right now."));
        view.findViewById(R.id.btnAiPromptTables).setOnClickListener(v ->
                sendPrompt("Which dining tables are currently occupied and which are free?"));
        view.findViewById(R.id.btnAiPromptSync).setOnClickListener(v ->
                sendPrompt("Check pending offline sync operations and printer status."));
        view.findViewById(R.id.btnAiPromptUrgent).setOnClickListener(v ->
                sendPrompt("Which kitchen orders need urgent attention right now?"));

        btnSend.setOnClickListener(v -> {
            String text = etMessage.getText().toString().trim();
            if (text.isEmpty()) {
                Toast.makeText(requireContext(), "Type a question first.", Toast.LENGTH_SHORT).show();
                return;
            }
            etMessage.setText("");
            sendPrompt(text);
        });
    }

    private void sendPrompt(String promptText) {
        adapter.addMessage(new AiChatAdapter.ChatMessage("user", promptText));
        rvMessages.scrollToPosition(Math.max(0, adapter.getItemCount() - 1));
        btnSend.setEnabled(false);

        final JSONObject contextSnap = buildOperationalSnapshot();
        final JSONArray historyArr = buildRecentHistory();
        final boolean isOnline = repo.getNetworkMonitor().isOnline();

        executor.execute(() -> {
            String reply;
            if (!isOnline) {
                reply = buildOfflineOperationalSummary("Offline mode active — here is your live local device summary:");
            } else {
                ApiClient.ApiResult res = repo.getApiClient().sendPortalAiChat(
                        "counter", promptText, "en", historyArr, contextSnap
                );
                if (res.ok && res.jsonObject != null && !res.jsonObject.optString("reply", "").trim().isEmpty()) {
                    reply = res.jsonObject.optString("reply").trim();
                } else {
                    reply = buildOfflineOperationalSummary("Cloud AI temporarily unavailable — live Counter local summary:");
                }
            }

            final String finalReply = reply;
            mainHandler.post(() -> {
                if (getContext() == null) return;
                btnSend.setEnabled(true);
                adapter.addMessage(new AiChatAdapter.ChatMessage("assistant", finalReply));
                rvMessages.scrollToPosition(Math.max(0, adapter.getItemCount() - 1));
            });
        });
    }

    private JSONObject buildOperationalSnapshot() {
        JSONObject ctx = new JSONObject();
        int newCount = 0, prepCount = 0, readyCount = 0, onWayCount = 0, codCount = 0;
        for (CounterOrderEntity o : latestOrders) {
            String st = CounterStateMachine.resolvePipelineStage(o.status, o.paymentMethod, o.paymentStatus);
            if (CounterStateMachine.STAGE_NEW.equals(st)) newCount++;
            else if (CounterStateMachine.STAGE_PREPARING.equals(st)) prepCount++;
            else if (CounterStateMachine.STAGE_READY.equals(st)) readyCount++;
            else if (CounterStateMachine.STAGE_ON_WAY.equals(st)) onWayCount++;
            else if (CounterStateMachine.STAGE_COD_UNPAID.equals(st)) codCount++;
        }
        int occupiedTables = 0;
        for (DiningTableEntity t : latestTables) {
            if (TableStateResolver.TABLE_OCCUPIED.equalsIgnoreCase(t.status) || t.activeOrderId != null) {
                occupiedTables++;
            }
        }
        try {
            ctx.put("newOrders", newCount);
            ctx.put("preparingOrders", prepCount);
            ctx.put("readyOrders", readyCount);
            ctx.put("onWayOrders", onWayCount);
            ctx.put("codUnpaidOrders", codCount);
            ctx.put("occupiedTables", occupiedTables);
            ctx.put("freeTables", Math.max(0, latestTables.size() - occupiedTables));
            ctx.put("totalTables", latestTables.size());
            ctx.put("pendingSyncOps", pendingSyncCount);
        } catch (Exception ignored) {}
        return ctx;
    }

    private JSONArray buildRecentHistory() {
        JSONArray arr = new JSONArray();
        List<AiChatAdapter.ChatMessage> list = adapter.getMessages();
        int start = Math.max(0, list.size() - 6);
        for (int i = start; i < list.size(); i++) {
            AiChatAdapter.ChatMessage m = list.get(i);
            try {
                JSONObject jo = new JSONObject();
                jo.put("role", m.role);
                jo.put("text", m.text);
                arr.put(jo);
            } catch (Exception ignored) {}
        }
        return arr;
    }

    private String buildOfflineOperationalSummary(String heading) {
        int newCount = 0, prepCount = 0, readyCount = 0, onWayCount = 0, codCount = 0;
        for (CounterOrderEntity o : latestOrders) {
            String st = CounterStateMachine.resolvePipelineStage(o.status, o.paymentMethod, o.paymentStatus);
            if (CounterStateMachine.STAGE_NEW.equals(st)) newCount++;
            else if (CounterStateMachine.STAGE_PREPARING.equals(st)) prepCount++;
            else if (CounterStateMachine.STAGE_READY.equals(st)) readyCount++;
            else if (CounterStateMachine.STAGE_ON_WAY.equals(st)) onWayCount++;
            else if (CounterStateMachine.STAGE_COD_UNPAID.equals(st)) codCount++;
        }
        int occupiedTables = 0;
        for (DiningTableEntity t : latestTables) {
            if (TableStateResolver.TABLE_OCCUPIED.equalsIgnoreCase(t.status) || t.activeOrderId != null) {
                occupiedTables++;
            }
        }
        int freeTables = Math.max(0, latestTables.size() - occupiedTables);
        return heading
                + "\n• New Orders: " + newCount
                + "\n• Preparing: " + prepCount + " | Ready: " + readyCount
                + "\n• Out for Delivery: " + onWayCount + " | COD Pending: " + codCount
                + "\n• Tables: " + occupiedTables + " occupied, " + freeTables + " free (total " + latestTables.size() + ")"
                + "\n• Pending Offline Sync Ops: " + pendingSyncCount;
    }
}
