# Firebase Setup Guide

## Existing Production Identifiers (Preserved)

| Setting | Value |
| --- | --- |
| Firebase Project ID | `gen-lang-client-0720723059` |
| Named Firestore Database ID | `ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693` |
| Auth Domain | `gen-lang-client-0720723059.firebaseapp.com` |
| Storage Bucket | `gen-lang-client-0720723059.firebasestorage.app` |
| Current Live Hosting Site | `gen-lang-client-0720723059-d0609` |
| Custom Domain | `derashanwariss.cc.cd` |
| Master Super Admin Email | `derashanwariresturantfastfood@gmail.com` |

> Note: Keep the exact spelling `derashanwariresturantfastfood@gmail.com` (`resturant`, without an extra `a`). That is the sole permanent Master Super Admin identity across both the rules and all five apps.

## Required Firebase Console Checklist

1. **Enable Anonymous Authentication (Required for Guest Checkout)**
   - Open Firebase Console → Authentication → Sign-in method → **Anonymous** → Enable → Save.
   - Without Anonymous Auth enabled, guest online orders and QR dine-in orders cannot obtain a `customerUid` required by `firestore.rules`.

2. **Enable Google Sign-In**
   - Verify **Google** provider is enabled for Admin, Counter, Waiter, Rider, and signed-in Customer accounts.

3. **Authorized Domains**
   - In Authentication → Settings → Authorized domains, ensure all active deployment domains are listed:
     - `derashanwariss.cc.cd`
     - `gen-lang-client-0720723059-d0609.web.app`
     - `gen-lang-client-0720723059.firebaseapp.com`
     - Any new per-app Hosting site domains you create later.

4. **Staff Access Provisioning**
   - Sign in to the Admin Portal using `derashanwariresturantfastfood@gmail.com`.
   - Use **Staff & Permissions** to authorize staff Gmail accounts into `authorizedEmails` with roles (`counter`, `waiter`, `rider`, `manager`, `cashier`, `accountant`).

5. **Backend Environment Variables (Root Express Server Only)**
   - `CORS_ORIGINS="https://derashanwariss.cc.cd,https://gen-lang-client-0720723059-d0609.web.app,https://gen-lang-client-0720723059.firebaseapp.com"`
   - `VITE_APP_MODE="dual"`
   - Keep `GEMINI_API_KEY` and `FIREBASE_SERVICE_ACCOUNT_JSON` strictly in server-side environment secrets (never inside frontend HTML/CSS/JS).
