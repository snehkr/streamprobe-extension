import type {
  ClearKeyJWK,
  DecodedProtobufField,
  DRMSystemName,
  LicenseAnalysis,
  NetworkEvent,
} from '../types/index.ts';
import {
  base64ToBytes,
  bytesToHex,
  decodeProtobufWire,
  decodeUtf8Safe,
  hexToUuid,
} from '../utils/binary.ts';
import { extractTokensFromRequest } from '../utils/tokens.ts';
import { findDescendants, prettyPrintXml } from '../utils/xml.ts';
import { detectDRMSystemFromUrl } from './registry.ts';

const WIDEVINE_CHALLENGE_HINTS: Record<number, string> = {
  1: 'type (SignedMessageType)',
  2: 'msg (LicenseRequest / CertificateRequest)',
  3: 'signature',
  4: 'session_key',
  5: 'oemcrypto_core_message',
  6: 'remote_attestation',
  7: 'service_version_info',
  8: 'metric_data',
  9: 'service_certificate',
};

const WIDEVINE_LICENSE_RESPONSE_HINTS: Record<number, string> = {
  1: 'type (SignedMessageType)',
  2: 'msg (SignedLicense / DeviceCertificate)',
  3: 'signature',
  4: 'session_key',
  5: 'oemcrypto_core_message',
  8: 'metric_data',
  10: 'status',
};

const WIDEVINE_SIGNED_MSG_TYPES: Record<number, string> = {
  1: 'LICENSE_REQUEST',
  2: 'LICENSE',
  3: 'ERROR_RESPONSE',
  4: 'SERVICE_CERTIFICATE_REQUEST',
  5: 'SERVICE_CERTIFICATE',
  6: 'SUB_LICENSE',
  7: 'CAS_LICENSE_REQUEST',
  8: 'CAS_LICENSE',
  9: 'EXTERNAL_LICENSE_REQUEST',
  10: 'EXTERNAL_LICENSE',
};

const HTTP_DIAGNOSTICS: Record<number, { label: string; meaning: string; hints: string[] }> = {
  200: {
    label: 'OK',
    meaning: 'License server accepted the challenge and returned a payload.',
    hints: [
      'If playback still fails, verify PSSH/KID matches the license policy and check CDM robustness (L1 vs L3) in Toolkit → EME Matrix.',
    ],
  },
  204: {
    label: 'No Content',
    meaning: 'Request succeeded but returned an empty body (common for CORS OPTIONS preflight).',
    hints: ['Verify this was a preflight OPTIONS call and check the paired POST request.'],
  },
  400: {
    label: 'Bad Request',
    meaning: 'License server rejected the malformed challenge, missing parameter, or invalid token format.',
    hints: [
      'Verify Content-Type header matches the DRM protocol (application/octet-stream for Widevine, text/xml for PlayReady, application/json for ClearKey).',
      'Check if a required custom auth header or query parameter is missing or malformed.',
      'Ensure you are not replaying a binary challenge encoded as UTF-8 text.',
    ],
  },
  401: {
    label: 'Unauthorized',
    meaning: 'Authentication failed — token missing, invalid signature, or expired.',
    hints: [
      'Inspect the Auth & Tokens tab to check JWT expiration (exp) and issuer/audience claims.',
      'Refresh the stream page or obtain a fresh license token.',
    ],
  },
  403: {
    label: 'Forbidden',
    meaning: 'Authenticated or reached server, but policy denied license issuance.',
    hints: [
      'Check geo-restriction, IP binding, concurrency limit, or device/security-level policy (L1 vs L3).',
      'Check if Origin/Referer header is whitelisted by the DRM license vendor (e.g. Axinom, PallyCon, EZDRM, DRMtoday, BuyDRM).',
      'Replaying from a different context may fail if single-use nonce or strict CORS is enforced.',
    ],
  },
  404: {
    label: 'Not Found',
    meaning: 'License endpoint path does not exist.',
    hints: ['Check LA_URL from MPD (<dashif:laurl> / <mspr:pro>) and player DRM server URL config.'],
  },
  405: {
    label: 'Method Not Allowed',
    meaning: 'HTTP method is not accepted by this license server.',
    hints: ['Most DRM license acquisitions require POST. Check CORS preflight / proxy rewrites.'],
  },
  412: {
    label: 'Precondition Failed',
    meaning: 'Server precondition or nonce/timestamp window validation failed.',
    hints: ['Check device clock skew and request timestamp headers.'],
  },
  415: {
    label: 'Unsupported Media Type',
    meaning: 'Content-Type header is incompatible with what the license server expects.',
    hints: [
      'Widevine usually expects application/octet-stream; PlayReady expects text/xml; charset=utf-8; ClearKey expects application/json.',
    ],
  },
  429: {
    label: 'Too Many Requests',
    meaning: 'Rate limit exceeded on license server.',
    hints: ['Check Retry-After header and ensure player is not stuck in a retry loop on key errors.'],
  },
  500: {
    label: 'Internal Server Error',
    meaning: 'Unhandled error inside the DRM license proxy or KMS.',
    hints: ['Check response body for vendor fault codes (e.g. PlayReady SOAP Fault, Widevine JSON error envelope).'],
  },
  502: {
    label: 'Bad Gateway',
    meaning: 'Proxy failed to receive a valid response from upstream DRM license server.',
    hints: ['Inspect upstream server health or CDN origin routing.'],
  },
  503: {
    label: 'Service Unavailable',
    meaning: 'License server is temporarily overloaded or in maintenance.',
    hints: ['Implement exponential backoff in player license retry configuration.'],
  },
  504: {
    label: 'Gateway Timeout',
    meaning: 'Upstream DRM server timed out.',
    hints: ['Check latency spike and timeout configuration in Shaka/dash.js/HLS.js.'],
  },
};

function getHeaderValue(headers: { name: string; value?: string }[], name: string): string | undefined {
  const lower = name.toLowerCase();
  return headers.find((h) => h.name.toLowerCase() === lower)?.value;
}

function getBodyBytes(body: string | null | undefined, encoding?: string): Uint8Array | null {
  if (!body) return null;
  if (encoding === 'base64') {
    try {
      return base64ToBytes(body);
    } catch {
      return null;
    }
  }
  // If no encoding hint, try base64 first when body looks strictly like base64
  if (!encoding && /^[A-Za-z0-9+/=\s]+$/.test(body) && body.trim().length >= 2) {
    try {
      return base64ToBytes(body);
    } catch {
      // fall through
    }
  }
  return new TextEncoder().encode(body);
}

function getBodyText(body: string | null | undefined, encoding?: string): string {
  if (!body) return '';
  if (encoding === 'base64') {
    try {
      return decodeUtf8Safe(base64ToBytes(body));
    } catch {
      return body;
    }
  }
  return body;
}

function annotateProtobuf(fields: DecodedProtobufField[], hints: Record<number, string>): DecodedProtobufField[] {
  return fields.map((f) => {
    const hint = hints[f.fieldNumber];
    let annotatedHint = hint;
    if (f.fieldNumber === 1 && typeof f.value === 'number' && WIDEVINE_SIGNED_MSG_TYPES[f.value]) {
      annotatedHint = `${hint ?? 'type'} → ${WIDEVINE_SIGNED_MSG_TYPES[f.value]}`;
    }
    return {
      ...f,
      hint: annotatedHint,
    };
  });
}

function extractSoapFields(xmlText: string): { fields: Record<string, string>; fault?: { code?: string; string?: string; detail?: string } } {
  const fields: Record<string, string> = {};
  const tagChecks = ['Challenge', 'CustomData', 'ClientVersion', 'LA_URL', 'KID', 'License', 'LicenseNonce', 'StatusCode', 'ErrorCode'];
  for (const tag of tagChecks) {
    const regex = new RegExp(`<(?:[\\w-]+:)?${tag}[^>]*>([\\s\\S]*?)</(?:[\\w-]+:)?${tag}>`, 'i');
    const match = regex.exec(xmlText);
    if (match?.[1]?.trim()) {
      const val = match[1].trim();
      fields[tag] = val.length > 240 ? `${val.slice(0, 240)}… (${val.length} chars)` : val;
    }
  }

  let fault: { code?: string; string?: string; detail?: string } | undefined;
  if (xmlText.includes('Fault>') || xmlText.includes(':Fault')) {
    const codeMatch = /<(?:\w+:)?faultcode[^>]*>([\s\S]*?)<\/(?:\w+:)?faultcode>/i.exec(xmlText);
    const strMatch = /<(?:\w+:)?faultstring[^>]*>([\s\S]*?)<\/(?:\w+:)?faultstring>/i.exec(xmlText);
    const detMatch = /<(?:\w+:)?detail[^>]*>([\s\S]*?)<\/(?:\w+:)?detail>/i.exec(xmlText);
    if (codeMatch || strMatch || detMatch) {
      fault = {
        code: codeMatch?.[1]?.trim(),
        string: strMatch?.[1]?.trim(),
        detail: detMatch?.[1]?.trim().slice(0, 400),
      };
    }
  }
  return { fields, fault };
}

export function analyzeLicenseRequest(evt: NetworkEvent): LicenseAnalysis {
  const reasons: string[] = [];
  let detectedSystem: DRMSystemName = evt.drmSystemHint || 'Unknown';
  if (evt.drmSystemHint) reasons.push(`Manual/hinted: ${evt.drmSystemHint}`);

  const urlSystem = detectDRMSystemFromUrl(evt.url);
  if (detectedSystem === 'Unknown' && urlSystem) {
    detectedSystem = urlSystem;
    reasons.push(`URL matches ${urlSystem} pattern`);
  }

  const reqCt = (getHeaderValue(evt.requestHeaders, 'content-type') || '').toLowerCase();
  const resCt = (getHeaderValue(evt.responseHeaders, 'content-type') || '').toLowerCase();
  const soapAction = getHeaderValue(evt.requestHeaders, 'soapaction') || '';

  if (soapAction.toLowerCase().includes('playready') || soapAction.toLowerCase().includes('acquirelicense')) {
    detectedSystem = 'PlayReady';
    reasons.push(`SOAPAction header: ${soapAction}`);
  }
  if (getHeaderValue(evt.requestHeaders, 'x-axdrm-message')) {
    reasons.push('Axinom DRM header (X-AxDRM-Message) detected');
  }
  if (getHeaderValue(evt.requestHeaders, 'pallycon-customdata-v2')) {
    reasons.push('PallyCon DRM header detected');
  }
  if (getHeaderValue(evt.requestHeaders, 'nv-authorizations')) {
    reasons.push('Nagra/OpenTV DRM header (nv-authorizations) detected');
  }
  if (getHeaderValue(evt.requestHeaders, 'x-dt-auth-token')) {
    reasons.push('DRMtoday header (x-dt-auth-token) detected');
  }
  if (getHeaderValue(evt.requestHeaders, 'x-vudrm-token')) {
    reasons.push('Vualto/VUDRM header detected');
  }

  // Decode Request Body
  const reqBytes = getBodyBytes(evt.requestBody, evt.requestBodyEncoding);
  const reqText = getBodyText(evt.requestBody, evt.requestBodyEncoding).trim();

  let format: LicenseAnalysis['format'] = 'unknown';
  let challengeProtobuf: DecodedProtobufField[] | undefined;
  let challengeXml: string | undefined;
  let challengeXmlFields: Record<string, string> | undefined;
  let challengeJson: unknown;
  let clearKeyRequestKids: LicenseAnalysis['clearKeyRequestKids'];
  let isServiceCertificateRequest = false;

  if (reqBytes && reqBytes.length > 0) {
    // Widevine Service Certificate request is literally 2 bytes: 0x08 0x04
    if (reqBytes.length === 2 && reqBytes[0] === 0x08 && reqBytes[1] === 0x04) {
      detectedSystem = 'Widevine';
      format = 'widevine_protobuf';
      isServiceCertificateRequest = true;
      reasons.push('Payload is Widevine 2-byte service certificate request (08 04)');
      challengeProtobuf = [
        {
          fieldNumber: 1,
          wireType: 0,
          wireTypeName: 'varint',
          offset: 0,
          length: 2,
          value: 4,
          hint: 'type → SERVICE_CERTIFICATE_REQUEST',
        },
      ];
    } else if (reqText.startsWith('{') || reqText.startsWith('[')) {
      try {
        const parsed = JSON.parse(reqText);
        challengeJson = parsed;
        if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { kids?: unknown }).kids)) {
          format = 'clearkey_json';
          if (detectedSystem === 'Unknown') detectedSystem = 'ClearKey';
          reasons.push('JSON request contains ClearKey "kids" array');
          clearKeyRequestKids = (parsed as { kids: string[] }).kids.map((k) => {
            try {
              const kb = base64ToBytes(k);
              const hex = bytesToHex(kb);
              return { base64Url: k, hex, uuid: hexToUuid(hex) };
            } catch {
              return { base64Url: k, hex: 'invalid', uuid: 'invalid' };
            }
          });
        } else {
          format = 'json';
        }
      } catch {
        format = 'binary';
      }
    } else if (reqText.startsWith('<?xml') || reqText.includes('<soap') || reqText.includes('<AcquireLicense') || reqText.includes('<Challenge')) {
      format = 'playready_soap';
      if (detectedSystem === 'Unknown') detectedSystem = 'PlayReady';
      reasons.push('Request body is PlayReady SOAP / XML challenge');
      challengeXml = prettyPrintXml(reqText);
      challengeXmlFields = extractSoapFields(reqText).fields;
    } else if (reqText.startsWith('spc=')) {
      format = 'fairplay_spc';
      detectedSystem = 'FairPlay';
      reasons.push('Form-encoded FairPlay SPC challenge detected');
    } else {
      const proto = decodeProtobufWire(reqBytes, 2, 40);
      if (proto && proto.length > 0 && (reqCt.includes('octet-stream') || detectedSystem === 'Widevine' || proto.some((f) => f.fieldNumber === 1 || f.fieldNumber === 2))) {
        format = 'widevine_protobuf';
        if (detectedSystem === 'Unknown') detectedSystem = 'Widevine';
        reasons.push('Binary protobuf wire structure matches Widevine SignedMessage');
        challengeProtobuf = annotateProtobuf(proto, WIDEVINE_CHALLENGE_HINTS);
      } else {
        format = 'binary';
      }
    }
  }

  // Decode Response Body
  const resBytes = getBodyBytes(evt.responseBody, evt.responseBodyEncoding);
  const resText = getBodyText(evt.responseBody, evt.responseBodyEncoding).trim();

  let responseFormat: LicenseAnalysis['responseFormat'] = 'none';
  let responseProtobuf: DecodedProtobufField[] | undefined;
  let responseXml: string | undefined;
  let responseXmlFields: Record<string, string> | undefined;
  let responseFault: LicenseAnalysis['responseFault'];
  let responseJson: unknown;
  let clearKeyResponseKeys: ClearKeyJWK[] | undefined;
  let widevineStatus: string | undefined;

  if (evt.responseBody) {
    if (resText.startsWith('{') || resText.startsWith('[')) {
      try {
        const parsed = JSON.parse(resText);
        responseJson = parsed;
        if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { keys?: unknown }).keys)) {
          responseFormat = 'clearkey_jwk';
          if (detectedSystem === 'Unknown') detectedSystem = 'ClearKey';
          clearKeyResponseKeys = (parsed as { keys: { kty?: string; k?: string; kid?: string }[] }).keys.map((jwk) => {
            let kidHex: string;
            let kHex: string;
            try {
              kidHex = bytesToHex(base64ToBytes(jwk.kid || ''));
            } catch {
              kidHex = 'invalid';
            }
            try {
              kHex = bytesToHex(base64ToBytes(jwk.k || ''));
            } catch {
              kHex = 'invalid';
            }
            return {
              kty: jwk.kty || 'oct',
              kidBase64Url: jwk.kid || '',
              kidHex,
              kidUuid: kidHex.length === 32 ? hexToUuid(kidHex) : kidHex,
              kBase64Url: jwk.k || '',
              kHex,
            };
          });
        } else {
          responseFormat = 'json';
        }
      } catch {
        responseFormat = 'text';
      }
    } else if (resText.startsWith('<?xml') || resText.includes('<soap') || resText.includes('<AcquireLicenseResponse') || resText.includes('<License')) {
      responseFormat = 'playready_soap';
      if (detectedSystem === 'Unknown') detectedSystem = 'PlayReady';
      responseXml = prettyPrintXml(resText);
      const soap = extractSoapFields(resText);
      responseXmlFields = soap.fields;
      responseFault = soap.fault;
    } else if (resText.includes('<ckc>') || resCt.includes('ckc')) {
      responseFormat = 'fairplay_ckc';
      if (detectedSystem === 'Unknown') detectedSystem = 'FairPlay';
    } else if (resBytes && resBytes.length > 0 && (resCt.includes('octet-stream') || detectedSystem === 'Widevine')) {
      const proto = decodeProtobufWire(resBytes, 2, 40);
      if (proto && proto.length > 0) {
        responseFormat = 'widevine_protobuf';
        responseProtobuf = annotateProtobuf(proto, WIDEVINE_LICENSE_RESPONSE_HINTS);
        const typeField = proto.find((f) => f.fieldNumber === 1);
        if (typeField && typeof typeField.value === 'number') {
          widevineStatus = WIDEVINE_SIGNED_MSG_TYPES[typeField.value] ?? `TYPE_${typeField.value}`;
        }
      } else {
        responseFormat = 'binary';
      }
    } else {
      responseFormat = resText ? 'text' : 'binary';
    }
  }

  // CORS Audit
  const allowOrigin = getHeaderValue(evt.responseHeaders, 'access-control-allow-origin');
  const allowHeaders = getHeaderValue(evt.responseHeaders, 'access-control-allow-headers');
  const allowCredentials = getHeaderValue(evt.responseHeaders, 'access-control-allow-credentials');
  const exposeHeaders = getHeaderValue(evt.responseHeaders, 'access-control-expose-headers');
  const isWildcard = allowOrigin === '*';
  const hasCorsHeader = Boolean(allowOrigin);
  let corsStatus: LicenseAnalysis['cors']['status'] = 'unknown';
  if (evt.responseHeaders.length > 0) {
    if (!hasCorsHeader) corsStatus = 'missing';
    else if (isWildcard && allowCredentials === 'true') corsStatus = 'warning';
    else corsStatus = 'ok';
  }

  // Auth / JWT extraction
  const tokens = extractTokensFromRequest(evt.url, evt.requestHeaders);

  // HTTP diagnostic
  let httpDiagnostic: LicenseAnalysis['httpDiagnostic'];
  if (evt.failed) {
    httpDiagnostic = {
      status: 0,
      label: evt.errorText || 'Network Error',
      meaning: 'The request failed before receiving a valid HTTP response.',
      hints: [
        'Common causes: CORS preflight blocked, TLS/certificate error, DNS failure, offline, or aborted by player timeout.',
        'Check Chrome DevTools Console for exact CORS violation details.',
      ],
    };
  } else if (evt.statusCode && evt.statusCode in HTTP_DIAGNOSTICS) {
    httpDiagnostic = { status: evt.statusCode, ...HTTP_DIAGNOSTICS[evt.statusCode] };
  } else if (evt.statusCode && evt.statusCode >= 400) {
    httpDiagnostic = {
      status: evt.statusCode,
      label: evt.statusText || 'HTTP Error',
      meaning: `Server returned HTTP ${evt.statusCode}.`,
      hints: ['Inspect the response headers and body for vendor-specific error diagnostics.'],
    };
  }

  // Avoid unused import warning — findDescendants is helpful if we inspect XML deeper later
  void findDescendants;

  return {
    requestId: evt.requestId,
    detectedSystem,
    detectionReason: reasons.length > 0 ? reasons : ['Detected by URL/method heuristic'],
    format,
    responseFormat,
    challengeSize: reqBytes?.length ?? (evt.requestBodySize || 0),
    responseSize: resBytes?.length ?? (evt.responseSize || 0),
    cors: {
      allowOrigin,
      allowHeaders,
      allowCredentials,
      exposeHeaders,
      isWildcard,
      hasCorsHeader,
      status: corsStatus,
    },
    tokens,
    httpDiagnostic,
    challengeProtobuf,
    challengeXml,
    challengeXmlFields,
    challengeJson,
    clearKeyRequestKids,
    responseProtobuf,
    responseXml,
    responseXmlFields,
    responseFault,
    responseJson,
    clearKeyResponseKeys,
    widevineStatus,
    isServiceCertificateRequest,
  };
}
