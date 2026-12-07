import React, { useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  ChefHat,
  CreditCard,
  LayoutDashboard,
  Mail,
  MapPin,
  Menu,
  Phone,
  QrCode,
  Smartphone,
  Users,
  X,
} from 'lucide-react';
import heroFineDiningImg from '../../assets/images/hero_fine_dining_1796529551378.jpg';
import culinaryQrTableImg from '../../assets/images/culinary_qr_table_1796529550396.jpg';
import chefKitchenPassImg from '../../assets/images/chef_kitchen_pass_1796529552422.jpg';
import hospitalityDiningImg from '../../assets/images/hospitality_dining_service_1796529551074.jpg';

interface MarketingSiteProps {
  isAuthenticated: boolean;
  isSuperAdmin: boolean;
  onOpenDashboard: () => void;
  onOpenOwnerLogin: () => void;
  onOpenRegisterHotel: () => void;
  onOpenRegistrationStatus: () => void;
  onOpenSuperAdminLogin: () => void;
  onOpenDemoMenu: (slug: string, tokenId?: string) => void;
}

const CAPABILITIES = [
  {
    number: '01',
    title: 'QR Digital Menu',
    subtitle: 'Instant Table Discovery',
    description:
      'Replace worn paper menus with crisp, visual table QR menus. Update prices, chef specials, and sold-out dishes across every table in seconds.',
    icon: QrCode,
    span: 'lg:col-span-2',
  },
  {
    number: '02',
    title: 'Online Customer Ordering',
    subtitle: 'Direct Table-to-Kitchen',
    description:
      'Guests scan, customize spice or portion notes, and order straight from their seat with live order status tracking and zero app downloads.',
    icon: Smartphone,
    span: 'lg:col-span-1',
  },
  {
    number: '03',
    title: 'Hotel Dashboard',
    subtitle: 'Isolated Owner Command',
    description:
      'Track today’s sales, pending and completed orders, live table occupancy, staff assignments, and subscription status in your private hotel workspace.',
    icon: LayoutDashboard,
    span: 'lg:col-span-1',
  },
  {
    number: '04',
    title: 'Kitchen Display System',
    subtitle: 'Zero Paper KOT Chaos',
    description:
      'New table orders appear instantly on the kitchen screen with elapsed timers, dietary labels, and one-tap Preparing and Ready transitions.',
    icon: ChefHat,
    span: 'lg:col-span-2',
  },
  {
    number: '05',
    title: 'Waiter Management',
    subtitle: 'Attentive Floor Service',
    description:
      'Receive real-time table service requests, water refills, bill calls, and ready-to-serve alerts so your floor team delivers effortless hospitality.',
    icon: Users,
    span: 'lg:col-span-1',
  },
  {
    number: '06',
    title: 'Sales and Payment Management',
    subtitle: 'GST Billing & Daily Reports',
    description:
      'Generate accurate CGST/SGST bills, settle Cash, UPI, or Card payments cleanly, and export daily hotel sales reports in one click.',
    icon: CreditCard,
    span: 'lg:col-span-2',
  },
];

export function MarketingSite({
  isAuthenticated,
  isSuperAdmin,
  onOpenDashboard,
  onOpenOwnerLogin,
  onOpenRegisterHotel,
  onOpenRegistrationStatus,
  onOpenSuperAdminLogin,
  onOpenDemoMenu,
}: MarketingSiteProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const handlePrimaryLogin = () => {
    if (isAuthenticated) {
      onOpenDashboard();
    } else {
      onOpenOwnerLogin();
    }
  };

  return (
    <div className="min-h-screen bg-[#FBF7F0] text-[#1C1715] flex flex-col">
      {/* Top Bar — Strict 3-Zone Contract: Brand Wordmark | 5 Single-Line Links | 1 Primary CTA */}
      <header className="sticky top-0 z-40 bg-[#141110]/95 backdrop-blur-md border-b border-[#C6A15B]/15 text-[#FBF7F0]">
        <div className="max-w-7xl mx-auto px-6 lg:px-10 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single-element Brand Wordmark */}
          <a
            href="#top"
            className="font-display text-2xl font-semibold tracking-wide text-[#FBF7F0] whitespace-nowrap shrink-0"
          >
            DineOS
          </a>

          {/* Zone 2: Clean Single-Line Navigation Links */}
          <nav
            aria-label="Primary"
            className="hidden md:flex items-center gap-7 text-sm font-medium text-[#D6C7B2]"
          >
            <a
              href="#about"
              className="hover:text-[#FBF7F0] transition-colors whitespace-nowrap shrink-0"
            >
              About
            </a>
            <a
              href="#features"
              className="hover:text-[#FBF7F0] transition-colors whitespace-nowrap shrink-0"
            >
              Features
            </a>
            <a
              href="#operations"
              className="hover:text-[#FBF7F0] transition-colors whitespace-nowrap shrink-0"
            >
              Operations
            </a>
            <a
              href="#demo"
              className="hover:text-[#FBF7F0] transition-colors whitespace-nowrap shrink-0"
            >
              QR Menu
            </a>
            <a
              href="#contact"
              className="hover:text-[#FBF7F0] transition-colors whitespace-nowrap shrink-0"
            >
              Contact
            </a>
          </nav>

          {/* Zone 3: Single Primary Action */}
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={handlePrimaryLogin}
              className="px-5 py-2 text-xs font-semibold tracking-wide bg-[#C6A15B] text-[#141110] rounded-lg hover:bg-[#D8B774] transition-colors whitespace-nowrap shrink-0"
            >
              {isAuthenticated
                ? isSuperAdmin
                  ? 'Super Admin'
                  : 'Open Dashboard'
                : 'Hotel Login'}
            </button>

            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label="Toggle navigation menu"
              className="md:hidden p-2 text-[#D6C7B2] hover:text-[#FBF7F0]"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Mobile Menu Drawer */}
        {mobileMenuOpen && (
          <div className="md:hidden bg-[#141110] border-t border-[#C6A15B]/15 px-6 py-4 space-y-3 text-sm text-[#D6C7B2]">
            <a
              href="#about"
              onClick={() => setMobileMenuOpen(false)}
              className="block py-1.5 hover:text-[#FBF7F0]"
            >
              About DineOS
            </a>
            <a
              href="#features"
              onClick={() => setMobileMenuOpen(false)}
              className="block py-1.5 hover:text-[#FBF7F0]"
            >
              Features
            </a>
            <a
              href="#operations"
              onClick={() => setMobileMenuOpen(false)}
              className="block py-1.5 hover:text-[#FBF7F0]"
            >
              Kitchen &amp; Floor
            </a>
            <a
              href="#demo"
              onClick={() => setMobileMenuOpen(false)}
              className="block py-1.5 hover:text-[#FBF7F0]"
            >
              Live QR Menu
            </a>
            <a
              href="#contact"
              onClick={() => setMobileMenuOpen(false)}
              className="block py-1.5 hover:text-[#FBF7F0]"
            >
              Contact
            </a>
            <div className="pt-2 border-t border-white/10 flex flex-col gap-2">
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onOpenRegisterHotel();
                }}
                className="w-full py-2.5 text-xs font-semibold bg-[#6B1D2A] text-[#FBF7F0] rounded-lg"
              >
                Register Your Hotel (5-Day Free Demo)
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onOpenRegistrationStatus();
                }}
                className="w-full py-2 text-xs font-medium text-[#D8B774] border border-white/15 rounded-lg"
              >
                Check Registration Status
              </button>
            </div>
          </div>
        )}
      </header>

      <main id="top" className="flex-1">
        {/* HERO SECTION — Atmospheric Fine-Dining Photography with Measured Contrast Scrim */}
        <section className="relative min-h-[82vh] flex items-center bg-[#141110] text-[#FBF7F0] overflow-hidden">
          <div className="absolute inset-0">
            <img
              src={heroFineDiningImg}
              alt="Upscale fine-dining restaurant interior illuminated by warm golden pendant lamps"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover object-center"
            />
            <div className="absolute inset-0 bg-gradient-to-r from-[#141110]/92 via-[#141110]/72 to-[#141110]/38" />
            <div className="absolute inset-0 bg-gradient-to-t from-[#141110]/80 via-transparent to-[#141110]/30" />
          </div>

          <div className="relative z-10 max-w-7xl mx-auto w-full px-6 lg:px-10 py-20 lg:py-28">
            <div className="max-w-2xl space-y-7">
              <div className="flex items-center gap-3 text-xs font-medium tracking-widest text-[#D8B774]">
                <span>DineOS</span>
                <span aria-hidden="true">·</span>
                <span>Smart Restaurant Management System</span>
              </div>

              <h1
                className="font-display font-semibold tracking-tight text-[#FBF7F0] leading-[1.08]"
                style={{ fontSize: 'clamp(2.5rem, 5vw, 4.5rem)', textWrap: 'balance' }}
              >
                Transform Your Restaurant with DineOS
              </h1>

              <p className="text-lg sm:text-xl text-[#F2E6D0] font-normal leading-relaxed max-w-xl">
                तुमच्या हॉटेलचे संपूर्ण व्यवस्थापन आता एका स्मार्ट डिजिटल प्लॅटफॉर्मवर.
              </p>

              <p className="text-sm sm:text-base text-[#D6C7B2] leading-relaxed max-w-lg">
                Designed for classic dining rooms, boutique hotels, family restaurants, and modern kitchens—combining contactless table QR ordering, live kitchen tickets, waiter coordination, and daily GST sales in one isolated platform.
              </p>

              <div className="flex flex-wrap items-center gap-3.5 pt-2">
                <button
                  type="button"
                  onClick={handlePrimaryLogin}
                  className="inline-flex items-center justify-center gap-2.5 px-7 py-3.5 text-sm font-semibold bg-[#6B1D2A] text-[#FBF7F0] border border-[#C6A15B]/45 rounded-lg hover:bg-[#7F2433] transition-colors whitespace-nowrap shrink-0"
                >
                  <span>Hotel Login</span>
                  <ArrowRight className="w-4 h-4 text-[#E5C784]" />
                </button>

                <button
                  type="button"
                  onClick={onOpenRegisterHotel}
                  className="inline-flex items-center justify-center gap-2 px-7 py-3.5 text-sm font-semibold bg-[#C6A15B] text-[#141110] rounded-lg hover:bg-[#D8B774] transition-colors whitespace-nowrap shrink-0"
                >
                  <span>Register Your Hotel</span>
                  <ArrowUpRight className="w-4 h-4" />
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-4 text-xs text-[#D6C7B2]">
                <span>Start with a 5-Day Free Demo or Paid Plan (Admin Approved)</span>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={onOpenRegistrationStatus}
                  className="text-[#E5C784] hover:text-[#FBF7F0] underline underline-offset-4 transition-colors"
                >
                  Track Registration &amp; Payment Status
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* Quiet Editorial Assurance Strip (Full-Width Row Below Hero) */}
        <section className="bg-[#1C1715] text-[#D6C7B2] border-y border-[#C6A15B]/20">
          <div className="max-w-7xl mx-auto px-6 lg:px-10 py-6 grid grid-cols-2 lg:grid-cols-4 gap-6 text-center lg:text-left">
            <div>
              <p className="font-display text-2xl font-semibold text-[#FBF7F0] tabular-nums">
                100% Isolated
              </p>
              <p className="text-xs text-[#B9A894] mt-0.5">
                Dedicated private workspace per hotel
              </p>
            </div>
            <div>
              <p className="font-display text-2xl font-semibold text-[#FBF7F0] tabular-nums">
                0% Commission
              </p>
              <p className="text-xs text-[#B9A894] mt-0.5">
                Direct table QR orders with zero aggregator cut
              </p>
            </div>
            <div>
              <p className="font-display text-2xl font-semibold text-[#FBF7F0] tabular-nums">
                Real-Time KDS
              </p>
              <p className="text-xs text-[#B9A894] mt-0.5">
                Instant dining-floor to kitchen sync
              </p>
            </div>
            <div>
              <p className="font-display text-2xl font-semibold text-[#FBF7F0] tabular-nums">
                INR &amp; GST Ready
              </p>
              <p className="text-xs text-[#B9A894] mt-0.5">
                Built for Indian hospitality billing &amp; reports
              </p>
            </div>
          </div>
        </section>

        {/* ABOUT DINEOS — Asymmetric 2-Column Editorial Split */}
        <section id="about" className="py-20 lg:py-28 bg-[#FBF7F0]">
          <div className="max-w-7xl mx-auto px-6 lg:px-10 grid lg:grid-cols-12 gap-12 lg:gap-16 items-stretch">
            <div className="lg:col-span-6 flex flex-col justify-center space-y-6">
              <p className="text-xs font-semibold tracking-widest text-[#6B1D2A]">
                About DineOS
              </p>
              <h2
                className="font-display text-3xl sm:text-4xl lg:text-5xl font-semibold text-[#1C1715] leading-tight"
                style={{ textWrap: 'balance' }}
              >
                Hospitality First, Engineered with Operational Precision
              </h2>
              <p className="text-base text-stone-700 leading-relaxed">
                Great restaurants run on rhythm—guests seated comfortably, orders reaching the pass without delay, kitchen teams focused on craft, and owners seeing exact daily revenue without chasing paper slips.
              </p>
              <p className="text-base text-stone-600 leading-relaxed">
                DineOS brings every dining table, kitchen station, waiter, and billing counter onto one cohesive system. Every hotel receives its own administrator-provisioned Login ID and strictly isolated data environment, ensuring your menu, customers, and sales figures remain completely private.
              </p>

              <div className="pt-4 border-t border-stone-200 grid sm:grid-cols-2 gap-6 text-sm">
                <div>
                  <p className="font-semibold text-[#1C1715]">Managed Onboarding</p>
                  <p className="text-stone-600 mt-1 leading-relaxed">
                    Every hotel account is verified and configured by our platform team with a unique Login ID.
                  </p>
                </div>
                <div>
                  <p className="font-semibold text-[#1C1715]">Multi-Language Dining</p>
                  <p className="text-stone-600 mt-1 leading-relaxed">
                    Seamless experience for English, Marathi, and Hindi hospitality teams and guests.
                  </p>
                </div>
              </div>
            </div>

            <div className="lg:col-span-6">
              <div className="h-full min-h-[340px] rounded-2xl overflow-hidden border border-stone-200/80 bg-[#1C1715]">
                <img
                  src={culinaryQrTableImg}
                  alt="Artisanal plated Indian gourmet meal on dark walnut table alongside a wooden QR menu stand"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
            </div>
          </div>
        </section>

        {/* CORE FEATURES — Asymmetric Editorial Bento Grid */}
        <section id="features" className="py-20 lg:py-28 bg-[#F5EDE0] border-y border-stone-200/80">
          <div className="max-w-7xl mx-auto px-6 lg:px-10 space-y-14">
            <div className="max-w-2xl space-y-4">
              <p className="text-xs font-semibold tracking-widest text-[#6B1D2A]">
                Platform Capabilities
              </p>
              <h2
                className="font-display text-3xl sm:text-4xl lg:text-5xl font-semibold text-[#1C1715] leading-tight"
                style={{ textWrap: 'balance' }}
              >
                Every Essential Module for Modern Restaurant Service
              </h2>
              <p className="text-base text-stone-600 leading-relaxed">
                From the first QR scan at the table to final GST settlement and end-of-day sales reports.
              </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {CAPABILITIES.map((cap) => {
                const Icon = cap.icon;
                return (
                  <article
                    key={cap.number}
                    className={`${cap.span} bg-[#FBF7F0] border border-stone-200/90 rounded-2xl p-8 flex flex-col justify-between gap-6 transition-colors duration-200 hover:border-[#C6A15B]/70`}
                  >
                    <div className="space-y-4">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2.5 text-xs text-stone-500">
                          <span className="font-mono font-semibold text-[#6B1D2A]">
                            {cap.number}.
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{cap.subtitle}</span>
                        </div>
                        <Icon className="w-5 h-5 text-[#6B1D2A]" />
                      </div>
                      <h3 className="font-display text-2xl sm:text-3xl font-semibold text-[#1C1715]">
                        {cap.title}
                      </h3>
                      <p className="text-sm sm:text-base text-stone-600 leading-relaxed max-w-xl">
                        {cap.description}
                      </p>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        {/* KITCHEN & FLOOR OPERATIONS SHOWCASE */}
        <section id="operations" className="py-20 lg:py-28 bg-[#141110] text-[#FBF7F0]">
          <div className="max-w-7xl mx-auto px-6 lg:px-10 space-y-16">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
              <div className="max-w-2xl space-y-4">
                <p className="text-xs font-semibold tracking-widest text-[#C6A15B]">
                  Designed for Peak Dinner Service
                </p>
                <h2
                  className="font-display text-3xl sm:text-4xl lg:text-5xl font-semibold text-[#FBF7F0] leading-tight"
                  style={{ textWrap: 'balance' }}
                >
                  Uniting the Dining Room and the Kitchen Pass
                </h2>
              </div>
              <button
                type="button"
                onClick={handlePrimaryLogin}
                className="inline-flex items-center gap-2 text-sm font-semibold text-[#D8B774] hover:text-[#FBF7F0] transition-colors whitespace-nowrap shrink-0"
              >
                <span>Access Your Hotel Dashboard</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>

            <div className="grid lg:grid-cols-2 gap-8 items-stretch">
              <div className="bg-[#1C1715] border border-[#C6A15B]/20 rounded-2xl overflow-hidden flex flex-col">
                <div className="aspect-[4/3] overflow-hidden bg-[#29221F]">
                  <img
                    src={chefKitchenPassImg}
                    alt="Head chef garnishing a signature plated dish under warm brass kitchen pass lamps"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="p-8 space-y-3 flex-1 flex flex-col justify-between">
                  <div className="space-y-2">
                    <p className="text-xs font-medium text-[#C6A15B]">
                      Kitchen Display System · Live Preparation Queue
                    </p>
                    <h3 className="font-display text-2xl font-semibold text-[#FBF7F0]">
                      Calm, Timely Kitchen Execution
                    </h3>
                    <p className="text-sm text-[#D6C7B2] leading-relaxed">
                      Every QR and waiter order lands cleanly in priority order with table numbers, custom cooking instructions, and live preparation stages—eliminating lost paper slips during weekend rush hours.
                    </p>
                  </div>
                </div>
              </div>

              <div className="bg-[#1C1715] border border-[#C6A15B]/20 rounded-2xl overflow-hidden flex flex-col">
                <div className="aspect-[4/3] overflow-hidden bg-[#29221F]">
                  <img
                    src={hospitalityDiningImg}
                    alt="Warm candlelit upscale restaurant dining room during evening dinner service"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="p-8 space-y-3 flex-1 flex flex-col justify-between">
                  <div className="space-y-2">
                    <p className="text-xs font-medium text-[#C6A15B]">
                      Floor &amp; Table Management · Waiter Coordination
                    </p>
                    <h3 className="font-display text-2xl font-semibold text-[#FBF7F0]">
                      Effortless Guest Attention at Every Table
                    </h3>
                    <p className="text-sm text-[#D6C7B2] leading-relaxed">
                      See occupied, available, and bill-requested tables at a glance. Waiters receive instant alerts when dishes leave the pass or when guests tap for water, cutlery, or settlement.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* LIVE QR MENU EXPERIENCE */}
        <section id="demo" className="py-20 lg:py-24 bg-[#FBF7F0] border-b border-stone-200">
          <div className="max-w-7xl mx-auto px-6 lg:px-10">
            <div className="bg-[#1C1715] text-[#FBF7F0] rounded-2xl p-8 sm:p-12 lg:p-14 border border-[#C6A15B]/25 flex flex-col lg:flex-row lg:items-center justify-between gap-8">
              <div className="max-w-2xl space-y-4">
                <p className="text-xs font-semibold tracking-widest text-[#C6A15B]">
                  Experience the Guest Journey
                </p>
                <h2 className="font-display text-3xl sm:text-4xl font-semibold text-[#FBF7F0]">
                  Preview a Live DineOS Digital QR Menu
                </h2>
                <p className="text-sm sm:text-base text-[#D6C7B2] leading-relaxed">
                  See how guests browse categories, filter Veg and Non-Veg dishes, customize items, and place table orders directly from their mobile browser with zero login required.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-4 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    onOpenDemoMenu('jk-multiservices-demo', 'qr_jkmultiserv_01_ejo5')
                  }
                  className="inline-flex items-center gap-2 px-6 py-3.5 text-sm font-semibold bg-[#C6A15B] text-[#141110] rounded-lg hover:bg-[#D8B774] transition-colors whitespace-nowrap shrink-0"
                >
                  <span>Open Live QR Menu</span>
                  <ArrowUpRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={handlePrimaryLogin}
                  className="inline-flex items-center gap-2 px-6 py-3.5 text-sm font-medium text-[#FBF7F0] border border-white/20 rounded-lg hover:bg-white/10 transition-colors whitespace-nowrap shrink-0"
                >
                  <span>Hotel Login</span>
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* CONTACT INFORMATION & PARTNER ONBOARDING */}
        <section id="contact" className="py-20 lg:py-24 bg-[#F5EDE0]">
          <div className="max-w-7xl mx-auto px-6 lg:px-10 grid lg:grid-cols-12 gap-12 items-start">
            <div className="lg:col-span-6 space-y-5">
              <p className="text-xs font-semibold tracking-widest text-[#6B1D2A]">
                Partner Onboarding &amp; Support
              </p>
              <h2 className="font-display text-3xl sm:text-4xl font-semibold text-[#1C1715]">
                Bring DineOS to Your Restaurant or Hotel
              </h2>
              <p className="text-base text-stone-600 leading-relaxed max-w-xl">
                To maintain strict security and multi-tenant isolation, new hotel accounts and unique Login IDs are provisioned directly by the DineOS administration team. Reach out to schedule a guided setup for your property.
              </p>
              <div className="flex flex-wrap items-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={onOpenRegisterHotel}
                  className="inline-flex items-center gap-2 px-6 py-3 text-sm font-semibold bg-[#6B1D2A] text-[#FBF7F0] rounded-lg hover:bg-[#7F2433] transition-colors"
                >
                  <span>Register Your Hotel</span>
                  <ArrowRight className="w-4 h-4 text-[#E5C784]" />
                </button>
                <button
                  type="button"
                  onClick={handlePrimaryLogin}
                  className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold border border-[#1C1715]/25 text-[#1C1715] bg-white rounded-lg hover:bg-[#FBF7F0] transition-colors"
                >
                  <span>Hotel Login</span>
                </button>
              </div>
            </div>

            <div className="lg:col-span-6 bg-[#FBF7F0] border border-stone-200/90 rounded-2xl p-8 space-y-6">
              <h3 className="font-display text-2xl font-semibold text-[#1C1715]">
                Contact Information
              </h3>
              <div className="space-y-4 text-sm text-stone-700">
                <div className="flex items-start gap-3.5">
                  <Phone className="w-4 h-4 text-[#6B1D2A] shrink-0 mt-1" />
                  <div>
                    <p className="font-semibold text-[#1C1715]">Onboarding &amp; Partner Desk</p>
                    <p className="text-stone-600 font-mono mt-0.5">+91 93228 21532</p>
                  </div>
                </div>
                <div className="flex items-start gap-3.5">
                  <Mail className="w-4 h-4 text-[#6B1D2A] shrink-0 mt-1" />
                  <div>
                    <p className="font-semibold text-[#1C1715]">Official Support Email</p>
                    <p className="text-stone-600 mt-0.5">support@dineos.in</p>
                  </div>
                </div>
                <div className="flex items-start gap-3.5">
                  <MapPin className="w-4 h-4 text-[#6B1D2A] shrink-0 mt-1" />
                  <div>
                    <p className="font-semibold text-[#1C1715]">Hospitality Operations</p>
                    <p className="text-stone-600 mt-0.5">
                      Maharashtra, India · Serving Hotels, Family Restaurants &amp; Cafes Nationwide
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* QUIET FOOTER */}
      <footer className="bg-[#141110] text-[#B9A894] border-t border-[#C6A15B]/15">
        <div className="max-w-7xl mx-auto px-6 lg:px-10 py-10 flex flex-col sm:flex-row items-center justify-between gap-6">
          <div className="flex items-center gap-3">
            <span className="font-display text-xl font-semibold text-[#FBF7F0]">DineOS</span>
            <span aria-hidden="true" className="text-stone-600">
              ·
            </span>
            <span className="text-xs text-stone-400">Smart Restaurant Management System</span>
          </div>

          <div className="flex flex-wrap items-center gap-6 text-xs">
            <a href="#about" className="hover:text-[#FBF7F0] transition-colors">
              About
            </a>
            <a href="#features" className="hover:text-[#FBF7F0] transition-colors">
              Features
            </a>
            <a href="#contact" className="hover:text-[#FBF7F0] transition-colors">
              Contact
            </a>
            <button
              type="button"
              onClick={onOpenRegisterHotel}
              className="text-[#FBF7F0] hover:text-[#D8B774] font-medium transition-colors"
            >
              Register Your Hotel
            </button>
            <button
              type="button"
              onClick={onOpenRegistrationStatus}
              className="hover:text-[#FBF7F0] transition-colors"
            >
              Registration Status
            </button>
            <button
              type="button"
              onClick={onOpenOwnerLogin}
              className="text-[#D8B774] hover:text-[#FBF7F0] font-medium transition-colors"
            >
              Hotel Login
            </button>
            <button
              type="button"
              onClick={onOpenSuperAdminLogin}
              className="text-stone-500 hover:text-[#D6C7B2] transition-colors"
            >
              Super Admin
            </button>
          </div>
        </div>
        <div className="border-t border-white/5 py-4 text-center text-[11px] text-stone-500">
          © {new Date().getFullYear()} DineOS — Smart Restaurant Management System. All rights reserved.
        </div>
      </footer>
    </div>
  );
}
