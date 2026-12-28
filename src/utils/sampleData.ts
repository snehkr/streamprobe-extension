import type { NetworkEvent } from '../types/index.ts';
import { buildPsshBox, DRM_SYSTEMS } from '../drm/pssh.ts';
import { parseMPD } from '../parsers/mpd.ts';
import { parseM3U8 } from '../parsers/m3u8.ts';
import { bytesToBase64, bytesToBase64Url, hexToBytes } from './binary.ts';

function makeFakeJwt(expOffsetSec: number, issuer: string): string {
  const header = bytesToBase64Url(new TextEncoder().encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
  const now = Math.floor(Date.now() / 1000);
  const payload = bytesToBase64Url(
    new TextEncoder().encode(
      JSON.stringify({
        iss: issuer,
        sub: 'demo-subscriber-9042',
        aud: 'https://lic.drm.example.com',
        iat: now - 300,
        exp: now + expOffsetSec,
        entitlement: {
          hd: true,
          uhd: true,
          securityLevel: 'L3',
          maxOutputProtection: 'HDCP_1_4',
          contentId: 'big-buck-bunny-uhd',
        },
      })
    )
  );
  const sig = bytesToBase64Url(new TextEncoder().encode('sample-signature-not-a-real-secret'));
  return `${header}.${payload}.${sig}`;
}

export function generateSampleSession(): NetworkEvent[] {
  const now = Date.now();
  const kid1 = '121a0fca-0f1b-475b-8910-297fa8e0a07e';
  const kid2 = '98765432-10fe-dcba-9876-543210fedcba';

  const wvBuilt = buildPsshBox({
    systemId: DRM_SYSTEMS.WIDEVINE,
    version: 0,
    kids: [kid1, kid2],
    provider: 'streamprobe_demo',
    contentId: 'bbb-uhd-hdr-01',
    protectionScheme: 'cenc',
  });

  const prBuilt = buildPsshBox({
    systemId: DRM_SYSTEMS.PLAYREADY,
    version: 0,
    kids: [kid1],
    playreadyLaUrl: 'https://playready.drm.example.com/rightsmanager.asmx',
    playreadyVersion: '4.3.0.0',
  });

  const ckBuilt = buildPsshBox({
    systemId: DRM_SYSTEMS.CLEARKEY_W3C,
    version: 1,
    kids: [kid1],
    protectionScheme: 'cenc',
  });

  const sampleMpd = `<?xml version="1.0" encoding="UTF-8"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" xmlns:cenc="urn:mpeg:cenc:2013" xmlns:mspr="urn:microsoft:playready" xmlns:dashif="https://dashif.org/CPS" profiles="urn:mpeg:dash:profile:isoff-live:2011" type="static" mediaPresentationDuration="PT2M34.5S" minBufferTime="PT2S">
  <BaseURL>https://cdn.example.com/vod/bbb-uhd/</BaseURL>
  <Period id="p0" start="PT0S">
    <AdaptationSet id="1" contentType="video" mimeType="video/mp4" segmentAlignment="true" frameRate="24000/1001">
      <Role schemeIdUri="urn:mpeg:dash:role:2011" value="main"/>
      <ContentProtection schemeIdUri="urn:mpeg:dash:mp4protection:2011" value="cenc" cenc:default_KID="${kid1}"/>
      <ContentProtection schemeIdUri="urn:uuid:${DRM_SYSTEMS.WIDEVINE}" value="Widevine">
        <cenc:pssh>${wvBuilt.base64}</cenc:pssh>
      </ContentProtection>
      <ContentProtection schemeIdUri="urn:uuid:${DRM_SYSTEMS.PLAYREADY}" value="PlayReady">
        <cenc:pssh>${prBuilt.base64}</cenc:pssh>
        <dashif:Laurl>https://playready.drm.example.com/rightsmanager.asmx</dashif:Laurl>
      </ContentProtection>
      <ContentProtection schemeIdUri="urn:uuid:${DRM_SYSTEMS.CLEARKEY_DASHIF}" value="ClearKey">
        <cenc:pssh>${ckBuilt.base64}</cenc:pssh>
        <dashif:Laurl>https://clearkey.drm.example.com/license</dashif:Laurl>
      </ContentProtection>
      <SegmentTemplate timescale="90000" initialization="video/$RepresentationID$/init.mp4" media="video/$RepresentationID$/seg_$Number$.m4s" startNumber="1" duration="360000"/>
      <Representation id="v_2160p" bandwidth="14500000" width="3840" height="2160" codecs="hev1.2.4.L150.90" frameRate="24"/>
      <Representation id="v_1080p" bandwidth="6200000" width="1920" height="1080" codecs="avc1.640028" frameRate="24"/>
      <Representation id="v_720p" bandwidth="3100000" width="1280" height="720" codecs="avc1.64001f" frameRate="24"/>
      <Representation id="v_480p" bandwidth="1200000" width="854" height="480" codecs="avc1.4d401e" frameRate="24"/>
    </AdaptationSet>
    <AdaptationSet id="2" contentType="audio" mimeType="audio/mp4" lang="en" segmentAlignment="true">
      <Label>English (Dolby Digital Plus)</Label>
      <Role schemeIdUri="urn:mpeg:dash:role:2011" value="main"/>
      <AudioChannelConfiguration schemeIdUri="tag:dolby.com,2014:dash:audio_channel_configuration:2011" value="F801"/>
      <ContentProtection schemeIdUri="urn:mpeg:dash:mp4protection:2011" value="cenc" cenc:default_KID="${kid2}"/>
      <SegmentTemplate timescale="48000" initialization="audio/en/init.mp4" media="audio/en/seg_$Number$.m4s" startNumber="1" duration="192000"/>
      <Representation id="a_ec3" bandwidth="384000" codecs="ec-3" audioSamplingRate="48000"/>
      <Representation id="a_aac" bandwidth="128000" codecs="mp4a.40.2" audioSamplingRate="48000"/>
    </AdaptationSet>
    <AdaptationSet id="3" contentType="text" mimeType="text/vtt" lang="en">
      <Label>English CC</Label>
      <Representation id="sub_en" bandwidth="1000" codecs="wvtt"/>
    </AdaptationSet>
  </Period>
</MPD>`;

  const sampleM3u8 = `#EXTM3U
#EXT-X-VERSION:7
#EXT-X-INDEPENDENT-SEGMENTS
#EXT-X-SESSION-KEY:METHOD=SAMPLE-AES-CTR,URI="data:text/plain;base64,${wvBuilt.base64}",KEYFORMAT="urn:uuid:${DRM_SYSTEMS.WIDEVINE}",KEYFORMATVERSIONS="1"
#EXT-X-SESSION-KEY:METHOD=SAMPLE-AES,URI="skd://fairplay.drm.example.com/key/${kid1}",KEYFORMAT="com.apple.streamingkeydelivery",KEYFORMATVERSIONS="1"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aac",NAME="English",LANGUAGE="en",DEFAULT=YES,AUTOSELECT=YES,CHANNELS="2",URI="audio/en/prog.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aac",NAME="Español",LANGUAGE="es",DEFAULT=NO,AUTOSELECT=YES,CHANNELS="2",URI="audio/es/prog.m3u8"
#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="English",LANGUAGE="en",DEFAULT=YES,AUTOSELECT=YES,URI="subs/en.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=12800000,AVERAGE-BANDWIDTH=10500000,RESOLUTION=3840x2160,FRAME-RATE=24.000,CODECS="hvc1.2.4.L150.b0,mp4a.40.2",AUDIO="aac",SUBTITLES="subs",VIDEO-RANGE=PQ,HDCP-LEVEL=TYPE-1
video/4k/prog.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=5500000,AVERAGE-BANDWIDTH=4900000,RESOLUTION=1920x1080,FRAME-RATE=24.000,CODECS="avc1.640028,mp4a.40.2",AUDIO="aac",SUBTITLES="subs",VIDEO-RANGE=SDR
video/1080p/prog.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=2400000,RESOLUTION=1280x720,FRAME-RATE=24.000,CODECS="avc1.4d401f,mp4a.40.2",AUDIO="aac",SUBTITLES="subs"
video/720p/prog.m3u8`;

  const mpdUrl = 'https://cdn.example.com/vod/bbb-uhd/manifest.mpd';
  const m3u8Url = 'https://cdn.example.com/vod/bbb-uhd/master.m3u8';

  const events: NetworkEvent[] = [
    {
      requestId: 'sample-mpd-1',
      tabId: 1,
      url: mpdUrl,
      method: 'GET',
      timestamp: now - 14000,
      requestType: 'dash_manifest',
      statusCode: 200,
      statusText: 'OK',
      mimeType: 'application/dash+xml',
      requestHeaders: [
        { name: 'Accept', value: '*/*' },
        { name: 'Origin', value: 'https://player.example.com' },
      ],
      responseHeaders: [
        { name: 'content-type', value: 'application/dash+xml' },
        { name: 'access-control-allow-origin', value: 'https://player.example.com' },
        { name: 'cache-control', value: 'max-age=60' },
        { name: 'x-cache', value: 'HIT' },
      ],
      rawManifest: sampleMpd,
      parsedManifest: parseMPD(sampleMpd, mpdUrl),
      responseSize: sampleMpd.length,
      transferSize: Math.round(sampleMpd.length * 0.42),
      durationMs: 48,
      timings: { dns: 4, connect: 12, ssl: 10, send: 1, wait: 16, receive: 5, totalMs: 48 },
      isSample: true,
    },
    {
      requestId: 'sample-m3u8-1',
      tabId: 1,
      url: m3u8Url,
      method: 'GET',
      timestamp: now - 12500,
      requestType: 'hls_manifest',
      statusCode: 200,
      statusText: 'OK',
      mimeType: 'application/vnd.apple.mpegurl',
      requestHeaders: [{ name: 'Accept', value: '*/*' }],
      responseHeaders: [
        { name: 'content-type', value: 'application/vnd.apple.mpegurl' },
        { name: 'access-control-allow-origin', value: '*' },
      ],
      rawManifest: sampleM3u8,
      parsedManifest: parseM3U8(sampleM3u8, m3u8Url),
      responseSize: sampleM3u8.length,
      durationMs: 36,
      timings: { wait: 28, receive: 8, totalMs: 36 },
      isSample: true,
    },
    {
      requestId: 'sample-init-1',
      tabId: 1,
      url: 'https://cdn.example.com/vod/bbb-uhd/video/v_1080p/init.mp4',
      method: 'GET',
      timestamp: now - 11800,
      requestType: 'init_segment',
      statusCode: 200,
      mimeType: 'video/mp4',
      requestHeaders: [{ name: 'Range', value: 'bytes=0-1420' }],
      responseHeaders: [
        { name: 'content-type', value: 'video/mp4' },
        { name: 'content-length', value: '1421' },
      ],
      responseSize: 1421,
      durationMs: 32,
      initAnalysis: {
        url: 'https://cdn.example.com/vod/bbb-uhd/video/v_1080p/init.mp4',
        timestamp: now - 11800,
        byteLength: 1421,
        brands: ['isom', 'iso6', 'dash'],
        boxes: [
          { type: 'ftyp', size: 28, offset: 0, depth: 0 },
          { type: 'moov', size: 1393, offset: 28, depth: 0 },
          { type: 'mvhd', size: 108, offset: 36, depth: 1 },
          { type: 'trak', size: 680, offset: 144, depth: 1 },
          { type: 'pssh', size: wvBuilt.decoded.boxSize, offset: 824, depth: 1 },
          { type: 'pssh', size: prBuilt.decoded.boxSize, offset: 824 + wvBuilt.decoded.boxSize, depth: 1 },
        ],
        psshBoxes: [
          { ...wvBuilt.decoded, source: 'init_segment', sourceUrl: 'https://cdn.example.com/vod/bbb-uhd/video/v_1080p/init.mp4' },
          { ...prBuilt.decoded, source: 'init_segment', sourceUrl: 'https://cdn.example.com/vod/bbb-uhd/video/v_1080p/init.mp4' },
        ],
        cencInfo: [
          {
            originalFormat: 'avc1',
            schemeType: 'cenc',
            schemeVersion: '1.0',
            isProtected: true,
            perSampleIvSize: 8,
            defaultKid: kid1,
            defaultKidHex: kid1.replace(/-/g, ''),
          },
        ],
        hasMoov: true,
        hasMoof: false,
        isEncrypted: true,
      },
      isSample: true,
    },
    // Widevine license request with valid JWT + protobuf request/response
    {
      requestId: 'sample-lic-wv',
      tabId: 1,
      url: 'https://widevine.drm.example.com/license?contentId=bbb-uhd',
      method: 'POST',
      timestamp: now - 10200,
      requestType: 'drm_request',
      drmSystemHint: 'Widevine',
      statusCode: 200,
      statusText: 'OK',
      mimeType: 'application/octet-stream',
      requestHeaders: [
        { name: 'Content-Type', value: 'application/octet-stream' },
        { name: 'Authorization', value: `Bearer ${makeFakeJwt(3600, 'https://auth.example.com')}` },
        { name: 'Origin', value: 'https://player.example.com' },
      ],
      responseHeaders: [
        { name: 'content-type', value: 'application/octet-stream' },
        { name: 'access-control-allow-origin', value: 'https://player.example.com' },
        { name: 'access-control-allow-headers', value: 'Authorization, Content-Type' },
        { name: 'x-request-id', value: 'wv-req-8a91f4c2' },
      ],
      requestBody: bytesToBase64(new Uint8Array([0x08, 0x01, 0x12, 0x10, 0x64, 0x65, 0x6d, 0x6f, 0x5f, 0x77, 0x76, 0x5f, 0x72, 0x65, 0x71, 0x75, 0x65, 0x73, 0x74, 0x31, 0x1a, 0x08, 0xaa, 0xbb, 0xcc, 0xdd, 0x11, 0x22, 0x33, 0x44])),
      requestBodyEncoding: 'base64',
      requestBodySize: 30,
      responseBody: bytesToBase64(new Uint8Array([0x08, 0x02, 0x12, 0x0e, 0x73, 0x69, 0x67, 0x6e, 0x65, 0x64, 0x5f, 0x6c, 0x69, 0x63, 0x65, 0x6e, 0x73, 0x65, 0x1a, 0x06, 0xde, 0xad, 0xbe, 0xef, 0x01, 0x02])),
      responseBodyEncoding: 'base64',
      responseSize: 26,
      durationMs: 142,
      timings: { dns: 6, connect: 18, ssl: 24, send: 2, wait: 88, receive: 4, totalMs: 142 },
      isSample: true,
    },
    // PlayReady license request returning 403 + SOAP fault + expired JWT (for showcasing diagnostics!)
    {
      requestId: 'sample-lic-pr-err',
      tabId: 1,
      url: 'https://playready.drm.example.com/rightsmanager.asmx',
      method: 'POST',
      timestamp: now - 8800,
      requestType: 'drm_request',
      drmSystemHint: 'PlayReady',
      statusCode: 403,
      statusText: 'Forbidden',
      mimeType: 'text/xml',
      requestHeaders: [
        { name: 'Content-Type', value: 'text/xml; charset=utf-8' },
        { name: 'SOAPAction', value: '"http://schemas.microsoft.com/DRM/2007/03/protocols/AcquireLicense"' },
        { name: 'x-dt-auth-token', value: makeFakeJwt(-420, 'https://auth.example.com') },
      ],
      responseHeaders: [
        { name: 'content-type', value: 'text/xml; charset=utf-8' },
      ],
      requestBody: `<?xml version="1.0" encoding="utf-8"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><AcquireLicense xmlns="http://schemas.microsoft.com/DRM/2007/03/protocols"><challenge><Challenge><LA_URL>https://playready.drm.example.com/rightsmanager.asmx</LA_URL><CustomData>demo-session-token</CustomData><ClientVersion>10.0.19041</ClientVersion></Challenge></challenge></AcquireLicense></soap:Body></soap:Envelope>`,
      requestBodyEncoding: 'text',
      responseBody: `<?xml version="1.0" encoding="utf-8"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><soap:Fault><faultcode>soap:Client</faultcode><faultstring>Authorization token expired (E_DRM_POLICY_DENIED)</faultstring><detail><StatusCode>0x8004C604</StatusCode></detail></soap:Fault></soap:Body></soap:Envelope>`,
      responseBodyEncoding: 'text',
      responseSize: 312,
      durationMs: 215,
      timings: { wait: 205, receive: 10, totalMs: 215 },
      isSample: true,
    },
    // ClearKey JSON exchange (shows decoded JWK kid & k formats)
    {
      requestId: 'sample-lic-ck',
      tabId: 1,
      url: 'https://clearkey.drm.example.com/license',
      method: 'POST',
      timestamp: now - 7600,
      requestType: 'drm_request',
      drmSystemHint: 'ClearKey',
      statusCode: 200,
      statusText: 'OK',
      mimeType: 'application/json',
      requestHeaders: [{ name: 'Content-Type', value: 'application/json' }],
      responseHeaders: [
        { name: 'content-type', value: 'application/json' },
        { name: 'access-control-allow-origin', value: '*' },
      ],
      requestBody: JSON.stringify({ kids: [bytesToBase64Url(hexToBytes(kid1.replace(/-/g, '')))], type: 'temporary' }),
      requestBodyEncoding: 'json',
      responseBody: JSON.stringify({
        keys: [
          {
            kty: 'oct',
            kid: bytesToBase64Url(hexToBytes(kid1.replace(/-/g, ''))),
            k: bytesToBase64Url(hexToBytes('00112233445566778899aabbccddeeff')),
          },
        ],
        type: 'temporary',
      }),
      responseBodyEncoding: 'text',
      responseSize: 118,
      durationMs: 64,
      timings: { wait: 59, receive: 5, totalMs: 64 },
      isSample: true,
    },
    // Potential uncategorized POST
    {
      requestId: 'sample-post-1',
      tabId: 1,
      url: 'https://api.example.com/v2/entitlement/handshake',
      method: 'POST',
      timestamp: now - 7000,
      requestType: 'drm_request_potential',
      statusCode: 200,
      mimeType: 'application/json',
      requestHeaders: [{ name: 'Content-Type', value: 'application/json' }],
      responseHeaders: [{ name: 'content-type', value: 'application/json' }],
      requestBody: JSON.stringify({ assetId: 'bbb-uhd-hdr-01', deviceType: 'web' }),
      requestBodyEncoding: 'json',
      durationMs: 82,
      isSample: true,
    },
  ];

  // Add realistic media segment throughput & latency timeline
  const segSizes = [420_000, 580_000, 1_180_000, 1_450_000, 1_320_000, 1_510_000, 1_620_000, 980_000, 1_490_000, 1_710_000, 1_550_000, 1_380_000];
  const segDurs = [140, 175, 220, 240, 205, 260, 290, 410, 235, 250, 215, 195];

  segSizes.forEach((size, idx) => {
    const failed = idx === 7; // one realistic 404/timeout blip
    const quality = idx < 2 ? 'v_480p' : idx < 4 ? 'v_720p' : idx < 9 ? 'v_1080p' : 'v_2160p';
    events.push({
      requestId: `sample-seg-${idx + 1}`,
      tabId: 1,
      url: `https://cdn.example.com/vod/bbb-uhd/video/${quality}/seg_${idx + 1}.m4s`,
      method: 'GET',
      timestamp: now - 6800 + idx * 520,
      requestType: 'media_segment',
      statusCode: failed ? 504 : 200,
      statusText: failed ? 'Gateway Timeout' : 'OK',
      mimeType: 'video/iso.segment',
      requestHeaders: [{ name: 'Accept', value: '*/*' }],
      responseHeaders: [
        { name: 'content-type', value: 'video/iso.segment' },
        { name: 'content-length', value: String(size) },
        { name: 'x-cache', value: idx % 3 === 0 ? 'MISS' : 'HIT' },
      ],
      responseSize: failed ? 0 : size,
      transferSize: failed ? 0 : size,
      durationMs: segDurs[idx],
      timings: { wait: Math.round(segDurs[idx] * 0.45), receive: Math.round(segDurs[idx] * 0.55), totalMs: segDurs[idx] },
      isSample: true,
    });
  });

  return events;
}
