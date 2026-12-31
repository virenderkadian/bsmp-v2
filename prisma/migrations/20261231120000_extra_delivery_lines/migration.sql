-- Extra deliveries: a line for a customer who is NOT on the route's monthly
-- sequence (a one-off, a morning customer served in the evening, or a vehicle
-- covering for another). See the column comment in schema.prisma.
--
-- Future lines only: existing lines all start as not extra. Old lines for
-- customers off the sequence stay as they were (still billed, still in
-- reconciliation), and the Daily Entry save no longer deletes them; one gets
-- marked extra the next time the office saves that date.
ALTER TABLE "DailyRouteEntryLine" ADD COLUMN "isExtra" BOOLEAN NOT NULL DEFAULT false;

-- The "also got today from another vehicle" note looks up extra lines by
-- customer; nearly all lines are not extra, so a partial index stays tiny.
CREATE INDEX "DailyRouteEntryLine_extra_customer_idx" ON "DailyRouteEntryLine" ("customerId") WHERE "isExtra" = true;
