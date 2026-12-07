import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Calendar,
  CheckCircle2,
  KeyRound,
  Lock,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';

/**
 * Dedicated Super Admin-Only Password Recovery Page (/super-admin-recovery).
 * Verifies the registered Super Admin Login ID and server-side security question
 * ("What's your DOB?") before issuing a single-use reset token.
 *
 * Strict Access Control:
 * - Blocked for Hotel Owner sessions and Hotel Owner accounts.
 * - Zero hardcoded passwords or security answers in frontend code.
 * - All previous Super Admin sessions are invalidated upon password reset.
 */
export function SuperAdminRecoveryPage() {
  const navigate = useNavigate();
  const { isHotelOwnerAuthenticated, logout } = useAuth();

  const [step, setStep] = useState<'verify' | 'reset' | 'done'>('verify');
  const [loginId, setLoginId] = useState('');
  const [securityAnswer, setSecurityAnswer] = useState('');
  const [recoveryToken, setRecoveryToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const handleVerifyIdentity = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const cleanedLoginId = loginId.trim().toLowerCase();
    const cleanedDob = securityAnswer.trim();

    if (!cleanedLoginId || !cleanedDob) {
      setError('Enter your registered Super Admin Login ID and answer the security question.');
      return;
    }

    setBusy(true);
    try {
      const res = await fetch('/api/auth/super-admin/recovery/verify', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-DineOS-Portal': 'super-admin-recovery',
        },
        body: JSON.stringify({
          loginId: cleanedLoginId,
          securityAnswer: cleanedDob,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        verified?: boolean;
        recoveryToken?: string;
        error?: string;
      };
      if (!res.ok || !data.verified || !data.recoveryToken) {
        throw new Error(
          data.error || 'Verification failed. Check your Login ID and security answer.'
        );
      }

      setRecoveryToken(data.recoveryToken);
      setSecurityAnswer('');
      setStep('reset');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to verify Super Admin identity.');
    } finally {
      setBusy(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (newPassword.trim().length < 8) {
      setError('New password must be at least 8 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New password and Confirm New Password do not match.');
      return;
    }

    setBusy(true);
    try {
      const res = await fetch('/api/auth/super-admin/recovery/reset', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-DineOS-Portal': 'super-admin-recovery',
        },
        body: JSON.stringify({
          recoveryToken,
          newPassword,
          confirmPassword,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: string;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Unable to reset Super Admin password.');
      }

      setRecoveryToken('');
      setNewPassword('');
      setConfirmPassword('');
      setSuccessMessage(
        data.message ||
          'Super Admin password has been reset securely. All previous sessions have been signed out.'
      );
      setStep('done');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Password reset failed.');
    } finally {
      setBusy(false);
    }
  };

  if (isHotelOwnerAuthenticated) {
    return (
      <div className="min-h-screen bg-[#141110] text-[#FBF7F0] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-[#1D1816] border border-red-800/60 rounded-2xl p-8 space-y-5 shadow-2xl">
          <div className="flex items-center gap-3 text-red-300">
            <ShieldAlert className="w-6 h-6 shrink-0" />
            <h1 className="font-display text-xl font-semibold text-[#FBF7F0]">
              Access Restricted — Super Admin Only
            </h1>
          </div>
          <p className="text-sm text-[#D6C7B2] leading-relaxed">
            Super Admin password recovery is strictly isolated from Hotel Owner accounts. Hotel
            Owners must contact their DineOS Super Admin to reset hotel credentials.
          </p>
          <div className="flex flex-col gap-2.5">
            <button
              type="button"
              onClick={() => navigate('/owner-dashboard', { replace: true })}
              className="w-full py-2.5 px-4 text-sm font-semibold bg-[#6B1D2A] text-[#FBF7F0] rounded-lg hover:bg-[#7F2433] transition-colors"
            >
              Return to My Hotel Dashboard
            </button>
            <button
              type="button"
              onClick={() => void logout()}
              className="w-full py-2.5 px-4 text-xs font-medium text-[#D6C7B2] border border-white/15 rounded-lg hover:bg-white/5 transition-colors"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#141110] text-[#FBF7F0] flex flex-col justify-between p-6">
      <div className="max-w-5xl w-full mx-auto flex items-center justify-between">
        <button
          type="button"
          onClick={() => navigate('/super-admin-login')}
          className="inline-flex items-center gap-2 text-xs font-medium text-[#D6C7B2] hover:text-[#FBF7F0] transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Super Admin Login
        </button>
        <button
          type="button"
          onClick={() => navigate('/')}
          className="text-xs font-medium text-[#C6A15B] hover:text-[#E5C784] transition-colors"
        >
          DineOS Home
        </button>
      </div>

      <div className="max-w-md w-full mx-auto my-10 bg-[#1D1816] border border-[#C6A15B]/25 rounded-2xl p-8 shadow-2xl space-y-6">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-[#6B1D2A] border border-[#C6A15B]/30 flex items-center justify-center shrink-0">
            <KeyRound className="w-5 h-5 text-[#E5C784]" />
          </div>
          <div>
            <p className="text-xs font-medium text-[#C6A15B]">Super Admin Recovery</p>
            <h1 className="font-display text-2xl font-semibold text-[#FBF7F0] tracking-tight">
              Reset Admin Password
            </h1>
          </div>
        </div>

        {/* Step progress indicator */}
        <div className="grid grid-cols-3 gap-2 text-[11px] font-medium">
          <div
            className={`px-2.5 py-1.5 rounded-lg border text-center ${
              step === 'verify'
                ? 'bg-[#6B1D2A]/40 border-[#C6A15B]/60 text-[#FBF7F0]'
                : 'bg-emerald-950/40 border-emerald-700/40 text-emerald-300'
            }`}
          >
            1. Verify DOB
          </div>
          <div
            className={`px-2.5 py-1.5 rounded-lg border text-center ${
              step === 'reset'
                ? 'bg-[#6B1D2A]/40 border-[#C6A15B]/60 text-[#FBF7F0]'
                : step === 'done'
                ? 'bg-emerald-950/40 border-emerald-700/40 text-emerald-300'
                : 'bg-white/5 border-white/10 text-stone-500'
            }`}
          >
            2. New Password
          </div>
          <div
            className={`px-2.5 py-1.5 rounded-lg border text-center ${
              step === 'done'
                ? 'bg-emerald-950/40 border-emerald-700/40 text-emerald-300'
                : 'bg-white/5 border-white/10 text-stone-500'
            }`}
          >
            3. Confirmed
          </div>
        </div>

        {error && (
          <div className="p-3.5 rounded-lg bg-red-950/70 border border-red-700/60 text-xs text-red-200 leading-relaxed">
            {error}
          </div>
        )}

        {step === 'verify' && (
          <form onSubmit={(e) => void handleVerifyIdentity(e)} className="space-y-4">
            <p className="text-xs text-[#D6C7B2] leading-relaxed">
              Enter your registered DineOS Super Admin Login ID and answer the security question
              below to verify ownership.
            </p>

            <div>
              <label className="block text-xs font-medium text-[#D6C7B2] mb-1.5">
                Registered Super Admin Login ID
              </label>
              <input
                type="email"
                autoComplete="username"
                required
                value={loginId}
                onChange={(e) => setLoginId(e.target.value)}
                placeholder="Enter registered Super Admin email"
                className="w-full px-3.5 py-2.5 text-sm bg-[#141110] border border-white/15 rounded-lg text-[#FBF7F0] placeholder:text-stone-500 focus:outline-none focus:border-[#C6A15B]"
              />
            </div>

            <div className="p-4 rounded-xl bg-[#141110] border border-[#C6A15B]/25 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#E5C784]">
                <Calendar className="w-4 h-4" />
                <span>Security Question</span>
              </div>
              <p className="text-sm font-medium text-[#FBF7F0]">What&apos;s your DOB?</p>
              <input
                type="text"
                required
                autoComplete="off"
                value={securityAnswer}
                onChange={(e) => setSecurityAnswer(e.target.value)}
                placeholder="DD/MM/YYYY or DD-MM-YYYY"
                className="w-full px-3.5 py-2.5 text-sm bg-[#1D1816] border border-white/15 rounded-lg text-[#FBF7F0] placeholder:text-stone-500 focus:outline-none focus:border-[#C6A15B]"
              />
            </div>

            <button
              type="submit"
              disabled={busy}
              className="w-full inline-flex items-center justify-center gap-2 py-3 px-4 text-sm font-semibold bg-[#C6A15B] text-[#141110] rounded-lg hover:bg-[#D4B26E] transition-colors disabled:opacity-60"
            >
              <ShieldCheck className="w-4 h-4" />
              {busy ? 'Verifying Answer...' : 'Verify Security Answer'}
            </button>
          </form>
        )}

        {step === 'reset' && (
          <form onSubmit={(e) => void handleResetPassword(e)} className="space-y-4">
            <div className="p-3 rounded-lg bg-emerald-950/60 border border-emerald-700/50 text-xs text-emerald-200">
              Identity verified. Create a strong new Super Admin password below (minimum 8
              characters).
            </div>

            <div>
              <label className="block text-xs font-medium text-[#D6C7B2] mb-1.5">
                New Password
              </label>
              <input
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Enter new Super Admin password"
                className="w-full px-3.5 py-2.5 text-sm bg-[#141110] border border-white/15 rounded-lg text-[#FBF7F0] placeholder:text-stone-500 focus:outline-none focus:border-[#C6A15B]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#D6C7B2] mb-1.5">
                Confirm New Password
              </label>
              <input
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter new Super Admin password"
                className="w-full px-3.5 py-2.5 text-sm bg-[#141110] border border-white/15 rounded-lg text-[#FBF7F0] placeholder:text-stone-500 focus:outline-none focus:border-[#C6A15B]"
              />
            </div>

            <button
              type="submit"
              disabled={busy}
              className="w-full inline-flex items-center justify-center gap-2 py-3 px-4 text-sm font-semibold bg-[#C6A15B] text-[#141110] rounded-lg hover:bg-[#D4B26E] transition-colors disabled:opacity-60"
            >
              <Lock className="w-4 h-4" />
              {busy ? 'Saving New Password...' : 'Save New Super Admin Password'}
            </button>
          </form>
        )}

        {step === 'done' && (
          <div className="space-y-4">
            <div className="p-4 rounded-xl bg-emerald-950/60 border border-emerald-700/60 space-y-2">
              <div className="flex items-center gap-2 text-emerald-300 font-semibold text-sm">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                Password Reset Successful
              </div>
              <p className="text-xs text-emerald-100/90 leading-relaxed">
                {successMessage ||
                  'Your new Super Admin password is saved and all previous login sessions have been invalidated.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate('/super-admin-login', { replace: true })}
              className="w-full inline-flex items-center justify-center gap-2 py-3 px-4 text-sm font-semibold bg-[#C6A15B] text-[#141110] rounded-lg hover:bg-[#D4B26E] transition-colors"
            >
              <ShieldCheck className="w-4 h-4" />
              Continue to Super Admin Login
            </button>
          </div>
        )}

        <div className="pt-4 border-t border-white/10 text-[11px] text-stone-400 space-y-1">
          <p>Restricted strictly to the DineOS Super Admin account.</p>
          <p>Protected by server-side cryptographic verification, rate limiting, and lockout.</p>
        </div>
      </div>

      <p className="text-center text-xs text-stone-500">
        DineOS · Smart Restaurant Management System
      </p>
    </div>
  );
}
