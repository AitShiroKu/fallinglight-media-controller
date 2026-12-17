import React, { useEffect, useMemo, useState } from 'react';
import {
  Smartphone,
  QrCode,
  X,
  Copy,
  Check,
  Wifi,
  RefreshCw,
  ShieldAlert,
  Video,
  Radio,
} from 'lucide-react';
import { useI18n } from '../services/i18n';
import { useSwitcherStore } from '../stores/useSwitcherStore';
import { generateQrPathData } from '../utils/qrcode';

interface NetworkInfoResponse {
  port: number;
  lanIps: string[];
}

interface PhoneCamModalProps {
  isOpen: boolean;
  onClose: () => void;
}

function formatHostWithPort(ip: string, port: number, protocol: string): string {
  const isDefaultPort =
    (protocol === 'http:' && port === 80) || (protocol === 'https:' && port === 443);
  return isDefaultPort ? ip : `${ip}:${port}`;
}

function isLoopbackHost(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1' || hostname === '[::1]';
}

export default function PhoneCamModal({ isOpen, onClose }: PhoneCamModalProps) {
  const { t } = useI18n();
  const {
    phoneCameras,
    broadcasterConnected,
    ensurePhoneCamReady,
    requestPhoneCameraOffer,
  } = useSwitcherStore();

  const [networkInfo, setNetworkInfo] = useState<NetworkInfoResponse | null>(null);
  const [loadingNet, setLoadingNet] = useState(false);
  const [selectedHost, setSelectedHost] = useState<string>('');
  const [copied, setCopied] = useState(false);

  const protocol = typeof window !== 'undefined' ? window.location.protocol : 'http:';
  const currentHost = typeof window !== 'undefined' ? window.location.host : 'localhost:6140';
  const currentHostname = typeof window !== 'undefined' ? window.location.hostname : 'localhost';

  const fetchNetworkInfo = async () => {
    setLoadingNet(true);
    try {
      const res = await fetch('/api/switcher/network-info');
      if (res.ok) {
        const data = (await res.json()) as NetworkInfoResponse;
        setNetworkInfo({
          port: typeof data.port === 'number' ? data.port : Number(window.location.port || 6140),
          lanIps: Array.isArray(data.lanIps) ? data.lanIps : [],
        });
      }
    } catch {
      // Fallback to current host if request fails
    } finally {
      setLoadingNet(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    ensurePhoneCamReady().catch(() => {});
    fetchNetworkInfo();
  }, [isOpen, ensurePhoneCamReady]);

  const hostOptions = useMemo(() => {
    const options: Array<{ value: string; url: string; label: string; isLan: boolean }> = [];
    const seen = new Set<string>();

    const addOption = (url: string, label: string, isLan: boolean) => {
      if (!seen.has(url)) {
        seen.add(url);
        options.push({ value: url, url, label, isLan });
      }
    };

    // When accessed over HTTPS (e.g. ZakuraCloud reverse proxy), put the current HTTPS origin first
    if (protocol === 'https:' && currentHost) {
      addOption(
        `${protocol}//${currentHost}/cam`,
        `HTTPS — ${currentHost}`,
        !isLoopbackHost(currentHostname)
      );
    }

    const port = networkInfo?.port ?? Number(window.location.port || 6140);
    if (networkInfo?.lanIps?.length) {
      for (const ip of networkInfo.lanIps) {
        const hostVal = formatHostWithPort(ip, port, 'http:');
        addOption(`http://${hostVal}/cam`, `LAN (HTTP) — ${hostVal}`, true);
      }
    }

    if (currentHost) {
      addOption(
        `${protocol}//${currentHost}/cam`,
        `${t('phone_cam_current_host')} — ${currentHost}`,
        !isLoopbackHost(currentHostname)
      );
    }

    return options;
  }, [networkInfo, protocol, currentHost, currentHostname, t]);

  useEffect(() => {
    if (!isOpen || hostOptions.length === 0) return;
    if (selectedHost && hostOptions.some((o) => o.value === selectedHost)) return;

    // Prefer first LAN IP if browsing from localhost, otherwise prefer current origin
    if (isLoopbackHost(currentHostname)) {
      const firstLan = hostOptions.find((o) => o.isLan);
      setSelectedHost(firstLan ? firstLan.value : hostOptions[0].value);
    } else {
      const currentUrl = `${protocol}//${currentHost}/cam`;
      const matchCurrent = hostOptions.find((o) => o.value === currentUrl);
      setSelectedHost(matchCurrent ? matchCurrent.value : hostOptions[0].value);
    }
  }, [isOpen, hostOptions, selectedHost, protocol, currentHost, currentHostname]);

  const camUrl = selectedHost || `${protocol}//${currentHost}/cam`;

  const qrData = useMemo(() => {
    try {
      return generateQrPathData(camUrl, { ecLevel: 'M', margin: 4 });
    } catch {
      return null;
    }
  }, [camUrl]);

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(camUrl);
    } catch {
      const input = document.createElement('input');
      input.value = camUrl;
      document.body.appendChild(input);
      input.select();
      document.execCommand('copy');
      document.body.removeChild(input);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-dark-800 border border-dark-500 rounded-2xl w-full max-w-xl max-h-[88vh] flex flex-col overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-dark-600 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-emerald-500/15 border border-emerald-500/35 flex items-center justify-center text-emerald-400">
              <Smartphone className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-white leading-tight">
                {t('phone_cam_modal_title')}
              </h3>
              <p className="text-[11px] text-muted">
                {t('phone_cam_modal_subtitle')}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span
              className={`text-[10px] font-mono px-2 py-0.5 rounded-full border flex items-center gap-1.5 ${
                broadcasterConnected
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                  : 'bg-amber-500/15 border-amber-500/40 text-amber-300'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  broadcasterConnected ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'
                }`}
              />
              {broadcasterConnected ? t('phone_cam_studio_ready') : t('switcher_connecting')}
            </span>
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-dark-700 text-muted hover:text-white transition"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-4 overflow-y-auto flex flex-col gap-4">
          {/* QR Code & Network Selector */}
          <div className="grid grid-cols-1 sm:grid-cols-[200px_1fr] gap-4 items-center bg-dark-900/70 border border-dark-600/70 rounded-2xl p-3.5">
            {/* Offline QR Code */}
            <div className="flex flex-col items-center justify-center">
              <div className="bg-white p-2.5 rounded-xl shadow-md">
                {qrData ? (
                  <svg
                    width={168}
                    height={168}
                    viewBox={`0 0 ${qrData.viewBox} ${qrData.viewBox}`}
                    shapeRendering="crispEdges"
                    className="block w-[168px] h-[168px]"
                    role="img"
                    aria-label={camUrl}
                  >
                    <rect width="100%" height="100%" fill="#ffffff" />
                    <path d={qrData.path} fill="#090b12" />
                  </svg>
                ) : (
                  <div className="w-[168px] h-[168px] flex items-center justify-center text-gray-400">
                    <QrCode className="w-10 h-10" />
                  </div>
                )}
              </div>
              <span className="text-[10px] text-muted mt-1.5 text-center">
                {t('phone_cam_scan_hint')}
              </span>
            </div>

            {/* Host selector & Copy URL */}
            <div className="flex flex-col gap-3 min-w-0">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] font-semibold text-gray-300 flex items-center gap-1.5">
                    <Wifi className="w-3.5 h-3.5 text-accent-light" />
                    {t('phone_cam_select_ip')}
                  </label>
                  <button
                    onClick={fetchNetworkInfo}
                    disabled={loadingNet}
                    className="text-[10px] text-muted hover:text-white flex items-center gap-1 transition disabled:opacity-50"
                    title="Refresh LAN IPs"
                  >
                    <RefreshCw className={`w-3 h-3 ${loadingNet ? 'animate-spin' : ''}`} />
                  </button>
                </div>
                <select
                  value={camUrl}
                  onChange={(e) => setSelectedHost(e.target.value)}
                  className="w-full bg-dark-800 border border-dark-500 rounded-xl px-2.5 py-2 text-xs font-mono text-gray-100 focus:outline-none focus:border-accent"
                >
                  {hostOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-[11px] font-semibold text-gray-300 block mb-1">
                  {t('phone_cam_url_label')}
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    readOnly
                    value={camUrl}
                    className="flex-1 min-w-0 bg-dark-950 border border-dark-600 rounded-xl px-2.5 py-1.5 text-xs font-mono text-emerald-300 select-all focus:outline-none"
                  />
                  <button
                    onClick={handleCopyUrl}
                    className="px-3 py-1.5 rounded-xl bg-accent hover:bg-accent-light text-white text-xs font-semibold transition flex items-center gap-1.5 shrink-0"
                  >
                    {copied ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>{t('phone_cam_copied')}</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>{t('phone_cam_copy_url')}</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Connected Phone Cameras List */}
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-gray-200 flex items-center gap-1.5">
                <Video className="w-3.5 h-3.5 text-emerald-400" />
                {t('phone_cam_connected_list')}
              </span>
              <span className="text-[10px] font-mono text-muted">
                {phoneCameras.length} {t('phone_cam_devices')}
              </span>
            </div>

            {phoneCameras.length === 0 ? (
              <div className="bg-dark-900/50 border border-dashed border-dark-600 rounded-xl px-3 py-4 text-center text-xs text-muted">
                {t('phone_cam_none_connected')}
              </div>
            ) : (
              <div className="flex flex-col gap-1.5">
                {phoneCameras.map((cam) => (
                  <div
                    key={cam.cameraId}
                    className="bg-dark-900/80 border border-dark-600/80 rounded-xl px-3 py-2 flex items-center justify-between gap-2"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Smartphone className="w-4 h-4 text-emerald-400 shrink-0" />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-gray-100 truncate">
                          {cam.name}
                        </div>
                        <div className="text-[10px] font-mono text-muted truncate">
                          {cam.cameraId}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {cam.streaming ? (
                        <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 flex items-center gap-1">
                          <Radio className="w-3 h-3" />
                          {t('phone_cam_status_live')}
                        </span>
                      ) : (
                        <>
                          <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-500/40 text-amber-300">
                            {t('phone_cam_status_paired')}
                          </span>
                          <button
                            onClick={() => requestPhoneCameraOffer(cam.cameraId)}
                            className="px-2 py-1 rounded-lg bg-dark-700 hover:bg-dark-600 text-[10px] font-semibold text-gray-200 transition"
                          >
                            {t('phone_cam_reconnect')}
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* HTTPS / Mobile Browser Security Note */}
          {!camUrl.startsWith('https://') && (
            <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl p-3 flex items-start gap-2.5 text-[11px] text-amber-100/90 leading-relaxed">
              <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold text-amber-300 mb-0.5">
                  {t('phone_cam_https_title')}
                </div>
                <p className="text-amber-100/80">
                  {t('phone_cam_https_note')}
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
