-- Posts every invoice, customer payment, expense and money in/out entry that is not in the ledger yet.
-- Safe to run again: records that already have a journal entry are skipped.
-- Before running, every expense, payment and money entry needs its money account (account_id), every
-- expense category its ledger account, and every capital or drawing entry its partner shares.
-- Run all statements in ONE transaction. The database refuses the whole run if any entry does not balance.

CREATE TEMP TABLE plan ON COMMIT DROP AS
WITH src AS (
  SELECT 'cash'::text AS source_type, c.id AS source_id, c.date, 1 AS prio, c.created_at,
         coalesce(nullif(c.description, ''), c.kind::text) AS memo, c.created_by_id AS user_id
  FROM cash_entries c
  WHERE c.account_id IS NOT NULL
    AND (c.kind NOT IN ('capital_in', 'owner_drawing')
         OR (SELECT coalesce(sum(s.amount_fils), 0) FROM cash_entry_shares s WHERE s.cash_entry_id = c.id) = c.amount_fils)
  UNION ALL
  SELECT 'invoice', i.id, (i.issued_at AT TIME ZONE 'Asia/Kuwait')::date, 2, i.issued_at, 'Invoice ' || i.code, NULL
  FROM invoices i WHERE i.status <> 'void' AND i.subtotal_fils > 0
  UNION ALL
  SELECT 'payment', p.id, (p.paid_at AT TIME ZONE 'Asia/Kuwait')::date, 3, p.paid_at, 'Payment for ' || i.code, p.received_by
  FROM payments p JOIN invoices i ON i.id = p.invoice_id
  WHERE p.account_id IS NOT NULL AND p.amount_fils > 0 AND i.status <> 'void'
  UNION ALL
  SELECT 'expense', e.id, e.date, 4, e.created_at, e.description, e.created_by_id
  FROM expenses e JOIN expense_categories c ON c.id = e.category_id
  WHERE e.account_id IS NOT NULL AND c.account_id IS NOT NULL AND c.account_id <> e.account_id AND e.amount_fils > 0
)
SELECT gen_random_uuid() AS id, src.*, row_number() OVER (ORDER BY date, prio, created_at, source_id) AS seq
FROM src
WHERE NOT EXISTS (SELECT 1 FROM journal_entries je WHERE je.source_type = src.source_type AND je.source_id = src.source_id);

INSERT INTO doc_counters (kind, year, last)
SELECT 'journal', extract(year FROM (now() AT TIME ZONE 'Asia/Kuwait'))::int, 0
ON CONFLICT (kind, year) DO NOTHING;

INSERT INTO journal_entries (id, code, date, memo, source_type, source_id, created_by_id)
SELECT p.id,
       'JE-' || d.year || '-' || lpad((d.last + p.seq)::text, 4, '0'),
       p.date, p.memo, p.source_type, p.source_id, p.user_id
FROM plan p, doc_counters d
WHERE d.kind = 'journal' AND d.year = extract(year FROM (now() AT TIME ZONE 'Asia/Kuwait'))::int;

UPDATE doc_counters SET last = last + (SELECT count(*) FROM plan)
WHERE kind = 'journal' AND year = extract(year FROM (now() AT TIME ZONE 'Asia/Kuwait'))::int;

-- Invoices: the customer owes the total; revenue is the full price; any discount is shown on its own account.
INSERT INTO journal_lines (entry_id, line_no, account_id, debit_fils, credit_fils)
SELECT p.id, 1, (SELECT id FROM gl_accounts WHERE system_key = 'receivable'), i.total_fils, 0
FROM plan p JOIN invoices i ON i.id = p.source_id WHERE p.source_type = 'invoice' AND i.total_fils > 0
UNION ALL
SELECT p.id, 2, (SELECT id FROM gl_accounts WHERE system_key = 'discounts'), i.discount_fils, 0
FROM plan p JOIN invoices i ON i.id = p.source_id WHERE p.source_type = 'invoice' AND i.discount_fils > 0
UNION ALL
SELECT p.id, 3, (SELECT id FROM gl_accounts WHERE system_key = 'sales'), 0, i.subtotal_fils
FROM plan p JOIN invoices i ON i.id = p.source_id WHERE p.source_type = 'invoice';

-- Customer payments: money into the account it landed in, off what the customer owes.
INSERT INTO journal_lines (entry_id, line_no, account_id, debit_fils, credit_fils)
SELECT p.id, 1, y.account_id, y.amount_fils, 0 FROM plan p JOIN payments y ON y.id = p.source_id WHERE p.source_type = 'payment'
UNION ALL
SELECT p.id, 2, (SELECT id FROM gl_accounts WHERE system_key = 'receivable'), 0, y.amount_fils FROM plan p JOIN payments y ON y.id = p.source_id WHERE p.source_type = 'payment';

-- Expenses: into the category's account (an expense, an asset, or another money account), out of the account that paid.
INSERT INTO journal_lines (entry_id, line_no, account_id, debit_fils, credit_fils)
SELECT p.id, 1, c.account_id, e.amount_fils, 0 FROM plan p JOIN expenses e ON e.id = p.source_id JOIN expense_categories c ON c.id = e.category_id WHERE p.source_type = 'expense'
UNION ALL
SELECT p.id, 2, e.account_id, 0, e.amount_fils FROM plan p JOIN expenses e ON e.id = p.source_id WHERE p.source_type = 'expense';

-- Money in: the money account goes up.
INSERT INTO journal_lines (entry_id, line_no, account_id, debit_fils, credit_fils)
SELECT p.id, 1, c.account_id, c.amount_fils, 0 FROM plan p JOIN cash_entries c ON c.id = p.source_id
WHERE p.source_type = 'cash' AND c.kind IN ('capital_in', 'loan_received', 'other_income', 'deposit_refund');
-- ... and its other side: each partner's capital, the loan, other income or the deposit.
INSERT INTO journal_lines (entry_id, line_no, account_id, debit_fils, credit_fils)
SELECT p.id, 1 + row_number() OVER (PARTITION BY p.id ORDER BY pr.created_at, pr.id), pr.capital_account_id, 0, s.amount_fils
FROM plan p JOIN cash_entries c ON c.id = p.source_id JOIN cash_entry_shares s ON s.cash_entry_id = c.id JOIN partners pr ON pr.id = s.partner_id
WHERE p.source_type = 'cash' AND c.kind = 'capital_in'
UNION ALL
SELECT p.id, 2, (SELECT id FROM gl_accounts WHERE system_key = CASE c.kind WHEN 'loan_received' THEN 'loans' WHEN 'other_income' THEN 'other_income' ELSE 'deposits' END), 0, c.amount_fils
FROM plan p JOIN cash_entries c ON c.id = p.source_id
WHERE p.source_type = 'cash' AND c.kind IN ('loan_received', 'other_income', 'deposit_refund');

-- Money out: each partner's current account (drawings), the loan or the deposit ...
INSERT INTO journal_lines (entry_id, line_no, account_id, debit_fils, credit_fils)
SELECT p.id, row_number() OVER (PARTITION BY p.id ORDER BY pr.created_at, pr.id), pr.current_account_id, s.amount_fils, 0
FROM plan p JOIN cash_entries c ON c.id = p.source_id JOIN cash_entry_shares s ON s.cash_entry_id = c.id JOIN partners pr ON pr.id = s.partner_id
WHERE p.source_type = 'cash' AND c.kind = 'owner_drawing'
UNION ALL
SELECT p.id, 1, (SELECT id FROM gl_accounts WHERE system_key = CASE c.kind WHEN 'loan_repayment' THEN 'loans' ELSE 'deposits' END), c.amount_fils, 0
FROM plan p JOIN cash_entries c ON c.id = p.source_id
WHERE p.source_type = 'cash' AND c.kind IN ('loan_repayment', 'deposit_paid');
-- ... and the money account goes down.
INSERT INTO journal_lines (entry_id, line_no, account_id, debit_fils, credit_fils)
SELECT p.id, 99, c.account_id, 0, c.amount_fils FROM plan p JOIN cash_entries c ON c.id = p.source_id
WHERE p.source_type = 'cash' AND c.kind IN ('owner_drawing', 'loan_repayment', 'deposit_paid');
