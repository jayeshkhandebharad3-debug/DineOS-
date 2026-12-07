import type { SupportedLocale } from '../types/domain';

export interface TranslationDictionary {
  tagline: string;
  menuSearchPlaceholder: string;
  allItems: string;
  vegOnly: string;
  nonVeg: string;
  addToCart: string;
  viewCart: string;
  placeOrder: string;
  callWaiter: string;
  requestBill: string;
  wifiAvailable: string;
  orderConfirmed: string;
  liveOrderStatus: string;
  billSummary: string;
  specialInstructions: string;
  leaveFeedback: string;
  googleReviewCta: string;
  // Dashboard Navigation
  navSuperAdmin: string;
  navOverview: string;
  navOrders: string;
  navKds: string;
  navWaiter: string;
  navMenu: string;
  navTables: string;
  navReports: string;
  navStaff: string;
  navReviews: string;
  navSubscription: string;
  navSettings: string;
  signOut: string;
}

export const LOCALE_LABELS: Record<SupportedLocale, string> = {
  en: 'English',
  mr: 'मराठी',
  hi: 'हिन्दी',
};

const DICTIONARIES: Record<SupportedLocale, TranslationDictionary> = {
  en: {
    tagline: 'Smart Restaurant Management Platform',
    menuSearchPlaceholder: 'Search dishes, breads, beverages...',
    allItems: 'All Items',
    vegOnly: 'Pure Veg',
    nonVeg: 'Non-Veg',
    addToCart: 'Add',
    viewCart: 'View Order',
    placeOrder: 'Place Order',
    callWaiter: 'Call Waiter',
    requestBill: 'Request Bill',
    wifiAvailable: 'Guest Wi-Fi',
    orderConfirmed: 'Order Sent to Kitchen',
    liveOrderStatus: 'Live Order Status',
    billSummary: 'Bill Summary',
    specialInstructions: 'Special cooking instructions (e.g., less spicy, Jain prep)',
    leaveFeedback: 'Rate Your Dining Experience',
    googleReviewCta: 'Share Review on Google',
    navSuperAdmin: 'Super Admin Console',
    navOverview: 'Owner Overview',
    navOrders: 'Orders & Billing',
    navKds: 'Kitchen Display (KDS)',
    navWaiter: 'Waiter Panel',
    navMenu: 'Menu Catalog',
    navTables: 'Tables & QR Codes',
    navReports: 'Reports & CSV',
    navStaff: 'Staff & Roles',
    navReviews: 'Guest Reviews',
    navSubscription: 'Subscription & Support',
    navSettings: 'Settings & GST',
    signOut: 'Sign Out',
  },
  mr: {
    tagline: 'स्मार्ट रेस्टॉरंट मॅनेजमेंट प्लॅटफॉर्म',
    menuSearchPlaceholder: 'पदार्थ, भाकरी, पेये शोधा...',
    allItems: 'सर्व पदार्थ',
    vegOnly: 'फक्त शाकाहारी',
    nonVeg: 'मांसाहारी',
    addToCart: 'जोडा',
    viewCart: 'ऑर्डर पहा',
    placeOrder: 'ऑर्डर द्या',
    callWaiter: 'वेटर बोलवा',
    requestBill: 'बिल मागवा',
    wifiAvailable: 'वाय-फाय माहिती',
    orderConfirmed: 'ऑर्डर किचनकडे पाठवली आहे',
    liveOrderStatus: 'लाईव्ह ऑर्डर स्थिती',
    billSummary: 'बिल तपशील',
    specialInstructions: 'विशेष सूचना (उदा. कमी तिखट, जैन जेवण)',
    leaveFeedback: 'तुमचा अनुभव रेट करा',
    googleReviewCta: 'Google वर रिव्ह्यू द्या',
    navSuperAdmin: 'सुपर अ‍ॅडमिन',
    navOverview: 'मुख्य डॅशबोर्ड',
    navOrders: 'ऑर्डर्स आणि बिलिंग',
    navKds: 'किचन डिस्प्ले (KDS)',
    navWaiter: 'वेटर पॅनेल',
    navMenu: 'मेनू व्यवस्थापन',
    navTables: 'टेबल्स आणि QR',
    navReports: 'अहवाल व CSV',
    navStaff: 'कर्मचारी व्यवस्थापन',
    navReviews: 'ग्राहक अभिप्राय',
    navSubscription: 'सदस्यता व मदत',
    navSettings: 'सेटिंग्ज व GST',
    signOut: 'लॉग आउट',
  },
  hi: {
    tagline: 'स्मार्ट रेस्टोरेंट मैनेजमेंट प्लेटफॉर्म',
    menuSearchPlaceholder: 'व्यंजन, रोटी, पेय खोजें...',
    allItems: 'सभी व्यंजन',
    vegOnly: 'शुद्ध शाकाहारी',
    nonVeg: 'मांसाहारी',
    addToCart: 'जोड़ें',
    viewCart: 'ऑर्डर देखें',
    placeOrder: 'ऑर्डर करें',
    callWaiter: 'वेटर बुलाएं',
    requestBill: 'बिल मंगाएं',
    wifiAvailable: 'गैस्ट वाई-फाई',
    orderConfirmed: 'ऑर्डर किचन को भेजा गया',
    liveOrderStatus: 'लाइव ऑर्डर स्टेटस',
    billSummary: 'बिल विवरण',
    specialInstructions: 'विशेष निर्देश (जैसे कम तीखा, जैन भोजन)',
    leaveFeedback: 'अपना अनुभव साझा करें',
    googleReviewCta: 'Google पर रिव्यू लिखें',
    navSuperAdmin: 'सुपर एडमिन कंसोल',
    navOverview: 'डैशबोर्ड',
    navOrders: 'ऑर्डर और बिलिंग',
    navKds: 'किचन डिस्प्ले (KDS)',
    navWaiter: 'वेटर पैनल',
    navMenu: 'मेनू प्रबंधन',
    navTables: 'टेबल और QR कोड',
    navReports: 'रिपोर्ट और CSV',
    navStaff: 'स्टाफ और भूमिकाएँ',
    navReviews: 'ग्राहक रिव्यू',
    navSubscription: 'सब्सक्रिप्शन व सहायता',
    navSettings: 'सेटिंग्स व GST',
    signOut: 'साइन आउट',
  },
};

export function getTranslations(locale: SupportedLocale): TranslationDictionary {
  return DICTIONARIES[locale] ?? DICTIONARIES.en;
}
