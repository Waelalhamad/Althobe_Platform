-- ADR-037: a piece sold for more than its price: what its price was. Null: sold at its price.
-- pos_sale_lines is append-only; a new nullable column touches no existing receipt.
ALTER TABLE "pos_sale_lines" ADD COLUMN "list_price" BIGINT,
  ADD CONSTRAINT "ck_pos_sale_lines_list_price" CHECK ("list_price" IS NULL OR ("list_price" > 0 AND "list_price" < "unit_price"));
