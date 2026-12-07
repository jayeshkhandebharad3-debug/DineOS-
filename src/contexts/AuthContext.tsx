import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { isOwnerRole, SUPER_ADMIN_EMAIL } from '../lib/domainLogic';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import { isDemoSeedingAllowedClient, seedDemoEcosystem } from '../lib/seedData';
import type {
  Membership,
  Restaurant,
  SubscriptionRecord,
  SupportedLocale,
  UserProfile,
  UserRole,
} from '../types/domain';

export interface HotelSessionInfo {
  sub: string;
  loginId: string;
  tenantId: string;
  role: 'hotel_owner';
  hotelName: string;
  ownerName: string;
  email: string;
  mustChangePassword: boolean;
  iat: number;
  exp: number;
}

export interface SuperAdminSessionInfo {
  sub: string;
  uid: string;
  email: string;
  role: 'super_admin';
  canonicalRole: 'SUPER_ADMIN';
  sessionVersion: number;
  iat: number;
  exp: number;
}

export function formatFirebaseAuthError(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : '';

  switch (code) {
    case 'auth/operation-not-allowed':
      return 'Email/Password sign-in is disabled in Firebase Console. Use Sign in with Google for Super Admin access.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Invalid Login ID, email, or password. Please check your credentials and try again.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/too-many-requests':
      return 'Too many failed attempts. Please wait a few minutes before retrying.';
    case 'auth/user-disabled':
      return 'This account has been disabled. Please contact DineOS support.';
    case 'auth/popup-closed-by-user':
      return 'Sign-in popup was closed before completing authentication.';
    default:
      return error instanceof Error ? error.message : 'Authentication failed. Please try again.';
  }
}

interface AuthContextValue {
  firebaseUser: User | null;
  isEmailVerified: boolean;
  profile: UserProfile | null;
  authReady: boolean;
  isSuperAdmin: boolean;
  // Server-verified Super Admin Login ID + Password Session (strictly in memory, never localStorage)
  superAdminSessionToken: string | null;
  superAdminSession: SuperAdminSessionInfo | null;
  // Server-verified Login ID + Password Hotel Owner Session (strictly in memory, never localStorage)
  hotelSessionToken: string | null;
  hotelSession: HotelSessionInfo | null;
  hotelSessionRestaurant: Restaurant | null;
  hotelSessionSubscription: SubscriptionRecord | null;
  isHotelOwnerAuthenticated: boolean;
  memberships: Membership[];
  restaurants: Restaurant[];
  activeTenantId: string | null;
  activeRestaurant: Restaurant | null;
  effectiveRole: UserRole;
  activeViewRole: UserRole;
  locale: SupportedLocale;
  setActiveTenantId: (tenantId: string) => void;
  setActiveViewRole: (role: UserRole) => void;
  setLocale: (locale: SupportedLocale) => void;
  signInWithGoogle: () => Promise<User>;
  signInWithEmailPassword: (email: string, password: string) => Promise<User>;
  signInSuperAdminWithCredentials: (loginId: string, password: string) => Promise<SuperAdminSessionInfo>;
  getSuperAdminAuthToken: () => Promise<string>;
  requestPasswordReset: (email: string) => Promise<void>;
  signInHotelOwnerWithLoginId: (loginId: string, password: string) => Promise<HotelSessionInfo>;
  changeHotelOwnerPassword: (currentPassword: string, newPassword: string) => Promise<void>;
  refreshHotelSession: () => Promise<void>;
  syncHotelSessionWorkspace: (restaurant: Restaurant, subscription: SubscriptionRecord | null) => void;
  logout: () => Promise<void>;
  triggerDemoSeed: () => Promise<{ seededCount: number }>;
  authError: string | null;
  clearAuthError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [isEmailVerified, setIsEmailVerified] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isAdminDoc, setIsAdminDoc] = useState(false);

  // Super Admin server-verified credential session (strictly in React memory only)
  const [superAdminSessionToken, setSuperAdminSessionToken] = useState<string | null>(null);
  const [superAdminSession, setSuperAdminSession] = useState<SuperAdminSessionInfo | null>(null);

  // Hotel Owner Login ID + Password session (strictly in React memory only)
  const [hotelSessionToken, setHotelSessionToken] = useState<string | null>(null);
  const [hotelSession, setHotelSession] = useState<HotelSessionInfo | null>(null);
  const [hotelSessionRestaurant, setHotelSessionRestaurant] = useState<Restaurant | null>(null);
  const [hotelSessionSubscription, setHotelSessionSubscription] =
    useState<SubscriptionRecord | null>(null);

  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [firestoreRestaurants, setFirestoreRestaurants] = useState<Restaurant[]>([]);
  const [activeTenantId, setActiveTenantId] = useState<string | null>(null);
  const [activeViewRole, setActiveViewRole] = useState<UserRole>('hotel_owner');
  const [locale, setLocale] = useState<SupportedLocale>('en');
  const [authError, setAuthError] = useState<string | null>(null);

  const isSuperAdmin = Boolean(
    (superAdminSessionToken &&
      superAdminSession?.role === 'super_admin' &&
      superAdminSession?.canonicalRole === 'SUPER_ADMIN') ||
      (firebaseUser &&
        isEmailVerified &&
        (firebaseUser.email?.toLowerCase() === SUPER_ADMIN_EMAIL.toLowerCase() || isAdminDoc))
  );

  const isHotelOwnerAuthenticated = Boolean(hotelSessionToken && hotelSession);

  // 1. Firebase Auth state listener (Super Admin & legacy Firebase-linked staff/owners)
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setIsEmailVerified(Boolean(user?.emailVerified));
      setAuthError(null);
      if (!user) {
        setProfile(null);
        setIsAdminDoc(false);
        setMemberships([]);
        setFirestoreRestaurants([]);
        setAuthReady(true);
      } else if (!user.emailVerified) {
        setProfile(null);
        setIsAdminDoc(false);
        setMemberships([]);
        setFirestoreRestaurants([]);
        setAuthReady(true);
      }
    });
    return () => unsub();
  }, []);

  // 1b. User profile & Super Admin bootstrap
  useEffect(() => {
    if (!firebaseUser || !isEmailVerified) return;
    let active = true;

    const bootstrapProfile = async () => {
      try {
        const userRef = doc(db, 'users', firebaseUser.uid);
        const snap = await getDoc(userRef);
        const isPlatformAdmin = Boolean(
          isEmailVerified &&
            firebaseUser.email?.toLowerCase() === SUPER_ADMIN_EMAIL.toLowerCase()
        );

        if (!snap.exists()) {
          const initialRole: UserRole = isPlatformAdmin ? 'super_admin' : 'hotel_owner';
          const safeDisplayName = (
            firebaseUser.displayName ||
            firebaseUser.email?.split('@')[0] ||
            'User'
          ).slice(0, 100);

          await setDoc(userRef, {
            uid: firebaseUser.uid,
            email: firebaseUser.email || '',
            displayName: safeDisplayName,
            locale: 'en',
            primaryRole: initialRole,
            trialUsed: false,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          if (active) {
            setProfile({
              uid: firebaseUser.uid,
              email: firebaseUser.email || '',
              displayName: safeDisplayName,
              locale: 'en',
              primaryRole: initialRole,
              trialUsed: false,
            });
          }
        } else if (active) {
          const data = snap.data() as UserProfile;
          setProfile(data);
          if (data.locale) setLocale(data.locale);
        }

        try {
          const adminSnap = await getDoc(doc(db, 'admins', firebaseUser.uid));
          if (active) {
            setIsAdminDoc(adminSnap.exists() && adminSnap.data()?.active === true);
          }
        } catch {
          if (active) setIsAdminDoc(false);
        }

        if (isPlatformAdmin) {
          if (active) setActiveViewRole('super_admin');
        }
      } catch (error) {
        if (active) setAuthError(formatFirebaseAuthError(error));
      } finally {
        if (active) setAuthReady(true);
      }
    };

    void bootstrapProfile();
    return () => {
      active = false;
    };
  }, [firebaseUser, isEmailVerified]);

  // 2. Listen to Firebase memberships
  useEffect(() => {
    if (!authReady || !firebaseUser || !isEmailVerified) return;
    const q = query(collection(db, 'memberships'), where('uid', '==', firebaseUser.uid));
    const unsub = onSnapshot(
      q,
      (snapshot) => {
        const list = snapshot.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Membership, 'id'>) }))
          .filter((m) => m.status === 'active');
        setMemberships(list);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'memberships')
    );
    return () => unsub();
  }, [authReady, firebaseUser, isEmailVerified]);

  // 3. Listen to Firebase restaurants (Super Admin sees all; legacy Firebase owners see only theirs)
  useEffect(() => {
    if (!authReady || !firebaseUser || !isEmailVerified) return;

    const q = isSuperAdmin
      ? query(collection(db, 'restaurants'))
      : query(
          collection(db, 'restaurants'),
          where('memberUids', 'array-contains', firebaseUser.uid)
        );

    const unsub = onSnapshot(
      q,
      (snapshot) => {
        const list = snapshot.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<Restaurant, 'id'>),
        }));
        setFirestoreRestaurants(list);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'restaurants')
    );
    return () => unsub();
  }, [authReady, firebaseUser, isEmailVerified, isSuperAdmin]);

  // Effective restaurants list: strictly ONLY the single authenticated hotel when signed in via Login ID
  const restaurants = useMemo(() => {
    if (isHotelOwnerAuthenticated && hotelSessionRestaurant) {
      return [hotelSessionRestaurant];
    }
    return firestoreRestaurants;
  }, [isHotelOwnerAuthenticated, hotelSessionRestaurant, firestoreRestaurants]);

  // Keep activeTenantId strictly pinned to the authenticated hotel session when using Login ID
  useEffect(() => {
    if (isHotelOwnerAuthenticated && hotelSession) {
      setActiveTenantId(hotelSession.tenantId);
      return;
    }
    setActiveTenantId((prev) => {
      if (prev && firestoreRestaurants.some((r) => r.tenantId === prev)) return prev;
      return firestoreRestaurants[0]?.tenantId ?? null;
    });
  }, [isHotelOwnerAuthenticated, hotelSession, firestoreRestaurants]);

  const safeSetActiveTenantId = useCallback(
    (nextTenantId: string) => {
      // Hotel Owners authenticated via Login ID can NEVER switch to another tenant
      if (isHotelOwnerAuthenticated && hotelSession) {
        setActiveTenantId(hotelSession.tenantId);
        return;
      }
      setActiveTenantId(nextTenantId);
    },
    [isHotelOwnerAuthenticated, hotelSession]
  );

  const activeRestaurant = useMemo(
    () => restaurants.find((r) => r.tenantId === activeTenantId) ?? null,
    [restaurants, activeTenantId]
  );

  const effectiveRole: UserRole = useMemo(() => {
    if (isHotelOwnerAuthenticated) return 'hotel_owner';
    if (isSuperAdmin) return 'super_admin';
    if (!firebaseUser) return 'customer';
    if (activeTenantId) {
      const m = memberships.find((item) => item.tenantId === activeTenantId);
      if (m) return m.role;
    }
    return profile?.primaryRole ?? 'hotel_owner';
  }, [isHotelOwnerAuthenticated, firebaseUser, isSuperAdmin, activeTenantId, memberships, profile]);

  useEffect(() => {
    if (!firebaseUser && !isHotelOwnerAuthenticated && !isSuperAdmin) return;
    if (effectiveRole === 'super_admin') {
      setActiveViewRole((prev) =>
        ['super_admin', 'hotel_owner', 'owner', 'manager', 'waiter', 'kitchen_staff', 'kitchen'].includes(prev)
          ? prev
          : 'super_admin'
      );
    } else if (isOwnerRole(effectiveRole) || effectiveRole === 'manager') {
      setActiveViewRole((prev) =>
        ['hotel_owner', 'owner', 'manager', 'waiter', 'kitchen_staff', 'kitchen'].includes(prev)
          ? prev
          : effectiveRole
      );
    } else {
      setActiveViewRole(effectiveRole);
    }
  }, [effectiveRole, firebaseUser, isHotelOwnerAuthenticated, isSuperAdmin]);

  const signInWithGoogle = async (): Promise<User> => {
    setAuthError(null);
    // Clear any Login ID hotel session & server Super Admin session when switching to Google auth
    setHotelSessionToken(null);
    setHotelSession(null);
    setHotelSessionRestaurant(null);
    setHotelSessionSubscription(null);
    setSuperAdminSessionToken(null);
    setSuperAdminSession(null);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      setIsEmailVerified(Boolean(cred.user.emailVerified));
      return cred.user;
    } catch (error) {
      const msg = formatFirebaseAuthError(error);
      setAuthError(msg);
      throw new Error(msg);
    }
  };

  const signInWithEmailPassword = async (email: string, password: string): Promise<User> => {
    setAuthError(null);
    try {
      const cred = await signInWithEmailAndPassword(auth, email.trim().toLowerCase(), password);
      setIsEmailVerified(Boolean(cred.user.emailVerified));
      return cred.user;
    } catch (error) {
      const msg = formatFirebaseAuthError(error);
      setAuthError(msg);
      throw new Error(msg);
    }
  };

  const signInSuperAdminWithCredentials = async (
    loginId: string,
    password: string
  ): Promise<SuperAdminSessionInfo> => {
    setAuthError(null);
    const res = await fetch('/api/auth/super-admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ loginId: loginId.trim().toLowerCase(), password }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      token?: string;
      session?: SuperAdminSessionInfo;
      error?: string;
    };
    if (!res.ok || !data.token || !data.session) {
      const msg = data.error || 'Invalid Super Admin Login ID or password.';
      setAuthError(msg);
      throw new Error(msg);
    }

    // Strict session isolation: clear any active Hotel Owner session
    setHotelSessionToken(null);
    setHotelSession(null);
    setHotelSessionRestaurant(null);
    setHotelSessionSubscription(null);

    setSuperAdminSessionToken(data.token);
    setSuperAdminSession(data.session);
    setActiveViewRole('super_admin');
    return data.session;
  };

  const getSuperAdminAuthToken = useCallback(async (): Promise<string> => {
    if (superAdminSessionToken) {
      return superAdminSessionToken;
    }
    if (firebaseUser) {
      return firebaseUser.getIdToken();
    }
    throw new Error('Super Admin authentication required.');
  }, [superAdminSessionToken, firebaseUser]);

  const requestPasswordReset = async (email: string): Promise<void> => {
    setAuthError(null);
    try {
      await sendPasswordResetEmail(auth, email.trim().toLowerCase());
    } catch (error) {
      const msg = formatFirebaseAuthError(error);
      setAuthError(msg);
      throw new Error(msg);
    }
  };

  const signInHotelOwnerWithLoginId = async (
    loginId: string,
    password: string
  ): Promise<HotelSessionInfo> => {
    setAuthError(null);
    const res = await fetch('/api/auth/hotel-login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ loginId: loginId.trim().toUpperCase(), password }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      token?: string;
      session?: HotelSessionInfo;
      restaurant?: Restaurant;
      subscription?: SubscriptionRecord | null;
      error?: string;
    };
    if (!res.ok || !data.token || !data.session || !data.restaurant) {
      const msg = data.error || 'Invalid Hotel Login ID or password.';
      setAuthError(msg);
      throw new Error(msg);
    }

    // Ensure no stale Super Admin session (server or Firebase) stays active when logging in as a Hotel Owner
    setSuperAdminSessionToken(null);
    setSuperAdminSession(null);
    if (auth.currentUser) {
      await signOut(auth).catch(() => {});
    }

    setHotelSessionToken(data.token);
    setHotelSession(data.session);
    setHotelSessionRestaurant(data.restaurant);
    setHotelSessionSubscription(data.subscription || null);
    setActiveTenantId(data.session.tenantId);
    setActiveViewRole('hotel_owner');
    return data.session;
  };

  const changeHotelOwnerPassword = async (
    currentPassword: string,
    newPassword: string
  ): Promise<void> => {
    if (!hotelSessionToken) {
      throw new Error('Hotel owner session required to change password.');
    }
    const res = await fetch('/api/auth/change-password', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${hotelSessionToken}`,
      },
      body: JSON.stringify({ currentPassword, newPassword }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      token?: string;
      session?: HotelSessionInfo;
      error?: string;
    };
    if (!res.ok || !data.token || !data.session) {
      throw new Error(data.error || 'Unable to change password.');
    }
    setHotelSessionToken(data.token);
    setHotelSession(data.session);
  };

  const refreshHotelSession = useCallback(async (): Promise<void> => {
    if (!hotelSessionToken) return;
    try {
      const res = await fetch('/api/auth/hotel-session', {
        headers: { Authorization: `Bearer ${hotelSessionToken}` },
        cache: 'no-store',
      });
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          setHotelSessionToken(null);
          setHotelSession(null);
          setHotelSessionRestaurant(null);
          setHotelSessionSubscription(null);
        }
        return;
      }
      const data = (await res.json()) as {
        session: HotelSessionInfo;
        restaurant: Restaurant;
        subscription: SubscriptionRecord | null;
      };
      setHotelSession(data.session);
      setHotelSessionRestaurant(data.restaurant);
      setHotelSessionSubscription(data.subscription);
    } catch {
      // Preserve session across transient network hiccups or server reloads
    }
  }, [hotelSessionToken]);

  const syncHotelSessionWorkspace = useCallback(
    (restaurant: Restaurant, subscription: SubscriptionRecord | null) => {
      setHotelSessionRestaurant(restaurant);
      setHotelSessionSubscription(subscription);
    },
    []
  );

  const logout = async () => {
    setSuperAdminSessionToken(null);
    setSuperAdminSession(null);
    setHotelSessionToken(null);
    setHotelSession(null);
    setHotelSessionRestaurant(null);
    setHotelSessionSubscription(null);
    setAuthError(null);
    if (auth.currentUser) {
      await signOut(auth);
    }
  };

  const triggerDemoSeed = async () => {
    if (!isDemoSeedingAllowedClient()) {
      throw new Error('Demo restaurant seeding is disabled in production.');
    }
    if (!firebaseUser) throw new Error('Super Admin Google sign-in required before seeding demo hotels.');
    return seedDemoEcosystem(firebaseUser.uid, firebaseUser.email || '');
  };

  const clearAuthError = () => setAuthError(null);

  const value: AuthContextValue = {
    firebaseUser,
    isEmailVerified,
    profile,
    authReady,
    isSuperAdmin,
    superAdminSessionToken,
    superAdminSession,
    hotelSessionToken,
    hotelSession,
    hotelSessionRestaurant,
    hotelSessionSubscription,
    isHotelOwnerAuthenticated,
    memberships,
    restaurants,
    activeTenantId,
    activeRestaurant,
    effectiveRole,
    activeViewRole,
    locale,
    setActiveTenantId: safeSetActiveTenantId,
    setActiveViewRole,
    setLocale,
    signInWithGoogle,
    signInWithEmailPassword,
    signInSuperAdminWithCredentials,
    getSuperAdminAuthToken,
    requestPasswordReset,
    signInHotelOwnerWithLoginId,
    changeHotelOwnerPassword,
    refreshHotelSession,
    syncHotelSessionWorkspace,
    logout,
    triggerDemoSeed,
    authError,
    clearAuthError,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
