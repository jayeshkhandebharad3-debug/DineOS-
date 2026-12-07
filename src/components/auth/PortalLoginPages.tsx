import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  KeyRound,
  Lock,
  LogOut,
  ShieldAlert,
  ShieldCheck,
  Store,
  UtensilsCrossed,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';

/**
 * Dedicated Super Admin Login Portal (/super-admin-login).
 * Authenticates the registered DineOS Super Admin with server-verified Login ID + Password
 * (or verified Google Sign-In) and links exclusively to /super-admin-recovery for Forgot Password.
 * Zero hardcoded credentials or security answers in frontend code.
 */
export function SuperAdminLoginPage() {
  const navigate = useNavigate();
  const {
    firebaseUser,
    authReady,
    isSuperAdmin,
    signInSuperAdminWithCredentials,
    signInWithGoogle,
    logout,
    authError,
    clearAuthError,
  } = useAuth();

  const [loginId, setLoginId] = useState('');
  const [password, setPassword] = useState('');
  const [signingIn, setSigningIn] = useState(false);
  const [hasPasswordConfigured, setHasPasswordConfigured] = useState<boolean | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (authReady && isSuperAdmin) {
      navigate('/super-admin', { replace: true });
    }
  }, [authReady, isSuperAdmin, navigate]);

  useEffect(() => {
    let active = true;
    fetch('/api/auth/super-admin/status')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { hasPasswordConfigured?: boolean } | null) => {
        if (active && data && typeof data.hasPasswordConfigured === 'boolean') {
          setHasPasswordConfigured(data.hasPasswordConfigured);
        }
      })
      .catch(() => {
        // Ignore status probe error; login handler surfaces server errors directly
      });
    return () => {
      active = false;
    };
  }, []);

  const handleCredentialLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    clearAuthError();

    const cleanLoginId = loginId.trim().toLowerCase();
    if (!cleanLoginId || !password) {
      setLocalError('Please enter your Super Admin Login ID and password.');
      return;
    }

    setSigningIn(true);
    try {
      await signInSuperAdminWithCredentials(cleanLoginId, password);
      navigate('/super-admin', { replace: true });
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setSigningIn(false);
    }
  };

  const handleGoogleLogin = async () => {
    setLocalError(null);
    clearAuthError();
    setSigningIn(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to sign in with Google.');
    } finally {
      setSigningIn(false);
    }
  };

  if (!authReady && !isSuperAdmin) {
    return (
      <div className="min-h-screen bg-[#141110] text-[#FBF7F0] flex items-center justify-center p-6">
        <div className="text-center space-y-2">
          <div className="w-8 h-8 border-2 border-[#C6A15B] border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-sm text-[#D6C7B2]">Verifying DineOS Super Admin session...</p>
        </div>
      </div>
    );
  }

  const displayError = localError || authError;

  return (
    <div className="min-h-screen bg-[#141110] text-[#FBF7F0] flex flex-col justify-between p-6">
      <div className="max-w-5xl w-full mx-auto flex items-center justify-between">
        <button
          type="button"
          onClick={() => navigate('/')}
          className="inline-flex items-center gap-2 text-xs font-medium text-[#D6C7B2] hover:text-[#FBF7F0] transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to DineOS
        </button>
        <button
          type="button"
          onClick={() => navigate('/owner-login')}
          className="text-xs font-medium text-[#C6A15B] hover:text-[#E5C784] transition-colors"
        >
          Hotel Owner Login →
        </button>
      </div>

      <div className="max-w-md w-full mx-auto my-10 bg-[#1D1816] border border-[#C6A15B]/20 rounded-2xl p-8 shadow-2xl space-y-5">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-[#6B1D2A] border border-[#C6A15B]/30 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-6 h-6 text-[#E5C784]" />
          </div>
          <div>
            <p className="text-xs font-medium text-[#C6A15B]">Platform Owner Console</p>
            <h1 className="font-display text-2xl font-semibold text-[#FBF7F0] tracking-tight">
              DineOS Super Admin
            </h1>
          </div>
        </div>

        <p className="text-sm text-[#D6C7B2] leading-relaxed">
          Restricted to the verified DineOS platform administrator for Hotel Management, Login ID
          provisioning, subscriptions, and platform-wide sales oversight.
        </p>

        {hasPasswordConfigured === false && (
          <div className="p-3.5 rounded-xl bg-amber-950/60 border border-amber-600/50 text-xs text-amber-100 space-y-2">
            <p className="font-semibold text-amber-300">First-Time Password Setup Required</p>
            <p className="leading-relaxed">
              No server password has been set yet for the Super Admin account. Verify your identity
              via Forgot Password to create your secure Super Admin password, or sign in with
              Google below.
            </p>
            <button
              type="button"
              onClick={() => navigate('/super-admin-recovery')}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#E5C784] hover:underline"
            >
              <KeyRound className="w-3.5 h-3.5" />
              Set Super Admin Password Now →
            </button>
          </div>
        )}

        {displayError && (
          <div className="p-3 rounded-lg bg-red-950/70 border border-red-700/60 text-xs text-red-200 leading-relaxed">
            {displayError}
          </div>
        )}

        {firebaseUser && !isSuperAdmin ? (
          <div className="space-y-4">
            <div className="p-4 rounded-xl bg-red-950/60 border border-red-800/70 space-y-2">
              <div className="flex items-center gap-2 text-red-300 font-semibold text-sm">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                Access Denied — Not a Super Admin Account
              </div>
              <p className="text-xs text-red-200/90 leading-relaxed">
                Signed in as <span className="font-mono">{firebaseUser.email}</span>. This account
                does not hold Super Admin privileges.
              </p>
            </div>
            <div className="flex flex-col gap-2.5">
              <button
                type="button"
                onClick={() => navigate('/owner-login')}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-medium bg-[#6B1D2A] text-[#FBF7F0] rounded-lg hover:bg-[#7F2433] transition-colors"
              >
                Go to Hotel Owner Login
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => void logout()}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-xs font-medium text-[#D6C7B2] border border-white/15 rounded-lg hover:bg-white/5 transition-colors"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out &amp; Switch Account
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <form onSubmit={(e) => void handleCredentialLogin(e)} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-[#D6C7B2] mb-1.5">
                  Super Admin Login ID
                </label>
                <input
                  type="email"
                  autoComplete="username"
                  required
                  value={loginId}
                  onChange={(e) => setLoginId(e.target.value)}
                  placeholder="Enter registered administrator email"
                  className="w-full px-3.5 py-2.5 text-sm bg-[#141110] border border-white/15 rounded-lg text-[#FBF7F0] placeholder:text-stone-500 focus:outline-none focus:border-[#C6A15B]"
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-medium text-[#D6C7B2]">Password</label>
                  <button
                    type="button"
                    onClick={() => navigate('/super-admin-recovery')}
                    className="text-[11px] font-medium text-[#C6A15B] hover:text-[#E5C784] hover:underline"
                  >
                    Forgot Password?
                  </button>
                </div>
                <input
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter Super Admin password"
                  className="w-full px-3.5 py-2.5 text-sm bg-[#141110] border border-white/15 rounded-lg text-[#FBF7F0] placeholder:text-stone-500 focus:outline-none focus:border-[#C6A15B]"
                />
              </div>
              <button
                type="submit"
                disabled={signingIn}
                className="w-full inline-flex items-center justify-center gap-2 py-3 px-4 text-sm font-semibold bg-[#C6A15B] text-[#141110] rounded-lg hover:bg-[#D4B26E] transition-colors disabled:opacity-60"
              >
                <Lock className="w-4 h-4" />
                {signingIn ? 'Verifying Credentials...' : 'Sign In to Super Admin Console'}
              </button>
            </form>

            <div className="relative flex items-center py-1">
              <div className="flex-grow border-t border-white/10" />
              <span className="px-3 text-[11px] text-stone-400">Or Google authentication</span>
              <div className="flex-grow border-t border-white/10" />
            </div>

            <button
              type="button"
              disabled={signingIn}
              onClick={() => void handleGoogleLogin()}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-xs font-semibold bg-white/10 text-[#FBF7F0] border border-white/15 rounded-lg hover:bg-white/15 transition-colors disabled:opacity-60"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-[#C6A15B]" />
              {signingIn ? 'Verifying...' : 'Sign In with Verified Super Admin Google'}
            </button>
          </div>
        )}

        <div className="pt-4 border-t border-white/10 text-[11px] text-stone-400 space-y-1">
          <p>Protected by scrypt password hashing, signed sessions, and SUPER_ADMIN role enforcement.</p>
          <p>Zero credentials stored in frontend code. Independent from Hotel Owner sessions.</p>
        </div>
      </div>

      <p className="text-center text-xs text-stone-500">
        DineOS · Smart Restaurant Management System
      </p>
    </div>
  );
}

/**
 * Dedicated Hotel Owner Login Portal (/owner-login).
 * Strict Unique Login ID + Password authentication (ZERO OTP, ZERO public sign-up,
 * and ZERO self-service Forgot Password — hotel passwords are reset strictly by Super Admin).
 */
export function HotelOwnerLoginPage() {
  const navigate = useNavigate();
  const {
    authReady,
    isHotelOwnerAuthenticated,
    hotelSession,
    signInHotelOwnerWithLoginId,
    logout,
    authError,
    clearAuthError,
  } = useAuth();

  const [loginId, setLoginId] = useState('');
  const [password, setPassword] = useState('');
  const [signingIn, setSigningIn] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (isHotelOwnerAuthenticated) {
      navigate('/owner-dashboard', { replace: true });
    }
  }, [isHotelOwnerAuthenticated, navigate]);

  const handleHotelOwnerLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    clearAuthError();

    const cleanedId = loginId.trim().toUpperCase();
    if (!cleanedId || !password) {
      setLocalError('Enter your assigned Hotel Login ID and password.');
      return;
    }

    setSigningIn(true);
    try {
      await signInHotelOwnerWithLoginId(cleanedId, password);
      navigate('/owner-dashboard', { replace: true });
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setSigningIn(false);
    }
  };

  if (!authReady && !isHotelOwnerAuthenticated) {
    return (
      <div className="min-h-screen bg-[#FBF7F0] flex items-center justify-center p-6">
        <div className="text-center space-y-2">
          <div className="w-8 h-8 border-2 border-[#6B1D2A] border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-sm text-stone-600">Loading DineOS Hotel Portal...</p>
        </div>
      </div>
    );
  }

  const displayError = localError || authError;

  return (
    <div className="min-h-screen bg-[#FBF7F0] text-[#1C1715] flex flex-col justify-between p-6">
      <div className="max-w-5xl w-full mx-auto flex items-center justify-between gap-4">
        <button
          type="button"
          onClick={() => navigate('/')}
          className="inline-flex items-center gap-2 text-xs font-medium text-stone-600 hover:text-[#6B1D2A] transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to DineOS
        </button>
        <button
          type="button"
          onClick={() => navigate('/super-admin-login')}
          className="text-xs font-medium text-stone-500 hover:text-[#6B1D2A] transition-colors"
        >
          Super Admin Portal →
        </button>
      </div>

      <div className="max-w-md w-full mx-auto my-8 bg-white border border-stone-200/90 rounded-2xl p-8 shadow-sm space-y-6">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-[#1C1715] text-[#C6A15B] flex items-center justify-center shrink-0">
            <UtensilsCrossed className="w-5 h-5" />
          </div>
          <div>
            <p className="text-xs font-medium text-[#6B1D2A]">DineOS Partner Access</p>
            <h1 className="font-display text-2xl font-semibold text-[#1C1715] tracking-tight">
              Hotel Owner Login
            </h1>
          </div>
        </div>

        <p className="text-sm text-stone-600 leading-relaxed">
          Sign in with the unique Hotel Login ID and password issued by your DineOS Super Admin to
          open your isolated hotel dashboard.
        </p>

        {displayError && (
          <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 leading-relaxed">
            {displayError}
          </div>
        )}

        {isHotelOwnerAuthenticated && hotelSession ? (
          <div className="space-y-3">
            <div className="p-4 rounded-xl bg-[#FBF7F0] border border-stone-200 text-xs text-stone-700 space-y-1">
              <p className="font-semibold text-[#1C1715]">{hotelSession.hotelName}</p>
              <p>
                Login ID:{' '}
                <span className="font-mono font-semibold text-[#6B1D2A]">
                  {hotelSession.loginId}
                </span>
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate('/owner-dashboard', { replace: true })}
              className="w-full inline-flex items-center justify-center gap-2 py-3 px-4 text-sm font-semibold bg-[#6B1D2A] text-[#FBF7F0] rounded-lg hover:bg-[#7F2433] transition-colors"
            >
              Open My Hotel Dashboard
              <ArrowRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => void logout()}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-xs font-medium text-stone-600 border border-stone-200 rounded-lg hover:bg-stone-50 transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        ) : (
          <form onSubmit={(e) => void handleHotelOwnerLogin(e)} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-stone-700 mb-1.5">
                Unique Hotel Login ID
              </label>
              <input
                type="text"
                autoComplete="username"
                required
                value={loginId}
                onChange={(e) => setLoginId(e.target.value.toUpperCase())}
                placeholder="DOS-HOTEL-1234"
                className="w-full px-3.5 py-2.5 text-sm font-mono uppercase border border-stone-300 rounded-lg focus:outline-none focus:border-[#6B1D2A]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-stone-700 mb-1.5">Password</label>
              <input
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your hotel password"
                className="w-full px-3.5 py-2.5 text-sm border border-stone-300 rounded-lg focus:outline-none focus:border-[#6B1D2A]"
              />
            </div>

            <button
              type="submit"
              disabled={signingIn}
              className="w-full inline-flex items-center justify-center gap-2 py-3 px-4 text-sm font-semibold bg-[#6B1D2A] text-[#FBF7F0] rounded-lg hover:bg-[#7F2433] transition-colors disabled:opacity-60"
            >
              <Lock className="w-4 h-4 text-[#E5C784]" />
              {signingIn ? 'Signing In...' : 'Login to Hotel Dashboard'}
            </button>

            <div className="pt-3 border-t border-stone-100 text-xs text-stone-500 flex items-start gap-2">
              <Store className="w-4 h-4 text-[#C6A15B] shrink-0 mt-0.5" />
              <span>
                Hotel accounts and password resets are managed exclusively by your DineOS Super
                Admin. Contact DineOS support if you need your Login ID or a new temporary password.
              </span>
            </div>
          </form>
        )}
      </div>

      <p className="text-center text-xs text-stone-500">
        DineOS · Smart Restaurant Management System
      </p>
    </div>
  );
}
