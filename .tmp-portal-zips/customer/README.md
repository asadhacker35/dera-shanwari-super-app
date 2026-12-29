# Dera Shanwari — Customer Ordering Website

Standalone GitHub-ready repository for the **Customer Ordering Website** (`VITE_APP_MODE=customer`).

## Shared Hybrid Firebase + Supabase Backend
This standalone repository connects to the **exact same Firebase project** (Auth, Google Sign-In, Menu, Categories, Offers) and the **exact same Supabase project** (Orders, Tables, Riders, Print Jobs, Activity Logs) as the other Dera Shanwari apps — with **zero secrets bundled** in this archive.

## Quick Setup
1. Extract this ZIP and push to its own GitHub repository.
2. Copy `.env.example` to `.env` locally (or add the environment variables in Vercel / Render / Railway / Cloud Run).
3. Install and run:
   ```bash
   npm install
   npm run build
   npm start
   ```

## Security Notes
- No `.env`, service account JSON, or `SUPABASE_SECRET_KEY` is included in this ZIP.
- Unrelated portals are excluded from this repository to prevent accidental code or admin exposure.
