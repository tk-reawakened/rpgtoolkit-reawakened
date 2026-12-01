import type { AssetDecoder } from "../registry/decoder.ts";
import type { Result } from "../result.ts";
import { AUDIO_COMPRESSED_SECTION, AUDIO_MP3_ID, type AudioInfo, audioError as commonAudioError } from "./model.ts";

function audioError<T>(offset: number, message: string): Result<T> {
  return commonAudioError<T>(offset, message, AUDIO_COMPRESSED_SECTION);
}

const BITRATES: Record<number, readonly number[]> = { 1: [0,32,40,48,56,64,80,96,112,128,160,192,224,256,320], 2: [0,8,16,24,32,40,48,56,64,80,96,112,128,144,160], 25: [0,8,16,24,32,40,48,56,64,80,96,112,128,144,160] };
const RATES: Record<number, readonly number[]> = { 1: [44100,48000,32000], 2: [22050,24000,16000], 25: [11025,12000,8000] };
type Frame = { version: 1 | 2 | 25; rate: number; channels: number; bytes: number; samples: number; side: number; crc: number };
function ascii(bytes: Uint8Array, at: number, text: string): boolean { for (let i=0; i<text.length; i+=1) if (bytes[at+i] !== text.charCodeAt(i)) return false; return true; }
function u32be(bytes: Uint8Array, at: number): number {
  return (bytes[at] ?? 0) * 0x1000000 + ((bytes[at + 1] ?? 0) << 16) + ((bytes[at + 2] ?? 0) << 8) + (bytes[at + 3] ?? 0);
}
function u16be(bytes: Uint8Array, at: number): number { return ((bytes[at] ?? 0) << 8) | (bytes[at + 1] ?? 0); }
function frame(bytes: Uint8Array, at: number, target?: Frame): boolean {
  const a=bytes[at]??0, b=bytes[at+1]??0, c=bytes[at+2]??0, d=bytes[at+3]??0;
  if (a !== 0xff || (b & 0xe0) !== 0xe0 || ((b >> 1) & 3) !== 1) return false;
  const versionBits=(b>>3)&3, version=versionBits===3?1:versionBits===2?2:versionBits===0?25:0;
  const rateIndex=(c>>2)&3, bitrateIndex=(c>>4)&15;
  if (!version || rateIndex===3 || bitrateIndex===0 || bitrateIndex===15 || (d & 3) === 2) return false;
  const rate=RATES[version]?.[rateIndex]??0, bitrate=(BITRATES[version]?.[bitrateIndex]??0)*1000;
  if (!rate || !bitrate) return false;
  if (target !== undefined) {
    const padding=(c>>1)&1, channels=((d>>6)&3)===3?1:2;
    target.version=version as 1|2|25;
    target.rate=rate;
    target.channels=channels;
    target.bytes=Math.floor((version===1?144:72)*bitrate/rate)+padding;
    target.samples=version===1?1152:576;
    target.side=version===1?(channels===1?17:32):(channels===1?9:17);
    target.crc=(b&1)===0?2:0;
  }
  return true;
}
export function detectMp3(header: Uint8Array): boolean { return ascii(header,0,"ID3") || frame(header,0); }
export type Mp3PlaybackInfo = {
  readonly info: AudioInfo;
  readonly encodedFrames: number;
  readonly leadingDelayFrames: number;
  readonly trailingPaddingFrames: number;
  /** Validated MPEG audio payload after excluding a recognized first metadata frame. */
  readonly mp3Audio: {
    readonly startByte: number;
    readonly endByte: number;
    readonly frameCount: number;
    readonly hasEncoderTrim: boolean;
  } | null;
};
export function decodeMp3(bytes: Uint8Array): Result<AudioInfo> {
  const result = decodeMp3PlaybackInfo(bytes);
  if (!result.ok) return result;
  return { ok: true, value: result.value.info, warnings: result.warnings };
}
export function decodeMp3PlaybackInfo(bytes: Uint8Array): Result<Mp3PlaybackInfo> {
  let start=0;
  if (ascii(bytes,0,"ID3")) {
    if(bytes.length<10) return audioError(0,"truncated ID3v2 header");
    const version=bytes[3]??0, revision=bytes[4]??0, flags=bytes[5]??0, sizeBytes=bytes.subarray(6,10);
    const allowedFlags = version === 2 ? 0xc0 : version === 3 ? 0xe0 : version === 4 ? 0xf0 : 0;
    if(version<2||version>4||revision===0xff||(flags&~allowedFlags)!==0||sizeBytes.some((b)=>b&0x80)) return audioError(3,"invalid ID3v2 header");
    const size=((sizeBytes[0]??0)<<21)|((sizeBytes[1]??0)<<14)|((sizeBytes[2]??0)<<7)|(sizeBytes[3]??0);
    const hasFooter = version === 4 && (flags & 0x10) !== 0;
    const footerOffset = 10 + size;
    if (hasFooter && footerOffset + 10 > bytes.length) return audioError(footerOffset, "truncated ID3v2.4 footer");
    start = footerOffset + (hasFooter ? 10 : 0);
    if (start > bytes.length) return audioError(6, "truncated ID3v2 tag");
    if (hasFooter && (
      !ascii(bytes, footerOffset, "3DI")
      || bytes[footerOffset + 3] !== version
      || bytes[footerOffset + 4] !== (bytes[4] ?? 0)
      || bytes[footerOffset + 5] !== flags
      || bytes[footerOffset + 6] !== sizeBytes[0]
      || bytes[footerOffset + 7] !== sizeBytes[1]
      || bytes[footerOffset + 8] !== sizeBytes[2]
      || bytes[footerOffset + 9] !== sizeBytes[3]
    )) return audioError(footerOffset, "invalid ID3v2.4 footer");
  }
  let end=bytes.length, offset=start, first:Frame|null=null, count=0, xingFrame=false, vbriFrame=false, xingCount:number|null=null, trimDelay=0,trimPadding=0;
  const scratch: Frame = {version:1,rate:0,channels:0,bytes:0,samples:0,side:0,crc:0};
  let hasEncoderTrim = false;
  while(offset+4<=end){
    if(!frame(bytes,offset,scratch)){if(offset+128===end&&ascii(bytes,offset,"TAG")){end=offset;break;}if(offset===start)return audioError(offset,"expected an MPEG Layer III frame");return audioError(offset,"invalid MPEG Layer III frame sequence");}
    if(first&&(scratch.version!==first.version||scratch.rate!==first.rate||scratch.channels!==first.channels)) return audioError(offset,"MPEG version, sample rate and channels must stay constant");
    if(!first){
      first={...scratch};
      const xing=offset+4+scratch.side;
      if(ascii(bytes,xing,"Xing")||ascii(bytes,xing,"Info")){
        xingFrame=true;
        if(xing+8>offset+scratch.bytes)return audioError(xing,"truncated Xing/Info header");
        const flags=((bytes[xing+4]??0)*0x1000000)+((bytes[xing+5]??0)<<16)+((bytes[xing+6]??0)<<8)+(bytes[xing+7]??0);
        let p=xing+8;
        if(flags&1){if(p+4>offset+scratch.bytes)return audioError(p,"truncated Xing frame count");xingCount=((bytes[p]??0)*0x1000000)+((bytes[p+1]??0)<<16)+((bytes[p+2]??0)<<8)+(bytes[p+3]??0);p+=4;}
        if(flags&2)p+=4;if(flags&4)p+=100;if(flags&8)p+=4;
        if(p>offset+scratch.bytes)return audioError(p,"truncated Xing optional fields");
        if (ascii(bytes,p,"LAME") || ascii(bytes,p,"Lavf") || ascii(bytes,p,"Lavc")) {
          if (p+36>offset+scratch.bytes)return audioError(p,"truncated Xing encoder information record");
          hasEncoderTrim = true;
          trimDelay=((bytes[p+21]??0)<<4)|((bytes[p+22]??0)>>4);
          trimPadding=(((bytes[p+22]??0)&15)<<8)|(bytes[p+23]??0);
        }
      } else {
        const vbri = offset + 36;
        if (vbri + 26 <= offset + scratch.bytes && ascii(bytes, vbri, "VBRI") && bytes[vbri + 4] === 0 && bytes[vbri + 5] === 1 && (u32be(bytes, vbri + 10) !== 0 || u32be(bytes, vbri + 14) !== 0)) {
          const entries = u16be(bytes, vbri + 18);
          const entrySize = u16be(bytes, vbri + 22);
          const tableBytes = entries * entrySize;
          const validTable = entrySize <= 4 && (entries === 0 || entrySize > 0) && vbri + 26 + tableBytes <= offset + scratch.bytes;
          if (!validTable) return audioError(vbri, "invalid VBRI table");
          vbriFrame = true;
        }
      }
    }
    count+=1;offset+=scratch.bytes;
  }
  if(!first||offset!==end)return audioError(offset,"truncated MPEG Layer III frame");
  const audioFrames=count-((xingFrame||vbriFrame)?1:0);
  if(xingCount!==null&&xingCount!==audioFrames)return audioError(start,"Xing frame count does not match the complete audio-frame sequence");
  const samples=BigInt(audioFrames)*BigInt(first.samples)-BigInt(trimDelay+trimPadding);
  if(samples<=0n)return audioError(start,"MP3 has no playable sample frames");
  const ticks=(120n*samples+BigInt(first.rate))/(2n*BigInt(first.rate));
  if(ticks>BigInt(Number.MAX_SAFE_INTEGER))return audioError(start,"MP3 tick length exceeds the exact integer range");
  return {
    ok: true,
    value: {
      info: { format: AUDIO_MP3_ID, lengthTicks: Number(ticks > 1n ? ticks : 1n), sampleRateHz: first.rate, channels: first.channels, bank: null },
      encodedFrames: audioFrames * first.samples,
      leadingDelayFrames: trimDelay,
      trailingPaddingFrames: trimPadding,
      mp3Audio: xingFrame || vbriFrame ? { startByte: start + first.bytes, endByte: end, frameCount: audioFrames, hasEncoderTrim } : null,
    },
    warnings: [],
  };
}
export const MP3_DECODER:AssetDecoder<AudioInfo>={id:AUDIO_MP3_ID,section:AUDIO_COMPRESSED_SECTION,extensions:["mp3"],detect:detectMp3,decode:(bytes)=>decodeMp3(bytes)};
