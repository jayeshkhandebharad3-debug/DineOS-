import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  ArrowLeft,
  BellRing,
  CheckCircle2,
  Clock,
  ExternalLink,
  Globe,
  MapPin,
  Minus,
  Phone,
  Plus,
  QrCode,
  Receipt,
  RotateCcw,
  Search,
  ShoppingBag,
  SlidersHorizontal,
  Star,
  Store,
  Trash2,
  Wifi,
  X,
} from 'lucide-react';
import QRCode from 'qrcode';
import {
  buildCartLineKey,
  clearPersistedCart,
  clearPersistedOrderRef,
  generateDraftIdempotencyKey,
  getOrCreateCustomerDeviceSessionId,
  loadPersistedCart,
  loadPersistedOrderRef,
  purgeExpiredPersistedData,
  rehydrateCartFromLiveMenu,
  savePersistedCart,
  savePersistedOrderRef,
} from '../../lib/customerCartStorage';
import {
  buildUpiPaymentUri,
  calculateValidatedOrderTotals,
  formatInr,
  formatIstDateTime,
  formatIstTime,
  hasPlanFeature,
  validateExternalHttpUrl,
  validateUpiId,
} from '../../lib/domainLogic';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { getTranslations, LOCALE_LABELS } from '../../lib/i18n';
import { DEMO_RESTAURANTS, getFallbackPublicMenu, isDemoSeedingAllowedClient } from '../../lib/seedData';
import type {
  BillRecord,
  MenuCategory,
  MenuItem,
  OrderRecord,
  QrToken,
  Restaurant,
  SupportedLocale,
  WaiterCallReason,
} from '../../types/domain';
import { DietaryIndicator, DishImage, StatusText } from '../common/UiPrimitives';

interface CustomerQrMenuProps {
  restaurantSlug: string;
  tokenId?: string;
  onExit: () => void;
}

interface CartLine {
  key: string;
  menuItem: MenuItem;
  quantity: number;
  variantName?: string;
  addonNames: string[];
  instructions?: string;
}

export function CustomerQrMenu({
  restaurantSlug,
  tokenId,
  onExit,
}: CustomerQrMenuProps) {
  const [locale, setLocale] = useState<SupportedLocale>('en');
  const t = getTranslations(locale);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isFallbackPreview, setIsFallbackPreview] = useState(false);
  const [isApiMenu, setIsApiMenu] = useState(false);

  const [restaurant, setRestaurant] = useState<Restaurant | null>(null);
  const [qrToken, setQrToken] = useState<QrToken | null>(null);
  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);

  const [searchQuery, setSearchQuery] = useState('');
  const [dietaryFilter, setDietaryFilter] = useState<'all' | 'veg' | 'non_veg'>('all');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('all');

  const [customizingItem, setCustomizingItem] = useState<MenuItem | null>(null);
  const [draftVariant, setDraftVariant] = useState<string>('');
  const [draftAddons, setDraftAddons] = useState<string[]>([]);
  const [draftQty, setDraftQty] = useState<number>(1);
  const [draftNote, setDraftNote] = useState('');
  const [logoFailed, setLogoFailed] = useState(false);

  const [cart, setCart] = useState<CartLine[]>([]);
  const [cartOpen, setCartOpen] = useState(false);
  const [customerName, setCustomerName] = useState('');
  const [orderNotes, setOrderNotes] = useState('');
  const [placingOrder, setPlacingOrder] = useState(false);
  const [orderError, setOrderError] = useState<string | null>(null);
  const [draftIdempotencyKey, setDraftIdempotencyKey] = useState<string | null>(null);
  const [cartHydratedScope, setCartHydratedScope] = useState<string | null>(null);
  const [restoredCartNotice, setRestoredCartNotice] = useState<string | null>(null);
  const submittingRef = useRef(false);

  const [activeOrderId, setActiveOrderId] = useState<string | null>(null);
  const [activeOrderRef, setActiveOrderRef] = useState<string | null>(null);
  const [activeOrder, setActiveOrder] = useState<OrderRecord | null>(null);
  const [activeBill, setActiveBill] = useState<BillRecord | null>(null);
  const [billUpiQrDataUrl, setBillUpiQrDataUrl] = useState('');
  const [billUtrInput, setBillUtrInput] = useState('');
  const [submittingBillUtr, setSubmittingBillUtr] = useState(false);
  const [billUtrNotice, setBillUtrNotice] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const [waiterCallOpen, setWaiterCallOpen] = useState(false);
  const [waiterCallFeedback, setWaiterCallFeedback] = useState<string | null>(null);
  const [sendingCall, setSendingCall] = useState(false);
  const [waiterCallCooldownSec, setWaiterCallCooldownSec] = useState(0);

  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewName, setReviewName] = useState('');
  const [reviewComment, setReviewComment] = useState('');
  const [reviewSubmitted, setReviewSubmitted] = useState(false);

  // Cooldown countdown to prevent duplicate waiter call spam
  useEffect(() => {
    if (waiterCallCooldownSec <= 0) return;
    const timer = window.setInterval(() => {
      setWaiterCallCooldownSec((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [waiterCallCooldownSec]);

  // Generate dynamic exact-amount Hotel UPI QR when a final bill exists and hotel configured a UPI ID
  useEffect(() => {
    let active = true;
    const upiId = (activeBill?.upiIdSnapshot || restaurant?.upiId || '').trim();
    if (!activeBill || !restaurant || activeBill.paymentStatus === 'Paid' || !upiId || !validateUpiId(upiId).valid) {
      setBillUpiQrDataUrl('');
      return;
    }
    const uri = buildUpiPaymentUri({
      upiId,
      payeeName: restaurant.name,
      amountInr: activeBill.grandTotalInr,
      transactionNote: `${activeBill.billNumber} Table ${activeBill.tableNumber}`,
    });
    if (!uri) {
      setBillUpiQrDataUrl('');
      return;
    }
    void QRCode.toDataURL(uri, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 240,
      color: { dark: '#0B1933', light: '#FFFFFF' },
    })
      .then((url) => {
        if (active) setBillUpiQrDataUrl(url);
      })
      .catch(() => {
        if (active) setBillUpiQrDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [activeBill, restaurant]);

  // Load restaurant, QR token, categories, and menu items (isolated strictly by tenantId)
  useEffect(() => {
    let active = true;
    async function loadMenu() {
      setLoading(true);
      setCartHydratedScope(null);
      setLoadError(null);
      setIsFallbackPreview(false);
      setIsApiMenu(false);
      setLogoFailed(false);

      try {
        let resolvedTenantId: string | null = null;
        let resolvedToken: QrToken | null = null;
        let resolvedRestaurant: Restaurant | null = null;

        const cleanSlug = restaurantSlug.trim().toLowerCase();
        const cleanTokenId = tokenId?.trim();

        // 0. Check DineOS isolated backend API first (Super-Admin-managed hotels)
        if (cleanSlug) {
          try {
            const apiUrl = cleanTokenId
              ? `/api/public/menu/${encodeURIComponent(cleanSlug)}/${encodeURIComponent(cleanTokenId)}`
              : `/api/public/menu/${encodeURIComponent(cleanSlug)}`;
            const apiRes = await fetch(apiUrl, { cache: 'no-store' });
            const apiJson = (await apiRes.json().catch(() => null)) as {
              found?: boolean;
              tokenInvalid?: boolean;
              error?: string;
              restaurant?: Restaurant;
              qrToken?: QrToken | null;
              categories?: MenuCategory[];
              menuItems?: MenuItem[];
            } | null;

            if (apiRes.ok && apiJson?.found && apiJson.restaurant) {
              if (!active) return;
              setRestaurant(apiJson.restaurant);
              setQrToken(apiJson.qrToken ?? null);
              setCategories(apiJson.categories || []);
              setMenuItems(apiJson.menuItems || []);
              setIsApiMenu(true);
              return;
            }
            if ((apiRes.status === 403 || apiJson?.tokenInvalid) && apiJson?.error) {
              if (active) setLoadError(apiJson.error);
              return;
            }
          } catch {
            // Fall through to Firestore public menu lookup
          }
        }

        // 1. Validate table token strictly when present in the QR URL
        if (cleanTokenId) {
          if (!/^[a-zA-Z0-9_-]{2,128}$/.test(cleanTokenId)) {
            if (active) {
              setLoadError(
                'Invalid table QR token format. Please scan the official QR code placed on your dining table.'
              );
            }
            return;
          }

          const tokenSnap = await getDoc(doc(db, 'qrTokens', cleanTokenId));
          if (tokenSnap.exists()) {
            const data = tokenSnap.data() as Omit<QrToken, 'id'>;
            if (!data.active) {
              if (active) {
                setLoadError(
                  `This QR code (Table ${data.tableNumber}) has been deactivated by the restaurant. Please ask your waiter for an updated table QR code.`
                );
              }
              return;
            }
            if (cleanSlug && data.restaurantSlug.toLowerCase() !== cleanSlug) {
              if (active) {
                setLoadError(
                  'This table QR code does not match the restaurant link. Please re-scan the QR code directly on your table.'
                );
              }
              return;
            }
            resolvedToken = { id: tokenSnap.id, ...data };
            resolvedTenantId = data.tenantId;
          } else {
            // Demo fallback previews are disabled in production (explicit dev/demo flag only)
            const demoTokenMatch = isDemoSeedingAllowedClient()
              ? DEMO_RESTAURANTS.find(
                  (d) =>
                    d.sampleTokenId === cleanTokenId &&
                    (!cleanSlug || d.slug === cleanSlug)
                )
              : undefined;
            if (demoTokenMatch) {
              const fallback = getFallbackPublicMenu(demoTokenMatch.tenantId);
              if (!active) return;
              setRestaurant(fallback.restaurant);
              setCategories(fallback.categories);
              setMenuItems(fallback.items);
              setQrToken({
                id: demoTokenMatch.sampleTokenId,
                tokenId: demoTokenMatch.sampleTokenId,
                tenantId: demoTokenMatch.tenantId,
                ownerUid: 'seed_owner',
                memberUids: ['seed_owner'],
                restaurantSlug: demoTokenMatch.slug,
                tableId: 'preview_table',
                tableNumber: demoTokenMatch.sampleTableNumber,
                active: true,
              });
              setIsFallbackPreview(true);
              return;
            }

            if (active) {
              setLoadError(
                'Invalid or expired table QR code. Please scan a valid table QR card or ask restaurant staff for assistance.'
              );
            }
            return;
          }
        }

        // 2. Resolve restaurant storefront (publicly readable only when status is active or trial)
        if (resolvedTenantId) {
          try {
            const restSnap = await getDoc(doc(db, 'restaurants', resolvedTenantId));
            if (restSnap.exists()) {
              resolvedRestaurant = {
                id: restSnap.id,
                ...(restSnap.data() as Omit<Restaurant, 'id'>),
              };
            }
          } catch {
            if (active) {
              setLoadError(
                'This restaurant’s digital menu is currently unavailable or paused. Please contact restaurant staff.'
              );
            }
            return;
          }
        } else if (cleanSlug) {
          const restQuery = await getDocs(
            query(
              collection(db, 'restaurants'),
              where('slug', '==', cleanSlug),
              where('status', 'in', ['active', 'trial'])
            )
          );
          if (!restQuery.empty) {
            const first = restQuery.docs[0];
            resolvedRestaurant = {
              id: first.id,
              ...(first.data() as Omit<Restaurant, 'id'>),
            };
            resolvedTenantId = resolvedRestaurant.tenantId;
          }
        }

        if (resolvedRestaurant && resolvedTenantId) {
          if (resolvedRestaurant.status === 'suspended') {
            if (active) {
              setLoadError(
                `${resolvedRestaurant.name}'s digital menu is temporarily paused. Please check with restaurant staff.`
              );
            }
            return;
          }

          const [catSnap, itemSnap] = await Promise.all([
            getDocs(
              query(
                collection(db, 'categories'),
                where('tenantId', '==', resolvedTenantId),
                where('isPublic', '==', true)
              )
            ),
            getDocs(
              query(
                collection(db, 'menuItems'),
                where('tenantId', '==', resolvedTenantId),
                where('isPublic', '==', true)
              )
            ),
          ]);

          if (!active) return;
          setRestaurant(resolvedRestaurant);
          setQrToken(resolvedToken);
          setCategories(
            catSnap.docs
              .map((d) => ({ id: d.id, ...(d.data() as Omit<MenuCategory, 'id'>) }))
              .filter((c) => c.isActive)
              .sort((a, b) => a.sortOrder - b.sortOrder)
          );
          setMenuItems(
            itemSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<MenuItem, 'id'>) }))
          );
        } else if (!cleanTokenId) {
          // Demo fallback previews are disabled in production (explicit dev/demo flag only)
          const demoMatch = isDemoSeedingAllowedClient()
            ? DEMO_RESTAURANTS.find((d) => d.slug === cleanSlug)
            : undefined;
          if (demoMatch) {
            const fallback = getFallbackPublicMenu(demoMatch.tenantId);
            if (!active) return;
            setRestaurant(fallback.restaurant);
            setCategories(fallback.categories);
            setMenuItems(fallback.items);
            setQrToken({
              id: demoMatch.sampleTokenId,
              tokenId: demoMatch.sampleTokenId,
              tenantId: demoMatch.tenantId,
              ownerUid: 'seed_owner',
              memberUids: ['seed_owner'],
              restaurantSlug: demoMatch.slug,
              tableId: 'preview_table',
              tableNumber: demoMatch.sampleTableNumber,
              active: true,
            });
            setIsFallbackPreview(true);
          } else if (active) {
            setLoadError(
              'Restaurant menu not found. Please verify the restaurant link or scan a valid table QR code.'
            );
          }
        } else if (active) {
          setLoadError(
            'This restaurant menu is no longer active. Please contact restaurant staff.'
          );
        }
      } catch (err) {
        if (!active) return;
        const msg = err instanceof Error ? err.message : '';
        if (msg.includes('Missing or insufficient permissions')) {
          setLoadError(
            'This restaurant’s digital menu is currently unavailable. Please ask restaurant staff for assistance.'
          );
        } else {
          setLoadError(msg || 'Unable to load restaurant menu.');
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadMenu();
    return () => {
      active = false;
    };
  }, [restaurantSlug, tokenId]);

  const currentPersistenceScope =
    restaurant && qrToken && !isFallbackPreview
      ? `${restaurant.slug.trim().toLowerCase()}::${qrToken.tokenId.trim()}`
      : null;

  // Hydrate device-scoped unsubmitted cart & separate submitted order reference once live menu loads
  useEffect(() => {
    if (loading || !restaurant || !qrToken || isFallbackPreview || !currentPersistenceScope) {
      return;
    }
    if (cartHydratedScope === currentPersistenceScope) {
      return;
    }

    // Remove any expired entries across the browser first
    purgeExpiredPersistedData();

    // 1. Restore customer's own submitted order reference (separate from unsubmitted cart & table token)
    const savedOrderRef = loadPersistedOrderRef(restaurant.slug, qrToken.tokenId);
    if (savedOrderRef) {
      setActiveOrderId(savedOrderRef.orderId);
      setActiveOrderRef(savedOrderRef.orderReference);
    } else {
      setActiveOrderId(null);
      setActiveOrderRef(null);
      setActiveOrder(null);
    }

    // 2. Restore unsubmitted cart strictly for this device + restaurant slug + table token
    const loadedCart = loadPersistedCart(restaurant.slug, qrToken.tokenId);
    if (loadedCart.status === 'expired') {
      setCart([]);
      setOrderNotes('');
      setDraftIdempotencyKey(null);
      setRestoredCartNotice('Your previous unsubmitted cart expired after 30 minutes of inactivity.');
    } else if (loadedCart.status === 'found' && loadedCart.cart) {
      const rehydrated = rehydrateCartFromLiveMenu(loadedCart.cart, menuItems);
      if (rehydrated.hasValidItems) {
        setCart(rehydrated.lines);
        setDraftIdempotencyKey(loadedCart.cart.draftIdempotencyKey);
        if (loadedCart.cart.orderNotes) {
          setOrderNotes(loadedCart.cart.orderNotes);
        }
        if (loadedCart.cart.customerName) {
          setCustomerName(loadedCart.cart.customerName);
        }
        const restoredItemCount = rehydrated.lines.reduce((sum, l) => sum + l.quantity, 0);
        const removedSuffix =
          rehydrated.removedUnavailableCount > 0
            ? ` (${rehydrated.removedUnavailableCount} unavailable ${
                rehydrated.removedUnavailableCount === 1 ? 'dish was' : 'dishes were'
              } removed)`
            : '';
        setRestoredCartNotice(
          `Restored your saved cart (${restoredItemCount} ${
            restoredItemCount === 1 ? 'item' : 'items'
          }) for Table ${qrToken.tableNumber}${removedSuffix}.`
        );
      } else {
        clearPersistedCart(restaurant.slug, qrToken.tokenId);
        setCart([]);
        setDraftIdempotencyKey(null);
        setRestoredCartNotice(
          'Your previous cart items are no longer available on the menu. Please select fresh dishes.'
        );
      }
    } else {
      // Fresh table / different restaurant scope: reset in-memory cart so carts never mix
      setCart([]);
      setOrderNotes('');
      setDraftIdempotencyKey(null);
      setRestoredCartNotice(null);
    }

    setCartHydratedScope(currentPersistenceScope);
  }, [loading, restaurant, qrToken, menuItems, isFallbackPreview, currentPersistenceScope, cartHydratedScope]);

  // Automatically save unsubmitted cart changes to persistent device storage (never storing prices)
  useEffect(() => {
    if (
      !restaurant ||
      !qrToken ||
      isFallbackPreview ||
      !currentPersistenceScope ||
      cartHydratedScope !== currentPersistenceScope
    ) {
      return;
    }

    if (cart.length === 0) {
      clearPersistedCart(restaurant.slug, qrToken.tokenId);
      if (draftIdempotencyKey) {
        setDraftIdempotencyKey(null);
      }
      return;
    }

    const activeKey =
      draftIdempotencyKey || generateDraftIdempotencyKey(restaurant.slug, qrToken.tokenId);
    if (activeKey !== draftIdempotencyKey) {
      setDraftIdempotencyKey(activeKey);
    }

    savePersistedCart({
      restaurantSlug: restaurant.slug,
      tableToken: qrToken.tokenId,
      draftIdempotencyKey: activeKey,
      items: cart.map((line) => ({
        dishId: line.menuItem.id,
        quantity: line.quantity,
        variantName: line.variantName,
        addonNames: line.addonNames,
        instructions: line.instructions,
      })),
      orderNotes,
      customerName,
    });
  }, [
    cart,
    orderNotes,
    customerName,
    draftIdempotencyKey,
    restaurant,
    qrToken,
    isFallbackPreview,
    currentPersistenceScope,
    cartHydratedScope,
  ]);

  // Automatically reset unsubmitted cart if 30 minutes elapse while the page stays open or backgrounded
  useEffect(() => {
    if (!restaurant || !qrToken || isFallbackPreview || cart.length === 0) return;
    const checkExpiry = () => {
      const check = loadPersistedCart(restaurant.slug, qrToken.tokenId);
      if (check.status === 'expired') {
        setCart([]);
        setOrderNotes('');
        setDraftIdempotencyKey(null);
        setCartOpen(false);
        setRestoredCartNotice('Your previous unsubmitted cart expired after 30 minutes of inactivity.');
      }
    };
    const timer = window.setInterval(checkExpiry, 30_000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        checkExpiry();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', checkExpiry);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', checkExpiry);
    };
  }, [restaurant, qrToken, isFallbackPreview, cart.length]);

  // Real-time live order status listener (API polling with secure orderReference for DineOS backend hotels; Firestore onSnapshot for legacy hotels)
  useEffect(() => {
    if (!activeOrderId || isFallbackPreview) return;

    if (isApiMenu) {
      if (!qrToken?.tokenId || !activeOrderRef) return;
      let active = true;
      const pollOrder = async () => {
        try {
          const qs = `?token=${encodeURIComponent(qrToken.tokenId)}&ref=${encodeURIComponent(
            activeOrderRef
          )}`;
          const res = await fetch(`/api/public/orders/${encodeURIComponent(activeOrderId)}${qs}`, {
            headers: { 'X-Order-Ref': activeOrderRef },
            cache: 'no-store',
          });
          if (res.status === 404 && active && restaurant) {
            clearPersistedOrderRef(restaurant.slug, qrToken.tokenId);
            setActiveOrderId(null);
            setActiveOrderRef(null);
            setActiveOrder(null);
            setActiveBill(null);
            return;
          }
          if (!res.ok) return;
          const data = (await res.json()) as {
            ok?: boolean;
            order?: OrderRecord;
            bill?: BillRecord | null;
            id?: string;
          };
          const resolvedOrder = data.order || (data.id ? (data as unknown as OrderRecord) : null);
          if (active && resolvedOrder) {
            setActiveOrder(resolvedOrder);
            if ('bill' in data) {
              setActiveBill(data.bill || null);
            }
          }
        } catch {
          // Transient poll error
        }
      };
      void pollOrder();
      const timer = window.setInterval(() => void pollOrder(), 4000);
      return () => {
        active = false;
        window.clearInterval(timer);
      };
    }

    const unsub = onSnapshot(
      doc(db, 'orders', activeOrderId),
      (snap) => {
        if (snap.exists()) {
          setActiveOrder({ id: snap.id, ...(snap.data() as Omit<OrderRecord, 'id'>) });
        }
      },
      (err) => {
        console.error('Live order tracking error:', err);
      }
    );
    return () => unsub();
  }, [activeOrderId, activeOrderRef, isFallbackPreview, isApiMenu, qrToken?.tokenId, restaurant]);

  const publishedMenuItems = useMemo(
    () => menuItems.filter((item) => !item.isDraft && item.isActive !== false && item.priceInr > 0),
    [menuItems]
  );

  const visibleCategories = useMemo(() => {
    const activeCatIds = new Set(publishedMenuItems.map((i) => i.categoryId));
    return categories.filter((c) => activeCatIds.has(c.id));
  }, [categories, publishedMenuItems]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return publishedMenuItems.filter((item) => {
      if (selectedCategoryId !== 'all' && item.categoryId !== selectedCategoryId) return false;
      if (dietaryFilter === 'veg' && item.dietaryType !== 'veg') return false;
      if (dietaryFilter === 'non_veg' && item.dietaryType === 'veg') return false;
      if (q && !item.name.toLowerCase().includes(q) && !item.description.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [publishedMenuItems, searchQuery, dietaryFilter, selectedCategoryId]);

  const groupedFilteredItems = useMemo(() => {
    if (selectedCategoryId !== 'all' || visibleCategories.length === 0) {
      return [{ id: 'filtered', name: '', description: '', items: filteredItems }];
    }
    const groups: Array<{ id: string; name: string; description?: string; items: MenuItem[] }> = [];
    const seenIds = new Set<string>();
    for (const cat of visibleCategories) {
      const catItems = filteredItems.filter((i) => i.categoryId === cat.id);
      if (catItems.length > 0) {
        groups.push({ id: cat.id, name: cat.name, description: cat.description, items: catItems });
        catItems.forEach((i) => seenIds.add(i.id));
      }
    }
    const uncategorized = filteredItems.filter((i) => !seenIds.has(i.id));
    if (uncategorized.length > 0) {
      groups.push({ id: 'other', name: 'More Dishes', items: uncategorized });
    }
    return groups;
  }, [filteredItems, visibleCategories, selectedCategoryId]);

  const cartTotals = useMemo(() => {
    if (!restaurant || cart.length === 0) return null;
    return calculateValidatedOrderTotals(
      cart.map((c) => ({
        menuItemId: c.menuItem.id,
        quantity: c.quantity,
        variantName: c.variantName,
        addonNames: c.addonNames,
        instructions: c.instructions,
      })),
      menuItems,
      {
        cgstPct: restaurant.cgstPct,
        sgstPct: restaurant.sgstPct,
        serviceChargePct: restaurant.serviceChargePct,
      }
    );
  }, [cart, menuItems, restaurant]);

  const totalItemCount = cart.reduce((acc, item) => acc + item.quantity, 0);

  const openCustomizeModal = (item: MenuItem) => {
    if (!item.isAvailable) return;
    setCustomizingItem(item);
    setDraftVariant(item.variants[0]?.name || '');
    setDraftAddons([]);
    setDraftQty(1);
    setDraftNote('');
  };

  const openCustomizeOrAdd = (item: MenuItem) => {
    if (!item.isAvailable) return;
    if (item.variants.length > 0 || item.addons.length > 0) {
      openCustomizeModal(item);
      return;
    }
    addToCart(item, undefined, [], '', 1);
  };

  const addToCart = (
    item: MenuItem,
    variantName: string | undefined,
    addonNames: string[],
    instructions: string,
    quantityToAdd = 1
  ) => {
    const cleanNote = instructions.trim().slice(0, 200);
    const qty = Math.max(1, Math.min(20, Math.floor(quantityToAdd)));
    const key = buildCartLineKey(item.id, variantName, addonNames, cleanNote);
    setCart((prev) => {
      const existing = prev.find((c) => c.key === key);
      if (existing) {
        return prev.map((c) => (c.key === key ? { ...c, quantity: Math.min(20, c.quantity + qty) } : c));
      }
      return [
        ...prev,
        { key, menuItem: item, quantity: qty, variantName, addonNames, instructions: cleanNote || undefined },
      ];
    });
    setRestoredCartNotice(null);
    setCustomizingItem(null);
  };

  const handleClearCart = () => {
    if (restaurant && qrToken) {
      clearPersistedCart(restaurant.slug, qrToken.tokenId);
    }
    setCart([]);
    setOrderNotes('');
    setDraftIdempotencyKey(null);
    setRestoredCartNotice(null);
    setOrderError(null);
    setCartOpen(false);
  };

  const updateCartQty = (key: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((line) => (line.key === key ? { ...line, quantity: Math.min(20, line.quantity + delta) } : line))
        .filter((line) => line.quantity > 0)
    );
  };

  const updateCartItemNote = (key: string, note: string) => {
    const trimmed = note.slice(0, 200);
    setCart((prev) =>
      prev.map((line) =>
        line.key === key ? { ...line, instructions: trimmed || undefined } : line
      )
    );
  };

  const adjustSimpleItemQty = (item: MenuItem, delta: number) => {
    const simpleKey = buildCartLineKey(item.id, undefined, [], '');
    const matchingSimple = cart.find((c) => c.key === simpleKey);
    if (matchingSimple) {
      updateCartQty(simpleKey, delta);
      return;
    }
    if (delta > 0) {
      openCustomizeOrAdd(item);
      return;
    }
    const lastForItem = [...cart].reverse().find((c) => c.menuItem.id === item.id);
    if (lastForItem) {
      updateCartQty(lastForItem.key, delta);
    }
  };

  const canOrderOnline = restaurant ? hasPlanFeature(restaurant.planId, 'qr_ordering') : false;

  const handlePlaceOrder = async () => {
    if (!restaurant || cart.length === 0 || submittingRef.current) return;
    setOrderError(null);
    if (customerName.trim().length < 2) {
      setOrderError('Please enter your name so our waiter can serve your table.');
      return;
    }
    if (isFallbackPreview) {
      setOrderError(
        'This built-in demo menu is in preview mode until the Super Admin initializes demo data in Firestore.'
      );
      return;
    }
    if (!qrToken) {
      setOrderError(
        'To place a table order, please scan the unique QR code placed on your dining table so the kitchen knows which table to serve.'
      );
      return;
    }

    submittingRef.current = true;
    setPlacingOrder(true);
    const idempotencyKey =
      draftIdempotencyKey || generateDraftIdempotencyKey(restaurant.slug, qrToken.tokenId);
    const customerSessionId = getOrCreateCustomerDeviceSessionId();

    try {
      // DineOS isolated backend API order submission (derives tenantId, tableId & live prices strictly on server)
      if (isApiMenu) {
        const res = await fetch('/api/public/orders', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            restaurantSlug: restaurant.slug,
            tokenId: qrToken.tokenId,
            customerSessionId,
            customerName: customerName.trim().slice(0, 80),
            notes: orderNotes.trim().slice(0, 300),
            idempotencyKey,
            requestedItems: cart.map((c) => ({
              menuItemId: c.menuItem.id,
              quantity: c.quantity,
              variantName: c.variantName,
              addonNames: c.addonNames,
              instructions: c.instructions,
            })),
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          order?: OrderRecord;
          orderReference?: string;
          id?: string;
          error?: string;
        };
        const createdOrder = data.order || (data.id ? (data as unknown as OrderRecord) : null);
        if (!res.ok || data.ok === false || !createdOrder) {
          setOrderError(data.error || 'Unable to place your order. Please try again.');
          return;
        }
        const orderRef = data.orderReference || `ordref_${createdOrder.id}`;
        // Clear saved pending cart immediately so submitted cart is NEVER restored as a pending cart
        clearPersistedCart(restaurant.slug, qrToken.tokenId);
        // Save customer's own separate order confirmation reference for refresh / re-scan tracking
        savePersistedOrderRef({
          restaurantSlug: restaurant.slug,
          tableToken: qrToken.tokenId,
          orderId: createdOrder.id,
          orderNumber: createdOrder.orderNumber,
          orderReference: orderRef,
        });
        setActiveOrderId(createdOrder.id);
        setActiveOrderRef(orderRef);
        setActiveOrder(createdOrder);
        setCart([]);
        setOrderNotes('');
        setDraftIdempotencyKey(null);
        setRestoredCartNotice(null);
        setCartOpen(false);
        return;
      }

      // 1. Validate availability, prices & taxes on the Node.js server API
      const valRes = await fetch('/api/orders/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenantId: restaurant.tenantId,
          tableId: qrToken.tableId,
          idempotencyKey,
          requestedItems: cart.map((c) => ({
            menuItemId: c.menuItem.id,
            quantity: c.quantity,
            variantName: c.variantName,
            addonNames: c.addonNames,
            instructions: c.instructions,
          })),
          catalogItems: menuItems,
          taxConfig: {
            cgstPct: restaurant.cgstPct,
            sgstPct: restaurant.sgstPct,
            serviceChargePct: restaurant.serviceChargePct,
          },
        }),
      });

      const rawText = await valRes.text();
      let validated: {
        valid: boolean;
        error?: string;
        itemsSummary: OrderRecord['itemsSummary'];
        subtotalInr: number;
        discountInr: number;
        cgstInr: number;
        sgstInr: number;
        serviceChargeInr: number;
        totalInr: number;
      } | null = null;
      try {
        validated = JSON.parse(rawText);
      } catch {
        validated = null;
      }

      if (!valRes.ok || !validated || !validated.valid) {
        setOrderError(validated?.error || 'Unable to validate order items with the server. Please try again.');
        setPlacingOrder(false);
        return;
      }

      // 2. Atomic Firestore write for order + orderItems
      const orderId = `ord_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
      const orderNumber = `ROS-${restaurant.slug.slice(0, 2).toUpperCase()}-${String(
        Math.floor(1000 + Math.random() * 9000)
      )}`;

      const batch = writeBatch(db);
      batch.set(doc(db, 'orders', orderId), {
        orderNumber,
        tenantId: restaurant.tenantId,
        ownerUid: restaurant.ownerUid,
        memberUids: restaurant.memberUids,
        tableId: qrToken.tableId,
        tableNumber: qrToken.tableNumber,
        qrTokenId: qrToken.tokenId,
        idempotencyKey,
        orderSource: 'qr',
        status: 'Pending',
        paymentStatus: 'Unpaid',
        paymentMethod: 'Unassigned',
        customerName: customerName.trim().slice(0, 80),
        ...(orderNotes.trim() ? { notes: orderNotes.trim().slice(0, 300) } : {}),
        itemsSummary: validated.itemsSummary,
        subtotalInr: validated.subtotalInr,
        discountInr: validated.discountInr,
        cgstInr: validated.cgstInr,
        sgstInr: validated.sgstInr,
        serviceChargeInr: validated.serviceChargeInr,
        totalInr: validated.totalInr,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      validated.itemsSummary.forEach((line, idx) => {
        batch.set(doc(db, 'orderItems', `oi_${orderId}_${idx + 1}`), {
          orderId,
          tenantId: restaurant.tenantId,
          ownerUid: restaurant.ownerUid,
          memberUids: restaurant.memberUids,
          menuItemId: line.menuItemId,
          name: line.name,
          dietaryType: line.dietaryType,
          ...(line.variantName ? { variantName: line.variantName } : {}),
          addonNames: line.addonNames,
          quantity: line.quantity,
          unitPriceInr: line.unitPriceInr,
          lineTotalInr: line.lineTotalInr,
          prepStatus: 'Pending',
          ...(line.instructions ? { instructions: line.instructions } : {}),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });

      await batch.commit();
      const firestoreOrderRef = `fsref_${orderId}`;
      clearPersistedCart(restaurant.slug, qrToken.tokenId);
      savePersistedOrderRef({
        restaurantSlug: restaurant.slug,
        tableToken: qrToken.tokenId,
        orderId,
        orderNumber,
        orderReference: firestoreOrderRef,
      });
      setActiveOrderId(orderId);
      setActiveOrderRef(firestoreOrderRef);
      setCart([]);
      setOrderNotes('');
      setDraftIdempotencyKey(null);
      setRestoredCartNotice(null);
      setCartOpen(false);
    } catch (err) {
      if (err instanceof Error && err.message.includes('Missing or insufficient permissions')) {
        console.error('Firestore QR order error:', {
          operationType: OperationType.CREATE,
          path: 'orders',
          error: err.message,
        });
        setOrderError(
          'Unable to place order right now — this table QR code may be inactive or the restaurant is temporarily paused. Please alert your server.'
        );
      } else {
        setOrderError(err instanceof Error ? err.message : 'Unable to submit order.');
      }
    } finally {
      submittingRef.current = false;
      setPlacingOrder(false);
    }
  };

  const handleSendWaiterCall = async (reason: WaiterCallReason) => {
    if (!restaurant || !qrToken) return;
    if (waiterCallCooldownSec > 0) {
      setWaiterCallFeedback(
        `Waiter has been notified. Please wait ${waiterCallCooldownSec}s before sending another request.`
      );
      return;
    }
    if (isFallbackPreview) {
      setWaiterCallFeedback('Sign in as Super Admin once to initialize live waiter alerts in Firestore.');
      return;
    }
    setSendingCall(true);
    setWaiterCallFeedback(null);
    const callId = `wc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    try {
      if (isApiMenu) {
        const res = await fetch('/api/public/waiter-calls', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            restaurantSlug: restaurant.slug,
            tokenId: qrToken.tokenId,
            reason,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          waiterCall?: { id?: string };
          error?: string;
        };
        if (!res.ok || data.ok === false) {
          setWaiterCallFeedback(data.error || 'Unable to notify waiter right now.');
          return;
        }
        setWaiterCallCooldownSec(25);
        setWaiterCallFeedback(
          `Waiter has been notified. (${reason} · Table ${qrToken.tableNumber})`
        );
        return;
      }

      await setDoc(doc(db, 'waiterCalls', callId), {
        tenantId: restaurant.tenantId,
        ownerUid: restaurant.ownerUid,
        memberUids: restaurant.memberUids,
        tableId: qrToken.tableId,
        tableNumber: qrToken.tableNumber,
        qrTokenId: qrToken.tokenId,
        reason,
        status: 'Open',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setWaiterCallCooldownSec(25);
      setWaiterCallFeedback(`Waiter has been notified. (${reason} · Table ${qrToken.tableNumber})`);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `waiterCalls/${callId}`);
    } finally {
      setSendingCall(false);
    }
  };

  const handleSubmitBillPaymentProof = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrder || !activeBill || !qrToken || !activeOrderRef) return;
    const cleanUtr = billUtrInput.trim();
    if (cleanUtr.length < 6 || cleanUtr.length > 80) {
      setBillUtrNotice({
        type: 'error',
        text: 'Please enter a valid UPI Transaction ID / UTR (6 to 80 characters).',
      });
      return;
    }
    setSubmittingBillUtr(true);
    setBillUtrNotice(null);
    try {
      const res = await fetch(
        `/api/public/orders/${encodeURIComponent(activeOrder.id)}/payment-proof`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tokenId: qrToken.tokenId,
            orderReference: activeOrderRef,
            upiTransactionId: cleanUtr,
          }),
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        bill?: BillRecord;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.bill) {
        throw new Error(data.error || 'Unable to submit payment reference.');
      }
      setActiveBill(data.bill);
      setBillUtrInput('');
      setBillUtrNotice({
        type: 'success',
        text: 'Payment reference submitted (Pending Verification). The restaurant will confirm once credited.',
      });
    } catch (err) {
      setBillUtrNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to submit payment reference.',
      });
    } finally {
      setSubmittingBillUtr(false);
    }
  };

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restaurant || isFallbackPreview) return;
    if (reviewName.trim().length < 2) return;
    const revId = `rev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    try {
      await setDoc(doc(db, 'reviews', revId), {
        tenantId: restaurant.tenantId,
        ownerUid: restaurant.ownerUid,
        memberUids: restaurant.memberUids,
        ...(activeOrderId ? { orderId: activeOrderId } : {}),
        ...(qrToken?.tableNumber ? { tableNumber: qrToken.tableNumber } : {}),
        customerName: reviewName.trim().slice(0, 80),
        rating: reviewRating,
        comment: reviewComment.trim().slice(0, 500),
        isPublic: true,
        createdAt: serverTimestamp(),
      });
      setReviewSubmitted(true);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `reviews/${revId}`);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="text-center">
          <div className="w-8 h-8 border-2 border-[#0B1933] border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          <p className="text-sm font-medium text-slate-600">Loading digital menu...</p>
        </div>
      </div>
    );
  }

  if (loadError || !restaurant) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-8 text-center">
          <h2 className="font-display text-lg font-bold text-[#0B1933] mb-2">
            Menu Unavailable
          </h2>
          <p className="text-sm text-slate-600 mb-6">
            {loadError || 'Unable to locate this restaurant table QR code.'}
          </p>
          <button
            type="button"
            onClick={onExit}
            className="px-4 py-2 text-sm font-semibold bg-[#141110] text-white rounded-lg"
          >
            Return to DineOS
          </button>
        </div>
      </div>
    );
  }

  const safeGoogleMapsUrl = validateExternalHttpUrl(
    restaurant.googleMapsUrl || '',
    'google_maps'
  ).normalizedUrl;
  const safeGoogleReviewUrl = validateExternalHttpUrl(
    restaurant.googleReviewUrl || '',
    'google_review'
  ).normalizedUrl;
  const showRateExperienceCard = Boolean(
    activeBill || (activeOrder && ['Served', 'Completed'].includes(activeOrder.status))
  );

  return (
    <div className="min-h-screen bg-[#F8F5F0] pb-28">
      {/* Compact Sticky Mobile-First Top Bar (<15% mobile height) */}
      <header className="sticky top-0 z-30 bg-[#141110] text-white border-b border-white/10">
        <div className="max-w-3xl mx-auto px-4 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={onExit}
              className="p-1.5 rounded-lg hover:bg-white/10 transition-colors shrink-0"
              aria-label="Back to DineOS"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            {restaurant.logoUrl && !logoFailed ? (
              <img
                src={restaurant.logoUrl}
                alt={`${restaurant.name} logo`}
                referrerPolicy="no-referrer"
                onError={() => setLogoFailed(true)}
                className="w-8 h-8 rounded-lg object-cover bg-white/10 border border-white/15 shrink-0"
              />
            ) : (
              <div className="w-8 h-8 rounded-lg bg-cyan-500/20 border border-cyan-400/30 flex items-center justify-center text-cyan-200 font-display font-bold text-xs shrink-0">
                {restaurant.name.slice(0, 2).toUpperCase()}
              </div>
            )}
            <div className="min-w-0">
              <p className="font-display text-sm font-bold truncate">{restaurant.name}</p>
              <p className="text-[11px] text-cyan-300 font-mono truncate">
                {qrToken ? `Table ${qrToken.tableNumber}` : 'Digital Menu'} · INR
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="inline-flex items-center gap-1 bg-white/10 rounded-md px-2 py-1">
              <Globe className="w-3 h-3 text-cyan-300" />
              <select
                value={locale}
                onChange={(e) => setLocale(e.target.value as SupportedLocale)}
                aria-label="Language"
                className="bg-transparent text-xs font-medium text-white focus:outline-none"
              >
                {(['en', 'mr', 'hi'] as SupportedLocale[]).map((loc) => (
                  <option key={loc} value={loc} className="text-slate-900">
                    {LOCALE_LABELS[loc]}
                  </option>
                ))}
              </select>
            </div>

            {qrToken && hasPlanFeature(restaurant.planId, 'waiter_calls') && (
              <button
                type="button"
                onClick={() => {
                  setWaiterCallFeedback(null);
                  setWaiterCallOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold bg-cyan-500 text-[#071226] rounded-md hover:bg-cyan-400 whitespace-nowrap"
              >
                <BellRing className="w-3.5 h-3.5" />
                {t.callWaiter}
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-4 pt-5 space-y-5">
        {/* Restaurant Header Info with Logo */}
        <section className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div className="flex items-start gap-3.5 min-w-0">
              {restaurant.logoUrl && !logoFailed ? (
                <img
                  src={restaurant.logoUrl}
                  alt={`${restaurant.name} logo`}
                  referrerPolicy="no-referrer"
                  onError={() => setLogoFailed(true)}
                  className="w-14 h-14 rounded-xl object-cover border border-slate-200 shrink-0 bg-slate-50"
                />
              ) : (
                <div className="w-14 h-14 rounded-xl bg-[#0B1933] text-white flex flex-col items-center justify-center shrink-0">
                  <Store className="w-5 h-5 text-cyan-300" />
                  <span className="text-[10px] font-bold tracking-wider mt-0.5">
                    {restaurant.name.slice(0, 2).toUpperCase()}
                  </span>
                </div>
              )}
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h1 className="font-display text-2xl font-bold text-[#0B1933]">
                    {restaurant.name}
                  </h1>
                  {qrToken && (
                    <span className="text-xs font-mono font-semibold text-cyan-800 bg-cyan-50 border border-cyan-200 px-2 py-0.5 rounded-md">
                      Table {qrToken.tableNumber}
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-500 mt-1 flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 shrink-0" />
                  <span>{restaurant.address}</span>
                </p>
                <p className="text-xs text-slate-500 mt-1 flex items-center gap-3 flex-wrap">
                  <span className="inline-flex items-center gap-1">
                    <Phone className="w-3.5 h-3.5" />
                    {restaurant.phone}
                  </span>
                  <span>·</span>
                  <span className="inline-flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5" />
                    {restaurant.openingHours}
                  </span>
                </p>
                {(safeGoogleMapsUrl || safeGoogleReviewUrl) && (
                  <div className="mt-2 flex flex-wrap items-center gap-3 text-xs">
                    {safeGoogleMapsUrl && (
                      <a
                        href={safeGoogleMapsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-medium text-cyan-800 hover:underline"
                      >
                        <MapPin className="w-3.5 h-3.5" />
                        View on Google Maps
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                    {safeGoogleReviewUrl && (
                      <a
                        href={safeGoogleReviewUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-medium text-amber-800 hover:underline"
                      >
                        <Star className="w-3.5 h-3.5 text-amber-500" />
                        Google Reviews
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Guest Wi-Fi strictly shown ONLY if owner enabled it */}
            {restaurant.wifiEnabled && restaurant.wifiSsid && (
              <div className="bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5 text-xs shrink-0">
                <p className="font-semibold text-[#0B1933] flex items-center gap-1.5 mb-1">
                  <Wifi className="w-3.5 h-3.5 text-cyan-700" />
                  {t.wifiAvailable}
                </p>
                <p className="font-mono text-slate-700">SSID: {restaurant.wifiSsid}</p>
                {restaurant.wifiPassword && (
                  <p className="font-mono text-slate-500">Pass: {restaurant.wifiPassword}</p>
                )}
              </div>
            )}
          </div>

          {!qrToken && !isFallbackPreview && (
            <div className="mt-4 pt-3 border-t border-slate-100 text-xs text-slate-600">
              Viewing general restaurant menu. Scan the QR standee on your dining table to place an order directly to your table.
            </div>
          )}
        </section>

        {/* Restored Cart / Auto-Expiry Banner */}
        {restoredCartNotice && (
          <section className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2.5 text-xs text-amber-950 min-w-0">
              <RotateCcw className="w-4 h-4 text-amber-700 shrink-0" />
              <span className="font-medium">{restoredCartNotice}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {cart.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => setCartOpen(true)}
                    className="px-2.5 py-1 text-xs font-semibold bg-[#0B1933] text-white rounded-md hover:bg-[#12264A]"
                  >
                    Review Cart
                  </button>
                  <button
                    type="button"
                    onClick={handleClearCart}
                    className="px-2.5 py-1 text-xs font-semibold text-red-700 border border-red-200 bg-white rounded-md hover:bg-red-50"
                  >
                    Clear Cart
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => setRestoredCartNotice(null)}
                className="p-1 text-amber-700 hover:text-amber-950"
                aria-label="Dismiss cart notice"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </section>
        )}

        {/* Live Order Tracking Banner */}
        {activeOrder && (
          <section className="bg-[#0B1933] text-white rounded-xl p-5">
            <div className="flex items-start justify-between gap-3 mb-3">
              <div>
                <p className="text-xs font-mono text-cyan-300">
                  {t.orderConfirmed} · {activeOrder.orderNumber} · ID: {activeOrder.id}
                </p>
                <h2 className="font-display text-lg font-bold mt-0.5">
                  {t.liveOrderStatus}: {activeOrder.status}
                </h2>
              </div>
              <span className="text-xs font-mono text-slate-300">
                {formatIstTime(activeOrder.createdAt)}
              </span>
            </div>

            {/* Progress Steps */}
            <div className="grid grid-cols-5 gap-1.5 mb-4">
              {(['Pending', 'Accepted', 'Preparing', 'Ready', 'Served'] as const).map((stepName) => {
                const orderRank = ['Pending', 'Accepted', 'Preparing', 'Ready', 'Served', 'Completed'];
                const currentIdx = orderRank.indexOf(activeOrder.status);
                const stepIdx = orderRank.indexOf(stepName);
                const reached = currentIdx >= stepIdx && currentIdx !== -1;
                return (
                  <div key={stepName}>
                    <div
                      className={`h-1.5 rounded-full mb-1 ${
                        reached ? 'bg-cyan-400' : 'bg-white/20'
                      }`}
                    />
                    <p
                      className={`text-[10px] font-medium truncate ${
                        reached ? 'text-white' : 'text-slate-400'
                      }`}
                    >
                      {stepName}
                    </p>
                  </div>
                );
              })}
            </div>

            <div className="border-t border-white/15 pt-3 flex items-center justify-between gap-2 text-xs flex-wrap">
              <span>
                {t.billSummary}: <strong className="font-mono">{formatInr(activeOrder.totalInr)}</strong> (incl. GST)
              </span>
              <div className="flex items-center gap-3">
                {qrToken && hasPlanFeature(restaurant.planId, 'waiter_calls') && (
                  <button
                    type="button"
                    onClick={() => handleSendWaiterCall('Request Bill')}
                    className="text-cyan-300 font-semibold hover:underline"
                  >
                    {t.requestBill}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setReviewOpen(true)}
                  className="text-white font-semibold hover:underline"
                >
                  Rate Meal
                </button>
                {['Completed', 'Cancelled', 'Rejected'].includes(activeOrder.status) && (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveOrderId(null);
                      setActiveOrderRef(null);
                      setActiveOrder(null);
                      setActiveBill(null);
                      if (qrToken) {
                        clearPersistedOrderRef(restaurant.slug, qrToken.tokenId);
                      }
                    }}
                    className="text-slate-300 hover:text-white underline"
                  >
                    Dismiss
                  </button>
                )}
              </div>
            </div>
          </section>
        )}

        {/* FINAL BILL & HOTEL UPI PAYMENT CARD */}
        {activeBill && (
          <section className="bg-white border-2 border-[#0B1933]/15 rounded-xl p-5 space-y-4 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-dashed border-slate-300 pb-3">
              <div>
                <p className="text-[11px] font-mono font-semibold text-cyan-800 uppercase tracking-wider">
                  Final Tax Bill · {activeBill.billNumber}
                </p>
                <h2 className="font-display text-lg font-bold text-[#0B1933]">
                  {activeBill.restaurantName}
                </h2>
                <p className="text-xs text-slate-500">
                  {activeBill.restaurantAddress} · Table {activeBill.tableNumber} ·{' '}
                  {formatIstDateTime(activeBill.generatedAtIso)}
                </p>
              </div>
              <StatusText status={activeBill.paymentStatus} />
            </div>

            <div className="space-y-1.5 text-xs">
              {activeBill.items.map((line, i) => (
                <div key={i} className="flex justify-between gap-2 text-slate-700">
                  <span>
                    {line.quantity} × {line.name}
                    {line.variantName ? ` (${line.variantName})` : ''}
                  </span>
                  <span className="font-mono font-medium text-slate-900 tabular-nums">
                    {formatInr(line.lineTotalInr)}
                  </span>
                </div>
              ))}
            </div>

            <div className="border-t border-dashed border-slate-300 pt-3 space-y-1 text-xs">
              <div className="flex justify-between text-slate-600">
                <span>Subtotal</span>
                <span className="font-mono tabular-nums">{formatInr(activeBill.subtotalInr)}</span>
              </div>
              {activeBill.discountInr > 0 && (
                <div className="flex justify-between text-emerald-700">
                  <span>Discount</span>
                  <span className="font-mono tabular-nums">− {formatInr(activeBill.discountInr)}</span>
                </div>
              )}
              {activeBill.cgstInr > 0 && (
                <div className="flex justify-between text-slate-600">
                  <span>CGST ({activeBill.cgstPct}%)</span>
                  <span className="font-mono tabular-nums">{formatInr(activeBill.cgstInr)}</span>
                </div>
              )}
              {activeBill.sgstInr > 0 && (
                <div className="flex justify-between text-slate-600">
                  <span>SGST ({activeBill.sgstPct}%)</span>
                  <span className="font-mono tabular-nums">{formatInr(activeBill.sgstInr)}</span>
                </div>
              )}
              {activeBill.serviceChargeInr > 0 && (
                <div className="flex justify-between text-slate-600">
                  <span>Service Charge ({activeBill.serviceChargePct}%)</span>
                  <span className="font-mono tabular-nums">
                    {formatInr(activeBill.serviceChargeInr)}
                  </span>
                </div>
              )}
              <div className="flex justify-between text-base font-bold text-[#0B1933] pt-2 border-t border-slate-200">
                <span>Grand Total</span>
                <span className="font-mono tabular-nums">
                  {formatInr(activeBill.grandTotalInr)}
                </span>
              </div>
            </div>

            {activeBill.paymentStatus === 'Paid' ? (
              <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>
                  Payment Confirmed ({activeBill.paymentMethod || 'Verified'}). Thank you for dining with {activeBill.restaurantName}!
                </span>
              </div>
            ) : (
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                {(billUpiQrDataUrl || activeBill.upiQrImageUrlSnapshot || restaurant.upiQrImageUrl || activeBill.upiIdSnapshot || restaurant.upiId) && (
                  <div className="text-center space-y-2">
                    <p className="text-xs font-semibold text-[#0B1933] flex items-center justify-center gap-1.5">
                      <QrCode className="w-4 h-4 text-cyan-700" />
                      Scan &amp; Pay {formatInr(activeBill.grandTotalInr)} via UPI
                    </p>
                    {(billUpiQrDataUrl || activeBill.upiQrImageUrlSnapshot || restaurant.upiQrImageUrl) && (
                      <img
                        src={
                          billUpiQrDataUrl ||
                          activeBill.upiQrImageUrlSnapshot ||
                          restaurant.upiQrImageUrl
                        }
                        alt={`${restaurant.name} UPI Payment QR`}
                        className="w-40 h-40 mx-auto object-contain bg-white border border-slate-200 rounded-lg p-1.5"
                      />
                    )}
                    {(activeBill.upiIdSnapshot || restaurant.upiId) && (
                      <p className="text-xs font-mono font-semibold text-slate-800">
                        UPI ID: {activeBill.upiIdSnapshot || restaurant.upiId}
                      </p>
                    )}
                  </div>
                )}

                {activeBill.paymentStatus === 'Pending Verification' ? (
                  <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-950">
                    <p className="font-semibold">Payment Pending Verification</p>
                    <p className="mt-0.5">
                      Submitted Reference:{' '}
                      <span className="font-mono font-bold">
                        {activeBill.customerSubmittedUtr}
                      </span>
                      . Restaurant staff will verify receipt and confirm your bill shortly.
                    </p>
                  </div>
                ) : (
                  <form onSubmit={handleSubmitBillPaymentProof} className="space-y-2 pt-2 border-t border-slate-200">
                    <label className="block text-xs font-semibold text-slate-700">
                      Paid via UPI? Enter Transaction ID / UTR for Staff Verification
                    </label>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        required
                        minLength={4}
                        value={billUtrInput}
                        onChange={(e) => setBillUtrInput(e.target.value)}
                        placeholder="e.g. UTR412890112233"
                        className="flex-1 px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                      />
                      <button
                        type="submit"
                        disabled={submittingBillUtr}
                        className="px-4 py-2 text-xs font-semibold bg-[#0B1933] text-white rounded-lg hover:bg-[#12264A] disabled:opacity-50 whitespace-nowrap"
                      >
                        {submittingBillUtr ? 'Submitting...' : 'Submit Payment Ref'}
                      </button>
                    </div>
                    <p className="text-[11px] text-slate-500">
                      Bill status updates to Pending Verification until restaurant staff confirms payment.
                    </p>
                  </form>
                )}

                {billUtrNotice && (
                  <div
                    className={`p-2.5 rounded-lg text-xs border ${
                      billUtrNotice.type === 'success'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                        : 'bg-red-50 border-red-200 text-red-800'
                    }`}
                  >
                    {billUtrNotice.text}
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        {/* RATE YOUR EXPERIENCE — GOOGLE REVIEWS & GOOGLE MAPS (ONLY SHOWN WHEN VALID LINKS CONFIGURED) */}
        {showRateExperienceCard && (safeGoogleReviewUrl || safeGoogleMapsUrl) && (
          <section className="bg-white border border-amber-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-base font-bold text-[#0B1933] flex items-center gap-1.5">
                <Star className="w-4 h-4 text-amber-500 fill-amber-400" />
                Rate Your Experience
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                Enjoyed dining at {restaurant.name}? Share your feedback to help us serve you even better.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {safeGoogleReviewUrl && (
                <a
                  href={safeGoogleReviewUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#0B1933] text-white rounded-lg hover:bg-[#12264A] whitespace-nowrap"
                >
                  Give Feedback on Google
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
              {safeGoogleMapsUrl && (
                <a
                  href={safeGoogleMapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border border-slate-300 text-slate-800 bg-white rounded-lg hover:bg-slate-50 whitespace-nowrap"
                >
                  <MapPin className="w-3.5 h-3.5 text-cyan-700" />
                  View on Google Maps
                </a>
              )}
            </div>
          </section>
        )}

        {/* Search & Dietary Filters */}
        <section className="space-y-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t.menuSearchPlaceholder}
              className="w-full pl-10 pr-4 py-2.5 text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:border-cyan-600"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
              {(
                [
                  { id: 'all', label: t.allItems },
                  { id: 'veg', label: t.vegOnly },
                  { id: 'non_veg', label: t.nonVeg },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setDietaryFilter(tab.id)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                    dietaryFilter === tab.id
                      ? 'bg-white text-[#0B1933] shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setReviewOpen(true)}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-cyan-800 hover:underline whitespace-nowrap"
            >
              <Star className="w-3.5 h-3.5 text-amber-500" />
              {t.leaveFeedback}
            </button>
          </div>

          {/* Category Horizontal Tabs */}
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            <button
              type="button"
              onClick={() => setSelectedCategoryId('all')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg border whitespace-nowrap ${
                selectedCategoryId === 'all'
                  ? 'bg-[#0B1933] text-white border-[#0B1933]'
                  : 'bg-white text-slate-700 border-slate-200'
              }`}
            >
              All Categories
            </button>
            {visibleCategories.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setSelectedCategoryId(cat.id)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg border whitespace-nowrap ${
                  selectedCategoryId === cat.id
                    ? 'bg-[#0B1933] text-white border-[#0B1933]'
                    : 'bg-white text-slate-700 border-slate-200'
                }`}
              >
                {cat.name}
              </button>
            ))}
          </div>
        </section>

        {/* Menu Items List (Grouped by Category when viewing All) */}
        <section className="space-y-6">
          {filteredItems.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
              {publishedMenuItems.length === 0
                ? 'This restaurant is currently updating its digital menu prices. Please check back shortly or call your server.'
                : 'No dishes match your current filter.'}
            </div>
          ) : (
            groupedFilteredItems.map((group) => (
              <div key={group.id} className="space-y-3">
                {group.name && (
                  <div className="border-b border-slate-200 pb-1.5">
                    <h2 className="font-display text-base font-bold text-[#0B1933]">
                      {group.name}
                    </h2>
                    {group.description && (
                      <p className="text-xs text-slate-500">{group.description}</p>
                    )}
                  </div>
                )}

                {group.items.map((item) => {
                  const inCartCount = cart
                    .filter((c) => c.menuItem.id === item.id)
                    .reduce((sum, c) => sum + c.quantity, 0);

                  return (
                    <article
                      key={item.id}
                      className={`bg-white border border-slate-200 rounded-xl p-4 flex gap-4 justify-between ${
                        !item.isAvailable ? 'opacity-60' : ''
                      }`}
                    >
                      <div className="flex-1 min-w-0 flex flex-col justify-between">
                        <div>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mb-1">
                            <DietaryIndicator type={item.dietaryType} />
                            <span className="text-xs text-slate-500">
                              {item.prepTimeMinutes} min prep
                            </span>
                            {item.isPopular && (
                              <span className="text-xs font-semibold text-amber-800">
                                · Bestseller
                              </span>
                            )}
                            {item.isTodaysSpecial && (
                              <span className="text-xs font-semibold text-[#6B1D2A]">
                                · Today&apos;s Special
                              </span>
                            )}
                          </div>
                          <h3 className="font-display font-bold text-base text-[#0B1933]">
                            {item.name}
                          </h3>
                          <p className="text-xs text-slate-600 mt-1 line-clamp-2 leading-relaxed">
                            {item.description}
                          </p>
                        </div>

                        <div className="mt-3 flex items-center justify-between gap-2 flex-wrap">
                          <span className="font-mono font-bold text-sm text-[#0B1933] tabular-nums">
                            {formatInr(item.priceInr)}
                          </span>
                          {canOrderOnline && item.isAvailable && (
                            <button
                              type="button"
                              onClick={() => openCustomizeModal(item)}
                              className="inline-flex items-center gap-1 text-[11px] font-medium text-cyan-800 hover:text-cyan-950"
                            >
                              <SlidersHorizontal className="w-3 h-3" />
                              {item.variants.length > 0 || item.addons.length > 0
                                ? 'Customize / Note'
                                : 'Add Note'}
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="w-32 shrink-0 flex flex-col items-center justify-between gap-2">
                        <DishImage
                          src={item.imageUrl}
                          alt={item.name}
                          className="w-32 aspect-[4/3] rounded-lg"
                        />
                        {canOrderOnline && (
                          !item.isAvailable ? (
                            <button
                              type="button"
                              disabled
                              className="w-full py-1.5 px-3 text-xs font-semibold rounded-lg bg-slate-200 text-slate-500 whitespace-nowrap"
                            >
                              Sold Out
                            </button>
                          ) : inCartCount > 0 ? (
                            <div className="w-full flex items-center justify-between bg-[#0B1933] text-white rounded-lg px-1.5 py-1">
                              <button
                                type="button"
                                onClick={() => adjustSimpleItemQty(item, -1)}
                                className="w-6 h-6 flex items-center justify-center rounded hover:bg-white/15"
                                aria-label={`Decrease quantity of ${item.name}`}
                              >
                                <Minus className="w-3.5 h-3.5" />
                              </button>
                              <span className="text-xs font-mono font-bold tabular-nums">
                                {inCartCount}
                              </span>
                              <button
                                type="button"
                                onClick={() => openCustomizeOrAdd(item)}
                                className="w-6 h-6 flex items-center justify-center rounded hover:bg-white/15"
                                aria-label={`Increase quantity of ${item.name}`}
                              >
                                <Plus className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => openCustomizeOrAdd(item)}
                              className="w-full py-1.5 px-3 text-xs font-semibold rounded-lg bg-[#0B1933] text-white hover:bg-[#12264A] whitespace-nowrap"
                            >
                              {t.addToCart}
                            </button>
                          )
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            ))
          )}
        </section>
      </main>

      {/* Floating Bottom Cart Bar (Single slim bar respecting 15% mobile cap) */}
      {canOrderOnline && totalItemCount > 0 && cartTotals && (
        <div className="fixed bottom-4 inset-x-4 z-30 max-w-3xl mx-auto">
          <button
            type="button"
            onClick={() => setCartOpen(true)}
            className="w-full bg-[#0B1933] text-white rounded-xl px-5 py-3.5 shadow-lg flex items-center justify-between hover:bg-[#12264A] transition-colors"
          >
            <div className="flex items-center gap-3">
              <ShoppingBag className="w-4 h-4 text-cyan-300" />
              <span className="text-sm font-semibold tabular-nums">
                {totalItemCount} {totalItemCount === 1 ? 'item' : 'items'} · {formatInr(cartTotals.totalInr)}
              </span>
            </div>
            <span className="text-xs font-semibold text-cyan-300">{t.viewCart} →</span>
          </button>
        </div>
      )}

      {/* CUSTOMIZE ITEM MODAL */}
      {customizingItem && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-end sm:items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-md w-full p-6 max-h-[85vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3 mb-4">
              <div>
                <DietaryIndicator type={customizingItem.dietaryType} showLabel />
                <h3 className="font-display text-lg font-bold text-[#0B1933] mt-1">
                  {customizingItem.name}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setCustomizingItem(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {customizingItem.variants.length > 0 && (
              <div className="mb-5">
                <p className="text-xs font-semibold text-slate-700 mb-2">Choose Portion / Variant</p>
                <div className="space-y-2">
                  {customizingItem.variants.map((v) => (
                    <label
                      key={v.name}
                      className="flex items-center justify-between p-3 rounded-lg border border-slate-200 cursor-pointer hover:bg-slate-50"
                    >
                      <span className="flex items-center gap-2 text-sm text-slate-800">
                        <input
                          type="radio"
                          name="variant"
                          checked={draftVariant === v.name}
                          onChange={() => setDraftVariant(v.name)}
                        />
                        {v.name}
                      </span>
                      <span className="text-xs font-mono text-slate-600 tabular-nums">
                        {v.priceDeltaInr === 0
                          ? formatInr(customizingItem.priceInr)
                          : `${v.priceDeltaInr > 0 ? '+' : ''}${formatInr(v.priceDeltaInr)}`}
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            {customizingItem.addons.length > 0 && (
              <div className="mb-5">
                <p className="text-xs font-semibold text-slate-700 mb-2">Optional Add-Ons</p>
                <div className="space-y-2">
                  {customizingItem.addons.map((addon) => {
                    const checked = draftAddons.includes(addon.name);
                    return (
                      <label
                        key={addon.name}
                        className="flex items-center justify-between p-3 rounded-lg border border-slate-200 cursor-pointer hover:bg-slate-50"
                      >
                        <span className="flex items-center gap-2 text-sm text-slate-800">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setDraftAddons((prev) =>
                                checked
                                  ? prev.filter((a) => a !== addon.name)
                                  : [...prev, addon.name]
                              )
                            }
                          />
                          {addon.name}
                        </span>
                        <span className="text-xs font-mono text-slate-600 tabular-nums">
                          +{formatInr(addon.priceInr)}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="mb-5">
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Special Cooking Instructions (Optional)
              </label>
              <input
                type="text"
                value={draftNote}
                onChange={(e) => setDraftNote(e.target.value)}
                maxLength={200}
                placeholder="e.g., Less spicy, no onion/garlic, extra hot"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div className="flex items-center gap-3">
              <div className="inline-flex items-center border border-slate-300 rounded-lg">
                <button
                  type="button"
                  onClick={() => setDraftQty((q) => Math.max(1, q - 1))}
                  className="px-3 py-2.5 text-slate-700 hover:bg-slate-50"
                  aria-label="Decrease quantity"
                >
                  <Minus className="w-4 h-4" />
                </button>
                <span className="w-8 text-center text-sm font-mono font-bold tabular-nums">
                  {draftQty}
                </span>
                <button
                  type="button"
                  onClick={() => setDraftQty((q) => Math.min(20, q + 1))}
                  className="px-3 py-2.5 text-slate-700 hover:bg-slate-50"
                  aria-label="Increase quantity"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>
              <button
                type="button"
                onClick={() =>
                  addToCart(customizingItem, draftVariant || undefined, draftAddons, draftNote, draftQty)
                }
                className="flex-1 py-2.5 text-sm font-semibold bg-[#0B1933] text-white rounded-lg hover:bg-[#12264A]"
              >
                Add {draftQty} to Order
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CART & CHECKOUT MODAL */}
      {cartOpen && cartTotals && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-end sm:items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-lg w-full p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200 mb-4 gap-3">
              <div className="min-w-0">
                <h3 className="font-display text-lg font-bold text-[#0B1933]">
                  Your Table Order ({qrToken?.tableNumber || 'Dine-In'})
                </h3>
                <p className="text-xs text-slate-500 truncate">
                  {restaurant.name} · Cart auto-saved for 30 min
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleClearCart}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-red-700 border border-red-200 rounded-lg hover:bg-red-50"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Clear Cart
                </button>
                <button
                  type="button"
                  onClick={() => setCartOpen(false)}
                  className="p-1 text-slate-400 hover:text-slate-700"
                  aria-label="Close cart"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {orderError && (
              <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
                {orderError}
              </div>
            )}

            <div className="divide-y divide-slate-100 mb-5">
              {cart.map((line) => (
                <div key={line.key} className="py-3 space-y-2">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 truncate">
                        {line.menuItem.name}
                      </p>
                      <p className="text-xs text-slate-500">
                        {[line.variantName, ...line.addonNames].filter(Boolean).join(' · ') || 'Standard'}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => updateCartQty(line.key, -1)}
                        className="w-7 h-7 rounded-md border border-slate-300 flex items-center justify-center hover:bg-slate-50"
                        aria-label={`Remove one ${line.menuItem.name}`}
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <span className="w-6 text-center text-sm font-mono font-semibold tabular-nums">
                        {line.quantity}
                      </span>
                      <button
                        type="button"
                        onClick={() => updateCartQty(line.key, 1)}
                        className="w-7 h-7 rounded-md border border-slate-300 flex items-center justify-center hover:bg-slate-50"
                        aria-label={`Add one ${line.menuItem.name}`}
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <input
                    type="text"
                    value={line.instructions || ''}
                    onChange={(e) => updateCartItemNote(line.key, e.target.value)}
                    maxLength={200}
                    placeholder="Item special instructions (e.g., less spicy, Jain)"
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-slate-50/70 focus:bg-white focus:outline-none focus:border-cyan-600"
                  />
                </div>
              ))}
            </div>

            <div className="space-y-3 mb-5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Your Name *
                </label>
                <input
                  type="text"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="e.g., Ananya"
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t.specialInstructions}
                </label>
                <input
                  type="text"
                  value={orderNotes}
                  onChange={(e) => setOrderNotes(e.target.value)}
                  placeholder="Optional note for kitchen"
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            {/* Bill Summary */}
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 text-xs space-y-1.5 mb-5">
              <div className="flex justify-between text-slate-600">
                <span>Item Subtotal</span>
                <span className="font-mono tabular-nums">{formatInr(cartTotals.subtotalInr)}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>CGST ({restaurant.cgstPct}%)</span>
                <span className="font-mono tabular-nums">{formatInr(cartTotals.cgstInr)}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>SGST ({restaurant.sgstPct}%)</span>
                <span className="font-mono tabular-nums">{formatInr(cartTotals.sgstInr)}</span>
              </div>
              {cartTotals.serviceChargeInr > 0 && (
                <div className="flex justify-between text-slate-600">
                  <span>Service Charge ({restaurant.serviceChargePct}%)</span>
                  <span className="font-mono tabular-nums">
                    {formatInr(cartTotals.serviceChargeInr)}
                  </span>
                </div>
              )}
              <div className="flex justify-between font-bold text-sm text-[#0B1933] pt-2 border-t border-slate-200">
                <span>Grand Total (INR)</span>
                <span className="font-mono tabular-nums">{formatInr(cartTotals.totalInr)}</span>
              </div>
            </div>

            <button
              type="button"
              disabled={placingOrder}
              onClick={handlePlaceOrder}
              className="w-full py-3 text-sm font-semibold bg-[#0B1933] text-white rounded-lg hover:bg-[#12264A] disabled:opacity-60"
            >
              {placingOrder ? 'Validating & Sending to Kitchen...' : `${t.placeOrder} · ${formatInr(cartTotals.totalInr)}`}
            </button>
          </div>
        </div>
      )}

      {/* WAITER CALL MODAL */}
      {waiterCallOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-end sm:items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-sm w-full p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-lg font-bold text-[#0B1933]">
                Table {qrToken?.tableNumber} Assistance
              </h3>
              <button
                type="button"
                onClick={() => setWaiterCallOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {waiterCallFeedback ? (
              <div className="space-y-3">
                <div className="p-4 rounded-lg bg-emerald-50 border border-emerald-200 text-sm text-emerald-800">
                  <CheckCircle2 className="w-5 h-5 mb-1.5" />
                  {waiterCallFeedback}
                </div>
                {waiterCallCooldownSec > 0 && (
                  <p className="text-xs text-slate-500 text-center">
                    Next request available in {waiterCallCooldownSec}s
                  </p>
                )}
              </div>
            ) : (
              <div className="space-y-2">
                {waiterCallCooldownSec > 0 && (
                  <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-2">
                    Waiter has been notified. Please wait {waiterCallCooldownSec}s before calling again.
                  </p>
                )}
                {(
                  [
                    'Call Waiter',
                    'Water Refill',
                    'Cutlery / Napkins',
                    'Request Bill',
                    'Order Help',
                  ] as WaiterCallReason[]
                ).map((reason) => (
                  <button
                    key={reason}
                    type="button"
                    disabled={sendingCall || waiterCallCooldownSec > 0}
                    onClick={() => handleSendWaiterCall(reason)}
                    className="w-full text-left px-4 py-3 text-sm font-medium border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-50 flex items-center justify-between"
                  >
                    <span>{reason}</span>
                    {reason === 'Request Bill' ? (
                      <Receipt className="w-4 h-4 text-cyan-700" />
                    ) : (
                      <BellRing className="w-4 h-4 text-slate-400" />
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* CUSTOMER FEEDBACK & GOOGLE REVIEW MODAL (MODULE 11) */}
      {reviewOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-end sm:items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-md w-full p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-lg font-bold text-[#0B1933]">
                {t.leaveFeedback}
              </h3>
              <button
                type="button"
                onClick={() => setReviewOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {reviewSubmitted ? (
              <div className="space-y-4">
                <div className="p-4 rounded-lg bg-emerald-50 border border-emerald-200 text-sm text-emerald-800">
                  Thank you for sharing your rating with {restaurant.name}.
                </div>
                {safeGoogleReviewUrl && (
                  <a
                    href={safeGoogleReviewUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold bg-[#0B1933] text-white rounded-lg hover:bg-[#12264A]"
                  >
                    Give Feedback on Google
                    <ExternalLink className="w-4 h-4" />
                  </a>
                )}
              </div>
            ) : (
              <form onSubmit={handleSubmitReview} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-2">
                    Star Rating
                  </label>
                  <div className="flex items-center gap-2">
                    {[1, 2, 3, 4, 5].map((star) => (
                      <button
                        key={star}
                        type="button"
                        onClick={() => setReviewRating(star)}
                        className="p-1"
                        aria-label={`${star} stars`}
                      >
                        <Star
                          className={`w-7 h-7 ${
                            star <= reviewRating
                              ? 'fill-amber-400 text-amber-500'
                              : 'text-slate-300'
                          }`}
                        />
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Your Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={reviewName}
                    onChange={(e) => setReviewName(e.target.value)}
                    placeholder="e.g., Rohan"
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Feedback
                  </label>
                  <textarea
                    rows={3}
                    value={reviewComment}
                    onChange={(e) => setReviewComment(e.target.value)}
                    placeholder="Tell us about the food quality and service..."
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <button
                  type="submit"
                  className="w-full py-2.5 text-sm font-semibold bg-[#0B1933] text-white rounded-lg hover:bg-[#12264A]"
                >
                  Submit Feedback
                </button>
                {safeGoogleReviewUrl && (
                  <a
                    href={safeGoogleReviewUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-cyan-800 hover:underline pt-1"
                  >
                    Give Feedback on Google
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
