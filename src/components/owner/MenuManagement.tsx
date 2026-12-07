import React, { useEffect, useMemo, useState } from 'react';
import {
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import {
  BookOpen,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  Image as ImageIcon,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { formatInr } from '../../lib/domainLogic';
import { db, handleFirestoreError, OperationType, storage } from '../../lib/firebase';
import {
  formatRestaurantFoodTypeLabel,
  MASTER_MENU_CATEGORIES,
  MASTER_MENU_DISHES,
  type MasterMenuCategory,
  type MasterMenuDish,
} from '../../lib/indianMenuLibrary';
import { ASSET_IMAGES, writeAuditLog } from '../../lib/seedData';
import type {
  DietaryType,
  MenuAddon,
  MenuCategory,
  MenuItem,
  MenuVariant,
  Restaurant,
} from '../../types/domain';
import { DietaryIndicator, DishImage } from '../common/UiPrimitives';

interface MenuManagementProps {
  restaurant: Restaurant;
  categories: MenuCategory[];
  menuItems: MenuItem[];
  hotelSessionToken?: string | null;
  onRefresh?: () => Promise<void>;
}

const PRESET_DISH_IMAGES = [
  { label: 'Paneer Tikka', url: ASSET_IMAGES.paneerTikka },
  { label: 'Butter Chicken', url: ASSET_IMAGES.butterChicken },
  { label: 'Masala Dosa', url: ASSET_IMAGES.masalaDosa },
  { label: 'Filter Coffee', url: ASSET_IMAGES.filterCoffee },
  { label: 'Maharashtrian Misal', url: '/src/assets/images/dish_maharashtrian_misal_1796534846176.jpg' },
  { label: 'Dum Biryani', url: '/src/assets/images/dish_indian_biryani_handi_1796534846378.jpg' },
  { label: 'Indo-Chinese Bowl', url: '/src/assets/images/dish_indo_chinese_bowl_1796534846739.jpg' },
];

const ALLOWED_PHOTO_MIMES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']);
const MAX_UPLOAD_PHOTO_BYTES = 2 * 1024 * 1024; // 2 MB

type MenuStatusTab = 'all' | 'live' | 'drafts' | 'hidden';
type DietaryFilter = 'all' | DietaryType;

function isDraftDish(item: MenuItem): boolean {
  return Boolean(item.isDraft) || item.priceInr <= 0;
}

function isLiveOnQr(item: MenuItem): boolean {
  return !isDraftDish(item) && item.isActive !== false && item.isPublic;
}

export function MenuManagement({
  restaurant,
  categories,
  menuItems,
  hotelSessionToken,
  onRefresh,
}: MenuManagementProps) {
  const { firebaseUser, activeViewRole } = useAuth();
  const [statusTab, setStatusTab] = useState<MenuStatusTab>('all');
  const [dietaryFilter, setDietaryFilter] = useState<DietaryFilter>('all');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Quick inline pricing inputs for draft cards: itemId -> string
  const [quickPrices, setQuickPrices] = useState<Record<string, string>>({});
  const [activatingItemId, setActivatingItemId] = useState<string | null>(null);

  // Category inline form
  const [showCategoryForm, setShowCategoryForm] = useState(false);
  const [catName, setCatName] = useState('');
  const [catDesc, setCatDesc] = useState('');
  const [savingCat, setSavingCat] = useState(false);

  // Add / Edit Dish Modal
  const [itemModalOpen, setItemModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<MenuItem | null>(null);
  const [itemName, setItemName] = useState('');
  const [itemCategoryId, setItemCategoryId] = useState('');
  const [itemDesc, setItemDesc] = useState('');
  const [itemPrice, setItemPrice] = useState('');
  const [itemDietary, setItemDietary] = useState<DietaryType>('veg');
  const [itemPrepMins, setItemPrepMins] = useState('12');
  const [itemImageUrl, setItemImageUrl] = useState('');
  const [itemActive, setItemActive] = useState(true);
  const [itemAvailable, setItemAvailable] = useState(true);
  const [itemPopular, setItemPopular] = useState(false);
  const [itemTodaysSpecial, setItemTodaysSpecial] = useState(false);
  const [variants, setVariants] = useState<MenuVariant[]>([]);
  const [addons, setAddons] = useState<MenuAddon[]>([]);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [savingItem, setSavingItem] = useState(false);

  // Ready-Made Indian Menu Library Modal
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [libraryCategories, setLibraryCategories] = useState<MasterMenuCategory[]>(
    MASTER_MENU_CATEGORIES
  );
  const [libraryDishes, setLibraryDishes] = useState<MasterMenuDish[]>(MASTER_MENU_DISHES);
  const [libCategoryId, setLibCategoryId] = useState<string>('all');
  const [libDietary, setLibDietary] = useState<'all' | 'veg' | 'non_veg'>('all');
  const [libSearch, setLibSearch] = useState('');
  const [selectedLibraryIds, setSelectedLibraryIds] = useState<Set<string>>(new Set());
  const [libCustomPrices, setLibCustomPrices] = useState<Record<string, string>>({});
  const [libActivatePriced, setLibActivatePriced] = useState(false);
  const [importingLibrary, setImportingLibrary] = useState(false);

  // Hydrate library from backend endpoint when modal opens (falls back cleanly to bundled catalog)
  useEffect(() => {
    if (!libraryOpen) return;
    let active = true;
    fetch('/api/menu-library')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { categories?: MasterMenuCategory[]; dishes?: MasterMenuDish[] } | null) => {
        if (!active || !data) return;
        if (Array.isArray(data.categories) && data.categories.length > 0) {
          setLibraryCategories(data.categories);
        }
        if (Array.isArray(data.dishes) && data.dishes.length > 0) {
          setLibraryDishes(data.dishes);
        }
      })
      .catch(() => {
        // Use local fallback catalog
      });
    return () => {
      active = false;
    };
  }, [libraryOpen]);

  const counts = useMemo(() => {
    let live = 0;
    let drafts = 0;
    let hidden = 0;
    for (const item of menuItems) {
      if (isDraftDish(item)) {
        drafts += 1;
      } else if (item.isActive === false || !item.isPublic) {
        hidden += 1;
      } else {
        live += 1;
      }
    }
    return { total: menuItems.length, live, drafts, hidden };
  }, [menuItems]);

  const existingLibraryKeys = useMemo(() => {
    const ids = new Set<string>();
    const names = new Set<string>();
    for (const item of menuItems) {
      if (item.libraryDishId) ids.add(item.libraryDishId);
      names.add(item.name.trim().toLowerCase());
    }
    return { ids, names };
  }, [menuItems]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return menuItems.filter((item) => {
      if (statusTab === 'live' && !isLiveOnQr(item)) return false;
      if (statusTab === 'drafts' && !isDraftDish(item)) return false;
      if (statusTab === 'hidden' && (isDraftDish(item) || isLiveOnQr(item))) return false;
      if (dietaryFilter !== 'all' && item.dietaryType !== dietaryFilter) return false;
      if (selectedCategoryId !== 'all' && item.categoryId !== selectedCategoryId) return false;
      if (
        q &&
        !item.name.toLowerCase().includes(q) &&
        !item.description.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [menuItems, statusTab, dietaryFilter, selectedCategoryId, searchQuery]);

  const filteredLibraryDishes = useMemo(() => {
    const q = libSearch.trim().toLowerCase();
    return libraryDishes.filter((dish) => {
      if (libCategoryId !== 'all' && dish.categoryId !== libCategoryId) return false;
      if (libDietary !== 'all' && dish.dietaryType !== libDietary) return false;
      if (
        q &&
        !dish.name.toLowerCase().includes(q) &&
        !dish.description.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [libraryDishes, libCategoryId, libDietary, libSearch]);

  const categoryNameMap = useMemo(
    () => new Map(categories.map((c) => [c.id, c.name])),
    [categories]
  );

  const libCategoryNameMap = useMemo(
    () => new Map(libraryCategories.map((c) => [c.id, c.name])),
    [libraryCategories]
  );

  const openCreateItem = () => {
    setEditingItem(null);
    setItemName('');
    setItemCategoryId(categories[0]?.id || '');
    setItemDesc('');
    setItemPrice('');
    setItemDietary(restaurant.foodType === 'non_veg' ? 'non_veg' : 'veg');
    setItemPrepMins('12');
    setItemImageUrl('');
    setItemActive(true);
    setItemAvailable(true);
    setItemPopular(false);
    setItemTodaysSpecial(false);
    setVariants([]);
    setAddons([]);
    setItemModalOpen(true);
  };

  const openEditItem = (item: MenuItem) => {
    const draft = isDraftDish(item);
    setEditingItem(item);
    setItemName(item.name);
    setItemCategoryId(item.categoryId);
    setItemDesc(item.description);
    setItemPrice(item.priceInr > 0 ? String(item.priceInr) : '');
    setItemDietary(item.dietaryType);
    setItemPrepMins(String(item.prepTimeMinutes));
    setItemImageUrl(item.imageUrl || '');
    setItemActive(draft ? true : item.isActive !== false);
    setItemAvailable(draft ? true : item.isAvailable);
    setItemPopular(Boolean(item.isPopular));
    setItemTodaysSpecial(Boolean(item.isTodaysSpecial));
    setVariants(item.variants || []);
    setAddons(item.addons || []);
    setItemModalOpen(true);
  };

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!catName.trim() || (!firebaseUser && !hotelSessionToken)) return;
    setSavingCat(true);
    setNotice(null);
    const catId = `cat_${restaurant.tenantId.slice(-6)}_${Date.now().toString(36)}`;
    try {
      if (hotelSessionToken) {
        const res = await fetch('/api/tenant/categories', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${hotelSessionToken}`,
          },
          body: JSON.stringify({
            name: catName.trim().slice(0, 80),
            description: catDesc.trim().slice(0, 200),
          }),
        });
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) throw new Error(data.error || 'Failed to add category.');
        setCatName('');
        setCatDesc('');
        setShowCategoryForm(false);
        setNotice({ type: 'success', text: `Category "${catName.trim()}" added.` });
        if (onRefresh) await onRefresh();
        return;
      }

      if (!firebaseUser) return;
      await setDoc(doc(db, 'categories', catId), {
        tenantId: restaurant.tenantId,
        ownerUid: restaurant.ownerUid,
        memberUids: restaurant.memberUids,
        name: catName.trim().slice(0, 80),
        ...(catDesc.trim() ? { description: catDesc.trim().slice(0, 200) } : {}),
        sortOrder: categories.length + 1,
        isActive: true,
        isPublic: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await writeAuditLog({
        tenantId: restaurant.tenantId,
        ownerUid: restaurant.ownerUid,
        memberUids: restaurant.memberUids,
        actorUid: firebaseUser.uid,
        actorEmail: firebaseUser.email || '',
        actorRole: activeViewRole,
        action: 'CREATE_CATEGORY',
        targetCollection: 'categories',
        targetId: catId,
        summary: `Added menu category "${catName.trim()}" to ${restaurant.name}.`,
      });
      setCatName('');
      setCatDesc('');
      setShowCategoryForm(false);
      setNotice({ type: 'success', text: `Category "${catName.trim()}" added.` });
    } catch (error) {
      if (hotelSessionToken) {
        setNotice({
          type: 'error',
          text: error instanceof Error ? error.message : 'Unable to add category.',
        });
      } else {
        handleFirestoreError(error, OperationType.CREATE, `categories/${catId}`);
      }
    } finally {
      setSavingCat(false);
    }
  };

  const handleDeleteCategory = async (cat: MenuCategory) => {
    const hasItems = menuItems.some((i) => i.categoryId === cat.id);
    if (hasItems) {
      setNotice({
        type: 'error',
        text: `Move or delete dishes in "${cat.name}" before removing this category.`,
      });
      return;
    }
    try {
      if (hotelSessionToken) {
        const res = await fetch(`/api/tenant/categories/${encodeURIComponent(cat.id)}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${hotelSessionToken}` },
        });
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) throw new Error(data.error || 'Failed to delete category.');
        if (selectedCategoryId === cat.id) setSelectedCategoryId('all');
        setNotice({ type: 'success', text: `Removed category "${cat.name}".` });
        if (onRefresh) await onRefresh();
        return;
      }

      await deleteDoc(doc(db, 'categories', cat.id));
      if (selectedCategoryId === cat.id) setSelectedCategoryId('all');
      setNotice({ type: 'success', text: `Removed category "${cat.name}".` });
    } catch (error) {
      if (hotelSessionToken) {
        setNotice({
          type: 'error',
          text: error instanceof Error ? error.message : 'Unable to delete category.',
        });
      } else {
        handleFirestoreError(error, OperationType.DELETE, `categories/${cat.id}`);
      }
    }
  };

  const handlePhotoUpload = async (file: File) => {
    const mime = file.type.toLowerCase();
    if (!ALLOWED_PHOTO_MIMES.has(mime)) {
      setNotice({
        type: 'error',
        text: 'Please upload a valid PNG, JPG, or WEBP food photo (SVG is not allowed).',
      });
      return;
    }
    if (file.size > MAX_UPLOAD_PHOTO_BYTES) {
      setNotice({ type: 'error', text: 'Food photo must be 2 MB or smaller.' });
      return;
    }

    setUploadingPhoto(true);
    setNotice(null);
    try {
      if (hotelSessionToken) {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            if (typeof reader.result === 'string') resolve(reader.result);
            else reject(new Error('Could not read uploaded photo.'));
          };
          reader.onerror = () => reject(new Error('Could not read uploaded photo.'));
          reader.readAsDataURL(file);
        });
        setItemImageUrl(dataUrl);
        setNotice({
          type: 'success',
          text: `Loaded photo "${file.name}". Click Save Dish to apply it to your hotel menu.`,
        });
        return;
      }

      // Firestore mode: upload to Firebase Storage
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
      const storageRef = ref(
        storage,
        `restaurants/${restaurant.tenantId}/menu/${Date.now()}_${safeName}`
      );
      await uploadBytes(storageRef, file);
      const url = await getDownloadURL(storageRef);
      setItemImageUrl(url);
      setNotice({ type: 'success', text: 'Dish photo uploaded to Firebase Storage.' });
    } catch {
      setNotice({
        type: 'error',
        text: 'Photo upload failed — please select a preset dish image or paste a valid HTTPS image URL.',
      });
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleQuickActivateDraft = async (item: MenuItem) => {
    const raw = (quickPrices[item.id] ?? '').trim();
    const parsed = Number(raw);
    if (!raw || !Number.isFinite(parsed) || parsed <= 0) {
      setNotice({
        type: 'error',
        text: `Enter a valid custom price (greater than ₹0) for "${item.name}" before activating.`,
      });
      return;
    }

    setActivatingItemId(item.id);
    setNotice(null);
    try {
      if (hotelSessionToken) {
        const res = await fetch(`/api/tenant/menu-items/${encodeURIComponent(item.id)}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${hotelSessionToken}`,
          },
          body: JSON.stringify({
            priceInr: Math.round(parsed * 100) / 100,
            isDraft: false,
            isActive: true,
            isAvailable: true,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) throw new Error(data.error || 'Could not activate dish.');
        setQuickPrices((prev) => {
          const next = { ...prev };
          delete next[item.id];
          return next;
        });
        setNotice({
          type: 'success',
          text: `Activated "${item.name}" at ${formatInr(parsed)} — now live on your Customer QR Menu.`,
        });
        if (onRefresh) await onRefresh();
        return;
      }

      await updateDoc(doc(db, 'menuItems', item.id), {
        priceInr: Math.round(parsed * 100) / 100,
        isDraft: false,
        isActive: true,
        isAvailable: true,
        isPublic: true,
        updatedAt: serverTimestamp(),
      });
      setNotice({
        type: 'success',
        text: `Activated "${item.name}" at ${formatInr(parsed)} — now live on your Customer QR Menu.`,
      });
    } catch (error) {
      if (hotelSessionToken) {
        setNotice({
          type: 'error',
          text: error instanceof Error ? error.message : 'Activation failed.',
        });
      } else {
        handleFirestoreError(error, OperationType.UPDATE, `menuItems/${item.id}`);
      }
    } finally {
      setActivatingItemId(null);
    }
  };

  const handleSaveItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser && !hotelSessionToken) return;
    const rawPrice = itemPrice.trim();
    const price = rawPrice === '' ? 0 : Number(rawPrice);
    const prep = Math.max(1, Math.min(180, Math.floor(Number(itemPrepMins) || 12)));

    if (!itemName.trim() || !itemCategoryId) {
      setNotice({ type: 'error', text: 'Please enter a dish name and select a category.' });
      return;
    }
    if (!Number.isFinite(price) || price < 0 || price > 100000) {
      setNotice({ type: 'error', text: 'Please enter a valid INR price between ₹0 and ₹1,00,000.' });
      return;
    }
    if (itemActive && price <= 0) {
      setNotice({
        type: 'error',
        text: 'Enter a custom price greater than ₹0 to publish this dish on your live QR menu, or uncheck "Active on Live QR Menu" to save it as a draft.',
      });
      return;
    }

    const cleanedVariants = variants
      .filter((v) => v.name.trim())
      .map((v) => ({
        name: v.name.trim().slice(0, 48),
        priceDeltaInr: Number(v.priceDeltaInr) || 0,
      }));
    const cleanedAddons = addons
      .filter((a) => a.name.trim())
      .map((a) => ({
        name: a.name.trim().slice(0, 48),
        priceInr: Math.max(0, Number(a.priceInr) || 0),
      }));

    const saveAsDraft = price <= 0;
    const finalActive = !saveAsDraft && itemActive;
    const finalAvailable = finalActive ? itemAvailable : false;

    setSavingItem(true);
    setNotice(null);

    try {
      if (hotelSessionToken) {
        const body = {
          categoryId: itemCategoryId,
          name: itemName.trim().slice(0, 120),
          description: itemDesc.trim().slice(0, 400),
          priceInr: Math.round(price * 100) / 100,
          dietaryType: itemDietary,
          imageUrl: itemImageUrl.trim(),
          isDraft: saveAsDraft,
          isActive: finalActive,
          isAvailable: finalAvailable,
          isPopular: itemPopular,
          isTodaysSpecial: itemTodaysSpecial,
          prepTimeMinutes: prep,
          variants: cleanedVariants,
          addons: cleanedAddons,
        };
        const url = editingItem
          ? `/api/tenant/menu-items/${encodeURIComponent(editingItem.id)}`
          : '/api/tenant/menu-items';
        const res = await fetch(url, {
          method: editingItem ? 'PATCH' : 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${hotelSessionToken}`,
          },
          body: JSON.stringify(body),
        });
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) throw new Error(data.error || 'Failed to save menu item.');
        setNotice({
          type: 'success',
          text: saveAsDraft
            ? `Saved "${itemName.trim()}" as a draft (hidden from QR menu until priced).`
            : finalActive
              ? editingItem
                ? `Updated "${itemName.trim()}" (${formatInr(price)}) on your live QR menu.`
                : `Added "${itemName.trim()}" (${formatInr(price)}) to your live QR menu.`
              : `Saved "${itemName.trim()}" as inactive (hidden from QR menu).`,
        });
        setItemModalOpen(false);
        if (onRefresh) await onRefresh();
        return;
      }

      if (!firebaseUser) return;
      const safeImage = itemImageUrl.trim();
      if (editingItem) {
        const updatePayload: Record<string, unknown> = {
          categoryId: itemCategoryId,
          name: itemName.trim().slice(0, 120),
          description: itemDesc.trim().slice(0, 400),
          priceInr: Math.round(price * 100) / 100,
          dietaryType: itemDietary,
          isDraft: saveAsDraft,
          isActive: finalActive,
          isAvailable: finalAvailable,
          isPopular: itemPopular,
          isTodaysSpecial: itemTodaysSpecial,
          isPublic: finalActive,
          prepTimeMinutes: prep,
          variants: cleanedVariants,
          addons: cleanedAddons,
          updatedAt: serverTimestamp(),
        };
        if (safeImage) {
          updatePayload.imageUrl = safeImage;
        }
        await updateDoc(doc(db, 'menuItems', editingItem.id), updatePayload);
        await writeAuditLog({
          tenantId: restaurant.tenantId,
          ownerUid: restaurant.ownerUid,
          memberUids: restaurant.memberUids,
          actorUid: firebaseUser.uid,
          actorEmail: firebaseUser.email || '',
          actorRole: activeViewRole,
          action: 'UPDATE_MENU_ITEM',
          targetCollection: 'menuItems',
          targetId: editingItem.id,
          summary: `Updated "${itemName.trim()}" (${formatInr(price)}) in ${restaurant.name}.`,
        });
        setNotice({ type: 'success', text: `Saved changes to "${itemName.trim()}".` });
      } else {
        const newId = `item_${restaurant.tenantId.slice(-6)}_${Date.now().toString(36)}`;
        await setDoc(doc(db, 'menuItems', newId), {
          tenantId: restaurant.tenantId,
          ownerUid: restaurant.ownerUid,
          memberUids: restaurant.memberUids,
          categoryId: itemCategoryId,
          name: itemName.trim().slice(0, 120),
          description: itemDesc.trim().slice(0, 400),
          priceInr: Math.round(price * 100) / 100,
          dietaryType: itemDietary,
          ...(safeImage ? { imageUrl: safeImage } : {}),
          isDraft: saveAsDraft,
          isActive: finalActive,
          isAvailable: finalAvailable,
          isPopular: itemPopular,
          isTodaysSpecial: itemTodaysSpecial,
          isPublic: finalActive,
          prepTimeMinutes: prep,
          variants: cleanedVariants,
          addons: cleanedAddons,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await writeAuditLog({
          tenantId: restaurant.tenantId,
          ownerUid: restaurant.ownerUid,
          memberUids: restaurant.memberUids,
          actorUid: firebaseUser.uid,
          actorEmail: firebaseUser.email || '',
          actorRole: activeViewRole,
          action: 'CREATE_MENU_ITEM',
          targetCollection: 'menuItems',
          targetId: newId,
          summary: `Created menu item "${itemName.trim()}" (${formatInr(price)}) in ${restaurant.name}.`,
        });
        setNotice({ type: 'success', text: `Added "${itemName.trim()}" to your hotel menu.` });
      }
      setItemModalOpen(false);
    } catch (error) {
      if (hotelSessionToken) {
        setNotice({
          type: 'error',
          text: error instanceof Error ? error.message : 'Unable to save dish.',
        });
      } else {
        handleFirestoreError(
          error,
          editingItem ? OperationType.UPDATE : OperationType.CREATE,
          editingItem ? `menuItems/${editingItem.id}` : 'menuItems'
        );
      }
    } finally {
      setSavingItem(false);
    }
  };

  const handleToggleAvailability = async (item: MenuItem) => {
    try {
      if (hotelSessionToken) {
        const res = await fetch(`/api/tenant/menu-items/${encodeURIComponent(item.id)}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${hotelSessionToken}`,
          },
          body: JSON.stringify({ isAvailable: !item.isAvailable }),
        });
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) throw new Error(data.error || 'Unable to update item availability.');
        if (onRefresh) await onRefresh();
        return;
      }

      await updateDoc(doc(db, 'menuItems', item.id), {
        isAvailable: !item.isAvailable,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      if (hotelSessionToken) {
        setNotice({
          type: 'error',
          text: error instanceof Error ? error.message : 'Update failed.',
        });
      } else {
        handleFirestoreError(error, OperationType.UPDATE, `menuItems/${item.id}`);
      }
    }
  };

  const handleToggleActiveOnQr = async (item: MenuItem) => {
    const nextActive = !(item.isActive !== false && item.isPublic);
    if (nextActive && item.priceInr <= 0) {
      setNotice({
        type: 'error',
        text: `Set a custom price greater than ₹0 for "${item.name}" before showing it on your live QR menu.`,
      });
      return;
    }

    try {
      if (hotelSessionToken) {
        const res = await fetch(`/api/tenant/menu-items/${encodeURIComponent(item.id)}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${hotelSessionToken}`,
          },
          body: JSON.stringify({
            isActive: nextActive,
            isDraft: false,
            ...(nextActive ? { isAvailable: true } : {}),
          }),
        });
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) throw new Error(data.error || 'Unable to update live menu visibility.');
        setNotice({
          type: 'success',
          text: nextActive
            ? `"${item.name}" is now live on your Customer QR Menu.`
            : `"${item.name}" is now hidden from your Customer QR Menu.`,
        });
        if (onRefresh) await onRefresh();
        return;
      }

      await updateDoc(doc(db, 'menuItems', item.id), {
        isActive: nextActive,
        isPublic: nextActive,
        isDraft: false,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      if (hotelSessionToken) {
        setNotice({
          type: 'error',
          text: error instanceof Error ? error.message : 'Visibility update failed.',
        });
      } else {
        handleFirestoreError(error, OperationType.UPDATE, `menuItems/${item.id}`);
      }
    }
  };

  const handleDeleteItem = async (item: MenuItem) => {
    try {
      if (hotelSessionToken) {
        const res = await fetch(`/api/tenant/menu-items/${encodeURIComponent(item.id)}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${hotelSessionToken}` },
        });
        if (!res.ok) throw new Error('Unable to delete menu item.');
        setNotice({ type: 'success', text: `Deleted "${item.name}" from menu.` });
        if (onRefresh) await onRefresh();
        return;
      }

      await deleteDoc(doc(db, 'menuItems', item.id));
      setNotice({ type: 'success', text: `Deleted "${item.name}" from menu.` });
    } catch (error) {
      if (hotelSessionToken) {
        setNotice({
          type: 'error',
          text: error instanceof Error ? error.message : 'Delete failed.',
        });
      } else {
        handleFirestoreError(error, OperationType.DELETE, `menuItems/${item.id}`);
      }
    }
  };

  const toggleLibraryDishSelection = (dishId: string) => {
    setSelectedLibraryIds((prev) => {
      const next = new Set(prev);
      if (next.has(dishId)) next.delete(dishId);
      else next.add(dishId);
      return next;
    });
  };

  const handleSelectAllVisibleLibrary = () => {
    setSelectedLibraryIds((prev) => {
      const next = new Set(prev);
      for (const dish of filteredLibraryDishes) {
        const alreadyOwned =
          existingLibraryKeys.ids.has(dish.id) ||
          existingLibraryKeys.names.has(dish.name.trim().toLowerCase());
        if (!alreadyOwned) {
          next.add(dish.id);
        }
      }
      return next;
    });
  };

  const handleImportSelectedLibrary = async () => {
    if (selectedLibraryIds.size === 0) return;
    setImportingLibrary(true);
    setNotice(null);

    const dishIds = Array.from(selectedLibraryIds);
    const customPricesByDishId: Record<string, number> = {};
    for (const id of dishIds) {
      const raw = (libCustomPrices[id] ?? '').trim();
      const num = Number(raw);
      if (raw && Number.isFinite(num) && num > 0) {
        customPricesByDishId[id] = Math.round(num * 100) / 100;
      }
    }

    try {
      if (hotelSessionToken) {
        const res = await fetch('/api/tenant/menu-items/import-library', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${hotelSessionToken}`,
          },
          body: JSON.stringify({
            dishIds,
            customPricesByDishId,
            activateImmediately: libActivatePriced,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          importedItems?: MenuItem[];
          skippedCount?: number;
          error?: string;
        };
        if (!res.ok) throw new Error(data.error || 'Could not import selected dishes.');
        const importedCount = data.importedItems?.length || 0;
        const skippedCount = data.skippedCount || 0;
        setLibraryOpen(false);
        setSelectedLibraryIds(new Set());
        setLibCustomPrices({});
        setNotice({
          type: 'success',
          text:
            importedCount > 0
              ? `Imported ${importedCount} dish${importedCount === 1 ? '' : 'es'} from the Ready-Made Indian Menu Library${skippedCount > 0 ? ` (${skippedCount} already in your menu)` : ''}.`
              : 'All selected dishes are already in your hotel menu.',
        });
        if (onRefresh) await onRefresh();
        return;
      }

      // Firestore mode fallback: create missing categories + isolated menu items
      if (!firebaseUser) return;
      const categoryByName = new Map(categories.map((c) => [c.name.trim().toLowerCase(), c.id]));
      let importedCount = 0;

      for (const dishId of dishIds) {
        const dish = libraryDishes.find((d) => d.id === dishId);
        if (!dish) continue;
        if (
          existingLibraryKeys.ids.has(dish.id) ||
          existingLibraryKeys.names.has(dish.name.trim().toLowerCase())
        ) {
          continue;
        }
        const catMeta = libraryCategories.find((c) => c.id === dish.categoryId);
        const catNameKey = (catMeta?.name || 'Specials').trim().toLowerCase();
        let targetCatId = categoryByName.get(catNameKey);
        if (!targetCatId) {
          targetCatId = `cat_${restaurant.tenantId.slice(-6)}_${dish.categoryId}_${Date.now().toString(36)}`;
          await setDoc(doc(db, 'categories', targetCatId), {
            tenantId: restaurant.tenantId,
            ownerUid: restaurant.ownerUid,
            memberUids: restaurant.memberUids,
            name: catMeta?.name || 'Specials',
            description: catMeta?.description || '',
            sortOrder: categoryByName.size + 1,
            isActive: true,
            isPublic: true,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          categoryByName.set(catNameKey, targetCatId);
        }

        const customPrice = customPricesByDishId[dish.id] || 0;
        const activateNow = Boolean(libActivatePriced && customPrice > 0);
        const newItemId = `item_${restaurant.tenantId.slice(-6)}_${dish.id}_${Date.now().toString(36)}`;
        await setDoc(doc(db, 'menuItems', newItemId), {
          tenantId: restaurant.tenantId,
          ownerUid: restaurant.ownerUid,
          memberUids: restaurant.memberUids,
          categoryId: targetCatId,
          name: dish.name,
          description: dish.description,
          priceInr: customPrice,
          dietaryType: dish.dietaryType,
          imageUrl: dish.imageUrl,
          isDraft: customPrice <= 0,
          isActive: activateNow,
          isAvailable: activateNow,
          isPopular: false,
          isTodaysSpecial: false,
          isPublic: activateNow,
          libraryDishId: dish.id,
          prepTimeMinutes: dish.prepTimeMinutes,
          variants: [],
          addons: [],
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        importedCount += 1;
      }

      setLibraryOpen(false);
      setSelectedLibraryIds(new Set());
      setLibCustomPrices({});
      setNotice({
        type: 'success',
        text: `Imported ${importedCount} dish${importedCount === 1 ? '' : 'es'} into your isolated hotel menu.`,
      });
    } catch (error) {
      setNotice({
        type: 'error',
        text: error instanceof Error ? error.message : 'Unable to import dishes from library.',
      });
    } finally {
      setImportingLibrary(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Primary Controls */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 tracking-tight">
            Menu &amp; Ready-Made Library
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Isolated to {restaurant.name} ({formatRestaurantFoodTypeLabel(restaurant.foodType)}) ·{' '}
            <span className="font-semibold text-emerald-700 tabular-nums">{counts.live} live</span>
            {counts.drafts > 0 && (
              <>
                {' '}
                ·{' '}
                <span className="font-semibold text-amber-700 tabular-nums">
                  {counts.drafts} draft{counts.drafts === 1 ? '' : 's'} pending price
                </span>
              </>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setLibraryOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-semibold border border-[#6B1D2A] bg-[#6B1D2A] text-[#FBF7F0] rounded-lg hover:bg-[#7F2433] transition-colors whitespace-nowrap"
          >
            <BookOpen className="w-4 h-4 text-[#E5C784]" />
            Ready-Made Library ({libraryDishes.length})
          </button>
          <button
            type="button"
            onClick={() => setShowCategoryForm((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium border border-slate-200 bg-white text-slate-800 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Add Category
          </button>
          <button
            type="button"
            onClick={openCreateItem}
            disabled={categories.length === 0}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium bg-[#0B1933] text-white rounded-lg hover:bg-[#12264A] disabled:opacity-50 transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Add New Dish
          </button>
        </div>
      </div>

      {/* Draft Menu Onboarding Banner */}
      {counts.drafts > 0 && (
        <div className="bg-amber-50/90 border border-amber-200 rounded-xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-lg bg-amber-100 border border-amber-300 flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4 text-amber-800" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-amber-950">
                {counts.drafts} Ready-Made Draft Dish{counts.drafts === 1 ? '' : 'es'} Awaiting Your
                Custom Prices
              </h2>
              <p className="text-xs text-amber-900/90 mt-0.5 leading-relaxed">
                Draft dishes are hidden from your live Customer QR Menu until you enter your own
                price (₹) and click <strong>Set Price &amp; Activate</strong>. You can also edit
                names, replace photos, or remove dishes you do not serve.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setStatusTab(statusTab === 'drafts' ? 'all' : 'drafts')}
            className="shrink-0 px-3.5 py-2 text-xs font-semibold bg-amber-900 text-white rounded-lg hover:bg-amber-950 transition-colors whitespace-nowrap"
          >
            {statusTab === 'drafts' ? 'Show All Dishes' : `Review ${counts.drafts} Drafts`}
          </button>
        </div>
      )}

      {notice && (
        <div
          className={`text-sm px-4 py-3 rounded-lg border flex items-center justify-between gap-3 ${
            notice.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} className="p-0.5 shrink-0">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {showCategoryForm && (
        <form
          onSubmit={handleCreateCategory}
          className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-1 md:grid-cols-3 gap-4 items-end"
        >
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Category Name *
            </label>
            <input
              type="text"
              required
              value={catName}
              onChange={(e) => setCatName(e.target.value)}
              placeholder="e.g. Tandoor Starters"
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Short Description
            </label>
            <input
              type="text"
              value={catDesc}
              onChange={(e) => setCatDesc(e.target.value)}
              placeholder="Char-grilled specials"
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
            />
          </div>
          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={savingCat}
              className="px-4 py-2 text-sm font-medium bg-[#0B1933] text-white rounded-lg hover:bg-[#12264A] disabled:opacity-50"
            >
              {savingCat ? 'Saving...' : 'Create Category'}
            </button>
            <button
              type="button"
              onClick={() => setShowCategoryForm(false)}
              className="px-3 py-2 text-sm text-slate-600 hover:text-slate-900"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* Status Tabs + Dietary Filter + Search */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3.5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: `All Dishes (${counts.total})` },
                { id: 'live', label: `Live on QR Menu (${counts.live})` },
                { id: 'drafts', label: `Drafts Pending Price (${counts.drafts})` },
                ...(counts.hidden > 0
                  ? [{ id: 'hidden' as const, label: `Hidden (${counts.hidden})` }]
                  : []),
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusTab(tab.id)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                  statusTab === tab.id
                    ? 'bg-[#0B1933] text-white border-[#0B1933]'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-lg text-xs">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'veg', label: 'Veg' },
                  { id: 'non_veg', label: 'Non-Veg' },
                  { id: 'egg', label: 'Egg' },
                ] as const
              ).map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => setDietaryFilter(d.id)}
                  className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                    dietaryFilter === d.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {d.label}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-56">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search dishes..."
                className="w-full pl-9 pr-3 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
              />
            </div>
          </div>
        </div>

        {/* Category Filter Strip */}
        <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-100">
          <button
            type="button"
            onClick={() => setSelectedCategoryId('all')}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
              selectedCategoryId === 'all'
                ? 'bg-[#6B1D2A] text-white border-[#6B1D2A]'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            All Categories ({menuItems.length})
          </button>
          {categories.map((cat) => {
            const count = menuItems.filter((i) => i.categoryId === cat.id).length;
            return (
              <div key={cat.id} className="inline-flex items-center">
                <button
                  type="button"
                  onClick={() => setSelectedCategoryId(cat.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-l-lg border transition-colors ${
                    selectedCategoryId === cat.id
                      ? 'bg-[#6B1D2A] text-white border-[#6B1D2A]'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {cat.name} ({count})
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteCategory(cat)}
                  className="px-2 py-1.5 text-xs border border-l-0 border-slate-200 rounded-r-lg bg-white text-slate-400 hover:text-red-700 hover:bg-red-50"
                  title={`Remove ${cat.name}`}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* Menu Grid */}
      {filteredItems.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center space-y-3">
          <p className="text-sm text-slate-600">
            No menu dishes match your current filter.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={() => setLibraryOpen(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold bg-[#6B1D2A] text-[#FBF7F0] rounded-lg hover:bg-[#7F2433]"
            >
              <BookOpen className="w-4 h-4 text-[#E5C784]" />
              Browse Ready-Made Indian Menu Library
            </button>
            {categories.length > 0 && (
              <button
                type="button"
                onClick={openCreateItem}
                className="px-4 py-2 text-sm font-medium bg-[#0B1933] text-white rounded-lg hover:bg-[#12264A]"
              >
                Add Custom Dish
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {filteredItems.map((item) => {
            const draft = isDraftDish(item);
            const live = isLiveOnQr(item);
            return (
              <div
                key={item.id}
                className={`bg-white border rounded-xl overflow-hidden flex flex-col justify-between transition-shadow hover:shadow-sm ${
                  draft
                    ? 'border-amber-300'
                    : !live
                      ? 'border-slate-200 opacity-80'
                      : !item.isAvailable
                        ? 'border-slate-200 opacity-80'
                        : 'border-slate-200'
                }`}
              >
                <div>
                  <div className="relative w-full aspect-[4/3] bg-slate-100 overflow-hidden">
                    <DishImage
                      src={item.imageUrl}
                      alt={item.name}
                      className="w-full h-full"
                    />
                  </div>
                  <div className="p-4">
                    <div className="flex items-start justify-between gap-2 mb-1">
                      <div className="flex items-center gap-2 min-w-0">
                        <DietaryIndicator type={item.dietaryType} />
                        <h3 className="font-display font-semibold text-slate-900 truncate">
                          {item.name}
                        </h3>
                      </div>
                      {draft ? (
                        <span className="text-xs font-semibold text-amber-800 whitespace-nowrap shrink-0">
                          Draft · Set Price
                        </span>
                      ) : (
                        <span className="font-semibold text-slate-900 tabular-nums shrink-0">
                          {formatInr(item.priceInr)}
                        </span>
                      )}
                    </div>

                    <p className="text-xs text-slate-500 mb-2">
                      {categoryNameMap.get(item.categoryId) || 'Uncategorized'} ·{' '}
                      {item.prepTimeMinutes} min prep
                      {item.isPopular ? ' · Bestseller' : ''}
                      {item.isTodaysSpecial ? " · Today's Special" : ''}
                    </p>

                    <p className="text-xs text-slate-600 line-clamp-2 mb-3">
                      {item.description || 'No description added.'}
                    </p>

                    {!draft && (
                      <p className="text-[11px] font-medium">
                        {live ? (
                          <span className="text-emerald-700">Live on Customer QR Menu</span>
                        ) : (
                          <span className="text-slate-500">Hidden from Customer QR Menu</span>
                        )}
                      </p>
                    )}

                    {(item.variants.length > 0 || item.addons.length > 0) && (
                      <p className="text-[11px] text-slate-500 mt-1">
                        {item.variants.length > 0 && `${item.variants.length} variants`}
                        {item.variants.length > 0 && item.addons.length > 0 && ' · '}
                        {item.addons.length > 0 && `${item.addons.length} add-ons`}
                      </p>
                    )}
                  </div>
                </div>

                {/* Card Footer: Inline Price & Activate for Drafts, or Live Toggles for Priced Dishes */}
                {draft ? (
                  <div className="px-4 py-3 border-t border-amber-200 bg-amber-50/60 space-y-2.5">
                    <div className="flex items-center gap-2">
                      <div className="relative flex-1 min-w-0">
                        <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-semibold text-slate-500">
                          ₹
                        </span>
                        <input
                          type="number"
                          min={1}
                          max={100000}
                          step="1"
                          value={quickPrices[item.id] ?? ''}
                          onChange={(e) =>
                            setQuickPrices((prev) => ({ ...prev, [item.id]: e.target.value }))
                          }
                          placeholder="Enter price"
                          aria-label={`Custom price in INR for ${item.name}`}
                          className="w-full pl-6 pr-2.5 py-1.5 text-xs bg-white border border-amber-300 rounded-lg tabular-nums focus:outline-none focus:border-[#6B1D2A]"
                        />
                      </div>
                      <button
                        type="button"
                        disabled={activatingItemId === item.id}
                        onClick={() => void handleQuickActivateDraft(item)}
                        className="shrink-0 inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 disabled:opacity-50 whitespace-nowrap"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        {activatingItemId === item.id ? 'Saving...' : 'Set Price & Activate'}
                      </button>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-amber-900">
                      <span>Hidden from QR menu until activated</span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEditItem(item)}
                          className="p-1.5 text-slate-700 hover:text-slate-950 hover:bg-amber-100 rounded-md"
                          title="Edit Draft Dish & Photo"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteItem(item)}
                          className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded-md"
                          title="Delete Draft Dish"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="px-4 py-3 border-t border-slate-100 flex items-center justify-between gap-2 bg-slate-50/50">
                    <div className="flex items-center gap-3">
                      <label className="inline-flex items-center gap-1.5 cursor-pointer text-xs font-medium text-slate-700">
                        <input
                          type="checkbox"
                          checked={item.isAvailable}
                          onChange={() => void handleToggleAvailability(item)}
                          className="rounded border-slate-300 text-[#0B1933]"
                        />
                        {item.isAvailable ? 'Available' : 'Sold Out'}
                      </label>
                      <button
                        type="button"
                        onClick={() => void handleToggleActiveOnQr(item)}
                        className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-1 rounded-md border ${
                          live
                            ? 'text-emerald-800 border-emerald-200 bg-emerald-50 hover:bg-emerald-100'
                            : 'text-slate-600 border-slate-200 bg-white hover:bg-slate-100'
                        }`}
                        title={live ? 'Hide from Live QR Menu' : 'Publish on Live QR Menu'}
                      >
                        {live ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                        {live ? 'Active' : 'Hidden'}
                      </button>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openEditItem(item)}
                        className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-200/60 rounded-lg"
                        title="Edit Dish"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteItem(item)}
                        className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded-lg"
                        title="Delete Dish"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* READY-MADE INDIAN MENU LIBRARY MODAL (Multi-Select Import) */}
      {libraryOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-hidden"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ready-made-library-title"
        >
          <div className="bg-white border border-slate-200 rounded-t-2xl sm:rounded-2xl max-w-5xl w-full max-h-[92dvh] flex flex-col overflow-hidden shadow-2xl">
            {/* Sticky Header */}
            <div className="shrink-0 px-4 sm:px-6 py-4 border-b border-slate-200 bg-[#FBF7F0] flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-semibold uppercase tracking-wider text-[#6B1D2A]">
                  Reusable Indian Restaurant Catalog · {libraryDishes.length} Dishes
                </p>
                <h2
                  id="ready-made-library-title"
                  className="font-display text-xl sm:text-2xl font-bold text-[#1C1715]"
                >
                  Ready-Made Indian Menu Library
                </h2>
                <p className="text-xs text-stone-600 mt-0.5">
                  Select multiple dishes to add to <strong>{restaurant.name}</strong>. No fixed
                  prices are forced — enter custom prices now or import as editable drafts.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLibraryOpen(false)}
                className="shrink-0 p-2 text-stone-500 hover:text-stone-900 rounded-lg hover:bg-stone-200/60"
                aria-label="Close Ready-Made Menu Library"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Sticky Filter & Bulk Controls */}
            <div className="shrink-0 px-4 sm:px-6 py-3 border-b border-slate-200 bg-white space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="relative flex-1 min-w-0">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={libSearch}
                    onChange={(e) => setLibSearch(e.target.value)}
                    placeholder="Search Misal Pav, Paneer Tikka, Butter Chicken, Biryani..."
                    className="w-full pl-9 pr-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-lg text-xs">
                    {(
                      [
                        { id: 'all', label: 'All' },
                        { id: 'veg', label: 'Pure Veg' },
                        { id: 'non_veg', label: 'Non-Veg' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setLibDietary(opt.id)}
                        className={`px-2.5 py-1 rounded-md font-medium ${
                          libDietary === opt.id
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={handleSelectAllVisibleLibrary}
                    className="px-2.5 py-1.5 text-xs font-medium text-[#6B1D2A] border border-[#6B1D2A]/30 rounded-lg hover:bg-[#6B1D2A]/5"
                  >
                    Select Visible
                  </button>
                  {selectedLibraryIds.size > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedLibraryIds(new Set())}
                      className="px-2.5 py-1.5 text-xs font-medium text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50"
                    >
                      Clear ({selectedLibraryIds.size})
                    </button>
                  )}
                </div>
              </div>

              {/* 8 Category Tabs */}
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                <button
                  type="button"
                  onClick={() => setLibCategoryId('all')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg border whitespace-nowrap ${
                    libCategoryId === 'all'
                      ? 'bg-[#6B1D2A] text-white border-[#6B1D2A]'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  All Categories ({libraryDishes.length})
                </button>
                {libraryCategories.map((cat) => {
                  const catCount = libraryDishes.filter((d) => d.categoryId === cat.id).length;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setLibCategoryId(cat.id)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-lg border whitespace-nowrap ${
                        libCategoryId === cat.id
                          ? 'bg-[#6B1D2A] text-white border-[#6B1D2A]'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {cat.name} ({catCount})
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Scrollable Dish Selection Grid */}
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-6">
              {filteredLibraryDishes.length === 0 ? (
                <p className="text-sm text-slate-500 text-center py-10">
                  No library dishes match your search or filter.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                  {filteredLibraryDishes.map((dish) => {
                    const alreadyOwned =
                      existingLibraryKeys.ids.has(dish.id) ||
                      existingLibraryKeys.names.has(dish.name.trim().toLowerCase());
                    const isSelected = selectedLibraryIds.has(dish.id);
                    return (
                      <div
                        key={dish.id}
                        className={`rounded-xl border overflow-hidden flex flex-col justify-between transition-all ${
                          alreadyOwned
                            ? 'border-slate-200 bg-slate-50/80 opacity-75'
                            : isSelected
                              ? 'border-[#6B1D2A] bg-[#6B1D2A]/5 ring-1 ring-[#6B1D2A]'
                              : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                      >
                        <div
                          role="button"
                          tabIndex={alreadyOwned ? -1 : 0}
                          onClick={() => {
                            if (!alreadyOwned) toggleLibraryDishSelection(dish.id);
                          }}
                          onKeyDown={(e) => {
                            if (!alreadyOwned && (e.key === 'Enter' || e.key === ' ')) {
                              e.preventDefault();
                              toggleLibraryDishSelection(dish.id);
                            }
                          }}
                          className={`${alreadyOwned ? 'cursor-default' : 'cursor-pointer'}`}
                        >
                          <div className="relative w-full aspect-[4/3] bg-slate-100 overflow-hidden">
                            <DishImage
                              src={dish.imageUrl}
                              alt={dish.name}
                              className="w-full h-full"
                            />
                            <div className="absolute top-2 right-2">
                              {alreadyOwned ? (
                                <span className="px-2 py-0.5 text-[10px] font-semibold bg-slate-900/80 text-white rounded">
                                  In Your Menu
                                </span>
                              ) : (
                                <span
                                  className={`w-6 h-6 rounded-md border flex items-center justify-center transition-colors ${
                                    isSelected
                                      ? 'bg-[#6B1D2A] border-[#E5C784] text-white'
                                      : 'bg-white/95 border-slate-300 text-transparent'
                                  }`}
                                >
                                  <Check className="w-3.5 h-3.5" />
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="p-3">
                            <div className="flex items-center gap-1.5">
                              <DietaryIndicator type={dish.dietaryType} />
                              <h3 className="font-display font-semibold text-sm text-slate-900 truncate">
                                {dish.name}
                              </h3>
                            </div>
                            <p className="text-[11px] text-slate-500 mt-0.5">
                              {libCategoryNameMap.get(dish.categoryId) || dish.categoryId} ·{' '}
                              {dish.prepTimeMinutes} min
                            </p>
                            <p className="text-xs text-slate-600 mt-1 line-clamp-2">
                              {dish.description}
                            </p>
                          </div>
                        </div>

                        {isSelected && !alreadyOwned && (
                          <div className="px-3 pb-3 pt-1">
                            <div className="relative">
                              <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-slate-500">
                                ₹
                              </span>
                              <input
                                type="number"
                                min={0}
                                max={100000}
                                value={libCustomPrices[dish.id] ?? ''}
                                onChange={(e) =>
                                  setLibCustomPrices((prev) => ({
                                    ...prev,
                                    [dish.id]: e.target.value,
                                  }))
                                }
                                placeholder="Optional custom price (or leave blank for draft)"
                                className="w-full pl-6 pr-2.5 py-1.5 text-xs bg-white border border-[#6B1D2A]/40 rounded-lg tabular-nums"
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Sticky Footer */}
            <div className="shrink-0 px-4 sm:px-6 py-3.5 border-t border-slate-200 bg-[#FBF7F0] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-stone-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={libActivatePriced}
                  onChange={(e) => setLibActivatePriced(e.target.checked)}
                  className="rounded border-stone-300"
                />
                Publish dishes with custom prices immediately (unpriced dishes stay drafts)
              </label>
              <div className="flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setLibraryOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-stone-700 bg-white border border-stone-300 rounded-lg hover:bg-stone-50"
                >
                  Close
                </button>
                <button
                  type="button"
                  disabled={selectedLibraryIds.size === 0 || importingLibrary}
                  onClick={() => void handleImportSelectedLibrary()}
                  className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold bg-[#6B1D2A] text-[#FBF7F0] rounded-lg hover:bg-[#7F2433] disabled:opacity-50"
                >
                  <Plus className="w-3.5 h-3.5 text-[#E5C784]" />
                  {importingLibrary
                    ? 'Adding to Your Menu...'
                    : `Add ${selectedLibraryIds.size} Selected Dish${
                        selectedLibraryIds.size === 1 ? '' : 'es'
                      }`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ADD / EDIT DISH MODAL (Mobile-Responsive Scrollable Dialog) */}
      {itemModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-hidden"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSaveItem}
            className="bg-white border border-slate-200 rounded-t-2xl sm:rounded-2xl max-w-2xl w-full max-h-[92dvh] flex flex-col overflow-hidden shadow-2xl"
          >
            <div className="shrink-0 px-5 sm:px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-white">
              <h3 className="font-display text-lg font-semibold text-slate-900 truncate">
                {editingItem ? `Edit ${editingItem.name}` : 'Add New Menu Dish'}
              </h3>
              <button
                type="button"
                onClick={() => setItemModalOpen(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-5 sm:p-6 space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Dish Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={itemName}
                    onChange={(e) => setItemName(e.target.value)}
                    placeholder="e.g. Smoked Paneer Tikka"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Category *
                  </label>
                  <select
                    required
                    value={itemCategoryId}
                    onChange={(e) => setItemCategoryId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                  >
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Description
                </label>
                <textarea
                  rows={2}
                  value={itemDesc}
                  onChange={(e) => setItemDesc(e.target.value)}
                  placeholder="Ingredients, spice level, and serving notes..."
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Custom Price (INR ₹) {itemActive ? '*' : '(0 for Draft)'}
                  </label>
                  <input
                    type="number"
                    min={itemActive ? 1 : 0}
                    max={100000}
                    step="0.5"
                    required={itemActive}
                    value={itemPrice}
                    onChange={(e) => setItemPrice(e.target.value)}
                    placeholder="Enter your price"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Dietary Type *
                  </label>
                  <select
                    value={itemDietary}
                    onChange={(e) => setItemDietary(e.target.value as DietaryType)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="veg">Veg</option>
                    <option value="non_veg">Non-Veg</option>
                    <option value="egg">Egg</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Prep Time (Minutes)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={180}
                    value={itemPrepMins}
                    onChange={(e) => setItemPrepMins(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg tabular-nums"
                  />
                </div>
              </div>

              {/* Photo Upload, Preview & Preset Picker */}
              <div className="border border-slate-200 rounded-xl p-4 space-y-3 bg-slate-50/60">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                    <ImageIcon className="w-4 h-4 text-[#6B1D2A]" />
                    Dish Photo (PNG, JPG, WEBP up to 2 MB)
                  </label>
                  <div className="flex items-center gap-2">
                    <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#1C1715] text-[#FBF7F0] rounded-lg cursor-pointer hover:bg-[#322925]">
                      <Upload className="w-3.5 h-3.5 text-[#E5C784]" />
                      {uploadingPhoto ? 'Processing...' : 'Upload / Replace Photo'}
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="hidden"
                        disabled={uploadingPhoto}
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) void handlePhotoUpload(file);
                          e.target.value = '';
                        }}
                      />
                    </label>
                    {itemImageUrl && (
                      <button
                        type="button"
                        onClick={() => setItemImageUrl('')}
                        className="px-2.5 py-1.5 text-xs text-red-700 border border-red-200 bg-white rounded-lg hover:bg-red-50"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-start">
                  <div className="aspect-[4/3] rounded-lg overflow-hidden border border-slate-200 bg-white">
                    <DishImage
                      src={itemImageUrl}
                      alt={itemName || 'Dish photo preview'}
                      className="w-full h-full"
                    />
                  </div>
                  <div className="sm:col-span-2 space-y-2.5">
                    <input
                      type="text"
                      value={itemImageUrl.startsWith('data:image/') ? '' : itemImageUrl}
                      onChange={(e) => setItemImageUrl(e.target.value)}
                      placeholder={
                        itemImageUrl.startsWith('data:image/')
                          ? 'Custom uploaded photo attached (ready to save)'
                          : 'Or paste an HTTPS image URL / pick a culinary preset below'
                      }
                      className="w-full px-3 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
                    />
                    <div className="flex flex-wrap gap-1.5">
                      {PRESET_DISH_IMAGES.map((preset) => (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={() => setItemImageUrl(preset.url)}
                          className={`px-2.5 py-1 text-[11px] rounded border ${
                            itemImageUrl === preset.url
                              ? 'border-[#6B1D2A] bg-[#6B1D2A] text-white'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {/* Variants Editor */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-800">
                    Portion Variants (Optional)
                  </span>
                  <button
                    type="button"
                    onClick={() => setVariants([...variants, { name: '', priceDeltaInr: 0 }])}
                    className="text-xs font-medium text-cyan-800 hover:text-cyan-950"
                  >
                    + Add Variant
                  </button>
                </div>
                {variants.map((v, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      type="text"
                      value={v.name}
                      onChange={(e) => {
                        const copy = [...variants];
                        copy[idx] = { ...copy[idx], name: e.target.value };
                        setVariants(copy);
                      }}
                      placeholder="e.g. Half / Full / Family Platter"
                      className="flex-1 px-3 py-1.5 text-xs border border-slate-200 rounded-lg"
                    />
                    <input
                      type="number"
                      value={v.priceDeltaInr}
                      onChange={(e) => {
                        const copy = [...variants];
                        copy[idx] = { ...copy[idx], priceDeltaInr: Number(e.target.value) };
                        setVariants(copy);
                      }}
                      placeholder="Δ INR"
                      className="w-24 px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg tabular-nums"
                    />
                    <button
                      type="button"
                      onClick={() => setVariants(variants.filter((_, i) => i !== idx))}
                      className="p-1.5 text-slate-400 hover:text-red-700"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>

              {/* Add-ons Editor */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-800">
                    Paid Add-ons (Optional)
                  </span>
                  <button
                    type="button"
                    onClick={() => setAddons([...addons, { name: '', priceInr: 40 }])}
                    className="text-xs font-medium text-cyan-800 hover:text-cyan-950"
                  >
                    + Add Add-on
                  </button>
                </div>
                {addons.map((a, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      type="text"
                      value={a.name}
                      onChange={(e) => {
                        const copy = [...addons];
                        copy[idx] = { ...copy[idx], name: e.target.value };
                        setAddons(copy);
                      }}
                      placeholder="e.g. Extra Ghee / Butter Naan"
                      className="flex-1 px-3 py-1.5 text-xs border border-slate-200 rounded-lg"
                    />
                    <input
                      type="number"
                      min={0}
                      value={a.priceInr}
                      onChange={(e) => {
                        const copy = [...addons];
                        copy[idx] = { ...copy[idx], priceInr: Number(e.target.value) };
                        setAddons(copy);
                      }}
                      placeholder="INR"
                      className="w-24 px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg tabular-nums"
                    />
                    <button
                      type="button"
                      onClick={() => setAddons(addons.filter((_, i) => i !== idx))}
                      className="p-1.5 text-slate-400 hover:text-red-700"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>

              {/* Visibility & Highlight Flags */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800">
                  <input
                    type="checkbox"
                    checked={itemActive}
                    onChange={(e) => setItemActive(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  Active on Live Customer QR Menu
                </label>
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={itemAvailable}
                    onChange={(e) => setItemAvailable(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  Currently Available (In Stock)
                </label>
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={itemPopular}
                    onChange={(e) => setItemPopular(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  Mark as Bestseller
                </label>
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={itemTodaysSpecial}
                    onChange={(e) => setItemTodaysSpecial(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  Highlight as Today&apos;s Special
                </label>
              </div>
            </div>

            <div className="shrink-0 px-5 sm:px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setItemModalOpen(false)}
                className="px-4 py-2 text-sm text-slate-600 hover:text-slate-900"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingItem}
                className="px-5 py-2 text-sm font-medium bg-[#0B1933] text-white rounded-lg hover:bg-[#12264A] disabled:opacity-50"
              >
                {savingItem
                  ? 'Saving...'
                  : editingItem
                    ? 'Save Dish Changes'
                    : 'Save Dish to Menu'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
