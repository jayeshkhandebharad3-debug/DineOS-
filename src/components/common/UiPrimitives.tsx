import React, { Component, useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  ExternalLink,
  Lock,
  Printer,
  UtensilsCrossed,
} from 'lucide-react';
import { getPlanDefinition, hasPlanFeature } from '../../lib/domainLogic';
import {
  buildPublicMenuUrl,
  fetchPublicAppOrigin,
  isLocalhostOrigin,
} from '../../lib/publicUrl';
import type { DietaryType, PlanFeatureKey, PlanId } from '../../types/domain';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false, errorMessage: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error.message || 'An unexpected error occurred.',
    };
  }

  render() {
    if (this.state.hasError) {
      let parsedMsg = this.state.errorMessage;
      try {
        const parsed = JSON.parse(this.state.errorMessage) as {
          error?: string;
          operationType?: string;
          path?: string;
        };
        if (parsed.error) {
          parsedMsg = `${parsed.error} (${parsed.operationType || 'operation'} on ${parsed.path || 'resource'})`;
        }
      } catch {
        // plain string message
      }

      return (
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-white border border-slate-200 rounded-xl p-8">
            <div className="flex items-center gap-3 text-red-700 mb-3">
              <AlertTriangle className="w-5 h-5 shrink-0" />
              <h2 className="text-lg font-semibold text-slate-900">
                Something interrupted this view
              </h2>
            </div>
            <p className="text-sm text-slate-600 leading-relaxed mb-6 break-words">
              {parsedMsg}
            </p>
            <button
              type="button"
              onClick={() => {
                this.setState({ hasError: false, errorMessage: '' });
                window.location.reload();
              }}
              className="px-4 py-2 text-sm font-medium bg-[#0B1933] text-white rounded-lg hover:bg-[#12264A] transition-colors whitespace-nowrap"
            >
              Reload DineOS
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

/** Authentic Indian FSSAI vegetarian / non-vegetarian / egg square emblem */
export function DietaryIndicator({
  type,
  showLabel = false,
}: {
  type: DietaryType;
  showLabel?: boolean;
}) {
  const config =
    type === 'veg'
      ? { border: 'border-emerald-700', dot: 'bg-emerald-700', label: 'Veg' }
      : type === 'egg'
      ? { border: 'border-amber-700', dot: 'bg-amber-700', label: 'Egg' }
      : { border: 'border-red-700', dot: 'bg-red-700', label: 'Non-Veg' };

  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 whitespace-nowrap">
      <span
        className={`w-3.5 h-3.5 border ${config.border} rounded-[2px] flex items-center justify-center shrink-0`}
        aria-label={config.label}
      >
        <span className={`w-1.5 h-1.5 rounded-full ${config.dot}`} />
      </span>
      {showLabel && <span>{config.label}</span>}
    </span>
  );
}

/** Resilient dish photography with styled CSS/SVG fallback (Zero-Broken-Image Policy) */
export function DishImage({
  src,
  alt,
  className = 'w-full h-40',
}: {
  src?: string;
  alt: string;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) {
    return (
      <div
        className={`${className} bg-gradient-to-br from-slate-100 via-slate-50 to-cyan-50/60 border border-slate-200/80 flex flex-col items-center justify-center text-slate-400 p-4 text-center`}
      >
        <UtensilsCrossed className="w-6 h-6 text-slate-400 mb-1.5" />
        <span className="text-xs font-medium text-slate-500 line-clamp-2 max-w-[160px]">
          {alt}
        </span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`${className} object-cover`}
    />
  );
}

/** Accessible unboxed status label (No static pill clutter — uses clean text & semantic color) */
export function StatusText({ status }: { status: string }) {
  const normalized = status.toLowerCase();
  let colorClass = 'text-slate-700';
  if (
    ['active', 'approved', 'paid', 'verified', 'ready', 'served', 'completed', 'resolved', 'available'].includes(
      normalized
    )
  ) {
    colorClass = 'text-emerald-700';
  } else if (
    [
      'pending',
      'pending_approval',
      'trial',
      'preparing',
      'accepted',
      'occupied',
      'acknowledged',
      'in progress',
      'pending_verification',
      'reserved',
    ].includes(normalized)
  ) {
    colorClass = 'text-amber-700';
  } else if (
    ['suspended', 'expired', 'failed', 'rejected', 'cancelled', 'bill requested', 'open', 'unpaid', 'past_due', 'high'].includes(
      normalized
    )
  ) {
    colorClass = 'text-red-700';
  }

  const displayLabel = status.includes('_')
    ? status
        .split('_')
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join(' ')
    : status.charAt(0).toUpperCase() + status.slice(1);

  return (
    <span className={`text-xs font-semibold ${colorClass} whitespace-nowrap`}>
      {displayLabel}
    </span>
  );
}

/** Real table QR code generator with publicly accessible /menu/{slug}/{token} URL, PNG download, copy link, and print sheet */
export function QrCodeCard({
  restaurantName,
  restaurantSlug,
  tableNumber,
  tokenId,
  publicBaseUrl,
  onOpenMenu,
}: {
  restaurantName: string;
  restaurantSlug: string;
  tableNumber: string;
  tokenId: string;
  publicBaseUrl?: string;
  onOpenMenu?: (slug: string, tokenId: string) => void;
}) {
  const [serverPublicUrl, setServerPublicUrl] = useState<string | null>(null);
  const [dataUrl, setDataUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    void fetchPublicAppOrigin().then((url) => {
      if (active) setServerPublicUrl(url);
    });
    return () => {
      active = false;
    };
  }, []);

  const effectiveServerUrl = publicBaseUrl?.trim() || serverPublicUrl;
  const menuUrl = buildPublicMenuUrl(
    restaurantSlug,
    tokenId,
    effectiveServerUrl
  );
  const isLocalOnly = isLocalhostOrigin(menuUrl);

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(menuUrl, {
      width: 320,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#0B1933', light: '#FFFFFF' },
    })
      .then((url) => {
        if (active) setDataUrl(url);
      })
      .catch(() => {
        if (active) setDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [menuUrl]);

  const handleDownload = () => {
    if (!dataUrl) return;
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = `${restaurantSlug}-${tableNumber.toLowerCase()}-qr.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(menuUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API unavailable
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
      <div>
        <div className="flex items-baseline justify-between gap-2 mb-1">
          <h4 className="font-display font-semibold text-slate-900">
            Table {tableNumber}
          </h4>
          <span className="text-xs font-mono text-slate-500">{tokenId}</span>
        </div>
        <p className="text-xs text-slate-500 mb-3 truncate">{restaurantName}</p>
        <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 flex items-center justify-center mb-3">
          {dataUrl ? (
            <img
              src={dataUrl}
              alt={`QR Code for ${restaurantName} Table ${tableNumber}`}
              className="w-40 h-40"
            />
          ) : (
            <div className="w-40 h-40 flex items-center justify-center text-xs text-slate-400">
              Generating QR...
            </div>
          )}
        </div>
        <div className="mb-2 flex items-center justify-between gap-1.5 bg-slate-50 border border-slate-200/80 rounded-lg px-2.5 py-1.5 no-print">
          <span
            className="text-[11px] font-mono text-slate-600 truncate"
            title={menuUrl}
          >
            {menuUrl}
          </span>
          <button
            type="button"
            onClick={() => void handleCopyUrl()}
            className="text-slate-500 hover:text-[#0B1933] shrink-0 p-0.5"
            title="Copy Public Menu URL"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
          </button>
        </div>
        {isLocalOnly && (
          <p className="mb-2 text-[11px] text-amber-700 no-print">
            Localhost link detected. Set a public domain above before printing table standees.
          </p>
        )}
      </div>
      <div className="flex items-center gap-2 pt-2 border-t border-slate-100 no-print">
        <button
          type="button"
          onClick={handleDownload}
          className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium bg-[#0B1933] text-white rounded-lg hover:bg-[#12264A] transition-colors whitespace-nowrap"
        >
          <Download className="w-3.5 h-3.5" />
          Download PNG
        </button>
        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex items-center justify-center px-2.5 py-2 text-xs font-medium border border-slate-200 text-slate-700 rounded-lg hover:bg-slate-50 transition-colors"
          title="Print QR Card"
        >
          <Printer className="w-3.5 h-3.5" />
        </button>
        {onOpenMenu && (
          <button
            type="button"
            onClick={() => onOpenMenu(restaurantSlug, tokenId)}
            className="inline-flex items-center justify-center px-2.5 py-2 text-xs font-medium border border-cyan-200 text-cyan-800 bg-cyan-50/50 rounded-lg hover:bg-cyan-50 transition-colors"
            title="Preview Live Digital QR Menu"
          >
            <ExternalLink className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}

/** Subscription Plan Feature Gate */
export function PlanFeatureGate({
  planId,
  feature,
  requiredPlanName,
  featureTitle,
  onUpgradeClick,
  children,
}: {
  planId: PlanId;
  feature: PlanFeatureKey;
  requiredPlanName: 'Starter' | 'Professional' | 'Premium';
  featureTitle: string;
  onUpgradeClick?: () => void;
  children: React.ReactNode;
}) {
  if (hasPlanFeature(planId, feature)) {
    return <>{children}</>;
  }
  const currentPlan = getPlanDefinition(planId);
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-8 max-w-2xl">
      <div className="flex items-center gap-3 mb-3">
        <div className="w-10 h-10 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
          <Lock className="w-5 h-5" />
        </div>
        <div>
          <h3 className="font-display text-lg font-semibold text-slate-900">
            {featureTitle} requires the {requiredPlanName} plan
          </h3>
          <p className="text-xs text-slate-500">
            Current subscription: {currentPlan.name} (₹{currentPlan.monthlyPriceInr}/month)
          </p>
        </div>
      </div>
      <p className="text-sm text-slate-600 leading-relaxed mb-5">
        Upgrade your restaurant plan to unlock {featureTitle.toLowerCase()} across all staff and dining tables. Subscription upgrades are activated once payment is verified by Super Admin or via Cashfree webhook.
      </p>
      {onUpgradeClick && (
        <button
          type="button"
          onClick={onUpgradeClick}
          className="px-4 py-2 text-sm font-medium bg-[#0B1933] text-white rounded-lg hover:bg-[#12264A] transition-colors whitespace-nowrap"
        >
          View Subscription &amp; Upgrade
        </button>
      )}
    </div>
  );
}
