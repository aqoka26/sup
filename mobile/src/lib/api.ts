import Constants from 'expo-constants';
import { fetch as expoFetch } from 'expo/fetch';
import { getAccessToken } from './supabase';
import type { Macros } from './nutrition';

/** Backend base URL (server/). Public value, configured via EXPO_PUBLIC_API_URL. */
export const API_URL: string = (
  process.env.EXPO_PUBLIC_API_URL ??
  (Constants.expoConfig?.extra?.apiUrl as string | undefined) ??
  'http://10.0.2.2:8080'
).replace(/\/$/, '');

export interface Product {
  barcode: string;
  name: string;
  brand?: string;
  image_url?: string;
  per100g: Macros;
  serving_grams?: number;
  source: 'openfoodfacts' | 'ai_vision' | 'recipe' | 'manual';
}

export interface FoodEstimate {
  name: string;
  portion_grams: number;
  calories: number;
  protein: number;
  fats: number;
  carbs: number;
  confidence: 'high' | 'medium' | 'low';
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

async function authHeaders(): Promise<Record<string, string>> {
  const token = await getAccessToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/** Open Food Facts directly — used when the backend is unreachable. */
async function lookupOffDirect(barcode: string): Promise<Product | null> {
  const res = await fetch(`https://world.openfoodfacts.org/api/v0/product/${barcode}.json`, {
    headers: { 'User-Agent': 'SupFitnessApp/1.0 (mobile)' },
  });
  if (!res.ok) return null;
  const data = await res.json();
  if (data.status !== 1 || !data.product) return null;
  const p = data.product;
  const nm = p.nutriments ?? {};
  const num = (v: unknown) => {
    const x = typeof v === 'number' ? v : parseFloat(String(v ?? ''));
    return Number.isFinite(x) ? Math.round(x * 10) / 10 : 0;
  };
  let calories = num(nm['energy-kcal_100g']);
  if (!calories && nm.energy_100g) calories = Math.round(num(nm.energy_100g) / 4.184);
  return {
    barcode,
    name: p.product_name_ru || p.product_name || `Товар ${barcode}`,
    brand: p.brands ? String(p.brands).split(',')[0].trim() : undefined,
    image_url: p.image_front_small_url || undefined,
    per100g: { calories, protein: num(nm.proteins_100g), fats: num(nm.fat_100g), carbs: num(nm.carbohydrates_100g) },
    serving_grams: num(p.serving_quantity) || undefined,
    source: 'openfoodfacts',
  };
}

/** Backend proxy first (cached, normalized), then Open Food Facts directly. */
export async function lookupProduct(barcode: string): Promise<Product | null> {
  try {
    const res = await fetch(`${API_URL}/api/products/${barcode}`, { headers: await authHeaders() });
    if (res.status === 404) return null;
    if (res.ok) return (await res.json()) as Product;
  } catch {
    // backend offline — fall through
  }
  return lookupOffDirect(barcode);
}

export async function analyzeFoodPhoto(
  imageBase64: string,
  mimeType: string,
  context?: unknown,
  hint?: string,
): Promise<FoodEstimate> {
  const res = await fetch(`${API_URL}/api/vision/food`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
    body: JSON.stringify({ imageBase64, mimeType, context, hint }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `Ошибка сервера (${res.status})`);
  return data as FoodEstimate;
}

/**
 * Streams the coach's answer. The server replies with Server-Sent Events;
 * `onToken` receives text deltas as they arrive.
 */
export async function streamChat(
  messages: ChatMessage[],
  context: unknown,
  onToken: (delta: string) => void,
  signal?: AbortSignal,
): Promise<void> {
  const res = await expoFetch(`${API_URL}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', ...(await authHeaders()) },
    body: JSON.stringify({ messages, context }),
    signal,
  });
  if (!res.ok || !res.body) {
    let msg = `Ошибка сервера (${res.status})`;
    try {
      msg = (await res.json()).error ?? msg;
    } catch {}
    throw new Error(msg);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let sep: number;
    while ((sep = buffer.indexOf('\n\n')) !== -1) {
      const event = buffer.slice(0, sep);
      buffer = buffer.slice(sep + 2);
      for (const line of event.split('\n')) {
        if (!line.startsWith('data: ')) continue;
        const payload = line.slice(6);
        if (payload === '[DONE]') return;
        const parsed = JSON.parse(payload) as { text?: string; error?: string };
        if (parsed.error) throw new Error(parsed.error);
        if (parsed.text) onToken(parsed.text);
      }
    }
  }
}
