import type { DecodedPSSH, DRMSystemName, ISMManifest, ISMTrack } from '../types/index.ts';
import { decodePlayReadyPro, decodePsshBytes, identifyDRMSystem } from '../drm/pssh.ts';
import { base64ToBytes } from '../utils/binary.ts';
import { getAttr, getChild, getChildren, parseXml } from '../utils/xml.ts';

export function parseISM(content: string, sourceUrl?: string): ISMManifest {
  if (!content.includes('<SmoothStreamingMedia')) {
    throw new Error('Invalid Smooth Streaming manifest (missing <SmoothStreamingMedia>)');
  }

  const root = parseXml(content);
  if (!root) {
    throw new Error('Failed to parse Smooth Streaming XML');
  }

  const tracks: ISMTrack[] = getChildren(root, 'StreamIndex').map((sNode) => {
    const type = (getAttr(sNode, 'Type') || 'video').toLowerCase();
    const qualities = getChildren(sNode, 'QualityLevel').map((qNode, idx) => {
      const bitrate = parseInt(getAttr(qNode, 'Bitrate') || '0', 10);
      const w = getAttr(qNode, 'MaxWidth');
      const h = getAttr(qNode, 'MaxHeight');
      return {
        index: getAttr(qNode, 'Index') || String(idx),
        bitrate,
        fourCC: getAttr(qNode, 'FourCC'),
        width: w ? parseInt(w, 10) : undefined,
        height: h ? parseInt(h, 10) : undefined,
        samplingRate: getAttr(qNode, 'SamplingRate'),
        channels: getAttr(qNode, 'Channels'),
        bitsPerSample: getAttr(qNode, 'BitsPerSample'),
        codecPrivateData: getAttr(qNode, 'CodecPrivateData'),
      };
    });

    qualities.sort((a, b) => b.bitrate - a.bitrate);

    return {
      type,
      name: getAttr(sNode, 'Name'),
      language: getAttr(sNode, 'Language'),
      subtype: getAttr(sNode, 'Subtype'),
      chunks: getAttr(sNode, 'Chunks') ? parseInt(getAttr(sNode, 'Chunks')!, 10) : undefined,
      urlTemplate: getAttr(sNode, 'Url'),
      qualities,
    };
  });

  const protectionHeaders: ISMManifest['protectionHeaders'] = [];
  const extractedPssh: DecodedPSSH[] = [];
  const drmSet = new Set<DRMSystemName>();

  const protNode = getChild(root, 'Protection');
  if (protNode) {
    for (const ph of getChildren(protNode, 'ProtectionHeader')) {
      const sysId = getAttr(ph, 'SystemID');
      const base64 = ph.text.replace(/\s+/g, '');
      const system = identifyDRMSystem(sysId || '9a04f079-9840-4286-ab92-e65be0885f95');
      const playreadyInfo = base64 ? decodePlayReadyPro(base64) : undefined;
      if (system !== 'Unknown') drmSet.add(system);
      if (playreadyInfo) drmSet.add('PlayReady');
      protectionHeaders.push({ systemId: sysId, system, base64, playreadyInfo });
      if (base64) {
        try {
          extractedPssh.push(decodePsshBytes(base64ToBytes(base64), 'ism_manifest', sourceUrl));
        } catch {
          // ignore
        }
      }
    }
  }

  return {
    format: 'ism',
    majorVersion: getAttr(root, 'MajorVersion'),
    minorVersion: getAttr(root, 'MinorVersion'),
    duration: getAttr(root, 'Duration'),
    timescale: getAttr(root, 'TimeScale'),
    isLive: getAttr(root, 'IsLive')?.toLowerCase() === 'true',
    tracks,
    hasDRM: protectionHeaders.length > 0,
    drmSystems: Array.from(drmSet),
    protectionHeaders,
    extractedPssh,
  };
}
