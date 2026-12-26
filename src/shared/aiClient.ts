import { GoogleGenAI, type Chat, type Schema } from '@google/genai';
import type { BusinessConfig } from '../types';
import { AU_TIMEZONE } from './formatters';

export const AI_MODELS = {
  fast: 'gemini-4-hydrogen',
  reasoning: 'gemini-4-neon',
  lite: 'gemini-3.1-flash-lite',
} as const;

export function getGeminiApiKey(): string | undefined {
  const key = import.meta.env.VITE_GEMINI_API_KEY;
  if (typeof key === 'string' && key.trim().length > 0) {
    return key.trim();
  }
  return undefined;
}

export function isGeminiConfigured(): boolean {
  return Boolean(getGeminiApiKey());
}

export function createGeminiClient(overrideApiKey?: string): GoogleGenAI {
  const apiKey = overrideApiKey?.trim() || getGeminiApiKey();
  if (!apiKey) {
    throw new Error(
      'Gemini AI is not configured. Set VITE_GEMINI_API_KEY in your environment secrets.'
    );
  }
  return new GoogleGenAI({ apiKey });
}

export function buildStoreSystemInstruction(
  businessConfig?: Partial<BusinessConfig>,
  extraInstruction?: string
): string {
  const storeName = businessConfig?.storeName || 'Kwik Stop';
  const address = businessConfig?.address || '92 Queens Rd, Hermit Park QLD 4812';
  const hours = businessConfig?.operatingHours || 'Mon–Sun · 5:30 AM – 10:00 PM';
  const suppliers =
    businessConfig?.defaultSuppliers && businessConfig.defaultSuppliers.length > 0
      ? businessConfig.defaultSuppliers.join(', ')
      : 'Metcash / IGA Wholesale, Coca-Cola Europacific, Bidfood Townsville';

  const base = [
    `You are an operational AI assistant for ${storeName} (${address}), an Australian retail convenience store.`,
    `Operating hours: ${hours}. Local timezone: ${businessConfig?.timezone || AU_TIMEZONE}. Currency: AUD ($).`,
    `Primary suppliers: ${suppliers}.`,
    'Keep responses concise, practical, and tailored to Australian retail operations.',
  ].join(' ');

  return extraInstruction ? `${base}\n\n${extraInstruction}` : base;
}

export interface GenerateStoreTextOptions {
  prompt: string;
  businessConfig?: Partial<BusinessConfig>;
  systemInstruction?: string;
  model?: string;
  imageBase64?: string;
  imageMimeType?: string;
  apiKey?: string;
}

export async function generateStoreText(
  options: GenerateStoreTextOptions
): Promise<string> {
  const {
    prompt,
    businessConfig,
    systemInstruction,
    model = AI_MODELS.fast,
    imageBase64,
    imageMimeType = 'image/jpeg',
    apiKey,
  } = options;

  const ai = createGeminiClient(apiKey);
  const fullSystemInstruction = buildStoreSystemInstruction(
    businessConfig,
    systemInstruction
  );

  const contents = imageBase64
    ? {
        parts: [
          {
            inlineData: {
              mimeType: imageMimeType,
              data: imageBase64,
            },
          },
          { text: prompt },
        ],
      }
    : prompt;

  const response = await ai.models.generateContent({
    model,
    contents,
    config: {
      systemInstruction: fullSystemInstruction,
    },
  });

  return (response.text ?? '').trim();
}

export interface GenerateStoreJsonOptions extends GenerateStoreTextOptions {
  responseSchema: Schema;
}

export async function generateStoreJson<T>(
  options: GenerateStoreJsonOptions
): Promise<T> {
  const {
    prompt,
    responseSchema,
    businessConfig,
    systemInstruction,
    model = AI_MODELS.fast,
    imageBase64,
    imageMimeType = 'image/jpeg',
    apiKey,
  } = options;

  const ai = createGeminiClient(apiKey);
  const fullSystemInstruction = buildStoreSystemInstruction(
    businessConfig,
    systemInstruction
  );

  const contents = imageBase64
    ? {
        parts: [
          {
            inlineData: {
              mimeType: imageMimeType,
              data: imageBase64,
            },
          },
          { text: prompt },
        ],
      }
    : prompt;

  const response = await ai.models.generateContent({
    model,
    contents,
    config: {
      systemInstruction: fullSystemInstruction,
      responseMimeType: 'application/json',
      responseSchema,
    },
  });

  const raw = (response.text ?? '{}').trim();
  return JSON.parse(raw) as T;
}

export interface CreateStoreChatOptions {
  businessConfig?: Partial<BusinessConfig>;
  systemInstruction?: string;
  model?: string;
  apiKey?: string;
}

export function createStoreChat(options: CreateStoreChatOptions = {}): Chat {
  const {
    businessConfig,
    systemInstruction,
    model = AI_MODELS.fast,
    apiKey,
  } = options;

  const ai = createGeminiClient(apiKey);
  return ai.chats.create({
    model,
    config: {
      systemInstruction: buildStoreSystemInstruction(
        businessConfig,
        systemInstruction
      ),
    },
  });
}
