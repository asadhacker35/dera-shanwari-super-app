# PWA Installation & Per-App Branding

Every application in the Dera Shanwari ecosystem has an isolated PWA manifest ID, dedicated icon set, and offline Service Worker:

| App | Manifest `id` | Theme Color | Local Branding Assets |
| --- | --- | --- | --- |
| **Customer Web** | `./?app=customer` | `#DC2626` | `public/branding/customer/customer-logo-original.png` + 192/512/maskable PNGs |
| **Counter POS** | `./?app=counter` | `#DC2626` | `public/branding/counter/counter-logo.svg` + 192/512/maskable PNGs |
| **Waiter Terminal** | `./?app=waiter` | `#DC2626` | `public/branding/waiter/waiter-logo.svg` + 192/512/maskable PNGs |
| **Admin Portal** | `./?app=admin` | `#DC2626` | `public/branding/admin/admin-logo.svg` + 192/512/maskable PNGs |
| **Rider App** | `./?app=rider` | `#064E3B` | `public/branding/rider/rider-icon-192.png`, `rider-icon-512.png`, `rider-maskable-512.png` |

---

## Installing as an App

### Android (Chrome)
1. Open the hosted app URL (`Customer`, `Counter`, `Waiter`, `Admin`, or `Rider`).
2. Tap the browser menu (`⋮`) -> **Install app** / **Add to Home screen**.
3. The device installs the dedicated app icon and name (e.g., `Dera Counter`, `Dera Waiter`, `Dera Rider`, `Dera Shanwari`).

### iPhone / iPad (Safari)
1. Open the app URL in Safari.
2. Tap the **Share** icon -> **Add to Home Screen**.
3. Uses the per-app `apple-touch-icon.png` and standalone launch configuration.

### Desktop (Chrome / Edge)
Click the **Install** icon in the address bar to launch in a standalone window.
