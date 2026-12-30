package com.derashanwari.counter.ui.adapters;

import android.view.Gravity;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import androidx.recyclerview.widget.RecyclerView;

import com.derashanwari.counter.R;

import java.util.ArrayList;
import java.util.List;

public class AiChatAdapter extends RecyclerView.Adapter<AiChatAdapter.VH> {

    public static final class ChatMessage {
        public final String role; // "user" or "assistant"
        public final String text;

        public ChatMessage(String role, String text) {
            this.role = role;
            this.text = text;
        }
    }

    private final List<ChatMessage> messages = new ArrayList<>();

    public void addMessage(ChatMessage msg) {
        messages.add(msg);
        notifyItemInserted(messages.size() - 1);
    }

    public List<ChatMessage> getMessages() {
        return messages;
    }

    @NonNull
    @Override
    public VH onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
        View v = LayoutInflater.from(parent.getContext()).inflate(R.layout.item_ai_message, parent, false);
        return new VH(v);
    }

    @Override
    public void onBindViewHolder(@NonNull VH h, int position) {
        ChatMessage m = messages.get(position);
        boolean isUser = "user".equals(m.role);
        h.container.setGravity(isUser ? Gravity.END : Gravity.START);
        h.tvSender.setText(isUser ? "Counter Staff" : "Counter AI");
        h.tvSender.setTextColor(ContextCompat.getColor(
                h.itemView.getContext(),
                isUser ? R.color.brand_accent : R.color.status_info
        ));
        h.tvBody.setText(m.text != null ? m.text : "");
    }

    @Override
    public int getItemCount() {
        return messages.size();
    }

    static class VH extends RecyclerView.ViewHolder {
        final LinearLayout container;
        final LinearLayout bubble;
        final TextView tvSender;
        final TextView tvBody;

        VH(@NonNull View itemView) {
            super(itemView);
            container = itemView.findViewById(R.id.llAiMsgContainer);
            bubble = itemView.findViewById(R.id.llAiBubble);
            tvSender = itemView.findViewById(R.id.tvAiSender);
            tvBody = itemView.findViewById(R.id.tvAiBody);
        }
    }
}
