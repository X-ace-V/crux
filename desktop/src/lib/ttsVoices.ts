// src/lib/ttsVoices.ts
// Deepgram Aura-2 English voice catalog for the Live Assist voice picker.
// Ids are the exact TTS model names the backend passes to Deepgram's speak
// endpoint. Source: developers.deepgram.com/docs/tts-models (Aura-2 English).

export interface TtsVoice {
  id: string;
  name: string;
  /** One-line flavor shown under the name in the picker. */
  tagline: string;
}

export const DEFAULT_TTS_VOICE = 'aura-2-thalia-en';

// Default voice first, the rest alphabetical.
export const TTS_VOICES: readonly TtsVoice[] = [
  { id: 'aura-2-thalia-en', name: 'Thalia', tagline: 'Clear, confident, energetic' },
  { id: 'aura-2-amalthea-en', name: 'Amalthea', tagline: 'Engaging, cheerful (Filipino)' },
  { id: 'aura-2-andromeda-en', name: 'Andromeda', tagline: 'Casual, expressive' },
  { id: 'aura-2-apollo-en', name: 'Apollo', tagline: 'Confident, casual' },
  { id: 'aura-2-arcas-en', name: 'Arcas', tagline: 'Natural, smooth, clear' },
  { id: 'aura-2-aries-en', name: 'Aries', tagline: 'Warm, energetic, caring' },
  { id: 'aura-2-asteria-en', name: 'Asteria', tagline: 'Clear, knowledgeable' },
  { id: 'aura-2-athena-en', name: 'Athena', tagline: 'Calm, smooth, professional' },
  { id: 'aura-2-atlas-en', name: 'Atlas', tagline: 'Enthusiastic, friendly' },
  { id: 'aura-2-aurora-en', name: 'Aurora', tagline: 'Cheerful, expressive' },
  { id: 'aura-2-callista-en', name: 'Callista', tagline: 'Clear, professional' },
  { id: 'aura-2-cora-en', name: 'Cora', tagline: 'Smooth, melodic, caring' },
  { id: 'aura-2-cordelia-en', name: 'Cordelia', tagline: 'Approachable, warm, polite' },
  { id: 'aura-2-delia-en', name: 'Delia', tagline: 'Casual, friendly, breathy' },
  { id: 'aura-2-draco-en', name: 'Draco', tagline: 'Warm baritone (British)' },
  { id: 'aura-2-electra-en', name: 'Electra', tagline: 'Professional, engaging' },
  { id: 'aura-2-harmonia-en', name: 'Harmonia', tagline: 'Empathetic, calm' },
  { id: 'aura-2-helena-en', name: 'Helena', tagline: 'Caring, friendly, raspy' },
  { id: 'aura-2-hera-en', name: 'Hera', tagline: 'Smooth, warm, professional' },
  { id: 'aura-2-hermes-en', name: 'Hermes', tagline: 'Expressive, engaging' },
  { id: 'aura-2-hyperion-en', name: 'Hyperion', tagline: 'Caring, warm (Australian)' },
  { id: 'aura-2-iris-en', name: 'Iris', tagline: 'Cheerful, positive' },
  { id: 'aura-2-janus-en', name: 'Janus', tagline: 'Southern, smooth' },
  { id: 'aura-2-juno-en', name: 'Juno', tagline: 'Natural, melodic, breathy' },
  { id: 'aura-2-jupiter-en', name: 'Jupiter', tagline: 'Knowledgeable baritone' },
  { id: 'aura-2-luna-en', name: 'Luna', tagline: 'Friendly, natural' },
  { id: 'aura-2-mars-en', name: 'Mars', tagline: 'Smooth, patient baritone' },
  { id: 'aura-2-minerva-en', name: 'Minerva', tagline: 'Positive, friendly' },
  { id: 'aura-2-neptune-en', name: 'Neptune', tagline: 'Professional, patient' },
  { id: 'aura-2-odysseus-en', name: 'Odysseus', tagline: 'Calm, professional' },
  { id: 'aura-2-ophelia-en', name: 'Ophelia', tagline: 'Expressive, enthusiastic' },
  { id: 'aura-2-orion-en', name: 'Orion', tagline: 'Approachable, calm' },
  { id: 'aura-2-orpheus-en', name: 'Orpheus', tagline: 'Professional, trustworthy' },
  { id: 'aura-2-pandora-en', name: 'Pandora', tagline: 'Smooth, calm (British)' },
  { id: 'aura-2-phoebe-en', name: 'Phoebe', tagline: 'Energetic, warm, casual' },
  { id: 'aura-2-pluto-en', name: 'Pluto', tagline: 'Smooth, empathetic baritone' },
  { id: 'aura-2-saturn-en', name: 'Saturn', tagline: 'Confident baritone' },
  { id: 'aura-2-selene-en', name: 'Selene', tagline: 'Expressive, energetic' },
  { id: 'aura-2-theia-en', name: 'Theia', tagline: 'Expressive, polite (Australian)' },
  { id: 'aura-2-vesta-en', name: 'Vesta', tagline: 'Natural, patient, empathetic' },
  { id: 'aura-2-zeus-en', name: 'Zeus', tagline: 'Deep, trustworthy' },
] as const;

export const isKnownTtsVoice = (id: string): boolean =>
  TTS_VOICES.some((v) => v.id === id);
