/** Seeds the mock ERP: vendors, 30 purchase orders with lines, and paid-invoice history. Idempotent. */
import { pool, withTransaction } from "../core/database.js";
import { migrate } from "../db/migrate.js";
import { PAID_HISTORY, PURCHASE_ORDERS, VENDORS } from "../fixtures/erpFixtures.js";
import { normaliseInvoiceNumber } from "../services/normalise.js";

async function main() {
  await migrate();
  await withTransaction(async (db) => {
    for (const v of VENDORS) {
      await db.query(
        `INSERT INTO vendors (vendor_id, name, aliases, remit_to) VALUES ($1,$2,$3,$4)
         ON CONFLICT (vendor_id) DO UPDATE SET name = EXCLUDED.name, aliases = EXCLUDED.aliases, remit_to = EXCLUDED.remit_to`,
        [v.vendorId, v.name, v.aliases, v.remitTo],
      );
    }
    for (const po of PURCHASE_ORDERS) {
      await db.query(
        `INSERT INTO purchase_orders (po_number, vendor_id, currency, freight_allowance, tax_rate, status, ship_to)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (po_number) DO UPDATE SET vendor_id = EXCLUDED.vendor_id, currency = EXCLUDED.currency,
           freight_allowance = EXCLUDED.freight_allowance, tax_rate = EXCLUDED.tax_rate, status = EXCLUDED.status, ship_to = EXCLUDED.ship_to`,
        [po.poNumber, po.vendorId, po.currency, po.freightAllowance, po.taxRate, po.status, po.shipTo],
      );
      await db.query("DELETE FROM po_line_items WHERE po_number = $1", [po.poNumber]);
      for (const l of po.lines) {
        await db.query(
          `INSERT INTO po_line_items (po_number, line_no, sku, description, uom, ordered_qty, agreed_unit_price)
           VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [po.poNumber, l.lineNo, l.sku, l.description, po.uoms[l.sku] ?? "EA", l.orderedQty, l.unitPrice],
        );
      }
    }
    for (const h of PAID_HISTORY) {
      await db.query(
        `INSERT INTO invoice_ledger (vendor_id, invoice_number, invoice_number_norm, invoice_total, po_number, status, recorded_at)
         SELECT $1,$2,$3,$4,$5,'PAID', now() - interval '21 days'
         WHERE NOT EXISTS (SELECT 1 FROM invoice_ledger WHERE vendor_id = $1 AND invoice_number = $2)`,
        [h.vendorId, h.invoiceNumber, normaliseInvoiceNumber(h.invoiceNumber), h.total, h.poNumber],
      );
    }
  });
  console.log(`Seeded ${VENDORS.length} vendors, ${PURCHASE_ORDERS.length} purchase orders, ${PAID_HISTORY.length} paid invoices.`);
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
