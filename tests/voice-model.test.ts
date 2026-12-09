/**
 * 10 Dec: Tony's voice broke when his key moved to OpenRouter ("Model canopylabs/orpheus-v1-english does not
 * exist"): Orpheus is a Groq model. The voice is now a speech model on the same provider (Gemini TTS), which
 * answers with raw PCM; that is turned into the OGG/Opus Telegram shows as a voice bubble.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { env } from "../src/lib/env";
import { deliveryFor, pcmAnswerToOgg } from "../src/lib/speech";

afterEach(() => vi.unstubAllEnvs());

describe("the voice on OpenRouter", () => {
  it("with the brain's key on OpenRouter, the voice is a speech model there, not Orpheus", () => {
    vi.stubEnv("AI_BASE_URL", "https://openrouter.ai/api/v1");
    vi.stubEnv("TTS_MODEL", "");
    vi.stubEnv("TTS_VOICE", "");
    expect(env.ttsBaseUrl).toBe("https://openrouter.ai/api/v1");
    expect(env.ttsModel).toBe("google/gemini-3.8-flash-lite-tts");
    expect(env.ttsVoice).toBe("Charon");
  });

  it("on Groq it is still Orpheus, and a model set by hand wins", () => {
    vi.stubEnv("AI_BASE_URL", "");
    vi.stubEnv("STT_BASE_URL", "");
    vi.stubEnv("TTS_MODEL", "");
    vi.stubEnv("TTS_VOICE", "");
    expect(env.ttsModel).toBe("canopylabs/orpheus-v1-english");
    expect(env.ttsVoice).toBe("daniel");
    vi.stubEnv("TTS_MODEL", "openai/gpt-4o-mini-tts-2025-12-15");
    vi.stubEnv("TTS_VOICE", "onyx");
    expect(env.ttsModel).toBe("openai/gpt-4o-mini-tts-2025-12-15");
    expect(env.ttsVoice).toBe("onyx");
  });

  it("raw 24 kHz PCM becomes an Ogg/Opus voice note", () => {
    // Half a second of a quiet tone.
    const samples = new Int16Array(12_000).map((_, n) => Math.round(2000 * Math.sin((2 * Math.PI * 220 * n) / 24_000)));
    const ogg = pcmAnswerToOgg(new Uint8Array(samples.buffer), "audio/pcm");
    expect(String.fromCharCode(...ogg.subarray(0, 4))).toBe("OggS");
    expect(new TextDecoder().decode(ogg.subarray(28, 36))).toBe("OpusHead");
  });

  it("no audio is an error, never an empty voice note", () => {
    expect(() => pcmAnswerToOgg(new Uint8Array(0), "audio/pcm")).toThrow(/no audio/);
  });

  it("the manner is Tony's, and the moment's mood is added", () => {
    expect(deliveryFor()).toMatch(/^You are Tony/);
    expect(deliveryFor("calm")).toContain("speak softly and calmly");
    expect(deliveryFor("cheerful")).toContain("warm and cheerful");
  });
});
