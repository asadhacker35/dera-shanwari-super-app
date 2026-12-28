package com.shanwari.rider.utils;

import java.util.List;
import java.util.Locale;

/**
 * Pure-Java mirror of `resolveRiderApprovalState` from `src/lib/riderAccountState.ts`.
 * Never trusts stale client flags without server/Firestore authorization records.
 */
public final class RiderApprovalResolver {
    public static final String OWNER_EMAIL = "derashanwariresturantfastfood@gmail.com";

    public static class Result {
        public final boolean isGmailPreAuthorizedRider;
        public final boolean isEffectiveApproved;
        public final boolean isSuspended;
        public final boolean isPending;

        public Result(boolean isGmailPreAuthorizedRider, boolean isEffectiveApproved, boolean isSuspended, boolean isPending) {
            this.isGmailPreAuthorizedRider = isGmailPreAuthorizedRider;
            this.isEffectiveApproved = isEffectiveApproved;
            this.isSuspended = isSuspended;
            this.isPending = isPending;
        }
    }

    private RiderApprovalResolver() {}

    public static boolean isOwnerEmail(String email) {
        return email != null && email.trim().toLowerCase(Locale.US).equals(OWNER_EMAIL);
    }

    public static Result resolve(
            boolean hasUser,
            String email,
            String riderDocStatus,
            boolean authDocActive,
            String authDocStatus,
            String authDocRole,
            List<String> authDocRoles
    ) {
        boolean owner = hasUser && isOwnerEmail(email);
        boolean authStatusOk = authDocStatus == null || authDocStatus.trim().isEmpty()
                || "active".equalsIgnoreCase(authDocStatus.trim());
        boolean hasRiderRole = false;
        if (authDocRole != null) {
            String r = authDocRole.trim().toLowerCase(Locale.US);
            if ("rider".equals(r) || "owner".equals(r) || "admin".equals(r)) {
                hasRiderRole = true;
            }
        }
        if (!hasRiderRole && authDocRoles != null) {
            for (String role : authDocRoles) {
                if (role == null) continue;
                String r = role.trim().toLowerCase(Locale.US);
                if ("rider".equals(r) || "owner".equals(r) || "admin".equals(r)) {
                    hasRiderRole = true;
                    break;
                }
            }
        }

        boolean gmailPreAuthorized = hasUser && authDocActive && authStatusOk && hasRiderRole;
        boolean docApproved = "approved".equalsIgnoreCase(riderDocStatus == null ? "" : riderDocStatus.trim());
        boolean effectiveApproved = docApproved || owner || gmailPreAuthorized;
        boolean suspended = !effectiveApproved && "suspended".equalsIgnoreCase(riderDocStatus == null ? "" : riderDocStatus.trim());
        boolean pending = !effectiveApproved && !suspended;

        return new Result(gmailPreAuthorized, effectiveApproved, suspended, pending);
    }
}
