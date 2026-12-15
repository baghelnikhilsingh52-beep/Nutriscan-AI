import type { BuyListItem, FoodEncyclopediaItem, IndianCityOption } from '../types/nutriscan';
import { isSafeHttpsUrl, sanitizePlainText } from './securityGuards.ts';

export type LocalShopCategory =
  | 'Vegetables & Fruits'
  | 'Dairy & Paneer'
  | 'Organic Grocery'
  | 'Home-Cooked Meals';

export interface LocalShopItem {
  id: string;
  name: string;
  category: LocalShopCategory;
  locality: string;
  distance: string;
  rating: string;
  phone: string | null;
  telHref: string | null;
  mapsUrl: string;
  isLiveGrounded: boolean;
}

export interface OnlineGroceryPlatformLink {
  id: string;
  name: string;
  etaLabel: string;
  storeType: 'grocery' | 'cooked_meals';
  url: string;
  queryUsed: string;
}

const VALID_SHOP_CATEGORIES: LocalShopCategory[] = [
  'Vegetables & Fruits',
  'Dairy & Paneer',
  'Organic Grocery',
  'Home-Cooked Meals',
];

export function mapShopCategory(raw: unknown): LocalShopCategory {
  if (typeof raw !== 'string') return 'Organic Grocery';
  const cleaned = raw.trim().toLowerCase();
  const exact = VALID_SHOP_CATEGORIES.find((c) => c.toLowerCase() === cleaned);
  if (exact) return exact;

  if (
    cleaned.includes('veg') ||
    cleaned.includes('sabzi') ||
    cleaned.includes('mandi') ||
    cleaned.includes('fruit')
  ) {
    return 'Vegetables & Fruits';
  }
  if (
    cleaned.includes('dairy') ||
    cleaned.includes('milk') ||
    cleaned.includes('paneer') ||
    cleaned.includes('amul') ||
    cleaned.includes('sanchi')
  ) {
    return 'Dairy & Paneer';
  }
  if (
    cleaned.includes('tiffin') ||
    cleaned.includes('home') ||
    cleaned.includes('kitchen') ||
    cleaned.includes('meal') ||
    cleaned.includes('mess')
  ) {
    return 'Home-Cooked Meals';
  }
  return 'Organic Grocery';
}

export function sanitizePhoneToTelHref(
  rawPhone: unknown,
): { display: string; href: string } | null {
  if (typeof rawPhone !== 'string') return null;
  const trimmed = rawPhone.trim();
  if (!trimmed || trimmed.length > 24) return null;

  // Reject anything containing letters or URI schemes
  if (/[a-zA-Z:]/.test(trimmed)) return null;

  const hasLeadingPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 13) return null;

  // Reject obvious fake/placeholder numbers (e.g., 0000000000, 1234567890)
  if (/^(\d)\1{7,}$/.test(digits) || digits === '1234567890' || digits === '9876543210') {
    return null;
  }

  const normalized = hasLeadingPlus
    ? `+${digits}`
    : digits.length === 10
      ? `+91${digits}`
      : digits;

  return {
    display: trimmed,
    href: `tel:${normalized}`,
  };
}

export function buildSafeGoogleMapsSearchUrl(shopName: string, city: string, state: string): string {
  const query = sanitizePlainText(`${shopName} ${city} ${state}`, 140);
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

export function normalizeLocalShopResults(
  raw: unknown,
  city: string,
  state: string,
  isLiveGrounded: boolean,
): LocalShopItem[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { shops?: unknown[] }).shops)
      ? (raw as { shops: unknown[] }).shops
      : [];

  const normalized: LocalShopItem[] = [];
  const seenNames = new Set<string>();

  for (let i = 0; i < list.length && normalized.length < 6; i += 1) {
    const entry = list[i];
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;

    const name = sanitizePlainText(obj.name ?? obj.shopName, 80);
    if (!name || name.length < 3) continue;
    const dedupKey = name.toLowerCase();
    if (seenNames.has(dedupKey)) continue;
    seenNames.add(dedupKey);

    const category = mapShopCategory(obj.category);
    const locality = sanitizePlainText(obj.locality ?? obj.area ?? obj.address, 60) || city;
    const rawDistance = sanitizePlainText(obj.distance, 24);
    const distance = rawDistance || `${(0.7 + i * 0.5).toFixed(1)} km away`;

    const ratingNum = Number(obj.rating);
    const rating =
      Number.isFinite(ratingNum) && ratingNum >= 3.0 && ratingNum <= 5.0
        ? ratingNum.toFixed(1)
        : '4.6';

    const phoneObj = sanitizePhoneToTelHref(obj.phone ?? obj.phoneNumber);
    const rawMapsUrl = typeof obj.mapsUrl === 'string' ? obj.mapsUrl.trim() : '';
    const mapsUrl =
      isSafeHttpsUrl(rawMapsUrl) && /google\.com\/maps|maps\.app\.goo\.gl/i.test(rawMapsUrl)
        ? rawMapsUrl
        : buildSafeGoogleMapsSearchUrl(name, city, state);

    normalized.push({
      id: `shop_${city.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${i}_${dedupKey
        .replace(/[^a-z0-9]+/g, '_')
        .slice(0, 24)}`,
      name,
      category,
      locality,
      distance,
      rating,
      phone: phoneObj ? phoneObj.display : null,
      telHref: phoneObj ? phoneObj.href : null,
      mapsUrl,
      isLiveGrounded,
    });
  }

  return normalized;
}

export function getFallbackLocalShopsForCity(city: IndianCityOption): LocalShopItem[] {
  const c = city.city;
  const s = city.state;

  if (c.toLowerCase() === 'gwalior') {
    return [
      {
        id: 'fallback_gwalior_mandi',
        name: 'Phoolbagh Fresh Sabzi Mandi',
        category: 'Vegetables & Fruits',
        locality: 'Phoolbagh, Lashkar',
        distance: '1.2 km away',
        rating: '4.6',
        phone: null,
        telHref: null,
        mapsUrl: buildSafeGoogleMapsSearchUrl('Phoolbagh Sabzi Mandi', c, s),
        isLiveGrounded: false,
      },
      {
        id: 'fallback_gwalior_dairy',
        name: 'Sanchi & Amul Dairy Booth',
        category: 'Dairy & Paneer',
        locality: 'City Centre, Gwalior',
        distance: '0.6 km away',
        rating: '4.8',
        phone: null,
        telHref: null,
        mapsUrl: buildSafeGoogleMapsSearchUrl('Sanchi Amul Dairy Booth City Centre', c, s),
        isLiveGrounded: false,
      },
      {
        id: 'fallback_gwalior_organic',
        name: 'Chambal Organic & Dry Fruits Mart',
        category: 'Organic Grocery',
        locality: 'Maharaj Bada, Gwalior',
        distance: '1.4 km away',
        rating: '4.5',
        phone: null,
        telHref: null,
        mapsUrl: buildSafeGoogleMapsSearchUrl('Organic Grocery Dry Fruits Store', c, s),
        isLiveGrounded: false,
      },
      {
        id: 'fallback_gwalior_tiffin',
        name: 'Annapurna Home Tiffin Kitchen',
        category: 'Home-Cooked Meals',
        locality: 'Thatipur, Gwalior',
        distance: '1.8 km away',
        rating: '4.7',
        phone: null,
        telHref: null,
        mapsUrl: buildSafeGoogleMapsSearchUrl('Healthy Home Tiffin Service', c, s),
        isLiveGrounded: false,
      },
    ];
  }

  const regionalDairy =
    city.region === 'Punjab'
      ? 'Verka & Amul'
      : city.region === 'South'
        ? 'Nandini & Aavin'
        : city.region === 'Maharashtra'
          ? 'Gokul & Amul'
          : city.region === 'Rajasthan'
            ? 'Saras & Amul'
            : city.region === 'Gujarat'
              ? 'Amul Parlour'
              : city.region === 'UP' || city.region === 'Bihar'
                ? 'Mother Dairy & Sudha'
                : city.region === 'Bengal'
                  ? 'Mother Dairy & Amul'
                  : 'Sanchi & Amul';

  return [
    {
      id: `fallback_${c.toLowerCase()}_mandi`,
      name: `${c} Main Fresh Sabzi Mandi`,
      category: 'Vegetables & Fruits',
      locality: `Central Market, ${c}`,
      distance: '1.1 km away',
      rating: '4.6',
      phone: null,
      telHref: null,
      mapsUrl: buildSafeGoogleMapsSearchUrl('Fresh Sabzi Mandi Vegetable Market', c, s),
      isLiveGrounded: false,
    },
    {
      id: `fallback_${c.toLowerCase()}_dairy`,
      name: `${regionalDairy} Dairy Booth`,
      category: 'Dairy & Paneer',
      locality: `${c} Main Road`,
      distance: '0.7 km away',
      rating: '4.8',
      phone: null,
      telHref: null,
      mapsUrl: buildSafeGoogleMapsSearchUrl(`${regionalDairy} Dairy Booth`, c, s),
      isLiveGrounded: false,
    },
    {
      id: `fallback_${c.toLowerCase()}_organic`,
      name: `${c} Organic & Dry Fruits Store`,
      category: 'Organic Grocery',
      locality: `Civil Lines, ${c}`,
      distance: '1.5 km away',
      rating: '4.6',
      phone: null,
      telHref: null,
      mapsUrl: buildSafeGoogleMapsSearchUrl('Organic Grocery Dry Fruits Store', c, s),
      isLiveGrounded: false,
    },
    {
      id: `fallback_${c.toLowerCase()}_tiffin`,
      name: `Annapurna Home Tiffin Kitchen`,
      category: 'Home-Cooked Meals',
      locality: `${c} City`,
      distance: '1.7 km away',
      rating: '4.7',
      phone: null,
      telHref: null,
      mapsUrl: buildSafeGoogleMapsSearchUrl('Home Cooked Healthy Tiffin Kitchen', c, s),
      isLiveGrounded: false,
    },
  ];
}

export function buildWhatsAppOrderMessage(
  buyList: BuyListItem[],
  city: IndianCityOption,
  shopName?: string,
): string {
  const header = shopName
    ? `Hello ${sanitizePlainText(shopName, 80)},`
    : 'Hello,';

  if (buyList.length === 0) {
    return `${header}\nI would like to check today's fresh stock availability in ${city.label}.`;
  }

  const lines = buyList.map(
    (item, idx) =>
      `${idx + 1}. ${item.foodName} (${item.regionalName})${
        item.brandName ? ` - ${item.brandName}` : ''
      } × ${item.quantity}`,
  );

  return [
    header,
    `Please share availability & delivery for my NutriScan AI Buy List (${city.label}):`,
    ...lines,
  ].join('\n');
}

export function buildWhatsAppOrderHref(message: string): string {
  return `https://wa.me/?text=${encodeURIComponent(message)}`;
}

export function buildOnlineGroceryPlatformLinks(
  buyList: BuyListItem[],
  catalog?: FoodEncyclopediaItem[],
): OnlineGroceryPlatformLink[] {
  const rawGroceryItem = buyList.find((item) => item.category !== 'State Foods') ?? buyList[0];
  const cookedMealItem = buyList.find((item) => item.category === 'State Foods') ?? buyList[0];

  const groceryQuery = rawGroceryItem
    ? rawGroceryItem.brandName
      ? `${rawGroceryItem.brandName} ${rawGroceryItem.foodName}`
      : rawGroceryItem.foodName
    : 'fresh vegetables paneer dal';

  const mealQuery = cookedMealItem ? cookedMealItem.foodName : 'healthy Indian thali poha dal';

  // Use catalog lookup if provided only to keep signature extensible
  void catalog;

  return [
    {
      id: 'blinkit',
      name: 'Blinkit',
      etaLabel: '12 mins',
      storeType: 'grocery',
      queryUsed: groceryQuery,
      url: `https://blinkit.com/s/?q=${encodeURIComponent(groceryQuery)}`,
    },
    {
      id: 'bigbasket',
      name: 'BigBasket',
      etaLabel: 'BB Now',
      storeType: 'grocery',
      queryUsed: groceryQuery,
      url: `https://www.bigbasket.com/ps/?q=${encodeURIComponent(groceryQuery)}`,
    },
    {
      id: 'zepto',
      name: 'Zepto',
      etaLabel: '10 mins',
      storeType: 'grocery',
      queryUsed: groceryQuery,
      url: `https://www.zeptonow.com/search?query=${encodeURIComponent(groceryQuery)}`,
    },
    {
      id: 'instamart',
      name: 'Swiggy Instamart',
      etaLabel: '15 mins',
      storeType: 'grocery',
      queryUsed: groceryQuery,
      url: `https://www.swiggy.com/instamart/search?custom_back=true&query=${encodeURIComponent(
        groceryQuery,
      )}`,
    },
    {
      id: 'amazon-fresh',
      name: 'Amazon Fresh',
      etaLabel: '2-hr slot',
      storeType: 'grocery',
      queryUsed: groceryQuery,
      url: `https://www.amazon.in/s?k=${encodeURIComponent(groceryQuery)}`,
    },
    {
      id: 'jiomart',
      name: 'JioMart',
      etaLabel: 'Same day',
      storeType: 'grocery',
      queryUsed: groceryQuery,
      url: `https://www.jiomart.com/search/${encodeURIComponent(groceryQuery)}`,
    },
    {
      id: 'zomato-swiggy',
      name: 'Zomato / Swiggy',
      etaLabel: '30 mins',
      storeType: 'cooked_meals',
      queryUsed: mealQuery,
      url: `https://www.zomato.com/search?q=${encodeURIComponent(mealQuery)}`,
    },
  ];
}
