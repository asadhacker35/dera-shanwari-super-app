import React, {useEffect, useState} from 'react';
import {
  BarChart3,
  BellRing,
  Bike,
  Box,
  Briefcase,
  Building2,
  CalendarCheck,
  ChefHat,
  ClipboardList,
  Code2,
  Cpu,
  Gamepad2,
  Globe,
  Home,
  Languages,
  LayoutDashboard,
  Mail,
  MessageCircle,
  PackageCheck,
  Palette,
  Printer,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Smartphone,
  Store,
  User,
  UtensilsCrossed,
} from 'lucide-react';
import {t} from '../lib/format';
import type {LanguageMode} from '../types';

const DEVELOPER_NAME = 'Fan Studio 17';
const DEVELOPER_NAME_UR = 'فین اسٹوڈیو 17';
const DEVELOPER_EMAIL = 'asadhacker770@gmail.com';
const DEVELOPER_WHATSAPP_DISPLAY = '+92 343 575 7677';
const DEVELOPER_WHATSAPP_DIGITS = '923435757677';
const WHATSAPP_PREFILL_MESSAGE =
  'Hello Fan Studio 17, I visited your Dera Shanwari website and I am interested in getting a custom website, business or shop management system, 3D website, or game developed.';
const EMAIL_SUBJECT = 'Website, Management System, 3D & Game Development Inquiry — Fan Studio 17';

interface DeveloperServiceItem {
  id: string;
  en: string;
  ur: string;
  Icon: React.ComponentType<{className?: string}>;
}

interface DeveloperServiceGroup {
  id: string;
  titleEn: string;
  titleUr: string;
  items: ReadonlyArray<DeveloperServiceItem>;
}

const DEVELOPER_SERVICE_GROUPS: ReadonlyArray<DeveloperServiceGroup> = [
  {
    id: 'general-digital',
    titleEn: 'Websites, Local Shops, 3D & Games',
    titleUr: 'ویب سائٹس، لوکل دکانیں، تھری ڈی اور گیمز',
    items: [
      {
        id: 'local-shop',
        en: 'Local Shop & Retail Store Websites',
        ur: 'لوکل دکان اور ریٹیل اسٹور ویب سائٹس',
        Icon: Store,
      },
      {
        id: 'ecommerce',
        en: 'E-Commerce & Online Shopping Stores',
        ur: 'ای کامرس اور آن لائن شاپنگ اسٹورز',
        Icon: ShoppingCart,
      },
      {
        id: '3d-websites',
        en: 'Interactive 3D Websites & Product Showcases',
        ur: 'انٹرایکٹو تھری ڈی (3D) ویب سائٹس اور پروڈکٹ شوکیس',
        Icon: Box,
      },
      {
        id: 'games',
        en: 'Custom 2D / 3D Web & Mobile Games',
        ur: 'کسٹم ٹو ڈی / تھری ڈی ویب اور موبائل گیمز',
        Icon: Gamepad2,
      },
      {
        id: 'shop-pos',
        en: 'Shop POS, Billing, Khata & Inventory Systems',
        ur: 'دکانوں کے لیے POS، بلنگ، کھاتہ اور اسٹاک سسٹم',
        Icon: PackageCheck,
      },
      {
        id: 'business-sites',
        en: 'Business, Company & Portfolio Websites',
        ur: 'بزنس، کمپنی اور پورٹ فولیو ویب سائٹس',
        Icon: Briefcase,
      },
      {
        id: 'booking-sites',
        en: 'Clinic, School, Salon & Appointment Booking Sites',
        ur: 'کلینک، اسکول، سیلون اور اپائنٹمنٹ بکنگ ویب سائٹس',
        Icon: CalendarCheck,
      },
      {
        id: 'real-estate',
        en: 'Real Estate, Property & Service Portals',
        ur: 'ریئل اسٹیٹ، پراپرٹی اور سروس پورٹلز',
        Icon: Home,
      },
      {
        id: 'custom-apps',
        en: 'Custom Web Apps, Dashboards & Automation',
        ur: 'کسٹم ویب ایپس، ڈیش بورڈز اور بزنس آٹومیشن',
        Icon: Cpu,
      },
      {
        id: 'branding-pwa',
        en: 'Custom Branding & Mobile-Friendly PWA Apps',
        ur: 'کسٹم برانڈنگ اور موبائل فرینڈلی PWA ایپس',
        Icon: Smartphone,
      },
    ],
  },
  {
    id: 'restaurant-systems',
    titleEn: 'Restaurant & POS Management Systems',
    titleUr: 'ریسٹورنٹ اور POS مینجمنٹ سسٹمز',
    items: [
      {
        id: 'website',
        en: 'Professional Restaurant Website',
        ur: 'پروفیشنل ریسٹورنٹ ویب سائٹ',
        Icon: Globe,
      },
      {
        id: 'ordering',
        en: 'Online Food Ordering System',
        ur: 'آن لائن فوڈ آرڈرنگ سسٹم',
        Icon: ShoppingBag,
      },
      {
        id: 'admin',
        en: 'Admin Management Dashboard',
        ur: 'ایڈمن مینجمنٹ ڈیش بورڈ',
        Icon: LayoutDashboard,
      },
      {
        id: 'pos',
        en: 'Restaurant POS / Counter Management',
        ur: 'ریسٹورنٹ POS / کاؤنٹر مینجمنٹ',
        Icon: Store,
      },
      {
        id: 'waiter',
        en: 'Waiter Management Portal',
        ur: 'ویٹر مینجمنٹ پورٹل',
        Icon: ClipboardList,
      },
      {
        id: 'rider',
        en: 'Rider / Delivery Management Portal',
        ur: 'رائیڈر / ڈیلیوری مینجمنٹ پورٹل',
        Icon: Bike,
      },
      {
        id: 'kitchen',
        en: 'Kitchen and Order Status Management',
        ur: 'کچن اور آرڈر اسٹیٹس مینجمنٹ',
        Icon: ChefHat,
      },
      {
        id: 'printer',
        en: 'Bluetooth and Thermal Printer Integration',
        ur: 'بلوٹوتھ اور تھرمل پرنٹر انٹیگریشن',
        Icon: Printer,
      },
      {
        id: 'tables',
        en: 'Table and Dine-in Management',
        ur: 'ٹیبل اور ڈائن اِن مینجمنٹ',
        Icon: UtensilsCrossed,
      },
      {
        id: 'notifications',
        en: 'Real-Time Order Notifications',
        ur: 'ریئل ٹائم آرڈر نوٹیفیکیشنز',
        Icon: BellRing,
      },
      {
        id: 'reports',
        en: 'Sales and Business Reports',
        ur: 'سیلز اور بزنس رپورٹس',
        Icon: BarChart3,
      },
      {
        id: 'roles',
        en: 'Staff Roles and Permissions',
        ur: 'اسٹاف رولز اور اجازت نامے',
        Icon: ShieldCheck,
      },
      {
        id: 'menu',
        en: 'Online Menu, Catalog & Product Management',
        ur: 'آن لائن مینیو، کیٹلاگ اور پروڈکٹ مینجمنٹ',
        Icon: Palette,
      },
      {
        id: 'multi',
        en: 'Multi-Branch & Multi-Restaurant Management (customizable service)',
        ur: 'ملٹی برانچ اور ملٹی ریسٹورنٹ مینجمنٹ (ضرورت کے مطابق کسٹمائزایبل سروس)',
        Icon: Building2,
      },
    ],
  },
];

const TOTAL_SERVICES_COUNT = DEVELOPER_SERVICE_GROUPS.reduce(
  (sum, group) => sum + group.items.length,
  0,
);

export interface AboutDeveloperSectionProps {
  initialLanguage?: LanguageMode;
}

export const AboutDeveloperSection: React.FC<AboutDeveloperSectionProps> = ({
  initialLanguage = 'en',
}) => {
  const [lang, setLang] = useState<LanguageMode>(() =>
    initialLanguage === 'ur' ? 'ur' : 'en',
  );

  useEffect(() => {
    setLang(initialLanguage === 'ur' ? 'ur' : 'en');
  }, [initialLanguage]);

  const isUrdu = lang === 'ur';
  const dir = isUrdu ? 'rtl' : 'ltr';
  const whatsappUrl = `https://wa.me/${DEVELOPER_WHATSAPP_DIGITS}?text=${encodeURIComponent(
    WHATSAPP_PREFILL_MESSAGE,
  )}`;
  const emailUrl = `mailto:${DEVELOPER_EMAIL}?subject=${encodeURIComponent(EMAIL_SUBJECT)}`;

  let runningIndex = 0;

  return (
    <div
      data-testid="about-developer-panel"
      dir={dir}
      lang={lang}
      className={`space-y-4 ${isUrdu ? 'font-urdu text-right' : 'text-left'}`}
    >
      {/* Header + Language Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="min-w-0">
          <h3 className="text-sm font-bold text-[var(--ds-text)]">
            {t('About Developer', 'ویب سائٹ ڈویلپر کے بارے میں', lang)}
          </h3>
          <p className={`text-[11px] font-medium text-[var(--ds-accent-text)] ${isUrdu ? 'leading-[2.0]' : ''}`}>
            {t(
              `Designed & Developed by ${DEVELOPER_NAME}`,
              `ڈیزائن اور ڈویلپمنٹ: ${DEVELOPER_NAME_UR}`,
              lang,
            )}
          </p>
        </div>

        <div
          role="group"
          aria-label="Language"
          className="inline-flex items-center rounded-lg border border-[var(--ds-border)] bg-[var(--ds-surface)] p-0.5 shrink-0"
          dir="ltr"
        >
          <span className="px-1.5 text-[var(--ds-text-muted)]" aria-hidden="true">
            <Languages className="w-3.5 h-3.5" />
          </span>
          <button
            type="button"
            data-testid="developer-lang-en"
            onClick={() => setLang('en')}
            className={`px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer transition ${
              lang === 'en'
                ? 'bg-[var(--ds-primary)] text-[var(--ds-primary-text)]'
                : 'text-[var(--ds-text-muted)] hover:text-[var(--ds-text)]'
            }`}
          >
            EN
          </button>
          <button
            type="button"
            data-testid="developer-lang-ur"
            onClick={() => setLang('ur')}
            className={`px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer transition font-urdu ${
              lang === 'ur'
                ? 'bg-[var(--ds-primary)] text-[var(--ds-primary-text)]'
                : 'text-[var(--ds-text-muted)] hover:text-[var(--ds-text)]'
            }`}
          >
            اردو
          </button>
        </div>
      </div>

      {/* Developer Profile Card */}
      <div className="rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface)] p-3.5 sm:p-4 space-y-3 shadow-[var(--ds-shadow)]">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-xl bg-[var(--ds-accent-soft)] border border-[var(--ds-accent)]/40 text-[var(--ds-accent-text)] flex items-center justify-center shrink-0">
            <Code2 className="w-5 h-5" />
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            <div className="text-sm font-bold text-[var(--ds-text)]">
              {t(DEVELOPER_NAME, `${DEVELOPER_NAME_UR} (${DEVELOPER_NAME})`, lang)}
            </div>
            <p className={`text-xs text-[var(--ds-text-muted)] ${isUrdu ? 'leading-[2.2]' : 'leading-relaxed'}`}>
              {t(
                'We build modern websites and complete digital systems for restaurants, local shops, retail stores, e-commerce brands and businesses — including online ordering, POS, inventory, staff & delivery portals, interactive 3D websites, and custom 2D/3D web & mobile games.',
                'ہم ریسٹورنٹس، لوکل دکانوں، ریٹیل اسٹورز، ای کامرس اور ہر قسم کے کاروبار کے لیے جدید ویب سائٹس اور مکمل مینجمنٹ سسٹمز تیار کرتے ہیں — جن میں آن لائن آرڈرنگ، POS، اسٹاک اور کھاتہ، اسٹاف و ڈیلیوری مینجمنٹ، تھری ڈی (3D) ویب سائٹس اور کسٹم گیمز شامل ہیں۔',
                lang,
              )}
            </p>
          </div>
        </div>

        {/* Contact Details */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-[var(--ds-border)] text-xs">
          <div className="rounded-lg bg-[var(--ds-surface-elevated)] border border-[var(--ds-border)] px-3 py-2 flex items-center gap-2 min-w-0">
            <User className="w-3.5 h-3.5 text-[var(--ds-accent-text)] shrink-0" />
            <div className="min-w-0">
              <div className={`text-[10px] text-[var(--ds-text-muted)] ${isUrdu ? 'leading-[1.9]' : ''}`}>
                {t('Studio / Developer', 'اسٹوڈیو / ڈویلپر', lang)}
              </div>
              <div className="font-semibold text-[var(--ds-text)] break-words font-sans" dir="ltr">
                {DEVELOPER_NAME}
              </div>
            </div>
          </div>

          <div className="rounded-lg bg-[var(--ds-surface-elevated)] border border-[var(--ds-border)] px-3 py-2 flex items-center gap-2 min-w-0">
            <MessageCircle className="w-3.5 h-3.5 text-[var(--ds-accent-text)] shrink-0" />
            <div className="min-w-0">
              <div className={`text-[10px] text-[var(--ds-text-muted)] ${isUrdu ? 'leading-[1.9]' : ''}`}>
                {t('WhatsApp', 'واٹس ایپ', lang)}
              </div>
              <div className="font-semibold text-[var(--ds-text)] whitespace-nowrap tabular-nums font-sans" dir="ltr">
                {DEVELOPER_WHATSAPP_DISPLAY}
              </div>
            </div>
          </div>

          <div className="sm:col-span-2 rounded-lg bg-[var(--ds-surface-elevated)] border border-[var(--ds-border)] px-3 py-2 flex items-center gap-2 min-w-0">
            <Mail className="w-3.5 h-3.5 text-[var(--ds-accent-text)] shrink-0" />
            <div className="min-w-0 flex-1">
              <div className={`text-[10px] text-[var(--ds-text-muted)] ${isUrdu ? 'leading-[1.9]' : ''}`}>
                {t('Email', 'ای میل', lang)}
              </div>
              <div className="font-semibold text-[var(--ds-text)] break-all font-sans" dir="ltr">
                {DEVELOPER_EMAIL}
              </div>
            </div>
          </div>
        </div>

        {/* Contact Action Buttons */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
          <a
            href={whatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="developer-whatsapp-btn"
            className={`px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center justify-center gap-2 transition text-center ${
              isUrdu ? 'min-h-[50px] py-2.5 leading-[2.0]' : 'min-h-[42px] py-2'
            }`}
          >
            <MessageCircle className="w-4 h-4 shrink-0" />
            <span>
              {t('Contact on WhatsApp', 'واٹس ایپ پر رابطہ کریں', lang)}
            </span>
          </a>

          <a
            href={emailUrl}
            data-testid="developer-email-btn"
            className={`px-4 rounded-xl bg-[var(--ds-primary)] hover:opacity-90 text-[var(--ds-primary-text)] text-xs font-semibold flex items-center justify-center gap-2 transition text-center ${
              isUrdu ? 'min-h-[50px] py-2.5 leading-[2.0]' : 'min-h-[42px] py-2'
            }`}
          >
            <Mail className="w-4 h-4 shrink-0" />
            <span>
              {t('Send Email Inquiry', 'ای میل کے ذریعے رابطہ کریں', lang)}
            </span>
          </a>
        </div>
      </div>

      {/* Services & Features Grid */}
      <div className="rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface)] p-3.5 sm:p-4 space-y-4 shadow-[var(--ds-shadow)]">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-xs font-bold text-[var(--ds-text)]">
            {t('Services & Features', 'سروسز اور فیچرز', lang)}
          </h4>
          <span className="text-[11px] font-medium text-[var(--ds-text-muted)] tabular-nums">
            {t(`${TOTAL_SERVICES_COUNT} Services`, `${TOTAL_SERVICES_COUNT} سروسز`, lang)}
          </span>
        </div>

        <div className="space-y-4">
          {DEVELOPER_SERVICE_GROUPS.map((group) => (
            <div key={group.id} className="space-y-2">
              <div
                className={`text-[11px] font-semibold text-[var(--ds-accent-text)] ${
                  isUrdu ? 'leading-[2.0]' : ''
                }`}
              >
                {t(group.titleEn, group.titleUr, lang)}
              </div>
              <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {group.items.map(({id, en, ur, Icon}) => {
                  runningIndex += 1;
                  const itemNumber = runningIndex;
                  return (
                    <li
                      key={id}
                      className="rounded-lg border border-[var(--ds-border)] bg-[var(--ds-surface-elevated)] px-3 py-2 flex items-start gap-2.5 min-w-0"
                    >
                      <span className="w-7 h-7 rounded-lg bg-[var(--ds-accent-soft)] text-[var(--ds-accent-text)] flex items-center justify-center shrink-0 mt-0.5">
                        <Icon className="w-3.5 h-3.5" />
                      </span>
                      <span
                        className={`text-xs text-[var(--ds-text)] min-w-0 ${
                          isUrdu ? 'leading-[2.15]' : 'leading-snug'
                        }`}
                      >
                        <span className="text-[var(--ds-text-muted)] font-semibold tabular-nums font-sans">
                          {itemNumber}.{' '}
                        </span>
                        {t(en, ur, lang)}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

export default AboutDeveloperSection;
