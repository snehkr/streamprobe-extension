import type {
  DecodedPSSH,
  DRMSystemName,
  MPDAdaptationSet,
  MPDContentProtection,
  MPDManifest,
  MPDPeriod,
  MPDRepresentation,
  PlayReadyHeaderInfo,
} from '../types/index.ts';
import { decodePlayReadyPro, decodePsshInput, identifyDRMSystem } from '../drm/pssh.ts';
import { formatIsoDuration } from '../utils/binary.ts';
import { getAttr, getChild, getChildren, parseXml, type XmlNode } from '../utils/xml.ts';

function parseContentProtection(
  cpNode: XmlNode,
  level: 'adaptation' | 'representation',
  sourceUrl: string | undefined,
  drmSet: Set<DRMSystemName>,
  psshSeen: Set<string>,
  extractedPssh: DecodedPSSH[],
  laUrls: { system: DRMSystemName; url: string }[]
): MPDContentProtection {
  const schemeIdUri = getAttr(cpNode, 'schemeIdUri') || null;
  const value = getAttr(cpNode, 'value') || null;
  const defaultKid = getAttr(cpNode, 'default_KID') || getAttr(cpNode, 'cenc:default_KID') || null;

  const psshNode = getChild(cpNode, 'pssh');
  const pssh = psshNode?.text?.replace(/\s+/g, '') || null;

  const proNode = getChild(cpNode, 'pro');
  const playreadyPro = proNode?.text?.replace(/\s+/g, '') || null;

  const laUrlNode =
    getChild(cpNode, 'Laurl') ||
    getChild(cpNode, 'laurl') ||
    getChild(cpNode, 'dashif:Laurl') ||
    getChild(cpNode, 'clearkey:Laurl') ||
    getChild(cpNode, 'dashif:laurl');
  const laUrl = laUrlNode?.text?.trim() || null;

  let system = identifyDRMSystem(schemeIdUri);
  if (system === 'Unknown' && value) {
    system = identifyDRMSystem(value);
  }

  let decodedPssh: DecodedPSSH | undefined;
  if (pssh) {
    try {
      decodedPssh = decodePsshInput(pssh, 'dash_mpd', sourceUrl);
      if (system === 'Unknown' && decodedPssh.system !== 'Unknown') {
        system = decodedPssh.system;
      }
      if (!psshSeen.has(decodedPssh.psshBase64)) {
        psshSeen.add(decodedPssh.psshBase64);
        extractedPssh.push(decodedPssh);
      }
    } catch {
      // ignore invalid pssh
    }
  }

  let playreadyInfo: PlayReadyHeaderInfo | undefined;
  if (playreadyPro) {
    playreadyInfo = decodePlayReadyPro(playreadyPro);
    if (system === 'Unknown' && playreadyInfo) system = 'PlayReady';
  } else if (decodedPssh?.playready) {
    playreadyInfo = decodedPssh.playready;
  }

  if (system !== 'Unknown' && system !== 'Common Encryption') {
    drmSet.add(system);
  }

  const effectiveLaUrl = laUrl || playreadyInfo?.laUrl || null;
  if (effectiveLaUrl && !laUrls.some((l) => l.url === effectiveLaUrl)) {
    laUrls.push({ system: system === 'Unknown' ? 'ClearKey' : system, url: effectiveLaUrl });
  }

  return {
    schemeIdUri,
    value,
    defaultKid,
    laUrl: effectiveLaUrl,
    pssh,
    playreadyPro,
    system,
    decodedPssh,
    playreadyInfo,
    level,
  };
}

export function parseMPD(content: string, sourceUrl?: string): MPDManifest {
  if (!content.includes('<MPD')) {
    throw new Error('Invalid MPD manifest (missing <MPD> root element)');
  }

  const root = parseXml(content);
  if (!root || root.localName.toLowerCase() !== 'mpd') {
    throw new Error('Failed to parse MPD XML structure');
  }

  const type = (getAttr(root, 'type') || 'static').toLowerCase();
  const durationStr = getAttr(root, 'mediaPresentationDuration');
  const durParsed = formatIsoDuration(durationStr);

  const drmSet = new Set<DRMSystemName>();
  const psshSeen = new Set<string>();
  const extractedPssh: DecodedPSSH[] = [];
  const laUrls: { system: DRMSystemName; url: string }[] = [];

  const baseUrls = getChildren(root, 'BaseURL')
    .map((b) => b.text.trim())
    .filter(Boolean);

  const utcTiming = getChildren(root, 'UTCTiming').map((u) => ({
    schemeIdUri: getAttr(u, 'schemeIdUri'),
    value: getAttr(u, 'value'),
  }));

  const locations = getChildren(root, 'Location')
    .map((l) => l.text.trim())
    .filter(Boolean);

  const periods: MPDPeriod[] = getChildren(root, 'Period').map((pNode, pIdx) => {
    const periodBaseUrl = getChild(pNode, 'BaseURL')?.text?.trim();
    const eventStreamCount = getChildren(pNode, 'EventStream').length;

    const adaptations: MPDAdaptationSet[] = getChildren(pNode, 'AdaptationSet').map((asNode, aIdx) => {
      const asMime = getAttr(asNode, 'mimeType') || '';
      const asContentType =
        getAttr(asNode, 'contentType') ||
        (asMime.includes('video')
          ? 'video'
          : asMime.includes('audio')
          ? 'audio'
          : asMime.includes('text') || asMime.includes('vtt') || asMime.includes('ttml')
          ? 'text'
          : '');

      const roles = getChildren(asNode, 'Role')
        .map((r) => getAttr(r, 'value') || '')
        .filter(Boolean);

      const accessibility = getChildren(asNode, 'Accessibility')
        .map((a) => getAttr(a, 'value') || '')
        .filter(Boolean);

      const labelNode = getChild(asNode, 'Label');
      const audioChNode = getChild(asNode, 'AudioChannelConfiguration');
      const segTemplateNode = getChild(asNode, 'SegmentTemplate');
      const segTimelineNode = segTemplateNode ? getChild(segTemplateNode, 'SegmentTimeline') : undefined;

      const asCPs = getChildren(asNode, 'ContentProtection').map((cpNode) =>
        parseContentProtection(cpNode, 'adaptation', sourceUrl, drmSet, psshSeen, extractedPssh, laUrls)
      );

      const representations: MPDRepresentation[] = getChildren(asNode, 'Representation').map((rNode, rIdx) => {
        const repAudioCh = getChild(rNode, 'AudioChannelConfiguration');
        const repCPs = getChildren(rNode, 'ContentProtection').map((cpNode) =>
          parseContentProtection(cpNode, 'representation', sourceUrl, drmSet, psshSeen, extractedPssh, laUrls)
        );
        const bw = getAttr(rNode, 'bandwidth');
        const w = getAttr(rNode, 'width');
        const h = getAttr(rNode, 'height');
        return {
          id: getAttr(rNode, 'id') || `${rIdx + 1}`,
          bandwidth: bw ? parseInt(bw, 10) : 0,
          codecs: getAttr(rNode, 'codecs') || getAttr(asNode, 'codecs'),
          mimeType: getAttr(rNode, 'mimeType') || asMime || undefined,
          width: w ? parseInt(w, 10) : undefined,
          height: h ? parseInt(h, 10) : undefined,
          frameRate: getAttr(rNode, 'frameRate') || getAttr(asNode, 'frameRate'),
          sar: getAttr(rNode, 'sar'),
          audioSamplingRate: getAttr(rNode, 'audioSamplingRate'),
          scanType: getAttr(rNode, 'scanType'),
          audioChannels: getAttr(repAudioCh, 'value') || getAttr(audioChNode, 'value'),
          baseUrl: getChild(rNode, 'BaseURL')?.text?.trim(),
          contentProtections: repCPs,
        };
      });

      representations.sort((a, b) => b.bandwidth - a.bandwidth);

      const bws = representations.map((r) => r.bandwidth).filter((b) => b > 0);
      const widths = representations.map((r) => r.width || 0).filter((w) => w > 0);
      const heights = representations.map((r) => r.height || 0).filter((h) => h > 0);

      return {
        id: getAttr(asNode, 'id') || `${aIdx + 1}`,
        contentType: asContentType,
        mimeType: asMime || representations[0]?.mimeType || '',
        lang: getAttr(asNode, 'lang'),
        label: labelNode?.text?.trim(),
        roles,
        accessibility,
        codecs: getAttr(asNode, 'codecs'),
        frameRate: getAttr(asNode, 'frameRate'),
        maxWidth: widths.length > 0 ? Math.max(...widths) : undefined,
        maxHeight: heights.length > 0 ? Math.max(...heights) : undefined,
        minBandwidth: bws.length > 0 ? Math.min(...bws) : undefined,
        maxBandwidth: bws.length > 0 ? Math.max(...bws) : undefined,
        segmentAlignment: getAttr(asNode, 'segmentAlignment'),
        audioChannels: getAttr(audioChNode, 'value'),
        baseUrl: getChild(asNode, 'BaseURL')?.text?.trim(),
        hasSegmentTemplate: Boolean(segTemplateNode),
        hasSegmentList: Boolean(getChild(asNode, 'SegmentList')),
        hasSegmentBase: Boolean(getChild(asNode, 'SegmentBase')),
        segmentTemplateInfo: segTemplateNode
          ? {
              initialization: getAttr(segTemplateNode, 'initialization'),
              media: getAttr(segTemplateNode, 'media'),
              timescale: getAttr(segTemplateNode, 'timescale'),
              duration: getAttr(segTemplateNode, 'duration'),
              startNumber: getAttr(segTemplateNode, 'startNumber'),
              presentationTimeOffset: getAttr(segTemplateNode, 'presentationTimeOffset'),
              hasTimeline: Boolean(segTimelineNode),
              timelineCount: segTimelineNode ? getChildren(segTimelineNode, 'S').length : undefined,
            }
          : undefined,
        representations,
        contentProtections: asCPs,
      };
    });

    return {
      id: getAttr(pNode, 'id') || `${pIdx + 1}`,
      start: getAttr(pNode, 'start'),
      duration: getAttr(pNode, 'duration'),
      baseUrl: periodBaseUrl,
      adaptations,
      eventStreamCount,
    };
  });

  const hasDRM = content.includes('ContentProtection') || extractedPssh.length > 0;

  return {
    format: 'dash',
    type,
    isLive: type === 'dynamic',
    profiles: getAttr(root, 'profiles'),
    duration: durationStr,
    durationSeconds: durParsed.seconds,
    minBufferTime: getAttr(root, 'minBufferTime'),
    minimumUpdatePeriod: getAttr(root, 'minimumUpdatePeriod'),
    timeShiftBufferDepth: getAttr(root, 'timeShiftBufferDepth'),
    suggestedPresentationDelay: getAttr(root, 'suggestedPresentationDelay'),
    availabilityStartTime: getAttr(root, 'availabilityStartTime'),
    publishTime: getAttr(root, 'publishTime'),
    maxSegmentDuration: getAttr(root, 'maxSegmentDuration'),
    baseUrls,
    utcTiming,
    locations,
    periods,
    hasDRM,
    drmSystems: Array.from(drmSet),
    laUrls,
    extractedPssh,
  };
}
