/**
 * Deterministic ERP fixtures shared by `npm run seed:erp` and the eval suite: vendors, 30 purchase
 * orders (PO-2026-0001 .. PO-2026-0030) and a few historical paid invoices for duplicate detection.
 * Everything is derived from a fixed seed, so evals and the seeded database always agree.
 */
import type { PurchaseOrder } from "../schemas/reconciliation.js";
import { cents, D, sum, toMoneyString } from "../services/money.js";

export interface VendorFixture {
  vendorId: string;
  name: string;
  aliases: string[];
  remitTo: string;
}

export const VENDORS: VendorFixture[] = [
  { vendorId: "V-1001", name: "Acme Industrial Supply, Inc.", aliases: ["Acme Industrial", "ACME Supply Co"], remitTo: "PO Box 4410, Dayton, OH 45401" },
  { vendorId: "V-1002", name: "Northwind Packaging LLC", aliases: ["Northwind Packaging"], remitTo: "1200 Harbor Way, Tacoma, WA 98421" },
  { vendorId: "V-1003", name: "Bluewater Fasteners Co.", aliases: ["Bluewater Fasteners"], remitTo: "88 Quarry Rd, Erie, PA 16501" },
  { vendorId: "V-1004", name: "Summit Electrical Distributors", aliases: ["Summit Electrical"], remitTo: "5100 Ridge Pkwy, Denver, CO 80216" },
  { vendorId: "V-1005", name: "Redline Logistics Parts Ltd", aliases: ["Redline Parts"], remitTo: "17 Dockside Ave, Savannah, GA 31401" },
  { vendorId: "V-1006", name: "Pioneer Safety Products", aliases: ["Pioneer Safety"], remitTo: "940 Commerce Dr, Joliet, IL 60431" },
  { vendorId: "V-1007", name: "Granite Hydraulics Corp", aliases: ["Granite Hydraulics"], remitTo: "3 Foundry St, Worcester, MA 01608" },
  { vendorId: "V-1008", name: "Meridian Chemicals GmbH", aliases: ["Meridian Chemicals"], remitTo: "Industriestr. 12, 67059 Ludwigshafen, DE" },
];

const CATALOG: Array<{ sku: string; description: string; price: string; uom: string; vendorIdx: number }> = [
  { sku: "SKU-1101", description: "Steel shelving bracket, 12in", price: "4.85", uom: "EA", vendorIdx: 0 },
  { sku: "SKU-1102", description: "Heavy-duty pallet jack wheel", price: "38.50", uom: "EA", vendorIdx: 0 },
  { sku: "SKU-1103", description: "Galvanized anchor bolt 3/8in (box/50)", price: "21.40", uom: "BX", vendorIdx: 0 },
  { sku: "SKU-1104", description: "Industrial caster 5in swivel", price: "16.75", uom: "EA", vendorIdx: 0 },
  { sku: "SKU-2201", description: "Corrugated box 18x18x24 (bundle/25)", price: "31.20", uom: "BD", vendorIdx: 1 },
  { sku: "SKU-2202", description: "Stretch wrap film 18in x 1500ft", price: "24.95", uom: "RL", vendorIdx: 1 },
  { sku: "SKU-2203", description: "Kraft packing paper roll 36in", price: "42.00", uom: "RL", vendorIdx: 1 },
  { sku: "SKU-2204", description: "Poly strapping 1/2in x 7200ft", price: "56.80", uom: "RL", vendorIdx: 1 },
  { sku: "SKU-3301", description: "Hex bolt M10x40 zinc (box/100)", price: "18.60", uom: "BX", vendorIdx: 2 },
  { sku: "SKU-3302", description: "Nylon lock nut M10 (box/100)", price: "9.45", uom: "BX", vendorIdx: 2 },
  { sku: "SKU-3303", description: "Flat washer M10 (box/250)", price: "7.80", uom: "BX", vendorIdx: 2 },
  { sku: "SKU-4401", description: "LED high-bay fixture 150W", price: "129.00", uom: "EA", vendorIdx: 3 },
  { sku: "SKU-4402", description: "12/3 SJOOW cord (250ft)", price: "214.50", uom: "RL", vendorIdx: 3 },
  { sku: "SKU-4403", description: "20A GFCI receptacle", price: "17.25", uom: "EA", vendorIdx: 3 },
  { sku: "SKU-5501", description: "Forklift brake pad set", price: "64.00", uom: "ST", vendorIdx: 4 },
  { sku: "SKU-5502", description: "Dock leveler hydraulic seal kit", price: "88.40", uom: "KT", vendorIdx: 4 },
  { sku: "SKU-5503", description: "Conveyor roller 1.9in x 24in", price: "12.60", uom: "EA", vendorIdx: 4 },
  { sku: "SKU-6601", description: "Hi-vis safety vest class 2", price: "6.90", uom: "EA", vendorIdx: 5 },
  { sku: "SKU-6602", description: "Cut-resistant gloves A4 (dozen)", price: "48.00", uom: "DZ", vendorIdx: 5 },
  { sku: "SKU-6603", description: "Safety glasses anti-fog", price: "3.75", uom: "EA", vendorIdx: 5 },
  { sku: "SKU-7701", description: "Hydraulic hose 1/2in x 10ft", price: "45.30", uom: "EA", vendorIdx: 6 },
  { sku: "SKU-7702", description: "Gear pump 11cc", price: "312.00", uom: "EA", vendorIdx: 6 },
  { sku: "SKU-7703", description: "Quick coupler 1/2in NPT", price: "22.10", uom: "EA", vendorIdx: 6 },
  { sku: "SKU-8801", description: "Degreaser concentrate 5gal", price: "73.00", uom: "PL", vendorIdx: 7 },
  { sku: "SKU-8802", description: "Absorbent pads (bale/100)", price: "39.90", uom: "BL", vendorIdx: 7 },
  { sku: "SKU-8803", description: "Spill kit 30gal", price: "118.00", uom: "KT", vendorIdx: 7 },
];

/** mulberry32: tiny deterministic PRNG. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface PoFixture extends PurchaseOrder {
  taxRate: string;
  shipTo: string;
  uoms: Record<string, string>;
}

function buildPurchaseOrders(): PoFixture[] {
  const rand = rng(20260301);
  const pos: PoFixture[] = [];
  for (let i = 1; i <= 30; i++) {
    const vendor = VENDORS[(i - 1) % VENDORS.length]!;
    const vendorIdx = VENDORS.indexOf(vendor);
    const items = CATALOG.filter((c) => c.vendorIdx === vendorIdx);
    const lineCount = 2 + Math.floor(rand() * Math.min(3, items.length - 1)); // 2..4 lines
    const start = Math.floor(rand() * items.length);
    const lines = Array.from({ length: lineCount }, (_, k) => {
      const item = items[(start + k) % items.length]!;
      const qty = [10, 12, 20, 24, 25, 36, 40, 48, 50, 60, 75, 100, 120, 150, 200][Math.floor(rand() * 15)]!;
      return { lineNo: k + 1, sku: item.sku, description: item.description, orderedQty: String(qty), unitPrice: item.price };
    });
    pos.push({
      poNumber: `PO-2026-${String(i).padStart(4, "0")}`,
      vendorId: vendor.vendorId,
      vendorName: vendor.name,
      vendorAliases: vendor.aliases,
      currency: vendor.vendorId === "V-1008" ? "EUR" : "USD",
      freightAllowance: ["75.00", "120.00", "150.00", "250.00"][Math.floor(rand() * 4)]!,
      status: "OPEN",
      lines,
      taxRate: vendor.vendorId === "V-1008" ? "0" : "0.0825",
      shipTo: ["DC-East, 400 Logistics Blvd, Columbus, OH", "DC-West, 77 Rail Spur Rd, Reno, NV"][i % 2]!,
      uoms: Object.fromEntries(lines.map((l) => [l.sku, CATALOG.find((c) => c.sku === l.sku)!.uom])),
    });
  }
  return pos;
}

export const PURCHASE_ORDERS: PoFixture[] = buildPurchaseOrders();
export const poByNumber = (po: string) => PURCHASE_ORDERS.find((p) => p.poNumber === po);

/** Invoice totals for billing a PO in full with the given freight (tax on goods only). */
export function fullInvoiceTotals(po: PoFixture, freight: string) {
  const subtotal = cents(sum(po.lines.map((l) => D(l.orderedQty).times(l.unitPrice))));
  const tax = cents(subtotal.times(po.taxRate));
  return { subtotal: toMoneyString(subtotal), tax: toMoneyString(tax), freight, total: toMoneyString(subtotal.plus(tax).plus(freight)) };
}

/** Invoices already paid in the ERP: re-submitting one of them must be caught as a duplicate. */
export const PAID_HISTORY = [
  { poNumber: "PO-2026-0019", invoiceNumber: "INV-77120", freight: "45.00" },
  { poNumber: "PO-2026-0020", invoiceNumber: "NW-004512", freight: "60.00" },
].map((h) => {
  const po = poByNumber(h.poNumber)!;
  return { ...h, vendorId: po.vendorId, total: fullInvoiceTotals(po, h.freight).total };
});
