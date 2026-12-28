export interface EmeProbeResult {
  keySystem: string;
  displayName: string;
  robustness: string;
  robustnessLabel: string;
  scheme: 'cenc' | 'cbcs';
  contentType: string;
  codecLabel: string;
  supported: boolean;
  persistentLicenseSupported: boolean;
  hdcpVersions?: Record<string, string>;
  error?: string;
}

export interface MediaCapResult {
  supported: boolean;
  smooth: boolean;
  powerEfficient: boolean;
  contentType: string;
}

const KEY_SYSTEM_PROBES: {
  keySystem: string;
  displayName: string;
  robustness: string;
  robustnessLabel: string;
}[] = [
  { keySystem: 'com.widevine.alpha', displayName: 'Widevine', robustness: 'SW_SECURE_CRYPTO', robustnessLabel: 'L3 (SW Crypto)' },
  { keySystem: 'com.widevine.alpha', displayName: 'Widevine', robustness: 'SW_SECURE_DECODE', robustnessLabel: 'L3 (SW Decode)' },
  { keySystem: 'com.widevine.alpha', displayName: 'Widevine', robustness: 'HW_SECURE_CRYPTO', robustnessLabel: 'L2 (HW Crypto)' },
  { keySystem: 'com.widevine.alpha', displayName: 'Widevine', robustness: 'HW_SECURE_DECODE', robustnessLabel: 'L1 (HW Decode)' },
  { keySystem: 'com.widevine.alpha', displayName: 'Widevine', robustness: 'HW_SECURE_ALL', robustnessLabel: 'L1 (HW All)' },
  { keySystem: 'com.microsoft.playready.recommendation', displayName: 'PlayReady', robustness: '150', robustnessLabel: 'SL150 (SW)' },
  { keySystem: 'com.microsoft.playready.recommendation', displayName: 'PlayReady', robustness: '2000', robustnessLabel: 'SL2000 (SW/HW)' },
  { keySystem: 'com.microsoft.playready.recommendation', displayName: 'PlayReady', robustness: '3000', robustnessLabel: 'SL3000 (HW)' },
  { keySystem: 'com.apple.fps', displayName: 'FairPlay', robustness: '', robustnessLabel: 'Default' },
  { keySystem: 'org.w3.clearkey', displayName: 'ClearKey', robustness: '', robustnessLabel: 'Default' },
];

const CODEC_PROBES: { label: string; contentType: string }[] = [
  { label: 'H.264', contentType: 'video/mp4; codecs="avc1.640028"' },
  { label: 'HEVC', contentType: 'video/mp4; codecs="hvc1.1.6.L120.90"' },
  { label: 'VP9', contentType: 'video/webm; codecs="vp09.00.41.08"' },
  { label: 'AV1', contentType: 'video/mp4; codecs="av01.0.08M.08"' },
  { label: 'AAC', contentType: 'audio/mp4; codecs="mp4a.40.2"' },
  { label: 'E-AC-3', contentType: 'audio/mp4; codecs="ec-3"' },
];

export async function probeEmeCapabilities(): Promise<{
  available: boolean;
  results: EmeProbeResult[];
  hdcpMatrix: Record<string, string>;
}> {
  if (typeof navigator === 'undefined' || !navigator.requestMediaKeySystemAccess) {
    return { available: false, results: [], hdcpMatrix: {} };
  }

  const results: EmeProbeResult[] = [];
  const schemes: ('cenc' | 'cbcs')[] = ['cenc', 'cbcs'];
  let hdcpMatrix: Record<string, string> = {};

  for (const ks of KEY_SYSTEM_PROBES) {
    for (const scheme of schemes) {
      for (const codec of CODEC_PROBES) {
        const isVideo = codec.contentType.startsWith('video/');
        const capEntry: MediaKeySystemMediaCapability = {
          contentType: codec.contentType,
          robustness: ks.robustness,
          ...(ks.keySystem !== 'org.w3.clearkey' ? { encryptionScheme: scheme } : {}),
        };

        const tempConfig: MediaKeySystemConfiguration = {
          initDataTypes: [ks.keySystem === 'com.apple.fps' ? 'sinf' : 'cenc'],
          sessionTypes: ['temporary'],
          ...(isVideo ? { videoCapabilities: [capEntry] } : { audioCapabilities: [capEntry] }),
        };

        let supported: boolean;
        let persistentLicenseSupported = false;
        let errMsg: string | undefined;

        try {
          const access = await navigator.requestMediaKeySystemAccess(ks.keySystem, [tempConfig]);
          supported = true;

          // Probe persistent-license support
          try {
            await navigator.requestMediaKeySystemAccess(ks.keySystem, [
              { ...tempConfig, sessionTypes: ['persistent-license'] },
            ]);
            persistentLicenseSupported = true;
          } catch {
            persistentLicenseSupported = false;
          }

          // Probe HDCP status once using Widevine L3/L1 or PlayReady
          if (Object.keys(hdcpMatrix).length === 0 && ks.keySystem === 'com.widevine.alpha' && codec.label === 'H.264') {
            hdcpMatrix = await probeHdcpFromAccess(access);
          }
        } catch (err) {
          supported = false;
          errMsg = err instanceof Error ? err.message : undefined;
        }

        results.push({
          keySystem: ks.keySystem,
          displayName: ks.displayName,
          robustness: ks.robustness,
          robustnessLabel: ks.robustnessLabel,
          scheme,
          contentType: codec.contentType,
          codecLabel: codec.label,
          supported,
          persistentLicenseSupported,
          error: errMsg,
        });
      }
    }
  }

  return { available: true, results, hdcpMatrix };
}

async function probeHdcpFromAccess(access: MediaKeySystemAccess): Promise<Record<string, string>> {
  const hdcpLevels = ['1.0', '1.1', '1.2', '1.3', '1.4', '2.0', '2.1', '2.2', '2.3'];
  const statusMap: Record<string, string> = {};
  try {
    const keys = await access.createMediaKeys();
    const withPolicy = keys as MediaKeys & {
      getStatusForPolicy?: (policy: { minHdcpVersion: string }) => Promise<string>;
    };
    if (typeof withPolicy.getStatusForPolicy === 'function') {
      for (const ver of hdcpLevels) {
        try {
          statusMap[`HDCP ${ver}`] = await withPolicy.getStatusForPolicy({ minHdcpVersion: ver });
        } catch {
          statusMap[`HDCP ${ver}`] = 'unsupported';
        }
      }
    }
  } catch {
    // ignore if CDM policy check unavailable
  }
  return statusMap;
}

export async function probeMediaCapability(opts: {
  kind: 'video' | 'audio';
  contentType: string;
  width?: number;
  height?: number;
  bitrate?: number;
  framerate?: number;
  channels?: string;
  samplerate?: number;
}): Promise<MediaCapResult> {
  if (typeof navigator === 'undefined' || !navigator.mediaCapabilities?.decodingInfo) {
    return { supported: false, smooth: false, powerEfficient: false, contentType: opts.contentType };
  }

  const config: MediaDecodingConfiguration =
    opts.kind === 'video'
      ? {
          type: 'media-source',
          video: {
            contentType: opts.contentType,
            width: opts.width || 1920,
            height: opts.height || 1080,
            bitrate: opts.bitrate || 5_000_000,
            framerate: opts.framerate || 30,
          },
        }
      : {
          type: 'media-source',
          audio: {
            contentType: opts.contentType,
            channels: opts.channels || '2',
            bitrate: opts.bitrate || 128_000,
            samplerate: opts.samplerate || 48000,
          },
        };

  try {
    const res = await navigator.mediaCapabilities.decodingInfo(config);
    return {
      supported: res.supported,
      smooth: res.smooth,
      powerEfficient: res.powerEfficient,
      contentType: opts.contentType,
    };
  } catch {
    return { supported: false, smooth: false, powerEfficient: false, contentType: opts.contentType };
  }
}
