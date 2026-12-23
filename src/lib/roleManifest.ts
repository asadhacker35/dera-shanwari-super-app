export type ManifestRole = 'customer' | 'counter' | 'waiter' | 'rider' | 'admin' | 'kitchen';

export interface RoleManifestMeta {
  href: string;
  appleIcon: string;
  favicon: string;
  title: string;
  themeColor: string;
}

const ROLE_MANIFESTS: Record<ManifestRole, RoleManifestMeta> = {
  customer: {
    href: './manifests/customer.webmanifest',
    appleIcon: './branding/customer/apple-touch-icon.png',
    favicon: './branding/customer/favicon.png',
    title: 'Dera Shanwari — Order Online',
    themeColor: '#C9A24B',
  },
  counter: {
    href: './manifests/counter.webmanifest',
    appleIcon: './branding/counter/apple-touch-icon.png',
    favicon: './branding/counter/favicon.png',
    title: 'Dera Shanwari — Counter',
    themeColor: '#0A0A0B',
  },
  waiter: {
    href: './manifests/waiter.webmanifest',
    appleIcon: './branding/waiter/apple-touch-icon.png',
    favicon: './branding/waiter/favicon.png',
    title: 'Dera Shanwari — Waiter',
    themeColor: '#0A0A0B',
  },
  rider: {
    href: './manifests/rider.webmanifest',
    appleIcon: './branding/rider/apple-touch-icon.png',
    favicon: './branding/rider/favicon.png',
    title: 'Dera Shanwari — Rider',
    themeColor: '#0A0A0B',
  },
  admin: {
    href: './manifests/admin.webmanifest',
    appleIcon: './branding/admin/apple-touch-icon.png',
    favicon: './branding/admin/favicon.png',
    title: 'Dera Shanwari — Admin',
    themeColor: '#0A0A0B',
  },
  kitchen: {
    href: './manifests/counter.webmanifest',
    appleIcon: './branding/counter/apple-touch-icon.png',
    favicon: './branding/counter/favicon.png',
    title: 'Dera Shanwari — Kitchen',
    themeColor: '#0A0A0B',
  },
};

export function resolveRoleManifest(role: ManifestRole): RoleManifestMeta {
  return ROLE_MANIFESTS[role] || ROLE_MANIFESTS.customer;
}

export function lockPortraitOrientation(): void {
  if (typeof window === 'undefined') return;
  try {
    const orient = window.screen?.orientation as
      | (ScreenOrientation & {lock?: (orientation: string) => Promise<void>})
      | undefined;
    if (orient && typeof orient.lock === 'function') {
      void orient.lock('portrait').catch(() => {});
    }
  } catch {
    // Ignore unsupported browsers / non-fullscreen restrictions
  }
}

export function applyRoleManifest(role: ManifestRole, suffix = ''): RoleManifestMeta {
  const meta = resolveRoleManifest(role);
  if (typeof document === 'undefined') return meta;

  document.title = `${meta.title}${suffix}`;

  let manifestLink = document.querySelector('link[rel="manifest"]') as HTMLLinkElement | null;
  if (!manifestLink) {
    manifestLink = document.createElement('link');
    manifestLink.rel = 'manifest';
    document.head.appendChild(manifestLink);
  }
  manifestLink.href = meta.href;

  const appleLink = document.querySelector('link[rel="apple-touch-icon"]') as HTMLLinkElement | null;
  if (appleLink) appleLink.href = meta.appleIcon;

  const favLink = document.querySelector('link[rel="icon"]') as HTMLLinkElement | null;
  if (favLink) favLink.href = meta.favicon;

  const appTitleMeta = document.querySelector('meta[name="apple-mobile-web-app-title"]');
  if (appTitleMeta) appTitleMeta.setAttribute('content', meta.title);

  if (role === 'counter' || role === 'waiter' || role === 'rider' || role === 'kitchen') {
    lockPortraitOrientation();
  }

  return meta;
}
