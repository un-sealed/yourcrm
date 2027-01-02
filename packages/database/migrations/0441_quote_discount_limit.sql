-- 0441_quote_discount_limit: a fixed discount above 21,474,836.47.
--
-- quotes.discount_value holds cents when discount_type is 'fixed' (and basis
-- points when it is 'percent'), in an INTEGER. 0440 widened the amounts of the
-- quote's lines and missed this column: a quote over 25 million rupiah could
-- be saved, a discount of that size on it was refused.
--
-- HOW LONG IT TAKES, AND WHAT IT BLOCKS
-- INTEGER -> BIGINT rewrites the table, which blocks reads and writes of
-- quotes meanwhile: about 0.25 s per 100k quotes (measured for 0440). The code
-- of the previous release reads the new type without a change.
--
-- Down migration: none needed, the wider type can stay.

ALTER TABLE quotes ALTER COLUMN discount_value TYPE BIGINT;
