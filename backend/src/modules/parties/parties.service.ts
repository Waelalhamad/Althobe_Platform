import type { Party } from '@prisma/client';
import { Prisma } from '@prisma/client';
import { writeAudit } from '../../shared/audit.js';
import { inTransaction, type Db, type Queryable, type Tx } from '../../shared/db.js';
import { NotFoundError, ValidationError } from '../../shared/errors.js';
import { uuidv7 } from '../../shared/ids.js';
import { withIdempotency } from '../../shared/idempotency.js';
import type { Currency } from '../../shared/money.js';
import {
  assertPermission,
  PERMISSIONS,
  type ActorContext,
  type WriteContext,
} from '../../shared/permissions.js';
import { parse } from '../../shared/validation.js';
import type { AccountingService } from '../accounting/accounting.service.js';
import type { Branch } from '../accounting/accounting.types.js';
import type { ScanSessionService } from '../inventory/scan-session.service.js';
import { asDate, businessDate, isoDate } from '../accounting/posting.js';
import { settledBase } from './parties-money.js';
import { buildStatement, type Confirmation, type Movement } from './statement.js';
import {
  CashMustCoverGoodsError,
  PartyCurrencyLockedError,
  PartyCurrencyMismatchError,
  PartyNotUsableError,
  PaymentNotUndoableError,
  ReceiptHasSourceError,
  ReceiptNotOfPartyError,
  StatementChangedError,
  UnassignedTooSmallError,
  WrongSessionKindError,
} from './parties.errors.js';
import {
  claimReceiptsSchema,
  confirmStatementSchema,
  createPartySchema,
  goodsOutTermsSchema,
  moveReceiptsSchema,
  partiesQuerySchema,
  partyCashSchema,
  receiptTermsSchema,
  recostBillsSchema,
  settleSchema,
  statementSchema,
  undoPaymentSchema,
  updatePartySchema,
  type PartyKind,
} from './parties.schema.js';

export interface PartiesDeps {
  accounting: AccountingService;
  scanSessions: ScanSessionService;
}

export interface PartyView {
  id: string;
  kind: PartyKind;
  nameAr: string;
  phone: string | null;
  currency: Currency;
  branch: Branch;
  notes: string | null;
  isActive: boolean;
  /** What is outstanding: they owe us (customer) or we owe them (supplier). Null without parties.read. */
  balance: bigint | null;
}

/** A source that is not another module's record: the party entry itself (a payment). */
const OWN = 'PARTY_ENTRY';

/** Suppliers and customers (ADR-016): what is owed both ways, posted to the books as it happens. */
export function createPartiesService(db: Db, deps: PartiesDeps) {
  const canRead = (ctx: ActorContext) =>
    ctx.permissions.has(PERMISSIONS.parties.read) ||
    ctx.permissions.has(PERMISSIONS.parties.manage);

  async function balances(q: Queryable, partyIds?: string[]) {
    const rows = await q.partyEntry.groupBy({
      by: ['partyId'],
      where: partyIds ? { partyId: { in: partyIds } } : {},
      _sum: { amount: true, amountBase: true },
    });
    return new Map(
      rows.map((r) => [r.partyId, { amount: r._sum.amount ?? 0n, base: r._sum.amountBase ?? 0n }]),
    );
  }

  /** The party, locked for the rest of the transaction: its balance changes one move at a time. */
  async function lockParty(tx: Tx, id: string): Promise<Party> {
    const [row] = await tx.$queryRaw<
      {
        id: string;
        kind: string;
        name_ar: string;
        phone: string | null;
        currency: string;
        branch: string;
        notes: string | null;
        is_active: boolean;
        created_at: Date;
        updated_at: Date;
      }[]
    >(Prisma.sql`SELECT * FROM "parties" WHERE id = ${id}::uuid FOR UPDATE`);
    if (!row) throw new NotFoundError('party', id);
    return {
      id: row.id,
      kind: row.kind,
      nameAr: row.name_ar,
      phone: row.phone,
      currency: row.currency,
      branch: row.branch,
      notes: row.notes,
      isActive: row.is_active,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  async function owedBy(tx: Tx, partyId: string) {
    return (await balances(tx, [partyId])).get(partyId) ?? { amount: 0n, base: 0n };
  }

  function usable(party: Party, kind: PartyKind): Party {
    if (!party.isActive) throw new PartyNotUsableError(party.id, 'INACTIVE');
    if (party.kind !== kind) {
      throw new PartyNotUsableError(
        party.id,
        kind === 'SUPPLIER' ? 'NOT_SUPPLIER' : 'NOT_CUSTOMER',
      );
    }
    return party;
  }

  function toView(p: Party, balance: bigint | null): PartyView {
    return {
      id: p.id,
      kind: p.kind as PartyKind,
      nameAr: p.nameAr,
      phone: p.phone,
      currency: p.currency as Currency,
      branch: p.branch as Branch,
      notes: p.notes,
      isActive: p.isActive,
      balance,
    };
  }

  /** The control account side of a party, and the sign that makes "more outstanding" a debit. */
  const sideOf = (kind: string) =>
    kind === 'CUSTOMER'
      ? { side: 'RECEIVABLE' as const, sign: 1n }
      : { side: 'PAYABLE' as const, sign: -1n };

  /**
   * Money that settles part of what is outstanding: out of a box to a supplier, or into a box
   * from a customer; or, with no box, the owner's own (ADR-040), in the party's currency. The box may hold another currency; the party is credited the same value at
   * today's rates. Returns the party row.
   */
  async function settleWithBox(
    tx: Tx,
    party: Party,
    box: { boxId?: string; amount: bigint },
    r: {
      sourceType: string;
      sourceId: string;
      note: string | null;
      memo: string;
      /** YYYY-MM-DD, when it was not today. */
      paidOn?: string | null;
      ctx: ActorContext;
    },
  ) {
    const currency = party.currency as Currency;
    const boxCurrency = box.boxId
      ? (await deps.accounting.cashBox(tx, box.boxId)).currency
      : currency;
    const boxValue = await deps.accounting.todayValue(boxCurrency, box.amount);
    const part =
      boxCurrency === currency ? box.amount : await deps.accounting.todayAmount(currency, boxValue);
    const owed = await owedBy(tx, party.id);
    const base = settledBase(
      owed.amount,
      owed.base,
      part,
      await deps.accounting.todayValue(currency, part),
    );
    const { side, sign } = sideOf(party.kind);
    const id = uuidv7();
    const entryId = await deps.accounting.postPartyEntry(tx, {
      side,
      control: { currency, amount: -sign * part, base: -sign * base },
      // Customers pay in; suppliers are paid out.
      other: box.boxId
        ? { boxId: box.boxId, amount: sign * box.amount }
        : { role: 'OWNER_CURRENT', base: sign * boxValue },
      voucherType: party.kind === 'CUSTOMER' ? 'RECEIPT' : 'PAYMENT',
      sourceType: OWN,
      sourceId: id,
      branch: party.branch as Branch,
      memo: r.memo,
      createdById: r.ctx.userId,
      ...(r.paidOn ? { entryDate: r.paidOn } : {}),
    });
    return tx.partyEntry.create({
      data: {
        id,
        partyId: party.id,
        kind: party.kind === 'CUSTOMER' ? 'RECEIPT' : 'PAYMENT',
        amount: -part,
        amountBase: -base,
        sourceType: r.sourceType === OWN ? OWN : r.sourceType,
        sourceId: r.sourceType === OWN ? id : r.sourceId,
        journalEntryId: entryId,
        paidOn: r.paidOn ? asDate(r.paidOn) : null,
        note: r.note,
        createdById: r.ctx.userId,
      },
    });
  }

  /** What is in the books (1103, 2101) with no name on it: before suppliers existed, or unnamed. */
  async function unassigned(q: Queryable) {
    const owed = await balances(q);
    const kinds = new Map(
      (await q.party.findMany({ select: { id: true, kind: true } })).map((p) => [p.id, p.kind]),
    );
    let customers = 0n;
    let suppliers = 0n;
    for (const [id, b] of owed) {
      if (kinds.get(id) === 'CUSTOMER') customers += b.base;
      else suppliers += b.base;
    }
    const receivable = await deps.accounting.balanceOfRole(q, 'RECEIVABLE');
    const payable = -(await deps.accounting.balanceOfRole(q, 'PAYABLE'));
    return {
      receivable: { books: receivable, named: customers, unassigned: receivable - customers },
      payable: { books: payable, named: suppliers, unassigned: payable - suppliers },
    };
  }

  /**
   * ADR-030: a supplier's receipts, what each is billed at (corrections and earlier recosts
   * included), and what its pieces cost now that costs were put right.
   */
  async function billsOf(q: Queryable, partyId: string, ids?: readonly string[]) {
    const terms = await q.receiptTerms.findMany({
      where: { partyId, ...(ids ? { sessionId: { in: [...ids] } } : {}) },
      select: { sessionId: true },
    });
    const sessionIds = terms.map((t) => t.sessionId);
    const recosted = new Map(
      (
        await q.partyEntry.groupBy({
          by: ['receiptId'],
          where: { kind: 'BILL_RECOST', receiptId: { in: sessionIds } },
          _sum: { amount: true },
        })
      ).map((r) => [r.receiptId, r._sum.amount ?? 0n]),
    );
    return (await deps.scanSessions.receiptsAtCostNow(q, sessionIds)).map((r) => {
      const billed = r.value + (recosted.get(r.sessionId) ?? 0n);
      return { ...r, billed, difference: r.valueNow - billed };
    });
  }

  /**
   * Brings these bills to what their pieces cost now: a row per receipt on the supplier's account,
   * and one entry between them and 3902, where the stock's own difference went (ADR-029).
   */
  async function recost(
    tx: Tx,
    party: Party,
    bills: { sessionId: string; committedAt: Date; difference: bigint }[],
    reason: string,
    ctx: ActorContext,
  ) {
    const changed = bills.filter((b) => b.difference !== 0n);
    const total = changed.reduce((s, b) => s + b.difference, 0n);
    if (!changed.length) return null;
    const entryId =
      total === 0n
        ? null
        : await deps.accounting.postPartyEntry(tx, {
            side: 'PAYABLE',
            control: { currency: 'USD', amount: -total, base: -total },
            other: { role: 'STOCK_COST_SETTLEMENT', base: total },
            voucherType: 'JOURNAL',
            sourceType: 'SUPPLIER_BILLS_RECOST',
            sourceId: uuidv7(),
            branch: party.branch as Branch,
            memo: `تعديل دين ${party.nameAr} حسب الكلفة الصحيحة — ${reason}`,
            createdById: ctx.userId,
          });
    await tx.partyEntry.createMany({
      data: changed.map((b) => ({
        partyId: party.id,
        kind: 'BILL_RECOST',
        amount: b.difference,
        amountBase: b.difference,
        sourceType: 'RECEIPT_RECOST',
        sourceId: uuidv7(),
        receiptId: b.sessionId,
        journalEntryId: entryId,
        note: `استلام ${b.committedAt.toISOString().slice(0, 10)} — ${reason}`,
        createdById: ctx.userId,
      })),
    });
    return entryId;
  }

  async function lastConfirmation(q: Queryable, partyId: string) {
    const row = await q.partyConfirmation.findFirst({
      where: { partyId },
      orderBy: { createdAt: 'desc' },
      include: { createdBy: { select: { nameAr: true } } },
    });
    const confirmation: Confirmation | null = row && {
      through: isoDate(row.through),
      balance: row.balance,
      createdAt: row.createdAt,
    };
    return { confirmation, note: row?.note ?? null, by: row?.createdBy.nameAr ?? null };
  }

  /**
   * ADR-040: everything on a party's account as it happened. A supplier's goods come from their
   * receipts, whole and at the cost they are billed at now; the rest from the account itself. The
   * two always add up to the balance: what the receipts do not explain is shown, never dropped.
   */
  async function movementsOf(q: Queryable, party: Party): Promise<Movement[]> {
    const entries = await q.partyEntry.findMany({
      where: { partyId: party.id },
      orderBy: { createdAt: 'asc' },
    });
    const undone = new Set(entries.filter((e) => e.kind.endsWith('_UNDO')).map((e) => e.sourceId));
    const movements: Movement[] = [];
    let billed = 0n;
    let lastBill: Date | null = null;
    for (const e of entries) {
      if (e.kind.startsWith('BILL')) {
        billed += e.amount;
        lastBill = e.createdAt;
        continue;
      }
      if (e.kind.endsWith('_UNDO') || undone.has(e.id)) continue;
      const settles = e.kind === 'PAYMENT' || e.kind === 'RECEIPT';
      movements.push({
        date: e.paidOn ? isoDate(e.paidOn) : businessDate(e.createdAt),
        recordedAt: e.createdAt,
        kind: settles ? 'PAYMENT' : e.kind === 'POS_REFUND' ? 'RETURN' : 'SALE',
        text: e.note ?? '',
        amount: e.amount,
        items: [],
      });
    }
    const usd = party.currency === 'USD';
    for (const r of party.kind === 'SUPPLIER' ? await billsOf(q, party.id) : []) {
      const date = businessDate(r.committedAt);
      const total = usd ? r.billed : r.lines.reduce((s, l) => s + l.amount, 0n);
      // Billed at the cost put right since, or still at the receipt's (ADR-030).
      const right = usd && r.billed === r.valueNow;
      let explained = 0n;
      for (const l of r.lines) {
        const amount = right ? l.valueNow : usd ? l.value : l.amount;
        explained += amount;
        const pieces = BigInt(l.quantity);
        movements.push({
          date,
          recordedAt: r.committedAt,
          kind: 'GOODS',
          text: l.product.nameAr,
          amount,
          items: [
            {
              code: l.product.code,
              name: l.product.nameAr,
              title: l.product.title,
              quantity: l.quantity,
              unit: pieces !== 0n && amount % pieces === 0n ? amount / pieces : null,
              amount,
            },
          ],
        });
      }
      if (total !== explained) {
        movements.push({
          date,
          recordedAt: r.committedAt,
          kind: 'ADJUSTMENT',
          text: 'تعديل سعر بضاعة',
          amount: total - explained,
          items: [],
        });
      }
      billed -= total;
    }
    if (billed !== 0n && lastBill) {
      movements.push({
        date: businessDate(lastBill),
        recordedAt: lastBill,
        kind: 'ADJUSTMENT',
        text: 'تعديل على الحساب',
        amount: billed,
        items: [],
      });
    }
    return movements;
  }

  /** Costs put right are in dollars: only a supplier kept in dollars can follow them. */
  function inDollars(party: Party): Party {
    if (party.currency !== 'USD') {
      throw new PartyCurrencyMismatchError(party.id, party.currency, ['USD']);
    }
    return party;
  }

  return {
    // ─── Parties ─────────────────────────────────────────────────────────────────────────────

    /**
     * Names for whoever picks a supplier or customer at work (a receipt, the till); balances
     * only with parties.read.
     */
    async listParties(input: unknown, ctx: ActorContext): Promise<PartyView[]> {
      const withBalance = canRead(ctx);
      if (!withBalance) {
        const picks = [
          PERMISSIONS.inventory.receive,
          PERMISSIONS.inventory.issue,
          PERMISSIONS.retail.sell,
        ];
        if (!picks.some((p) => ctx.permissions.has(p))) {
          assertPermission(ctx, PERMISSIONS.parties.read);
        }
      }
      const q = parse(partiesQuerySchema, input ?? {});
      const rows = await db.party.findMany({
        where: {
          ...(q.kind ? { kind: q.kind } : {}),
          ...(q.includeInactive === 'true' ? {} : { isActive: true }),
        },
        orderBy: { nameAr: 'asc' },
      });
      const owed = withBalance ? await balances(db) : new Map<string, { amount: bigint }>();
      return rows.map((p) => toView(p, withBalance ? (owed.get(p.id)?.amount ?? 0n) : null));
    },

    /** One party and its statement (كشف حساب): every movement, oldest first, with the balance. */
    async getParty(id: string, ctx: ActorContext) {
      assertPermission(ctx, PERMISSIONS.parties.read);
      const party = await db.party.findUnique({ where: { id } });
      if (!party) throw new NotFoundError('party', id);
      const rows = await db.partyEntry.findMany({
        where: { partyId: id },
        orderBy: { createdAt: 'asc' },
        include: { createdBy: { select: { nameAr: true } } },
      });
      const undone = new Set(rows.filter((r) => r.kind.endsWith('_UNDO')).map((r) => r.sourceId));
      let running = 0n;
      const entries = rows.map((r) => {
        running += r.amount;
        return {
          id: r.id,
          kind: r.kind,
          amount: r.amount,
          balance: running,
          sourceType: r.sourceType,
          sourceId: r.sourceId,
          journalEntryId: r.journalEntryId,
          paidOn: r.paidOn && isoDate(r.paidOn),
          undone: undone.has(r.id),
          note: r.note,
          createdBy: r.createdBy.nameAr,
          createdAt: r.createdAt,
        };
      });
      return { ...toView(party, running), entries: entries.reverse() };
    },

    async createParty(input: unknown, ctx: ActorContext): Promise<PartyView> {
      assertPermission(ctx, PERMISSIONS.parties.manage);
      const data = parse(createPartySchema, input);
      return inTransaction(db, async (tx) => {
        const row = await tx.party.create({
          data: {
            kind: data.kind,
            nameAr: data.nameAr,
            phone: data.phone || null,
            currency: data.currency,
            branch: data.branch,
            notes: data.notes || null,
          },
        });
        await writeAudit(tx, {
          actorId: ctx.userId,
          action: 'parties.create',
          entityType: 'party',
          entityId: row.id,
          after: { kind: row.kind, nameAr: row.nameAr, currency: row.currency },
        });
        return toView(row, 0n);
      });
    },

    async updateParty(id: string, input: unknown, ctx: ActorContext): Promise<PartyView> {
      assertPermission(ctx, PERMISSIONS.parties.manage);
      const data = parse(updatePartySchema, input);
      return inTransaction(db, async (tx) => {
        const before = await lockParty(tx, id);
        if (data.currency && data.currency !== before.currency) {
          if ((await tx.partyEntry.count({ where: { partyId: id } })) > 0) {
            throw new PartyCurrencyLockedError(id);
          }
        }
        const row = await tx.party.update({
          where: { id },
          data: {
            ...(data.nameAr !== undefined ? { nameAr: data.nameAr } : {}),
            ...(data.phone !== undefined ? { phone: data.phone || null } : {}),
            ...(data.currency !== undefined ? { currency: data.currency } : {}),
            ...(data.branch !== undefined ? { branch: data.branch } : {}),
            ...(data.notes !== undefined ? { notes: data.notes || null } : {}),
            ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
          },
        });
        await writeAudit(tx, {
          actorId: ctx.userId,
          action: 'parties.update',
          entityType: 'party',
          entityId: id,
          before: { nameAr: before.nameAr, currency: before.currency, isActive: before.isActive },
          after: { nameAr: row.nameAr, currency: row.currency, isActive: row.isActive },
        });
        return toView(row, (await owedBy(tx, id)).amount);
      });
    },

    /** دفعة لمورد · قبض من زبون: from or into any box; the party is credited today's value. */
    async settle(partyId: string, input: unknown, ctx: WriteContext) {
      assertPermission(ctx, PERMISSIONS.parties.manage);
      const data = parse(partyCashSchema, input);
      return inTransaction(db, async (tx) =>
        withIdempotency(
          tx,
          { key: ctx.idempotencyKey, operation: 'parties.settle', request: { partyId, ...data } },
          async () => {
            const party = await lockParty(tx, partyId);
            if (!party.isActive) throw new PartyNotUsableError(partyId, 'INACTIVE');
            const today = businessDate(new Date());
            const paidOn = data.paidOn && data.paidOn !== today ? data.paidOn : null;
            const boxId = data.wallet
              ? await deps.accounting.walletBox(tx, data.wallet)
              : data.boxId;
            const note = [data.wallet && 'شام كاش', data.note].filter(Boolean).join(' — ') || null;
            const row = await settleWithBox(
              tx,
              party,
              boxId ? { boxId, amount: data.amount } : { amount: data.amount },
              {
                sourceType: OWN,
                sourceId: '',
                note,
                memo: `${party.kind === 'CUSTOMER' ? 'قبض من' : 'دفعة إلى'} ${party.nameAr}${data.byOwner ? ' — من المالك، برا الصناديق' : ''}${paidOn ? ` — صارت ${paidOn} وانسجّلت ${today}` : ''}${note ? ` — ${note}` : ''}`,
                paidOn,
                ctx,
              },
            );
            await writeAudit(tx, {
              actorId: ctx.userId,
              action: 'parties.settle',
              entityType: 'party',
              entityId: partyId,
              after: {
                boxId: boxId ?? null,
                byOwner: data.byOwner,
                paidOn,
                amount: data.amount,
                partyAmount: -row.amount,
              },
            });
            return { entryId: row.journalEntryId, balance: (await owedBy(tx, partyId)).amount };
          },
        ),
      );
    },

    /**
     * A payment or a collection written by mistake (ADR-040): its entry is reversed, today, and what
     * was owed is owed again. The statement shows neither.
     */
    async undoPayment(partyId: string, entryId: string, input: unknown, ctx: WriteContext) {
      assertPermission(ctx, PERMISSIONS.parties.manage);
      const data = parse(undoPaymentSchema, input);
      return inTransaction(db, async (tx) =>
        withIdempotency(
          tx,
          {
            key: ctx.idempotencyKey,
            operation: 'parties.payment.undo',
            request: { partyId, entryId, ...data },
          },
          async () => {
            const party = await lockParty(tx, partyId);
            const entry = await tx.partyEntry.findUnique({ where: { id: entryId } });
            if (!entry || entry.partyId !== partyId) throw new NotFoundError('payment', entryId);
            const kind = `${entry.kind}_UNDO`;
            const again = await tx.partyEntry.count({ where: { kind, sourceId: entryId } });
            if (!['PAYMENT', 'RECEIPT'].includes(entry.kind) || !entry.journalEntryId || again) {
              throw new PaymentNotUndoableError(entryId);
            }
            const journalEntryId = await deps.accounting.reverseSystemEntry(
              tx,
              entry.journalEntryId,
              {
                createdById: ctx.userId,
                memo: `تراجع عن ${party.kind === 'CUSTOMER' ? 'قبض من' : 'دفعة إلى'} ${party.nameAr} — ${data.reason}`,
              },
            );
            await tx.partyEntry.create({
              data: {
                partyId,
                kind,
                amount: -entry.amount,
                amountBase: -entry.amountBase,
                sourceType: OWN,
                sourceId: entryId,
                journalEntryId,
                note: data.reason,
                createdById: ctx.userId,
              },
            });
            await writeAudit(tx, {
              actorId: ctx.userId,
              action: 'parties.payment.undo',
              entityType: 'party',
              entityId: partyId,
              after: { entryId, amount: entry.amount, reason: data.reason },
            });
            return { balance: (await owedBy(tx, partyId)).amount };
          },
        ),
      );
    },

    // ─── كشف حساب (ADR-040) ──────────────────────────────────────────────────────────────────

    /** What a supplier or a customer would recognise, to send: from the last balance agreed on. */
    async statement(partyId: string, input: unknown, ctx: ActorContext) {
      assertPermission(ctx, PERMISSIONS.parties.read);
      const data = parse(statementSchema, input ?? {});
      const party = await db.party.findUnique({ where: { id: partyId } });
      if (!party) throw new NotFoundError('party', partyId);
      const { confirmation, ...last } = await lastConfirmation(db, partyId);
      return {
        ...buildStatement(party.currency as Currency, await movementsOf(db, party), confirmation, {
          from: data.from,
          to: data.to ?? businessDate(new Date()),
        }),
        confirmation: confirmation && {
          through: confirmation.through,
          balance: confirmation.balance,
          ...last,
        },
      };
    },

    /** تمت المطابقة: both sides agree on this balance; the next statement opens on it. */
    async confirmStatement(partyId: string, input: unknown, ctx: WriteContext) {
      assertPermission(ctx, PERMISSIONS.parties.manage);
      const data = parse(confirmStatementSchema, input);
      const today = businessDate(new Date());
      if (data.through > today) {
        throw new ValidationError([{ path: 'through', message: 'Not after today' }]);
      }
      return inTransaction(db, async (tx) =>
        withIdempotency(
          tx,
          {
            key: ctx.idempotencyKey,
            operation: 'parties.statement.confirm',
            request: { partyId, ...data },
          },
          async () => {
            const party = await lockParty(tx, partyId);
            const { closing } = buildStatement(
              party.currency as Currency,
              await movementsOf(tx, party),
              null,
              { to: data.through },
            );
            if (closing !== data.balance) throw new StatementChangedError(data.balance, closing);
            await tx.partyConfirmation.create({
              data: {
                partyId,
                through: asDate(data.through),
                balance: closing,
                note: data.note ?? null,
                createdById: ctx.userId,
              },
            });
            await writeAudit(tx, {
              actorId: ctx.userId,
              action: 'parties.statement.confirm',
              entityType: 'party',
              entityId: partyId,
              after: { through: data.through, balance: closing, note: data.note ?? null },
            });
            return { through: data.through, balance: closing };
          },
        ),
      );
    },

    // ─── Goods in and out ────────────────────────────────────────────────────────────────────

    /**
     * Confirms a receipt (استلام) with its terms: the supplier it is owed to, and what was paid
     * out of a box on the spot. With no supplier, cash pays it in full; with neither, it is owed
     * with no name, as before suppliers existed. A retried confirm returns the first result.
     */
    async commitReceipt(sessionId: string, input: unknown, ctx: ActorContext) {
      const terms = parse(receiptTermsSchema, input ?? {});
      // Money out of a box is the accounts' business; where goods came from is the receiver's.
      if (terms.paid) assertPermission(ctx, PERMISSIONS.parties.manage);
      return inTransaction(db, async (tx) => {
        const done = await deps.scanSessions.commitInTx(tx, sessionId, ctx);
        if (done.kind !== 'RECEIVE')
          throw new WrongSessionKindError(sessionId, done.kind, 'RECEIVE');
        if (done.alreadyCommitted) return done.result;

        await tx.receiptTerms.create({
          data: {
            sessionId,
            source: terms.source,
            partyId: terms.partyId ?? null,
            invoiceNo: terms.invoiceNo ?? null,
            createdById: ctx.userId,
          },
        });
        const goods = done.movements.filter((m) => m.type === 'PURCHASE');
        const value = goods.reduce((s, m) => s + (m.valueBaseAmount ?? 0n), 0n);
        const currencies = [...new Set(goods.map((m) => m.unitCost?.currency ?? 'USD'))];
        const amount = goods.reduce(
          (s, m) => s + (m.unitCost?.amount ?? 0n) * BigInt(m.quantity),
          0n,
        );

        let party: Party | null = null;
        if (terms.partyId) {
          party = usable(await lockParty(tx, terms.partyId), 'SUPPLIER');
          if (currencies.some((c) => c !== party!.currency)) {
            throw new PartyCurrencyMismatchError(party.id, party.currency, currencies);
          }
          // The books get the purchase from the goods themselves (ADR-013); this is its detail.
          await tx.partyEntry.create({
            data: {
              partyId: party.id,
              kind: 'BILL',
              amount,
              amountBase: value,
              sourceType: 'SCAN_SESSION',
              sourceId: sessionId,
              note: terms.invoiceNo ? `فاتورة ${terms.invoiceNo}` : null,
              createdById: ctx.userId,
            },
          });
        }

        // Not bought at all: the purchase the stock ledger posts to 2101 is moved, in the same
        // currency and value, to opening balances or the owner — nothing is owed to anyone.
        if ((terms.source === 'OPENING' || terms.source === 'OWNER') && value !== 0n) {
          const single = currencies.length === 1 ? (currencies[0] as Currency) : 'USD';
          await deps.accounting.postPartyEntry(tx, {
            side: 'PAYABLE',
            control:
              single === 'USD'
                ? { currency: 'USD', amount: value, base: value }
                : { currency: single, amount, base: value },
            other: {
              role: terms.source === 'OPENING' ? 'OPENING_EQUITY' : 'OWNER_CURRENT',
              base: -value,
            },
            voucherType: 'JOURNAL',
            sourceType: 'SCAN_SESSION_SOURCE',
            sourceId: sessionId,
            branch: 'SY',
            memo:
              terms.source === 'OPENING'
                ? 'بضاعة موجودة قبل النظام — رصيد افتتاحي'
                : 'بضاعة من المالك أو إنتاج داخلي',
            createdById: ctx.userId,
          });
        }

        if (terms.paid) {
          if (party) {
            await settleWithBox(tx, party, terms.paid, {
              sourceType: 'SCAN_SESSION',
              sourceId: sessionId,
              note: 'كاش عند الاستلام',
              memo: `دفعة إلى ${party.nameAr} — عند الاستلام`,
              ctx,
            });
          } else {
            // Cash for goods from no one in particular: the purchase is settled in full here.
            const { currency: boxCurrency } = await deps.accounting.cashBox(tx, terms.paid.boxId);
            const single = currencies.length === 1 ? (currencies[0] as Currency) : 'USD';
            const covered =
              boxCurrency === single
                ? terms.paid.amount >= amount
                : (await deps.accounting.todayValue(boxCurrency, terms.paid.amount)) >= value;
            if (!covered) throw new CashMustCoverGoodsError();
            await deps.accounting.postPartyEntry(tx, {
              side: 'PAYABLE',
              control:
                single === 'USD'
                  ? { currency: 'USD', amount: value, base: value }
                  : { currency: single, amount, base: value },
              other: { boxId: terms.paid.boxId, amount: -terms.paid.amount },
              voucherType: 'PAYMENT',
              sourceType: 'SCAN_SESSION_CASH',
              sourceId: sessionId,
              branch: 'SY',
              memo: 'بضاعة مدفوعة كاش عند الاستلام',
              createdById: ctx.userId,
            });
          }
        }
        await writeAudit(tx, {
          actorId: ctx.userId,
          action: 'parties.receipt',
          entityType: 'scan_session',
          entityId: sessionId,
          after: {
            source: terms.source,
            partyId: party?.id ?? null,
            paid: terms.paid ?? null,
            value,
          },
        });
        return done.result;
      });
    },

    /**
     * تصحيح الاستلام (developer report F-02): corrects a confirmed receipt on the receipt itself.
     * The stock moves at the line's own cost (inventory); what the receipt was owed against moves
     * with it — the supplier's bill, or opening balances / the owner — and nothing reaches the
     * profit. Receipts from before sources were kept stay owed with no name, as they were.
     */
    async correctReceipt(sessionId: string, input: unknown, ctx: WriteContext) {
      return inTransaction(db, async (tx) =>
        withIdempotency(
          tx,
          {
            key: ctx.idempotencyKey,
            operation: 'parties.receipt.correct',
            request: { sessionId, input },
          },
          async () => {
            const { movements, gone } = await deps.scanSessions.correctReceiptInTx(
              tx,
              sessionId,
              input,
              ctx,
            );
            const terms = await tx.receiptTerms.findUnique({ where: { sessionId } });
            const byCurrency = new Map<Currency, { amount: bigint; base: bigint }>();
            const add = (c: Currency, amount: bigint, base: bigint) => {
              const t = byCurrency.get(c) ?? { amount: 0n, base: 0n };
              t.amount += amount;
              t.base += base;
              byCurrency.set(c, t);
            };
            for (const m of movements) {
              add(
                m.unitCost?.currency ?? 'USD',
                (m.unitCost?.amount ?? 0n) * BigInt(m.quantity),
                m.valueBaseAmount ?? 0n,
              );
            }
            const reason = (input as { reason?: string }).reason ?? '';
            // A cost put right after pieces were sold: what they cost more (or less) is the cost
            // of goods sold's, owed on the same account as the rest of the receipt.
            const goneBy = new Map<Currency, { amount: bigint; base: bigint }>();
            for (const g of gone) {
              add(g.currency, g.amount, g.base);
              const t = goneBy.get(g.currency) ?? { amount: 0n, base: 0n };
              goneBy.set(g.currency, { amount: t.amount + g.amount, base: t.base + g.base });
            }
            for (const [currency, t] of goneBy) {
              if (t.base === 0n) continue;
              await deps.accounting.postPartyEntry(tx, {
                side: 'PAYABLE',
                control: {
                  currency,
                  amount: -(currency === 'USD' ? t.base : t.amount),
                  base: -t.base,
                },
                other: { role: 'COGS', base: t.base },
                voucherType: 'JOURNAL',
                sourceType: 'RECEIPT_COST_SOLD',
                sourceId: uuidv7(),
                branch: 'SY',
                memo: `تصحيح تكلفة استلام — قطع انباعت أو طلعت — ${reason}`,
                createdById: ctx.userId,
              });
            }
            const value = [...byCurrency.values()].reduce((s, t) => s + t.base, 0n);

            if (terms?.partyId && value !== 0n) {
              const party = await lockParty(tx, terms.partyId);
              const own = byCurrency.get(party.currency as Currency) ?? { amount: 0n, base: 0n };
              await tx.partyEntry.create({
                data: {
                  partyId: party.id,
                  kind: 'BILL_CORRECTION',
                  amount: own.amount,
                  amountBase: value,
                  sourceType: 'SCAN_SESSION',
                  sourceId: uuidv7(),
                  note: `تصحيح استلام — ${reason}`,
                  createdById: ctx.userId,
                },
              });
            }
            // ADR-030: a bill already brought to the right cost stays at it: its pieces that came
            // or went by this correction count at that cost, not at the receipt's.
            if (
              terms?.partyId &&
              (await tx.partyEntry.count({
                where: { kind: 'BILL_RECOST', receiptId: sessionId },
              }))
            ) {
              const party = await lockParty(tx, terms.partyId);
              await recost(tx, party, await billsOf(tx, party.id, [sessionId]), reason, ctx);
            }
            if (terms && (terms.source === 'OPENING' || terms.source === 'OWNER')) {
              for (const [currency, t] of byCurrency) {
                if (t.base === 0n) continue;
                await deps.accounting.postPartyEntry(tx, {
                  side: 'PAYABLE',
                  control: {
                    currency,
                    amount: currency === 'USD' ? t.base : t.amount,
                    base: t.base,
                  },
                  other: {
                    role: terms.source === 'OPENING' ? 'OPENING_EQUITY' : 'OWNER_CURRENT',
                    base: -t.base,
                  },
                  voucherType: 'JOURNAL',
                  sourceType: 'RECEIPT_CORRECTION_SOURCE',
                  sourceId: uuidv7(),
                  branch: 'SY',
                  memo: `تصحيح استلام — ${reason}`,
                  createdById: ctx.userId,
                });
              }
            }
            await writeAudit(tx, {
              actorId: ctx.userId,
              action: 'parties.receipt.correct',
              entityType: 'scan_session',
              entityId: sessionId,
              after: { value, source: terms?.source ?? null, movements: movements.length },
            });
            return { sessionId, value, movements };
          },
        ),
      );
    },

    /**
     * Confirms goods out of a warehouse (إخراج بضاعة) sold to a wholesale customer on account,
     * at the total agreed with them: their account and the wholesale sales take it.
     */
    async commitGoodsOut(sessionId: string, input: unknown, ctx: ActorContext) {
      assertPermission(ctx, PERMISSIONS.parties.manage);
      const terms = parse(goodsOutTermsSchema, input);
      return inTransaction(db, async (tx) => {
        const done = await deps.scanSessions.commitInTx(tx, sessionId, ctx);
        if (done.kind !== 'SALE') throw new WrongSessionKindError(sessionId, done.kind, 'SALE');
        if (done.alreadyCommitted) return done.result;
        const party = usable(await lockParty(tx, terms.partyId), 'CUSTOMER');
        const currency = party.currency as Currency;
        const base = await deps.accounting.todayValue(currency, terms.amount);
        const id = uuidv7();
        const entryId = await deps.accounting.postPartyEntry(tx, {
          side: 'RECEIVABLE',
          control: { currency, amount: terms.amount, base },
          other: { role: 'WHOLESALE_SALES', base: -base },
          voucherType: 'INVOICE',
          sourceType: OWN,
          sourceId: id,
          branch: party.branch as Branch,
          memo: `فاتورة جملة — ${party.nameAr}${terms.note ? ` — ${terms.note}` : ''}`,
          createdById: ctx.userId,
        });
        await tx.partyEntry.create({
          data: {
            id,
            partyId: party.id,
            kind: 'INVOICE',
            amount: terms.amount,
            amountBase: base,
            sourceType: 'SCAN_SESSION',
            sourceId: sessionId,
            journalEntryId: entryId,
            note: terms.note ?? null,
            createdById: ctx.userId,
          },
        });
        await writeAudit(tx, {
          actorId: ctx.userId,
          action: 'parties.invoice',
          entityType: 'scan_session',
          entityId: sessionId,
          after: { partyId: party.id, amount: terms.amount, entryId },
        });
        return done.result;
      });
    },

    // ─── The store's على الحساب (trusted calls for retail, in its transaction) ───────────────

    /** The customer a sale may go on: active, a customer, and kept in the currency it is owed in. */
    async customerForSale(
      tx: Tx,
      partyId: string,
      currency: 'SYP' | 'USD',
    ): Promise<{ id: string; nameAr: string }> {
      const party = usable(await lockParty(tx, partyId), 'CUSTOMER');
      if (party.currency !== currency) throw new PartyNotUsableError(partyId, 'OTHER_CURRENCY');
      return { id: party.id, nameAr: party.nameAr };
    },

    /** Part of a store sale goes on the customer's account, and into the store's sales now. */
    async recordPosSale(
      tx: Tx,
      s: {
        saleId: string;
        partyId: string;
        currency: 'SYP' | 'USD';
        amount: bigint;
        base: bigint;
        receipt: string;
        createdById: string;
      },
    ): Promise<void> {
      const party = await lockParty(tx, s.partyId);
      const id = uuidv7();
      const entryId = await deps.accounting.postPartyEntry(tx, {
        side: 'RECEIVABLE',
        control: { currency: s.currency, amount: s.amount, base: s.base },
        other: { role: 'RETAIL_SALES_SY', base: -s.base },
        voucherType: 'INVOICE',
        sourceType: OWN,
        sourceId: id,
        branch: 'SY',
        memo: `على الحساب — ${party.nameAr} — فاتورة ${s.receipt}`,
        createdById: s.createdById,
      });
      await tx.partyEntry.create({
        data: {
          id,
          partyId: party.id,
          kind: 'POS_SALE',
          amount: s.amount,
          amountBase: s.base,
          sourceType: 'POS_SALE',
          sourceId: s.saleId,
          journalEntryId: entryId,
          note: `فاتورة ${s.receipt}`,
          createdById: s.createdById,
        },
      });
    },

    /** ADR-041: a sale cancelled as a mistake: its entry is reversed, and a statement shows neither. */
    async undoPosSale(
      tx: Tx,
      r: { saleId: string; reason: string; createdById: string },
    ): Promise<void> {
      const entry = await tx.partyEntry.findUniqueOrThrow({
        where: { kind_sourceId: { kind: 'POS_SALE', sourceId: r.saleId } },
      });
      await lockParty(tx, entry.partyId);
      const journalEntryId = await deps.accounting.reverseSystemEntry(tx, entry.journalEntryId!, {
        createdById: r.createdById,
        memo: r.reason,
      });
      await tx.partyEntry.create({
        data: {
          partyId: entry.partyId,
          kind: 'POS_SALE_UNDO',
          amount: -entry.amount,
          amountBase: -entry.amountBase,
          sourceType: OWN,
          sourceId: entry.id,
          journalEntryId,
          note: r.reason,
          createdById: r.createdById,
        },
      });
    },

    /**
     * A refund of a sale on account goes back onto the account: the returns at today's value
     * (`returnsBase`), the account at the value it carried, an exchange difference between.
     */
    async recordPosRefund(
      tx: Tx,
      r: {
        refundId: string;
        partyId: string;
        currency: 'SYP' | 'USD';
        amount: bigint;
        returnsBase: bigint;
        receipt: string;
        createdById: string;
      },
    ): Promise<void> {
      const party = await lockParty(tx, r.partyId);
      const owed = await owedBy(tx, party.id);
      const base = settledBase(owed.amount, owed.base, r.amount, r.returnsBase);
      const id = uuidv7();
      const entryId = await deps.accounting.postPartyEntry(tx, {
        side: 'RECEIVABLE',
        control: { currency: r.currency, amount: -r.amount, base: -base },
        other: { role: 'SALES_RETURNS', base: r.returnsBase },
        voucherType: 'INVOICE',
        sourceType: OWN,
        sourceId: id,
        branch: 'SY',
        memo: `مرتجع على الحساب — ${party.nameAr} — ${r.receipt}`,
        createdById: r.createdById,
      });
      await tx.partyEntry.create({
        data: {
          id,
          partyId: party.id,
          kind: 'POS_REFUND',
          amount: -r.amount,
          amountBase: -base,
          sourceType: 'POS_SALE',
          sourceId: r.refundId,
          journalEntryId: entryId,
          note: `مرتجع ${r.receipt}`,
          createdById: r.createdById,
        },
      });
    },

    // ─── Totals ──────────────────────────────────────────────────────────────────────────────

    /**
     * «مين إلك عنده، ومين إله عليك»: what customers owe us and what we owe suppliers, per
     * currency, and what the books hold with no name on it (receipts before suppliers existed).
     */
    async summary(ctx: ActorContext) {
      assertPermission(ctx, PERMISSIONS.parties.read);
      // Purchases reach the books from the stock ledger; bring them in before comparing.
      await deps.accounting.syncInventory();
      const parties = await db.party.findMany({ select: { id: true, kind: true, currency: true } });
      const owed = await balances(db);
      const totals = {
        CUSTOMER: new Map<Currency, bigint>(),
        SUPPLIER: new Map<Currency, bigint>(),
      };
      for (const p of parties) {
        const amount = owed.get(p.id)?.amount ?? 0n;
        if (amount === 0n) continue;
        const t = totals[p.kind as PartyKind];
        t.set(p.currency as Currency, (t.get(p.currency as Currency) ?? 0n) + amount);
      }
      const list = (m: Map<Currency, bigint>) =>
        [...m].map(([currency, amount]) => ({ currency, amount }));
      return {
        customers: list(totals.CUSTOMER),
        suppliers: list(totals.SUPPLIER),
        books: await unassigned(db),
      };
    },

    /** A supplier's receipts: what came, what each is billed at, and what it cost in truth. */
    async receiptsOf(partyId: string, ctx: ActorContext) {
      assertPermission(ctx, PERMISSIONS.parties.manage);
      return (await billsOf(db, partyId))
        .map(({ value: _, valueNow: __, lines: ___, ...r }) => r)
        .reverse();
    },

    /**
     * «تعديل الدين حسب الكلفة» (ADR-030): goods billed at a stand-in cost, whose real cost came
     * later through «تعديل الكلفة». Every piece received counts, sold or moved since or not.
     * Run again, it adds only what changed.
     */
    async recostBills(partyId: string, input: unknown, ctx: WriteContext) {
      assertPermission(ctx, PERMISSIONS.parties.manage);
      const data = parse(recostBillsSchema, input);
      return inTransaction(db, async (tx) =>
        withIdempotency(
          tx,
          {
            key: ctx.idempotencyKey,
            operation: 'parties.bills.recost',
            request: { partyId, ...data },
          },
          async () => {
            const party = inDollars(usable(await lockParty(tx, partyId), 'SUPPLIER'));
            const bills = await billsOf(tx, partyId);
            const result = {
              partyId,
              receipts: bills.length,
              changed: bills.filter((b) => b.difference !== 0n).length,
              pieces: bills.reduce((n, b) => n + b.pieces, 0),
              billed: bills.reduce((s, b) => s + b.billed, 0n),
              right: bills.reduce((s, b) => s + b.valueNow, 0n),
              difference: bills.reduce((s, b) => s + b.difference, 0n),
              journalEntryId: null as string | null,
            };
            if (data.dryRun || !result.changed) return result;
            result.journalEntryId = await recost(tx, party, bills, data.reason, ctx);
            await writeAudit(tx, {
              actorId: ctx.userId,
              action: 'parties.bills.recost',
              entityType: 'party',
              entityId: partyId,
              after: { ...result, reason: data.reason },
            });
            return result;
          },
        ),
      );
    },

    /**
     * Receipts written on the wrong supplier (ADR-030) go to the right one, at what they are billed
     * at. Together the suppliers are owed the same: the books, the stock and its cost do not move.
     * Payments stay with whoever was paid.
     */
    async moveReceipts(fromPartyId: string, input: unknown, ctx: WriteContext) {
      assertPermission(ctx, PERMISSIONS.parties.manage);
      const data = parse(moveReceiptsSchema, input);
      return inTransaction(db, async (tx) =>
        withIdempotency(
          tx,
          {
            key: ctx.idempotencyKey,
            operation: 'parties.receipts.move',
            request: { fromPartyId, ...data },
          },
          async () => {
            if (fromPartyId === data.toPartyId) {
              throw new ReceiptNotOfPartyError(data.sessionIds[0]!, fromPartyId);
            }
            // Always in the same order, so two moves cannot wait for each other.
            const locked = new Map<string, Party>();
            for (const id of [fromPartyId, data.toPartyId].sort()) {
              locked.set(id, await lockParty(tx, id));
            }
            const from = inDollars(locked.get(fromPartyId)!);
            const to = inDollars(usable(locked.get(data.toPartyId)!, 'SUPPLIER'));
            const bills = await billsOf(tx, from.id, data.sessionIds);
            for (const id of data.sessionIds) {
              if (!bills.some((b) => b.sessionId === id)) {
                throw new ReceiptNotOfPartyError(id, from.id);
              }
            }
            await tx.receiptTerms.updateMany({
              where: { sessionId: { in: data.sessionIds }, partyId: from.id },
              data: { partyId: to.id },
            });
            const row = (
              b: (typeof bills)[number],
              party: Party,
              amount: bigint,
              what: string,
            ) => ({
              partyId: party.id,
              kind: 'BILL_MOVED',
              amount,
              amountBase: amount,
              sourceType: 'RECEIPT_MOVED',
              sourceId: uuidv7(),
              receiptId: b.sessionId,
              note: `استلام ${b.committedAt.toISOString().slice(0, 10)} (${b.pieces} قطعة) ${what} — ${data.reason}`,
              createdById: ctx.userId,
            });
            await tx.partyEntry.createMany({
              data: bills
                .filter((b) => b.billed !== 0n)
                .flatMap((b) => [
                  row(b, from, -b.billed, `انتقل إلى ${to.nameAr}`),
                  row(b, to, b.billed, `انتقل من ${from.nameAr}`),
                ]),
            });
            const result = {
              receipts: bills.length,
              pieces: bills.reduce((n, b) => n + b.pieces, 0),
              value: bills.reduce((s, b) => s + b.billed, 0n),
            };
            await writeAudit(tx, {
              actorId: ctx.userId,
              action: 'parties.receipts.move',
              entityType: 'party',
              entityId: from.id,
              after: { ...result, ...data },
            });
            return result;
          },
        ),
      );
    },

    /**
     * Receipts confirmed with no supplier, or as stock owned before the system: the ones a
     * supplier can claim.
     */
    async unsourcedReceipts(ctx: ActorContext) {
      assertPermission(ctx, PERMISSIONS.parties.manage);
      const terms = new Map(
        (await db.receiptTerms.findMany({ select: { sessionId: true, source: true } })).map((t) => [
          t.sessionId,
          t.source,
        ]),
      );
      return (await deps.scanSessions.committedReceipts(db))
        .filter((r) => !terms.has(r.sessionId) || terms.get(r.sessionId) === 'OPENING')
        .map(({ byCurrency, ...r }) => ({
          ...r,
          source: terms.get(r.sessionId) ?? null,
          currencies: [...byCurrency.keys()],
        }));
    },

    /**
     * The goods of these receipts came from this supplier after all (owner, 2026-11-03): each
     * becomes a bill on their account, and the books move with it. What was still owed with no
     * name is named; what had been counted as opening stock (3901) is owed to them instead. The
     * stock, its cost and the profit do not change.
     */
    async claimReceipts(partyId: string, input: unknown, ctx: WriteContext) {
      assertPermission(ctx, PERMISSIONS.parties.manage);
      const data = parse(claimReceiptsSchema, input);
      await deps.accounting.syncInventory();
      return inTransaction(db, async (tx) =>
        withIdempotency(
          tx,
          {
            key: ctx.idempotencyKey,
            operation: 'parties.receipts.claim',
            request: { partyId, ...data },
          },
          async () => {
            const party = usable(await lockParty(tx, partyId), 'SUPPLIER');
            await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(${UNASSIGNED_LOCK})`);
            const receipts = await deps.scanSessions.committedReceipts(tx, data.sessionIds);
            const terms = new Map(
              (
                await tx.receiptTerms.findMany({
                  where: { sessionId: { in: data.sessionIds } },
                  select: { sessionId: true, source: true },
                })
              ).map((t) => [t.sessionId, t.source]),
            );
            for (const id of data.sessionIds) {
              const source = terms.get(id) ?? null;
              if (!receipts.some((r) => r.sessionId === id) || (source && source !== 'OPENING')) {
                throw new ReceiptHasSourceError(id, source);
              }
            }
            const found = [...new Set(receipts.flatMap((r) => [...r.byCurrency.keys()]))];
            if (found.some((c) => c !== party.currency)) {
              throw new PartyCurrencyMismatchError(party.id, party.currency, found);
            }

            const value = receipts.reduce((s, r) => s + r.value, 0n);
            const unnamed = receipts
              .filter((r) => !terms.has(r.sessionId))
              .reduce((s, r) => s + r.value, 0n);
            // A receipt with no supplier is owed with no name until it is settled; the owner
            // settled those as opening stock (3901). What is still unnamed is only named.
            const left = (await unassigned(tx)).payable.unassigned;
            const named = unnamed < left ? unnamed : left > 0n ? left : 0n;
            const fromOpening = value - named;
            const result = {
              partyId,
              receipts: receipts.length,
              pieces: receipts.reduce((n, r) => n + r.pieces, 0),
              value,
              named,
              fromOpening,
              journalEntryId: null as string | null,
            };
            if (data.dryRun) return result;

            for (const r of receipts) {
              const own = r.byCurrency.get(party.currency) ?? { amount: 0n, base: 0n };
              await tx.receiptTerms.upsert({
                where: { sessionId: r.sessionId },
                create: {
                  sessionId: r.sessionId,
                  source: 'SUPPLIER',
                  partyId: party.id,
                  createdById: ctx.userId,
                },
                update: { source: 'SUPPLIER', partyId: party.id },
              });
              await tx.partyEntry.create({
                data: {
                  partyId: party.id,
                  kind: 'BILL',
                  amount: own.amount,
                  amountBase: r.value,
                  sourceType: 'SCAN_SESSION',
                  sourceId: r.sessionId,
                  note: `استلام ${r.committedAt.toISOString().slice(0, 10)} — كان بدون مورد`,
                  createdById: ctx.userId,
                },
              });
            }
            if (fromOpening !== 0n) {
              result.journalEntryId = await deps.accounting.postPartyEntry(tx, {
                side: 'PAYABLE',
                control: { currency: 'USD', amount: -fromOpening, base: -fromOpening },
                other: { role: 'OPENING_EQUITY', base: fromOpening },
                voucherType: 'JOURNAL',
                sourceType: 'PARTY_RECEIPTS_CLAIM',
                sourceId: uuidv7(),
                branch: party.branch as Branch,
                memo: `بضاعة كانت رصيد افتتاحي طلعت من ${party.nameAr} — صارت دين عليه`,
                createdById: ctx.userId,
              });
            }
            await writeAudit(tx, {
              actorId: ctx.userId,
              action: 'parties.receipts.claim',
              entityType: 'party',
              entityId: partyId,
              after: { ...result, sessionIds: data.sessionIds },
            });
            return result;
          },
        ),
      );
    },

    /**
     * Closes what the books hold with no name on it: paid from a box (any currency, at today's
     * value), or — with no box — already paid by the owner before the system (USD cents).
     */
    async settleUnassigned(input: unknown, ctx: WriteContext) {
      assertPermission(ctx, PERMISSIONS.parties.manage);
      const data = parse(settleSchema, input);
      await deps.accounting.syncInventory();
      return inTransaction(db, async (tx) =>
        withIdempotency(
          tx,
          { key: ctx.idempotencyKey, operation: 'parties.unassigned', request: data },
          async () => {
            // One at a time: two of these could otherwise both fit in what is left.
            await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(${UNASSIGNED_LOCK})`);
            const left = (await unassigned(tx))[data.side === 'PAYABLE' ? 'payable' : 'receivable']
              .unassigned;
            const sign = data.side === 'RECEIVABLE' ? 1n : -1n;
            const id = uuidv7();
            const base = data.boxId
              ? await deps.accounting.todayValue(
                  (await deps.accounting.cashBox(tx, data.boxId)).currency,
                  data.amount,
                )
              : data.amount;
            if (base > left) throw new UnassignedTooSmallError(left, base);
            const entryId = await deps.accounting.postPartyEntry(tx, {
              side: data.side,
              control: { currency: 'USD', amount: -sign * base, base: -sign * base },
              other: data.boxId
                ? { boxId: data.boxId, amount: sign * data.amount }
                : {
                    role: data.as === 'OPENING' ? 'OPENING_EQUITY' : 'OWNER_CURRENT',
                    base: sign * base,
                  },
              voucherType: data.boxId
                ? data.side === 'PAYABLE'
                  ? 'PAYMENT'
                  : 'RECEIPT'
                : 'JOURNAL',
              sourceType: 'PARTY_UNASSIGNED',
              sourceId: id,
              branch: 'SY',
              memo:
                (data.side === 'PAYABLE' ? 'بضاعة مستلمة بدون مورد' : 'ديون زبائن بدون اسم') +
                (data.boxId
                  ? ' — دُفعت من الصندوق'
                  : data.as === 'OPENING'
                    ? ' — كانت بضاعة موجودة قبل النظام (رصيد افتتاحي)'
                    : ' — دفعها المالك') +
                (data.note ? ` — ${data.note}` : ''),
              createdById: ctx.userId,
            });
            await writeAudit(tx, {
              actorId: ctx.userId,
              action: 'parties.unassigned',
              entityType: 'journal_entry',
              entityId: entryId,
              after: data,
            });
            return { entryId, left: left - base };
          },
        ),
      );
    },
  };
}

const UNASSIGNED_LOCK = 72_707_402;

export type PartiesService = ReturnType<typeof createPartiesService>;
