import type { Contact, EventDetails, QweekleMeta, User } from '../types/crm';
import { storageService } from './storageService';

export type QweekleEstablishmentKey = 'share_and_fun' | 'space_fun_games';

export interface QweekleSyncSummary {
  success: boolean;
  timestamp: string;
  created: number;
  updated: number;
  movedToPast: number;
  unpaidPastAlerts: number;
  totalDevisOrders: number;
  errors: string[];
  byEstablishment: Record<QweekleEstablishmentKey, { orders: number; error?: string }>;
}

interface QweekleUser {
  id: string;
  firstname?: string | null;
  lastname?: string | null;
  email?: string | null;
}

const IGNORED_STATUSES = new Set(['cancelled', 'canceled', 'deleted', 'rejected']);
const SYNC_BLOCK_START = '--- [QWEEKLE SYNC] ---';
const SYNC_BLOCK_END = '--- [/QWEEKLE SYNC] ---';

const EST_LABELS: Record<QweekleEstablishmentKey, string> = {
  share_and_fun: 'Share & Fun',
  space_fun_games: 'Space Fun Games',
};

const EST_BACKOFFICE_DOMAINS: Record<QweekleEstablishmentKey, string> = {
  share_and_fun: 'https://shareandfun.qweekle.app',
  space_fun_games: 'https://spacefungame.qweekle.app',
};

export function getQweekleClientUrl(meta?: QweekleMeta | null): string | null {
  if (!meta?.establishment || !meta?.clientId) return null;
  const base = EST_BACKOFFICE_DOMAINS[meta.establishment];
  if (!base) return null;
  return `${base}/clients/${meta.clientId}/edit`;
}

function getTodayBrussels(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Brussels',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function extractBrusselsDate(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Brussels',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

function extractBrusselsTime(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('fr-BE', {
    timeZone: 'Europe/Brussels',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
}

function addDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function computeReminderDeadline(eventDate: string, today: string): string {
  const plus7 = addDays(today, 7);
  if (!eventDate) return plus7;
  const eventMinus2 = addDays(eventDate, -2);
  const chosen = eventMinus2 < plus7 ? eventMinus2 : plus7;
  return chosen < today ? today : chosen;
}

function formatDateFR(dateStr: string): string {
  if (!dateStr || !dateStr.includes('-')) return dateStr || 'Date à déterminer';
  const [y, m, d] = dateStr.split('-');
  return `${d}/${m}/${y}`;
}

function formatCentsEUR(cents?: number | null): string {
  if (cents === null || cents === undefined || Number.isNaN(Number(cents))) return '0,00 €';
  return (Number(cents) / 100).toLocaleString('fr-BE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }) + ' €';
}

function normalizeStr(s?: string | null): string {
  return (s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function normalizePhone(phone?: string | null): string {
  const digits = (phone || '').replace(/\D/g, '');
  if (digits.length < 8) return '';
  // Keep last 9 digits so +32 477 67 55 91, 0032477675591 and 0477 67 55 91 all match
  return digits.slice(-9);
}

function isBookingIgnored(b: any): boolean {
  if (!b) return true;
  if (b.deleted_at !== null && b.deleted_at !== undefined) return true;
  if (b.activated === false || b.activated === 0 || b.activated === '0') return true;
  const status = (b.global_status || '').toLowerCase();
  if (IGNORED_STATUSES.has(status)) return true;
  return false;
}

function isOrderIgnored(order: any): boolean {
  if (!order) return true;
  if (order.deleted_at !== null && order.deleted_at !== undefined) return true;
  const status = (order.status || '').toLowerCase();
  if (IGNORED_STATUSES.has(status)) return true;
  return false;
}

function isDevisLabel(label?: string | null): boolean {
  if (!label) return false;
  return /\bdevis\b/i.test(label) || label.toLowerCase().includes('devis');
}

function isSfgArrivalLabel(label?: string | null): boolean {
  if (!label) return false;
  const n = normalizeStr(label);
  return n.includes('arriv') || n.includes('accueil') || n.includes('enregistrement');
}

function isSfgArrivalBooking(b: any): boolean {
  if (!b) return false;
  return isSfgArrivalLabel(b.location_label) || isSfgArrivalLabel(b.product_label);
}

function isTableReservationLabel(label?: string | null): boolean {
  if (!label) return false;
  const n = normalizeStr(label);
  return (
    n.includes('reserver une table') ||
    n.includes('reservation de table') ||
    n.includes('table reservee')
  );
}

function hasSfgSimpleDevisProduct(order: any): boolean {
  const items: any[] = Array.isArray(order?.items) ? order.items : [];
  return items.some(i => (i?.type || '').toUpperCase() === 'S' && isDevisLabel(i?.label));
}

function cleanItemLabel(label: string): string {
  const norm = normalizeStr(label);
  if (norm.includes('karaok')) {
    const minMatch = label.match(/(\d+)\s*min/i);
    if (minMatch) return `Karaoké ${minMatch[1]} min`;
    const hourMatch = label.match(/(\d+)\s*h(?:eure)?s?/i);
    if (hourMatch) return `Karaoké ${Number(hourMatch[1]) * 60} min`;
    return 'Karaoké';
  }
  return label
    .replace(/\s*\(\s*6\s*pers\.?\s*max\.?\s*\)/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function resolveCrmUser(
  qweekleUserId: string | null | undefined,
  qUsersMap: Map<string, QweekleUser>,
  crmUsers: User[]
): { userId?: string; authorName?: string } {
  if (!qweekleUserId) return {};
  const qu = qUsersMap.get(qweekleUserId);
  if (!qu) return {};

  const fullName = [qu.firstname, qu.lastname].filter(Boolean).join(' ').trim();
  const normFull = normalizeStr(fullName);
  const normFirst = normalizeStr(qu.firstname);
  const normLast = normalizeStr(qu.lastname);
  const normEmail = normalizeStr(qu.email);

  if (!normFull && !normEmail) return {};

  // 1. Exact normalized full name match
  let match = crmUsers.find(u => normalizeStr(u.username) === normFull && normFull.length > 0);

  // 2. Exact email match
  if (!match && normEmail) {
    match = crmUsers.find(
      u => normalizeStr(u.email) === normEmail || normalizeStr(u.loginEmail) === normEmail || normalizeStr(u.username) === normEmail
    );
  }

  // 3. First + last name inclusion match (handles slight spelling/accent differences)
  if (!match && normFirst && normLast) {
    match = crmUsers.find(u => {
      const nu = normalizeStr(u.username);
      return nu.includes(normFirst) && nu.includes(normLast);
    });
  }

  // 4. First name match (e.g. Nickash -> Nickashsfg@gmail.com)
  if (!match && normFirst.length >= 4) {
    match = crmUsers.find(u => normalizeStr(u.username).startsWith(normFirst));
  }

  return {
    userId: match?.id,
    authorName: fullName || qu.email || undefined,
  };
}

function mapClientType(qType?: string | null, society?: string | null): string {
  const t = normalizeStr(qType);
  if (t.includes('entreprise') || t.includes('pro') || t.includes('societe') || t.includes('company')) {
    return 'Entreprise';
  }
  if (t.includes('assoc')) return 'Association';
  if (t.includes('scol') || t.includes('ecole') || t.includes('mairie')) return 'Scolaire & Mairie';
  if (t.includes('particulier') || t.includes('individual')) {
    return society?.trim() ? 'Entreprise' : 'Particulier';
  }
  return society?.trim() ? 'Entreprise' : 'Particulier';
}

function translateOrderStatus(status?: string | null): string {
  switch ((status || '').toLowerCase()) {
    case 'proposal':
      return 'Devis (non payé)';
    case 'partially_sold':
      return 'Acompte payé';
    case 'sold':
      return 'Facturé / Payé';
    default:
      return status || 'Inconnu';
  }
}

function buildQweekleNotesBlock(
  estKey: QweekleEstablishmentKey,
  order: any,
  eventDate: string,
  arrivalTime: string,
  departureTime: string,
  guestCount: string,
  authorName?: string
): string {
  const lines: string[] = [];
  lines.push(SYNC_BLOCK_START);
  lines.push(`📋 Qweekle #${order.number || order.id} (${EST_LABELS[estKey]})`);
  lines.push(`Statut Qweekle : ${translateOrderStatus(order.status)}`);
  const timeStr = arrivalTime ? (departureTime ? `${arrivalTime} - ${departureTime}` : arrivalTime) : '';
  const eventParts = [
    formatDateFR(eventDate),
    timeStr,
    guestCount ? `${guestCount} pers.` : '',
  ].filter(Boolean);
  lines.push(`Événement : ${eventParts.join(' · ')}`);
  if (authorName) {
    lines.push(`Géré dans Qweekle par : ${authorName}`);
  }

  const items: any[] = Array.isArray(order.items) ? order.items : [];
  const visibleItems = items.filter(i => {
    if (!i || !i.label) return false;
    // Skip zero-price technical "Devis" placeholder line (activity on S&F or simple product on SFG)
    if (isDevisLabel(i.label) && (!i.amount || Number(i.amount) === 0)) return false;
    return true;
  });

  if (visibleItems.length > 0) {
    lines.push('');
    lines.push('Détail du devis / commande :');
    for (const item of visibleItems) {
      const qty = item.qty ?? 1;
      const amt = formatCentsEUR(item.amount);
      lines.push(`• ${qty}× ${cleanItemLabel(item.label)} — ${amt}`);
    }
  }

  if (order.totals) {
    const t = order.totals;
    lines.push('');
    lines.push(
      `Totaux : ${formatCentsEUR(t.order)} TTC (${formatCentsEUR(t.order_ht)} HT) | Payé : ${formatCentsEUR(t.sold)} | Reste : ${formatCentsEUR(t.unsold)}`
    );
  }

  const commentTexts: string[] = [];
  if (order.note) commentTexts.push(`Note commande : ${order.note}`);
  if (order.front_note) commentTexts.push(`Note client : ${order.front_note}`);
  if (Array.isArray(order.comments)) {
    for (const c of order.comments) {
      const txt = (c?.original_text || c?.text || '').trim();
      if (txt) {
        const who = c?.commentator?.firstname || c?.commentator?.name || '';
        commentTexts.push(who ? `${who} : ${txt}` : txt);
      }
    }
  }

  if (commentTexts.length > 0) {
    lines.push('');
    lines.push('Commentaires internes Qweekle :');
    for (const ct of commentTexts) {
      lines.push(`• ${ct}`);
    }
  }

  lines.push(SYNC_BLOCK_END);
  return lines.join('\n');
}

function mergeQweekleNotes(existingNotes: string | undefined, newBlock: string): string {
  const current = (existingNotes || '').trim();
  if (!current) return newBlock;

  const startIdx = current.indexOf(SYNC_BLOCK_START);
  const endIdx = current.indexOf(SYNC_BLOCK_END);
  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    const before = current.slice(0, startIdx).trim();
    const after = current.slice(endIdx + SYNC_BLOCK_END.length).trim();
    return [before, newBlock, after].filter(Boolean).join('\n\n');
  }

  return `${current}\n\n${newBlock}`;
}

function extractEventDetails(
  estKey: QweekleEstablishmentKey,
  order: any,
  bookings: any[],
  eventDate: string,
  arrivalTime: string,
  departureTime: string,
  guestCount: string,
  existing?: EventDetails,
  manualOverrides?: Set<string>
): EventDetails {
  const items: any[] = Array.isArray(order.items) ? order.items : [];

  const cateringRegex = /formule|buffet|repas|traiteur|catering|menu|pizza|sandwich|brunch|diner|dejeuner|souper|aperitif|zakouski|planche|snack|gateau|food|nachos|tapas|fromage|charcuterie|frites|burger|croque|salade|wrap|pasta|nuggets|wings|calamar|oignon|chips|dessert|cookie|brownie|glace|assiette|brochette|hot.?dog|quiche|panini|tacos|guacamole|houmous|saucisson|olive|patisserie|mignardise|viennoiserie|croissant|tartine|soupe|amuse.?bouche|verrine|grignotage/i;
  const drinksRegex = /boisson|drink|bar|biere|vin|soft|champagne|bulles|cocktail|mocktail|cafe|the|jus|eau|prosecco|cava|aperol|spritz|limonade|bouteille|carafe|fut|canette/i;
  const equipmentRegex = /game\s*master|\bdj\b|cabine\s*photo|photobooth|photo\s*booth|micro|sono|projecteur|ecran|flipchart|materiel|animateur/i;

  const activityLines: string[] = [];
  const cateringLines: string[] = [];
  const drinkLines: string[] = [];
  const equipmentLines: string[] = [];

  for (const item of items) {
    if (!item || !item.label) continue;
    const type = (item.type || '').toUpperCase();
    if (type.includes('DEPOSIT')) continue;
    // Skip technical "Devis" marker (activity A on S&F, simple product S on SFG)
    if (isDevisLabel(item.label) && (type === 'A' || type === 'S')) continue;
    // Skip table reservation activities ("Réserver une table", "Réservation de table", etc.)
    if (isTableReservationLabel(item.label)) continue;
    // On Space Fun Games, exclude the "Arrivée / Accueil / Enregistrement" activity from the table
    if (estKey === 'space_fun_games' && type === 'A' && isSfgArrivalLabel(item.label)) continue;

    const qty = item.qty !== undefined && item.qty !== null && Number(item.qty) > 0 ? Number(item.qty) : 1;
    const cleanedLabel = cleanItemLabel(item.label);
    const entry = `${qty}× ${cleanedLabel}`;
    const normLabel = normalizeStr(cleanedLabel);

    if (equipmentRegex.test(normLabel)) {
      equipmentLines.push(entry);
    } else if (type === 'A') {
      activityLines.push(entry);
    } else if (type === 'S') {
      if (drinksRegex.test(normLabel)) {
        drinkLines.push(entry);
      } else if (cateringRegex.test(normLabel)) {
        cateringLines.push(entry);
      } else {
        activityLines.push(entry);
      }
    }
  }

  // Fallback to booking product_labels if order.items didn't list activities
  if (activityLines.length === 0 && items.length === 0 && bookings.length > 0) {
    const uniqueLabels = Array.from(
      new Set(
        bookings
          .filter(b => !(estKey === 'space_fun_games' && isSfgArrivalBooking(b)))
          .map(b => b.product_label)
          .filter((l: string) => l && !isDevisLabel(l) && !isTableReservationLabel(l))
          .map((l: string) => cleanItemLabel(l))
      )
    );
    activityLines.push(...uniqueLabels);
  }

  const orderStatus = (order.status || '').toLowerCase();
  let paymentStatus = translateOrderStatus(orderStatus);
  if (orderStatus === 'partially_sold' && order.totals) {
    paymentStatus = `Acompte payé (${formatCentsEUR(order.totals.sold)} / ${formatCentsEUR(order.totals.order)})`;
  }

  const quoteAmount =
    order.totals?.order !== undefined && order.totals?.order !== null
      ? (Number(order.totals.order) / 100).toFixed(2)
      : existing?.quoteAmount || '';

  const keep = (field: keyof EventDetails, autoVal: any) =>
    manualOverrides?.has(`eventDetails.${String(field)}`) ? existing?.[field] : autoVal;

  return {
    ...(existing || {}),
    establishment: keep('establishment', estKey),
    dateType: keep('dateType', eventDate ? 'exact' : 'tbd'),
    dateValue: keep('dateValue', eventDate || existing?.dateValue || ''),
    guestCount: keep('guestCount', guestCount || existing?.guestCount || ''),
    arrivalTime: keep('arrivalTime', arrivalTime || existing?.arrivalTime || ''),
    departureTime: keep('departureTime', departureTime || existing?.departureTime || ''),
    activities: keep('activities', items.length > 0 ? activityLines.join(', ') : (activityLines.join(', ') || existing?.activities || '')),
    catering: keep('catering', items.length > 0 ? cateringLines.join(', ') : (cateringLines.join(', ') || existing?.catering || '')),
    drinks: keep('drinks', items.length > 0 ? drinkLines.join(', ') : (drinkLines.join(', ') || existing?.drinks || '')),
    equipment: keep('equipment', equipmentLines.length > 0 ? equipmentLines.join(', ') : (existing?.equipment || '')),
    paymentStatus: keep('paymentStatus', paymentStatus),
    quoteAmount: keep('quoteAmount', quoteAmount),
  };
}

function computeItemsHash(
  order: any,
  eventDate: string,
  arrivalTime: string,
  departureTime: string,
  guestCount: string
): string {
  const payload = {
    v: 8,
    status: order.status || '',
    eventDate,
    arrivalTime,
    departureTime,
    guestCount,
    totals: order.totals || null,
    note: order.note || '',
    front_note: order.front_note || '',
    items: (order.items || []).map((i: any) => ({
      type: i.type,
      label: i.label,
      qty: i.qty,
      amount: i.amount,
    })),
    comments: (order.comments || []).map((c: any) => c.original_text || c.text || ''),
  };
  return JSON.stringify(payload);
}

class QweekleService {
  private isSyncing = false;
  private lastSummary: QweekleSyncSummary | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;

  public getIsSyncing(): boolean {
    return this.isSyncing;
  }

  public getLastSummary(): QweekleSyncSummary | null {
    return this.lastSummary;
  }

  private async qFetch(estKey: QweekleEstablishmentKey, path: string): Promise<{ ok: boolean; status: number; json: any }> {
    const proxyBase = ((import.meta as any).env?.VITE_QWEEKLE_PROXY_URL || '').replace(/\/$/, '');
    const res = await fetch(`${proxyBase}/api/qweekle/${estKey}${path}`);
    let json: any = null;
    try {
      json = await res.json();
    } catch {
      json = null;
    }
    return { ok: res.ok, status: res.status, json };
  }

  private async fetchUsersMap(estKey: QweekleEstablishmentKey): Promise<Map<string, QweekleUser>> {
    const map = new Map<string, QweekleUser>();
    const res = await this.qFetch(estKey, '/users?limit=100');
    if (res.ok && Array.isArray(res.json?.data)) {
      for (const u of res.json.data) {
        if (u?.id) map.set(u.id, u);
      }
    }
    return map;
  }

  private async fetchAllBookings(estKey: QweekleEstablishmentKey, fromDate: string, toDate: string): Promise<any[]> {
    const limit = 500;
    let offset = 0;
    const all: any[] = [];

    while (true) {
      const path = `/bookings?filter[starts_between]=${fromDate}T00:00:00,${toDate}T23:59:59&include=client&limit=${limit}&offset=${offset}`;
      const res = await this.qFetch(estKey, path);
      if (!res.ok) {
        throw new Error(`Erreur /bookings (${res.status}) sur ${EST_LABELS[estKey]}`);
      }
      const batch: any[] = Array.isArray(res.json?.data) ? res.json.data : [];
      all.push(...batch);
      if (batch.length < limit) break;
      offset += limit;
      if (offset >= 10000) break; // safety guard
    }
    return all;
  }

  private async fetchOrderDetail(estKey: QweekleEstablishmentKey, orderId: string): Promise<any | null> {
    let res = await this.qFetch(estKey, `/orders/${orderId}?include=items,client,comments`);
    if (!res.ok && (res.status === 403 || res.status === 400)) {
      // Fallback if comments.show is not yet enabled on Space Fun Games
      res = await this.qFetch(estKey, `/orders/${orderId}?include=items,client`);
    }
    if (!res.ok) return null;
    return res.json?.data || res.json || null;
  }

  private async fetchSfgOrdersPage(filterQuery: string, page: number): Promise<any[]> {
    let res = await this.qFetch('space_fun_games', `/orders?${filterQuery}&include=items,client,comments&page=${page}`);
    if (!res.ok && (res.status === 403 || res.status === 400)) {
      res = await this.qFetch('space_fun_games', `/orders?${filterQuery}&include=items,client&page=${page}`);
    }
    if (!res.ok) return [];
    return Array.isArray(res.json?.data) ? res.json.data : [];
  }

  /**
   * On Space Fun Games, "Devis" is a simple product (type "S") inside order.items,
   * NOT an agenda activity booking. We fetch orders booked in the window (plus recent quote_orders)
   * and keep ONLY those containing the simple product "Devis".
   */
  private async fetchSfgDevisOrders(fromDate: string, toDate: string): Promise<Map<string, any>> {
    const matched = new Map<string, any>();
    const perPage = 30;
    const batchSize = 5;

    const scanFilter = async (filterQuery: string, maxPages: number) => {
      let page = 1;
      while (page <= maxPages) {
        const pagesToFetch: number[] = [];
        for (let i = 0; i < batchSize && page + i <= maxPages; i++) {
          pagesToFetch.push(page + i);
        }
        const results = await Promise.all(
          pagesToFetch.map(p => this.fetchSfgOrdersPage(filterQuery, p))
        );
        let reachedEnd = false;
        for (const batch of results) {
          for (const order of batch) {
            if (order?.id && !isOrderIgnored(order) && hasSfgSimpleDevisProduct(order)) {
              matched.set(order.id, order);
            }
          }
          if (batch.length < perPage) {
            reachedEnd = true;
          }
        }
        if (reachedEnd) break;
        page += batchSize;
      }
    };

    // 1. All orders with bookings in [fromDate, toDate]
    await scanFilter(`filter[booked_between]=${fromDate}T00:00:00,${toDate}T23:59:59`, 40);
    // 2. Also scan the 3 most recent pages of quote_orders (in case a quote has no booking date yet)
    await scanFilter(`filter[type]=quote_order`, 3);

    return matched;
  }

  public startAutoSync(intervalMs = 120000): void {
    if (this.pollTimer) return;
    this.pollTimer = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        this.syncAll().catch(err => console.warn('[Qweekle AutoSync] Erreur:', err));
      }
    }, intervalMs);
  }

  public stopAutoSync(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  public async syncAll(): Promise<QweekleSyncSummary> {
    if (this.isSyncing && this.lastSummary) {
      return this.lastSummary;
    }

    this.isSyncing = true;
    window.dispatchEvent(new CustomEvent('qweekle_sync_state', { detail: { syncing: true } }));

    const today = getTodayBrussels();
    const fromDate = addDays(today, -60);
    const toDate = addDays(today, 365);

    const summary: QweekleSyncSummary = {
      success: true,
      timestamp: new Date().toLocaleTimeString('fr-BE', { hour: '2-digit', minute: '2-digit' }),
      created: 0,
      updated: 0,
      movedToPast: 0,
      unpaidPastAlerts: 0,
      totalDevisOrders: 0,
      errors: [],
      byEstablishment: {
        share_and_fun: { orders: 0 },
        space_fun_games: { orders: 0 },
      },
    };

    try {
      const existingContacts = storageService.getContacts();
      const crmUsers = storageService.getUsers();
      const contactsToSave: Contact[] = [];
      const seenOrderKeys = new Set<string>();
      const claimedContactIds = new Set<string>();

      const establishments: QweekleEstablishmentKey[] = ['share_and_fun', 'space_fun_games'];

      for (const estKey of establishments) {
        try {
          const [qUsersMap, rawBookings] = await Promise.all([
            this.fetchUsersMap(estKey),
            this.fetchAllBookings(estKey, fromDate, toDate),
          ]);

          const activeBookings = rawBookings.filter(b => !isBookingIgnored(b));

          // Group all active bookings by order_id
          const bookingsByOrder = new Map<string, any[]>();
          for (const b of activeBookings) {
            if (!b.order_id) continue;
            const arr = bookingsByOrder.get(b.order_id) || [];
            arr.push(b);
            bookingsByOrder.set(b.order_id, arr);
          }

          // Keep ONLY matching "DEVIS" orders:
          // - Share & Fun: orders containing the "DEVIS" agenda activity booking
          // - Space Fun Games: orders containing the simple product "Devis" (type "S") in order.items
          const devisOrderIds: string[] = [];
          let prefetchedOrders = new Map<string, any>();

          if (estKey === 'share_and_fun') {
            for (const [orderId, group] of bookingsByOrder.entries()) {
              const hasDevis = group.some(b => isDevisLabel(b.product_label) || isDevisLabel(b.location_label));
              if (hasDevis) {
                devisOrderIds.push(orderId);
              }
            }
          } else {
            prefetchedOrders = await this.fetchSfgDevisOrders(fromDate, toDate);
            for (const orderId of prefetchedOrders.keys()) {
              devisOrderIds.push(orderId);
            }
          }

          // Also include any previously synced CRM contact for this establishment that is still not "Client passé"
          // (in case its event date is older than 60 days and it just got invoiced/cancelled in Qweekle!)
          for (const c of existingContacts) {
            const st = c.status.trim().toLowerCase();
            if (
              c.qweekleMeta?.establishment === estKey &&
              c.qweekleMeta.orderId &&
              st !== 'client passé' &&
              st !== 'abandonné / refusé' &&
              !devisOrderIds.includes(c.qweekleMeta.orderId)
            ) {
              devisOrderIds.push(c.qweekleMeta.orderId);
            }
          }

          summary.byEstablishment[estKey].orders = devisOrderIds.length;
          summary.totalDevisOrders += devisOrderIds.length;

          for (const orderId of devisOrderIds) {
            const orderKey = `${estKey}:${orderId}`;
            seenOrderKeys.add(orderKey);

            const order = prefetchedOrders.get(orderId) || (await this.fetchOrderDetail(estKey, orderId));
            // On SFG, also treat an order as removed if the "Devis" simple product was deleted from it
            const missingSfgDevisProduct =
              estKey === 'space_fun_games' && order && !isOrderIgnored(order) && !hasSfgSimpleDevisProduct(order);

            if (!order || isOrderIgnored(order) || missingSfgDevisProduct) {
              // If this order was previously synced in the CRM, archive it out of active projects
              const existingCancelled = existingContacts.find(
                c => c.qweekleMeta?.orderId === orderId && c.qweekleMeta?.establishment === estKey
              );
              if (
                existingCancelled &&
                (storageService.getStatusCategory(existingCancelled.status) === 'project' ||
                  existingCancelled.qweekleMeta?.unpaidPastQuoteAlert)
              ) {
                const cancelledStatus = order?.status || 'cancelled';
                const updatedCancelled: Contact = {
                  ...existingCancelled,
                  status: 'Abandonné / Refusé',
                  deadline: undefined,
                  assignedTo: undefined,
                  qweekleMeta: {
                    ...existingCancelled.qweekleMeta!,
                    orderStatus: cancelledStatus,
                    lastSyncedAt: new Date().toISOString(),
                    unpaidPastQuoteAlert: false,
                    unpaidPastQuoteReason: undefined,
                  },
                  logs: [
                    {
                      id: `log-qw-cancel-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                      contactId: existingCancelled.id,
                      employeeName: 'Qweekle Sync',
                      actionType: 'status_change',
                      summary: `Devis annulé / supprimé dans Qweekle (#${existingCancelled.qweekleMeta?.orderNumber || orderId}) → passage automatique en Abandonné / Refusé.`,
                      newStatus: 'Abandonné / Refusé',
                      timestamp: new Date().toISOString(),
                    },
                    ...(existingCancelled.logs || []),
                  ],
                };
                contactsToSave.push(updatedCancelled);
                summary.updated += 1;
              }
              continue;
            }

            const orderBookings = bookingsByOrder.get(orderId) || [];

            // Compute event date, earliest arrival, latest departure, guest count
            const sortedStarts = orderBookings
              .map(b => b.agenda_activity_start_at)
              .filter(Boolean)
              .sort();
            const sortedEnds = orderBookings
              .map(b => b.agenda_activity_end_at)
              .filter(Boolean)
              .sort();

            const firstStartIso = order.first_booking_start_at || sortedStarts[0] || '';
            const lastEndIso = sortedEnds[sortedEnds.length - 1] || '';

            const devisBooking = orderBookings.find(b => isDevisLabel(b.product_label) || isDevisLabel(b.location_label));
            const sfgArrivalBooking =
              estKey === 'space_fun_games' ? orderBookings.find(b => isSfgArrivalBooking(b)) : undefined;

            const eventDate = extractBrusselsDate(sfgArrivalBooking?.agenda_activity_start_at || firstStartIso);
            const arrivalTime = extractBrusselsTime(
              estKey === 'space_fun_games' && sfgArrivalBooking?.agenda_activity_start_at
                ? sfgArrivalBooking.agenda_activity_start_at
                : sortedStarts[0] || firstStartIso
            );
            const departureTime = extractBrusselsTime(lastEndIso);

            const maxQty =
              estKey === 'space_fun_games'
                ? sfgArrivalBooking?.qty || Math.max(0, ...orderBookings.map(b => Number(b.qty) || 0))
                : devisBooking?.qty || Math.max(0, ...orderBookings.map(b => Number(b.qty) || 0));
            const guestCount = maxQty > 0 ? String(maxQty) : '';

            const orderStatus = (order.status || devisBooking?.global_status || 'proposal').toLowerCase();
            const isPast = Boolean(eventDate && eventDate < today);
            const isInvoiced = orderStatus === 'sold';
            const isProposal = orderStatus === 'proposal';

            // Resolve Qweekle user -> CRM user
            const qUserId = order.created_by || devisBooking?.order_created_by;
            const { userId: matchedUserId, authorName } = resolveCrmUser(qUserId, qUsersMap, crmUsers);

            // Build recap block & hash
            const notesBlock = buildQweekleNotesBlock(
              estKey,
              order,
              eventDate,
              arrivalTime,
              departureTime,
              guestCount,
              authorName
            );
            const itemsHash = computeItemsHash(order, eventDate, arrivalTime, departureTime, guestCount);

            // Find existing CRM contact (anti-doublon):
            // 1. Exact match by qweekleMeta.orderId + establishment
            let existing = existingContacts.find(
              c => c.qweekleMeta?.orderId === orderId && c.qweekleMeta?.establishment === estKey
            );

            // Eligible for linking: manual contacts (including 'Négociation en cours' in Projets en cours)
            // OR returning clients whose previous Qweekle order is already 'Client passé' / 'Abandonné / Refusé'
            const isLinkableCandidate = (c: Contact) => {
              if (claimedContactIds.has(c.id)) return false;
              if (!c.qweekleMeta) return true;
              const st = c.status.trim().toLowerCase();
              return st === 'client passé' || st === 'abandonné / refusé';
            };

            const client = order.client || devisBooking?.client || {};
            const clientEmail = (client.email || '').trim().toLowerCase();
            const clientPhone = normalizePhone(client.phone || client.phone2);
            const clientFirst = normalizeStr(client.firstname);
            const clientLast = normalizeStr(client.lastname);

            // 2. Match by email (prefer manual contacts without qweekleMeta first)
            if (!existing && clientEmail) {
              existing =
                existingContacts.find(
                  c => !c.qweekleMeta && !claimedContactIds.has(c.id) && (c.email || '').trim().toLowerCase() === clientEmail
                ) ||
                existingContacts.find(
                  c => isLinkableCandidate(c) && (c.email || '').trim().toLowerCase() === clientEmail
                );
            }

            // 3. Match by normalized phone number (handles +32 / 04... / spaces / dots)
            if (!existing && clientPhone) {
              existing =
                existingContacts.find(
                  c => !c.qweekleMeta && !claimedContactIds.has(c.id) && normalizePhone(c.phone) === clientPhone
                ) ||
                existingContacts.find(
                  c => isLinkableCandidate(c) && normalizePhone(c.phone) === clientPhone
                );
            }

            // 4. Match by normalized Firstname + Lastname (when both are present)
            if (!existing && clientFirst && clientLast) {
              const matchFullName = (c: Contact) => {
                const cf = normalizeStr(c.firstName);
                const cl = normalizeStr(c.lastName);
                return (
                  (cf === clientFirst && cl === clientLast) ||
                  (cf === clientLast && cl === clientFirst)
                );
              };
              existing =
                existingContacts.find(c => !c.qweekleMeta && !claimedContactIds.has(c.id) && matchFullName(c)) ||
                existingContacts.find(c => isLinkableCandidate(c) && matchFullName(c));
            }

            if (existing) {
              claimedContactIds.add(existing.id);
            }

            const unpaidPastQuoteAlert = isPast && !isInvoiced;
            const unpaidPastQuoteReason = unpaidPastQuoteAlert
              ? isProposal
                ? 'Devis passé non facturé dans Qweekle'
                : 'Acompte payé — solde non facturé dans Qweekle'
              : undefined;

            if (unpaidPastQuoteAlert) {
              summary.unpaidPastAlerts += 1;
            }

            const newMeta: QweekleMeta = {
              establishment: estKey,
              orderId,
              orderNumber: order.number || devisBooking?.order_number || orderId,
              clientId: client.id || order.client_id || undefined,
              orderStatus,
              eventDate,
              orderUpdatedAt: order.updated_at || undefined,
              itemsHash,
              lastSyncedAt: new Date().toISOString(),
              unpaidPastQuoteAlert,
              unpaidPastQuoteReason,
              qweekleAuthorName: authorName,
            };

            if (!existing) {
              // --- CREATE NEW CRM CONTACT ---
              let initialStatus: string;
              let initialDeadline: string | undefined;
              let initialAssignee: string | undefined = matchedUserId;

              if (isPast && isInvoiced) {
                initialStatus = 'Client passé';
                initialDeadline = undefined;
                initialAssignee = undefined;
                summary.movedToPast += 1;
              } else {
                initialStatus = 'Devis envoyé';
                initialDeadline = isPast ? today : computeReminderDeadline(eventDate, today);
              }

              const newContact: Contact = {
                id: `qw-${estKey}-${orderId}`,
                firstName: (client.firstname || '').trim(),
                lastName: (client.lastname || '').trim() || (client.society || '').trim() || `Client ${newMeta.orderNumber}`,
                email: (client.email || '').trim(),
                phone: (client.phone || client.phone2 || '').trim(),
                company: (client.society || '').trim() || undefined,
                type: mapClientType(client.type, client.society),
                establishment: estKey,
                status: initialStatus,
                deadline: initialDeadline,
                assignedTo: initialAssignee,
                notes: notesBlock,
                createdAt: order.created_at || new Date().toISOString(),
                updatedAt: new Date().toISOString(),
                eventDetails: extractEventDetails(
                  estKey,
                  order,
                  orderBookings,
                  eventDate,
                  arrivalTime,
                  departureTime,
                  guestCount
                ),
                qweekleMeta: newMeta,
                logs: [
                  {
                    id: `log-qw-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                    contactId: `qw-${estKey}-${orderId}`,
                    employeeName: authorName || 'Qweekle Sync',
                    actionType: 'import',
                    summary: `Synchronisation automatique Qweekle (${EST_LABELS[estKey]}) — #${newMeta.orderNumber} (${translateOrderStatus(orderStatus)})`,
                    newStatus: initialStatus,
                    deadline: initialDeadline,
                    timestamp: new Date().toISOString(),
                  },
                ],
              };

              contactsToSave.push(newContact);
              summary.created += 1;
            } else {
              // --- UPDATE EXISTING CRM CONTACT ---
              const prevMeta = existing.qweekleMeta;
              const isSameOrder = Boolean(prevMeta && prevMeta.orderId === orderId);

              // If the user already moved this same Qweekle order to "Client passé" (or "Abandonné / Refusé"),
              // NEVER bring it back into the project table or re-enable its past-quote alert!
              if (
                isSameOrder &&
                (existing.status.trim().toLowerCase() === 'client passé' ||
                  existing.status.trim().toLowerCase() === 'abandonné / refusé')
              ) {
                continue;
              }

              const manualOverrides = new Set<string>(isSameOrder ? (prevMeta?.manualOverrides || []) : []);
              newMeta.manualOverrides = Array.from(manualOverrides);

              const hasChanged =
                !isSameOrder ||
                prevMeta!.itemsHash !== itemsHash ||
                prevMeta!.orderStatus !== orderStatus ||
                prevMeta!.eventDate !== eventDate;

              const alertChanged =
                Boolean(prevMeta?.unpaidPastQuoteAlert) !== unpaidPastQuoteAlert ||
                prevMeta?.unpaidPastQuoteReason !== unpaidPastQuoteReason;

              const needsPastInvoicedTransition =
                isPast && isInvoiced && existing.status.trim().toLowerCase() !== 'client passé';

              if (!hasChanged && !alertChanged && !needsPastInvoicedTransition) {
                continue; // Nothing changed in Qweekle -> preserve all manual edits untouched!
              }

              const updated: Contact = {
                ...existing,
                qweekleMeta: newMeta,
                logs: [...(existing.logs || [])],
              };

              if (hasChanged) {
                // Always ensure establishment matches the Qweekle source unless manually overridden
                if (!manualOverrides.has('establishment')) {
                  updated.establishment = estKey;
                }

                // Refresh client info only if previously empty or synced
                if (!updated.firstName && client.firstname) updated.firstName = client.firstname.trim();
                if (!updated.lastName && client.lastname) updated.lastName = client.lastname.trim();
                if (!updated.email && client.email) updated.email = client.email.trim();
                if (!updated.phone && (client.phone || client.phone2)) {
                  updated.phone = (client.phone || client.phone2).trim();
                }
                if (!updated.company && client.society) updated.company = client.society.trim();

                updated.notes = mergeQweekleNotes(existing.notes, notesBlock);
                updated.eventDetails = extractEventDetails(
                  estKey,
                  order,
                  orderBookings,
                  eventDate,
                  arrivalTime,
                  departureTime,
                  guestCount,
                  existing.eventDetails,
                  manualOverrides
                );

                if (!isPast) {
                  // Recalculate reminder deadline on quote/sale change (+7d or event -2d) unless manually overridden
                  if (!manualOverrides.has('deadline')) {
                    updated.deadline = computeReminderDeadline(eventDate, today);
                  }

                  // Update status if transitioning from proposal to sale, or default to 'Devis envoyé' on first Qweekle link / new order
                  if (!isSameOrder) {
                    updated.status = 'Devis envoyé';
                  } else if (!manualOverrides.has('status')) {
                    if (prevMeta!.orderStatus === 'proposal' && !isProposal) {
                      updated.status = 'Client converti';
                    } else if (prevMeta!.orderStatus !== 'proposal' && isProposal) {
                      updated.status = 'Devis envoyé';
                    }
                  }
                }

                // Assign to the Qweekle user who created/updated the quote unless manually overridden
                if (!needsPastInvoicedTransition && matchedUserId && !manualOverrides.has('assignedTo')) {
                  updated.assignedTo = matchedUserId;
                }

                updated.logs.unshift({
                  id: `log-qw-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                  contactId: updated.id,
                  employeeName: authorName || 'Qweekle Sync',
                  actionType: 'note',
                  summary: `Mise à jour Qweekle #${newMeta.orderNumber} — ${translateOrderStatus(orderStatus)} (${formatCentsEUR(order.totals?.order)})`,
                  newStatus: updated.status !== existing.status ? updated.status : undefined,
                  deadline: updated.deadline !== existing.deadline ? updated.deadline : undefined,
                  timestamp: new Date().toISOString(),
                });
              }

              if (needsPastInvoicedTransition) {
                updated.status = 'Client passé';
                updated.deadline = undefined;
                updated.assignedTo = undefined;
                updated.qweekleMeta = {
                  ...newMeta,
                  unpaidPastQuoteAlert: false,
                  unpaidPastQuoteReason: undefined,
                };
                updated.logs.unshift({
                  id: `log-qw-past-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                  contactId: updated.id,
                  employeeName: 'Qweekle Sync',
                  actionType: 'status_change',
                  summary: `Événement passé et facturé dans Qweekle (#${newMeta.orderNumber}) → passage automatique en Client passé (échéance et assignation retirées).`,
                  newStatus: 'Client passé',
                  timestamp: new Date().toISOString(),
                });
                summary.movedToPast += 1;
              }

              contactsToSave.push(updated);
              summary.updated += 1;
            }
          }
        } catch (estErr: any) {
          const msg = estErr?.message || String(estErr);
          summary.errors.push(msg);
          summary.byEstablishment[estKey].error = msg;
        }
      }

      if (contactsToSave.length > 0) {
        storageService.saveContactsBulk(contactsToSave);
      }

      if (summary.errors.length === establishments.length) {
        summary.success = false;
      }
    } catch (err: any) {
      summary.success = false;
      summary.errors.push(err?.message || String(err));
    } finally {
      this.isSyncing = false;
      this.lastSummary = summary;
      window.dispatchEvent(
        new CustomEvent('qweekle_sync_state', { detail: { syncing: false, summary } })
      );
    }

    return summary;
  }
}

export const qweekleService = new QweekleService();
