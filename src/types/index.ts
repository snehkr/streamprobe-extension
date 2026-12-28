export type StreamRequestType =
  | 'hls_manifest'
  | 'dash_manifest'
  | 'ism_manifest'
  | 'drm_request'
  | 'drm_request_potential'
  | 'drm_key'
  | 'init_segment'
  | 'media_segment'
  | 'subtitle_segment'
  | 'other';

export type DRMSystemName =
  | 'Widevine'
  | 'PlayReady'
  | 'FairPlay'
  | 'ClearKey'
  | 'Adobe Primetime'
  | 'Verimatrix'
  | 'Nagra'
  | 'Irdeto'
  | 'Viaccess-Orca'
  | 'Marlin'
  | 'Intertrust'
  | 'OMA DRM'
  | 'WisePlay'
  | 'ChinaDRM'
  | 'Conax'
  | 'Synamedia'
  | 'Common Encryption'
  | 'AES-128'
  | 'SAMPLE-AES'
  | 'Unknown';

export interface HttpHeader {
  name: string;
  value?: string;
}

export interface RequestTimings {
  blocked?: number;
  dns?: number;
  connect?: number;
  ssl?: number;
  send?: number;
  wait?: number; // TTFB
  receive?: number;
  totalMs?: number;
}

export interface DecodedProtobufField {
  fieldNumber: number;
  wireType: number;
  wireTypeName: string;
  offset: number;
  length: number;
  value: string | number | bigint | DecodedProtobufField[];
  hint?: string;
  isNested?: boolean;
  utf8Preview?: string;
  hexPreview?: string;
  base64Preview?: string;
}

export interface WidevinePsshData {
  algorithm?: string;
  algorithmId?: number;
  keyIds: string[]; // lowercase hex (16 bytes each)
  provider?: string;
  contentId?: string;
  contentIdHex?: string;
  trackType?: string;
  policy?: string;
  cryptoPeriodIndex?: number;
  groupedLicense?: string;
  protectionScheme?: string;
  rawFields: DecodedProtobufField[];
}

export interface PlayReadyHeaderInfo {
  version?: string;
  algorithm?: string;
  laUrl?: string;
  luiUrl?: string;
  checksum?: string;
  kids: string[]; // normalized UUID + raw base64
  rawKidsBase64: string[];
  customAttributes?: string;
  rawXml: string;
  recordCount?: number;
}

export interface DecodedPSSH {
  id: string;
  source: 'dash_mpd' | 'hls_manifest' | 'ism_manifest' | 'init_segment' | 'manual';
  sourceUrl?: string;
  system: DRMSystemName;
  systemId: string; // UUID lowercase with hyphens
  version: number;
  flags: number;
  boxSize: number;
  dataSize: number;
  headerKids: string[]; // v1 PSSH KIDs as lowercase UUID
  allKids: string[]; // deduplicated normalized UUIDs from header + payload
  psshBase64: string;
  psshHex: string;
  dataHex: string;
  widevine?: WidevinePsshData;
  playready?: PlayReadyHeaderInfo;
  fairplayUri?: string;
  keyFormat?: string;
  protectionScheme?: string;
  error?: string;
}

export interface CencProtectionInfo {
  originalFormat?: string; // frma (e.g. avc1, mp4a)
  schemeType?: string; // schm (e.g. cenc, cbcs, cens, cbc1)
  schemeVersion?: string;
  isProtected?: boolean;
  perSampleIvSize?: number;
  defaultKid?: string; // UUID
  defaultKidHex?: string;
  constantIvHex?: string;
  cryptByteBlock?: number;
  skipByteBlock?: number;
}

export interface InitSegmentAnalysis {
  url: string;
  timestamp: number;
  byteLength: number;
  brands: string[];
  boxes: { type: string; size: number; offset: number; depth: number }[];
  psshBoxes: DecodedPSSH[];
  cencInfo: CencProtectionInfo[];
  hasMoov: boolean;
  hasMoof: boolean;
  isEncrypted: boolean;
  error?: string;
}

// --- Manifest Models ---

export interface M3U8Stream {
  bandwidth: number;
  averageBandwidth?: number;
  resolution?: string;
  width?: number;
  height?: number;
  frameRate?: number;
  codecs?: string;
  audioGroup?: string;
  videoGroup?: string;
  subtitlesGroup?: string;
  closedCaptionsGroup?: string;
  videoRange?: string;
  hdcpLevel?: string;
  score?: number;
  uri: string;
  url: string;
}

export interface M3U8MediaTrack {
  type: string; // AUDIO, VIDEO, SUBTITLES, CLOSED-CAPTIONS
  groupId: string;
  name: string;
  language?: string;
  assocLanguage?: string;
  isDefault: boolean;
  autoselect: boolean;
  forced: boolean;
  channels?: string;
  characteristics?: string;
  uri?: string;
  url?: string;
}

export interface M3U8KeyInfo {
  tag: 'EXT-X-KEY' | 'EXT-X-SESSION-KEY';
  METHOD: string;
  URI?: string;
  IV?: string;
  KEYFORMAT?: string;
  KEYFORMATVERSIONS?: string;
  KEYID?: string;
  system: DRMSystemName;
  psshBase64?: string;
  decodedPssh?: DecodedPSSH;
  fairplaySkd?: string;
}

export interface M3U8Segment {
  index: number;
  duration: number;
  title?: string;
  uri: string;
  url: string;
  byteRange?: string;
  discontinuity?: boolean;
  programDateTime?: string;
  keyIndex?: number;
  isPart?: boolean;
}

export interface M3U8DateRange {
  id: string;
  class?: string;
  startDate?: string;
  endDate?: string;
  duration?: number;
  plannedDuration?: number;
  scte35Out?: string;
  scte35In?: string;
  scte35Cmd?: string;
  raw: Record<string, string>;
}

export interface M3U8Manifest {
  format: 'hls';
  isMaster: boolean;
  isLive: boolean;
  version?: number;
  playlistType?: string;
  targetDuration?: number;
  mediaSequence?: number;
  discontinuitySequence?: number;
  independentSegments: boolean;
  totalDuration: number;
  segmentCount: number;
  avgSegmentDuration?: number;
  minSegmentDuration?: number;
  maxSegmentDuration?: number;
  hasEndList: boolean;
  hasByteRange: boolean;
  hasLLHLS: boolean;
  serverControl?: Record<string, string>;
  partInf?: Record<string, string>;
  startOffset?: number;
  mapUris: string[];
  streams: M3U8Stream[];
  iframeStreams: M3U8Stream[];
  mediaTracks: M3U8MediaTrack[];
  keys: M3U8KeyInfo[];
  segments: M3U8Segment[];
  dateRanges: M3U8DateRange[];
  discontinuityCount: number;
  hasDRM: boolean;
  drmSystems: DRMSystemName[];
  extractedPssh: DecodedPSSH[];
  error?: string;
}

export interface MPDContentProtection {
  schemeIdUri: string | null;
  value: string | null;
  defaultKid: string | null;
  laUrl: string | null;
  pssh: string | null;
  playreadyPro: string | null;
  system: DRMSystemName;
  decodedPssh?: DecodedPSSH;
  playreadyInfo?: PlayReadyHeaderInfo;
  level: 'adaptation' | 'representation';
}

export interface MPDRepresentation {
  id: string;
  bandwidth: number;
  codecs?: string;
  mimeType?: string;
  width?: number;
  height?: number;
  frameRate?: string;
  sar?: string;
  audioSamplingRate?: string;
  scanType?: string;
  audioChannels?: string;
  baseUrl?: string;
  contentProtections: MPDContentProtection[];
}

export interface MPDAdaptationSet {
  id: string;
  contentType: string;
  mimeType: string;
  lang?: string;
  label?: string;
  roles: string[];
  accessibility: string[];
  codecs?: string;
  frameRate?: string;
  maxWidth?: number;
  maxHeight?: number;
  minBandwidth?: number;
  maxBandwidth?: number;
  segmentAlignment?: string;
  audioChannels?: string;
  baseUrl?: string;
  hasSegmentTemplate: boolean;
  hasSegmentList: boolean;
  hasSegmentBase: boolean;
  segmentTemplateInfo?: {
    initialization?: string;
    media?: string;
    timescale?: string;
    duration?: string;
    startNumber?: string;
    presentationTimeOffset?: string;
    hasTimeline?: boolean;
    timelineCount?: number;
  };
  representations: MPDRepresentation[];
  contentProtections: MPDContentProtection[];
}

export interface MPDPeriod {
  id: string;
  start?: string;
  duration?: string;
  baseUrl?: string;
  adaptations: MPDAdaptationSet[];
  eventStreamCount: number;
}

export interface MPDManifest {
  format: 'dash';
  type: 'static' | 'dynamic' | string;
  isLive: boolean;
  profiles?: string;
  duration?: string;
  durationSeconds?: number;
  minBufferTime?: string;
  minimumUpdatePeriod?: string;
  timeShiftBufferDepth?: string;
  suggestedPresentationDelay?: string;
  availabilityStartTime?: string;
  publishTime?: string;
  maxSegmentDuration?: string;
  baseUrls: string[];
  utcTiming: { schemeIdUri?: string; value?: string }[];
  locations: string[];
  periods: MPDPeriod[];
  hasDRM: boolean;
  drmSystems: DRMSystemName[];
  laUrls: { system: DRMSystemName; url: string }[];
  extractedPssh: DecodedPSSH[];
  error?: string;
}

export interface ISMTrack {
  type: 'video' | 'audio' | 'text' | string;
  name?: string;
  language?: string;
  subtype?: string;
  chunks?: number;
  urlTemplate?: string;
  qualities: {
    index: string;
    bitrate: number;
    fourCC?: string;
    width?: number;
    height?: number;
    samplingRate?: string;
    channels?: string;
    bitsPerSample?: string;
    codecPrivateData?: string;
  }[];
}

export interface ISMManifest {
  format: 'ism';
  majorVersion?: string;
  minorVersion?: string;
  duration?: string;
  timescale?: string;
  isLive: boolean;
  tracks: ISMTrack[];
  hasDRM: boolean;
  drmSystems: DRMSystemName[];
  protectionHeaders: { systemId?: string; system: DRMSystemName; base64: string; playreadyInfo?: PlayReadyHeaderInfo }[];
  extractedPssh: DecodedPSSH[];
  error?: string;
}

export type ParsedManifest = M3U8Manifest | MPDManifest | ISMManifest;

export function isManifestError(m?: ParsedManifest | { error?: string }): boolean {
  return Boolean(m && 'error' in m && m.error);
}

// --- Network Event ---

export interface NetworkEvent {
  requestId: string;
  tabId: number;
  url: string;
  method: string;
  timestamp: number;
  requestType: StreamRequestType;
  drmSystemHint?: DRMSystemName;
  manualDrmOverride?: boolean;
  statusCode?: number;
  statusText?: string;
  mimeType?: string;
  failed?: boolean;
  errorText?: string;
  fromCache?: boolean;
  requestHeaders: HttpHeader[];
  responseHeaders: HttpHeader[];
  requestBody?: string | null; // Base64 or raw text
  requestBodyEncoding?: 'base64' | 'text' | 'json';
  requestBodySize?: number;
  responseBody?: string | null; // Base64 or UTF-8 text (captured via DevTools)
  responseBodyEncoding?: 'base64' | 'text';
  responseSize?: number; // bytes
  transferSize?: number; // bytes
  durationMs?: number;
  timings?: RequestTimings;
  parsedManifest?: ParsedManifest;
  rawManifest?: string;
  initAnalysis?: InitSegmentAnalysis;
  initiator?: string;
  isSample?: boolean;
}

// --- Diagnostics ---

export type DiagnosticSeverity = 'error' | 'warning' | 'info' | 'pass';

export interface DiagnosticItem {
  id: string;
  severity: DiagnosticSeverity;
  category: 'health' | 'drm' | 'license' | 'cors' | 'auth' | 'manifest' | 'playback';
  title: string;
  detail: string;
  recommendation?: string;
  requestId?: string;
  timestamp: number;
}

// --- Auth Token ---

export interface DecodedToken {
  id: string;
  location: 'header' | 'query' | 'body';
  name: string;
  kind: 'jwt' | 'base64_json' | 'opaque';
  rawValue: string;
  maskedValue: string;
  header?: Record<string, unknown>;
  payload?: Record<string, unknown>;
  signature?: string;
  issuedAt?: number;
  notBefore?: number;
  expiresAt?: number;
  status?: 'valid' | 'expiring_soon' | 'expired' | 'not_yet_valid';
  issuer?: string;
  subject?: string;
  audience?: string | string[];
}

// --- License Analysis ---

export interface ClearKeyJWK {
  kty: string;
  kidBase64Url: string;
  kidHex: string;
  kidUuid: string;
  kBase64Url: string;
  kHex: string;
}

export interface LicenseAnalysis {
  requestId: string;
  detectedSystem: DRMSystemName;
  detectionReason: string[];
  format: 'widevine_protobuf' | 'playready_soap' | 'clearkey_json' | 'fairplay_spc' | 'json' | 'xml' | 'binary' | 'unknown';
  responseFormat: 'widevine_protobuf' | 'playready_soap' | 'clearkey_jwk' | 'fairplay_ckc' | 'json' | 'xml' | 'binary' | 'text' | 'none';
  challengeSize: number;
  responseSize: number;
  cors: {
    allowOrigin?: string;
    allowHeaders?: string;
    allowCredentials?: string;
    exposeHeaders?: string;
    isWildcard: boolean;
    hasCorsHeader: boolean;
    status: 'ok' | 'warning' | 'missing' | 'unknown';
  };
  tokens: DecodedToken[];
  httpDiagnostic?: {
    status: number;
    label: string;
    meaning: string;
    hints: string[];
  };
  challengeProtobuf?: DecodedProtobufField[];
  challengeXml?: string;
  challengeXmlFields?: Record<string, string>;
  challengeJson?: unknown;
  clearKeyRequestKids?: { base64Url: string; hex: string; uuid: string }[];
  responseProtobuf?: DecodedProtobufField[];
  responseXml?: string;
  responseXmlFields?: Record<string, string>;
  responseFault?: { code?: string; string?: string; detail?: string };
  responseJson?: unknown;
  clearKeyResponseKeys?: ClearKeyJWK[];
  widevineStatus?: string;
  isServiceCertificateRequest?: boolean;
}

// --- Settings ---

export interface ExtensionSettings {
  autoSaveJSON: boolean;
  preserveLog: boolean;
  redactSensitiveExports: boolean;
  maxSegments: number;
  captureInitSegments: boolean;
  captureLicenseResponses: boolean;
  sidebarCollapsed: boolean;
}

export const DEFAULT_SETTINGS: ExtensionSettings = {
  autoSaveJSON: false,
  preserveLog: false,
  redactSensitiveExports: true,
  maxSegments: 400,
  captureInitSegments: true,
  captureLicenseResponses: true,
  sidebarCollapsed: false,
};

export type AppTab =
  | 'overview'
  | 'streams'
  | 'drm'
  | 'licenses'
  | 'network'
  | 'toolkit';
