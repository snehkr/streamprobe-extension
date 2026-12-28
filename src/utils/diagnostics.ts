import type { DiagnosticItem, NetworkEvent } from '../types/index.ts';
import { isManifestError } from '../types/index.ts';
import { analyzeLicenseRequest } from '../drm/license.ts';
import { formatTokenExpiry } from './tokens.ts';

export interface HealthSummary {
  score: number;
  grade: 'A' | 'B' | 'C' | 'D' | 'F';
  label: string;
  diagnostics: DiagnosticItem[];
  errorCount: number;
  warningCount: number;
  infoCount: number;
}

export function computeDiagnostics(events: NetworkEvent[]): HealthSummary {
  const diagnostics: DiagnosticItem[] = [];
  let penalty = 0;

  const manifests = events.filter(
    (e) => e.requestType === 'hls_manifest' || e.requestType === 'dash_manifest' || e.requestType === 'ism_manifest'
  );
  const segments = events.filter((e) => e.requestType === 'media_segment' || e.requestType === 'init_segment');
  const licenses = events.filter((e) => e.requestType === 'drm_request');
  const potentialDrm = events.filter((e) => e.requestType === 'drm_request_potential');

  // 1. Segment errors
  const segErrors = segments.filter((e) => e.failed || (e.statusCode !== undefined && e.statusCode >= 400));
  if (segErrors.length > 0) {
    const ratio = segments.length > 0 ? segErrors.length / segments.length : 1;
    penalty += Math.min(45, Math.round(ratio * 80) + 5);
    diagnostics.push({
      id: 'seg-errors',
      severity: ratio > 0.1 ? 'error' : 'warning',
      category: 'playback',
      title: `${segErrors.length} failed media segment${segErrors.length > 1 ? 's' : ''} (${(ratio * 100).toFixed(1)}%)`,
      detail: `Latest failure: HTTP ${segErrors[segErrors.length - 1].statusCode || 'ERR'} on ${shortUrl(segErrors[segErrors.length - 1].url)}`,
      recommendation: 'Check CDN origin status, signed URL expiration, or byte-range headers.',
      requestId: segErrors[segErrors.length - 1].requestId,
      timestamp: segErrors[segErrors.length - 1].timestamp,
    });
  }

  // 2. High segment latency
  const segDurations = segments.map((s) => s.durationMs).filter((d): d is number => typeof d === 'number' && d > 0);
  if (segDurations.length >= 3) {
    const avg = segDurations.reduce((a, b) => a + b, 0) / segDurations.length;
    if (avg > 1500) {
      penalty += 12;
      diagnostics.push({
        id: 'seg-latency',
        severity: 'warning',
        category: 'health',
        title: `High average segment latency (${Math.round(avg)} ms)`,
        detail: `Measured across ${segDurations.length} completed segments.`,
        recommendation: 'Compare CDN edge cache HIT ratios (x-cache / cf-cache-status) and check player buffer targets.',
        timestamp: Date.now(),
      });
    }
  }

  // 3. Manifest parse & fetch errors
  for (const m of manifests) {
    if (m.failed || (m.statusCode && m.statusCode >= 400)) {
      penalty += 20;
      diagnostics.push({
        id: `manifest-http-${m.requestId}`,
        severity: 'error',
        category: 'manifest',
        title: `Manifest HTTP ${m.statusCode || 'ERR'}`,
        detail: shortUrl(m.url),
        recommendation: 'Check authentication cookies, CORS headers, or CDN token validity.',
        requestId: m.requestId,
        timestamp: m.timestamp,
      });
    } else if (m.parsedManifest && isManifestError(m.parsedManifest)) {
      penalty += 8;
      diagnostics.push({
        id: `manifest-parse-${m.requestId}`,
        severity: 'warning',
        category: 'manifest',
        title: 'Manifest could not be parsed',
        detail: (m.parsedManifest as { error?: string }).error || shortUrl(m.url),
        recommendation: 'Open DevTools before starting playback so StreamProbe can read the body via Chrome native stack.',
        requestId: m.requestId,
        timestamp: m.timestamp,
      });
    } else if (m.parsedManifest?.format === 'hls' && m.parsedManifest.hasLLHLS) {
      diagnostics.push({
        id: `llhls-${m.requestId}`,
        severity: 'info',
        category: 'playback',
        title: 'Low-Latency HLS (LL-HLS) detected',
        detail: 'Playlist contains #EXT-X-SERVER-CONTROL / PART directives.',
        requestId: m.requestId,
        timestamp: m.timestamp,
      });
    }
  }

  // 4. License Request Audits (HTTP, CORS, JWT, SOAP Fault)
  for (const lic of licenses) {
    const analysis = analyzeLicenseRequest(lic);

    if (lic.failed || (lic.statusCode && lic.statusCode >= 400)) {
      penalty += 25;
      diagnostics.push({
        id: `lic-err-${lic.requestId}`,
        severity: 'error',
        category: 'license',
        title: `${analysis.detectedSystem} license request failed (HTTP ${lic.statusCode || 'ERR'})`,
        detail: analysis.httpDiagnostic?.meaning || shortUrl(lic.url),
        recommendation: analysis.httpDiagnostic?.hints[0],
        requestId: lic.requestId,
        timestamp: lic.timestamp,
      });
    }

    if (analysis.responseFault) {
      penalty += 20;
      diagnostics.push({
        id: `lic-fault-${lic.requestId}`,
        severity: 'error',
        category: 'license',
        title: `PlayReady SOAP Fault: ${analysis.responseFault.code || 'Fault'}`,
        detail: analysis.responseFault.string || 'License server returned a SOAP fault payload.',
        requestId: lic.requestId,
        timestamp: lic.timestamp,
      });
    }

    if (analysis.cors.status === 'missing' && lic.responseHeaders.length > 0) {
      penalty += 6;
      diagnostics.push({
        id: `lic-cors-${lic.requestId}`,
        severity: 'warning',
        category: 'cors',
        title: 'Missing CORS header on license response',
        detail: `No Access-Control-Allow-Origin returned by ${hostOf(lic.url)}`,
        recommendation: 'Cross-origin web players require Access-Control-Allow-Origin matching the player origin.',
        requestId: lic.requestId,
        timestamp: lic.timestamp,
      });
    } else if (analysis.cors.status === 'warning') {
      penalty += 5;
      diagnostics.push({
        id: `lic-cors-wc-${lic.requestId}`,
        severity: 'warning',
        category: 'cors',
        title: 'Invalid CORS wildcard + credentials combo',
        detail: 'Access-Control-Allow-Origin: * cannot be used with Access-Control-Allow-Credentials: true.',
        requestId: lic.requestId,
        timestamp: lic.timestamp,
      });
    }

    for (const tok of analysis.tokens) {
      if (tok.kind === 'jwt') {
        if (tok.status === 'expired') {
          penalty += 15;
          diagnostics.push({
            id: `jwt-exp-${lic.requestId}-${tok.id}`,
            severity: 'error',
            category: 'auth',
            title: `Expired JWT in ${tok.name}`,
            detail: `${formatTokenExpiry(tok.expiresAt)}${tok.issuer ? ` · issuer: ${tok.issuer}` : ''}`,
            recommendation: 'Issue a fresh license authorization token before requesting playback.',
            requestId: lic.requestId,
            timestamp: lic.timestamp,
          });
        } else if (tok.status === 'expiring_soon') {
          penalty += 4;
          diagnostics.push({
            id: `jwt-soon-${lic.requestId}-${tok.id}`,
            severity: 'warning',
            category: 'auth',
            title: `JWT expiring soon in ${tok.name}`,
            detail: formatTokenExpiry(tok.expiresAt),
            requestId: lic.requestId,
            timestamp: lic.timestamp,
          });
        }
      }
    }
  }

  // 5. Multi-DRM PSSH / KID sanity checks
  const seenSchemes = new Set<string>();
  const allPsshCount = manifests.reduce((acc, m) => acc + (m.parsedManifest && !isManifestError(m.parsedManifest) ? m.parsedManifest.extractedPssh.length : 0), 0);
  for (const e of events) {
    if (e.initAnalysis) {
      for (const c of e.initAnalysis.cencInfo) {
        if (c.schemeType) seenSchemes.add(c.schemeType);
      }
    }
  }
  if (seenSchemes.size > 1) {
    penalty += 6;
    diagnostics.push({
      id: 'mixed-schemes',
      severity: 'warning',
      category: 'drm',
      title: `Mixed encryption schemes detected (${Array.from(seenSchemes).join(', ')})`,
      detail: 'Some tracks use different CENC schemes (e.g. cenc vs cbcs).',
      recommendation: 'Ensure target players support both schemes or unify packaging across renditions.',
      timestamp: Date.now(),
    });
  }

  if (potentialDrm.length > 0 && licenses.length === 0) {
    diagnostics.push({
      id: 'potential-drm',
      severity: 'info',
      category: 'license',
      title: `${potentialDrm.length} uncategorized POST request${potentialDrm.length > 1 ? 's' : ''} captured`,
      detail: 'Custom license endpoints may not match standard DRM URL keywords.',
      recommendation: 'Open Licenses → Manual DRM Override to tag any license URL.',
      timestamp: potentialDrm[potentialDrm.length - 1].timestamp,
    });
  }

  if (manifests.length > 0 && diagnostics.filter((d) => d.severity === 'error' || d.severity === 'warning').length === 0) {
    diagnostics.push({
      id: 'all-healthy',
      severity: 'pass',
      category: 'health',
      title: 'Stream & DRM pipeline looks healthy',
      detail: `${manifests.length} manifest${manifests.length > 1 ? 's' : ''}, ${segments.length} segments, ${licenses.length} license request${licenses.length !== 1 ? 's' : ''}, ${allPsshCount} decoded PSSH box${allPsshCount !== 1 ? 'es' : ''}.`,
      timestamp: Date.now(),
    });
  }

  // Sort by severity priority
  const order: Record<DiagnosticItem['severity'], number> = { error: 0, warning: 1, info: 2, pass: 3 };
  diagnostics.sort((a, b) => order[a.severity] - order[b.severity]);

  const score = Math.max(0, Math.min(100, 100 - penalty));
  const grade: HealthSummary['grade'] =
    score >= 95 ? 'A' : score >= 82 ? 'B' : score >= 68 ? 'C' : score >= 50 ? 'D' : 'F';
  const label =
    score >= 90 ? 'Optimal' : score >= 75 ? 'Healthy' : score >= 55 ? 'Degraded' : 'Critical';

  return {
    score,
    grade,
    label,
    diagnostics,
    errorCount: diagnostics.filter((d) => d.severity === 'error').length,
    warningCount: diagnostics.filter((d) => d.severity === 'warning').length,
    infoCount: diagnostics.filter((d) => d.severity === 'info').length,
  };
}

function shortUrl(url: string): string {
  try {
    const u = new URL(url);
    const tail = u.pathname.split('/').slice(-2).join('/');
    return `${u.host}/${tail}`.slice(0, 72);
  } catch {
    return url.slice(0, 72);
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}
