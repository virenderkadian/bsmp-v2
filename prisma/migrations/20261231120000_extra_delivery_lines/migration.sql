-- Extra deliveries: a line for a customer who is NOT on the route's monthly
-- sequence (a one-off, a morning customer served in the evening, or a vehicle
-- covering for another). See the column comment in schema.prisma.
ALTER TABLE "DailyRouteEntryLine" ADD COLUMN "isExtra" BOOLEAN NOT NULL DEFAULT false;

-- Lines that already exist for customers who are not active on that route's
-- sequence for the entry's month are, by definition, extra deliveries. Marking
-- them keeps them visible in Daily Entry and stops the next office save of that
-- date from deleting them.
UPDATE "DailyRouteEntryLine" dl
SET "isExtra" = true
FROM "DailyRouteEntry" e
WHERE e.id = dl."entryId"
  AND NOT EXISTS (
    SELECT 1 FROM "MonthlyRouteCustomerSequence" s
    WHERE s."routeId" = e."routeId"
      AND s."customerId" = dl."customerId"
      AND s."sequenceMonth" = date_trunc('month', e."entryDate")::date
      AND s.status = 'ACTIVE'
  );

-- The "also got today from another vehicle" note looks up extra lines by
-- customer; nearly all lines are not extra, so a partial index stays tiny.
CREATE INDEX "DailyRouteEntryLine_extra_customer_idx" ON "DailyRouteEntryLine" ("customerId") WHERE "isExtra" = true;
