"use client";

import { useCallback, useMemo, useState } from "react";
import { activeFilterKeys, FILTER_CHOICES, NO_FILTERS, type ConsentFilters } from "@/app/whatsapp/consent-filters";
import type { ViewCustomer } from "@/app/whatsapp/consent-view";
import { routeOptionsFor, vehicleOptionsFor, type PickerRow } from "@/app/whatsapp/recipient-filter";
import { FilterButton, FilterChip, FilterPanel } from "@/components/admin/filter-panel";
import { SearchInput } from "@/components/admin/search-input";
import { SelectInput } from "@/components/admin/select-input";

type ChoiceKey = keyof typeof FILTER_CHOICES;

// Search, the app's usual filter panel, and a chip for every filter in force.
export function ConsentToolbar({
  customers,
  query,
  onQuery,
  filters,
  onFilters,
  placeholder,
  // Inside one route there is nothing to choose between routes, vehicles or shifts.
  withinRoute = false,
}: {
  customers: ViewCustomer[];
  query: string;
  onQuery: (value: string) => void;
  filters: ConsentFilters;
  onFilters: (next: ConsentFilters) => void;
  placeholder: string;
  withinRoute?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const rows = useMemo<PickerRow[]>(
    () => customers.map(({ id, code, name, routeId, routeLabel, vehicleId, vehicleLabel }) => ({ id, code, name, detail: "", routeId, routeLabel, vehicleId, vehicleLabel })),
    [customers],
  );
  // Each of route and vehicle offers only what the other still allows.
  const routeOptions = routeOptionsFor(rows, filters.vehicleId);
  const vehicleOptions = vehicleOptionsFor(rows, filters.routeId);
  const active = activeFilterKeys(filters);
  const set = (key: keyof ConsentFilters, value: string) => onFilters({ ...filters, [key]: value } as ConsentFilters);
  const choiceKeys: ChoiceKey[] = withinRoute ? ["number", "bills", "delivery", "payment"] : ["shift", "number", "bills", "delivery", "payment"];

  const chipLabel = (key: keyof ConsentFilters) => {
    if (key === "routeId") return `Route: ${rows.find((row) => row.routeId === filters.routeId)?.routeLabel ?? ""}`;
    if (key === "vehicleId") return `Vehicle: ${rows.find((row) => row.vehicleId === filters.vehicleId)?.vehicleLabel ?? ""}`;
    const choice = FILTER_CHOICES[key];
    return `${choice.label}: ${choice.options.find(([value]) => value === filters[key])?.[1] ?? ""}`;
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <SearchInput value={query} onChange={(event) => onQuery(event.target.value)} placeholder={placeholder} />
        </div>
        <FilterButton activeCount={active.length} onClick={() => setOpen(true)} />
      </div>

      {active.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {active.map((key) => (
            <FilterChip key={key} label={chipLabel(key)} onClear={() => set(key, "")} />
          ))}
        </div>
      ) : null}

      <FilterPanel open={open} onClose={close} onClear={() => onFilters(NO_FILTERS)} activeCount={active.length}>
        {withinRoute ? null : (
          <>
            <SelectInput label="Route" value={filters.routeId} onChange={(event) => set("routeId", event.target.value)} placeholder="All routes" options={routeOptions} />
            <SelectInput label="Vehicle" value={filters.vehicleId} onChange={(event) => set("vehicleId", event.target.value)} placeholder="All vehicles" options={vehicleOptions} />
          </>
        )}
        {choiceKeys.map((key) => (
          <SelectInput
            key={key}
            label={FILTER_CHOICES[key].label}
            value={filters[key]}
            onChange={(event) => set(key, event.target.value)}
            placeholder={FILTER_CHOICES[key].all}
            options={FILTER_CHOICES[key].options.map(([value, label]) => ({ value, label }))}
          />
        ))}
      </FilterPanel>
    </div>
  );
}
