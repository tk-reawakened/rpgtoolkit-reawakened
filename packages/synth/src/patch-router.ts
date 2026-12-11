import { MIDIMessage, type MIDIMessageType } from "spessasynth_core";
import { resolvePatch, type PatchDecision, type PatchRequest } from "./patch.ts";

interface ChannelState {
  bank: number;
  program: number;
  silent: boolean;
}

/**
 * Rewrites a MIDI file's patch selection into exact bank and program messages, in time order, and records what each
 * request resolved to. Notes on a channel whose request resolved to silence are dropped; everything else passes
 * through unchanged. With no preset table (a bank that did not parse) every message passes through.
 */
export class PatchRouter {
  readonly decisions = new Map<string, PatchDecision>();
  private readonly presets: ReadonlySet<string> | null;
  private readonly channels: ChannelState[] = Array.from({ length: 16 }, () => ({ bank: 0, program: -1, silent: false }));

  constructor(presets: ReadonlySet<string>) {
    this.presets = presets.size === 0 ? null : presets;
  }

  route(event: MIDIMessage): MIDIMessage[] {
    if (this.presets === null) return [event];
    const type = event.statusByte & 0xf0;
    const channel = event.statusByte & 0x0f;
    const state = this.channels[channel]!;
    if (type === 0xb0 && event.data[0] === 0) {
      state.bank = event.data[1] ?? 0; // the explicit bank select is sent with each resolved program change
      return [];
    }
    if (type === 0xc0) {
      state.program = event.data[0] ?? 0;
      return this.select(event.ticks, channel);
    }
    if (type === 0x90 && (event.data[1] ?? 0) > 0) {
      const selected = state.program < 0 ? (state.program = 0, this.select(event.ticks, channel)) : [];
      return state.silent ? [] : [...selected, event];
    }
    return [event];
  }

  private select(ticks: number, channel: number): MIDIMessage[] {
    const state = this.channels[channel]!;
    const request: PatchRequest = channel === 9
      ? { percussion: true, bank: 128, program: state.program }
      : { percussion: false, bank: state.bank, program: state.program };
    const resolution = resolvePatch(request, this.presets!);
    this.decisions.set(`${request.percussion ? "p" : "m"}:${request.bank}:${request.program}`, { request, resolution });
    state.silent = resolution.kind === "silent";
    if (resolution.kind === "silent") return [];
    const out: MIDIMessage[] = [];
    if (!request.percussion) out.push(new MIDIMessage(ticks, (0xb0 | channel) as MIDIMessageType, Uint8Array.of(0, resolution.bank)));
    out.push(new MIDIMessage(ticks, (0xc0 | channel) as MIDIMessageType, Uint8Array.of(resolution.program)));
    return out;
  }
}
